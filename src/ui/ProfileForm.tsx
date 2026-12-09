import { useId, useState, type FormEvent } from 'react';
import { MAIN_ID } from '../shared/constants';
import { t } from '../shared/i18n';
import type { ProfileDraft } from '../shared/messages';
import { cleanEmoji, cleanName, COLOR_HEX, NAME_MAX, PROFILE_COLORS, type Profile, type ProfileColor } from '../shared/profiles';
import { Avatar } from './Avatar';
import { IconCheck } from './icons';

const EMOJIS = ['', '💼', '🏠', '👤', '⭐', '🛒', '📚', '💬', '❤️', '🎓', '🏢', '🔧', '✈️', '🎮'];

const COLOR_KEY = {
  blue: 'colorBlue',
  red: 'colorRed',
  yellow: 'colorYellow',
  green: 'colorGreen',
  pink: 'colorPink',
  purple: 'colorPurple',
  cyan: 'colorCyan',
  orange: 'colorOrange',
  grey: 'colorGrey',
} as const;

export function ProfileForm(props: {
  initial: ProfileDraft;
  editing?: Profile;
  submitLabel: string;
  onSubmit: (draft: ProfileDraft) => Promise<void>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [name, setName] = useState(props.initial.name);
  const [color, setColor] = useState<ProfileColor>(props.initial.color);
  const [emoji, setEmoji] = useState(props.initial.emoji);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const choices = EMOJIS.includes(emoji) ? EMOJIS : [...EMOJIS, emoji];

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = cleanName(name);
    if (!clean) {
      setError(t('errorNameRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await props.onSubmit({ name: clean, color, emoji: cleanEmoji(emoji) });
    } catch (err) {
      setError((err as Error).message === 'too-many-profiles' ? t('errorTooMany') : t('errorGeneric'));
      setBusy(false);
    }
  }

  return (
    <form className="pform" onSubmit={submit} noValidate>
      <div className="pform-preview">
        <Avatar profile={{ name: cleanName(name) || '?', emoji, color }} size={44} />
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor={nameId} className="sr-only">
            {t('fieldName')}
          </label>
          <span aria-hidden="true">{t('fieldName')}</span>
          <input
            id={nameId}
            className="input"
            value={name}
            maxLength={NAME_MAX}
            placeholder={t('fieldNamePlaceholder')}
            autoFocus={props.autoFocus}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={error === t('errorNameRequired')}
          />
        </div>
      </div>
      {props.editing?.id === MAIN_ID && <p className="note">{t('mainProfileExplain')}</p>}

      <fieldset className="field">
        <legend>{t('fieldColor')}</legend>
        <div className="swatches" role="radiogroup" aria-label={t('fieldColor')}>
          {PROFILE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              className="swatch"
              aria-checked={color === c}
              aria-label={t(COLOR_KEY[c])}
              title={t(COLOR_KEY[c])}
              style={{ background: COLOR_HEX[c] }}
              onClick={() => setColor(c)}
            >
              {color === c && <IconCheck />}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="field">
        <legend>{t('fieldEmoji')}</legend>
        <div className="emojis" role="radiogroup" aria-label={t('fieldEmoji')}>
          {choices.map((e) => (
            <button
              key={e || 'none'}
              type="button"
              role="radio"
              className="emoji"
              aria-checked={emoji === e}
              aria-label={e || t('emojiNone')}
              title={e || t('emojiNone')}
              onClick={() => setEmoji(e)}
            >
              {e || '–'}
            </button>
          ))}
        </div>
      </fieldset>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        {props.onCancel && (
          <button type="button" className="btn ghost" onClick={props.onCancel} disabled={busy}>
            {t('cancel')}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {props.submitLabel}
        </button>
      </div>
    </form>
  );
}
