// Office-hours rule for the AI responder. Pure and timezone-aware so the guard can
// answer the same way twice, and so the edge cases (overnight window, weekend) are
// unit-testable without a database.

export const DEFAULT_AI_SETTINGS = {
  enabled: true,
  days: '1,2,3,4,5,6',
  start: '10:00',
  end: '19:00',
  timezone: 'Asia/Kolkata',
};

const WEEKDAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function parseMinutes(value, fallback) {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return hours * 60 + minutes;
}

export function normalizeAiSettings(row = {}) {
  return {
    enabled: row.office_hours_enabled !== false,
    days: String(row.office_days ?? DEFAULT_AI_SETTINGS.days)
      .split(',')
      .map((day) => Number(String(day).trim()))
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7)
      .join(',') || DEFAULT_AI_SETTINGS.days,
    start: String(row.office_start || DEFAULT_AI_SETTINGS.start),
    end: String(row.office_end || DEFAULT_AI_SETTINGS.end),
    timezone: String(row.timezone || DEFAULT_AI_SETTINGS.timezone),
  };
}

export function isWithinOfficeHours(settings, at = new Date()) {
  if (!settings?.enabled) return false;
  const days = new Set(
    String(settings.days || DEFAULT_AI_SETTINGS.days)
      .split(',')
      .map((day) => Number(day)),
  );
  const timeZone = settings.timezone || DEFAULT_AI_SETTINGS.timezone;

  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at);
  } catch {
    // Unknown timezone: fall back to UTC rather than failing the message.
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at);
  }

  const get = (type) => parts.find((part) => part.type === type)?.value;
  const weekday = WEEKDAY[get('weekday')] || 0;
  if (!days.has(weekday)) return false;

  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  const start = parseMinutes(settings.start, 10 * 60);
  const end = parseMinutes(settings.end, 19 * 60);

  // An equal start/end means "all day open", which is the same as office hours off.
  if (start === end) return true;
  if (start < end) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}
