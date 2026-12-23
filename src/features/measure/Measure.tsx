import { Html, Line } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import { Raycaster, Vector2, Vector3 } from 'three';
import { centimetres, metres } from '../../core/format';
import { useStore } from '../../state/store';
import { play } from '../audio/audio';
import { bus, type Tap } from '../interact/bus';
import { hover } from '../player/input';
import { runtime } from '../scene/registry';

const ray = new Raycaster();
const ndc = new Vector2();
const INK = '#4d6b47'; // --accent-ink (light set): reads on white walls and grey floors alike

/** Two taps on any surface: a dimension line with the distance, like on a working drawing. The mouse previews it. */
export function Measure() {
  const tool = useStore((s) => s.tool);
  const variant = useStore((s) => s.variant);
  const camera = useThree((s) => s.camera);
  const [pts, setPts] = useState<Vector3[]>([]);
  const [ghost, setGhost] = useState<Vector3 | null>(null);
  const wait = useRef(0);

  useEffect(() => bus.on('measure-clear', () => setPts([])), []);
  useEffect(() => { useStore.getState().set({ measured: pts.length }); if (pts.length !== 1) setGhost(null); }, [pts]);
  useEffect(() => { setPts([]); }, [tool, variant]);

  const surface = (at: Tap) => {
    const rt = runtime[useStore.getState().variant];
    if (!rt) return null;
    ray.setFromCamera(ndc.set(at.x, at.y), camera); ray.firstHitOnly = true;
    return ray.intersectObjects(rt.pickables, false)[0]?.point.clone() ?? null;
  };

  useEffect(() => {
    if (tool !== 'measure') return;
    return bus.on('tap', (at) => {
      const p = surface(at); if (!p) return;
      play('click', 0.5);
      setPts((old) => (old.length >= 2 ? [p] : [...old, p]));
    });
  }, [tool, camera]);

  useFrame((_, dt) => { // preview from the first point to the mouse, 20 times a second
    wait.current += dt;
    if (tool !== 'measure' || pts.length !== 1 || !hover.at || hover.dragging || wait.current < 0.05) return;
    wait.current = 0; setGhost(surface(hover.at));
  });

  if (tool !== 'measure' || !pts.length) return null;
  const line = pts.length === 2 ? pts : ghost ? [pts[0], ghost] : null;
  const d = line ? line[0].distanceTo(line[1]) : 0;
  return (
    <group>
      {pts.map((p, i) => (
        <mesh key={i} position={p} renderOrder={10}>
          <sphereGeometry args={[0.02, 12, 8]} />
          <meshBasicMaterial color={INK} depthTest={false} transparent />
        </mesh>
      ))}
      {line && (
        <>
          <Line points={line} color={INK} lineWidth={3} depthTest={false} transparent opacity={pts.length === 2 ? 1 : 0.6} renderOrder={10} />
          <Html position={line[0].clone().lerp(line[1], 0.5)} center zIndexRange={[4, 0]} pointerEvents="none">
            <span className="measure-label mono">{d < 1 ? centimetres(d) : `${metres(d)} m`}</span>
          </Html>
        </>
      )}
    </group>
  );
}
