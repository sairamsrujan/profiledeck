/*
 * Profile tab icon (isolated world): a rounded square in the profile's colour with its
 * emoji or first letter, plus a dot while something is unread. Lets you tell profile
 * tabs apart even when they're pinned and show no title.
 *
 * WhatsApp keeps its own <link rel="icon"> elements and changes their address (e.g.
 * for unread messages). We point every such link at our icon and remember WhatsApp's
 * address, so turning the icon off puts WhatsApp's back.
 */
import { COLOR_HEX, type ProfileColor } from '../shared/profiles';

const OURS = 'data-profiledeck-icon';
const ORIG_HREF = 'data-profiledeck-href';
const ORIG_TYPE = 'data-profiledeck-type';

export interface IconSpec {
  color: ProfileColor;
  emoji: string;
  name: string;
  unread: boolean;
}

/** First letter (grapheme) of the name, upper-cased. */
export function initialOf(name: string): string {
  const s = name.trim();
  if (!s) return '?';
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const first = Seg ? (new Seg(undefined, { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next().value?.segment ?? '') : [...s][0]!;
  return first.toLocaleUpperCase();
}

const drawn = new Map<string, string>();

/** A 64×64 PNG data URL for the profile, or null if the browser can't draw one. */
export function drawIcon(spec: IconSpec, doc: Document = document): string | null {
  const key = `${spec.color}|${spec.emoji}|${spec.emoji ? '' : initialOf(spec.name)}|${spec.unread ? 1 : 0}`;
  const hit = drawn.get(key);
  if (hit) return hit;
  try {
    const c = doc.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    if (!g) return null;
    g.fillStyle = COLOR_HEX[spec.color];
    g.beginPath();
    g.roundRect(2, 2, 60, 60, 16);
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (spec.emoji) {
      g.font = '38px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
      g.fillText(spec.emoji, 32, 35);
    } else {
      g.fillStyle = '#ffffff';
      g.font = '700 36px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      g.fillText(initialOf(spec.name), 32, 35);
    }
    if (spec.unread) {
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(51, 13, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#d93025';
      g.beginPath();
      g.arc(51, 13, 9.5, 0, Math.PI * 2);
      g.fill();
    }
    const url = c.toDataURL('image/png');
    if (!url.startsWith('data:image/png')) return null;
    if (drawn.size > 32) drawn.clear();
    drawn.set(key, url);
    return url;
  } catch {
    return null;
  }
}

/** Keeps the tab's icon links pointing at `url` (or restores WhatsApp's when null). */
export class TabIcon {
  private url: string | null = null;
  /** The address we last gave each link, to tell our own changes from WhatsApp's. */
  private readonly given = new WeakMap<HTMLLinkElement, string>();

  constructor(private readonly doc: Document = document) {}

  set(url: string | null): void {
    if (url === this.url) return;
    this.url = url;
    this.apply();
  }

  /** Re-check the links; cheap and idempotent, safe to call on every head mutation. */
  apply(): void {
    const head = this.doc.head;
    if (!head) return;
    const links = [...head.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i]')];
    const url = this.url;
    if (url === null) {
      for (const l of links) {
        if (l.hasAttribute(OURS)) {
          l.remove();
          continue;
        }
        this.given.delete(l);
        if (l.hasAttribute(ORIG_HREF)) {
          l.setAttribute('href', l.getAttribute(ORIG_HREF) ?? '');
          const type = l.getAttribute(ORIG_TYPE);
          if (type === null) l.removeAttribute('type');
          else l.setAttribute('type', type);
          l.removeAttribute(ORIG_HREF);
          l.removeAttribute(ORIG_TYPE);
        }
      }
      return;
    }
    if (links.length === 0) {
      const l = this.doc.createElement('link');
      l.rel = 'icon';
      l.setAttribute(OURS, '');
      head.appendChild(l);
      links.push(l);
    }
    for (const l of links) {
      const href = l.getAttribute('href') ?? '';
      if (href === url) continue;
      if (!l.hasAttribute(OURS) && href !== this.given.get(l)) {
        // WhatsApp set (or changed) this link: remember its address for later.
        if (!l.hasAttribute(ORIG_HREF)) {
          const type = l.getAttribute('type');
          if (type !== null) l.setAttribute(ORIG_TYPE, type);
        }
        l.setAttribute(ORIG_HREF, href);
      }
      l.setAttribute('type', 'image/png');
      this.given.set(l, url);
      l.setAttribute('href', url);
    }
  }
}
