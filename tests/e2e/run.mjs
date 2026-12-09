// Runs every mock-based e2e suite against the current build (.output/chrome-mv3).
//   npm run test:e2e
import { runIsolation } from './isolation.mjs';
import { runLifecycle } from './lifecycle.mjs';

const all = [...(await runIsolation()), ...(await runLifecycle())];
const failed = all.filter((r) => !r.ok);
console.log(`\nAll e2e suites: ${all.length - failed.length}/${all.length} checks passed`);
for (const f of failed) console.log(`  FAILED: ${f.name}: ${f.error}`);
process.exitCode = failed.length ? 1 : 0;
