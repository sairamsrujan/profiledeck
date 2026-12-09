/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { outerGetter, patchGetter, patchMethod } from './patch';
import type { ApiStatus, Report } from './types';

export function installLocks(scope: any, N: Namer, report: Report): ApiStatus {
  if (!scope.LockManager) return 'absent';
  const LM = scope.LockManager.prototype;

  patchMethod(LM, 'request', (orig) => ({
    request(this: LockManager, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      report('lock.request', n);
      return orig.call(this, N.toInner(n), ...a.slice(1));
    },
  }).request);

  patchMethod(LM, 'query', (orig) => ({
    query(this: LockManager) {
      return orig.call(this).then((snap: LockManagerSnapshot) => {
        const map = (arr: LockInfo[] | undefined) => {
          const out: LockInfo[] = [];
          for (const l of arr ?? []) {
            const o = l.name === undefined ? null : N.toOuter(l.name);
            if (o !== null) out.push({ ...l, name: o });
          }
          return out;
        };
        return { held: map(snap.held), pending: map(snap.pending) };
      });
    },
  }).query);

  if (scope.Lock) patchGetter(scope.Lock.prototype, 'name', (orig) => outerGetter('name', orig, N.toOuter));
  return 'patched';
}
