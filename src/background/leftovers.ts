/*
 * Profile data in the browser that belongs to no profile in the list: profiles from
 * an earlier install of the extension, or a removal that didn't finish. WhatsApp tabs
 * report what a storage scan found (counts only); the user can restore such a profile
 * (it comes back logged in) or delete its data.
 */
import { browser } from 'wxt/browser';
import { isValidProfileId } from '../isolation/naming';
import type { FoundData, Leftover } from '../shared/messages';
import { cleanEmoji, cleanName, isProfileColor, type State } from '../shared/profiles';

/** storage.session: the latest scan. */
const FOUND = 'found';
/** storage.session: profile id -> when its data was deleted (scans older than that are stale for it). */
const WIPED = 'wiped';

interface Found {
  takenAt: number;
  owners: Record<string, FoundData>;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100000, Math.floor(v))) : 0);

function cleanFound(f: unknown): FoundData | null {
  if (!f || typeof f !== 'object') return null;
  const r = f as Record<string, unknown>;
  const m = r.meta && typeof r.meta === 'object' ? (r.meta as Record<string, unknown>) : null;
  return {
    databases: count(r.databases),
    keys: count(r.keys),
    caches: count(r.caches),
    files: count(r.files),
    meta: m ? { name: cleanName(m.name), color: isProfileColor(m.color) ? m.color : '', emoji: cleanEmoji(m.emoji) } : null,
  };
}

async function getFound(): Promise<Found | null> {
  return ((await browser.storage.session.get(FOUND))[FOUND] as Found | undefined) ?? null;
}

async function getWiped(): Promise<Record<string, number>> {
  return ((await browser.storage.session.get(WIPED))[WIPED] as Record<string, number> | undefined) ?? {};
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

/** A tab's storage scan. The newest scan wins; data deleted after a scan started is ignored. */
export function recordScan(takenAt: number, owners: unknown): Promise<void> {
  return serial(async () => {
    if (typeof takenAt !== 'number' || !Number.isFinite(takenAt) || !owners || typeof owners !== 'object') return;
    const prev = await getFound();
    if (prev && prev.takenAt > takenAt) return;
    const wiped = await getWiped();
    const clean: Record<string, FoundData> = {};
    for (const [id, f] of Object.entries(owners as Record<string, unknown>)) {
      if (!isValidProfileId(id) || (wiped[id] ?? 0) >= takenAt) continue;
      const c = cleanFound(f);
      if (c) clean[id] = c;
    }
    await browser.storage.session.set({ [FOUND]: { takenAt, owners: clean } satisfies Found });
  });
}

/** A profile's data was deleted: drop it from the last scan and ignore older scans for it. */
export function forgetFound(id: string): Promise<void> {
  return serial(async () => {
    const wiped = await getWiped();
    wiped[id] = Date.now();
    const found = await getFound();
    if (found) delete found.owners[id];
    const update: Record<string, unknown> = { [WIPED]: wiped };
    if (found) update[FOUND] = found;
    await browser.storage.session.set(update);
  });
}

/** Leftover profile data: found in the browser, not in the list (including any being deleted right now). */
export async function leftoversOf(state: State): Promise<Leftover[]> {
  const found = await getFound();
  if (!found) return [];
  const known = new Set(state.profiles.map((p) => p.id));
  const out: Leftover[] = [];
  for (const [id, f] of Object.entries(found.owners)) {
    if (known.has(id)) continue;
    const items = f.databases + f.keys + f.caches + f.files;
    if (items === 0) continue;
    const color = f.meta?.color;
    out.push({ id, name: f.meta?.name ?? '', color: isProfileColor(color) ? color : 'grey', emoji: f.meta?.emoji ?? '', items });
  }
  return out;
}
