import { describe, expect, it } from 'vitest';
import {
  EXTENSION_REQUESTS,
  isAllowed,
  LIMITS,
  PAGE_REQUESTS,
  parseRequest,
  parseVerdict,
  parseWipeResult,
  senderKind,
  type Sender,
} from '../../src/background/requests';

const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const OTHER_BASE = 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/';

const popup: Sender = { url: `${BASE}popup.html` };
const optionsTab: Sender = { url: `${BASE}options.html`, tab: { id: 7 }, frameId: 0 };
const whatsappTop: Sender = { url: 'https://web.whatsapp.com/', tab: { id: 3 }, frameId: 0 };

describe('senderKind', () => {
  it('recognises the extension pages, in a popup or in a tab', () => {
    expect(senderKind(popup, BASE)).toBe('extension-page');
    expect(senderKind(optionsTab, BASE)).toBe('extension-page');
  });
  it('recognises the top frame of a WhatsApp tab', () => {
    expect(senderKind(whatsappTop, BASE)).toBe('whatsapp-tab');
  });
  it('rejects everything else', () => {
    const cases: Sender[] = [
      { url: 'https://web.whatsapp.com/', tab: { id: 3 }, frameId: 2 }, // a sub-frame
      { url: 'https://web.whatsapp.com/' }, // no tab
      { url: 'https://evil.example/', tab: { id: 3 }, frameId: 0 },
      { url: 'https://web.whatsapp.com.evil.example/', tab: { id: 3 }, frameId: 0 },
      { url: 'http://web.whatsapp.com/', tab: { id: 3 }, frameId: 0 }, // not https
      { url: `${OTHER_BASE}popup.html` }, // another extension's page
      { url: 'not a url', tab: { id: 3 }, frameId: 0 },
      {},
    ];
    for (const s of cases) expect(senderKind(s, BASE), JSON.stringify(s)).toBeNull();
  });
  it('never treats a sender as an extension page when the base is unknown', () => {
    expect(senderKind({ url: '' }, '')).toBeNull();
  });
});

describe('isAllowed', () => {
  it('lets WhatsApp tabs send only the page messages', () => {
    for (const t of PAGE_REQUESTS) expect(isAllowed(t, 'whatsapp-tab'), t).toBe(true);
    for (const t of EXTENSION_REQUESTS) expect(isAllowed(t, 'whatsapp-tab'), t).toBe(false);
  });
  it('lets extension pages send only the extension messages', () => {
    for (const t of EXTENSION_REQUESTS) expect(isAllowed(t, 'extension-page'), t).toBe(true);
    for (const t of PAGE_REQUESTS) expect(isAllowed(t, 'extension-page'), t).toBe(false);
  });
  it('a WhatsApp tab cannot delete a profile, change settings or read the state', () => {
    for (const t of ['delete-profile', 'delete-leftover', 'update-settings', 'get-snapshot'] as const) {
      expect(isAllowed(t, 'whatsapp-tab'), t).toBe(false);
    }
  });
});

describe('parseRequest: outer shape', () => {
  it('rejects anything that is not a message object with a known type', () => {
    for (const raw of [null, undefined, 42, 'tab-hello', [], {}, { type: 7 }, { type: 'nope' }, { type: 'constructor' }]) {
      expect(parseRequest(raw), JSON.stringify(raw)).toBeNull();
    }
  });
  it('accepts the messages without fields and drops extra fields', () => {
    expect(parseRequest({ type: 'get-snapshot', extra: 1 })).toEqual({ type: 'get-snapshot' });
    expect(parseRequest({ type: 'open-all' })).toEqual({ type: 'open-all' });
  });
});

describe('parseRequest: page messages', () => {
  it('tab-hello needs null (Main) or a profile id', () => {
    expect(parseRequest({ type: 'tab-hello', profile: null })).toEqual({ type: 'tab-hello', profile: null });
    expect(parseRequest({ type: 'tab-hello', profile: 'pab12cd3' })).toEqual({ type: 'tab-hello', profile: 'pab12cd3' });
    for (const profile of [undefined, 3, 'Bad Id', 'a'.repeat(33), '']) {
      expect(parseRequest({ type: 'tab-hello', profile }), String(profile)).toBeNull();
    }
  });
  it('tab-unread keeps whole numbers in 0..99999 (boundaries)', () => {
    const u = (unread: unknown) => (parseRequest({ type: 'tab-unread', unread }) as { unread: number } | null)?.unread;
    expect(u(0)).toBe(0);
    expect(u(3)).toBe(3);
    expect(u(2.7)).toBe(2);
    expect(u(-5)).toBe(0);
    expect(u(LIMITS.unread)).toBe(LIMITS.unread);
    expect(u(LIMITS.unread + 1)).toBe(LIMITS.unread);
    expect(u(Number.NaN)).toBe(0);
    expect(u('3')).toBeUndefined();
    expect(u(null)).toBeUndefined();
  });
  it('wipe-check needs a profile id, never "main"', () => {
    expect(parseRequest({ type: 'wipe-check', profile: 'pab12cd3' })).toEqual({ type: 'wipe-check', profile: 'pab12cd3' });
    expect(parseRequest({ type: 'wipe-check', profile: 'main' })).toBeNull();
    expect(parseRequest({ type: 'wipe-check' })).toBeNull();
  });
  it('tab-inventory needs a time and an object of owners, with a cap on their number', () => {
    expect(parseRequest({ type: 'tab-inventory', takenAt: 1, owners: {} })).toEqual({ type: 'tab-inventory', takenAt: 1, owners: {} });
    expect(parseRequest({ type: 'tab-inventory', takenAt: Number.NaN, owners: {} })).toBeNull();
    expect(parseRequest({ type: 'tab-inventory', takenAt: 1, owners: [] })).toBeNull();
    const many = Object.fromEntries(Array.from({ length: LIMITS.owners + 1 }, (_, i) => [`p${i}`, {}]));
    expect(parseRequest({ type: 'tab-inventory', takenAt: 1, owners: many })).toBeNull();
  });
});

describe('parseVerdict', () => {
  it('accepts every real tone and code', () => {
    expect(parseVerdict({ tone: 'good', code: 'ok' })).toEqual({ tone: 'good', code: 'ok' });
    expect(parseVerdict({ tone: 'bad', code: 'fatal', detail: 'why' })).toEqual({ tone: 'bad', code: 'fatal', detail: 'why' });
  });
  it('rejects unknown tones and codes, and a detail that is not text', () => {
    for (const v of [null, 'ok', {}, { tone: 'evil', code: 'ok' }, { tone: 'good', code: 'pwned' }, { tone: 'good', code: 'ok', detail: 5 }]) {
      expect(parseVerdict(v), JSON.stringify(v)).toBeNull();
    }
  });
  it('caps the detail at the limit (boundary)', () => {
    expect(parseVerdict({ tone: 'bad', code: 'fatal', detail: 'x'.repeat(LIMITS.detail) })!.detail).toHaveLength(LIMITS.detail);
    expect(parseVerdict({ tone: 'bad', code: 'fatal', detail: 'x'.repeat(1_000_000) })!.detail).toHaveLength(LIMITS.detail);
  });
  it('drops fields it does not know', () => {
    expect(parseVerdict({ tone: 'good', code: 'ok', html: '<img onerror=alert(1)>' })).toEqual({ tone: 'good', code: 'ok' });
  });
});

describe('parseWipeResult', () => {
  const good = { profile: 'pab12cd3', deleted: ['wawc'], blocked: [], localStorageKeys: 11, caches: 1 };
  it('accepts what the wipe page sends', () => {
    expect(parseWipeResult(good)).toEqual(good);
    expect(parseWipeResult({ ...good, error: 'boom' })).toEqual({ ...good, error: 'boom' });
  });
  it('rejects a result for Main or a malformed profile', () => {
    expect(parseWipeResult({ ...good, profile: 'main' })).toBeNull();
    expect(parseWipeResult({ ...good, profile: '../x' })).toBeNull();
  });
  it('rejects wrong types and over-long lists', () => {
    expect(parseWipeResult({ ...good, deleted: 'wawc' })).toBeNull();
    expect(parseWipeResult({ ...good, blocked: [1] })).toBeNull();
    expect(parseWipeResult({ ...good, caches: '1' })).toBeNull();
    expect(parseWipeResult({ ...good, deleted: Array(LIMITS.listItems + 1).fill('x') })).toBeNull();
  });
  it('caps long names and errors, and clamps counts', () => {
    const r = parseWipeResult({ ...good, deleted: ['d'.repeat(5000)], error: 'e'.repeat(5000), localStorageKeys: -3, caches: 1.9 })!;
    expect(r.deleted[0]).toHaveLength(LIMITS.itemLength);
    expect(r.error).toHaveLength(LIMITS.error);
    expect([r.localStorageKeys, r.caches]).toEqual([0, 1]);
  });
});

describe('parseRequest: extension messages', () => {
  it('profile ids may be "main" or a profile id', () => {
    expect(parseRequest({ type: 'open-profile', id: 'main' })).toEqual({ type: 'open-profile', id: 'main' });
    expect(parseRequest({ type: 'delete-profile', id: 'pab12cd3' })).toEqual({ type: 'delete-profile', id: 'pab12cd3' });
    for (const id of [undefined, 1, 'Main', '', 'a b']) expect(parseRequest({ type: 'delete-profile', id }), String(id)).toBeNull();
  });
  it('drafts, patches and id lists must have the right outer shape', () => {
    expect(parseRequest({ type: 'create-profile', draft: { name: 'Work' } })).toEqual({ type: 'create-profile', draft: { name: 'Work' } });
    expect(parseRequest({ type: 'create-profile', draft: 'Work' })).toBeNull();
    expect(parseRequest({ type: 'update-profile', id: 'pab12cd3', draft: null })).toBeNull();
    expect(parseRequest({ type: 'update-settings', patch: { groupTabs: true } })).toEqual({ type: 'update-settings', patch: { groupTabs: true } });
    expect(parseRequest({ type: 'update-settings', patch: [] })).toBeNull();
    expect(parseRequest({ type: 'reorder-profiles', ids: ['main', 'pab12cd3'] })).toEqual({ type: 'reorder-profiles', ids: ['main', 'pab12cd3'] });
    expect(parseRequest({ type: 'reorder-profiles', ids: ['main', 5] })).toBeNull();
    expect(parseRequest({ type: 'reorder-profiles', ids: Array(LIMITS.listItems + 1).fill('main') })).toBeNull();
  });
});
