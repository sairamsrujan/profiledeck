/*
 * Isolation suite: the extension's real build against a mock of WhatsApp Web
 * served at https://web.whatsapp.com (Playwright routing). Covers every storage API,
 * the worker loaders, Main-tab protection, push, notifications and wipe.
 */
import { pathToFileURL } from 'node:url';
import { diag, eq, launch, m, makeRunner, ok, sleep, WA } from './lib.mjs';

export async function runIsolation() {
  const env = await launch();
  const { context } = env;
  const { check, section, results } = makeRunner();
  const problems = [];
  const open = async (hash) => {
    const p = await context.newPage();
    p.on('pageerror', (e) => problems.push(`[page ${hash}] ${e.message}`));
    p.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`[console ${hash}] ${msg.text()}`);
    });
    await p.goto(WA + '/' + hash);
    await p.waitForFunction(() => !!window.mock);
    return p;
  };
  async function waitWorker(page, id) {
    for (let i = 0; i < 100; i++) {
      const s = await m(page, 'workerState', id);
      if (s.state !== 'starting') return s;
      await sleep(50);
    }
    return { state: 'timeout' };
  }

  try {
    console.log('Isolation suite (mock WhatsApp at ' + WA + ')');
    const A = await open('#wamp=a');
    const B = await open('#wamp=b');
    const M = await open('');

    section('Profile detection');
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

    section('IndexedDB');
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

    section('localStorage');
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

    section('Storage events between tabs');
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

    section('Web Locks');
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

    section('BroadcastChannel');
    for (const p of [A, A2, B, M]) await m(p, 'bcListen', 'chan');
    await m(A, 'bcPost', 'chan', 'hello-from-A');
    await sleep(300);
    await check('messages stay inside the profile', async () => {
      eq(await m(A2, 'bcReceived', 'chan'), ['hello-from-A'], 'A2');
      eq(await m(B, 'bcReceived', 'chan'), [], 'B');
      eq(await m(M, 'bcReceived', 'chan'), [], 'Main');
    });
    await check('channel.name is unprefixed', async () => eq(await A.evaluate(() => new BroadcastChannel('x').name), 'x'));

    section('Cache Storage');
    await m(A, 'cachePut', 'assets', '/x', 'cache-A');
    await m(B, 'cachePut', 'assets', '/x', 'cache-B');
    await check('caches are isolated', async () => {
      eq(await m(A, 'cacheMatch', '/x'), 'cache-A', 'A');
      eq(await m(B, 'cacheMatch', '/x'), 'cache-B', 'B');
      eq(await m(M, 'cacheMatch', '/x'), null, 'Main');
      eq(await m(A, 'cacheKeys'), ['assets'], 'A keys');
      eq(await m(M, 'cacheKeys'), [], 'Main keys');
    });

    section('Private file storage (OPFS)');
    await m(A, 'opfsWrite', 'state.bin', 'file-A');
    await m(B, 'opfsWrite', 'state.bin', 'file-B');
    await m(M, 'opfsWrite', 'main.bin', 'file-M');
    await check('the same file name holds separate data per profile', async () => {
      eq(await m(A, 'opfsRead', 'state.bin'), 'file-A', 'A');
      eq(await m(B, 'opfsRead', 'state.bin'), 'file-B', 'B');
      eq(await m(M, 'opfsRead', 'state.bin'), 'ERR NotFoundError', 'Main');
    });
    await check("a profile's file listing shows only its own files", async () => {
      eq(await m(A, 'opfsList'), { entries: ['state.bin'], keys: ['state.bin'], values: ['state.bin'] });
    });
    await check("Main can't list, open or delete profile folders", async () => {
      eq(await m(M, 'opfsList'), { entries: ['main.bin'], keys: ['main.bin'], values: ['main.bin'] });
      eq(await m(M, 'opfsRemove', 'wamp:a:opfs'), 'ERR NotFoundError', 'remove');
      eq(await m(A, 'opfsRead', 'state.bin'), 'file-A', 'A still has its file');
    });

    section('Backend worker (the hard part)');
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

    section('Push notifications (one subscription per site, owned by Main)');
    await check('profiles cannot read or replace the push subscription', async () => {
      const r = await m(A, 'pushCheck');
      eq(r, { subscription: null, subscribeError: 'NotAllowedError' }, 'A push');
      ok((await diag(A)).events.some((e) => e.kind === 'push.subscribe.blocked'), 'no push.subscribe.blocked event');
    });


    section('sessionStorage and notifications');
    {
      const P = await open('#wamp=c');
      const P2 = await open('#wamp=d');
      await m(P, 'ssSet', 'k', 'c');
      await check('sessionStorage is namespaced too', async () => {
        eq(await m(P, 'ssGet', 'k'), 'c', 'own value');
        eq(await m(P, 'ssKeys'), ['k'], 'keys');
        eq(await m(P2, 'ssGet', 'k'), null, 'other profile');
      });
      await check('Notification keeps its static members and instanceof', async () => {
        const r = await m(P, 'notifyCheck');
        ok(typeof r.permission === 'string', 'Notification.permission: ' + r.permission);
        eq(r.requestPermission, 'function', 'requestPermission');
        eq(r.isNotification, true, 'instanceof');
      });
      await check('wrapped APIs still look native', async () => {
        const r = await P.evaluate(() => [
          Function.prototype.toString.call(IDBFactory.prototype.open),
          String(Notification),
          String(Object.getOwnPropertyDescriptor(window, 'localStorage').get),
          Function.prototype.toString.toString(),
        ]);
        for (const s of r) ok(/\[native code\]/.test(s), 'not native-looking: ' + s);
      });
      await check("an iframe's storage is isolated too", async () => {
        eq(await m(P, 'iframeIdb', 'frame-db'), 'frame-db', 'db.name inside the iframe');
        const inv = (await diag(P)).inventory.owners;
        ok(inv.c && inv.c.databases.some((d) => d.startsWith('frame-db')), 'frame-db not in profile c: ' + JSON.stringify(inv));
        ok(!(inv.main && inv.main.databases.some((d) => d.startsWith('frame-db'))), 'LEAK: unprefixed frame-db');
      });
      await P.close();
      await P2.close();
    }

    section('Reload and wipe');
    await A.reload();
    await A.waitForFunction(() => !!window.mock);
    await check('a reload keeps the tab\'s profile', async () => {
      eq((await diag(A)).profile, 'a');
      eq(await m(A, 'idbRead', 'wawc'), 'from-A');
    });
    for (const p of [A, A2]) await p.close();
    const W = await context.newPage();
    // The wipe page stops loading on purpose (window.stop()), so "load" never fires.
    await W.goto(WA + '/#wamp=a&wampAction=wipe', { waitUntil: 'commit' });
    let wipeText = '';
    for (let i = 0; i < 60 && !wipeText.includes('nothing was deleted'); i++) {
      await sleep(250);
      wipeText = await W.evaluate(() => (document.body ? document.body.innerText : ''));
    }
    await check('a wipe link the extension did not start deletes nothing', async () => {
      ok(wipeText.includes('nothing was deleted'), 'wipe page says: ' + JSON.stringify(wipeText));
      const inv = (await diag(B)).inventory.owners;
      ok(inv.a && inv.a.databases.some((d) => d.startsWith('wawc')), 'profile a lost its data: ' + JSON.stringify(inv.a));
      ok(inv.a.files.includes('opfs'), 'profile a lost its files: ' + JSON.stringify(inv.a));
    });
    await check('the wipe page never ran the site\'s scripts', async () => eq(await W.evaluate(() => typeof window.mock), 'undefined'));
    // Authorised wipes (started from the popup) are covered by the lifecycle suite.


    if (problems.length) {
      console.log('\nPage errors seen during the run:');
      for (const p of problems) console.log('  ' + p);
    }
  } finally {
    await env.close();
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await runIsolation();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}
