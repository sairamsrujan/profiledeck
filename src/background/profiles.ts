import { browser } from 'wxt/browser';
import { MAIN_ID } from '../shared/constants';
import { t } from '../shared/i18n';
import type { ProfileDraft } from '../shared/messages';
import type { WipeResult } from '../shared/page-events';
import {
  cleanEmoji,
  cleanName,
  isProfileColor,
  MAX_PROFILES,
  newProfileId,
  nextColor,
  nextName,
  type Profile,
  type Settings,
} from '../shared/profiles';
import { forgetFound, leftoversOf } from './leftovers';
import { loadState, updateState } from './store';
import { applyTabOptions, forgetTab, getTabs, profileUrl, refreshGroups, setTab, tabIdsOf } from './tabs';

export async function createProfile(draft: Partial<ProfileDraft>): Promise<Profile> {
  return updateState((s) => {
    const others = s.profiles.filter((p) => p.id !== MAIN_ID);
    if (others.length >= MAX_PROFILES) throw new Error('too-many-profiles');
    const p: Profile = {
      id: newProfileId(s.profiles.map((x) => x.id)),
      name: cleanName(draft.name) || nextName(s.profiles, t('profileBaseName')),
      color: isProfileColor(draft.color) ? draft.color : nextColor(s.profiles),
      emoji: cleanEmoji(draft.emoji),
      createdAt: Date.now(),
    };
    s.profiles.push(p);
    return p;
  });
}

export async function updateProfile(id: string, draft: Partial<ProfileDraft>): Promise<void> {
  const before = (await loadState()).profiles.find((p) => p.id === id);
  if (!before) throw new Error('no-such-profile');
  const after = await updateState((s) => {
    const p = s.profiles.find((x) => x.id === id);
    if (!p) throw new Error('no-such-profile');
    if (draft.name !== undefined) p.name = cleanName(draft.name) || p.name;
    if (draft.color !== undefined && isProfileColor(draft.color)) p.color = draft.color;
    if (draft.emoji !== undefined) p.emoji = cleanEmoji(draft.emoji);
    return { ...p };
  });
  await refreshGroups(before, after);
}

export async function reorderProfiles(ids: string[]): Promise<void> {
  await updateState((s) => {
    const byId = new Map(s.profiles.map((p) => [p.id, p]));
    const next: Profile[] = [];
    for (const id of ids) {
      const p = byId.get(id);
      if (p) {
        next.push(p);
        byId.delete(id);
      }
    }
    // Anything the caller left out keeps its place at the end.
    s.profiles = [...next, ...byId.values()];
  });
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const state = await updateState((s) => {
    for (const [k, v] of Object.entries(patch)) {
      if (k in s.settings && typeof v === 'boolean') s.settings[k as keyof Settings] = v;
    }
    return s;
  });
  // Apply tab-level options to every open profile tab.
  const all = await getTabs();
  for (const [id, e] of Object.entries(all)) {
    const p = state.profiles.find((x) => x.id === e.profile);
    if (!p || e.wipe) continue;
    if ('keepAwake' in patch || 'groupTabs' in patch) await applyTabOptions(Number(id), p, state);
    if (patch.groupTabs === false) {
      try {
        await browser.tabs.ungroup(Number(id));
      } catch {
        /* not grouped or gone */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Delete: close the profile's tabs, wipe its data in a background tab, then
// remove it from the list. The wipe runs in a WhatsApp-origin tab because only
// that origin can delete WhatsApp's storage; the page is stopped before any
// WhatsApp code runs (see page/main-world.ts).
//
// The permission for a wipe is kept in storage.session (with an expiry), so a wipe
// still completes if Chrome restarts this service worker in the middle of it.
// ---------------------------------------------------------------------------

const WIPE_TIMEOUT_MS = 45000;
const WIPES = 'wipes'; // storage.session: profile id -> permission expiry (ms)
const pending = new Map<string, (r: WipeResult) => void>();
const deleting = new Set<string>();

async function getWipes(): Promise<Record<string, number>> {
  return ((await browser.storage.session.get(WIPES))[WIPES] as Record<string, number> | undefined) ?? {};
}

let wipesQueue: Promise<unknown> = Promise.resolve();
function setWipe(id: string, expiresAt: number | null): Promise<void> {
  const run = wipesQueue.then(async () => {
    const w = await getWipes();
    const now = Date.now();
    for (const k of Object.keys(w)) if (w[k]! <= now) delete w[k];
    if (expiresAt === null) delete w[id];
    else w[id] = expiresAt;
    await browser.storage.session.set({ [WIPES]: w });
  });
  wipesQueue = run.catch(() => undefined);
  return run;
}

/** Profiles whose data is being deleted right now. */
export async function deletingIds(): Promise<string[]> {
  const w = await getWipes();
  const now = Date.now();
  return [...new Set([...deleting, ...Object.keys(w).filter((id) => w[id]! > now)])];
}

/** A wipe page may only delete data when this extension asked for that wipe. */
export async function isWipeExpected(profile: string): Promise<boolean> {
  if (pending.has(profile)) return true;
  return ((await getWipes())[profile] ?? 0) > Date.now();
}

async function wipeData(id: string, onChange: () => void): Promise<WipeResult> {
  if (deleting.has(id) || (await isWipeExpected(id))) throw new Error('already-deleting');
  deleting.add(id);
  await setWipe(id, Date.now() + WIPE_TIMEOUT_MS + 15000);
  onChange();
  try {
    const all = await getTabs();
    const open = tabIdsOf(all, id, true);
    if (open.length) {
      await browser.tabs.remove(open).catch(() => undefined);
      for (const tabId of open) await forgetTab(tabId);
      // Give WhatsApp's workers a moment to close their databases.
      await new Promise((r) => setTimeout(r, 600));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<WipeResult>((resolve, reject) => {
      pending.set(id, resolve);
      timer = setTimeout(() => reject(new Error('wipe-timeout')), WIPE_TIMEOUT_MS);
    });
    const tab = await browser.tabs.create({ url: profileUrl(id, 'wipe'), active: false });
    if (tab.id !== undefined) await setTab(tab.id, { profile: id, unread: 0, verdict: null, wipe: true });
    try {
      return await done;
    } catch (err) {
      // Timed out: don't leave the wipe tab behind. The profile stays in the list.
      if (tab.id !== undefined) {
        await forgetTab(tab.id);
        await browser.tabs.remove(tab.id).catch(() => undefined);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  } finally {
    deleting.delete(id);
    await setWipe(id, null);
    onChange();
  }
}

export async function deleteProfile(id: string, onChange: () => void): Promise<WipeResult> {
  if (id === MAIN_ID) throw new Error('cannot-delete-main');
  const state = await loadState();
  if (!state.profiles.some((p) => p.id === id)) throw new Error('no-such-profile');
  return wipeData(id, onChange);
}

/** Delete the data of a profile that is no longer in the list. */
export async function deleteLeftover(id: string, onChange: () => void): Promise<WipeResult> {
  const state = await loadState();
  if (!(await leftoversOf(state)).some((l) => l.id === id)) throw new Error('no-such-leftover');
  return wipeData(id, onChange);
}

/** Put a profile whose data is still in the browser back in the list. */
export async function restoreLeftover(id: string): Promise<Profile> {
  if ((await deletingIds()).includes(id)) throw new Error('already-deleting');
  const found = (await leftoversOf(await loadState())).find((l) => l.id === id);
  if (!found) throw new Error('no-such-leftover');
  return updateState((s) => {
    if (s.profiles.some((p) => p.id === id)) throw new Error('already-restored');
    if (s.profiles.filter((p) => p.id !== MAIN_ID).length >= MAX_PROFILES) throw new Error('too-many-profiles');
    const p: Profile = {
      id,
      name: cleanName(found.name) || nextName(s.profiles, t('restoredBaseName')),
      color: found.name ? found.color : nextColor(s.profiles),
      emoji: cleanEmoji(found.emoji),
      createdAt: Date.now(),
    };
    s.profiles.push(p);
    return p;
  });
}

/** Called when a wipe tab reports back (also after a service-worker restart). */
export async function finishWipe(tabId: number | undefined, result: WipeResult): Promise<void> {
  if (tabId !== undefined) {
    await forgetTab(tabId);
    await browser.tabs.remove(tabId).catch(() => undefined);
  }
  if (!result.error && result.blocked.length === 0) {
    await updateState((s) => {
      s.profiles = s.profiles.filter((p) => p.id !== result.profile);
    });
    await forgetFound(result.profile);
  }
  const resolve = pending.get(result.profile);
  if (resolve) resolve(result);
  else await setWipe(result.profile, null); // finished after a service-worker restart
}
