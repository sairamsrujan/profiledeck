import { describe, expect, it } from 'vitest';
import {
  badgeText,
  cleanEmoji,
  cleanName,
  DEFAULT_SETTINGS,
  labelOf,
  MAX_PROFILES,
  migrate,
  newProfileId,
  nextColor,
  nextName,
  unreadFromTitle,
  type Profile,
} from '../../src/shared/profiles';
import { isValidProfileId } from '../../src/isolation/naming';

const NOW = 1_700_000_000_000;
const p = (id: string, extra: Partial<Profile> = {}): Profile => ({ id, name: id, color: 'blue', emoji: '', createdAt: NOW, ...extra });

describe('migrate', () => {
  it('creates a default state from nothing', () => {
    for (const raw of [undefined, null, 'x', 42, []]) {
      const s = migrate(raw, NOW);
      expect(s.schema).toBe(1);
      expect(s.profiles.map((x) => x.id)).toEqual(['main']);
      expect(s.settings).toEqual(DEFAULT_SETTINGS);
      expect(s.welcomed).toBe(false);
    }
  });
  it('keeps valid data unchanged', () => {
    const state = { schema: 1, profiles: [p('main', { color: 'grey' }), p('pwork', { emoji: '💼' })], settings: { ...DEFAULT_SETTINGS, groupTabs: true }, welcomed: true };
    expect(migrate(structuredClone(state), NOW)).toEqual(state);
  });
  it('repairs broken entries and keeps exactly one Main', () => {
    const s = migrate(
      {
        profiles: [p('pa'), p('pa'), { id: 'BAD' }, null, { id: 'pb', name: '  ', color: 'mauve', emoji: 'abc' }],
        settings: { groupTabs: 'yes', keepAwake: false, bogus: true },
      },
      NOW,
    );
    expect(s.profiles.map((x) => x.id)).toEqual(['main', 'pa', 'pb']);
    const pb = s.profiles[2]!;
    expect(pb.name).toMatch(/^Profile \d+$/);
    expect(pb.color).not.toBe('mauve');
    expect(pb.emoji).toBe('');
    expect(s.settings.groupTabs).toBe(DEFAULT_SETTINGS.groupTabs);
    expect(s.settings.keepAwake).toBe(false);
    expect('bogus' in s.settings).toBe(false);
  });
  it('keeps Main where the user put it', () => {
    const s = migrate({ profiles: [p('pa'), p('main')] }, NOW);
    expect(s.profiles.map((x) => x.id)).toEqual(['pa', 'main']);
  });
  it('caps the number of profiles', () => {
    const many = Array.from({ length: 40 }, (_, i) => p(`p${i}`));
    const s = migrate({ profiles: [...many, p('main')] }, NOW);
    expect(s.profiles.length).toBe(MAX_PROFILES + 1);
    expect(s.profiles.filter((x) => x.id === 'main')).toHaveLength(1);
  });
});

describe('names, emoji, ids', () => {
  it('cleans names', () => {
    expect(cleanName('  Work \n  phone ')).toBe('Work phone');
    expect(cleanName('a\u0000b')).toBe('ab');
    expect(cleanName('x'.repeat(100))).toHaveLength(32);
    expect(cleanName(5)).toBe('');
  });
  it('keeps one emoji', () => {
    expect(cleanEmoji('💼')).toBe('💼');
    expect(cleanEmoji('👩‍💻 extra')).toBe('👩‍💻');
    expect(cleanEmoji('🇮🇳')).toBe('🇮🇳');
    expect(cleanEmoji('a')).toBe('');
    expect(cleanEmoji('')).toBe('');
  });
  it('makes valid, unused ids', () => {
    let n = 0;
    const seq = [0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    const id = newProfileId(['p0000000'], () => seq[n++ % seq.length]!);
    expect(id).not.toBe('p0000000');
    for (let i = 0; i < 200; i++) expect(isValidProfileId(newProfileId([]))).toBe(true);
  });
  it('picks unused colours and names', () => {
    expect(nextColor([p('main', { color: 'grey' })])).toBe('blue');
    expect(nextColor([p('main', { color: 'grey' }), p('a', { color: 'blue' })])).toBe('red');
    expect(nextName([p('main', { name: 'Main' })])).toBe('Profile 1');
    expect(nextName([p('main', { name: 'Main' }), p('a', { name: 'Profile 2' })])).toBe('Profile 3');
  });
  it('labels', () => {
    expect(labelOf({ name: 'Work', emoji: '💼' })).toBe('💼 Work');
    expect(labelOf({ name: 'Work', emoji: '' })).toBe('Work');
  });
});

describe('unread and badge', () => {
  it('reads WhatsApp titles', () => {
    expect(unreadFromTitle('(3) WhatsApp')).toBe(3);
    expect(unreadFromTitle('(120) WhatsApp Business')).toBe(120);
    expect(unreadFromTitle('WhatsApp')).toBe(0);
    expect(unreadFromTitle('Chat (3)')).toBe(0);
  });
  it('formats the badge', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(7)).toBe('7');
    expect(badgeText(1500)).toBe('999+');
  });
});
