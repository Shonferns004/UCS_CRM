import { ensureMasterLeadsSchema } from '../src/bootstrap/ensureMasterLeadsSchema.js';
import { runMasterLeadSync } from '../src/services/masterLeadsService.js';

const source = process.argv[2] || 'all';
console.log(`[master-leads] starting sync (${source})...`);
const started = Date.now();
await ensureMasterLeadsSchema();
const result = await runMasterLeadSync({ source });
console.log('[master-leads] result:', result);
console.log(`[master-leads] done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(0);
