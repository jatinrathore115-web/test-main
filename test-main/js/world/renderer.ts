// WebGL2 probe and renderer creation, both guarded. Pixel ratio is capped (about 1.5 on phones, 2 on desktop) and
// a quality preset drops shadows, the bloom pass, particles and spray first while keeping aim, labels and maths intact.

import * as THREE from 'three';

export type Tier = 'high' | 'low';

/**
 * Render quality preset. `Tier` still picks the geometry and effect counts (medium builds the same world as high).
 * Shadow softness, the bloom and grade pass, its multisampling and the particles belong to the visual prototype
 * (look.ts) and apply only while it is on screen; the classic look is the same on high and medium.
 * Pick with ?tier=high|medium|low, otherwise from the device.
 */
export type Quality = 'high' | 'medium' | 'low';

export interface QualitySpec {
  quality: Quality;
  tier: Tier;
  /** Shadow map size; 0 = no shadows. */
  shadowMap: number;
  /** Soft-shadow filter radius in shadow texels (Vogel disk PCF). */
  shadowRadius: number;
  /** Bloom, tone and colour grade pass. */
  post: boolean;
  /** Multisample count of the scene target when the post pass is on. */
  samples: number;
  /** Ambient particles (mist, leaves, splash puffs) in the pool. */
  particles: number;
}

export const QUALITY: Record<Quality, QualitySpec> = {
  high: { quality: 'high', tier: 'high', shadowMap: 2048, shadowRadius: 3, post: true, samples: 4, particles: 160 },
  medium: { quality: 'medium', tier: 'high', shadowMap: 2048, shadowRadius: 2, post: true, samples: 2, particles: 80 },
  low: { quality: 'low', tier: 'low', shadowMap: 0, shadowRadius: 0, post: false, samples: 0, particles: 0 },
};

export interface ProbeResult {
  ok: boolean;
  reason: string;
}

/** Can this browser make a WebGL2 context at all? Never throws. */
export function probeWebGL2(): ProbeResult {
  try {
    if (typeof location !== 'undefined' && /[?&]nowebgl\b/.test(location.search)) return { ok: false, reason: 'disabled for testing' };
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) return { ok: false, reason: 'no webgl2 context' };
    const lose = gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return { ok: true, reason: '' };
  } catch (e) {
    return { ok: false, reason: String((e as Error)?.message ?? e) };
  }
}

export function isMobile(): boolean {
  return typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600);
}

export function pickQuality(): Quality {
  const m = /[?&]tier=(high|medium|low)\b/.exec(location.search);
  if (m) return m[1] as Quality;
  const cores = navigator.hardwareConcurrency || 4;
  if (isMobile()) return cores <= 6 ? 'low' : 'medium';
  return cores <= 4 ? 'medium' : 'high';
}

export function pickTier(): Tier {
  return QUALITY[pickQuality()].tier;
}

/** The pixel ratio the renderer starts at; adaptive resolution scales down from here. */
export function basePixelRatio(): number {
  return Math.min(window.devicePixelRatio || 1, isMobile() ? 1.5 : 2);
}

/** `ownAA` false: frames go through a multisampled target (the post pass), so the canvas skips its own MSAA. */
export function createRenderer(canvas: HTMLCanvasElement, spec: QualitySpec, ownAA = true): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: spec.tier === 'high' && ownAA, powerPreference: 'high-performance', alpha: false, stencil: false });
  renderer.setPixelRatio(basePixelRatio());
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = spec.shadowMap > 0;
  // r187's PCF filter takes a radius (Vogel disk + interleaved gradient noise): soft edges without PCFSoft.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Draw calls are counted per frame across the scene and post passes (see WorldStage.stats).
  renderer.info.autoReset = false;
  // Reading every program's info log makes the first draw wait for each shader to finish linking (about 0.3 s
  // on the title). The shaders are fixed and tested, so only the test and debug builds keep the check.
  renderer.debug.checkShaderErrors = /[?&](test|debug)\b/.test(location.search);
  return renderer;
}
