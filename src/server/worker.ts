import { randomUUID } from "node:crypto";
import { db, transaction } from "./db";
import { UnreadablePdf } from "./errors";
import { embed } from "./model";
import { readPdf } from "./pdf-storage";
import { extractPdf, type Passage } from "./pdf";

const EMBEDDING_BATCH_SIZE = 32;

type Job = {
  id: string;
  document_id: string;
  owner_id: string;
  attempts: number;
  claim_token: string;
};

async function claimJob(): Promise<Job | undefined> {
  const { rows } = await db.query<Job>(`
    WITH job AS (
      SELECT id FROM document_versions
      WHERE status IN ('queued', 'processing') AND available_at <= now()
      ORDER BY available_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE document_versions v
      SET status = 'processing', attempts = attempts + 1, claim_token = $1,
          available_at = now() + interval '3 minutes'
    FROM job, documents d
    WHERE v.id = job.id AND d.id = v.document_id
    RETURNING v.id, v.document_id, v.attempts, v.claim_token, d.owner_id
  `, [randomUUID()]);

  return rows[0];
}

async function renew(job: Job): Promise<boolean> {
  const result = await db.query(`
    UPDATE document_versions SET available_at = now() + interval '3 minutes'
    WHERE id = $1 AND claim_token = $2
  `, [job.id, job.claim_token]);
  return Boolean(result.rowCount);
}

async function finalizeJob(job: Job, pages: number, passages: Passage[], vectors: number[][]) {
  await transaction(async (client) => {
    await client.query("SELECT 1 FROM libraries WHERE owner_id = $1 FOR UPDATE", [job.owner_id]);
    const locked = await client.query<{ active_version_id: string | null }>(`
      SELECT d.active_version_id FROM documents d
      JOIN document_versions v ON v.document_id = d.id
      WHERE d.id = $1 AND v.id = $2 AND v.claim_token = $3
      FOR UPDATE OF d, v
    `, [job.document_id, job.id, job.claim_token]);
    if (!locked.rowCount) return;

    for (let start = 0; start < passages.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = passages.slice(start, start + EMBEDDING_BATCH_SIZE);
      const embeddings = vectors.slice(start, start + EMBEDDING_BATCH_SIZE);
      await client.query(`
        INSERT INTO passages(version_id, ordinal, page, content, embedding)
        SELECT $1, ($2::integer + ordinal)::integer, page, content, embedding::vector
        FROM unnest($3::integer[], $4::text[], $5::text[])
             WITH ORDINALITY AS batch(page, content, embedding, ordinal)
      `, [job.id, start, batch.map((item) => item.page), batch.map((item) => item.content),
        embeddings.map((vector) => JSON.stringify(vector))]);
    }
    await client.query(`
      UPDATE document_versions SET status = 'ready', page_count = $2, claim_token = NULL WHERE id = $1
    `, [job.id, pages]);
    await client.query("UPDATE documents SET active_version_id = $2 WHERE id = $1", [job.document_id, job.id]);

    if (locked.rows[0].active_version_id) {
      await client.query("DELETE FROM document_versions WHERE document_id = $1 AND id <> $2", [job.document_id, job.id]);
      await client.query("UPDATE libraries SET revision = revision + 1 WHERE owner_id = $1", [job.owner_id]);
    }
  });
}

async function processJob(job: Job) {
  try {
    if (job.attempts > 2) {
      await db.query(`
        UPDATE document_versions SET status = 'failed', claim_token = NULL,
          error = 'Processing was interrupted. Try uploading the PDF again.'
        WHERE id = $1 AND claim_token = $2
      `, [job.id, job.claim_token]);
      return;
    }

    const extracted = await readPdf(job.owner_id, job.id, job.claim_token)
      .then((pdf) => pdf ? extractPdf(pdf) : undefined);
    if (!extracted) return;
    const { pages, passages } = extracted;
    const vectors: number[][] = [];
    for (let start = 0; start < passages.length; start += EMBEDDING_BATCH_SIZE) {
      if (!await renew(job)) return;
      const batch = passages.slice(start, start + EMBEDDING_BATCH_SIZE);
      vectors.push(...await embed(batch.map((passage) => passage.content)));
    }
    await finalizeJob(job, pages, passages, vectors);
  } catch (error) {
    const providerStatus = typeof error === "object" && error && "status" in error ? error.status : undefined;
    const permanent = error instanceof UnreadablePdf || providerStatus === 401 || providerStatus === 403;
    if (!permanent && job.attempts < 2) {
      await db.query(`
        UPDATE document_versions SET status = 'queued', claim_token = NULL, available_at = now() + interval '8 seconds'
        WHERE id = $1 AND claim_token = $2
      `, [job.id, job.claim_token]);
      return;
    }

    if (!(error instanceof UnreadablePdf)) {
      console.error("PDF indexing failed.", { status: providerStatus ?? "unavailable" });
    }
    const message = error instanceof UnreadablePdf
      ? error.message : "Indexing is temporarily unavailable. Try uploading the PDF again.";
    await db.query(`
      UPDATE document_versions SET status = 'failed', error = $3, claim_token = NULL
      WHERE id = $1 AND claim_token = $2
    `, [job.id, job.claim_token, message]);
  }
}

export function startWorker() {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let pending: Promise<void> | undefined;

  function schedule(delay: number) {
    if (stopped) return;
    timer = setTimeout(() => {
      pending = (async () => {
        try {
          const job = await claimJob();
          if (job) await processJob(job);
          schedule(job ? 0 : 2_000);
        } catch {
          console.error("Index worker could not access its queue.");
          schedule(5_000);
        }
      })();
    }, delay);
    timer.unref();
  }

  schedule(0);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}
