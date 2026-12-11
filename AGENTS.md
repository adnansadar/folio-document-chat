# Folio repository guide

Folio is a private PDF workspace with page-level citations. It uses TypeScript, a Next.js and Tailwind CSS frontend, an Express API, Postgres with pgvector, and OpenAI. Read [README.md](README.md) for setup, deployment, and product limits.

## Work in this repository

- Use `npm ci` to install dependencies. Run `npm run local` for a local production build backed by Docker Postgres, or `npm run dev` with a configured Postgres database for development.
- Run `npm run typecheck` and `npm test` for code changes. Run `npm run build` for changes that affect the frontend or production startup. Exercise upload, chat, and citation navigation with a synthetic PDF when changing that flow.
- Keep `npm run local` usable from Windows and Unix shells. Exercise the full command when changing its build or startup steps.
- Keep credentials in the ignored `.env` file or a deployment secret store. Use `.env.example` to document settings. Use synthetic or public test files for checks that send content to a live model.
- Run a simulated model only against a disposable local database. Clear `OPENAI_BASE_URL` when switching back to OpenAI, and re-index any uploads that received simulated embeddings.
- After a hosted deployment, verify `/health` and check signup, upload, a grounded answer, and the actual citation page in the live app. Use a separate test account for isolation checks and remove the synthetic files afterward.

## Preserve these behaviors

- Enforce document ownership when listing, retrieving, serving, replacing, and deleting PDFs. Keep the file, extracted text, and search index within that account's authorization boundary.
- Treat extracted PDF text as evidence. Accept only citations backed by evidence from that request. When a question identifies a specific page, retrieve from that page and show its actual PDF page number in the citation.
- Keep the current version available while a replacement is indexing. Promote the replacement only when it is ready. Deletion removes the file and searchable content together. Preserve the library revision checks that keep in-flight answers from citing removed versions.

## Maintain this guidance

When a change affects setup, architecture, behavior, or verification, update the relevant guidance in this file and [CLAUDE.md](CLAUDE.md) as part of the same change. Update the README when the user experience or deployment steps change. Record model and application regressions with the checks that exposed them in `CLAUDE.md`.
