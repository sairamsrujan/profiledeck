/* eslint-disable @typescript-eslint/no-explicit-any */
import { getterOf, patchGetter } from './patch';
import type { ApiStatus } from './types';

/**
 * Chrome injects our script into same-origin child frames (about:blank included),
 * but a page can create an iframe and use its storage APIs synchronously, before
 * that happens. So when page code reaches into a same-origin child window, isolate
 * it first. `onChild` must be idempotent.
 */
export function installFrameGuard(scope: any, onChild: (w: any) => void): ApiStatus {
  const origin = scope.location.origin;
  const guard = (w: any) => {
    if (!w) return;
    try {
      if (w.location.origin !== origin) return; // cross-origin: not ours to touch
    } catch {
      return;
    }
    try {
      onChild(w);
    } catch {
      /* the child's own content script will try again */
    }
  };
  const targets: [any, string, boolean][] = [
    [scope.HTMLIFrameElement?.prototype, 'contentWindow', true],
    [scope.HTMLIFrameElement?.prototype, 'contentDocument', false],
    [scope.HTMLFrameElement?.prototype, 'contentWindow', true],
    [scope.HTMLFrameElement?.prototype, 'contentDocument', false],
    [scope.HTMLObjectElement?.prototype, 'contentWindow', true],
    [scope.HTMLObjectElement?.prototype, 'contentDocument', false],
  ];
  let any = false;
  for (const [proto, key, isWindow] of targets) {
    if (!proto || !Object.getOwnPropertyDescriptor(proto, key)?.get) continue;
    patchGetter(proto, key, (orig) =>
      getterOf(
        {
          get [key]() {
            const v = orig.call(this);
            if (v) guard(isWindow ? v : v.defaultView);
            return v;
          },
        },
        key,
      ),
    );
    any = true;
  }
  return any ? 'patched' : 'absent';
}
