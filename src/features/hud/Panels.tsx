import { useEffect, useRef, type ReactNode } from 'react';
import { FACTS, HOUSE_FACTS } from '../../core/facts';
import { roomSize } from '../../core/format';
import type { Tier } from '../../core/quality';
import { ROOMS, ROUTE } from '../../core/rooms';
import { daylight, formatHour } from '../../core/time';
import { t } from '../../shared/i18n/id';
import { LAMP_GROUPS, LAMP_LABEL, ROOM_LAMP, useStore, type LampGroup, type Panel } from '../../state/store';
import { play } from '../audio/audio';
import { goTo } from '../player/travel';
import { detected } from '../quality/detected';
import { toggleCompare, toggleFly, togglePhoto, toggleSound } from './actions';
import { Icon, type IconName } from './icons';
import { PlanMap } from './PlanMap';
import { touch } from './useMedia';

/** The one panel slot: a card on the right, a bottom sheet on phones. */
export function PanelSlot() {
  const panel = useStore((s) => s.panel);
  const room = useStore((s) => s.room);
  const set = useStore((s) => s.set);
  const ref = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => { // keyboard users land in the panel and return to the button that opened it
    if (!panel) return;
    opener.current = document.activeElement;
    if (opener.current?.matches(':focus-visible')) ref.current?.focus();
    return () => { if (ref.current?.contains(document.activeElement)) (opener.current as HTMLElement | null)?.focus?.(); };
  }, [panel]);
  if (!panel) return null;
  const VIEW: Record<Panel, [string, ReactNode]> = {
    plan: [t.plan, <Plan />], lamps: [t.lamps, <Lamps />], time: [t.time, <Time />],
    facts: [ROOMS.find((r) => r.id === room)?.name ?? t.houseFacts, <Facts />],
    help: [t.help, <Help />], settings: [t.settings, <Settings />], more: [t.more, <More />],
  };
  const [title, body] = VIEW[panel];
  return (
    <section className={`panel sheet sheet-${panel}`} role="dialog" aria-label={title} tabIndex={-1} ref={ref}>
      <header className="sheet-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" onClick={() => set({ panel: null })} aria-label={t.close}><Icon name="close" /></button>
      </header>
      <div className="sheet-body">{body}</div>
    </section>
  );
}

function Plan() {
  const room = useStore((s) => s.room);
  const old = useStore((s) => s.variant === 'eksisting');
  if (old) return <p className="label">{t.planOld}</p>;
  return (
    <div className="plan-sheet">
      <PlanMap />
      <ul className="rooms">
        {[null, ...ROUTE].map((id) => {
          const r = ROOMS.find((x) => x.id === id);
          return (
            <li key={id ?? 'street'}>
              <button type="button" className={`room-btn ${id === room ? 'on' : ''}`} aria-current={id === room ? 'location' : undefined}
                onClick={() => { goTo(id); useStore.getState().set({ panel: null }); }}>
                <span>{r?.name ?? t.street}</span>{r && <span className="mono label">{roomSize(r.w, r.d)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Facts() {
  const room = useStore((s) => s.room);
  const r = ROOMS.find((x) => x.id === room);
  return (
    <>
      {r && <p className="mono fact-size">{roomSize(r.w, r.d)}</p>}
      <dl className="facts">
        {(r ? FACTS[r.id] : HOUSE_FACTS).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <p className="label">{t.factsNote}</p>
    </>
  );
}

function Switch({ on, label, onChange, here, disabled }: { on: boolean; label: string; onChange: () => void; here?: boolean; disabled?: boolean }) {
  return (
    <label className={`switch ${here ? 'switch-here' : ''}`}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={on} onChange={onChange} disabled={disabled} />
    </label>
  );
}

function Lamps() {
  const { lamps, room, variant, toggleLamp, set } = useStore();
  const here = room ? ROOM_LAMP[room] : null;
  const old = variant === 'eksisting';
  if (old) return <p className="label">{t.lampsOld}</p>;
  const all = (v: boolean) => { set({ lamps: Object.fromEntries(LAMP_GROUPS.map((g) => [g, v])) as Record<LampGroup, boolean> }); play('switch', 0.7); };
  const order = here ? [here, ...LAMP_GROUPS.filter((g) => g !== here)] : LAMP_GROUPS; // the room you are in comes first
  return (
    <>
      <div className="row">
        <button type="button" className="btn-ghost" onClick={() => all(true)}>{t.lampsAll}</button>
        <button type="button" className="btn-ghost" onClick={() => all(false)}>{t.lampsNone}</button>
      </div>
      {order.map((g) => <Switch key={g} on={lamps[g]} label={LAMP_LABEL[g].replace(/^Lampu /, '').replace(/^./, (c) => c.toUpperCase())} here={g === here} onChange={() => { toggleLamp(g); play('switch', 0.7); }} />)}
    </>
  );
}

function Time() {
  const time = useStore((s) => s.time);
  const set = useStore((s) => s.set);
  const hour = formatHour(daylight(time).hour);
  return (
    <>
      <p className="time-now mono">{hour}</p>
      <input className="slider" type="range" min={0} max={100} step={1} value={Math.round(time * 100)} aria-label={t.timeLabel} aria-valuetext={hour}
        onChange={(e) => set({ time: +e.target.value / 100 })} />
      <div className="seg">
        {t.timeStops.map(([label, v]) => (
          <button key={label} type="button" className={`seg-item ${Math.abs(time - v) < 0.02 ? 'on' : ''}`} onClick={() => set({ time: v })}>{label}</button>
        ))}
      </div>
    </>
  );
}

function Help() {
  const set = useStore((s) => s.set);
  return (
    <>
      <dl className="keys">
        {(touch ? t.helpTouch : t.helpDesk).map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
      </dl>
      <button type="button" className="btn-ghost" onClick={() => set({ guide: 0, panel: null, tool: 'none' })}>{t.guideRestart}</button>
    </>
  );
}

function Settings() {
  const quality = useStore((s) => s.quality);
  const tier = useStore((s) => s.tier);
  const sound = useStore((s) => s.sound);
  const setQuality = useStore((s) => s.setQuality);
  const choose = (q: Tier | 'auto') => setQuality(q, q === 'auto' ? detected.tier : q);
  return (
    <>
      <h3 id="q-title">{t.quality}</h3>
      <div className="seg" role="radiogroup" aria-labelledby="q-title">
        {(['auto', 0, 1, 2, 3] as const).map((q) => (
          <label key={q} className={`seg-item ${quality === q ? 'on' : ''}`}>
            <input type="radio" name="q" checked={quality === q} onChange={() => choose(q)} />
            {q === 'auto' ? t.qualityAuto : t.tiers[q]}
          </label>
        ))}
      </div>
      <p className="label">{quality === 'auto' && `${t.qualityNow(t.tiers[tier])} `}{t.qualityNote}</p>
      <Switch on={sound} label={t.sound} onChange={toggleSound} />
      <h3>{t.about}</h3>
      <p className="label">{t.aboutText}</p>
    </>
  );
}

function More() {
  const { variant, mode, togglePanel } = useStore();
  const items: [IconName, string, () => void, boolean][] = [
    ...(variant === 'renovasi' ? [['info', t.facts, () => togglePanel('facts'), false] as [IconName, string, () => void, boolean]] : []),
    ['compare', t.compareOld, toggleCompare, variant === 'eksisting'],
    ['fly', mode === 'fly' ? t.land : t.fly, toggleFly, mode === 'fly'],
    ['photo', t.photo, togglePhoto, false],
    ['help', t.help, () => togglePanel('help'), false],
    ['settings', t.settings, () => togglePanel('settings'), false],
  ];
  return <div className="more">{items.map(([icon, label, fn, on]) => <button key={label} type="button" className={`dock-btn ${on ? 'on' : ''}`} onClick={fn}><Icon name={icon} /><span>{label}</span></button>)}</div>;
}
