import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import express, { type Request, type Response } from "express";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import multer from "multer";
import next from "next";
import { z } from "zod";
import { auth } from "./auth";
import { ask } from "./chat";
import { config } from "./config";
import { db } from "./db";
import { AppError } from "./errors";
import { getLibrary, queuePdf, removeDocument } from "./library";
import { PDF_PART_BYTES, withPdf } from "./pdf-storage";
import { prepareDatabase } from "./schema";
import { startWorker } from "./worker";
import { MAX_PDF_BYTES, MAX_PDF_SIZE_MB, MAX_QUESTION_LENGTH } from "../shared/contracts";

const app = express();
const dev = config.NODE_ENV !== "production";
const frontend = next({ dev, hostname: config.HOST, port: config.PORT, webpack: true });
const pdfWorker = fileURLToPath(import.meta.resolve("pdfjs-dist/build/pdf.worker.min.mjs"));
const uuid = z.uuid();
const question = z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) });
const uploadDirectory = await mkdtemp(join(tmpdir(), "folio-upload-"));
const multipart = multer({
  dest: uploadDirectory,
  // Busboy signals its limit as soon as the file reaches this byte count.
  limits: { fileSize: MAX_PDF_BYTES + 1, files: 1, fields: 0, parts: 2 },
}).single("file");
let uploadInProgress = false;

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.get("/health", (_req, res) => res.status(200).json({ ok: true }));
app.get("/assets/pdf.worker.min.mjs", (_req, res) => {
  res.type("text/javascript").sendFile(pdfWorker, { maxAge: "1h" });
});

app.use("/api", (_req, res, nextHandler) => {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
  });
  nextHandler();
});
app.all("/api/auth/*splat", toNodeHandler(auth));

const api = express.Router();
api.use(express.json({ limit: "8kb" }));
api.use(async (req, res, nextHandler) => {
  if (req.method !== "GET" && req.method !== "HEAD" && req.get("origin") !== config.APP_ORIGIN) {
    throw new AppError(403, "invalid_origin", "Open the workspace at its configured address and try again.");
  }

  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) throw new AppError(401, "sign_in_required", "Sign in to open your library.");
  res.locals.owner = session.user.id;
  nextHandler();
});

api.get("/library", async (_req, res) => {
  res.json(await getLibrary(res.locals.owner));
});

async function receiveUpload(req: Request, res: Response, replacing?: string) {
  if (uploadInProgress) {
    throw new AppError(429, "uploads_busy", "Another upload is in progress. Try again in a moment.");
  }

  uploadInProgress = true;
  try {
    await new Promise<void>((resolve, reject) => {
      multipart(req, res, (error) => error ? reject(error) : resolve());
    });

    const file = req.file;
    if (file && file.size > MAX_PDF_BYTES) {
      throw new AppError(413, "LIMIT_FILE_SIZE", `This PDF exceeds the ${MAX_PDF_SIZE_MB} MB limit.`);
    }
    if (!file) throw new AppError(400, "invalid_pdf", "Choose a valid PDF file.");

    const handle = await open(file.path, "r");
    try {
      const prefix = Buffer.alloc(1_024);
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
      if (!prefix.subarray(0, bytesRead).includes(Buffer.from("%PDF-"))) {
        throw new AppError(400, "invalid_pdf", "Choose a valid PDF file.");
      }

      const filename = file.originalname.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 180) || "Document.pdf";
      const chunks = handle.createReadStream({ start: 0, autoClose: false, highWaterMark: PDF_PART_BYTES });
      try {
        const id = await queuePdf(res.locals.owner, filename, chunks, replacing);
        res.status(202).json({ id });
      } finally {
        chunks.destroy();
      }
    } finally {
      await handle.close();
    }
  } finally {
    if (req.file?.path) await rm(req.file.path, { force: true }).catch(() => {
      console.error("Could not remove a temporary upload.");
    });
    uploadInProgress = false;
  }
}

api.post("/documents", async (req, res) => receiveUpload(req, res));
api.post("/documents/:id/replacement", async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) throw new AppError(404, "not_found", "Document not found.");
  await receiveUpload(req, res, id.data);
});
api.delete("/documents/:id", async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) throw new AppError(404, "not_found", "Document not found.");
  res.json({ revision: await removeDocument(res.locals.owner, id.data) });
});

api.get("/sources/:versionId", async (req, res) => {
  const id = uuid.safeParse(req.params.versionId);
  if (!id.success) throw new AppError(404, "not_found", "Source not found.");
  const served = await withPdf(res.locals.owner, id.data, null, async (size, parts) => {
    res.type("application/pdf").set({ "Content-Disposition": "inline", "Content-Length": String(size) });
    await pipeline(Readable.from(parts), res);
    return true;
  });
  if (!served) throw new AppError(404, "not_found", "This source is no longer available.");
});

api.post("/chat", async (req, res) => {
  const parsed = question.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, "invalid_question", "Enter a question between 1 and 1,000 characters.");
  }
  try {
    res.json(await ask(res.locals.owner, parsed.data.question));
  } catch (error) {
    if (error instanceof AppError) throw error;
    const status = typeof error === "object" && error && "status" in error ? error.status : undefined;
    console.error("Answer request failed.", { status: status ?? "unavailable" });
    throw new AppError(503, "answer_unavailable", "Could not generate an answer. Try again in a moment.");
  }
});

api.use((_req, res) => res.status(404).json({ code: "not_found", error: "Route not found." }));
app.use("/api", api);

const handleError: express.ErrorRequestHandler = (error: unknown, _req, res, nextHandler) => {
  if (res.headersSent) {
    nextHandler(error);
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ code: error.code, error: error.message });
    return;
  }
  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({
      code: error.code,
      error: tooLarge ? `This PDF exceeds the ${MAX_PDF_SIZE_MB} MB limit.` : "Upload a single PDF file.",
    });
    return;
  }
  if (error instanceof SyntaxError && "status" in error && error.status === 400) {
    res.status(400).json({ code: "invalid_body", error: "Invalid request body." });
    return;
  }
  if (error instanceof Error && "status" in error && error.status === 413) {
    res.status(413).json({ code: "invalid_body", error: "The request is too large." });
    return;
  }
  console.error("Unexpected application error.", error instanceof Error ? error.name : "UnknownError");
  res.status(500).json({ code: "unexpected_error", error: "Something went wrong. Try again in a moment." });
};
app.use(handleError);

await prepareDatabase();
await frontend.prepare();
const renderPage = frontend.getRequestHandler();
app.use((req, res) => renderPage(req, res));
const server = createServer(app);
server.listen(config.PORT, config.HOST, () => {
  console.log("Document chat is listening on port " + config.PORT);
});

const stopWorker = startWorker();
async function shutdown() {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all([closed, stopWorker()]);
  await db.end();
  await rm(uploadDirectory, { recursive: true, force: true });
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
