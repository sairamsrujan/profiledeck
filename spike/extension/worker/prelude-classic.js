/*
 * worker/prelude-classic.js: runs inside WhatsApp's backend worker (classic mode).
 * Same job as prelude-module.js, for workers that load scripts with importScripts().
 * A classic script cannot read its own URL directly, so it asks V8 for the
 * file name of the current stack frame.
 */
(function () {
  'use strict';

  function ownUrl() {
    const prev = Error.prepareStackTrace;
    try {
      Error.prepareStackTrace = (_, frames) => frames;
      const frames = new Error().stack;
      if (Array.isArray(frames)) {
        for (const f of frames) {
          const name = f && typeof f.getFileName === 'function' ? f.getFileName() : null;
          if (name && name.indexOf('/worker/prelude-classic.js') !== -1) return name;
        }
      }
    } finally {
      Error.prepareStackTrace = prev;
    }
    const m = /(chrome-extension:\/\/[a-p]{32}\/worker\/prelude-classic\.js\?[^\s):]+)/.exec(String(new Error().stack));
    return m ? m[1] : null;
  }

  const u = ownUrl();
  if (!u) throw new Error('wamp: worker prelude could not find its own address');
  const url = new URL(u);

  if (!Object.prototype.hasOwnProperty.call(globalThis, '__wampCore')) {
    importScripts(new URL('../core.js', url).href);
  }
  globalThis.__wampCore.installWorker(globalThis, url.searchParams.get('p'));

  const next = url.searchParams.get('next');
  if (next) importScripts(next);
})();
