# Folio

Private PDF chat with answers linked to the document version and page that supports them. Built with TypeScript, Next.js, Tailwind CSS, Express, PostgreSQL with pgvector, and the OpenAI API.

## Reviewer demo

Open [Folio on Render](https://folio-documents.onrender.com/), create an account, and upload a PDF with selectable text. When the PDF shows **Ready**, ask a question and select its page citation to open the supporting passage and PDF page. The first visit after inactivity can take about a minute while the free instance wakes up.

The hosted smoke test used live OpenAI and synthetic PDFs. It covered signup, account isolation, a cited answer, replacement, deletion, an explicit page 2 question, and a 45.2 MiB, 450-page upload with a citation that opened page 437. After a confirmed spin-down, Folio reopened in about 40 seconds, reloaded the library, and answered the same page 437 question.

## Run locally

You’ll need Node 22.21+ and Docker with Compose.

1. Copy `.env.example` to `.env`.
2. Set `BETTER_AUTH_SECRET` to the output of `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and set `OPENAI_API_KEY`. Keep both values in `.env`.
3. Run `npm run local`. Open [http://localhost:3000](http://localhost:3000) and create an account.

For development with hot reload, run `docker compose up -d db`, `npm ci`, and `npm run dev`. The app initializes its schema on startup. Run `npm run typecheck` and `npm test` for local checks.

## Deploy to Render

Create a Neon database and copy its **direct, unpooled** connection string. Connect the repository as a Render Blueprint using `render.yaml`. Supply the Neon connection string for `DATABASE_URL` and an OpenAI API key for `OPENAI_API_KEY`. Render generates the auth secret and the app uses the Render service URL as its origin. Set `APP_ORIGIN` to an exact custom origin if you use a custom domain.

Render Free sleeps after 15 minutes without inbound traffic. The first request after idle can take about a minute. Indexing jobs are stored in Postgres and the worker checks them when the app wakes.

## How it works

- Better Auth stores sign-in sessions in Postgres. Express hosts authenticated APIs and Next.js serves the workspace from the same origin.
- The worker extracts page-bounded passages from a PDF, preserving rows in common text-based tables. It sends extracted text to OpenAI for embeddings. Retrieval combines cosine similarity with Postgres full-text search over only the signed-in account's active, ready PDFs.
- OpenAI receives the question and retrieved passages. Answers require evidence IDs from that request. The app builds each citation from the stored source, and PDF.js opens the corresponding page.
- A replacement becomes searchable in one transaction after indexing. That transaction removes the superseded version. Deleting a document removes its live PDF and passages together. A library revision invalidates in-flight answers across a replacement or deletion.

## Limits

The demo accepts up to five PDFs per account, 50 MB and 500 pages per file, with an additional cap on extracted text and shared model usage. The server handles one incoming upload at a time and stores and serves PDF bytes in chunks to bound memory use. It targets PDFs with selectable text and simple tables. Advanced table layouts can extract incorrectly. Scans need OCR before upload. Chat is ephemeral and each question is retrieved independently.

The app sends extracted text to OpenAI for embeddings and sends the question plus selected passages for answer generation. OpenAI receives content under its [API data controls](https://platform.openai.com/docs/guides/your-data). Live app deletion and provider retention have separate lifecycles.

## Trade-offs and risks

- Page-bounded retrieval gives reviewers a source they can inspect. It can miss evidence split across pages or buried in a complex table. A valid citation confirms where the passage came from. Review the passage before relying on the claim.
- This version focuses on selectable-text PDFs. OCR, other formats, and library sharing would add parsing and permissions work. Chat is ephemeral to keep the demo focused on the current library and avoid retaining past conversations.
- Render Free can restart or run out of memory on large PDFs. The hosted large-file check passed for its test document, and an earlier local regression run peaked at about 516 MiB. Peak hosted memory remains unmeasured. The viewer downloads the full PDF before rendering a page, so large source previews can take longer. A single worker and the shared model quota also constrain concurrent reviews.

## AI setup

See [CLAUDE.md](CLAUDE.md) for the AI-assisted workflow and a mistake caught during testing. [AGENTS.md](AGENTS.md) records project guidance for future coding sessions.
