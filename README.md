# Folio

Folio is a private PDF workspace. Upload documents, ask questions in plain language, and follow each citation to the passage and exact PDF page that supports the answer.

**[Open Folio](https://folio-documents.onrender.com/)**

## Getting started

1. Create an account and upload a PDF with selectable text.
2. Wait for the document to show **Ready**, then ask a question.
3. Select a page citation to read the supporting excerpt and open the PDF page.

You can replace a PDF when a new version is available. The current version remains searchable while the replacement indexes. The first visit after inactivity can take about a minute while the hosted instance wakes up.

## Run locally

You’ll need Node 22.21+ and Docker with Compose.

1. Copy `.env.example` to `.env`.
2. Set `BETTER_AUTH_SECRET` to the output of `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and set `OPENAI_API_KEY`. Keep both values in `.env`.
3. Run `npm run local`. Open [http://localhost:3000](http://localhost:3000) and create an account.

For development with hot reload, run `docker compose up -d db`, `npm ci`, and `npm run dev`. The app initializes its schema on startup. Run `npm run typecheck` and `npm test` for local checks.

## Deploy to Render

Create a Neon database and copy its **direct, unpooled** connection string. Connect the repository as a Render Blueprint using `render.yaml`. Supply the Neon connection string for `DATABASE_URL` and an OpenAI API key for `OPENAI_API_KEY`. Render generates the auth secret and the app uses the Render service URL as its origin. Set `APP_ORIGIN` to an exact custom origin if you use a custom domain.

Render Free sleeps after 15 minutes without inbound traffic. The first request after idle can take about a minute. Indexing jobs are stored in Postgres and the worker checks them when the app wakes.

## Architecture

Folio uses TypeScript, Next.js, Tailwind CSS, Express, PostgreSQL with pgvector, and the OpenAI API.

- Better Auth stores sign-in sessions in Postgres. Express hosts authenticated APIs and Next.js serves the workspace from the same origin.
- The worker extracts page-bounded passages from a PDF, preserving rows in common text-based tables. It sends extracted text to OpenAI for embeddings. Retrieval combines cosine similarity with Postgres full-text search over only the signed-in account's active, ready PDFs.
- OpenAI receives the question and retrieved passages. Answers require evidence IDs from that request. The app builds each citation from the stored source, and PDF.js opens the corresponding page.
- A replacement becomes searchable in one transaction after indexing. That transaction removes the superseded version. Deleting a document removes its live PDF and passages together. A library revision invalidates in-flight answers across a replacement or deletion.

## Limits

Folio accepts up to five PDFs per account, 50 MiB and 500 pages per file, with additional limits on extracted text and shared model usage.

## Design decisions and trade-offs

- **Citations point to an exact version and page.** Each claim must reference evidence from the current request. The app returns an insufficient-evidence result when it cannot support an answer. Page-bounded retrieval makes the evidence easy to inspect and can miss material that spans pages.
- **Replacement waits for a ready index.** Users can keep querying the current version while the replacement processes. Both versions occupy storage until the switch succeeds. The switch retires the old version and invalidates in-flight answers tied to it.
- **A single service and database simplify deployment.** Express and Next.js share one origin, and Postgres stores PDF bytes, passages, vectors, and indexing jobs. Keeping document data together makes replacement and deletion transactional. Database storage grows with uploads, and indexing shares resources with the web app.

## Scope and deferred features

- **OCR and additional file formats.** The current pipeline targets selectable text and common tables in PDFs. OCR adds image processing and recognition errors, and other formats need their own parsing and source navigation. Scans need OCR before upload.
- **Shared libraries.** Libraries are private to individual accounts. Sharing would need roles, invitations, and access revocation across files, search results, and citations.
- **Saved chat history and conversational follow-ups.** Each question runs independently. Keeping chat ephemeral limits retention and avoids maintaining answers that cite deleted or superseded files.

## Biggest risks

- **Answer accuracy.** The model can misread a table, miss evidence, or follow instructions embedded in a PDF. Folio treats document text as untrusted, checks citation IDs against retrieved passages, and exposes the original source for inspection.
- **Privacy and retention.** The same account boundary protects PDFs, passages, and embeddings. Folio sends extracted text to OpenAI for embeddings and sends the question plus selected passages for answer generation. Deleting a document removes it from the live app. Provider retention follows separate rules. [OpenAI API data controls](https://platform.openai.com/docs/guides/your-data)
- **Availability and capacity.** The web server and worker share memory on Render Free. An out-of-memory restart occurred during hosted testing. The server stores and serves bytes in chunks, but indexing reads the full PDF into memory and the viewer downloads it before rendering a page. A single worker and shared model quota limit concurrent usage.

## Verification

Hosted checks covered signup, account isolation, citations, replacement, deletion, and recovery after spin-down. A 45.2 MiB, 450-page PDF indexed successfully and opened its cited page.

## AI setup

See [CLAUDE.md](CLAUDE.md) for the AI-assisted workflow, model settings, prompt, and a concrete mistake caught during testing. [AGENTS.md](AGENTS.md) contains the development and verification instructions.
