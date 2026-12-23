import db from '../config/db.js';
import config from '../config/whatsappConfig.js';
import { getAccountByProject, getAccountById } from '../models/whatsappAccountModel.js';
import { ngoIdFromProjectId } from '../models/bankAuditModel.js';

export async function syncTemplatesForProject(accountProject) {
  const account = await getAccountByProject(accountProject);
  if (!account?.waba_id || !account?.access_token) {
    throw new Error(`WhatsApp account for project "${accountProject}" needs waba_id and access_token`);
  }

  const templates = [];
  let url = `https://graph.facebook.com/${config.apiVersion}/${account.waba_id}/message_templates?fields=name,status,category,language,components,id&limit=200`;
  for (let page = 0; page < 5 && url; page++) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${account.access_token}` } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'Meta API error while fetching templates');
    templates.push(...(result.data || []));
    url = result.paging?.next || null;
  }

  const { inserted, updated } = await syncLocalTemplates(accountProject, templates);
  return { project: accountProject, fetched: templates.length, inserted, updated };
}

/** Mirror Meta's current template statuses into the local `whatsapp_templates` table. */
async function syncLocalTemplates(accountProject, templates) {
  let inserted = 0;
  let updated = 0;

  let ngoId = null;
  try { ngoId = await ngoIdFromProjectId(accountProject); } catch { ngoId = null; }
  if (!ngoId) {
    const { data: ngos } = await db.from('ngos').select('id').limit(1);
    ngoId = ngos?.[0]?.id || null;
  }

  for (const tpl of templates) {
    const { data: existing } = await db
      .from('whatsapp_templates')
      .select('id')
      .eq('project', accountProject)
      .eq('name', tpl.name)
      .eq('language', tpl.language || 'en')
      .maybeSingle();

    const row = {
      name: tpl.name,
      language: tpl.language || 'en',
      category: tpl.category || null,
      status: (tpl.status || '').toUpperCase(),
      meta_template_id: tpl.id ? String(tpl.id) : null,
      components: tpl.components || null,
      project: accountProject,
      ngo_id: ngoId,
      updated_at: new Date().toISOString(),
    };

    if (existing) {
      const { error: updErr } = await db.from('whatsapp_templates').update(row).eq('id', existing.id);
      if (updErr) throw updErr;
      updated++;
    } else {
      const { error: insErr } = await db.from('whatsapp_templates').insert(row);
      if (insErr) throw insErr;
      inserted++;
    }
  }

  const fetchedNames = new Set(templates.map((t) => t.name));

  // Templates that no longer exist on Meta (or are no longer approved) must
  // stop appearing as sendable: mark any DB row for this project whose name is
  // not in the freshly fetched set as PAUSED so getTemplates filters it out.
  try {
    const { data: existingRows } = await db
      .from('whatsapp_templates')
      .select('id, name, status')
      .eq('project', accountProject);
    const staleIds = (existingRows || [])
      .filter((r) => !fetchedNames.has(r.name) && String(r.status || '').toUpperCase() === 'APPROVED')
      .map((r) => r.id);
    if (staleIds.length > 0) {
      await db.from('whatsapp_templates').update({ status: 'PAUSED', updated_at: new Date().toISOString() }).in('id', staleIds);
    }
  } catch (e) {
    console.warn('[templateSync] stale-mark failed:', e?.message || e);
  }

  return { inserted, updated };
}

async function resolveMetaAppCandidates(account, apiVersion) {
  const ids = [];
  const add = (v) => {
    const s = String(v || '').trim();
    if (s && !ids.includes(s)) ids.push(s);
  };
  add(config.appId);
  add(process.env.WHATSAPP_APP_ID);
  add(process.env.META_APP_ID);
  add(process.env.META_ADS_APP_ID);

  // No WHATSAPP_APP_ID in env: ask Meta which apps are subscribed to this WABA
  // (the same token that manages templates usually has permission to read it).
  if (account?.waba_id && account?.access_token) {
    try {
      const res = await fetch(
        `https://graph.facebook.com/${apiVersion}/${account.waba_id}/subscribed_apps`,
        { headers: { Authorization: `Bearer ${account.access_token}` } }
      );
      const json = await res.json();
      if (!res.ok) {
        console.warn('[templateSync] subscribed_apps lookup failed:', json?.error?.message || res.status);
      } else {
        for (const app of json?.data || []) {
          add(app?.whatsapp_business_api_data?.id);
          add(app?.id);
        }
      }
    } catch (e) {
      console.warn('[templateSync] subscribed_apps lookup error:', e?.message || e);
    }
  }
  return ids;
}

export async function uploadTemplateHeaderMedia(accountId, { buffer, mimeType }) {
  const account = await getAccountById(accountId);
  if (!account) throw new Error('WhatsApp account not found');
  if (!account.access_token) throw new Error('WhatsApp account needs access_token');
  const apiVersion = config.apiVersion || 'v23.0';
  const appIds = await resolveMetaAppCandidates(account, apiVersion);
  if (!appIds.length) {
    throw new Error('WHATSAPP_APP_ID is not configured. Add your Meta App ID to backend .env as WHATSAPP_APP_ID and restart the server.');
  }

  // 1. Create an upload session, trying each candidate Meta app ID.
  let sessionJson = null;
  let lastError = '';
  for (const appId of appIds) {
    const sessionRes = await fetch(
      `https://graph.facebook.com/${apiVersion}/${appId}/uploads?file_length=${buffer.length}&file_type=${encodeURIComponent(mimeType)}&access_token=${encodeURIComponent(account.access_token)}`,
      { method: 'POST' }
    );
    sessionJson = await sessionRes.json();
    if (sessionRes.ok && sessionJson?.id) break;
    lastError = sessionJson?.error?.message || 'Failed to create Meta upload session';
    sessionJson = null;
  }
  if (!sessionJson?.id) {
    throw new Error(lastError || 'Failed to create Meta upload session');
  }
  const sessionId = sessionJson.id;

  // 2. Upload the file bytes.
  const uploadRes = await fetch(`https://graph.facebook.com/${apiVersion}/${sessionId}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.access_token}`,
      'Content-Type': mimeType,
      'file_offset': '0',
    },
    body: buffer,
  });
  const uploadJson = await uploadRes.json();
  if (!uploadRes.ok || !uploadJson?.h) {
    throw new Error(uploadJson?.error?.message || 'Failed to upload media to Meta');
  }
  return uploadJson.h;
}

export async function createTemplateForAccount(accountId, input) {
  const account = await getAccountById(accountId);
  if (!account) throw new Error('WhatsApp account not found');
  if (!account.waba_id || !account.access_token) {
    throw new Error('WhatsApp account needs waba_id and access_token');
  }

  const name = String(input?.name || '').trim().toLowerCase().replace(/\s+/g, '_');
  const language = String(input?.language || 'en').trim() || 'en';
  const category = String(input?.category || 'UTILITY').trim().toUpperCase();
  const body = String(input?.body || '').trim();
  const headerType = String(input?.headerType || 'NONE').toUpperCase();
  const headerText = String(input?.headerText || input?.header || '').trim();
  const headerHandle = String(input?.headerHandle || input?.header_handle || '').trim();
  const footer = String(input?.footer || '').trim();
  if (!name) throw new Error('Template name is required');
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error('Template name can only contain lowercase letters, numbers and underscores');
  }
  if (name.length > 80) throw new Error('Template name must be 80 characters or fewer');
  if (!body) throw new Error('Template body is required');

  const components = [];
  if (headerType === 'TEXT' && headerText) {
    components.push({ type: 'HEADER', format: 'TEXT', text: headerText });
  } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerType)) {
    const comp = { type: 'HEADER', format: headerType };
    if (headerHandle) comp.example = { header_handle: [headerHandle] };
    components.push(comp);
  }
  // Meta requires an example for any body text containing {{n}} variables.
  const bodyComponent = { type: 'BODY', text: body };
  const varMatches = [...body.matchAll(/\{\{(\d+)\}\}/g)];
  if (varMatches.length > 0) {
    const maxVar = Math.max(...varMatches.map((m) => parseInt(m[1], 10)));
    const rawExamples = Array.isArray(input?.bodyExamples)
      ? input.bodyExamples
      : Array.isArray(input?.exampleValues) ? input.exampleValues : [];
    const exampleValues = Array.from({ length: maxVar }, (_, i) => {
      const value = String(rawExamples[i] ?? '').trim();
      return value || `sample${i + 1}`;
    });
    bodyComponent.example = { body_text: [exampleValues] };
  }
  components.push(bodyComponent);
  if (footer) components.push({ type: 'FOOTER', text: footer });

  const buttons = Array.isArray(input?.buttons) ? input.buttons : [];
  const btnComponents = buttons.map((b) => {
    const type = String(b?.type || 'QUICK_REPLY').toUpperCase();
    const text = String(b?.text || '').trim();
    if (type === 'URL') {
      if (!text) return null;
      const button = { type: 'URL', text, url: String(b?.url || '').trim() };
      const example = String(b?.example || '').trim();
      if (example && /\{\{\d+\}\}/.test(button.url)) button.example = [example];
      return button;
    }
    if (type === 'VOICE_CALL') return text ? { type: 'VOICE_CALL', text } : null;
    if (type === 'PHONE_NUMBER') {
      if (!text) return null;
      return { type: 'PHONE_NUMBER', text, phone_number: String(b?.phone_number || b?.phone || '').trim() };
    }
    if (type === 'FLOW') {
      if (!text) return null;
      const flowId = String(b?.flowId || b?.flow_id || '').trim();
      const flowName = String(b?.flowName || b?.flow_name || '').trim();
      if (!flowId && !flowName) return null;
      const button = {
        type: 'FLOW',
        text,
        flow_action: String(b?.flowAction || b?.flow_action || 'navigate').toLowerCase(),
      };
      if (flowId) button.flow_id = flowId;
      else button.flow_name = flowName;
      const navigateScreen = String(b?.navigateScreen || b?.navigate_screen || '').trim();
      if (button.flow_action === 'navigate' && navigateScreen) button.navigate_screen = navigateScreen;
      return button;
    }
    if (type === 'COPY_CODE') {
      const example = String(b?.example || '').trim();
      return example ? { type: 'COPY_CODE', example } : null;
    }
    if (type === 'PAYMENT_REQUEST') {
      const paymentType = String(b?.paymentType || b?.payment_type || '').trim();
      const paymentValue = String(b?.paymentValue || b?.payment_value || '').trim();
      let textOut = '';
      let paymentSetting = null;
      if (paymentType === 'payment_link' && paymentValue) {
        textOut = 'Open payment link';
        paymentSetting = { type: 'payment_link', payment_link: { uri: paymentValue } };
      } else if (paymentType === 'pix_dynamic_code' && paymentValue) {
        textOut = 'Copy Pix code';
        paymentSetting = { type: 'pix_dynamic_code', pix_dynamic_code: { code: paymentValue } };
      } else if (paymentType === 'boleto' && paymentValue) {
        textOut = 'Copy Boleto code';
        paymentSetting = { type: 'boleto', boleto: { digitable_line: paymentValue } };
      } else if (paymentType === 'offsite_card_pay') {
        textOut = 'Review payment';
        paymentSetting = { type: 'offsite_card_pay' };
      }
      if (!paymentSetting) return null;
      return { type: 'PAYMENT_REQUEST', text: textOut, payment_setting: paymentSetting };
    }
    if (type === 'REQUEST_CONTACT_INFO') {
      return { type: 'REQUEST_CONTACT_INFO', text: text || 'Share Contact Info' };
    }
    return text ? { type: 'QUICK_REPLY', text } : null;
  }).filter(Boolean);
  if (btnComponents.length) components.push({ type: 'BUTTONS', buttons: btnComponents });

  const payload = { name, language, category, components };

  const res = await fetch(
    `https://graph.facebook.com/${config.apiVersion}/${account.waba_id}/message_templates`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${account.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  const result = await res.json();
  if (!res.ok) {
    throw new Error(result?.error?.message || 'Meta API error while creating template');
  }

  let ngoId = null;
  try { ngoId = await ngoIdFromProjectId(account.project); } catch { ngoId = null; }
  if (!ngoId) {
    const { data: ngos } = await db.from('ngos').select('id').limit(1);
    ngoId = ngos?.[0]?.id || null;
  }

  const row = {
    name,
    language,
    category,
    status: String(result?.status || 'PENDING').toUpperCase(),
    meta_template_id: result?.id ? String(result.id) : null,
    components,
    project: account.project,
    ngo_id: ngoId,
    updated_at: new Date().toISOString(),
  };

  const { data: existing } = await db
    .from('whatsapp_templates')
    .select('id')
    .eq('project', account.project)
    .eq('name', name)
    .eq('language', language)
    .maybeSingle();

  if (existing) {
    await db.from('whatsapp_templates').update(row).eq('id', existing.id);
  } else {
    await db.from('whatsapp_templates').insert(row);
  }

  return { ...result, name, language, category, status: row.status, components };
}

export async function listTemplatesForAccountAll(accountId) {
  const account = await getAccountById(accountId);
  if (!account) throw new Error('WhatsApp account not found');
  if (!account.waba_id || !account.access_token) {
    throw new Error('WhatsApp account needs waba_id and access_token');
  }
  const base = `https://graph.facebook.com/${config.apiVersion}/${account.waba_id}/message_templates`;
  const headers = { Authorization: `Bearer ${account.access_token}` };
  let res = await fetch(`${base}?fields=id,name,language,status,category,components,rejection_reason&limit=200`, { headers });
  let result = await res.json();
  if (!res.ok && /rejection_reason|components/.test(String(result?.error?.message || ''))) {
    // Older Meta API versions may not expose these fields; fall back to basics.
    res = await fetch(`${base}?fields=name,language,status,category&limit=200`, { headers });
    result = await res.json();
  }
  if (!res.ok) throw new Error(result?.error?.message || 'Meta API error while listing templates');
  const templates = (result?.data || []).map(t => ({
    id: t.id ? String(t.id) : null,
    name: t.name,
    language: t.language,
    status: t.status,
    category: t.category,
    components: t.components || [],
    rejection_reason: t.rejection_reason || null,
  }));
  // Keep local whatsapp_templates in sync so newly approved templates are
  // immediately sendable by every surface that reads the local mirror.
  try { await syncLocalTemplates(account.project, templates); } catch (e) {
    console.warn('[templateSync] local status sync failed:', e?.message || e);
  }
  return templates;
}

export async function deleteTemplateForAccount(accountId, templateName) {
  const account = await getAccountById(accountId);
  if (!account) throw new Error('WhatsApp account not found');
  if (!account.waba_id || !account.access_token) {
    throw new Error('WhatsApp account needs waba_id and access_token');
  }
  const name = String(templateName || '').trim();
  if (!name) throw new Error('Template name is required');

  const res = await fetch(
    `https://graph.facebook.com/${config.apiVersion}/${account.waba_id}/message_templates?name=${encodeURIComponent(name)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${account.access_token}` },
    }
  );
  const result = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(result?.error?.message || 'Meta API error while deleting template');

  await db
    .from('whatsapp_templates')
    .delete()
    .eq('project', account.project)
    .eq('name', name);

  return { success: true };
}
