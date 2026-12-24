import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendUnsubscribeHtml,
  appendUnsubscribeText,
  buildMailtoUnsubscribeUrl,
  buildUnsubscribeToken,
  buildUnsubscribeUrl,
  normalizePublicBaseUrl,
  verifyUnsubscribeToken,
} from './bulkEmailUnsubscribe.js';

process.env.UNSUBSCRIBE_SECRET = 'test-unsubscribe-secret';

test('unsubscribe token round-trips and normalizes the email', () => {
  const token = buildUnsubscribeToken('Donor@Example.com');
  assert.equal(verifyUnsubscribeToken(token), 'donor@example.com');
});

test('tampered or malformed tokens are rejected', () => {
  const token = buildUnsubscribeToken('donor@example.com');
  assert.equal(verifyUnsubscribeToken(`${token}x`), null);
  assert.equal(verifyUnsubscribeToken('not-a-token'), null);
  assert.equal(verifyUnsubscribeToken(''), null);
});

test('buildUnsubscribeToken rejects invalid emails', () => {
  assert.throws(() => buildUnsubscribeToken('not-an-email'), /valid email/);
});

test('buildUnsubscribeUrl creates an absolute unsubscribe link', () => {
  const url = buildUnsubscribeUrl('https://api.example.org/', 'donor@example.com');
  assert.match(url, /^https:\/\/api\.example\.org\/api\/unsubscribe\?token=/);
  const token = decodeURIComponent(url.split('token=')[1]);
  assert.equal(verifyUnsubscribeToken(token), 'donor@example.com');
});

test('html unsubscribe footer is inserted before </body>', () => {
  const html = '<html><body><p>Hello</p></body></html>';
  const output = appendUnsubscribeHtml(html, 'https://api.example.org/api/unsubscribe?token=abc');
  assert.match(output, /Unsubscribe/);
  assert.ok(output.indexOf('Unsubscribe') < output.indexOf('</body>'));
});

test('text unsubscribe footer is appended once', () => {
  const output = appendUnsubscribeText('Hello donor\n', 'https://api.example.org/api/unsubscribe?token=abc');
  assert.match(output, /To unsubscribe from future emails, visit:/);
  assert.match(output, /token=abc/);
});

test('normalizePublicBaseUrl rejects localhost and private LAN origins', () => {
  for (const bad of [
    '',
    'http://localhost:5000',
    'http://127.0.0.1:5000',
    'http://192.168.1.20:5000',
    'http://10.0.0.5',
    'http://172.16.0.9',
    'http://[::1]:5000',
    'http://crm.local',
    'javascript:alert(1)',
  ]) {
    assert.equal(normalizePublicBaseUrl(bad), '', `expected rejected: ${bad}`);
  }
});

test('normalizePublicBaseUrl keeps public origins and strips trailing slashes', () => {
  assert.equal(normalizePublicBaseUrl('https://api.example.org/'), 'https://api.example.org');
  assert.equal(normalizePublicBaseUrl('https://api.example.org/base/'), 'https://api.example.org/base');
});

test('buildMailtoUnsubscribeUrl produces a safe fallback link', () => {
  assert.equal(
    buildMailtoUnsubscribeUrl('Sender@Gmail.com'),
    'mailto:sender@gmail.com?subject=Unsubscribe',
  );
  assert.equal(buildMailtoUnsubscribeUrl('not-an-email'), '');
});
