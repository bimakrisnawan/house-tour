import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { toggleCompare, toggleFly, toggleMeasure, togglePhoto } from './actions';
import { Icon, type IconName } from './icons';
import { useCompact } from './useMedia';

function Item({ icon, label, on, onClick, hint, opens }: { icon: IconName; label: string; on: boolean; onClick: () => void; hint?: string; opens?: boolean }) {
  return (
    <button type="button" className={`dock-btn ${on ? 'on' : ''}`} onClick={onClick} title={hint ? `${label} (${hint})` : label}
      {...(opens ? { 'aria-expanded': on } : { 'aria-pressed': on })}>
      <Icon name={icon} /><span>{label}</span>
    </button>
  );
}

/** One bar for every tool, bottom centre. Phones show the four most used and put the rest under "Lainnya". */
export function Dock() {
  const compact = useCompact();
  const { panel, map, tool, mode, variant, set, togglePanel } = useStore();
  const fly = mode === 'fly'; const old = variant === 'eksisting';
  return (
    <nav className="panel dock" aria-label={t.toolbar}>
      {compact
        ? <Item icon="plan" label={t.plan} on={panel === 'plan'} onClick={() => togglePanel('plan')} opens />
        : <Item icon="plan" label={t.plan} on={map} onClick={() => set({ map: !map })} hint="M" />}
      <Item icon="lamp" label={t.lamps} on={panel === 'lamps'} onClick={() => togglePanel('lamps')} opens />
      <Item icon="time" label={t.time} on={panel === 'time'} onClick={() => togglePanel('time')} opens />
      <Item icon="measure" label={t.measure} on={tool === 'measure'} onClick={toggleMeasure} hint="R" />
      {compact
        ? <Item icon="more" label={t.more} on={!!panel && ['more', 'facts', 'help', 'settings'].includes(panel)} onClick={() => set({ panel: panel === 'more' ? null : 'more' })} opens />
        : (
          <>
            <Item icon="compare" label={t.compareOld} on={old} onClick={toggleCompare} hint="B" />
            <Item icon="fly" label={fly ? t.land : t.fly} on={fly} onClick={toggleFly} hint="F" />
            <Item icon="photo" label={t.photo} on={tool === 'photo'} onClick={togglePhoto} hint="P" />
          </>
        )}
    </nav>
  );
}
