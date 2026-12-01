import React, { useEffect, useState } from 'react';
import {
  Send,
  Upload,
  Download,
  RefreshCw,
  Webhook,
  CheckCircle2,
  XCircle,
  AlertTriangle,
} from 'lucide-react';

interface ExtractedLead {
  contact_name: string | null;
  email: string | null;
  company_name: string | null;
  company_domain: string | null;
  intent: 'SALES' | 'PARTNERSHIP' | 'SUPPORT' | 'SPAM' | 'UNKNOWN';
  urgency: 'HIGH' | 'MEDIUM' | 'LOW';
  budget: string | null;
  summary: string;
  confidence_score: number;
  missing_fields: string[];
}

interface EnrichmentResult {
  domain_valid: boolean;
  is_free_email: boolean;
  website_live: boolean;
  website_status_code: number | null;
  website_title: string | null;
  enrichment_errors: string[];
}

interface LeadRecord {
  lead_id: string;
  external_id: string | null;
  source: string;
  raw_text: string;
  status: 'AUTO_QUALIFIED' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED';
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routing_reason: string;
  webhook_status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
  webhook_response_code: number | null;
  webhook_error: string | null;
  created_at: string;
  updated_at: string;
}

interface CsvBatchResult {
  total: number;
  processed: number;
  duplicates: number;
  failed: number;
  results: Array<{
    row: number;
    status: 'PROCESSED' | 'DUPLICATE' | 'FAILED';
    lead_id?: string;
    triage_status?: string;
    error?: string;
  }>;
}

const SAMPLE_PRESETS = [
  {
    label: 'Messy Legitimate (FreightPulse)',
    source: 'email',
    raw_text:
      'fwd: hi!! got your contact from a friend. we run a 40-person logistics startup called FreightPulse (freightpulse.com) and our ops team is drowning in manual whatsapp orders. can we hop on a call this week? need to fix this before Q1. - Neha, neha@freightpulse.com',
  },
  {
    label: 'Incomplete / Free Email',
    source: 'dm',
    raw_text:
      'hey do u guys build custom ai agents? we might need one for our clinic soon, let me know pricing. reach me at doc.rahul99@gmail.com',
  },
  {
    label: 'Spam',
    source: 'form',
    raw_text: 'BUY CHEAP FOLLOWERS NOW CLICK HERE!!!',
  },
];

const STATUS_FILTERS = [
  'ALL',
  'AUTO_QUALIFIED',
  'NEEDS_REVIEW',
  'APPROVED',
  'REJECTED',
] as const;

export default function App() {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [filter, setFilter] = useState<string>('ALL');
  const [loadingLeads, setLoadingLeads] = useState(false);

  // Single-lead form
  const [source, setSource] = useState('email');
  const [rawText, setRawText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  // CSV upload
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<CsvBatchResult | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);

  // Webhook settings
  const [webhookUrl, setWebhookUrl] = useState('');
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [webhookSavedMsg, setWebhookSavedMsg] = useState<string | null>(null);

  // Selected lead modal
  const [selectedLead, setSelectedLead] = useState<LeadRecord | null>(null);
  const [editExtracted, setEditExtracted] = useState<ExtractedLead | null>(null);
  const [reviewSaving, setReviewSaving] = useState(false);

  async function fetchLeads(activeFilter = filter) {
    setLoadingLeads(true);
    try {
      const res = await fetch(`/api/leads?status=${encodeURIComponent(activeFilter)}`);
      const data = (await res.json()) as { leads: LeadRecord[] };
      setLeads(data.leads || []);
    } finally {
      setLoadingLeads(false);
    }
  }

  async function fetchSettings() {
    const res = await fetch('/api/settings');
    const data = (await res.json()) as { outbound_webhook_url: string };
    setWebhookUrl(data.outbound_webhook_url || '');
  }

  useEffect(() => {
    fetchLeads(filter);
  }, [filter]);

  useEffect(() => {
    fetchSettings();
  }, []);

  async function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rawText.trim()) return;
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, raw_text: rawText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitMessage(`Error: ${data.error || 'Failed to ingest lead'}`);
      } else {
        setSubmitMessage(
          data.deduplicated
            ? `Duplicate detected — returned existing lead ${data.lead_id} (${data.status})`
            : `Ingested ${data.lead_id} → ${data.status}`
        );
        setRawText('');
        await fetchLeads(filter);
      }
    } catch (err) {
      setSubmitMessage(`Network error: ${String(err)}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCsvUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!csvFile) return;
    setUploadingCsv(true);
    setCsvResult(null);
    setCsvError(null);
    try {
      const formData = new FormData();
      formData.append('file', csvFile);
      const res = await fetch('/api/ingest/csv', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setCsvError(data.error || 'CSV upload failed');
      } else {
        setCsvResult(data as CsvBatchResult);
        await fetchLeads(filter);
      }
    } catch (err) {
      setCsvError(`Network error: ${String(err)}`);
    } finally {
      setUploadingCsv(false);
    }
  }

  async function handleSaveWebhook(e: React.FormEvent) {
    e.preventDefault();
    setSavingWebhook(true);
    setWebhookSavedMsg(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outbound_webhook_url: webhookUrl }),
      });
      if (res.ok) {
        setWebhookSavedMsg('Saved');
        setTimeout(() => setWebhookSavedMsg(null), 2500);
      }
    } finally {
      setSavingWebhook(false);
    }
  }

  function openLeadModal(lead: LeadRecord) {
    setSelectedLead(lead);
    setEditExtracted({ ...lead.extracted });
  }

  async function handleReviewAction(action: 'APPROVE' | 'REJECT') {
    if (!selectedLead || !editExtracted) return;
    setReviewSaving(true);
    try {
      const res = await fetch(`/api/leads/${selectedLead.lead_id}/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, extracted: editExtracted }),
      });
      const data = (await res.json()) as { lead?: LeadRecord };
      if (res.ok && data.lead) {
        setSelectedLead(data.lead);
        await fetchLeads(filter);
      }
    } finally {
      setReviewSaving(false);
    }
  }

  async function handleRetryWebhook(leadId: string) {
    const res = await fetch(`/api/leads/${leadId}/retry-webhook`, {
      method: 'POST',
    });
    const data = (await res.json()) as { lead?: LeadRecord };
    if (res.ok && data.lead) {
      setSelectedLead(data.lead);
      await fetchLeads(filter);
    }
  }

  return (
    <div className="container">
      <div className="header">
        <div>
          <h1>Messy Lead Intake & Triage Pipeline</h1>
          <p>
            Multi-channel ingestion, LLM extraction, live DNS/HTTP enrichment,
            and deterministic routing
          </p>
        </div>
        <button className="btn" onClick={() => fetchLeads(filter)}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="grid-top">
        {/* Single-Lead Web Form */}
        <div className="card">
          <h2>
            <Send size={16} /> Single-Lead Ingestion
          </h2>
          <div className="presets">
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSource(preset.source);
                  setRawText(preset.raw_text);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <form onSubmit={handleSingleSubmit}>
            <label htmlFor="source">Source</label>
            <select
              id="source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="email">email</option>
              <option value="form">form</option>
              <option value="dm">dm</option>
              <option value="transcript">transcript</option>
            </select>

            <label htmlFor="raw_text">Raw Lead Text</label>
            <textarea
              id="raw_text"
              placeholder="Paste unstructured email, DM, form submission, or call transcript..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
            />

            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !rawText.trim()}
            >
              {submitting ? 'Processing...' : 'Ingest & Triage Lead'}
            </button>
            {submitMessage && (
              <p style={{ marginTop: 10, fontSize: 13 }}>{submitMessage}</p>
            )}
          </form>
        </div>

        {/* Bulk CSV + Outbound Webhook */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="card">
            <h2>
              <Upload size={16} /> Bulk CSV Upload
            </h2>
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 0 }}>
              Required columns: <code>source</code>, <code>raw_text</code>{' '}
              (optional: <code>external_id</code>)
            </p>
            <form onSubmit={handleCsvUpload}>
              <input
                type="file"
                accept=".csv"
                onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                style={{ marginBottom: 12 }}
              />
              <div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={uploadingCsv || !csvFile}
                >
                  {uploadingCsv ? 'Processing Batch...' : 'Upload & Process CSV'}
                </button>
              </div>
            </form>
            {csvError && (
              <p style={{ color: '#dc2626', fontSize: 13, marginTop: 10 }}>
                {csvError}
              </p>
            )}
            {csvResult && (
              <div style={{ marginTop: 12, fontSize: 13 }}>
                <strong>Batch Complete:</strong> {csvResult.processed} processed,{' '}
                {csvResult.duplicates} duplicates, {csvResult.failed} failed (of{' '}
                {csvResult.total})
              </div>
            )}
          </div>

          <div className="card">
            <h2>
              <Webhook size={16} /> Outbound Webhook Settings
            </h2>
            <form onSubmit={handleSaveWebhook}>
              <label htmlFor="webhook_url">
                Destination URL (webhook.site, Slack, Discord)
              </label>
              <input
                id="webhook_url"
                type="url"
                placeholder="https://webhook.site/your-unique-id"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingWebhook}
                >
                  {savingWebhook ? 'Saving...' : 'Save Webhook URL'}
                </button>
                {webhookSavedMsg && (
                  <span style={{ fontSize: 13, color: '#16a34a' }}>
                    {webhookSavedMsg}
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Filterable Dashboard */}
      <div className="card">
        <div className="tabs">
          <div className="tab-list">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                className={`tab ${filter === st ? 'active' : ''}`}
                onClick={() => setFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>
          <a
            href={`/api/leads/export?status=${encodeURIComponent(filter)}`}
            className="btn btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <Download size={14} /> Export CSV
          </a>
        </div>

        {loadingLeads ? (
          <p style={{ fontSize: 13, color: 'var(--muted)' }}>Loading leads...</p>
        ) : leads.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--muted)' }}>
            No leads found for this filter.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Contact / Company</th>
                  <th>Intent</th>
                  <th>Source</th>
                  <th>Enrichment</th>
                  <th>Webhook</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr
                    key={lead.lead_id}
                    className="clickable"
                    onClick={() => openLeadModal(lead)}
                  >
                    <td>
                      <span className={`badge badge-${lead.status}`}>
                        {lead.status}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>
                        {lead.extracted.contact_name || 'Unknown'}{' '}
                        {lead.extracted.company_name
                          ? `@ ${lead.extracted.company_name}`
                          : ''}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {lead.extracted.email || 'No email'}
                      </div>
                    </td>
                    <td>
                      {lead.extracted.intent} ({lead.extracted.confidence_score.toFixed(2)})
                    </td>
                    <td>{lead.source}</td>
                    <td>
                      {lead.enrichment.domain_valid ? 'MX✓' : 'MX✗'}{' '}
                      {lead.enrichment.website_live ? 'Web✓' : 'Web✗'}
                    </td>
                    <td>{lead.webhook_status}</td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {new Date(lead.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Lead Detail & Execution Trace Modal */}
      {selectedLead && editExtracted && (
        <div
          className="modal-backdrop"
          onClick={() => setSelectedLead(null)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 16,
              }}
            >
              <div>
                <h2 style={{ margin: 0 }}>{selectedLead.lead_id}</h2>
                <span className={`badge badge-${selectedLead.status}`}>
                  {selectedLead.status}
                </span>
              </div>
              <button className="btn btn-sm" onClick={() => setSelectedLead(null)}>
                Close
              </button>
            </div>

            <p style={{ fontSize: 13, marginBottom: 12 }}>
              <strong>Routing Reason:</strong> {selectedLead.routing_reason}
            </p>

            <label>Raw Input ({selectedLead.source})</label>
            <div className="pre-box" style={{ marginBottom: 16 }}>
              {selectedLead.raw_text}
            </div>

            <h3 style={{ fontSize: 14, marginBottom: 8 }}>
              Extracted Fields{' '}
              {selectedLead.status === 'NEEDS_REVIEW' && '(Editable)'}
            </h3>
            <div className="form-grid">
              <div>
                <label>Contact Name</label>
                <input
                  type="text"
                  value={editExtracted.contact_name || ''}
                  disabled={selectedLead.status !== 'NEEDS_REVIEW'}
                  onChange={(e) =>
                    setEditExtracted({
                      ...editExtracted,
                      contact_name: e.target.value || null,
                    })
                  }
                />
              </div>
              <div>
                <label>Email</label>
                <input
                  type="text"
                  value={editExtracted.email || ''}
                  disabled={selectedLead.status !== 'NEEDS_REVIEW'}
                  onChange={(e) =>
                    setEditExtracted({
                      ...editExtracted,
                      email: e.target.value || null,
                    })
                  }
                />
              </div>
              <div>
                <label>Company Name</label>
                <input
                  type="text"
                  value={editExtracted.company_name || ''}
                  disabled={selectedLead.status !== 'NEEDS_REVIEW'}
                  onChange={(e) =>
                    setEditExtracted({
                      ...editExtracted,
                      company_name: e.target.value || null,
                    })
                  }
                />
              </div>
              <div>
                <label>Budget</label>
                <input
                  type="text"
                  value={editExtracted.budget || ''}
                  disabled={selectedLead.status !== 'NEEDS_REVIEW'}
                  onChange={(e) =>
                    setEditExtracted({
                      ...editExtracted,
                      budget: e.target.value || null,
                    })
                  }
                />
              </div>
            </div>

            {selectedLead.status === 'NEEDS_REVIEW' && (
              <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
                <button
                  className="btn btn-success"
                  disabled={reviewSaving}
                  onClick={() => handleReviewAction('APPROVE')}
                >
                  <CheckCircle2 size={14} /> Approve & Send Webhook
                </button>
                <button
                  className="btn btn-danger"
                  disabled={reviewSaving}
                  onClick={() => handleReviewAction('REJECT')}
                >
                  <XCircle size={14} /> Reject
                </button>
              </div>
            )}

            <h3 style={{ fontSize: 14, marginBottom: 8 }}>
              Live Enrichment & Audit Trace
            </h3>
            <div className="pre-box" style={{ marginBottom: 16 }}>
              {JSON.stringify(selectedLead.enrichment, null, 2)}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ fontSize: 13 }}>
                <strong>Outbound Webhook:</strong> {selectedLead.webhook_status}
                {selectedLead.webhook_response_code
                  ? ` (HTTP ${selectedLead.webhook_response_code})`
                  : ''}
                {selectedLead.webhook_error && (
                  <span style={{ color: '#dc2626', marginLeft: 8 }}>
                    <AlertTriangle size={12} /> {selectedLead.webhook_error}
                  </span>
                )}
              </div>
              {(selectedLead.status === 'AUTO_QUALIFIED' ||
                selectedLead.status === 'APPROVED') && (
                <button
                  className="btn btn-sm"
                  onClick={() => handleRetryWebhook(selectedLead.lead_id)}
                >
                  Retry Webhook
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
