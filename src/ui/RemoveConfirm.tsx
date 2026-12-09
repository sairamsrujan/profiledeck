import { useState } from 'react';
import { t } from '../shared/i18n';
import type { Profile } from '../shared/profiles';
import { send } from './api';
import { Avatar } from './Avatar';

export function RemoveConfirm({ profile, onDone }: { profile: Profile; onDone: (removed: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const r = await send({ type: 'delete-profile', id: profile.id });
      if (r.ok) onDone(true);
      else {
        setError(r.error === 'blocked' ? t('removeBlocked') : t('removeFailed'));
        setBusy(false);
      }
    } catch {
      setError(t('removeFailed'));
      setBusy(false);
    }
  }

  return (
    <div className="confirm" role="alertdialog" aria-labelledby="rm-title" aria-describedby="rm-desc">
      <div className="confirm-head">
        <Avatar profile={profile} size={40} />
        <h2 id="rm-title">{t('removeTitle', profile.name)}</h2>
      </div>
      <div id="rm-desc" className="confirm-body">
        <p>{t('removeExplain')}</p>
        <p className="callout">{t('removePhoneHint')}</p>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn ghost" onClick={() => onDone(false)} disabled={busy} autoFocus>
          {t('cancel')}
        </button>
        <button type="button" className="btn danger" onClick={() => void remove()} disabled={busy}>
          {busy ? t('removing') : t('removeConfirm')}
        </button>
      </div>
    </div>
  );
}
