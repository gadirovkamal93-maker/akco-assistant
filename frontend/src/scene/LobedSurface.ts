import * as THREE from 'three';

export interface LobeSurfaceParams {
  /** Base silhouette radius (outer lobe). */
  radius: number;
  /** Four-lobe amplitude, ~0.16..0.22. */
  lobe: number;
  /** Second harmonic that broadens lobes and softens valleys. */
  lobe2: number;
  /** Half-thickness along Z. */
  thickness: number;
  /** 1 = ellipsoid, <1 = pillow / cushion profile. */
  profile: number;
  zProfile: number;
  /** Rotates the four-lobe pattern around Z. */
  phase: number;
  /** Liquid chrome flow. */
  fluidAmp: number;
  fluidFreq: number;
  fluidTime: number;
  fluidTwist: number;
}

/**
 * Radius of the four-lobe silhouette at a given polar angle.
 * Shared by the shell and the OutlineTube so the bone-white contour
 * always hugs the outer shell while it morphs.
 */
export function lobeRadius(
  theta: number,
  radius: number,
  lobe: number,
  phase: number,
  lobe2: number,
): number {
  const a = theta - phase;
  return radius * (1 + lobe * Math.cos(4 * a) + lobe2 * Math.cos(8 * a));
}

/**
 * A closed parametric "liquid pillow" surface.
 *
 * It starts from a UV-sphere-like grid mapped to a four-lobed cushion
 * (x = R(θ)·cosθ·cosφ^p, y = R(θ)·sinθ·cosφ^p, z = T·sign(sinφ)·|sinφ|^p)
 * and optionally displaces the front face with a flowing, domain-warped
 * field. Normals are recomputed every frame so reflections in the chrome
 * material actually refract across the moving ripples.
 */
export class LobedSurface {
  readonly geometry = new THREE.BufferGeometry();
  private readonly segU: number;
  private readonly segV: number;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly normAttr: THREE.BufferAttribute;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;

  // Per-column and per-row caches.
  private readonly cosT: Float32Array;
  private readonly sinT: Float32Array;
  private readonly cosP: Float32Array;
  private readonly sinP: Float32Array;

  constructor(segU = 144, segV = 76) {
    this.segU = segU;
    this.segV = segV;
    const cols = segU + 1;
    const rows = segV + 1;
    const count = cols * rows;

    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.cosT = new Float32Array(cols);
    this.sinT = new Float32Array(cols);
    this.cosP = new Float32Array(rows);
    this.sinP = new Float32Array(rows);

    for (let i = 0; i <= segU; i++) {
      const theta = (i / segU) * Math.PI * 2;
      this.cosT[i] = Math.cos(theta);
      this.sinT[i] = Math.sin(theta);
    }
    for (let j = 0; j <= segV; j++) {
      const phi = -Math.PI / 2 + (j / segV) * Math.PI;
      this.sinP[j] = Math.sin(phi);
      this.cosP[j] = Math.max(0, Math.cos(phi));
    }

    // Index buffer (two triangles per grid cell, outward winding).
    const indices = new Uint32Array(segU * segV * 6);
    let ptr = 0;
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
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
    this.normAttr = new THREE.BufferAttribute(this.normals, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.normAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('normal', this.normAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  update(p: LobeSurfaceParams): void {
    const { segU, segV, positions, normals, cosT, sinT, cosP, sinP } = this;
    const cols = segU + 1;
    const invProfileZ = p.zProfile;

    let ptr = 0;
    for (let j = 0; j <= segV; j++) {
      const cp = cosP[j];
      const sp = sinP[j];
      const rr = cp > 1e-6 ? Math.pow(cp, p.profile) : 0;
      const zNorm = sp === 0 ? 0 : Math.sign(sp) * Math.pow(Math.abs(sp), invProfileZ);
      const zBaseRow = p.thickness * zNorm;

      for (let i = 0; i <= segU; i++, ptr += 3) {
        const rTheta = lobeRadius(
          Math.atan2(sinT[i], cosT[i]),
          p.radius,
          p.lobe,
          p.phase,
          p.lobe2,
        );
        const x0 = rTheta * cosT[i] * rr;
        const y0 = rTheta * sinT[i] * rr;
        let z = zBaseRow;

        if (p.fluidAmp > 0.00001 && sp > 0.02) {
          // Front-face mask: no displacement at the rim or on the back.
          const front = Math.min(1, Math.max(0, (sp - 0.02) / 0.58));
          const frontEase = front * front * (3 - 2 * front);
          const rimFade = 1 - Math.min(1, Math.max(0, (rr - 0.68) / 0.32));
          const cs = Math.cos(p.fluidTwist);
          const sn = Math.sin(p.fluidTwist);
          const fx = (x0 * cs - y0 * sn) * p.fluidFreq;
          const fy = (x0 * sn + y0 * cs) * p.fluidFreq;
          const t = p.fluidTime;

          // Domain-warped flow creates swirls instead of a regular grid of bumps.
          const wx = fx + 0.34 * Math.sin(fy * 2.0 + t * 0.9);
          const wy = fy + 0.34 * Math.cos(fx * 2.2 - t * 0.8);
          const ripple =
            Math.sin(wx * 3.6 + t * 1.3) * Math.cos(wy * 3.2 - t * 1.05) +
            0.55 * Math.sin((wx + wy) * 4.4 + t * 1.7) +
            0.3 * Math.cos((wx - wy * 1.15) * 6.5 - t * 1.4);

          z += p.fluidAmp * frontEase * (0.42 + 0.58 * rimFade) * ripple * 0.62;
        }

        positions[ptr] = x0;
        positions[ptr + 1] = y0;
        positions[ptr + 2] = z;
      }
    }

    this.posAttr.needsUpdate = true;
    this.geometry.computeVertexNormals();

    // Weld normals across the UV seam so lighting has no visible hairline.
    for (let j = 0; j <= segV; j++) {
      const a = j * cols * 3;
      const b = (j * cols + segU) * 3;
      const nx = normals[a] + normals[b];
      const ny = normals[a + 1] + normals[b + 1];
      const nz = normals[a + 2] + normals[b + 2];
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[a] = normals[b] = nx / len;
      normals[a + 1] = normals[b + 1] = ny / len;
      normals[a + 2] = normals[b + 2] = nz / len;
    }

    // Force clean pole normals (pole rows are collapsed points).
    for (let i = 0; i <= segU; i++) {
      const south = i * 3;
      normals[south] = 0;
      normals[south + 1] = 0;
      normals[south + 2] = -1;
      const north = (segV * cols + i) * 3;
      normals[north] = 0;
      normals[north + 1] = 0;
      normals[north + 2] = 1;
    }

    this.normAttr.needsUpdate = true;
    // Bounding sphere is stable enough for our fixed radii; avoid recomputing it per frame.
  }
}
