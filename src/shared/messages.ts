import type { Verdict, WipeResult } from './page-events';
import type { Profile, ProfileColor, Settings, State } from './profiles';

/** Live state of a profile, from its open tabs. */
export interface ProfileRuntime {
  open: boolean;
  unread: number;
  /** Worst health verdict among its tabs, if any reported. */
  verdict: Verdict | null;
}

/** What one storage scan found for one profile id (counts only, never contents). */
export interface FoundData {
  databases: number;
  keys: number;
  caches: number;
  files: number;
  /** The name, colour and emoji saved with the data, if any. */
  meta: { name: string; color: string; emoji: string } | null;
}

/** Profile data in the browser that belongs to no profile in the list. */
export interface Leftover {
  id: string;
  name: string;
  color: ProfileColor;
  emoji: string;
  /** Number of databases, storage keys, caches and file folders found. */
  items: number;
}

export interface Snapshot {
  state: State;
  runtime: Record<string, ProfileRuntime>;
  /** Profiles being deleted right now. */
  deleting: string[];
  /** WhatsApp tabs opened before the extension was installed or updated: unprotected until reloaded. */
  unmanagedTabs: number;
  /** Data of profiles that are not in the list (earlier install, unfinished removal). */
  leftovers: Leftover[];
}

/** What a WhatsApp tab learns about itself from the background. */
export interface TabProfileView {
  profile: Pick<Profile, 'id' | 'name' | 'color' | 'emoji'>;
  settings: Settings;
}

export interface ProfileDraft {
  name: string;
  color: ProfileColor;
  emoji: string;
}

export type Request =
  // From the bridge content script in WhatsApp tabs
  | { type: 'tab-hello'; profile: string | null }
  | { type: 'tab-unread'; unread: number }
  | { type: 'tab-status'; verdict: Verdict }
  | { type: 'wipe-check'; profile: string }
  | { type: 'wipe-done'; result: WipeResult }
  | { type: 'tab-inventory'; takenAt: number; owners: Record<string, FoundData> }
  // From extension pages
  | { type: 'get-snapshot' }
  | { type: 'open-profile'; id: string }
  | { type: 'open-all' }
  | { type: 'create-profile'; draft: ProfileDraft }
  | { type: 'update-profile'; id: string; draft: Partial<ProfileDraft> }
  | { type: 'reorder-profiles'; ids: string[] }
  | { type: 'delete-profile'; id: string }
  | { type: 'restore-leftover'; id: string }
  | { type: 'delete-leftover'; id: string }
  | { type: 'update-settings'; patch: Partial<Settings> }
  | { type: 'mark-welcomed' }
  | { type: 'reload-unmanaged' };

export type Response<T extends Request['type']> = T extends 'tab-hello'
  ? TabProfileView | null
  : T extends 'get-snapshot'
    ? Snapshot
    : T extends 'create-profile' | 'restore-leftover'
      ? Profile
      : T extends 'delete-profile' | 'delete-leftover'
        ? { ok: boolean; result?: WipeResult; error?: string }
        : { ok: boolean; error?: string };

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
