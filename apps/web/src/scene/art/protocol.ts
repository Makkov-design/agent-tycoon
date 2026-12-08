/** Messages between the scene and the paint worker (`worker.ts`). */
import type { OfficePlan } from '../plans';
import type { OfficeThemeId } from '../themeIds';

/** Paint these rooms, and the furniture too when `props` is set, in office theme `theme`. */
export interface PaintRequest {
  plans: OfficePlan[];
  props: boolean;
  theme: OfficeThemeId;
}

/** One finished drawing: where it sits and its premultiplied RGBA bytes. */
export interface PaintReply {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
  bytes: Uint8Array;
}
