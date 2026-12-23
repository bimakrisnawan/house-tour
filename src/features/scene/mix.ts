import {
  GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NoBlending, RawShaderMaterial, Vector3, WebGLRenderTarget, type Texture, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Atlas } from './assets';
import type { Rig } from './lightmaps';

/** Below this a group adds nothing to an atlas (the garden never sees the bathroom lamp). */
export const lit = (scale: number) => scale > 0.001;

/** Can this device draw into the half-float texture the mix needs? */
export const canMix = (gl: WebGLRenderer) => gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');

/**
 * One finished lightmap per atlas. The bake has a map per light group; adding them up in every pixel of every frame
 * was the largest cost of the tour. They are added once here, and again only when a lamp or the time changes.
 */
export class LightMix {
  readonly target: WebGLRenderTarget;
  private quad: FullScreenQuad;
  private ids: string[];
  private last = '';

  constructor(private atlas: Atlas, textures: (Texture | undefined)[], private rig: Rig, anisotropy: number) {
    const used = textures.map((t, i) => [t, i] as const).filter((e): e is readonly [Texture, number] => !!e[0]);
    const img = used[0][0].image as { width: number; height: number };
    this.ids = Object.keys(atlas.groups).filter((g) => rig[g] && lit(atlas.groups[g].scale) && textures[atlas.groups[g].tex]);
    this.target = new WebGLRenderTarget(img.width, img.height, {
      type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy,
    });
    this.target.texture.channel = 1; // second UV set
    const sum = this.ids.map((g) => { const s = atlas.groups[g]; return `c += ${s.ch === 'rgb' ? `s${s.tex}` : `vec3(s${s.tex}.${s.ch})`} * w_${g};`; }).join('\n');
    this.quad = new FullScreenQuad(new RawShaderMaterial({
      glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: { ...Object.fromEntries(used.map(([t, i]) => [`t${i}`, { value: t }])), ...Object.fromEntries(this.ids.map((g) => [`w_${g}`, { value: new Vector3() }])) },
      vertexShader: 'in vec3 position; in vec2 uv; out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; in vec2 v; out vec4 o;
        ${used.map(([, i]) => `uniform sampler2D t${i};`).join('\n')}
        ${this.ids.map((g) => `uniform vec3 w_${g};`).join('\n')}
        void main() {
          ${used.map(([, i]) => `vec3 s${i} = pow(texture(t${i}, v).rgb, vec3(2.2));`).join('\n')}
          vec3 c = vec3(0.0);
          ${sum}
          o = vec4(c, 1.0);
        }`,
    }));
  }

  update(gl: WebGLRenderer) {
    const u = (this.quad.material as RawShaderMaterial).uniforms;
    let key = '';
    for (const g of this.ids) {
      const { scale, tint } = this.atlas.groups[g]; const r = this.rig[g]; const k = scale * r.level.value; const c = r.tint.value;
      (u[`w_${g}`].value as Vector3).set(k * tint[0] * c.r, k * tint[1] * c.g, k * tint[2] * c.b);
      key += `${r.level.value.toFixed(3)},${c.r.toFixed(3)},${c.g.toFixed(3)},${c.b.toFixed(3)};`;
    }
    if (key === this.last) return;
    this.last = key;
    const back = gl.getRenderTarget();
    gl.setRenderTarget(this.target);
    this.quad.render(gl);
    gl.setRenderTarget(back);
  }

  dispose() { this.target.dispose(); this.quad.material.dispose(); this.quad.dispose(); this.last = ''; }
}
