import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Euler, Line3, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { HOUSE, insideHouse, pushOutOfHouse, roomAt } from '../../core/rooms';
import { useStore } from '../../state/store';
import { footstep } from '../audio/audio';
import { runtime } from '../scene/registry';
import { cameraDir } from './camera';
import { resolveCapsule } from './collide';
import { input, keyboardMove, progress } from './input';

const RADIUS = 0.22; // a 2.5 m room must still let you turn around beside the bed
const EYE = 1.62;
const WALK = 1.5; // m/s
const RUN = 3;
const FLY = 5;
const GRAVITY = -9.8;
const STEP_EVERY = 0.62; // metres per footstep sound
const TURN = 1.7; // rad/s with the arrow keys
const PITCH = 1.4;
export const SPAWN = new Vector3(11.9, 0, 4.2); // pavement across from the gate (Blender 11.9, -4.2)

// Signature moment: the scene starts exactly where the poster render was taken (Cam_Hero: Blender (15.4, -7, 1.6),
// rotation (1.5843, 0, 0.245), 28 mm on 36 mm), so the poster dissolves into the live view, then glides to the gate.
const HERO_POS = new Vector3(15.4, 1.6, 7.0);
const HERO_ROT = new Quaternion().setFromEuler(new Euler(1.5843 - Math.PI / 2, 0.245, 0, 'YXZ'));
const HERO_HALF_HFOV = Math.atan(18 / 28);
const INTRO = 2.6; // seconds
export const fovBase = { value: 60 }; // set by the canvas from the aspect ratio
const heroFov = (aspect: number) => // the poster covers the screen (object-fit: cover) like a 16:9 frame
  (2 * Math.atan(Math.tan(HERO_HALF_HFOV) / Math.max(aspect, 16 / 9)) * 180) / Math.PI;
export const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Jump request (plan, room buttons), consumed on the next frame. */
export const teleport = { to: null as null | { x: number; z: number; yaw?: number; pitch?: number } };
export const playerPos = SPAWN.clone();

const feet = SPAWN.clone();
const vel = new Vector3();
const want = new Vector3();
const move = new Vector3();
const fwd = new Vector3();
const side = new Vector3();
const UP = new Vector3(0, 1, 0);
const capsule = new Line3();
const before = new Vector3();
const eye = new Vector3();
const gateRot = new Quaternion(); // identity: facing -z, the gate
const look = { yaw: 0, pitch: 0, toYaw: 0, toPitch: 0 };

export function Player() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const height = useThree((s) => s.size.height);
  const onGround = useRef(true);
  const stride = useRef(0);
  const stuck = useRef(0);
  const eyeY = useRef(SPAWN.y + EYE);
  const lift = useRef(0);
  const flew = useRef(false);
  const intro = useRef(reduceMotion ? INTRO : 0);
  const set = useStore((s) => s.set);

  useEffect(() => {
    camera.rotation.order = 'YXZ';
    if (!reduceMotion) { camera.position.copy(HERO_POS); camera.quaternion.copy(HERO_ROT); }
    const skip = () => { intro.current = Math.max(intro.current, INTRO); }; // never make an eager visitor wait
    window.addEventListener('keydown', skip, { once: true });
    return () => window.removeEventListener('keydown', skip);
  }, [camera]);

  useFrame((_, rawDt) => {
    if (intro.current < INTRO && !teleport.to) {
      intro.current += Math.min(rawDt, 0.25);
      const k = Math.min(1, Math.max(0, (intro.current - 0.6) / (INTRO - 0.6))); // hold while the poster fades
      const e = k * k * (3 - 2 * k);
      camera.position.lerpVectors(HERO_POS, eye.set(SPAWN.x, SPAWN.y + EYE, SPAWN.z), e);
      camera.quaternion.slerpQuaternions(HERO_ROT, gateRot, e);
      camera.fov = heroFov(camera.aspect) + (fovBase.value - heroFov(camera.aspect)) * e;
      camera.updateProjectionMatrix();
      camera.getWorldDirection(cameraDir);
      return;
    }
    if (camera.fov !== fovBase.value) { camera.fov = fovBase.value; camera.updateProjectionMatrix(); }
    intro.current = INTRO;

    const dt = Math.min(rawDt, 0.05); // a long frame (tab switch) must not tunnel through walls
    const st = useStore.getState();
    const rt = runtime[st.variant] ?? runtime.renovasi;
    if (!rt) return;
    const kb = keyboardMove();
    const fly = st.mode === 'fly';

    let jumped = false;
    if (fly !== flew.current) {
      flew.current = fly; input.walkTo = null;
      if (fly) lift.current = 1.6; // rise a little, so it is clear that you are flying
      else if (feet.y > 0.6 && feet.x > HOUSE.minX - 0.5 && feet.x < HOUSE.maxX + 0.5 && feet.z > HOUSE.minZ - 0.5 && feet.z < 0.5) {
        teleport.to = { x: SPAWN.x, z: SPAWN.z, yaw: 0, pitch: 0 }; // landing on the roof would leave you stuck there
      }
    }
    if (teleport.to) {
      const { x, z, yaw, pitch = 0 } = teleport.to;
      feet.set(x, 0.32, z); // just above the raised indoor floor
      vel.set(0, 0, 0); move.set(0, 0, 0); lift.current = 0;
      if (yaw !== undefined) { look.yaw = look.toYaw = yaw; look.pitch = look.toPitch = pitch; }
      input.walkTo = null; teleport.to = null; jumped = true;
    }

    // look: the scene follows the finger or mouse, as in street-view style tours
    const perPx = ((camera.fov * Math.PI) / 180 / height) * 1.15;
    look.toYaw += input.lookX * perPx + kb.turn * TURN * dt;
    look.toPitch = Math.max(-PITCH, Math.min(PITCH, look.toPitch + input.lookY * perPx));
    input.lookX = input.lookY = 0;
    const ease = reduceMotion ? 1 : 1 - Math.exp(-dt * 24);
    look.yaw += (look.toYaw - look.yaw) * ease; look.pitch += (look.toPitch - look.pitch) * ease;
    camera.rotation.set(look.pitch, look.yaw, 0);

    const mx = Math.max(-1, Math.min(1, kb.x + input.moveX));
    const my = Math.max(-1, Math.min(1, kb.y + input.moveY));
    const run = kb.run || input.run;
    camera.getWorldDirection(fwd);
    side.crossVectors(fwd, UP).setY(0).normalize();
    if (!fly) fwd.setY(0);
    fwd.normalize();
    want.set(0, 0, 0).addScaledVector(fwd, my).addScaledVector(side, mx);
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar(fly ? FLY * (run ? 2.5 : 1) : run ? RUN : WALK);
    if (fly) want.y += (+(kb.up || input.up) - +(kb.down || input.down)) * FLY * 0.7;

    if (mx || my) input.walkTo = null; // keys and joystick take over from a clicked spot
    if (input.walkTo && !fly) {
      const dx = input.walkTo.x - feet.x; const dz = input.walkTo.z - feet.z; const d = Math.hypot(dx, dz);
      if (d < 0.08) input.walkTo = null;
      else want.set(dx / d, 0, dz / d).multiplyScalar(Math.min(d > 4 ? RUN : WALK * 1.25, d * 4 + 0.2));
    }
    move.lerp(want, 1 - Math.exp(-dt * 12)); // short ease in and out instead of a jerk
    if (move.lengthSq() < 1e-5) move.set(0, 0, 0);

    before.copy(feet);
    // a constant small downward push keeps contact with the floor: switching gravity off and on made the view tremble
    if (fly) vel.set(0, 0, 0); else vel.y = onGround.current ? -0.6 : Math.max(-20, vel.y + GRAVITY * dt);
    feet.addScaledVector(move, dt).addScaledVector(vel, dt);
    if (fly && lift.current > 0) { const up = Math.min(lift.current, dt * 2.4); feet.y += up; lift.current -= up; }

    capsule.start.set(feet.x, feet.y + RADIUS, feet.z);
    capsule.end.set(feet.x, feet.y + EYE - RADIUS + 0.1, feet.z);
    const y0 = feet.y;
    resolveCapsule(capsule, RADIUS, rt.colliders);
    feet.set(capsule.start.x, capsule.start.y - RADIUS, capsule.start.z);
    onGround.current = !fly && feet.y - y0 > Math.abs(dt * vel.y * 0.25);
    if (feet.y <= 0) { feet.y = 0; onGround.current = !fly; } // the ground outside is flat at y = 0 (not in the collider)

    if (fly) { // owner: flying only outside the house; its body pushes you back out
      const [px, py, pz] = pushOutOfHouse(feet.x, feet.y + EYE / 2, feet.z);
      feet.set(Math.max(-30, Math.min(55, px)), Math.max(0, Math.min(35, py - EYE / 2)), Math.max(-55, Math.min(40, pz)));
    }

    const moved = Math.hypot(feet.x - before.x, feet.z - before.z);
    if (input.walkTo) { // a closed door or the sofa is in the way: stop there
      stuck.current = moved < WALK * dt * 0.25 ? stuck.current + dt : 0;
      if (stuck.current > 0.35) { input.walkTo = null; stuck.current = 0; }
    }
    if (!jumped) progress.walked += moved;

    const y = feet.y + EYE;
    eyeY.current = jumped || fly ? y : eyeY.current + (y - eyeY.current) * (1 - Math.exp(-dt * 14)); // thresholds and steps
    camera.position.set(feet.x, eyeY.current, feet.z);
    camera.getWorldDirection(cameraDir);
    playerPos.copy(feet);

    if (onGround.current && !jumped) {
      stride.current += moved;
      if (stride.current > STEP_EVERY) { stride.current = 0; footstep(); }
    }
    const room = roomAt(feet.x, feet.z)?.id ?? null;
    const area = feet.z > 0 ? 'depan' : 'halaman'; // z > 0 = the street side of the fence line
    if (room !== st.room || area !== st.area) set({ room, area });
  });
  return null;
}

/** Fly mode may start only outside the house body. */
export const canFly = () => !insideHouse(playerPos.x, playerPos.y + 1, playerPos.z);
