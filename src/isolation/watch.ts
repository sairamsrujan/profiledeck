/* eslint-disable @typescript-eslint/no-explicit-any */
import { disguise, patchMethod } from './patch';
import type { Report } from './types';

/** Diagnostics only: report cookie names and service-worker registrations. Nothing is renamed. */
export function watchCookiesAndServiceWorker(scope: any, report: Report): Record<string, string> {
  const out: Record<string, string> = {};
  const d = scope.Document && Object.getOwnPropertyDescriptor(scope.Document.prototype, 'cookie');
  if (d?.set) {
    const realSet = d.set as (v: string) => void;
    const fakeSet = Object.getOwnPropertyDescriptor(
      {
        set cookie(v: string) {
          report('cookie.set', String(v).split('=')[0]?.trim());
          realSet.call(this, v);
        },
      },
      'cookie',
    )?.set;
    if (fakeSet) {
      Object.defineProperty(scope.Document.prototype, 'cookie', {
        get: d.get,
        set: disguise(fakeSet, realSet),
        enumerable: d.enumerable,
        configurable: d.configurable,
      });
      out.cookies = 'watched';
    }
  }
  if (scope.ServiceWorkerContainer) {
    patchMethod(scope.ServiceWorkerContainer.prototype, 'register', (orig) => ({
      register(this: ServiceWorkerContainer, ...a: any[]) {
        report('sw.register', String(a[0]).split('?')[0]);
        return orig.apply(this, a);
      },
    }).register);
    out.serviceWorker = 'watched';
  }
  return out;
}
