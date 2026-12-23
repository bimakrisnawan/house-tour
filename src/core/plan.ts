// World <-> floor-plan image (render/v3/11_denah_atas.png, 1920 x 1080, orthographic Cam_Denah rotated 90°).
// Image x grows with Blender +y (glTF -z); image y grows with Blender +x (glTF +x).
export const PLAN = { camX: 13.125, camY: 7.2, mPerPx: 16.8 / 1920, w: 1920, h: 1080 };
// The part that is shown: the lot, a strip of street and a little lawn.
export const PLAN_CROP = { x0: 40, y0: 150, x1: 1840, y1: 870 };

export function worldToPlan(x: number, z: number): [number, number] {
  return [PLAN.w / 2 + (-z - PLAN.camY) / PLAN.mPerPx, PLAN.h / 2 + (x - PLAN.camX) / PLAN.mPerPx];
}

export function planToWorld(px: number, py: number): [number, number] {
  return [PLAN.camX + (py - PLAN.h / 2) * PLAN.mPerPx, -(PLAN.camY + (px - PLAN.w / 2) * PLAN.mPerPx)];
}

/**
 * World -> position on the upright plan, 0..1 from its top left corner. The render lies on its side; the web turns
 * it a quarter so the street is at the bottom and walking forward from the gate moves you up.
 */
export function worldToMap(x: number, z: number): [number, number] {
  const [px, py] = worldToPlan(x, z);
  return [(py - PLAN_CROP.y0) / (PLAN_CROP.y1 - PLAN_CROP.y0), 1 - (px - PLAN_CROP.x0) / (PLAN_CROP.x1 - PLAN_CROP.x0)];
}

/** Heading on the upright plan (radians clockwise, 0 = right) for a camera looking along (fx, fz). */
export const mapHeading = (fx: number, fz: number) => Math.atan2(fz, fx);
