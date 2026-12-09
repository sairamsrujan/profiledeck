/*
 * Loaded inside WhatsApp's workers by public/worker/prelude-*.js (through
 * importScripts() or a module import). Exposes installWorker() on a hidden global.
 * Must not touch window or document: it runs in a worker.
 */
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { installWorker } from '../isolation/install';

export default defineUnlistedScript(() => {
  const G = globalThis as unknown as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(G, '__wampCore')) return;
  Object.defineProperty(G, '__wampCore', {
    value: Object.freeze({ installWorker: (profileId: string | null) => installWorker(globalThis, profileId) }),
    enumerable: false,
    configurable: false,
    writable: false,
  });
});
