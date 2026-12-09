/*
 * MAIN-world bootstrap. Runs at document_start in every web.whatsapp.com frame,
 * before any WhatsApp script.
 *
 *  1. Works out which profile this tab belongs to: `#wamp=<id>` in the URL (set by
 *     the extension), remembered in sessionStorage so reloads keep it. No marker
 *     means the Main profile (WhatsApp's own storage).
 *  2. Installs the isolation layer. In a profile tab any failure stops the page
 *     before WhatsApp can start on shared storage (fail closed).
 *  3. Routes WhatsApp's worker scripts through our prelude.
 *  4. Keeps a diagnostics log and a health verdict for the in-page badge.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { installFrameGuard } from '../isolation/frames';
import { installWindow, type WindowStatus } from '../isolation/install';
import { isValidProfileId, makeNamer, ownerOf, shortName } from '../isolation/naming';
import { rewriteInit } from '../isolation/rewrite-init';
import type { WorkerInfo } from '../isolation/workers';
import { ACTION_KEY, DIAG_CHANNEL, EXTENSION_BASE_RE, MAIN_ID, MARKER_KEY, META_PREFIX, OPFS_DIR, PROFILE_KEY, ROOT } from '../shared/constants';
import {
  PageEvent,
  type DiagEvent,
  type DiagReport,
  type Inventory,
  type ProfileInfo,
  type Verdict,
  type WipeResult,
} from '../shared/page-events';
import { haltPage } from './halt';
import { HALT_EN, HALT_KEYS, type HaltKey, type HaltLine, type HaltStrings } from '../shared/halt-text';


declare const __APP_VERSION__: string;

const INSTALLED = '__profiledeckIsolation';

export function runMainWorld(G: Window & typeof globalThis): void {
  // Runs once per window: our content script and the frame guard may both reach it.
  if (Object.prototype.hasOwnProperty.call(G, INSTALLED)) return;
  Object.defineProperty(G, INSTALLED, { value: true, enumerable: false, configurable: false, writable: false });
  const isTop = G === G.top;

  // ---------------------------------------------------------------------------
  // Natives captured before anything is patched
  // ---------------------------------------------------------------------------
  const nat = {
    idb: G.indexedDB,
    databases: G.IDBFactory?.prototype.databases as IDBFactory['databases'] | undefined,
    deleteDatabase: G.IDBFactory?.prototype.deleteDatabase as IDBFactory['deleteDatabase'],
    sGet: G.Storage.prototype.getItem,
    sSet: G.Storage.prototype.setItem,
    sRemove: G.Storage.prototype.removeItem,
    sKey: G.Storage.prototype.key,
    sLength: Object.getOwnPropertyDescriptor(G.Storage.prototype, 'length')!.get as (this: Storage) => number,
    caches: G.caches as CacheStorage | undefined,
    cacheKeys: G.CacheStorage?.prototype.keys as CacheStorage['keys'] | undefined,
    cacheDelete: G.CacheStorage?.prototype.delete as CacheStorage['delete'] | undefined,
    locks: G.navigator.locks as LockManager | undefined,
    lockQuery: G.LockManager?.prototype.query as LockManager['query'] | undefined,
    storage: G.navigator.storage as StorageManager | undefined,
    opfsRoot: G.StorageManager?.prototype.getDirectory as StorageManager['getDirectory'] | undefined,
    dirKeys: (G as any).FileSystemDirectoryHandle?.prototype.keys as ((this: FileSystemDirectoryHandle) => AsyncIterable<string>) | undefined,
    dirRemove: (G as any).FileSystemDirectoryHandle?.prototype.removeEntry as FileSystemDirectoryHandle['removeEntry'] | undefined,
    BC: G.BroadcastChannel,
    stringify: JSON.stringify,
    parse: JSON.parse,
    CustomEvent: G.CustomEvent,
    dispatch: G.EventTarget.prototype.dispatchEvent,
    now: () => G.performance.now(),
  };
  let realLS: Storage | null = null;
  let realSS: Storage | null = null;
  try {
    realLS = G.localStorage;
  } catch {
    /* storage disabled */
  }
  try {
    realSS = G.sessionStorage;
  } catch {
    /* storage disabled */
  }
  const doc = G.document;
  const send = (type: string, detail: unknown) => {
    nat.dispatch.call(doc, new nat.CustomEvent(type, { detail: typeof detail === 'string' ? detail : nat.stringify(detail) }));
  };

  // ---------------------------------------------------------------------------
  // 1. Which profile is this tab?
  // ---------------------------------------------------------------------------
  let profile: string | null = null;
  let action: string | null = null;
  let markerError: HaltLine | null = null;

  if (isTop && G.location.hash.startsWith(`#${MARKER_KEY}=`)) {
    const params = new URLSearchParams(G.location.hash.slice(1));
    const requested = params.get(MARKER_KEY);
    action = params.get(ACTION_KEY);
    if (requested === MAIN_ID) {
      if (realSS) nat.sRemove.call(realSS, PROFILE_KEY);
    } else if (isValidProfileId(requested)) {
      profile = requested;
      if (realSS) nat.sSet.call(realSS, PROFILE_KEY, requested);
    } else {
      markerError = ['haltInvalidAddress', String(requested).slice(0, 40)];
    }
    G.history.replaceState(G.history.state, '', G.location.pathname + G.location.search);
  }
  if (!profile && !markerError && realSS) {
    const stored = nat.sGet.call(realSS, PROFILE_KEY);
    if (stored !== null) {
      if (isValidProfileId(stored)) profile = stored;
      else markerError = ['haltInvalidStored'];
    }
  }

  // ---------------------------------------------------------------------------
  // Halt pages (shown instead of WhatsApp), in the browser's language once the
  // bridge has sent the translations
  // ---------------------------------------------------------------------------
  const haltText: Record<string, string> = { ...HALT_EN };
  let haltLang = 'en';
  let haltRender: (() => void) | null = null;
  const ht = ([key, value]: HaltLine) => {
    const text = haltText[key] ?? HALT_EN[key];
    return value === undefined ? text : text.replace('{0}', value);
  };
  doc.addEventListener(PageEvent.strings, (e) => {
    try {
      const v = nat.parse((e as CustomEvent).detail) as HaltStrings;
      if (!v || typeof v !== 'object' || !v.strings) return;
      for (const k of HALT_KEYS) {
        const text = v.strings[k];
        if (typeof text === 'string' && text) haltText[k] = text.slice(0, 400);
      }
      if (typeof v.lang === 'string' && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(v.lang)) haltLang = v.lang.replace('_', '-');
      haltRender?.();
    } catch {
      /* keep English */
    }
  });
  function halt(title: HaltKey, lines: () => HaltLine[]) {
    haltRender = haltPage(G, () => ({ title: ht([title]), lines: lines().map(ht), footer: ht(['haltFooter']), lang: haltLang }));
    send(PageEvent.needStrings, '');
  }

  // ---------------------------------------------------------------------------
  // Messages from the isolated-world bridge
  // ---------------------------------------------------------------------------
  let extBase: string | null = null;
  let info: ProfileInfo | null = null;
  doc.addEventListener(PageEvent.ext, (e) => {
    const d = (e as CustomEvent).detail;
    if (typeof d === 'string' && EXTENSION_BASE_RE.test(d)) extBase = d;
  });
  doc.addEventListener(PageEvent.info, (e) => {
    try {
      const v = nat.parse((e as CustomEvent).detail) as ProfileInfo;
      if (v && typeof v.name === 'string') info = v;
    } catch {
      /* ignore */
    }
  });
  const getExtBase = () => {
    if (!extBase) send(PageEvent.needExt, '');
    return extBase;
  };

  // ---------------------------------------------------------------------------
  // Diagnostics log: first occurrence of every (context, kind, detail) + counts
  // ---------------------------------------------------------------------------
  const t0 = nat.now();
  const entries: DiagEvent[] = [];
  const byKey = new Map<string, DiagEvent>();
  const firstSeen = new Map<string, number>(); // "ctx|kind" -> ms
  const lastSeen = new Map<string, number>(); // "ctx|kind" -> ms
  let fatal: string | null = null;
  let installStatus: WindowStatus | null = null;
  let lastVerdict = '';

  // Never keep anything that could be a phone number or account id.
  const scrub = (s: unknown) => String(s).replace(/\d{7,}/g, '#').slice(0, 300);
  function record(ctx: 'page' | 'worker', kind: string, detail?: string) {
    const d = detail == null ? '' : scrub(detail);
    const key = `${ctx}|${kind}|${d}`;
    const t = Math.round(nat.now() - t0);
    lastSeen.set(`${ctx}|${kind}`, t);
    const hit = byKey.get(key);
    if (hit) {
      hit.n++;
      publishStatus();
      return;
    }
    const entry: DiagEvent = { t, ctx, kind, detail: d, n: 1 };
    byKey.set(key, entry);
    if (!firstSeen.has(`${ctx}|${kind}`)) firstSeen.set(`${ctx}|${kind}`, t);
    if (entries.length < 3000) entries.push(entry);
    publishStatus();
  }
  const report = (kind: string, detail?: string) => record('page', kind, detail);
  const seen = (ctx: string, kind: string) => firstSeen.has(`${ctx}|${kind}`);

  function verdict(): Verdict {
    if (!profile) return { tone: 'muted', code: 'main' };
    if (fatal) return { tone: 'bad', code: 'fatal', detail: fatal };
    if (seen('page', 'install.failed')) return { tone: 'bad', code: 'install-failed' };
    // Another tab of this profile took over WhatsApp (until this one takes it back).
    const elsewhereAt = lastSeen.get('page|worker.elsewhere');
    if (elsewhereAt !== undefined && elsewhereAt >= (lastSeen.get('page|worker.init.complete') ?? -1)) {
      return { tone: 'muted', code: 'elsewhere' };
    }
    if (seen('page', 'worker.init.error')) return { tone: 'bad', code: 'worker-failed' };
    if (seen('page', 'worker.error') && !seen('worker', 'worker.prelude.loaded')) return { tone: 'bad', code: 'worker-failed' };
    if (seen('page', 'worker.helper.error') || seen('page', 'worker.helper.init.error')) return { tone: 'bad', code: 'helper-failed' };
    const loaded = seen('worker', 'worker.prelude.loaded');
    const completeAt = firstSeen.get('page|worker.init.complete');
    if (completeAt !== undefined && loaded) return { tone: 'good', code: 'ok' };
    if (completeAt !== undefined && !loaded && nat.now() - t0 - completeAt > 3000) return { tone: 'bad', code: 'worker-unisolated' };
    if (seen('page', 'worker.hooked')) return { tone: 'wait', code: 'starting' };
    return { tone: 'wait', code: 'waiting' };
  }

  let statusQueued = false;
  function publishStatus() {
    if (!isTop || statusQueued) return;
    statusQueued = true;
    G.setTimeout(() => {
      statusQueued = false;
      const v = verdict();
      const s = nat.stringify(v);
      if (s === lastVerdict) return;
      lastVerdict = s;
      send(PageEvent.status, s);
    }, 100);
  }

  // 'run' = WhatsApp runs here; 'halt' = stopped with an error page; 'wipe' = deleting data.
  let mode: 'run' | 'halt' | 'wipe' = 'run';
  function announce() {
    send(PageEvent.profile, { profile, frame: isTop ? 'top' : 'sub', mode });
    if (lastVerdict) send(PageEvent.status, lastVerdict);
  }
  doc.addEventListener(PageEvent.hello, announce);

  // ---------------------------------------------------------------------------
  // Fail-closed exits
  // ---------------------------------------------------------------------------
  if (markerError) {
    mode = 'halt';
    const why = markerError;
    halt('haltProfileErrorTitle', () => [why, ['haltReopen']]);
    announce();
    return;
  }

  // ---------------------------------------------------------------------------
  // Wipe: delete one profile's data before WhatsApp starts
  // ---------------------------------------------------------------------------
  if (action === 'wipe' && profile && isTop) {
    mode = 'wipe';
    let lines: HaltLine[] = [['haltWipeChecking']];
    halt('haltWipeTitle', () => lines);
    const id = profile;
    const show = (...next: HaltLine[]) => {
      lines = next;
      haltRender?.();
    };
    const startWipe = () => {
      show(['haltWipeDeleting']);
      wipeProfile(id).then(
        (r) => {
          show(r.blocked.length ? ['haltWipeBlocked'] : ['haltWipeDone']);
          send(PageEvent.wipeDone, r);
        },
        (err: unknown) => {
          const r: WipeResult = { profile: id, deleted: [], blocked: [], localStorageKeys: 0, caches: 0, error: String((err as Error)?.message ?? err) };
          show(['haltWipeFailed', r.error]);
          send(PageEvent.wipeDone, r);
        },
      );
    };
    // Only a wipe the extension itself started may delete anything; a crafted link
    // to this address must not. The bridge asks the background and answers.
    let decided = false;
    const decide = (go: boolean) => {
      if (decided) return;
      decided = true;
      if (go) startWipe();
      else show(['haltWipeDenied'], ['haltWipeDeniedHow']);
    };
    doc.addEventListener(PageEvent.wipeGo, (e) => decide((e as CustomEvent).detail === 'go'));
    G.setTimeout(() => decide(false), 10000);
    announce();
    return;
  }

  async function wipeProfile(id: string): Promise<WipeResult> {
    const prefix = `${ROOT}${id}:`;
    const out: WipeResult = { profile: id, deleted: [], blocked: [], localStorageKeys: 0, caches: 0 };
    if (nat.databases) {
      for (const { name } of await nat.databases.call(nat.idb)) {
        if (!name || !name.startsWith(prefix)) continue;
        await new Promise<void>((resolve) => {
          const req = nat.deleteDatabase.call(nat.idb, name);
          let timer: number | undefined;
          req.onsuccess = () => {
            G.clearTimeout(timer);
            out.deleted.push(name.slice(prefix.length));
            resolve();
          };
          req.onerror = () => {
            G.clearTimeout(timer);
            out.blocked.push(name.slice(prefix.length));
            resolve();
          };
          req.onblocked = () => {
            timer = G.setTimeout(() => {
              out.blocked.push(name.slice(prefix.length));
              resolve();
            }, 4000);
          };
        });
      }
    }
    for (const area of [realLS, realSS]) {
      if (!area) continue;
      const doomed: string[] = [];
      for (let i = 0; i < nat.sLength.call(area); i++) {
        const k = nat.sKey.call(area, i);
        if (k && k.startsWith(prefix)) doomed.push(k);
      }
      for (const k of doomed) nat.sRemove.call(area, k);
      out.localStorageKeys += doomed.length;
    }
    if (nat.caches && nat.cacheKeys && nat.cacheDelete) {
      for (const n of await nat.cacheKeys.call(nat.caches)) {
        if (n.startsWith(prefix)) {
          await nat.cacheDelete.call(nat.caches, n);
          out.caches++;
        }
      }
    }
    // The profile's private file folder (see isolation/opfs.ts), if it ever made one.
    try {
      if (nat.storage && nat.opfsRoot && nat.dirRemove) {
        const root = await nat.opfsRoot.call(nat.storage);
        await nat.dirRemove.call(root, prefix + OPFS_DIR, { recursive: true });
        out.deleted.push(OPFS_DIR);
      }
    } catch (e) {
      if ((e as DOMException)?.name !== 'NotFoundError' && (e as DOMException)?.name !== 'TypeError') out.blocked.push(OPFS_DIR);
    }
    // The saved name/colour/emoji, last: if anything above failed, the profile can still be restored by name.
    if (realLS && out.blocked.length === 0) nat.sRemove.call(realLS, META_PREFIX + id);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Worker hooks (profiles only)
  // ---------------------------------------------------------------------------
  const workerHooks = profile
    ? {
        rewriteInit(message: any, w: WorkerInfo) {
          const base = getExtBase();
          if (!base) throw new Error('extension address unavailable (bridge did not answer)');
          const r = rewriteInit(message, w, base, profile!);
          report('worker.inject', r.detail);
          return r.message;
        },
        onFatal(reason: string) {
          fatal = `A WhatsApp background worker could not be isolated: ${reason}`;
          publishStatus();
        },
      }
    : null;

  // Worker-side reports arrive on a raw BroadcastChannel, created with the native
  // constructor before it is wrapped.
  if (profile && nat.BC) {
    try {
      const ch = new nat.BC(DIAG_CHANNEL + profile);
      ch.onmessage = (e: MessageEvent) => {
        const d = e.data;
        if (d && typeof d.kind === 'string') record('worker', d.kind, d.detail);
      };
    } catch {
      /* diagnostics are optional */
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Install isolation
  // ---------------------------------------------------------------------------
  try {
    installStatus = installWindow(G, makeNamer(profile), report, {
      workerHooks,
      notificationLabel: () => info?.notificationLabel ?? null,
    });
    report('install.ok', profile ? `profile ${profile}` : 'main (protective)');
    report('frames', installFrameGuard(G, (child: Window & typeof globalThis) => runMainWorld(child)));
  } catch (err) {
    report('install.failed', String((err as Error)?.message ?? err));
    if (profile) {
      mode = 'halt';
      halt('haltStoppedTitle', () => [['haltStoppedText'], ['haltStoppedReload']]);
      announce();
      return;
    }
    // Main tab: WhatsApp still runs normally, only the protection is missing.
  }

  try {
    const c = G.navigator.serviceWorker?.controller;
    report('sw.controller', c ? c.scriptURL.split('?')[0] : 'none');
  } catch {
    /* ignore */
  }

  // ---------------------------------------------------------------------------
  // Diagnostics report (top frame only)
  // ---------------------------------------------------------------------------
  let inventory: Inventory | null = null;
  async function takeInventory(): Promise<Inventory> {
    const owners: Inventory['owners'] = {};
    const slot = (o: string) => (owners[o] ??= { databases: [], localStorageKeys: 0, caches: [], files: [], heldLocks: 0 });
    try {
      if (nat.databases) {
        for (const { name, version } of await nat.databases.call(nat.idb)) {
          if (name) slot(ownerOf(name)).databases.push(`${shortName(name)} v${version}`);
        }
      }
    } catch (e) {
      report('inventory.idb.failed', String((e as Error)?.message));
    }
    try {
      if (realLS) {
        for (let i = 0; i < nat.sLength.call(realLS); i++) {
          const k = nat.sKey.call(realLS, i);
          if (k) slot(ownerOf(k)).localStorageKeys++;
        }
      }
    } catch (e) {
      report('inventory.ls.failed', String((e as Error)?.message));
    }
    try {
      if (nat.caches && nat.cacheKeys) for (const n of await nat.cacheKeys.call(nat.caches)) slot(ownerOf(n)).caches.push(shortName(n));
    } catch (e) {
      report('inventory.caches.failed', String((e as Error)?.message));
    }
    try {
      if (nat.storage && nat.opfsRoot && nat.dirKeys) {
        for await (const n of nat.dirKeys.call(await nat.opfsRoot.call(nat.storage))) slot(ownerOf(n)).files.push(shortName(n));
      }
    } catch (e) {
      report('inventory.files.failed', String((e as Error)?.message));
    }
    try {
      if (nat.locks && nat.lockQuery) {
        const q = await nat.lockQuery.call(nat.locks);
        for (const l of q.held ?? []) if (l.name) slot(ownerOf(l.name)).heldLocks++;
      }
    } catch (e) {
      report('inventory.locks.failed', String((e as Error)?.message));
    }
    inventory = { takenAtMs: Math.round(nat.now() - t0), owners };
    return inventory;
  }

  if (isTop) {
    doc.addEventListener(PageEvent.diagRequest, () => {
      void takeInventory().then(() => {
        const r: DiagReport = {
          kind: 'profiledeck-diagnostics',
          version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
          generatedAt: new Date().toISOString(),
          userAgent: G.navigator.userAgent,
          page: G.location.origin + G.location.pathname,
          profile: profile ?? MAIN_ID,
          verdict: verdict(),
          install: installStatus,
          inventory,
          events: entries,
        };
        send(PageEvent.diag, r);
      });
    });
    // Time-based verdicts (e.g. "worker started without isolation") need a tick.
    if (profile) {
      const timer = G.setInterval(() => {
        publishStatus();
        if (verdict().tone === 'good' && nat.now() - t0 > 60000) G.clearInterval(timer);
      }, 2000);
    }
  }
  announce();
  publishStatus();
}
