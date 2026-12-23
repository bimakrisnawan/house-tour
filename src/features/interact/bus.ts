// Tiny event bus between DOM controls and canvas components (which own the camera and renderer).
export interface Tap { x: number; y: number } // -1..1 on the scene
interface Events { tap: Tap; capture: void; 'measure-clear': void }
const handlers = new Map<keyof Events, Set<(v: never) => void>>();

export const bus = {
  on<K extends keyof Events>(name: K, fn: (v: Events[K]) => void) {
    (handlers.get(name) ?? handlers.set(name, new Set()).get(name)!).add(fn);
    return () => { handlers.get(name)!.delete(fn); };
  },
  emit<K extends keyof Events>(name: K, ...v: Events[K] extends void ? [] : [Events[K]]) {
    handlers.get(name)?.forEach((fn) => (fn as (v?: Events[K]) => void)(v[0]));
  },
};
