import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import path from 'node:path';
import fs from 'node:fs';
import {
  getLeadById,
  listLeads,
  setSetting,
  updateLeadReview,
} from './db.js';
import { processSingleLead } from './pipeline.js';
import { ExtractedLeadSchema } from './types.js';
import { dispatchOutboundWebhook, getConfiguredWebhookUrl } from './webhook.js';

const app = express();
const PORT = Number(process.env.PORT) || 3001;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Public Webhook Endpoint: POST /api/ingest
app.post('/api/ingest', async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const { raw_text, source, external_id } = body as Record<string, unknown>;

    if (typeof raw_text !== 'string' || raw_text.trim().length === 0) {
      res.status(400).json({
        error: 'Invalid payload: "raw_text" is required and must be a non-empty string.',
      });
      return;
    }

    const normalizedSource =
      typeof source === 'string' && source.trim().length > 0
        ? source.trim().toLowerCase()
        : 'webhook';

    const extId =
      typeof external_id === 'string' && external_id.trim().length > 0
        ? external_id.trim()
        : null;

    const { lead, deduplicated } = await processSingleLead({
      source: normalizedSource,
      raw_text: raw_text.trim(),
      external_id: extId,
    });

    res.status(deduplicated ? 200 : 201).json({
      lead_id: lead.lead_id,
      status: lead.status,
      extracted: lead.extracted,
      enrichment: lead.enrichment,
      routing_reason: lead.routing_reason,
      deduplicated,
      webhook_status: lead.webhook_status,
      created_at: lead.created_at,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: msg });
  }
});

// Bulk CSV Upload: POST /api/ingest/csv
app.post('/api/ingest/csv', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No CSV file uploaded.' });
      return;
    }

    const csvContent = req.file.buffer.toString('utf-8');
    let records: Record<string, string>[];
    try {
      records = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
      }) as Record<string, string>[];
    } catch (parseErr) {
      const msg = parseErr instanceof Error ? parseErr.message : 'Malformed CSV';
      res.status(400).json({ error: `CSV parse error: ${msg}` });
      return;
    }

    if (records.length === 0) {
      res.status(400).json({ error: 'CSV file contains no data rows.' });
      return;
    }

    const firstRowKeys = Object.keys(records[0]).map((k) => k.toLowerCase());
    if (!firstRowKeys.includes('raw_text') || !firstRowKeys.includes('source')) {
      res.status(400).json({
        error: 'CSV must include "source" and "raw_text" headers.',
      });
      return;
    }

    const CONCURRENCY = 3;
    const results: Array<{
      row: number;
      status: 'PROCESSED' | 'DUPLICATE' | 'FAILED';
      lead_id?: string;
      triage_status?: string;
      error?: string;
    }> = [];

    for (let i = 0; i < records.length; i += CONCURRENCY) {
      const batch = records.slice(i, i + CONCURRENCY);
      const batchPromises = batch.map(async (row, idx) => {
        const rowNumber = i + idx + 1;
        const rawText = row.raw_text ?? row.RAW_TEXT ?? '';
        const source = row.source ?? row.SOURCE ?? 'csv';
        const externalId = row.external_id ?? row.EXTERNAL_ID ?? null;

        if (typeof rawText !== 'string' || rawText.trim().length === 0) {
          return {
            row: rowNumber,
            status: 'FAILED' as const,
            error: 'Missing or empty raw_text',
          };
        }

        try {
          const { lead, deduplicated } = await processSingleLead({
            source: source.trim() || 'csv',
            raw_text: rawText.trim(),
            external_id: externalId ? externalId.trim() : null,
          });
          return {
            row: rowNumber,
            status: deduplicated ? ('DUPLICATE' as const) : ('PROCESSED' as const),
            lead_id: lead.lead_id,
            triage_status: lead.status,
          };
        } catch (err) {
          return {
            row: rowNumber,
            status: 'FAILED' as const,
            error: err instanceof Error ? err.message : 'Processing failed',
          };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      results.push(...batchResults);

      if (i + CONCURRENCY < records.length) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    res.json({
      total: records.length,
      processed: results.filter((r) => r.status === 'PROCESSED').length,
      duplicates: results.filter((r) => r.status === 'DUPLICATE').length,
      failed: results.filter((r) => r.status === 'FAILED').length,
      results,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'CSV ingestion failed';
    res.status(500).json({ error: msg });
  }
});

// List leads
app.get('/api/leads', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const leads = listLeads(status);
  res.json({ leads });
});

// Export leads as CSV
app.get('/api/leads/export', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const leads = listLeads(status);

  const headers = [
    'lead_id',
    'external_id',
    'source',
    'status',
    'contact_name',
    'email',
    'company_name',
    'company_domain',
    'intent',
    'urgency',
    'budget',
    'confidence_score',
    'domain_valid',
    'is_free_email',
    'website_live',
    'routing_reason',
    'webhook_status',
    'created_at',
  ];

  const escapeCsv = (val: unknown): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = leads.map((l) =>
    [
      l.lead_id,
      l.external_id,
      l.source,
      l.status,
      l.extracted.contact_name,
      l.extracted.email,
      l.extracted.company_name,
      l.extracted.company_domain,
      l.extracted.intent,
      l.extracted.urgency,
      l.extracted.budget,
      l.extracted.confidence_score,
      l.enrichment.domain_valid,
      l.enrichment.is_free_email,
      l.enrichment.website_live,
      l.routing_reason,
      l.webhook_status,
      l.created_at,
    ]
      .map(escapeCsv)
      .join(',')
  );

  const csv = [headers.join(','), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="leads-${status.toLowerCase()}.csv"`
  );
  res.send(csv);
});

// Human review: Approve or Reject
app.patch('/api/leads/:id/review', async (req, res) => {
  try {
    const lead = getLeadById(req.params.id);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }

    const { action, extracted } = req.body as {
      action?: 'APPROVE' | 'REJECT';
      extracted?: unknown;
    };

    if (action !== 'APPROVE' && action !== 'REJECT') {
      res.status(400).json({ error: 'action must be APPROVE or REJECT.' });
      return;
    }

    let updatedExtracted = lead.extracted;
    if (extracted) {
      const parsed = ExtractedLeadSchema.safeParse(extracted);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid extracted fields',
          details: parsed.error.flatten(),
        });
        return;
      }
      updatedExtracted = parsed.data;
    }

    const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const reason =
      action === 'APPROVE'
        ? 'Manually approved by reviewer.'
        : 'Manually rejected by reviewer.';

    let updated = updateLeadReview(lead.lead_id, newStatus, updatedExtracted, reason);
    if (updated && newStatus === 'APPROVED') {
      updated = await dispatchOutboundWebhook(updated);
    }

    res.json({ lead: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Review update failed';
    res.status(500).json({ error: msg });
  }
});

// Retry outbound webhook
app.post('/api/leads/:id/retry-webhook', async (req, res) => {
  const lead = getLeadById(req.params.id);
  if (!lead) {
    res.status(404).json({ error: 'Lead not found.' });
    return;
  }
  const updated = await dispatchOutboundWebhook(lead);
  res.json({ lead: updated });
});

// Settings
app.get('/api/settings', (_req, res) => {
  res.json({
    outbound_webhook_url: getConfiguredWebhookUrl() || '',
  });
});

app.put('/api/settings', (req, res) => {
  const { outbound_webhook_url } = req.body as { outbound_webhook_url?: unknown };
  if (typeof outbound_webhook_url !== 'string') {
    res.status(400).json({ error: 'outbound_webhook_url must be a string.' });
    return;
  }
  setSetting('outbound_webhook_url', outbound_webhook_url.trim());
  res.json({ outbound_webhook_url: outbound_webhook_url.trim() });
});

// Serve frontend in production
const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Lead Triage Pipeline server running on http://localhost:${PORT}`);
});
