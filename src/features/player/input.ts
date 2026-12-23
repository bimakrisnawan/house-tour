// Shared input written by the keyboard, the pointer and the touch controls, read once per frame by the player.
// Mutable on purpose: input changes every frame and must not re-render React.
export const input = {
  moveX: 0, // -1 left .. 1 right (joystick)
  moveY: 0, // -1 back .. 1 forward
  lookX: 0, // dragged pixels since the last frame
  lookY: 0,
  up: false,
  down: false,
  run: false,
  walkTo: null as null | { x: number; z: number }, // clicked spot on the floor
};

/** Mouse position on the scene (-1..1), null while it is over a panel or gone. Touch has no hover. */
export const hover = { at: null as null | { x: number; y: number }, dragging: false };

/** Totals the first-visit guide watches: pixels looked around, metres walked. */
export const progress = { looked: 0, walked: 0 };

const keys = new Set<string>();
const TYPING = 'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select';
const WIDGET_KEYS = /^(Arrow|Space|Enter)/; // these belong to the focused button, slider or switch

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest?.(TYPING)) return;
    if (WIDGET_KEYS.test(e.code) && el?.closest?.('input, button, [role=dialog]')) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  const release = () => { keys.clear(); Object.assign(input, { moveX: 0, moveY: 0, up: false, down: false, run: false }); };
  window.addEventListener('blur', release); // tab switch: no stuck keys
}

export function keyboardMove() {
  const k = (...codes: string[]) => +codes.some((c) => keys.has(c));
  return {
    x: k('KeyD') - k('KeyA'),
    y: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'),
    turn: k('ArrowLeft') - k('ArrowRight'),
    up: !!k('Space'),
    down: !!k('KeyC'),
    run: !!k('ShiftLeft', 'ShiftRight'),
  };
}
