/**
 * CSR ranking: score an extracted CSR report against an NGO profile.
 * Shared by the backend API and backend/scripts/csr-proof/rank.mjs.
 */

export const SECTOR_SYNONYMS = {
  education: ['education', 'school', 'learning', 'library', 'literacy', 'scholarship', 'student', 'teacher'],
  healthcare: ['health', 'medical', 'hospital', 'nutrition', 'wellness', 'sanitation', 'water'],
  'skill development': ['skill', 'vocational', 'employability', 'livelihood', 'training'],
  environment: ['environment', 'climate', 'afforestation', 'green', 'biodiversity', 'renewable', 'energy', 'conservation'],
  'women empowerment': ['women', 'girl', 'gender'],
  'rural development': ['rural', 'village', 'community development', 'integrated village'],
  sports: ['sports', 'athlete'],
  culture: ['culture', 'heritage', 'art'],
  'disaster relief': ['disaster', 'relief'],
};

export const SECTOR_ALIAS = {
  health: 'healthcare',
  'health care': 'healthcare',
  'women empowerment & gender equality': 'women empowerment',
  'women empowerment': 'women empowerment',
  'vocational skills': 'skill development',
  'skill development': 'skill development',
  'rural development': 'rural development',
  education: 'education',
  environment: 'environment',
  'environment sustainability': 'environment',
};

export function normalizeSector(s) {
  const k = String(s || '').toLowerCase().trim();
  return SECTOR_ALIAS[k] || k;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function formatInr(n) {
  if (n == null || !Number.isFinite(Number(n))) return 'n/a';
  const value = Number(n);
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(2)} cr`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(1)} lakh`;
  return `₹${Math.round(value)}`;
}

/**
 * Score one report row (DB row or index record's `extracted`) against a profile.
 * `report` should expose: sectors, states, csr_focus_summary, csr_spend_inr, confidence, cin.
 */
export function scoreReport(report, profile) {
  const sectors = Array.isArray(report.sectors) ? report.sectors : [];
  const sectorHay = `${sectors.join(' ')} ${report.csr_focus_summary || ''}`.toLowerCase();
  const wantedSectors = Array.isArray(profile?.sectors) ? profile.sectors : [];
  const wantedStates = (Array.isArray(profile?.states) ? profile.states : []).map((s) => String(s).toLowerCase());

  const matchedSectors = [];
  const missingSectors = [];
  for (const sector of wantedSectors) {
    const key = normalizeSector(sector);
    const synonyms = SECTOR_SYNONYMS[key] || [key];
    if (synonyms.some((word) => sectorHay.includes(word))) matchedSectors.push(sector);
    else missingSectors.push(sector);
  }

  const states = (Array.isArray(report.states) ? report.states : []).map((s) => String(s).toLowerCase());
  const matchedStates = wantedStates.filter((st) => states.some((s) => s.includes(st)));
  const hasStates = wantedStates.length > 0;

  const sectorScore = wantedSectors.length
    ? (matchedSectors.length / wantedSectors.length) * (hasStates ? 60 : 70)
    : 0;
  const stateScore = hasStates && states.length ? (matchedStates.length / wantedStates.length) * 25 : 0;
  const spendValue = Number(report.csr_spend_inr);
  const spendScore = spendValue > 0 ? (hasStates ? 10 : 15) : 0;
  const confidence = Number.isFinite(Number(report.confidence)) ? Number(report.confidence) : 0;
  const confidenceScore = (Math.max(0, Math.min(100, confidence)) / 100) * (hasStates ? 5 : 15);

  const score = Math.min(100, round1(sectorScore + stateScore + spendScore + confidenceScore));
  const reasons = [];
  if (wantedSectors.length) {
    reasons.push(
      matchedSectors.length
        ? `Sector match: ${matchedSectors.join(', ')}${missingSectors.length ? ` (missing: ${missingSectors.join(', ')})` : ''}`
        : `No sector match (wanted: ${wantedSectors.join(', ')})`,
    );
  }
  if (hasStates) {
    reasons.push(
      states.length
        ? matchedStates.length
          ? `State match: ${matchedStates.join(', ')}`
          : `No state match (company works in: ${states.join(', ')})`
        : 'No states stated in report',
    );
  }
  reasons.push(
    spendValue > 0 ? `CSR spend reported: ${formatInr(spendValue)}` : 'No CSR spend figure extracted',
  );
  reasons.push(`Extraction confidence: ${Math.round(confidence)}%`);
  if (report.cin) reasons.push(`CIN: ${report.cin}`);

  return { score, reasons, matchedSectors, matchedStates };
}
