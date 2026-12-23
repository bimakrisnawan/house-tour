import { BufferAttribute, Vector3, type BufferGeometry } from 'three';

const STEP = 4 * 2 ** -23; // four steps of a 24-bit depth buffer, in clip space

/**
 * Stops surfaces that lie in exactly the same plane from flickering. The model has many of them (joined statics,
 * and mesh compression rounds thin sheets flat). Every flat face gets its own fixed, sub-millimetre depth order:
 * the smaller face, usually the detail on top, wins. Only the depth test sees it; no vertex moves.
 */
export function orderFaces(g: BufferGeometry, scale: number) {
  if (g.attributes.aPart || !g.index) return;
  const ix = g.index.array; const pos = g.attributes.position; const n = pos.count;
  const root = new Uint32Array(n); for (let i = 0; i < n; i++) root[i] = i;
  const find = (i: number) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  for (let i = 0; i < ix.length; i += 3) {
    const a = find(ix[i]); const b = find(ix[i + 1]); root[b] = a;
    const c = find(ix[i + 2]); root[c] = a;
  }
  const area = new Float32Array(n);
  const a = new Vector3(); const b = new Vector3(); const c = new Vector3();
  for (let i = 0; i < ix.length; i += 3) {
    a.fromBufferAttribute(pos, ix[i]); b.fromBufferAttribute(pos, ix[i + 1]).sub(a); c.fromBufferAttribute(pos, ix[i + 2]).sub(a);
    area[find(ix[i])] += b.cross(c).length() / 2;
  }
  const order = new Float32Array(n); let seen = 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) if (root[i] === i) { // two slots per size class, so equal faces also get an order
    const size = Math.max(0, Math.min(20, Math.round(Math.log2(Math.max(1e-6, area[i] * scale * scale)) + 13)));
    order[i] = (size * 2 + (seen++ % 2)) * STEP;
  }
  for (let i = 0; i < n; i++) out[i] = order[find(i)];
  g.setAttribute('aPart', new BufferAttribute(out, 1));
}
