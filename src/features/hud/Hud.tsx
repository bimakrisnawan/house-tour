import { useEffect } from 'react';
import { t } from '../../shared/i18n/id';
import { ROOM_LAMP, useStore } from '../../state/store';
import { play } from '../audio/audio';
import { bus } from '../interact/bus';
import { toggleCompare, toggleFly, toggleMeasure, togglePhoto } from './actions';
import { Dock } from './Dock';
import { Guide } from './Guide';
import { Joystick } from './Joystick';
import { Markers } from './Markers';
import { PanelSlot } from './Panels';
import { PlanMap } from './PlanMap';
import { Corner, Place } from './TopBar';
import { touch, useCompact } from './useMedia';
import './hud.css';

function useShortcuts(compact: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = useStore.getState(); const now = st.variant === 'renovasi';
      switch (e.code) {
        case 'KeyF': return toggleFly();
        case 'KeyM': return compact ? st.togglePanel('plan') : st.set({ map: !st.map });
        case 'KeyI': return now ? st.togglePanel('facts') : undefined;
        case 'KeyB': return toggleCompare();
        case 'KeyR': return toggleMeasure();
        case 'KeyP': return togglePhoto();
        case 'KeyL': if (st.room && now) { st.toggleLamp(ROOM_LAMP[st.room]); play('switch', 0.7); } return;
        case 'Escape': return st.panel ? st.set({ panel: null }) : st.setTool('none');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compact]);
}

/** Messages that come and go, top centre: loading and short notices. */
function Messages() {
  const notice = useStore((s) => s.notice);
  const loading = useStore((s) => s.loading);
  const set = useStore((s) => s.set);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => set({ notice: null }), 4000);
    return () => clearTimeout(id);
  }, [notice, set]);
  return (
    <div className="messages" role="status" aria-live="polite">
      {loading && <p className="chip chip-busy">{loading}</p>}
      {notice && <p className="chip">{notice}</p>}
    </div>
  );
}

/** What the current mode expects from you, just above the dock. Same place as the guide, never at the same time. */
function ToolBar() {
  const { tool, measured, mode, setTool } = useStore();
  if (tool === 'measure') {
    return (
      <div className="panel toolbar">
        <span>{(touch ? t.measureStepsTouch : t.measureSteps)[measured]}</span>
        {measured > 0 && <button type="button" className="btn-ghost" onClick={() => bus.emit('measure-clear')}>{t.measureClear}</button>}
        <button type="button" className="btn-ghost" onClick={() => setTool('none')}>{t.done}</button>
      </div>
    );
  }
  if (tool === 'photo') {
    return (
      <div className="panel toolbar">
        <button type="button" className="btn-primary" onClick={() => bus.emit('capture')}>{t.photoTake}</button>
        <button type="button" className="btn-ghost" onClick={() => setTool('none')}>{t.done}</button>
      </div>
    );
  }
  if (mode === 'fly') return <div className="panel toolbar"><span>{touch ? t.flyHintTouch : t.flyHint}</span></div>;
  return null;
}

export function Hud() {
  const compact = useCompact();
  const photo = useStore((s) => s.tool === 'photo');
  const free = useStore((s) => s.tool === 'none' && s.mode === 'walk');
  const map = useStore((s) => s.map && s.variant === 'renovasi');
  const panel = useStore((s) => s.panel);
  const travelling = useStore((s) => s.travelling);
  useShortcuts(compact);

  return (
    // a pressed button must not keep the focus: Space (fly up) would press it again
    <div className={`hud ${photo ? 'hud-photo' : ''}`} onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }}
      onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }}>
      <div className={`travel ${travelling ? 'travel-on' : ''}`} aria-hidden="true" />
      {free && <Markers />}
      {!photo && (
        <>
          <Place />
          {!compact && <Corner />}
          {!compact && map && <aside className="panel mini" aria-label={t.plan}><PlanMap /></aside>}
          {touch && !(compact && panel) && <Joystick />}
          {free && !(compact && panel) && <Guide />}
          <PanelSlot />
          <Dock />
        </>
      )}
      <ToolBar />
      <Messages />
    </div>
  );
}
