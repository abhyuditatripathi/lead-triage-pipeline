import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { LeadRecord, LeadStatus, ExtractedLead, EnrichmentResult } from './types.js';

const dbPath = process.env.DB_PATH || path.join(process.cwd(), 'leads.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS leads (
    lead_id TEXT PRIMARY KEY,
    external_id TEXT,
    source TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL,
    extracted_json TEXT NOT NULL,
    enrichment_json TEXT NOT NULL,
    routing_reason TEXT NOT NULL,
    webhook_status TEXT NOT NULL DEFAULT 'SKIPPED',
    webhook_response_code INTEGER,
    webhook_error TEXT,
    duplicate_of TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_leads_content_hash ON leads(content_hash);
  CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
  CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export function getSetting(key: string): string | null {
  const stmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const row = stmt.get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  const stmt = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  stmt.run(key, value);
}

function rowToLead(row: Record<string, unknown>): LeadRecord {
  return {
    lead_id: row.lead_id as string,
    external_id: (row.external_id as string | null) ?? null,
    source: row.source as string,
    raw_text: row.raw_text as string,
    content_hash: row.content_hash as string,
    status: row.status as LeadStatus,
    extracted: JSON.parse(row.extracted_json as string) as ExtractedLead,
    enrichment: JSON.parse(row.enrichment_json as string) as EnrichmentResult,
    routing_reason: row.routing_reason as string,
    webhook_status: row.webhook_status as LeadRecord['webhook_status'],
    webhook_response_code: (row.webhook_response_code as number | null) ?? null,
    webhook_error: (row.webhook_error as string | null) ?? null,
    duplicate_of: (row.duplicate_of as string | null) ?? null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

export function findLeadByHash(contentHash: string): LeadRecord | null {
  const stmt = db.prepare('SELECT * FROM leads WHERE content_hash = ? ORDER BY created_at ASC LIMIT 1');
  const row = stmt.get(contentHash) as Record<string, unknown> | undefined;
  return row ? rowToLead(row) : null;
}

export function insertLead(lead: LeadRecord): void {
  const stmt = db.prepare(`
    INSERT INTO leads (
      lead_id, external_id, source, raw_text, content_hash, status,
      extracted_json, enrichment_json, routing_reason,
      webhook_status, webhook_response_code, webhook_error,
      duplicate_of, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    lead.lead_id,
    lead.external_id,
    lead.source,
    lead.raw_text,
    lead.content_hash,
    lead.status,
    JSON.stringify(lead.extracted),
    JSON.stringify(lead.enrichment),
    lead.routing_reason,
    lead.webhook_status,
    lead.webhook_response_code,
    lead.webhook_error,
    lead.duplicate_of,
    lead.created_at,
    lead.updated_at
  );
}

export function getLeadById(leadId: string): LeadRecord | null {
  const stmt = db.prepare('SELECT * FROM leads WHERE lead_id = ?');
  const row = stmt.get(leadId) as Record<string, unknown> | undefined;
  return row ? rowToLead(row) : null;
}

export function listLeads(statusFilter?: string): LeadRecord[] {
  if (statusFilter && statusFilter !== 'ALL') {
    const stmt = db.prepare('SELECT * FROM leads WHERE status = ? ORDER BY created_at DESC');
    const rows = stmt.all(statusFilter) as Record<string, unknown>[];
    return rows.map(rowToLead);
  }
  const stmt = db.prepare('SELECT * FROM leads ORDER BY created_at DESC');
  const rows = stmt.all() as Record<string, unknown>[];
  return rows.map(rowToLead);
}

export function updateLeadReview(
  leadId: string,
  status: LeadStatus,
  extracted: ExtractedLead,
  routingReason: string
): LeadRecord | null {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    UPDATE leads
    SET status = ?, extracted_json = ?, routing_reason = ?, updated_at = ?
    WHERE lead_id = ?
  `);
  stmt.run(status, JSON.stringify(extracted), routingReason, now, leadId);
  return getLeadById(leadId);
}

export function updateLeadWebhook(
  leadId: string,
  webhookStatus: LeadRecord['webhook_status'],
  responseCode: number | null,
  error: string | null
): LeadRecord | null {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    UPDATE leads
    SET webhook_status = ?, webhook_response_code = ?, webhook_error = ?, updated_at = ?
    WHERE lead_id = ?
  `);
  stmt.run(webhookStatus, responseCode, error, now, leadId);
  return getLeadById(leadId);
}
