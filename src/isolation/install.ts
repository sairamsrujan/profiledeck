/* eslint-disable @typescript-eslint/no-explicit-any */
import { DIAG_CHANNEL } from '../shared/constants';
import { installBroadcastChannel } from './broadcast';
import { installCaches } from './caches';
import { installIndexedDB } from './idb';
import { installLocks } from './locks';
import { makeNamer, type Namer } from './naming';
import { installNotificationPrefix } from './notifications';
import { installOpfs } from './opfs';
import { disguise, findDescriptor, getterOf, maskToString } from './patch';
import { installPushGuard } from './push';
import type { Report } from './types';
import { watchCookiesAndServiceWorker } from './watch';
import { installWebStorage } from './web-storage';
import { installWorkerHooks, type WorkerHooks } from './workers';

export interface WindowOptions {
  /** Required for profiles. */
  workerHooks: WorkerHooks | null;
  /** Current label for notification titles, or null for none. */
  notificationLabel: () => string | null;
}

/** Installs isolation in a window. Throws if a required part can't be installed. */
export function installWindow(scope: any, N: Namer, report: Report, options: WindowOptions) {
  maskToString();
  return {
    indexedDB: installIndexedDB(scope, N, report),
    webStorage: installWebStorage(scope, N, report),
    locks: installLocks(scope, N, report),
    broadcastChannel: installBroadcastChannel(scope, N, report),
    caches: installCaches(scope, N, report),
    opfs: installOpfs(scope, N, report),
    workers: installWorkerHooks(scope, N, report, options.workerHooks),
    push: installPushGuard(scope, N, report),
    notifications: installNotificationPrefix(scope, options.notificationLabel, report),
    watched: watchCookiesAndServiceWorker(scope, report),
  };
}

export type WindowStatus = ReturnType<typeof installWindow>;

interface WorkerState {
  profileId: string;
  status: Record<string, string>;
}

const STATE_KEY = '__wampWorkerState';

/** Runs inside one of WhatsApp's workers, before any WhatsApp code in it. */
export function installWorker(scope: any, profileId: string | null): WorkerState {
  const existing = scope[STATE_KEY] as WorkerState | undefined;
  if (existing) {
    if (existing.profileId !== profileId) throw new Error('worker profile mismatch');
    return existing;
  }
  const N = makeNamer(profileId);
  if (N.mode !== 'profile' || !N.profileId) throw new Error('worker prelude needs a profile id');

  // Reports go to the page over a raw BroadcastChannel, created before
  // BroadcastChannel is wrapped below.
  let chan: BroadcastChannel | null = null;
  try {
    chan = new scope.BroadcastChannel(DIAG_CHANNEL + N.profileId);
  } catch {
    /* diagnostics are optional */
  }
  const seen = new Set<string>();
  const report: Report = (kind, detail) => {
    const key = `${kind}|${detail ?? ''}`;
    if (seen.has(key) || seen.size > 3000) return;
    seen.add(key);
    try {
      chan?.postMessage({ kind, detail: String(detail ?? '').slice(0, 300) });
    } catch {
      /* ignore */
    }
  };

  maskToString();
  const status: Record<string, string> = {
    indexedDB: installIndexedDB(scope, N, report),
    locks: installLocks(scope, N, report),
    broadcastChannel: installBroadcastChannel(scope, N, report),
    caches: installCaches(scope, N, report),
    opfs: installOpfs(scope, N, report),
  };

  // The page gave this worker a prefixed name so its takeover lock is per profile.
  // WhatsApp's code should see the original name, so restore it.
  const nd = findDescriptor(scope, 'name');
  let outer: string | null = null;
  if (nd && typeof nd.get === 'function') {
    const raw = nd.get.call(scope) as string;
    outer = N.toOuter(raw);
    if (outer !== null) {
      const shown = outer;
      Object.defineProperty(scope, 'name', {
        get: disguise(getterOf({ get name() { return shown; } }, 'name'), nd.get),
        enumerable: nd.enumerable,
        configurable: true,
      });
    }
  }

  const state: WorkerState = Object.freeze({ profileId: N.profileId, status });
  Object.defineProperty(scope, STATE_KEY, { value: state, enumerable: false, configurable: false });
  report('worker.prelude.loaded', `${outer ?? '(unnamed)'} ${JSON.stringify(status)}`);
  return state;
}
