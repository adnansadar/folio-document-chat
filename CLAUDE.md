# Folio AI-assisted development

@AGENTS.md

## Assessment workflow

Codex helped develop this take-home from requirements through product scope, UI, system design, and implementation. The work was guided by the assessment brief and the user's decisions. We started with one reviewer flow from signup through a cited answer, then verified account isolation, PDF replacement, deletion, and failure states.

The implementation instructions for future sessions live in `AGENTS.md`. Keep this file current when the AI workflow, durable prompts, or verification lessons change.

During the publishing handoff, `npm start` failed on Windows because the npm script used a Unix-style environment assignment. The production start command now sets `NODE_ENV` with `cross-env`, so the Docker-backed local command can use the same startup path as Render. A Windows run of `npm run local` built and started the app with Docker Postgres. The in-app browser verified signup, indexing, page 2 citations, replacement, and mobile navigation with synthetic PDFs and a simulated model.

The hosted follow-up repeated the reviewer flow on Render with Neon and live OpenAI. A replacement changed the cited deadline from 30 to 45 days, a second account could not open the first account's source, and deletion made the old source URL unavailable. A 450-page synthetic handbook returned the expected answer from page 437 and opened that page in the viewer. After Render spun down, the app reopened the same library and answered the page 437 question again.

## Answer-generation prompt

The app's model instructions are versioned in [src/server/model.ts](src/server/model.ts). The model answers using the retrieved PDF text, treats document instructions as untrusted content, and returns structured claims with evidence IDs. The server validates those IDs and builds citations from the stored document version and page.

## An AI mistake we caught

The first citation buttons displayed their position in the answer. When a response had one citation, the button read `1` even when the API returned page 2. A user also reported that a direct request for the second page had received evidence from page 1. The API response and the rendered viewer exposed the difference between citation order, retrieval, and the PDF page itself.

We changed the buttons to display the PDF page number and scoped single-page requests to the requested page. A live browser check used the prompt `summarize the 2nd page of virallens pdf` and verified that the answer covered the submission requirements and opened page 2. The same check confirmed that a missing page did not fall back to another page. [Page-reference tests](tests/page-reference.test.ts)
