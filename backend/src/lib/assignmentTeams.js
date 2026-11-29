// Pure helpers for the WhatsApp team assignment shape. No database import: the
// backend test lane loads this file directly, and the routes reuse it.

/** Team names are stored and compared uppercase (UCS1, UCS2…). */
export function normalizeTeam(value) {
  return String(value ?? '').trim().toUpperCase();
}

/** Deduplicated, uppercased team list; blanks dropped. */
export function normalizeTeamList(list) {
  const seen = new Set();
  const out = [];
  for (const value of Array.isArray(list) ? list : []) {
    const team = normalizeTeam(value);
    if (!team || seen.has(team)) continue;
    seen.add(team);
    out.push(team);
  }
  return out;
}

/**
 * Collapse the two storage shapes into one row per (session, NGO):
 *   - legacy station rows (whatsapp_session_assignments)
 *   - team rows (whatsapp_number_teams, joined to the number's session)
 * The assign dialog and the session list both read this shape.
 */
export function groupAssignmentRows(legacyRows, teamRows) {
  const map = new Map();
  const ensure = (sessionId, ngoId) => {
    const key = `${sessionId}\u0000${ngoId}`;
    let row = map.get(key);
    if (!row) {
      row = {
        session_id: sessionId,
        session_name: null,
        ngo_id: ngoId,
        station: null,
        stations: [],
        teams: [],
        assigned_by: null,
      };
      map.set(key, row);
    }
    return row;
  };

  for (const row of legacyRows || []) {
    if (!row?.session_id || !row?.ngo_id) continue;
    const entry = ensure(row.session_id, row.ngo_id);
    if (!entry.session_name && row.session_name) entry.session_name = row.session_name;
    if (!entry.assigned_by && row.assigned_by) entry.assigned_by = row.assigned_by;
    if (row.station) entry.stations.push(row.station);
  }

  for (const row of teamRows || []) {
    if (!row?.session_id || !row?.ngo_id || !row.team) continue;
    const entry = ensure(row.session_id, row.ngo_id);
    if (!entry.session_name && row.session_name) entry.session_name = row.session_name;
    const team = normalizeTeam(row.team);
    if (team && !entry.teams.includes(team)) entry.teams.push(team);
  }

  for (const entry of map.values()) {
    entry.teams.sort();
    entry.stations = [...new Set(entry.stations)];
    // Back-compat: older callers read the single `station` field.
    entry.station = entry.stations[0] || null;
  }
  return [...map.values()];
}
