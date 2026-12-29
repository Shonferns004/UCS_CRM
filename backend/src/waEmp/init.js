import { ensureWaEmpSchema } from './db.js';
import { initWaEmpSockets } from './socket.js';
import { wa } from './whatsapp/manager.js';
import { logError } from './logger.js';

let started = false;

/**
 * Boots the WaEmp piece inside the main UCS CRM backend:
 *  1. ensures the wa_emp_* tables exist in the main Postgres database,
 *  2. attaches WaEmp's Socket.IO endpoint to the existing HTTP server,
 *  3. resumes the saved WhatsApp session (if any).
 */
export async function initWaEmp(server) {
  if (started) return;
  started = true;
  await ensureWaEmpSchema();
  initWaEmpSockets(server);
  wa.init().catch((err) => logError('WhatsApp init failed:', err?.message || err));
}
