# Messy Lead Intake & Triage Pipeline

A standalone B2B Lead Intake & Triage Pipeline built with **Node.js, TypeScript, Express, SQLite (`node:sqlite`), React, and Vite**.

## Features
- **Multi-Channel Ingestion:**
  - Single-Lead Web Form with 3 clickable sample presets
  - Bulk CSV Upload (`source`, `raw_text`, optional `external_id`) with bounded concurrency (`3` at a time) and per-row error isolation
  - Public Webhook Endpoint (`POST /api/ingest`) with strict `400 Bad Request` validation
- **Structured LLM Extraction:** Supports Groq (`llama-3.3-70b-versatile`) and Gemini (`gemini-2.0-flash`) with strict Zod validation, 1x retry, and safe fallback to `NEEDS_REVIEW`.
- **Live External Enrichment:** Real DNS/MX record verification, free email provider detection, and SSRF-safe HTTP website status + `<title>` check (5s timeout).
- **Deterministic Triage & Human Review:** Routes leads to `AUTO_QUALIFIED`, `NEEDS_REVIEW`, or `REJECTED`; reviewers can edit extracted fields and Approve/Reject.
- **Outbound Webhook & Audit Trace:** Configurable destination URL (e.g. `webhook.site`, Slack, Discord) with automatic delivery, failure logging, manual retry, full execution trace modal, and CSV export.

## Local Setup
```bash
npm install
cp .env.example .env
# Add GROQ_API_KEY or GEMINI_API_KEY to .env
npm run build
npm start
```
Open `http://localhost:3001`.

## Public Webhook `curl` Example
```bash
curl -X POST https://lead-triage-pipeline-r9tl.onrender.com/api/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "source": "email",
    "raw_text": "Hey team, I'\''m Rohan from Acme Logistics (rohan@acmelogistics.io). Looking to automate our invoice processing ASAP. Budget around $8k, need something live next month."
  }'
```
