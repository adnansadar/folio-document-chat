import { z } from "zod";
import type { Answer, Citation } from "../shared/contracts";

export const outputSchema = z.object({
  status: z.enum(["answered", "insufficient_evidence"]),
  claims: z.array(z.object({ text: z.string(), evidenceIds: z.array(z.string()) })),
});

export function validateAnswer(output: z.infer<typeof outputSchema>, evidence: Citation[]): Answer {
  const insufficient = { status: "insufficient_evidence" } as const;
  if (output.status === "insufficient_evidence" || !output.claims.length || output.claims.length > 6) {
    return insufficient;
  }

  const byId = new Map(evidence.map((item) => [item.id, item]));
  const claims = output.claims.map((claim) => ({
    text: claim.text.trim(),
    citationIds: [...new Set(claim.evidenceIds)],
  }));
  if (claims.some((claim) => !claim.text || claim.text.length > 1_500 ||
    !claim.citationIds.length || claim.citationIds.some((id) => !byId.has(id)))) {
    return insufficient;
  }

  const citations: Citation[] = [];
  for (const id of new Set(claims.flatMap((claim) => claim.citationIds))) {
    const item = byId.get(id);
    if (item) citations.push(item);
  }
  return { status: "answered", claims, citations };
}
