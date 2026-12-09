import { useEffect, useState } from 'react';
import { MAIN_ID } from '../../shared/constants';
import { t } from '../../shared/i18n';
import { nextColor, nextName, type Profile } from '../../shared/profiles';
import { openExtensionPage, send, useSnapshot } from '../../ui/api';
import { Avatar } from '../../ui/Avatar';
import { ProfileForm } from '../../ui/ProfileForm';

export function Welcome() {
  const { snap } = useSnapshot();
  const [created, setCreated] = useState<Profile | null>(null);

  useEffect(() => {
    void send({ type: 'mark-welcomed' }).catch(() => undefined);
  }, []);

  if (!snap) return <main className="page" aria-busy="true" />;
  const { profiles } = snap.state;
  const extra = profiles.filter((p) => p.id !== MAIN_ID);

  return (
    <main className="page">
      <header className="page-head">
        <img src="/icon/128.png" alt="" />
        <div>
          <h1>{t('welcomeTitle')}</h1>
          <p>{t('welcomeSubtitle')}</p>
        </div>
      </header>

      <section className="card" aria-labelledby="how-h">
        <h2 id="how-h">{t('howHeading')}</h2>
        <ol className="steps">
          <li>
            <div>
              <strong>{t('step1Title')}</strong>
              <span>{t('step1Text')}</span>
            </div>
          </li>
          <li>
            <div>
              <strong>{t('step2Title')}</strong>
              <span>{t('step2Text')}</span>
            </div>
          </li>
          <li>
            <div>
              <strong>{t('step3Title')}</strong>
              <span>
                {t('step3Text')} <span className="kbd">Alt</span>+<span className="kbd">Shift</span>+<span className="kbd">1</span>…
                <span className="kbd">3</span>
              </span>
            </div>
          </li>
        </ol>
        <p className="callout">{t('pinHint')}</p>
      </section>

      <section className="card" aria-labelledby="first-h">
        <h2 id="first-h">{extra.length ? t('yourProfiles') : t('firstProfileHeading')}</h2>
        {created ? (
          <div className="confirm">
            <div className="confirm-head">
              <Avatar profile={created} size={40} />
              <p className="success" role="status">
                {t('profileCreated', created.name)}
              </p>
            </div>
            <p className="note">{t('scanHint')}</p>
            <div className="row-actions">
              <button type="button" className="btn primary" onClick={() => void send({ type: 'open-profile', id: created.id })}>
                {t('openNamed', created.name)}
              </button>
              <button type="button" className="btn" onClick={() => setCreated(null)}>
                {t('createAnother')}
              </button>
            </div>
          </div>
        ) : (
          <ProfileForm
            initial={{ name: nextName(profiles, t('profileBaseName')), color: nextColor(profiles), emoji: '' }}
            submitLabel={t('createProfile')}
            onSubmit={async (draft) => {
              setCreated(await send({ type: 'create-profile', draft }));
            }}
          />
        )}
      </section>

      <section className="card" aria-labelledby="limits-h">
        <h2 id="limits-h">{t('limitsHeading')}</h2>
        <ul className="bullets">
          <li>{t('limitLinkedDevices')}</li>
          <li>{t('limitMemory')}</li>
          <li>{t('limitPush')}</li>
          <li>{t('limitUpdates')}</li>
        </ul>
      </section>

      <section className="card" aria-labelledby="privacy-h">
        <h2 id="privacy-h">{t('privacyHeading')}</h2>
        <p className="note">{t('privacySummary')}</p>
        <div className="row-actions">
          <button type="button" className="btn small" onClick={() => openExtensionPage('/privacy.html')}>
            {t('privacyPolicy')}
          </button>
          <button type="button" className="btn small" onClick={() => openExtensionPage('/options.html')}>
            {t('settings')}
          </button>
        </div>
      </section>

      <footer className="foot">
        <span>{t('disclaimer')}</span>
      </footer>
    </main>
  );
}
