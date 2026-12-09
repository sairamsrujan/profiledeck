import { MAIN_ID, PROFILE_ID_RE, ROOT } from '../shared/constants';

export function isValidProfileId(id: unknown): id is string {
  return typeof id === 'string' && id !== MAIN_ID && PROFILE_ID_RE.test(id);
}

/**
 * Maps names the page uses ("outer") to names in real browser storage ("inner").
 *
 * - Profile "work": `wawc` <-> `wamp:work:wawc`. Real names of other profiles and of
 *   Main are invisible.
 * - Main: names are unchanged, but every `wamp:*` name is hidden and protected.
 */
export interface Namer {
  readonly mode: 'main' | 'profile';
  readonly profileId: string | null;
  readonly prefix: string;
  /** Page name -> real storage name. */
  toInner(name: string): string;
  /** Real storage name -> page name, or null when it belongs to someone else. */
  toOuter(name: string): string | null;
  /** A page-supplied name that points at another profile's data (Main only). */
  isForeign(name: string): boolean;
}

export function makeNamer(profileId: string | null): Namer {
  if (profileId === null) {
    return Object.freeze({
      mode: 'main' as const,
      profileId: null,
      prefix: '',
      toInner: (n: string) => n,
      toOuter: (n: string) => (n.startsWith(ROOT) ? null : n),
      isForeign: (n: string) => n.startsWith(ROOT),
    });
  }
  if (!isValidProfileId(profileId)) throw new Error('invalid profile id');
  const prefix = `${ROOT}${profileId}:`;
  return Object.freeze({
    mode: 'profile' as const,
    profileId,
    prefix,
    toInner: (n: string) => prefix + n,
    toOuter: (n: string) => (n.startsWith(prefix) ? n.slice(prefix.length) : null),
    // Every page-supplied name gets our prefix, so nothing can escape the profile.
    isForeign: () => false,
  });
}

/** Which profile a real storage name belongs to: a profile id, "main" or "(reserved)". */
export function ownerOf(innerName: string): string {
  if (!innerName.startsWith(ROOT)) return MAIN_ID;
  const rest = innerName.slice(ROOT.length);
  const i = rest.indexOf(':');
  return i === -1 ? '(reserved)' : rest.slice(0, i);
}

/** The name without its owner prefix, for display. */
export function shortName(innerName: string): string {
  const owner = ownerOf(innerName);
  if (owner === MAIN_ID || owner === '(reserved)') return innerName;
  return innerName.slice(ROOT.length + owner.length + 1);
}
