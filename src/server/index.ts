import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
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
import { prepareDatabase } from "./schema";
import { startWorker } from "./worker";
import { MAX_PDF_BYTES, MAX_QUESTION_LENGTH } from "../shared/contracts";

const app = express();
const dev = config.NODE_ENV !== "production";
const frontend = next({ dev, hostname: config.HOST, port: config.PORT, webpack: true });
const pdfWorker = fileURLToPath(import.meta.resolve("pdfjs-dist/build/pdf.worker.min.mjs"));
const uuid = z.uuid();
const question = z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) });
const multipart = multer({
  limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 0, parts: 2 },
}).single("file");
let activeUploads = 0;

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
  if (activeUploads >= 4) {
    throw new AppError(429, "uploads_busy", "Several uploads are in progress. Try again in a moment.");
  }

  activeUploads++;
  try {
    await new Promise<void>((resolve, reject) => {
      multipart(req, res, (error) => error ? reject(error) : resolve());
    });

    const file = req.file;
    if (!file || !file.buffer.subarray(0, 1_024).includes(Buffer.from("%PDF-"))) {
      throw new AppError(400, "invalid_pdf", "Choose a valid PDF file.");
    }

    const filename = file.originalname.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 180) || "Document.pdf";
    const id = await queuePdf(res.locals.owner, filename, file.buffer, replacing);
    res.status(202).json({ id });
  } finally {
    activeUploads--;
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
  const { rows } = await db.query<{ pdf: Buffer }>(`
    SELECT v.pdf FROM documents d JOIN document_versions v ON v.id = d.active_version_id
    WHERE d.owner_id = $1 AND v.id = $2 AND v.status = 'ready'
  `, [res.locals.owner, id.data]);
  if (!rows.length) throw new AppError(404, "not_found", "This source is no longer available.");

  res.type("application/pdf").set("Content-Disposition", "inline").send(rows[0].pdf);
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
      error: tooLarge ? "This PDF exceeds the 10 MB limit." : "Upload a single PDF file.",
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
  server.close();
  await stopWorker();
  await db.end();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
