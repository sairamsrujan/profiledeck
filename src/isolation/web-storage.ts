/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { disguise, findDescriptor, getterOf, patchGetter, patchMethod, type AnyFn } from './patch';
import type { ApiStatus, Report } from './types';

type Method = 'getItem' | 'setItem' | 'removeItem' | 'clear' | 'key';

interface NamespacedApi {
  keys(): string[];
  read(k: string): string | null;
  write(k: string, v: string): void;
  remove(k: string): void;
  call(m: Method, a: any[]): any;
  length(): number;
}

export interface WebStorageStatus {
  localStorage: ApiStatus;
  sessionStorage: ApiStatus;
  storageEvents?: ApiStatus;
}

/**
 * localStorage / sessionStorage. `window.localStorage` returns a Proxy over the real
 * Storage that shows only this profile's keys under their page names.
 * `Storage.prototype` methods are patched too, so calls like
 * `Storage.prototype.getItem.call(localStorage, k)` go through the same mapping.
 */
export function installWebStorage(scope: any, N: Namer, report: Report): WebStorageStatus | 'absent' {
  if (!scope.Storage) return 'absent';
  const SP = scope.Storage.prototype;
  const lengthGet = Object.getOwnPropertyDescriptor(SP, 'length')?.get as AnyFn;
  const native = {
    getItem: SP.getItem as AnyFn,
    setItem: SP.setItem as AnyFn,
    removeItem: SP.removeItem as AnyFn,
    key: SP.key as AnyFn,
  };
  const apiOf = new WeakMap<object, NamespacedApi>(); // proxy -> namespaced API
  const proxyOf = new Map<Storage, Storage>(); // real Storage -> proxy

  function makeApi(real: Storage): NamespacedApi {
    const keys = () => {
      const out: string[] = [];
      const n = lengthGet.call(real) as number;
      for (let i = 0; i < n; i++) {
        const k = native.key.call(real, i) as string | null;
        if (k === null) continue;
        const o = N.toOuter(k);
        if (o !== null) out.push(o);
      }
      return out;
    };
    const read = (k: string) => (N.isForeign(k) ? null : (native.getItem.call(real, N.toInner(k)) as string | null));
    const write = (k: string, v: string) => {
      if (!N.isForeign(k)) native.setItem.call(real, N.toInner(k), v);
    };
    const remove = (k: string) => {
      if (!N.isForeign(k)) native.removeItem.call(real, N.toInner(k));
    };
    return {
      keys,
      read,
      write,
      remove,
      length: () => keys().length,
      call(m, a) {
        switch (m) {
          case 'getItem':
            return a.length === 0 ? native.getItem.call(real) : read(String(a[0]));
          case 'setItem':
            return a.length < 2 ? native.setItem.apply(real, a) : write(String(a[0]), String(a[1]));
          case 'removeItem':
            return a.length === 0 ? native.removeItem.call(real) : remove(String(a[0]));
          case 'clear': {
            const own = keys();
            report('storage.clear', `${own.length} keys`);
            for (const k of own) native.removeItem.call(real, N.toInner(k));
            return undefined;
          }
          case 'key': {
            if (a.length === 0) return native.key.call(real);
            const all = keys();
            const i = Number(a[0]) >>> 0;
            return i < all.length ? all[i] : null;
          }
        }
      },
    };
  }

  // Calls made on our proxies go to the namespaced API; calls on real Storage
  // objects are untouched.
  for (const m of ['getItem', 'setItem', 'removeItem', 'clear', 'key'] as const) {
    patchMethod(SP, m, (orig) => ({
      [m](this: object, ...a: any[]) {
        const api = apiOf.get(this);
        return api ? api.call(m, a) : orig.apply(this, a);
      },
    })[m] as AnyFn);
  }
  patchGetter(SP, 'length', (orig) =>
    getterOf(
      {
        get length() {
          const api = apiOf.get(this);
          return api ? api.length() : orig.call(this);
        },
      },
      'length',
    ),
  );

  function makeProxy(real: Storage): Storage {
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
        return [...api.keys(), ...Reflect.ownKeys(t).filter((k) => typeof k === 'symbol')];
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

  const status: WebStorageStatus = { localStorage: 'absent', sessionStorage: 'absent' };
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    const d = findDescriptor(scope, key);
    if (!d || typeof d.get !== 'function') continue;
    let real: Storage | null = null;
    try {
      real = d.get.call(scope) as Storage | null;
    } catch {
      /* storage disabled by the user */
    }
    if (!real) {
      status[key] = 'unavailable';
      continue;
    }
    const proxy = makeProxy(real);
    const fakeGet = disguise(getterOf({ get [key]() { return proxy; } }, key), d.get);
    Object.defineProperty(scope, key, { get: fakeGet, set: d.set, enumerable: d.enumerable, configurable: true });
    status[key] = 'patched';
  }

  // Storage events from other tabs: drop the ones for keys we don't own and show
  // our own keys under their page names.
  if (scope.StorageEvent && typeof scope.addEventListener === 'function') {
    const SE = scope.StorageEvent.prototype;
    const keyGet = Object.getOwnPropertyDescriptor(SE, 'key')?.get as AnyFn;
    const areaGet = Object.getOwnPropertyDescriptor(SE, 'storageArea')?.get as AnyFn;
    scope.addEventListener(
      'storage',
      (e: StorageEvent) => {
        if (!proxyOf.has(areaGet.call(e))) return;
        const k = keyGet.call(e) as string | null;
        if (k === null) {
          // A real clear() only happens outside our patches; profiles ignore it.
          if (N.mode === 'profile') e.stopImmediatePropagation();
          return;
        }
        if (N.toOuter(k) === null) e.stopImmediatePropagation();
      },
      true,
    );
    patchGetter(SE, 'key', (orig) =>
      getterOf(
        {
          get key() {
            const k = orig.call(this) as string | null;
            if (k === null || !proxyOf.has(areaGet.call(this))) return k;
            const o = N.toOuter(k);
            return o === null ? k : o;
          },
        },
        'key',
      ),
    );
    patchGetter(SE, 'storageArea', (orig) =>
      getterOf(
        {
          get storageArea() {
            const a = orig.call(this) as Storage | null;
            return (a && proxyOf.get(a)) || a;
          },
        },
        'storageArea',
      ),
    );
    status.storageEvents = 'patched';
  }
  return status;
}
