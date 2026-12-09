/*
 * Storage scan (isolated world, so it sees the real, unpatched storage APIs): which
 * profile ids have data in this browser. Only counts and the saved name/colour/emoji
 * leave this function; never any WhatsApp content.
 */
import { META_PREFIX } from '../shared/constants';
import type { FoundData } from '../shared/messages';
import { isValidProfileId, ownerOf } from '../isolation/naming';

export interface ProfileMeta {
  name: string;
  color: string;
  emoji: string;
}

export function metaKey(id: string): string {
  return META_PREFIX + id;
}

export function parseMeta(raw: string | null): ProfileMeta | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ProfileMeta>;
    if (!v || typeof v !== 'object') return null;
    return {
      name: typeof v.name === 'string' ? v.name.slice(0, 64) : '',
      color: typeof v.color === 'string' ? v.color.slice(0, 16) : '',
      emoji: typeof v.emoji === 'string' ? v.emoji.slice(0, 16) : '',
    };
  } catch {
    return null;
  }
}

export async function scanStorage(w: Window & typeof globalThis = window): Promise<Record<string, FoundData>> {
  const out: Record<string, FoundData> = {};
  const slot = (id: string) => (out[id] ??= { databases: 0, keys: 0, caches: 0, files: 0, meta: null });
  const owner = (name: string) => {
    const o = ownerOf(name);
    return isValidProfileId(o) ? o : null;
  };
  try {
    for (const { name } of await w.indexedDB.databases()) {
      const o = name ? owner(name) : null;
      if (o) slot(o).databases++;
    }
  } catch {
    /* not available */
  }
  try {
    const ls = w.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k) continue;
      if (k.startsWith(META_PREFIX)) {
        const id = k.slice(META_PREFIX.length);
        if (isValidProfileId(id)) slot(id).meta = parseMeta(ls.getItem(k));
        continue;
      }
      const o = owner(k);
      if (o) slot(o).keys++;
    }
  } catch {
    /* storage disabled */
  }
  try {
    for (const n of await w.caches.keys()) {
      const o = owner(n);
      if (o) slot(o).caches++;
    }
  } catch {
    /* not available */
  }
  try {
    const root = (await w.navigator.storage.getDirectory()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
    for await (const n of root.keys()) {
      const o = owner(n);
      if (o) slot(o).files++;
    }
  } catch {
    /* not available */
  }
  return out;
}
