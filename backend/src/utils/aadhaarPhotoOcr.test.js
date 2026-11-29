import test from 'node:test';
import assert from 'node:assert';
import { parseAadhaarFromText } from './aadhaarPhotoOcr.js';

const BACK = [
  'Address:',
  'S/O: Ram Kumar',
  'House No: 12',
  'Street: Shanti Nagar',
  'Landmark: Near Temple',
  'VTC: Kothrud',
  'District: Pune',
  'State: maharashtra',
  'PIN Code: 411038',
].join('\n');

test('reads the printed VTC / District / State / PIN rows, not the first address line', () => {
  const out = parseAadhaarFromText(BACK);

  assert.equal(out.vtc, 'Kothrud');
  assert.equal(out.district, 'Pune');
  assert.equal(out.state, 'Maharashtra');
  assert.equal(out.pincode, '411038');
});

test('builds a complete address without the relative name or labels', () => {
  const out = parseAadhaarFromText(BACK);

  assert.equal(
    out.address_line_1,
    '12, Shanti Nagar, Near Temple, Kothrud, Pune, Maharashtra, 411038',
  );
  assert.ok(!/S\/O|Ram Kumar/.test(out.address_line_1));
});

test('strips an inline S/O / D/O prefix but keeps the address that follows', () => {
  const out = parseAadhaarFromText([
    'Address: D/O Sunita Devi, 44, Gandhi Road',
    'VTC: Nashik',
    'District: Nashik',
    'State: Maharashtra',
    'PIN Code: 422001',
  ].join('\n'));

  assert.equal(out.vtc, 'Nashik');
  assert.equal(out.district, 'Nashik');
  assert.equal(
    out.address_line_1,
    '44, Gandhi Road, Nashik, Maharashtra, 422001',
  );
});

test('does not mistake part of the 12-digit Aadhaar number for the PIN', () => {
  const out = parseAadhaarFromText([
    'Address:',
    'House No: 8',
    'VTC: Kochi',
    'District: Ernakulam',
    'State: Kerala',
    'PIN Code: 682016',
    '1234 5678 9012',
  ].join('\n'));

  assert.equal(out.pincode, '682016');
  assert.equal(out.vtc, 'Kochi');
  assert.equal(out.state, 'Kerala');
});
