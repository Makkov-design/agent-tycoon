import { Container, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import type { Outfit, Role } from '@agent-tycoon/shared';
import { FONT, FOUNDER_COLOR, PAL, ROLE_COLORS, lighten } from './palette';
import { spriteOf } from './atlas';
import type { Atlas, Baked } from './atlas';
import { drawPixels } from './pixel';
import { PixelCanvas } from './art/canvas';
import {
  paintArm,
  paintBody,
  paintEyes,
  paintFace,
  paintGlasses,
  paintHair,
  paintHeadwear,
  paintLegs,
  paintMouth,
  paintProp,
  partKey,
  hasHairBack,
} from './art/people';
import type { ArmPose, EyeState, LegsFrame, Mood, Prop } from './art/people';

export type Anim =
  'idle' | 'sit' | 'walk' | 'type' | 'think' | 'coffee' | 'point' | 'cheer' | 'nap' | 'phone' | 'read';

export type { Mood };

/** Why a person needs you: they wait for your answer («?») or they are stuck («!»). */
export type Need = 'ask' | 'stuck';

/** The extent of a character in its own coordinates, feet at the origin: used for culling. */
const BOUNDS = new Rectangle(-30, -74, 60, 86);

/** The dark line around every figure. */
const OUTLINE = 0x2b2233;

/**
 * The token beside the name tag of someone who needs you, its bottom-right pixel at the
 * origin: a «?» on amber for a question, a «!» on red for a person who is stuck.
 */
const NEED_ART: Record<Need, string[]> = {
  ask: [
    '.ooooooo.',
    'olllllllo',
    'offwwwffo',
    'ofwfffwfo',
    'offfffwfo',
    'offfwwffo',
    'offfwfffo',
    'offfffffo',
    'offfwfffo',
    'offfffffo',
    '.ooooooo.',
  ],
  stuck: [
    '.ooooooo.',
    'olllllllo',
    'offfwfffo',
    'offfwfffo',
    'offfwfffo',
    'offfwfffo',
    'offfwfffo',
    'offfffffo',
    'offfwfffo',
    'offfffffo',
    '.ooooooo.',
  ],
};
const NEED_FILL: Record<Need, number> = { ask: 0xf0a92e, stuck: 0xd8433b };

/** Seconds per walking frame. */
const STEP = 0.11;

/** The walk: legs and the arms swinging against them, with a bob on each footfall. */
const WALK: { legs: LegsFrame; near: ArmPose; far: ArmPose; drop: number }[] = [
  { legs: 'walk1', near: 'swingB', far: 'swingF', drop: 1 },
  { legs: 'walk2', near: 'down', far: 'down', drop: 0 },
  { legs: 'walk3', near: 'swingF', far: 'swingB', drop: 1 },
  { legs: 'walk4', near: 'down', far: 'down', drop: 0 },
];

/**
 * An office worker in pixel art, assembled from painted parts (paper-doll style): legs,
 * body, two arms, a head with eyes, mouth and hair, and what the person wears (decision
 * 46). Every part is painted at one art pixel per scene unit and baked into the shared
 * atlas under a key naming everything it shows, so people dressed alike share drawings
 * and the whole cast is drawn from one texture. Animations swap a part's frame or move it
 * by whole art pixels, so the figure stays on the pixel grid. The face shows the mood.
 */
export class Character extends Container {
  readonly body = new Sprite();
  readonly legs = new Sprite();
  readonly armFar = new Sprite();
  readonly armNear = new Sprite();
  /** Long hair hangs behind the body; it moves with the head. */
  readonly hairBack = new Sprite();
  readonly head = new Container();
  readonly shadow: Sprite;
  readonly eyes = new Sprite();
  readonly mouth = new Sprite();
  /** Whatever the hands hold: a cup, a book. */
  readonly prop = new Sprite();
  readonly ring: Sprite;
  readonly hover: Sprite;
  readonly nameTag: Sprite;
  /** «?» or «!» beside the name tag while the person needs you; hidden otherwise. */
  readonly needBadge = new Sprite();
  readonly figure = new Container();

  anim: Anim = 'idle';
  private time = Math.random() * 10;
  private blinkAt = this.time + 1 + Math.random() * 3;
  private blinkUntil = 0;
  private sipAt = 2;
  private facing = 1;
  private mood: Mood = 'neutral';
  private eyeState: EyeState = 'open';
  private need: Need | null = null;
  private tagScale = 1;
  private shown = new Map<Sprite, Baked>();

  /** `role` colours the dot on the name tag; the founder (milestone 27) has a colour of its own. */
  constructor(
    public readonly outfit: Outfit,
    name: string,
    role: Role | 'founder',
    private readonly atlas: Atlas,
  ) {
    super();
    this.shadow = atlas.canvasSprite('shadow:1', () => paintEllipse(13, 5, 0, PAL.shadow, 0.22));
    this.ring = atlas.canvasSprite('ring:1', () => paintEllipse(20, 10, 2, 0xffd34d, 0.95));
    this.ring.visible = false;
    this.hover = atlas.canvasSprite('hover:1', () => paintEllipse(20, 10, 2, 0xffffff, 0.55));
    this.hover.visible = false;

    this.setLegs('stand');
    this.show(
      this.body,
      this.part('body', () => paintBody(outfit)),
    );
    this.setArm(this.armFar, 'down', true);
    this.setArm(this.armNear, 'down', false);

    const face = new Sprite();
    this.show(
      face,
      this.part('face', () => paintFace(outfit)),
    );
    this.setEyes('open');
    this.setMouth('neutral');
    const hair = new Sprite();
    this.show(
      hair,
      this.part('hair', () => paintHair(outfit, 'front')!),
    );
    this.head.addChild(face, this.eyes, this.mouth, hair);
    if (outfit.glasses !== 'none') this.head.addChild(this.extra('glasses', () => paintGlasses(outfit)!));
    if (outfit.headwear !== 'none') this.head.addChild(this.extra('hat', () => paintHeadwear(outfit)!));
    this.hairBack.visible = hasHairBack(outfit);
    if (this.hairBack.visible)
      this.show(
        this.hairBack,
        this.part('hairBack', () => paintHair(outfit, 'back')!),
      );

    this.prop.visible = false;
    this.figure.addChild(
      this.hairBack,
      this.armFar,
      this.legs,
      this.body,
      this.head,
      this.armNear,
      this.prop,
    );

    this.nameTag = spriteOf(atlas.bakeNode(`tag:${role}:${name}`, makeNameTag(name, role), 'smooth'));
    this.nameTag.position.set(0, -58);

    this.needBadge.visible = false;
    this.addChild(this.hover, this.ring, this.shadow, this.figure, this.nameTag, this.needBadge);
    this.eventMode = 'static';
    this.cursor = 'pointer';
    this.hitArea = new Rectangle(-16, -58, 32, 60);
    this.cullArea = BOUNDS;
    this.on('pointerover', () => this.setHovered(true));
    this.on('pointerout', () => this.setHovered(false));
  }

  setSelected(selected: boolean): void {
    this.ring.visible = selected;
    if (selected) this.hover.visible = false;
  }

  /** Scales the name tag alone, so it stays readable when the office is zoomed far out. */
  setTagScale(scale: number): void {
    this.tagScale = scale;
    this.nameTag.scale.set(scale);
    if (this.need) this.placeBadge();
  }

  /** Shows why the person needs you beside their name, or nothing when `need` is null. */
  setNeed(need: Need | null): void {
    if (need === this.need) return;
    this.need = need;
    this.needBadge.visible = need !== null;
    if (!need) return;
    const fill = NEED_FILL[need];
    const art = NEED_ART[need];
    const baked = this.atlas.bake(`need:${need}`, (g) =>
      drawPixels(
        g,
        art,
        { o: OUTLINE, f: fill, l: lighten(fill, 0.3), w: 0xffffff },
        -art[0]!.length,
        -art.length,
      ),
    );
    this.show(this.needBadge, baked);
    this.placeBadge();
  }

  /** Left of the name tag, its bottom a pixel below the tag's, at the tag's scale. */
  private placeBadge(): void {
    const s = this.tagScale;
    const tag = this.nameTag;
    this.needBadge.scale.set(s);
    this.needBadge.position.set(tag.x - tag.anchor.x * tag.width - 2 * s, tag.y + 2 * s);
  }

  setHovered(hovered: boolean): void {
    this.hover.visible = hovered && !this.ring.visible;
  }

  /** Updates the face from the agent's mood (0..100): the demo's game face. */
  setState(mood: number): void {
    this.setFace(mood >= 65 ? 'happy' : mood <= 30 ? 'sad' : 'neutral');
  }

  /** Shows this expression. */
  setFace(face: Mood): void {
    if (face === this.mood) return;
    this.setMouth(face);
    this.setEyes(this.eyeState);
  }

  /** Horizontal facing: 1 looks right, -1 looks left. */
  face(dir: number): void {
    if (dir !== 0 && dir !== this.facing) {
      this.facing = dir;
      this.figure.scale.x = dir;
    }
  }

  update(dt: number): void {
    this.time += dt;
    const t = this.time;

    // Blinking.
    if (t > this.blinkAt) {
      this.blinkUntil = t + 0.12;
      this.blinkAt = t + 2 + Math.random() * 3.5;
    }
    let eyes: EyeState = t < this.blinkUntil ? 'closed' : 'open';

    // A slow breath: the head sinks a pixel for part of each cycle.
    let headDrop = Math.sin(t * 2.2) > 0.55 ? 1 : 0;
    let lift = 0;
    let legs: LegsFrame = 'stand';
    let near: ArmPose = 'down';
    let far: ArmPose = 'down';
    let nearDrop = 0;
    let farDrop = 0;
    let prop: Prop | null = null;
    let shadowScale = 1;

    switch (this.anim) {
      case 'idle':
        break;
      case 'sit':
        legs = 'sit';
        break;
      case 'walk': {
        const step = WALK[Math.floor(t / STEP) % WALK.length]!;
        legs = step.legs;
        near = step.near;
        far = step.far;
        headDrop = step.drop;
        break;
      }
      case 'type':
        // Hands on the keyboard, tapping.
        legs = 'sit';
        near = 'forward';
        far = 'forward';
        nearDrop = Math.sin(t * 16) > 0 ? 1 : 0;
        farDrop = Math.sin(t * 13 + 1) > 0 ? 1 : 0;
        break;
      case 'think':
        // Hand on the chin.
        legs = 'sit';
        near = 'chin';
        headDrop = 0;
        break;
      case 'coffee': {
        if (t > this.sipAt) this.sipAt = t + 1.6 + Math.random() * 1.5;
        const sipping = this.sipAt - t < 0.6;
        near = sipping ? 'chin' : 'forward';
        prop = sipping ? 'cupSip' : 'cupHeld';
        if (sipping) eyes = 'closed';
        break;
      }
      case 'point':
        near = 'point';
        nearDrop = Math.sin(t * 6) > 0 ? -1 : 0;
        break;
      case 'cheer': {
        const b = Math.abs(Math.sin(t * 7));
        near = 'up';
        far = 'up';
        lift = Math.round(b * 5);
        shadowScale = 1 - b * 0.2;
        eyes = 'happy';
        break;
      }
      case 'nap':
        // Dozed off at the desk: arms on it, head down, eyes shut.
        legs = 'sit';
        near = 'forward';
        far = 'forward';
        headDrop = 3 + (Math.sin(t * 1.1) > 0 ? 1 : 0);
        eyes = 'closed';
        break;
      case 'phone':
        // Phone to the ear, the free hand gesturing now and then.
        near = 'ear';
        far = Math.sin(t * 2.3) > 0.3 ? 'forward' : 'down';
        break;
      case 'read':
        // A book held in both hands, the head bent over it.
        near = 'forward';
        far = 'forward';
        prop = 'book';
        headDrop = 2;
        break;
    }

    this.setLegs(legs);
    this.setArm(this.armNear, near, false);
    this.setArm(this.armFar, far, true);
    this.armNear.y = nearDrop;
    this.armFar.y = farDrop;
    this.head.y = headDrop;
    this.hairBack.y = headDrop;
    this.figure.y = -lift;
    this.setEyes(eyes);
    this.setProp(prop);
    this.shadow.scale.set(shadowScale);
  }

  /** The baked drawing of a part for this person, painted the first time anyone needs it. */
  private part(name: Parameters<typeof partKey>[1], paint: () => PixelCanvas, frame = ''): Baked {
    return this.atlas.bakeCanvas(`p:${name}:${frame}:${partKey(this.outfit, name)}`, paint);
  }

  /** A sprite of a part not everyone has: glasses, a hat. */
  private extra(name: Parameters<typeof partKey>[1], paint: () => PixelCanvas): Sprite {
    const sprite = new Sprite();
    this.show(sprite, this.part(name, paint));
    return sprite;
  }

  /** Shows `baked` on `sprite`, keeping the drawing's origin on the sprite's position. */
  private show(sprite: Sprite, baked: Baked): void {
    if (this.shown.get(sprite) === baked) return;
    this.shown.set(sprite, baked);
    sprite.texture = baked.texture;
    const { width, height } = baked.texture;
    if (width > 0 && height > 0 && baked.texture !== Texture.EMPTY) {
      sprite.anchor.set(baked.ox / width, baked.oy / height);
    }
  }

  private setLegs(frame: LegsFrame): void {
    this.show(
      this.legs,
      this.part('legs', () => paintLegs(this.outfit, frame), frame),
    );
  }

  private setArm(sprite: Sprite, pose: ArmPose, far: boolean): void {
    const side = far ? 'far' : 'near';
    this.show(
      sprite,
      this.part('arm', () => paintArm(this.outfit, pose, far), `${side}:${pose}`),
    );
  }

  private setEyes(eyes: EyeState): void {
    this.eyeState = eyes;
    this.show(
      this.eyes,
      this.part('eyes', () => paintEyes(this.outfit, eyes, this.mood), `${eyes}:${this.mood}`),
    );
  }

  private setMouth(mood: Mood): void {
    this.mood = mood;
    this.show(
      this.mouth,
      this.part('mouth', () => paintMouth(this.outfit, mood), mood),
    );
  }

  private setProp(prop: Prop | null): void {
    this.prop.visible = prop !== null;
    if (!prop) return;
    this.show(
      this.prop,
      this.atlas.bakeCanvas(`p:prop:${prop}`, () => paintProp(prop)),
    );
  }
}

/**
 * A flat ellipse with half-axes `rx`, `ry` (a shadow), or with `ring` > 0 just its rim that
 * many pixels thick (the selection ring).
 */
function paintEllipse(rx: number, ry: number, ring: number, color: number, alpha: number): PixelCanvas {
  const c = new PixelCanvas(-rx - 1, -ry - 1, rx * 2 + 2, ry * 2 + 2);
  const inside = (x: number, y: number, a: number, b: number) =>
    ((x + 0.5) / a) ** 2 + ((y + 0.5) / b) ** 2 <= 1;
  for (let y = -ry - 1; y <= ry; y++) {
    for (let x = -rx - 1; x <= rx; x++) {
      if (!inside(x, y, rx, ry)) continue;
      if (ring > 0 && inside(x, y, rx - ring, ry - ring / 2)) continue;
      c.put(x, y, color, alpha);
    }
  }
  return c;
}

/** Smallest font size, in screen pixels, a name tag is drawn at however far out the view is. */
export const NAME_TAG_MIN_PX = 9;
/** The most a name tag is enlarged to keep that size (beyond it, tags would crowd each other). */
export const NAME_TAG_MAX_SCALE = 1.8;

/** How much to enlarge name tags at this view scale (tags are drawn at 10 units). */
export function tagScaleFor(viewScale: number): number {
  if (viewScale <= 0) return 1;
  const k = NAME_TAG_MIN_PX / (10 * viewScale);
  return Math.round(Math.min(NAME_TAG_MAX_SCALE, Math.max(1, k)) * 20) / 20;
}

/** Longest name shown over a head; a longer one is cut with an ellipsis (the card shows it whole). */
export const NAME_TAG_MAX = 16;

/** The name as the tag shows it: at most NAME_TAG_MAX characters, an ellipsis included. */
export function tagText(name: string): string {
  const chars = [...name.trim()];
  return chars.length <= NAME_TAG_MAX
    ? chars.join('')
    : `${chars
        .slice(0, NAME_TAG_MAX - 1)
        .join('')
        .trimEnd()}…`;
}

/** The name over the head with a coloured dot for the role; baked once per person. */
function makeNameTag(name: string, role: Role | 'founder'): Container {
  const tag = new Container();
  const label = new Text({
    text: tagText(name),
    style: {
      fontFamily: FONT,
      fontSize: 10,
      fontWeight: '700',
      fill: 0xffffff,
      stroke: { color: PAL.nameTag, width: 3 },
    },
    resolution: 2,
  });
  label.anchor.set(0.5, 1);
  const dot = new Sprite(Texture.WHITE);
  dot.tint = role === 'founder' ? FOUNDER_COLOR : ROLE_COLORS[role];
  dot.width = dot.height = 6;
  dot.anchor.set(0.5);
  dot.position.set(-label.width / 2 - 6, -5);
  tag.addChild(label, dot);
  return tag;
}
