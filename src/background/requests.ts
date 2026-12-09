/*
 * The background's trust boundary: every runtime message is checked here before it
 * is handled.
 *
 * - Shape: each message type has a fixed shape. Anything else is rejected, and text
 *   and lists that can come from a web page are capped.
 * - Sender: WhatsApp tabs may only send the six "page" messages (their bridge script
 *   reports unread counts, health, wipe results and storage scans). Messages that read
 *   or change profiles and settings may only come from the extension's own pages.
 *
 * Page messages carry data that scripts in the WhatsApp page can influence (it travels
 * from the page's world to the bridge as DOM events), so it is treated as untrusted.
 * A page script can still send a well-formed but false health verdict: verdicts are
 * only shown, never acted on, so that is accepted (see docs/ARCHITECTURE.md).
 */
import { isValidProfileId } from '../isolation/naming';
import { MAIN_ID, WHATSAPP_ORIGIN } from '../shared/constants';
import type { FoundData, ProfileDraft, Request } from '../shared/messages';
import { TONES, VERDICT_CODES, type Tone, type Verdict, type VerdictCode, type WipeResult } from '../shared/page-events';
import type { Settings } from '../shared/profiles';

/** Messages the bridge script in a WhatsApp tab sends. */
export const PAGE_REQUESTS = ['tab-hello', 'tab-unread', 'tab-status', 'wipe-check', 'wipe-done', 'tab-inventory'] as const;

/** Messages the extension's own pages (popup, settings, welcome) send. */
export const EXTENSION_REQUESTS = [
  'get-snapshot',
  'open-profile',
  'open-all',
  'create-profile',
  'update-profile',
  'reorder-profiles',
  'delete-profile',
  'restore-leftover',
  'delete-leftover',
  'update-settings',
  'mark-welcomed',
  'reload-unmanaged',
] as const;

// Compile-time check: the two lists name every message type, and only real ones.
type Listed = (typeof PAGE_REQUESTS)[number] | (typeof EXTENSION_REQUESTS)[number];
const everyTypeListed: [Exclude<Request['type'], Listed>] extends [never] ? ([Exclude<Listed, Request['type']>] extends [never] ? true : never) : never = true;
void everyTypeListed;

export const LIMITS = Object.freeze({
  /** Longest verdict detail kept. */
  detail: 300,
  /** Longest wipe error kept. */
  error: 500,
  /** Most items in a list (database names, profile ids). */
  listItems: 200,
  /** Longest database name kept in a wipe result. */
  itemLength: 200,
  /** Most profiles in one storage scan. */
  owners: 500,
  /** Highest unread count kept. */
  unread: 99999,
});

/** Where a message came from. */
export type SenderKind = 'whatsapp-tab' | 'extension-page';

/** The parts of `runtime.MessageSender` that matter here. */
export interface Sender {
  url?: string;
  frameId?: number;
  tab?: { id?: number };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/**
 * The extension's own pages have URLs under `extensionBase` (`chrome-extension://<id>/`);
 * our bridge runs only in the top frame of web.whatsapp.com tabs. Anything else is unknown.
 */
export function senderKind(sender: Sender, extensionBase: string): SenderKind | null {
  const url = sender.url ?? '';
  if (extensionBase && url.startsWith(extensionBase)) return 'extension-page';
  if (sender.tab?.id !== undefined && sender.frameId === 0 && originOf(url) === WHATSAPP_ORIGIN) return 'whatsapp-tab';
  return null;
}

const PAGE_SET: ReadonlySet<string> = new Set(PAGE_REQUESTS);
const EXTENSION_SET: ReadonlySet<string> = new Set(EXTENSION_REQUESTS);

export function isAllowed(type: Request['type'], kind: SenderKind): boolean {
  return kind === 'whatsapp-tab' ? PAGE_SET.has(type) : EXTENSION_SET.has(type);
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** "main" or a valid profile id. */
const isProfileRef = (v: unknown): v is string => v === MAIN_ID || isValidProfileId(v);

/** A whole number in 0..max; anything that isn't a finite number becomes 0. */
function clampCount(n: number, max: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0;
}

function stringList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.listItems) return null;
  const out: string[] = [];
  for (const s of v) {
    if (typeof s !== 'string') return null;
    out.push(s.slice(0, LIMITS.itemLength));
  }
  return out;
}

export function parseVerdict(v: unknown): Verdict | null {
  if (!isObject(v)) return null;
  if (!(TONES as readonly unknown[]).includes(v.tone) || !(VERDICT_CODES as readonly unknown[]).includes(v.code)) return null;
  const out: Verdict = { tone: v.tone as Tone, code: v.code as VerdictCode };
  if (v.detail !== undefined) {
    if (typeof v.detail !== 'string') return null;
    out.detail = v.detail.slice(0, LIMITS.detail);
  }
  return out;
}

export function parseWipeResult(v: unknown): WipeResult | null {
  if (!isObject(v) || !isValidProfileId(v.profile)) return null;
  const deleted = stringList(v.deleted);
  const blocked = stringList(v.blocked);
  if (!deleted || !blocked || typeof v.localStorageKeys !== 'number' || typeof v.caches !== 'number') return null;
  const out: WipeResult = {
    profile: v.profile,
    deleted,
    blocked,
    localStorageKeys: clampCount(v.localStorageKeys, 1_000_000),
    caches: clampCount(v.caches, 1_000_000),
  };
  if (v.error !== undefined) {
    if (typeof v.error !== 'string') return null;
    out.error = v.error.slice(0, LIMITS.error);
  }
  return out;
}

/**
 * Checks a message's shape and returns a clean copy, or null when it doesn't match
 * any message type. Values that the handlers clean further (profile drafts, settings
 * patches, storage-scan entries) are only checked for their outer shape here.
 */
export function parseRequest(raw: unknown): Request | null {
  if (!isObject(raw) || typeof raw.type !== 'string') return null;
  const type = raw.type;
  switch (type) {
    // ------------------------------------------------ from WhatsApp tabs
    case 'tab-hello':
      return raw.profile === null || isProfileRef(raw.profile) ? { type, profile: raw.profile } : null;
    case 'tab-unread':
      return typeof raw.unread === 'number' ? { type, unread: clampCount(raw.unread, LIMITS.unread) } : null;
    case 'tab-status': {
      const verdict = parseVerdict(raw.verdict);
      return verdict ? { type, verdict } : null;
    }
    case 'wipe-check':
      return isValidProfileId(raw.profile) ? { type, profile: raw.profile } : null;
    case 'wipe-done': {
      const result = parseWipeResult(raw.result);
      return result ? { type, result } : null;
    }
    case 'tab-inventory':
      if (typeof raw.takenAt !== 'number' || !Number.isFinite(raw.takenAt) || !isObject(raw.owners)) return null;
      if (Object.keys(raw.owners).length > LIMITS.owners) return null;
      return { type, takenAt: raw.takenAt, owners: raw.owners as Record<string, FoundData> };

    // ------------------------------------------------ from extension pages
    case 'get-snapshot':
    case 'open-all':
    case 'mark-welcomed':
    case 'reload-unmanaged':
      return { type };
    case 'open-profile':
    case 'delete-profile':
    case 'restore-leftover':
    case 'delete-leftover':
      return isProfileRef(raw.id) ? { type, id: raw.id } : null;
    case 'create-profile':
      return isObject(raw.draft) ? { type, draft: raw.draft as unknown as ProfileDraft } : null;
    case 'update-profile':
      return isProfileRef(raw.id) && isObject(raw.draft) ? { type, id: raw.id, draft: raw.draft as Partial<ProfileDraft> } : null;
    case 'reorder-profiles':
      return Array.isArray(raw.ids) && raw.ids.length <= LIMITS.listItems && raw.ids.every(isProfileRef) ? { type, ids: raw.ids as string[] } : null;
    case 'update-settings':
      return isObject(raw.patch) ? { type, patch: raw.patch as Partial<Settings> } : null;
    default:
      return null;
  }
}
