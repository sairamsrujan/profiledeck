import { browser } from 'wxt/browser';
import { ACTION_KEY, MAIN_ID, MARKER_KEY, WHATSAPP_ORIGIN, WHATSAPP_URL } from '../shared/constants';
import type { ProfileRuntime } from '../shared/messages';
import type { Verdict } from '../shared/page-events';
import { badgeText, labelOf, type Profile, type State } from '../shared/profiles';

/** What we know about one WhatsApp tab. Kept in storage.session (survives worker restarts). */
export interface TabEntry {
  profile: string;
  unread: number;
  verdict: Verdict | null;
  /** This tab was opened to wipe the profile's data. */
  wipe?: boolean;
}

const KEY = 'tabs';
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

// Read fresh every time: storage.session is in memory and cheap, and this keeps the
// map right even if something else changed it.
async function load(): Promise<Record<string, TabEntry>> {
  return ((await browser.storage.session.get(KEY))[KEY] as Record<string, TabEntry> | undefined) ?? {};
}

function mutate(fn: (t: Record<string, TabEntry>) => boolean | void): Promise<void> {
  const run = queue.then(async () => {
    const t = await load();
    if (fn(t) === false) return;
    await browser.storage.session.set({ [KEY]: t });
    for (const l of listeners) l();
  });
  queue = run.catch(() => undefined);
  return run;
}

export function onTabsChanged(fn: () => void): void {
  listeners.add(fn);
}

export async function getTabs(): Promise<Record<string, TabEntry>> {
  return { ...(await load()) };
}

export function setTab(tabId: number, entry: TabEntry): Promise<void> {
  return mutate((t) => {
    t[tabId] = entry;
  });
}

export function patchTab(tabId: number, patch: Partial<TabEntry>): Promise<void> {
  return mutate((t) => {
    const cur = t[tabId];
    if (!cur) return false;
    const next = { ...cur, ...patch };
    if (JSON.stringify(next) === JSON.stringify(cur)) return false;
    t[tabId] = next;
  });
}

export function forgetTab(tabId: number): Promise<void> {
  return mutate((t) => {
    if (!(tabId in t)) return false;
    delete t[tabId];
  });
}

/** Drop entries for tabs that no longer exist (e.g. after the browser restarted). */
export async function pruneTabs(): Promise<void> {
  const live = new Set((await browser.tabs.query({})).map((t) => String(t.id)));
  await mutate((t) => {
    let changed = false;
    for (const id of Object.keys(t)) {
      if (!live.has(id)) {
        delete t[id];
        changed = true;
      }
    }
    return changed;
  });
}

export function tabIdsOf(all: Record<string, TabEntry>, profile: string, includeWipe = false): number[] {
  return Object.entries(all)
    .filter(([, e]) => e.profile === profile && (includeWipe || !e.wipe))
    .map(([id]) => Number(id));
}

const severity: Record<string, number> = { bad: 3, wait: 2, good: 1, muted: 0 };

export function runtimeOf(state: State, all: Record<string, TabEntry>): Record<string, ProfileRuntime> {
  const out: Record<string, ProfileRuntime> = {};
  for (const p of state.profiles) out[p.id] = { open: false, unread: 0, verdict: null };
  for (const e of Object.values(all)) {
    const r = out[e.profile];
    if (!r || e.wipe) continue;
    r.open = true;
    r.unread = Math.max(r.unread, e.unread);
    if (e.verdict && (!r.verdict || (severity[e.verdict.tone] ?? 0) > (severity[r.verdict.tone] ?? 0))) r.verdict = e.verdict;
  }
  return out;
}

export function profileUrl(id: string, action?: string): string {
  const hash = new URLSearchParams({ [MARKER_KEY]: id });
  if (action) hash.set(ACTION_KEY, action);
  return `${WHATSAPP_URL}#${hash.toString()}`;
}

async function focusTab(id: number): Promise<void> {
  const tab = await browser.tabs.update(id, { active: true });
  if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
}

/**
 * Focus the profile's tab if it has one, otherwise open a new tab for it.
 * With `active: false` an existing tab is left alone and a new one opens in the background.
 */
export async function openProfile(profile: Profile, state: State, opts: { active?: boolean } = {}): Promise<number | undefined> {
  const active = opts.active ?? true;
  const all = await load();
  for (const id of tabIdsOf(all, profile.id)) {
    try {
      const current = await browser.tabs.get(id);
      if (!current.url?.startsWith(WHATSAPP_ORIGIN)) {
        await forgetTab(id); // navigated away from WhatsApp
        continue;
      }
      if (active) await focusTab(id);
      return id;
    } catch {
      await forgetTab(id); // closed without us noticing
    }
  }
  // After a browser restart, restored tabs register only once they load. A tab that
  // hasn't loaded yet still shows the profile in its saved title: use it rather than
  // opening a second tab for the same account.
  const restored = await restoredTabOf(profile, state, all);
  if (restored !== undefined) {
    if (active) await focusTab(restored);
    return restored;
  }
  const tab = await browser.tabs.create({ url: profileUrl(profile.id), active });
  if (tab.id === undefined) return undefined;
  await setTab(tab.id, { profile: profile.id, unread: 0, verdict: null });
  await applyTabOptions(tab.id, profile, state);
  return tab.id;
}

/** An unregistered WhatsApp tab whose title starts with the profile's label. */
async function restoredTabOf(profile: Profile, state: State, all: Record<string, TabEntry>): Promise<number | undefined> {
  if (!state.settings.titlePrefix) return undefined;
  const prefix = `${labelOf(profile)} · `;
  try {
    const tabs = await browser.tabs.query({ url: `${WHATSAPP_ORIGIN}/*` });
    const t = tabs.find((x) => x.id !== undefined && !(String(x.id) in all) && x.title?.startsWith(prefix));
    return t?.id;
  } catch {
    return undefined;
  }
}

/** Tab group and Memory Saver options for one tab. Errors are ignored (tab may be gone). */
export async function applyTabOptions(tabId: number, profile: Profile, state: State): Promise<void> {
  try {
    await browser.tabs.update(tabId, { autoDiscardable: !state.settings.keepAwake });
  } catch {
    /* tab closed */
  }
  if (!state.settings.groupTabs) return;
  try {
    const tab = await browser.tabs.get(tabId);
    const title = labelOf(profile);
    // Reuse the profile's existing group in the same window.
    const groups = await browser.tabGroups.query({ windowId: tab.windowId, title });
    const existing = groups.find((g) => g.color === profile.color);
    if (existing) {
      if (tab.groupId !== existing.id) await browser.tabs.group({ tabIds: [tabId], groupId: existing.id });
      return;
    }
    if (tab.groupId !== undefined && tab.groupId !== -1) {
      // Already in a group the user made: respect it.
      return;
    }
    const groupId = await browser.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
    await browser.tabGroups.update(groupId, { title, color: profile.color, collapsed: false });
  } catch {
    /* tab closed or groups unavailable */
  }
}

/** Keep group titles/colours in step after a rename or recolour. */
export async function refreshGroups(before: Profile, after: Profile): Promise<void> {
  try {
    const groups = await browser.tabGroups.query({ title: labelOf(before) });
    for (const g of groups) {
      if (g.color !== before.color) continue;
      await browser.tabGroups.update(g.id, { title: labelOf(after), color: after.color });
    }
  } catch {
    /* groups unavailable */
  }
}

export async function updateBadge(state: State, all: Record<string, TabEntry>): Promise<void> {
  const rt = runtimeOf(state, all);
  const total = Object.values(rt).reduce((n, r) => n + r.unread, 0);
  const problem = Object.entries(rt).some(([id, r]) => id !== MAIN_ID && r.verdict?.tone === 'bad');
  try {
    if (problem) {
      await browser.action.setBadgeText({ text: '!' });
      await browser.action.setBadgeBackgroundColor({ color: '#d93025' });
    } else {
      await browser.action.setBadgeText({ text: badgeText(total) });
      await browser.action.setBadgeBackgroundColor({ color: '#1a73e8' });
    }
    if (browser.action.setBadgeTextColor) await browser.action.setBadgeTextColor({ color: '#ffffff' });
  } catch {
    /* ignore */
  }
}
