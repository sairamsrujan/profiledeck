import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { t } from '../../shared/i18n';
import { nextColor, nextName, type Profile, type Settings } from '../../shared/profiles';
import { openExtensionPage, openShortcuts, send, useSnapshot } from '../../ui/api';
import { IconPlus } from '../../ui/icons';
import { Leftovers } from '../../ui/Leftovers';
import { ProfileForm } from '../../ui/ProfileForm';
import { ProfileList } from '../../ui/ProfileList';
import { RemoveConfirm } from '../../ui/RemoveConfirm';
import { Toggle } from '../../ui/Toggle';

type Panel = null | { kind: 'create' } | { kind: 'edit'; profile: Profile } | { kind: 'remove'; profile: Profile };

const TOGGLES: { key: keyof Settings; label: Parameters<typeof t>[0]; help: Parameters<typeof t>[0] }[] = [
  { key: 'keepAwake', label: 'settingKeepAwake', help: 'settingKeepAwakeHelp' },
  { key: 'groupTabs', label: 'settingGroupTabs', help: 'settingGroupTabsHelp' },
  { key: 'titlePrefix', label: 'settingTitlePrefix', help: 'settingTitlePrefixHelp' },
  { key: 'tabIcon', label: 'settingTabIcon', help: 'settingTabIconHelp' },
  { key: 'notificationPrefix', label: 'settingNotificationPrefix', help: 'settingNotificationPrefixHelp' },
  { key: 'pageBadge', label: 'settingPageBadge', help: 'settingPageBadgeHelp' },
  { key: 'diagnostics', label: 'settingDiagnostics', help: 'settingDiagnosticsHelp' },
];

export function Options() {
  const { snap } = useSnapshot();
  const [panel, setPanel] = useState<Panel>(null);
  // The popup links here (#leftovers); the section only exists once the data has loaded.
  const hasLeftovers = (snap?.leftovers.length ?? 0) > 0;
  useEffect(() => {
    if (hasLeftovers && location.hash === '#leftovers') document.getElementById('leftovers')?.scrollIntoView({ block: 'start' });
  }, [hasLeftovers]);
  if (!snap) return <main className="page" aria-busy="true" />;
  const { profiles, settings } = snap.state;
  const version = browser.runtime.getManifest().version;

  async function move(p: Profile, delta: -1 | 1) {
    const ids = profiles.map((x) => x.id);
    const i = ids.indexOf(p.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    await send({ type: 'reorder-profiles', ids });
  }

  return (
    <main className="page">
      <header className="page-head">
        <img src="/icon/128.png" alt="" />
        <div>
          <h1>{t('settingsPageTitle')}</h1>
          <p>{t('disclaimer')}</p>
        </div>
      </header>

      <section className="card" aria-labelledby="profiles-h">
        <div className="card-head">
          <h2 id="profiles-h">{t('profilesHeading')}</h2>
          {!panel && (
            <button type="button" className="btn small" onClick={() => setPanel({ kind: 'create' })}>
              <IconPlus />
              {t('newProfile')}
            </button>
          )}
        </div>
        {panel?.kind === 'create' && (
          <ProfileForm
            autoFocus
            initial={{ name: nextName(profiles, t('profileBaseName')), color: nextColor(profiles), emoji: '' }}
            submitLabel={t('createProfile')}
            onCancel={() => setPanel(null)}
            onSubmit={async (draft) => {
              await send({ type: 'create-profile', draft });
              setPanel(null);
            }}
          />
        )}
        {panel?.kind === 'edit' && (
          <ProfileForm
            autoFocus
            editing={panel.profile}
            initial={panel.profile}
            submitLabel={t('save')}
            onCancel={() => setPanel(null)}
            onSubmit={async (draft) => {
              await send({ type: 'update-profile', id: panel.profile.id, draft });
              setPanel(null);
            }}
          />
        )}
        {panel?.kind === 'remove' && <RemoveConfirm profile={panel.profile} onDone={() => setPanel(null)} />}
        {!panel && (
          <ProfileList
            profiles={profiles}
            runtime={snap.runtime}
            deleting={snap.deleting}
            actions={{
              open: (p) => void send({ type: 'open-profile', id: p.id }),
              edit: (p) => setPanel({ kind: 'edit', profile: p }),
              remove: (p) => setPanel({ kind: 'remove', profile: p }),
              move: (p, d) => void move(p, d),
            }}
          />
        )}
        <p className="note">{t('reorderHint')}</p>
      </section>

      {snap.leftovers.length > 0 && <Leftovers items={snap.leftovers} deleting={snap.deleting} />}

      <section className="card" aria-labelledby="settings-h">
        <h2 id="settings-h">{t('settingsHeading')}</h2>
        <div>
          {TOGGLES.map((tg) => (
            <Toggle
              key={tg.key}
              label={t(tg.label)}
              help={t(tg.help)}
              checked={settings[tg.key]}
              onChange={(v) => void send({ type: 'update-settings', patch: { [tg.key]: v } })}
            />
          ))}
        </div>
      </section>

      <section className="card" aria-labelledby="keys-h">
        <h2 id="keys-h">{t('shortcutsHeading')}</h2>
        <p className="note">{t('shortcutsText')}</p>
        <div className="row-actions">
          <button type="button" className="btn small" onClick={openShortcuts}>
            {t('shortcutsChange')}
          </button>
        </div>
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

      <section className="card" aria-labelledby="about-h">
        <h2 id="about-h">{t('aboutHeading')}</h2>
        <p className="note">{t('privacySummary')}</p>
        <div className="row-actions">
          <button type="button" className="btn small" onClick={() => openExtensionPage('/privacy.html')}>
            {t('privacyPolicy')}
          </button>
          <button type="button" className="btn small" onClick={() => openExtensionPage('/welcome.html')}>
            {t('help')}
          </button>
        </div>
      </section>

      <footer className="foot">
        <span>{t('versionLabel', version)}</span>
        <span>{t('disclaimer')}</span>
      </footer>
    </main>
  );
}
