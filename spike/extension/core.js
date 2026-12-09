/*
 * core.js: profile isolation engine (Phase 0 spike).
 *
 * Loaded in two kinds of places:
 *   1. The WhatsApp page (MAIN-world content script, before page/isolation.js)
 *   2. WhatsApp's backend worker (through worker/prelude-*.js)
 *
 * It renames every storage name a context uses, so each profile gets its own copy:
 *   profile "work":  indexedDB.open("wawc")  ->  opens "wamp:work:wawc"
 * The "Main" profile (a plain web.whatsapp.com tab) keeps the real names, but every
 * "wamp:*" name is hidden from it and protected from deletion, so logging out of
 * Main can never wipe another profile.
 *
 * Written as a plain script that only touches `globalThis`, so the same file works
 * as a classic script, through importScripts(), and through a module import.
 */
(function (G) {
  'use strict';

  if (Object.prototype.hasOwnProperty.call(G, '__wampCore')) return;

  const ROOT = 'wamp:';
  const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const DIAG_CHANNEL = ROOT + '__diag__:';

  // ---------------------------------------------------------------------------
  // Helpers: patch built-ins so they still look native to page code
  // ---------------------------------------------------------------------------

  const nativeOf = new WeakMap(); // fake function -> the native it replaced
  const fnToString = Function.prototype.toString;
  let toStringMasked = false;

  function maskToString() {
    if (toStringMasked) return;
    toStringMasked = true;
    const fake = {
      toString() {
        const real = nativeOf.get(this);
        return fnToString.call(real !== undefined ? real : this);
      },
    }.toString;
    nativeOf.set(fake, fnToString);
    Object.defineProperty(Function.prototype, 'toString', {
      value: fake,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  function disguise(fake, real) {
    try { Object.defineProperty(fake, 'name', { value: real.name, configurable: true }); } catch (_) { /* ignore */ }
    try { Object.defineProperty(fake, 'length', { value: real.length, configurable: true }); } catch (_) { /* ignore */ }
    nativeOf.set(fake, real);
    return fake;
  }

  function findDescriptor(obj, key) {
    for (let o = obj; o; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, key);
      if (d) return d;
    }
    return undefined;
  }

  function patchMethod(proto, key, make) {
    const d = Object.getOwnPropertyDescriptor(proto, key);
    if (!d || typeof d.value !== 'function') throw new Error('cannot patch method ' + key);
    const fake = disguise(make(d.value), d.value);
    Object.defineProperty(proto, key, {
      value: fake,
      writable: d.writable,
      enumerable: d.enumerable,
      configurable: d.configurable,
    });
    return d.value;
  }

  function patchGetter(proto, key, make) {
    const d = Object.getOwnPropertyDescriptor(proto, key);
    if (!d || typeof d.get !== 'function') throw new Error('cannot patch getter ' + key);
    const fake = disguise(make(d.get), d.get);
    Object.defineProperty(proto, key, {
      get: fake,
      set: d.set,
      enumerable: d.enumerable,
      configurable: d.configurable,
    });
    return d.get;
  }

  // Getter functions built from object literals are not constructible, like native ones.
  function getterOf(obj, key) {
    return Object.getOwnPropertyDescriptor(obj, key).get;
  }

  // Replace a global constructor while keeping `instanceof`, subclassing and the
  // native "must use new" error.
  function wrapConstructor(scope, key, mapArgs, onCreate) {
    const Orig = scope[key];
    const d = Object.getOwnPropertyDescriptor(scope, key);
    if (typeof Orig !== 'function' || !d) throw new Error('cannot wrap constructor ' + key);
    const Fake = function (...args) {
      if (new.target === undefined) return Orig(...args); // throws the native TypeError
      const mapped = mapArgs(args);
      const obj = Reflect.construct(Orig, mapped, new.target === Fake ? Orig : new.target);
      if (onCreate) onCreate(obj, args, mapped);
      return obj;
    };
    disguise(Fake, Orig);
    Fake.prototype = Orig.prototype;
    Object.setPrototypeOf(Fake, Object.getPrototypeOf(Orig));
    Object.defineProperty(Orig.prototype, 'constructor', {
      value: Fake,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(scope, key, {
      value: Fake,
      writable: d.writable,
      enumerable: d.enumerable,
      configurable: d.configurable,
    });
    return Orig;
  }

  // ---------------------------------------------------------------------------
  // Naming
  // ---------------------------------------------------------------------------

  function isValidProfileId(id) {
    return typeof id === 'string' && ID_RE.test(id);
  }

  function makeNamer(profileId) {
    if (profileId == null) {
      return Object.freeze({
        mode: 'main',
        profileId: null,
        prefix: '',
        toInner: (n) => n,
        toOuter: (n) => (n.startsWith(ROOT) ? null : n),
        // A name the page passed in that points at another profile's data.
        isForeign: (n) => n.startsWith(ROOT),
      });
    }
    if (!isValidProfileId(profileId)) throw new Error('invalid profile id');
    const prefix = ROOT + profileId + ':';
    return Object.freeze({
      mode: 'profile',
      profileId,
      prefix,
      toInner: (n) => prefix + n,
      toOuter: (n) => (n.startsWith(prefix) ? n.slice(prefix.length) : null),
      isForeign: () => false, // every page-supplied name gets our prefix
    });
  }

  function ownerOf(innerName) {
    if (!innerName.startsWith(ROOT)) return 'main';
    const rest = innerName.slice(ROOT.length);
    const i = rest.indexOf(':');
    return i === -1 ? '(reserved)' : rest.slice(0, i);
  }

  // ---------------------------------------------------------------------------
  // IndexedDB
  // ---------------------------------------------------------------------------

  function installIndexedDB(scope, N, report) {
    if (!scope.IDBFactory) return 'absent';
    const F = scope.IDBFactory.prototype;

    patchMethod(F, 'open', (orig) => ({
      open(name, ...rest) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        report('idb.open', n);
        return orig.call(this, N.toInner(n), ...rest);
      },
    }).open);

    patchMethod(F, 'deleteDatabase', (orig) => ({
      deleteDatabase(name) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        if (N.isForeign(n)) {
          report('idb.delete.blocked', n);
          return orig.call(this, ROOT + '__noop__'); // a harmless delete of nothing
        }
        report('idb.delete', n);
        return orig.call(this, N.toInner(n));
      },
    }).deleteDatabase);

    if (typeof F.databases === 'function') {
      patchMethod(F, 'databases', (orig) => ({
        databases() {
          return orig.call(this).then((list) => {
            const out = [];
            for (const info of list) {
              const o = N.toOuter(info.name);
              if (o !== null) out.push({ name: o, version: info.version });
            }
            return out;
          });
        },
      }).databases);
    }

    patchGetter(scope.IDBDatabase.prototype, 'name', (orig) => getterOf({
      get name() {
        const v = orig.call(this);
        const o = N.toOuter(v);
        return o === null ? v : o;
      },
    }, 'name'));

    return 'patched';
  }

  // ---------------------------------------------------------------------------
  // Web Locks
  // ---------------------------------------------------------------------------

  function installLocks(scope, N, report) {
    if (!scope.LockManager) return 'absent';
    const LM = scope.LockManager.prototype;

    patchMethod(LM, 'request', (orig) => ({
      request(name, ...rest) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        report('lock.request', n);
        return orig.call(this, N.toInner(n), ...rest);
      },
    }).request);

    patchMethod(LM, 'query', (orig) => ({
      query() {
        return orig.call(this).then((snap) => {
          const map = (arr) => {
            const out = [];
            for (const l of arr || []) {
              const o = N.toOuter(l.name);
              if (o !== null) out.push(Object.assign({}, l, { name: o }));
            }
            return out;
          };
          return { held: map(snap.held), pending: map(snap.pending) };
        });
      },
    }).query);

    if (scope.Lock) {
      patchGetter(scope.Lock.prototype, 'name', (orig) => getterOf({
        get name() {
          const v = orig.call(this);
          const o = N.toOuter(v);
          return o === null ? v : o;
        },
      }, 'name'));
    }
    return 'patched';
  }

  // ---------------------------------------------------------------------------
  // BroadcastChannel (profiles only: Main keeps real names, profiles get prefixes)
  // ---------------------------------------------------------------------------

  function installBroadcastChannel(scope, N, report) {
    if (!scope.BroadcastChannel) return 'absent';
    if (N.mode !== 'profile') return 'not needed';
    const Orig = scope.BroadcastChannel;
    patchGetter(Orig.prototype, 'name', (orig) => getterOf({
      get name() {
        const v = orig.call(this);
        const o = N.toOuter(v);
        return o === null ? v : o;
      },
    }, 'name'));
    wrapConstructor(scope, 'BroadcastChannel', (args) => {
      if (args.length === 0) return args;
      const n = String(args[0]);
      report('bc.new', n);
      return [N.toInner(n), ...args.slice(1)];
    });
    return 'patched';
  }

  // ---------------------------------------------------------------------------
  // Cache Storage
  // ---------------------------------------------------------------------------

  function installCaches(scope, N, report) {
    if (!scope.CacheStorage) return 'absent';
    const CS = scope.CacheStorage.prototype;
    const origOpen = CS.open;
    const origKeys = CS.keys;

    patchMethod(CS, 'open', (orig) => ({
      open(name) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        report('cache.open', n);
        return orig.call(this, N.toInner(n));
      },
    }).open);

    patchMethod(CS, 'has', (orig) => ({
      has(name) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        if (N.isForeign(n)) return Promise.resolve(false);
        return orig.call(this, N.toInner(n));
      },
    }).has);

    patchMethod(CS, 'delete', (orig) => ({
      delete(name) {
        if (arguments.length === 0) return orig.call(this);
        const n = String(name);
        if (N.isForeign(n)) {
          report('cache.delete.blocked', n);
          return Promise.resolve(false);
        }
        report('cache.delete', n);
        return orig.call(this, N.toInner(n));
      },
    }).delete);

    patchMethod(CS, 'keys', (orig) => ({
      keys() {
        return orig.call(this).then((names) => {
          const out = [];
          for (const n of names) {
            const o = N.toOuter(n);
            if (o !== null) out.push(o);
          }
          return out;
        });
      },
    }).keys);

    patchMethod(CS, 'match', (orig) => ({
      match(request, options) {
        if (arguments.length === 0) return orig.call(this);
        if (options && options.cacheName !== undefined) {
          const n = String(options.cacheName);
          if (N.isForeign(n)) return Promise.resolve(undefined);
          return orig.call(this, request, Object.assign({}, options, { cacheName: N.toInner(n) }));
        }
        // No cache named: search only this profile's caches, in creation order.
        const self = this;
        return origKeys.call(self).then(async (names) => {
          for (const inner of names) {
            if (N.toOuter(inner) === null) continue;
            const cache = await origOpen.call(self, inner);
            const res = await cache.match(request, options);
            if (res !== undefined) return res;
          }
          return undefined;
        });
      },
    }).match);

    return 'patched';
  }

  // ---------------------------------------------------------------------------
  // localStorage / sessionStorage (window only)
  // ---------------------------------------------------------------------------

  function installWebStorage(scope, N, report) {
    if (!scope.Storage) return 'absent';
    const SP = scope.Storage.prototype;
    const native = {
      getItem: SP.getItem,
      setItem: SP.setItem,
      removeItem: SP.removeItem,
      clear: SP.clear,
      key: SP.key,
      length: Object.getOwnPropertyDescriptor(SP, 'length').get,
    };
    const apiOf = new WeakMap(); // proxy -> namespaced API
    const proxyOf = new Map(); // real Storage -> proxy

    function makeApi(real) {
      const keys = () => {
        const out = [];
        const n = native.length.call(real);
        for (let i = 0; i < n; i++) {
          const k = native.key.call(real, i);
          if (k === null) continue;
          const o = N.toOuter(k);
          if (o !== null) out.push(o);
        }
        return out;
      };
      const read = (k) => (N.isForeign(k) ? null : native.getItem.call(real, N.toInner(k)));
      const write = (k, v) => {
        if (N.isForeign(k)) return;
        native.setItem.call(real, N.toInner(k), v);
      };
      const remove = (k) => {
        if (N.isForeign(k)) return;
        native.removeItem.call(real, N.toInner(k));
      };
      return {
        keys,
        read,
        write,
        remove,
        getItem: (a) => (a.length === 0 ? native.getItem.call(real) : read(String(a[0]))),
        setItem: (a) => (a.length < 2 ? native.setItem.apply(real, a) : write(String(a[0]), String(a[1]))),
        removeItem: (a) => (a.length === 0 ? native.removeItem.call(real) : remove(String(a[0]))),
        clear: () => {
          const own = keys();
          report('storage.clear', own.length + ' keys');
          for (const k of own) native.removeItem.call(real, N.toInner(k));
        },
        key: (a) => {
          if (a.length === 0) return native.key.call(real);
          const all = keys();
          const i = Number(a[0]) >>> 0;
          return i < all.length ? all[i] : null;
        },
        length: () => keys().length,
      };
    }

    // Storage.prototype methods route calls made on our proxies to the namespaced
    // API, and leave calls on real Storage objects untouched.
    for (const m of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
      patchMethod(SP, m, (orig) => ({
        [m](...a) {
          const api = apiOf.get(this);
          return api ? api[m](a) : orig.apply(this, a);
        },
      })[m]);
    }
    patchGetter(SP, 'length', (orig) => getterOf({
      get length() {
        const api = apiOf.get(this);
        return api ? api.length() : orig.call(this);
      },
    }, 'length'));

    function makeProxy(real) {
      const api = makeApi(real);
      const proxy = new Proxy(real, {
        get(t, p, r) {
          if (typeof p === 'symbol' || p in SP) return Reflect.get(t, p, r);
          const v = api.read(p);
          return v === null ? undefined : v;
        },
        set(t, p, v) {
          if (typeof p === 'symbol') return Reflect.set(t, p, v);
          api.write(p, String(v));
          return true;
        },
        has(t, p) {
          if (typeof p === 'symbol') return Reflect.has(t, p);
          return p in SP || api.read(p) !== null;
        },
        deleteProperty(t, p) {
          if (typeof p === 'symbol') return Reflect.deleteProperty(t, p);
          api.remove(p);
          return true;
        },
        ownKeys(t) {
          return api.keys().concat(Reflect.ownKeys(t).filter((k) => typeof k === 'symbol'));
        },
        getOwnPropertyDescriptor(t, p) {
          if (typeof p === 'symbol') return Reflect.getOwnPropertyDescriptor(t, p);
          const v = api.read(p);
          return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true };
        },
        defineProperty(t, p, desc) {
          if (typeof p === 'symbol') return Reflect.defineProperty(t, p, desc);
          if ('value' in desc) api.write(p, String(desc.value));
          return true;
        },
      });
      apiOf.set(proxy, api);
      proxyOf.set(real, proxy);
      return proxy;
    }

    const status = {};
    for (const key of ['localStorage', 'sessionStorage']) {
      const d = findDescriptor(scope, key);
      if (!d || typeof d.get !== 'function') { status[key] = 'absent'; continue; }
      let real;
      try { real = d.get.call(scope); } catch (e) { status[key] = 'unavailable'; continue; }
      if (!real) { status[key] = 'unavailable'; continue; }
      const proxy = makeProxy(real);
      const fakeGet = disguise(getterOf({ get [key]() { return proxy; } }, key), d.get);
      Object.defineProperty(scope, key, {
        get: fakeGet,
        set: d.set,
        enumerable: d.enumerable,
        configurable: true,
      });
      status[key] = 'patched';
    }

    // Storage events from other tabs: drop the ones for other profiles' keys and
    // show our own keys under their unprefixed names.
    if (scope.StorageEvent && typeof scope.addEventListener === 'function') {
      const SE = scope.StorageEvent.prototype;
      const keyGet = Object.getOwnPropertyDescriptor(SE, 'key').get;
      const areaGet = Object.getOwnPropertyDescriptor(SE, 'storageArea').get;
      scope.addEventListener('storage', (e) => {
        if (!proxyOf.has(areaGet.call(e))) return;
        const k = keyGet.call(e);
        if (k === null) {
          // A real clear() only happens outside our patches; profiles ignore it.
          if (N.mode === 'profile') e.stopImmediatePropagation();
          return;
        }
        if (N.toOuter(k) === null) e.stopImmediatePropagation();
      }, true);
      patchGetter(SE, 'key', (orig) => getterOf({
        get key() {
          const k = orig.call(this);
          if (k === null || !proxyOf.has(areaGet.call(this))) return k;
          const o = N.toOuter(k);
          return o === null ? k : o;
        },
      }, 'key'));
      patchGetter(SE, 'storageArea', (orig) => getterOf({
        get storageArea() {
          const a = orig.call(this);
          return proxyOf.get(a) || a;
        },
      }, 'storageArea'));
      status.storageEvents = 'patched';
    }
    return status;
  }

  // ---------------------------------------------------------------------------
  // Diagnostics: cookies and service worker (report only, nothing renamed)
  // ---------------------------------------------------------------------------

  function watchCookiesAndServiceWorker(scope, report) {
    const out = {};
    if (scope.Document) {
      const d = Object.getOwnPropertyDescriptor(scope.Document.prototype, 'cookie');
      if (d && d.set) {
        const setter = disguise(Object.getOwnPropertyDescriptor({
          set cookie(v) {
            report('cookie.set', String(v).split('=')[0].trim());
            d.set.call(this, v);
          },
        }, 'cookie').set, d.set);
        Object.defineProperty(scope.Document.prototype, 'cookie', {
          get: d.get,
          set: setter,
          enumerable: d.enumerable,
          configurable: d.configurable,
        });
        out.cookies = 'watched';
      }
    }
    if (scope.ServiceWorkerContainer) {
      patchMethod(scope.ServiceWorkerContainer.prototype, 'register', (orig) => ({
        register(url, ...rest) {
          report('sw.register', String(url).split('?')[0]);
          return orig.call(this, url, ...rest);
        },
      }).register);
      out.serviceWorker = 'watched';
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Workers (window side, profiles only)
  // ---------------------------------------------------------------------------

  // WhatsApp's worker loaders. v4 (backend worker) gets a "ww-hrp-init" message
  // listing scripts; v1 and the older one get "sr-init" with a single bundleUrl.
  const INIT_RE = /\/static_resources\/webworker(_v(\d+))?\/init_script\//;
  function loaderOf(url) {
    const m = INIT_RE.exec(url);
    if (!m) return null;
    return m[2] === '4' ? 'v4' : 'v1';
  }

  function safeString(v) {
    try { return String(v); } catch (_) { return ''; }
  }

  function installWorkerHooks(scope, N, report, hooks) {
    if (N.mode !== 'profile') return 'not needed';
    if (!hooks || typeof hooks.rewriteInit !== 'function') throw new Error('worker hooks missing');
    const tracked = new WeakMap(); // Worker -> info

    if (scope.Worker) {
      wrapConstructor(scope, 'Worker', (args) => {
        if (args.length === 0) return args;
        const url = safeString(args[0]);
        if (!loaderOf(url)) {
          // Not one of WhatsApp's loaders. Left alone and listed in the report so we
          // can see whether any other worker touches storage.
          if (!url.startsWith('blob:') && url !== 'blob://') report('worker.unhooked', url.split('?')[0]);
          return args;
        }
        const options = args[1];
        const o = {};
        for (const k of ['type', 'credentials', 'name']) {
          if (options && options[k] !== undefined) o[k] = options[k];
        }
        o.name = N.toInner(o.name == null ? '' : String(o.name));
        return [args[0], o].concat(args.slice(2));
      }, (worker, args, mapped) => {
        const url = safeString(args[0]);
        const loader = loaderOf(url);
        if (!loader) return;
        const opts = mapped[1] || {};
        const info = {
          url: new URL(url, scope.location.href).href,
          loader,
          type: opts.type === 'module' ? 'module' : 'classic',
          name: opts.name,
          outerName: N.toOuter(opts.name),
          initSent: false,
        };
        tracked.set(worker, info);
        report('worker.hooked', loader + ' ' + info.type + ' ' + info.outerName);
        const tag = loader === 'v4' ? '' : '.helper';
        worker.addEventListener('message', (e) => {
          const d = e.data;
          if (!d || typeof d !== 'object') return;
          if (d.type === 'ww-init-complete') report('worker.init.complete', info.type);
          if (d.type === 'ww-init-error') report('worker.init.error', safeString(d.reason) + ': ' + safeString(d.error));
          if (d.type === 'importScripts_success') report('worker' + tag + '.init.complete', info.outerName);
          if (d.type === 'importScripts_error') report('worker' + tag + '.init.error', info.outerName + ': ' + safeString(d.error_msg));
        });
        worker.addEventListener('error', (e) => {
          report('worker' + tag + '.error', info.outerName + ': ' + (safeString(e && e.message) || 'script error (often a blocked import)'));
        });
      });

      patchMethod(scope.Worker.prototype, 'postMessage', (orig) => ({
        postMessage(message, ...rest) {
          const info = tracked.get(this);
          const isInit = info && !info.initSent && message && typeof message === 'object' &&
            ((info.loader === 'v4' && message.type === 'ww-hrp-init') ||
             (info.loader === 'v1' && message.type === 'sr-init'));
          if (isInit) {
            info.initSent = true;
            let rewritten;
            try {
              rewritten = hooks.rewriteInit(message, info);
            } catch (err) {
              // Fail closed: without isolation the worker would open the real
              // databases, so the init message is never sent.
              report('worker.inject.failed', safeString(err && err.message));
              hooks.onFatal('Could not isolate WhatsApp\'s background worker: ' + safeString(err && err.message));
              return undefined;
            }
            return orig.call(this, rewritten, ...rest);
          }
          return orig.call(this, message, ...rest);
        },
      }).postMessage);
    }

    if (scope.SharedWorker) {
      wrapConstructor(scope, 'SharedWorker', (args) => {
        if (args.length === 0) return args;
        const url = safeString(args[0]);
        const options = args[1];
        let mapped;
        if (typeof options === 'string') {
          mapped = N.toInner(options);
        } else {
          const o = {};
          for (const k of ['type', 'credentials', 'name', 'sameSiteCookies']) {
            if (options && options[k] !== undefined) o[k] = options[k];
          }
          o.name = N.toInner(o.name == null ? '' : String(o.name));
          mapped = o;
        }
        if (url !== 'blob://') report('sharedworker.new', url.split('?')[0]);
        return [args[0], mapped].concat(args.slice(2));
      });
    }
    return 'patched';
  }

  // ---------------------------------------------------------------------------
  // Push: one subscription per site, owned by Main. Profiles must not read,
  // replace or remove it, so for them push looks unavailable.
  // ---------------------------------------------------------------------------

  function installPushGuard(scope, N, report) {
    if (!scope.PushManager) return 'absent';
    const PM = scope.PushManager.prototype;
    const profile = N.mode === 'profile';
    patchMethod(PM, 'subscribe', (orig) => ({
      subscribe(...a) {
        report(profile ? 'push.subscribe.blocked' : 'push.subscribe', '');
        if (profile) return Promise.reject(new DOMException('Registration failed - permission denied', 'NotAllowedError'));
        return orig.apply(this, a);
      },
    }).subscribe);
    patchMethod(PM, 'getSubscription', (orig) => ({
      getSubscription(...a) {
        report(profile ? 'push.getSubscription.hidden' : 'push.getSubscription', '');
        if (profile) return Promise.resolve(null);
        return orig.apply(this, a);
      },
    }).getSubscription);
    if (scope.PeriodicSyncManager) {
      patchMethod(scope.PeriodicSyncManager.prototype, 'register', (orig) => ({
        register(tag, ...a) {
          report('periodicSync.register', safeString(tag));
          return orig.call(this, tag, ...a);
        },
      }).register);
    }
    return profile ? 'blocked for this profile' : 'watched';
  }

  // ---------------------------------------------------------------------------
  // Entry points
  // ---------------------------------------------------------------------------

  function installWindow(scope, N, report, hooks) {
    maskToString();
    return {
      indexedDB: installIndexedDB(scope, N, report),
      webStorage: installWebStorage(scope, N, report),
      locks: installLocks(scope, N, report),
      broadcastChannel: installBroadcastChannel(scope, N, report),
      caches: installCaches(scope, N, report),
      workers: installWorkerHooks(scope, N, report, hooks),
      push: installPushGuard(scope, N, report),
      watched: watchCookiesAndServiceWorker(scope, report),
    };
  }

  // Runs inside WhatsApp's backend worker, before any WhatsApp code in it.
  function installWorker(scope, profileId) {
    const existing = scope.__wampWorkerState;
    if (existing) {
      if (existing.profileId !== profileId) throw new Error('worker profile mismatch');
      return existing;
    }
    const N = makeNamer(profileId);
    if (N.mode !== 'profile') throw new Error('worker prelude needs a profile id');

    // Diagnostics go to the page over a raw BroadcastChannel created before we
    // wrap BroadcastChannel below.
    let chan = null;
    try { chan = new scope.BroadcastChannel(DIAG_CHANNEL + profileId); } catch (_) { /* ignore */ }
    const seen = new Set();
    const report = (kind, detail) => {
      const key = kind + '|' + (detail == null ? '' : detail);
      if (seen.has(key) || seen.size > 3000) return;
      seen.add(key);
      try { chan && chan.postMessage({ kind, detail: detail == null ? '' : String(detail).slice(0, 300) }); } catch (_) { /* ignore */ }
    };

    maskToString();
    const status = {
      indexedDB: installIndexedDB(scope, N, report),
      locks: installLocks(scope, N, report),
      broadcastChannel: installBroadcastChannel(scope, N, report),
      caches: installCaches(scope, N, report),
    };

    // The page gave this worker a prefixed name so its own takeover lock is
    // per-profile. WhatsApp's code should see the original name, so restore it.
    const nd = findDescriptor(scope, 'name');
    let outer = null;
    if (nd && typeof nd.get === 'function') {
      const raw = nd.get.call(scope);
      outer = N.toOuter(raw);
      if (outer !== null) {
        Object.defineProperty(scope, 'name', {
          get: disguise(getterOf({ get name() { return outer; } }, 'name'), nd.get),
          enumerable: nd.enumerable,
          configurable: true,
        });
      }
    }

    const state = Object.freeze({ profileId, status });
    Object.defineProperty(scope, '__wampWorkerState', { value: state, enumerable: false, configurable: false });
    report('worker.prelude.loaded', (outer || '(unnamed)') + ' ' + JSON.stringify(status));
    return state;
  }

  Object.defineProperty(G, '__wampCore', {
    value: Object.freeze({
      ROOT,
      DIAG_CHANNEL,
      isValidProfileId,
      makeNamer,
      ownerOf,
      installWindow,
      installWorker,
    }),
    enumerable: false,
    configurable: true,
    writable: false,
  });
})(globalThis);
