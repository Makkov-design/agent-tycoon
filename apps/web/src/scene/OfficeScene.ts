import { Application, Container, Culler, Graphics, Rectangle, Sprite } from 'pixi.js';
import type { FederatedPointerEvent, TextureSource, Ticker } from 'pixi.js';
import { Atlas } from './atlas';
import {
  agentStatus,
  attentionItems,
  copyOutfit,
  founderFocus,
  outfitOf,
  runSilence,
  sameOutfit,
  silenceKind,
} from '@agent-tycoon/shared';
import type {
  Agent,
  Effect,
  FounderFocus,
  GameEvent,
  Silence,
  StatusTone,
  World,
} from '@agent-tycoon/shared';
import { audio } from '../audio/bridge';
import { Character, tagScaleFor } from './character';
import type { Anim, Need } from './character';
import { SpeechBubble } from './bubble';
import { Effects } from './effects';
import { CameraRig } from './camera';
import { FrameClock, WAKE_SECONDS } from './loop';
import {
  WANDER_AFTER,
  besideOf,
  isNight,
  pickActor,
  place,
  planWander,
  poseFor,
  seatOf,
  spotFor,
  spreadBubbles,
  stepAlong,
  chipAt,
  needsOf,
} from './life';
import type { Actor } from './life';
import { drawChair, drawDesk, drawFloor, drawFurniture, drawOutside, drawWalls } from './furniture';
import type { DeskVisual } from './furniture';
import { screenLight } from './screens';
import { agentScreen } from '../state/screen';
import type { ScreenMode } from '../state/screen';
import { WALL_H, findPath, makePlan, toScreen } from './iso';
import type { DeskSlot, GridPoint, OfficePlan } from './iso';
import { PAL, sceneBackground } from './palette';
import type { SceneStyle, SceneTheme } from './palette';
import { lineKey } from './view';
import { dayClock, daylightAt } from './daylight';
import type { Daylight } from './daylight';
import { Lighting } from './lighting';
import { quality } from './quality';
import { prepaint } from './prepaint';
import type { QualityProfile } from './quality';
import { CLASSIC, themeOf } from './themes';
import type { OfficeTheme, OfficeThemeId } from './themes';

const DOUBLE_CLICK_MS = 350;

/** Seconds the fade to black takes on a move to a new office, and the fade back. */
const MOVE_FADE = 0.45;

/** How long the first build waits for the room being painted ahead before painting it itself. */
const PREPAINT_WAIT_MS = 2500;

/** The founder's desk among the desks, lamps and lit screens, which are the agents' by desk index. */
const FOUNDER_DESK = -1;

/**
 * Where a screen's light falls, from the monitor's foot: up and to the left, between the
 * monitor and the face of the person on the chair beside the desk.
 */
const SCREEN_GLOW = { x: -13, y: -47, w: 62, h: 42 };

/** At its desk the founder types for this many seconds of every `FOUNDER_TYPE_CYCLE`, then sits back. */
const FOUNDER_TYPES = 8;
const FOUNDER_TYPE_CYCLE = 12;

export interface SceneCallbacks {
  onSelect(agentId: string | null): void;
  /** A click on the founder (milestone 27): the office opens «Dress up». */
  onFounder?(): void;
  /** Translates a line: a speech bubble's, or the founder's default name (`founder.default_name`). */
  translateLine(line: NonNullable<Agent['say']>): string;
}

/** Running totals of what the scene costs; the performance budget reads deltas of these. */
export interface SceneStats {
  /** Frames actually drawn (the display loop skips frames while the office is quiet). */
  frames: number;
  /** Display loop callbacks, drawn or skipped. */
  ticks: number;
  /** Time spent in the animation update and in the renderer, in ms, since the scene started. */
  updateMs: number;
  renderMs: number;
  /** `performance.now()` of the first drawn frame; 0 until then. */
  firstFrameAt: number;
  /** `performance.now()` of the latest drawn frame; 0 until then. */
  drawnAt: number;
  /** `performance.now()` when the room on show was built; 0 until then. */
  builtAt: number;
  /** Times the automatic quality tier was lowered because frames ran slow. */
  stepDowns: number;
}

/**
 * The isometric office. It owns the Pixi application, keeps a cast of
 * characters in sync with the latest `World` and animates everything in between
 * server ticks so the office feels alive at 60fps. The parts live next door and are
 * tested on their own: `camera.ts` (fit, zoom, pan, glides), `loop.ts` (when a frame is
 * drawn), `life.ts` (where people go and what they do), `furniture.ts` and `character.ts`
 * (the drawings), `effects.ts` and `bubble.ts`. This class wires them to the world.
 */
/** Seconds between two readings of the statuses and silences (see `syncStatus`). */
const STATUS_EVERY = 5;

export class OfficeScene {
  readonly app = new Application();
  private camera = new Container();
  private objects = new Container();
  private overlay = new Container();
  /** The light of the hour over the room, and the sun on the floor (decision 44). */
  private lighting = new Lighting();
  /** The view out of the windows, behind the walls; repainted every few minutes. */
  private outside = new Container();
  private outsideKey = '';
  /** Warm lamp light over desks in use, drawn above the light map so it reads as light.
   *  One pre-drawn glow per desk, toggled on and off. */
  private lights = new Container();
  private lamps = new Map<number, Sprite>();
  /** Each desk's screen light on the person at it, while they work. */
  private screenGlows = new Map<number, Sprite>();
  private effects = new Effects();
  private actors = new Map<string, Actor>();
  /**
   * The owner's own figure (milestone 27, decision 49), dressed from `world.founder.look`: at
   * its desk, or by the agent whose work waits for the owner (`founderFocus`). Not one of
   * `actors`, which are the agents by id; null until the first world.
   */
  private founder: Actor | null = null;
  /** The name the founder's tag shows; a new name, like a new look, makes the figure again. */
  private founderName = '';
  /** Where the founder should be, from the latest world. */
  private focus: FounderFocus = { kind: 'desk' };
  /** The agents' desks by desk index, and the founder's (`FOUNDER_DESK`). */
  private desks = new Map<number, DeskVisual>();
  /** Baked drawings of everything in the room; rebuilt when the quality tier changes. */
  private atlas: Atlas | null = null;
  private plan: OfficePlan = makePlan(1);
  /** The office theme the room is painted and lit in (decision 48). */
  private officeTheme: OfficeTheme = CLASSIC;
  /** The office level and desks needed the plan was last made for. */
  private planKey = '';
  private world: World | null = null;
  /** Whether a world has been shown already: people arriving after that come in through the door. */
  private hadWorld = false;
  /** Set by the perf tooling so a replaced cast sits down at once instead of walking in. */
  private skipEntrances = false;
  /** The move to a new office: the fade to black, then the new room, then the fade back. */
  private fade = new Graphics();
  private fadeTo = 0;
  private moving: OfficePlan | null = null;
  /**
   * The room being painted in the background to replace this one in place (another world's
   * office, or this one grown by a row), or null. Its plan is in effect already, so the cast
   * gets ready meanwhile; the room is built when the paint is in (see `syncLevel`).
   */
  private arriving: OfficePlan | null = null;
  private selected: string | null = null;
  private time = 0;
  private host: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private cam = new CameraRig(this.camera, () => (this.app.renderer && this.host ? this.app.screen : null));
  private clock = new FrameClock();
  private lastClick: { id: string; at: number } | null = null;
  private steamAt = 0;
  /** Minutes since local midnight the light shows, checked every second; `pinned` overrides the clock. */
  private dayMinutes = Math.floor(dayClock.minutes());
  private daylight: Daylight = daylightAt(this.dayMinutes);
  private dayCheck = 0;
  private pinnedDaytime: number | null = null;
  /** The minute and the desks lit when the light was last drawn, to tell when it needs drawing again. */
  private litMinute = -1;
  private readonly litDesks: number[] = [];
  /** The newest game event shown in the scene; older ones in a tick are not shown again. */
  private lastEventId = -1;
  /**
   * Chips waiting for the next frame. A tick's speech reaches the bubbles only then, so a
   * chip placed at once would sit where a bubble is about to appear.
   */
  private chips: { agentId?: string; text: string; color: number; orBoard: boolean }[] = [];
  /** Who needs you and why, by agent id (see `setNeeds`). */
  private needs: ReadonlyMap<string, Need> = new Map();
  /**
   * On a repository, how bad each agent's work stands (the tone of their worst status line,
   * see `agentStatus`); absent when nothing is wrong. The demo shows mood instead.
   */
  private readonly held = new Map<string, StatusTone>();
  /**
   * On a repository, whose run has gone quiet and how far (decision 57, see `runSilence`):
   * they think at the desk, then nap. Read again every few seconds, since silence grows while
   * the world stands still.
   */
  private readonly silences = new Map<string, Silence>();
  /** Scene time at which the statuses are next read again. */
  private statusAt = 0;
  /** Cheers owed to people not on stage yet (an event before the first frame), by agent id. */
  private readonly cheerLater = new Map<string, number>();
  /** Whether `setNeeds` ran before: the first list is what was already waiting, not news. */
  private needsKnown = false;
  private destroyed = false;
  private ready = false;
  private dprQuery: MediaQueryList | null = null;
  /** Per-frame scratch collections, reused to avoid allocating every frame. */
  private readonly busyIndex = new Map<string, number>();
  private readonly seen = new Set<string>();
  private readonly working = new Map<number, Actor | undefined>();
  /** What each lit desk's screen shows, by desk index (`state/screen.ts`). */
  private readonly screenModes = new Map<number, ScreenMode>();

  readonly stats: SceneStats = {
    frames: 0,
    ticks: 0,
    updateMs: 0,
    renderMs: 0,
    firstFrameAt: 0,
    drawnAt: 0,
    builtAt: 0,
    stepDowns: 0,
  };
  /** The tier whose settings are in effect; `quality.profile` is what the user wants now. */
  private applied: QualityProfile = quality.profile;
  private unsubscribeQuality: (() => void) | null = null;
  /** Whether the current idle stretch has had its cull already. */
  private culledIdle = false;
  private readonly viewRect = new Rectangle();
  private theme: SceneTheme = 'dark';
  private style: SceneStyle = 'classic';
  /** The name tags' enlargement for the current zoom (see `tagScaleFor`). */
  private tagScale = 1;

  constructor(private callbacks: SceneCallbacks) {}

  private get profile(): QualityProfile {
    return quality.profile;
  }

  /**
   * Creates the renderer and mounts the canvas into `host`. Resolves to false
   * when the scene was destroyed while initialising (nothing is mounted then);
   * rejects when no renderer can be created, e.g. with WebGL unavailable.
   */
  async init(host: HTMLElement): Promise<boolean> {
    this.host = host;
    // The room is painted in the background while the renderer starts (see `prepaint.ts`).
    prepaint.request(this.plan, this.officeTheme);
    await this.app.init({
      background: sceneBackground(this.theme, this.style),
      resizeTo: host,
      antialias: this.profile.antialias,
      resolution: pixelRatio(this.profile),
      autoDensity: true,
    });
    await prepaint.settle(PREPAINT_WAIT_MS);
    if (this.destroyed) {
      this.app.destroy(true, { children: true });
      return false;
    }
    this.ready = true;
    // The theme may have changed while the renderer was starting.
    this.app.renderer.background.color = sceneBackground(this.theme, this.style);
    host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.camera);
    this.fade.rect(-1e5, -1e5, 2e5, 2e5).fill(0x05060c);
    this.fade.alpha = 0;
    this.fade.visible = false;
    this.app.stage.addChild(this.fade);
    this.objects.sortableChildren = true;
    this.applyQuality(this.profile);
    this.unsubscribeQuality = quality.onChange((profile) => this.applyQuality(profile, true));
    this.buildOffice();
    this.overlay.addChild(this.lighting.shade, this.lights, this.effects);

    this.app.stage.eventMode = 'static';
    // A character's hand cursor is the page's, so the pixel cursors (ui/cursors.ts) reach the office too.
    this.app.renderer.events.cursorStyles.pointer = 'var(--cursor-pointer)';
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on('pointerdown', (e) => this.onPointerDown(e));
    this.app.stage.on('pointermove', (e) => this.onPointerMove(e));
    this.app.stage.on('pointerup', (e) => this.onPointerUp(e));
    this.app.stage.on('pointerupoutside', () => this.cam.cancelDrag());
    this.app.canvas.addEventListener('wheel', this.onWheel, { passive: false });

    // `resizeTo` only follows window resizes; the host can change size on its own (panels).
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.ready) return;
      this.app.resize();
      this.fit();
      this.wake();
    });
    this.resizeObserver.observe(host);
    this.fit();
    this.watchPixelRatio();
    // The application would render on every tick; the scene decides when a frame is worth drawing.
    this.app.ticker.remove(this.app.render, this.app);
    this.app.ticker.add(this.frame, this);
    return true;
  }

  /** The display loop: draws a frame when the frame clock says one is due (see `loop.ts`). */
  private frame(ticker: Ticker): void {
    this.stats.ticks++;
    const step = this.clock.tick(ticker.deltaMS, this.profile.idleFps);
    if (!step) return;
    const t0 = performance.now();
    this.update(step.dt);
    // Nothing changes place between idle frames, so one cull after the last active frame holds.
    if (step.active || !this.culledIdle) {
      this.cull();
      this.culledIdle = !step.active;
    }
    const t1 = performance.now();
    // Canvases painted since the last frame (a new hire, a new pose) reach their pages first.
    this.atlas?.flush();
    this.app.renderer.render(this.app.stage);
    const t2 = performance.now();
    this.stats.frames++;
    this.stats.updateMs += t1 - t0;
    this.stats.renderMs += t2 - t1;
    if (this.stats.firstFrameAt === 0) this.stats.firstFrameAt = t2;
    this.stats.drawnAt = t2;
    // Lowers the automatic quality tier when busy frames keep missing the 60 fps budget.
    if (step.active && this.clock.measure(t2 - t0) && quality.stepDown()) this.stats.stepDowns++;
  }

  /** Keeps drawing at full rate for a moment: called on motion and input. */
  wake(seconds = WAKE_SECONDS): void {
    this.clock.wake(seconds);
  }

  /**
   * Puts a tier's settings into effect: canvas sharpness, glows, particle counts. With
   * `rebuild`, sprites are baked again at the tier's texture scale (the cast is recreated
   * on the next frame). Antialiasing of the canvas itself applies from the next start.
   */
  private applyQuality(profile: QualityProfile, rebuild = false): void {
    const scaleChanged = profile.textureScale !== this.applied.textureScale;
    this.applied = profile;
    this.clock.resetCosts();
    this.effects.particleScale = profile.particles;
    if (this.app.renderer) {
      const resolution = pixelRatio(profile);
      if (resolution !== this.app.renderer.resolution) {
        this.app.renderer.resize(this.app.screen.width, this.app.screen.height, resolution);
      }
    }
    if (rebuild && scaleChanged && this.ready) {
      for (const actor of this.everyone()) this.disposeActor(actor);
      this.actors.clear();
      this.founder = null;
      this.buildOffice();
    }
    this.wake();
  }

  /** How many characters are on stage. */
  get actorCount(): number {
    return this.actors.size;
  }

  /**
   * Bytes held by every texture the renderer manages: atlas pages, flattened floor and
   * walls, text. These live in the GPU and in the driver, outside the JS heap.
   */
  textureBytes(): number {
    const renderer = this.app.renderer as
      { texture?: { managedTextures?: readonly (TextureSource | null)[] } } | undefined;
    const textures = renderer?.texture?.managedTextures;
    if (!textures) return 0;
    let bytes = 0;
    for (const source of textures) if (source) bytes += source.pixelWidth * source.pixelHeight * 4;
    return bytes;
  }

  /** The atlas pages as PNG data URLs, for debugging and the perf tooling. */
  async atlasImages(): Promise<string[]> {
    if (!this.atlas || !this.app.renderer) return [];
    const out: string[] = [];
    this.atlas.flush();
    for (const page of this.atlas.pageTextures) out.push(await this.app.renderer.extract.base64(page));
    return out;
  }

  /** The atlas for the current tier, created on first use. */
  private getAtlas(): Atlas {
    if (!this.atlas || this.atlas.scale !== this.profile.textureScale) {
      this.atlas?.destroy();
      this.atlas = new Atlas(this.app.renderer, this.profile.textureScale, this.profile.antialias);
    }
    return this.atlas;
  }

  /** Skips drawing whatever lies outside the view: furniture and people off-screen when zoomed in. */
  private cull(): void {
    if (!this.app.renderer) return;
    // The culler compares global (screen) bounds; a margin keeps things whose shadow or
    // bubble reaches into the view from popping.
    const m = 100 * this.camera.scale.x;
    this.viewRect.set(-m, -m, this.app.screen.width + 2 * m, this.app.screen.height + 2 * m);
    Culler.shared.cull(this.objects, this.viewRect, false);
    Culler.shared.cull(this.lights, this.viewRect, false);
  }

  /** Keeps the canvas crisp when the window moves to another screen or the page is zoomed. */
  private watchPixelRatio(): void {
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange);
    if (typeof window.matchMedia !== 'function') return;
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.dprQuery.addEventListener('change', this.onPixelRatioChange);
  }

  private onPixelRatioChange = (): void => {
    if (this.destroyed || !this.app.renderer) return;
    const resolution = pixelRatio(this.profile);
    if (resolution !== this.app.renderer.resolution) {
      this.app.renderer.resize(this.app.screen.width, this.app.screen.height, resolution);
    }
    this.watchPixelRatio();
  };

  destroy(): void {
    this.destroyed = true;
    this.unsubscribeQuality?.();
    this.unsubscribeQuality = null;
    this.resizeObserver?.disconnect();
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange);
    this.dprQuery = null;
    // Before `init` finishes the app is not ours to tear down: `init` does it once it resumes.
    if (this.ready) {
      this.ready = false;
      this.app.canvas.removeEventListener('wheel', this.onWheel);
      this.app.destroy(true, { children: true });
    }
    this.lighting.destroy();
    this.atlas?.destroy();
    this.atlas = null;
  }

  /**
   * Picks the office for the world the scene is about to show and starts painting it, so
   * the room is ready when the renderer is. Call before `init`.
   */
  prepare(world: World | null): void {
    if (world && !this.world) {
      const office = officeFor(world);
      this.planKey = office.key;
      this.plan = office.plan();
    }
    prepaint.request(this.plan, this.officeTheme);
  }

  setWorld(world: World): void {
    const prev = this.world;
    this.world = world;
    // Another world altogether (a new game, another workspace): ids start over, so the cast
    // is replaced at once rather than walking out and in, and the office is rebuilt in place.
    if (
      prev &&
      (world.workspaceId !== prev.workspaceId || world.seed !== prev.seed || world.nextId < prev.nextId)
    ) {
      this.restart();
    }
    this.syncLevel(world);
    this.focus = founderFocus(world);
    this.setNeeds(needsOf(attentionItems(world)));
    this.syncStatus(world);
  }

  /**
   * Reads how each agent's work stands (`held`) and whose run has gone quiet (`silences`):
   * on every world, and every few seconds between worlds, since both move by the wall clock.
   * A pose that changed gets drawn at once.
   */
  private syncStatus(world: World): void {
    this.statusAt = this.time + STATUS_EVERY;
    const before = Array.from(this.silences, ([id, kind]) => `${id}:${kind}`).join(' ');
    this.held.clear();
    this.silences.clear();
    if (world.settings.mode === 'real') {
      const now = Date.now();
      for (const agent of world.agents) {
        const worst = agentStatus(world, agent, now)[0];
        if (worst) this.held.set(agent.id, worst.tone);
        const silent = runSilence(world, agent, now);
        const kind = silent && silenceKind(silent.ms);
        if (kind) this.silences.set(agent.id, kind);
      }
    }
    if (Array.from(this.silences, ([id, kind]) => `${id}:${kind}`).join(' ') !== before) this.wake(0.5);
  }

  /** Forgets the cast and the room, as if the next world were the first. */
  private restart(): void {
    for (const actor of this.everyone()) this.disposeActor(actor);
    this.actors.clear();
    this.founder = null;
    this.moving = null;
    this.fade.visible = false;
    this.fade.alpha = 0;
    this.fadeTo = 0;
    this.hadWorld = false;
    // A room still being painted for the old world (a row added) is not the new one's either.
    if (this.arriving) this.camera.visible = false;
    this.lastEventId = -1;
    this.chips.length = 0;
    this.cheerLater.clear();
    // Who waits belongs to the old world; the next list is the new office opening.
    this.needs = new Map();
    this.needsKnown = false;
    this.selected = null;
    this.cam.focus = null;
    this.wake();
  }

  /**
   * Rebuilds the room when the office moves to the next level or the team outgrows its
   * desks (a row is added below). Called every frame, so a change that came in during a
   * move is picked up once the move is over; the plan is only made again when the level
   * or the number of desks needed changes.
   */
  private syncLevel(world: World): void {
    const office = officeFor(world);
    if (office.key === this.planKey || this.moving) return;
    this.planKey = office.key;
    const next = office.plan();
    if (next.style === this.plan.style && next.desks.length === this.plan.desks.length) return;
    if (this.hadWorld && next.style !== this.plan.style) {
      // A new office: fade out, rebuild in the dark, fade in with everyone at the door. The
      // new room is painted in the background meanwhile.
      prepaint.request(next, this.officeTheme);
      this.moving = next;
      this.fadeTo = 1;
      this.fade.visible = true;
      this.wake(MOVE_FADE * 2 + 1);
      return;
    }
    this.plan = next;
    this.fit();
    // A bigger room is a few hundred milliseconds of painting: the worker does it while the
    // people get ready. After a restart nothing of the old office belongs to the new world,
    // so none of it shows meanwhile; a growing team carries on in the old room.
    if (this.ready && prepaint.request(next, this.officeTheme)) {
      this.arriving = next;
      if (!this.hadWorld) this.camera.visible = false;
      void prepaint.settle(PREPAINT_WAIT_MS).then(() => {
        if (!this.destroyed && this.arriving === next) this.buildOffice();
      });
      return;
    }
    this.buildOffice();
  }

  /** Whether the room for the current plan is still being painted (see `arriving`). */
  get roomPending(): boolean {
    return this.arriving !== null;
  }

  /** The cast of the next world sits down at once; for the perf tooling, which swaps whole offices. */
  arriveNow(): void {
    this.skipEntrances = true;
  }

  private updateMove(dt: number): void {
    if (!this.fade.visible) return;
    const step = dt / MOVE_FADE;
    this.fade.alpha = Math.max(0, Math.min(1, this.fade.alpha + (this.fadeTo === 1 ? step : -step)));
    this.wake(0.1);
    if (this.fadeTo === 1 && this.fade.alpha >= 1 && this.moving) {
      this.plan = this.moving;
      this.moving = null;
      this.buildOffice();
      this.fit();
      const door = this.plan.door.tile;
      let i = 0;
      // The founder comes in first, the team after.
      const entering = this.founder ? [this.founder, ...this.actors.values()] : this.actors.values();
      for (const actor of entering) {
        actor.pos = { ...door };
        actor.target = { ...door };
        actor.path = [];
        actor.wander = null;
        actor.enterAt = this.time + MOVE_FADE + i * 0.35;
        actor.char.visible = false;
        actor.bubble.visible = false;
        i += 1;
      }
      this.fadeTo = 0;
    } else if (this.fadeTo === 0 && this.fade.alpha <= 0) {
      this.fade.visible = false;
    }
  }

  setSelected(id: string | null): void {
    this.selected = id;
    for (const actor of this.actors.values()) {
      actor.char.setSelected(actor.id === id);
      actor.char.setHovered(false);
    }
    this.wake();
  }

  /** Glides the camera so the agent sits in the middle of the view. */
  focusOn(agentId: string): void {
    if (!this.actors.has(agentId) || !this.app.renderer) return;
    this.cam.focus = agentId;
  }

  /** Zooms around the centre of the view; `factor` > 1 zooms in. */
  zoomBy(factor: number): void {
    this.cam.zoomBy(factor);
  }

  resetView(): void {
    this.cam.reset(this.plan);
    // The camera moved: what is on screen changed, so the next frame draws and culls again.
    this.wake();
  }

  /**
   * Who needs you and why, by agent id: a «?» or «!» beside their name, no typing while
   * they wait, and a short sound when someone starts waiting (not for the first list,
   * which is what was already waiting when the office opened). `setWorld` passes each
   * world's needs-you list through here.
   */
  setNeeds(needs: ReadonlyMap<string, Need>): void {
    // Every world update brings the list again; mostly nothing changed.
    if (this.needsKnown && sameNeeds(needs, this.needs)) return;
    const started = this.needsKnown && [...needs.keys()].some((id) => !this.needs.has(id));
    this.needs = needs;
    this.needsKnown = true;
    for (const [id, actor] of this.actors) actor.char.setNeed(needs.get(id) ?? null);
    if (started) audio.play('waiting');
    this.wake();
  }

  /**
   * Shows the office in another theme (decision 48). Before `init` it only decides what the
   * room will be painted in (call it before `prepare`); after, the new look is painted in the
   * background and the room is rebuilt in it once it is ready, the people carrying on where
   * they are.
   */
  setOfficeTheme(id: OfficeThemeId): void {
    const theme = themeOf(id);
    if (theme === this.officeTheme) return;
    this.officeTheme = theme;
    // Before `init`, `prepare` and `init` paint the room in it.
    if (!this.ready) return;
    // Mid-move, the room to paint is the one being moved to; the move builds it.
    prepaint.request(this.moving ?? this.plan, theme);
    void prepaint.settle(PREPAINT_WAIT_MS).then(() => {
      if (this.destroyed || this.officeTheme !== theme || this.moving) return;
      this.buildOffice();
      this.wake();
    });
  }

  /** Follows the interface theme and style: the colour round the office. */
  setTheme(theme: SceneTheme, style: SceneStyle = this.style): void {
    if (theme === this.theme && style === this.style) return;
    this.theme = theme;
    this.style = style;
    if (this.ready) this.app.renderer.background.color = sceneBackground(theme, style);
    this.wake();
  }

  play(effects: Effect[]): void {
    // Nothing renders in a hidden tab; queuing effects would only burst out on return.
    if (typeof document !== 'undefined' && document.hidden) return;
    this.wake();
    for (const effect of effects) {
      switch (effect.kind) {
        case 'points': {
          const id = effect.agentId;
          if (effect.points.design) this.chip(id, '+1 ✎', PAL.design, false);
          if (effect.points.tech) this.chip(id, '+1 ⚙', PAL.tech, false);
          if (effect.points.bugs) this.chip(id, '+1 🐞', PAL.bug, false);
          break;
        }
        case 'level_up': {
          const actor = this.actors.get(effect.agentId);
          if (actor) this.effects.levelUp(actor.char.position.x, actor.char.position.y - 40);
          break;
        }
        case 'release':
        case 'office_upgrade':
          this.celebrate(this.actors.values());
          break;
        case 'hire': {
          const actor = this.actors.get(effect.agentId);
          if (actor) {
            this.effects.levelUp(actor.char.position.x, actor.char.position.y - 40);
            actor.cheerUntil = this.time + 2;
          }
          break;
        }
      }
    }
  }

  private buildOffice(): void {
    // Whichever way the room for the current plan comes to be built, it is no longer awaited.
    this.arriving = null;
    this.camera.visible = true;
    // The cast survives a rebuild: every tile of a smaller office exists in the bigger one,
    // so people carry on from where they are instead of popping back to their seats.
    const chars = new Set<Container>([...this.everyone()].map((a) => a.char));
    // Old floor, walls, furniture and lamps go for good (the floor and walls own their
    // textures; everything else borrows the atlas); the persistent layers are kept.
    const kept = new Set<Container>([this.objects, this.overlay, this.outside, this.lighting.sunlight]);
    for (const child of this.camera.removeChildren()) {
      if (!kept.has(child)) {
        child.destroy({ children: true, texture: true, textureSource: true });
      }
    }
    for (const child of this.objects.removeChildren()) {
      if (!chars.has(child)) child.destroy({ children: true });
    }
    for (const child of this.lights.removeChildren()) child.destroy({ children: true });
    this.desks.clear();
    this.lamps.clear();
    this.screenGlows.clear();

    const atlas = this.getAtlas();
    const theme = this.officeTheme;
    const floor = drawFloor(this.plan, atlas, theme);
    const walls = drawWalls(this.plan, atlas, theme);
    this.camera.addChild(this.outside, walls, floor, this.lighting.sunlight, this.objects);
    this.outsideKey = '';
    this.litMinute = -1;
    this.lighting.layout(this.plan, this.app.renderer, theme);
    for (const item of this.plan.furniture) {
      if (item.kind === 'desk') continue;
      this.objects.addChild(drawFurniture(item, atlas, theme));
    }
    const addDesk = (slot: DeskSlot, index: number) => {
      const desk = drawDesk(slot.desk.x, slot.desk.y, atlas, theme);
      this.desks.set(index, desk);
      this.objects.addChild(desk.container, drawChair(slot.seat.x, slot.seat.y, atlas, theme));
      // A soft bloom over the desk's lamp light at night, in the theme's lamp colour.
      const lamp = new Sprite(this.lighting.halo);
      lamp.anchor.set(0.5);
      lamp.width = 84;
      lamp.height = 42;
      lamp.tint = theme.light.bloom;
      lamp.position.set(desk.screenAt.x, desk.screenAt.y - 10);
      lamp.blendMode = 'add';
      lamp.visible = false;
      lamp.cullable = true;
      this.lamps.set(index, lamp);
      // The screen faces the person at the desk: its light falls on them, in the colour of
      // what it shows (decision 52).
      const glow = new Sprite(this.lighting.halo);
      glow.anchor.set(0.5);
      glow.width = SCREEN_GLOW.w;
      glow.height = SCREEN_GLOW.h;
      glow.position.set(desk.screenAt.x + SCREEN_GLOW.x, desk.screenAt.y + SCREEN_GLOW.y);
      glow.blendMode = 'add';
      glow.visible = false;
      glow.cullable = true;
      this.screenGlows.set(index, glow);
      this.lights.addChild(lamp, glow);
    };
    this.plan.desks.forEach(addDesk);
    addDesk(this.plan.founder, FOUNDER_DESK);
    for (const actor of this.everyone()) {
      this.objects.addChild(actor.char);
      // New furniture may stand on the old route, and a goal that had no way to it may have one now.
      const there = Math.round(actor.pos.x) === actor.target.x && Math.round(actor.pos.y) === actor.target.y;
      if (actor.path.length > 0 || !there) {
        actor.path = findPath(
          this.plan,
          { x: Math.round(actor.pos.x), y: Math.round(actor.pos.y) },
          actor.target,
        );
      }
    }
    this.camera.addChild(this.overlay);
    for (const child of this.objects.children) child.cullable = true;
    this.stats.builtAt = performance.now();
    this.wake();
  }

  private disposeActor(actor: Actor): void {
    actor.char.destroy({ children: true });
    actor.bubble.destroy({ children: true });
  }

  /** The agents on stage, then the founder. */
  private *everyone(): Generator<Actor> {
    yield* this.actors.values();
    if (this.founder) yield this.founder;
  }

  private fit(): void {
    this.cam.fit(this.plan);
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.cam.wheel(this.plan, e.deltaY, e.deltaMode, { x: e.offsetX, y: e.offsetY })) this.wake();
  };

  private onPointerDown(e: FederatedPointerEvent): void {
    this.wake();
    this.cam.pointerDown(e.global);
  }

  private onPointerMove(e: FederatedPointerEvent): void {
    // Hover highlights change under a moving pointer even without a drag.
    this.wake();
    this.cam.pointerMove(this.plan, e.global);
  }

  private onPointerUp(e: FederatedPointerEvent): void {
    if (!this.cam.pointerUp()) return;
    // A plain click: pick the nearest character under the cursor, else deselect.
    const best = pickActor(this.everyone(), this.camera.toLocal(e.global));
    if (best && best === this.founder) {
      // The founder is the owner: no card, but «Dress up».
      this.lastClick = null;
      this.callbacks.onFounder?.();
      return;
    }
    this.callbacks.onSelect(best ? best.id : null);
    // A double click on someone brings the camera to them.
    const now = performance.now();
    if (
      best &&
      this.lastClick &&
      this.lastClick.id === best.id &&
      now - this.lastClick.at < DOUBLE_CLICK_MS
    ) {
      this.focusOn(best.id);
      this.lastClick = null;
    } else {
      this.lastClick = best ? { id: best.id, at: now } : null;
    }
  }

  private ensureActor(agent: Agent): Actor {
    let actor = this.actors.get(agent.id);
    if (actor) return actor;
    const seat = seatOf(this.plan, agent);
    // A new hire comes in through the door; the cast of the first world is already seated.
    const entering = this.hadWorld && !this.skipEntrances;
    const start = entering ? this.plan.door.tile : seat;
    if (entering) audio.play('door');
    const char = new Character(outfitOf(agent.look, agent.role), agent.name, agent.role, this.getAtlas());
    const bubble = new SpeechBubble();
    actor = {
      id: agent.id,
      char,
      bubble,
      pos: { ...start },
      path: [],
      target: { ...start },
      sayRef: null,
      sayKey: '',
      cheerUntil: this.cheerLater.get(agent.id) ?? 0,
      idleFor: Math.random() * WANDER_AFTER,
      wander: null,
      codeSeed: Math.random() * 100,
      leaving: false,
      enterAt: 0,
      napAt: 0,
      bubbleY: 0,
    };
    char.setTagScale(this.tagScale);
    char.cullable = true;
    this.objects.addChild(char);
    // Bubbles go over the night tint and the lamps; effects stay on top of every bubble.
    this.overlay.addChild(bubble, this.effects);
    this.actors.set(agent.id, actor);
    this.cheerLater.delete(agent.id);
    char.setSelected(agent.id === this.selected);
    this.wake();
    return actor;
  }

  private update(dt: number): void {
    this.time += dt;
    const world = this.world;
    if (!world) return;
    this.syncLevel(world);
    if (this.time >= this.statusAt) this.syncStatus(world);
    this.updateMove(dt);
    const busyIndex = this.busyIndex;
    const seen = this.seen;
    busyIndex.clear();
    seen.clear();
    for (const agent of world.agents) {
      // Spread agents who share a spot (coffee machine queue) across its tiles.
      const n = busyIndex.get(agent.activity) ?? 0;
      busyIndex.set(agent.activity, n + 1);
      seen.add(agent.id);
      this.updateActor(this.ensureActor(agent), agent, n, dt);
    }
    for (const [id, actor] of this.actors) {
      if (seen.has(id)) {
        actor.leaving = false;
        continue;
      }
      // Fired or removed: walk out through the door, then vanish.
      if (!actor.leaving) {
        actor.leaving = true;
        actor.wander = null;
        actor.enterAt = 0;
        actor.char.visible = true;
        actor.bubble.hide();
        actor.char.setSelected(false);
        actor.target = { ...this.plan.door.tile };
        actor.path = findPath(
          this.plan,
          { x: Math.round(actor.pos.x), y: Math.round(actor.pos.y) },
          actor.target,
        );
      }
      if (this.walk(actor, dt)) {
        actor.char.anim = 'walk';
        actor.char.update(dt);
        place(actor, false);
        continue;
      }
      audio.play('door');
      this.disposeActor(actor);
      this.actors.delete(id);
    }
    this.updateFounder(world, dt);
    this.updateTags();
    if (spreadBubbles(this.everyone())) this.wake(0.1);
    this.placeChips();
    this.hadWorld = true;
    this.skipEntrances = false;
    this.updateDesks(world);
    this.updateLight(dt);
    this.updateAmbience(dt);
    this.updateCamera(dt);
    this.effects.update(dt);
    if (this.effects.alive) this.wake(0.1);
  }

  /** Keeps name tags readable at the current zoom: enlarged when the office is far out. */
  private updateTags(): void {
    const scale = tagScaleFor(this.camera.scale.x);
    if (scale === this.tagScale) return;
    this.tagScale = scale;
    for (const actor of this.everyone()) actor.char.setTagScale(scale);
  }

  /** Smooth zoom and camera glides. */
  private updateCamera(dt: number): void {
    const actor = this.cam.focus ? this.actors.get(this.cam.focus) : undefined;
    if (this.cam.focus && !actor) this.cam.focus = null;
    const target = actor ? { x: actor.char.position.x, y: actor.char.position.y - 30 } : null;
    if (this.cam.update(dt, this.plan, target)) this.wake(0.1);
  }

  /** Steam over the coffee machines. */
  private updateAmbience(dt: number): void {
    if (!this.profile.steam) return;
    this.steamAt -= dt;
    if (this.steamAt > 0) return;
    this.steamAt = 0.35 + Math.random() * 0.3;
    for (const item of this.plan.furniture) {
      if (item.kind !== 'coffee') continue;
      const f = toScreen(item.x + 0.75, item.y + 0.8);
      this.effects.steam(f.sx, f.sy - 42);
    }
  }

  /** One step along the actor's path; true while there is still a path to walk. */
  private walk(actor: Actor, dt: number): boolean {
    const moved = stepAlong(actor, dt);
    if (moved) this.wake(0.1);
    return moved;
  }

  /**
   * Queues a chip over a person, or over the whiteboard when there is no such person and
   * `orBoard` is set. It is placed by `placeChips` once this frame's bubbles are laid out.
   */
  private chip(agentId: string | undefined, text: string, color: number, orBoard = true): void {
    this.chips.push({ agentId, text, color, orBoard });
  }

  /** Floats the queued chips, each above its person's bubble when one shows. */
  private placeChips(): void {
    if (this.chips.length === 0) return;
    for (const c of this.chips) {
      const actor = c.agentId ? this.actors.get(c.agentId) : undefined;
      if (!actor && !c.orBoard) continue;
      const at = actor ? chipAt(actor) : this.boardAt();
      this.effects.float(at.x, at.y, c.text, c.color);
    }
    this.chips.length = 0;
  }

  /** Confetti over the office, and these people cheer for a moment. */
  private celebrate(cheering: Iterable<Actor>): void {
    const l = toScreen(0, this.plan.height);
    const r = toScreen(this.plan.width, 0);
    this.effects.confetti(l.sx, r.sx, toScreen(0, 0).sy - WALL_H);
    for (const actor of cheering) actor.cheerUntil = this.time + 3;
  }

  /** Who wrote a task's work: the agents its subtasks went to (or the task's own agent). */
  private authorsOf(taskId: string | undefined): string[] {
    const tasks = this.world?.tasks.filter((t) => t.id === taskId || t.parentId === taskId) ?? [];
    return [...new Set(tasks.map((t) => t.assigneeId).filter((id): id is string => id !== null))];
  }

  /** Where a task-level event shows: over the whiteboard, the office's notice board. */
  private boardAt(): { x: number; y: number } {
    const board = this.plan.furniture.find((f) => f.kind === 'board');
    const t = board ? toScreen(board.x + 0.5, board.y + 0.5) : toScreen(this.plan.width / 2, 0.5);
    return { x: t.sx + 12, y: t.sy - 80 };
  }

  /**
   * Shows what just happened in the office: a chip over the person an event is about,
   * or over the whiteboard for events about a task. Each event is shown once.
   */
  showEvents(events: GameEvent[]): void {
    let newest = this.lastEventId;
    const hidden = typeof document !== 'undefined' && document.hidden;
    for (const e of events) {
      if (e.id <= this.lastEventId) continue;
      newest = Math.max(newest, e.id);
      if (hidden) continue;
      const id = e.agentId;
      switch (e.kind) {
        case 'task_assigned':
          this.chip(id, '📋', PAL.tech);
          break;
        case 'task_submitted':
          this.chip(id, '📤', PAL.tech);
          break;
        case 'review_started':
          this.chip(id, '🔍', PAL.design);
          break;
        case 'task_rework':
          this.chip(id, '↺', PAL.bug);
          break;
        case 'agent_error':
          this.chip(id, '⚠', PAL.bug);
          break;
        case 'task_done':
          this.chip(undefined, '✓', 0x3f9b5a);
          break;
        case 'task_cancelled':
          this.chip(undefined, '✕', 0x7a7a85);
          break;
        case 'check_failed':
          this.chip(id, '✗', PAL.bug);
          break;
        case 'work_ready':
          this.chip(id, '📬', PAL.design);
          break;
        case 'changes_requested':
          this.chip(undefined, '↺', PAL.bug);
          break;
        case 'work_accepted': {
          // On a repository the office celebrates only work you accepted: its authors cheer.
          this.chip(undefined, '✓', 0x3f9b5a);
          const authors = this.authorsOf(e.taskId);
          this.celebrate(authors.flatMap((who) => this.actors.get(who) ?? []));
          // Before the first frame nobody is on stage yet: they cheer as they appear.
          for (const who of authors) if (!this.actors.has(who)) this.cheerLater.set(who, this.time + 3);
          break;
        }
        default:
          continue;
      }
      this.wake();
    }
    this.lastEventId = newest;
  }

  private updateActor(actor: Actor, agent: Agent, index: number, dt: number): void {
    if (actor.enterAt > this.time) {
      // Still outside after a move; comes in when it is their turn.
      actor.char.visible = false;
      actor.bubble.visible = false;
      return;
    }
    if (!actor.char.visible) {
      actor.char.visible = true;
      actor.bubble.visible = true;
      this.wake();
    }
    const need = this.needs.get(agent.id) ?? null;
    const held = this.held.get(agent.id);
    if (need || held === 'bad') {
      // Their work stands until you act: they stay at the desk rather than nap or stroll.
      actor.wander = null;
      actor.idleFor = 0;
    } else {
      planWander(actor, agent, dt, {
        plan: this.plan,
        actors: this.actors.values(),
        time: this.time,
        night: isNight(this.dayMinutes),
      });
    }
    // On a repository the face says how the work stands, not a made-up mood (decision 22):
    // worried while it is held up until you act, otherwise calm.
    if (this.world?.settings.mode === 'real') actor.char.setFace(held === 'bad' ? 'sad' : 'neutral');
    else actor.char.setState(agent.mood);
    actor.char.setNeed(need);
    const want = spotFor(this.plan, actor, agent, index, this.time);
    if (want.x !== actor.target.x || want.y !== actor.target.y) {
      actor.target = want;
      actor.path = findPath(this.plan, { x: Math.round(actor.pos.x), y: Math.round(actor.pos.y) }, want);
    }

    let anim: Anim = 'walk';
    let seated = false;
    if (!this.walk(actor, dt)) {
      const pose = poseFor(actor, agent, this.time, this.silences.get(agent.id) ?? null);
      anim = pose.anim;
      seated = pose.seated;
      if (pose.face !== null) actor.char.face(pose.face);
      if (anim === 'nap' && this.time > actor.napAt) {
        actor.napAt = this.time + 1.6;
        const { x, y } = actor.char.position;
        this.effects.float(x + 10, y - 56, 'z', 0x8fb3e6, 0.8, true);
      }
    }
    // Someone who waits on you is not at work, whatever the task says: no typing.
    if (need && anim === 'type') anim = 'think';
    if (this.time < actor.cheerUntil && actor.path.length === 0) {
      anim = 'cheer';
      this.wake(0.1);
    }
    actor.char.anim = anim;
    actor.char.update(dt);
    place(actor, seated);

    // Snapshots bring a fresh object every tick, so a new reference alone does not mean a new line.
    if (agent.say !== actor.sayRef) {
      actor.sayRef = agent.say;
      const key = lineKey(agent.say);
      if (key !== actor.sayKey) {
        actor.sayKey = key;
        this.showLine(actor, agent);
        this.wake();
      }
    }
    actor.bubble.update(dt);
  }

  /**
   * The founder's figure, named and dressed as the world says: made at its desk the first
   * time, and made again where it stands when the owner renames or dresses it.
   */
  private ensureFounder(world: World): Actor {
    const name = world.founder.name ?? this.callbacks.translateLine({ key: 'founder.default_name' });
    const look = world.founder.look;
    const old = this.founder;
    if (old && name === this.founderName && sameOutfit(old.char.outfit, look)) return old;
    this.founderName = name;
    const char = new Character(copyOutfit(look), name, 'founder', this.getAtlas());
    char.setTagScale(this.tagScale);
    char.cullable = true;
    this.objects.addChild(char);
    this.wake();
    if (old) {
      char.visible = old.char.visible;
      old.char.destroy({ children: true });
      old.char = char;
      return old;
    }
    const seat = this.plan.founder.seat;
    this.founder = {
      id: 'founder',
      char,
      bubble: new SpeechBubble(),
      pos: { ...seat },
      path: [],
      target: { ...seat },
      sayRef: null,
      sayKey: '',
      cheerUntil: 0,
      idleFor: 0,
      wander: null,
      codeSeed: Math.random() * 100,
      leaving: false,
      enterAt: 0,
      napAt: 0,
      bubbleY: 0,
    };
    return this.founder;
  }

  /**
   * Moves the founder by `founderFocus`: by the agent whose work waits for the owner, standing
   * behind their chair and pointing at the screen now and then; else at its own desk, typing
   * and sitting back by turns, or thinking while it answers the owner (or while what waits
   * has nobody to stand by, a pause).
   */
  private updateFounder(world: World, dt: number): void {
    const founder = this.ensureFounder(world);
    if (founder.enterAt > this.time) {
      founder.char.visible = false;
      return;
    }
    if (!founder.char.visible) {
      founder.char.visible = true;
      this.wake();
    }
    const by = this.focus.kind === 'waiting' ? this.besideAgent(this.focus.item.agentId) : null;
    const want = by?.tile ?? this.plan.founder.seat;
    if (want.x !== founder.target.x || want.y !== founder.target.y) {
      founder.target = { ...want };
      founder.path = findPath(
        this.plan,
        { x: Math.round(founder.pos.x), y: Math.round(founder.pos.y) },
        want,
      );
    }
    let anim: Anim = 'walk';
    let seated = false;
    if (!this.walk(founder, dt)) {
      if (by) {
        anim = Math.sin(this.time * 1.1 + founder.codeSeed) > 0.5 ? 'point' : 'idle';
        founder.char.face(by.face);
      } else if (this.founderSeated()) {
        seated = true;
        anim =
          this.focus.kind !== 'desk'
            ? 'think'
            : (this.time + founder.codeSeed) % FOUNDER_TYPE_CYCLE < FOUNDER_TYPES
              ? 'type'
              : 'sit';
        founder.char.face(1);
      } else {
        anim = 'idle';
      }
    }
    founder.char.anim = anim;
    founder.char.update(dt);
    place(founder, seated);
  }

  /** Whether the founder is in its chair (not on its way there, nor standing by someone). */
  private founderSeated(): boolean {
    const f = this.founder;
    if (!f || f.path.length > 0 || f.enterAt > this.time) return false;
    const seat = this.plan.founder.seat;
    return f.pos.x === seat.x && f.pos.y === seat.y && f.target.x === seat.x && f.target.y === seat.y;
  }

  /** Where the founder stands by this agent, while they are on stage: see `besideOf`. */
  private besideAgent(agentId: string | null): { tile: GridPoint; face: 1 | -1 } | null {
    const actor = agentId ? this.actors.get(agentId) : undefined;
    if (!actor || actor.leaving || actor.enterAt > this.time) return null;
    return besideOf(this.plan, actor.target);
  }

  /** Puts the lines on show into the current language; called when the language changes. */
  relabel(): void {
    if (!this.world) return;
    for (const agent of this.world.agents) {
      const actor = this.actors.get(agent.id);
      if (actor?.bubble.visible && agent.say) actor.bubble.retext(this.callbacks.translateLine(agent.say));
    }
    this.wake();
  }

  private showLine(actor: Actor, agent: Agent): void {
    if (agent.say) {
      const thinking = agent.say.key.startsWith('say.think');
      actor.bubble.say(this.callbacks.translateLine(agent.say), thinking ? 6 : 4.5, thinking);
    } else {
      actor.bubble.hide();
    }
  }

  private updateDesks(world: World): void {
    const working = this.working;
    working.clear();
    this.screenModes.clear();
    for (const agent of world.agents) {
      // What the agent's screen shows is what it actually does (`state/screen.ts`).
      const screen = agentScreen(world, agent);
      if (!screen) continue;
      const index = agent.deskIndex % this.plan.desks.length;
      working.set(index, this.actors.get(agent.id));
      this.screenModes.set(index, screen.mode);
    }
    if (this.founder && this.founderSeated()) {
      working.set(FOUNDER_DESK, this.founder);
      this.screenModes.set(FOUNDER_DESK, 'read');
    }
    const lamps = this.daylight.lamps;
    const code = this.officeTheme.pal.code;
    for (const [index, desk] of this.desks) {
      const on = working.has(index);
      const lamp = this.lamps.get(index);
      if (lamp) {
        lamp.visible = on && lamps > 0.2 && this.profile.glow;
        lamp.alpha = 0.3 * lamps;
      }
      const glow = this.screenGlows.get(index);
      if (!on) {
        desk.screen.tint = lamps > 0.5 ? 0x2f3744 : 0x55606e;
        desk.screen.alpha = 1;
        if (glow) glow.visible = false;
        continue;
      }
      const actor = working.get(index);
      const mode = this.screenModes.get(index) ?? 'code';
      const light = screenLight(mode, this.time, actor?.codeSeed ?? index, code);
      desk.screen.tint = light.color;
      desk.screen.alpha = Math.min(1, 0.45 + light.alpha);
      if (glow) {
        glow.visible = true;
        glow.tint = light.color;
        // Stronger in a dark room, where a screen's light shows most.
        glow.alpha = light.alpha * (0.8 + 0.2 * lamps);
      }
    }
  }

  /**
   * The light of the hour, from the computer's clock (decision 44): checked every second,
   * the light map redrawn when the minute or the lit desks change, the view outside
   * repainted every five minutes.
   */
  private updateLight(dt: number): void {
    this.dayCheck -= dt;
    if (this.dayCheck <= 0) {
      this.dayCheck = 1;
      const minutes = Math.floor(this.pinnedDaytime ?? dayClock.minutes());
      if (minutes !== this.dayMinutes) {
        this.dayMinutes = minutes;
        this.daylight = daylightAt(minutes);
      }
    }
    if (this.litChanged()) {
      const screens: { x: number; y: number }[] = [];
      for (const index of this.working.keys()) {
        const desk = this.desks.get(index);
        if (desk) screens.push(desk.screenAt);
      }
      this.lighting.update({ light: this.daylight, screens });
    }
    const outside = `${this.officeTheme.id}:${this.plan.style}:${Math.floor(this.dayMinutes / 5)}`;
    if (outside !== this.outsideKey) {
      this.outsideKey = outside;
      for (const child of this.outside.removeChildren())
        child.destroy({ texture: true, textureSource: true });
      for (const view of drawOutside(
        this.plan,
        this.getAtlas(),
        this.daylight,
        this.dayMinutes,
        this.officeTheme,
      )) {
        this.outside.addChild(view);
      }
    }
  }

  /** Whether the minute or the desks in use changed since the light was drawn; remembers them. */
  private litChanged(): boolean {
    const lit = this.litDesks;
    let changed = this.litMinute !== this.dayMinutes || lit.length !== this.working.size;
    let i = 0;
    for (const index of this.working.keys()) {
      if (lit[i] !== index) {
        changed = true;
        lit[i] = index;
      }
      i++;
    }
    lit.length = i;
    this.litMinute = this.dayMinutes;
    return changed;
  }

  /**
   * Shows the light of a given minute of the day instead of the computer's clock (the
   * perf and screenshot tooling); null goes back to the clock.
   */
  setDaytime(minutes: number | null): void {
    this.pinnedDaytime = minutes;
    this.dayCheck = 0;
    this.wake();
  }
}

/**
 * The office a world needs: its level, with a desk for everyone. `key` tells two apart
 * cheaply; the plan itself is made only when asked for.
 */
function officeFor(world: World): { key: string; plan: () => OfficePlan } {
  const level = world.company.officeLevel;
  const needed = world.agents.reduce((m, a) => Math.max(m, a.deskIndex + 1), world.agents.length);
  return { key: `${level}:${needed}`, plan: () => makePlan(level, needed) };
}

/** Renderer resolution for the current screen, capped by the quality tier to keep big monitors fast. */
function pixelRatio(profile: QualityProfile): number {
  return Math.min(profile.maxResolution, window.devicePixelRatio || 1);
}

function sameNeeds(a: ReadonlyMap<string, Need>, b: ReadonlyMap<string, Need>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, need] of a) if (b.get(id) !== need) return false;
  return true;
}
