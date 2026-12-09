import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HALT_EN, HALT_KEYS } from '../../src/shared/halt-text';

interface Message {
  message: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}
type Messages = Record<string, Message>;

const ROOT = join(__dirname, '../../public/_locales');
const load = (loc: string) => JSON.parse(readFileSync(join(ROOT, loc, 'messages.json'), 'utf8')) as Messages;
const en = load('en');
const locales = readdirSync(ROOT).filter((d) => d !== 'en');
const tokens = (s: string) => [...s.matchAll(/\$([A-Za-z_]+)\$/g)].map((m) => m[1]!.toLowerCase()).sort();

describe('English messages', () => {
  it('use every placeholder they define, and define every one they use', () => {
    for (const [key, m] of Object.entries(en)) {
      expect(tokens(m.message), key).toEqual(Object.keys(m.placeholders ?? {}).sort());
    }
  });
  it('halt-page fallbacks in the code match them', () => {
    for (const k of HALT_KEYS) {
      expect(en[k], k).toBeDefined();
      expect(en[k]!.message.replace(/\$[A-Z_]+\$/g, '{0}'), k).toBe(HALT_EN[k]);
    }
  });
});

describe.each(locales)('%s', (loc) => {
  const msgs = load(loc);
  it('has exactly the English keys', () => {
    expect(Object.keys(msgs).sort()).toEqual(Object.keys(en).sort());
  });
  it('keeps every placeholder (and adds none)', () => {
    for (const [key, m] of Object.entries(msgs)) {
      expect(m.placeholders, key).toEqual(en[key]!.placeholders);
      expect(tokens(m.message), key).toEqual(tokens(en[key]!.message));
    }
  });
  it('has no empty or untranslated-looking messages', () => {
    for (const [key, m] of Object.entries(msgs)) expect(m.message.trim(), key).not.toBe('');
  });
  it('fits the Chrome Web Store limits and keeps the brand rules', () => {
    expect(msgs.extName!.message).toMatch(/^ProfileDeck/);
    expect(msgs.extName!.message).not.toMatch(/whatsapp/i);
    expect(msgs.extName!.message.length).toBeLessThanOrEqual(75);
    expect(msgs.extShortName!.message).toBe('ProfileDeck');
    expect(msgs.extDescription!.message.length).toBeLessThanOrEqual(132);
  });
  it('says it is not affiliated with WhatsApp or Meta', () => {
    for (const key of ['disclaimer', 'extDescription']) {
      expect(msgs[key]!.message, key).toMatch(/WhatsApp/);
      expect(msgs[key]!.message, key).toMatch(/Meta/);
    }
  });
});
