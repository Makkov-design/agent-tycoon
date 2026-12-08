import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { copyOutfit, sameOutfit } from '@agent-tycoon/shared';
import type { Outfit, World } from '@agent-tycoon/shared';
import type { PersonPose } from '../scene/art/people';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { Dialog } from './kit/Dialog';
import { Segmented } from './kit/Segmented';
import { Icon } from './Icon';
import { Mannequin } from './Mannequin';
import { PRESETS, presetOutfit, randomLook } from './wardrobe';
import { WardrobeEditor } from './WardrobeEditor';

const POSES = ['stand', 'sit', 'wave'] as const;
type PoseId = (typeof POSES)[number];
/** How the mannequin stands for each pose the window offers. */
export const MANNEQUIN_POSES: Record<PoseId, PersonPose> = {
  stand: {},
  sit: { legs: 'sit', near: 'forward', far: 'forward' },
  wave: { near: 'up', mood: 'happy' },
};

/**
 * «Dress up» (milestone 27, plan §5.2): the founder's look. A big mannequin on the left, standing,
 * at the desk or waving, with the ready-made outfits and a die under it; the wardrobe's sections
 * on the right. Nothing reaches the office until «Save» (`set_founder` {look}); «As is» goes back
 * to what the office has.
 */
export function WardrobeDialog({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const close = () => useUi.getState().setWardrobeOpen(false);
  const saved = world.founder.look;
  const [look, setLook] = useState<Outfit>(() => copyOutfit(saved));
  const [pose, setPose] = useState<PoseId>('stand');
  const changed = !sameOutfit(look, saved);

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (changed) send({ type: 'set_founder', look });
    close();
  };

  return (
    <Dialog
      title={t('wardrobe.title')}
      subtitle={t('wardrobe.subtitle')}
      size="l"
      height="fixed"
      onClose={close}
      onSubmit={save}
      className="wardrobe-dialog"
      testId="wardrobe-dialog"
      footerStart={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setLook(randomLook())}
            data-testid="wardrobe-random"
          >
            <Icon name="dice" /> {t('wardrobe.random')}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setLook(copyOutfit(saved))}
            disabled={!changed}
            data-testid="wardrobe-reset"
          >
            {t('wardrobe.reset')}
          </button>
        </>
      }
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={close}>
            {t('wardrobe.cancel')}
          </button>
          <button type="submit" className="btn btn--primary" data-testid="wardrobe-save">
            {t('wardrobe.save')}
          </button>
        </>
      }
    >
      <div className="wardrobe">
        <div className="wardrobe__side">
          <div className="podium">
            <Mannequin
              outfit={look}
              pose={MANNEQUIN_POSES[pose]}
              scale={4}
              blink
              testId="wardrobe-mannequin"
            />
          </div>
          <Segmented<PoseId>
            options={POSES.map((id) => ({
              id,
              label: t(`wardrobe.pose.${id}`),
              testId: `wardrobe-pose-${id}`,
            }))}
            value={pose}
            onChange={setPose}
            label={t('wardrobe.poseLabel')}
          />
          <div className="field">
            <span>{t('wardrobe.presets')}</span>
            <div className="presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="chip"
                  onClick={() => setLook(presetOutfit(preset, look))}
                  data-testid={`wardrobe-preset-${preset}`}
                >
                  {t(`wardrobe.preset.${preset}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
        <WardrobeEditor look={look} onChange={setLook} />
      </div>
    </Dialog>
  );
}
