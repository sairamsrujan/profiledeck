import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { leftoversOf, recordScan } from '../background/leftovers';
import {
  createProfile,
  deleteLeftover,
  deleteProfile,
  deletingIds,
  finishWipe,
  isWipeExpected,
  reorderProfiles,
  restoreLeftover,
  updateProfile,
  updateSettings,
} from '../background/profiles';
import { isAllowed, parseRequest, senderKind } from '../background/requests';
import { loadState, updateState, watchState } from '../background/store';
import {
  applyTabOptions,
  forgetTab,
  getTabs,
  onTabsChanged,
  openProfile,
  patchTab,
  pruneTabs,
  runtimeOf,
  setTab,
  tabIdsOf,
  updateBadge,
} from '../background/tabs';
import { MAIN_ID, WHATSAPP_ORIGIN } from '../shared/constants';
import { t } from '../shared/i18n';
import type { Request, Snapshot, TabProfileView } from '../shared/messages';
import type { Profile, State } from '../shared/profiles';
import { isValidProfileId } from '../isolation/naming';

const SESSION_DELETING = 'deleting';

/** WhatsApp tabs our content scripts never reported from (open since before install/update). */
async function unmanagedTabIds(): Promise<number[]> {
  const known = await getTabs();
  const open = await browser.tabs.query({ url: `${WHATSAPP_ORIGIN}/*` });
  return open
    .filter((tab) => tab.status === 'complete' && !tab.discarded)
    .map((tab) => tab.id)
    .filter((id): id is number => id !== undefined && !(String(id) in known));
}

async function snapshot(): Promise<Snapshot> {
  const state = await loadState();
  const deleting = await deletingIds();
  return {
    state,
    runtime: runtimeOf(state, await getTabs()),
    deleting,
    unmanagedTabs: (await unmanagedTabIds()).length,
    leftovers: await leftoversOf(state),
  };
}

async function refreshBadge(): Promise<void> {
  await updateBadge(await loadState(), await getTabs());
}

async function publishDeleting(): Promise<void> {
  // Extension pages watch storage.session to re-render.
  await browser.storage.session.set({ [SESSION_DELETING]: await deletingIds() });
}

/** Open (or focus) a profile unless it is being deleted. */
async function openIfAllowed(p: Profile, state: State, opts?: { active?: boolean }): Promise<boolean> {
  if ((await deletingIds()).includes(p.id)) return false;
  await openProfile(p, state, opts);
  return true;
}

/** Every profile that has no tab yet, in list order; the first one gets the focus. */
async function openAll(): Promise<number> {
  const state = await loadState();
  const rt = runtimeOf(state, await getTabs());
  let opened = 0;
  for (const p of state.profiles) {
    if (rt[p.id]?.open) continue;
    if (await openIfAllowed(p, state, { active: opened === 0 })) opened++;
  }
  return opened;
}

/** Focus the next profile (in list order) that has a tab open, after the current one. */
async function switchToNextProfile(): Promise<void> {
  const state = await loadState();
  const all = await getTabs();
  const open = state.profiles.filter((p) => tabIdsOf(all, p.id).length > 0);
  if (open.length === 0) return;
  const [current] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const currentProfile = current?.id !== undefined ? all[current.id]?.profile : undefined;
  const i = open.findIndex((p) => p.id === currentProfile);
  await openProfile(open[(i + 1) % open.length]!, state);
}

async function handle(msg: Request, sender: { tab?: { id?: number } }): Promise<unknown> {
  const tabId = sender.tab?.id;
  switch (msg.type) {
    // ---------------------------------------------------------------- tabs
    case 'tab-hello': {
      if (tabId === undefined) return null;
      const state = await loadState();
      const id = msg.profile === null ? MAIN_ID : msg.profile;
      if (id !== MAIN_ID && !isValidProfileId(id)) return null;
      const profile = state.profiles.find((p) => p.id === id);
      const all = await getTabs();
      const prev = all[tabId];
      if (prev?.wipe) return null;
      if (!profile) {
        await forgetTab(tabId);
        return null;
      }
      await setTab(tabId, { profile: id, unread: prev?.profile === id ? prev.unread : 0, verdict: prev?.profile === id ? prev.verdict : null });
      await applyTabOptions(tabId, profile, state);
      const view: TabProfileView = {
        profile: { id: profile.id, name: profile.name, color: profile.color, emoji: profile.emoji },
        settings: state.settings,
      };
      return view;
    }
    case 'tab-unread':
      // Already a whole number in range (see background/requests.ts).
      if (tabId !== undefined) await patchTab(tabId, { unread: msg.unread });
      return { ok: true };
    case 'tab-status':
      if (tabId !== undefined) await patchTab(tabId, { verdict: msg.verdict });
      return { ok: true };
    case 'wipe-check':
      return { ok: tabId !== undefined && (await isWipeExpected(msg.profile)) };
    case 'wipe-done': {
      const all = await getTabs();
      if (tabId === undefined || !all[tabId]?.wipe || all[tabId]?.profile !== msg.result?.profile) return { ok: false };
      await finishWipe(tabId, msg.result);
      return { ok: true };
    }
    case 'tab-inventory':
      if (tabId !== undefined) await recordScan(msg.takenAt, msg.owners);
      return { ok: true };

    // ---------------------------------------------------------------- pages
    case 'get-snapshot':
      return snapshot();
    case 'open-profile': {
      const state = await loadState();
      const p = state.profiles.find((x) => x.id === msg.id);
      if (!p) return { ok: false, error: 'no-such-profile' };
      if (!(await openIfAllowed(p, state))) return { ok: false, error: 'already-deleting' };
      return { ok: true };
    }
    case 'open-all':
      return { ok: true, opened: await openAll() };
    case 'create-profile':
      return createProfile(msg.draft);
    case 'update-profile':
      await updateProfile(msg.id, msg.draft);
      return { ok: true };
    case 'reorder-profiles':
      await reorderProfiles(msg.ids);
      return { ok: true };
    case 'delete-profile': {
      const result = await deleteProfile(msg.id, () => void publishDeleting());
      const ok = !result.error && result.blocked.length === 0;
      return { ok, result, error: ok ? undefined : result.error ?? 'blocked' };
    }
    case 'restore-leftover':
      return restoreLeftover(msg.id);
    case 'delete-leftover': {
      const result = await deleteLeftover(msg.id, () => void publishDeleting());
      const ok = !result.error && result.blocked.length === 0;
      return { ok, result, error: ok ? undefined : result.error ?? 'blocked' };
    }
    case 'update-settings':
      await updateSettings(msg.patch);
      return { ok: true };
    case 'reload-unmanaged':
      for (const id of await unmanagedTabIds()) await browser.tabs.reload(id).catch(() => undefined);
      return { ok: true };
    case 'mark-welcomed':
      await updateState((s) => {
        s.welcomed = true;
      });
      return { ok: true };
    default:
      return { ok: false, error: 'unknown-message' };
  }
}

export default defineBackground(() => {
  const extensionBase = browser.runtime.getURL('/');
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (!raw || typeof raw !== 'object' || typeof (raw as { type?: unknown }).type !== 'string') return false;
    // Only our own pages and content scripts can reach this listener (no
    // externally_connectable), but check the sender's extension id anyway.
    if (sender.id !== browser.runtime.id) return false;
    // Then the shape of the message and whether this sender may send it.
    const msg = parseRequest(raw);
    if (!msg) {
      sendResponse({ ok: false, error: 'invalid-message' });
      return false;
    }
    const kind = senderKind(sender, extensionBase);
    if (!kind || !isAllowed(msg.type, kind)) {
      sendResponse({ ok: false, error: 'forbidden' });
      return false;
    }
    handle(msg, sender).then(sendResponse, (err: unknown) =>
      sendResponse({ ok: false, error: String((err as Error)?.message ?? err) }),
    );
    return true; // async response
  });

  browser.tabs.onRemoved.addListener((tabId) => void forgetTab(tabId));
  // A profile tab that leaves WhatsApp is no longer that profile's tab. (Without the
  // "tabs" permission, tab.url is only visible for web.whatsapp.com.)
  browser.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== 'complete' || tab.url?.startsWith(WHATSAPP_ORIGIN)) return;
    void getTabs().then((all) => (String(tabId) in all ? forgetTab(tabId) : undefined));
  });
  onTabsChanged(() => void refreshBadge());
  watchState(() => void refreshBadge());

  browser.commands.onCommand.addListener(async (command) => {
    if (command === 'next-profile') return switchToNextProfile();
    const m = /^open-profile-(\d)$/.exec(command);
    if (!m) return;
    const state = await loadState();
    const p = state.profiles[Number(m[1]) - 1];
    if (p) await openIfAllowed(p, state);
  });

  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    const state = await loadState();
    if (reason === 'install') {
      // The Main profile's default name, in the browser's language.
      const name = t('mainTag');
      await updateState((s) => {
        const main = s.profiles.find((p) => p.id === MAIN_ID);
        if (main && main.name === 'Main' && name && name !== 'mainTag') main.name = name;
      });
    }
    if (reason === 'install' && !state.welcomed) {
      await browser.tabs.create({ url: browser.runtime.getURL('/welcome.html') });
    }
  });

  // On start-up (and after the worker restarts) forget closed tabs.
  void pruneTabs().then(refreshBadge);
  void publishDeleting();
});
