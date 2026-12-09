import { browser } from 'wxt/browser';
import { migrate, type State } from '../shared/profiles';

const KEY = 'state';

let cache: State | null = null;
let queue: Promise<unknown> = Promise.resolve();

export async function loadState(): Promise<State> {
  if (cache) return cache;
  const raw = (await browser.storage.local.get(KEY))[KEY];
  cache = migrate(raw);
  // Write back so a repaired or migrated state is stored.
  if (JSON.stringify(raw) !== JSON.stringify(cache)) await browser.storage.local.set({ [KEY]: cache });
  return cache;
}

/**
 * Applies `fn` to the current state and saves it. Updates run one at a time so
 * two quick changes from the popup never overwrite each other.
 */
export function updateState<T>(fn: (s: State) => T): Promise<T> {
  const run = queue.then(async () => {
    const current = structuredClone(await loadState());
    const out = fn(current);
    const next = migrate(current);
    cache = next;
    await browser.storage.local.set({ [KEY]: next });
    return out;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Another context (e.g. a second service worker instance) changed storage. */
export function watchState(onChange: (s: State) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[KEY]) return;
    cache = migrate(changes[KEY].newValue);
    onChange(cache);
  });
}
