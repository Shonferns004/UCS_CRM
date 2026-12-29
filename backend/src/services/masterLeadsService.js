import db from '../config/db.js';
import { ensureMasterLeadsSchema } from '../bootstrap/ensureMasterLeadsSchema.js';

// Master Lead Database for the Social team.
// Unifies extractor_leads, maps_scrape_job_rows and ai_scrape_jobs.results into
// one deduplicated, category-wise table. Source rows stay untouched; this
// service only derives/merges master_leads and records every origin in
// master_lead_sources so the master can be rebuilt or re-synced safely.

export const MASTER_CATEGORIES = [
  { slug: 'corporate-csr', name: 'Corporate & CSR', color: '#0f766e', sort_order: 10 },
  { slug: 'ngos-trusts', name: 'NGOs & Trusts', color: '#7c3aed', sort_order: 20 },
  { slug: 'education', name: 'Education', color: '#2563eb', sort_order: 30 },
  { slug: 'healthcare', name: 'Healthcare', color: '#dc2626', sort_order: 40 },
  { slug: 'real-estate-construction', name: 'Real Estate & Construction', color: '#b45309', sort_order: 50 },
  { slug: 'hospitality-travel', name: 'Hospitality & Travel', color: '#0891b2', sort_order: 60 },
  { slug: 'food-beverage', name: 'Food & Beverage', color: '#ea580c', sort_order: 70 },
  { slug: 'retail-ecommerce', name: 'Retail & E-commerce', color: '#db2777', sort_order: 80 },
  { slug: 'manufacturing-industrial', name: 'Manufacturing & Industrial', color: '#4b5563', sort_order: 90 },
  { slug: 'it-software', name: 'IT & Software', color: '#4f46e5', sort_order: 100 },
  { slug: 'sports-events', name: 'Sports & Events', color: '#16a34a', sort_order: 110 },
  { slug: 'finance-banking', name: 'Finance & Banking', color: '#0d9488', sort_order: 120 },
  { slug: 'government-public', name: 'Government & Public', color: '#475569', sort_order: 130 },
  { slug: 'automobile', name: 'Automobile', color: '#9333ea', sort_order: 140 },
  { slug: 'media-marketing', name: 'Media & Marketing', color: '#e11d48', sort_order: 150 },
  { slug: 'beauty-wellness', name: 'Beauty & Wellness', color: '#c026d3', sort_order: 160 },
  { slug: 'other', name: 'Other', color: '#6b7280', sort_order: 999 },
];

const CATEGORY_RULES = [
  ['corporate-csr', /\b(csr|corporate|corporates|business group|holding company)\b/i],
  ['ngos-trusts', /\b(ngo|ngos|non[- ]?profit|not[- ]?for[- ]?profit|trust|foundation|charity|charitable|society|welfare|ashram|mission|social service|voluntary)\b/i],
  ['government-public', /\b(government|govt|municipal|municipality|panchayat|police|public sector|psu|department|collector|authority|court|post office|railway|defence|army|navy|air force)\b/i],
  ['education', /\b(school|schools|college|colleges|university|universities|institute|institutes|coaching|tuition|academy|education|educational|kindergarten|preschool|playschool|library|training centre|training center|polytechnic|iti)\b/i],
  ['healthcare', /\b(hospital|hospitals|clinic|clinics|doctor|doctors|medical|medicine|pharmacy|pharmacist|dental|dentist|diagnostic|pathology|physiotherapy|nursing|healthcare|health care|ayush|hospitality health|optical|eye care|veterinary)\b/i],
  ['real-estate-construction', /\b(real estate|realty|builder|builders|property|properties|construction|contractor|architect|architecture|interior|interiors|developer|township|apartment|housing|infra|infrastructure|cement|plywood|paint|hardware)\b/i],
  ['hospitality-travel', /\b(hotel|hotels|resort|resorts|guest house|lodge|travel|travels|tourism|tour operator|tour operator|airline|airlines|homestay|banquet|banquets|marriage hall|wedding venue|convention|hospitality)\b/i],
  ['food-beverage', /\b(restaurant|restaurants|cafe|cafes|coffee|bakery|bakeries|food|foods|beverage|beverages|juice|dairy|sweet|sweets|mithai|caterer|catering|cloud kitchen|kitchen|bar|pub|brewery|distillery|snack|pizza|burger|dhaba|hotel restaurant)\b/i],
  ['retail-ecommerce', /\b(retail|retailer|store|stores|shop|shops|showroom|supermarket|supermarkets|mall|mart|boutique|ecommerce|e-commerce|online store|wholesale|distributor|dealer|trading|electronics|fashion|garment|grocery|kirana|jewellery|jewelry|footwear|furniture)\b/i],
  ['manufacturing-industrial', /\b(manufacturer|manufacturing|factory|factory|industrial|industry|industries|plant|works|fabrication|engineering|steel|iron|textile|textiles|chemical|chemicals|pharma manufacturing|packaging|plastic|plastics|rubber|auto parts|machinery|tools|equipment)\b/i],
  ['it-software', /\b(information technology|it services|it service|it company|it companies|it solutions|it consulting|it training|it support|it infrastructure|software|software company|technology|technologies|tech|computer|computers|web|web development|app|apps|saas|cloud|digital agency|cyber|data center|artificial intelligence|ai company)\b/i],
  ['sports-events', /\b(sports|sport|gym|gyms|fitness|athletic|athletics|cricket|football|badminton|tennis|basketball|swimming|yoga|sports club|event|events|event management|wedding planner|wedding planners|marquee|tent house|entertainment|amusement|game zone|turf)\b/i],
  ['finance-banking', /\b(bank|banks|banking|finance|financial|insurance|insurer|loan|loans|nbfc|investment|investments|mutual fund|stock broker|broker|chartered accountant|ca firm|accountant|tax consultant|gst consultant|credit|fintech|asset management|wealth)\b/i],
  ['automobile', /\b(automobile|automobiles|automotive|car|cars|bike|bikes|motorcycle|scooter|vehicle|vehicles|garage|car dealer|car showroom|tyre|tyres|spare parts|service station|ev charging)\b/i],
  ['media-marketing', /\b(media|marketing|advertising|advertiser|branding|public relations|pr agency|news|newspaper|magazine|publishing|publisher|photography|photographer|videography|film|films|production house|influencer|social media|radio|television|printing|signage)\b/i],
  ['beauty-wellness', /\b(salon|salons|spa|spas|beauty|beauty parlour|beauty parlor|parlour|parlor|wellness|wellness centre|wellness center|ayurveda|ayurvedic|unisex salon|nail|makeup|cosmetic|cosmetics|skin care|hair)\b/i],
];

const IGNORED_DEDUPE_DOMAINS = new Set([
  'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'youtu.be',
  'twitter.com', 'x.com', 'tiktok.com', 'google.com', 'goo.gl', 'maps.google.com',
  'wa.me', 'whatsapp.com', 'linktr.ee', 'beacons.ai', 'bio.link', 'threads.net',
]);

const SOURCE_LABEL = {
  extractor: 'Extractor',
  maps_scraper: 'Maps Scraper',
  ai_scraper: 'AI Scraper',
};

const SYNC_SOURCES = ['extractor', 'maps_scraper', 'ai_scraper'];
const BATCH_SIZE = { extractor: 600, maps_scraper: 600, ai_scraper: 60 };
const SYNC_WRITE_TIMEOUT_MS = 90000;

const nowIso = () => new Date().toISOString();
const trimText = (value) => (value == null ? '' : String(value).trim());
const safeInt = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const toIso = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const minIso = (a, b) => {
  if (!a) return b || null;
  if (!b) return a;
  return new Date(a) <= new Date(b) ? a : b;
};
const maxIso = (a, b) => {
  if (!a) return b || null;
  if (!b) return a;
  return new Date(a) >= new Date(b) ? a : b;
};

function normalizePhone(raw) {
  let digits = trimText(raw).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) {
    const local = digits.slice(1);
    if (local.length === 10) return `+91${local}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length === 13 && digits.startsWith('091')) return `+${digits.slice(1)}`;
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

function splitValues(value) {
  return trimText(value).split(/[,;|\n\r]+/).map((part) => part.trim()).filter(Boolean);
}

function uniqueStrings(list) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const value = trimText(item);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function normalizeEmails(value) {
  const parts = typeof value === 'string'
    ? value.split(/[,;|\s]+/)
    : (Array.isArray(value) ? value : []);
  const out = [];
  for (const part of parts) {
    const email = trimText(part).replace(/^mailto:/i, '').toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

function normalizePhones(value) {
  const parts = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/[,;|\n\r]+/) : []);
  const out = [];
  for (const part of parts) {
    const phone = normalizePhone(part);
    if (phone && !out.includes(phone)) out.push(phone);
  }
  return out;
}

function normalizeWebsite(raw) {
  let website = trimText(raw);
  if (!website) return null;
  if (/facebook\.com\/sharer/i.test(website)) return null;
  if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
  try {
    const url = new URL(website);
    if (!url.hostname || !url.hostname.includes('.')) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function websiteDomainOf(website) {
  if (!website) return null;
  try {
    const host = new URL(website).hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

function pincodeFromAddress(address) {
  const match = trimText(address).match(/\b([1-9][0-9]{5})\b/);
  return match ? match[1] : null;
}

function parseCompleteAddress(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeSocialLink(raw) {
  const value = trimText(raw);
  if (!value) return null;
  if (/facebook\.com\/sharer/i.test(value)) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[\w.-]+\.[a-z]{2,}/i.test(value)) return `https://${value}`;
  return value;
}

function matchCategorySlug(text) {
  const value = trimText(text).toLowerCase();
  if (!value) return null;
  if (value === 'it' || value === 'i.t.' || value === 'it company' || value === 'it companies') {
    return 'it-software';
  }
  for (const [slug, regex] of CATEGORY_RULES) {
    if (regex.test(value)) return slug;
  }
  return null;
}

function categoryIdSlugFor(rawLabel, extraText) {
  return matchCategorySlug(rawLabel) || matchCategorySlug(extraText) || 'other';
}

function blankCandidate() {
  return {
    name: '',
    entity_type: null,
    category_id: null,
    category_label: null,
    primary_phone: null,
    phones: [],
    primary_email: null,
    emails: [],
    website: null,
    website_domain: null,
    address: null,
    city: null,
    state: null,
    pincode: null,
    latitude: null,
    longitude: null,
    google_place_id: null,
    google_data_id: null,
    instagram: null,
    facebook: null,
    linkedin: null,
    youtube: null,
    twitter_x: null,
    tiktok: null,
    socials: {},
    tags: [],
    ai_score: null,
    email_valid: null,
    whatsapp_valid: null,
    lead_status: null,
    verification_status: null,
    source_type: null,
    source_url: null,
    owner_user_id: null,
    extracted_by_name: null,
    folder_id: null,
    outreach_status: null,
    last_contacted_at: null,
    first_seen_at: null,
    last_seen_at: null,
  };
}

function rowToCandidate(row) {
  return {
    ...blankCandidate(),
    id: Number(row.id),
    name: row.name || '',
    entity_type: row.entity_type || null,
    category_id: row.category_id != null ? Number(row.category_id) : null,
    category_label: row.category_label || null,
    primary_phone: row.primary_phone || null,
    phones: Array.isArray(row.phones) ? row.phones.filter(Boolean) : [],
    primary_email: row.primary_email || null,
    emails: Array.isArray(row.emails) ? row.emails.filter(Boolean) : [],
    website: row.website || null,
    website_domain: row.website_domain || null,
    address: row.address || null,
    city: row.city || null,
    state: row.state || null,
    pincode: row.pincode || null,
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
    google_place_id: row.google_place_id || null,
    google_data_id: row.google_data_id || null,
    instagram: row.instagram || null,
    facebook: row.facebook || null,
    linkedin: row.linkedin || null,
    youtube: row.youtube || null,
    twitter_x: row.twitter_x || null,
    tiktok: row.tiktok || null,
    socials: row.socials && typeof row.socials === 'object' ? row.socials : {},
    tags: Array.isArray(row.tags) ? row.tags : [],
    ai_score: row.ai_score != null ? safeInt(row.ai_score) : null,
    email_valid: row.email_valid == null ? null : Boolean(row.email_valid),
    whatsapp_valid: row.whatsapp_valid == null ? null : Boolean(row.whatsapp_valid),
    lead_status: row.lead_status || null,
    verification_status: row.verification_status || null,
    source_type: row.source_type || null,
    source_url: row.source_url || null,
    owner_user_id: row.owner_user_id || null,
    extracted_by_name: row.extracted_by_name || null,
    folder_id: row.folder_id || null,
    outreach_status: row.outreach_status || null,
    last_contacted_at: toIso(row.last_contacted_at),
    first_seen_at: toIso(row.first_seen_at),
    last_seen_at: toIso(row.last_seen_at),
  };
}

function candidateKeys(candidate) {
  const keys = [];
  for (const phone of candidate.phones || []) {
    if (phone) keys.push(`p:${phone}`);
  }
  if (candidate.primary_phone) keys.push(`p:${candidate.primary_phone}`);
  for (const email of candidate.emails || []) {
    if (email) keys.push(`e:${String(email).toLowerCase()}`);
  }
  if (candidate.primary_email) keys.push(`e:${String(candidate.primary_email).toLowerCase()}`);
  if (candidate.website_domain && !IGNORED_DEDUPE_DOMAINS.has(candidate.website_domain)) {
    keys.push(`d:${candidate.website_domain}`);
  }
  if (candidate.google_place_id) keys.push(`g:${candidate.google_place_id}`);
  return [...new Set(keys)];
}

function incomingKeys(record) {
  const keys = [];
  for (const phone of record.phones || []) keys.push(`p:${phone}`);
  for (const email of record.emails || []) keys.push(`e:${email}`);
  if (record.website_domain && !IGNORED_DEDUPE_DOMAINS.has(record.website_domain)) {
    keys.push(`d:${record.website_domain}`);
  }
  if (record.google_place_id) keys.push(`g:${record.google_place_id}`);
  return [...new Set(keys)];
}

function upgradeCategory(target, fromRecord, otherCategoryId) {
  const currentIsEmpty = !target.category_id;
  const currentIsOther = Number(target.category_id) === Number(otherCategoryId);
  const incomingIsReal = fromRecord.category_id && Number(fromRecord.category_id) !== Number(otherCategoryId);
  if (incomingIsReal && (currentIsEmpty || currentIsOther)) {
    target.category_id = fromRecord.category_id;
    target.category_label = fromRecord.category_label;
    return;
  }
  if (!target.category_id && fromRecord.category_id) {
    target.category_id = fromRecord.category_id;
    target.category_label = fromRecord.category_label;
  }
}

function mergeInto(target, source, otherCategoryId) {
  const pick = (a, b) => (a != null && a !== '' ? a : b);
  target.name = pick(target.name, source.name);
  target.entity_type = pick(target.entity_type, source.entity_type);
  upgradeCategory(target, source, otherCategoryId);
  target.category_label = pick(target.category_label, source.category_label);
  target.phones = uniqueStrings([...(target.phones || []), ...(source.phones || []), target.primary_phone, source.primary_phone].filter(Boolean))
    .map((value) => normalizePhone(value) || value);
  target.phones = uniqueStrings(target.phones);
  target.primary_phone = pick(target.primary_phone, source.primary_phone) || target.phones[0] || null;
  target.emails = normalizeEmails([...(target.emails || []), ...(source.emails || []), target.primary_email, source.primary_email].filter(Boolean));
  target.primary_email = pick(target.primary_email, source.primary_email) || target.emails[0] || null;
  target.website = pick(target.website, source.website);
  target.website_domain = pick(target.website_domain, source.website_domain)
    || (target.website ? websiteDomainOf(target.website) : null);
  if (source.address && (!target.address || String(source.address).length > String(target.address).length)) {
    target.address = source.address;
  }
  target.city = pick(target.city, source.city);
  target.state = pick(target.state, source.state);
  target.pincode = pick(target.pincode, source.pincode);
  target.latitude = pick(target.latitude, source.latitude);
  target.longitude = pick(target.longitude, source.longitude);
  target.google_place_id = pick(target.google_place_id, source.google_place_id);
  target.google_data_id = pick(target.google_data_id, source.google_data_id);
  for (const field of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter_x', 'tiktok']) {
    target[field] = pick(target[field], source[field]);
  }
  target.socials = { ...(source.socials || {}), ...(target.socials || {}) };
  target.tags = uniqueStrings([...(target.tags || []), ...(source.tags || [])]);
  if (source.ai_score != null) {
    target.ai_score = target.ai_score == null ? source.ai_score : Math.max(target.ai_score, source.ai_score);
  }
  if (source.email_valid === true) target.email_valid = true;
  else if (target.email_valid == null && source.email_valid != null) target.email_valid = source.email_valid;
  if (source.whatsapp_valid === true) target.whatsapp_valid = true;
  else if (target.whatsapp_valid == null && source.whatsapp_valid != null) target.whatsapp_valid = source.whatsapp_valid;
  const currentStatus = trimText(target.lead_status).toLowerCase();
  if ((!currentStatus || currentStatus === 'new') && source.lead_status) {
    target.lead_status = source.lead_status;
  }
  target.verification_status = pick(target.verification_status, source.verification_status);
  target.source_type = pick(target.source_type, source.source_type);
  target.source_url = pick(target.source_url, source.source_url);
  target.owner_user_id = pick(target.owner_user_id, source.owner_user_id);
  target.extracted_by_name = pick(target.extracted_by_name, source.extracted_by_name);
  target.folder_id = pick(target.folder_id, source.folder_id);
  target.outreach_status = pick(target.outreach_status, source.outreach_status);
  target.last_contacted_at = maxIso(target.last_contacted_at, source.last_contacted_at);
  target.first_seen_at = minIso(target.first_seen_at, source.first_seen_at);
  target.last_seen_at = maxIso(target.last_seen_at, source.last_seen_at);
  if (!target.name) target.name = source.name || target.primary_email || target.primary_phone || 'Unnamed lead';
  if (!target.lead_status) target.lead_status = 'new';
}

function candidatePayload(candidate, includeId = false) {
  const socials = {};
  for (const field of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter_x', 'tiktok']) {
    if (candidate[field]) socials[field] = candidate[field];
  }
  const payload = {
    name: trimText(candidate.name) || candidate.primary_email || candidate.primary_phone || 'Unnamed lead',
    entity_type: candidate.entity_type || 'business',
    category_id: candidate.category_id || null,
    category_label: candidate.category_label || null,
    primary_phone: candidate.primary_phone || null,
    phones: candidate.phones || [],
    primary_email: candidate.primary_email || null,
    emails: candidate.emails || [],
    website: candidate.website || null,
    website_domain: candidate.website_domain || null,
    address: candidate.address || null,
    city: candidate.city || null,
    state: candidate.state || null,
    pincode: candidate.pincode || null,
    latitude: candidate.latitude,
    longitude: candidate.longitude,
    google_place_id: candidate.google_place_id || null,
    google_data_id: candidate.google_data_id || null,
    instagram: candidate.instagram || null,
    facebook: candidate.facebook || null,
    linkedin: candidate.linkedin || null,
    youtube: candidate.youtube || null,
    twitter_x: candidate.twitter_x || null,
    tiktok: candidate.tiktok || null,
    socials,
    tags: candidate.tags || [],
    ai_score: candidate.ai_score,
    email_valid: candidate.email_valid,
    whatsapp_valid: candidate.whatsapp_valid,
    lead_status: candidate.lead_status || 'new',
    verification_status: candidate.verification_status || null,
    source_type: candidate.source_type || null,
    source_url: candidate.source_url || null,
    owner_user_id: candidate.owner_user_id || null,
    extracted_by_name: candidate.extracted_by_name || null,
    folder_id: candidate.folder_id || null,
    outreach_status: candidate.outreach_status || null,
    last_contacted_at: candidate.last_contacted_at || null,
    first_seen_at: candidate.first_seen_at || nowIso(),
    last_seen_at: candidate.last_seen_at || candidate.first_seen_at || nowIso(),
  };
  if (includeId) payload.id = candidate.id;
  return payload;
}

const RECORDSET_COLUMNS = `
  name text, entity_type text, category_id bigint, category_label text,
  primary_phone text, phones jsonb, primary_email text, emails jsonb,
  website text, website_domain text, address text, city text, state text, pincode text,
  latitude double precision, longitude double precision,
  google_place_id text, google_data_id text,
  instagram text, facebook text, linkedin text, youtube text, twitter_x text, tiktok text,
  socials jsonb, tags jsonb, ai_score int, email_valid boolean, whatsapp_valid boolean,
  lead_status text, verification_status text, source_type text, source_url text,
  owner_user_id text, extracted_by_name text, folder_id text, outreach_status text,
  last_contacted_at timestamptz, first_seen_at timestamptz, last_seen_at timestamptz
`;

async function ensureTaxonomySeeded() {
  const values = [];
  const params = [];
  MASTER_CATEGORIES.forEach((cat, idx) => {
    const base = idx * 4;
    params.push(cat.slug, cat.name, cat.color, cat.sort_order);
    values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`);
  });
  await db._pool.query(
    `INSERT INTO master_categories (slug, name, color, sort_order)
     VALUES ${values.join(', ')}
     ON CONFLICT (slug) DO UPDATE SET
       name = EXCLUDED.name,
       color = EXCLUDED.color,
       sort_order = EXCLUDED.sort_order`,
    params,
  );
}

async function loadTaxonomy() {
  await ensureTaxonomySeeded();
  const [catRes, aliasRes] = await Promise.all([
    db._pool.query(`SELECT id, slug, name, color, sort_order FROM master_categories ORDER BY sort_order, id`),
    db._pool.query(`SELECT raw_label, category_id FROM master_category_aliases`),
  ]);
  const categories = catRes.rows.map((row) => ({
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    color: row.color,
    sort_order: row.sort_order,
  }));
  const bySlug = new Map(categories.map((cat) => [cat.slug, cat]));
  const aliases = new Map(aliasRes.rows.map((row) => [String(row.raw_label).toLowerCase(), Number(row.category_id)]));
  return { categories, bySlug, aliases, other: bySlug.get('other') };
}

function resolveCategory(taxonomy, rawLabel, extraText) {
  const normalized = trimText(rawLabel).toLowerCase();
  if (normalized && taxonomy.aliases.has(normalized)) {
    const id = taxonomy.aliases.get(normalized);
    const cat = taxonomy.categories.find((item) => item.id === id);
    if (cat) return cat;
  }
  const labelSlug = matchCategorySlug(rawLabel);
  const slug = labelSlug || matchCategorySlug(extraText) || 'other';
  return taxonomy.bySlug.get(slug) || taxonomy.other || taxonomy.categories[taxonomy.categories.length - 1];
}

function aliasableRawLabel(rawLabel) {
  return matchCategorySlug(rawLabel) ? trimText(rawLabel) : '';
}

async function loadUsersMap() {
  try {
    const res = await db._pool.query(`SELECT id::text AS id, name FROM users`);
    return new Map(res.rows.map((row) => [String(row.id), row.name || null]));
  } catch {
    return new Map();
  }
}

function baseIncoming(sourceType, fields) {
  const phones = normalizePhones(fields.phones);
  const emails = normalizeEmails(fields.emails);
  const website = normalizeWebsite(fields.website);
  const websiteDomain = websiteDomainOf(website);
  const candidate = {
    ...blankCandidate(),
    name: trimText(fields.name) || emails[0] || phones[0] || 'Unnamed lead',
    entity_type: fields.entityType || 'business',
    category_id: fields.categoryId || null,
    category_label: fields.categoryName || null,
    primary_phone: phones[0] || null,
    phones,
    primary_email: emails[0] || null,
    emails,
    website,
    website_domain: websiteDomain,
    address: trimText(fields.address) || null,
    city: trimText(fields.city) || null,
    state: trimText(fields.state) || null,
    pincode: trimText(fields.pincode) || null,
    latitude: Number.isFinite(Number(fields.latitude)) && fields.latitude !== '' && fields.latitude != null ? Number(fields.latitude) : null,
    longitude: Number.isFinite(Number(fields.longitude)) && fields.longitude !== '' && fields.longitude != null ? Number(fields.longitude) : null,
    google_place_id: trimText(fields.googlePlaceId) || null,
    google_data_id: trimText(fields.googleDataId) || null,
    instagram: normalizeSocialLink(fields.instagram),
    facebook: normalizeSocialLink(fields.facebook),
    linkedin: normalizeSocialLink(fields.linkedin),
    youtube: normalizeSocialLink(fields.youtube),
    twitter_x: normalizeSocialLink(fields.twitterX),
    tiktok: normalizeSocialLink(fields.tiktok),
    ai_score: safeInt(fields.aiScore),
    email_valid: fields.emailValid == null ? null : Boolean(fields.emailValid),
    whatsapp_valid: fields.whatsappValid == null ? null : Boolean(fields.whatsappValid),
    lead_status: trimText(fields.leadStatus) || 'new',
    verification_status: trimText(fields.verificationStatus) || null,
    source_type: sourceType,
    source_url: trimText(fields.sourceUrl) || null,
    owner_user_id: trimText(fields.ownerUserId) || null,
    extracted_by_name: trimText(fields.extractedByName) || null,
    folder_id: trimText(fields.folderId) || null,
    first_seen_at: toIso(fields.capturedAt) || nowIso(),
    last_seen_at: toIso(fields.capturedAt) || nowIso(),
  };
  return candidate;
}

function normalizeExtractorRow(row, taxonomy, users) {
  const rawLabel = trimText(row.category_label || row.category);
  const cat = resolveCategory(taxonomy, rawLabel, [row.category, row.entity_type, row.display_name].filter(Boolean).join(' '));
  const ownerId = trimText(row.owner_user_id);
  const incoming = baseIncoming('extractor', {
    name: row.display_name,
    entityType: row.entity_type,
    categoryId: cat?.id,
    categoryName: cat?.name,
    phones: [row.phone_e164, row.phone_raw],
    emails: row.email ? [row.email] : [],
    website: row.website,
    address: row.address,
    city: row.phone_region_city,
    state: row.phone_region_state,
    pincode: pincodeFromAddress(row.address),
    aiScore: row.ai_score,
    emailValid: row.email_valid,
    whatsappValid: row.whatsapp_valid,
    leadStatus: row.lead_status,
    verificationStatus: row.verification_status,
    sourceUrl: row.source_url,
    ownerUserId: ownerId,
    extractedByName: row.owner_name || users.get(ownerId) || null,
    folderId: row.folder_id,
    capturedAt: row.captured_at || row.created_at,
  });
  return {
    source_type: 'extractor',
    source_ref: String(row.id),
    source_url: row.source_url || null,
    captured_at: toIso(row.captured_at || row.created_at),
    captured_by: row.owner_name || users.get(ownerId) || null,
    raw: {
      row_id: row.id,
      name: row.display_name,
      category: rawLabel || null,
      phone: row.phone_e164 || row.phone_raw || null,
      email: row.email || null,
      website: row.website || null,
      address: row.address || null,
      city: row.phone_region_city || null,
    },
    incoming,
    raw_label: aliasableRawLabel(rawLabel),
    category_id: cat?.id || null,
  };
}

function normalizeMapsRow(row, taxonomy) {
  const complete = parseCompleteAddress(row.complete_address);
  const rawLabel = trimText(row.category || row.categories);
  const cat = resolveCategory(
    taxonomy,
    rawLabel,
    [row.categories, row.job_keyword, row.job_business_type, row.title].filter(Boolean).join(' '),
  );
  const address = trimText(row.address || complete.full || complete.formatted_address) || null;
  const city = trimText(complete.city || row.job_city) || null;
  const state = trimText(complete.state) || null;
  const pincode = trimText(complete.postal_code) || pincodeFromAddress(address);
  const incoming = baseIncoming('maps_scraper', {
    name: row.title,
    entityType: 'local_business',
    categoryId: cat?.id,
    categoryName: cat?.name,
    phones: [row.phone],
    emails: [row.emails],
    website: row.website,
    address,
    city,
    state,
    pincode,
    latitude: row.latitude,
    longitude: row.longitude,
    googlePlaceId: row.place_id,
    googleDataId: row.data_id,
    instagram: row.instagram,
    facebook: row.facebook,
    linkedin: row.linkedin,
    youtube: row.youtube,
    twitterX: row.x,
    tiktok: row.tiktok,
    emailValid: row.email_valid,
    sourceUrl: row.link || null,
    ownerUserId: row.job_user_id,
    extractedByName: row.job_user_name,
    folderId: row.saved_folder_id || row.target_folder_id,
    capturedAt: row.created_at || row.job_created_at,
  });
  return {
    source_type: 'maps_scraper',
    source_ref: String(row.id),
    source_url: row.link || null,
    captured_at: toIso(row.created_at || row.job_created_at),
    captured_by: row.job_user_name || null,
    raw: {
      row_id: row.id,
      job_id: row.job_id,
      title: row.title,
      category: rawLabel || null,
      phone: row.phone || null,
      emails: row.emails || null,
      website: row.website || null,
      address,
      place_id: row.place_id || null,
    },
    incoming,
    raw_label: aliasableRawLabel(rawLabel),
    category_id: cat?.id || null,
  };
}

function normalizeAiResult(job, result, index, taxonomy) {
  const rawLabel = trimText(result.category || job.business_type);
  const cat = resolveCategory(
    taxonomy,
    rawLabel,
    [job.business_type, job.keyword, result.name].filter(Boolean).join(' '),
  );
  let placeId = null;
  const sourceUrl = trimText(result.sourceUrl);
  if (sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      placeId = url.searchParams.get('query_place_id') || null;
    } catch {
      const match = sourceUrl.match(/[?&]query_place_id=([^&]+)/);
      if (match) {
        try { placeId = decodeURIComponent(match[1]); } catch { placeId = match[1]; }
      }
    }
  }
  const capturedAt = job.finished_at || job.created_at;
  const incoming = baseIncoming('ai_scraper', {
    name: result.name,
    entityType: 'business',
    categoryId: cat?.id,
    categoryName: cat?.name,
    phones: [result.phone],
    emails: result.email ? [result.email] : [],
    website: result.website,
    address: result.address,
    city: job.city,
    state: job.state,
    pincode: pincodeFromAddress(result.address),
    googlePlaceId: placeId,
    aiScore: result.confidence,
    sourceUrl,
    ownerUserId: job.user_id,
    extractedByName: job.user_name,
    folderId: job.saved_folder_id || job.folder_id,
    capturedAt,
  });
  return {
    source_type: 'ai_scraper',
    source_ref: `${job.id}#${index}`,
    source_url: sourceUrl || null,
    captured_at: toIso(capturedAt),
    captured_by: job.user_name || null,
    raw: {
      job_id: job.id,
      index,
      name: result.name || null,
      category: rawLabel || null,
      phone: result.phone || null,
      email: result.email || null,
      website: result.website || null,
      address: result.address || null,
      confidence: result.confidence ?? null,
    },
    incoming,
    raw_label: aliasableRawLabel(rawLabel),
    category_id: cat?.id || null,
  };
}

function buildSyncContext(taxonomy, users) {
  return {
    taxonomy,
    users,
    otherCategoryId: taxonomy.other?.id || null,
    index: new Map(),
    keySets: new Map(),
    tmpCounter: 0,
  };
}

async function loadMasterIndex(ctx) {
  const pageSize = 5000;
  let cursor = 0;
  for (;;) {
    const { rows } = await db._pool.query(
      `SELECT id, primary_phone, phones, primary_email, emails, website_domain, google_place_id
         FROM master_leads
        WHERE id > $1
        ORDER BY id
        LIMIT $2`,
      [cursor, pageSize],
    );
    for (const row of rows) {
      const id = Number(row.id);
      const candidate = rowToCandidate({ ...row, name: '' });
      const keys = candidateKeys(candidate);
      ctx.keySets.set(id, new Set(keys));
      for (const key of keys) {
        if (!ctx.index.has(key)) ctx.index.set(key, id);
      }
      cursor = id;
    }
    if (rows.length < pageSize) break;
  }
}

async function fetchExistingCandidates(ids) {
  if (!ids.length) return new Map();
  const { rows } = await db._pool.query(
    `SELECT id, name, entity_type, category_id, category_label, primary_phone, phones,
            primary_email, emails, website, website_domain, address, city, state, pincode,
            latitude, longitude, google_place_id, google_data_id,
            instagram, facebook, linkedin, youtube, twitter_x, tiktok, socials, tags,
            ai_score, email_valid, whatsapp_valid, lead_status, verification_status,
            source_type, source_url, owner_user_id, extracted_by_name, folder_id,
            outreach_status, last_contacted_at, first_seen_at, last_seen_at
       FROM master_leads
      WHERE id = ANY($1::bigint[])`,
    [ids],
  );
  const map = new Map();
  for (const row of rows) {
    const candidate = rowToCandidate(row);
    map.set(Number(row.id), candidate);
  }
  return map;
}

function registerKeys(ctx, candidateKey, candidate) {
  const keys = candidateKeys(candidate);
  let set = ctx.keySets.get(candidateKey);
  if (!set) {
    set = new Set();
    ctx.keySets.set(candidateKey, set);
  }
  for (const key of keys) {
    if (!set.has(key)) {
      set.add(key);
      if (!ctx.index.has(key)) ctx.index.set(key, candidateKey);
    }
  }
}

function resolveCandidateKey(remap, key) {
  let current = key;
  let guard = 0;
  while (remap.has(current) && guard < 1000) {
    current = remap.get(current);
    guard += 1;
  }
  return current;
}

function moveKeysToPrimary(ctx, primaryKey, secondaryKey) {
  const secondaryKeys = ctx.keySets.get(secondaryKey);
  if (!secondaryKeys) return;
  let primaryKeys = ctx.keySets.get(primaryKey);
  if (!primaryKeys) {
    primaryKeys = new Set();
    ctx.keySets.set(primaryKey, primaryKeys);
  }
  for (const key of secondaryKeys) {
    ctx.index.set(key, primaryKey);
    primaryKeys.add(key);
  }
  ctx.keySets.delete(secondaryKey);
}

async function processNormalizedBatch(items, ctx) {
  const stats = { scanned: items.length, created: 0, updated: 0, skipped: 0 };
  if (!items.length) return stats;

  const validItems = [];
  for (const item of items) {
    const keys = incomingKeys(item.incoming);
    if (!keys.length) {
      stats.skipped += 1;
      continue;
    }
    item._keys = keys;
    validItems.push(item);
  }
  if (!validItems.length) return stats;

  const touchedExistingIds = new Set();
  for (const item of validItems) {
    for (const key of item._keys) {
      const existing = ctx.index.get(key);
      if (typeof existing === 'number') touchedExistingIds.add(existing);
    }
  }
  const existingMap = await fetchExistingCandidates([...touchedExistingIds]);
  const candidateMap = new Map();
  for (const [id, candidate] of existingMap) {
    candidateMap.set(id, candidate);
    registerKeys(ctx, id, candidate);
  }

  const remap = new Map();
  const mergedExistingIds = [];
  const sourceLinks = [];
  const aliasMap = new Map();

  for (const item of validItems) {
    const incoming = item.incoming;
    const matched = [];
    for (const key of item._keys) {
      const found = ctx.index.get(key);
      if (found == null) continue;
      const resolved = resolveCandidateKey(remap, found);
      if (!matched.includes(resolved)) matched.push(resolved);
    }

    let targetKey = null;
    if (matched.length === 0) {
      ctx.tmpCounter += 1;
      targetKey = `tmp:${ctx.tmpCounter}`;
      const candidate = blankCandidate();
      mergeInto(candidate, incoming, ctx.otherCategoryId);
      candidateMap.set(targetKey, candidate);
    } else if (matched.length === 1) {
      targetKey = matched[0];
      let candidate = candidateMap.get(targetKey);
      if (!candidate) {
        candidate = blankCandidate();
        candidateMap.set(targetKey, candidate);
      }
      mergeInto(candidate, incoming, ctx.otherCategoryId);
    } else {
      const sorted = [...matched].sort((a, b) => {
        const aNum = typeof a === 'number' ? 0 : 1;
        const bNum = typeof b === 'number' ? 0 : 1;
        if (aNum !== bNum) return aNum - bNum;
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        return Number(String(a).split(':')[1]) - Number(String(b).split(':')[1]);
      });
      targetKey = sorted[0];
      let primary = candidateMap.get(targetKey);
      if (!primary) {
        primary = blankCandidate();
        candidateMap.set(targetKey, primary);
      }
      for (const secondaryKey of sorted.slice(1)) {
        const secondary = candidateMap.get(secondaryKey);
        if (secondary) mergeInto(primary, secondary, ctx.otherCategoryId);
        remap.set(secondaryKey, targetKey);
        candidateMap.delete(secondaryKey);
        moveKeysToPrimary(ctx, targetKey, secondaryKey);
        if (typeof secondaryKey === 'number') mergedExistingIds.push({ secondaryId: secondaryKey, primaryKey: targetKey });
      }
      mergeInto(primary, incoming, ctx.otherCategoryId);
    }

    const target = candidateMap.get(targetKey);
    registerKeys(ctx, targetKey, target);
    sourceLinks.push({
      candidate_key: targetKey,
      source_type: item.source_type,
      source_ref: item.source_ref,
      source_url: item.source_url || null,
      captured_at: item.captured_at || null,
      captured_by: item.captured_by || null,
      raw: item.raw || {},
    });
    if (item.raw_label && item.category_id) {
      const aliasKey = item.raw_label.toLowerCase();
      if (!aliasMap.has(aliasKey)) aliasMap.set(aliasKey, item.category_id);
    }
  }

  const newEntries = [];
  const updateEntries = [];
  for (const [key, candidate] of candidateMap) {
    if (typeof key === 'number') {
      candidate.id = key;
      updateEntries.push(candidatePayload(candidate, true));
    } else {
      newEntries.push({ tempKey: key, candidate });
    }
  }

  const insertedIdByTempKey = new Map();
  if (newEntries.length) {
    const payload = newEntries.map(({ candidate }) => candidatePayload(candidate, false));
    const { rows } = await db._pool.query({
      query_timeout: SYNC_WRITE_TIMEOUT_MS,
      text: `INSERT INTO master_leads (
         name, entity_type, category_id, category_label,
         primary_phone, phones, primary_email, emails,
         website, website_domain, address, city, state, pincode,
         latitude, longitude, google_place_id, google_data_id,
         instagram, facebook, linkedin, youtube, twitter_x, tiktok,
         socials, tags, ai_score, email_valid, whatsapp_valid,
         lead_status, verification_status, source_type, source_url,
         owner_user_id, extracted_by_name, folder_id, outreach_status,
         last_contacted_at, first_seen_at, last_seen_at
       )
       SELECT v.name, v.entity_type, v.category_id, v.category_label,
              v.primary_phone, v.phones, v.primary_email, v.emails,
              v.website, v.website_domain, v.address, v.city, v.state, v.pincode,
              v.latitude, v.longitude, v.google_place_id, v.google_data_id,
              v.instagram, v.facebook, v.linkedin, v.youtube, v.twitter_x, v.tiktok,
              v.socials, v.tags, v.ai_score, v.email_valid, v.whatsapp_valid,
              v.lead_status, v.verification_status, v.source_type, v.source_url,
              v.owner_user_id, v.extracted_by_name, v.folder_id, v.outreach_status,
              v.last_contacted_at, v.first_seen_at, v.last_seen_at
         FROM jsonb_to_recordset($1::jsonb) AS v(${RECORDSET_COLUMNS})
       RETURNING id, primary_phone, primary_email, website_domain, google_place_id`,
      values: [JSON.stringify(payload)],
    });
    for (const row of rows) {
      const lookupKeys = [];
      if (row.primary_phone) lookupKeys.push(`p:${row.primary_phone}`);
      if (row.primary_email) lookupKeys.push(`e:${String(row.primary_email).toLowerCase()}`);
      if (row.google_place_id) lookupKeys.push(`g:${row.google_place_id}`);
      if (row.website_domain && !IGNORED_DEDUPE_DOMAINS.has(row.website_domain)) {
        lookupKeys.push(`d:${row.website_domain}`);
      }
      let tempKey = null;
      for (const key of lookupKeys) {
        const found = ctx.index.get(key);
        if (typeof found === 'string' && found.startsWith('tmp:')) {
          tempKey = found;
          break;
        }
      }
      if (!tempKey) continue;
      insertedIdByTempKey.set(tempKey, Number(row.id));
    }
    // Fallback by insertion order for any row that could not be matched by key.
    if (insertedIdByTempKey.size < newEntries.length) {
      rows.forEach((row, idx) => {
        const entry = newEntries[idx];
        if (entry && !insertedIdByTempKey.has(entry.tempKey)) {
          insertedIdByTempKey.set(entry.tempKey, Number(row.id));
        }
      });
    }
    for (const { tempKey, candidate } of newEntries) {
      const realId = insertedIdByTempKey.get(tempKey);
      if (!realId) continue;
      candidate.id = realId;
      const keys = ctx.keySets.get(tempKey);
      if (keys) {
        for (const key of keys) ctx.index.set(key, realId);
        ctx.keySets.set(realId, keys);
        ctx.keySets.delete(tempKey);
      }
    }
    stats.created = insertedIdByTempKey.size;
  }

  if (updateEntries.length) {
    const updateColumns = RECORDSET_COLUMNS;
    await db._pool.query({
      query_timeout: SYNC_WRITE_TIMEOUT_MS,
      text: `UPDATE master_leads AS m SET
          name = v.name,
          entity_type = v.entity_type,
          category_id = v.category_id,
          category_label = v.category_label,
          primary_phone = v.primary_phone,
          phones = v.phones,
          primary_email = v.primary_email,
          emails = v.emails,
          website = v.website,
          website_domain = v.website_domain,
          address = v.address,
          city = v.city,
          state = v.state,
          pincode = v.pincode,
          latitude = v.latitude,
          longitude = v.longitude,
          google_place_id = v.google_place_id,
          google_data_id = v.google_data_id,
          instagram = v.instagram,
          facebook = v.facebook,
          linkedin = v.linkedin,
          youtube = v.youtube,
          twitter_x = v.twitter_x,
          tiktok = v.tiktok,
          socials = v.socials,
          tags = v.tags,
          ai_score = v.ai_score,
          email_valid = v.email_valid,
          whatsapp_valid = v.whatsapp_valid,
          lead_status = v.lead_status,
          verification_status = v.verification_status,
          source_type = v.source_type,
          source_url = v.source_url,
          owner_user_id = v.owner_user_id,
          extracted_by_name = v.extracted_by_name,
          folder_id = v.folder_id,
          outreach_status = v.outreach_status,
          last_contacted_at = v.last_contacted_at,
          first_seen_at = v.first_seen_at,
          last_seen_at = v.last_seen_at,
          updated_at = NOW()
        FROM jsonb_to_recordset($1::jsonb) AS v(id bigint, ${updateColumns})
       WHERE m.id = v.id`,
      values: [JSON.stringify(updateEntries)],
    });
    stats.updated = updateEntries.length;
  }

  for (const { secondaryId, primaryKey } of mergedExistingIds) {
    const resolvedPrimaryKey = resolveCandidateKey(remap, primaryKey);
    const primaryId = typeof resolvedPrimaryKey === 'number'
      ? resolvedPrimaryKey
      : insertedIdByTempKey.get(resolvedPrimaryKey);
    if (!primaryId || primaryId === secondaryId) continue;
    await db._pool.query(
      `UPDATE master_lead_sources SET master_lead_id = $1 WHERE master_lead_id = $2`,
      [primaryId, secondaryId],
    );
    await db._pool.query(`DELETE FROM master_leads WHERE id = $1`, [secondaryId]);
    stats.updated += 1;
  }

  if (sourceLinks.length) {
    const sourcePayload = [];
    for (const link of sourceLinks) {
      const resolvedKey = resolveCandidateKey(remap, link.candidate_key);
      const masterId = typeof resolvedKey === 'number'
        ? resolvedKey
        : insertedIdByTempKey.get(resolvedKey);
      if (!masterId) continue;
      sourcePayload.push({
        master_lead_id: masterId,
        source_type: link.source_type,
        source_ref: link.source_ref,
        source_url: link.source_url,
        captured_at: link.captured_at,
        captured_by: link.captured_by,
        raw: link.raw,
      });
    }
    if (sourcePayload.length) {
      await db._pool.query({
        query_timeout: SYNC_WRITE_TIMEOUT_MS,
        text: `INSERT INTO master_lead_sources
           (master_lead_id, source_type, source_ref, source_url, captured_at, captured_by, raw)
         SELECT v.master_lead_id, v.source_type, v.source_ref, v.source_url,
                v.captured_at, v.captured_by, v.raw
           FROM jsonb_to_recordset($1::jsonb) AS v(
             master_lead_id bigint, source_type text, source_ref text, source_url text,
             captured_at timestamptz, captured_by text, raw jsonb
           )
         ON CONFLICT (source_type, source_ref) DO NOTHING`,
        values: [JSON.stringify(sourcePayload)],
      });
    }
  }

  if (aliasMap.size) {
    const aliasPayload = [...aliasMap.entries()].map(([raw_label, category_id]) => ({ raw_label, category_id }));
    await db._pool.query({
      query_timeout: SYNC_WRITE_TIMEOUT_MS,
      text: `INSERT INTO master_category_aliases (raw_label, category_id)
       SELECT v.raw_label, v.category_id
         FROM jsonb_to_recordset($1::jsonb) AS v(raw_label text, category_id bigint)
       ON CONFLICT (raw_label) DO NOTHING`,
      values: [JSON.stringify(aliasPayload)],
    });
  }

  return stats;
}

function addStats(total, part) {
  total.scanned += part.scanned || 0;
  total.created += part.created || 0;
  total.updated += part.updated || 0;
  total.skipped += part.skipped || 0;
}

async function linkedSourceRefs(sourceType) {
  const { rows } = await db._pool.query(
    `SELECT source_ref FROM master_lead_sources WHERE source_type = $1`,
    [sourceType],
  );
  return new Set(rows.map((row) => String(row.source_ref)));
}

async function syncExtractor(ctx, stats) {
  const batchSize = BATCH_SIZE.extractor;
  let cursor = null;
  for (;;) {
    const params = [batchSize];
    let whereSql = `WHERE s.id IS NULL`;
    if (cursor) {
      params.unshift(cursor);
      whereSql += ' AND l.id > $1::uuid';
    }
    const limitParam = `$${params.length}`;
    const { rows } = await db._pool.query(
      `SELECT l.id, l.entity_type, l.display_name, l.category, l.category_label,
              l.address, l.phone_e164, l.phone_raw, l.phone_region_state, l.phone_region_city,
              l.website, l.email, l.source_url, l.captured_at, l.verification_status,
              l.lead_status, l.owner_name, l.owner_user_id, l.folder_id,
              l.ai_score, l.email_valid, l.whatsapp_valid, l.created_at
         FROM extractor_leads l
         LEFT JOIN master_lead_sources s
           ON s.source_type = 'extractor' AND s.source_ref = l.id::text
         ${whereSql}
        ORDER BY l.id
        LIMIT ${limitParam}`,
      params,
    );
    if (!rows.length) break;
    cursor = String(rows[rows.length - 1].id);
    const items = rows.map((row) => normalizeExtractorRow(row, ctx.taxonomy, ctx.users));
    addStats(stats, await processNormalizedBatch(items, ctx));
    if (rows.length < batchSize) break;
  }
}

async function syncMaps(ctx, stats) {
  const batchSize = BATCH_SIZE.maps_scraper;
  let cursor = 0;
  for (;;) {
    const { rows } = await db._pool.query(
      `SELECT r.id, r.job_id, r.title, r.phone, r.emails, r.website, r.category, r.categories,
              r.address, r.complete_address, r.instagram, r.facebook, r.linkedin, r.youtube,
              r.x, r.tiktok, r.place_id, r.data_id, r.latitude, r.longitude, r.link,
              r.email_valid, r.created_at,
              j.city AS job_city, j.user_id AS job_user_id, j.user_name AS job_user_name,
              j.keyword AS job_keyword, j.business_type AS job_business_type,
              j.saved_folder_id, j.target_folder_id, j.created_at AS job_created_at
         FROM maps_scrape_job_rows r
         JOIN maps_scrape_jobs j ON j.id = r.job_id
         LEFT JOIN master_lead_sources s
           ON s.source_type = 'maps_scraper' AND s.source_ref = r.id::text
        WHERE r.id > $1
          AND COALESCE(r.filtered_out, FALSE) = FALSE
          AND s.id IS NULL
        ORDER BY r.id
        LIMIT $2`,
      [cursor, batchSize],
    );
    if (!rows.length) break;
    cursor = Number(rows[rows.length - 1].id);
    const items = rows.map((row) => normalizeMapsRow(row, ctx.taxonomy));
    addStats(stats, await processNormalizedBatch(items, ctx));
    if (rows.length < batchSize) break;
  }
}

async function syncAi(ctx, stats) {
  const batchSize = BATCH_SIZE.ai_scraper;
  const linked = await linkedSourceRefs('ai_scraper');
  let cursor = null;
  for (;;) {
    const params = [batchSize];
    let whereCursor = "WHERE jsonb_typeof(j.results) = 'array' AND jsonb_array_length(j.results) > 0";
    if (cursor) {
      params.unshift(cursor);
      whereCursor += ' AND j.id > $1::uuid';
    }
    const limitParam = `$${params.length}`;
    const { rows } = await db._pool.query(
      `SELECT j.id, j.user_id, j.user_name, j.business_type, j.keyword, j.state, j.district,
              j.city, j.folder_id, j.saved_folder_id, j.results, j.created_at, j.finished_at
         FROM ai_scrape_jobs j
         ${whereCursor}
        ORDER BY j.id
        LIMIT ${limitParam}`,
      params,
    );
    if (!rows.length) break;
    cursor = String(rows[rows.length - 1].id);
    const items = [];
    for (const job of rows) {
      const results = Array.isArray(job.results) ? job.results : [];
      results.forEach((result, index) => {
        if (!result || typeof result !== 'object') return;
        const ref = `${job.id}#${index}`;
        if (linked.has(ref)) return;
        linked.add(ref);
        items.push(normalizeAiResult(job, result, index, ctx.taxonomy));
      });
    }
    if (items.length) {
      addStats(stats, await processNormalizedBatch(items, ctx));
    }
    if (rows.length < batchSize) break;
  }
}

export async function runMasterLeadSync({ source = 'all' } = {}) {
  await ensureMasterLeadsSchema();
  const wanted = source && source !== 'all' ? String(source) : 'all';
  if (wanted !== 'all' && !SYNC_SOURCES.includes(wanted)) {
    const err = new Error(`Unknown master sync source: ${source}`);
    err.status = 400;
    throw err;
  }

  const lockClient = await db._pool.connect();
  let locked = false;
  let runId = null;
  const stats = { scanned: 0, created: 0, updated: 0, skipped: 0 };
  try {
    const lockRes = await lockClient.query(`SELECT pg_try_advisory_lock(hashtext('master_leads_sync')) AS ok`);
    locked = Boolean(lockRes.rows[0]?.ok);
    if (!locked) {
      return { busy: true, message: 'Master database sync is already running.' };
    }
    await db._pool.query(
      `UPDATE master_sync_runs
          SET finished_at = NOW(), error = COALESCE(error, 'Interrupted before completion')
        WHERE finished_at IS NULL`,
    );
    const runRes = await db._pool.query(
      `INSERT INTO master_sync_runs (source_type) VALUES ($1) RETURNING id`,
      [wanted],
    );
    runId = Number(runRes.rows[0].id);

    const taxonomy = await loadTaxonomy();
    const users = await loadUsersMap();
    const ctx = buildSyncContext(taxonomy, users);
    await loadMasterIndex(ctx);

    const sources = wanted === 'all' ? SYNC_SOURCES : [wanted];
    for (const src of sources) {
      if (src === 'extractor') {
        await syncExtractor(ctx, stats);
      } else if (src === 'maps_scraper') {
        await syncMaps(ctx, stats);
      } else if (src === 'ai_scraper') {
        await syncAi(ctx, stats);
      }
    }

    await db._pool.query(
      `UPDATE master_sync_runs
          SET finished_at = NOW(), scanned = $2, created_count = $3,
              updated_count = $4, skipped_count = $5
        WHERE id = $1`,
      [runId, stats.scanned, stats.created, stats.updated, stats.skipped],
    );
    return {
      ok: true,
      run_id: runId,
      source: wanted,
      ...stats,
      finished_at: nowIso(),
    };
  } catch (err) {
    if (runId) {
      await db._pool.query(
        `UPDATE master_sync_runs
            SET finished_at = NOW(), scanned = $2, created_count = $3,
                updated_count = $4, skipped_count = $5, error = $6
          WHERE id = $1`,
        [runId, stats.scanned, stats.created, stats.updated, stats.skipped, String(err?.message || err).slice(0, 1000)],
      ).catch(() => {});
    }
    throw err;
  } finally {
    if (locked) {
      await lockClient.query(`SELECT pg_advisory_unlock(hashtext('master_leads_sync'))`).catch(() => {});
    }
    lockClient.release();
  }
}

let syncTimer = null;
let syncRunning = false;

export function startMasterLeadSyncScheduler() {
  if (syncTimer) return syncTimer;
  const tick = async () => {
    if (syncRunning) return;
    syncRunning = true;
    try {
      const res = await runMasterLeadSync({ source: 'all' });
      if (res?.busy) return;
      if (res?.created || res?.updated) {
        console.log(`[master-leads] sync done: +${res.created} created, ${res.updated} updated, ${res.skipped} skipped`);
      }
    } catch (err) {
      console.error('[master-leads] sync failed:', err?.message || err);
    } finally {
      syncRunning = false;
    }
  };
  const initialDelay = Math.max(5000, Number(process.env.MASTER_LEADS_SYNC_INITIAL_DELAY_MS) || 45000);
  const interval = Math.max(60000, Number(process.env.MASTER_LEADS_SYNC_INTERVAL_MS) || 15 * 60 * 1000);
  const initial = setTimeout(() => { tick(); }, initialDelay);
  if (typeof initial.unref === 'function') initial.unref();
  syncTimer = setInterval(() => { tick(); }, interval);
  if (typeof syncTimer.unref === 'function') syncTimer.unref();
  return syncTimer;
}

export async function getMasterLeadsOverview() {
  await ensureMasterLeadsSchema();
  await ensureTaxonomySeeded();

  const totalsRes = await db._pool.query(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE primary_email IS NOT NULL AND primary_email <> '')::int AS with_email,
       count(*) FILTER (WHERE email_valid IS TRUE)::int AS valid_emails,
       count(*) FILTER (WHERE primary_phone IS NOT NULL AND primary_phone <> '')::int AS with_phone,
       count(*) FILTER (WHERE whatsapp_valid IS TRUE)::int AS whatsapp_valid,
       count(*) FILTER (WHERE last_contacted_at IS NOT NULL OR outreach_status IN ('sent', 'replied', 'contacted'))::int AS contacted,
       count(*) FILTER (WHERE first_seen_at >= NOW() - INTERVAL '7 days')::int AS new_this_week,
       count(*) FILTER (WHERE website IS NOT NULL AND website <> '')::int AS with_website
     FROM master_leads`,
  );
  const totals = totalsRes.rows[0] || {};

  const categoriesRes = await db._pool.query(
    `SELECT c.id, c.slug, c.name, c.color, c.sort_order,
            count(m.id)::int AS count
       FROM master_categories c
       LEFT JOIN master_leads m ON m.category_id = c.id
      GROUP BY c.id, c.slug, c.name, c.color, c.sort_order
      ORDER BY c.sort_order, c.id`,
  );

  const sourcesRes = await db._pool.query(
    `SELECT source_type, count(DISTINCT master_lead_id)::int AS count
       FROM master_lead_sources
      GROUP BY source_type
      ORDER BY count DESC`,
  );
  const sourceMap = new Map(sourcesRes.rows.map((row) => [row.source_type, row.count]));
  const sources = SYNC_SOURCES.map((key) => ({
    key,
    label: SOURCE_LABEL[key],
    count: sourceMap.get(key) || 0,
  }));

  const citiesRes = await db._pool.query(
    `SELECT city, count(*)::int AS count
       FROM master_leads
      WHERE city IS NOT NULL AND btrim(city) <> ''
      GROUP BY city
      ORDER BY count DESC, city ASC
      LIMIT 100`,
  );

  const ownersRes = await db._pool.query(
    `SELECT owner_user_id, extracted_by_name, count(*)::int AS count
       FROM master_leads
      WHERE (owner_user_id IS NOT NULL AND owner_user_id <> '')
         OR (extracted_by_name IS NOT NULL AND extracted_by_name <> '')
      GROUP BY owner_user_id, extracted_by_name
      ORDER BY count DESC
      LIMIT 100`,
  );

  const runsRes = await db._pool.query(
    `SELECT id, source_type, started_at, finished_at, scanned, created_count,
            updated_count, skipped_count, error
       FROM master_sync_runs
      ORDER BY id DESC
      LIMIT 1`,
  );

  const categories = categoriesRes.rows.map((row) => ({
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    color: row.color,
    sort_order: row.sort_order,
    count: Number(row.count) || 0,
  }));

  const sourcesLinked = sourcesRes.rows;

  return {
    totals: {
      total: Number(totals.total) || 0,
      with_email: Number(totals.with_email) || 0,
      valid_emails: Number(totals.valid_emails) || 0,
      with_phone: Number(totals.with_phone) || 0,
      whatsapp_valid: Number(totals.whatsapp_valid) || 0,
      contacted: Number(totals.contacted) || 0,
      new_this_week: Number(totals.new_this_week) || 0,
      with_website: Number(totals.with_website) || 0,
    },
    categories,
    sources,
    cities: citiesRes.rows.map((row) => ({ city: row.city, count: Number(row.count) || 0 })),
    owners: ownersRes.rows.map((row) => ({
      owner_user_id: row.owner_user_id || '',
      extracted_by_name: row.extracted_by_name || '',
      count: Number(row.count) || 0,
    })),
    last_sync: runsRes.rows[0] ? {
      id: Number(runsRes.rows[0].id),
      source_type: runsRes.rows[0].source_type,
      started_at: runsRes.rows[0].started_at,
      finished_at: runsRes.rows[0].finished_at,
      scanned: runsRes.rows[0].scanned,
      created_count: runsRes.rows[0].created_count,
      updated_count: runsRes.rows[0].updated_count,
      skipped_count: runsRes.rows[0].skipped_count,
      error: runsRes.rows[0].error,
    } : null,
  };
}

function buildListFilters(query = {}) {
  const where = [];
  const params = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  const category = trimText(query.category);
  if (category && category !== 'all') {
    const p = add(category);
    where.push(`m.category_id = (SELECT id FROM master_categories WHERE slug = ${p} LIMIT 1)`);
  }
  const search = trimText(query.q || query.search);
  if (search) {
    const p = add(`%${search}%`);
    where.push(`(m.name ILIKE ${p} OR m.primary_email ILIKE ${p} OR m.primary_phone ILIKE ${p}
      OR m.website ILIKE ${p} OR m.city ILIKE ${p} OR m.address ILIKE ${p})`);
  }
  const city = trimText(query.city);
  if (city && city !== 'all') {
    const p = add(city);
    where.push(`lower(COALESCE(m.city, '')) = lower(${p})`);
  }
  const source = trimText(query.source);
  if (source && source !== 'all') {
    const p = add(source);
    where.push(`EXISTS (
      SELECT 1 FROM master_lead_sources s
       WHERE s.master_lead_id = m.id AND s.source_type = ${p}
    )`);
  }
  const owner = trimText(query.owner);
  if (owner && owner !== 'all') {
    const p = add(owner);
    where.push(`(m.owner_user_id = ${p} OR lower(COALESCE(m.extracted_by_name, '')) = lower(${p}))`);
  }
  const email = trimText(query.email).toLowerCase();
  if (email === 'with') where.push(`m.primary_email IS NOT NULL AND m.primary_email <> ''`);
  else if (email === 'valid') where.push(`m.email_valid IS TRUE`);
  else if (email === 'missing') where.push(`(m.primary_email IS NULL OR m.primary_email = '')`);
  const whatsapp = trimText(query.whatsapp).toLowerCase();
  if (whatsapp === 'valid') where.push(`m.whatsapp_valid IS TRUE`);
  else if (whatsapp === 'unknown') where.push(`m.whatsapp_valid IS NOT TRUE`);
  else if (whatsapp === 'with_phone') where.push(`m.primary_phone IS NOT NULL AND m.primary_phone <> ''`);
  const status = trimText(query.status);
  if (status && status !== 'all') {
    const p = add(status);
    where.push(`COALESCE(m.lead_status, 'new') = ${p}`);
  }
  return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function orderByFor(sort) {
  switch (trimText(sort)) {
    case 'name': return 'lower(m.name) ASC, m.id ASC';
    case 'name_desc': return 'lower(m.name) DESC, m.id DESC';
    case 'score': return 'm.ai_score DESC NULLS LAST, m.id DESC';
    case 'category': return 'c.sort_order ASC NULLS LAST, lower(m.name) ASC';
    case 'city': return 'lower(COALESCE(m.city, \'\')) ASC, lower(m.name) ASC';
    case 'oldest': return 'm.first_seen_at ASC NULLS LAST, m.id ASC';
    case 'newest':
    default: return 'm.last_seen_at DESC NULLS LAST, m.id DESC';
  }
}

export async function listMasterLeads(query = {}) {
  await ensureMasterLeadsSchema();
  const { whereSql, params } = buildListFilters(query);
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 5000);
  const offset = (page - 1) * limit;
  const orderBy = orderByFor(query.sort);

  const countRes = await db._pool.query(
    `SELECT count(*)::int AS total FROM master_leads m ${whereSql}`,
    params,
  );
  const total = Number(countRes.rows[0]?.total) || 0;
  if (!total) {
    return { rows: [], total: 0, page, limit, pages: 0 };
  }

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  const { rows } = await db._pool.query(
    `SELECT m.id, m.name, m.entity_type, m.category_id,
            COALESCE(c.name, m.category_label) AS category_name,
            COALESCE(c.slug, 'other') AS category_slug,
            c.color AS category_color,
            m.primary_phone, m.phones, m.primary_email, m.emails,
            m.website, m.website_domain, m.address, m.city, m.state, m.pincode,
            m.google_place_id, m.instagram, m.facebook, m.linkedin, m.youtube,
            m.twitter_x, m.tiktok, m.ai_score, m.email_valid, m.whatsapp_valid,
            m.lead_status, m.verification_status, m.source_type, m.source_url,
            m.owner_user_id, m.extracted_by_name, m.folder_id,
            m.outreach_status, m.last_contacted_at, m.first_seen_at, m.last_seen_at,
            COALESCE((
              SELECT array_agg(DISTINCT s.source_type)
                FROM master_lead_sources s
               WHERE s.master_lead_id = m.id
            ), ARRAY[]::text[]) AS source_types,
            (
              SELECT count(*)::int FROM master_lead_sources s
               WHERE s.master_lead_id = m.id
            ) AS source_count
       FROM master_leads m
       LEFT JOIN master_categories c ON c.id = m.category_id
       ${whereSql}
      ORDER BY ${orderBy}
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params, limit, offset],
  );

  return {
    rows: rows.map((row) => ({
      ...row,
      id: Number(row.id),
      category_id: row.category_id != null ? Number(row.category_id) : null,
      source_types: row.source_types || [],
    })),
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
}

export async function getMasterLeadDetail(id) {
  await ensureMasterLeadsSchema();
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    const err = new Error('Invalid lead id');
    err.status = 400;
    throw err;
  }
  const leadRes = await db._pool.query(
    `SELECT m.*, COALESCE(c.name, m.category_label) AS category_name,
            COALESCE(c.slug, 'other') AS category_slug, c.color AS category_color
       FROM master_leads m
       LEFT JOIN master_categories c ON c.id = m.category_id
      WHERE m.id = $1
      LIMIT 1`,
    [numericId],
  );
  if (!leadRes.rows.length) {
    const err = new Error('Lead not found');
    err.status = 404;
    throw err;
  }
  const lead = leadRes.rows[0];
  lead.id = Number(lead.id);
  lead.category_id = lead.category_id != null ? Number(lead.category_id) : null;

  const sourcesRes = await db._pool.query(
    `SELECT id, source_type, source_ref, source_url, captured_at, captured_by, raw, created_at
       FROM master_lead_sources
      WHERE master_lead_id = $1
      ORDER BY captured_at DESC NULLS LAST, id DESC`,
    [numericId],
  );
  const sourceCounts = new Map();
  for (const source of sourcesRes.rows) {
    sourceCounts.set(source.source_type, (sourceCounts.get(source.source_type) || 0) + 1);
  }

  let outreach = [];
  if (lead.primary_phone) {
    try {
      const outreachRes = await db._pool.query(
        `SELECT id, phone_e164, status, sent_at, ngo_id, campaign_id
           FROM extractor_lead_outreach
          WHERE phone_e164 = $1
          ORDER BY sent_at DESC
          LIMIT 20`,
        [lead.primary_phone],
      );
      outreach = outreachRes.rows;
    } catch {
      outreach = [];
    }
  }

  return {
    lead,
    sources: sourcesRes.rows.map((source) => ({
      ...source,
      id: Number(source.id),
      source_label: SOURCE_LABEL[source.source_type] || source.source_type,
    })),
    source_summary: [...sourceCounts.entries()].map(([key, count]) => ({
      source_type: key,
      label: SOURCE_LABEL[key] || key,
      count,
    })),
    outreach,
  };
}

export const __masterLeadsTestUtils = {
  normalizePhone,
  normalizeEmails,
  normalizeWebsite,
  websiteDomainOf,
  categoryIdSlugFor,
};
