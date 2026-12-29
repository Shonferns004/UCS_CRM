/**
 * Generate CSR outreach drafts (email / proposal) with Gemini from an extracted
 * company report + the NGO profile. Missing NGO facts are left as [placeholders]
 * instead of being invented.
 */

const DEFAULT_MODEL = 'gemini-3.1-flash-lite';

const DRAFT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    subject: { type: 'STRING' },
    body: { type: 'STRING' },
  },
  required: ['subject', 'body'],
};

function text(value) {
  return String(value ?? '').trim();
}

function buildPrompt({ type, report, profile, input }) {
  const company = text(report.company_name) || 'the company';
  const ngo = text(profile.ngo_name) || '[NGO name]';
  const projectName = text(input.projectName) || '[Project name]';
  const projectSummary = text(input.projectSummary) || '[Brief project summary — what you will do, where, and for whom]';
  const askAmount = text(input.askAmount) || '[ask amount]';
  const contactName = text(input.contactName) || '[contact name]';
  const contactEmail = text(input.contactEmail) || '[contact email]';
  const contactPhone = text(input.contactPhone) || '[contact phone]';
  const contactLine = [contactName, contactEmail, contactPhone].join(' | ');

  const companyFacts = [
    `Name: ${company}`,
    report.financial_year ? `Reported financial year: ${report.financial_year}` : null,
    report.cin ? `CIN: ${report.cin}` : null,
    report.csr_spend_inr != null
      ? `CSR spend: ${report.csr_spend_as_reported || `Rs ${report.csr_spend_inr}`} (INR ${report.csr_spend_inr})`
      : 'CSR spend: not stated in the source report',
    report.sectors?.length ? `CSR sectors: ${report.sectors.join(', ')}` : null,
    report.states?.length ? `States where it works: ${report.states.join(', ')}` : null,
    report.csr_focus_summary ? `CSR focus summary: ${report.csr_focus_summary}` : null,
    report.evidence_quotes?.length ? `Evidence quotes: ${report.evidence_quotes.join(' | ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const common = [
    'You write CSR fundraising outreach in Indian English for an NGO.',
    'Do not invent facts, figures, registrations, prior relationships, or commitments.',
    'Use square-bracket placeholders like [NGO registration number], [80G number], [FCRA number], [bank account details] when a fact is not given.',
    'Keep the tone professional, specific, concise and respectful. No pressure tactics.',
    '',
    `NGO: ${ngo}`,
    `NGO focus sectors: ${(profile.sectors || []).join(', ') || '[sectors]'}`,
    `NGO focus states: ${(profile.states || []).join(', ') || '[states]'}`,
    '',
    'Company CSR report facts (only use what is listed here):',
    companyFacts,
    '',
    'NGO project details supplied by the user:',
    `Project name: ${projectName}`,
    `Project summary: ${projectSummary}`,
    `Ask amount: ${askAmount}`,
    `Contact: ${contactLine}`,
  ];

  if (type === 'proposal') {
    return [
      ...common,
      '',
      'Write a short CSR partnership proposal (about 450-650 words) in Markdown with these sections:',
      `1. Title (subject) — tailored to ${company} and the project`,
      `2. About ${ngo}`,
      `3. Why ${company} — connect to the company's stated CSR sectors/geography from the facts above only`,
      '4. Proposed Project — objective, activities, geography, beneficiaries (use placeholders where unknown)',
      '5. Alignment with the Company CSR Focus',
      '6. Budget and Ask — use the ask amount; note that a detailed budget will be shared as an annexure',
      '7. Compliance and Governance — mention [NGO registration], [80G], [CSR-1 registration] as placeholders to confirm, plus reporting and utilisation certificates',
      '8. Next Steps — suggest a short call and give the contact line',
      '',
      'Return JSON only: {"subject":"proposal title","body":"markdown proposal"}',
    ].join('\n');
  }

  return [
    ...common,
    '',
    'Write a CSR outreach email (subject plus 150-220 word body, plain text, no markdown).',
    'Open with one specific, factual reason for contacting this company based on the report facts.',
    'Briefly introduce the NGO and the proposed project, state the ask clearly, and end with a low-friction next step and the contact line.',
    'Return JSON only: {"subject":"email subject line","body":"email body"}',
  ].join('\n');
}

function stripFences(textValue) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(textValue);
  const body = fenced ? fenced[1] : textValue;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  return start !== -1 && end > start ? body.slice(start, end + 1) : body.trim();
}

export function isDraftAiConfigured() {
  return Boolean(String(process.env.GEMINI_API_KEY || '').trim());
}

export async function generateDraftContent({ type, report, profile, input = {} }) {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY is not set in backend/.env');
  const model = String(process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const base = String(process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    '',
  );
  const endpoint = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const prompt = buildPrompt({ type, report, profile, input });
  let payload = null;
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: 'application/json',
            responseSchema: DRAFT_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(150_000),
      });
      const body = await resp.text();
      if (!resp.ok) {
        const retryable = resp.status === 429 || resp.status >= 500;
        const error = new Error(`Gemini returned ${resp.status}: ${body.slice(0, 300)}`);
        error.retryable = retryable;
        throw error;
      }
      try {
        payload = JSON.parse(body);
      } catch {
        throw new Error('Gemini returned an unreadable response.');
      }
      break;
    } catch (err) {
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      const retryable = isTimeout || err?.retryable || err?.name === 'TypeError';
      lastError = isTimeout ? new Error('Gemini draft generation timed out. Please try again.') : err;
      if (!retryable || attempt === 2) throw lastError;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  if (!payload) throw lastError || new Error('Gemini draft generation failed.');
  if (payload?.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked the request: ${payload.promptFeedback.blockReason}`);
  }
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const raw = parts.map((p) => p.text || '').join('').trim();
  if (!raw) throw new Error('Gemini returned an empty response.');
  let parsed;
  try {
    parsed = JSON.parse(stripFences(raw));
  } catch {
    throw new Error(`Gemini returned non-JSON: ${raw.slice(0, 200)}`);
  }
  return {
    subject: String(parsed.subject || '').trim(),
    body: String(parsed.body || '').trim(),
  };
}
