/*
 * Phase 0 harness: loads the spike extension into Chromium and checks isolation
 * against a local mock site that copies WhatsApp Web's storage use, worker loader
 * and security headers (no blob: scripts, COEP require-corp).
 *
 *   npm run test:mock
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const EXT_SRC = path.resolve(here, '../extension');
const SITE = path.join(here, 'mock-site');
const PORT = 8765;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TMP = process.env.WAMP_TMP || os.tmpdir();

// ---------------------------------------------------------------------------
// Mock server with WhatsApp-like headers
// ---------------------------------------------------------------------------
const COMMON = {
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store',
};
const DOC = {
  ...COMMON,
  'Content-Type': 'text/html; charset=utf-8',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Content-Security-Policy': `default-src 'self' blob:; script-src 'self'; worker-src ${ORIGIN}/static_resources/webworker_v4/init_script/ ${ORIGIN}/static_resources/webworker_v1/init_script/ ${ORIGIN}/sw.js; object-src 'none'`,
};
const WORKER = {
  ...COMMON,
  'Content-Type': 'application/javascript; charset=utf-8',
  'Content-Security-Policy': "default-src 'self' blob:; script-src 'self'",
};
const JS = { ...COMMON, 'Content-Type': 'application/javascript; charset=utf-8' };
const INDEX = '<!doctype html><html><head><meta charset="utf-8"><title>WhatsApp</title><script src="/app.js"></script></head><body><h1>Mock WhatsApp</h1></body></html>';

function startServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, ORIGIN);
    try {
      if (url.pathname === '/') { res.writeHead(200, DOC); res.end(INDEX); return; }
      if (url.pathname === '/app.js') { res.writeHead(200, JS); res.end(await fs.readFile(path.join(SITE, 'app.js'))); return; }
      if (url.pathname === '/static_resources/webworker_v4/init_script/') {
        const file = url.searchParams.get('worker_type') === 'MODULE' ? 'worker-init-module.js' : 'worker-init-classic.js';
        res.writeHead(200, WORKER);
        res.end(await fs.readFile(path.join(SITE, file)));
        return;
      }
      if (url.pathname === '/static_resources/webworker_v1/init_script/') {
        res.writeHead(200, WORKER);
        res.end(await fs.readFile(path.join(SITE, 'worker-init-v1.js')));
        return;
      }
      if (url.pathname === '/rsrc/bundle-a.js') { res.writeHead(200, JS); res.end(await fs.readFile(path.join(SITE, 'rsrc/bundle-a.js'))); return; }
      if (url.pathname === '/sw.js') { res.writeHead(200, JS); res.end('self.addEventListener("fetch", () => {});'); return; }
      if (url.pathname === '/favicon.ico') { res.writeHead(204, COMMON); res.end(); return; }
      res.writeHead(404, COMMON); res.end('not found');
    } catch (e) {
      res.writeHead(500, COMMON); res.end(String(e));
    }
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

// ---------------------------------------------------------------------------
// Test copy of the extension: same code, plus the mock origin in its matches
// ---------------------------------------------------------------------------
async function prepareExtension() {
  const dir = await fs.mkdtemp(path.join(TMP, 'wamp-ext-'));
  await fs.cp(EXT_SRC, dir, { recursive: true });
  const mf = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const extra = 'http://127.0.0.1/*';
  mf.host_permissions.push(extra);
  for (const cs of mf.content_scripts) cs.matches.push(extra);
  for (const war of mf.web_accessible_resources) war.matches.push(extra);
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(mf, null, 2));
  return dir;
}

// ---------------------------------------------------------------------------
// Tiny test helpers
// ---------------------------------------------------------------------------
const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log('  PASS  ' + name + (detail ? '  (' + detail + ')' : ''));
  } catch (e) {
    results.push({ name, ok: false, error: e.message });
    console.log('  FAIL  ' + name + '\n        ' + e.message);
  }
}
function eq(actual, expected, what = '') {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what} expected ${b}, got ${a}`);
}
function ok(cond, what) {
  if (!cond) throw new Error(what);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const m = (page, fn, ...args) => page.evaluate(([f, a]) => window.mock[f](...a), [fn, args]);

async function diag(page) {
  return page.evaluate(() => new Promise((resolve) => {
    document.addEventListener('wamp:diag', (e) => resolve(JSON.parse(e.detail)), { once: true });
    document.dispatchEvent(new CustomEvent('wamp:diag-request'));
  }));
}
async function waitWorker(page, id) {
  for (let i = 0; i < 100; i++) {
    const s = await m(page, 'workerState', id);
    if (s.state !== 'starting') return s;
    await sleep(50);
  }
  return { state: 'timeout' };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
async function main() {
  const server = await startServer();
  const ext = await prepareExtension();
  const userDataDir = await fs.mkdtemp(path.join(TMP, 'wamp-profile-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const problems = [];
  const open = async (hash) => {
    const p = await context.newPage();
    p.on('pageerror', (e) => problems.push(`[page ${hash}] ${e.message}`));
    p.on('console', (msg) => { if (msg.type() === 'error') problems.push(`[console ${hash}] ${msg.text()}`); });
    await p.goto(ORIGIN + '/' + hash);
    await p.waitForFunction(() => !!window.mock);
    return p;
  };

  try {
    if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker', { timeout: 10000 });
    console.log('Extension loaded. Running checks against ' + ORIGIN + '\n');

    const A = await open('#wamp=a');
    const B = await open('#wamp=b');
    const M = await open('');

    console.log('Profile detection');
    await check('profile marker is removed from the address bar', async () => {
      ok(!A.url().includes('wamp'), 'URL still has the marker: ' + A.url());
    });
    await check('tabs know their profile', async () => {
      eq((await diag(A)).profile, 'a', 'A');
      eq((await diag(B)).profile, 'b', 'B');
      eq((await diag(M)).profile, 'main', 'M');
    });
    await check('reserved profile key is invisible to the page', async () => {
      eq(await m(A, 'ssKeys'), [], 'A sessionStorage');
      eq(await m(M, 'ssKeys'), [], 'M sessionStorage');
    });

    console.log('\nIndexedDB');
    await m(A, 'idbWrite', 'wawc', 'from-A');
    await m(B, 'idbWrite', 'wawc', 'from-B');
    await m(M, 'idbWrite', 'wawc', 'from-Main');
    await check('same database name holds separate data per profile', async () => {
      eq(await m(A, 'idbRead', 'wawc'), 'from-A', 'A');
      eq(await m(B, 'idbRead', 'wawc'), 'from-B', 'B');
      eq(await m(M, 'idbRead', 'wawc'), 'from-Main', 'Main');
    });
    await check('databases() lists only the tab\'s own databases', async () => {
      eq(await m(A, 'dbs'), ['wawc'], 'A');
      eq(await m(M, 'dbs'), ['wawc'], 'Main');
    });
    await check('db.name shows the unprefixed name', async () => eq(await m(A, 'idbNameProp', 'wawc'), 'wawc'));
    await check('real storage holds prefixed copies', async () => {
      const inv = (await diag(A)).inventory.owners;
      ok(inv.a && inv.a.databases.some((d) => d.startsWith('wawc')), 'no a:wawc');
      ok(inv.b && inv.b.databases.some((d) => d.startsWith('wawc')), 'no b:wawc');
      ok(inv.main && inv.main.databases.some((d) => d.startsWith('wawc')), 'no main wawc');
    });
    await check('Main cannot delete another profile\'s database', async () => {
      eq(await m(M, 'deleteDb', 'wamp:a:wawc'), 'success', 'delete call');
      eq(await m(A, 'idbRead', 'wawc'), 'from-A', 'A data after Main delete attempt');
    });

    console.log('\nlocalStorage');
    await m(A, 'lsSet', 'mutex', 'A');
    await m(B, 'lsSet', 'mutex', 'B');
    await m(M, 'lsSet', 'mutex', 'M');
    await check('getItem is isolated', async () => {
      eq(await m(A, 'lsGet', 'mutex'), 'A', 'A');
      eq(await m(B, 'lsGet', 'mutex'), 'B', 'B');
      eq(await m(M, 'lsGet', 'mutex'), 'M', 'Main');
    });
    await check('keys, length, key(i), property access', async () => {
      eq(await m(A, 'lsKeys'), ['mutex'], 'Object.keys');
      eq(await m(A, 'lsLength'), 1, 'length');
      eq(await m(A, 'lsKeyAt', 0), 'mutex', 'key(0)');
      eq(await m(A, 'lsProp', 'mutex'), 'A', 'localStorage.mutex');
      eq(await m(A, 'lsIn', 'mutex'), true, '"mutex" in localStorage');
      eq(await m(A, 'lsProtoGet', 'mutex'), 'A', 'Storage.prototype.getItem.call');
      eq(await m(A, 'lsJson'), '{"mutex":"A"}', 'JSON.stringify');
      await m(A, 'lsPropSet', 'tmp', 'x');
      eq(await m(A, 'lsGet', 'tmp'), 'x', 'property set');
      await m(A, 'lsDelete', 'tmp');
      eq(await m(A, 'lsGet', 'tmp'), null, 'delete');
    });
    await check('Main clear() leaves other profiles alone', async () => {
      await m(M, 'lsClear');
      eq(await m(M, 'lsKeys'), [], 'Main after clear');
      eq(await m(A, 'lsGet', 'mutex'), 'A', 'A after Main clear');
      eq(await m(B, 'lsGet', 'mutex'), 'B', 'B after Main clear');
    });

    console.log('\nStorage events between tabs');
    const A2 = await open('#wamp=a');
    for (const p of [A, A2, B, M]) await m(p, 'clearStorageEvents');
    await m(A, 'lsSet', 'ev', '1');
    await m(M, 'lsSet', 'ev', 'main');
    await sleep(400);
    await check('a second tab of the same profile gets the event, unprefixed', async () => {
      const ev = await m(A2, 'storageEvents');
      eq(ev, [{ key: 'ev', newValue: '1', isOurLocalStorage: true }], 'A2 events');
    });
    await check('other profiles and Main do not see it', async () => {
      eq(await m(B, 'storageEvents'), [], 'B events');
      const mev = await m(M, 'storageEvents');
      ok(!mev.some((e) => e.newValue === '1'), 'Main saw profile event: ' + JSON.stringify(mev));
    });

    console.log('\nWeb Locks');
    await m(A, 'lockHold', 'tab-mutex');
    await check('a lock held in A blocks A\'s other tab only', async () => {
      eq(await m(A2, 'lockTry', 'tab-mutex'), false, 'A2');
      eq(await m(B, 'lockTry', 'tab-mutex'), true, 'B');
      eq(await m(M, 'lockTry', 'tab-mutex'), true, 'Main');
    });
    await check('locks.query shows own locks, unprefixed', async () => {
      ok((await m(A, 'lockQuery')).includes('tab-mutex'), 'A should see tab-mutex');
      ok(!(await m(M, 'lockQuery')).some((n) => n.startsWith('wamp:')), 'Main sees wamp: locks');
    });
    await m(A, 'lockRelease', 'tab-mutex');

    console.log('\nBroadcastChannel');
    for (const p of [A, A2, B, M]) await m(p, 'bcListen', 'chan');
    await m(A, 'bcPost', 'chan', 'hello-from-A');
    await sleep(300);
    await check('messages stay inside the profile', async () => {
      eq(await m(A2, 'bcReceived', 'chan'), ['hello-from-A'], 'A2');
      eq(await m(B, 'bcReceived', 'chan'), [], 'B');
      eq(await m(M, 'bcReceived', 'chan'), [], 'Main');
    });
    await check('channel.name is unprefixed', async () => eq(await A.evaluate(() => new BroadcastChannel('x').name), 'x'));

    console.log('\nCache Storage');
    await m(A, 'cachePut', 'assets', '/x', 'cache-A');
    await m(B, 'cachePut', 'assets', '/x', 'cache-B');
    await check('caches are isolated', async () => {
      eq(await m(A, 'cacheMatch', '/x'), 'cache-A', 'A');
      eq(await m(B, 'cacheMatch', '/x'), 'cache-B', 'B');
      eq(await m(M, 'cacheMatch', '/x'), null, 'Main');
      eq(await m(A, 'cacheKeys'), ['assets'], 'A keys');
      eq(await m(M, 'cacheKeys'), [], 'Main keys');
    });

    console.log('\nBackend worker (the hard part)');
    for (const type of ['module', 'classic']) {
      // Same worker name in both profiles: the worst case for the kill-switch lock.
      const name = 'WAWebBackendWorker-' + type;
      const wa = await m(A, 'startWorker', type, name);
      const wb = await m(B, 'startWorker', type, name);
      const sa = await waitWorker(A, wa);
      const sb = await waitWorker(B, wb);
      await check(`${type} worker starts in both profiles at once`, async () => {
        eq(sa, { state: 'ready', error: null }, 'A worker');
        eq(sb, { state: 'ready', error: null }, 'B worker');
      });
      await sleep(300);
      await check(`${type} workers do not kick each other out`, async () => {
        eq((await m(A, 'workerState', wa)).state, 'ready', 'A after B started');
      });
      await check(`${type} worker sees its own storage only, under real names`, async () => {
        const pa = await m(A, 'probeWorker', wa);
        ok(pa && !pa.error, 'probe failed: ' + JSON.stringify(pa));
        eq(pa.selfName, name, 'self.name restored');
        eq(pa.dbNameProp, 'signal-storage', 'db.name');
        ok(pa.dbs.includes('signal-storage') && pa.dbs.every((d) => !d.startsWith('wamp:')), 'worker dbs: ' + pa.dbs);
        ok(pa.heldLocks.includes(name + '-kill-switch-lock'), 'kill-switch lock visible unprefixed: ' + pa.heldLocks);
      });
    }
    {
      const name = 'WAWebMediaHelper';
      const ha = await m(A, 'startHelperWorker', name);
      const hb = await m(B, 'startHelperWorker', name);
      const sa = await waitWorker(A, ha);
      const sb = await waitWorker(B, hb);
      await check('helper (v1 loader) workers start in both profiles', async () => {
        eq(sa, { state: 'ready', error: null }, 'A helper');
        eq(sb, { state: 'ready', error: null }, 'B helper');
      });
      await check('helper worker sees its own storage only, under real names', async () => {
        const pa = await m(A, 'probeWorker', ha);
        ok(pa && !pa.error, 'probe failed: ' + JSON.stringify(pa));
        eq(pa.selfName, name, 'self.name restored');
        ok(pa.dbs.every((d) => !d.startsWith('wamp:')), 'helper dbs: ' + pa.dbs);
      });
    }
    await check('worker data landed in the profile\'s own databases', async () => {
      const inv = (await diag(A)).inventory.owners;
      ok(inv.a.databases.some((d) => d.startsWith('signal-storage')), 'a has no signal-storage');
      ok(inv.b.databases.some((d) => d.startsWith('signal-storage')), 'b has no signal-storage');
      ok(!(inv.main && inv.main.databases.some((d) => d.startsWith('signal-storage'))), 'LEAK: unprefixed signal-storage exists');
    });
    await check('diagnostics verdict is green in profile tabs', async () => {
      const d = await diag(A);
      eq(d.verdict.tone, 'good', 'verdict ' + d.verdict.text);
    });
    await check('a malformed init message is blocked (fail closed)', async () => {
      const id = await m(A, 'startWorker', 'module', 'broken', { type: 'ww-hrp-init', hrp: {} });
      await sleep(500);
      eq((await m(A, 'workerState', id)).state, 'starting', 'worker must never start');
      ok((await diag(A)).events.some((e) => e.kind === 'worker.inject.failed'), 'no worker.inject.failed event');
    });

    console.log('\nPush notifications (one subscription per site, owned by Main)');
    await check('profiles cannot read or replace the push subscription', async () => {
      const r = await m(A, 'pushCheck');
      eq(r, { subscription: null, subscribeError: 'NotAllowedError' }, 'A push');
      ok((await diag(A)).events.some((e) => e.kind === 'push.subscribe.blocked'), 'no push.subscribe.blocked event');
    });

    console.log('\nReload and wipe');
    await A.reload();
    await A.waitForFunction(() => !!window.mock);
    await check('a reload keeps the tab\'s profile', async () => {
      eq((await diag(A)).profile, 'a');
      eq(await m(A, 'idbRead', 'wawc'), 'from-A');
    });
    for (const p of [A, A2]) await p.close();
    const W = await context.newPage();
    // The wipe page stops loading on purpose (window.stop()), so "load" never fires.
    await W.goto(ORIGIN + '/#wamp=a&wampAction=wipe', { waitUntil: 'commit' });
    let wipeText = '';
    for (let i = 0; i < 60 && !wipeText.includes('You can close this tab'); i++) {
      await sleep(250);
      wipeText = await W.evaluate(() => (document.body ? document.body.innerText : ''));
    }
    await check('wipe page finishes', async () => ok(wipeText.includes('You can close this tab'), 'wipe page says: ' + JSON.stringify(wipeText)));
    await check('wipe removes only that profile', async () => {
      const text = wipeText;
      ok(!/Still open/.test(text), 'wipe reported blocked databases: ' + text);
      const inv = (await diag(B)).inventory.owners;
      ok(!inv.a, 'profile a still has data: ' + JSON.stringify(inv.a));
      eq(await m(B, 'idbRead', 'wawc'), 'from-B', 'B untouched');
      eq(await m(M, 'idbRead', 'wawc'), 'from-Main', 'Main untouched');
    });
    await check('the wipe page never ran the site\'s scripts', async () => eq(await W.evaluate(() => typeof window.mock), 'undefined'));

    if (problems.length) {
      console.log('\nPage errors seen during the run:');
      for (const p of problems) console.log('  ' + p);
    }
  } finally {
    await context.close();
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
