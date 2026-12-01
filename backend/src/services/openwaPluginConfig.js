import crypto from 'crypto';

// Shared runtime wiring for the AI responder plugin: the CRM guard (per-person scope,
// office hours) and the receipt lookup endpoint. Written into the plugin config from
// the CRM so the operator never has to copy URLs or keys.

export function pluginGateway() {
  return {
    baseUrl: String(process.env.OPENWA_GATEWAY_URL || process.env.OPENWA_URL || '').replace(/\/+$/, ''),
    apiKey: String(process.env.OPENWA_GATEWAY_API_KEY || process.env.OPENWA_API_KEY || ''),
  };
}

/** Stable shared secret derived from the CRM's JWT secret (no extra env needed). */
export function pluginGuardKey() {
  return crypto
    .createHash('sha256')
    .update(`${process.env.JWT_SECRET || ''}:openwa-plugin-guard`)
    .digest('hex');
}

function selfBase() {
  return (
    String(process.env.OPENWA_MEDIA_LIBRARY_BASE_URL || '').replace(/\/+$/, '') ||
    `http://127.0.0.1:${process.env.PORT || 5000}`
  );
}

export function pluginGuardUrl() {
  return (
    String(process.env.OPENWA_PLUGIN_GUARD_URL || '').trim() ||
    `${selfBase()}/api/openwa-plugin-scope/check`
  );
}

export function pluginReceiptUrl() {
  return (
    String(process.env.OPENWA_PLUGIN_RECEIPT_URL || '').trim() ||
    `${selfBase()}/api/openwa-receipts/lookup`
  );
}

/**
 * Merge the runtime fields into the plugin's saved config. `extra` lets the media
 * library write its index in the same round-trip.
 */
export async function injectPluginRuntimeConfig(extra = {}) {
  const { baseUrl, apiKey } = pluginGateway();
  if (!baseUrl) return { ok: false, message: 'OpenWA gateway is not configured' };
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(apiKey ? { 'X-API-Key': apiKey } : {}),
  };
  try {
    const pluginResponse = await fetch(`${baseUrl}/api/plugins/ai-responder`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!pluginResponse.ok) return { ok: false, message: `Gateway answered ${pluginResponse.status}` };
    const plugin = await pluginResponse.json();
    const key = pluginGuardKey();
    const aiBase = `${selfBase()}/api/openwa-ai`;
    const config = {
      ...(plugin?.config || {}),
      // The CRM can run the AI responder without the per-person/office-hours gate.
      // Set OPENWA_AI_SCOPE_GUARD=off to stop a config save from writing the guard
      // URL back into the plugin.
      scopeGuardUrl: process.env.OPENWA_AI_SCOPE_GUARD === 'off' ? '' : pluginGuardUrl(),
      scopeGuardKey: key,
      receiptLookupUrl: pluginReceiptUrl(),
      receiptLookupKey: key,
      contextUrl: `${aiBase}/context`,
      contextKey: key,
      dndUrl: `${aiBase}/dnd`,
      dndKey: key,
      ...extra,
    };
    const saveResponse = await fetch(`${baseUrl}/api/plugins/ai-responder/config`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ config }),
      signal: AbortSignal.timeout(8000),
    });
    return saveResponse.ok
      ? { ok: true }
      : { ok: false, message: `Gateway answered ${saveResponse.status}` };
  } catch (error) {
    return { ok: false, message: error?.message || 'Gateway unreachable' };
  }
}
