import { MAIN_ID, PROFILE_ID_RE } from './constants';

/** Chrome's tab-group colours, so a profile's colour can match its tab group. */
export const PROFILE_COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'] as const;
export type ProfileColor = (typeof PROFILE_COLORS)[number];

/** How each tab-group colour looks in our UI (close to Chrome's own). */
export const COLOR_HEX: Record<ProfileColor, string> = {
  grey: '#5f6368',
  blue: '#1a73e8',
  red: '#d93025',
  yellow: '#e8a200',
  green: '#188038',
  pink: '#d01884',
  purple: '#9334e6',
  cyan: '#007b83',
  orange: '#e8710a',
};

export interface Profile {
  /** "main" for WhatsApp's own storage; otherwise a random id used in storage names. */
  id: string;
  name: string;
  color: ProfileColor;
  /** Optional single emoji shown with the name. */
  emoji: string;
  createdAt: number;
}

export interface Settings {
  /** Put each profile's tabs in a Chrome tab group with its name and colour. */
  groupTabs: boolean;
  /** Stop Chrome's Memory Saver from discarding profile tabs (keeps them connected). */
  keepAwake: boolean;
  /** Show the profile name at the start of the tab title. */
  titlePrefix: boolean;
  /** Replace the tab icon with the profile's colour and emoji (with an unread dot). */
  tabIcon: boolean;
  /** Show the profile name in WhatsApp's notification titles. */
  notificationPrefix: boolean;
  /** Show the small profile label at the top of the WhatsApp page. */
  pageBadge: boolean;
  /** Show technical details in the page label's panel. */
  diagnostics: boolean;
}

export const SCHEMA_VERSION = 1;

export interface State {
  schema: typeof SCHEMA_VERSION;
  profiles: Profile[];
  settings: Settings;
  /** Set once the first-run welcome page has been shown. */
  welcomed: boolean;
}

export const NAME_MAX = 32;
export const MAX_PROFILES = 20;

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  groupTabs: false,
  keepAwake: true,
  titlePrefix: true,
  tabIcon: true,
  notificationPrefix: true,
  pageBadge: true,
  diagnostics: false,
});

export function defaultMainProfile(now = Date.now()): Profile {
  return { id: MAIN_ID, name: 'Main', color: 'grey', emoji: '', createdAt: now };
}

export function defaultState(now = Date.now()): State {
  return { schema: SCHEMA_VERSION, profiles: [defaultMainProfile(now)], settings: { ...DEFAULT_SETTINGS }, welcomed: false };
}

export function isProfileColor(v: unknown): v is ProfileColor {
  return typeof v === 'string' && (PROFILE_COLORS as readonly string[]).includes(v);
}

/** Trim, collapse whitespace, strip control characters, cap the length. */
export function cleanName(v: unknown): string {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('');
}

/** Keep at most one grapheme (an emoji may be several code points). */
export function cleanEmoji(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s) return '';
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    const first = new Seg(undefined, { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next();
    const g = first.done ? '' : first.value.segment;
    return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g) ? g : '';
  }
  return [...s].slice(0, 2).join('');
}

/** A new random profile id (never "main"). */
export function newProfileId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    let id = 'p';
    for (let i = 0; i < 7; i++) id += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(random() * 36)];
    if (!used.has(id)) return id;
  }
}

/** The first colour not used yet, in palette order (then cycle). */
export function nextColor(profiles: Profile[]): ProfileColor {
  const used = new Set(profiles.map((p) => p.color));
  return PROFILE_COLORS.find((c) => c !== 'grey' && !used.has(c)) ?? PROFILE_COLORS[profiles.length % (PROFILE_COLORS.length - 1)]!;
}

/** A default name like "Profile 2" that isn't taken yet. */
export function nextName(profiles: Profile[], base = 'Profile'): string {
  const names = new Set(profiles.map((p) => p.name.toLowerCase()));
  for (let i = profiles.length; ; i++) {
    const n = `${base} ${i}`;
    if (!names.has(n.toLowerCase())) return n;
  }
}

/**
 * Turns whatever is in storage into a valid State: fills defaults, drops broken
 * entries, keeps exactly one Main profile. Never throws.
 */
export function migrate(raw: unknown, now = Date.now()): State {
  const fresh = defaultState(now);
  if (!raw || typeof raw !== 'object') return fresh;
  const r = raw as Record<string, unknown>;

  const settings: Settings = { ...DEFAULT_SETTINGS };
  if (r.settings && typeof r.settings === 'object') {
    const s = r.settings as Record<string, unknown>;
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (typeof s[k] === 'boolean') settings[k] = s[k] as boolean;
    }
  }

  const profiles: Profile[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.profiles)) {
    for (const p of r.profiles as unknown[]) {
      if (!p || typeof p !== 'object') continue;
      const q = p as Record<string, unknown>;
      const id = q.id;
      if (typeof id !== 'string' || seen.has(id)) continue;
      if (id !== MAIN_ID && !PROFILE_ID_RE.test(id)) continue;
      if (id !== MAIN_ID && profiles.filter((x) => x.id !== MAIN_ID).length >= MAX_PROFILES) continue;
      seen.add(id);
      profiles.push({
        id,
        name: cleanName(q.name) || (id === MAIN_ID ? 'Main' : nextName(profiles)),
        color: isProfileColor(q.color) ? q.color : id === MAIN_ID ? 'grey' : nextColor(profiles),
        emoji: cleanEmoji(q.emoji),
        createdAt: typeof q.createdAt === 'number' && Number.isFinite(q.createdAt) ? q.createdAt : now,
      });
    }
  }
  if (!seen.has(MAIN_ID)) profiles.unshift(defaultMainProfile(now));

  return { schema: SCHEMA_VERSION, profiles, settings, welcomed: r.welcomed === true };
}

/** "💼 Work" or "Work". */
export function labelOf(p: Pick<Profile, 'name' | 'emoji'>): string {
  return p.emoji ? `${p.emoji} ${p.name}` : p.name;
}

/** Unread count from a WhatsApp tab title like "(3) WhatsApp"; 0 when none. */
export function unreadFromTitle(title: string): number {
  const m = /^\((\d{1,5})\)/.exec(title.trim());
  return m ? Number(m[1]) : 0;
}

/** Toolbar badge text for a total unread count. */
export function badgeText(total: number): string {
  if (total <= 0) return '';
  return total > 999 ? '999+' : String(total);
}
