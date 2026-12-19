// In-memory log host for one service.
//
// Runs the service, keeps its stdout/stderr in a ring buffer in RAM, and
// serves the buffer at http://127.0.0.1:<logPort>/log. The backend's output is
// also appended to others/status/backend-console.txt so a crash stack survives
// a restart of this host (the in-memory buffer alone is wiped on restart).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { SERVICE_DEFS } from './service-defs.mjs';

const name = process.argv[2];
const def = SERVICE_DEFS[name];
if (!def) {
  console.error('log-host: unknown service "' + name + '"');
  process.exit(1);
}

const MAX_LINES = 500;
const lines = [];
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_FILE = name === 'backend' ? path.join(HERE, 'backend-console.txt') : null;

function persist(line) {
  if (!CONSOLE_FILE) return;
  try {
    fs.appendFileSync(CONSOLE_FILE, `[${new Date().toISOString()}] ${line}\n`);
  } catch { /* best effort */ }
}

function add(text) {
  const clean = String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
  for (const line of clean.split('\n')) {
    if (!line.trim()) continue;
    lines.push(line);
    persist(line);
  }
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
}

function sink() {
  let buf = '';
  return (chunk) => {
    buf += chunk.toString();
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const p of parts) add(p);
    // Don't let a very long partial line grow forever.
    if (buf.length > 8000) { add(buf); buf = ''; }
  };
}

add('=== ' + new Date().toISOString() + ' starting ' + name + ' ===');

function startChild() {
  const child = spawn(def.cmd, def.args, {
    cwd: def.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', sink());
  child.stderr.on('data', sink());
  child.on('error', (e) => add('[log-host] failed to start: ' + e.message));
  child.on('exit', (code, signal) => {
    add('[log-host] ' + name + ' exited (' + (signal || code) + ')');
    // Infrastructure must survive crashes: the public Cloudflare tunnel keeps
    // the CRM reachable. Other services keep the old behaviour: if they exit,
    // they stay exited until someone starts them.
    if (name === 'cloudflared') {
      add('[log-host] ' + name + ' restarting in 15s...');
      setTimeout(startChild, 15000);
    }
  });
}
startChild();
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/log')) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, service: name, file: name + ' (memory)', lines }));
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(404);
  res.end();
});

server.on('error', (e) => {
  // Port busy (another host for this service) — just exit; the dashboard
  // will have killed the old host before starting this one.
  console.error('log-host: ' + e.message);
  process.exit(1);
});

server.listen(def.logPort, '127.0.0.1');
