import { getSetting, updateLeadWebhook } from './db.js';
import { LeadRecord } from './types.js';

export function getConfiguredWebhookUrl(): string | null {
  const dbUrl = getSetting('outbound_webhook_url');
  if (dbUrl && dbUrl.trim()) return dbUrl.trim();
  const envUrl = process.env.OUTBOUND_WEBHOOK_URL;
  if (envUrl && envUrl.trim()) return envUrl.trim();
  return null;
}

export async function dispatchOutboundWebhook(lead: LeadRecord): Promise<LeadRecord> {
  const webhookUrl = getConfiguredWebhookUrl();
  if (!webhookUrl) {
    return (
      updateLeadWebhook(lead.lead_id, 'SKIPPED', null, 'No outbound webhook URL configured') ||
      lead
    );
  }

  try {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Webhook URL must use http or https');
    }

    const payload = {
      lead_id: lead.lead_id,
      external_id: lead.external_id,
      source: lead.source,
      status: lead.status,
      extracted: lead.extracted,
      enrichment: lead.enrichment,
      routing_reason: lead.routing_reason,
      created_at: lead.created_at,
    };

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      return updateLeadWebhook(lead.lead_id, 'SUCCESS', res.status, null) || lead;
    }

    const errText = await res.text().catch(() => '');
    return (
      updateLeadWebhook(
        lead.lead_id,
        'FAILED',
        res.status,
        `HTTP ${res.status}: ${errText.slice(0, 200)}`
      ) || lead
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return updateLeadWebhook(lead.lead_id, 'FAILED', null, msg) || lead;
  }
}
