/**
 * Headless Chrome launcher for the Maps scraper (puppeteer-core).
 * Finds the same Chrome/Chromium binaries the rest of the CRM uses (PDFs), launches one
 * browser per job, and normalises the User-Agent so Google Maps returns its full result
 * view (review counts, week hours) instead of the limited "HeadlessChrome" view.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findChromeExecutable() {
  const configured = process.env.MAPS_SCRAPER_CHROME || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (configured && fs.existsSync(configured)) return configured;

  const cacheRoot = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome');
  try {
    if (fs.existsSync(cacheRoot)) {
      for (const entry of fs.readdirSync(cacheRoot)) {
        const candidates = [
          path.join(cacheRoot, entry, 'chrome-win64', 'chrome.exe'),
          path.join(cacheRoot, entry, 'chrome-win32', 'chrome.exe'),
          path.join(cacheRoot, entry, 'chrome-linux64', 'chrome'),
          path.join(cacheRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(cacheRoot, entry, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        ];
        const found = candidates.find((candidate) => fs.existsSync(candidate));
        if (found) return found;
      }
    }
  } catch {
    // fall through to common install paths
  }

  const common = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/opt/google/chrome/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return common.find((candidate) => fs.existsSync(candidate)) || null;
}

export function parseProxy(proxyUrl) {
  if (!proxyUrl) return null;
  let u;
  try { u = new URL(String(proxyUrl).trim()); } catch { throw new Error('Invalid proxy URL. Use http://, https://, socks5:// or socks5h://host:port'); }
  const protocol = u.protocol.replace(/:$/, '').toLowerCase();
  if (!['http', 'https', 'socks5', 'socks5h'].includes(protocol) || !u.hostname || !u.port) {
    throw new Error('Invalid proxy URL. Use http://, https://, socks5:// or socks5h://host:port');
  }
  const username = decodeURIComponent(u.username || '');
  const password = decodeURIComponent(u.password || '');
  if ((username || password) && protocol.startsWith('socks')) {
    throw new Error('Chrome cannot log in to a SOCKS5 proxy. Use its http:// address with user:pass, or a proxy that allows this server IP.');
  }
  const server = `${protocol === 'https' ? 'http' : protocol === 'socks5h' ? 'socks5' : protocol}://${u.hostname}:${u.port}`;
  return { server, username, password: password ? password : '' };
}

export function maskProxy(proxyUrl) {
  if (!proxyUrl) return '';
  try {
    const u = new URL(proxyUrl);
    if (u.username || u.password) {
      const user = u.username ? `${u.username}:***` : '***';
      return `${u.protocol}//${user}@${u.host}`;
    }
    return proxyUrl;
  } catch {
    return '***';
  }
}

/**
 * Launch a headless Chrome for one scrape job.
 * Returns { browser, close } — always call close() in a finally block.
 */
export async function launchBrowser({ lang = 'en-US', proxy = null } = {}) {
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error('No Chrome/Chromium found on the server. Install Google Chrome or Chromium (or set MAPS_SCRAPER_CHROME to its path) and restart the backend.');
  }
  const proxyInfo = typeof proxy === 'string' ? parseProxy(proxy) : proxy;
  const puppeteer = (await import('puppeteer-core')).default;

  const args = [
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--mute-audio',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--disable-breakpad',
    '--metrics-recording-only',
    '--no-pings',
    '--disable-client-side-phishing-detection',
    '--disable-blink-features=AutomationControlled',
    '--window-size=1280,900',
    `--lang=${lang}`,
    '--disable-dev-shm-usage',
  ];
  if (proxyInfo) args.push(`--proxy-server=${proxyInfo.server}`);
  if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) {
    args.push('--no-sandbox');
  }

  const launch = (extraArgs = []) => puppeteer.launch({
    executablePath,
    headless: true,
    args: [...args, ...extraArgs],
    defaultViewport: { width: 1280, height: 900 },
  });

  let browser;
  try {
    browser = await launch();
  } catch (err) {
    if (/No usable sandbox|SUID sandbox/i.test(String(err?.message || '')) && !args.includes('--no-sandbox')) {
      browser = await launch(['--no-sandbox']);
    } else {
      throw new Error(`Could not start Chrome (${executablePath}): ${err?.message || err}`);
    }
  }

  let nativeAgent = '';
  try { nativeAgent = await browser.userAgent(); } catch { /* optional */ }
  const userAgent = nativeAgent.replace(/HeadlessChrome\//g, 'Chrome/');

  return {
    browser,
    userAgent,
    proxy: proxyInfo,
    async close() {
      try { await browser.close(); } catch {
        try { browser.process()?.kill('SIGKILL'); } catch { /* ignore */ }
      }
    },
  };
}

/**
 * Prepare one tab the way the Maps scraper needs it: normal UA, viewport, proxy auth,
 * and a clean cookie jar.
 */
export async function preparePage(browser, { userAgent, proxy, page: existing } = {}) {
  const page = existing || (await browser.newPage());
  try { await page.setViewport({ width: 1280, height: 900 }); } catch { /* ignore */ }
  if (userAgent) await page.setUserAgent(userAgent);
  if (proxy && (proxy.username || proxy.password)) {
    await page.authenticate({ username: proxy.username, password: proxy.password });
  }
  return page;
}
