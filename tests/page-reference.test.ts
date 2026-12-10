import assert from "node:assert/strict";
import test from "node:test";
import { requestedPage } from "../src/server/page-reference";

test("recognizes an ordinal page and a named PDF", () => {
  assert.deepEqual(requestedPage("summarize the 2nd page of virallens pdf"), {
    page: 2, filenameHint: "virallens",
  });
  assert.deepEqual(requestedPage("What does page 2 of the ViralLens_Take-Home.pdf say?"), {
    page: 2, filenameHint: "virallens take home",
  });
});

test("recognizes page numbers without requiring a file name", () => {
  for (const question of ["summarize page 2", "summarize the second page of the PDF"]) {
    assert.deepEqual(requestedPage(question), { page: 2, filenameHint: null });
  }
});

test("leaves ordinary questions and output length requests unscoped", () => {
  assert.equal(requestedPage("What should the demo video include?"), null);
  assert.equal(requestedPage("Write a 2 page summary"), null);
});

test("does not narrow a multi-page question to just its first reference", () => {
  assert.equal(requestedPage("Compare page 1 with the 2nd page"), null);
  assert.equal(requestedPage("Summarize page 2 through 4"), null);
});

test("keeps an out-of-range page request scoped to no available page", () => {
  assert.deepEqual(requestedPage("What does page 501 say?"), { page: 0, filenameHint: null });
});
