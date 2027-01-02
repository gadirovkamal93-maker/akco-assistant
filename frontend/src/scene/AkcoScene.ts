import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { AgentState } from '../core/states';
import { createStudioEnvironment } from './StudioEnvironment';
import { LobedSurface } from './LobedSurface';
import { OutlineTube } from './OutlineTube';
import { WaveField } from './WaveField';
import { Eyes } from './Eyes';
import { TAU, clamp, damp, hash01, lerp, smoothstep } from './math';

// ─────────────────────────────────────────────────────────────────────────────
// State presets
// ─────────────────────────────────────────────────────────────────────────────

const NUMERIC_KEYS = [
  'baseScale',
  'bodyRadius',
  'bodyLobe',
  'bodyThickness',
  'coreRadius',
  'coreLobe',
  'coreThickness',
  'coreFluidAmp',
  'coreFluidFreq',
  'coreFlow',
  'coreSwirl',
  'coreEnv',
  'coreRoughness',
  'shellEnv',
  'shellRoughness',
  'shellClearcoat',
  'contourOpacity',
  'contourIntensity',
  'haloOpacity',
  'eyeOpen',
  'eyeSmile',
  'eyeWorry',
  'eyeVisibility',
  'ripple',
  'orbit',
  'orbitSpeed',
  'listen',
  'bgGlow',
  'stars',
  'bloom',
] as const;

type NumericKey = (typeof NUMERIC_KEYS)[number];
type PresetNumbers = Record<NumericKey, number>;

interface Preset extends PresetNumbers {
  coreColor: THREE.Color;
  contourColor: THREE.Color;
  bgTint: THREE.Color;
}

const C = (hex: string): THREE.Color => new THREE.Color(hex);

function preset(data: PresetNumbers & { coreColor: string; contourColor: string; bgTint: string }): Preset {
  return {
    ...data,
    coreColor: C(data.coreColor),
    contourColor: C(data.contourColor),
    bgTint: C(data.bgTint),
  };
}

const PRESETS: Record<AgentState, Preset> = {
  idle: preset({
    baseScale: 1,
    bodyRadius: 1.26,
    bodyLobe: 0.183,
    bodyThickness: 0.5,
    coreRadius: 0.735,
    coreLobe: 0.168,
    coreThickness: 0.37,
    coreFluidAmp: 0.012,
    coreFluidFreq: 1.0,
    coreFlow: 0.32,
    coreSwirl: 0.16,
    coreEnv: 1.55,
    coreRoughness: 0.07,
    shellEnv: 0.74,
    shellRoughness: 0.48,
    shellClearcoat: 0.34,
    contourOpacity: 0.84,
    contourIntensity: 1.55,
    haloOpacity: 0.13,
    eyeOpen: 0.37,
    eyeSmile: 0,
    eyeWorry: 0,
    eyeVisibility: 1,
    ripple: 0,
    orbit: 0,
    orbitSpeed: 0,
    listen: 0,
    bgGlow: 0.58,
    stars: 0.5,
    bloom: 0.27,
    coreColor: '#d2cec8',
    contourColor: '#efe8dc',
    bgTint: '#33291f',
  }),

  listening: preset({
    baseScale: 1.012,
    bodyRadius: 1.26,
    bodyLobe: 0.19,
    bodyThickness: 0.5,
    coreRadius: 0.765,
    coreLobe: 0.18,
    coreThickness: 0.382,
    coreFluidAmp: 0.028,
    coreFluidFreq: 1.05,
    coreFlow: 0.85,
    coreSwirl: 0.3,
    coreEnv: 1.95,
    coreRoughness: 0.064,
    shellEnv: 0.95,
    shellRoughness: 0.3,
    shellClearcoat: 0.64,
    contourOpacity: 0.96,
    contourIntensity: 1.72,
    haloOpacity: 0.17,
    eyeOpen: 1.0,
    eyeSmile: 0,
    eyeWorry: 0,
    eyeVisibility: 1,
    ripple: 0,
    orbit: 0,
    orbitSpeed: 0,
    listen: 1,
    bgGlow: 0.56,
    stars: 0.55,
    bloom: 0.3,
    coreColor: '#ddd9d4',
    contourColor: '#f3ece1',
    bgTint: '#253649',
  }),

  thinking: preset({
    baseScale: 0.992,
    bodyRadius: 1.26,
    bodyLobe: 0.174,
    bodyThickness: 0.52,
    coreRadius: 0.72,
    coreLobe: 0.165,
    coreThickness: 0.385,
    coreFluidAmp: 0.042,
    coreFluidFreq: 0.95,
    coreFlow: 1.05,
    coreSwirl: 0.52,
    coreEnv: 2.2,
    coreRoughness: 0.05,
    shellEnv: 0.88,
    shellRoughness: 0.42,
    shellClearcoat: 0.42,
    contourOpacity: 0.9,
    contourIntensity: 1.65,
    haloOpacity: 0.18,
    // Eyes dissolve while the model thinks (concept spec v1.6): pure blue chrome, one calm gleam.
    eyeOpen: 0.86,
    eyeSmile: 0,
    eyeWorry: 0,
    eyeVisibility: 0,
    ripple: 0.14,
    orbit: 0.22,
    orbitSpeed: 0.48,
    listen: 0,
    bgGlow: 0.72,
    stars: 0.58,
    bloom: 0.31,
    coreColor: '#8fb6f5',
    contourColor: '#cfe2ff',
    bgTint: '#1f3354',
  }),

  working: preset({
    baseScale: 1.0,
    bodyRadius: 1.26,
    bodyLobe: 0.178,
    bodyThickness: 0.515,
    coreRadius: 0.736,
    coreLobe: 0.17,
    coreThickness: 0.386,
    coreFluidAmp: 0.068,
    coreFluidFreq: 1.08,
    coreFlow: 1.85,
    coreSwirl: 1.25,
    coreEnv: 2.35,
    coreRoughness: 0.045,
    shellEnv: 1.05,
    shellRoughness: 0.26,
    shellClearcoat: 0.7,
    contourOpacity: 0.96,
    contourIntensity: 1.86,
    haloOpacity: 0.26,
    eyeOpen: 0.82,
    eyeSmile: 0,
    eyeWorry: 0,
    eyeVisibility: 1,
    ripple: 0.95,
    orbit: 1.0,
    orbitSpeed: 1.5,
    listen: 0,
    bgGlow: 0.84,
    stars: 0.68,
    bloom: 0.38,
    coreColor: '#e4ded4',
    contourColor: '#efe8de',
    bgTint: '#3d3328',
  }),

  response: preset({
    baseScale: 1.0,
    bodyRadius: 1.26,
    bodyLobe: 0.17,
    bodyThickness: 0.5,
    coreRadius: 0.75,
    coreLobe: 0.158,
    coreThickness: 0.375,
    coreFluidAmp: 0.014,
    coreFluidFreq: 1.0,
    coreFlow: 0.32,
    coreSwirl: 0.18,
    coreEnv: 2.0,
    coreRoughness: 0.05,
    shellEnv: 0.98,
    shellRoughness: 0.29,
    shellClearcoat: 0.66,
    contourOpacity: 0.96,
    contourIntensity: 1.72,
    haloOpacity: 0.22,
    eyeOpen: 1.0,
    eyeSmile: 1.0,
    eyeWorry: 0,
    eyeVisibility: 1,
    ripple: 0,
    orbit: 0,
    orbitSpeed: 0,
    listen: 0,
    bgGlow: 0.74,
    stars: 0.56,
    bloom: 0.3,
    coreColor: '#f1dfc6',
    contourColor: '#fff1d9',
    bgTint: '#4c3a28',
  }),

  error: preset({
    baseScale: 0.985,
    bodyRadius: 1.26,
    bodyLobe: 0.2,
    bodyThickness: 0.485,
    coreRadius: 0.705,
    coreLobe: 0.18,
    coreThickness: 0.36,
    coreFluidAmp: 0.022,
    coreFluidFreq: 1.25,
    coreFlow: 0.5,
    coreSwirl: 0.15,
    coreEnv: 1.22,
    coreRoughness: 0.1,
    shellEnv: 0.68,
    shellRoughness: 0.38,
    shellClearcoat: 0.48,
    contourOpacity: 0.98,
    contourIntensity: 2.08,
    haloOpacity: 0.4,
    eyeOpen: 1.24,
    eyeSmile: 0,
    eyeWorry: 1,
    eyeVisibility: 1,
    ripple: 0,
    orbit: 0,
    orbitSpeed: 0,
    listen: 0,
    bgGlow: 0.55,
    stars: 0.35,
    bloom: 0.33,
    coreColor: '#c2b7a6',
    contourColor: '#ff9a3d',
    bgTint: '#5c2e10',
  }),

  sleep: preset({
    baseScale: 0.955,
    bodyRadius: 1.26,
    bodyLobe: 0.185,
    bodyThickness: 0.49,
    coreRadius: 0.69,
    coreLobe: 0.17,
    coreThickness: 0.35,
    coreFluidAmp: 0.0,
    coreFluidFreq: 1.0,
    coreFlow: 0,
    coreSwirl: 0,
    coreEnv: 0.2,
    coreRoughness: 0.34,
    shellEnv: 0.28,
    shellRoughness: 0.46,
    shellClearcoat: 0.3,
    contourOpacity: 0.15,
    contourIntensity: 1.0,
    haloOpacity: 0.0,
    eyeOpen: 0,
    eyeSmile: 0,
    eyeWorry: 0,
    eyeVisibility: 0,
    ripple: 0,
    orbit: 0,
    orbitSpeed: 0,
    listen: 0,
    bgGlow: 0.08,
    stars: 0,
    bloom: 0.14,
    coreColor: '#454340',
    contourColor: '#cfc8bd',
    bgTint: '#080808',
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
// Small helpers
// ─────────────────────────────────────────────────────────────────────────────

const CORE_Z = 0.385;
const FOV = 30;

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * (1 - Math.exp(-lambda * dt));
}

function makeBackdropMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTint: { value: new THREE.Color('#33291f') },
      uGlow: { value: 0.58 },
      uAspect: { value: 16 / 9 },
      uCenter: { value: new THREE.Vector2(0.5, 0.53) },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uGlow;
      uniform float uAspect;
      uniform vec2 uCenter;
      uniform float uTime;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 345.45));
        p += dot(p, p + 34.345);
        return fract(p.x * p.y);
      }

      void main() {
        vec2 uv = vUv;
        vec3 col = vec3(0.0022, 0.0023, 0.0028);

        // Main aura behind the entity (centre tracks the on-screen stage offset).
        vec2 p = uv - uCenter;
        p.x *= uAspect;
        float d = length(p);
        float aura = exp(-d * d * 7.2);
        // Multipliers stay well below 1: this is a near-black stage, the glow is only a hint.
        col += uTint * aura * uGlow * 0.82;

        // A wider, softer pool of light.
        vec2 p2 = uv - (uCenter + vec2(0.0, 0.05));
        p2.x *= uAspect * 0.78;
        p2.y *= 1.9;
        col += uTint * exp(-dot(p2, p2) * 3.6) * uGlow * 0.26;

        // Faint cool key from the top-left, like light through a studio window.
        vec2 keyPos = (uv - vec2(0.24, 0.94)) * vec2(uAspect, 1.0);
        col += vec3(0.012, 0.013, 0.016) * exp(-dot(keyPos, keyPos) * 3.2);

        // Vignette (stronger on the bottom and corners).
        vec2 q = uv - vec2(0.5, 0.48);
        q.x *= uAspect * 0.7;
        float vig = smoothstep(0.95, 0.22, length(q));
        col *= mix(0.14, 1.0, vig);
        col *= mix(0.78, 1.0, smoothstep(0.0, 0.3, uv.y));

        // Fine dither to prevent banding on the dark gradients.
        float n = hash21(gl_FragCoord.xy + vec2(uTime * 0.0, 0.0));
        col += (n - 0.5) * 0.0032;

        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
  });
}

function makeStarfield(count: number): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const r1 = hash01(i * 3 + 1);
    const r2 = hash01(i * 3 + 2);
    const r3 = hash01(i * 3 + 3);
    // Denser toward the sides, leaving the centre uncluttered around the entity.
    const side = (i % 2 === 0 ? -1 : 1) * (0.55 + r1 * 0.45);
    positions[i * 3] = side * 7.8 * (0.35 + Math.pow(r2, 0.7));
    positions[i * 3 + 1] = (r3 - 0.5) * 9.5;
    positions[i * 3 + 2] = -6.5 + r1 * 5.2;
    sizes[i] = 1.15 + Math.pow(hash01(i * 5 + 7), 2) * 2.5;
    phases[i] = hash01(i * 7 + 11) * TAU;
    speeds[i] = 0.25 + hash01(i * 9 + 13) * 0.9;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uOpacity: { value: 0.5 },
      uColor: { value: new THREE.Color('#efe7da') },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aSpeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vTwinkle;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        vTwinkle = 0.55 + 0.45 * sin(uTime * aSpeed + aPhase);
        gl_PointSize = aSize * uPixelRatio * (11.5 / max(4.0, -mv.z)) * (0.82 + 0.36 * vTwinkle);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vTwinkle;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.06, d);
        a *= a;
        gl_FragColor = vec4(uColor * (0.85 + 0.4 * vTwinkle), a * uOpacity * vTwinkle);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return { points, material };
}

function makeAOTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 14, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.94)');
    g.addColorStop(0.36, 'rgba(0,0,0,0.8)');
    g.addColorStop(0.62, 'rgba(0,0,0,0.36)');
    g.addColorStop(0.84, 'rgba(0,0,0,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scene
// ─────────────────────────────────────────────────────────────────────────────

export interface AkcoSceneOptions {
  initialState?: AgentState;
  reducedMotion?: boolean;
}

export class AkcoScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  // THREE.Clock is deprecated in three 0.188; a monotonic timestamp is all we need.
  private lastFrameAt = 0;

  // Entity
  private readonly character = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly bodySurface = new LobedSurface(164, 84);
  private readonly coreSurface = new LobedSurface(136, 72);
  private readonly bodyMat: THREE.MeshPhysicalMaterial;
  private readonly coreMat: THREE.MeshPhysicalMaterial;
  private readonly outline: OutlineTube;
  private readonly outlineHalo: OutlineTube;
  private readonly waves: WaveField;
  private readonly eyes = new Eyes();
  private readonly ao: THREE.Mesh;

  // Environment / backdrop
  private readonly bgMat: THREE.ShaderMaterial;
  private readonly starsMat: THREE.ShaderMaterial;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimWarm: THREE.PointLight;
  private readonly rimCool: THREE.PointLight;

  // Simulation
  private state: AgentState;
  private stateTime = 0;
  private time = 0;
  private fluidTime = 0;
  private fluidTwist = 0;
  private cur: PresetNumbers;
  private readonly colorCur: { core: THREE.Color; contour: THREE.Color; bgTint: THREE.Color };
  private reducedMotion = false;

  // Pointer & tactile micro-feel
  private readonly pointerTarget = new THREE.Vector2(0, 0);
  private readonly pointer = new THREE.Vector2(0, 0);
  private pointerHoverTarget = 0;
  private hoverLevel = 0;
  private tapAge = 10;
  private listenAngle = 0.36;

  // Follow values (already smoothed)
  private readonly follow = {
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    posX: 0,
    posY: 0,
    coreX: 0,
    coreY: 0,
    coreRotZ: 0,
    gazeX: 0,
    gazeY: -0.15,
  };

  // State impulses
  private wakeActive = false;
  private wakeAge = 0;
  private wakeProgress = 0;
  private responseActive = false;
  private responseAge = 0;
  private errorAge = 10;

  // Blink & micro-saccades
  private blinkClock = 0;
  private blinkT = 0;
  private nextBlink = 2.4;
  private doubleBlinkQueued = false;
  private saccadeClock = 0;
  private nextSaccade = 2.2;
  private saccadeTargetX = 0;
  private saccadeTargetY = 0;
  private saccadeX = 0;
  private saccadeY = 0;

  // Audio level (synthetic demo or pushed by a future voice module)
  private audioExternal = 0;
  private audioExternalAt = -10;
  private audioLevel = 0;

  private readonly resizeObserver: ResizeObserver;
  /** On narrow / tablet layouts the entity is nudged so UI text never sits on top of it. */
  private stageOffsetX = 0;
  private stageOffsetY = 0;

  constructor(container: HTMLElement, options: AkcoSceneOptions = {}) {
    this.container = container;
    this.state = options.initialState ?? 'idle';
    this.reducedMotion = options.reducedMotion ?? false;

    const initial = PRESETS[this.state];
    this.cur = {} as PresetNumbers;
    for (const key of NUMERIC_KEYS) this.cur[key] = initial[key];
    this.colorCur = {
      core: initial.coreColor.clone(),
      contour: initial.contourColor.clone(),
      bgTint: initial.bgTint.clone(),
    };

    // ── Renderer ────────────────────────────────────────────────────────────
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x050506, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.renderer.domElement);

    this.scene.environment = createStudioEnvironment(this.renderer);

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    this.camera.position.set(0, 0, 10.5);
    this.camera.lookAt(0, 0, 0);

    // ── Backdrop + stars ────────────────────────────────────────────────────
    this.bgMat = makeBackdropMaterial();
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(80, 52), this.bgMat);
    backdrop.position.set(0, 0, -9);
    backdrop.frustumCulled = false;
    backdrop.renderOrder = -10;
    this.scene.add(backdrop);

    const stars = makeStarfield(240);
    this.starsMat = stars.material;
    this.scene.add(stars.points);

    // ── Lights ──────────────────────────────────────────────────────────────
    this.scene.add(new THREE.AmbientLight(0x2b2b2e, 0.22));
    this.keyLight = new THREE.DirectionalLight(0xfff1df, 0.72);
    this.keyLight.position.set(3.8, 4.8, 6.0);
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0x9fb6d6, 0.22);
    this.fillLight.position.set(-4.5, -1.2, 3.5);
    this.scene.add(this.fillLight);

    this.rimWarm = new THREE.PointLight(0xe8e0d5, 3.4, 14, 2);
    this.rimWarm.position.set(-2.7, 1.7, 3.2);
    this.scene.add(this.rimWarm);

    this.rimCool = new THREE.PointLight(0x8fa8c8, 1.8, 14, 2);
    this.rimCool.position.set(3.0, -1.4, 2.4);
    this.scene.add(this.rimCool);

    // ── Materials ───────────────────────────────────────────────────────────
    // The presets hold "artistic" env intensities; the scales below keep the
    // shell deep black latex and the core a high-contrast mirror instead of a bulb.
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#09090a'),
      metalness: 0.14,
      roughness: clamp(initial.shellRoughness + 0.1, 0, 1),
      envMapIntensity: initial.shellEnv * 0.5,
      clearcoat: initial.shellClearcoat * 0.6,
      clearcoatRoughness: 0.28,
      sheen: 0.2,
      sheenColor: new THREE.Color('#3a3028'),
      sheenRoughness: 0.65,
    });

    this.coreMat = new THREE.MeshPhysicalMaterial({
      color: initial.coreColor.clone(),
      metalness: 1.0,
      roughness: initial.coreRoughness,
      envMapIntensity: initial.coreEnv * 0.58,
      clearcoat: 0.24,
      clearcoatRoughness: 0.1,
      reflectivity: 1.0,
    });

    // ── Entity ──────────────────────────────────────────────────────────────
    this.character.name = 'akco-character';
    this.scene.add(this.character);

    this.body = new THREE.Mesh(this.bodySurface.geometry, this.bodyMat);
    this.body.frustumCulled = false;
    this.character.add(this.body);

    // Soft contact shadow on the shell behind the chrome core.
    this.ao = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 2.35),
      new THREE.MeshBasicMaterial({
        map: makeAOTexture(),
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.ao.position.set(0, 0, 0.507);
    this.ao.renderOrder = 1;
    this.character.add(this.ao);

    this.core = new THREE.Mesh(this.coreSurface.geometry, this.coreMat);
    this.core.position.set(0, 0, CORE_Z);
    this.core.frustumCulled = false;
    this.core.renderOrder = 2;
    this.character.add(this.core);

    this.outline = new OutlineTube({
      pathSegments: 300,
      tubeSegments: 10,
      tubeRadius: 0.019,
      color: initial.contourColor,
      opacity: initial.contourOpacity,
      intensity: initial.contourIntensity,
      soft: false,
    });
    this.outline.mesh.renderOrder = 5;
    this.character.add(this.outline.mesh);

    this.outlineHalo = new OutlineTube({
      pathSegments: 300,
      tubeSegments: 10,
      tubeRadius: 0.064,
      additive: true,
      soft: true,
      color: initial.contourColor,
      opacity: initial.haloOpacity,
      intensity: initial.contourIntensity,
    });
    this.outlineHalo.mesh.renderOrder = 4;
    this.character.add(this.outlineHalo.mesh);

    this.waves = new WaveField(this.character);

    this.character.add(this.eyes.group);
    this.eyes.group.position.set(0, 0, CORE_Z + initial.coreThickness + 0.055);

    // ── Post-processing ─────────────────────────────────────────────────────
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), initial.bloom, 0.55, 0.86);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // ── Events ──────────────────────────────────────────────────────────────
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    window.addEventListener('pointerup', this.onPointerUp, { passive: true });
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerleave', this.onBlur);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.applyInitialVisuals();

    this.renderer.setAnimationLoop(this.frame);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  get currentState(): AgentState {
    return this.state;
  }

  setReducedMotion(value: boolean): void {
    this.reducedMotion = value;
  }

  /** Call when the FSM moves from `prev` to `next`. */
  setState(prev: AgentState, next: AgentState): void {
    if (prev === next) return;
    this.state = next;
    this.stateTime = 0;
    this.blinkClock = 0;
    this.blinkT = 0;
    this.doubleBlinkQueued = false;
    this.nextBlink = 1.6 + Math.random() * 3.2;

    if (prev === 'sleep' && next !== 'sleep') {
      this.wakeActive = true;
      this.wakeAge = 0;
      this.wakeProgress = 0;
      this.cur.eyeVisibility = 0;
    }
    if (next === 'sleep') {
      this.wakeActive = false;
    }
    if (next === 'response') {
      this.responseActive = true;
      this.responseAge = 0;
    }
    if (next === 'error') {
      this.errorAge = 0;
    }
  }

  /**
   * Real voice activity (0..1) from a future STT/VAD module.
   * If no value arrives for 300 ms the listening state falls back to a
   * synthetic demo envelope so the visuals remain reviewable without a mic.
   */
  pushAudioLevel(level: number): void {
    this.audioExternal = clamp(level);
    this.audioExternalAt = this.time;
  }

  isWebGLAvailable(): boolean {
    return this.renderer.capabilities.isWebGL2;
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private onPointerMove = (e: PointerEvent): void => {
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    const cx = clamp(nx, -1, 1);
    const cy = clamp(ny, -1, 1);
    this.pointerTarget.set(cx, cy);
    this.pointerHoverTarget = Math.hypot(cx, cy) < 0.42 ? 1 : 0;
  };

  private onPointerDown = (e: PointerEvent): void => {
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    if (Math.hypot(nx, ny) < 0.45) {
      this.tapAge = 0;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.pointerTarget.set(0, 0);
      this.pointerHoverTarget = 0;
    }
  };

  private onBlur = (): void => {
    this.pointerTarget.set(0, 0);
    this.pointerHoverTarget = 0;
  };

  // ── Sizing ────────────────────────────────────────────────────────────────

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = w / h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);

    this.camera.aspect = aspect;
    // Fit a generous stage around the entity: 5.2 world units wide, 5.7 tall.
    const visibleHeight = Math.max(5.7, 5.15 / aspect);
    const distance = visibleHeight / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    this.camera.position.set(0, 0, distance);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();

    // Keep the entity clear of the editorial block on smaller screens:
    // portrait → slightly below centre, landscape tablet → slightly right.
    let offX = 0;
    let offY = 0;
    if (w < 1280) {
      if (aspect >= 1.05) offX = Math.min(0.85, 0.55 / aspect + 0.2);
      else offY = -0.62;
    }
    this.stageOffsetX = offX;
    this.stageOffsetY = offY;

    const visibleWidth = visibleHeight * aspect;
    const planeDistance = distance + 9;
    const visibleAtPlane = 2 * planeDistance * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const center = this.bgMat.uniforms.uCenter.value as THREE.Vector2;
    center.set(0.5 + offX / visibleWidth, 0.53 + offY / visibleAtPlane);

    this.bgMat.uniforms.uAspect.value = aspect;
    this.bgMat.uniforms.uCenter.value = center;
    this.starsMat.uniforms.uPixelRatio.value = dpr;
  }

  // ── Initial sync (no transition animation on load) ────────────────────────

  private applyInitialVisuals(): void {
    const p = PRESETS[this.state];
    const motion = this.reducedMotion ? 0.2 : 1;

    this.bodySurface.update({
      radius: p.bodyRadius,
      lobe: p.bodyLobe,
      lobe2: 0.012,
      thickness: p.bodyThickness,
      profile: 0.8,
      zProfile: 0.8,
      phase: 0,
      fluidAmp: 0,
      fluidFreq: 1,
      fluidTime: 0,
      fluidTwist: 0,
    });
    this.coreSurface.update({
      radius: p.coreRadius,
      lobe: p.coreLobe,
      lobe2: 0.008,
      thickness: p.coreThickness,
      profile: 0.82,
      zProfile: 0.82,
      phase: 0,
      fluidAmp: p.coreFluidAmp,
      fluidFreq: p.coreFluidFreq,
      fluidTime: 0,
      fluidTwist: 0,
    });
    this.outline.update(p.bodyRadius, p.bodyLobe, 0, 0.012, 0.04, 1.002);
    this.outlineHalo.update(p.bodyRadius, p.bodyLobe, 0, 0.012, 0.035, 1.006);

    const om = this.outline.material.uniforms;
    om.uOpacity.value = p.contourOpacity;
    om.uIntensity.value = p.contourIntensity;
    (om.uColor.value as THREE.Color).copy(p.contourColor);

    const hm = this.outlineHalo.material.uniforms;
    hm.uOpacity.value = p.haloOpacity;
    hm.uIntensity.value = p.contourIntensity;
    (hm.uColor.value as THREE.Color).copy(p.contourColor);

    this.bloom.strength = p.bloom;
    this.bloom.radius = 0.55;
    this.bloom.threshold = 0.86;
    this.bgMat.uniforms.uTint.value.copy(p.bgTint);
    this.bgMat.uniforms.uGlow.value = p.bgGlow;
    this.starsMat.uniforms.uOpacity.value = p.stars;

    this.character.scale.setScalar(p.baseScale);
    this.character.position.set(this.stageOffsetX, this.stageOffsetY, 0);
    this.character.rotation.set(0, 0, 0);
    this.core.position.set(0, 0, CORE_Z);
    this.core.rotation.set(0, 0, 0);
    this.ao.position.set(0, 0, 0.507);
    this.ao.scale.setScalar(p.coreRadius / 0.735);
    this.eyes.group.position.set(0, 0, CORE_Z + p.coreThickness + 0.055);

    this.pointer.set(0, 0);
    this.follow.gazeX = 0;
    this.follow.gazeY = this.state === 'thinking' || this.state === 'working' ? 0.45 : -0.15;
    this.eyes.update(0.1, {
      open: p.eyeOpen,
      smile: p.eyeSmile,
      worry: p.eyeWorry,
      lookX: 0,
      lookY: this.follow.gazeY,
      visibility: p.eyeVisibility,
    }, true);
    void motion;
  }

  // ── Frame ─────────────────────────────────────────────────────────────────

  private frame = (): void => {
    const nowMs = performance.now();
    const dt = this.lastFrameAt === 0 ? 1 / 60 : Math.min(Math.max((nowMs - this.lastFrameAt) / 1000, 0), 0.05);
    this.lastFrameAt = nowMs;
    this.tick(dt);
    this.composer.render();
  };

  private tick(dt: number): void {
    const target = PRESETS[this.state];
    const motion = this.reducedMotion ? 0.2 : 1;
    const isThink = this.state === 'thinking' || this.state === 'working';
    const isWorking = this.state === 'working';

    this.time += dt;
    this.stateTime += dt;

    // Pointer & tactile smoothing ────────────────────────────────────────────
    const px = damp(this.pointer.x, this.pointerTarget.x, 4.8, dt);
    const py = damp(this.pointer.y, this.pointerTarget.y, 4.8, dt);
    this.pointer.set(px, py);
    const pLen = Math.hypot(px, py);
    this.hoverLevel = damp(this.hoverLevel, this.state === 'sleep' ? 0 : this.pointerHoverTarget, 7.5, dt);
    this.tapAge = Math.min(10, this.tapAge + dt);

    // Audio envelope ─────────────────────────────────────────────────────────
    let audioRaw = 0;
    if (this.state === 'listening') {
      if (this.time - this.audioExternalAt < 0.3) {
        audioRaw = clamp(this.audioExternal);
      } else {
        const t = this.time;
        audioRaw = clamp(
          0.46 +
            0.2 * Math.sin(t * 7.3) +
            0.13 * Math.sin(t * 11.9 + 1.2) +
            0.09 * Math.sin(t * 3.2 + 0.4),
        );
      }
    }
    this.audioLevel = damp(this.audioLevel, audioRaw, 8, dt);
    const audio = this.audioLevel * (this.reducedMotion ? 0.35 : 1);

    // Impulses ───────────────────────────────────────────────────────────────
    if (this.wakeActive) {
      this.wakeAge += dt;
      this.wakeProgress = clamp(this.wakeAge / (this.reducedMotion ? 0.52 : 0.86));
      if (this.wakeProgress >= 1) this.wakeActive = false;
    }
    if (this.responseActive) {
      this.responseAge += dt;
      if (this.responseAge > 1.25) this.responseActive = false;
    }
    this.errorAge += dt;

    const breathFreq = this.state === 'sleep' ? 0.55 : 0.95;
    const breathAmp = this.state === 'sleep' ? 0.006 : 0.012;
    const breath = Math.sin(this.time * breathFreq) * breathAmp * motion;

    const responseRaw = clamp(this.responseAge / 1.15);
    const responseEase = 1 - Math.pow(1 - responseRaw, 3);
    const responseKick = this.responseActive ? Math.pow(1 - responseRaw, 2.2) : 0;
    const errorFade = clamp(1 - this.errorAge / 0.9);
    const errorKick = Math.exp(-this.errorAge * 5.2);

    // Wake-up sweep or single calm gleam along the contour in thinking ───────
    let sweepStrength = 0;
    let sweepHead = 0;
    if (this.wakeActive) {
      const p = this.wakeProgress;
      sweepStrength = smoothstep(clamp(p * 7)) * (1 - smoothstep(clamp((p - 0.72) / 0.28)));
      sweepHead = p * (TAU + 1.05);
    } else if (this.state === 'thinking') {
      sweepStrength = 0.65 * motion;
      sweepHead = (this.time * 1.35) % TAU;
    }

    // Smooth numeric targets (snappier on listening, calmer into sleep) ──────
    const paceMul = this.state === 'listening' ? 1.35 : this.state === 'sleep' ? 0.65 : 1.0;
    for (const key of NUMERIC_KEYS) {
      let lambda = 4.4;
      if (
        key === 'coreRadius' ||
        key === 'coreThickness' ||
        key === 'coreFluidAmp' ||
        key === 'coreLobe'
      ) {
        lambda = 3.8;
      } else if (key === 'bgGlow' || key === 'bgTint' as never) {
        lambda = 2.3;
      } else if (key === 'contourOpacity' || key === 'contourIntensity') {
        lambda = 5.2;
      } else if (key === 'orbit' || key === 'ripple' || key === 'listen' || key === 'stars') {
        lambda = 3.0;
      } else if (key === 'coreEnv' || key === 'coreRoughness') {
        lambda = 3.2;
      } else if (key === 'bloom') {
        lambda = 3.0;
      }
      this.cur[key] = damp(this.cur[key], target[key], lambda * paceMul, dt);
    }

    const wakeGate = this.wakeActive
      ? smoothstep(clamp((this.wakeProgress - 0.5) / 0.34))
      : 1;
    const eyeVisTarget = target.eyeVisibility * wakeGate;
    this.cur.eyeVisibility = damp(
      this.cur.eyeVisibility,
      eyeVisTarget,
      this.wakeActive ? 12 : 7,
      dt,
    );

    const colorK = 1 - Math.exp(-4.6 * dt);
    this.colorCur.core.lerp(target.coreColor, colorK);
    this.colorCur.contour.lerp(target.contourColor, colorK);
    this.colorCur.bgTint.lerp(target.bgTint, 1 - Math.exp(-2.4 * dt));

    const cur = this.cur;

    // State-driven oscillations ──────────────────────────────────────────────
    const thinkWave = isThink ? Math.sin(this.time * (isWorking ? 2.7 : 2.1)) : 0;

    const bodyRadius = cur.bodyRadius + audio * 0.018;
    const bodyLobe =
      cur.bodyLobe +
      audio * 0.014 +
      thinkWave * 0.008 * motion +
      Math.sin(this.time * 0.45) * 0.003 * motion;
    const coreLobe =
      cur.coreLobe +
      audio * 0.013 +
      thinkWave * 0.012 * motion +
      (this.state === 'error' ? Math.sin(this.time * 15) * 0.007 * motion * errorFade : 0);
    const coreRadius = cur.coreRadius * (1 + audio * 0.035) * (1 + responseKick * 0.022);
    const coreThickness = cur.coreThickness * (1 + audio * 0.02);

    const bodyPhase =
      0.022 * Math.sin(this.time * 0.31) * motion + (this.state === 'error' ? 0.03 * errorKick : 0);
    const corePhase =
      bodyPhase +
      (isThink ? 0.06 * Math.sin(this.time * (isWorking ? 1.6 : 1.1)) * motion : 0) +
      audio * 0.02 * Math.sin(this.time * 3.0);

    // Liquid chrome flow ─────────────────────────────────────────────────────
    this.fluidTime += dt * cur.coreFlow * motion;
    this.fluidTwist += dt * cur.coreSwirl * motion;
    const fluidPulse =
      (isThink ? 1 + 0.18 * Math.sin(this.time * 2.2 + 0.5) * motion : 1) + audio * 0.9;
    let coreFluidAmp = cur.coreFluidAmp * fluidPulse;
    if (isThink) coreFluidAmp += Math.max(0, thinkWave) * 0.012 * motion;
    if (this.state === 'sleep') coreFluidAmp = 0;

    // Rebuild the parametric surfaces ────────────────────────────────────────
    this.bodySurface.update({
      radius: bodyRadius,
      lobe: bodyLobe,
      lobe2: 0.012,
      thickness: cur.bodyThickness,
      profile: 0.8,
      zProfile: 0.8,
      phase: bodyPhase,
      fluidAmp: 0,
      fluidFreq: 1,
      fluidTime: 0,
      fluidTwist: 0,
    });
    this.coreSurface.update({
      radius: coreRadius,
      lobe: coreLobe,
      lobe2: 0.008,
      thickness: coreThickness,
      profile: 0.82,
      zProfile: 0.82,
      phase: corePhase,
      fluidAmp: coreFluidAmp,
      fluidFreq: cur.coreFluidFreq,
      fluidTime: this.fluidTime,
      fluidTwist: this.fluidTwist,
    });

    // Contour + halo follow the shell silhouette exactly ─────────────────────
    this.outline.update(bodyRadius, bodyLobe, bodyPhase, 0.012, 0.04, 1.002);
    this.outlineHalo.update(bodyRadius, bodyLobe, bodyPhase, 0.012, 0.035, 1.006);

    const om = this.outline.material.uniforms;
    (om.uColor.value as THREE.Color).copy(this.colorCur.contour);
    om.uOpacity.value = cur.contourOpacity * (1 + responseKick * 0.08);
    om.uIntensity.value =
      cur.contourIntensity +
      audio * 0.15 +
      responseKick * 0.38 +
      errorKick * 0.22 +
      thinkWave * 0.035 * motion;
    om.uSweepHead.value = sweepHead;
    om.uSweepStrength.value = sweepStrength;

    const hm = this.outlineHalo.material.uniforms;
    (hm.uColor.value as THREE.Color).copy(this.colorCur.contour);
    hm.uOpacity.value =
      cur.haloOpacity +
      sweepStrength * 0.22 +
      responseKick * 0.24 +
      audio * 0.08 +
      (this.state === 'error' ? errorKick * 0.1 : 0);
    hm.uIntensity.value = cur.contourIntensity + responseKick * 0.5;
    hm.uSweepHead.value = sweepHead;
    hm.uSweepStrength.value = sweepStrength * 0.8;

    // Materials ──────────────────────────────────────────────────────────────
    this.coreMat.color.copy(this.colorCur.core);
    this.coreMat.envMapIntensity =
      cur.coreEnv * 0.58 * (1 + responseKick * 0.2 + audio * 0.14 + thinkWave * 0.028 * motion);
    this.coreMat.roughness = clamp(cur.coreRoughness - audio * 0.01, 0.03, 0.5);
    this.bodyMat.envMapIntensity = cur.shellEnv * 0.5 * (1 + responseKick * 0.14);
    this.bodyMat.roughness = clamp(cur.shellRoughness + 0.1, 0.05, 0.95);
    this.bodyMat.clearcoat = cur.shellClearcoat * 0.6;

    // Lights, bloom, backdrop ────────────────────────────────────────────────
    this.rimWarm.color.copy(this.colorCur.contour);
    this.rimWarm.intensity =
      3.4 + cur.haloOpacity * 7 + responseKick * 5 + audio * 2 + sweepStrength * 2.2;
    this.rimCool.intensity = 1.8 + cur.orbit * 3 + thinkWave * 0.9 * motion;
    this.keyLight.intensity = 0.72 + responseKick * 0.12;
    this.fillLight.intensity = 0.22 + cur.listen * 0.08;

    this.bloom.strength =
      cur.bloom +
      responseKick * (this.reducedMotion ? 0.05 : 0.16) +
      sweepStrength * 0.06 +
      audio * 0.035 +
      thinkWave * 0.012 * motion;

    this.bgMat.uniforms.uTint.value.copy(this.colorCur.bgTint);
    this.bgMat.uniforms.uGlow.value =
      cur.bgGlow + responseKick * 0.14 + sweepStrength * 0.04 + audio * 0.03 + errorKick * 0.03;
    this.bgMat.uniforms.uTime.value = this.time;

    this.starsMat.uniforms.uTime.value = this.time;
    this.starsMat.uniforms.uOpacity.value = cur.stars * (1 + responseKick * 0.2);

    // Sound direction for listening arcs ─────────────────────────────────────
    let soundTarget = 0.36;
    if (pLen > 0.12) soundTarget = Math.atan2(py, px);
    this.listenAngle = dampAngle(this.listenAngle, soundTarget, 4.2, dt);

    // Waves / orbits / ripples ───────────────────────────────────────────────
    const rippleOpacity = cur.ripple * (this.reducedMotion ? 0.62 : 1);
    const orbitOpacity = cur.orbit * (this.reducedMotion ? 0.64 : 1);
    const orbitSpeed = cur.orbitSpeed * (this.reducedMotion ? 0.22 : 1);
    const listenOpacity =
      cur.listen * (0.38 + 0.62 * audio) * (this.reducedMotion ? 0.62 : 1);
    const haloOpacity = responseKick * (this.reducedMotion ? 0.3 : 0.62);
    const haloScale = 1 + responseEase * 0.56 * (this.reducedMotion ? 0.45 : 1);

    this.waves.update({
      time: this.time,
      dt,
      bodyRadius,
      bodyLobe,
      bodyPhase,
      lobe2: 0.012,
      rippleOpacity,
      orbitOpacity,
      orbitSpeed,
      listenOpacity,
      listenAngle: this.listenAngle,
      haloOpacity,
      haloScale,
      haloPhase: this.time * 0.6 + responseEase * 1.2,
    });

    // Follow / pose targets per state ────────────────────────────────────────
    const tilt = this.reducedMotion ? 0.35 : 1;
    let rotXT = 0;
    let rotYT = 0;
    let rotZT = 0;
    let posXT = 0;
    let posYT = 0;
    let coreXT = 0;
    let coreYT = 0;
    let coreRotZT = 0;
    let gazeXT = 0;
    let gazeYT = 0;

    switch (this.state) {
      case 'idle': {
        rotXT = py * 0.035 * tilt + Math.sin(this.time * 0.5) * 0.008 * motion;
        rotYT = px * 0.055 * tilt + Math.sin(this.time * 0.38) * 0.012 * motion;
        rotZT = Math.sin(this.time * 0.33) * 0.012 * motion;
        posYT = Math.sin(this.time * 0.62) * 0.035 * motion;
        coreYT = Math.sin(this.time * 0.62 + 0.4) * 0.01 * motion;
        gazeXT = px * 0.7;
        gazeYT = py * 0.55 - 0.2;
        break;
      }
      case 'listening': {
        rotXT = py * 0.12 * tilt + 0.01;
        rotYT = px * 0.24 * tilt;
        rotZT = 0.012 + px * 0.045 * tilt;
        posXT = px * 0.14 * tilt;
        posYT = py * 0.055 * tilt + Math.sin(this.time * 0.8) * 0.01 * motion;
        coreXT = px * 0.075 * tilt;
        coreYT = py * 0.045 * tilt + Math.sin(this.time * 1.5) * 0.014 * motion;
        gazeXT = pLen < 0.08 ? -0.18 : px * 0.95;
        gazeYT = pLen < 0.08 ? -0.08 : py * 0.85;
        break;
      }
      case 'thinking': {
        rotXT = py * 0.03 * tilt + Math.sin(this.time * 0.6) * 0.02 * motion;
        rotYT = px * 0.045 * tilt + Math.sin(this.time * 0.45 + 1.0) * 0.04 * motion;
        rotZT = Math.sin(this.time * 0.55) * 0.022 * motion;
        posYT = Math.sin(this.time * 0.9) * 0.025 * motion;
        coreXT = Math.sin(this.time * 0.9) * 0.045 * motion;
        coreYT = Math.cos(this.time * 1.15) * 0.03 * motion;
        coreRotZT = Math.sin(this.time * 0.7) * 0.04 * motion;
        gazeXT = clamp(0.35 + 0.3 * Math.sin(this.time * 0.8) * motion + px * 0.25, -1, 1);
        gazeYT = clamp(0.55 + 0.2 * Math.sin(this.time * 0.63) * motion + py * 0.2, -1, 1);
        break;
      }
      case 'working': {
        rotXT = py * 0.03 * tilt + Math.sin(this.time * 0.9) * 0.012 * motion;
        rotYT = px * 0.05 * tilt + Math.sin(this.time * 0.7 + 0.5) * 0.028 * motion;
        rotZT = Math.sin(this.time * 0.85) * 0.026 * motion;
        posYT = Math.sin(this.time * 1.2) * 0.02 * motion;
        coreXT = Math.sin(this.time * 1.4) * 0.036 * motion;
        coreYT = Math.cos(this.time * 1.2 + 0.5) * 0.026 * motion;
        coreRotZT = Math.sin(this.time * 1.05) * 0.055 * motion;
        gazeXT = clamp(0.2 + 0.35 * Math.sin(this.time * 1.1) * motion + px * 0.3, -1, 1);
        gazeYT = clamp(0.22 + 0.24 * Math.cos(this.time * 0.9) * motion + py * 0.25, -1, 1);
        break;
      }
      case 'response': {
        rotXT = py * 0.025 * tilt + responseKick * 0.012;
        rotYT = px * 0.04 * tilt;
        rotZT = Math.sin(this.time * 0.6) * 0.008 * motion;
        posYT = Math.sin(this.time * 0.7) * 0.018 * motion - responseKick * 0.02;
        coreRotZT = -0.025 * responseKick;
        gazeXT = px * 0.35 + 0.04;
        gazeYT = py * 0.3 + 0.04;
        break;
      }
      case 'error': {
        rotXT = py * 0.03 * tilt - 0.035;
        rotYT = px * 0.05 * tilt;
        rotZT = Math.sin(this.time * 0.5) * 0.006 * motion;
        gazeXT = px * 0.55;
        gazeYT = py * 0.4 - 0.02;
        break;
      }
      case 'sleep': {
        rotZT = Math.sin(this.time * 0.3) * 0.006 * motion;
        posYT = Math.sin(this.time * 0.45) * 0.012 * motion;
        break;
      }
    }

    const follow = this.follow;
    const fk = (lambda: number) => 1 - Math.exp(-lambda * dt);
    follow.rotX = lerp(follow.rotX, rotXT, fk(3.2));
    follow.rotY = lerp(follow.rotY, rotYT, fk(3.2));
    follow.rotZ = lerp(follow.rotZ, rotZT, fk(3.2));
    follow.posX = lerp(follow.posX, posXT, fk(3.6));
    follow.posY = lerp(follow.posY, posYT, fk(3.6));
    follow.coreX = lerp(follow.coreX, coreXT, fk(4.0));
    follow.coreY = lerp(follow.coreY, coreYT, fk(4.0));
    follow.coreRotZ = lerp(follow.coreRotZ, coreRotZT, fk(4.0));
    follow.gazeX = lerp(follow.gazeX, gazeXT, fk(6.0));
    follow.gazeY = lerp(follow.gazeY, gazeYT, fk(6.0));

    // Error shake + jitter (decaying impulse) ────────────────────────────────
    const shake =
      this.state === 'error' ? Math.sin(this.time * 41) * 0.042 * errorKick * errorFade : 0;
    const jitterX =
      this.state === 'error' ? Math.sin(this.time * 53) * 0.012 * errorKick * errorFade : 0;
    const jitterRot =
      this.state === 'error' ? Math.sin(this.time * 37) * 0.04 * errorKick * errorFade : 0;

    // Apply character transform ──────────────────────────────────────────────
    const tapSpring =
      this.tapAge < 0.55
        ? -Math.sin(this.tapAge * 17.5) * Math.exp(-this.tapAge * 7.2) * 0.042 * motion
        : 0;
    const hoverLift = this.hoverLevel * 0.014 * motion;
    const breathScale =
      1 + breath + audio * 0.02 + responseKick * 0.028 + thinkWave * 0.012 * motion + tapSpring + hoverLift;
    const stretchX = 1 + (this.state === 'listening' ? audio * 0.018 : 0) + (this.state === 'error' ? errorKick * 0.012 : 0);
    const stretchY = 1 - (this.state === 'listening' ? audio * 0.008 : 0);
    this.character.scale.set(
      cur.baseScale * breathScale * stretchX,
      cur.baseScale * breathScale * stretchY,
      cur.baseScale * (1 + breath * 0.8 + responseKick * 0.018 + tapSpring * 0.6),
    );
    this.character.position.set(
      follow.posX + shake * 0.55 + this.stageOffsetX,
      follow.posY + this.stageOffsetY,
      0,
    );
    this.character.rotation.set(follow.rotX, follow.rotY, follow.rotZ + shake);

    // Core pose ──────────────────────────────────────────────────────────────
    const coreX = follow.coreX + jitterX;
    const coreY = follow.coreY;
    this.core.position.set(coreX, coreY, CORE_Z);
    this.core.rotation.set(
      follow.rotX * 0.55,
      follow.rotY * 0.55,
      follow.coreRotZ +
        jitterRot +
        (isThink ? Math.sin(this.time * 0.9) * 0.018 * motion : 0),
    );
    this.ao.position.set(coreX, coreY, 0.507);
    this.ao.scale.setScalar((cur.coreRadius / 0.735) * (1 + responseKick * 0.02));
    (this.ao.material as THREE.MeshBasicMaterial).opacity =
      0.92 * (1 - 0.35 * clamp(this.cur.eyeVisibility < 0.5 ? 1 : 0)) * (this.state === 'sleep' ? 0.75 : 1);

    // Eyes (organic double-blink + idle micro-saccades + hover curiosity) ────
    let blink = 0;
    if (this.state !== 'sleep' && cur.eyeSmile < 0.5) {
      this.blinkClock += dt;
      if (this.blinkClock > this.nextBlink) {
        this.blinkClock = 0;
        if (this.doubleBlinkQueued) {
          this.doubleBlinkQueued = false;
          this.nextBlink = 3.0 + Math.random() * 3.8;
        } else if (Math.random() < 0.2) {
          this.doubleBlinkQueued = true;
          this.nextBlink = 0.28;
        } else {
          this.nextBlink = 2.6 + Math.random() * 3.6;
        }
        this.blinkT = 0.0001;
      }
      if (this.blinkT > 0) {
        this.blinkT += dt;
        const p = this.blinkT / 0.2;
        if (p >= 1) {
          this.blinkT = 0;
        } else {
          blink = Math.sin(Math.PI * p) * 0.92;
        }
      }
    }

    if (this.state === 'idle' && pLen < 0.12 && !this.reducedMotion) {
      this.saccadeClock += dt;
      if (this.saccadeClock > this.nextSaccade) {
        this.saccadeClock = 0;
        this.nextSaccade = 1.8 + Math.random() * 2.8;
        this.saccadeTargetX = (Math.random() - 0.5) * 0.26;
        this.saccadeTargetY = (Math.random() - 0.5) * 0.18;
      }
    } else {
      this.saccadeTargetX = 0;
      this.saccadeTargetY = 0;
    }
    this.saccadeX = damp(this.saccadeX, this.saccadeTargetX, 7, dt);
    this.saccadeY = damp(this.saccadeY, this.saccadeTargetY, 7, dt);

    const hoverOpenBoost = this.state === 'idle' ? this.hoverLevel * 0.11 : 0;
    const openWithAudio = clamp(cur.eyeOpen + audio * 0.1 + hoverOpenBoost, 0, 1.35);
    const eyeOpen = Math.max(0, openWithAudio * (1 - blink));
    const finalGazeX = clamp(follow.gazeX + this.saccadeX, -1, 1);
    const finalGazeY = clamp(follow.gazeY + this.saccadeY, -1, 1);
    this.eyes.group.position.set(
      coreX + finalGazeX * 0.03,
      coreY + finalGazeY * 0.022,
      CORE_Z + coreThickness + 0.055,
    );
    this.eyes.update(dt, {
      open: eyeOpen,
      smile: cur.eyeSmile,
      worry: cur.eyeWorry,
      lookX: finalGazeX,
      lookY: finalGazeY,
      visibility: cur.eyeVisibility,
    });
  }
}
