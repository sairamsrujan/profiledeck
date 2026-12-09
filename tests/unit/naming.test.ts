import { describe, expect, it } from 'vitest';
import { isValidProfileId, makeNamer, ownerOf, shortName } from '../../src/isolation/naming';

describe('isValidProfileId', () => {
  it('accepts short lowercase ids', () => {
    for (const id of ['a', 'p1x2y3z', 'work-2', '0', 'a'.repeat(32)]) expect(isValidProfileId(id)).toBe(true);
  });
  it('rejects everything else, including "main"', () => {
    for (const id of ['', 'main', 'A', '-a', 'a b', 'a:b', 'ü', 'a'.repeat(33), null, 3, undefined]) {
      expect(isValidProfileId(id)).toBe(false);
    }
  });
});

describe('makeNamer(profile)', () => {
  const N = makeNamer('work');
  it('prefixes and unprefixes', () => {
    expect(N.toInner('wawc')).toBe('wamp:work:wawc');
    expect(N.toOuter('wamp:work:wawc')).toBe('wawc');
  });
  it('hides other owners', () => {
    expect(N.toOuter('wawc')).toBeNull();
    expect(N.toOuter('wamp:home:wawc')).toBeNull();
    expect(N.toOuter('wamp:workx:wawc')).toBeNull();
  });
  it('a page name that looks like ours stays inside the profile', () => {
    expect(N.toInner('wamp:home:wawc')).toBe('wamp:work:wamp:home:wawc');
    expect(N.isForeign('wamp:home:wawc')).toBe(false);
  });
  it('rejects invalid ids', () => {
    expect(() => makeNamer('main')).toThrow();
    expect(() => makeNamer('Bad')).toThrow();
  });
});

describe('makeNamer(null) (Main)', () => {
  const N = makeNamer(null);
  it('keeps names and hides wamp: names', () => {
    expect(N.toInner('wawc')).toBe('wawc');
    expect(N.toOuter('wawc')).toBe('wawc');
    expect(N.toOuter('wamp:work:wawc')).toBeNull();
    expect(N.isForeign('wamp:work:wawc')).toBe(true);
    expect(N.isForeign('wawc')).toBe(false);
  });
});

describe('ownerOf / shortName', () => {
  it('finds the owner', () => {
    expect(ownerOf('wawc')).toBe('main');
    expect(ownerOf('wamp:work:wawc')).toBe('work');
    expect(ownerOf('wamp:__profile__')).toBe('(reserved)');
    expect(shortName('wamp:work:wawc')).toBe('wawc');
    expect(shortName('wawc')).toBe('wawc');
  });
});
