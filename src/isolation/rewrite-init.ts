/* eslint-disable @typescript-eslint/no-explicit-any */
import type { WorkerInfo } from './workers';

export const PRELUDE_MODULE = 'worker/prelude-module.js';
export const PRELUDE_CLASSIC = 'worker/prelude-classic.js';

export interface RewriteResult {
  message: any;
  detail: string;
}

/** `<base><prelude>?p=<profile>&next=<absolute script URL>` */
export function preludeUrl(base: string, prelude: string, profile: string, src: string, against: string): string {
  const next = new URL(src, against).href;
  return `${base}${prelude}?p=${encodeURIComponent(profile)}&next=${encodeURIComponent(next)}`;
}

/**
 * Rewrites a worker's init message so every script it loads goes through our
 * prelude first. Throws when the message doesn't look as expected: the caller then
 * blocks the worker instead of letting it run on shared storage.
 */
export function rewriteInit(message: any, info: Pick<WorkerInfo, 'url' | 'loader' | 'type' | 'outerName'>, base: string, profile: string): RewriteResult {
  if (info.loader === 'v1') {
    // Helper workers: one classic bundle loaded with importScripts().
    if (!message || typeof message.bundleUrl !== 'string' || !message.bundleUrl) {
      throw new Error('unexpected helper init message (no bundleUrl)');
    }
    return {
      message: { ...message, bundleUrl: preludeUrl(base, PRELUDE_CLASSIC, profile, message.bundleUrl, info.url) },
      detail: `helper ${info.outerName}, bundle routed through prelude`,
    };
  }

  const m = structuredClone(message);
  const map = m?.hrp?.hsrp?.hblp?.rsrcMap;
  if (!map || typeof map !== 'object') throw new Error('unexpected init message (no resource map)');
  const prelude = info.type === 'module' ? PRELUDE_MODULE : PRELUDE_CLASSIC;
  let count = 0;
  for (const key of Object.keys(map)) {
    const r = map[key];
    if (!r || r.type !== 'js' || typeof r.src !== 'string' || r.src.startsWith(base)) continue;
    r.src = preludeUrl(base, prelude, profile, r.src, info.url);
    count++;
  }
  if (count === 0) throw new Error('no scripts found in the init message');
  return { message: m, detail: `${info.type}, ${count} scripts routed through prelude` };
}
