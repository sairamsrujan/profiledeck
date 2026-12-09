/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { patchMethod } from './patch';
import type { ApiStatus, Report } from './types';

export function installCaches(scope: any, N: Namer, report: Report): ApiStatus {
  if (!scope.CacheStorage) return 'absent';
  const CS = scope.CacheStorage.prototype;
  const origOpen = CS.open as CacheStorage['open'];
  const origKeys = CS.keys as CacheStorage['keys'];

  patchMethod(CS, 'open', (orig) => ({
    open(this: CacheStorage, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      report('cache.open', n);
      return orig.call(this, N.toInner(n));
    },
  }).open);

  patchMethod(CS, 'has', (orig) => ({
    has(this: CacheStorage, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      if (N.isForeign(n)) return Promise.resolve(false);
      return orig.call(this, N.toInner(n));
    },
  }).has);

  patchMethod(CS, 'delete', (orig) => ({
    delete(this: CacheStorage, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      if (N.isForeign(n)) {
        report('cache.delete.blocked', n);
        return Promise.resolve(false);
      }
      report('cache.delete', n);
      return orig.call(this, N.toInner(n));
    },
  }).delete);

  patchMethod(CS, 'keys', (orig) => ({
    keys(this: CacheStorage) {
      return orig.call(this).then((names: string[]) => {
        const out: string[] = [];
        for (const n of names) {
          const o = N.toOuter(n);
          if (o !== null) out.push(o);
        }
        return out;
      });
    },
  }).keys);

  patchMethod(CS, 'match', (orig) => ({
    match(this: CacheStorage, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const [request, options] = a as [RequestInfo, MultiCacheQueryOptions | undefined];
      if (options && options.cacheName !== undefined) {
        const n = String(options.cacheName);
        if (N.isForeign(n)) return Promise.resolve(undefined);
        return orig.call(this, request, { ...options, cacheName: N.toInner(n) });
      }
      // No cache named: search only this profile's caches, in creation order.
      return origKeys.call(this).then(async (names) => {
        for (const inner of names) {
          if (N.toOuter(inner) === null) continue;
          const cache = await origOpen.call(this, inner);
          const res = await cache.match(request, options);
          if (res !== undefined) return res;
        }
        return undefined;
      });
    },
  }).match);

  return 'patched';
}
