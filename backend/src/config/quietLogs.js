// ---------------------------------------------------------------------------
// One switch for everything the backend prints to the terminal.
//
// Default is `silent`: the process boots, listens, and prints nothing else.
// Repeated background failures (IMAP polls, maintenance sweeps) are already
// stored in the database and shown in the UI, so the terminal does not need
// them.
//
// LOG_LEVEL values:
//   silent  (default) – nothing at all
//   quiet             – console.error only, for when something is wrong
//   verbose           – everything, exactly as before
//
// Set it in backend/.env or in the shell, e.g. `LOG_LEVEL=quiet npm start`.
// ---------------------------------------------------------------------------

const native = {
  log: console.log.bind(console),
  error: console.error.bind(console),
};

/** Original console.log, immune to the quiet override. */
export const rawLog = native.log;

/** Original console.error, immune to the quiet override. */
export const rawError = native.error;

export function logLevel() {
  const value = String(process.env.LOG_LEVEL || 'silent').trim().toLowerCase();
  if (['verbose', 'debug', 'normal', 'all', 'true', '1'].includes(value)) return 'verbose';
  if (['quiet', 'errors', 'error', 'warn'].includes(value)) return 'quiet';
  return 'silent';
}

export function installQuietLogs() {
  const mode = logLevel();
  if (mode === 'verbose') return mode;

  const noop = () => {};
  console.log = noop;
  console.info = noop;
  console.debug = noop;
  console.warn = noop;
  if (mode === 'silent') console.error = noop;

  return mode;
}
