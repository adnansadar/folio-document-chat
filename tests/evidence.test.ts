import assert from "node:assert/strict";
import test from "node:test";
import { validateAnswer } from "../src/server/grounding";
import { pageLines, pagePassages } from "../src/server/pdf";
import type { Citation } from "../src/shared/contracts";

const evidence: Citation = {
  id: "1", versionId: "stored-version", filename: "Policy.pdf",
  page: 4, excerpt: "Expense deadline | 30 days",
};

test("a valid claim uses the original stored evidence", () => {
  const result = validateAnswer({
    status: "answered",
    claims: [{ text: "  The deadline is 30 days. ", evidenceIds: ["1", "1"] }],
  }, [evidence]);
  assert.deepEqual(result, {
    status: "answered",
    claims: [{ text: "The deadline is 30 days.", citationIds: ["1"] }],
    citations: [evidence],
  });
});

test("an invented or missing evidence ID discards the answer", () => {
  for (const evidenceIds of [[], ["made-up"], ["1", "made-up"]]) {
    assert.deepEqual(validateAnswer({
      status: "answered",
      claims: [{ text: "An unsupported claim.", evidenceIds }],
    }, [evidence]), { status: "insufficient_evidence" });
  }
});

test("positioned PDF text keeps separate table columns on the same line", () => {
  const item = (str: string, x: number, y: number, width: number) => ({
    str, dir: "ltr", width, transform: [11, 0, 0, 11, x, y],
  });
  const lines = pageLines([
    item("30 days", 270, 600, 44),
    item("Expense type", 40, 640, 68),
    item("Required", 270, 560, 45),
    item("Expense deadline", 40, 599, 86),
    item("Submission window", 270, 640, 99),
    item("Receipt", 40, 560, 34),
  ]);
  assert.deepEqual(lines, [
    "Expense type | Submission window",
    "Expense deadline | 30 days",
    "Receipt | Required",
  ]);
  assert.deepEqual(pagePassages(4, lines), [{ page: 4, content: lines.join("\n") }]);
});
