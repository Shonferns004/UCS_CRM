import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contactLinks, csvSafe, dig, extractEmails, findSocials, findTech, isRealEmail, ownsSite,
  parseBatch, parseLink, parsePlace, placeKey, plusCode, searchUrl, toRow, intentScore,
} from './parse.js';
import { gridCells, inBbox } from './geocode.js';
import { isPublicIp } from './enrich.js';

const sparse = (len) => new Array(len).fill(null);

function sampleEntity() {
  const e = sparse(210);
  e[11] = 'Test Cafe';
  e[13] = ['Cafe', 'coffee_shop', 'test'];
  e[18] = '123 Main St, Pune';
  e[7] = ['https://testcafe.example/', 'testcafe.example'];
  e[178] = [['+91 98765 43210']];
  e[4] = sparse(9);
  e[4][7] = 4.5;
  e[4][8] = 1234;
  e[9] = sparse(4);
  e[9][2] = 18.5204;
  e[9][3] = 73.8567;
  e[78] = 'ChIJtest_place_123';
  e[10] = '0x1234abcd:0x5678ef01';
  e[30] = 'Asia/Kolkata';
  e[203] = sparse(2);
  const week = [];
  for (let day = 1; day <= 7; day += 1) week.push([`Day${day}`, day, 'x', [['9 AM–8 PM']]]);
  e[203][0] = week;
  e[183] = [null, ['', 'Main St', '', 'Pune', '411001', 'Maharashtra', 'India']];
  return e;
}

function sampleBatchBody(entities) {
  const data = sparse(65);
  data[64] = entities.map((entity) => [null, entity]);
  return `)]}'\n${JSON.stringify(data)}`;
}

test('dig and asList follow index paths safely', () => {
  const node = [[1, [2, 3]]];
  assert.equal(dig(node, [0, 1, 0]), 2);
  assert.equal(dig(node, [0, 5]), null);
  assert.equal(dig('x', [0]), null);
  assert.deepEqual(dig(sampleEntity(), [11]), 'Test Cafe');
});

test('parseBatch reads places from a Google Maps result batch', () => {
  const body = sampleBatchBody([sampleEntity(), [null, { 1: 'no title' }]]);
  const rows = parseBatch(body);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.title, 'Test Cafe');
  assert.equal(r.category, 'Cafe');
  assert.equal(r.website, 'https://testcafe.example/');
  assert.equal(r.phone, '+91 98765 43210');
  assert.equal(r.review_rating, 4.5);
  assert.equal(r.review_count, 1234);
  assert.equal(r.place_id, 'ChIJtest_place_123');
  assert.equal(r.cid, BigInt('0x5678ef01').toString());
  assert.equal(r.open_hours, JSON.stringify({
    Day1: ['9 AM–8 PM'], Day2: ['9 AM–8 PM'], Day3: ['9 AM–8 PM'], Day4: ['9 AM–8 PM'],
    Day5: ['9 AM–8 PM'], Day6: ['9 AM–8 PM'], Day7: ['9 AM–8 PM'],
  }));
  assert.equal(r.complete_address, JSON.stringify({
    borough: '', street: 'Main St', city: 'Pune', postal_code: '411001', state: 'Maharashtra', country: 'India',
  }));
});

test('parseBatch tolerates bad JSON and missing entries', () => {
  assert.deepEqual(parseBatch('not json'), []);
  assert.deepEqual(parseBatch(')]}\'\n{}'), []);
  assert.deepEqual(parseBatch(null), []);
});

test('toRow builds the lead columns, plus code and Maps link', () => {
  const place = parseBatch(sampleBatchBody([sampleEntity()]))[0];
  const row = toRow(place, 'cafes in Pune');
  assert.equal(row.input_id, 'cafes in Pune');
  assert.equal(row.title, 'Test Cafe');
  assert.equal(row.plus_code, '7JCMGVC4+5M');
  assert.match(row.link, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Test%20Cafe&query_place_id=ChIJtest_place_123$/);
  assert.equal(row.status, '');
  assert.equal(row.emails, '');
  assert.equal(placeKey(place), place.data_id);
});

test('plusCode matches the kit implementation and rejects junk', () => {
  assert.equal(plusCode('37.4220', '-122.0840'), '849VCWC8+RC');
  assert.equal(plusCode('30.2672', '-97.7431'), '86247784+VQ');
  assert.equal(plusCode('', ''), '');
  assert.equal(plusCode('abc', '1'), '');
});

test('parseLink extracts ids and coordinates from a place URL', () => {
  const href = 'https://www.google.com/maps/place/Some+Cafe/data=!4m2!3m1!1s0x3bc2bf2e67461101:0x828d43bf05b171c1!3d18.5204!4d73.8567!19sChIJtest_place_123';
  const p = parseLink(href, 'Some Cafe');
  assert.equal(p.title, 'Some Cafe');
  assert.equal(p.data_id, '0x3bc2bf2e67461101:0x828d43bf05b171c1');
  assert.equal(p.latitude, '18.5204');
  assert.equal(p.longitude, '73.8567');
  assert.equal(p.place_id, 'ChIJtest_place_123');
});

test('parsePlace reads reviews and histogram from a place panel body', () => {
  const entity = sampleEntity();
  entity[175] = sparse(10);
  entity[175][3] = [1, 2, 3, 4, 5];
  // Each review item r: rating r[0][2][0][0], text r[0][2][15][0][0], when r[0][1][6].
  const node = sparse(3);
  node[1] = sparse(7);
  node[1][6] = '2 weeks ago';
  node[2] = sparse(16);
  node[2][0] = [5];
  node[2][15] = [['Great place']];
  const wrapper = sparse(1);
  wrapper[0] = node;
  entity[175][9] = sparse(1);
  entity[175][9][0] = sparse(1);
  entity[175][9][0][0] = [wrapper]; // entity[175][9][0][0] is the list of review items
  const data = sparse(7);
  data[6] = entity;
  const out = parsePlace(`)]}'\n${JSON.stringify(data)}`, 5);
  assert.equal(out.reviews_per_rating, JSON.stringify({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }));
  assert.equal(out.user_reviews, JSON.stringify([{ Rating: 5, When: '2 weeks ago', Description: 'Great place' }]));
  assert.equal(out.review_count, 1234);
});

test('searchUrl encodes the query and optional map centre', () => {
  assert.equal(
    searchUrl('cafes in Pune', '18.52', '73.85', 15, 'en', 'in'),
    'https://www.google.com/maps/search/cafes%20in%20Pune/@18.52,73.85,15z?hl=en&gl=in',
  );
  assert.equal(searchUrl('cafes', null, null), 'https://www.google.com/maps/search/cafes?hl=en');
});

test('csvSafe guards formulas but leaves phone numbers alone', () => {
  assert.equal(csvSafe('=HYPERLINK("http://x")'), '\'=HYPERLINK("http://x")');
  assert.equal(csvSafe('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvSafe('+91 98765 43210'), '+91 98765 43210');
  assert.equal(csvSafe('- 123'), '- 123');
  assert.equal(csvSafe('+1 512-555-0100 ext. 12'), '+1 512-555-0100 ext. 12');
  assert.equal(csvSafe('Test Cafe'), 'Test Cafe');
});

test('extractEmails decodes obfuscation, drops junk and puts the site domain first', () => {
  const key = 0x5a;
  const encoded = key.toString(16) + [...'hello@testsite.com'].map((ch) => (ch.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');
  const html = `
    <p>Write to info&#64;testsite.com or sales [at] testsite [dot] com</p>
    <a href="mailto:owner@gmail.com">mail</a>
    <p>placeholder user@example.com and noreply@testsite.com</p>
    <a href="/cdn-cgi/l/email-protection#${encoded}">mail</a>
    <img src="logo@2x.png">
  `;
  const found = extractEmails(html, 'https://www.testsite.com');
  assert.ok(found.includes('info@testsite.com'));
  assert.ok(found.includes('sales@testsite.com'));
  assert.ok(found.includes('hello@testsite.com'));
  assert.ok(found.length <= 3);
  assert.equal(found[0], 'info@testsite.com');
  assert.ok(!found.some((e) => e.includes('example') || e.includes('noreply') || e.endsWith('.png')));
  assert.equal(isRealEmail('user@example.com'), false);
  assert.equal(isRealEmail('0123456789abcdef@testsite.com'), false);
  assert.equal(isRealEmail('hello@testsite.com'), true);
});

test('findSocials picks profile links and skips login/share pages', () => {
  const html = `
    <a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a>
    <a href="https://www.facebook.com/testcafe">FB</a>
    <a href="https://instagram.com/login">login</a>
    <a href="https://www.instagram.com/testcafe.pune/">IG</a>
    <a href="https://www.linkedin.com/company/test-cafe/">LI</a>
    <a href="https://twitter.com/intent/tweet">tweet</a>
  `;
  const s = findSocials(html);
  assert.equal(s.facebook, 'https://www.facebook.com/testcafe');
  assert.equal(s.instagram, 'https://www.instagram.com/testcafe.pune');
  assert.equal(s.linkedin, 'https://www.linkedin.com/company/test-cafe');
  assert.equal(s.x, '');
  assert.equal(s.tiktok, '');
});

test('findTech detects pixels, platform and mobile viewport', () => {
  const html = `<html><head><meta name="viewport" content="width=device-width">
    <script src="https://connect.facebook.net/en_US/fbevents.js"></script>
    <script>gtag('config', 'G-ABC123');</script>
    <link rel="stylesheet" href="/wp-content/themes/x/style.css"></head></html>`;
  const t = findTech(html);
  assert.equal(t.fb_pixel, 'yes');
  assert.equal(t.analytics, 'yes');
  assert.equal(t.google_ads_tag, 'no');
  assert.equal(t.cms, 'wordpress');
  assert.equal(t.mobile_friendly, 'yes');
  assert.deepEqual(findTech(''), { fb_pixel: '', google_ads_tag: '', analytics: '', bing_ads: '', linkedin_insight: '', tiktok_pixel: '', cms: '', mobile_friendly: '' });
});

test('ownsSite rejects an unrelated page and accepts one that shows the phone', () => {
  const longText = 'welcome to our website '.repeat(30);
  assert.equal(ownsSite(`<html><body>${longText}</body></html>`, { phone: '+91 98765 43210', category: 'Dentist' }), false);
  assert.equal(ownsSite(`<html><body>${longText} call 98765 43210</body></html>`, { phone: '+91 98765 43210', category: 'Dentist' }), true);
  assert.equal(ownsSite('<html><body>short</body></html>', { phone: '+91 98765 43210', category: 'Dentist' }), true);
  assert.equal(ownsSite('', { phone: '', category: '' }), true);
});

test('contactLinks ranks contact pages before about pages, same host, max 3', () => {
  const html = `
    <a href="/about-us">About</a>
    <a href="https://other.com/contact">Other contact</a>
    <a href="/contact-us">Contact</a>
    <a href="/team">Team</a>
  `;
  const links = contactLinks(html, 'https://www.testsite.com');
  assert.equal(links.length, 3);
  assert.match(links[0], /\/contact-us$/);
  assert.match(links[1], /\/about-us$/);
  assert.match(links[2], /\/team$/);
  assert.ok(links.every((u) => u.includes('testsite.com')));
});

test('intentScore ranks ad pixels above an established listing', () => {
  const hot = intentScore({ fb_pixel: 'yes', google_ads_tag: 'yes', analytics: 'yes', review_count: '100', review_rating: '4.5', emails: 'a@b.com' });
  const cold = intentScore({ review_count: '2', review_rating: '3.0' });
  assert.equal(hot, 100);
  assert.equal(cold, 0);
});

test('gridCells splits a bounding box into n x n tiles and inBbox clips with margin', () => {
  const bbox = [18.89, 19.27, 72.77, 72.98];
  const cells = gridCells(bbox, 3);
  assert.equal(cells.length, 9);
  assert.ok(cells.every((c) => c.zoom >= 11 && c.zoom <= 17 && c.radius >= 1000));
  assert.ok(Math.abs(cells[0].bbox[0] - 18.89) < 1e-9);
  assert.ok(Math.abs(cells[8].bbox[1] - 19.27) < 1e-9);
  // Every tile centre sits inside the bounding box.
  assert.ok(cells.every((c) => Number(c.lat) >= bbox[0] && Number(c.lat) <= bbox[1] && Number(c.lon) >= bbox[2] && Number(c.lon) <= bbox[3]));
  assert.equal(inBbox({ latitude: '19.05', longitude: '72.87' }, bbox), true);
  assert.equal(inBbox({ latitude: '10', longitude: '10' }, bbox), false);
  assert.equal(inBbox({ latitude: '', longitude: '' }, bbox), true);
});

test('isPublicIp blocks private, loopback and mapped addresses', () => {
  for (const ip of ['8.8.8.8', '104.20.23.154', '2606:4700:4700::1111']) assert.equal(isPublicIp(ip), true, ip);
  for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.5', '172.16.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '64:ff9b::7f00:1', '224.0.0.1']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
});
