/*
 * Isolated-world helper in the top WhatsApp frame. The MAIN-world script can't use
 * extension APIs, so this one:
 *  - gives it the extension's base URL (for the worker prelude)
 *  - registers the tab's profile with the background and passes back its name
 *  - prefixes the tab title, reports the unread count from the title
 *  - shows the in-page profile label and the profile's tab icon
 *  - relays the health verdict and the result of a wipe
 *  - keeps a copy of the profile's name next to its data and reports which
 *    profiles have data in this browser (counts only), so earlier profiles can be
 *    restored or cleaned up
 */
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { PageBadge } from '../page/badge';
import { metaKey, scanStorage } from '../page/inventory';
import { drawIcon, TabIcon } from '../page/tab-icon';
import { MAIN_ID } from '../shared/constants';
import { HALT_KEYS, type HaltStrings } from '../shared/halt-text';
import type { Request, TabProfileView } from '../shared/messages';
import { PageEvent, parseDetail, type ProfileInfo, type Verdict, type WipeResult } from '../shared/page-events';
import { labelOf, migrate, unreadFromTitle } from '../shared/profiles';

function send(msg: Request): Promise<unknown> {
  try {
    return browser.runtime.sendMessage(msg).catch(() => null);
  } catch {
    // The extension was updated or reloaded: this copy of the script is orphaned.
    return Promise.resolve(null);
  }
}

/** "💼 Work · " → "💼 Work". */
function labelOnly(prefix: string): string {
  return prefix.endsWith(' · ') ? prefix.slice(0, -3) : prefix.trimEnd();
}

function emit(type: string, detail: unknown) {
  document.dispatchEvent(new CustomEvent(type, { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }));
}

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  runAt: 'document_start',
  allFrames: false,
  main() {
    const base = browser.runtime.getURL('/');
    const sendBase = () => emit(PageEvent.ext, base);
    document.addEventListener(PageEvent.needExt, sendBase);
    sendBase();

    // Translations for the pages shown instead of WhatsApp (the MAIN world has no chrome.i18n).
    const sendStrings = () => {
      try {
        const strings: HaltStrings['strings'] = {};
        for (const k of HALT_KEYS) strings[k] = browser.i18n.getMessage(k, ['{0}']) || undefined;
        emit(PageEvent.strings, { lang: browser.i18n.getUILanguage(), strings } satisfies HaltStrings);
      } catch {
        /* extension reloaded: the page keeps English */
      }
    };
    document.addEventListener(PageEvent.needStrings, sendStrings);
    sendStrings(); // in case the page stopped itself before this script was listening

    let pageProfile: string | null | undefined; // undefined until the page announced itself
    let view: TabProfileView | null = null;
    let answered = false; // the background replied to tab-hello
    let verdict: Verdict | null = null;
    let profileCount = 1;
    let halted = false;
    let unread = 0;
    const badge = new PageBadge();
    const icon = new TabIcon();

    // ------------------------------------------------------------ profile
    async function hello(profile: string | null) {
      view = (await send({ type: 'tab-hello', profile })) as TabProfileView | null;
      answered = true;
      apply();
      scheduleScan();
    }

    function updateIcon() {
      const p = view?.profile;
      const want = p && p.id !== MAIN_ID && view!.settings.tabIcon;
      icon.set(want ? drawIcon({ color: p.color, emoji: p.emoji, name: p.name, unread: unread > 0 }) : null);
    }

    /** A copy of the profile's name, colour and emoji next to its data (for restore after a reinstall). */
    function saveMeta() {
      const p = view?.profile;
      if (!p || p.id === MAIN_ID || p.id !== pageProfile) return;
      const v = JSON.stringify({ name: p.name, color: p.color, emoji: p.emoji });
      try {
        if (localStorage.getItem(metaKey(p.id)) !== v) localStorage.setItem(metaKey(p.id), v);
      } catch {
        /* storage full or disabled */
      }
    }

    // Once per page load, after WhatsApp has settled: which profiles have data here.
    let scanTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleScan() {
      if (scanTimer !== undefined || halted) return;
      scanTimer = setTimeout(() => {
        const takenAt = Date.now();
        void scanStorage().then((owners) => send({ type: 'tab-inventory', takenAt, owners }));
      }, 4000);
    }

    function apply() {
      if (halted) return;
      const info: ProfileInfo = {
        name: view?.profile.name ?? '',
        notificationLabel: view && view.settings.notificationPrefix && (profileCount > 1 || view.profile.id !== MAIN_ID) ? labelOf(view.profile) : null,
      };
      emit(PageEvent.info, info);
      saveMeta();
      fixTitle();
      updateIcon();
      badge.update({
        view,
        verdict,
        profileCount,
        // Only "unknown" once the background has said so (no red flash while it answers).
        known: view !== null || !answered || pageProfile == null,
        pageProfile: pageProfile ?? null,
      });
    }

    // The page's profile and mode are decided before any WhatsApp code runs, and the
    // first announcement is that one: later ones (repeats, or anything WhatsApp's own
    // scripts might dispatch) can't change them.
    let announced = false;
    document.addEventListener(PageEvent.profile, (e) => {
      const d = parseDetail<{ profile: string | null; frame: string; mode: string }>(e);
      if (!d || d.frame !== 'top' || announced) return;
      announced = true;
      // Error and wipe pages are not profile tabs: no title, label or registration.
      if (d.mode === 'wipe' && d.profile) {
        // Only wipes the extension started may delete anything (not a crafted link).
        void send({ type: 'wipe-check', profile: d.profile }).then((r) =>
          emit(PageEvent.wipeGo, (r as { ok?: boolean } | null)?.ok ? 'go' : 'denied'),
        );
      }
      if (d.mode !== 'run') {
        halted = true;
        badge.update({ view: null, verdict: null, profileCount, known: true, pageProfile: null, hidden: true });
        return;
      }
      pageProfile = d.profile;
      void hello(d.profile);
    });
    // In case the MAIN-world script announced itself before this script ran.
    emit(PageEvent.hello, '');

    // Names, colours and settings can change while the tab is open.
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.state) return;
      const s = migrate(changes.state.newValue);
      profileCount = s.profiles.length;
      if (!view) return;
      const p = s.profiles.find((x) => x.id === view!.profile.id);
      if (!p) return; // being deleted; the tab is about to close
      view = { profile: { id: p.id, name: p.name, color: p.color, emoji: p.emoji }, settings: s.settings };
      apply();
    });
    void browser.storage.local.get('state').then((r) => {
      profileCount = migrate(r.state).profiles.length;
      apply();
    });

    // ------------------------------------------------------------ health
    document.addEventListener(PageEvent.status, (e) => {
      const v = parseDetail<Verdict>(e);
      if (!v) return;
      verdict = v;
      void send({ type: 'tab-status', verdict: v });
      apply();
    });

    document.addEventListener(PageEvent.wipeDone, (e) => {
      const r = parseDetail<WipeResult>(e);
      if (r) void send({ type: 'wipe-done', result: r });
    });

    // ------------------------------------------------------------ title
    // Every prefix this tab has used (names can change), so a stale or doubled
    // prefix is always removed before the current one is added.
    const used = new Set<string>();
    let lastUnread = -1;
    function stripOurs(title: string): string {
      let t = title;
      for (let changed = true; changed; ) {
        changed = false;
        for (const p of used) {
          if (!p) continue;
          if (t.startsWith(p)) {
            t = t.slice(p.length);
            changed = true;
          } else if (t === p.trimEnd() || t === labelOnly(p)) {
            // Our title for an empty page title ("💼 Work"), or a prefix with nothing
            // after it, which document.title reads back trimmed ("💼 Work ·").
            t = '';
            changed = true;
          }
        }
      }
      return t;
    }
    function fixTitle() {
      const current = document.title;
      const original = stripOurs(current);
      const wantPrefix =
        view && view.settings.titlePrefix && (view.profile.id !== MAIN_ID || profileCount > 1) ? `${labelOf(view.profile)} · ` : '';
      if (wantPrefix) used.add(wantPrefix);
      // With no page title, show just the label: "💼 Work", not a dangling "💼 Work ·".
      const want = original ? wantPrefix + original : labelOnly(wantPrefix);
      if (current !== want) document.title = want;
      unread = unreadFromTitle(original);
      if (unread !== lastUnread && view) {
        lastUnread = unread;
        void send({ type: 'tab-unread', unread });
        updateIcon();
      }
    }
    const observer = new MutationObserver(() => {
      if (halted) return;
      fixTitle();
      icon.apply(); // WhatsApp changes its icon links (e.g. for unread): keep ours.
    });
    const watch = () => {
      const head = document.head ?? document.documentElement;
      if (!head) return;
      observer.observe(head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['href', 'rel'] });
      fixTitle();
      icon.apply();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
    else watch();
  },
});
