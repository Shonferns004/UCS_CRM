// WhatsApp launcher — builds the app and runs the compiled output directly.
//
// Why not `nest start --watch`? On Windows the Nest CLI runs the app through
// `cmd.exe`, which pops up a visible console window. This runner keeps the
// build and the app hidden; all output goes to stdout, which the dashboard
// redirects into logs/openwa.log for the OpenWA card terminal.
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const openwaDir = path.join(here, '..', '..', 'whatsapp');
const nestCli = path.join(openwaDir, 'node_modules', '@nestjs', 'cli', 'bin', 'nest.js');
const entry = path.join(openwaDir, 'dist', 'main.js');

console.log('[whatsapp] building…');
const build = spawnSync(process.execPath, [nestCli, 'build'], {
  cwd: openwaDir,
  stdio: 'inherit',
  windowsHide: true,
});

if (build.error) {
  console.error('[whatsapp] build could not start:', build.error.message);
  process.exit(1);
}
if (build.status !== 0) {
  console.error('[whatsapp] build failed with exit code ' + build.status);
  process.exit(build.status || 1);
}

console.log('[whatsapp] build ok — starting ' + entry);
const app = spawn(process.execPath, [entry], {
  cwd: openwaDir,
  stdio: 'inherit',
  windowsHide: true,
});

app.on('error', (e) => {
  console.error('[whatsapp] failed to start:', e.message);
  process.exit(1);
});
app.on('exit', (code, signal) => {
  console.log('[whatsapp] exited (' + (signal || code) + ')');
  process.exit(code ?? 0);
});
