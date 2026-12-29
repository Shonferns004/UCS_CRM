import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEmailForDelivery } from './emailValidator.js';

const hosts = (...names) => async () => names;

test('delivery check rejects bad syntax and disposable domains without DNS', async () => {
  let called = false;
  const resolveHosts = async () => { called = true; return ['mx.example.com']; };
  assert.deepEqual(
    await validateEmailForDelivery('not-an-email', { resolveHosts }),
    { valid: false, reason: 'invalid_syntax' },
  );
  assert.deepEqual(
    await validateEmailForDelivery('user@mailinator.com', { resolveHosts }),
    { valid: false, reason: 'disposable_domain' },
  );
  assert.equal(called, false);
});

test('delivery check rejects domains with no MX record', async () => {
  assert.deepEqual(
    await validateEmailForDelivery('csr@hdfc.bank.incsr', { resolveHosts: hosts() }),
    { valid: false, reason: 'no_mail_server' },
  );
});

test('delivery check accepts any domain with MX without probing port 25', async () => {
  assert.deepEqual(
    await validateEmailForDelivery('csr@hdfcbank.com', { resolveHosts: hosts('hdfcbank-com.mail.protection.outlook.com') }),
    { valid: true, reason: 'mx_ok' },
  );
  assert.deepEqual(
    await validateEmailForDelivery(' CSR@ICICIBANK.COM ', {
      resolveHosts: async (domain) => (domain === 'icicibank.com' ? ['icicibank-com.mail.protection.outlook.com'] : []),
    }),
    { valid: true, reason: 'mx_ok' },
  );
});
