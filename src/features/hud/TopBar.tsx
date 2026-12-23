import { roomSize } from '../../core/format';
import { ROOMS, nextStop, type RoomId } from '../../core/rooms';
import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { goTo } from '../player/travel';
import { toggleSound } from './actions';
import { Icon } from './icons';
import { useCompact } from './useMedia';

const name = (id: RoomId | null) => ROOMS.find((r) => r.id === id)?.name ?? t.street;

/** Where you are, with the previous and next room on either side. */
export function Place() {
  const room = useStore((s) => s.room);
  const area = useStore((s) => s.area);
  const old = useStore((s) => s.variant === 'eksisting'); // room names and sizes describe the renovated plan only
  const facts = useStore((s) => s.panel === 'facts');
  const togglePanel = useStore((s) => s.togglePanel);
  const compact = useCompact(); // phones find the details under "Lainnya": the name needs the width
  const r = ROOMS.find((x) => x.id === room);
  const prev = nextStop(room, -1); const next = nextStop(room, 1);
  return (
    <header className="panel place">
      {!old && <button type="button" className="icon-btn" onClick={() => goTo(prev)} aria-label={t.prev(name(prev))} title={t.prev(name(prev))}><Icon name="left" /></button>}
      <div className="place-text">
        <p className="place-name" aria-live="polite">
          <b>{old ? t.oldHouse : r?.name ?? (area === 'depan' ? t.street : t.yard)}</b>
          {!old && (r || !compact) && <span className="mono place-size">{r ? roomSize(r.w, r.d) : t.lot}</span>}
        </p>
        <p className="label place-note">{old ? t.before : t.disclaimer}</p>
      </div>
      {!old && (
        <>
          {!compact && <button type="button" className={`icon-btn ${facts ? 'on' : ''}`} onClick={() => togglePanel('facts')} aria-expanded={facts} aria-label={t.facts} title={`${t.facts} (I)`}><Icon name="info" /></button>}
          <button type="button" className="icon-btn" onClick={() => goTo(next)} aria-label={t.next(name(next))} title={t.next(name(next))}><Icon name="right" /></button>
        </>
      )}
    </header>
  );
}

/** Sound, help and settings: about the tour, not about the house. Phones find them under "Lainnya". */
export function Corner() {
  const sound = useStore((s) => s.sound);
  const panel = useStore((s) => s.panel);
  const togglePanel = useStore((s) => s.togglePanel);
  return (
    <nav className="panel corner" aria-label={t.settings}>
      <button type="button" className="icon-btn" onClick={toggleSound} aria-pressed={sound} aria-label={t.sound} title={sound ? t.soundOn : t.soundOff}><Icon name={sound ? 'sound' : 'mute'} /></button>
      <button type="button" className={`icon-btn ${panel === 'help' ? 'on' : ''}`} onClick={() => togglePanel('help')} aria-expanded={panel === 'help'} aria-label={t.help} title={t.help}><Icon name="help" /></button>
      <button type="button" className={`icon-btn ${panel === 'settings' ? 'on' : ''}`} onClick={() => togglePanel('settings')} aria-expanded={panel === 'settings'} aria-label={t.settings} title={t.settings}><Icon name="settings" /></button>
    </nav>
  );
}
