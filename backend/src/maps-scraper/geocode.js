/**
 * City geocoding (OpenStreetMap Nominatim) and city grid cells.
 * Nominatim asks for at most one request a second: lookups are serialised and cached.
 */
import { NOMINATIM_URL } from './constants.js';

const UA = 'UCS-CRM-MapsScraper/1.0 (admin@beingsevak.org)';
const cache = new Map(); // normalised query -> { value, at }
const TTL_MS = 24 * 60 * 60 * 1000;

let chain = Promise.resolve();
let lastCall = 0;

function enqueue(task) {
  const run = chain.then(async () => {
    const wait = Math.max(0, 1100 - (Date.now() - lastCall));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return task();
  });
  chain = run.catch(() => undefined);
  return run;
}

function normaliseCoords(lat, lon) {
  const flat = Number(lat);
  const flon = Number(lon);
  if (!Number.isFinite(flat) || !Number.isFinite(flon)) return null;
  if (flat < -90 || flat > 90 || flon < -180 || flon > 180) return null;
  const fmt = (v) => v.toFixed(7).replace(/0+$/, '').replace(/\.$/, '') || '0';
  return { lat: fmt(flat), lon: fmt(flon) };
}

export function normaliseLatLon(lat, lon) {
  return normaliseCoords(lat, lon);
}

// Nominatim types that name a real settlement / area, not a road, station or shop that happens
// to match the words. "Mumbai, Pune" otherwise matches "Old Pune–Mumbai Highway" (a 250 m strip).
const SETTLEMENT_TYPES = new Set([
  'city', 'town', 'village', 'municipality', 'hamlet', 'suburb', 'neighbourhood', 'neighborhood',
  'quarter', 'borough', 'administrative', 'county', 'state_district', 'state', 'province', 'region',
  'city_district', 'district', 'isolated_dwelling',
]);
// Many Indian suburbs only exist in OSM search results as their railway station
// (Dahisar, Goregaon, Andheri, ...). Accept stations as a fallback and give them
// a synthetic locality-sized bounding box so the grid search covers the area.
const STATION_TYPES = new Set([
  'station', 'stop', 'subway', 'train_station', 'railway_station', 'halt', 'tram_stop',
]);

export function chooseGeocodeResult(data) {
  if (!Array.isArray(data)) return null;
  const candidates = data.filter((item) => {
    const kind = String(item?.addresstype || '').toLowerCase();
    const type = String(item?.type || '').toLowerCase();
    return SETTLEMENT_TYPES.has(kind)
      || SETTLEMENT_TYPES.has(type)
      || STATION_TYPES.has(type)
      || STATION_TYPES.has(kind);
  });
  if (!candidates.length) return null;
  // Prefer an urban/locality result over a same-named rural village. Example:
  // "Jogeshwari" returns a village in Washim first, then Jogeshwari station in
  // Mumbai. The Mumbai locality is what users mean for city searches.
  const RURAL_TYPES = new Set(['village', 'hamlet', 'isolated_dwelling']);
  const nonRural = candidates.find((item) => {
    const kind = String(item?.addresstype || '').toLowerCase();
    const type = String(item?.type || '').toLowerCase();
    return !RURAL_TYPES.has(type) && !RURAL_TYPES.has(kind);
  });
  return nonRural || candidates[0] || null;
}

export function isStationGeocode(item) {
  const kind = String(item?.addresstype || '').toLowerCase();
  const type = String(item?.type || '').toLowerCase();
  return STATION_TYPES.has(type) || STATION_TYPES.has(kind);
}

/**
 * Resolve a city / place name to { lat, lon, bbox: [south, north, west, east] | null, displayName }.
 * Returns null when nothing matched a settlement-like place (roads, stations etc. are ignored).
 */
export async function geocodeCity(city, { state = '', district = '', country = 'India' } = {}) {
  const rawQuery = String(city || '').trim();
  if (!rawQuery) return null;
  const statePart = String(state || '').trim();
  const districtPart = String(district || '').trim();
  const countryPart = String(country || 'India').trim();
  const suffix = [statePart, countryPart].filter(Boolean).join(', ');
  // Try the most specific query first, then fall back so district HQs such as
  // "Mumbai, Mumbai Suburban" still resolve to Mumbai city when needed.
  const queries = [];
  if (districtPart) {
    queries.push(`${rawQuery}, ${districtPart}${suffix ? `, ${suffix}` : ''}`);
  }
  if (statePart && districtPart) {
    queries.push(`${rawQuery}, ${suffix}`);
  } else if (!districtPart) {
    queries.push(suffix ? `${rawQuery}, ${suffix}` : rawQuery);
  }
  if (!queries.includes(rawQuery)) queries.push(rawQuery);

  for (const query of queries) {
    const key = query.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.value) return hit.value;
      continue;
    }

    const url = `${NOMINATIM_URL}?q=${encodeURIComponent(query)}&format=json&limit=10&addressdetails=1`;
    const data = await enqueue(async () => {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`Geocoding service answered HTTP ${res.status}`);
      return res.json();
    });

    if (!Array.isArray(data) || !data.length) {
      cache.set(key, { value: null, at: Date.now() });
      continue;
    }
    const accepted = chooseGeocodeResult(data);
    if (!accepted) {
      cache.set(key, { value: null, at: Date.now() });
      continue;
    }
    const coords = normaliseCoords(accepted.lat, accepted.lon);
    if (!coords) continue;
    let bbox = null;
    if (Array.isArray(accepted.boundingbox) && accepted.boundingbox.length === 4) {
      const [s, n, w, e] = accepted.boundingbox.map(Number);
      if ([s, n, w, e].every(Number.isFinite) && n > s && e > w) bbox = [s, n, w, e];
    }
    if (isStationGeocode(accepted)) {
      const latN = Number(coords.lat);
      const lonN = Number(coords.lon);
      const halfLat = 0.03;
      const halfLon = 0.035;
      const stationBox = [
        Math.max(-90, latN - halfLat),
        Math.min(90, latN + halfLat),
        Math.max(-180, lonN - halfLon),
        Math.min(180, lonN + halfLon),
      ];
      if (!bbox || (bbox[1] - bbox[0]) < (halfLat * 2) || (bbox[3] - bbox[2]) < (halfLon * 2)) {
        bbox = stationBox;
      }
    }
    const value = {
      lat: coords.lat,
      lon: coords.lon,
      bbox,
      displayName: String(accepted.display_name || rawQuery).slice(0, 200),
    };
    cache.set(key, { value, at: Date.now() });
    return value;
  }
  return null;
}

/**
 * Split a Nominatim bounding box [south, north, west, east] into n x n cells.
 * radius (m) = 1.15 x half the cell diagonal (min 1000); zoom is picked so the viewport
 * roughly spans the cell, exactly like the standalone kit's --grid.
 */
export function gridCells(bbox, n) {
  const [s, north, w, e] = bbox.map(Number);
  const dlat = (north - s) / n;
  const dlon = (e - w) / n;
  const mPerDeg = 6371000 * Math.PI / 180;
  const cells = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const lat = s + (i + 0.5) * dlat;
      const lon = w + (j + 0.5) * dlon;
      const cos = Math.cos((lat * Math.PI) / 180);
      const width = Math.max(1.0, dlon * mPerDeg * cos);
      const diag = Math.hypot(dlat * mPerDeg, width);
      const zoom = Math.round(Math.log2((156543.03 * cos * 1000) / width));
      cells.push({
        lat: lat.toFixed(6),
        lon: lon.toFixed(6),
        radius: Math.max(1000, Math.ceil((1.15 * diag) / 2)),
        zoom: Math.min(17, Math.max(11, zoom)),
        bbox: [s + i * dlat, s + (i + 1) * dlat, w + j * dlon, w + (j + 1) * dlon],
      });
    }
  }
  return cells;
}

export function inBbox(row, bbox, margin = 0.10) {
  const rawLat = row.latitude;
  const rawLon = row.longitude;
  if (rawLat === null || rawLat === undefined || String(rawLat).trim() === ''
    || rawLon === null || rawLon === undefined || String(rawLon).trim() === '') return true;
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return true;
  const [s, n, w, e] = bbox;
  const my = (n - s) * margin;
  const mx = (e - w) * margin;
  return lat >= s - my && lat <= n + my && lon >= w - mx && lon <= e + mx;
}
