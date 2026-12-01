import { ExtractedLead, ExtractedLeadSchema } from './types.js';

const SYSTEM_PROMPT = `You are a B2B lead extraction engine. Extract structured fields from the raw inbound lead text.
Return ONLY valid JSON matching this exact schema:
{
  "contact_name": string | null,
  "email": string | null,
  "company_name": string | null,
  "company_domain": string | null,
  "intent": "SALES" | "PARTNERSHIP" | "SUPPORT" | "SPAM" | "UNKNOWN",
  "urgency": "HIGH" | "MEDIUM" | "LOW",
  "budget": string | null,
  "summary": string,
  "confidence_score": number (between 0 and 1),
  "missing_fields": string[]
}

Rules:
- Never hallucinate missing values. If a field (like email, budget, company_name, contact_name, company_domain) is not present, return null and include its name in missing_fields.
- If company_domain is not explicitly stated but a non-free business email is present (e.g. rohan@acmelogistics.io), infer company_domain as "acmelogistics.io".
- Mark spam, promotional junk, or gibberish as intent "SPAM".
- Return ONLY the JSON object, no markdown fences or extra text.`;

function buildFallbackExtraction(rawText: string, reason: string): ExtractedLead {
  const emailMatch = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : null;
  const missing: string[] = ['contact_name', 'company_name', 'budget'];
  if (!email) missing.push('email');

  return {
    contact_name: null,
    email,
    company_name: null,
    company_domain: null,
    intent: 'UNKNOWN',
    urgency: 'LOW',
    budget: null,
    summary: `LLM extraction fallback (${reason}): ${rawText.slice(0, 120)}`,
    confidence_score: 0,
    missing_fields: missing,
  };
}

async function callGroq(rawText: string, source: string, apiKey: string): Promise<string> {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `Source: ${source}\nRaw Text:\n${rawText}` },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty Groq response');
  return content;
}

async function callGemini(rawText: string, source: string, apiKey: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: `${SYSTEM_PROMPT}\n\nSource: ${source}\nRaw Text:\n${rawText}` },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!content) throw new Error('Empty Gemini response');
  return content;
}

function parseAndValidate(rawJson: string): ExtractedLead {
  const cleaned = rawJson
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '');
  const parsed = JSON.parse(cleaned);
  return ExtractedLeadSchema.parse(parsed);
}

export interface LlmExtractionResult {
  extracted: ExtractedLead;
  llmError: string | null;
}

export async function extractLeadWithLLM(
  rawText: string,
  source: string
): Promise<LlmExtractionResult> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const preferred = process.env.LLM_PROVIDER?.toLowerCase();

  const useGemini =
    (preferred === 'gemini' && geminiKey) || (!groqKey && Boolean(geminiKey));
  const activeKey = useGemini ? geminiKey : groqKey;

  if (!activeKey) {
    return {
      extracted: buildFallbackExtraction(rawText, 'No LLM API key configured'),
      llmError: 'No GROQ_API_KEY or GEMINI_API_KEY configured',
    };
  }

  let lastError = 'Unknown LLM error';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const rawOutput = useGemini
        ? await callGemini(rawText, source, activeKey)
        : await callGroq(rawText, source, activeKey);
      const extracted = parseAndValidate(rawOutput);
      return { extracted, llmError: null };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    extracted: buildFallbackExtraction(rawText, lastError),
    llmError: lastError,
  };
}
