/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { outerGetter, patchGetter, wrapConstructor } from './patch';
import type { ApiStatus, Report } from './types';

/** Profiles get prefixed channel names. Main keeps real names (channels hold no data). */
export function installBroadcastChannel(scope: any, N: Namer, report: Report): ApiStatus {
  if (!scope.BroadcastChannel) return 'absent';
  if (N.mode !== 'profile') return 'not needed';
  patchGetter(scope.BroadcastChannel.prototype, 'name', (orig) => outerGetter('name', orig, N.toOuter));
  wrapConstructor(scope, 'BroadcastChannel', (args) => {
    if (args.length === 0) return args;
    const n = String(args[0]);
    report('bc.new', n);
    return [N.toInner(n), ...args.slice(1)];
  });
  return 'patched';
}
