import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Upload email-builder images to Cloudinary and return their public HTTPS URL.
//
// Configure with either:
//   CLOUDINARY_CLOUD_NAME + CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET
// or the single Cloudinary env URL:
//   CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME
//
// Uses Cloudinary's signed REST upload endpoint directly (no SDK needed).
// ---------------------------------------------------------------------------

const DEFAULT_FOLDER = 'ucs-crm/email-assets';
const UPLOAD_TIMEOUT_MS = 45_000;

export function getCloudinaryConfig() {
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
  if (cloudName && apiKey && apiSecret) return { cloudName, apiKey, apiSecret };

  const url = String(process.env.CLOUDINARY_URL || '').trim();
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'cloudinary:') return null;
    const parsedKey = decodeURIComponent(parsed.username || '');
    const parsedSecret = decodeURIComponent(parsed.password || '');
    const parsedCloud = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
    if (parsedKey && parsedSecret && parsedCloud) {
      return { cloudName: parsedCloud, apiKey: parsedKey, apiSecret: parsedSecret };
    }
  } catch {
    return null;
  }
  return null;
}

export function isCloudinaryConfigured() {
  return Boolean(getCloudinaryConfig());
}

function signParams(params, apiSecret) {
  const payload = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${payload}${apiSecret}`).digest('hex');
}

/**
 * Upload an image buffer to Cloudinary and return its secure URL + metadata.
 * @param {{ buffer: Buffer, mimetype: string, originalname?: string }} file
 */
export async function uploadImageToCloudinary(file) {
  const config = getCloudinaryConfig();
  if (!config) throw new Error('Cloudinary is not configured');

  const { cloudName, apiKey, apiSecret } = config;
  const folder = cloudinaryFolder();
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder, timestamp };
  if (file.originalname) {
    params.context = `filename=${file.originalname.replace(/[^A-Za-z0-9._ -]/g, '_')}`;
  }
  const signature = signParams(params, apiSecret);

  const mime = /^image\/jpe?g$/i.test(file.mimetype) ? 'image/jpeg' : file.mimetype;
  const dataUri = `data:${mime};base64,${file.buffer.toString('base64')}`;

  const form = new FormData();
  form.append('file', dataUri);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  if (params.context) form.append('context', params.context);
  form.append('signature', signature);

  let response;
  try {
    response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error('Cloudinary upload timed out. Please try again.');
    throw new Error(`Could not reach Cloudinary: ${error?.message || 'network error'}`);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.secure_url) {
    const message = payload?.error?.message || `Cloudinary upload failed (HTTP ${response.status})`;
    throw new Error(message);
  }

  return {
    url: payload.secure_url,
    publicId: payload.public_id || '',
    width: payload.width || null,
    height: payload.height || null,
    format: payload.format || '',
    bytes: payload.bytes || file.buffer.length,
  };
}

function cloudinaryFolder() {
  return String(process.env.CLOUDINARY_EMAIL_FOLDER || process.env.CLOUDINARY_FOLDER || DEFAULT_FOLDER).trim().replace(/\/+$/, '') || DEFAULT_FOLDER;
}

function adminAuthHeader(config) {
  return `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString('base64')}`;
}

async function fetchWithRetry(url, options = {}, { attempts = 3, timeoutMs = 30_000 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
  }
  throw lastError || new Error('Network error');
}

/**
 * List reusable images in the configured Cloudinary email-assets folder.
 * Uses Cloudinary Admin API so no extra SDK is required.
 */
export async function listCloudinaryImages({ maxResults = 100 } = {}) {
  const config = getCloudinaryConfig();
  if (!config) throw new Error('Cloudinary is not configured');
  const folder = cloudinaryFolder();
  const limit = Math.min(500, Math.max(1, Number(maxResults) || 100));
  const url = new URL(`https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/resources/image/upload`);
  url.searchParams.set('prefix', `${folder}/`);
  url.searchParams.set('max_results', String(limit));
  url.searchParams.set('context', 'true');
  url.searchParams.set('tags', 'true');

  let response;
  try {
    response = await fetchWithRetry(url, {
      headers: { Authorization: adminAuthHeader(config) },
    });
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error('Cloudinary gallery timed out. Please try again.');
    throw new Error(`Could not reach Cloudinary gallery. Please refresh and try again. (${error?.message || 'network error'})`);
  }
  let payload = null;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Cloudinary gallery failed (HTTP ${response.status})`);
  }
  const resources = Array.isArray(payload?.resources) ? payload.resources : [];
  return resources
    .map((item) => ({
      publicId: item.public_id || '',
      url: item.secure_url || '',
      filename: item.context?.custom?.filename
        || item.original_filename
        || String(item.public_id || '').split('/').pop()
        || 'image',
      width: item.width || null,
      height: item.height || null,
      format: item.format || '',
      bytes: item.bytes || null,
      createdAt: item.created_at || null,
    }))
    .filter((item) => item.publicId && item.url)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/**
 * Delete an image from Cloudinary (signed destroy). Only images inside the
 * configured email-assets folder can be removed through this helper.
 */
export async function deleteCloudinaryImage(publicId) {
  const config = getCloudinaryConfig();
  if (!config) throw new Error('Cloudinary is not configured');
  const id = String(publicId || '').trim();
  if (!id) throw new Error('Image id is required');
  const folder = cloudinaryFolder();
  if (id !== folder && !id.startsWith(`${folder}/`)) {
    throw new Error('Image is outside the email gallery folder');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const params = { public_id: id, timestamp, invalidate: true };
  const signature = signParams(params, config.apiSecret);
  const form = new FormData();
  form.append('public_id', id);
  form.append('timestamp', String(timestamp));
  form.append('invalidate', 'true');
  form.append('api_key', config.apiKey);
  form.append('signature', signature);

  let response;
  try {
    response = await fetchWithRetry(`https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`, {
      method: 'POST',
      body: form,
    });
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error('Cloudinary delete timed out. Please try again.');
    throw new Error(`Could not reach Cloudinary to delete the image. Please try again. (${error?.message || 'network error'})`);
  }
  let payload = null;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Cloudinary delete failed (HTTP ${response.status})`);
  }
  const result = String(payload?.result || '').toLowerCase();
  if (result !== 'ok' && result !== 'not found') {
    throw new Error(payload?.error?.message || `Cloudinary did not delete the image (${payload?.result || 'unknown'})`);
  }
  return { publicId: id, result };
}

export default uploadImageToCloudinary;
