import { EnrichmentResult, ExtractedLead, LeadStatus } from './types.js';

export interface TriageDecision {
  status: LeadStatus;
  routing_reason: string;
}

export function routeLeadDeterministically(
  extracted: ExtractedLead,
  enrichment: EnrichmentResult,
  rawText: string,
  llmError: string | null
): TriageDecision {
  // 1. REJECTED: spam, gibberish/irrelevant, or no actionable business request
  if (extracted.intent === 'SPAM') {
    return {
      status: 'REJECTED',
      routing_reason: 'Rejected: classified as SPAM or promotional/irrelevant content.',
    };
  }

  const trimmed = rawText.trim();
  if (trimmed.length < 10 || /^[^a-zA-Z0-9]+$/.test(trimmed)) {
    return {
      status: 'REJECTED',
      routing_reason: 'Rejected: input is gibberish or lacks an actionable business request.',
    };
  }

  // If LLM failed completely, route to NEEDS_REVIEW safely
  if (llmError) {
    return {
      status: 'NEEDS_REVIEW',
      routing_reason: `Needs review: LLM extraction fallback triggered (${llmError}).`,
    };
  }

  // 2. AUTO_QUALIFIED:
  // intent is SALES or PARTNERSHIP, confidence_score >= 0.75, contact info is present,
  // and a valid non-free business email OR live company website is verified.
  const isQualifiedIntent =
    extracted.intent === 'SALES' || extracted.intent === 'PARTNERSHIP';
  const hasHighConfidence = extracted.confidence_score >= 0.75;
  const hasContactInfo = Boolean(extracted.email || extracted.contact_name);
  const validBusinessEmail =
    Boolean(extracted.email) && !enrichment.is_free_email && enrichment.domain_valid;
  const hasVerifiedChannel = validBusinessEmail || enrichment.website_live;

  if (isQualifiedIntent && hasHighConfidence && hasContactInfo && hasVerifiedChannel) {
    const reasons: string[] = [];
    if (validBusinessEmail) reasons.push('valid non-free business email');
    if (enrichment.website_live) reasons.push('live company website verified');
    return {
      status: 'AUTO_QUALIFIED',
      routing_reason: `Auto-qualified: ${extracted.intent} intent (confidence ${extracted.confidence_score.toFixed(2)}) with ${reasons.join(' & ')}.`,
    };
  }

  // 3. NEEDS_REVIEW: all remaining cases
  const reviewReasons: string[] = [];
  if (extracted.intent === 'SUPPORT') reviewReasons.push('SUPPORT request');
  if (extracted.intent === 'UNKNOWN') reviewReasons.push('UNKNOWN intent');
  if (!hasHighConfidence) {
    reviewReasons.push(`low confidence (${extracted.confidence_score.toFixed(2)} < 0.75)`);
  }
  if (!hasContactInfo) reviewReasons.push('missing contact info');
  if (enrichment.is_free_email) reviewReasons.push('free email provider');
  if (!hasVerifiedChannel) reviewReasons.push('unverified business domain/website');

  return {
    status: 'NEEDS_REVIEW',
    routing_reason: `Needs review: ${reviewReasons.join(', ') || 'manual verification required'}.`,
  };
}
