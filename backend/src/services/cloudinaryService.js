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
  const folder = String(process.env.CLOUDINARY_EMAIL_FOLDER || process.env.CLOUDINARY_FOLDER || DEFAULT_FOLDER).trim() || DEFAULT_FOLDER;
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

export default uploadImageToCloudinary;
