/*
 * Phase 0 harness: loads the real spike extension into Chromium and opens the
 * public WhatsApp Web login page as Main + two profiles at the same time.
 * No account is used: it only checks that every tab boots WhatsApp (QR code shown)
 * with isolation in place, and prints what WhatsApp opened in each tab.
 *
 *   npm run check:whatsapp            (headless)
 *   HEADED=1 npm run check:whatsapp   (visible window)
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(here, '../extension');
const TMP = process.env.WAMP_TMP || os.tmpdir();
const OUT = process.env.WAMP_OUT || TMP;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function diag(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 5000);
    document.addEventListener('wamp:diag', (e) => { clearTimeout(t); resolve(JSON.parse(e.detail)); }, { once: true });
    document.dispatchEvent(new CustomEvent('wamp:diag-request'));
  }));
}

async function state(page) {
  return page.evaluate(() => {
    const qr = document.querySelector('canvas[aria-label], div[data-ref] canvas, canvas');
    const text = document.body ? document.body.innerText.slice(0, 400) : '';
    return { title: document.title, qr: !!qr, text };
  });
}

function summarize(d) {
  if (!d) return '  (no diagnostics answer)';
  const kinds = {};
  for (const e of d.events) {
    const k = e.ctx + ' ' + e.kind;
    (kinds[k] = kinds[k] || []).push(e.detail + (e.n > 1 ? ' ×' + e.n : ''));
  }
  const lines = [`  verdict: [${d.verdict.tone}] ${d.verdict.text}`];
  for (const [k, v] of Object.entries(kinds).sort()) {
    lines.push(`  ${k}: ${v.slice(0, 25).join(' | ')}${v.length > 25 ? ` | …(+${v.length - 25})` : ''}`);
  }
  lines.push('  storage by owner: ' + JSON.stringify(Object.fromEntries(Object.entries(d.inventory.owners).map(([o, s]) => [o, { dbs: s.databases.length, ls: s.localStorageKeys, caches: s.caches.length, locks: s.heldLocks }]))));
  return lines.join('\n');
}

async function main() {
  const userDataDir = await fs.mkdtemp(path.join(TMP, 'wamp-real-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !process.env.HEADED,
    viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--user-agent=${UA}`],
  });
  const errors = [];
  try {
    if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker', { timeout: 10000 });
    const tabs = {};
    for (const [label, hash] of [['main', ''], ['a', '#wamp=a'], ['b', '#wamp=b']]) {
      const p = await context.newPage();
      p.on('pageerror', (e) => errors.push(`[${label}] ${e.message.slice(0, 200)}`));
      await p.goto('https://web.whatsapp.com/' + hash, { waitUntil: 'domcontentloaded' });
      tabs[label] = p;
      await sleep(1500);
    }

    // Wait until every tab shows a QR code (or 90 s pass).
    const deadline = Date.now() + 90000;
    let st = {};
    while (Date.now() < deadline) {
      for (const [label, p] of Object.entries(tabs)) st[label] = await state(p);
      if (Object.values(st).every((s) => s.qr)) break;
      await sleep(2000);
    }
    await sleep(8000); // let all three settle together, watch for takeovers

    let allGood = true;
    for (const [label, p] of Object.entries(tabs)) {
      const s = await state(p);
      const d = await diag(p);
      const shot = path.join(OUT, `whatsapp-${label}.png`);
      await p.screenshot({ path: shot });
      const good = s.qr && (label === 'main' || (d && d.verdict.tone === 'good'));
      allGood = allGood && good;
      console.log(`\n=== ${label.toUpperCase()} tab: ${good ? 'OK' : 'PROBLEM'} ===`);
      console.log(`  title: ${s.title}   QR code shown: ${s.qr}`);
      if (!s.qr) console.log('  page text: ' + JSON.stringify(s.text));
      console.log(summarize(d));
      console.log('  screenshot: ' + shot);
    }
    if (errors.length) {
      console.log('\nPage errors:');
      for (const e of errors.slice(0, 20)) console.log('  ' + e);
    }
    console.log(`\nResult: ${allGood ? 'all three tabs booted WhatsApp with isolation' : 'see problems above'}`);
    process.exitCode = allGood ? 0 : 1;
  } finally {
    await context.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
