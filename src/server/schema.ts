import { getMigrations } from "better-auth/db/migration";
import { auth } from "./auth";
import { db } from "./db";

const schema = `
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS libraries (
  owner_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES libraries(owner_id) ON DELETE CASCADE,
  active_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS documents_owner_idx ON documents(owner_id);

CREATE TABLE IF NOT EXISTS document_versions (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  filename text NOT NULL,
  pdf bytea NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  page_count integer,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  claim_token uuid,
  available_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_versions_document_idx ON document_versions(document_id);
CREATE INDEX IF NOT EXISTS document_versions_work_idx ON document_versions(available_at)
  WHERE status IN ('queued', 'processing');

CREATE TABLE IF NOT EXISTS pdf_parts (
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  ordinal integer NOT NULL,
  bytes bytea NOT NULL,
  PRIMARY KEY (version_id, ordinal)
);

CREATE TABLE IF NOT EXISTS passages (
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  ordinal integer NOT NULL,
  page integer NOT NULL CHECK (page > 0),
  content text NOT NULL,
  terms tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding vector(1536) NOT NULL,
  PRIMARY KEY (version_id, ordinal)
);

CREATE TABLE IF NOT EXISTS usage_buckets (
  key text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  count integer NOT NULL
);
`;

export async function prepareDatabase() {
  const lock = await db.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(7162347)");
    const migrations = await getMigrations(auth.options);
    await migrations.runMigrations();
    await lock.query(schema);
  } finally {
    try {
      await lock.query("SELECT pg_advisory_unlock(7162347)");
    } finally {
      lock.release();
    }
  }
}
