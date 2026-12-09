/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Namer } from './naming';
import { patchMethod, safeString, wrapConstructor } from './patch';
import type { ApiStatus, Report } from './types';

/**
 * WhatsApp's worker loaders. The v4 loader (backend worker) gets a "ww-hrp-init"
 * message that lists its scripts; v1 helper workers get "sr-init" with one bundleUrl.
 */
const INIT_RE = /\/static_resources\/webworker(_v(\d+))?\/init_script\//;

export type Loader = 'v4' | 'v1';

export function loaderOf(url: string): Loader | null {
  const m = INIT_RE.exec(url);
  if (!m) return null;
  return m[2] === '4' ? 'v4' : 'v1';
}

export interface WorkerInfo {
  /** Absolute URL of the worker's init script. */
  url: string;
  loader: Loader;
  type: 'module' | 'classic';
  /** Real (prefixed) worker name. */
  name: string;
  /** Name WhatsApp gave it. */
  outerName: string | null;
  initSent: boolean;
}

export interface WorkerHooks {
  /** Returns the init message to send instead. Throwing blocks the worker (fail closed). */
  rewriteInit(message: any, info: WorkerInfo): any;
  /** Called when a worker could not be isolated. */
  onFatal(reason: string): void;
}

function isInitMessage(info: WorkerInfo, message: any): boolean {
  if (!message || typeof message !== 'object') return false;
  return (info.loader === 'v4' && message.type === 'ww-hrp-init') || (info.loader === 'v1' && message.type === 'sr-init');
}

/** Profiles only: give WhatsApp's workers per-profile names and route their scripts through our prelude. */
export function installWorkerHooks(scope: any, N: Namer, report: Report, hooks: WorkerHooks | null): ApiStatus {
  if (N.mode !== 'profile') return 'not needed';
  if (!hooks) throw new Error('worker hooks missing');
  const tracked = new WeakMap<Worker, WorkerInfo>();

  if (scope.Worker) {
    wrapConstructor(
      scope,
      'Worker',
      (args) => {
        if (args.length === 0) return args;
        const url = safeString(args[0]);
        if (!loaderOf(url)) {
          // Not one of WhatsApp's loaders. Left alone and listed in the diagnostics
          // so a new worker that touches storage gets noticed.
          if (!url.startsWith('blob:')) report('worker.unhooked', url.split('?')[0]);
          return args;
        }
        const options = args[1];
        const o: Record<string, unknown> = {};
        for (const k of ['type', 'credentials', 'name']) {
          if (options && options[k] !== undefined) o[k] = options[k];
        }
        // A per-profile name gives each profile its own kill-switch lock, so two
        // profiles' workers never shut each other down.
        o.name = N.toInner(o.name == null ? '' : String(o.name));
        return [args[0], o, ...args.slice(2)];
      },
      (worker: Worker, args, mapped) => {
        const url = safeString(args[0]);
        const loader = loaderOf(url);
        if (!loader) return;
        const opts = (mapped[1] ?? {}) as { type?: string; name: string };
        const info: WorkerInfo = {
          url: new URL(url, scope.location.href).href,
          loader,
          type: opts.type === 'module' ? 'module' : 'classic',
          name: opts.name,
          outerName: N.toOuter(opts.name),
          initSent: false,
        };
        tracked.set(worker, info);
        report('worker.hooked', `${loader} ${info.type} ${info.outerName}`);
        const tag = loader === 'v4' ? '' : '.helper';
        worker.addEventListener('message', (e: MessageEvent) => {
          const d = e.data;
          if (!d || typeof d !== 'object') return;
          if (d.type === 'ww-init-complete') report('worker.init.complete', info.type);
          if (d.type === 'ww-init-error') {
            // WhatsApp's own one-tab-per-account rule: another tab of the same
            // profile took over. Not a failure of the isolation.
            if (safeString(d.reason) === 'worker-killswitch-stolen') report('worker.elsewhere', info.type);
            else report('worker.init.error', `${safeString(d.reason)}: ${safeString(d.error)}`);
          }
          if (d.type === 'importScripts_success') report(`worker${tag}.init.complete`, info.outerName ?? '');
          if (d.type === 'importScripts_error') report(`worker${tag}.init.error`, `${info.outerName}: ${safeString(d.error_msg)}`);
        });
        worker.addEventListener('error', (e: ErrorEvent) => {
          report(`worker${tag}.error`, `${info.outerName}: ${safeString(e?.message) || 'script error (often a blocked import)'}`);
        });
      },
    );

    patchMethod(scope.Worker.prototype, 'postMessage', (orig) => ({
      postMessage(this: Worker, ...a: any[]) {
        const info = tracked.get(this);
        if (info && !info.initSent && isInitMessage(info, a[0])) {
          info.initSent = true;
          let rewritten: unknown;
          try {
            rewritten = hooks.rewriteInit(a[0], info);
          } catch (err) {
            // Fail closed: without isolation the worker would open the real
            // databases, so the init message is never sent.
            const why = safeString((err as Error)?.message);
            report('worker.inject.failed', why);
            hooks.onFatal(why);
            return undefined;
          }
          return orig.call(this, rewritten, ...a.slice(1));
        }
        return orig.apply(this, a);
      },
    }).postMessage);
  }

  if (scope.SharedWorker) {
    wrapConstructor(scope, 'SharedWorker', (args) => {
      if (args.length === 0) return args;
      const url = safeString(args[0]);
      const options = args[1];
      let mapped: unknown;
      if (typeof options === 'string') {
        mapped = N.toInner(options);
      } else {
        const o: Record<string, unknown> = {};
        for (const k of ['type', 'credentials', 'name', 'sameSiteCookies']) {
          if (options && options[k] !== undefined) o[k] = options[k];
        }
        o.name = N.toInner(o.name == null ? '' : String(o.name));
        mapped = o;
      }
      report('sharedworker.new', url.split('?')[0]);
      return [args[0], mapped, ...args.slice(2)];
    });
  }
  return 'patched';
}
