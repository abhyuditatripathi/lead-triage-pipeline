import { z } from 'zod';

export const LeadSourceSchema = z.enum(['email', 'form', 'dm', 'transcript']);
export type LeadSource = z.infer<typeof LeadSourceSchema>;

export const LeadIntentSchema = z.enum([
  'SALES',
  'PARTNERSHIP',
  'SUPPORT',
  'SPAM',
  'UNKNOWN',
]);
export type LeadIntent = z.infer<typeof LeadIntentSchema>;

export const LeadUrgencySchema = z.enum(['HIGH', 'MEDIUM', 'LOW']);
export type LeadUrgency = z.infer<typeof LeadUrgencySchema>;

export const ExtractedLeadSchema = z.object({
  contact_name: z.string().nullable(),
  email: z.string().nullable(),
  company_name: z.string().nullable(),
  company_domain: z.string().nullable(),
  intent: LeadIntentSchema,
  urgency: LeadUrgencySchema,
  budget: z.string().nullable(),
  summary: z.string(),
  confidence_score: z.number().min(0).max(1),
  missing_fields: z.array(z.string()),
});
export type ExtractedLead = z.infer<typeof ExtractedLeadSchema>;

export interface EnrichmentResult {
  domain_valid: boolean;
  is_free_email: boolean;
  website_live: boolean;
  website_status_code: number | null;
  website_title: string | null;
  enrichment_errors: string[];
}

export type LeadStatus =
  | 'AUTO_QUALIFIED'
  | 'NEEDS_REVIEW'
  | 'APPROVED'
  | 'REJECTED';

export interface LeadRecord {
  lead_id: string;
  external_id: string | null;
  source: string;
  raw_text: string;
  content_hash: string;
  status: LeadStatus;
  extracted: ExtractedLead;
  enrichment: EnrichmentResult;
  routing_reason: string;
  webhook_status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
  webhook_response_code: number | null;
  webhook_error: string | null;
  duplicate_of: string | null;
  created_at: string;
  updated_at: string;
}
