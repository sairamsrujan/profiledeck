/* eslint-disable @typescript-eslint/no-explicit-any */
import { patchMethod, safeString, wrapConstructor } from './patch';
import type { ApiStatus, Report } from './types';

/**
 * Puts the profile's name in front of WhatsApp's notification titles, so you can
 * tell which account a message arrived on. `labelOf()` is read at the moment the
 * notification is shown; null means "no prefix".
 */
export function installNotificationPrefix(scope: any, labelOf: () => string | null, report: Report): ApiStatus {
  const withLabel = (title: unknown): string => {
    const t = safeString(title);
    const label = labelOf();
    if (!label) return t;
    const prefix = `${label} · `;
    return t.startsWith(prefix) ? t : prefix + t;
  };
  let any = false;
  if (typeof scope.Notification === 'function') {
    wrapConstructor(scope, 'Notification', (args) => {
      if (args.length === 0) return args;
      report('notification.show');
      return [withLabel(args[0]), ...args.slice(1)];
    });
    any = true;
  }
  if (scope.ServiceWorkerRegistration?.prototype?.showNotification) {
    patchMethod(scope.ServiceWorkerRegistration.prototype, 'showNotification', (orig) => ({
      showNotification(this: ServiceWorkerRegistration, ...a: any[]) {
        if (a.length === 0) return orig.call(this);
        report('notification.show.sw');
        return orig.call(this, withLabel(a[0]), ...a.slice(1));
      },
    }).showNotification);
    any = true;
  }
  return any ? 'patched' : 'absent';
}
