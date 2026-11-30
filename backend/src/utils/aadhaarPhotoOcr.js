import FormData from 'form-data';

// Fallback model chain: the vision model used for Aadhaar photo OCR. Free keys
// get deprecated quickly (gemini-2.5-flash is gone for new users, Gemini's API
// redirects to gemini-3.8-flash), so we always try the configured model first,
// then rotate through the known-good defaults, skipping models the API reports
// as "no longer available".
// The big flash models are not provisioned for every API key: on a free key
// gemini-3.8-flash / 3.6-flash can sit for 30s+ without replying, and the 2.5
// models are retired for new users. The lite models answer a card photo in
// ~2s and read the address rows correctly, so they go first. A hard timeout
// per attempt keeps a slow model from blocking the whole scan.
const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const GEMINI_MODELS = (() => {
  const chain = [];
  if (process.env.GEMINI_MODEL) chain.push(process.env.GEMINI_MODEL);
  for (const m of DEFAULT_MODELS) if (!chain.includes(m)) chain.push(m);
  return chain;
})();
const GEMINI_MODEL = GEMINI_MODELS[0];
const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 10000);

// Regex heuristics used only when vision OCR is unavailable. The front side of
// an Aadhaar card is fairly regular: name near the top, DOB / Gender lines, an
// address block, and the 12-digit number (possibly masked) near the bottom.
const STATE_NAMES = [
  'Andaman and Nicobar', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli', 'Daman and Diu', 'Delhi',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand',
  'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra',
  'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
  'Uttarakhand', 'West Bengal',
];

function parseDob(raw) {
  const m = String(raw || '').match(/(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (!m) return null;
  let [d, mo, y] = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
  if (d > 31 && mo <= 12) { const t = d; d = mo; mo = t; }
  const pad = (n) => String(n).padStart(2, '0');
  return `${y}-${pad(mo)}-${pad(d)}`;
}

// Best-effort field extraction from a blob of OCR text.
export function parseAadhaarFromText(text = '') {
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.replace(/[|_]/g, '').trim())
    .filter(Boolean);

  const joined = lines.join('\n');
  const out = {};

  // Aadhaar number: "1234 5678 9012" or 12 contiguous digits (allow masks).
  const numMatch =
    joined.match(/\b\d{4}[ ]\d{4}[ ]\d{4}\b/) ||
    joined.match(/\b\d{12}\b/);
  if (numMatch) out.aadhaar_number = numMatch[0].replace(/[^0-9]/g, '');

  // DOB line like "DOB: 12/03/1990" / "Date of Birth : 12-03-1990".
  const dobLine = joined.match(/(?:DOB|Date of Birth|Birth)[^\d]{0,20}(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
  if (dobLine) {
    const parsed = parseDob(dobLine[1]);
    if (parsed) out.dob = parsed;
  }

  // Gender: "Gender : Male" or a lone "Male"/"Female"/"Transgender".
  const gMatch =
    joined.match(/(?:Gender|Sex)[^\d]{0,25}(Male|Female|Transgender)/i) ||
    joined.match(/^(Male|Female|Transgender)$/im);
  if (gMatch) out.gender = gMatch[1][0].toUpperCase() + gMatch[1].slice(1).toLowerCase();

  // Back-side labelled rows. These printed rows are the only reliable source
  // of VTC / District / State / PIN. The old heuristic took the first address
  // line as the VTC, which is why the saved city was almost always wrong.
  const pickRow = (re) => {
    const m = joined.match(re);
    const v = m && m[1] ? m[1].replace(/[,\s]+$/, '').trim() : '';
    return v || null;
  };
  const vtc = pickRow(/(?:^|\n)\s*VTC\s*[:\-]\s*([^\n]+)/i);
  const district = pickRow(
    /(?:^|\n)\s*(?:Sub[\s-]*District|District|Dist\.?)\s*[:\-]\s*([^\n]+)/i,
  );
  const stateRaw = pickRow(/(?:^|\n)\s*State\s*[:\-]\s*([^\n]+)/i);
  const pinRaw = pickRow(
    /(?:^|\n)\s*P\s*I?\s*N\s*(?:Code)?\s*[:\-]\s*(\d{6})\b/i,
  );

  const canonicalState = (raw) => {
    if (!raw) return null;
    const norm = (v) => String(v)
      .toLowerCase()
      .replace(/&/g, 'and')
      .replace(/[^a-z]/g, '');
    return STATE_NAMES.find((s) => norm(s) === norm(raw)) || null;
  };

  const knownState = canonicalState(stateRaw) || canonicalState(
    STATE_NAMES.find((s) =>
      s.split(' ').length > 1
        ? joined.toLowerCase().includes(s.toLowerCase())
        : new RegExp(`\\b${s}\\b`, 'i').test(joined)),
  );
  if (knownState) out.state = knownState;
  if (vtc) out.vtc = vtc;
  if (district) out.district = district;

  // Pincode: the PIN row wins; otherwise a standalone 6-digit group that is
  // not part of the 12-digit Aadhaar number.
  const uid = String(out.aadhaar_number || '');
  let pin = pinRaw;
  if (!pin) {
    for (const m of joined.matchAll(/\b[1-9]\d{5}\b/g)) {
      if (!uid.includes(m[0])) { pin = m[0]; break; }
    }
  }
  if (pin) out.pincode = pin;

  // Address: everything between the "Address" row and the first labelled row,
  // relation name dropped and labels stripped. The labelled tail is appended
  // so the saved line is a complete postal address.
  const labelRow =
    /^(?:VTC|District|Dist\.|Sub[\s-]*District|State|P\s*I?\s*N(?:\s*Code)?)\s*[:\-]/i;
  const start = lines.findIndex(
    (l) => /^Address\b/i.test(l) || /^Address\s*[:\-]/i.test(l),
  );
  let end = lines.length;
  if (start !== -1) {
    for (let i = start + 1; i < lines.length; i++) {
      if (labelRow.test(lines[i])) { end = i; break; }
    }
  }
  const cleanAddressLine = (raw) => {
    let s = String(raw).trim();
    s = s.replace(
      /^(?:Address|House\s*(?:No|Number)?|Street|Landmark|Post\s*Office|P\.?O\.?)\s*[:\-]\s*/i,
      '',
    );
    s = s.replace(/^(?:S\/O|D\/O|W\/O|C\/O)\s*[:\-]?\s*[^,]{0,60},\s*/i, '');
    s = s.replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, '');
    return s.replace(/\s+/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
  };
  if (start !== -1) {
    const parts = lines
      .slice(start, end)
      .map(cleanAddressLine)
      .filter((l) => l && !/^(?:S\/O|D\/O|W\/O|C\/O)\b/i.test(l));
    for (const tail of [vtc, district, knownState, pin]) {
      if (
        tail &&
        !parts.some((p) => p.toLowerCase() === String(tail).toLowerCase())
      ) {
        parts.push(String(tail));
      }
    }
    if (parts.length) out.address_line_1 = parts.join(', ');
  }

  // Name: the first "name-like" line near the top (skips headers and labels).
  const nameLine = lines.find(
    (l) =>
      l.length >= 3 &&
      l.length <= 60 &&
      /[A-Za-z]{2,}/.test(l) &&
      !/^(Government|मोहन|Mohan|UIDAI|Unique|Identification|Authority|India|Address|Gender|DOB|Date of Birth|Enrolment|Enrollment)/i.test(l) &&
      !/\d/.test(l),
  );
  if (nameLine) out.name = nameLine.replace(/^[:\- ]+|[:\- ]+$/g, '');

  return out;
}

function toRawBase64(base64) {
  return base64.includes('base64,') ? base64.split('base64,')[1] : base64;
}

// Keeps only usable fields and normalizes aadhaar_number / dob, mirroring the
// QR decoder's field shape so the app auto-fills identically. Which fields are
// kept depends on the card side: the FRONT carries name/DOB/gender and the
// masked 12-digit number; the BACK carries the address block; 'all' keeps
// everything visible in the photo (used when a single uploaded document should
// be scraped for every detail — no city/state decomposition, one address_line_1).
const FRONT_KEYS = ['name', 'dob', 'gender', 'aadhaar_number'];
const BACK_KEYS = ['address_line_1', 'vtc', 'district', 'state', 'pincode'];
export const ALL_KEYS = [
  'name', 'dob', 'gender', 'address_line_1', 'vtc', 'district', 'state',
  'aadhaar_number', 'pincode',
];

function keysForSide(side) {
  if (side === 'back') return BACK_KEYS;
  if (side === 'front') return FRONT_KEYS;
  return ALL_KEYS;
}

function cleanFields(parsed, allowedKeys) {
  const cleaned = {};
  for (const k of allowedKeys) {
    const v = parsed?.[k];
    if (v != null && String(v).trim() !== '') cleaned[k] = String(v).trim();
  }
  if (cleaned.aadhaar_number) {
    cleaned.aadhaar_number = String(cleaned.aadhaar_number).replace(/[^0-9]/g, '').slice(0, 12);
  }
  const dob = parseDob(cleaned.dob);
  if (dob) cleaned.dob = dob;

  // Address: never let the relative's name leak in, and collapse the model's
  // spacing so the saved field is one clean comma-separated line.
  if (cleaned.address_line_1) {
    cleaned.address_line_1 = String(cleaned.address_line_1)
      .replace(/\s+/g, ' ')
      .replace(/^(?:S\/O|D\/O|W\/O|C\/O)\s*[:\-]?\s*[^,]{0,60},\s*/i, '')
      .replace(/^[,\s]+|[,\s]+$/g, '');
    if (!cleaned.address_line_1) delete cleaned.address_line_1;
  }

  // PIN must be exactly six digits or it is not a PIN.
  if (cleaned.pincode) {
    const pin = String(cleaned.pincode).replace(/[^0-9]/g, '').slice(0, 6);
    if (pin.length === 6) cleaned.pincode = pin;
    else delete cleaned.pincode;
  }

  // Map the State row onto the canonical spelling the app's dropdown uses.
  if (cleaned.state) {
    const norm = (v) => String(v)
      .toLowerCase()
      .replace(/&/g, 'and')
      .replace(/[^a-z]/g, '');
    const canonical = STATE_NAMES.find((s) => norm(s) === norm(cleaned.state));
    if (canonical) cleaned.state = canonical;
  }

  return cleaned;
}

const ADDRESS_RULES = [
  'address_lines is an ARRAY of the printed address values, in the exact printed order, one string per line.',
  'Copy the spelling exactly as printed. Never translate, transliterate, correct, reorder or invent text.',
  'If the card prints the address in both English and a regional script, use ONLY the Latin-script/English version, once.',
  'Do NOT include the labels (Address, House No, Street, Landmark, Post Office, VTC, Sub-District, District, State, PIN Code) and do NOT include the relative name after S/O, D/O, W/O or C/O.',
  'Include the VTC, District, State and PIN Code values as the last lines so the full address is complete.',
  'If a line is unreadable, skip that line. Never guess a replacement.',
  'vtc, district, state and pincode repeat the exact printed values of those rows; pincode is the 6-digit PIN with no spaces.',
];

function buildPrompt(side) {
  if (side === 'back') {
    return [
      'You read the BACK side of an Indian Aadhaar card, which shows the address block.',
      'Reply with ONLY a JSON object with exactly these keys (null when not visible):',
      '{"address_lines","vtc","district","state","pincode"}',
      ...ADDRESS_RULES,
      'Example: {"address_lines":["12, Shanti Nagar","Kothrud","Pune","Pune","Maharashtra","411038"],"vtc":"Pune","district":"Pune","state":"Maharashtra","pincode":"411038"}',
      'Do not extract the name, DOB or Aadhaar number.',
    ].join(' ');
  }
  if (side === 'front') {
    return [
      'You read the FRONT side of an Indian Aadhaar card.',
      'Reply with ONLY a JSON object. Extract exactly these keys (null if not visible):',
      '{"name","dob","gender","aadhaar_number"}',
      'name is the cardholder name exactly as printed. If it appears in English and a regional script, use the English/Latin version.',
      'dob must be YYYY-MM-DD. aadhaar_number must be 12 digits with no spaces.',
      'Do not invent values that are not on the card.',
    ].join(' ');
  }
  return [
    'You read an Aadhaar card photo: the front, the back, or the full Aadhaar letter.',
    'Reply with ONLY a JSON object with exactly these keys (null when not visible):',
    '{"name","dob","gender","aadhaar_number","address_lines","vtc","district","state","pincode"}',
    'name is the cardholder name exactly as printed; if English and a regional script both appear, use the English/Latin one.',
    'dob must be YYYY-MM-DD. gender is Male, Female or Transgender. aadhaar_number must be 12 contiguous digits with no spaces.',
    ...ADDRESS_RULES,
    'Do not invent values that are not on the card.',
  ].join(' ');
}

// Lite models follow the "no labels / no S/O" rule most of the time but not
// always, so strip them defensively before the address reaches the app.
const ADDRESS_LABEL_RE =
  /^(?:Address|House\s*(?:No|Number)?|Flat\s*(?:No|Number)?|Building|Street|Road|Lane|Landmark|Area|Locality|Post\s*Office|P\.?O\.?|VTC|Sub[\s-]*District|District|Dist\.?|State|P\s*I?\s*N(?:\s*Code)?)\s*[:\-]\s*/i;

function cleanAiAddressLine(raw) {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(ADDRESS_LABEL_RE, '');
  // Drop the relative name; keep whatever address follows it on the line.
  s = s.replace(/^(?:S\/O|D\/O|W\/O|C\/O)\s*[:\-]?\s*([^,]{0,60})(?:,\s*|$)/i, '');
  s = s.replace(/^(?:S\/O|D\/O|W\/O|C\/O)\b.*$/i, '');
  return s.replace(/^[,\s]+|[,\s]+$/g, '');
}

function stripAddressLabels(value) {
  return String(value)
    .replace(
      /(?:^|,)\s*(?:Address|House\s*(?:No|Number)?|Flat\s*(?:No|Number)?|Building|Street|Landmark|Post\s*Office|P\.?O\.?|VTC|Sub[\s-]*District|District|Dist\.?|State|P\s*I?\s*N(?:\s*Code)?)\s*[:\-]\s*/gi,
      (m) => (m.trim().startsWith(',') ? ', ' : ''),
    )
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/^[,\s]+|[,\s]+$/g, '');
}

// The model is asked for address lines (more reliable than one long string);
// join them here so every caller keeps receiving address_line_1.
export function normalizeAiAddress(parsed) {
  if (!parsed || typeof parsed !== 'object') return parsed;

  const rawLines = Array.isArray(parsed.address_lines)
    ? parsed.address_lines
    : (typeof parsed.address_line_1 === 'string' ? [parsed.address_line_1] : []);
  const parts = rawLines.map(cleanAiAddressLine).filter(Boolean);

  // The lite models sometimes omit the labelled rows from address_lines, so
  // append them to keep the saved line a complete postal address.
  for (const key of ['vtc', 'district', 'state', 'pincode']) {
    const v = parsed[key] == null
      ? ''
      : String(parsed[key]).replace(/\s+/g, ' ').trim();
    if (v && !parts.some((p) => p.toLowerCase() === v.toLowerCase())) {
      parts.push(v);
    }
  }

  if (parts.length) {
    const joined = stripAddressLabels(parts.join(', '));
    // Dedupe after label stripping so "District: Pune" + the district row does
    // not produce "Pune, Pune".
    const seen = new Set();
    parsed.address_line_1 = joined
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .filter((p) => {
        const k = p.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .join(', ');
  }
  delete parsed.address_lines;
  return parsed;
}

// Gemini REST (generativelanguage.googleapis.com). The free API key only
// works through the /v1beta top-level key query endpoint. Fails loudly so the
// caller can report which OCR engine was missing/broken. Tries each model in
// the chain; on "no longer available" it skips ahead, on 503/429 (high demand
// / quota) it retries with a short backoff, then moves to the next model.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function extractWithGemini(base64, prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set on the server');

  let lastError = null;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        const endpoint =
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // A model that never answers must not stall the scan: the lite
          // models reply in ~2s, so 10s is already generous.
          signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: 'image/jpeg', data: toRawBase64(base64) } },
                ],
              },
            ],
            generationConfig: { responseMimeType: 'application/json', temperature: 0 },
          }),
        });
      } catch (e) {
        lastError = e;
        break; // timeout / network — try the next model
      }

      if (res.ok) {
        const json = await res.json();
        const text = (json.candidates?.[0]?.content?.parts ?? [])
          .map((p) => p.text ?? '')
          .join('')
          .trim();
        if (text) {
          try {
            const parsed = normalizeAiAddress(
              JSON.parse(text.replace(/```json|```/g, '').trim()),
            );
            console.log(`[aadhaar OCR] gemini model=${model}`);
            return parsed;
          } catch (e) {
            lastError = new Error(`Gemini returned unreadable JSON: ${e.message}`);
            break; // try the next model
          }
        }
        lastError = new Error(`Gemini model ${model} returned no text`);
        break;
      }

      const body = await res.text();
      const msg = `Gemini ${model} HTTP ${res.status}: ${body.slice(0, 200)}`;
      if (/no longer available|does not exist/i.test(msg)) {
        lastError = new Error(msg);
        break; // model retired — try the next model
      }
      if (res.status === 503 || res.status === 429) {
        if (attempt === 0) {
          await sleep(400);
          continue; // transient overload — one quick retry
        }
        lastError = new Error(msg);
        break;
      }
      lastError = new Error(msg);
      break;
    }
  }
  throw lastError ?? new Error('no Gemini model available');
}

// Fallback OCR.space engine. Fails loudly with its HTTP/parse status when the
// OCR service itself rejects the request or needs its API key.
async function extractWithOcrSpace(base64, allowedKeys) {
  const key = process.env.OCR_SPACE_KEY;
  if (!key) throw new Error('OCR_SPACE_KEY is not set on the server');
  const form = new FormData();
  form.append('base64image', toRawBase64(base64));
  form.append('language', 'eng');
  form.append('filetype', 'JPG');
  form.append('isOverlayRequired', 'false');
  form.append('isTable', 'true');

  const ocrRes = await fetch('https://api.ocr.space/parse/image', {
    method: 'POST',
    // form-data + fetch cannot guess the boundary via the default headers map,
    // so we must merge getHeaders() (Content-Type: multipart/form-data with a
    // real boundary) or the server sees an empty body.
    headers: { apikey: key, ...form.getHeaders() },
    body: form,
  });
  if (!ocrRes.ok) {
    throw new Error(`OCR.space HTTP ${ocrRes.status}: ${(await ocrRes.text()).slice(0, 200)}`);
  }
  const json = await ocrRes.json();
  if (json.OCRExitCode === 1 && json.ParsedResults?.length > 0) {
    return cleanFields(parseAadhaarFromText(json.ParsedResults[0].ParsedText), allowedKeys);
  }
  throw new Error(`OCR.space error ${json.OCRExitCode}: ${json.ErrorMessage || 'no result'}`);
}

// Reads an Aadhaar card photo. Primary path: Gemini vision (structured,
// reliable). Fallback: OCR.space text + regex heuristics. Returns
// `{ fields, via, errors }` — fields may be empty. `errors` explains why every
// OCR engine failed so the app can show a helpful message (missing API key,
// HTTP status, ...) instead of a generic "could not read".
export async function extractAadhaarFromPhoto(base64, side = 'all') {
  const allowedKeys = keysForSide(side);
  const errors = [];

  try {
    const parsed = await extractWithGemini(base64, buildPrompt(side));
    if (parsed && typeof parsed === 'object') {
      const cleaned = cleanFields(parsed, allowedKeys);
      if (Object.keys(cleaned).length > 0) return { fields: cleaned, via: 'gemini', errors };
    }
  } catch (e) {
    errors.push(`Gemini: ${e.message}`);
  }

  try {
    const cleaned = await extractWithOcrSpace(base64, allowedKeys);
    if (Object.keys(cleaned).length > 0) return { fields: cleaned, via: 'ocr.space', errors };
  } catch (e) {
    errors.push(`OCR.space: ${e.message}`);
  }

  return { fields: {}, via: null, errors };
}