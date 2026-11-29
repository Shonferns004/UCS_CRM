import test from 'node:test';
import assert from 'node:assert/strict';

import {
  groupAssignmentRows,
  normalizeTeam,
  normalizeTeamList,
} from './assignmentTeams.js';

test('team names are stored uppercase and trimmed', () => {
  assert.equal(normalizeTeam(' ucs1 '), 'UCS1');
  assert.equal(normalizeTeam(null), '');
});

test('normalizeTeamList drops blanks and duplicates', () => {
  assert.deepEqual(normalizeTeamList(['ucs1', ' UCS2 ', 'UCS1', '', null]), ['UCS1', 'UCS2']);
});

test('a team row alone still produces an assignable row (no legacy stations)', () => {
  const rows = groupAssignmentRows([], [
    { session_id: 's1', session_name: 'test', ngo_id: 'n1', team: 'ucs1' },
    { session_id: 's1', session_name: 'test', ngo_id: 'n1', team: 'UCS2' },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].teams, ['UCS1', 'UCS2']);
  assert.deepEqual(rows[0].stations, []);
  assert.equal(rows[0].station, null);
  assert.equal(rows[0].session_name, 'test');
});

test('legacy stations and teams for the same NGO collapse into one row', () => {
  const rows = groupAssignmentRows(
    [
      { session_id: 's1', session_name: 'test', ngo_id: 'n1', station: 'BFD-1' },
      { session_id: 's1', session_name: 'test', ngo_id: 'n1', station: 'BFD-2' },
      { session_id: 's1', session_name: 'test', ngo_id: 'n1', station: 'BFD-1' },
    ],
    [{ session_id: 's1', ngo_id: 'n1', team: 'UCS1' }],
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].stations, ['BFD-1', 'BFD-2']);
  assert.deepEqual(rows[0].teams, ['UCS1']);
  // Back-compat field for callers that predate the arrays.
  assert.equal(rows[0].station, 'BFD-1');
});

test('different NGOs and different sessions stay separate', () => {
  const rows = groupAssignmentRows(
    [{ session_id: 's1', ngo_id: 'n1', station: 'A' }],
    [
      { session_id: 's1', ngo_id: 'n2', team: 'UCS3' },
      { session_id: 's2', ngo_id: 'n1', team: 'UCS1' },
    ],
  );
  assert.equal(rows.length, 3);
  const key = (row) => `${row.session_id}:${row.ngo_id}`;
  assert.deepEqual(
    rows.map(key).sort(),
    ['s1:n1', 's1:n2', 's2:n1'],
  );
});

test('rows without a session or NGO are ignored instead of forging a row', () => {
  const rows = groupAssignmentRows(
    [{ session_id: null, ngo_id: 'n1', station: 'A' }, { session_id: 's1', station: 'A' }],
    [{ session_id: 's1', ngo_id: 'n1', team: '' }, { session_id: 's1', ngo_id: 'n1', team: null }],
  );
  assert.deepEqual(rows, []);
});
