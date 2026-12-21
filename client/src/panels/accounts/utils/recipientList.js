const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function cleanText(value) {
  return String(value ?? '')
    .replace(/^[\s"'`]+|[\s"'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse pasted/manual recipient lines with optional names: "Name, email@example.com". */
export function parseRecipientLines(value) {
  const seen = new Set();
  const out = [];
  for (const rawLine of String(value || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(EMAIL_RE);
    if (!match) continue;
    const email = match[0].toLowerCase();
    if (seen.has(email)) continue;
    let name = '';
    const angle = line.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
    if (angle && angle[2] && angle[2].toLowerCase().includes(email)) name = cleanText(angle[1]);
    if (!name) {
      const parts = line.split(/[,;\t|]+/).map(cleanText).filter(Boolean);
      if (parts.length > 1) {
        const nonEmail = parts.filter((part) => !EMAIL_RE.test(part));
        if (nonEmail.length) name = nonEmail[0];
      } else {
        const stripped = cleanText(line.replace(match[0], ''));
        if (stripped && !/^[()\[\]<>:–—-]+$/.test(stripped)) {
          name = cleanText(stripped.replace(/^[–—:-]+\s*/, ''));
        }
      }
    }
    seen.add(email);
    out.push({ email, name: name || null });
  }
  return out;
}

export function normalizeIndiaPhone(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

/** Parse manual WhatsApp leads: "Name, 9876543210" or plain phone numbers per line. */
export function parsePhoneRecipientLines(value) {
  const seen = new Set();
  const out = [];
  for (const rawLine of String(value || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/[,;\t|]+/).map((part) => part.trim().replace(/^["'`]+|["'`]+$/g, '')).filter(Boolean);
    const phonePart = parts.find((part) => String(part).replace(/[^0-9]/g, '').length >= 7) || line;
    const angle = line.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
    const phone = normalizeIndiaPhone(angle ? angle[2] : phonePart);
    if (!phone || phone.length < 7) continue;
    if (seen.has(phone)) continue;
    let name = '';
    if (parts.length > 1) {
      name = parts.find((part) => part !== phonePart) || '';
    } else if (angle) {
      name = angle[1].trim();
    } else {
      const stripped = line.replace(/[+0-9][0-9()\-\s]{6,}/, '').replace(/^[\s,;:|–—-]+|[\s,;:|–—-]+$/g, '').trim();
      if (stripped) name = stripped;
    }
    seen.add(phone);
    out.push({ name: name || `Lead ${out.length + 1}`, phone });
  }
  return out;
}

/** Read a CSV/Excel sheet containing Name and Email columns (or email-only rows). */
export async function parseRecipientSheetFile(file) {
  if (!file) throw new Error('Choose an Excel or CSV sheet.');
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetName = workbook.SheetNames?.[0];
  if (!sheetName) throw new Error('The uploaded sheet is empty.');
  const sheet = workbook.Sheets[sheetName];
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false });
  if (!Array.isArray(grid) || grid.length === 0) throw new Error('The uploaded sheet is empty.');

  const headerRow = (grid[0] || []).map((value) => cleanText(value).toLowerCase());
  let emailCol = headerRow.findIndex((name) => /e[-_\s]?mail/.test(name));
  let nameCol = -1;
  let startRow = 0;

  if (emailCol >= 0) {
    startRow = 1;
    nameCol = headerRow.findIndex((name, index) => (
      index !== emailCol
      && /(^|\b)(full\s*)?name\b|contact\s*name|recipient/.test(name)
      && !/company|organi[sz]ation|business|firm|email|phone|mobile/.test(name)
    ));
  } else {
    const sampleRows = grid.slice(0, 8);
    const maxCols = Math.max(0, ...sampleRows.map((row) => (Array.isArray(row) ? row.length : 0)));
    for (let col = 0; col < maxCols; col += 1) {
      if (sampleRows.some((row) => EMAIL_RE.test(String((row || [])[col] || '')))) {
        emailCol = col;
        break;
      }
    }
    if (emailCol >= 0 && maxCols > 1) {
      for (let col = 0; col < maxCols; col += 1) {
        if (col === emailCol) continue;
        const sample = sampleRows.map((row) => cleanText((row || [])[col])).find(Boolean);
        if (sample && !EMAIL_RE.test(sample)) { nameCol = col; break; }
      }
    }
  }
  if (emailCol < 0) throw new Error('No Email column found. Add columns named Name and Email.');
  if (nameCol < 0 && headerRow.some((name) => /^(full\s*)?name$/.test(name))) {
    nameCol = headerRow.findIndex((name) => /^(full\s*)?name$/.test(name));
  }

  const seen = new Set();
  const out = [];
  for (let index = startRow; index < grid.length; index += 1) {
    const row = Array.isArray(grid[index]) ? grid[index] : [];
    const emailCell = cleanText(row[emailCol]);
    let match = emailCell.match(EMAIL_RE);
    if (!match) {
      for (const cell of row) {
        const fallback = cleanText(cell).match(EMAIL_RE);
        if (fallback) { match = fallback; break; }
      }
    }
    if (!match) continue;
    const email = match[0].toLowerCase();
    if (seen.has(email)) continue;
    let name = nameCol >= 0 ? cleanText(row[nameCol]) : '';
    if (!name && emailCell && EMAIL_RE.test(emailCell)) {
      const parsed = parseRecipientLines(emailCell)[0];
      if (parsed?.name) name = parsed.name;
    }
    seen.add(email);
    out.push({ email, name: name || null });
  }
  if (!out.length) throw new Error('No valid rows with name/email found in the sheet.');
  return out;
}
