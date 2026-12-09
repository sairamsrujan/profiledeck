/*
 * Lifecycle suite: drives the real popup, settings and welcome pages against the
 * mock WhatsApp, and checks what the background does with tabs, groups, badges,
 * titles, notifications and profile removal.
 */
import { pathToFileURL } from 'node:url';
import { diag, eq, launch, m, makeRunner, ok, sleep, until, WA } from './lib.mjs';

export async function runLifecycle() {
  const env = await launch();
  const { context, sw, extId } = env;
  const { check, section, results } = makeRunner();
  const ext = (p) => `chrome-extension://${extId}/${p}`;
  const bg = (fn, arg) => sw.evaluate(fn, arg);
  const state = () => bg(async () => (await chrome.storage.local.get('state')).state);
  const tabsOf = () => bg(async () => (await chrome.storage.session.get('tabs')).tabs ?? {});
  const waPages = () => context.pages().filter((p) => p.url().startsWith(WA));
  const ICON = '/favicon/1x/favicon/v4/'; // the mock site's own icon link
  const snapshot = async () => {
    const p = await context.newPage();
    await p.goto(ext('options.html'));
    const r = await p.evaluate(() => chrome.runtime.sendMessage({ type: 'get-snapshot' }));
    await p.close();
    return r;
  };
  const pageOf = async (profileId) => {
    for (const p of waPages()) {
      try {
        if ((await diag(p))?.profile === profileId) return p;
      } catch {
        /* navigating */
      }
    }
    return null;
  };
  const openPopup = async () => {
    const p = await context.newPage();
    await p.goto(ext('popup.html'));
    await p.getByRole('button', { name: /New profile/ }).waitFor();
    return p;
  };

  try {
    console.log('Lifecycle suite');

    section('First run');
    await check('the welcome page opens on install', async () => {
      await until(() => context.pages().some((p) => p.url() === ext('welcome.html')), { what: 'welcome tab' });
    });
    await check('state starts with only the Main profile', async () => {
      const s = await state();
      eq(s.profiles.map((p) => p.id), ['main']);
    });

    section('Create and open from the popup');
    let workId = null;
    let work = null;
    {
      const popup = await openPopup();
      await popup.getByRole('button', { name: /New profile/ }).click();
      await popup.getByLabel('Name').fill('Work');
      await popup.getByRole('radio', { name: '💼' }).click();
      await popup.getByRole('radio', { name: 'Purple' }).click();
      const before = waPages().length;
      await popup.getByRole('button', { name: 'Create and open' }).click();
      await check('a new WhatsApp tab opens for the profile', async () => {
        await until(() => waPages().length === before + 1, { what: 'new WhatsApp tab' });
        const s = await state();
        const p = s.profiles.find((x) => x.name === 'Work');
        ok(p, 'profile not saved: ' + JSON.stringify(s.profiles));
        eq([p.emoji, p.color], ['💼', 'purple'], 'emoji/colour');
        workId = p.id;
      });
      work = waPages().at(-1);
      await work.waitForFunction(() => !!window.mock);
      await check('the tab runs in the new profile, marker removed', async () => {
        eq((await diag(work)).profile, workId);
        ok(!work.url().includes('wamp'), work.url());
      });
      await check('the tab title starts with the profile label', async () => {
        await until(async () => (await work.title()).startsWith('💼 Work · '), { what: 'title prefix' });
      });
      await check("the tab icon shows the profile instead of WhatsApp's", async () => {
        // (Headless Chromium never fills in tab.favIconUrl, so the check stays at the page's links.)
        await until(async () => (await m(work, 'iconHrefs')).every((h) => h.startsWith('data:image/png')), { what: 'icon link taken over' });
      });
      await check('the background tracks the tab', async () => {
        const t = await tabsOf();
        ok(Object.values(t).some((e) => e.profile === workId), JSON.stringify(t));
      });
      await check('profile tabs are kept from being discarded (default setting)', async () => {
        const v = await bg(async (id) => {
          const t = (await chrome.storage.session.get('tabs')).tabs;
          const tabId = Number(Object.keys(t).find((k) => t[k].profile === id));
          return (await chrome.tabs.get(tabId)).autoDiscardable;
        }, workId);
        eq(v, false, 'autoDiscardable');
      });
    }

    await check('opening it again focuses the same tab (no duplicates)', async () => {
      const popup = await openPopup();
      const before = waPages().length;
      await popup.getByRole('button', { name: /^Open Work/ }).click();
      await sleep(600);
      eq(waPages().length, before, 'WhatsApp tab count');
    });

    await check('a profile tab that leaves WhatsApp is forgotten; Open makes a new one', async () => {
      const extra = await openPopup();
      const before = waPages().length;
      // Open a second profile, navigate its tab away, then open it again.
      await extra.getByRole('button', { name: /New profile/ }).click();
      await extra.getByLabel('Name').fill('Temp');
      await extra.getByRole('button', { name: 'Create and open' }).click();
      await until(() => waPages().length === before + 1, { what: 'Temp tab' });
      const temp = waPages().at(-1);
      const tempId = (await state()).profiles.find((p) => p.name === 'Temp').id;
      await temp.goto(`chrome-extension://${extId}/privacy.html`);
      await until(async () => !Object.values(await tabsOf()).some((e) => e.profile === tempId), { what: 'Temp tab forgotten' });
      const p2 = await openPopup();
      await p2.getByRole('button', { name: /^Open Temp/ }).click();
      await until(() => waPages().length === before + 1, { what: 'new Temp tab' });
      // Clean up so later checks see the same tabs as before.
      for (const p of waPages().slice(before)) await p.close();
      await temp.close();
      const del = await context.newPage();
      await del.goto(ext('options.html'));
      await del.evaluate((id) => chrome.runtime.sendMessage({ type: 'delete-profile', id }), tempId);
      await del.close();
    });

    section('Unread counts, badge, notifications');
    const quietIcon = (await m(work, 'iconHrefs'))[0];
    await m(work, 'setTitle', '(3) WhatsApp');
    await check('the tab icon gets an unread dot', async () => {
      await until(async () => {
        const h = (await m(work, 'iconHrefs'))[0];
        return h.startsWith('data:image/png') && h !== quietIcon;
      }, { what: 'unread icon' });
    });
    await check('unread count from the title reaches the toolbar badge', async () => {
      await until(async () => (await bg(() => chrome.action.getBadgeText({}))) === '3', { what: 'badge "3"' });
      ok((await work.title()).startsWith('💼 Work · (3)'), await work.title());
    });
    await check('the popup shows the unread count', async () => {
      const popup = await openPopup();
      await popup.getByText('Open · 3 unread').waitFor({ timeout: 3000 });
      await popup.close();
    });
    await check('notification titles get the profile label', async () => {
      const r = await m(work, 'notifyCheck');
      eq(r.title, '💼 Work · New message');
    });
    await check('an empty page title shows just the profile label, without doubling it', async () => {
      // document.title trims the trailing space of "💼 Work · ", which once made the
      // prefix unrecognisable and doubled it (seen on the live login page, 2026-12-09).
      try {
        await m(work, 'setTitle', '');
        await until(async () => (await work.title()) === '💼 Work', { what: 'label-only title' });
        await sleep(300);
        eq(await work.title(), '💼 Work', 'title after it settled');
      } finally {
        await m(work, 'setTitle', '(3) WhatsApp');
        await until(async () => (await work.title()) === '💼 Work · (3) WhatsApp', { what: 'title restored' });
      }
    });

    section('Worker health');
    await check('the backend worker starts isolated and the verdict reaches the background', async () => {
      const id = await m(work, 'startWorker', 'module', 'WAWebBackendWorker-x');
      await until(async () => (await m(work, 'workerState', id)).state === 'ready', { what: 'worker ready' });
      await until(async () => Object.values(await tabsOf()).some((e) => e.profile === workId && e.verdict?.tone === 'good'), {
        what: 'good verdict in background',
      });
    });

    await check('a second tab of the same profile is reported as "open elsewhere", not as a problem', async () => {
      const twin = await context.newPage();
      try {
        await twin.goto(WA + '/#wamp=' + workId);
        await twin.waitForFunction(() => !!window.mock);
        const id = await m(twin, 'startWorker', 'module', 'WAWebBackendWorker-x');
        await until(async () => (await m(twin, 'workerState', id)).state === 'ready', { what: 'second tab worker ready' });
        // WhatsApp's kill-switch lock moved to the new tab; the first tab is told so.
        await until(async () => Object.values(await tabsOf()).some((e) => e.profile === workId && e.verdict?.code === 'elsewhere'), {
          what: 'elsewhere verdict for the first tab',
        });
        eq(
          Object.values(await tabsOf()).filter((e) => e.verdict?.tone === 'bad').length,
          0,
          'tabs with a bad verdict',
        );
        ok((await bg(() => chrome.action.getBadgeText({}))) !== '!', 'toolbar badge shows a problem');
      } finally {
        await twin.close();
      }
    });

    section('Rename, Main tab, groups');
    await check('renaming updates the open tab title', async () => {
      const popup = await openPopup();
      await popup.getByRole('button', { name: 'More actions for Work' }).click();
      await popup.getByRole('menuitem', { name: /Rename/ }).click();
      await popup.getByLabel('Name').fill('Office');
      await popup.getByRole('button', { name: 'Save' }).click();
      await until(async () => (await work.title()).startsWith('💼 Office · (3)'), { what: 'renamed title' });
      await popup.close();
    });
    let main = null;
    await check('a plain WhatsApp tab is Main and shows the Main label', async () => {
      main = await context.newPage();
      await main.goto(WA + '/');
      await main.waitForFunction(() => !!window.mock);
      eq((await diag(main)).profile, 'main');
      await until(async () => (await main.title()).startsWith('Main · '), { what: 'Main title prefix' });
      eq(await m(main, 'iconHrefs'), [ICON], "Main keeps WhatsApp's own icon");
    });
    await m(main, 'idbWrite', 'wawc', 'main-data');
    await m(work, 'idbWrite', 'wawc', 'work-data');
    await check('turning on tab groups groups the profile tab with its name and colour', async () => {
      const settings = await context.newPage();
      await settings.goto(ext('options.html'));
      await settings.getByRole('switch', { name: 'Group tabs by profile' }).check();
      const g = await until(
        () =>
          bg(async (id) => {
            const t = (await chrome.storage.session.get('tabs')).tabs;
            const tabId = Number(Object.keys(t).find((k) => t[k].profile === id));
            const tab = await chrome.tabs.get(tabId);
            if (tab.groupId === -1) return null;
            const g = await chrome.tabGroups.get(tab.groupId);
            return { title: g.title, color: g.color };
          }, workId),
        { what: 'tab group' },
      );
      eq(g, { title: '💼 Office', color: 'purple' });
      await settings.close();
    });
    await check("turning off the profile icon brings back WhatsApp's own", async () => {
      const settings = await context.newPage();
      await settings.goto(ext('options.html'));
      const sw = settings.getByRole('switch', { name: 'Profile icon on tabs' });
      await sw.uncheck();
      await until(async () => JSON.stringify(await m(work, 'iconHrefs')) === JSON.stringify([ICON]), { what: 'original icon back' });
      await sw.check();
      await until(async () => (await m(work, 'iconHrefs')).every((h) => h.startsWith('data:image/png')), { what: 'profile icon again' });
      await settings.close();
    });

    section('Safety');
    await check('WhatsApp tabs that predate the extension are flagged and can be reloaded', async () => {
      // Simulate a tab opened before install: forget the Main tab's registration.
      await bg(async () => {
        const t = (await chrome.storage.session.get('tabs')).tabs;
        for (const k of Object.keys(t)) if (t[k].profile === 'main') delete t[k];
        await chrome.storage.session.set({ tabs: t });
      });
      const popup = await openPopup();
      await popup.getByText(/not protected yet/).waitFor({ timeout: 3000 });
      await popup.getByRole('button', { name: 'Reload them now' }).click();
      await until(async () => Object.values(await tabsOf()).some((e) => e.profile === 'main'), { what: 'Main tab registered again' });
      await main.waitForFunction(() => !!window.mock);
      await popup.close();
    });
    await check('after a browser restart, Open reuses the restored tab instead of opening a second one', async () => {
      // A restored tab that hasn't loaded yet isn't registered; only its saved title says which profile it is.
      const saved = await bg(async (id) => {
        const t = (await chrome.storage.session.get('tabs')).tabs;
        const k = Object.keys(t).find((x) => t[x].profile === id);
        const entry = t[k];
        delete t[k];
        await chrome.storage.session.set({ tabs: t });
        return { k, entry };
      }, workId);
      try {
        await main.bringToFront();
        const popup = await openPopup();
        const before = waPages().length;
        await popup.getByRole('button', { name: /^Open Office/ }).click();
        await until(() => bg(async (k) => (await chrome.tabs.get(Number(k))).active, saved.k), { what: 'Office tab focused' });
        await sleep(300);
        eq(waPages().length, before, 'WhatsApp tab count');
      } finally {
        await bg(async ({ k, entry }) => {
          const t = (await chrome.storage.session.get('tabs')).tabs;
          t[k] = entry;
          await chrome.storage.session.set({ tabs: t });
        }, saved);
      }
    });
    await check('an invalid profile in the address stops the page', async () => {
      const bad = await context.newPage();
      try {
        await bad.goto(WA + '/#wamp=NOT_VALID', { waitUntil: 'commit' });
        await until(async () => (await bad.evaluate(() => document.title).catch(() => '')) === 'Profile error', { what: 'halt page' });
        eq(await bad.evaluate(() => typeof window.mock), 'undefined', 'site scripts must not run');
        // The extension sends translations (as it does in a non-English Chrome); the page switches to them.
        await bad.evaluate(() =>
          document.dispatchEvent(
            new CustomEvent('wamp:strings', {
              detail: JSON.stringify({ lang: 'es', strings: { haltProfileErrorTitle: 'Error de perfil', haltInvalidAddress: 'Perfil no válido ({0}).' } }),
            }),
          ),
        );
        await until(async () => (await bad.evaluate(() => document.title)) === 'Error de perfil', { what: 'translated halt page' });
        const text = await bad.evaluate(() => [document.documentElement.lang, document.body.innerText]);
        eq(text[0], 'es', 'lang');
        ok(text[1].includes('Perfil no válido (NOT_VALID).'), 'translated line with its value: ' + text[1]);
        await sleep(300);
        eq(Object.values(await tabsOf()).filter((e) => e.profile === 'main').length, 1, 'registered Main tabs (halt page must not count)');
      } finally {
        await bad.close();
      }
    });

    section('Messages from the page are checked');
    // Scripts in the WhatsApp page can dispatch the same DOM events the isolation
    // script uses to talk to the bridge. The background must not store whatever they say.
    const workEntry = async () => Object.values(await tabsOf()).find((e) => e.profile === workId && !e.wipe);
    const dispatch = (page, type, detail) =>
      page.evaluate(([t, d]) => document.dispatchEvent(new CustomEvent(t, { detail: JSON.stringify(d) })), [type, detail]);
    await check('a health report with an unknown tone or code is rejected', async () => {
      const before = (await workEntry()).verdict;
      ok(before, 'the Work tab has a verdict');
      await dispatch(work, 'wamp:status', { tone: 'evil', code: 'ok' });
      await dispatch(work, 'wamp:status', { tone: 'good', code: 'pwned' });
      await sleep(400);
      eq((await workEntry()).verdict, before, 'stored verdict');
    });
    await check('an oversized health report is cut to the limit', async () => {
      const before = (await workEntry()).verdict;
      try {
        await dispatch(work, 'wamp:status', { ...before, detail: 'x'.repeat(100000) });
        const v = await until(async () => {
          const d = (await workEntry()).verdict?.detail;
          return d ? d.length : 0;
        }, { what: 'stored detail' });
        eq(v, 300, 'stored detail length');
      } finally {
        // Put the page's own verdict back for the checks that follow.
        await dispatch(work, 'wamp:status', before);
        await until(async () => JSON.stringify((await workEntry()).verdict) === JSON.stringify(before), { what: 'verdict restored' });
      }
    });
    await check('a second profile announcement from the page is ignored (the first one wins)', async () => {
      const title = await work.title();
      await dispatch(work, 'wamp:profile', { profile: 'pfake123', frame: 'top', mode: 'run' });
      await dispatch(work, 'wamp:profile', { profile: workId, frame: 'top', mode: 'wipe' });
      await sleep(600);
      ok(await workEntry(), 'the Work tab is still registered to its profile');
      eq(await work.title(), title, 'tab title');
      eq(await work.evaluate(() => typeof window.mock), 'object', 'WhatsApp (mock) still running');
      eq((await state()).profiles.some((p) => p.id === workId), true, 'Work profile still exists');
    });

    section('Open all, and profiles from an earlier install');
    const ctl = await context.newPage();
    await ctl.goto(ext('options.html'));
    const msg = (x) => ctl.evaluate((m2) => chrome.runtime.sendMessage(m2), x);
    const home = await msg({ type: 'create-profile', draft: { name: 'Home', color: 'green', emoji: '🏠' } });
    const shop = await msg({ type: 'create-profile', draft: { name: 'Shop', color: 'orange', emoji: '' } });
    await check('"Open all" opens every profile that has no tab yet', async () => {
      const popup = await openPopup();
      const before = waPages().length;
      await popup.getByRole('button', { name: 'Open all' }).click();
      await until(() => waPages().length === before + 2, { what: 'two new tabs' });
      await until(async () => {
        const t = Object.values(await tabsOf());
        return [home.id, shop.id].every((id) => t.some((e) => e.profile === id));
      }, { what: 'both tabs registered' });
    });
    {
      const homePage = await until(() => pageOf(home.id), { what: 'Home tab' });
      const shopPage = await until(() => pageOf(shop.id), { what: 'Shop tab' });
      await m(homePage, 'idbWrite', 'wawc', 'home-data');
      await m(shopPage, 'lsSet', 'last-wid', 'shop');
      await m(shopPage, 'opfsWrite', 'shop.bin', 'shop-file');
      await sleep(300);
      await homePage.close();
      await shopPage.close();
    }
    // As after a reinstall: the list no longer has them, but their data is still there.
    await bg(async (ids) => {
      const s = (await chrome.storage.local.get('state')).state;
      s.profiles = s.profiles.filter((p) => !ids.includes(p.id));
      await chrome.storage.local.set({ state: s });
    }, [home.id, shop.id]);
    await main.reload();
    await main.waitForFunction(() => !!window.mock);
    await check('a WhatsApp tab finds their data, with the saved names', async () => {
      const left = await until(
        async () => {
          const l = (await msg({ type: 'get-snapshot' })).leftovers;
          return l.length === 2 ? l : null;
        },
        { timeout: 12000, what: 'two leftovers' },
      );
      eq(
        left.map((l) => [l.id, l.name, l.color, l.emoji]).sort(),
        [[home.id, 'Home', 'green', '🏠'], [shop.id, 'Shop', 'orange', '']].sort(),
      );
    });
    await check('the popup points to them', async () => {
      const popup = await openPopup();
      await popup.getByText(/aren't in your list/).waitFor({ timeout: 3000 });
      await popup.close();
    });
    await check('Restore brings a profile back, still holding its data', async () => {
      await ctl.reload();
      await ctl.getByRole('listitem').filter({ hasText: 'Home' }).getByRole('button', { name: 'Restore' }).click();
      await until(async () => (await state()).profiles.some((p) => p.id === home.id && p.name === 'Home' && p.color === 'green'), {
        what: 'Home back in the list',
      });
      const before = waPages().length;
      await msg({ type: 'open-profile', id: home.id });
      await until(() => waPages().length === before + 1, { what: 'Home tab' });
      const again = waPages().at(-1);
      await again.waitForFunction(() => !!window.mock);
      eq(await m(again, 'idbRead', 'wawc'), 'home-data');
      await again.close();
    });
    await check("Delete data removes a leftover profile's data for good", async () => {
      const row = ctl.getByRole('listitem').filter({ hasText: 'Shop' });
      await row.getByRole('button', { name: 'Delete data' }).click();
      await row.getByRole('button', { name: 'Delete for good' }).click();
      // While it's being deleted the profile stays listed (marked as deleting); then it's gone.
      await until(async () => (await msg({ type: 'get-snapshot' })).leftovers.length === 0, { timeout: 15000, what: 'no leftovers' });
      const inv = (await diag(main)).inventory.owners;
      ok(!inv[shop.id], 'data left behind: ' + JSON.stringify(inv[shop.id]));
      ok(inv[home.id], 'Home data must stay');
    });
    await ctl.close();

    section('Remove a profile');
    await check('removing closes its tab, wipes its data and drops it from the list', async () => {
      const popup = await openPopup();
      await popup.getByRole('button', { name: 'More actions for Office' }).click();
      await popup.getByRole('menuitem', { name: /Remove profile/ }).click();
      await popup.getByRole('button', { name: 'Remove', exact: true }).click();
      await until(async () => !(await state()).profiles.some((p) => p.id === workId), { timeout: 20000, what: 'profile removed' });
      ok(!(await snapshot()).leftovers.some((l) => l.id === workId), 'removed profile listed as leftover');
      ok(work.isClosed(), 'profile tab still open');
      const inv = (await diag(main)).inventory.owners;
      ok(!inv[workId], 'data left behind: ' + JSON.stringify(inv[workId]));
      eq(await m(main, 'idbRead', 'wawc'), 'main-data', 'Main untouched');
      await until(async () => Object.values(await tabsOf()).every((e) => e.profile !== workId), { what: 'tab map cleaned' });
    });
    await check('no wipe tab is left open', async () => {
      await until(() => waPages().length === 1, { what: 'only the Main tab left' });
    });
    await check('the badge clears when nothing is unread', async () => {
      await until(async () => (await bg(() => chrome.action.getBadgeText({}))) === '', { what: 'empty badge' });
    });
  } finally {
    await env.close();
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await runLifecycle();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}
