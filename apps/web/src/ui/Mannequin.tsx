import { useEffect, useMemo, useState } from 'react';
import type { Outfit } from '@agent-tycoon/shared';
import type { PixelCanvas } from '../scene/art/canvas';
import { paintPerson } from '../scene/art/people';
import type { PersonPose } from '../scene/art/people';
import { dataUrl, rgbaPng } from './png';

/**
 * How much of the person a picture shows: the whole figure, the head and shoulders, or the head
 * alone. The cut is a scene y (the feet stand on 0, up is negative): nothing at or below it is
 * drawn. The body starts at −22, so the bust keeps a few rows of shoulders, the head a hint of them.
 */
export type Frame = 'full' | 'bust' | 'head';
const FRAME_CUT: Record<Frame, number> = { full: Infinity, bust: -12, head: -19 };

/** A picture of someone, ready for an `<img>`: a PNG data URL and its size in art pixels. */
export interface Picture {
  url: string;
  width: number;
  height: number;
}

/** The straight RGBA bytes of a canvas's first `rows` rows (the scene keeps colour and opacity apart). */
function rgbaOf(c: PixelCanvas, rows: number): Uint8Array {
  const out = new Uint8Array(c.width * rows * 4);
  for (let i = 0; i < c.width * rows; i++) {
    const a = c.alpha[i]!;
    if (a <= 0) continue;
    const color = c.color[i]!;
    const o = i * 4;
    out[o] = (color >> 16) & 0xff;
    out[o + 1] = (color >> 8) & 0xff;
    out[o + 2] = color & 0xff;
    out[o + 3] = Math.round(a * 255);
  }
  return out;
}

const pictures = new Map<string, Picture>();
const KEEP = 160;

/**
 * Someone painted by the scene's own parts (`paintPerson`, decision 46) as a PNG, so a window
 * shows the very person the office draws, with no canvas or WebGL of its own: the wardrobe's
 * mannequin and its samples, the founder's portrait in the conversation and the top bar.
 * Pictures are kept by what they show, so the same outfit is painted once.
 */
export function personPicture(outfit: Outfit, pose: PersonPose = {}, frame: Frame = 'full'): Picture {
  const key = JSON.stringify([outfit, pose, frame]);
  const kept = pictures.get(key);
  if (kept) return kept;
  const c = paintPerson(outfit, pose);
  const cut = FRAME_CUT[frame];
  const rows = Math.max(1, Math.min(c.height, Math.ceil(cut - c.top)));
  const picture = { url: dataUrl(rgbaPng(c.width, rows, rgbaOf(c, rows))), width: c.width, height: rows };
  if (pictures.size >= KEEP) pictures.delete(pictures.keys().next().value!);
  pictures.set(key, picture);
  return picture;
}

/**
 * A person on screen: the picture at `scale` screen pixels per art pixel, crisp. With `blink` the
 * eyes close for a moment every few seconds, so a mannequin stands there alive.
 */
export function Mannequin({
  outfit,
  pose,
  frame = 'full',
  scale = 4,
  blink = false,
  className,
  testId,
}: {
  outfit: Outfit;
  pose?: PersonPose;
  frame?: Frame;
  scale?: number;
  blink?: boolean;
  className?: string;
  testId?: string;
}) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!blink) return;
    let timer: ReturnType<typeof setTimeout>;
    const open = () => {
      setClosed(false);
      timer = setTimeout(close, 2400 + Math.random() * 2800);
    };
    const close = () => {
      setClosed(true);
      timer = setTimeout(open, 140);
    };
    timer = setTimeout(close, 1600 + Math.random() * 1800);
    return () => clearTimeout(timer);
  }, [blink]);
  const eyes = blink && closed ? 'closed' : pose?.eyes;
  const picture = useMemo(
    () => personPicture(outfit, eyes ? { ...pose, eyes } : (pose ?? {}), frame),
    [outfit, pose, eyes, frame],
  );
  return (
    <img
      className={`mannequin${className ? ` ${className}` : ''}`}
      src={picture.url}
      width={picture.width * scale}
      height={picture.height * scale}
      alt=""
      draggable={false}
      data-testid={testId}
      data-frame={frame}
    />
  );
}
