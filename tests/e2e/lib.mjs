/*
 * Shared e2e helpers: a local HTTPS server that mimics WhatsApp Web (storage use,
 * worker loaders, security headers), and a Chromium context with the built
 * extension.
 *
 * Chromium resolves web.whatsapp.com to the local server (--host-resolver-rules),
 * so the extension runs with its real manifest, tabs it opens itself are covered
 * too, and the real site is never contacted.
 */
import { chromium } from 'playwright';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(here, '../..');
export const EXT_DIR = path.join(ROOT_DIR, '.output/chrome-mv3');
const SITE = path.join(here, 'mock-site');
export const WA = 'https://web.whatsapp.com';
const TMP = process.env.WAMP_TMP || os.tmpdir();

const COMMON = {
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store',
};
const DOC = {
  ...COMMON,
  'Content-Type': 'text/html; charset=utf-8',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Content-Security-Policy': `default-src 'self' blob:; script-src 'self'; worker-src ${WA}/static_resources/webworker_v4/init_script/ ${WA}/static_resources/webworker_v1/init_script/ ${WA}/sw.js; object-src 'none'; frame-ancestors 'none'`,
};
const WORKER = {
  ...COMMON,
  'Content-Type': 'application/javascript; charset=utf-8',
  'Content-Security-Policy': "default-src 'self' blob:; script-src 'self'",
};
const JS = { ...COMMON, 'Content-Type': 'application/javascript; charset=utf-8' };
const INDEX =
  '<!doctype html><html><head><meta charset="utf-8"><title>WhatsApp</title><link rel="icon" href="/favicon/1x/favicon/v4/"><script src="/app.js"></script></head><body><h1>Mock WhatsApp</h1></body></html>';

/** Answers one mock-site path: { status, headers, body }. */
export async function serveMock(pathname, search) {
  const q = new URLSearchParams(search);
  const file = (f) => fs.readFile(path.join(SITE, f));
  if (pathname === '/') return { status: 200, headers: DOC, body: INDEX };
  if (pathname === '/app.js') return { status: 200, headers: JS, body: await file('app.js') };
  if (pathname === '/static_resources/webworker_v4/init_script/') {
    return { status: 200, headers: WORKER, body: await file(q.get('worker_type') === 'MODULE' ? 'worker-init-module.js' : 'worker-init-classic.js') };
  }
  if (pathname === '/static_resources/webworker_v1/init_script/') return { status: 200, headers: WORKER, body: await file('worker-init-v1.js') };
  if (pathname === '/rsrc/bundle-a.js') return { status: 200, headers: JS, body: await file('rsrc/bundle-a.js') };
  if (pathname === '/sw.js') return { status: 200, headers: JS, body: 'self.addEventListener("fetch", () => {});' };
  if (pathname === '/favicon.ico' || pathname.startsWith('/favicon/')) return { status: 204, headers: COMMON, body: '' };
  return { status: 404, headers: COMMON, body: 'not found' };
}

/** A throwaway self-signed certificate for the mock server. */
async function certificate() {
  const dir = await fs.mkdtemp(path.join(TMP, 'pd-cert-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=web.whatsapp.com',
    '-addext', 'subjectAltName=DNS:web.whatsapp.com', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  return { key: await fs.readFile(key), cert: await fs.readFile(cert) };
}

async function startServer(served) {
  const server = https.createServer(await certificate(), async (req, res) => {
    const u = new URL(req.url, WA);
    served.push(u.pathname);
    try {
      const r = await serveMock(u.pathname, u.search);
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    } catch (e) {
      res.writeHead(500);
      res.end(String(e));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

/** Launches Chromium with the built extension; web.whatsapp.com is the local mock. */
export async function launch({ headless = !process.env.HEADED, deviceScaleFactor } = {}) {
  await fs.access(path.join(EXT_DIR, 'manifest.json')).catch(() => {
    throw new Error('No build found. Run `npm run build` first.');
  });
  const served = [];
  const server = await startServer(served);
  const port = server.address().port;
  const userDataDir = await fs.mkdtemp(path.join(TMP, 'pd-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless,
    ignoreHTTPSErrors: true,
    ...(deviceScaleFactor ? { deviceScaleFactor, viewport: { width: 1280, height: 800 } } : {}),
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      `--host-resolver-rules=MAP web.whatsapp.com:443 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      '--ignore-certificate-errors',
    ],
  });
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  return {
    context,
    sw,
    extId,
    served,
    close: async () => {
      await context.close();
      server.close();
    },
  };
}

// ---------------------------------------------------------------------------
// Tiny test runner
// ---------------------------------------------------------------------------
export function makeRunner() {
  const results = [];
  return {
    results,
    async check(name, fn) {
      const t0 = Date.now();
      try {
        const detail = await fn();
        results.push({ name, ok: true });
        console.log(`  PASS  ${name}${detail ? `  (${detail})` : ''}  ${Date.now() - t0}ms`);
      } catch (e) {
        results.push({ name, ok: false, error: e.message });
        console.log(`  FAIL  ${name}\n        ${e.message}`);
      }
    },
    section(title) {
      console.log(`\n${title}`);
    },
    finish() {
      const failed = results.filter((r) => !r.ok);
      console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
      return failed.length;
    },
  };
}

export function eq(actual, expected, what = '') {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what} expected ${b}, got ${a}`);
}
export function ok(cond, what) {
  if (!cond) throw new Error(what);
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, { timeout = 5000, every = 100, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(every);
  }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

/** Calls `window.mock[fn](...args)` in the page. */
export const m = (page, fn, ...args) => page.evaluate(([f, a]) => window.mock[f](...a), [fn, args]);

/** The same report the in-page "Copy diagnostics" button produces. */
export function diag(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        document.addEventListener('wamp:diag', (e) => resolve(JSON.parse(e.detail)), { once: true });
        document.dispatchEvent(new CustomEvent('wamp:diag-request'));
      }),
  );
}
