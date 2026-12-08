import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QUALITY_CHOICES, quality } from '../scene/quality';
import type { QualityChoice } from '../scene/quality';
import { OFFICE_THEMES } from '../scene/themeIds';
import { UI_STYLES, useUi } from '../state/ui';
import type { Theme } from '../state/ui';
import { ChoiceCards } from './kit/ChoiceCards';
import { Switch } from './kit/Switch';

const THEMES: readonly Theme[] = ['dark', 'light'];

/**
 * Koala or the classic look of the interface. It applies at once and is remembered in this
 * browser (or the desktop app), like the theme: it is not a game setting and needs no server.
 */
export function StyleSwitch() {
  const { t } = useTranslation();
  const uiStyle = useUi((s) => s.uiStyle);
  const setUiStyle = useUi((s) => s.setUiStyle);
  return (
    <div className="segmented" role="group" aria-label={t('look.style')}>
      {UI_STYLES.map((style) => (
        <button
          key={style}
          type="button"
          className={`btn ${uiStyle === style ? 'btn--active' : ''}`}
          aria-pressed={uiStyle === style}
          title={t(`look.${style}Hint`)}
          onClick={() => setUiStyle(style)}
          data-testid={`style-${style}`}
        >
          {t(`look.${style}`)}
        </button>
      ))}
    </div>
  );
}

/** The dark or the light theme: the same choice as the top bar's button and the D key. */
export function ThemeSwitch() {
  const { t } = useTranslation();
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  return (
    <div className="segmented" role="group" aria-label={t('look.theme')}>
      {THEMES.map((option) => (
        <button
          key={option}
          type="button"
          className={`btn ${theme === option ? 'btn--active' : ''}`}
          aria-pressed={theme === option}
          onClick={() => setTheme(option)}
          data-testid={`theme-${option}`}
        >
          {t(`look.${option}`)}
        </button>
      ))}
    </div>
  );
}

/**
 * The office theme (decision 48): the look of the office itself, its room, furniture, light and
 * the view outside. A card each with a swatch of its colours; remembered like the theme.
 */
export function OfficeThemeSwitch() {
  const { t } = useTranslation();
  const officeTheme = useUi((s) => s.officeTheme);
  const setOfficeTheme = useUi((s) => s.setOfficeTheme);
  return (
    <ChoiceCards
      name="office-theme"
      label={t('look.officeTheme')}
      layout="grid"
      value={officeTheme}
      onChange={setOfficeTheme}
      options={OFFICE_THEMES.map((id) => ({
        value: id,
        title: t(`look.office.${id}`),
        text: t(`look.office.${id}Hint`),
        icon: <span className={`office-swatch office-swatch--${id}`} aria-hidden="true" />,
        testId: `office-theme-${id}`,
      }))}
    />
  );
}

/** The pixel cursors in the office's style, or the system ones; remembered like the theme. */
export function CursorSwitch() {
  const { t } = useTranslation();
  const pixelCursor = useUi((s) => s.pixelCursor);
  const setPixelCursor = useUi((s) => s.setPixelCursor);
  return (
    <Switch
      checked={pixelCursor}
      onChange={setPixelCursor}
      label={t('look.cursor')}
      hint={t('look.cursorHint')}
      testId="settings-pixel-cursor"
    />
  );
}

const QUALITY_LABEL: Record<QualityChoice, string> = {
  auto: 'look.qualityAuto',
  low: 'look.qualityLow',
  medium: 'look.qualityMedium',
  high: 'look.qualityHigh',
};

/**
 * How finely the office is drawn: picked for the computer (`auto`, which also steps down when
 * frames run slow) or by hand. Kept in this browser like the look; the scene follows at once.
 */
export function GraphicsSwitch() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<QualityChoice>(quality.choice);
  const [tier, setTier] = useState(quality.profile.tier);
  // The scene may step the automatic tier down on its own: show the tier in effect.
  useEffect(
    () =>
      quality.onChange((profile, next) => {
        setChoice(next);
        setTier(profile.tier);
      }),
    [],
  );
  return (
    <>
      <div className="segmented" role="group" aria-label={t('look.quality')}>
        {QUALITY_CHOICES.map((option) => (
          <button
            key={option}
            type="button"
            className={`btn ${choice === option ? 'btn--active' : ''}`}
            aria-pressed={choice === option}
            onClick={() => quality.set(option)}
            data-testid={`quality-${option}`}
          >
            {t(QUALITY_LABEL[option])}
          </button>
        ))}
      </div>
      <small>
        {t('look.qualityHint')}
        {choice === 'auto' && ` ${t('look.qualityNow', { tier: t(QUALITY_LABEL[tier]).toLowerCase() })}`}
      </small>
    </>
  );
}
