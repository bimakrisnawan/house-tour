import type { Interactive } from '../scene/registry';

export interface Marker { item: Interactive | null; x: number; y: number; front: boolean; on: boolean }

/** Screen positions (-1..1) of the usable objects near the visitor; written by the canvas, drawn by the HUD. */
export const markers: Marker[] = Array.from({ length: 5 }, () => ({ item: null, x: 0, y: 0, front: false, on: false }));
