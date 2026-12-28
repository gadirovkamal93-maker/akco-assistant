import * as THREE from 'three';
import { lobeRadius } from './LobedSurface';
import { TAU } from './math';

const VERTEX_SHADER = /* glsl */ `
  attribute float aAngle;
  varying float vAngle;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vAngle = aAngle;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uSweepHead;
  uniform float uSweepStrength;
  uniform float uSweepTrail;
  uniform float uSoft;

  varying float vAngle;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    const float TWO_PI = 6.28318530718;

    // Comet-like highlight chasing along the contour.
    float behind = mod(uSweepHead - vAngle + TWO_PI, TWO_PI);
    float trail = exp(-behind * uSweepTrail) * uSweepStrength;

    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    float body = mix(1.0, 0.55 + 0.45 * pow(facing, 0.6), uSoft);

    vec3 col = uColor * uIntensity * body + vec3(1.0, 0.94, 0.84) * trail * 2.4;
    float alpha = uOpacity * mix(1.0, 0.35 + 0.65 * facing, uSoft);
    alpha = clamp(alpha + trail * 0.8, 0.0, 1.0);

    if (alpha < 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export interface OutlineOptions {
  pathSegments?: number;
  tubeSegments?: number;
  tubeRadius?: number;
  additive?: boolean;
  soft?: boolean;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  intensity?: number;
}

/**
 * A thin tube swept along the polar silhouette. Positions are rebuilt in place
 * whenever the shell morphs, so the contour can never visually detach from it.
 * Also used for ripples / halos with additive blending.
 */
export class OutlineTube {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly geometry: THREE.BufferGeometry;

  private readonly pathSegments: number;
  private readonly tubeSegments: number;
  private readonly tubeRadius: number;
  private readonly positions: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;

  constructor(options: OutlineOptions = {}) {
    this.pathSegments = options.pathSegments ?? 220;
    this.tubeSegments = options.tubeSegments ?? 8;
    this.tubeRadius = options.tubeRadius ?? 0.02;

    const cols = this.pathSegments + 1;
    const rows = this.tubeSegments + 1;
    const count = cols * rows;
    this.positions = new Float32Array(count * 3);
    const angles = new Float32Array(count);

    for (let i = 0; i < cols; i++) {
      const angle = (i / this.pathSegments) * TAU;
      for (let k = 0; k < rows; k++) angles[i * rows + k] = angle;
    }

    const indices = new Uint32Array(this.pathSegments * this.tubeSegments * 6);
    let ptr = 0;
    for (let i = 0; i < this.pathSegments; i++) {
      for (let k = 0; k < this.tubeSegments; k++) {
        const a = i * rows + k;
        const b = a + 1;
        const c = a + rows;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = c;
      }
    }

    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(options.color ?? '#f1ebe0') },
        uOpacity: { value: options.opacity ?? 1 },
        uIntensity: { value: options.intensity ?? 1.7 },
        uSweepHead: { value: 0 },
        uSweepStrength: { value: 0 },
        uSweepTrail: { value: 3.2 },
        uSoft: { value: options.soft ? 1 : 0 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = options.additive ? 2 : 3;
  }

  /**
   * @param radiusScale Multiplier on top of the lobe radius (ripples use > 1).
   * @param waveAmp      Adds a gentle sin wave to the radius (ripples only).
   */
  update(
    radius: number,
    lobe: number,
    phase: number,
    lobe2: number,
    z: number,
    radiusScale = 1,
    waveAmp = 0,
    waveFreq = 8,
    wavePhase = 0,
  ): void {
    const { pathSegments, tubeSegments, tubeRadius, positions } = this;
    const rows = tubeSegments + 1;
    const eps = 0.004;

    const radiusAt = (theta: number): number =>
      lobeRadius(theta, radius, lobe, phase, lobe2) * radiusScale +
      waveAmp * Math.sin(waveFreq * theta + wavePhase);

    for (let i = 0; i <= pathSegments; i++) {
      const theta = (i / pathSegments) * TAU;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const r = radiusAt(theta);
      const cx = r * cosT;
      const cy = r * sinT;

      // Tangent of the planar silhouette curve → outward normal in the XY plane.
      const rp = radiusAt(theta + eps);
      const rm = radiusAt(theta - eps);
      let tx = rp * Math.cos(theta + eps) - rm * Math.cos(theta - eps);
      let ty = rp * Math.sin(theta + eps) - rm * Math.sin(theta - eps);
      const tLen = Math.hypot(tx, ty) || 1;
      tx /= tLen;
      ty /= tLen;
      const nx = ty;
      const ny = -tx;

      for (let k = 0; k < rows; k++) {
        const phi = (k / tubeSegments) * TAU;
        const c = Math.cos(phi) * tubeRadius;
        const s = Math.sin(phi) * tubeRadius;
        const ptr = (i * rows + k) * 3;
        positions[ptr] = cx + nx * c;
        positions[ptr + 1] = cy + ny * c;
        positions[ptr + 2] = z + s;
      }
    }

    this.posAttr.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  setColor(color: THREE.ColorRepresentation): void {
    (this.material.uniforms.uColor.value as THREE.Color).set(color);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }
}
