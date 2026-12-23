import { ENTRY, type RoomId } from '../../core/rooms';
import { useStore } from '../../state/store';
import { play } from '../audio/audio';
import { SPAWN, reduceMotion, teleport } from './Player';

const FADE = 170; // ms, matches .travel in hud.css
let timer = 0;

/** Jump to a room (null = the street in front of the gate) behind a short fade, facing its best view. */
export function goTo(id: RoomId | null) {
  const set = useStore.getState().set;
  const [x, z, yaw, pitch] = id ? ENTRY[id] : [SPAWN.x, SPAWN.z, 0, 0];
  const jump = () => { teleport.to = { x, z, yaw, pitch }; set({ mode: 'walk' }); };
  play('click', 0.6);
  clearTimeout(timer);
  if (reduceMotion) return jump();
  set({ travelling: true });
  timer = window.setTimeout(() => { jump(); timer = window.setTimeout(() => set({ travelling: false }), 90); }, FADE);
}
