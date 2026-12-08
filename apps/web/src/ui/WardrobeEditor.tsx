import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ACCESSORIES,
  BOTTOMS,
  GLASSES,
  HAIR_STYLES,
  HEADWEAR,
  SHOES,
  SWATCHES,
  TOPS,
} from '@agent-tycoon/shared';
import type { Outfit } from '@agent-tycoon/shared';
import { Tabs, tabPanel } from './kit/Tabs';
import { Mannequin } from './Mannequin';
import type { Frame } from './Mannequin';
import { WARDROBE_TABS, cleanColor } from './wardrobe';
import type { WardrobeTab } from './wardrobe';

/** The slots a colour belongs to, and how the outfit carries each. */
type ColorSlot = 'skin' | 'hair' | 'top' | 'bottom';

function withColor(look: Outfit, slot: ColorSlot, color: string): Outfit {
  switch (slot) {
    case 'skin':
      return { ...look, skin: color };
    case 'hair':
      return { ...look, hair: { ...look.hair, color } };
    case 'top':
      return { ...look, top: { ...look.top, color } };
    case 'bottom':
      return { ...look, bottom: { ...look.bottom, color } };
  }
}

function colorOf(look: Outfit, slot: ColorSlot): string {
  switch (slot) {
    case 'skin':
      return look.skin;
    case 'hair':
      return look.hair.color;
    case 'top':
      return look.top.color;
    case 'bottom':
      return look.bottom.color;
  }
}

/** The slots that pick a variant, and how the outfit carries each. */
type VariantSlot = 'hair' | 'top' | 'bottom' | 'shoes' | 'glasses' | 'headwear' | 'accessory';

function withVariant(look: Outfit, slot: VariantSlot, variant: string): Outfit {
  switch (slot) {
    case 'hair':
      return { ...look, hair: { ...look.hair, style: variant as Outfit['hair']['style'] } };
    case 'top':
      return { ...look, top: { ...look.top, style: variant as Outfit['top']['style'] } };
    case 'bottom':
      return { ...look, bottom: { ...look.bottom, style: variant as Outfit['bottom']['style'] } };
    case 'shoes':
      return { ...look, shoes: variant as Outfit['shoes'] };
    case 'glasses':
      return { ...look, glasses: variant as Outfit['glasses'] };
    case 'headwear':
      return { ...look, headwear: variant as Outfit['headwear'] };
    case 'accessory':
      return { ...look, accessory: variant as Outfit['accessory'] };
  }
}

function variantOf(look: Outfit, slot: VariantSlot): string {
  switch (slot) {
    case 'hair':
      return look.hair.style;
    case 'top':
      return look.top.style;
    case 'bottom':
      return look.bottom.style;
    default:
      return look[slot];
  }
}

/** The colours of a slot: the swatches, the one on now marked, and a picker for any other. */
function Swatches({
  look,
  slot,
  colors,
  onChange,
  id,
}: {
  look: Outfit;
  slot: ColorSlot;
  colors: readonly string[];
  onChange: (look: Outfit) => void;
  id: string;
}) {
  const { t } = useTranslation();
  const current = colorOf(look, slot).toLowerCase();
  const listed = colors.includes(current);
  return (
    <div
      className="swatches"
      role="group"
      aria-label={t(`wardrobe.slot.${slot === 'skin' ? 'skin' : `${slot}Color`}`)}
    >
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          className={`swatch${color === current ? ' is-on' : ''}`}
          style={{ '--swatch': color } as React.CSSProperties}
          onClick={() => onChange(withColor(look, slot, color))}
          title={t('wardrobe.color', { color })}
          aria-label={t('wardrobe.color', { color })}
          aria-pressed={color === current}
          data-testid={`${id}-${slot}-color-${color.slice(1)}`}
        />
      ))}
      <label
        className={`swatch swatch--custom${listed ? '' : ' is-on'}`}
        style={listed ? undefined : ({ '--swatch': current } as React.CSSProperties)}
        title={t('wardrobe.custom')}
      >
        <input
          type="color"
          value={current}
          onChange={(e) => {
            const color = cleanColor(e.target.value);
            if (color) onChange(withColor(look, slot, color));
          }}
          aria-label={t('wardrobe.custom')}
          data-testid={`${id}-${slot}-custom`}
        />
      </label>
    </div>
  );
}

/** The variants of a slot, each shown on the person as they are dressed now. */
function Variants({
  look,
  slot,
  options,
  frame,
  onChange,
  id,
}: {
  look: Outfit;
  slot: VariantSlot;
  options: readonly string[];
  frame: Frame;
  onChange: (look: Outfit) => void;
  id: string;
}) {
  const { t } = useTranslation();
  const current = variantOf(look, slot);
  return (
    <div className="variants" role="group" aria-label={t(`wardrobe.slot.${slot}`)}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={`variant${option === current ? ' is-on' : ''}`}
          onClick={() => onChange(withVariant(look, slot, option))}
          aria-pressed={option === current}
          data-testid={`${id}-${slot}-${option}`}
        >
          <Mannequin outfit={withVariant(look, slot, option)} frame={frame} scale={2} />
          <span className="variant__label">{t(`wardrobe.${slot}.${option}`)}</span>
        </button>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <span>{label}</span>
      {children}
    </div>
  );
}

/**
 * The wardrobe itself (milestone 27, plan §5.2): four sections of the slots the scene draws,
 * each variant shown on the person as dressed now, the swatches and a picker for any colour.
 * Every tap changes `look` at once; whoever holds it decides when to save. The same editor
 * serves the «Look» step of «Create yourself» and the «Dress up» window.
 */
export function WardrobeEditor({
  look,
  onChange,
  id = 'wardrobe',
}: {
  look: Outfit;
  onChange: (look: Outfit) => void;
  /** Prefix of the test ids and the tabs' element ids. */
  id?: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<WardrobeTab>('body');
  return (
    <div className="wardrobe__editor">
      <Tabs
        id={id}
        tabs={WARDROBE_TABS.map((item) => ({
          id: item,
          label: t(`wardrobe.tab.${item}`),
          testId: `${id}-tab-${item}`,
        }))}
        current={tab}
        onChange={setTab}
        label={t('wardrobe.title')}
      />
      <div {...tabPanel(id, tab, tab)} className="wardrobe__pane" data-testid={`${id}-pane-${tab}`}>
        {tab === 'body' && (
          <Field label={t('wardrobe.slot.skin')}>
            <Swatches look={look} slot="skin" colors={SWATCHES.skin} onChange={onChange} id={id} />
          </Field>
        )}
        {tab === 'hair' && (
          <>
            <Field label={t('wardrobe.slot.hair')}>
              <Variants
                look={look}
                slot="hair"
                options={HAIR_STYLES}
                frame="bust"
                onChange={onChange}
                id={id}
              />
            </Field>
            <Field label={t('wardrobe.slot.hairColor')}>
              <Swatches look={look} slot="hair" colors={SWATCHES.hair} onChange={onChange} id={id} />
            </Field>
          </>
        )}
        {tab === 'clothes' && (
          <>
            <Field label={t('wardrobe.slot.top')}>
              <Variants look={look} slot="top" options={TOPS} frame="full" onChange={onChange} id={id} />
              <Swatches look={look} slot="top" colors={SWATCHES.cloth} onChange={onChange} id={id} />
            </Field>
            <Field label={t('wardrobe.slot.bottom')}>
              <Variants
                look={look}
                slot="bottom"
                options={BOTTOMS}
                frame="full"
                onChange={onChange}
                id={id}
              />
              <Swatches look={look} slot="bottom" colors={SWATCHES.cloth} onChange={onChange} id={id} />
            </Field>
            <Field label={t('wardrobe.slot.shoes')}>
              <Variants look={look} slot="shoes" options={SHOES} frame="full" onChange={onChange} id={id} />
            </Field>
          </>
        )}
        {tab === 'extras' && (
          <>
            <Field label={t('wardrobe.slot.glasses')}>
              <Variants
                look={look}
                slot="glasses"
                options={GLASSES}
                frame="bust"
                onChange={onChange}
                id={id}
              />
            </Field>
            <Field label={t('wardrobe.slot.headwear')}>
              <Variants
                look={look}
                slot="headwear"
                options={HEADWEAR}
                frame="bust"
                onChange={onChange}
                id={id}
              />
            </Field>
            <Field label={t('wardrobe.slot.accessory')}>
              <Variants
                look={look}
                slot="accessory"
                options={ACCESSORIES}
                frame="full"
                onChange={onChange}
                id={id}
              />
            </Field>
          </>
        )}
      </div>
    </div>
  );
}
