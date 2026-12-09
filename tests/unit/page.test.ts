import { describe, expect, it } from 'vitest';
import { metaKey, parseMeta } from '../../src/page/inventory';
import { initialOf } from '../../src/page/tab-icon';
import { ownerOf } from '../../src/isolation/naming';
import { migrate } from '../../src/shared/profiles';

describe('tab icon', () => {
  it('uses the first letter, upper-cased', () => {
    expect(initialOf('work')).toBe('W');
    expect(initialOf('  élan ')).toBe('É');
  });
  it('keeps a whole emoji or combined character as the "letter"', () => {
    expect(initialOf('👨‍👩‍👧 family')).toBe('👨‍👩‍👧');
  });
  it('falls back to "?" for an empty name', () => {
    expect(initialOf('   ')).toBe('?');
  });
});

describe('saved profile name next to its data', () => {
  it('lives under a reserved key that belongs to no profile', () => {
    const k = metaKey('p1234567');
    expect(k).toBe('wamp:__meta__:p1234567');
    expect(ownerOf(k)).toBe('__meta__');
  });
  it('parses what the bridge writes', () => {
    expect(parseMeta(JSON.stringify({ name: 'Work', color: 'purple', emoji: '💼' }))).toEqual({ name: 'Work', color: 'purple', emoji: '💼' });
  });
  it('rejects or trims anything else', () => {
    expect(parseMeta(null)).toBeNull();
    expect(parseMeta('not json')).toBeNull();
    expect(parseMeta('42')).toBeNull();
    expect(parseMeta(JSON.stringify({ name: 7, color: null }))).toEqual({ name: '', color: '', emoji: '' });
    expect(parseMeta(JSON.stringify({ name: 'x'.repeat(500) }))!.name).toHaveLength(64);
  });
});

describe('settings added in 1.1', () => {
  it('turn the tab icon on for people upgrading from 1.0', () => {
    const s = migrate({ schema: 1, profiles: [], settings: { groupTabs: true }, welcomed: true });
    expect(s.settings.tabIcon).toBe(true);
    expect(s.settings.groupTabs).toBe(true);
  });
});
