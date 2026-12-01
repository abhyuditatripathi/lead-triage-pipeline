# Engineering Decisions & Architecture (`DECISIONS.md`)

## Architecture Overview
The application is a single-service **Node.js + TypeScript + Express** backend serving both the REST API (`/api/*`) and the static **React + Vite** dashboard (`dist/`), backed by **SQLite** (`node:sqlite`). Keeping frontend and backend in one deployable unit eliminates CORS configuration issues, simplifies free-tier hosting (Render/Railway/Fly.io), and ensures `POST /api/ingest` and the UI share the same origin.

## Key Design Decisions

### 1. Batch CSV Concurrency & Rate Limits
- **Decision:** Process CSV rows in bounded batches of `CONCURRENCY = 3` using `Promise.all`, with a `150ms` delay between batches.
- **Trade-off:** Sequential processing (concurrency 1) is too slow for 25–50 rows, while unbounded `Promise.all` triggers free-tier LLM rate limits (`429`) and DNS socket exhaustion. Each row is wrapped in its own `try/catch` so malformed or failed rows are isolated and reported in the batch summary without aborting the rest of the file.

### 2. Deduplication Strategy
- **Decision:** Compute a `SHA-256` hash (`content_hash`) of normalized `raw_text` (trimmed, lowercased, collapsed whitespace) and index it in SQLite.
- **Trade-off:** When an identical lead is submitted again via UI, CSV, or webhook, `processSingleLead` returns the existing lead record with `deduplicated: true` (`200 OK` instead of `201 Created`). This makes ingestion idempotent and saves LLM/DNS quota. A fuzzy/semantic dedup was avoided to keep latency low and behavior predictable.

### 3. LLM Reliability
- **Decision:** Enforce strict `Zod` schema validation (`ExtractedLeadSchema`) on every LLM response, with 1 automatic retry on malformed JSON or schema mismatch.
- **Trade-off:** If the LLM times out (15s `AbortSignal.timeout`), returns invalid JSON twice, or no API key is configured, the pipeline never drops the lead—it constructs a safe fallback extraction (`intent: "UNKNOWN"`, `confidence_score: 0`) and routes the lead to `NEEDS_REVIEW` with the error logged in `routing_reason`.

### 4. API Security & Input Hardening
- **Decision:**
  - All LLM keys (`GROQ_API_KEY`, `GEMINI_API_KEY`) stay strictly on the server via `.env` and are never bundled into `dist/`.
  - `POST /api/ingest` validates `raw_text` as a non-empty string (`400 Bad Request` otherwise) and limits JSON body size to `1MB` (CSV uploads to `2MB`).
  - **SSRF Protection:** Before performing live HTTP website checks, `enrichment.ts` blocks `localhost`, `.local`, `.internal`, `metadata.google.internal`, and all raw IP addresses, and enforces a strict `5s` timeout.

## Real Bug Encountered & Fixed
- **Issue:** During initial setup, `vite.config.ts` used ESM `import` syntax while `package.json` defaulted to CommonJS, and `express` v5 wildcard routing (`app.get('*')`) throws a `path-to-regexp` error in Express 5.
- **Fix:** Used Express 5's `app.get('/{*splat}', ...)` syntax for the SPA fallback route and verified clean compilation with `tsc --noEmit` and `vite build`.

## What I Would Harden Next (With 2 Additional Weeks)
1. **Persistent Job Queue:** Move CSV batch processing to a background queue (e.g., BullMQ + Redis or SQLite-backed worker) with Server-Sent Events (SSE) for live per-row progress in the UI.
2. **Managed Postgres + Migrations:** Swap local SQLite for Neon/Supabase Postgres so state survives ephemeral container restarts on free-tier PaaS hosts.
3. **Webhook Signing & Exponential Backoff:** Add HMAC-SHA256 signatures to outbound webhooks and automatic exponential-backoff retries for `5xx` responses.
