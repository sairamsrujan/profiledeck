/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { patchMethod, safeString } from './patch';
import type { ApiStatus, Report } from './types';

/**
 * A site has one push subscription, owned by Main. Profiles must not read, replace
 * or remove it, so for them push looks unavailable.
 */
export function installPushGuard(scope: any, N: Namer, report: Report): ApiStatus {
  if (!scope.PushManager) return 'absent';
  const PM = scope.PushManager.prototype;
  const profile = N.mode === 'profile';
  patchMethod(PM, 'subscribe', (orig) => ({
    subscribe(this: PushManager, ...a: any[]) {
      report(profile ? 'push.subscribe.blocked' : 'push.subscribe');
      if (profile) {
        return Promise.reject(new scope.DOMException('Registration failed - permission denied', 'NotAllowedError'));
      }
      return orig.apply(this, a);
    },
  }).subscribe);
  patchMethod(PM, 'getSubscription', (orig) => ({
    getSubscription(this: PushManager, ...a: any[]) {
      report(profile ? 'push.getSubscription.hidden' : 'push.getSubscription');
      if (profile) return Promise.resolve(null);
      return orig.apply(this, a);
    },
  }).getSubscription);
  if (scope.PeriodicSyncManager) {
    patchMethod(scope.PeriodicSyncManager.prototype, 'register', (orig) => ({
      register(this: unknown, ...a: any[]) {
        report('periodicSync.register', safeString(a[0]));
        return orig.apply(this, a);
      },
    }).register);
  }
  return profile ? 'blocked for this profile' : 'watched';
}
