// Store graphics from the real UI: 4 screenshots (1280×800) and the small promo tile
// (440×280), written to store-assets/. Needs a build (npm run build).
//   npm run store-assets
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep, WA } from '../tests/e2e/lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'store-assets');
await fs.mkdir(OUT, { recursive: true });
const iconSvg = await fs.readFile(path.join(root, 'assets/icon.svg'), 'utf8');

// 1. Capture the real popup, settings and welcome pages.
const env = await launch({ deviceScaleFactor: 2 });
const shots = {};
try {
  const { context, extId } = env;
  const ext = (p) => `chrome-extension://${extId}/${p}`;
  const setup = await context.newPage();
  await setup.goto(ext('options.html'));
  await setup.evaluate(async () => {
    const send = (m) => chrome.runtime.sendMessage(m);
    await send({ type: 'update-profile', id: 'main', draft: { name: 'Personal', color: 'blue', emoji: '🙂' } });
    for (const [name, color, emoji] of [['Work', 'purple', '💼'], ['Family', 'orange', '🏠'], ['Shop', 'cyan', '🛒']]) {
      await send({ type: 'create-profile', draft: { name, color, emoji } });
    }
  });
  const state = await setup.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const id = (n) => state.profiles.find((p) => p.name === n).id;
  for (const [name, unread] of [['Work', 3], ['Family', 1]]) {
    await setup.evaluate((pid) => chrome.runtime.sendMessage({ type: 'open-profile', id: pid }), id(name));
    await sleep(1200);
    const tab = context.pages().filter((p) => p.url().startsWith(WA)).at(-1);
    await tab.evaluate((n) => window.mock.setTitle(`(${n}) WhatsApp`), unread);
  }
  await sleep(800);
  const grab = async (file, width, height, prep) => {
    const p = await context.newPage();
    await p.setViewportSize({ width, height });
    await p.goto(ext(file));
    await sleep(500);
    if (prep) await prep(p);
    const buf = await p.screenshot({ type: 'png' });
    await p.close();
    return `data:image/png;base64,${buf.toString('base64')}`;
  };
  shots.popup = await grab('popup.html', 360, 330);
  shots.popupNew = await grab('popup.html', 360, 420, async (p) => {
    await p.getByRole('button', { name: /New profile/ }).click();
    await p.getByLabel('Name').fill('Club');
    await p.getByRole('radio', { name: 'Green' }).click();
    await p.getByRole('radio', { name: '⭐' }).click();
    await sleep(200);
  });
  shots.options = await grab('options.html', 820, 900, (p) => p.evaluate(() => window.scrollTo(0, 430)));
  shots.welcome = await grab('welcome.html', 820, 560);
} finally {
  await env.close();
}

// 2. Compose the store images.
const css = `
  * { box-sizing: border-box; margin: 0; }
  body { width: 1280px; height: 800px; overflow: hidden; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    background: linear-gradient(135deg, #eef0ff 0%, #f6f0ff 55%, #fff6ec 100%); color: #1c1f2a; }
  .wrap { display: flex; align-items: center; gap: 56px; height: 100%; padding: 0 72px; }
  .text { flex: 1; }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 22px; color: #5a4fd8; margin-bottom: 28px; }
  .brand svg { width: 44px; height: 44px; }
  h1 { font-size: 46px; line-height: 1.12; letter-spacing: -0.5px; margin-bottom: 18px; }
  p { font-size: 21px; line-height: 1.45; color: #4b5166; }
  .shot { border-radius: 16px; box-shadow: 0 2px 6px rgba(30,30,70,.08), 0 24px 60px rgba(40,40,90,.18); overflow: hidden; background: #fff; }
  .shot img { display: block; }
  .tabs { display: flex; gap: 6px; padding: 10px 12px 0; background: #dfe3ec; border-radius: 14px 14px 0 0; }
  .tab { display: flex; align-items: center; gap: 8px; padding: 9px 14px; border-radius: 10px 10px 0 0; font-size: 15px; color: #333; background: #eef1f6; width: 220px; white-space: nowrap; overflow: hidden; }
  .tab.active { background: #fff; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  .page { position: relative; height: 330px; background: #fff; border-radius: 0 0 14px 14px; }
  .bar { position: absolute; top: 0; left: 0; right: 0; height: 4px; }
  .label { position: absolute; top: 0; left: 50%; transform: translateX(-50%); color: #fff; font-weight: 600; font-size: 15px; padding: 3px 14px 5px; border-radius: 0 0 11px 11px; }
  .chat { position: absolute; inset: 40px 40px 30px; display: grid; gap: 14px; align-content: start; }
  .msg { height: 34px; border-radius: 10px; background: #f1f3f8; }
`;
const brand = `<div class="brand">${iconSvg.replace('<svg ', '<svg width="44" height="44" ')}ProfileDeck</div>`;
const frame = (body) => `<html><head><style>${css}</style></head><body>${body}</body></html>`;
const scenes = [
  {
    file: 'screenshot-1-profiles.png',
    html: frame(`<div class="wrap"><div class="text">${brand}<h1>All your WhatsApp Web accounts, one Chrome</h1>
      <p>Work, personal, family: every profile stays logged in, each in its own tab. Unread counts at a glance.</p></div>
      <div class="shot"><img src="${shots.popup}" width="400"></div></div>`),
  },
  {
    file: 'screenshot-2-tabs.png',
    html: frame(`<div class="wrap" style="flex-direction:column;justify-content:center;gap:36px">
      <div class="text" style="flex:none;text-align:center">${brand.replace('class="brand"', 'class="brand" style="justify-content:center"')}
      <h1>Always know which account you're in</h1><p>Profile names in tab titles and notifications, a coloured label in the page, and optional tab groups.</p></div>
      <div class="shot" style="width:980px;border-radius:14px">
        <div class="tabs">
          <div class="tab active"><span class="dot" style="background:#9334e6"></span>💼 Work · (3) WhatsApp</div>
          <div class="tab"><span class="dot" style="background:#e8710a"></span>🏠 Family · (1) WhatsApp</div>
          <div class="tab"><span class="dot" style="background:#1a73e8"></span>🙂 Personal · WhatsApp</div>
        </div>
        <div class="page" style="height:260px"><div class="bar" style="background:#9334e6"></div><div class="label" style="background:#9334e6">● 💼 Work</div>
          <div class="chat"><div class="msg" style="width:55%"></div><div class="msg" style="width:38%;justify-self:end;background:#ecebfc"></div><div class="msg" style="width:62%"></div></div></div>
      </div></div>`),
  },
  {
    file: 'screenshot-3-create.png',
    html: frame(`<div class="wrap"><div class="text">${brand}<h1>Add a profile in seconds</h1>
      <p>Pick a name, colour and emoji, open it, and link your phone with the QR code, just like WhatsApp Web.</p></div>
      <div class="shot"><img src="${shots.popupNew}" width="400"></div></div>`),
  },
  {
    file: 'screenshot-4-private.png',
    html: frame(`<div class="wrap"><div class="text">${brand}<h1>Private by design</h1>
      <p>No servers, no tracking, no message access. Each profile's data stays in your browser, and removing a profile deletes it.</p></div>
      <div class="shot"><img src="${shots.options}" width="560"></div></div>`),
  },
];

const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const s of scenes) {
    await page.setContent(s.html);
    await page.screenshot({ path: path.join(OUT, s.file) });
  }
  const tile = await browser.newPage({ viewport: { width: 440, height: 280 } });
  await tile.setContent(`<html><head><style>${css}
    body { width: 440px; height: 280px; display: grid; place-items: center; text-align: center; background: linear-gradient(135deg, #4f5bd5, #7b3fe4); color: #fff; }
    .t { font-size: 34px; font-weight: 750; margin-top: 12px; } .s { font-size: 17px; opacity: .9; margin-top: 6px; }
  </style></head><body><div>${iconSvg.replace('<svg ', '<svg width="92" height="92" ')}<div class="t">ProfileDeck</div><div class="s">Many WhatsApp Web accounts, one Chrome</div></div></body></html>`);
  await tile.screenshot({ path: path.join(OUT, 'promo-small-440x280.png') });
} finally {
  await browser.close();
}
console.log('store assets written to store-assets/');
