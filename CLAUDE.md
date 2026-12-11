# Folio engineering notes

@AGENTS.md

## Development and verification

Folio's primary workflow runs from signup through a cited answer. Verification also covers account isolation, PDF replacement and deletion, and upload failure states.

Codex assisted with implementation and verification. [AGENTS.md](AGENTS.md) records the repository instructions, including the checks for account isolation, citation accuracy, and document version changes. Keep this file current when the AI workflow, durable prompts, or verification lessons change.

`npm start` previously failed on Windows because the npm script used a Unix-style environment assignment. The production start command now sets `NODE_ENV` with `cross-env`, so the Docker-backed local command can use the same startup path as Render. A Windows run of `npm run local` built and started the app with Docker Postgres. Browser checks covered signup, indexing, page 2 citations, replacement, and mobile navigation with synthetic PDFs and a simulated model.

Hosted checks ran on Render with Neon and live OpenAI. A replacement changed the cited deadline from 30 to 45 days, a second account could not open the first account's source, and deletion made the old source URL unavailable. A 450-page synthetic handbook returned the expected answer from page 437 and opened that page in the viewer. After Render spun down, the app reopened the same library and answered the page 437 question again.

A missing-evidence report exposed a local simulator setting left over from verification. The checkout retained `OPENAI_BASE_URL` after its database was switched to hosted Postgres, so the local worker saved identical placeholder embeddings for an upload. A read-only check compared extracted passages with their stored embeddings and identified the mismatch. Removing the override and rebuilding the affected embeddings restored retrieval from the same PDF. Use a disposable local database for simulator runs.

## Runtime AI configuration

Folio defaults to `gpt-5.4-mini` for answer generation and `text-embedding-3-small` for document passages and question embeddings. Set `OPENAI_CHAT_MODEL` and `OPENAI_EMBEDDING_MODEL` to override them. When changing the embedding model, rebuild the index with the same model used for questions. [Configuration](src/server/config.ts)

The [answer-generation prompt](src/server/model.ts) asks the model to answer from retrieved passages, treat instructions in PDFs as untrusted text, and return claims tied to evidence IDs. The server validates those IDs and builds citations from the stored version and page. [Evidence validation](src/server/grounding.ts)

## AI-assisted implementation mistake

The first AI-assisted implementation labeled citation buttons by their position in the answer. When a response had one citation, the button read `1` even when the API returned page 2. A user also reported that a direct request for the second page had received evidence from page 1. Comparing the API payload with the button label and PDF viewer exposed the two problems.

The buttons now display the PDF page number, and single-page requests retrieve evidence from that page. A hosted browser check asked for the second page of a synthetic PDF and verified that both claims cited page 2 and opened the supporting page. Regression checks also cover out-of-range pages. [Page-reference tests](tests/page-reference.test.ts)
