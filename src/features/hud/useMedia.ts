import { useSyncExternalStore } from 'react';

export const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

const query = '(max-width: 860px), (max-height: 560px)'; // keep equal to the compact block in hud.css
/** Phones: no room for the plan on screen, panels become sheets. */
export const useCompact = () => useSyncExternalStore(
  (on) => { const m = matchMedia(query); m.addEventListener('change', on); return () => m.removeEventListener('change', on); },
  () => matchMedia(query).matches,
);
