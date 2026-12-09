/* eslint-disable @typescript-eslint/no-explicit-any */
/*
 * Origin Private File System (navigator.storage.getDirectory). WhatsApp Web doesn't use
 * it today (checked 2026-12-07), but if it starts to, profiles must not share one:
 * - Profile: getDirectory() returns the folder `wamp:<id>:opfs` inside the real root,
 *   so everything the profile stores lives in its own folder.
 * - Main: `wamp:*` entries are hidden from directory listings and can't be opened or
 *   removed, so Main can never see or delete a profile's files.
 */
import { OPFS_DIR, ROOT } from '../shared/constants';
import type { Namer } from './naming';
import { method, patchMethod } from './patch';
import type { ApiStatus, Report } from './types';

const ours = (name: unknown) => typeof name === 'string' && name.startsWith(ROOT);

/** An async iterator that skips the values `keep` rejects. */
function filtered(it: any, keep: (v: any) => boolean): AsyncIterableIterator<any> {
  const out: AsyncIterableIterator<any> = {
    async next() {
      for (;;) {
        const r = await it.next();
        if (r.done || keep(r.value)) return r;
      }
    },
    return(v?: any) {
      return typeof it.return === 'function' ? it.return(v) : Promise.resolve({ done: true, value: v });
    },
    [Symbol.asyncIterator]() {
      return out;
    },
  };
  return out;
}

export function installOpfs(scope: any, N: Namer, report: Report): ApiStatus {
  const SM = scope.StorageManager?.prototype;
  if (!SM || typeof SM.getDirectory !== 'function') return 'absent';

  if (N.mode === 'profile') {
    const dir = N.toInner(OPFS_DIR);
    patchMethod(SM, 'getDirectory', (orig) =>
      method('getDirectory', function (this: StorageManager, ...a: any[]) {
        report('opfs.open', dir);
        return orig.apply(this, a).then((root: FileSystemDirectoryHandle) => root.getDirectoryHandle(dir, { create: true }));
      }),
    );
    return 'patched';
  }

  const DH = scope.FileSystemDirectoryHandle?.prototype;
  if (!DH) return 'absent';
  for (const key of ['getDirectoryHandle', 'getFileHandle', 'removeEntry']) {
    if (typeof DH[key] !== 'function') continue;
    patchMethod(DH, key, (orig) =>
      method(key, function (this: FileSystemDirectoryHandle, ...a: any[]) {
        if (ours(a[0])) {
          report('opfs.blocked', `${key} ${String(a[0])}`);
          return Promise.reject(new scope.DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError'));
        }
        return orig.apply(this, a);
      }),
    );
  }
  const nameOf: Record<string, (v: any) => unknown> = { entries: (v) => v?.[0], keys: (v) => v, values: (v) => v?.name };
  for (const key of ['entries', 'keys', 'values']) {
    if (typeof DH[key] !== 'function') continue;
    patchMethod(DH, key, (orig) =>
      method(key, function (this: FileSystemDirectoryHandle, ...a: any[]) {
        return filtered(orig.apply(this, a), (v) => !ours(nameOf[key]!(v)));
      }),
    );
  }
  // `for await (… of dir)` uses Symbol.asyncIterator, which is `entries`.
  if (typeof DH.entries === 'function') {
    Object.defineProperty(DH, Symbol.asyncIterator, { value: DH.entries, writable: true, enumerable: false, configurable: true });
  }
  return 'patched';
}
