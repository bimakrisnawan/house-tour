import { create } from 'zustand';
import { SETTINGS, type Tier } from '../core/quality';
import type { RoomId } from '../core/rooms';
import type { VariantId } from '../features/scene/assets';

export type Mode = 'walk' | 'fly';
export type Tool = 'none' | 'measure' | 'photo';
/** The one open panel. A single slot: two panels can never cover each other. */
export type Panel = 'plan' | 'lamps' | 'time' | 'facts' | 'help' | 'settings' | 'more';

// Lamp groups (ADR 0002). Daytime default matches the renders: room lights on, outdoor lights off (round 29).
export const LAMP_GROUPS = ['tamu', 'makan', 'sofa', 'dapur', 'k1', 'k2', 'wc', 'jemur', 'teras', 'carport'] as const;
export type LampGroup = (typeof LAMP_GROUPS)[number];
export const LAMP_LABEL: Record<LampGroup, string> = {
  tamu: 'Lampu ruang tamu', makan: 'Lampu ruang makan', sofa: 'Lampu meja sofa', dapur: 'Lampu dapur',
  k1: 'Lampu Kamar 1', k2: 'Lampu Kamar 2', wc: 'Lampu kamar mandi', jemur: 'Lampu ruang jemur',
  teras: 'Lampu teras & fasad', carport: 'Lampu carport & pagar',
};
/** The switch a room's light button toggles. */
export const ROOM_LAMP: Record<RoomId, LampGroup> = {
  tamu: 'tamu', makan: 'makan', dapur: 'dapur', k1: 'k1', k2: 'k2', wc: 'wc', jemur: 'jemur', teras: 'teras', carport: 'carport',
};

const PREFS_KEY = 'rumah-web:prefs';
interface Prefs { quality: Tier | 'auto'; sound: boolean; guided: boolean; map: boolean }
const DEFAULTS: Prefs = { quality: 'auto', sound: true, guided: false, map: true };
function readPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export interface State {
  quality: Tier | 'auto'; // menu choice
  tier: Tier; // tier in use (auto: detected, then corrected by frame rate)
  dpr: number;
  sound: boolean;
  time: number; // 0 = midday, 1 = night
  lamps: Record<LampGroup, boolean>;
  mode: Mode;
  variant: VariantId;
  tool: Tool;
  room: RoomId | null;
  area: 'depan' | 'halaman'; // outside every room: on the street side or in the yard
  measured: number; // points placed with the measuring tool (0, 1 or 2)
  panel: Panel | null;
  map: boolean; // small plan on the left (wide screens)
  guide: number | null; // current step of the first-visit guide, null = not showing
  guided: boolean; // the guide was finished or skipped once
  travelling: boolean; // short fade while jumping to another room
  target: string | null; // what a click or E would do now
  loading: string | null;
  notice: string | null;
  set: (p: Partial<State>) => void;
  toggleLamp: (g: LampGroup) => void;
  togglePanel: (p: Panel) => void;
  setTool: (t: Tool) => void;
  setQuality: (q: Tier | 'auto', tier: Tier) => void;
}

const prefs = readPrefs();

export const startDpr = (tier: Tier) => Math.min(SETTINGS[tier].dprMax, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

export const useStore = create<State>((set, get) => ({
  quality: prefs.quality,
  tier: 1,
  dpr: 1,
  sound: prefs.sound,
  time: 0,
  lamps: Object.fromEntries(LAMP_GROUPS.map((g) => [g, g !== 'teras' && g !== 'carport'])) as Record<LampGroup, boolean>,
  mode: 'walk',
  variant: 'renovasi',
  tool: 'none',
  room: null,
  area: 'depan',
  measured: 0,
  panel: null,
  map: prefs.map,
  guide: null,
  guided: prefs.guided,
  travelling: false,
  target: null,
  loading: null,
  notice: null,
  set: (p) => {
    set(p);
    if ('quality' in p || 'sound' in p || 'guided' in p || 'map' in p) {
      const { quality, sound, guided, map } = get();
      try { localStorage.setItem(PREFS_KEY, JSON.stringify({ quality, sound, guided, map })); } catch { /* private mode: not remembered */ }
    }
  },
  toggleLamp: (g) => set((s) => ({ lamps: { ...s.lamps, [g]: !s.lamps[g] } })),
  togglePanel: (p) => set((s) => ({ panel: s.panel === p ? null : p })),
  setTool: (tool) => set({ tool, panel: null }),
  setQuality: (quality, tier) => get().set({ quality, tier, dpr: startDpr(tier) }),
}));
