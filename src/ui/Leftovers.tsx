import { useState } from 'react';
import { t } from '../shared/i18n';
import type { Leftover } from '../shared/messages';
import { send } from './api';
import { Avatar } from './Avatar';

/** Profile data in the browser that isn't in the list: restore it or delete it. */
export function Leftovers({ items, deleting }: { items: Leftover[]; deleting: string[] }) {
  return (
    <section className="card" id="leftovers" aria-labelledby="leftovers-h">
      <h2 id="leftovers-h">{t('leftoversHeading')}</h2>
      <p className="note">{t('leftoversText')}</p>
      <ul className="plist">
        {items.map((l) => (
          <LeftoverRow key={l.id} item={l} deleting={deleting.includes(l.id)} />
        ))}
      </ul>
    </section>
  );
}

function LeftoverRow({ item, deleting }: { item: Leftover; deleting: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const busy = working || deleting;
  const [error, setError] = useState<string | null>(null);
  const name = item.name || t('leftoverUnnamed', item.id);

  async function restore() {
    setWorking(true);
    setError(null);
    try {
      await send({ type: 'restore-leftover', id: item.id });
    } catch {
      setError(t('leftoverRestoreFailed'));
    } finally {
      setWorking(false);
    }
  }

  async function remove() {
    setWorking(true);
    setError(null);
    try {
      const r = await send({ type: 'delete-leftover', id: item.id });
      if (!r.ok) setError(t('leftoverDeleteFailed'));
    } catch {
      setError(t('leftoverDeleteFailed'));
    } finally {
      setWorking(false);
      setConfirming(false);
    }
  }

  return (
    <li className="prow">
      <Avatar profile={{ name, color: item.color, emoji: item.emoji }} />
      <div className="prow-text">
        <span className="prow-name">{name}</span>
        <span className="prow-sub">{deleting ? t('stateDeleting') : t('leftoverItems', item.items)}</span>
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="row-actions">
        <button type="button" className="btn small" disabled={busy} onClick={() => void restore()}>
          {t('leftoverRestore')}
        </button>
        <button
          type="button"
          className={confirming ? 'btn small danger' : 'btn small'}
          disabled={busy}
          onClick={() => (confirming ? void remove() : setConfirming(true))}
        >
          {confirming ? t('leftoverConfirmDelete') : t('leftoverDelete')}
        </button>
      </div>
    </li>
  );
}
