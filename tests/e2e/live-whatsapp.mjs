/*
 * Live check against the real, public WhatsApp Web login page. No account is used
 * and nothing is sent: it creates two profiles through the extension, opens Main +
 * both profiles at the same time and checks that every tab boots WhatsApp (QR code
 * shown) with isolation in place.
 *
 *   npm run check:whatsapp            (headless)
 *   HEADED=1 npm run check:whatsapp   (visible window)
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { EXT_DIR } from './lib.mjs';

const TMP = process.env.WAMP_TMP || os.tmpdir();
const OUT = process.env.WAMP_OUT || TMP;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function diag(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), 5000);
        document.addEventListener('wamp:diag', (e) => { clearTimeout(t); resolve(JSON.parse(e.detail)); }, { once: true });
        document.dispatchEvent(new CustomEvent('wamp:diag-request'));
      }),
  );
}

async function pageState(page) {
  return page.evaluate(() => ({
    title: document.title,
    qr: !!document.querySelector('canvas'),
    text: document.body ? document.body.innerText.slice(0, 300) : '',
  }));
}

function summarize(d) {
  if (!d) return '  (no diagnostics answer)';
  const kinds = {};
  for (const e of d.events) (kinds[`${e.ctx} ${e.kind}`] ??= []).push(e.detail + (e.n > 1 ? ` ×${e.n}` : ''));
  const lines = [`  verdict: [${d.verdict.tone}] ${d.verdict.code}${d.verdict.detail ? ' ' + d.verdict.detail : ''}`];
  for (const k of ['page worker.hooked', 'page worker.inject', 'worker worker.prelude.loaded', 'page worker.unhooked', 'page worker.inject.failed']) {
    if (kinds[k]) lines.push(`  ${k}: ${kinds[k].slice(0, 6).join(' | ')}${kinds[k].length > 6 ? ' | …' : ''}`);
  }
  const owners = Object.fromEntries(
    Object.entries(d.inventory.owners).map(([o, s]) => [o, { dbs: s.databases.length, ls: s.localStorageKeys, caches: s.caches.length, locks: s.heldLocks }]),
  );
  lines.push('  storage by owner: ' + JSON.stringify(owners));
  return lines.join('\n');
}

async function main() {
  const userDataDir = await fs.mkdtemp(path.join(TMP, 'pd-live-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !process.env.HEADED,
    viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, `--user-agent=${UA}`],
  });
  const errors = [];
  try {
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = new URL(sw.url()).host;

    // Create two profiles through the extension's own message API.
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/options.html`);
    const ids = await page.evaluate(async () => {
      const out = [];
      for (const name of ['Live A', 'Live B']) {
        const p = await chrome.runtime.sendMessage({ type: 'create-profile', draft: { name, color: 'blue', emoji: '' } });
        out.push(p.id);
      }
      return out;
    });

    const tabs = {};
    const main = await context.newPage();
    await main.goto('https://web.whatsapp.com/', { waitUntil: 'domcontentloaded' });
    tabs.main = main;
    for (const [i, id] of ids.entries()) {
      const before = context.pages().length;
      await page.evaluate((pid) => chrome.runtime.sendMessage({ type: 'open-profile', id: pid }), id);
      for (let k = 0; k < 50 && context.pages().length === before; k++) await sleep(100);
      tabs[`profile ${'AB'[i]}`] = context.pages().at(-1);
      await sleep(1500);
    }
    for (const [label, p] of Object.entries(tabs)) p.on('pageerror', (e) => errors.push(`[${label}] ${e.message.slice(0, 200)}`));

    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const st = await Promise.all(Object.values(tabs).map((p) => pageState(p).catch(() => ({ qr: false }))));
      if (st.every((s) => s.qr)) break;
      await sleep(2000);
    }
    // WhatsApp starts its workers some time after the QR code appears: within 8 s until
    // 2026-12-09, later since its login-page redesign. Wait until every profile's verdict
    // has settled (good or bad) instead of for a fixed time.
    const profilePages = Object.entries(tabs).filter(([label]) => label !== 'main').map(([, p]) => p);
    const t0 = Date.now();
    const settled = (v) => v && (v.tone === 'good' || v.tone === 'bad');
    while (Date.now() - t0 < 120000) {
      const verdicts = await Promise.all(profilePages.map((p) => diag(p).then((d) => d?.verdict).catch(() => null)));
      if (verdicts.every(settled)) break;
      await sleep(2000);
    }
    console.log(`Profile verdicts settled after ${Math.round((Date.now() - t0) / 1000)} s (limit 120 s)`);
    await sleep(8000); // let all three run together; watch for takeovers

    let allGood = true;
    for (const [label, p] of Object.entries(tabs)) {
      const s = await pageState(p);
      const d = await diag(p);
      const shot = path.join(OUT, `whatsapp-${label.replace(' ', '-')}.png`);
      await p.screenshot({ path: shot });
      const good = s.qr && (label === 'main' || d?.verdict.tone === 'good');
      allGood &&= good;
      console.log(`\n=== ${label} tab: ${good ? 'OK' : 'PROBLEM'} ===`);
      console.log(`  title: ${s.title}   QR code shown: ${s.qr}`);
      if (!s.qr) console.log('  page text: ' + JSON.stringify(s.text));
      console.log(summarize(d));
      console.log('  screenshot: ' + shot);
    }
    if (errors.length) {
      console.log('\nPage errors:');
      for (const e of errors.slice(0, 20)) console.log('  ' + e);
    }
    console.log(`\nResult: ${allGood ? 'Main and both profiles booted WhatsApp with isolation' : 'see problems above'}`);
    process.exitCode = allGood ? 0 : 1;
  } finally {
    await context.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
