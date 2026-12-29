import pino from 'pino';

const level = process.env.WA_EMP_BAILEYS_LOG_LEVEL || 'silent';

/** Baileys is extremely chatty at info level; silent unless explicitly enabled. */
export const waLogger = pino({ level });

export function logInfo(...args) {
  console.log('[wa-emp]', ...args);
}

export function logError(...args) {
  console.error('[wa-emp]', ...args);
}
