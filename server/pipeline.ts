import crypto from 'node:crypto';
import { findLeadByHash, insertLead } from './db.js';
import { enrichLead } from './enrichment.js';
import { extractLeadWithLLM } from './llm.js';
import { routeLeadDeterministically } from './triage.js';
import { LeadRecord } from './types.js';
import { dispatchOutboundWebhook } from './webhook.js';

export function computeContentHash(rawText: string): string {
  const normalized = rawText.trim().replace(/\s+/g, ' ').toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export interface IngestInput {
  source: string;
  raw_text: string;
  external_id?: string | null;
}

export interface IngestOutput {
  lead: LeadRecord;
  deduplicated: boolean;
}

export async function processSingleLead(input: IngestInput): Promise<IngestOutput> {
  const contentHash = computeContentHash(input.raw_text);
  const existing = findLeadByHash(contentHash);
  if (existing) {
    return { lead: existing, deduplicated: true };
  }

  const { extracted, llmError } = await extractLeadWithLLM(input.raw_text, input.source);
  const enrichment = await enrichLead(extracted);
  const { status, routing_reason } = routeLeadDeterministically(
    extracted,
    enrichment,
    input.raw_text,
    llmError
  );

  const now = new Date().toISOString();
  const lead: LeadRecord = {
    lead_id: `lead_${crypto.randomUUID().slice(0, 12)}`,
    external_id: input.external_id ?? null,
    source: input.source,
    raw_text: input.raw_text,
    content_hash: contentHash,
    status,
    extracted,
    enrichment,
    routing_reason,
    webhook_status: status === 'AUTO_QUALIFIED' ? 'PENDING' : 'SKIPPED',
    webhook_response_code: null,
    webhook_error: null,
    duplicate_of: null,
    created_at: now,
    updated_at: now,
  };

  insertLead(lead);

  if (status === 'AUTO_QUALIFIED') {
    const updated = await dispatchOutboundWebhook(lead);
    return { lead: updated, deduplicated: false };
  }

  return { lead, deduplicated: false };
}
