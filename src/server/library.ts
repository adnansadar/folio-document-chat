import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Library, LibraryDocument } from "../shared/contracts";
import { MAX_DOCUMENTS } from "../shared/contracts";
import { db, transaction } from "./db";
import { AppError } from "./errors";
import { storePdf } from "./pdf-storage";

type DatabaseStatus = "queued" | "processing" | "ready" | "failed";
type LibraryRow = {
  revision: string;
  id: string | null;
  filename: string | null;
  status: DatabaseStatus | null;
  page_count: number | null;
  error: string | null;
  pending_filename: string | null;
  pending_status: DatabaseStatus | null;
  pending_error: string | null;
};

export async function getLibrary(owner: string): Promise<Library> {
  const { rows } = await db.query<LibraryRow>(`
    SELECT l.revision::text, d.id,
      coalesce(active.filename, pending.filename) AS filename,
      coalesce(active.status, pending.status) AS status, active.page_count,
      CASE WHEN active.id IS NULL THEN pending.error END AS error,
      CASE WHEN active.id IS NOT NULL THEN pending.filename END AS pending_filename,
      pending.status AS pending_status, pending.error AS pending_error
    FROM libraries l
    LEFT JOIN documents d ON d.owner_id = l.owner_id
    LEFT JOIN document_versions active ON active.id = d.active_version_id
    LEFT JOIN LATERAL (
      SELECT id, filename, status, error FROM document_versions
      WHERE document_id = d.id AND id IS DISTINCT FROM d.active_version_id
      ORDER BY created_at DESC LIMIT 1
    ) pending ON true
    WHERE l.owner_id = $1
    ORDER BY d.created_at DESC, d.id
  `, [owner]);

  const documents: LibraryDocument[] = [];
  for (const row of rows) {
    if (!row.id || !row.filename || !row.status) continue;
    documents.push({
      id: row.id,
      filename: row.filename,
      status: row.status === "queued" ? "processing" : row.status,
      pages: row.page_count,
      error: row.error,
      replacement: row.pending_filename ? {
        filename: row.pending_filename,
        status: row.pending_status === "failed" ? "failed" : "processing",
        error: row.pending_error,
      } : null,
    });
  }

  return { revision: rows[0]?.revision ?? "0", documents };
}

export async function bumpUsage(client: PoolClient, key: string, hours: number, limit: number) {
  const result = await client.query(`
    INSERT INTO usage_buckets (key, expires_at, count)
    VALUES ($1, now() + make_interval(hours => $2), 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN usage_buckets.expires_at <= now() THEN 1 ELSE usage_buckets.count + 1 END,
      expires_at = CASE WHEN usage_buckets.expires_at <= now() THEN EXCLUDED.expires_at ELSE usage_buckets.expires_at END
    WHERE usage_buckets.expires_at <= now() OR usage_buckets.count < $3
  `, [key, hours, limit]);
  if (!result.rowCount) {
    throw new AppError(429, "usage_limit", "The demo usage limit was reached. Try again later.");
  }
}

export async function queuePdf(owner: string, filename: string, chunks: AsyncIterable<Buffer>, replace?: string) {
  return transaction(async (client) => {
    await client.query("INSERT INTO libraries(owner_id) VALUES ($1) ON CONFLICT DO NOTHING", [owner]);
    await client.query("SELECT 1 FROM libraries WHERE owner_id = $1 FOR UPDATE", [owner]);
    const documentId = replace ?? randomUUID();

    if (replace) {
      const found = await client.query("SELECT 1 FROM documents WHERE id = $1 AND owner_id = $2", [replace, owner]);
      if (!found.rowCount) throw new AppError(404, "not_found", "Document not found.");

      const existingJob = await client.query(`
        SELECT 1 FROM document_versions WHERE document_id = $1 AND status IN ('queued', 'processing')
      `, [replace]);
      if (existingJob.rowCount) {
        throw new AppError(409, "already_processing", "Wait for the current upload to finish before replacing it.");
      }

      await client.query("DELETE FROM document_versions WHERE document_id = $1 AND status = 'failed'", [replace]);
    } else {
      const { rows } = await client.query<{ count: number }>(
        "SELECT count(*)::integer AS count FROM documents WHERE owner_id = $1", [owner],
      );
      if (rows[0].count >= MAX_DOCUMENTS) {
        throw new AppError(409, "library_limit", "Your library can hold up to 5 PDFs. Delete or replace a PDF first.");
      }
      await client.query("INSERT INTO documents (id, owner_id) VALUES ($1, $2)", [documentId, owner]);
    }

    await bumpUsage(client, "uploads:global", 24, 30);
    await bumpUsage(client, "uploads:" + owner, 24, 12);
    const versionId = randomUUID();
    await client.query(`
      INSERT INTO document_versions(id, document_id, filename, pdf) VALUES ($1, $2, $3, ''::bytea)
    `, [versionId, documentId, filename]);
    await storePdf(client, versionId, chunks);
    return documentId;
  });
}

export async function removeDocument(owner: string, documentId: string) {
  return transaction(async (client) => {
    await client.query("SELECT 1 FROM libraries WHERE owner_id = $1 FOR UPDATE", [owner]);
    const result = await client.query(`
      DELETE FROM documents WHERE id = $1 AND owner_id = $2
    `, [documentId, owner]);
    if (!result.rowCount) throw new AppError(404, "not_found", "Document not found.");

    const { rows } = await client.query<{ revision: string }>(`
      UPDATE libraries SET revision = revision + 1 WHERE owner_id = $1 RETURNING revision::text
    `, [owner]);
    return rows[0].revision;
  });
}
