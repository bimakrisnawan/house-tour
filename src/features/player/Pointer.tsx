import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { bus } from '../interact/bus';
import { hover, input, progress } from './input';

const SLOP = { mouse: 5, touch: 12, pen: 8 } as Record<string, number>; // px before a press becomes a drag

/**
 * The only listener on the scene, for mouse and touch alike: dragging looks around, a press without dragging is a
 * tap ("tap" on the bus) that uses an object, walks to the floor or places a measuring point.
 */
export function Pointer() {
  const el = useThree((s) => s.gl.domElement);
  useEffect(() => {
    let press: { id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean } | null = null;
    const ndc = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
    };
    const down = (e: PointerEvent) => {
      if (press || e.button !== 0) return; // a second finger does not take over
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
      el.setPointerCapture(e.pointerId);
      (document.activeElement as HTMLElement | null)?.blur?.(); // keys go back to walking after a panel was used
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') hover.at = ndc(e);
      if (!press || e.pointerId !== press.id) return;
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < (SLOP[e.pointerType] ?? 8)) return;
      if (!press.moved) { press.moved = true; hover.dragging = true; } else {
        input.lookX += e.clientX - press.lastX; input.lookY += e.clientY - press.lastY;
      }
      progress.looked += Math.hypot(e.clientX - press.lastX, e.clientY - press.lastY); // per move: there and back counts twice
      press.lastX = e.clientX; press.lastY = e.clientY;
    };
    const end = (e: PointerEvent, tapped: boolean) => {
      if (!press || e.pointerId !== press.id) return;
      const tap = tapped && !press.moved;
      press = null; hover.dragging = false;
      if (tap) bus.emit('tap', ndc(e));
    };
    const up = (e: PointerEvent) => end(e, true);
    const cancel = (e: PointerEvent) => end(e, false);
    const leave = () => { hover.at = null; };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', cancel); el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', cancel); el.removeEventListener('pointerleave', leave);
      hover.at = null; hover.dragging = false;
    };
  }, [el]);
  return null;
}
