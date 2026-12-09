/* eslint-disable @typescript-eslint/no-explicit-any */
import { NOOP_DB } from '../shared/constants';
import type { Namer } from './naming';
import { outerGetter, patchGetter, patchMethod } from './patch';
import type { ApiStatus, Report } from './types';

export function installIndexedDB(scope: any, N: Namer, report: Report): ApiStatus {
  if (!scope.IDBFactory || !scope.IDBDatabase) return 'absent';
  const F = scope.IDBFactory.prototype;

  patchMethod(F, 'open', (orig) => ({
    open(this: IDBFactory, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      report('idb.open', n);
      return orig.call(this, N.toInner(n), ...a.slice(1));
    },
  }).open);

  patchMethod(F, 'deleteDatabase', (orig) => ({
    deleteDatabase(this: IDBFactory, ...a: any[]) {
      if (a.length === 0) return orig.call(this);
      const n = String(a[0]);
      if (N.isForeign(n)) {
        report('idb.delete.blocked', n);
        return orig.call(this, NOOP_DB); // a harmless delete of nothing
      }
      report('idb.delete', n);
      return orig.call(this, N.toInner(n));
    },
  }).deleteDatabase);

  if (typeof F.databases === 'function') {
    patchMethod(F, 'databases', (orig) => ({
      databases(this: IDBFactory) {
        return orig.call(this).then((list: IDBDatabaseInfo[]) => {
          const out: IDBDatabaseInfo[] = [];
          for (const info of list) {
            const o = info.name === undefined ? null : N.toOuter(info.name);
            if (o !== null) out.push({ name: o, version: info.version });
          }
          return out;
        });
      },
    }).databases);
  }

  patchGetter(scope.IDBDatabase.prototype, 'name', (orig) => outerGetter('name', orig, N.toOuter));
  return 'patched';
}
