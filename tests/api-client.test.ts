import assert from "node:assert/strict";
import test from "node:test";
import { readApiResponse } from "../src/components/api-client";

test("a plain-text gateway error uses the upload message", async () => {
  const response = new Response("upstream connect error or disconnect/reset before headers", { status: 503 });
  await assert.rejects(readApiResponse(response, "Could not confirm the upload."), {
    code: "request_failed", message: "Could not confirm the upload.",
  });
});

test("an upload validation error keeps the server's message", async () => {
  const response = Response.json({ code: "invalid_pdf", error: "Choose a valid PDF file." }, { status: 400 });
  await assert.rejects(readApiResponse(response), { code: "invalid_pdf", message: "Choose a valid PDF file." });
});

test("an HTML gateway rejection reports the request size limit", async () => {
  const response = new Response("<h1>Request too large</h1>", {
    status: 413, headers: { "content-type": "text/html" },
  });
  await assert.rejects(readApiResponse(response), { code: "request_too_large" });
});

test("a malformed reply cannot look like a successful upload", async () => {
  const response = new Response("invalid JSON", {
    status: 202, headers: { "content-type": "application/json" },
  });
  await assert.rejects(readApiResponse(response), { code: "request_failed" });
});
