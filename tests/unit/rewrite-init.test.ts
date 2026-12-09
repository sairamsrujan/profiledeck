import { describe, expect, it } from 'vitest';
import { rewriteInit } from '../../src/isolation/rewrite-init';
import { loaderOf } from '../../src/isolation/workers';

const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const WORKER_URL = 'https://web.whatsapp.com/static_resources/webworker_v4/init_script/?worker_type=MODULE';

describe('loaderOf', () => {
  it('recognises WhatsApp worker loaders', () => {
    expect(loaderOf(WORKER_URL)).toBe('v4');
    expect(loaderOf('/static_resources/webworker_v1/init_script/')).toBe('v1');
    expect(loaderOf('/static_resources/webworker/init_script/')).toBe('v1');
    expect(loaderOf('/sw.js')).toBeNull();
    expect(loaderOf('blob:https://web.whatsapp.com/x')).toBeNull();
  });
});

describe('rewriteInit (v4)', () => {
  const info = { url: WORKER_URL, loader: 'v4' as const, type: 'module' as const, outerName: 'W' };
  const message = {
    type: 'ww-hrp-init',
    hrp: {
      hsrp: {
        hblp: {
          rsrcMap: {
            a: { type: 'js', src: 'https://static.whatsapp.net/rsrc.php/a.js' },
            b: { type: 'js', src: '/rsrc/b.js' },
            c: { type: 'css', src: '/rsrc/c.css' },
          },
        },
      },
    },
  };

  it('routes every script through the prelude, with absolute next URLs', () => {
    const r = rewriteInit(message, info, BASE, 'work');
    const map = r.message.hrp.hsrp.hblp.rsrcMap;
    const a = new URL(map.a.src);
    expect(a.href.startsWith(`${BASE}worker/prelude-module.js?`)).toBe(true);
    expect(a.searchParams.get('p')).toBe('work');
    expect(a.searchParams.get('next')).toBe('https://static.whatsapp.net/rsrc.php/a.js');
    expect(new URL(map.b.src).searchParams.get('next')).toBe('https://web.whatsapp.com/rsrc/b.js');
    expect(map.c.src).toBe('/rsrc/c.css');
    expect(r.detail).toContain('2 scripts');
  });
  it('does not modify the original message', () => {
    rewriteInit(message, info, BASE, 'work');
    expect(message.hrp.hsrp.hblp.rsrcMap.a.src).toBe('https://static.whatsapp.net/rsrc.php/a.js');
  });
  it('uses the classic prelude for classic workers', () => {
    const r = rewriteInit(message, { ...info, type: 'classic' }, BASE, 'work');
    expect(r.message.hrp.hsrp.hblp.rsrcMap.a.src).toContain('worker/prelude-classic.js');
  });
  it('fails closed on unexpected messages', () => {
    expect(() => rewriteInit({ type: 'ww-hrp-init', hrp: {} }, info, BASE, 'w')).toThrow(/resource map/);
    expect(() => rewriteInit({ type: 'ww-hrp-init', hrp: { hsrp: { hblp: { rsrcMap: { c: { type: 'css', src: 'x' } } } } } }, info, BASE, 'w')).toThrow(/no scripts/);
  });
});

describe('rewriteInit (v1 helper)', () => {
  const info = { url: 'https://web.whatsapp.com/static_resources/webworker_v1/init_script/', loader: 'v1' as const, type: 'classic' as const, outerName: 'H' };
  it('routes the bundle through the classic prelude', () => {
    const r = rewriteInit({ type: 'sr-init', bundleUrl: '/b.js', initArgs: [] }, info, BASE, 'work');
    const u = new URL(r.message.bundleUrl);
    expect(u.pathname).toBe('/worker/prelude-classic.js');
    expect(u.searchParams.get('next')).toBe('https://web.whatsapp.com/b.js');
    expect(r.message.initArgs).toEqual([]);
  });
  it('fails closed without a bundleUrl', () => {
    expect(() => rewriteInit({ type: 'sr-init' }, info, BASE, 'work')).toThrow(/bundleUrl/);
  });
});
