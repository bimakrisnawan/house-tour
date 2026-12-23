import { useEffect, useRef } from 'react';
import { useStore } from '../../state/store';
import { markers } from '../interact/markers';
import { touch } from './useMedia';

/** White dots on the things you can use; the one under the pointer says what it does. Drawn over the canvas. */
export function Markers() {
  const target = useStore((s) => s.target);
  const root = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const w = innerWidth; const h = innerHeight; let shown = false;
      markers.forEach((m, i) => {
        const el = root.current?.children[i] as HTMLElement | undefined; if (!el) return;
        const visible = !!m.item && m.front && Math.abs(m.x) < 0.98 && Math.abs(m.y) < 0.98;
        el.classList.toggle('mark-in', visible); el.classList.toggle('mark-on', visible && m.on);
        const x = (m.x * 0.5 + 0.5) * w; const y = (0.5 - m.y * 0.5) * h;
        if (visible) el.style.transform = `translate(${x}px, ${y}px)`;
        if (visible && m.on && tip.current && !shown) { shown = true; tip.current.style.transform = `translate(${Math.max(90, Math.min(w - 90, x))}px, ${y}px) translate(-50%, 18px)`; }
      });
      if (!shown && tip.current) tip.current.style.transform = `translate(${w / 2}px, ${h / 2}px) translate(-50%, 18px)`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <>
      <div ref={root} aria-hidden="true">{markers.map((_, i) => <i key={i} className="mark" />)}</div>
      <p ref={tip} className={`chip tip ${target ? 'tip-in' : ''}`}>{!touch && <kbd>E</kbd>}{target}</p>
    </>
  );
}
