import { useFrame } from '@react-three/fiber';
import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode, type EffectComposer as Composer } from 'postprocessing';
import { useLayoutEffect, useRef } from 'react';
import { stepTier, type Tier } from '../../core/quality';
import { startDpr, useStore } from '../../state/store';
import { skyLinear } from '../scene/Scene';
import { drawn, needsFrame } from './still';

const MIN_DPR = 0.6;
const SLOW = 40; // fps
const WINDOW = 2.5; // seconds of moving picture per verdict

function stepDown() {
  const { dpr, quality, tier: now, set } = useStore.getState();
  if (dpr > MIN_DPR + 0.01) set({ dpr: Math.max(MIN_DPR, +(dpr - 0.25).toFixed(2)) });
  else if (quality === 'auto' && now > 0) { const next = stepTier(now, -1); set({ tier: next, dpr: startDpr(next) }); }
}

/**
 * Runtime correction of the first guess. When the frame rate stays low the render scale steps down, and on
 * "Otomatis" the tier after that. It never steps back up by itself: going up and down again showed as pulsing
 * sharpness and colour. The menu brings the detail back.
 */
export function Adaptive({ tier }: { tier: Tier }) {
  const composer = tier >= 2; // fixed per tier: switching it on and off while walking changed the picture
  useLayoutEffect(() => { skyLinear.value = composer; }, [composer]);

  // This component draws the picture itself (priority 1), so that it can leave out frames that would look the same.
  const fx = useRef<Composer>(null);
  const speed = useRef({ frames: 0, time: 0 });
  useFrame(({ gl, scene, camera }, dt) => {
    if (needsFrame(gl, scene, camera, dt)) {
      if (composer) { if (!fx.current) return; const clear = gl.autoClear; gl.autoClear = false; fx.current.render(dt); gl.autoClear = clear; } else gl.render(scene, camera);
    }
    const s = speed.current;
    if (useStore.getState().loading) { s.frames = s.time = 0; return; } // unpacking textures is slow on purpose, not the scene
    if (!drawn.now || !drawn.before || dt > 0.5) return; // a skipped frame says nothing about speed
    s.frames++; s.time += dt;
    if (s.time < WINDOW) return;
    if (s.frames / s.time < SLOW) stepDown();
    s.frames = s.time = 0;
  }, 1);

  return (
    <>
      {composer && (
        <EffectComposer ref={fx} multisampling={4} enabled={false}>
          {/* threshold above 1: only HDR lamps glow; the sky panorama tops out at 1 and must not haze the view */}
          <Bloom mipmapBlur luminanceThreshold={1.2} luminanceSmoothing={0.2} intensity={0.55} />
          <ToneMapping mode={ToneMappingMode.AGX} />
        </EffectComposer>
      )}
    </>
  );
}
