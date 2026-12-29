// Post pass: bloom on bright, light-giving pixels (lamp, beacons, sun glints), a gentle colour grade and a vignette.
//
// The scene draws into an 8-bit target flagged like an XR target, so three applies the very same ACES tone mapping
// and sRGB encoding per material as it does on screen. Sprites that opt out of tone mapping stay as crisp as they
// were, and with the pass off the picture is exactly the old one. Bloom and grade then work on display values, which
// suits a stylised look. The DOM UI sits above the canvas and is never touched.

import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BRIGHT = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  // 4-tap box down-sample keeps thin glints from flickering at half resolution.
  vec3 c = 0.25 * (tap(vec2(-0.5, -0.5)) + tap(vec2(0.5, -0.5)) + tap(vec2(-0.5, 0.5)) + tap(vec2(0.5, 0.5)));
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float sat = hi > 0.0 ? (hi - lo) / hi : 0.0;
  // Soft knee above the threshold. Warm, saturated light (lamp, beacons, sunset) blooms more than sunlit white
  // sand or foam, so the beach does not haze over.
  float k = smoothstep(uThreshold, 1.0, hi);
  float w = k * mix(0.22, 1.0, sat);
  gl_FragColor = vec4(c * w, 1.0);
}`;

const BLUR = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  // 9-tap Gaussian folded into 5 linear taps.
  vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
  c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
  c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const COPY = /* glsl */ `
uniform sampler2D tScene;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0); }`;

const COMPOSE = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloomA;
uniform sampler2D tBloomB;
uniform float uBloom;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
uniform vec3 uLift;
uniform vec3 uGain;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  vec3 b = 0.55 * texture2D(tBloomA, vUv).rgb + 0.45 * texture2D(tBloomB, vUv).rgb;
  // Screen blend: bloom brightens without clipping highlights to flat white.
  c = 1.0 - (1.0 - c) * (1.0 - b * uBloom);
  // Grade: cool lift in the shadows, warm gain in the highlights (the night-blue and lamp-yellow identity).
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c += uLift * (1.0 - l) * (1.0 - l) + uGain * l * l;
  c = mix(vec3(l), c, uSaturation);
  c = (c - 0.5) * uContrast + 0.5;
  vec2 q = vUv - 0.5;
  c *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(q, q) * 2.0);
  // A little noise breaks up banding in the sky gradient.
  c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function pass(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
}

function target(w: number, h: number, samples = 0, depth = false): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: depth, stencilBuffer: false, samples });
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  rt.texture.generateMipmaps = false;
  return rt;
}

export class PostFX {
  private scene: THREE.WebGLRenderTarget;
  private a1: THREE.WebGLRenderTarget;
  private a2: THREE.WebGLRenderTarget;
  private b1: THREE.WebGLRenderTarget;
  private b2: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bright: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private compose: THREE.ShaderMaterial;
  private copy: THREE.ShaderMaterial;

  constructor(private renderer: THREE.WebGLRenderer, samples: number) {
    this.scene = target(2, 2, samples, true);
    // Flagged as an XR target: three then tone-maps and sRGB-encodes each material exactly as it does on screen.
    // The explicit RGBA8 storage keeps the hardware from encoding the already encoded values a second time.
    (this.scene as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.scene.texture.colorSpace = THREE.SRGBColorSpace;
    this.scene.texture.internalFormat = 'RGBA8';
    this.a1 = target(2, 2);
    this.a2 = target(2, 2);
    this.b1 = target(2, 2);
    this.b2 = target(2, 2);
    this.bright = pass(BRIGHT, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0.7 } });
    this.blur = pass(BLUR, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.compose = pass(COMPOSE, {
      tScene: { value: this.scene.texture },
      tBloomA: { value: this.a1.texture },
      tBloomB: { value: this.b1.texture },
      uBloom: { value: 0.6 },
      uContrast: { value: 1.07 },
      uSaturation: { value: 1.12 },
      uVignette: { value: 0.22 },
      uLift: { value: new THREE.Vector3(-0.004, 0.0, 0.012) },
      uGain: { value: new THREE.Vector3(0.012, 0.006, -0.008) },
    });
    this.copy = pass(COPY, { tScene: { value: this.scene.texture } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compose);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** Size in device pixels (canvas drawing-buffer size). */
  setSize(w: number, h: number): void {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    this.scene.setSize(w, h);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    const qw = Math.max(1, w >> 2), qh = Math.max(1, h >> 2);
    this.a1.setSize(qw, qh);
    this.a2.setSize(qw, qh);
    void hw; void hh;
    this.b1.setSize(qw, qh);
    this.b2.setSize(qw, qh);
  }

  private draw(mat: THREE.ShaderMaterial, out: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(out);
    this.renderer.render(this.quadScene, this.cam);
  }

  private blurInto(src: THREE.WebGLRenderTarget, tmp: THREE.WebGLRenderTarget, scale: number): void {
    const u = this.blur.uniforms;
    u.tSrc.value = src.texture;
    u.uDir.value.set(scale / src.width, 0);
    this.draw(this.blur, tmp);
    u.tSrc.value = tmp.texture;
    u.uDir.value.set(0, scale / src.height);
    this.draw(this.blur, src);
  }

  /**
   * Draw one frame. `graded` false is a plain copy of the scene target: the same picture as drawing straight to
   * the screen, antialiased by the target's multisampling (the canvas then needs none of its own).
   */
  render(scene: THREE.Scene, camera: THREE.Camera, graded = true): void {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    if (!graded) { this.draw(this.copy, null); return; }
    // bright pass straight to quarter resolution (4 taps keep thin glints), then two blur widths there
    this.bright.uniforms.tSrc.value = this.scene.texture;
    this.bright.uniforms.uTexel.value.set(2 / this.scene.width, 2 / this.scene.height);
    this.draw(this.bright, this.b1);
    this.blurInto(this.b1, this.b2, 1);
    this.blur.uniforms.tSrc.value = this.b1.texture;
    this.blur.uniforms.uDir.value.set(0, 0);
    this.draw(this.blur, this.a1);
    this.blurInto(this.a1, this.a2, 2.2);
    this.draw(this.compose, null);
  }

  dispose(): void {
    for (const t of [this.scene, this.a1, this.a2, this.b1, this.b2]) t.dispose();
    for (const m of [this.bright, this.blur, this.compose, this.copy]) m.dispose();
    this.quad.geometry.dispose();
  }
}
