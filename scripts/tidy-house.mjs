// Corrections to the renovated house that the .blend does not have yet: things that float, sit in the wrong place or
// miss a part. Works on the exported files, so it runs after every export (called by build-assets.mjs) and skips
// files that are already done. Walls, rooms, sizes and materials are not touched.
//   node scripts/tidy-house.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, prune, simplifyPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const DIR = new URL('../public/assets/', import.meta.url);
const DONE = 'tidied';
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const manifest = JSON.parse(readFileSync(new URL('scene.json', DIR), 'utf8'));
if (manifest[DONE]) { console.log('house: already tidied'); process.exit(0); }

// ---------------------------------------------------------------- reading and editing joined meshes
const col = (p, name) => p.getAttribute(name);
class House {
  constructor(doc) { this.doc = doc; this.root = doc.getRoot(); this.buffer = this.root.listBuffers()[0]; }
  /** every primitive whose node and material match */
  prims(node, mat) {
    const out = [];
    for (const n of this.root.listNodes()) {
      const m = n.getMesh(); if (!m || !node.test(n.getName())) continue;
      for (const p of m.listPrimitives()) if (mat.test(p.getMaterial()?.getName() ?? '')) out.push({ node: n, prim: p, m: new Matrix4().fromArray(n.getWorldMatrix()) });
    }
    return out;
  }
  /** connected pieces of a primitive, with their size in metres */
  parts(e) {
    const a = col(e.prim, 'POSITION'); const ix = e.prim.getIndices().getArray(); const n = a.getCount();
    const root = Uint32Array.from({ length: n }, (_, i) => i); const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    const seen = new Map(); const el = []; const pos = new Float32Array(n * 3); const v = new Vector3();
    for (let i = 0; i < n; i++) { a.getElement(i, el); v.fromArray(el).applyMatrix4(e.m).toArray(pos, i * 3); const k = el.join(); if (seen.has(k)) root[find(i)] = find(seen.get(k)); else seen.set(k, i); }
    for (let i = 0; i < ix.length; i += 3) { root[find(ix[i + 1])] = find(ix[i]); root[find(ix[i + 2])] = find(ix[i]); }
    const map = new Map();
    for (let i = 0; i < ix.length; i += 3) {
      const r = find(ix[i]); let c = map.get(r);
      if (!c) map.set(r, (c = { ...e, tris: [], verts: new Set(), min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], pos }));
      c.tris.push(i / 3);
      for (let k = 0; k < 3; k++) { const q = ix[i + k]; c.verts.add(q); for (let d = 0; d < 3; d++) { c.min[d] = Math.min(c.min[d], pos[q * 3 + d]); c.max[d] = Math.max(c.max[d], pos[q * 3 + d]); } }
    }
    return [...map.values()];
  }
  /** the one piece whose centre lies within 6 cm of a point; fails loudly when the export changed */
  piece(mat, at, node = /STATIC_main/) {
    const hit = this.prims(node, mat).flatMap((e) => this.parts(e)).filter((c) => at.every((q, d) => Math.abs((c.min[d] + c.max[d]) / 2 - q) < 0.06));
    if (hit.length !== 1) throw new Error(`${hit.length} pieces of ${mat} at ${at}; the export changed, update tidy-house.mjs`);
    return hit[0];
  }
}
/** moves the vertices of a piece through a world-space function */
function reshape(c, fn, turn) {
  const a = col(c.prim, 'POSITION'); const nr = col(c.prim, 'NORMAL'); const inv = c.m.clone().invert(); const v = new Vector3();
  for (const i of c.verts) {
    v.fromArray(c.pos, i * 3); fn(v); v.applyMatrix4(inv); if (a.getNormalized() && Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 1.0001) throw new Error('moved outside the range its mesh is stored in'); a.setElement(i, v.toArray());
    if (turn) { v.fromArray(nr.getElement(i, [])).applyQuaternion(turn); nr.setElement(i, v.toArray()); }
  }
}
const shift = (c, x, y, z) => reshape(c, (v) => v.add({ x, y, z }));
const setIndices = (prim, list) => prim.setIndices(prim.getIndices().clone().setArray(new Uint32Array(list)));
function drop(prim, tris) {
  const gone = new Set(tris); const ix = prim.getIndices().getArray(); const keep = [];
  for (let i = 0; i < ix.length; i += 3) if (!gone.has(i / 3)) keep.push(ix[i], ix[i + 1], ix[i + 2]);
  setIndices(prim, keep);
}
/** appends vertices given as {ATTRIBUTE: [values]} in the primitive's own encoding; returns the first new index */
function append(prim, rows) {
  const base = col(prim, 'POSITION').getCount();
  for (const s of prim.listSemantics()) {
    const a = col(prim, s); const k = a.getElementSize(); const big = new (a.getArray().constructor)((base + rows.length) * k);
    big.set(a.getArray()); const b = a.clone().setArray(big);
    rows.forEach((r, i) => b.setElement(base + i, r[s])); prim.setAttribute(s, b);
  }
  return base;
}
/** cuts a rectangular hole into the level top face of a piece */
function cutHole(c, y, [x0, x1, z0, z1]) {
  const { prim } = c; const sem = prim.listSemantics(); const ix = prim.getIndices().getArray(); const out = []; const rows = []; const gone = new Set();
  const read = (i) => { const r = { w: [c.pos[i * 3], c.pos[i * 3 + 2]] }; for (const s of sem) r[s] = col(prim, s).getElement(i, []); return r; };
  const mix = (a, b, t) => { const r = { w: a.w.map((q, k) => q + (b.w[k] - q) * t) }; for (const s of sem) r[s] = a[s].map((q, k) => q + (b[s][k] - q) * t); return r; };
  const split = (poly, d) => { const inn = []; const outp = []; poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; const a = d(p.w); const b = d(q.w); (a >= 0 ? inn : outp).push(p); if (a * b < 0) { const m = mix(p, q, a / (a - b)); inn.push(m); outp.push(m); } }); return [inn, outp]; };
  const base = col(prim, 'POSITION').getCount();
  for (const t of c.tris) {
    const v = [0, 1, 2].map((k) => ix[t * 3 + k]); if (v.some((i) => Math.abs(c.pos[i * 3 + 1] - y) > 0.003)) continue;
    let rest = v.map(read); const pieces = [];
    for (const d of [(w) => w[0] - x0, (w) => x1 - w[0], (w) => w[1] - z0, (w) => z1 - w[1]]) { const [i, o] = split(rest, d); if (o.length > 2) pieces.push(o); rest = i; if (rest.length < 3) break; }
    if (rest.length < 3) continue; // nothing of this triangle is inside
    gone.add(t);
    for (const p of pieces) { const b = base + rows.length; rows.push(...p); for (let k = 2; k < p.length; k++) out.push(b, b + k - 1, b + k); }
  }
  if (!gone.size) throw new Error('hole missed the face');
  append(prim, rows); drop(prim, gone); setIndices(prim, [...prim.getIndices().getArray(), ...out]);
}
/** a small box added to a mesh, lit like the mesh it belongs to (stand-offs behind door handles) */
function addBox(e, min, max) {
  const inv = e.m.clone().invert(); const rot = new Quaternion().setFromRotationMatrix(inv); const uv1 = col(e.prim, 'TEXCOORD_1').getElement(0, []); const rows = []; const idx = [];
  const base = col(e.prim, 'POSITION').getCount();
  for (let d = 0; d < 3; d++) for (const s of [0, 1]) {
    const u = (d + 1) % 3; const w = (d + 2) % 3; const b = base + rows.length; const n = new Vector3().setComponent(d, s ? 1 : -1).applyQuaternion(rot).normalize().toArray();
    for (const [i, j] of s ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]]) {
      const p = []; p[d] = s ? max[d] : min[d]; p[u] = i ? max[u] : min[u]; p[w] = j ? max[w] : min[w];
      const r = { POSITION: new Vector3(...p).applyMatrix4(inv).toArray(), NORMAL: n, TEXCOORD_1: uv1 };
      for (const k of e.prim.listSemantics()) r[k] ??= col(e.prim, k).getElement(0, []);
      rows.push(r);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  append(e.prim, rows); setIndices(e.prim, [...e.prim.getIndices().getArray(), ...idx]);
}

// ---------------------------------------------------------------- new parts (bowls, pot, soil)
class Shape {
  p = []; n = []; l = []; c = []; i = [];
  vert(p, n, l, c) { this.p.push(...p); this.n.push(...n); this.l.push(...l); this.c.push(...(Array.isArray(c) ? c : [c, c, c]), 1); return this.p.length / 3 - 1; }
  /** turned profile [radius, y, shade]; sx/sz squash the circle; light(x, z, radius) gives the lightmap position */
  lathe(cx, cz, sx, sz, profile, light, seg = 36, tint = [1, 1, 1]) {
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0, s0] = profile[k]; const [r1, y1, s1] = profile[k + 1]; const len = Math.hypot(r1 - r0, y1 - y0); const nr = -(y1 - y0) / len; const ny = (r1 - r0) / len; const row = [];
      for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2; const ca = Math.cos(a); const sa = Math.sin(a); const nn = new Vector3((nr * ca) / sx, ny, (nr * sa) / sz).multiplyScalar(-1).normalize().toArray();
        row.push([[r0, y0, s0], [r1, y1, s1]].map(([r, y, s]) => this.vert([cx + ca * r * sx, y, cz + sa * r * sz], nn, light(cx + ca * r * sx, cz + sa * r * sz, ca, sa), tint.map((q) => q * s)))); }
      for (let j = 0; j < seg; j++) this.i.push(row[j][0], row[j + 1][0], row[j + 1][1], row[j][0], row[j + 1][1], row[j][1]);
    }
    return this;
  }
  quad(pts, n, light, shades) { const b = pts.map((p, k) => this.vert(p, n, light(p[0], p[2]), shades[k])); this.i.push(b[0], b[1], b[2], b[0], b[2], b[3]); return this; }
}
function add(h, name, material, shape, extras) {
  const acc = (arr, type) => h.doc.createAccessor().setType(type).setArray(new Float32Array(arr)).setBuffer(h.buffer);
  const mat = h.root.listMaterials().find((m) => m.getName() === material); if (!mat) throw new Error(`no material ${material}`);
  // front faces must be counter-clockwise: turn every triangle that disagrees with its normal
  const a = new Vector3(); const b = new Vector3(); const c = new Vector3(); const n = new Vector3(); const ix = [];
  for (let i = 0; i < shape.i.length; i += 3) { const t = shape.i.slice(i, i + 3); a.fromArray(shape.p, t[0] * 3); b.fromArray(shape.p, t[1] * 3).sub(a); c.fromArray(shape.p, t[2] * 3).sub(a); b.cross(c); if (b.length() < 1e-9) continue; n.fromArray(shape.n, t[0] * 3); ix.push(...(b.dot(n) < 0 ? [t[0], t[2], t[1]] : t)); }
  const prim = h.doc.createPrimitive().setMaterial(mat).setIndices(h.doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(ix)).setBuffer(h.buffer))
    .setAttribute('POSITION', acc(shape.p, 'VEC3')).setAttribute('NORMAL', acc(shape.n, 'VEC3')).setAttribute('TEXCOORD_0', acc(new Array((shape.p.length / 3) * 2).fill(0), 'VEC2'))
    .setAttribute('TEXCOORD_1', acc(shape.l, 'VEC2')).setAttribute('COLOR_0', acc(shape.c, 'VEC4'));
  h.root.listScenes()[0].addChild(h.doc.createNode(name).setMesh(h.doc.createMesh(name).addPrimitive(prim)).setExtras(extras));
}
/** lightmap position of a point on a level face (extrapolates just past its edge) */
function lightOn(c, y) {
  const ix = c.prim.getIndices().getArray(); const uv = col(c.prim, 'TEXCOORD_1'); const list = [];
  for (const t of c.tris) { const v = [0, 1, 2].map((k) => ix[t * 3 + k]); if (v.some((i) => Math.abs(c.pos[i * 3 + 1] - y) > 0.003)) continue;
    const [a, b, d] = v.map((i) => [c.pos[i * 3], c.pos[i * 3 + 2]]); const den = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]); if (Math.abs(den) > 1e-6) list.push({ a, b, d, den, u: v.map((i) => uv.getElement(i, [])) }); }
  if (!list.length) throw new Error('no level face to take light from');
  return (x, z) => { let best = null; let score = -1e9;
    for (const t of list) { const s = ((x - t.a[0]) * (t.d[1] - t.a[1]) - (t.d[0] - t.a[0]) * (z - t.a[1])) / t.den; const q = ((t.b[0] - t.a[0]) * (z - t.a[1]) - (x - t.a[0]) * (t.b[1] - t.a[1])) / t.den; const m = Math.min(s, q, 1 - s - q); if (m > score) { score = m; best = [s, q, t]; } if (m >= 0) break; }
    const [s, q, t] = best; return [0, 1].map((k) => t.u[0][k] + s * (t.u[1][k] - t.u[0][k]) + q * (t.u[2][k] - t.u[0][k])); };
}

// ---------------------------------------------------------------- the corrections
const SOIL = [0.95, 0.5, 0.55]; // M_tanah is a green-grey; bare soil is brown
const STATIC = { lm: 'main' };
const PLANT = { x: 0, z: 0, r: 0.165 };
const FERNS = [];
function tidy(h) {
  // sofa cushions hovered above the back rest and leaned forwards: on the seat, against the back rest, one per corner
  for (const [mat, z, to] of [[/^M_linen$/, -7.978, -7.815], [/^M_throw_sage$/, -6.818, -6.585]]) {
    const c = h.piece(mat, [15.1, 1.11, z]); const mid = new Vector3(15.1, (c.min[1] + c.max[1]) / 2, z);
    let sxy = 0; let sxx = 0; let syy = 0; for (const i of c.verts) { const x = c.pos[i * 3] - mid.x; const y = c.pos[i * 3 + 1] - mid.y; sxy += x * y; sxx += x * x; syy += y * y; }
    const lean = 0.5 * Math.atan2(2 * sxy, syy - sxx); // towards +x when positive
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), lean - 0.21);
    let maxX = -1e9; let minY = 1e9; const v = new Vector3(); for (const i of c.verts) { v.fromArray(c.pos, i * 3).sub(mid).applyQuaternion(turn); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); }
    const at = new Vector3(15.172 - maxX, 0.716 - minY, to);
    reshape(c, (q) => q.sub(mid).applyQuaternion(turn).add(at), turn);
  }
  // no plants growing out of the paving; the planter keeps its ferns
  for (const e of h.prims(/STATIC_main/, /^fern_02$/)) {
    const wild = h.parts(e).filter((c) => c.min[0] > 13.5 && c.min[1] < 0.3); drop(e.prim, wild.flatMap((c) => c.tris));
    for (const c of wild) FERNS.push([(c.min[0] + c.max[0]) / 2, (c.min[2] + c.max[2]) / 2, Math.max(c.max[0] - c.min[0], c.max[2] - c.min[2]) / 2]);
  }
  // planter: the soil was buried in solid concrete
  { const box = h.piece(/^M_beton$/, [10.3, 0.21, -1.735]); const light = lightOn(box, 0.42); const [x0, x1, z0, z1] = [10.18, 10.425, -2.82, -0.65];
    cutHole(box, 0.42, [x0, x1, z0, z1]); const old = h.piece(/^M_tanah$/, [10.3, 0.39, -1.735]); drop(old.prim, old.tris);
    const y = 0.392; const s = new Shape().quad([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0], light, Array(4).fill(SOIL.map((q) => q * 0.9)));
    add(h, 'RAPI_tanah_planter', 'M_tanah', s, STATIC);
    const w = new Shape(); const wall = (a, b, n) => w.quad([[a[0], 0.42, a[1]], [b[0], 0.42, b[1]], [b[0], y, b[1]], [a[0], y, a[1]]], n, light, [0.8, 0.8, 0.5, 0.5]);
    wall([x0, z0], [x1, z0], [0, 0, 1]); wall([x0, z1], [x1, z1], [0, 0, -1]); wall([x0, z0], [x0, z1], [1, 0, 0]); wall([x1, z0], [x1, z1], [-1, 0, 0]); add(h, 'RAPI_bibir_planter', 'M_beton', w, STATIC); }
  // the living-room tree stood on bare tiles: a pot, with the tree raised so its roots end in the soil
  { const trunk = h.prims(/STATIC_main/, /pachira.*bark/).flatMap((e) => h.parts(e)); let x = 0; let z = 0; let n = 0;
    for (const c of trunk) for (const i of c.verts) if (c.pos[i * 3 + 1] < 0.34) { x += c.pos[i * 3]; z += c.pos[i * 3 + 2]; n++; }
    x /= n; z /= n; PLANT.x = x; PLANT.z = z;
    for (const e of h.prims(/STATIC_main/, /pachira/)) for (const c of h.parts(e)) shift(c, 0, 0.17, 0);
    const floor = h.piece(/^X_M_lantai_HT$/, [14.2, 0.305, -9.275]); const lit = lightOn(floor, 0.31); const R = PLANT.r;
    const around = (px, pz, ca, sa) => lit(x + ca * (R + 0.09), z + sa * (R + 0.09)); const over = () => lit(x - 0.24, z - 0.05);
    const pot = new Shape().lathe(x, z, 1, 1, [[0.118, 0.311, 0.42], [0.125, 0.35, 0.55], [R - 0.003, 0.56, 0.8], [R, 0.572, 0.86]].map(([r, y, s]) => [r, y, s]).reverse(), around)
      .lathe(x, z, 1, 1, [[R - 0.016, 0.572, 0.9], [R, 0.572, 0.9]].reverse(), around).lathe(x, z, 1, 1, [[R - 0.018, 0.535, 0.5], [R - 0.016, 0.572, 0.8]], around);
    add(h, 'RAPI_pot', 'M_putih_doff.001', pot, STATIC);
    add(h, 'RAPI_tanah_pot', 'M_tanah', new Shape().lathe(x, z, 1, 1, [[R - 0.017, 0.54, 0.55], [0.001, 0.545, 0.75]], over, 24, SOIL), STATIC); }
  // the living-room carpet lay 2 mm under the tiles (owner, 2026-12-23: show it); lit like the floor it lies on
  { const old = h.piece(/^M_karpet$/, [14.5, 0.304, -7.2]); const [x0, x1, z0, z1] = [old.min[0], old.max[0], old.min[2], old.max[2]]; drop(old.prim, old.tris);
    const light = lightOn(h.piece(/^X_M_lantai_HT$/, [14.2, 0.305, -9.275]), 0.31); const y = 0.321; const s = new Shape(); const NX = 16; const NZ = 22; const X = (i) => x0 + ((x1 - x0) * i) / NX; const Z = (j) => z0 + ((z1 - z0) * j) / NZ;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) s.quad([[X(i), y, Z(j)], [X(i + 1), y, Z(j)], [X(i + 1), y, Z(j + 1)], [X(i), y, Z(j + 1)]], [0, 1, 0], light, [1, 1, 1, 1]);
    const side = (a, b, n) => s.quad([[a[0], y, a[1]], [b[0], y, b[1]], [b[0], 0.31, b[1]], [a[0], 0.31, a[1]]], n, light, [0.8, 0.8, 0.5, 0.5]);
    side([x0, z0], [x1, z0], [0, 0, -1]); side([x0, z1], [x1, z1], [0, 0, 1]); side([x0, z0], [x0, z1], [-1, 0, 0]); side([x1, z0], [x1, z1], [1, 0, 0]);
    add(h, 'RAPI_karpet', 'M_karpet', s, { ...STATIC, collide: false }); }
  // washbasin: a solid block, now a bowl
  { const c = h.piece(/^KM_putih$/, [12.25, 1.16, -9.31]); const light = lightOn(c, c.max[1]); const top = c.max[1]; const ix = c.prim.getIndices().getArray();
    drop(c.prim, c.tris.filter((t) => [0, 1, 2].every((k) => Math.abs(c.pos[ix[t * 3 + k] * 3 + 1] - top) < 0.002)));
    const bowl = new Shape().lathe(12.25, -9.31, 0.17, 0.136, [[1, top, 1], [0.93, top, 1], [0.9, top - 0.008, 0.97], [0.85, top - 0.045, 0.88], [0.7, top - 0.082, 0.78], [0.4, top - 0.1, 0.72], [0.1, top - 0.104, 0.7]], light);
    add(h, 'RAPI_wastafel', 'KM_putih', bowl, STATIC);
    add(h, 'RAPI_saringan_wastafel', 'MR_hitam', new Shape().lathe(12.25, -9.31, 0.17, 0.17, [[0.13, top - 0.1025, 0.9], [0.002, top - 0.1025, 0.6]], light, 20), STATIC); }
  // kitchen sink: a flat plate, now a basin let into the worktop
  { const plate = h.piece(/^MR_hitam$/, [15.225, 1.145, -13.95]); const light = lightOn(plate, plate.max[1]); drop(plate.prim, plate.tris);
    const [x0, x1, z0, z1] = [15.0, 15.45, -14.12, -13.78]; const e = 0.012; const hole = [x0 + e / 2, x1 - e / 2, z0 + e / 2, z1 - e / 2];
    cutHole(h.piece(/^M_quartz$/, [14.6, 1.176, -13.66]), 1.191, hole); cutHole(h.piece(/^KM_dapur$/, [14.6, 0.78, -13.67]), 1.16, hole);
    const s = new Shape(); const Y = 1.193; const B = 1.035; const r = (d) => [[x0 + d, z0 + d], [x1 - d, z0 + d], [x1 - d, z1 - d], [x0 + d, z1 - d]]; const N = [[0, 0, 1], [-1, 0, 0], [0, 0, -1], [1, 0, 0]];
    const ring = (a, ya, sa, b, yb, sb, up) => { for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; s.quad([[a[k][0], ya, a[k][1]], [a[j][0], ya, a[j][1]], [b[j][0], yb, b[j][1]], [b[k][0], yb, b[k][1]]], up ? [0, 1, 0] : N[k], light, [sa, sa, sb, sb]); } };
    ring(r(-0.004), Y, 1.15, r(e), Y, 1.15, true); ring(r(e), Y, 0.8, r(e + 0.01), B, 0.4, false);
    const q = r(e + 0.01); s.quad(q.map(([x, z]) => [x, B, z]), [0, 1, 0], light, [0.6, 0.6, 0.62, 0.62]); add(h, 'RAPI_bak_cuci', 'MR_hitam', s, STATIC);
    add(h, 'RAPI_saringan_bak', 'KM_inox', new Shape().lathe(15.225, -13.95, 1, 1, [[0.038, B + 0.002, 0.8], [0.012, B + 0.002, 0.7], [0.001, B + 0.002, 0.3]], light, 20), STATIC); }
  // bedroom 2: the light switch sat behind the opened door; now beside the handle, as in bedroom 1
  shift(h.piece(/^MR_dapur$/, [12.64, 1.36, -6.35]), 0, 0, 1.1);
  // small gaps: cups, chopping board, laundry shelves, bench back rest
  for (const x of [15.18, 15.3, 15.41]) { const c = h.piece(/^M_keramik_putih$/, [x, x === 15.18 ? 1.305 : x === 15.3 ? 1.285 : 1.265, -13.35], /lewat/); shift(c, 0, 1.191 - c.min[1], 0); }
  { const c = h.piece(/^X_M_oak_v2$/, [13.78, 1.41, -14.22], /lewat/); shift(c, 0, 1.191 - c.min[1], 0); }
  for (const y of [1.515, 1.865]) shift(h.piece(/^X_M_oak_v2$/, [10.625, y, -14.095]), 0, 0, -0.01);
  shift(h.piece(/^KM_kain_sofa$/, [15.53, 1.02, -10.35]), 0.02, 0, 0);
  // ceiling lamps hung in the air
  for (const [name, y] of LAMPS) { // the node moves: its mesh is stored in a range too small for this
    const e = h.prims(new RegExp(`^${name}$`), /./)[0]; const up = new Matrix4().makeTranslation(0, y - Math.max(...h.parts(e).map((c) => c.max[1])), 0); const parent = e.node.getParentNode(); const pm = new Matrix4(); if (parent) pm.fromArray(parent.getWorldMatrix());
    e.node.setMatrix(pm.clone().invert().multiply(up).multiply(e.m).toArray());
  }
  // door handles had no fixing to the door
  const bar = (name, axis, lo, hi) => { const e = h.prims(new RegExp(`^${name}$`), /./)[0]; const c = h.parts(e)[0]; for (const y of [c.min[1] + 0.05, c.max[1] - 0.07]) { const a = [c.min[0] + 0.002, y, c.min[2] + 0.002]; const b = [c.max[0] - 0.002, y + 0.02, c.max[2] - 0.002]; a[axis] = lo; b[axis] = hi; addBox(e, a, b); } };
  bar('P_handel_depan_dalam', 2, -4.262, -4.238); bar('P_handel_depan_luar', 2, -4.202, -4.178);
  bar('P_handel_K1', 0, 12.838, 12.852); bar('P_handel_K2', 0, 12.838, 12.852); bar('P_handel_WC', 0, 12.853, 12.867);
}
const LAMPS = [];
/** the trees' trunks ended above the lawn */
const plantTrees = (h) => { for (const n of h.root.listNodes()) if (/^TREE_/.test(n.getName())) { const t = n.getTranslation(); n.setTranslation([t[0], t[1] - 0.3, t[2]]); } };

/** drops triangles nobody can see: buried pebbles in the pot. Kept as soon as one ray gets out */
const buried = new Map(); // the three quality tiers share their geometry: traced once
function dropBuried(h, mat, reach) {
  for (const e of h.prims(/STATIC_main/, mat)) {
    const key = `${e.prim.getMaterial().getName()}:${e.prim.getIndices().getCount()}`;
    if (buried.has(key)) { drop(e.prim, buried.get(key)); continue; }
    const ps = h.parts(e); const pos = ps[0].pos; const ix = e.prim.getIndices().getArray();
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos.slice(), 3)); g.setIndex(new BufferAttribute(new Uint32Array(ix), 1));
    const bvh = new MeshBVH(g, { indirect: true }); const ray = new Ray(); const v = [new Vector3(), new Vector3(), new Vector3()]; const n = new Vector3();
    const dirs = Array.from({ length: 48 }, (_, i) => { const y = 1 - (2 * i + 1) / 48; const q = Math.sqrt(1 - y * y); return new Vector3(q * Math.cos(i * 2.39996), y, q * Math.sin(i * 2.39996)); });
    const spots = [[1 / 3, 1 / 3], [0.05, 0.05], [0.9, 0.05], [0.05, 0.9]]; const gone = [];
    for (let t = 0; t < ix.length / 3; t++) {
      v.forEach((q, k) => q.fromArray(pos, ix[t * 3 + k] * 3)); n.copy(v[1]).sub(v[0]).cross(v[2].clone().sub(v[0])).normalize(); let seen = false;
      for (const [a, b] of spots) { for (const d of dirs) { if (d.dot(n) <= 0.02) continue; ray.origin.copy(v[0]).multiplyScalar(1 - a - b).addScaledVector(v[1], a).addScaledVector(v[2], b).addScaledVector(n, 2e-4); ray.direction.copy(d); if (!bvh.raycastFirst(ray, DoubleSide, 0, reach)) { seen = true; break; } } if (seen) break; }
      if (!seen) gone.push(t);
    }
    drop(e.prim, gone); buried.set(key, gone); console.log(`  ${e.prim.getMaterial().getName()}: ${gone.length} hidden triangles of ${ix.length / 3} dropped`);
  }
}

// The plants were 70 % of all triangles, most of them pebbles and leaf folds under a millimetre. Merged only where the
// surface moves less than `mm`, which no screen can show.
const LIGHTER = [[/^potted_plant_01_pot$/, 0.8], [/^potted_plant_01_leaves$/, 0.6], [/^fern_02$/, 0.6], [/^pachira.*leaves$/, 0.6], [/^pachira.*bark$/, 0.8], [/^exterior_aircon/, 0.6], [/^ceramic_vase/, 0.5], [/^M_stainless$/, 0.5]];
function lighten(h) {
  for (const [mat, mm] of LIGHTER) for (const e of h.prims(/STATIC_main/, mat)) {
    const ps = h.parts(e); if (!ps.length) continue;
    const span = Math.max(...[0, 1, 2].map((d) => Math.max(...ps.map((c) => c.max[d])) - Math.min(...ps.map((c) => c.min[d]))));
    const before = e.prim.getIndices().getCount() / 3;
    simplifyPrimitive(e.prim, { simplifier: MeshoptSimplifier, ratio: 0, error: mm / 1000 / span, lockBorder: false });
    if (h.log) console.log(`  ${e.prim.getMaterial().getName()}: ${before} -> ${e.prim.getIndices().getCount() / 3} triangles`);
  }
}

for (const variant of ['renovasi', 'eksisting']) for (const tier of ['lo', 'md', 'hi']) {
  const file = new URL(`${variant}/${tier}.glb`, DIR); const doc = await io.readBinary(new Uint8Array(readFileSync(file))); const h = new House(doc); h.log = tier === 'hi';
  const count = () => h.root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((s, p) => s + p.getIndices().getCount() / 3, 0); const before = count();
  if (variant === 'renovasi') {
    if (!LAMPS.length) LAMPS.push(...lampHeights(h));
    tidy(h); lighten(h); dropBuried(h, /^potted_plant_01_pot$/, 0.12);
    for (const m of h.root.listMeshes()) for (const p of m.listPrimitives()) { if (p.getIndices().getCount()) compactPrimitive(p); else p.dispose(); }
  }
  plantTrees(h);
  await doc.transform(prune({ keepAttributes: true, keepExtras: true, keepLeaves: true }));
  writeFileSync(file, await io.writeBinary(doc));
  console.log(`${variant}/${tier}: ${before} -> ${count()} triangles, ${(readFileSync(file).length / 1e6).toFixed(2)} MB`);
}
await relight(); await cleanPlan();
manifest[DONE] = 1; writeFileSync(new URL('scene.json', DIR), JSON.stringify(manifest));

/** height of the ceiling or roof right above each lamp that hung free */
function lampHeights(h) {
  const names = ['R_Lampu_dapur', 'R_Lampu_jemur', 'R_Lampu_carport']; const out = [];
  const tris = []; for (const e of h.prims(/STATIC_main/, /^(X_M_oak_v2|M_plafon.*|M_galvalum|MR_poly|M_putih.*|M_beton)$/)) { const c = h.parts(e); const ix = e.prim.getIndices().getArray(); for (const q of c) for (const t of q.tris) tris.push([0, 1, 2].map((k) => { const i = ix[t * 3 + k] * 3; return [q.pos[i], q.pos[i + 1], q.pos[i + 2]]; })); }
  for (const name of names) {
    const c = h.parts(h.prims(new RegExp(`^${name}$`), /./)[0])[0]; let low = 1e9;
    for (const x of [c.min[0], c.max[0]]) for (const z of [c.min[2], c.max[2]]) for (const [a, b, d] of tris) { const den = (b[0] - a[0]) * (d[2] - a[2]) - (d[0] - a[0]) * (b[2] - a[2]); if (Math.abs(den) < 1e-7) continue; const s = ((x - a[0]) * (d[2] - a[2]) - (d[0] - a[0]) * (z - a[2])) / den; const q = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / den; if (s < 0 || q < 0 || s + q > 1) continue; const y = a[1] + s * (b[1] - a[1]) + q * (d[1] - a[1]); if (y > c.max[1] - 0.005) low = Math.min(low, y); }
    if (low > c.max[1] + 0.5) throw new Error(`nothing above ${name}`);
    console.log(`  ${name}: raised ${((low - c.max[1]) * 100).toFixed(0)} cm`); out.push([name, low]);
  }
  return out;
}

// ---------------------------------------------------------------- baked light where things moved
/** visits the lightmap pixels of some triangles: cb(pixel index, world position) */
function pixels(c, n, cb, keep) {
  const ix = c.prim.getIndices().getArray(); const uv = col(c.prim, 'TEXCOORD_1'); const w = new Vector3();
  for (const t of c.tris) {
    const v = [0, 1, 2].map((k) => ix[t * 3 + k]); const p = v.map((i) => new Vector3().fromArray(c.pos, i * 3)); if (keep && !keep(p)) continue;
    const [a, b, d] = v.map((i) => uv.getElement(i, []).map((q) => q * n - 0.5)); const den = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]); if (Math.abs(den) < 1e-9) continue;
    const pad = 0.75; const tol = [Math.hypot(b[0] - d[0], b[1] - d[1]), Math.hypot(a[0] - d[0], a[1] - d[1]), Math.hypot(a[0] - b[0], a[1] - b[1])].map((l) => (l * pad) / Math.abs(den));
    const lo = [0, 1].map((k) => Math.max(0, Math.floor(Math.min(a[k], b[k], d[k]) - 1))); const hi = [0, 1].map((k) => Math.min(n - 1, Math.ceil(Math.max(a[k], b[k], d[k]) + 1)));
    for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      const s = ((x - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (y - a[1])) / den; const q = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / den; const r = 1 - s - q;
      if (r < -tol[0] || s < -tol[1] || q < -tol[2]) continue;
      w.copy(p[0]).multiplyScalar(r).addScaledVector(p[1], s).addScaledVector(p[2], q); cb(y * n + x, w);
    }
  }
}
/** fills masked pixels smoothly from the pixels around them that belong to the same surface */
function heal(data, n, mask, inside) {
  const todo = [...mask]; const known = new Set(); const near = (i) => [i - 1, i + 1, i - n, i + n].filter((j) => inside.has(j)); let front = todo;
  while (front.length) { const now = []; const later = []; for (const i of front) { const k = near(i).filter((j) => !mask.has(j) || known.has(j)); if (!k.length) { later.push(i); continue; } now.push([i, [0, 1, 2].map((c) => k.reduce((s, j) => s + data[j * 3 + c], 0) / k.length)]); }
    if (!now.length) break; for (const [i, v] of now) { known.add(i); v.forEach((q, c) => (data[i * 3 + c] = q)); } front = later; }
  const rest = todo.filter((i) => !known.has(i)); // an island that is black as a whole takes the dimmed average of its object
  if (rest.length) { const s = [0, 0, 0]; let k = 0; for (const j of inside) if (!mask.has(j)) { k++; for (let c = 0; c < 3; c++) s[c] += data[j * 3 + c]; } if (k) for (const i of rest) for (let c = 0; c < 3; c++) data[i * 3 + c] = (s[c] / k) * 0.8; }
  const fl = new Map(todo.map((i) => [i, [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]])); const links = todo.map((i) => near(i));
  for (let r = 0; r < 120; r++) todo.forEach((i, t) => { const k = links[t]; if (!k.length) return; const v = fl.get(i); for (let c = 0; c < 3; c++) { let s = 0; for (const j of k) s += fl.get(j)?.[c] ?? data[j * 3 + c]; v[c] = s / k.length; } });
  for (const [i, v] of fl) for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.round(v[c]);
}
async function relight() {
  const doc = await io.readBinary(new Uint8Array(readFileSync(new URL('renovasi/hi.glb', DIR)))); const h = new House(doc); const files = manifest.variants.renovasi.lightmaps.main.files.map((f) => f.replace(/\.png$/, '.webp'));
  const all = (node, mat) => h.prims(node, mat).flatMap((e) => h.parts(e)); const S = /STATIC_main/;
  // surfaces that were (partly) inside something else during the bake: pure black there
  const dark = [...all(S, /^M_linen$/), ...all(S, /^M_throw_sage$/), ...all(/gorden/, /./), ...all(S, /^KM_kain_sofa$/).filter((c) => Math.abs(c.min[1] - 0.72) < 0.01 && c.min[0] > 15)];
  const wall = all(S, /^X_M_oak_v2$/).filter((c) => c.max[1] - c.min[1] > 2.5); const paving = h.piece(/^X_M_oak_v2$/, [12.875, 0.015, -2.525]); const floor = h.piece(/^X_M_lantai_HT$/, [14.2, 0.305, -9.275]);
  const flat = (d, at) => (p) => p.every((q) => Math.abs(q.getComponent(d) - at) < 0.012);
  for (const res of ['1k', '2k', '4k']) {
    const url = (f) => new URL(`renovasi/lm/${res}/${f}`, DIR); const maps = []; let n = 0;
    for (const f of files) { const { data, info } = await sharp(readFileSync(url(f))).removeAlpha().raw().toBuffer({ resolveWithObject: true }); maps.push(data); n = info.width; }
    const jobs = []; const grow = (m, inside, r) => { let edge = m; for (let k = 0; k < r; k++) { const next = new Set(); for (const i of edge) for (const j of [i - 1, i + 1, i - n, i + n]) if (inside.has(j) && !m.has(j)) next.add(j); for (const j of next) m.add(j); edge = next; } };
    for (const c of dark) { const inside = new Set(); pixels(c, n, (i) => inside.add(i)); const lum = (i) => Math.max(...[1, 0].map((k) => maps[k][i * 3 + 1])); const v = [...inside].map(lum).sort((a, b) => a - b); const cut = v[(v.length * 0.7) | 0] * 0.55; const mask = new Set([...inside].filter((i) => lum(i) < cut)); grow(mask, inside, Math.ceil(n / 1024) + 1); if (mask.size && mask.size < inside.size) jobs.push([mask, inside]); }
    { const inside = new Set(); const mask = new Set(); for (const c of wall) pixels(c, n, (i, w) => { const dy = Math.abs(w.y - 1.36); const dz = Math.abs(w.z + 6.35); if (dy < 0.4 && dz < 0.4) inside.add(i); if (dy < 0.2 && dz < 0.145) mask.add(i); }, flat(0, 12.65)); if (mask.size) jobs.push([mask, inside]); }
    { const inside = new Set(); const mask = new Set(); pixels(paving, n, (i, w) => { if (w.x < 13.6) return; inside.add(i); if (FERNS.some(([x, z, r]) => Math.hypot(w.x - x, w.z - z) < Math.min(0.11, r + 0.03))) mask.add(i); }, flat(1, 0.03)); if (mask.size) jobs.push([mask, inside]); }
    const shade = new Map(); const dim = (i, f) => shade.set(i, Math.min(shade.get(i) ?? 1, f));
    pixels(floor, n, (i, w) => { const d = Math.hypot(w.x - PLANT.x, w.z - PLANT.z) - 0.12; if (d < 0.3) dim(i, 1 - 0.62 * Math.exp(-Math.max(0, d) / 0.055)); }, flat(1, 0.31));
    for (const c of wall) pixels(c, n, (i, w) => { const d = Math.hypot(Math.max(0, Math.abs(w.y - 1.36) - 0.06), Math.max(0, Math.abs(w.z + 5.25) - 0.05)); if (d < 0.1) dim(i, 1 - 0.3 * Math.exp(-d / 0.02)); }, flat(0, 12.65));
    for (const [k, data] of maps.entries()) {
      for (const [mask, inside] of jobs) heal(data, n, mask, inside);
      for (const [i, f] of shade) for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.round(data[i * 3 + c] * f ** (1 / 2.2));
      writeFileSync(url(files[k]), await sharp(data, { raw: { width: n, height: n, channels: 3 } }).webp({ quality: 92, smartSubsample: true }).toBuffer());
    }
    console.log(`light ${res}: ${jobs.reduce((s, j) => s + j[0].size, 0)} pixels healed, ${shade.size} shaded`);
  }
}

/** the floor plan picture is a render with the same loose ferns and hidden carpet: ferns are painted over with the
 *  best matching paving nearby, the carpet is laid in front of and beside the sofa */
async function cleanPlan() {
  const f = new URL('denah.webp', DIR); const { data, info } = await sharp(readFileSync(f)).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const W = info.width; const src = Buffer.from(data);
  const spots = [[240, 667, 30], [317, 677, 30], [398, 665, 30], [246, 733, 40], [392, 727, 36], [241, 789, 34], [360, 785, 40], [416, 797, 26]]; const at = (x, y, c) => src[(y * W + x) * 3 + c];
  const free = (x, y, r) => x - r > 200 && x + r < 436 && y - r > 440 && y + r < 818 && spots.every(([a, b, q]) => Math.hypot(x - a, y - b) > r + q - 2);
  for (const [cx, cy, r] of spots) {
    const R = r + 7; const ring = []; for (let y = -R; y <= R; y += 2) for (let x = -R; x <= R; x += 2) { const d = Math.hypot(x, y); if (d > r && d < R && cy + y < 820) ring.push([x, y]); }
    const mean = (ox, oy, c) => ring.reduce((s, [x, y]) => s + at(ox + x, oy + y, c), 0) / ring.length; const mine = [0, 1, 2].map((c) => mean(cx, cy, c)); let best = null;
    for (let oy = 440 + R; oy < 818 - R; oy++) for (let ox = 200 + R; ox < 436 - R; ox++) { if (!free(ox, oy, r)) continue; const g = [0, 1, 2].map((c) => mine[c] / mean(ox, oy, c)); let e = 0; for (const [x, y] of ring) e += Math.abs(at(ox + x, oy + y, 1) * g[1] - at(cx + x, cy + y, 1)); if (!best || e < best.e) best = { e, ox, oy, g }; }
    if (!best) throw new Error(`no clean paving for the plan at ${cx},${cy}`);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const d = Math.hypot(x, y); if (d >= R || cy + y > 821) continue; const k = Math.min(1, (R - d) / 7); for (let c = 0; c < 3; c++) { const i = ((cy + y) * W + cx + x) * 3 + c; data[i] = Math.round(data[i] * (1 - k) + Math.min(255, at(best.ox + x, best.oy + y, c) * best.g[c]) * k); } }
  }
  // carpet: the floor's own light (blurred, so no tile joints) in the carpet's colour; px = 114 per metre
  const soft = await sharp(src, { raw: { width: W, height: info.height, channels: 3 } }).extract({ left: 835, top: 560, width: 250, height: 158 }).blur(9).raw().toBuffer();
  const lay = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) data[(y * W + x) * 3 + c] = Math.round(soft[(Math.min(y, 712) - 560) * 250 * 3 + (x - 835) * 3 + c] * [0.88, 0.85, 0.81][c]); };
  lay(835, 1085, 605, 720); lay(838, 846, 720, 786); lay(1075, 1085, 720, 766);
  writeFileSync(f, await sharp(data, { raw: { width: W, height: info.height, channels: 3 } }).webp({ quality: 84 }).toBuffer()); console.log('floor plan: loose ferns removed');
}
