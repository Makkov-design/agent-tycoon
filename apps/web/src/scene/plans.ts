/**
 * Office layouts, one per office level: the garage the company starts in, the open-plan
 * office, and the studio with a meeting room, a lab and a kitchen. A layout is a template
 * of rooms, furniture, desk rows and the founder's own desk; when the team outgrows the
 * template's desks, more rows are added below (the room gets longer and more crowded,
 * which is the cue to move).
 * The studio is the last office, so its extra rows make a hall of their own below the
 * rooms: desks across its whole width, a window on the left wall by every row.
 */
import type { GridPoint } from './iso';

export type OfficeStyle = 'garage' | 'office' | 'studio';

export type FurnitureKind =
  'desk' | 'coffee' | 'board' | 'plant' | 'shelf' | 'cooler' | 'sofa' | 'rack' | 'table' | 'wall';

export interface Furniture {
  kind: FurnitureKind;
  x: number;
  y: number;
  /** Walls only: the axis the segment runs along. */
  dir?: 'x' | 'y';
}

export interface DeskSlot {
  /** Tile the agent stands or sits on. The desk itself is one tile to the +x side. */
  seat: GridPoint;
  desk: GridPoint;
}

export type WallSide = 'left' | 'right';

/** A window pane on a back wall, between two positions along it (in tiles). */
export interface WindowSpan {
  side: WallSide;
  from: number;
  to: number;
}

export type IdleKind = 'cooler' | 'shelf' | 'window';

export interface IdleSpot {
  kind: IdleKind;
  tile: GridPoint;
  /** Which way to face there: +1 looks towards +x (screen right), -1 towards +y (screen left). */
  face: 1 | -1;
}

export interface OfficePlan {
  style: OfficeStyle;
  width: number;
  height: number;
  furniture: Furniture[];
  desks: DeskSlot[];
  /**
   * The founder's desk (milestone 27): the owner's own place on every level. It is not one of
   * `desks`, which are the agents' by `deskIndex`; its desk is in `furniture` like theirs.
   */
  founder: DeskSlot;
  windows: WindowSpan[];
  /** The entrance: the back wall it sits on, its centre along it (in tiles), the tile just inside. */
  door: { side: WallSide; at: number; tile: GridPoint; wide: boolean };
  /** Where agents stand while getting coffee. */
  coffeeSpots: GridPoint[];
  /** Where agents stand while at the whiteboard. */
  boardSpots: GridPoint[];
  /** Spare tiles idle agents may wander to. */
  loungeSpots: GridPoint[];
  /** Places idle people go to pass the time: by the cooler, at the shelf, at a window. */
  idleSpots: IdleSpot[];
  /** Named rooms, for labels and for the move-in tour. */
  rooms: { name: 'meeting' | 'lab' | 'kitchen'; x: number; y: number; w: number; h: number }[];
}

interface Template {
  style: OfficeStyle;
  width: number;
  height: number;
  furniture: Furniture[];
  windows: WindowSpan[];
  door: OfficePlan['door'];
  /** Seat columns of a desk row (the desk is one tile to the +x side of each). */
  seatColumns: number[];
  /** Rows of desks in the template, top to bottom. */
  rows: number[];
  /** Extra desk slots placed by hand (inside rooms). */
  extraDesks: DeskSlot[];
  founder: DeskSlot;
  /** Spacing of overflow rows added below the last one. */
  rowStep: number;
  /** Seat columns of an overflow row, when it can use more of the width than a template row. */
  overflowColumns?: number[];
  /** Walls that close the template's rooms off from the overflow rows, once there are any. */
  overflowWalls?: Furniture[];
  coffeeSpots: GridPoint[];
  boardSpots: GridPoint[];
  loungeSpots: GridPoint[];
  rooms: OfficePlan['rooms'];
}

/** A straight run of inner wall starting at (x, y). */
function wall(x: number, y: number, dir: 'x' | 'y', length: number): Furniture[] {
  const out: Furniture[] = [];
  for (let i = 0; i < length; i++)
    out.push({ kind: 'wall', x: dir === 'x' ? x + i : x, y: dir === 'y' ? y + i : y, dir });
  return out;
}

const GARAGE: Template = {
  style: 'garage',
  width: 7,
  height: 7,
  furniture: [
    { kind: 'shelf', x: 0, y: 0 },
    { kind: 'coffee', x: 6, y: 0 },
    { kind: 'sofa', x: 6, y: 6 },
    { kind: 'plant', x: 0, y: 6 },
    { kind: 'board', x: 0, y: 3 },
  ],
  windows: [{ side: 'left', from: 4.6, to: 6.4 }],
  door: { side: 'right', at: 3.5, tile: { x: 3, y: 0 }, wide: true },
  seatColumns: [1, 4],
  rows: [2, 4],
  extraDesks: [],
  rowStep: 2,
  // In the front corner, the sofa beside it for whoever comes with a question.
  founder: { seat: { x: 5, y: 5 }, desk: { x: 6, y: 5 } },
  coffeeSpots: [
    { x: 5, y: 0 },
    { x: 5, y: 1 },
  ],
  boardSpots: [
    { x: 1, y: 3 },
    { x: 0, y: 2 },
    { x: 0, y: 4 },
  ],
  loungeSpots: [
    { x: 4, y: 6 },
    { x: 3, y: 6 },
  ],
  rooms: [],
};

const OFFICE: Template = {
  style: 'office',
  width: 11,
  height: 10,
  furniture: [
    { kind: 'plant', x: 0, y: 0 },
    { kind: 'shelf', x: 1, y: 0 },
    { kind: 'shelf', x: 2, y: 0 },
    { kind: 'coffee', x: 9, y: 0 },
    { kind: 'cooler', x: 10, y: 0 },
    { kind: 'board', x: 0, y: 4 },
    { kind: 'sofa', x: 10, y: 5 },
    { kind: 'plant', x: 10, y: 9 },
    { kind: 'plant', x: 0, y: 9 },
    { kind: 'sofa', x: 10, y: 7 },
  ],
  windows: [
    { side: 'right', from: 3.3, to: 5.2 },
    { side: 'left', from: 1.2, to: 3.2 },
    { side: 'left', from: 6, to: 8 },
  ],
  door: { side: 'right', at: 7.5, tile: { x: 7, y: 0 }, wide: false },
  seatColumns: [1, 4, 7],
  rows: [2, 5, 8],
  extraDesks: [],
  rowStep: 3,
  // Against the back wall by the window, beside the door.
  founder: { seat: { x: 5, y: 0 }, desk: { x: 6, y: 0 } },
  coffeeSpots: [
    { x: 9, y: 1 },
    { x: 8, y: 1 },
    { x: 9, y: 2 },
  ],
  boardSpots: [
    { x: 1, y: 4 },
    { x: 2, y: 4 },
    { x: 1, y: 3 },
  ],
  loungeSpots: [
    { x: 9, y: 5 },
    { x: 9, y: 6 },
    { x: 6, y: 3 },
    { x: 3, y: 6 },
    { x: 9, y: 9 },
  ],
  rooms: [],
};

const STUDIO: Template = {
  style: 'studio',
  width: 16,
  height: 15,
  furniture: [
    // Meeting room, top-left: walled off with a doorway on each side.
    ...wall(0, 4, 'x', 2),
    ...wall(3, 4, 'x', 3),
    ...wall(5, 0, 'y', 2),
    ...wall(5, 3, 'y', 1),
    { kind: 'board', x: 0, y: 2 },
    { kind: 'table', x: 2, y: 1 },
    { kind: 'table', x: 2, y: 2 },
    { kind: 'plant', x: 4, y: 0 },
    // Lab, top-right: server racks and three lab desks; doorways at (10, 2) and (12, 4).
    ...wall(10, 0, 'y', 2),
    ...wall(10, 3, 'y', 1),
    ...wall(10, 4, 'x', 2),
    ...wall(13, 4, 'x', 3),
    { kind: 'rack', x: 14, y: 0 },
    { kind: 'rack', x: 15, y: 0 },
    { kind: 'rack', x: 15, y: 1 },
    { kind: 'plant', x: 11, y: 0 },
    // Kitchen, bottom-right; doorways at (12, 11) and (13, 10).
    ...wall(12, 10, 'y', 1),
    ...wall(12, 12, 'y', 3),
    ...wall(14, 10, 'x', 2),
    { kind: 'coffee', x: 15, y: 11 },
    { kind: 'cooler', x: 15, y: 12 },
    { kind: 'sofa', x: 13, y: 14 },
    { kind: 'sofa', x: 14, y: 14 },
    { kind: 'plant', x: 15, y: 14 },
    // Open space.
    { kind: 'shelf', x: 7, y: 0 },
    { kind: 'shelf', x: 8, y: 0 },
    { kind: 'plant', x: 0, y: 14 },
    { kind: 'sofa', x: 0, y: 8 },
    { kind: 'plant', x: 0, y: 10 },
  ],
  windows: [
    { side: 'right', from: 6.2, to: 8.8 },
    { side: 'right', from: 11.2, to: 13.8 },
    { side: 'left', from: 6.2, to: 8.8 },
    { side: 'left', from: 10.2, to: 12.8 },
  ],
  door: { side: 'left', at: 5.5, tile: { x: 0, y: 5 }, wide: false },
  seatColumns: [2, 5, 8],
  rows: [7, 10, 13],
  extraDesks: [
    { seat: { x: 11, y: 1 }, desk: { x: 12, y: 1 } },
    { seat: { x: 13, y: 1 }, desk: { x: 14, y: 1 } },
    { seat: { x: 13, y: 3 }, desk: { x: 14, y: 3 } },
    { seat: { x: 11, y: 7 }, desk: { x: 12, y: 7 } },
    { seat: { x: 14, y: 7 }, desk: { x: 15, y: 7 } },
    { seat: { x: 10, y: 13 }, desk: { x: 11, y: 13 } },
  ],
  rowStep: 3,
  // In the open space under the shelves, between the meeting room and the lab, clear of the
  // way between their doorways.
  founder: { seat: { x: 7, y: 3 }, desk: { x: 8, y: 3 } },
  // Below the kitchen the whole width is open: five desks a row instead of three.
  overflowColumns: [2, 5, 8, 11, 14],
  // The kitchen's bottom side was the outer wall; the hall below gets a wall of its own.
  overflowWalls: wall(12, 15, 'x', 4),
  coffeeSpots: [
    { x: 14, y: 11 },
    { x: 14, y: 12 },
    { x: 13, y: 11 },
  ],
  boardSpots: [
    { x: 1, y: 2 },
    { x: 1, y: 1 },
    { x: 1, y: 3 },
    { x: 3, y: 3 },
  ],
  loungeSpots: [
    { x: 13, y: 13 },
    { x: 14, y: 13 },
    { x: 1, y: 8 },
    { x: 1, y: 9 },
    { x: 7, y: 5 },
    { x: 13, y: 5 },
  ],
  rooms: [
    { name: 'meeting', x: 0, y: 0, w: 5, h: 4 },
    { name: 'lab', x: 11, y: 0, w: 5, h: 4 },
    { name: 'kitchen', x: 13, y: 11, w: 3, h: 4 },
  ],
};

const TEMPLATES: Template[] = [GARAGE, OFFICE, STUDIO];

/** Which layout an office level uses; levels beyond the last template reuse it. */
export function styleFor(level: number): OfficeStyle {
  return TEMPLATES[Math.max(0, Math.min(TEMPLATES.length, level) - 1)]!.style;
}

/**
 * The office at `level` with room for at least `deskCount` desks. Template rows come
 * first; extra rows are added below when the team is bigger than the template.
 */
export function makePlan(level = 1, deskCount = 0): OfficePlan {
  const t = TEMPLATES[Math.max(0, Math.min(TEMPLATES.length, level) - 1)]!;
  const desks: DeskSlot[] = [];
  const rows = [...t.rows];
  const place = (y: number, columns: number[]) => {
    for (const x of columns) desks.push({ seat: { x, y }, desk: { x: x + 1, y } });
  };
  for (const y of rows) place(y, t.seatColumns);
  desks.push(...t.extraDesks);
  let height = t.height;
  const windows = [...t.windows];
  while (desks.length < deskCount) {
    const y = rows[rows.length - 1]! + t.rowStep;
    rows.push(y);
    place(y, t.overflowColumns ?? t.seatColumns);
    height = Math.max(height, y + 2);
    // A window on the left wall by each row, so the extra space reads as part of the room.
    if (t.overflowColumns) windows.push({ side: 'left', from: y - 1.3, to: y + 1.3 });
  }
  const overflow = rows.length > t.rows.length;
  const furniture: Furniture[] = [
    ...desks.map((d) => ({ kind: 'desk' as const, x: d.desk.x, y: d.desk.y })),
    { kind: 'desk', x: t.founder.desk.x, y: t.founder.desk.y },
    ...t.furniture,
    ...(overflow ? (t.overflowWalls ?? []) : []),
  ];
  // Overflow rows may land on a template's standing spots; those spots are dropped.
  const taken = new Set<string>();
  for (const f of furniture) taken.add(`${f.x},${f.y}`);
  for (const d of [...desks, t.founder]) taken.add(`${d.seat.x},${d.seat.y}`);
  // The floor someone coming in through the door can walk on: standing spots must be on it.
  const floor = flood(t.door.tile, t.width, height, taken);
  const free = (spots: GridPoint[]) => {
    const kept = spots.filter((p) => floor.has(`${p.x},${p.y}`));
    return kept.length > 0 ? kept : spots.slice(0, 1);
  };
  const open = (p: GridPoint) => floor.has(`${p.x},${p.y}`);
  const idleSpots: IdleSpot[] = [];
  for (const f of t.furniture) {
    // The tile in front of a cooler or a shelf (towards the viewer), when free.
    if (f.kind === 'cooler' || f.kind === 'shelf') {
      for (const [dx, dy, face] of [
        [0, 1, 1],
        [1, 0, -1],
      ] as const) {
        const tile = { x: f.x + dx, y: f.y + dy };
        if (open(tile)) {
          idleSpots.push({ kind: f.kind, tile, face });
          break;
        }
      }
    }
  }
  for (const w of windows) {
    const along = Math.floor((w.from + w.to) / 2);
    const tile = w.side === 'left' ? { x: 0, y: along } : { x: along, y: 0 };
    if (open(tile)) idleSpots.push({ kind: 'window', tile, face: w.side === 'left' ? -1 : 1 });
  }
  const loungeSpots = free(t.loungeSpots);
  // A coffee break or a meeting of more people than spots forms a queue on the nearest free floor.
  const reserved = new Set<string>([`${t.door.tile.x},${t.door.tile.y}`]);
  for (const p of [...t.coffeeSpots, ...t.boardSpots, ...loungeSpots]) reserved.add(`${p.x},${p.y}`);
  for (const s of idleSpots) reserved.add(`${s.tile.x},${s.tile.y}`);
  const extra = queueExtra(desks.length);
  const coffeeSpots = queueAround(free(t.coffeeSpots), extra, floor, reserved);
  const boardSpots = queueAround(free(t.boardSpots), extra, floor, reserved);
  return {
    style: t.style,
    width: t.width,
    height,
    furniture,
    desks,
    founder: t.founder,
    windows,
    door: t.door,
    coffeeSpots,
    boardSpots,
    loungeSpots,
    idleSpots,
    rooms: t.rooms,
  };
}

/** Places added behind the coffee and board spots for people waiting their turn: a third of the desks, at least five. */
function queueExtra(deskCount: number): number {
  return Math.max(5, Math.ceil(deskCount / 3));
}

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Tiles reachable from `start` without crossing a taken tile (furniture, walls, seats). */
function flood(start: GridPoint, width: number, height: number, taken: Set<string>): Set<string> {
  const seen = new Set<string>([`${start.x},${start.y}`]);
  const queue: GridPoint[] = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const [dx, dy] of STEPS) {
      const x = cur.x + dx;
      const y = cur.y + dy;
      const k = `${x},${y}`;
      if (x < 0 || y < 0 || x >= width || y >= height || seen.has(k) || taken.has(k)) continue;
      seen.add(k);
      queue.push({ x, y });
    }
  }
  return seen;
}

/**
 * `spots`, then up to `extra` more tiles of `floor` nearest to them (breadth first), skipping
 * tiles `reserved` for something else. Marks the tiles it adds as reserved.
 */
function queueAround(
  spots: GridPoint[],
  extra: number,
  floor: Set<string>,
  reserved: Set<string>,
): GridPoint[] {
  const out = [...spots];
  const seen = new Set(spots.map((p) => `${p.x},${p.y}`));
  const queue = [...spots];
  while (queue.length > 0 && out.length < spots.length + extra) {
    const cur = queue.shift()!;
    for (const [dx, dy] of STEPS) {
      const next = { x: cur.x + dx, y: cur.y + dy };
      const k = `${next.x},${next.y}`;
      if (seen.has(k) || !floor.has(k)) continue;
      seen.add(k);
      queue.push(next);
      if (reserved.has(k) || out.length >= spots.length + extra) continue;
      reserved.add(k);
      out.push(next);
    }
  }
  return out;
}
