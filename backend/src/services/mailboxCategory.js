// Gmail-style inbox categories for the Bulk Email > Mailbox tab.
//
// The categories partition the inbox like Gmail's Primary / Promotions /
// Social / Updates / Forums / Purchases tabs. Classification uses sender
// address/domain, List-* / precedence headers (when a message is freshly
// synced over IMAP), subject keywords and a few conservative body phrases.
// Campaign replies and personal replies always stay in Primary so outreach
// follow-ups never disappear into a bulk tab.

export const MAILBOX_CATEGORIES = ['primary', 'promotions', 'social', 'updates', 'forums', 'purchases'];

const CATEGORY_SET = new Set(MAILBOX_CATEGORIES);

export function isMailboxCategory(value) {
  return CATEGORY_SET.has(String(value || '').trim().toLowerCase());
}

export function normalizeMailboxCategory(value, { fallback = 'primary' } = {}) {
  const normalized = String(value || '').trim().toLowerCase();
  return CATEGORY_SET.has(normalized) ? normalized : fallback;
}

const SOCIAL_DOMAINS = [
  'linkedin.com', 'lnkd.in', 'facebookmail.com', 'facebook.com', 'fb.com', 'instagram.com',
  'twitter.com', 'x.com', 't.co', 'pinterest.com', 'reddit.com', 'redditmail.com', 'quora.com',
  'youtube.com', 'tiktok.com', 'snapchat.com', 'whatsapp.com', 'telegram.org', 'telegram.me',
  'discord.com', 'discordapp.com', 'medium.com', 'threads.net', 'meetup.com', 'nextdoor.com',
  'tumblr.com', 'strava.com', 'goodreads.com', 'flickr.com', 'vk.com', 'weibo.com', 'line.me',
];
const SOCIAL_NAMES = /\b(linkedin|facebook|instagram|twitter|pinterest|reddit|quora|youtube|tiktok|snapchat|whatsapp|telegram|discord|medium|threads|meetup|nextdoor)\b/i;
const SOCIAL_SUBJECT = /\b(new invitation|connection request|sent you a (?:connection|message|request)|people you may know|followers?|followed you|started following|mentioned you|tagged you|commented on|liked your|reacted to|shared a post|viewed your profile|friend request|invitation to connect|message request|replied to your (?:post|comment)|new message on|you have \d+ new invitation)\b/i;

const FORUMS_DOMAINS = [
  'googlegroups.com', 'groups.io', 'discourse.org', 'discoursemail.com', 'yahoogroups.com',
  'sourceforge.net', 'freelists.org', 'simplelists.com', 'nabble.com', 'groups.yahoo.com',
];
const FORUMS_SUBJECT = /\b(daily digest|mailing list|view this discussion|posted in|new topic|topic digest|group digest)\b/i;
const FORUMS_BODY = /\b(you received this message because you are subscribed to|view this discussion|unsubscribe from this group|visit this group at|mailing list archive)\b/i;

const PURCHASES_DOMAINS = [
  'amazon.in', 'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.ae', 'flipkart.com', 'myntra.com',
  'ajio.com', 'tatacliq.com', 'nykaa.com', 'meesho.com', 'snapdeal.com', 'swiggy.com', 'zomato.com',
  'blinkit.com', 'zepto.co', 'bigbasket.com', 'dunzo.com', 'licious.in', 'milkbasket.com', 'uber.com',
  'ola.cab', 'olacabs.com', 'olacabs.in', 'rapido.bike', 'irctc.co.in', 'irctc.com', 'makemytrip.com',
  'goibibo.com', 'yatra.com', 'cleartrip.com', 'easemytrip.com', 'redbus.in', 'abhibus.com', 'ixigo.com',
  'paytm.com', 'phonepe.com', 'razorpay.com', 'stripe.com', 'paypal.com', 'shiprocket.in', 'delhivery.com',
  'bluedart.com', 'fedex.com', 'dhl.com', 'ups.com',
];
const PURCHASES_LOCAL = /(^|[._-])(orders?|order-?(?:update|status|confirm\w*)|billing|invoices?|receipts?|payments?|transactions?|shipping|shipments?|delivery|dispatch|tickets?|bookings?|reservations?)([._-]|$)/i;
const PURCHASES_SUBJECT = /\b(order\s+(?:confirmation|confirmed|placed|received|shipped|dispatched|delivered|out for delivery|update|cancelled|canceled|returned|refund)|your order|order\s*(?:#|no\.?|id|number)|invoice|tax invoice|receipt|payment\s+(?:received|successful|success|confirmed|failed|for)|payment of|transaction alert|amount debited|amount credited|debited from|credited to|booking\s+(?:confirmed|confirmation|id|details)|ticket\s+(?:confirmed|confirmation|booked)|e-?ticket|pnr|shipment|out for delivery|subscription\s+(?:renewed|renewal|activated|confirmed)|refund\s+(?:processed|initiated|credited))\b/i;
const PURCHASES_BODY = /\b(thank you for your order|your order (?:has been|is)|order (?:id|number|no\.?|#)|invoice (?:no\.?|number|#)|amount debited|has been dispatched|out for delivery)\b/i;

const PROMO_DOMAINS = [
  'mailchimp.com', 'mailchi.mp', 'sendgrid.net', 'hubspot.com', 'constantcontact.com',
  'campaign-archive.com', 'klaviyo.com', 'mailjet.com', 'brevo.com', 'sendinblue.com',
  'createsend.com', 'cmail20.com', 'aweber.com', 'activecampaign.com', 'drip.com',
];
const PROMO_LOCAL = /(^|[._-])(marketing|promo|promotions?|offers?|deals?|newsletters?|bulletins?|campaigns?|mailer)([._-]|$)/i;
const PROMO_SUBJECT = /\b(\d{1,2}%\s*off|flat\s+\d+%|sale|mega sale|great .* sale|big sale|discount|coupon|promo code|promo|special offer|limited[- ]time offer|offer|deals?|lowest price|best price|buy now|shop now|order now|limited period|exclusive (?:offer|deal|discount)|giveaway|free trial|early bird|new arrivals?|clearance|festive (?:sale|offer)|weekend (?:sale|offer)|save up to|cashback|no cost emi|grab (?:now|the)|chance to win|win a|webinar|masterclass|enroll now|register now|book now|subscribe now|don't miss|last chance|hurry)\b/i;
const PROMO_BODY = /\b(unsubscribe|view (?:this email )?in (?:your )?browser|shop now|use code|coupon code|limited time offer|click here to (?:shop|buy|claim))\b/i;

const UPDATES_DOMAINS = [
  'google.com', 'microsoft.com', 'apple.com', 'github.com', 'gitlab.com', 'slack.com', 'zoom.us',
  'dropbox.com', 'notion.so', 'canva.com', 'amazonaws.com', 'openai.com', 'cloudflare.com',
  'godaddy.com', 'hostinger.com', 'namecheap.com', 'meta.com', 'whatsapp.com', 'adobe.com',
  'atlassian.com', 'atlassian.net', 'salesforce.com', 'zoho.com', 'freshdesk.com', 'zendesk.com',
  'hdfcbank.com', 'icicibank.com', 'sbi.co.in', 'onlinesbi.sbi', 'axisbank.com', 'kotak.com',
  'kotak.bank.in', 'yesbank.in', 'indusind.com', 'bankofbaroda.in', 'pnb.bank.in', 'canarabank.com',
  'unionbankofindia.co.in', 'idfcfirstbank.com', 'federalbank.co.in',
];
const UPDATES_LOCAL = /(^|[._-])(no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|notify|alerts?|security|accounts?|support|helpdesk|help|service|system|admin|mailer|daemon|verify|verification)([._-]|$)/i;
const UPDATES_SUBJECT = /\b(verify|verification|verification code|security alert|security code|password|sign[- ]?in|login|log in|new device|2-step|two-factor|otp|one[- ]time|account (?:update|alert|notification|activity|security|data)|policy|terms of service|privacy (?:policy|notice)|statement|e-?statement|due|reminder|scheduled maintenance|maintenance|service alert|outage|incident|system status|status update|report is ready|monthly report|weekly report|subscription (?:renewal|expiring|expiry)|expires? soon|validity|confirmation|confirmed|received your (?:request|application|message|email)|we received|support request|ticket (?:created|received|updated)|case (?:created|updated)|application (?:received|status)|status of your)\b/i;
const HARD_UPDATES_SUBJECT = /\b(verify your|verification code|security alert|sign[- ]?in|password|2-step|two-factor|two factor|verify your identity|identity verification|terms of service|privacy policy|e-?statement|statement is ready|monthly statement)\b/i;
const BOUNCE_LOCAL = /^(mailer-daemon|mail-daemon|postmaster)$/i;
const BOUNCE_SUBJECT = /(undeliver|delivery status notification|mail delivery (?:failed|subsystem)|returned to sender|message not delivered|delivery has failed)/i;

function domainMatches(domain, candidates) {
  if (!domain) return false;
  return candidates.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`));
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  const entries = typeof headers.entries === 'function' ? headers.entries() : Object.entries(headers);
  for (const [key, raw] of entries) {
    if (!key) continue;
    let value = raw;
    if (Array.isArray(value)) {
      value = value.map((item) => (item && typeof item === 'object' ? (item.value ?? item.text ?? '') : item)).join(' ');
    } else if (value && typeof value === 'object') {
      value = value.value ?? value.text ?? '';
    }
    out[String(key).toLowerCase()] = String(value ?? '');
  }
  return out;
}

function gmailLabelCategory(headers) {
  const labels = String(headers['x-gmail-labels'] || '').toLowerCase();
  if (!labels) return null;
  for (const category of MAILBOX_CATEGORIES) {
    if (category === 'primary') continue;
    if (new RegExp(`category[_\\s-]*${category}`).test(labels)) return category;
  }
  return null;
}

export function classifyMailboxMessage({
  fromEmail,
  fromName,
  subject,
  bodyText,
  snippet,
  headers,
  accountEmail,
  campaignId,
  leadId,
} = {}) {
  const email = String(fromEmail || '').trim().toLowerCase();
  const [localPart = '', domain = ''] = email.split('@');
  const local = localPart.toLowerCase();
  const name = String(fromName || '').toLowerCase();
  const subjectText = String(subject || '');
  const subjectLower = subjectText.toLowerCase();
  const headerMap = headersToObject(headers);

  // Replies to our campaigns and self-forwarded contact-form mail are always
  // Primary — those are the leads the team must not miss.
  if (campaignId || leadId) return 'primary';
  if (accountEmail && email && email === String(accountEmail).trim().toLowerCase()) return 'primary';
  if (BOUNCE_LOCAL.test(local) || BOUNCE_SUBJECT.test(subjectLower)) return 'updates';

  const fromGmailLabel = gmailLabelCategory(headerMap);
  if (fromGmailLabel) return fromGmailLabel;

  const body = `${snippet || ''} ${bodyText || ''}`
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .toLowerCase()
    .slice(0, 4000);

  const listUnsubscribe = Boolean(headerMap['list-unsubscribe'] || headerMap['list-unsubscribe-post']);
  const precedence = String(headerMap['precedence'] || '').toLowerCase();
  const bulkHeader = listUnsubscribe || precedence === 'bulk' || precedence === 'list' || Boolean(headerMap['x-mailing-list']);
  const replyHeaders = Boolean(headerMap['in-reply-to'] || headerMap['references']);
  const replySubject = /^\s*(re|fw|fwd)\s*:/i.test(subjectText);

  // Social networks and social notification platforms.
  if (domainMatches(domain, SOCIAL_DOMAINS)
    || SOCIAL_NAMES.test(name)
    || SOCIAL_NAMES.test(local)
    || SOCIAL_SUBJECT.test(subjectLower)) {
    return 'social';
  }

  // Mailing lists / Google Groups / Discourse digests.
  if (domainMatches(domain, FORUMS_DOMAINS)
    || domain === 'groups.google.com'
    || headerMap['x-mailing-list']
    || headerMap['x-beenthere']
    || (headersHaveListId(headerMap) && (precedence === 'list' || /groups|lists|discourse|mailman/i.test(domain)))
    || FORUMS_SUBJECT.test(subjectLower)
    || FORUMS_BODY.test(body)) {
    return 'forums';
  }

  // A human reply without bulk headers should stay in Primary even if the
  // quoted subject happens to contain words like "offer" or "order".
  const automatedLocal = /(no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|notify|alerts?|security|accounts?|support|helpdesk|service|system|admin|mailer|daemon|billing|orders?|invoices?|payments?|transactions?|shipping|dispatch|tickets?|bookings?)/i.test(local);
  if ((replyHeaders || replySubject) && !bulkHeader && !automatedLocal && !PROMO_LOCAL.test(local) && !PURCHASES_LOCAL.test(local)) {
    return 'primary';
  }

  // Account security / verification / policy mails are Updates even when the
  // sender local part happens to contain "payments" (e.g. Google payments).
  if (HARD_UPDATES_SUBJECT.test(subjectLower)) return 'updates';

  // Orders, bookings, receipts, invoices and bank transaction alerts.
  if (domainMatches(domain, PURCHASES_DOMAINS)
    || PURCHASES_LOCAL.test(local)
    || PURCHASES_SUBJECT.test(subjectLower)) {
    return 'purchases';
  }
  // Body check is deliberately conservative: only with automated/bulk mail.
  if ((bulkHeader || automatedLocal) && PURCHASES_BODY.test(body) && /order|invoice|payment|booking|ticket|debited/i.test(subjectLower)) {
    return 'purchases';
  }

  // Marketing offers, newsletters and bulk promotions.
  if (domainMatches(domain, PROMO_DOMAINS)
    || PROMO_LOCAL.test(local)
    || PROMO_SUBJECT.test(subjectLower)
    || (bulkHeader && PROMO_BODY.test(body))) {
    return 'promotions';
  }

  // Account, security, service and statement notifications.
  if (domainMatches(domain, UPDATES_DOMAINS)
    || UPDATES_LOCAL.test(local)
    || UPDATES_SUBJECT.test(subjectLower)
    || UPDATES_LOCAL.test(name)) {
    return 'updates';
  }

  return 'primary';
}

function headersHaveListId(headers) {
  return Boolean(headers['list-id'] || headers['list-post'] || headers['list-help'] || headers['list-subscribe']);
}

export default classifyMailboxMessage;
