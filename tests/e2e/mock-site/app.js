/*
 * Mock "WhatsApp-like" page. Uses storage the way WhatsApp Web does, through the
 * normal (patched) APIs. Tests drive it with page.evaluate(() => mock.x()).
 */
'use strict';

(function () {
  function idbOpen(name) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction('kv', mode);
      const out = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(out && out.result);
      t.onerror = () => reject(t.error);
    });
  }

  const storageEvents = [];
  window.addEventListener('storage', (e) => {
    storageEvents.push({ key: e.key, newValue: e.newValue, isOurLocalStorage: e.storageArea === localStorage });
  });

  const held = new Map();
  const channels = new Map();
  const workers = new Map();
  let workerSeq = 0;

  window.mock = {
    async idbWrite(name, value) {
      const db = await idbOpen(name);
      await tx(db, 'readwrite', (s) => s.put(value, 'v'));
      db.close();
    },
    async idbRead(name) {
      const db = await idbOpen(name);
      const v = await tx(db, 'readonly', (s) => s.get('v'));
      db.close();
      return v === undefined ? null : v;
    },
    async idbNameProp(name) {
      const db = await idbOpen(name);
      const n = db.name;
      db.close();
      return n;
    },
    async dbs() {
      return (await indexedDB.databases()).map((d) => d.name).sort();
    },
    deleteDb(name) {
      return new Promise((resolve) => {
        const r = indexedDB.deleteDatabase(name);
        r.onsuccess = () => resolve('success');
        r.onerror = () => resolve('error');
        r.onblocked = () => resolve('blocked');
      });
    },
    lsSet: (k, v) => localStorage.setItem(k, v),
    lsGet: (k) => localStorage.getItem(k),
    lsKeys: () => Object.keys(localStorage).sort(),
    lsLength: () => localStorage.length,
    lsKeyAt: (i) => localStorage.key(i),
    lsProp: (k) => localStorage[k],
    lsPropSet: (k, v) => { localStorage[k] = v; },
    lsIn: (k) => k in localStorage,
    lsDelete: (k) => { delete localStorage[k]; },
    lsClear: () => localStorage.clear(),
    lsProtoGet: (k) => Storage.prototype.getItem.call(localStorage, k),
    lsJson: () => JSON.stringify(localStorage),
    // Origin Private File System, the way a site would use it.
    async opfsWrite(name, text) {
      const root = await navigator.storage.getDirectory();
      const f = await root.getFileHandle(name, { create: true });
      const w = await f.createWritable();
      await w.write(text);
      await w.close();
    },
    async opfsRead(name) {
      const root = await navigator.storage.getDirectory();
      try {
        return await (await (await root.getFileHandle(name)).getFile()).text();
      } catch (e) {
        return 'ERR ' + e.name;
      }
    },
    async opfsList() {
      const root = await navigator.storage.getDirectory();
      const names = [];
      for await (const [n] of root) names.push(n);
      const keys = [];
      for await (const n of root.keys()) keys.push(n);
      const values = [];
      for await (const h of root.values()) values.push(h.name);
      return { entries: names.sort(), keys: keys.sort(), values: values.sort() };
    },
    async opfsRemove(name) {
      const root = await navigator.storage.getDirectory();
      try {
        await root.removeEntry(name, { recursive: true });
        return 'removed';
      } catch (e) {
        return 'ERR ' + e.name;
      }
    },
    iconHrefs: () => [...document.querySelectorAll('link[rel~="icon" i]')].map((l) => l.getAttribute('href')),
    ssKeys: () => Object.keys(sessionStorage).sort(),
    ssSet: (k, v) => sessionStorage.setItem(k, v),
    ssGet: (k) => sessionStorage.getItem(k),
    notifyCheck() {
      const n = new Notification('New message', { body: 'hi', silent: true });
      const title = n.title;
      try { n.close(); } catch { /* ignore */ }
      return {
        title,
        permission: Notification.permission,
        requestPermission: typeof Notification.requestPermission,
        isNotification: n instanceof Notification,
      };
    },
    setTitle(t) { document.title = t; },
    // Uses a brand-new about:blank iframe's storage synchronously, before Chrome
    // has had a chance to inject content scripts into it.
    iframeIdb(name) {
      const f = document.createElement('iframe');
      document.body.appendChild(f);
      const w = f.contentWindow;
      return new Promise((resolve, reject) => {
        const req = w.indexedDB.open(name, 1);
        req.onsuccess = () => { const n = req.result.name; req.result.close(); resolve(n); };
        req.onerror = () => reject(req.error);
      });
    },
    getTitle: () => document.title,
    storageEvents: () => storageEvents.slice(),
    clearStorageEvents: () => { storageEvents.length = 0; },

    lockHold(name) {
      return new Promise((acquired) => {
        navigator.locks.request(name, (lock) => {
          acquired(lock.name);
          return new Promise((release) => held.set(name, release));
        });
      });
    },
    lockRelease(name) {
      const r = held.get(name);
      if (r) { r(); held.delete(name); }
    },
    lockTry(name) {
      return navigator.locks.request(name, { ifAvailable: true }, (lock) => lock !== null);
    },
    async lockQuery() {
      const q = await navigator.locks.query();
      return q.held.map((l) => l.name).sort();
    },

    bcListen(name) {
      const ch = new BroadcastChannel(name);
      const got = [];
      ch.onmessage = (e) => got.push(e.data);
      channels.set(name, { ch, got });
      return ch.name;
    },
    bcPost(name, data) { channels.get(name).ch.postMessage(data); },
    bcReceived(name) { return channels.get(name).got.slice(); },

    async cachePut(name, url, body) {
      const c = await caches.open(name);
      await c.put(url, new Response(body));
    },
    async cacheMatch(url) {
      const r = await caches.match(url);
      return r ? r.text() : null;
    },
    cacheKeys: () => caches.keys(),

    // Starts a worker the way WhatsApp starts its backend worker (v4 loader).
    startWorker(type, name, message) {
      const id = ++workerSeq;
      const url = '/static_resources/webworker_v4/init_script/?worker_type=' + (type === 'module' ? 'MODULE' : 'CLASSIC');
      const w = new Worker(url, type === 'module' ? { name, type: 'module' } : { name });
      const rec = { w, state: 'starting', error: null, probes: [] };
      workers.set(id, rec);
      w.addEventListener('message', (e) => {
        const d = e.data || {};
        if (d.type === 'ww-init-complete') rec.state = 'ready';
        else if (d.type === 'ww-init-error') { rec.state = 'error'; rec.error = d.reason + ': ' + d.error; }
        else if (d.type === 'probe-result') rec.probes.push(d);
      });
      w.addEventListener('error', (e) => { rec.state = 'error'; rec.error = 'worker error: ' + e.message; });
      w.postMessage(message || {
        type: 'ww-hrp-init',
        hrp: {
          hsrp: { hblp: { rsrcMap: { bundleA: { type: 'js', src: '/rsrc/bundle-a.js' }, styles: { type: 'css', src: '/rsrc/x.css' } } } },
          tieredResources: { r: ['bundleA'], rdfds: [], rds: [] },
        },
        js_env: {},
        is_dev: false,
        tiered: true,
      });
      return id;
    },
    // Starts a helper worker the way WhatsApp's v1 loader does ("sr-init").
    startHelperWorker(name) {
      const id = ++workerSeq;
      const w = new Worker('/static_resources/webworker_v1/init_script/', { name });
      const rec = { w, state: 'starting', error: null, probes: [] };
      workers.set(id, rec);
      w.addEventListener('message', (e) => {
        const d = e.data || {};
        if (d.type === 'importScripts_success') rec.state = 'ready';
        else if (d.type === 'importScripts_error') { rec.state = 'error'; rec.error = d.error_msg; }
        else if (d.type === 'probe-result') rec.probes.push(d);
      });
      w.addEventListener('error', (e) => { rec.state = 'error'; rec.error = 'worker error: ' + e.message; });
      w.postMessage({ type: 'sr-init', bundleUrl: '/rsrc/bundle-a.js', resource: {}, initArgs: [], isDev: false, logImportScriptsErrors: true });
      return id;
    },
    async pushCheck() {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const sub = await reg.pushManager.getSubscription();
      let subscribeError = null;
      try {
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(65).fill(4) });
      } catch (e) {
        subscribeError = e.name;
      }
      return { subscription: sub, subscribeError };
    },
    workerState(id) {
      const r = workers.get(id);
      return { state: r.state, error: r.error };
    },
    async probeWorker(id) {
      const r = workers.get(id);
      const before = r.probes.length;
      r.w.postMessage({ type: 'probe' });
      for (let i = 0; i < 100 && r.probes.length === before; i++) await new Promise((s) => setTimeout(s, 50));
      return r.probes[r.probes.length - 1] || null;
    },
  };
})();
