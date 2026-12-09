/*
 * Events between the MAIN-world script (isolation) and the isolated-world script
 * (bridge). They travel as CustomEvents on `document` with JSON string details.
 */
export const PageEvent = {
  /** main -> bridge: `{ profile: string | null, frame: 'top' | 'sub' }` */
  profile: 'wamp:profile',
  /** bridge -> main: please announce your profile again */
  hello: 'wamp:hello',
  /** bridge -> main: the extension base URL (plain string detail) */
  ext: 'wamp:ext',
  /** main -> bridge: please send the extension base URL */
  needExt: 'wamp:need-ext',
  /** bridge -> page: translated texts for the halt pages (HaltStrings). */
  strings: 'wamp:strings',
  /** page -> bridge: please send the halt-page texts. */
  needStrings: 'wamp:need-strings',
  /** bridge -> main: `ProfileInfo` */
  info: 'wamp:info',
  /** main -> bridge: `Verdict` */
  status: 'wamp:status',
  /** bridge (or tests) -> main: please send a diagnostics report */
  diagRequest: 'wamp:diag-request',
  /** main -> bridge: `DiagReport` */
  diag: 'wamp:diag',
  /** main -> bridge: `WipeResult` */
  wipeDone: 'wamp:wipe-done',
  /** bridge -> main: 'go' when the extension started this wipe, otherwise 'denied' */
  wipeGo: 'wamp:wipe-go',
} as const;

/** What the page knows about its profile (from the extension). */
export interface ProfileInfo {
  name: string;
  /** Prefix for notification titles, or null for none. */
  notificationLabel: string | null;
}

/** Every health tone, as a list so messages can be checked at run time. */
export const TONES = ['good', 'wait', 'bad', 'muted'] as const;
export type Tone = (typeof TONES)[number];

export interface Verdict {
  tone: Tone;
  /** Short machine code, see VerdictCode. */
  code: VerdictCode;
  /** Extra detail for diagnostics (English, technical). */
  detail?: string;
}

/** Every verdict code, as a list so messages can be checked at run time. */
export const VERDICT_CODES = [
  'main',
  'ok',
  'starting',
  'elsewhere',
  'waiting',
  'fatal',
  'install-failed',
  'worker-failed',
  'worker-unisolated',
  'helper-failed',
] as const;
export type VerdictCode = (typeof VERDICT_CODES)[number];

export interface WipeResult {
  profile: string;
  deleted: string[];
  blocked: string[];
  localStorageKeys: number;
  caches: number;
  error?: string;
}

export interface DiagEvent {
  t: number;
  ctx: 'page' | 'worker';
  kind: string;
  detail: string;
  n: number;
}

export interface DiagReport {
  kind: 'profiledeck-diagnostics';
  version: string;
  generatedAt: string;
  userAgent: string;
  page: string;
  profile: string;
  verdict: Verdict;
  install: unknown;
  inventory: Inventory | null;
  events: DiagEvent[];
}

export interface Inventory {
  takenAtMs: number;
  owners: Record<string, { databases: string[]; localStorageKeys: number; caches: string[]; files: string[]; heldLocks: number }>;
}

export function emit(type: string, detail: unknown): void {
  document.dispatchEvent(new CustomEvent(type, { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }));
}

export function parseDetail<T>(e: Event): T | null {
  const d = (e as CustomEvent).detail;
  if (typeof d !== 'string') return null;
  try {
    return JSON.parse(d) as T;
  } catch {
    return null;
  }
}
