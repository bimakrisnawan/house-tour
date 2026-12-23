import { useGLTF } from '@react-three/drei';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { Suspense, use, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BackSide, Box3, BufferGeometry, Color, DoubleSide, FrontSide, LinearFilter, ShaderMaterial, EquirectangularReflectionMapping, SRGBColorSpace, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, Object3D, TextureLoader,
  Vector3, type Texture,
} from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree, type MeshBVH } from 'three-mesh-bvh';
import type { Tier } from '../../core/quality';
import { insideHouse } from '../../core/rooms';
import { daylight } from '../../core/time';
import { LAMP_GROUPS, useStore, type LampGroup } from '../../state/store';
import { t } from '../../shared/i18n/id';
import { asset, glbUrl, lmUrl, loadManifest, type Atlas, type VariantId } from './assets';
import { cloneLit, exposure, lightmapped, makeRig, type Rig } from './lightmaps';
import { LightMix, canMix, lit } from './mix';
import { orderFaces } from './parts';
import { runtime, type VariantRuntime } from './registry';

Mesh.prototype.raycast = acceleratedRaycast;
BufferGeometry.prototype.computeBoundsTree = computeBoundsTree as never; // drei bundles an older three-mesh-bvh typing
BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree as never;

export const rig: Rig = makeRig(['sun', 'sky', ...LAMP_GROUPS]);

/** Nearest ancestor-or-self value of a glTF extra (multi-material nodes put their meshes one level below). */
export function extra<T = unknown>(o: Object3D | null, key: string): T | undefined {
  for (; o; o = o.parent) if (o.userData[key] !== undefined) return o.userData[key] as T;
  return undefined;
}

const v3 = (a?: number[]) => (a ? new Vector3(a[0], a[1], a[2]) : undefined);
type Atlases = Record<string, { atlas: Atlas; textures: (Texture | undefined)[]; mix?: LightMix }>;

/** The Cycles grass mixes the leafy texture with green noise; glTF keeps only the texture, so tint it to the
 *  render's olive (render/v3/00_hero.png lawn ~ sRGB 98,104,57 in sun). */
function tintGrass(m: MeshStandardMaterial) {
  m.userData.tinted = true;
  const img = m.map?.image as CanvasImageSource | undefined;
  if (!img) return;
  const c = document.createElement('canvas'); c.width = c.height = 8;
  const g = c.getContext('2d'); if (!g) return;
  g.drawImage(img, 0, 0, 8, 8);
  const px = g.getImageData(0, 0, 8, 8).data; const mean = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) mean[k] += px[i + k] / 64;
  const target = [92, 112, 52];
  m.color.setRGB(...(target.map((v, k) => Math.min(2, (v / Math.max(1, mean[k])) ** 2.2)) as [number, number, number]));
}

// The old house sits 10 m beside the lot in the .blend (renders shifted the camera); the web puts it on the lot so
// before/after swaps the house around the visitor. Ground and trees are shared and stay where they are.
const EKSISTING_OFFSET_X = 10;

// React may run a memo twice (StrictMode): the second run would replace the materials the first result controls.
const prepared = new WeakMap<Object3D, { textures: Texture[]; rt: VariantRuntime }>();

function prepare(variant: VariantId, root: Object3D, atlases: Atlases): VariantRuntime {
  const rt: VariantRuntime = { root, interactives: [], emitters: [], colliders: [], unlit: [], pickables: [], mixes: Object.values(atlases).flatMap((a) => a.mix ?? []) };
  const cache = new Map<string, MeshStandardMaterial>();
  const before = new Map(runtime[variant]?.interactives.map((i) => [i.obj.name, i])); // doors stay as they are when the quality changes
  if (variant === 'eksisting' && !root.userData.shifted) {
    root.children.forEach((o) => { if (extra(o, 'lm') === 'main') o.position.x += EKSISTING_OFFSET_X; });
    root.userData.shifted = true;
  }
  root.updateMatrixWorld(true);

  root.traverse((o) => {
    const u = o.userData;
    if (u.interact || u.link) {
      // two tiers can share one loaded model: always start from the closed pose, never from a half-open one
      u.rest ??= { position: o.position.clone(), quaternion: o.quaternion.clone(), scale: o.scale.clone() };
      o.position.copy(u.rest.position); o.quaternion.copy(u.rest.quaternion); o.scale.copy(u.rest.scale);
      o.updateMatrixWorld(true);
      const was = before.get(o.name);
      rt.interactives.push({
        obj: o, kind: u.interact ?? 'ac', label: u.label ?? '', link: u.link, sound: u.sound,
        axis: v3(u.axis), angle: u.angle, offset: v3(u.offset), scale: v3(u.scale), group: u.emit,
        base: u.rest, center: o.worldToLocal(new Box3().setFromObject(o).getCenter(new Vector3())),
        open: was?.open ?? false, t: was?.open ? 0.999 : 0, // the last step puts it back in its open pose
      });
    }
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundsTree();
    rt.pickables.push(mesh);
    if (!mesh.geometry.attributes.uv1 && mesh.geometry.attributes.uv) mesh.geometry.setAttribute('uv1', mesh.geometry.attributes.uv);

    const src = (mesh.userData.src ??= mesh.material) as MeshStandardMaterial; // the glTF material, not an earlier patched copy
    if (extra(mesh, 'unlit')) {
      const m = new MeshBasicMaterial({ map: src.map, alphaTest: 0.4, alphaToCoverage: true, side: DoubleSide }); // soft edges with MSAA
      mesh.material = m; rt.unlit.push(m);
      return;
    }
    const atlasId = extra<string>(mesh, 'lm');
    if (atlasId && atlases[atlasId]) {
      const key = `${src.uuid}:${atlasId}`;
      let m = cache.get(key);
      if (!m) {
        m = lightmapped(src, `${variant}:${atlasId}`, atlases[atlasId].atlas, atlases[atlasId].textures, rig, atlases[atlasId].mix?.target.texture);
        const phys = m as MeshPhysicalMaterial;
        if (phys.transmission > 0) { phys.transmission = 0; m.transparent = true; m.opacity = 0.85; } // curtains: skip the transmission pass
        // cut-out leaves and grilles: blended they were drawn twice and in the wrong order (leaves behind showed in front)
        if (/^(fern_|pachira_|exterior_aircon)/.test(src.name) && m.transparent) { m.transparent = false; m.depthWrite = true; m.alphaTest = 0.5; m.alphaToCoverage = true; }
        if (m.transparent) m.depthWrite = src.name === 'M_gorden'; // drawn first and solid to what is behind: the window pane showed in front of the curtain
        // mesh compression rounds heights to ~5 cm outdoors: the lawn shares the road's plane, and glass its frame's
        if (/leafy_grass|kaca/.test(src.name)) { m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 16; }
        if (src.name === 'M_galvalum') m.side = FrontSide; // a roof sheet rounded to zero thickness: one side at a time
        if (atlasId === 'ground' || /tanah/i.test(src.name)) { m.roughness = 1; m.envMapIntensity = 0.15; }
        cache.set(key, m);
      }
      mesh.material = m;
      if (src.name === 'M_gorden') mesh.renderOrder = -0.5;
      orderFaces(mesh.geometry, mesh.matrixWorld.getMaxScaleOnAxis());
      if (src.name.includes('leafy_grass') && !m.userData.tinted) tintGrass(m);
    }
    const emit = extra<LampGroup>(mesh, 'emit');
    const mat = mesh.material as MeshStandardMaterial;
    if (emit && mat.emissiveIntensity > 0 && mat.emissive.getHex() !== 0) {
      const own = cloneLit(mat); mesh.material = own; // switched per group, so one material per mesh
      rt.emitters.push({ material: own, group: emit, on: own.emissiveIntensity });
    }
    // ground planes (up to 800 m) break the capsule maths and are flat anyway: the player clamps to y = 0 instead
    if (extra(mesh, 'collide') === false || atlasId === 'ground') return;
    const dynamic = !!extra(mesh, 'interact') || !!extra(mesh, 'link');
    rt.colliders.push({ mesh, bvh: mesh.geometry.boundsTree as unknown as MeshBVH, dynamic });
  });
  return rt;
}

function Variant({ id, tier, visible, onReady }: { id: VariantId; tier: Tier; visible: boolean; onReady?: () => void }) {
  const manifest = use(loadManifest());
  const v = manifest.variants[id];
  const { scene } = useGLTF(glbUrl(id, tier), false, true);
  const names = useMemo(
    () => (Object.entries(v.lightmaps) as [string, Atlas][]).flatMap(([a, at]) => at.files.flatMap((f, i) =>
      // a file whose groups never reach this atlas is all but black: not worth a download
      (Object.values(at.groups).some((g) => g.tex === i && lit(g.scale)) ? [[a, lmUrl(id, tier, f), i] as const] : []))),
    [v, id, tier],
  );
  const textures = useLoader(TextureLoader, names.map((n) => n[1]));
  const gl = useThree((s) => s.gl);

  const rt = useMemo(() => {
    const done = prepared.get(scene);
    if (done?.textures === textures) return done.rt;
    const atlases: Atlases = {};
    const mixing = canMix(gl);
    const anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
    textures.forEach((t, i) => {
      t.colorSpace = NoColorSpace; t.flipY = false; t.channel = 1;
      if (mixing) { t.generateMipmaps = false; t.minFilter = LinearFilter; } else t.anisotropy = anisotropy; // read 1:1 by the mix
      t.needsUpdate = true;
      const [a, , slot] = names[i];
      (atlases[a] ??= { atlas: v.lightmaps[a], textures: [] }).textures[slot] = t;
    });
    if (mixing) for (const a of Object.values(atlases)) a.mix = new LightMix(a.atlas, Array.from(a.textures), rig, anisotropy);
    const made = prepare(id, scene, atlases);
    prepared.set(scene, { textures, rt: made });
    return made;
  }, [scene, textures, names, v, id, gl]);

  // registered on commit, not while rendering: the player keeps the old house until the new one is on screen, and
  // StrictMode's extra unmount/mount in development registers it again instead of leaving the tour dead
  useLayoutEffect(() => {
    runtime[id] = rt;
    return () => { if (runtime[id] === rt) delete runtime[id]; };
  }, [rt, id]);
  useEffect(() => () => { setTimeout(() => { // replaced by another quality: give its memory back (three uploads again if it returns)
    if (runtime[id] === rt) return;
    rt.mixes.forEach((m) => m.dispose()); textures.forEach((t) => t.dispose());
  }); }, [rt, id, textures]);
  useEffect(() => { onReady?.(); }, [rt, onReady]);
  return <primitive object={rt.root} visible={visible} />;
}

/** Lights follow the store: time of day drives sun and sky, switches fade lamp groups in and out. */
function LightRig() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useFrame((_, dt) => {
    const { time, lamps, variant } = useStore.getState();
    const d = daylight(time);
    rig.sun.level.value = d.sun; rig.sun.tint.value.setRGB(...d.sunTint);
    rig.sky.level.value = d.sky; rig.sky.tint.value.setRGB(...d.skyTint);
    const k = 1 - Math.exp(-dt * 10);
    let lampSum = 0;
    for (const g of LAMP_GROUPS) {
      const target = variant === 'renovasi' && lamps[g] ? 1 : 0;
      const l = rig[g].level;
      l.value = Math.abs(target - l.value) < 0.004 ? target : l.value + (target - l.value) * k;
      lampSum += rig[g].level.value;
    }
    const rt = runtime[variant];
    rt?.mixes.forEach((m) => m.update(gl));
    rt?.emitters.forEach((e) => (e.material.emissiveIntensity = e.on * rig[e.group].level.value));
    // impostor leaves render ~sRGB 18 in Cycles vs ~50 in the hero render: x6 (linear) matches the poster
    rt?.unlit.forEach((m) => (m as MeshBasicMaterial).color.setScalar(6 * (0.08 + 0.92 * Math.max(d.sun, d.sky))));
    (scene.background as Color).setRGB(...d.background);
    const p = camera.position;
    // the old house has no lamps in the model: indoors the eye adapts, as it would in a real unlit house by day
    const adapt = variant === 'eksisting' && insideHouse(p.x, p.y, p.z) ? 3 : 1;
    exposure.value += (adapt - exposure.value) * (1 - Math.exp(-dt * 2));
    scene.environmentIntensity = insideHouse(p.x, p.y, p.z) ? 0.2 + 0.6 * Math.min(1, d.sky + lampSum * 0.1) : 0.1 + 0.9 * d.sky;
  });
  return null;
}

// The poster's own sky (Blender world, render/web/render_sky.py) by day, fading to a dusk/night gradient.
// The panorama is already AgX-rendered: drawn straight to the screen it shows exactly like the poster. With the
// post-processing composer (tier tinggi+) the frame goes through a linear buffer and AgX again, so the shader
// then outputs linear values (skyLinear) instead of display values, or the sky washes out.
export const skyLinear = { value: false };
const skyMat = new ShaderMaterial({
  side: BackSide, depthWrite: false,
  uniforms: { map: { value: null as Texture | null }, day: { value: 1 }, top: { value: new Color() }, horizon: { value: new Color() }, linear: skyLinear },
  vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }',
  fragmentShader: `uniform sampler2D map; uniform float day; uniform vec3 top; uniform vec3 horizon; uniform bool linear; varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      vec3 grad = mix(horizon, top, pow(clamp(d.y, 0.0, 1.0), 0.6));
      vec3 c = mix(pow(grad, vec3(1.0 / 2.2)), texture2D(map, uv).rgb, day);
      gl_FragColor = vec4(linear ? pow(c, vec3(2.2)) : c, 1.0);
    }`,
});

/** Sky dome around the camera (the ground hides its lower half). */
function Sky() {
  const manifest = use(loadManifest());
  const camera = useThree((s) => s.camera);
  const ref = useRef<Mesh>(null);
  const tex = useLoader(TextureLoader, asset(manifest.env.langit));
  // no mipmaps: where the panorama wraps around they draw a thin vertical line in the sky
  useMemo(() => { tex.colorSpace = NoColorSpace; tex.generateMipmaps = false; tex.minFilter = LinearFilter; tex.needsUpdate = true; skyMat.uniforms.map.value = tex; }, [tex]);
  useFrame(() => {
    const d = daylight(useStore.getState().time);
    skyMat.uniforms.day.value = Math.max(0, (d.sky - 0.033) / 0.967); // poster sky by day, gradient at dusk and night
    skyMat.uniforms.top.value.setRGB(...d.zenith); skyMat.uniforms.horizon.value.setRGB(...d.background);
    ref.current?.position.copy(camera.position);
  });
  return (
    <mesh ref={ref} material={skyMat} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[500, 32, 16]} />
    </mesh>
  );
}

/** Reflections: a panorama of the living room inside the house, of the front yard outside (plain LDR equirect). */
function Reflections() {
  const manifest = use(loadManifest());
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const [dalam, luar] = useLoader(TextureLoader, [asset(manifest.env.dalam), asset(manifest.env.luar)]);
  useMemo(() => {
    for (const tex of [dalam, luar]) { tex.mapping = EquirectangularReflectionMapping; tex.colorSpace = SRGBColorSpace; }
  }, [dalam, luar]);
  useFrame(() => {
    const env = insideHouse(camera.position.x, camera.position.y, camera.position.z) ? dalam : luar;
    if (scene.environment !== env) scene.environment = env;
  });
  return null;
}

/** Shown while a variant or a new quality tier loads; the previous view stays on screen meanwhile. */
export function Loading({ text }: { text: string }) {
  useEffect(() => {
    useStore.getState().set({ loading: text });
    return () => useStore.getState().set({ loading: null });
  }, [text]);
  return null;
}

export function Scene({ tier, onReady }: { tier: Tier; onReady: () => void }) {
  const variant = useStore((s) => s.variant);
  const [eksWanted, setWanted] = useState(false);
  const [eksReady, setEksReady] = useState(false);
  useEffect(() => { if (variant === 'eksisting') setWanted(true); }, [variant]);
  const showOld = variant === 'eksisting' && eksReady;
  return (
    <>
      <color attach="background" args={[0.62, 0.74, 0.88]} />
      <Sky />
      <Reflections />
      <LightRig />
      <Variant id="renovasi" tier={tier} visible={!showOld} onReady={onReady} />
      {eksWanted && (
        <Suspense fallback={<Loading text={t.loadingOld} />}>
          <Variant id="eksisting" tier={tier} visible={showOld} onReady={() => setEksReady(true)} />
        </Suspense>
      )}
    </>
  );
}
