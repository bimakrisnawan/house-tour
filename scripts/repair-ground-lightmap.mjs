// Repairs the ground lightmaps. The bake projects the lawn and the ground plane under it onto the same texels, so
// the lot's lawn came out black (sun and sky). This fills that rectangle with the lawn's own light level and
// re-traces the house's sun shadow and sky occlusion from the exported model. The sun direction is fitted on the
// part of the shadow that was baked correctly, beside the rectangle. Skips files that are already repaired.
//   node scripts/repair-ground-lightmap.mjs            (called by build-assets.mjs)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { BufferAttribute, BufferGeometry, Matrix4, Ray, Vector3, DoubleSide } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const DIR = new URL('../public/assets/renovasi/', import.meta.url);
const file = (res, i) => new URL(`lm/${res}/lm_ground_${i}.webp`, DIR);
const SPAN = 80; // the ground atlas covers 80 x 80 m
const LAWN = { x0: 6.983, x1: 18.751, z0: -20.02, z1: 0.02 }; // the lawn around the house, up to the pavement
const U0 = 0.4264 - LAWN.x0 / SPAN; const V0 = 0.34 - LAWN.z0 / SPAN; // from the model's TEXCOORD_1

const load = async (res, i) => sharp(readFileSync(file(res, i))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const lum = (d, k) => (d[k] + d[k + 1] + d[k + 2]) / 3;

// The old house was baked 10 m beside the lot and the web moves it onto the lot, but its black rectangle stayed
// behind on the empty lawn. Nothing stands there on the web, so plain lawn light is right.
for (const res of ['1k', '2k', '4k']) for (const i of [0, 1]) {
  const f = new URL(`../eksisting/lm/${res}/lm_ground_${i}.webp`, DIR);
  const { data, info } = await sharp(readFileSync(f)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width; const at = (x, y, c) => data[(Math.round(y * n) * n + Math.round(x * n)) * 3 + c];
  if (at(0.38, 0.45, 0) > 100) continue;
  const lawn = [0, 1, 2].map((c) => { const s = []; for (let y = 0.35; y < 0.55; y += 0.004) s.push(at(0.2, y, c), at(0.6, y, c)); return s.sort((a, b) => a - b)[s.length >> 1]; });
  for (let y = Math.floor(0.337 * n); y < Math.floor(0.588 * n); y++) for (let x = Math.floor(0.292 * n); x < Math.ceil(0.478 * n); x++) {
    for (let c = 0; c < 3; c++) data[(y * n + x) * 3 + c] = lawn[c];
  }
  writeFileSync(f, await sharp(data, { raw: { width: n, height: info.height, channels: 3 } }).webp({ quality: 88 }).toBuffer());
  console.log(`old house ground ${res}/${i}: repaired`);
}

const probe = await load('1k', 0);
{
  const n = probe.info.width; const c = (Math.round((V0 + -18 / SPAN) * n) * n + Math.round((U0 + 9 / SPAN) * n)) * 3;
  if (lum(probe.data, c) > 60) { console.log('ground lightmap: already repaired'); process.exit(0); }
}

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.readBinary(new Uint8Array(readFileSync(new URL('hi.glb', DIR))));
const pos = [];
const v = new Vector3(); const m = new Matrix4();
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const tag = (k) => { for (let p = node; p; p = p.getParentNode?.()) if (p.getExtras()[k] !== undefined) return p.getExtras()[k]; };
  if (tag('lm') !== 'main') continue; // only the house casts here; the trees are cards
  m.fromArray(node.getWorldMatrix());
  for (const prim of mesh.listPrimitives()) {
    const a = prim.getAttribute('POSITION'); const ix = prim.getIndices(); const el = [];
    for (let i = 0; i < (ix ? ix.getCount() : a.getCount()); i++) { a.getElement(ix ? ix.getScalar(i) : i, el); v.fromArray(el).applyMatrix4(m); pos.push(v.x, v.y, v.z); }
  }
}
const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
const bvh = new MeshBVH(geo);
const ray = new Ray(); const blocked = (x, z, d) => { ray.origin.set(x, 0.01, z); ray.direction.copy(d); return !!bvh.raycastFirst(ray, DoubleSide, 0.005); };
console.log(`ground lightmap: ${pos.length / 9 | 0} triangles`);

// 1. sun direction: match the baked shadow next to the lawn (x 18.9 .. 23)
const n1 = probe.info.width; const at = (x, z) => lum(probe.data, (Math.round((V0 + z / SPAN) * n1) * n1 + Math.round((U0 + x / SPAN) * n1)) * 3);
const samples = [];
for (let x = 18.95; x < 23; x += 0.16) for (let z = -19; z < -1; z += 0.16) samples.push([x, z, at(x, z) < 90]);
const dir = (az, el) => new Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
const score = (az, el) => { const d = dir(az, el); let i = 0; let u = 0; for (const [x, z, dark] of samples) { const s = blocked(x, z, d); if (s && dark) i++; if (s || dark) u++; } return u ? i / u : 0; };
let best = { s: -1, az: 0, el: 0 };
const search = (az0, az1, el0, el1, step) => { for (let az = az0; az <= az1; az += step) for (let el = el0; el <= el1; el += step) { const s = score(az, el); if (s > best.s) best = { s, az, el }; } };
search(Math.PI / 2, Math.PI * 1.5, 0.3, 1.45, 0.06); // the shadow falls towards +x, so the sun stands at -x
search(best.az - 0.06, best.az + 0.06, best.el - 0.06, best.el + 0.06, 0.012);
console.log(`sun fit: overlap ${(best.s * 100).toFixed(0)}% azimuth ${(best.az * 57.3).toFixed(0)} elevation ${(best.el * 57.3).toFixed(0)}`);
if (best.s < 0.6) throw new Error('sun direction does not match the baked shadow; not writing anything');

// 2. trace the lawn once, coarse for the sky and finer for the sun
const W = 300; const H = Math.round(W * (LAWN.z1 - LAWN.z0) / (LAWN.x1 - LAWN.x0));
const suns = Array.from({ length: 8 }, (_, i) => dir(best.az + 0.012 * Math.cos(i * 0.785), best.el + 0.012 * Math.sin(i * 0.785)));
const domes = Array.from({ length: 48 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 48); const a = i * 2.39996; return new Vector3(r * Math.cos(a), Math.sqrt(1 - r * r), r * Math.sin(a)); });
const sun = Buffer.alloc(W * H); const sky = Buffer.alloc(W * H);
const enc = (f) => Math.round(255 * f ** (1 / 2.2)); // the files store light^(1/2.2)
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x = LAWN.x0 + ((i + 0.5) / W) * (LAWN.x1 - LAWN.x0); const z = LAWN.z0 + ((j + 0.5) / H) * (LAWN.z1 - LAWN.z0);
  sun[j * W + i] = enc(suns.filter((d) => !blocked(x, z, d)).length / 8);
  sky[j * W + i] = enc(0.06 + 0.94 * domes.filter((d) => !blocked(x, z, d)).length / 48);
}

// 3. write it into every resolution, scaled to the light level of the lawn around the rectangle
for (const res of ['1k', '2k', '4k']) for (const [i, map] of [[0, sun], [1, sky]]) {
  const { data, info } = await load(res, i); const n = info.width; const px = (u) => Math.round(u * n);
  const pad = Math.ceil(n / 1024);
  const x0 = px(U0 + LAWN.x0 / SPAN) - pad; const x1 = px(U0 + LAWN.x1 / SPAN) + pad; const y0 = px(V0 + LAWN.z0 / SPAN) - pad; const y1 = px(V0);
  const ref = [0, 1, 2].map((c) => { const s = []; for (let y = y0; y < y1; y += 3) for (const x of [x0 - n / 14 | 0, x1 + n / 10 | 0]) s.push(data[(y * n + x) * 3 + c]); return s.sort((a, b) => a - b)[s.length >> 1]; });
  const w = x1 - x0; const h = y1 - y0;
  const fill = await sharp(map, { raw: { width: W, height: H, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[((y + y0) * n + x + x0) * 3 + c] = Math.round((ref[c] * fill[y * w + x]) / 255);
  writeFileSync(file(res, i), await sharp(data, { raw: { width: n, height: info.height, channels: 3 } }).webp({ quality: 88 }).toBuffer());
}
console.log('ground lightmap: repaired 1k, 2k, 4k');
