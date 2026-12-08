/**
 * The room and its furniture as display objects. The drawings themselves are painted
 * pixel by pixel in `art/` (one art pixel per scene unit) and baked into the atlas once;
 * this file places them, keeps the parts the scene animates apart (the view out of the
 * windows and the screens it lights) and stacks everything by depth.
 */
import { Container } from 'pixi.js';
import type { Sprite } from 'pixi.js';
import { depth, toScreen } from './iso';
import type { Furniture, OfficePlan } from './iso';
import type { Atlas } from './atlas';
import { MONITOR } from './art/props';
import { PROPS, floorKey, frozen, propKey, wallsKey } from './art/registry';
import { paintOutside } from './art/outside';
import { paintFloor, paintWalls } from './art/room';
import type { Daylight } from './daylight';
import { prepaint } from './prepaint';
import type { OfficeTheme } from './themes';

/** The floor and its slab as one baked sprite. */
export function drawFloor(plan: OfficePlan, atlas: Atlas, t: OfficeTheme): Sprite {
  return atlas.flattenCanvas(() => prepaint.drawing(floorKey(plan, t), () => paintFloor(plan, t)));
}

/**
 * The back walls with their windows, the entrance door and what hangs on them, as one
 * baked sprite. The panes are holes: the view outside (`art/outside.ts`) goes behind it.
 */
export function drawWalls(plan: OfficePlan, atlas: Atlas, t: OfficeTheme): Sprite {
  return atlas.flattenCanvas(() => prepaint.drawing(wallsKey(plan, t), () => paintWalls(plan, t)));
}

/** The view out of each window at the light of the hour, to go behind the walls. */
export function drawOutside(
  plan: OfficePlan,
  atlas: Atlas,
  light: Daylight,
  minutes: number,
  t: OfficeTheme,
): Sprite[] {
  return plan.windows.map((span) =>
    atlas.flattenCanvas(() => frozen(paintOutside(plan, span, light, minutes, t))),
  );
}

/** A piece of furniture in theme `t` as a sprite from the atlas. */
function propSprite(atlas: Atlas, name: string, t: OfficeTheme): Sprite {
  return atlas.canvasSprite(propKey(name, t), () => prepaint.prop(name, t));
}

export interface DeskVisual {
  container: Container;
  /** The screen's light around the monitor's back, tinted by what it shows (`screens.ts`). */
  screen: Sprite;
  /** The monitor's foot in scene coordinates, for the lamp light at night. */
  screenAt: { x: number; y: number };
}

export function drawDesk(x: number, y: number, atlas: Atlas, t: OfficeTheme): DeskVisual {
  const container = new Container();
  container.zIndex = depth(x, y) + 5;
  const at = toScreen(x, y);
  container.position.set(at.sx, at.sy);
  const body = propSprite(atlas, 'desk', t);
  const m = toScreen(MONITOR.x, MONITOR.y);
  const mx = Math.round(m.sx);
  const my = Math.round(m.sy);
  const screen = propSprite(atlas, 'desk-screen', t);
  const top = propSprite(atlas, 'desk-top', t);
  container.addChild(body, screen, top);
  return {
    container,
    screen,
    screenAt: { x: at.sx + mx, y: at.sy + my },
  };
}

export function drawChair(x: number, y: number, atlas: Atlas, t: OfficeTheme): Container {
  const container = new Container();
  container.zIndex = depth(x, y) + 1;
  const at = toScreen(x, y);
  container.position.set(at.sx, at.sy);
  container.addChild(propSprite(atlas, 'chair', t));
  return container;
}

/** A piece of furniture as a baked sprite on its tile. */
export function drawFurniture(item: Furniture, atlas: Atlas, t: OfficeTheme): Container {
  const container = new Container();
  container.zIndex = depth(item.x, item.y) + (item.kind === 'board' ? -2 : 5);
  const at = toScreen(item.x, item.y);
  container.position.set(at.sx, at.sy);
  const key = item.kind === 'wall' ? `furniture:wall:${item.dir ?? 'x'}` : `furniture:${item.kind}`;
  // Desks have parts of their own (`drawDesk`); every other kind is one drawing.
  if (PROPS[key]) container.addChild(propSprite(atlas, key, t));
  return container;
}
