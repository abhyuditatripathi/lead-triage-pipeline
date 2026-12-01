import dns from 'node:dns/promises';
import net from 'node:net';
import { EnrichmentResult, ExtractedLead } from './types.js';

const FREE_EMAIL_PROVIDERS = new Set([
  'gmail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'mail.com',
  'gmx.com',
  'yandex.com',
  'zoho.com',
]);

function normalizeDomain(input: string | null): string | null {
  if (!input) return null;
  let d = input.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
  if (!d || !d.includes('.') || d.length > 253) return null;
  if (!/^[a-z0-9.-]+$/.test(d)) return null;
  return d;
}

function isPrivateOrUnsafeHost(domain: string): boolean {
  const lower = domain.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    // Block all raw IP addresses to prevent SSRF against internal/metadata IPs
    return true;
  }
  return false;
}

async function checkDnsMx(domain: string): Promise<{ valid: boolean; error?: string }> {
  try {
    const mxPromise = dns.resolveMx(domain);
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('DNS MX lookup timed out')), 4000)
    );
    const records = await Promise.race([mxPromise, timeoutPromise]);
    if (records && records.length > 0) {
      return { valid: true };
    }
    return { valid: false, error: `No MX records found for ${domain}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { valid: false, error: `DNS lookup failed for ${domain}: ${msg}` };
  }
}

async function checkWebsite(domain: string): Promise<{
  live: boolean;
  statusCode: number | null;
  title: string | null;
  error?: string;
}> {
  if (isPrivateOrUnsafeHost(domain)) {
    return {
      live: false,
      statusCode: null,
      title: null,
      error: `Blocked unsafe host: ${domain}`,
    };
  }

  for (const protocol of ['https', 'http'] as const) {
    try {
      const res = await fetch(`${protocol}://${domain}`, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent': 'LeadTriageBot/1.0 (+https://github.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      const statusCode = res.status;
      let title: string | null = null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const html = await res.text();
        const match = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
        if (match && match[1]) {
          title = match[1].trim().replace(/\s+/g, ' ');
        }
      }

      return {
        live: statusCode >= 200 && statusCode < 400,
        statusCode,
        title,
      };
    } catch (err) {
      if (protocol === 'http') {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          live: false,
          statusCode: null,
          title: null,
          error: `Website check failed for ${domain}: ${msg}`,
        };
      }
    }
  }

  return {
    live: false,
    statusCode: null,
    title: null,
    error: `Website unreachable for ${domain}`,
  };
}

export async function enrichLead(extracted: ExtractedLead): Promise<EnrichmentResult> {
  const errors: string[] = [];
  let emailDomain: string | null = null;

  if (extracted.email && extracted.email.includes('@')) {
    emailDomain = normalizeDomain(extracted.email.split('@')[1]);
  }

  const isFreeEmail = emailDomain ? FREE_EMAIL_PROVIDERS.has(emailDomain) : false;
  const companyDomain =
    normalizeDomain(extracted.company_domain) || (!isFreeEmail ? emailDomain : null);

  let domainValid = false;
  const domainToVerify = emailDomain || companyDomain;
  if (domainToVerify) {
    if (isPrivateOrUnsafeHost(domainToVerify)) {
      errors.push(`Blocked unsafe domain: ${domainToVerify}`);
    } else {
      const dnsRes = await checkDnsMx(domainToVerify);
      domainValid = dnsRes.valid;
      if (dnsRes.error) errors.push(dnsRes.error);
    }
  } else {
    errors.push('No email or company domain available for DNS verification');
  }

  let websiteLive = false;
  let websiteStatusCode: number | null = null;
  let websiteTitle: string | null = null;

  if (companyDomain) {
    const webRes = await checkWebsite(companyDomain);
    websiteLive = webRes.live;
    websiteStatusCode = webRes.statusCode;
    websiteTitle = webRes.title;
    if (webRes.error) errors.push(webRes.error);
  } else {
    errors.push('No company domain available for website verification');
  }

  return {
    domain_valid: domainValid,
    is_free_email: isFreeEmail,
    website_live: websiteLive,
    website_status_code: websiteStatusCode,
    website_title: websiteTitle,
    enrichment_errors: errors,
  };
}
