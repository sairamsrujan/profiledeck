/*
 * page/isolation.js: MAIN-world bootstrap (Phase 0 spike).
 * Runs at document_start in every web.whatsapp.com frame, right after core.js and
 * before any WhatsApp script.
 *
 *  1. Works out which profile this tab belongs to:
 *       #wamp=<id> in the URL (set by the extension), remembered in sessionStorage
 *       so reloads keep it. No marker = the "Main" profile.
 *  2. Installs the isolation layer from core.js. In a profile tab, any failure stops
 *     the page before WhatsApp can start on shared storage.
 *  3. Hooks WhatsApp's backend worker so its scripts load through our prelude.
 *  4. Shows a small diagnostics panel (top frame only).
 */
(function () {
  'use strict';

  const G = window;
  const core = G.__wampCore;
  try { delete G.__wampCore; } catch (_) { /* ignore */ }

  const ROOT = 'wamp:';
  const PROFILE_KEY = ROOT + '__profile__'; // hidden from every profile by design
  const isTop = G === G.top;

  // Replaced by the real panel at the end of this file; install code may report
  // events before that point.
  let ui = { update() {} };

  // ---------------------------------------------------------------------------
  // Natives captured before anything is patched (used by diagnostics and wipe)
  // ---------------------------------------------------------------------------
  const nat = {
    idb: G.indexedDB,
    databases: G.IDBFactory && G.IDBFactory.prototype.databases,
    deleteDatabase: G.IDBFactory && G.IDBFactory.prototype.deleteDatabase,
    sGet: G.Storage.prototype.getItem,
    sSet: G.Storage.prototype.setItem,
    sRemove: G.Storage.prototype.removeItem,
    sKey: G.Storage.prototype.key,
    sLength: Object.getOwnPropertyDescriptor(G.Storage.prototype, 'length').get,
    caches: G.caches,
    cacheKeys: G.CacheStorage && G.CacheStorage.prototype.keys,
    cacheDelete: G.CacheStorage && G.CacheStorage.prototype.delete,
    locks: G.navigator.locks,
    lockQuery: G.LockManager && G.LockManager.prototype.query,
    BC: G.BroadcastChannel,
    stringify: JSON.stringify,
  };
  let realLS = null;
  let realSS = null;
  try { realLS = G.localStorage; } catch (_) { /* storage disabled */ }
  try { realSS = G.sessionStorage; } catch (_) { /* storage disabled */ }

  // ---------------------------------------------------------------------------
  // 1. Which profile is this tab?
  // ---------------------------------------------------------------------------
  let profile = null;
  let action = null;
  let markerError = null;

  if (isTop && location.hash.startsWith('#wamp=')) {
    const params = new URLSearchParams(location.hash.slice(1));
    const requested = params.get('wamp');
    action = params.get('wampAction');
    if (requested === 'main') {
      if (realSS) nat.sRemove.call(realSS, PROFILE_KEY);
    } else if (core && core.isValidProfileId(requested)) {
      profile = requested;
      if (realSS) nat.sSet.call(realSS, PROFILE_KEY, requested);
    } else {
      markerError = 'Invalid profile id in the address: ' + requested;
    }
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  if (!profile && !markerError && realSS) {
    const stored = nat.sGet.call(realSS, PROFILE_KEY);
    if (stored !== null) {
      if (core && core.isValidProfileId(stored)) profile = stored;
      else markerError = 'Invalid profile id remembered for this tab: ' + stored;
    }
  }

  // ---------------------------------------------------------------------------
  // Messages to the extension's isolated-world bridge (page/bridge.js)
  // ---------------------------------------------------------------------------
  let extBase = null;
  let profileInfo = null; // { name, color } from the extension, when it answers
  document.addEventListener('wamp:ext', (e) => {
    if (typeof e.detail === 'string' && /^chrome-extension:\/\/[a-p]{32}\/$/.test(e.detail)) extBase = e.detail;
  });
  document.addEventListener('wamp:info', (e) => {
    try { profileInfo = JSON.parse(e.detail); } catch (_) { return; }
    ui.update();
  });
  function getExtBase() {
    if (!extBase) document.dispatchEvent(new CustomEvent('wamp:need-ext'));
    return extBase;
  }
  function announceProfile() {
    if (!isTop) return;
    document.dispatchEvent(new CustomEvent('wamp:profile', { detail: nat.stringify({ profile }) }));
  }
  document.addEventListener('wamp:hello', announceProfile);
  announceProfile();

  // ---------------------------------------------------------------------------
  // Diagnostics log: first occurrence of every (context, kind, detail) + counts
  // ---------------------------------------------------------------------------
  const t0 = performance.now();
  const entries = [];
  const byKey = new Map();
  const seenKinds = new Map(); // "ctx|kind" -> time first seen
  let fatal = null;

  function scrub(s) {
    // Never keep anything that could be a phone number or account id.
    return String(s).replace(/\d{7,}/g, '#').slice(0, 300);
  }
  function record(ctx, kind, detail) {
    const d = detail == null ? '' : scrub(detail);
    const key = ctx + '|' + kind + '|' + d;
    const hit = byKey.get(key);
    if (hit) { hit.n++; return; }
    const t = Math.round(performance.now() - t0);
    const entry = { t, ctx, kind, detail: d, n: 1 };
    byKey.set(key, entry);
    if (!seenKinds.has(ctx + '|' + kind)) seenKinds.set(ctx + '|' + kind, t);
    if (entries.length < 3000) entries.push(entry);
    ui.update();
  }
  const report = (kind, detail) => record('page', kind, detail);
  const seen = (ctx, kind) => seenKinds.has(ctx + '|' + kind);

  // ---------------------------------------------------------------------------
  // Stop the page (fail closed) and show why
  // ---------------------------------------------------------------------------
  function haltPage(title, lines) {
    try { G.stop(); } catch (_) { /* ignore */ }
    const render = () => {
      let html = document.documentElement;
      if (!html) { html = document.createElement('html'); document.appendChild(html); }
      html.replaceChildren();
      // document.title only works when a <head> exists.
      const head = document.createElement('head');
      const titleEl = document.createElement('title');
      titleEl.textContent = title;
      head.appendChild(titleEl);
      html.appendChild(head);
      const body = document.createElement('body');
      body.style.cssText = 'margin:0;font:15px/1.5 system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#1f2328';
      const box = document.createElement('div');
      box.style.cssText = 'max-width:560px;margin:12vh auto;padding:28px 32px;background:#fff;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08)';
      const h = document.createElement('h1');
      h.style.cssText = 'font-size:20px;margin:0 0 12px';
      h.textContent = title;
      box.appendChild(h);
      for (const line of lines) {
        const p = document.createElement('p');
        p.style.cssText = 'margin:8px 0';
        p.textContent = line;
        box.appendChild(p);
      }
      body.appendChild(box);
      html.appendChild(body);
    };
    render();
    document.addEventListener('DOMContentLoaded', render, { once: true });
    return render;
  }

  if (markerError) {
    haltPage('Profile error', [markerError, 'Open the profile again from the extension popup.']);
    return;
  }
  if (!core) {
    if (profile) haltPage('Isolation failed to load', ['core.js did not run, so this profile was stopped to protect your other sessions.']);
    return;
  }

  // ---------------------------------------------------------------------------
  // Wipe action: delete one profile's data before WhatsApp starts
  // ---------------------------------------------------------------------------
  if (action === 'wipe' && profile && isTop) {
    const lines = ['Deleting stored data for profile "' + profile + '"…'];
    const rerender = haltPage('Wiping profile ' + profile, lines);
    wipeProfile(profile).then((r) => {
      lines.length = 0;
      lines.push('Databases deleted: ' + r.deleted.length);
      if (r.blocked.length) lines.push('Still open in another tab (close it, then wipe again): ' + r.blocked.join(', '));
      lines.push('localStorage keys removed: ' + r.ls + ', caches removed: ' + r.caches);
      lines.push('Also remove this device from your phone: WhatsApp → Linked devices.');
      lines.push('You can close this tab.');
      rerender();
    }, (err) => {
      lines.length = 0;
      lines.push('Wipe failed: ' + (err && err.message));
      rerender();
    });
    return;
  }

  async function wipeProfile(id) {
    const prefix = ROOT + id + ':';
    const out = { deleted: [], blocked: [], ls: 0, caches: 0 };
    const dbs = await nat.databases.call(nat.idb);
    for (const { name } of dbs) {
      if (!name.startsWith(prefix)) continue;
      await new Promise((resolve) => {
        const req = nat.deleteDatabase.call(nat.idb, name);
        let timer = null;
        req.onsuccess = () => { clearTimeout(timer); out.deleted.push(name.slice(prefix.length)); resolve(); };
        req.onerror = () => { clearTimeout(timer); out.blocked.push(name.slice(prefix.length) + ' (error)'); resolve(); };
        req.onblocked = () => { timer = setTimeout(() => { out.blocked.push(name.slice(prefix.length)); resolve(); }, 3000); };
      });
    }
    if (realLS) {
      const doomed = [];
      for (let i = 0; i < nat.sLength.call(realLS); i++) {
        const k = nat.sKey.call(realLS, i);
        if (k && k.startsWith(prefix)) doomed.push(k);
      }
      for (const k of doomed) nat.sRemove.call(realLS, k);
      out.ls = doomed.length;
    }
    if (nat.caches) {
      for (const n of await nat.cacheKeys.call(nat.caches)) {
        if (n.startsWith(prefix)) { await nat.cacheDelete.call(nat.caches, n); out.caches++; }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 3. Backend worker: route its scripts through our prelude
  // ---------------------------------------------------------------------------
  function rewriteInit(message, info) {
    const base = getExtBase();
    if (!base) throw new Error('extension address unavailable (bridge script did not answer)');
    const via = (prelude, src) => base + prelude + '?p=' + encodeURIComponent(profile) + '&next=' + encodeURIComponent(new URL(src, info.url).href);

    if (info.loader === 'v1') {
      // Helper workers: one classic bundle loaded with importScripts().
      if (typeof message.bundleUrl !== 'string' || !message.bundleUrl) throw new Error('unexpected helper init message (no bundleUrl)');
      const m = Object.assign({}, message, { bundleUrl: via('worker/prelude-classic.js', message.bundleUrl) });
      report('worker.inject', 'helper ' + info.outerName + ', bundle routed through prelude');
      return m;
    }

    const m = structuredClone(message);
    const map = m && m.hrp && m.hrp.hsrp && m.hrp.hsrp.hblp && m.hrp.hsrp.hblp.rsrcMap;
    if (!map || typeof map !== 'object') throw new Error('unexpected init message (no resource map)');
    const prelude = info.type === 'module' ? 'worker/prelude-module.js' : 'worker/prelude-classic.js';
    let count = 0;
    for (const key of Object.keys(map)) {
      const r = map[key];
      if (!r || r.type !== 'js' || typeof r.src !== 'string' || r.src.startsWith(base)) continue;
      r.src = via(prelude, r.src);
      count++;
    }
    if (count === 0) throw new Error('no scripts found in the init message');
    report('worker.inject', info.type + ', ' + count + ' scripts routed through prelude');
    return m;
  }
  function onFatal(msg) {
    fatal = msg;
    ui.update();
  }

  // Worker-side reports arrive on a raw BroadcastChannel (created with the native
  // constructor, before it is wrapped below).
  if (profile && nat.BC) {
    try {
      const ch = new nat.BC(core.DIAG_CHANNEL + profile);
      ch.onmessage = (e) => {
        const d = e.data;
        if (d && typeof d.kind === 'string') record('worker', d.kind, d.detail);
      };
    } catch (_) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 2. Install isolation
  // ---------------------------------------------------------------------------
  let installStatus = null;
  try {
    const N = core.makeNamer(profile);
    installStatus = core.installWindow(G, N, report, profile ? { rewriteInit, onFatal } : null);
    report('install.ok', profile ? 'profile ' + profile : 'main (protective)');
  } catch (err) {
    report('install.failed', err && err.message);
    if (profile) {
      haltPage('Profile stopped for safety', [
        'The isolation layer could not be installed: ' + (err && err.message),
        'WhatsApp was not started, so none of your sessions were touched.',
      ]);
      return;
    }
    // Main tab: WhatsApp still runs normally, only the protection is missing.
  }

  try {
    const c = G.navigator.serviceWorker && G.navigator.serviceWorker.controller;
    report('sw.controller', c ? c.scriptURL.split('?')[0] : 'none');
  } catch (_) { /* ignore */ }

  // ---------------------------------------------------------------------------
  // Storage inventory for the whole origin (all profiles), via native APIs
  // ---------------------------------------------------------------------------
  let inventory = null;
  async function takeInventory() {
    const owners = {};
    const slot = (o) => (owners[o] = owners[o] || { databases: [], localStorageKeys: 0, caches: [], heldLocks: 0 });
    try {
      for (const { name, version } of await nat.databases.call(nat.idb)) {
        const o = core.ownerOf(name);
        slot(o).databases.push(name.startsWith(ROOT + o + ':') ? name.slice(ROOT.length + o.length + 1) + ' v' + version : name + ' v' + version);
      }
    } catch (e) { report('inventory.idb.failed', e && e.message); }
    try {
      if (realLS) {
        for (let i = 0; i < nat.sLength.call(realLS); i++) {
          const k = nat.sKey.call(realLS, i);
          if (k) slot(core.ownerOf(k)).localStorageKeys++;
        }
      }
    } catch (e) { report('inventory.ls.failed', e && e.message); }
    try {
      if (nat.caches) for (const n of await nat.cacheKeys.call(nat.caches)) slot(core.ownerOf(n)).caches.push(n);
    } catch (e) { report('inventory.caches.failed', e && e.message); }
    try {
      if (nat.locks) {
        const q = await nat.lockQuery.call(nat.locks);
        for (const l of q.held) slot(core.ownerOf(l.name)).heldLocks++;
      }
    } catch (e) { report('inventory.locks.failed', e && e.message); }
    inventory = { takenAtMs: Math.round(performance.now() - t0), owners };
    ui.update();
    return inventory;
  }

  // ---------------------------------------------------------------------------
  // Verdict on the backend worker
  // ---------------------------------------------------------------------------
  function verdict() {
    if (!profile) {
      return { tone: 'muted', text: 'Main profile: WhatsApp runs normally; other profiles are hidden and protected from it.' };
    }
    if (fatal) return { tone: 'bad', text: fatal };
    if (seen('page', 'install.failed')) return { tone: 'bad', text: 'Isolation install failed (see log).' };
    if (seen('page', 'worker.init.error')) return { tone: 'bad', text: 'Background worker failed to start (see worker.init.error in the log).' };
    if (seen('page', 'worker.error') && !seen('worker', 'worker.prelude.loaded')) {
      return { tone: 'bad', text: 'Background worker hit an error before isolation loaded. The prelude import may be blocked.' };
    }
    if (seen('page', 'worker.helper.error') || seen('page', 'worker.helper.init.error')) {
      return { tone: 'bad', text: 'A helper worker failed to start (see worker.helper.* in the log).' };
    }
    const loaded = seen('worker', 'worker.prelude.loaded');
    const completeAt = seenKinds.get('page|worker.init.complete');
    if (completeAt !== undefined && loaded) return { tone: 'good', text: 'Background worker started with isolation.' };
    if (completeAt !== undefined && !loaded && performance.now() - t0 - completeAt > 3000) {
      return { tone: 'bad', text: 'Background worker started WITHOUT isolation. Close this tab.' };
    }
    if (seen('page', 'worker.hooked')) return { tone: 'wait', text: 'Background worker starting…' };
    return { tone: 'wait', text: 'Waiting for WhatsApp to start its background worker…' };
  }

  function buildReport() {
    return {
      kind: 'wamp-phase0-report',
      generatedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      page: location.origin + location.pathname,
      profile: profile || 'main',
      verdict: verdict(),
      install: installStatus,
      inventory,
      events: entries,
    };
  }

  // Automated tests ask for the same report the "Copy report" button produces.
  if (isTop) {
    document.addEventListener('wamp:diag-request', () => {
      takeInventory().then(() => {
        document.dispatchEvent(new CustomEvent('wamp:diag', { detail: nat.stringify(buildReport()) }));
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Diagnostics panel (top frame only, shadow DOM, CSSOM styles: CSP-safe)
  // ---------------------------------------------------------------------------
  ui = (function () {
    const noop = { update() {} };
    if (!isTop) return noop;

    const PALETTE = ['#2563eb', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#16a34a', '#dc2626', '#4f46e5'];
    const colorFor = (id) => {
      if (!id) return '#6b7280';
      let h = 0;
      for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return PALETTE[h % PALETTE.length];
    };
    const TONE = { good: '#16a34a', wait: '#d97706', bad: '#dc2626', muted: '#6b7280' };

    let host = null;
    let shadow = null;
    let open = false;
    let scheduled = false;
    let els = null;
    let reportText = null; // shown for manual copy when the clipboard is refused

    const css = `
      :host { all: initial; }
      .pill { position: fixed; left: 10px; bottom: 10px; z-index: 2147483647; display: flex; align-items: center; gap: 6px;
        padding: 4px 10px 4px 6px; border-radius: 999px; background: #fff; color: #111; font: 600 12px/1.6 system-ui, sans-serif;
        box-shadow: 0 1px 6px rgba(0,0,0,.25); cursor: pointer; user-select: none; }
      .dot { width: 10px; height: 10px; border-radius: 50%; }
      .tag { padding: 0 6px; border-radius: 6px; color: #fff; }
      .panel { position: fixed; left: 10px; bottom: 44px; z-index: 2147483647; width: min(640px, calc(100vw - 20px)); max-height: 70vh;
        overflow: auto; background: #fff; color: #111; font: 12px/1.45 system-ui, sans-serif; border-radius: 10px;
        box-shadow: 0 6px 24px rgba(0,0,0,.25); padding: 12px 14px; }
      .panel[hidden] { display: none; }
      h2 { font-size: 14px; margin: 0 0 6px; }
      h3 { font-size: 12px; margin: 12px 0 4px; color: #444; text-transform: uppercase; letter-spacing: .04em; }
      .verdict { padding: 6px 8px; border-radius: 6px; color: #fff; font-weight: 600; }
      .row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
      button { font: inherit; padding: 4px 10px; border-radius: 6px; border: 1px solid #ccc; background: #f7f7f7; cursor: pointer; }
      button:hover { background: #eee; }
      table { border-collapse: collapse; width: 100%; }
      td, th { text-align: left; vertical-align: top; padding: 2px 6px 2px 0; border-bottom: 1px solid #f0f0f0; }
      th { color: #555; font-weight: 600; }
      .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-all; }
      .w { color: #7c3aed; } .p { color: #2563eb; }
      .muted { color: #777; }
      textarea { width: 100%; height: 120px; font: 11px ui-monospace, monospace; }
    `;

    function el(tag, props, ...kids) {
      const e = document.createElement(tag);
      if (props) for (const [k, v] of Object.entries(props)) {
        if (k === 'style') e.style.cssText = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e[k] = v;
      }
      for (const kid of kids) if (kid != null) e.append(kid);
      return e;
    }

    function mount() {
      if (host || !document.documentElement) return;
      host = document.createElement('wamp-diagnostics');
      shadow = host.attachShadow({ mode: 'closed' });
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        shadow.adoptedStyleSheets = [sheet];
      } catch (_) { /* unstyled but usable */ }
      const dot = el('span', { className: 'dot' });
      const tag = el('span', { className: 'tag' });
      const pillText = el('span', { textContent: 'diagnostics' });
      const pill = el('div', { className: 'pill', title: 'Profile isolation diagnostics (spike)', onclick: () => { open = !open; render(); if (open && !inventory) takeInventory(); } }, dot, tag, pillText);
      const panel = el('div', { className: 'panel', hidden: true });
      shadow.append(pill, panel);
      document.documentElement.appendChild(host);
      els = { dot, tag, panel };
      render();
    }

    function render() {
      scheduled = false;
      if (!els) return;
      const v = verdict();
      const color = (profileInfo && profileInfo.color) || colorFor(profile);
      els.dot.style.background = TONE[v.tone];
      els.tag.style.background = color;
      els.tag.textContent = profile ? ((profileInfo && profileInfo.name) || profile) : 'Main';
      els.panel.hidden = !open;
      if (!open) return;

      const status = installStatus ? el('pre', { className: 'mono', textContent: nat.stringify(installStatus, null, 1) }) : el('p', { className: 'muted', textContent: 'not installed' });

      const inv = el('div');
      if (inventory) {
        const t = el('table', null, el('tr', null, el('th', { textContent: 'Owner' }), el('th', { textContent: 'IndexedDB' }), el('th', { textContent: 'localStorage keys' }), el('th', { textContent: 'Caches' }), el('th', { textContent: 'Held locks' })));
        for (const [owner, s] of Object.entries(inventory.owners)) {
          t.append(el('tr', null,
            el('td', { textContent: owner === (profile || 'main') ? owner + ' (this tab)' : owner }),
            el('td', { className: 'mono', textContent: s.databases.length + ': ' + s.databases.join(', ') }),
            el('td', { textContent: String(s.localStorageKeys) }),
            el('td', { className: 'mono', textContent: s.caches.length ? s.caches.join(', ') : '0' }),
            el('td', { textContent: String(s.heldLocks) })));
        }
        inv.append(t);
      } else {
        inv.append(el('p', { className: 'muted', textContent: 'Press "Check storage".' }));
      }

      const log = el('table', null, el('tr', null, el('th', { textContent: 'ms' }), el('th', { textContent: 'where' }), el('th', { textContent: 'event' }), el('th', { textContent: 'detail' }), el('th', { textContent: '#' })));
      for (const e of entries.slice(-400)) {
        log.append(el('tr', null,
          el('td', { textContent: String(e.t) }),
          el('td', { className: e.ctx === 'worker' ? 'w' : 'p', textContent: e.ctx }),
          el('td', { textContent: e.kind }),
          el('td', { className: 'mono', textContent: e.detail }),
          el('td', { textContent: String(e.n) })));
      }

      const out = el('textarea', { readOnly: true, hidden: reportText === null, value: reportText || '' });
      els.panel.replaceChildren(
        el('h2', { textContent: profile ? 'Profile "' + ((profileInfo && profileInfo.name) || profile) + '" (id: ' + profile + ')' : 'Main profile' }),
        el('div', { className: 'verdict', style: 'background:' + TONE[v.tone], textContent: v.text }),
        el('div', { className: 'row' },
          el('button', { textContent: 'Check storage', onclick: () => takeInventory() }),
          el('button', { textContent: 'Copy report', onclick: () => copyReport(out) }),
          el('button', { textContent: 'Close', onclick: () => { open = false; render(); } })),
        out,
        el('h3', { textContent: 'Storage on this computer, by profile' }), inv,
        el('h3', { textContent: 'Isolation installed in this tab' }), status,
        el('h3', { textContent: 'What WhatsApp used (first time each, with count)' }), log);
    }

    async function copyReport(out) {
      await takeInventory();
      const text = nat.stringify(buildReport(), null, 2);
      try {
        await navigator.clipboard.writeText(text);
        reportText = null;
        out.hidden = true;
        alert('Report copied. Paste it into the chat with Claude.');
      } catch (_) {
        reportText = text;
        out.hidden = false;
        out.value = text;
        out.select();
      }
    }

    if (document.documentElement) mount();
    else document.addEventListener('readystatechange', mount);
    document.addEventListener('DOMContentLoaded', mount, { once: true });
    setInterval(() => { if (els) render(); }, 2000); // let time-based verdicts move on

    return {
      update() {
        if (!els || scheduled) return;
        scheduled = true;
        setTimeout(render, 250);
      },
    };
  })();
})();
