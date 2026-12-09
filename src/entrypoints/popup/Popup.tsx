import { useState } from 'react';
import { MAIN_ID } from '../../shared/constants';
import { t } from '../../shared/i18n';
import { nextColor, nextName, type Profile } from '../../shared/profiles';
import { openExtensionPage, send, useSnapshot } from '../../ui/api';
import { IconHelp, IconPlus, IconSettings, IconWarn } from '../../ui/icons';
import { ProfileForm } from '../../ui/ProfileForm';
import { ProfileList } from '../../ui/ProfileList';
import { RemoveConfirm } from '../../ui/RemoveConfirm';

type View = { kind: 'list' } | { kind: 'create' } | { kind: 'edit'; profile: Profile } | { kind: 'remove'; profile: Profile };

export function Popup() {
  const { snap, failed } = useSnapshot();
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<string | null>(null);

  if (!snap) {
    return (
      <div className="popup" aria-busy={!failed}>
        {failed && (
          <p className="error banner" role="alert" style={{ marginTop: 16 }}>
            {t('errorLoading')}
          </p>
        )}
      </div>
    );
  }
  const { profiles } = snap.state;
  const hasProblem = Object.entries(snap.runtime).some(([id, r]) => id !== MAIN_ID && r.verdict?.tone === 'bad');

  async function open(p: Profile) {
    try {
      await send({ type: 'open-profile', id: p.id });
      window.close();
    } catch {
      setError(t('errorGeneric'));
    }
  }

  async function move(p: Profile, delta: -1 | 1) {
    const ids = profiles.map((x) => x.id);
    const i = ids.indexOf(p.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    await send({ type: 'reorder-profiles', ids });
  }

  const head = (
    <header className="popup-head">
      <img src="/icon/32.png" alt="" />
      <h1>{t('extShortName')}</h1>
      <button type="button" className="icon-btn" aria-label={t('help')} title={t('help')} onClick={() => openExtensionPage('/welcome.html')}>
        <IconHelp />
      </button>
      <button type="button" className="icon-btn" aria-label={t('settings')} title={t('settings')} onClick={() => openExtensionPage('/options.html')}>
        <IconSettings />
      </button>
    </header>
  );

  if (view.kind === 'create' || view.kind === 'edit') {
    const editing = view.kind === 'edit' ? view.profile : undefined;
    return (
      <div className="popup">
        {head}
        <section className="popup-view" aria-labelledby="form-title">
          <h2 id="form-title">{editing ? t('editProfileTitle') : t('newProfileTitle')}</h2>
          <ProfileForm
            autoFocus
            editing={editing}
            initial={editing ?? { name: nextName(profiles, t('profileBaseName')), color: nextColor(profiles), emoji: '' }}
            submitLabel={editing ? t('save') : t('createAndOpen')}
            onCancel={() => setView({ kind: 'list' })}
            onSubmit={async (draft) => {
              if (editing) {
                await send({ type: 'update-profile', id: editing.id, draft });
                setView({ kind: 'list' });
              } else {
                const p = await send({ type: 'create-profile', draft });
                await open(p);
              }
            }}
          />
        </section>
      </div>
    );
  }

  if (view.kind === 'remove') {
    return (
      <div className="popup">
        {head}
        <section className="popup-view">
          <RemoveConfirm profile={view.profile} onDone={() => setView({ kind: 'list' })} />
        </section>
      </div>
    );
  }

  const onlyMain = profiles.length === 1;
  const closed = profiles.filter((p) => !snap.runtime[p.id]?.open && !snap.deleting.includes(p.id)).length;

  async function openAll() {
    try {
      await send({ type: 'open-all' });
      window.close();
    } catch {
      setError(t('errorGeneric'));
    }
  }
  return (
    <div className="popup">
      {head}
      {hasProblem && (
        <p className="callout warn banner" role="status">
          <IconWarn />
          <span>{t('popupProblemBanner')}</span>
        </p>
      )}
      {snap.unmanagedTabs > 0 && (
        <div className="callout warn banner" role="status">
          <IconWarn />
          <div className="banner-body">
            <span>{t('unmanagedBanner', snap.unmanagedTabs)}</span>
            <button type="button" className="btn small" onClick={() => void send({ type: 'reload-unmanaged' })}>
              {t('unmanagedReload')}
            </button>
          </div>
        </div>
      )}
      {snap.leftovers.length > 0 && (
        <div className="callout info banner" role="status">
          <IconHelp />
          <div className="banner-body">
            <span>{t('popupLeftoversBanner', snap.leftovers.length)}</span>
            <button type="button" className="btn small" onClick={() => openExtensionPage('/options.html#leftovers')}>
              {t('popupLeftoversReview')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error banner" role="alert">
          {error}
        </p>
      )}
      <div className="popup-list">
        <ProfileList
          profiles={profiles}
          runtime={snap.runtime}
          deleting={snap.deleting}
          actions={{
            open: (p) => void open(p),
            edit: (p) => setView({ kind: 'edit', profile: p }),
            remove: (p) => setView({ kind: 'remove', profile: p }),
            move: (p, d) => void move(p, d),
          }}
        />
      </div>
      {onlyMain && (
        <div className="empty">
          <p>{t('popupEmptyHint')}</p>
        </div>
      )}
      <footer className="popup-foot">
        <button type="button" className="btn primary" onClick={() => setView({ kind: 'create' })}>
          <IconPlus />
          {t('newProfile')}
        </button>
        {closed >= 2 && (
          <button type="button" className="btn" title={t('openAllTitle')} onClick={() => void openAll()}>
            {t('openAll')}
          </button>
        )}
      </footer>
    </div>
  );
}
