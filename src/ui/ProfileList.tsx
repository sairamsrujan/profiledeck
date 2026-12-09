import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { MAIN_ID } from '../shared/constants';
import { t } from '../shared/i18n';
import type { ProfileRuntime } from '../shared/messages';
import type { Profile } from '../shared/profiles';
import { Avatar } from './Avatar';
import { IconMore } from './icons';

export interface ListActions {
  open(p: Profile): void;
  edit(p: Profile): void;
  remove(p: Profile): void;
  move(p: Profile, delta: -1 | 1): void;
}

export function ProfileList(props: {
  profiles: Profile[];
  runtime: Record<string, ProfileRuntime>;
  deleting: string[];
  actions: ListActions;
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  return (
    <ul className="plist" aria-label={t('profilesHeading')}>
      {props.profiles.map((p, i) => (
        <ProfileRow
          key={p.id}
          profile={p}
          runtime={props.runtime[p.id]}
          deleting={props.deleting.includes(p.id)}
          first={i === 0}
          last={i === props.profiles.length - 1}
          index={i}
          menuOpen={menuFor === p.id}
          setMenuOpen={(open) => setMenuFor(open ? p.id : null)}
          actions={props.actions}
        />
      ))}
    </ul>
  );
}

function statusLine(r: ProfileRuntime | undefined, deleting: boolean): { text: string; dot: string } {
  if (deleting) return { text: t('stateDeleting'), dot: 'wait' };
  if (!r || !r.open) return { text: t('stateClosed'), dot: '' };
  if (r.verdict?.tone === 'bad') return { text: t('stateProblem'), dot: 'bad' };
  if (r.unread > 0) return { text: t('stateOpenUnread', r.unread), dot: 'open' };
  return { text: t('stateOpen'), dot: 'open' };
}

function ProfileRow(props: {
  profile: Profile;
  runtime: ProfileRuntime | undefined;
  deleting: boolean;
  first: boolean;
  last: boolean;
  index: number;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  actions: ListActions;
}) {
  const { profile: p, runtime: r, actions } = props;
  const s = statusLine(r, props.deleting);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const shortcut = props.index < 3 ? `Alt+Shift+${props.index + 1}` : '';

  function onKey(e: KeyboardEvent) {
    if (e.altKey && e.key === 'ArrowUp' && !props.first) {
      e.preventDefault();
      actions.move(p, -1);
    } else if (e.altKey && e.key === 'ArrowDown' && !props.last) {
      e.preventDefault();
      actions.move(p, 1);
    }
  }

  return (
    // Alt+Up/Down from any of the row's buttons moves the profile.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li className="prow" onKeyDown={onKey}>
      <button
        type="button"
        className="prow-main"
        onClick={() => actions.open(p)}
        disabled={props.deleting}
        aria-label={`${t('openProfileNamed', p.name)}. ${s.text}`}
        title={shortcut ? t('openWithShortcut', shortcut) : undefined}
      >
        <Avatar profile={p} />
        <span className="prow-text">
          <span className="prow-name">
            {p.name}
            {p.id === MAIN_ID && p.name.toLowerCase() !== t('mainTag').toLowerCase() && <span className="tag-main">{t('mainTag')}</span>}
          </span>
          <span className="prow-sub">
            <span className={`state-dot ${s.dot}`} aria-hidden="true" />
            {s.text}
          </span>
        </span>
        {r && r.unread > 0 && (
          <span className="unread" aria-hidden="true">
            {r.unread > 99 ? '99+' : r.unread}
          </span>
        )}
      </button>
      <button
        ref={menuBtn}
        type="button"
        className="icon-btn"
        aria-label={t('moreActionsFor', p.name)}
        aria-haspopup="menu"
        aria-expanded={props.menuOpen}
        disabled={props.deleting}
        onClick={() => props.setMenuOpen(!props.menuOpen)}
      >
        <IconMore />
      </button>
      {props.menuOpen && (
        <RowMenu
          anchor={menuBtn}
          onClose={(refocus) => {
            props.setMenuOpen(false);
            if (refocus) menuBtn.current?.focus();
          }}
          items={[
            { label: t('menuEdit'), run: () => actions.edit(p) },
            { label: t('menuMoveUp'), run: () => actions.move(p, -1), disabled: props.first },
            { label: t('menuMoveDown'), run: () => actions.move(p, 1), disabled: props.last },
            ...(p.id === MAIN_ID ? [] : [{ label: t('menuRemove'), run: () => actions.remove(p), danger: true, separated: true }]),
          ]}
        />
      )}
    </li>
  );
}

interface MenuItem {
  label: string;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
  separated?: boolean;
}

function RowMenu({
  items,
  onClose,
  anchor: anchorRef,
}: {
  items: MenuItem[];
  onClose: (refocus: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  // Place the menu under its button, flipped up or shifted left to stay on screen
  // (the popup is small and its list scrolls).
  useLayoutEffect(() => {
    const menu = ref.current;
    const anchor = anchorRef.current;
    if (!menu || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let top = a.bottom + 4;
    if (top + m.height > vh - 4) top = Math.max(4, a.top - m.height - 4);
    const left = Math.min(Math.max(4, a.right - m.width), vw - m.width - 4);
    setPos({ top, left });
  }, [anchorRef]);
  // Focus the first item once the menu is placed (hidden elements can't take focus).
  useEffect(() => {
    if (pos) ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [pos]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose(false);
    };
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose(true);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    };
  }, [onClose]);

  function onKey(e: KeyboardEvent) {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[(i + 1) % buttons.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Tab') {
      onClose(false);
    }
  }

  return (
    <div
      className="menu"
      role="menu"
      tabIndex={-1}
      ref={ref}
      onKeyDown={onKey}
      style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
    >
      {items.map((it) => (
        <div key={it.label}>
          {it.separated && <hr />}
          <button
            type="button"
            role="menuitem"
            className={it.danger ? 'danger' : undefined}
            disabled={it.disabled}
            onClick={() => {
              onClose(false);
              it.run();
            }}
          >
            {it.label}
          </button>
        </div>
      ))}
    </div>
  );
}
