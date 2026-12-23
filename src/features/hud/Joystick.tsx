import { useEffect, useRef } from 'react';
import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { input } from '../player/input';
import { Icon } from './icons';

/** Touch only: walk with the left thumb while the right one looks around. In the air also up and down. */
export function Joystick() {
  const mode = useStore((s) => s.mode);
  const pad = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = pad.current!; let id: number | null = null;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const b = el.getBoundingClientRect(); const r = b.width * 0.36;
      let dx = e.clientX - b.left - b.width / 2; let dy = e.clientY - b.top - b.height / 2;
      const len = Math.hypot(dx, dy); if (len > r) { dx *= r / len; dy *= r / len; }
      const dead = len < r * 0.12 ? 0 : 1;
      input.moveX = (dx / r) * dead; input.moveY = (-dy / r) * dead; input.run = len > r * 1.5;
      knob.current!.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const down = (e: PointerEvent) => { if (id !== null) return; id = e.pointerId; el.setPointerCapture(id); move(e); };
    const reset = () => { id = null; input.moveX = input.moveY = 0; input.run = false; if (knob.current) knob.current.style.transform = ''; };
    const up = (e: PointerEvent) => { if (e.pointerId === id) reset(); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    return () => { reset(); el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
  }, []);
  const hold = (key: 'up' | 'down') => ({
    onPointerDown: () => { input[key] = true; }, onPointerUp: () => { input[key] = false; },
    onPointerCancel: () => { input[key] = false; }, onPointerLeave: () => { input[key] = false; },
  });
  return (
    <>
      <div className="joy" ref={pad} aria-hidden="true"><span ref={knob} /></div>
      {mode === 'fly' && (
        <div className="panel fly-pad">
          <button type="button" className="icon-btn" aria-label={t.up} {...hold('up')}><Icon name="up" /></button>
          <button type="button" className="icon-btn" aria-label={t.down} {...hold('down')}><Icon name="down" /></button>
        </div>
      )}
    </>
  );
}
