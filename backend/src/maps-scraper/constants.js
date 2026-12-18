/**
 * Google Maps Scraper — constants shared by the parser, the browser collector and the
 * website-enrichment pass.
 *
 * The scraper talks to Google Maps through a real (headless) Chrome with puppeteer-core,
 * reads the same result batches the Maps page downloads, and derives the same lead
 * fields as the standalone kit (name, phone, emails, website, category, address,
 * rating, reviews, socials, ad pixels), stored in CRM Postgres.
 */

// Google consent interstitial is skipped when these cookies exist (EU / some regions).
export const CONSENT_COOKIES = {
  CONSENT: 'YES+cb.20210720-07-p0.en+FX+410',
  SOCS: 'CAISHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg',
};

// End-of-list marker in the results feed.
export const END_CLASS = 'HlvSq';
export const END_MARKERS = [
  "You've reached the end of the list", 'reached the end',
  'Vous êtes arrivé à la fin de la liste', 'Has llegado al final de la lista',
  'Du hast das Ende der Liste erreicht', 'Hai raggiunto la fine dell\'elenco',
  'Você chegou ao fim da lista', 'Chegou ao fim da lista', 'Je hebt het einde van de lijst bereikt',
  'Listenin sonuna ulaştınız', 'Dotarłeś do końca listy', 'Du har nått slutet av listan',
];

// Result batch requests the Maps page sends while the feed scrolls.
export const BATCH_URL_RE = /^https:\/\/www\.google\.[a-z.]+\/search\?.*tbm=map/;
export const PLACE_URL_RE = /^https:\/\/www\.google\.[a-z.]+\/maps\/preview\/place\?/;

// Seconds to wait after a scroll for the page to ask for the next batch, and for the answer.
export const SETTLE_SECONDS = 6;
export const SLOW_BATCH_SECONDS = 45;

export const CONSENT_WORDS = [
  'reject all', 'accept all', 'alle ablehnen', 'alle akzeptieren', 'tout refuser', 'tout accepter',
  'rechazar todo', 'aceptar todo', 'rifiuta tutto', 'accetta tutto', 'rejeitar tudo', 'aceitar tudo',
  'alles afwijzen', 'alles accepteren', 'tümünü reddet', 'tümünü kabul et', 'odrzuć wszystko',
  'zaakceptuj wszystko', 'avvisa alla', 'godkänn alla', 'afvis alle', 'accepter alle',
];

// JavaScript evaluated in the Maps tab.
export const JS_FEED = `!!document.querySelector('div[role="feed"]')`;
export const JS_LINKS = `(() => {
  const out = [];
  for (const a of document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]'))
    out.push({ href: a.href, label: a.getAttribute('aria-label') || '' });
  return out;
})()`;
export const JS_SCROLL = `(() => {
  const f = document.querySelector('div[role="feed"]');
  if (!f) return null;
  f.scrollTo(0, f.scrollHeight);
  return f.scrollHeight;
})()`;
export const JS_END = `(() => {
  const f = document.querySelector('div[role="feed"]');
  return f ? { cls: !!f.querySelector('.${END_CLASS}'), text: f.innerText } : null;
})()`;
export const JS_CONSENT = `(() => {
  const forms = [...document.querySelectorAll('form[action*="consent"]')];
  const reject = forms.find(f => f.querySelector('input[name="set_eom"][value="true"]'));
  let b = reject && reject.querySelector('button, input[type="submit"]');
  const words = ${JSON.stringify(CONSENT_WORDS)};
  if (!b) b = [...document.querySelectorAll('button')].find(x => words.some(w => x.innerText.toLowerCase().includes(w)));
  if (b) { b.click(); return true; } return false;
})()`;

// Index paths inside a place entity carried by a search batch.
export const FIELD_PATHS = {
  title: [11],
  category: [13, 0],
  address: [18],
  website: [7, 0],
  phone: [178, 0, 0],
  review_rating: [4, 7],
  review_count: [4, 8],
  reviews_link: [4, 3, 0],
  latitude: [9, 2],
  longitude: [9, 3],
  place_id: [78],
  data_id: [10],
  open_state: [203, 1, 4, 0],
  thumbnail: [72, 0, 0, 6, 0],
  timezone: [30],
  price_range: [4, 2],
  description: [32, 1, 1],
};
export const LIST_PATHS = { categories: [13], address_lines: [2] };
export const HOURS_PATH = [203, 0];
export const ADDRESS_PATH = [183, 1];
export const ADDRESS_PARTS = { borough: 0, street: 1, city: 3, postal_code: 4, state: 5, country: 6 };
export const ABOUT_PATH = [100, 1];
export const RESERVATIONS_PATH = [46];
export const ACTIONS_PATH = [75, 0];
export const ORDER_GROUP = 3;
export const ORDER_ITEM = [[1, 2, 0], [0, 0]];
export const MENU_PATH = [38];
export const PANEL_FIELDS = [
  'review_count', 'reviews_link', 'open_hours', 'complete_address', 'about',
  'credit_cards_accepted', 'reservations', 'order_online', 'menu',
];
export const HISTOGRAM_PATH = [175, 3];
export const REVIEWS_PATH = [175, 9, 0, 0];
export const ENTRIES_INDEX = 64;
export const IMAGES_MAX = 20;
export const IMAGE_URL_MAX = 1000;

// Lead columns in the order used by the standalone kit, plus our extra columns.
export const COLUMNS = [
  'input_id', 'link', 'title', 'category', 'address', 'open_hours', 'popular_times', 'website',
  'phone', 'plus_code', 'review_count', 'review_rating', 'reviews_per_rating', 'latitude',
  'longitude', 'cid', 'status', 'descriptions', 'reviews_link', 'thumbnail', 'timezone',
  'price_range', 'data_id', 'street_view_url', 'place_id', 'images', 'reservations',
  'order_online', 'menu', 'owner', 'complete_address', 'credit_cards_accepted', 'about',
  'user_reviews', 'user_reviews_extended', 'emails',
];
export const EXTRA_COLUMNS = ['categories'];
export const SOCIAL_COLUMNS = ['instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'x'];
export const LEAD_COLUMNS = ['title', 'phone', 'emails', 'website', 'category', 'address', 'review_rating', 'review_count'];
export const RENAME = { open_state: 'status', description: 'descriptions' };
export const TECH_COLUMNS = [
  'fb_pixel', 'google_ads_tag', 'analytics', 'bing_ads', 'linkedin_insight', 'tiktok_pixel',
  'cms', 'mobile_friendly', 'intent_score',
];

// What Excel / Sheets would run as a formula (a phone number is not).
export const FORMULA_RE = /^'*(?:[=@\t\r]|[+-](?![\d\s().-]*(?:(?:[Ee][Xx][Tt]\.?|[Xx])\s*\d+)?$))/;

export const SEARCH_UA = 'Mozilla/5.0 (compatible; UCS-CRM-MapsScraper/1.0)';
export const SITE_TIMEOUT_MS = 10000;
export const SITE_HARD_MS = 25000;
export const SITE_MAX_BYTES = 600000;
export const SITE_WORKERS = 8;
export const MAX_EMAILS = 3;
export const EMAIL_HOST_LOOKUP = 'https://dns.google/resolve?';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
export const BACKOFF_SECONDS = [30, 90];
