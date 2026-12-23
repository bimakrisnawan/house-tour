import { useStore } from '../../state/store';
import { t } from '../../shared/i18n/id';
import { play, setMuted } from '../audio/audio';
import { canFly } from '../player/Player';

export function toggleFly() {
  const st = useStore.getState();
  if (st.mode === 'walk' && !canFly()) return st.set({ notice: t.flyOnlyOutside, panel: null });
  st.set({ mode: st.mode === 'walk' ? 'fly' : 'walk', tool: 'none', panel: null });
  play('toggle', 0.6);
}

export function toggleCompare() {
  const st = useStore.getState();
  st.set({ variant: st.variant === 'renovasi' ? 'eksisting' : 'renovasi', tool: st.tool === 'photo' ? 'photo' : 'none', panel: null });
  play('toggle', 0.6);
}

export const toggleMeasure = () => { const st = useStore.getState(); st.setTool(st.tool === 'measure' ? 'none' : 'measure'); };
export const togglePhoto = () => { const st = useStore.getState(); st.setTool(st.tool === 'photo' ? 'none' : 'photo'); };

export function toggleSound() {
  const st = useStore.getState();
  setMuted(st.sound); st.set({ sound: !st.sound });
}
