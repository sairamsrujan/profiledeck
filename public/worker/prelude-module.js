// Runs first inside a WhatsApp module worker: installs the per-profile storage
// names, then loads the WhatsApp script it stands in for.
import '../worker-core.js';

const own = new URL(import.meta.url);
globalThis.__wampCore.installWorker(own.searchParams.get('p'));
const next = own.searchParams.get('next');
if (next) await import(next);
