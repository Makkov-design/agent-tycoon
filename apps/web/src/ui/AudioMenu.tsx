import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { audio } from '../audio/bridge';
import type { AudioSettings } from '../audio/engine';
import { useUi } from '../state/ui';
import { allowAwayNotify, canNotify } from './away';
import { useLayer } from './Modal';
import { Icon } from './Icon';
import { Switch } from './kit/Switch';

/**
 * The speaker button in the HUD with a small popover for the sound and the notifications. The
 * graphics quality is not sound: it lives in the settings, on «Вид» (decision 35).
 */
export function AudioMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AudioSettings>(audio.current);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // While open, the popover is a layer: global hotkeys pause and Esc closes it only when it is on top.
  const layer = useLayer(open);

  // The M shortcut changes the engine directly: mirror every change here.
  useEffect(() => audio.onChange(setSettings), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !layer.isTop()) return;
      // Only the popover closes: the app must not also deselect the agent.
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, layer]);

  const update = (patch: Partial<AudioSettings>) => {
    audio.unlock();
    setSettings(audio.configure(patch));
    if (!patch.muted) audio.play('blip');
  };

  return (
    <div className="audio" ref={ref} data-tour="sound">
      <button
        ref={buttonRef}
        className={`btn btn--icon ${settings.muted ? '' : 'btn--active'}`}
        onClick={() => setOpen(!open)}
        title={t('hud.sound')}
        aria-label={t('hud.sound')}
        aria-expanded={open}
      >
        <Icon name={settings.muted ? 'mute' : 'sound'} />
      </button>
      {open && (
        <div className="audio__menu">
          <Switch
            checked={!settings.muted}
            onChange={(on) => update({ muted: !on })}
            label={t('hud.soundOn')}
            testId="sound-on"
          />
          <label className="audio__row">
            <span>{t('hud.sfx')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.sfx}
              onChange={(e) => update({ sfx: Number(e.target.value) })}
            />
          </label>
          <label className="audio__row">
            <span>{t('hud.music')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.music}
              onChange={(e) => update({ music: Number(e.target.value) })}
            />
          </label>
          {!audio.available && <div className="muted">{t('hud.noAudio')}</div>}
          <AwayNotifyRow />
        </div>
      )}
    </div>
  );
}

/** System notifications while the window is in the background; turning them on asks the browser. */
function AwayNotifyRow() {
  const { t } = useTranslation();
  const on = useUi((s) => s.awayNotify);
  const [permission, setPermission] = useState(() => (canNotify() ? Notification.permission : 'unsupported'));
  if (permission === 'unsupported') return null;
  const toggle = (checked: boolean) => {
    if (!checked) {
      useUi.getState().setAwayNotify(false);
      return;
    }
    void allowAwayNotify().then(setPermission);
  };
  return (
    <>
      <Switch
        checked={on && permission === 'granted'}
        onChange={toggle}
        label={t('hud.awayNotify')}
        hint={t('hud.awayNotifyHint')}
        testId="away-notify"
      />
      {on && permission === 'denied' && <div className="muted">{t('hud.awayNotifyDenied')}</div>}
    </>
  );
}
