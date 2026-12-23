import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Color, Mesh, MeshStandardMaterial, Quaternion, Raycaster, SRGBColorSpace, TextureLoader, Vector2, Vector3, type Intersection, type Object3D } from 'three';
import { insideHouse } from '../../core/rooms';
import { LAMP_LABEL, useStore } from '../../state/store';
import { gate, play, updateAmbient } from '../audio/audio';
import { hover, input } from '../player/input';
import { playerPos } from '../player/Player';
import { runtime, type Interactive } from '../scene/registry';
import { bus, type Tap } from './bus';
import { markers } from './markers';

const REACH = 5; // metres: the gate must open from where the tour starts
const NEAR = 4.6; // markers show up to here
const SNAP = 26; // px around a marker that count as the object (a slatted gate is mostly holes)
const DURATION: Record<Interactive['kind'], number> = { swing: 0.9, slide: 1.1, roll: 1.2, tv: 0.2, ac: 1, lamp: 0.2 };
const ease = (t: number) => t * t * (3 - 2 * t);
const q = new Quaternion();
const ray = new Raycaster();
const sight = new Raycaster();
const ndc = new Vector2();
const tmp = new Vector3();
const dir = new Vector3();

function owner(o: Object3D | null): Interactive | undefined {
  const list = runtime[useStore.getState().variant]?.interactives ?? [];
  for (; o; o = o.parent) {
    const hit = list.find((i) => i.obj === o);
    if (hit) return hit;
  }
  return undefined;
}

const lower = (s: string) => (/^(AC|TV)\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

export function actionLabel(i: Interactive): string {
  if (i.kind === 'lamp' && i.group) return `${useStore.getState().lamps[i.group] ? 'Matikan' : 'Nyalakan'} ${lower(LAMP_LABEL[i.group])}`;
  const electric = i.kind === 'tv' || i.kind === 'ac' || !!i.link?.startsWith('ac_'); // an AC's louvre swings, but it is the AC
  const verb = electric ? (i.open ? 'Matikan' : 'Nyalakan')
    : i.label.startsWith('Gorden') ? (i.open ? 'Buka' : 'Tutup')
      : i.kind === 'roll' ? (i.open ? 'Naikkan' : 'Turunkan') : i.open ? 'Tutup' : 'Buka';
  return `${verb} ${lower(i.label)}`;
}

let tvTexture: MeshStandardMaterial['map'] = null;
let current: Interactive | undefined; // what a click or E would use, refreshed every frame
let acc = 0; // seconds since the last ambience update

function cast(at: Tap, camera: Parameters<Raycaster['setFromCamera']>[1]): Intersection | undefined {
  const rt = runtime[useStore.getState().variant];
  if (!rt) return undefined;
  ray.far = 40; ray.firstHitOnly = true;
  ray.setFromCamera(ndc.set(at.x, at.y), camera);
  return ray.intersectObjects(rt.pickables, false)[0];
}

/** Walkable spot under the pointer: an upward face at floor height. */
function floorAt(hit: Intersection | undefined): Vector3 | null {
  if (!hit?.face || hit.point.y > 0.4 || hit.distance > 25) return null;
  dir.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
  return Math.abs(dir.y) > 0.8 ? hit.point : null;
}

export function toggle(i: Interactive) {
  const st = useStore.getState();
  if (i.kind === 'lamp' && i.group) {
    st.toggleLamp(i.group); play('switch', 0.8);
    return;
  }
  const all = (runtime[st.variant]?.interactives ?? []).filter((x) => (i.link ? x.link === i.link : x === i));
  const open = !i.open;
  for (const x of all) x.open = open;
  if (i.sound === 'door') play(open ? 'door-open' : 'door-close', 0.8);
  else if (i.sound === 'gate') gate(DURATION.slide * 1.6);
  else if (i.sound === 'cloth') play('cloth', 0.8);
  else if (i.sound === 'latch') play('latch', 0.8);
  else if (i.sound === 'ac') play('toggle', 0.7);
  else play('click', 0.8);
}

function animate(i: Interactive, dt: number) {
  const dur = DURATION[i.kind] * (i.link === 'gerbang' ? 1.6 : 1);
  const target = i.open ? 1 : 0;
  if (i.t === target) return;
  i.t = Math.min(1, Math.max(0, i.t + Math.sign(target - i.t) * (dt / dur)));
  const e = ease(i.t);
  const o = i.obj;
  if (i.kind === 'swing' && i.axis && i.angle !== undefined) {
    q.setFromAxisAngle(i.axis, i.angle * e);
    o.quaternion.copy(q).multiply(i.base.quaternion);
  } else if (i.kind === 'slide' && i.offset) {
    o.position.copy(i.base.position).addScaledVector(i.offset, e);
  } else if (i.kind === 'roll' && i.scale) {
    o.scale.set(
      i.base.scale.x * (1 + (i.scale.x - 1) * e), i.base.scale.y * (1 + (i.scale.y - 1) * e), i.base.scale.z * (1 + (i.scale.z - 1) * e),
    );
  } else if (i.kind === 'tv') {
    o.traverse((m) => {
      if ((m as Mesh).isMesh) ((m as Mesh).material as MeshStandardMaterial).emissiveIntensity = 1.4 * e;
    });
  }
  o.updateMatrixWorld(true);
}

/** The TV shows the poster render: planar UVs on the screen (its own UVs are the lightmap layout). */
function screenUVs() {
  const tv = runtime.renovasi?.interactives.find((i) => i.kind === 'tv');
  if (!tvTexture) return;
  tv?.obj.traverse((m) => {
    const mesh = m as Mesh;
    if (!mesh.isMesh || mesh.userData.screenUV) return;
    const mat = (mesh.material as MeshStandardMaterial).clone();
    mat.emissiveMap = tvTexture; mat.emissive = new Color(1, 1, 1); mat.emissiveIntensity = 0;
    mesh.material = mat;
    const g = mesh.geometry; g.computeBoundingBox();
    const b = g.boundingBox!; const pos = g.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    for (let k = 0; k < pos.count; k++) {
      uv[k * 2] = (b.max.z - pos.getZ(k)) / (b.max.z - b.min.z); // viewer faces -x: right is -z
      uv[k * 2 + 1] = (pos.getY(k) - b.min.y) / (b.max.y - b.min.y);
    }
    const lm = g.attributes.uv1 ?? g.attributes.uv;
    g.setAttribute('uv', new (lm.constructor as typeof import('three').BufferAttribute)(uv, 2));
    if (!g.attributes.uv1) g.setAttribute('uv1', lm);
    mesh.userData.screenUV = true;
  });
}

/** The nearest marker within SNAP px of a point on the scene. */
function markerNear(at: Tap, w: number, h: number): Interactive | undefined {
  let best: Interactive | undefined; let min = SNAP;
  for (const m of markers) {
    if (!m.item) continue;
    const d = Math.hypot(((m.x - at.x) * w) / 2, ((m.y - at.y) * h) / 2);
    if (d < min) { min = d; best = m.item; }
  }
  return best;
}

export function Interact() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const set = useStore((s) => s.set);
  const loader = useMemo(() => new TextureLoader(), []);
  const ring = useRef<Mesh>(null);
  const look = useRef(0);

  useEffect(() => {
    loader.load('/poster/hero-960.webp', (t) => { t.colorSpace = SRGBColorSpace; tvTexture = t; });
  }, [loader]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey) return;
      if (useStore.getState().tool === 'none' && current) toggle(current);
    };
    const offTap = bus.on('tap', (at) => {
      const st = useStore.getState();
      if (st.tool !== 'none') return;
      if (st.panel) set({ panel: null }); // the scene is live behind a panel: using it closes the panel
      const marked = markerNear(at, size.width, size.height);
      if (marked) return toggle(marked);
      const hit = cast(at, camera); if (!hit) return;
      const item = hit.distance <= REACH ? owner(hit.object) : undefined;
      if (item) return toggle(item);
      const floor = st.mode === 'walk' ? floorAt(hit) : null;
      if (floor) input.walkTo = { x: floor.x, z: floor.z };
    });
    window.addEventListener('keydown', onKey);
    return () => { offTap(); window.removeEventListener('keydown', onKey); };
  }, [camera, size, set]);

  useFrame((_, dt) => {
    const st = useStore.getState();
    const rt = runtime[st.variant];
    if (!rt) return;
    screenUVs();
    for (const i of rt.interactives) animate(i, Math.min(dt, 0.05));

    // markers: the usable things near you, a few times per second (each needs a line-of-sight ray)
    look.current += dt;
    if (look.current > 0.15) { look.current = 0; choose(rt.interactives, rt.pickables, camera.position, st.tool === 'none' && st.mode === 'walk'); }
    for (const m of markers) {
      if (!m.item) continue;
      m.item.obj.localToWorld(tmp.copy(m.item.center)).project(camera);
      m.x = tmp.x; m.y = tmp.y; m.front = tmp.z < 1;
    }

    // what is under the mouse; without one (touch) what is closest to the middle of the view
    let floor: Vector3 | null = null;
    current = undefined;
    if (st.tool === 'none' && !hover.dragging) {
      if (hover.at) {
        const hit = cast(hover.at, camera);
        current = markerNear(hover.at, size.width, size.height) ?? (hit && hit.distance <= REACH ? owner(hit.object) : undefined);
        if (!current && st.mode === 'walk') floor = floorAt(hit);
      } else {
        const hit = cast({ x: 0, y: 0 }, camera);
        current = hit && hit.distance <= REACH ? owner(hit.object) : undefined;
      }
    }
    const spot = input.walkTo;
    if (ring.current) {
      ring.current.visible = !!(floor || spot);
      if (spot) ring.current.position.set(spot.x, playerPos.y + 0.03, spot.z);
      else if (floor) ring.current.position.set(floor.x, floor.y + 0.02, floor.z);
    }
    gl.domElement.style.cursor = hover.dragging ? 'grabbing' : st.tool === 'measure' ? 'crosshair' : current ? 'pointer' : 'grab';
    const label = current ? actionLabel(current) : null;
    if (label !== st.target) set({ target: label });
    for (const m of markers) m.on = !!m.item && !!current && (m.item === current || (!!current.link && m.item.link === current.link));

    acc += dt;
    if (acc > 0.25) {
      acc = 0;
      let ac = 0;
      for (const i of rt.interactives) {
        if (i.kind === 'ac' && i.open) ac = Math.max(ac, 1 - Math.min(1, i.obj.getWorldPosition(tmp).distanceTo(camera.position) / 5));
      }
      updateAmbient(insideHouse(playerPos.x, playerPos.y + 1, playerPos.z), st.time, ac);
    }
  });

  return (
    <mesh ref={ring} name="cincin-lantai" rotation-x={-Math.PI / 2} visible={false} renderOrder={5}>
      <ringGeometry args={[0.13, 0.17, 40]} />
      <meshBasicMaterial color="#f8f6f1" transparent opacity={0.9} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** Picks the nearest usable objects that are really in sight, one marker per linked group. */
function choose(items: Interactive[], pickables: Object3D[], from: Vector3, on: boolean) {
  const found: { i: Interactive; d: number }[] = [];
  if (on) {
    const links = new Set<string>();
    for (const i of items) {
      if (i.link && links.has(i.link)) continue;
      const d = i.obj.localToWorld(tmp.copy(i.center)).distanceTo(from);
      if (d > NEAR || d < 0.35) continue;
      sight.set(from, dir.copy(tmp).sub(from).normalize()); sight.far = d - 0.05; sight.firstHitOnly = true;
      const wall = sight.intersectObjects(pickables, false)[0];
      const who = wall && owner(wall.object);
      if (wall && who !== i && !(i.link && who?.link === i.link) && wall.distance < d - 0.35) continue;
      if (i.link) links.add(i.link);
      found.push({ i, d });
    }
    found.sort((a, b) => a.d - b.d);
  }
  // keep an object on the marker it already has, so markers do not swap places
  const next = found.slice(0, markers.length).map((f) => f.i);
  for (const m of markers) if (m.item && !next.includes(m.item)) m.item = null;
  for (const i of next) if (!markers.some((m) => m.item === i)) { const free = markers.find((m) => !m.item); if (free) free.item = i; }
}
