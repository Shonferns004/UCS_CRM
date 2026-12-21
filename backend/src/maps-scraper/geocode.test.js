import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseGeocodeResult, isStationGeocode } from './geocode.js';

test('city lookup accepts railway-station fallback for suburbs like Dahisar/Goregaon', () => {
  const data = [
    { type: 'station', addresstype: 'railway', display_name: 'Dahisar, Mumbai', lat: '19.249', lon: '72.859' },
    { type: 'construction', addresstype: 'railway', display_name: 'Metro construction', lat: '19.0', lon: '72.8' },
  ];
  const picked = chooseGeocodeResult(data);
  assert.equal(picked?.display_name, 'Dahisar, Mumbai');
  assert.equal(isStationGeocode(picked), true);
});

test('city lookup ignores unrelated roads and shops', () => {
  const picked = chooseGeocodeResult([
    { type: 'residential', addresstype: 'highway', display_name: 'Some Road' },
    { type: 'restaurant', addresstype: 'amenity', display_name: 'Some Cafe' },
  ]);
  assert.equal(picked, null);
});
