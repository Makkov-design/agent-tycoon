/**
 * The office's light (decision 44). A light map, a small texture over the whole room, is
 * filled with the light of the hour and then lit up where light falls: the sky's glow in
 * front of the windows, the sun's patches on the floor, lamps and screens at night. A
 * shader multiplies the room by it, one art pixel at a time with an ordered dither, so
 * light and shade fall in the same crisp pixels as the art. On top, sunlight on the floor
 * is added as hard-edged patches (with the window bars' shadows) under the furniture.
 *
 * The office theme (decision 48) colours the light: the hour's light tinted and dimmed for
 * a night-city room, the screens' and lamps' own colours, and its neon tubes' glow, which
 * grows as the day goes.
 *
 * The map is redrawn only when the light changes: the minute, or who is working.
 */
import {
  BufferImageSource,
  Container,
  Graphics,
  Mesh,
  MeshGeometry,
  RenderTexture,
  Shader,
  Sprite,
  Texture,
} from 'pixi.js';
import type { Renderer } from 'pixi.js';
import { canBake } from './atlas';
import type { Daylight } from './daylight';
import { WALL_H, toScreen } from './iso';
import type { OfficePlan } from './iso';
import { neonGlows, roomLamps, sunPatches, windowGlows } from './lights';
import type { Glow } from './lights';
import { CLASSIC } from './themes';
import type { OfficeTheme } from './themes';
import { mix } from './art/color';
import { paneShapes, SLAB, WALL_T } from './art/room';

/** Scene units per texel of the light map: light is soft, so a coarse map is enough. */
const MAP_STEP = 2;
/** Steps of brightness the shader keeps, dithered into each other. */
const LEVELS = 28;

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vScene;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vScene = aPosition;
}
`;

const fragment = /* glsl */ `
in vec2 vScene;
out vec4 finalColor;
uniform sampler2D uLight;
uniform vec4 uRect;
uniform float uLevels;
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}
float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}
void main() {
  // One light value per art pixel, so light falls in the art's own pixels.
  vec2 cell = floor(vScene);
  vec3 light = texture(uLight, (cell + 0.5 - uRect.xy) / uRect.zw).rgb;
  float d = bayer4(cell) - 0.5;
  vec3 q = floor(light * uLevels + 0.5 + d) / uLevels;
  finalColor = vec4(clamp(q, 0.0, 1.0), 1.0);
}
`;

/** How far the shade reaches past the room's outline, so no edge pixel is left out. */
const SHADE_MARGIN = 1;

/**
 * The room seen from the camera as a convex hexagon (flat x, y pairs, scene units): the
 * outer tops of the back walls, down the right wall's end, along the slab's front edges,
 * up the left wall's end; `margin` bigger all round. Nothing outside it is shaded, so the
 * page round the office keeps its colour.
 */
export function roomOutline(plan: OfficePlan, margin: number): number[] {
  const { width: w, height: h } = plan;
  const p = (x: number, y: number, z: number) => [(x - y) * 32, (x + y) * 16 - z];
  const corners = [
    p(-WALL_T, h, WALL_H),
    p(-WALL_T, -WALL_T, WALL_H),
    p(w, -WALL_T, WALL_H),
    p(w, -WALL_T, -SLAB),
    p(w, h, -SLAB),
    p(-WALL_T, h, -SLAB),
  ];
  let cx = 0;
  let cy = 0;
  for (const [x, y] of corners) {
    cx += x! / corners.length;
    cy += y! / corners.length;
  }
  return corners.flatMap(([x, y]) => {
    const d = Math.hypot(x! - cx, y! - cy) || 1;
    return [x! + ((x! - cx) / d) * margin, y! + ((y! - cy) / d) * margin];
  });
}

/** What the light depends on besides the room: the hour, and the desks whose screens are on. */
export interface LightState {
  light: Daylight;
  /** Screen positions (scene units) of the monitors of desks in use. */
  screens: { x: number; y: number }[];
}

/** The hour's light over the whole room in theme `t`: tinted towards its colour, then dimmed. */
export function themedAmbient(ambient: number, t: OfficeTheme): number {
  return mix(mix(ambient, t.light.tint, t.light.tintBy), 0x000000, 1 - t.light.level);
}

/** How much a theme's neon tubes light the room, from day (no lamps) to night (`lamps` 1). */
export function neonStrength(t: OfficeTheme, lamps: number): number {
  return t.light.neonDay + (t.light.neonNight - t.light.neonDay) * lamps;
}

/** A round soft light, white at the middle and gone at the rim; tinted per use. */
function falloff(): Texture {
  const size = 64;
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2);
      const a = Math.round((1 - r * r) ** 2 * 255);
      const o = (y * size + x) * 4;
      bytes[o] = a;
      bytes[o + 1] = a;
      bytes[o + 2] = a;
      bytes[o + 3] = a;
    }
  }
  const source = new BufferImageSource({
    resource: bytes,
    width: size,
    height: size,
    format: 'rgba8unorm',
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'linear',
  });
  return new Texture({ source });
}

export class Lighting {
  /** Multiplies the room by the light map; goes over the people, under the bubbles. */
  readonly shade = new Container();
  /** Sunlight on the floor, added on top of it; goes between the floor and the furniture. */
  readonly sunlight = new Graphics();
  private renderer: Renderer | null = null;
  private map: RenderTexture | null = null;
  private mesh: Mesh<MeshGeometry, Shader> | null = null;
  private readonly stage = new Container();
  private readonly ambient = new Graphics();
  /** The sun's patches in the map, soft, so whatever stands in them is lit too. */
  private readonly patches = new Graphics();
  private readonly panes = new Graphics();
  private readonly pool: Sprite[] = [];
  private texture: Texture | null = null;
  private rect = { x: 0, y: 0, w: 1, h: 1 };
  private plan: OfficePlan | null = null;
  private theme: OfficeTheme = CLASSIC;
  private key = '';
  /** Times the map was drawn, for the tests and the perf tooling. */
  draws = 0;

  constructor() {
    this.sunlight.blendMode = 'add';
    this.patches.blendMode = 'add';
    this.stage.addChild(this.ambient, this.patches);
  }

  /** Sizes the light map to `plan`'s room, lit the way `theme` lights it. Without a renderer (tests) nothing is drawn. */
  layout(plan: OfficePlan, renderer: Renderer | null | undefined, theme: OfficeTheme = CLASSIC): void {
    this.plan = plan;
    this.theme = theme;
    this.key = '';
    this.sunlight.clear();
    this.renderer = canBake(renderer) ? renderer : null;
    if (!this.renderer) return;
    const left = toScreen(0, plan.height).sx - 40;
    const right = toScreen(plan.width, 0).sx + 40;
    const top = -WALL_H - 40;
    const bottom = toScreen(plan.width, plan.height).sy + SLAB + 40;
    this.rect = { x: left, y: top, w: right - left, h: bottom - top };
    this.map?.destroy(true);
    this.map = RenderTexture.create({
      width: Math.ceil(this.rect.w / MAP_STEP),
      height: Math.ceil(this.rect.h / MAP_STEP),
      scaleMode: 'linear',
    });
    this.stage.position.set(-left / MAP_STEP, -top / MAP_STEP);
    this.stage.scale.set(1 / MAP_STEP);
    // The view outside keeps its own light; kept off the frames, which the map blurs into.
    this.panes.clear();
    for (const pane of paneShapes(plan, -4)) this.panes.poly(pane).fill(0xffffff);
    const { x, y, w, h } = this.rect;
    // The shade covers the room's own outline (walls, floor, slab), not its bounding box:
    // every pixel it covers costs a blend, and the box is nearly twice as big.
    const outline = roomOutline(plan, SHADE_MARGIN);
    const geometry = new MeshGeometry({
      positions: new Float32Array(outline),
      uvs: new Float32Array(outline.map((v, i) => (i % 2 === 0 ? (v - x) / w : (v - y) / h))),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]),
    });
    this.mesh?.destroy({ children: true });
    const shader = Shader.from({
      gl: { vertex, fragment, name: 'office-light' },
      resources: {
        uLight: this.map.source,
        lightUniforms: {
          uRect: { value: new Float32Array([x, y, w, h]), type: 'vec4<f32>' },
          uLevels: { value: LEVELS, type: 'f32' },
        },
      },
    });
    const mesh = new Mesh<MeshGeometry, Shader>({ geometry, shader });
    mesh.blendMode = 'multiply';
    this.shade.addChild(mesh);
    this.mesh = mesh;
  }

  /** Brings the light up to date; redraws the map only when something it shows changed. */
  update(state: LightState): void {
    const plan = this.plan;
    if (!plan) return;
    const { light } = state;
    const t = this.theme;
    const key = `${t.id}:${light.ambient}:${light.sun.toFixed(3)}:${light.azimuth.toFixed(3)}:${light.lamps.toFixed(3)}:${state.screens
      .map((s) => `${s.x},${s.y}`)
      .join(';')}`;
    if (key === this.key) return;
    this.key = key;
    const patches = sunPatches(plan, light);
    this.sunlight.clear();
    for (const p of patches)
      this.sunlight.poly(p.points).fill({ color: light.sunColor, alpha: 0.2 * p.strength });
    if (!this.renderer || !this.map) return;

    const { x, y, w, h } = this.rect;
    this.ambient.clear().rect(x, y, w, h).fill(themedAmbient(light.ambient, t));
    let used = 0;
    const glow = (g: Omit<Glow, 'strength'>, strength: number) => {
      if (strength < 0.01) return;
      const s = (this.pool[used] ??= this.makeLight());
      used++;
      s.visible = true;
      s.position.set(g.x, g.y);
      s.width = g.radius * 2;
      s.height = g.radius;
      s.tint = g.color;
      s.alpha = Math.min(1, strength);
    };
    this.patches.clear();
    for (const p of patches)
      this.patches.poly(p.points).fill({ color: light.sunColor, alpha: 0.3 * p.strength });
    for (const g of windowGlows(plan)) glow({ ...g, color: light.horizon }, 0.32 * light.skylight);
    for (const g of roomLamps(plan, t)) glow(g, g.strength * light.lamps);
    const neon = neonStrength(t, light.lamps);
    for (const g of neonGlows(plan, t)) glow(g, g.strength * neon);
    for (const s of state.screens) {
      glow({ x: s.x, y: s.y - 6, radius: 58, color: t.light.screen }, 0.5 * Math.max(0.15, light.lamps));
      glow({ x: s.x, y: s.y + 10, radius: 90, color: t.light.lamp }, 0.55 * light.lamps);
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i]!.visible = false;
    this.stage.addChild(this.panes);
    this.renderer.render({ container: this.stage, target: this.map, clear: true });
    this.draws++;
  }

  /** A soft round light, white at the middle: for glows that add to what is under them. */
  get halo(): Texture {
    return (this.texture ??= falloff());
  }

  private makeLight(): Sprite {
    const s = new Sprite(this.halo);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    this.stage.addChild(s);
    return s;
  }

  /** Lets go of the map and its drawings; the shade and the sunlight too unless the stage took them down already. */
  destroy(): void {
    if (!this.shade.destroyed) this.shade.destroy({ children: true });
    if (!this.sunlight.destroyed) this.sunlight.destroy();
    this.stage.destroy({ children: true });
    this.map?.destroy(true);
    this.texture?.destroy(true);
    this.map = null;
    this.mesh = null;
  }
}
