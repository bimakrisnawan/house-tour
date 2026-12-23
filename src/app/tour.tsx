import { Canvas, useThree } from '@react-three/fiber';
import { StrictMode, Suspense, useCallback, useDeferredValue, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AgXToneMapping, DefaultLoadingManager, WebGLRenderer } from 'three';
import { Hud } from '../features/hud/Hud';
import { Interact } from '../features/interact/Interact';
import { Measure } from '../features/measure/Measure';
import { Photo } from '../features/photo/Photo';
import { Player, SPAWN, fovBase, playerPos, teleport } from '../features/player/Player';
import { progress } from '../features/player/input';
import { Pointer } from '../features/player/Pointer';
import { Adaptive } from '../features/quality/Adaptive';
import { detected } from '../features/quality/detected';
import { detect } from '../features/quality/quality';
import { Scene } from '../features/scene/Scene';
import { runtime } from '../features/scene/registry';
import { t } from '../shared/i18n/id';
import { startDpr, useStore } from '../state/store';
import './tour.css';

/** Wider vertical field of view on portrait phones, so a 2.5 m room does not feel like a corridor. The player applies it. */
function Fov() {
  const aspect = useThree((s) => s.size.width / s.size.height);
  useEffect(() => { fovBase.value = Math.min(84, 60 / Math.min(1, aspect * 1.25)); }, [aspect]);
  return null;
}

/** ?debug exposes the live scene for the headless checks (scripts/probe). */
function Debug() {
  const three = useThree();
  useEffect(() => {
    if (location.search.includes('debug')) Object.assign(window, { __tour: { three, runtime, useStore, teleport, playerPos, progress } });
  }, [three]);
  return null;
}

/** Everything in the 3D scene. The deferred tier must live inside the canvas, which is a React tree of its own. */
function World({ onReady }: { onReady: () => void }) {
  // deferred: a new quality tier loads in the background while the current picture stays; without it the whole
  // scene went black until the new files were in
  const wanted = useStore((s) => s.tier);
  const tier = useDeferredValue(wanted);
  const [ready, setReady] = useState(false);
  const done = useCallback(() => { setReady(true); onReady(); }, [onReady]);
  useEffect(() => {
    if (wanted === tier) return;
    const set = useStore.getState().set;
    set({ loading: t.loadingTier });
    return () => set({ loading: null });
  }, [wanted, tier]);

  return (
    <>
      <Fov />
      <Debug />
      <Suspense fallback={null}>
        <Scene tier={tier} onReady={done} />
      </Suspense>
      {ready && <><Pointer /><Player /><Interact /><Measure /><Photo /><Adaptive tier={tier} /></>}
    </>
  );
}

/** three always asks for a see-through canvas; the page then shines through the soft edges of leaves. */
function opaqueRenderer(canvas: HTMLCanvasElement, antialias: boolean) {
  const attributes: WebGLContextAttributes = { alpha: false, antialias, depth: true, stencil: false, powerPreference: 'high-performance' };
  return new WebGLRenderer({ canvas, context: canvas.getContext('webgl2', attributes) ?? undefined, antialias, powerPreference: 'high-performance' });
}

function Tour({ onReady }: { onReady: () => void }) {
  const dpr = useStore((s) => s.dpr);
  const [ready, setReady] = useState(false);
  const [antialias] = useState(() => useStore.getState().tier >= 1); // fixed when the canvas is created
  const done = useCallback(() => { setReady(true); onReady(); }, [onReady]);
  return (
    <>
      <Canvas
        className="tour-canvas"
        dpr={dpr}
        gl={(props) => opaqueRenderer(props.canvas as HTMLCanvasElement, antialias)}
        camera={{ fov: 60, near: 0.1, far: 900, position: [SPAWN.x, SPAWN.y + 1.62, SPAWN.z], rotation: [0, 0, 0] }}
        onCreated={({ gl }) => { gl.toneMapping = AgXToneMapping; }}
      >
        <World onReady={done} />
      </Canvas>
      {ready && <Hud />}
    </>
  );
}

function hasWebGL2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

export async function mountTour(el: HTMLElement, progress: (percent: number) => void) {
  if (!hasWebGL2()) throw new Error(t.noWebgl);
  const d = await detect();
  Object.assign(detected, d);
  const st = useStore.getState();
  const tier = st.quality === 'auto' ? d.tier : st.quality;
  st.set({ tier, dpr: startDpr(tier) });
  let best = 0; // the file count grows while loading; the number shown must not run backwards
  DefaultLoadingManager.onProgress = (_url, loaded, total) => { best = Math.max(best, Math.round((loaded / Math.max(total, 14)) * 100)); progress(best); };
  return new Promise<void>((resolve, reject) => {
    const root = createRoot(el, { onUncaughtError: (err) => { root.unmount(); reject(err); } });
    root.render(<StrictMode><Tour onReady={resolve} /></StrictMode>);
  });
}
