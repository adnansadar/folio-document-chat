import type { PoolClient } from "pg";
import { transaction } from "./db";

export const PDF_PART_BYTES = 2 * 1024 * 1024;

export async function storePdf(client: PoolClient, versionId: string, chunks: AsyncIterable<Buffer>) {
  let ordinal = 0;
  for await (const chunk of chunks) {
    await client.query("INSERT INTO pdf_parts (version_id, ordinal, bytes) VALUES ($1, $2, $3)",
      [versionId, ordinal++, chunk]);
  }
}

async function* readParts(client: PoolClient, versionId: string, legacySize: number, partCount: number) {
  for (let ordinal = 0; ordinal < partCount; ordinal++) {
    const { rows } = legacySize
      ? await client.query<{ bytes: Buffer }>(`
        SELECT substring(pdf FROM $2::integer FOR $3::integer) AS bytes FROM document_versions WHERE id = $1
      `, [versionId, ordinal * PDF_PART_BYTES + 1, PDF_PART_BYTES])
      : await client.query<{ bytes: Buffer }>(
        "SELECT bytes FROM pdf_parts WHERE version_id = $1 AND ordinal = $2", [versionId, ordinal],
      );
    yield rows[0].bytes;
  }
}

export async function withPdf<T>(
  owner: string,
  versionId: string,
  claimToken: string | null,
  read: (size: number, parts: AsyncIterable<Buffer>) => Promise<T>,
): Promise<T | undefined> {
  return transaction(async (client) => {
    // Keep authorization, version metadata and bytes in the same snapshot.
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query<{ legacy_size: number; size: number; part_count: number }>(`
      SELECT octet_length(v.pdf) AS legacy_size,
        coalesce(sum(octet_length(p.bytes)), 0)::integer AS size,
        count(p.ordinal)::integer AS part_count
      FROM document_versions v JOIN documents d ON d.id = v.document_id
      LEFT JOIN pdf_parts p ON p.version_id = v.id
      WHERE d.owner_id = $1 AND v.id = $2 AND (
        ($3::uuid IS NULL AND d.active_version_id = v.id AND v.status = 'ready') OR v.claim_token = $3::uuid
      ) GROUP BY v.id
    `, [owner, versionId, claimToken]);
    const file = rows[0];
    if (!file) return;
    const partCount = file.legacy_size ? Math.ceil(file.legacy_size / PDF_PART_BYTES) : file.part_count;
    if (partCount) {
      return read(file.legacy_size || file.size, readParts(client, versionId, file.legacy_size, partCount));
    }
  });
}

export async function readPdf(owner: string, versionId: string, claimToken: string): Promise<Buffer | undefined> {
  return withPdf(owner, versionId, claimToken, async (size, parts) => {
    const pdf = Buffer.alloc(size);
    let offset = 0;
    for await (const part of parts) offset += part.copy(pdf, offset);
    return pdf;
  });
}
