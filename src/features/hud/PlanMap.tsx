import { useEffect, useRef } from 'react';
import { PLAN, PLAN_CROP, mapHeading, worldToMap } from '../../core/plan';
import { ROOMS } from '../../core/rooms';
import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { asset } from '../scene/assets';
import { cameraDir } from '../player/camera';
import { playerPos } from '../player/Player';
import { goTo } from '../player/travel';

const W = PLAN_CROP.y1 - PLAN_CROP.y0; const H = PLAN_CROP.x1 - PLAN_CROP.x0; // turned a quarter: street at the bottom
const pct = (v: number) => `${v * 100}%`;

/** The plan render, upright, with "you are here", the viewing direction and a button per room. */
export function PlanMap() {
  const room = useStore((s) => s.room);
  const here = useRef<HTMLSpanElement>(null);

  useEffect(() => { // the marker follows the visitor without re-rendering React
    let raf = 0;
    const tick = () => {
      const [x, y] = worldToMap(playerPos.x, playerPos.z); const el = here.current;
      if (el) {
        const cx = Math.min(0.96, Math.max(0.04, x)); const cy = Math.min(0.985, Math.max(0.015, y));
        el.classList.toggle('here-out', Math.abs(cx - x) + Math.abs(cy - y) > 0.02); // beyond the drawing: pinned to its edge
        el.style.left = pct(cx); el.style.top = pct(cy);
        el.style.transform = `rotate(${mapHeading(cameraDir.x, cameraDir.z)}rad)`;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="map" style={{ aspectRatio: `${W} / ${H}` }}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <image href={asset('denah.webp')} width={PLAN.w} height={PLAN.h} transform={`matrix(0 -1 1 0 ${-PLAN_CROP.y0} ${PLAN_CROP.x1})`} />
      </svg>
      {ROOMS.map((r) => {
        const [l, top] = worldToMap(r.x - r.w / 2, r.z - r.d / 2); const [rt, b] = worldToMap(r.x + r.w / 2, r.z + r.d / 2);
        return (
          <button key={r.id} type="button" className={`zone ${r.id === room ? 'zone-on' : ''}`} onClick={() => goTo(r.id)}
            style={{ left: pct(l), top: pct(top), width: pct(rt - l), height: pct(b - top) }}
            aria-label={t.goTo(r.name)} aria-current={r.id === room ? 'location' : undefined} title={t.goTo(r.name)}>
            <span>{r.short}</span>
          </button>
        );
      })}
      <button type="button" className={`zone-street ${room ? '' : 'zone-on'}`} onClick={() => goTo(null)} aria-label={t.goTo(t.street)} title={t.goTo(t.street)}><span>{t.streetSide}</span></button>
      <span className="here" ref={here} aria-hidden="true"><s /><i /></span>
    </div>
  );
}
