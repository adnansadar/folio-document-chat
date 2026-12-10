import type { Answer, Citation } from "../shared/contracts";
import { db, transaction } from "./db";
import { AppError } from "./errors";
import { bumpUsage } from "./library";
import { embed, answerQuestion } from "./model";
import { requestedPage } from "./page-reference";

type EvidenceRow = {
  version_id: string;
  filename: string;
  page: number;
  content: string;
};

export async function ask(owner: string, question: string): Promise<{ revision: string; answer: Answer }> {
  const initial = await db.query<{ revision: string; ready: boolean }>(`
    SELECT revision::text, EXISTS (
      SELECT 1 FROM documents WHERE owner_id = $1 AND active_version_id IS NOT NULL
    ) AS ready FROM libraries WHERE owner_id = $1
  `, [owner]);
  if (!initial.rows[0]?.ready) {
    throw new AppError(409, "no_ready_documents", "Upload a PDF and wait until it is ready before asking a question.");
  }
  const revision = initial.rows[0].revision;

  await transaction(async (client) => {
    await bumpUsage(client, "chat:global", 24, 150);
    await bumpUsage(client, "chat:" + owner, 1, 20);
  });

  const page = requestedPage(question);
  const [vector] = await embed([question]);
  const { rows } = await db.query<EvidenceRow>(`
    WITH query AS (
      SELECT to_tsquery('english', replace(plainto_tsquery('english', $2)::text, ' & ', ' | ')) AS terms
    ), candidates AS (
      SELECT p.version_id, p.ordinal, p.page, p.content, v.filename,
        1 - (p.embedding <=> $3::vector) AS similarity,
        ts_rank_cd(p.terms, query.terms) AS term_score
      FROM documents d
      JOIN document_versions v ON v.id = d.active_version_id AND v.status = 'ready'
      JOIN passages p ON p.version_id = v.id
      CROSS JOIN query
      WHERE d.owner_id = $1
        AND ($4::integer IS NULL OR p.page = $4)
        AND ($5::text IS NULL OR strpos(
          ' ' || trim(regexp_replace(lower(v.filename), '[^[:alnum:]]+', ' ', 'g')) || ' ',
          ' ' || $5 || ' '
        ) > 0)
    ), ranked AS (
      SELECT *,
        row_number() OVER (ORDER BY similarity DESC NULLS LAST, version_id, ordinal) AS vector_rank,
        row_number() OVER (ORDER BY term_score DESC, version_id, ordinal) AS text_rank
      FROM candidates
    )
    SELECT version_id, filename, page, content
    FROM ranked
    WHERE $4::integer IS NOT NULL OR similarity >= 0.2 OR term_score > 0
    ORDER BY (CASE WHEN $4::integer IS NOT NULL OR similarity >= 0.2 THEN 1.0 / (20 + vector_rank) ELSE 0 END)
      + (CASE WHEN term_score > 0 THEN 1.0 / (20 + text_rank) ELSE 0 END) DESC,
      version_id, ordinal
    LIMIT 8
  `, [owner, question, JSON.stringify(vector), page?.page ?? null, page?.filenameHint ?? null]);

  const evidence: Citation[] = rows.map((row, index) => ({
    id: String(index + 1),
    versionId: row.version_id,
    filename: row.filename,
    page: row.page,
    excerpt: row.content,
  }));

  const answer = await answerQuestion(question, evidence);
  const current = await db.query<{ revision: string }>(
    "SELECT revision::text FROM libraries WHERE owner_id = $1", [owner],
  );
  if (current.rows[0]?.revision !== revision) {
    throw new AppError(409, "library_changed", "Your library changed while answering. Ask your question again.");
  }
  return { revision, answer };
}
