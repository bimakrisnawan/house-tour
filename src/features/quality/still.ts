import type { Camera, Scene, WebGLRenderer } from 'three';
import { useStore } from '../../state/store';
import { bus } from '../interact/bus';
import { exposure } from '../scene/lightmaps';
import { runtime } from '../scene/registry';
import { rig } from '../scene/Scene';

/**
 * Draws a frame only when the picture would differ from the one on screen. Standing still then costs next to
 * nothing: phones stay cool, so they keep their full speed for walking. Twice a second a frame is drawn anyway, in
 * case something changed that is not on this list (a texture that arrived late).
 */
const last: number[] = [];
let forced = true;
let since = 0;
let env: unknown = null;
/** Was this frame, and the one before it, really drawn? The speed monitor only counts those. */
export const drawn = { now: true, before: true };

useStore.subscribe(() => { forced = true; });
bus.on('capture', () => { forced = true; }); // the photo is read right after a real draw

export function needsFrame(gl: WebGLRenderer, scene: Scene, camera: Camera, dt: number): boolean {
  const st = useStore.getState();
  let n = 0; let changed = false;
  const see = (v: number, eps: number) => { if (!(Math.abs(v - last[n]) <= eps)) changed = true; n++; };
  const now: number[] = [];
  const add = (v: number, eps = 1e-4) => { now.push(v); see(v, eps); };
  for (const v of camera.matrixWorld.elements) add(v, 2e-5);
  for (const v of camera.projectionMatrix.elements) add(v, 1e-6);
  add(gl.domElement.width, 0); add(gl.domElement.height, 0);
  for (const g of Object.values(rig)) { add(g.level.value, 5e-4); add(g.tint.value.r); add(g.tint.value.g); add(g.tint.value.b); }
  add(exposure.value, 1e-3); add(scene.environmentIntensity, 1e-3);
  for (const i of runtime[st.variant]?.interactives ?? []) add(i.t, 0);
  const ring = scene.getObjectByName('cincin-lantai');
  add(ring?.visible ? 1 : 0, 0); if (ring?.visible) { add(ring.position.x, 1e-3); add(ring.position.y, 1e-3); add(ring.position.z, 1e-3); } else { add(0); add(0); add(0); }
  if (now.length !== last.length || env !== scene.environment) changed = true;
  since += dt;
  const go = changed || forced || since > 0.5 || !!st.loading || st.tool === 'measure';
  if (go) { last.length = 0; last.push(...now); env = scene.environment; forced = false; since = 0; } // compared with the last drawn picture, so slow drift adds up
  drawn.before = drawn.now; drawn.now = go;
  return go;
}
