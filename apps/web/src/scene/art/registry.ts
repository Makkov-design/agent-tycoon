/**
 * Everything the office paints, by name: the furniture (fixed drawings) and the room (one
 * floor and one pair of walls per room shape), each in the office theme it is painted in.
 * The scene and the paint worker (`worker.ts`) both go through here, so a drawing painted
 * ahead in the worker is found under the name the scene asks for.
 */
import type { OfficePlan } from '../plans';
import { themeOf } from '../themes';
import type { OfficeTheme } from '../themes';
import type { PixelCanvas, Pixels } from './canvas';
import type { PaintReply, PaintRequest } from './protocol';
import {
  paintBoard,
  paintChair,
  paintCoffee,
  paintCooler,
  paintDesk,
  paintDeskTop,
  paintInnerWall,
  paintPlant,
  paintRack,
  paintScreen,
  paintShelf,
  paintSofa,
  paintTable,
} from './props';
import { paintFloor, paintWalls } from './room';

/** The furniture's drawings by name; a desk is three (body, screen, what lies on it). */
export const PROPS: Readonly<Record<string, (t: OfficeTheme) => PixelCanvas>> = {
  desk: paintDesk,
  'desk-screen': paintScreen,
  'desk-top': paintDeskTop,
  chair: paintChair,
  'furniture:rack': paintRack,
  'furniture:table': paintTable,
  'furniture:coffee': paintCoffee,
  'furniture:board': paintBoard,
  'furniture:plant': paintPlant,
  'furniture:shelf': paintShelf,
  'furniture:cooler': paintCooler,
  'furniture:sofa': paintSofa,
  'furniture:wall:x': (t) => paintInnerWall('x', t),
  'furniture:wall:y': (t) => paintInnerWall('y', t),
};

/** The name of a piece of furniture in a theme. */
export function propKey(name: string, t: OfficeTheme): string {
  return `${name}@${t.id}`;
}

/** The name of a room's floor: what its look depends on. */
export function floorKey(plan: OfficePlan, t: OfficeTheme): string {
  return `floor:${t.id}:${plan.style}:${plan.width}x${plan.height}:${JSON.stringify(plan.rooms)}`;
}

/** The name of a room's walls: what their look depends on. */
export function wallsKey(plan: OfficePlan, t: OfficeTheme): string {
  return `walls:${t.id}:${plan.style}:${plan.width}x${plan.height}:${JSON.stringify(plan.windows)}:${JSON.stringify(plan.door)}`;
}

/** The room's drawings by name. */
export function roomDrawings(plan: OfficePlan, t: OfficeTheme): [string, () => PixelCanvas][] {
  return [
    [floorKey(plan, t), () => paintFloor(plan, t)],
    [wallsKey(plan, t), () => paintWalls(plan, t)],
  ];
}

/** The furniture's drawings by name in theme `t`. */
export function propDrawings(t: OfficeTheme): [string, () => PixelCanvas][] {
  return Object.entries(PROPS).map(([name, paint]) => [propKey(name, t), () => paint(t)]);
}

/** A finished canvas as bare pixels: the bytes made once, the canvas itself let go. */
export function frozen(canvas: PixelCanvas): Pixels {
  return pixelsOf(canvas.left, canvas.top, canvas.width, canvas.height, canvas.rgba());
}

export function pixelsOf(
  left: number,
  top: number,
  width: number,
  height: number,
  bytes: Uint8Array,
): Pixels {
  return { left, top, width, height, rgba: () => bytes };
}

/**
 * Paints what `request` asks for, skipping what is in `done`, and hands each drawing to
 * `reply` as soon as it is finished: the room first (the biggest piece of work), then the
 * furniture.
 */
export function paintRequest(request: PaintRequest, done: Set<string>, reply: (r: PaintReply) => void): void {
  const theme = themeOf(request.theme);
  const jobs: [string, () => PixelCanvas][] = request.plans.flatMap((plan) => roomDrawings(plan, theme));
  if (request.props) jobs.push(...propDrawings(theme));
  for (const [key, paint] of jobs) {
    if (done.has(key)) continue;
    done.add(key);
    const c = paint();
    reply({ key, left: c.left, top: c.top, width: c.width, height: c.height, bytes: c.rgba() });
  }
}
