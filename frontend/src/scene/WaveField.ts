import * as THREE from 'three';
import { OutlineTube } from './OutlineTube';
import { TAU } from './math';

export interface WaveUpdate {
  time: number;
  dt: number;
  bodyRadius: number;
  bodyLobe: number;
  bodyPhase: number;
  lobe2: number;
  /** 0..1 overall visibility of the three thinking ripples. */
  rippleOpacity: number;
  /** 0..1 overall visibility of the tilted orbit arcs. */
  orbitOpacity: number;
  /** Radians per second; may be negative for counter-rotation. */
  orbitSpeed: number;
  /** 0..1 visibility of the listening arcs (already includes audio level). */
  listenOpacity: number;
  /** Direction of the sound source, radians. 0 = right, PI = left. */
  listenAngle: number;
  /** 0..1 visibility of the expanding response halo. */
  haloOpacity: number;
  haloScale: number;
  haloPhase: number;
}

interface OrbitRing {
  pivot: THREE.Group;
  spin: THREE.Group;
  arcMat: THREE.MeshBasicMaterial;
  beadMat: THREE.MeshBasicMaterial;
  tiltX: number;
  tiltY: number;
  tiltZ: number;
  speed: number;
  weight: number;
  phase: number;
}

interface ListenArc {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseScale: number;
}

/**
 * Everything that orbits or ripples around AKCO:
 *  • three contour-following ripples (Thinking / Working),
 *  • three tilted orbit arcs with light beads (Thinking / Working),
 *  • three directional soft arcs when Listening,
 *  • one expanding halo on Response.
 * All of it lives in the character's local space, so it tilts and scales
 * together with the body.
 */
export class WaveField {
  private readonly root = new THREE.Group();
  private readonly ripples: OutlineTube[] = [];
  private readonly halo: OutlineTube;
  private readonly orbitsRoot = new THREE.Group();
  private readonly orbits: OrbitRing[] = [];
  private readonly listenRoot = new THREE.Group();
  private readonly listenArcs: ListenArc[] = [];
  private orbitAngle = 0;

  constructor(parent: THREE.Object3D) {
    this.root.name = 'akco-waves';
    parent.add(this.root);

    // ── Contour-following ripples ────────────────────────────────────────────
    for (let k = 0; k < 3; k++) {
      const tube = new OutlineTube({
        pathSegments: 200,
        tubeSegments: 6,
        tubeRadius: 0.0065,
        additive: true,
        soft: true,
        color: '#c4d2e5',
        intensity: 1.25,
        opacity: 0,
      });
      tube.mesh.renderOrder = 1;
      this.ripples.push(tube);
      this.root.add(tube.mesh);
    }

    // ── Response halo ────────────────────────────────────────────────────────
    this.halo = new OutlineTube({
      pathSegments: 200,
      tubeSegments: 6,
      tubeRadius: 0.009,
      additive: true,
      soft: true,
      color: '#ffd9a6',
      intensity: 1.3,
      opacity: 0,
    });
    this.halo.mesh.renderOrder = 1;
    this.root.add(this.halo.mesh);

    // ── Tilted orbit arcs with beads ─────────────────────────────────────────
    this.orbitsRoot.name = 'akco-orbits';
    this.root.add(this.orbitsRoot);

    const orbitConfigs = [
      { r: 1.58, arc: TAU * 0.76, tiltX: 1.12, tiltY: 0.18, tiltZ: 0.25, speed: 0.36, weight: 0.95, phase: 0.0, color: [0.66, 0.76, 0.9] },
      { r: 1.8, arc: TAU * 0.46, tiltX: -1.03, tiltY: 0.52, tiltZ: -0.45, speed: -0.27, weight: 0.78, phase: 1.7, color: [0.78, 0.82, 0.9] },
      { r: 1.99, arc: TAU * 0.3, tiltX: 0.68, tiltY: -0.92, tiltZ: 1.05, speed: 0.52, weight: 0.6, phase: 3.4, color: [0.6, 0.69, 0.84] },
    ];

    for (const cfg of orbitConfigs) {
      const pivot = new THREE.Group();
      pivot.rotation.set(cfg.tiltX, cfg.tiltY, cfg.tiltZ);
      const spin = new THREE.Group();
      pivot.add(spin);
      this.orbitsRoot.add(pivot);

      const arcGeo = new THREE.TorusGeometry(cfg.r, 0.0075, 6, 150, cfg.arc);
      const arcMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(cfg.color[0], cfg.color[1], cfg.color[2]),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const arc = new THREE.Mesh(arcGeo, arcMat);
      spin.add(arc);

      const beadGeo = new THREE.SphereGeometry(0.03, 16, 12);
      const beadMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(cfg.color[0] * 2.4, cfg.color[1] * 2.4, cfg.color[2] * 2.5),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const bead = new THREE.Mesh(beadGeo, beadMat);
      bead.position.set(Math.cos(cfg.arc) * cfg.r, Math.sin(cfg.arc) * cfg.r, 0);
      spin.add(bead);

      // A tiny start-cap makes the arc feel drawn rather than clipped.
      const capGeo = new THREE.SphereGeometry(0.018, 12, 10);
      const cap = new THREE.Mesh(capGeo, beadMat);
      cap.position.set(cfg.r, 0, 0);
      spin.add(cap);

      this.orbits.push({
        pivot,
        spin,
        arcMat,
        beadMat,
        tiltX: cfg.tiltX,
        tiltY: cfg.tiltY,
        tiltZ: cfg.tiltZ,
        speed: cfg.speed,
        weight: cfg.weight,
        phase: cfg.phase,
      });
    }
    this.orbitsRoot.visible = false;

    // ── Listening arcs ───────────────────────────────────────────────────────
    this.listenRoot.name = 'akco-listening';
    this.root.add(this.listenRoot);
    for (let k = 0; k < 3; k++) {
      const radius = 1.52 + k * 0.21;
      const span = 1.22 - k * 0.08;
      const geo = new THREE.TorusGeometry(radius, 0.007, 6, 64, span);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(0.76, 0.86, 1.0),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.z = -span / 2; // centre the arc on angle 0
      mesh.position.z = -0.16 - k * 0.03;
      mesh.visible = false;
      this.listenRoot.add(mesh);
      this.listenArcs.push({ mesh, mat, baseScale: 1 });
    }
  }

  update(p: WaveUpdate): void {
    const { time, dt } = p;

    // Ripples ───────────────────────────────────────────────────────────────
    const showRipples = p.rippleOpacity > 0.015;
    for (let k = 0; k < 3; k++) {
      const tube = this.ripples[k];
      tube.setVisible(showRipples);
      if (!showRipples) continue;

      const pulse = Math.sin(time * 1.55 - k * 0.95);
      const scale = 1.07 + k * 0.095 + pulse * 0.014;
      tube.update(
        p.bodyRadius,
        p.bodyLobe,
        p.bodyPhase + k * 0.018,
        p.lobe2,
        -0.18 - k * 0.045,
        scale,
        0.016 + k * 0.004,
        8,
        time * 0.65 + k * 0.9,
      );
      const fade = 0.56 + 0.44 * (0.5 + 0.5 * Math.sin(time * 1.55 - k * 0.95 + 0.7));
      tube.material.uniforms.uOpacity.value = p.rippleOpacity * fade * (1 - k * 0.16);
    }

    // Response halo ─────────────────────────────────────────────────────────
    const showHalo = p.haloOpacity > 0.015;
    this.halo.setVisible(showHalo);
    if (showHalo) {
      this.halo.update(
        p.bodyRadius,
        p.bodyLobe,
        p.bodyPhase,
        p.lobe2,
        -0.12,
        p.haloScale,
        0.01,
        8,
        p.haloPhase,
      );
      this.halo.material.uniforms.uOpacity.value = p.haloOpacity;
    }

    // Orbits ────────────────────────────────────────────────────────────────
    const showOrbits = p.orbitOpacity > 0.02;
    this.orbitsRoot.visible = showOrbits;
    if (showOrbits) {
      this.orbitAngle += p.orbitSpeed * dt;
      for (let i = 0; i < this.orbits.length; i++) {
        const ring = this.orbits[i];
        ring.spin.rotation.z = this.orbitAngle * ring.speed + ring.phase;
        ring.pivot.rotation.x = ring.tiltX + Math.sin(time * 0.24 + ring.phase) * 0.05;
        ring.pivot.rotation.y = ring.tiltY + Math.cos(time * 0.2 + ring.phase) * 0.07;
        const op = p.orbitOpacity * ring.weight;
        ring.arcMat.opacity = op;
        ring.beadMat.opacity = Math.min(1, op * 1.5);
      }
    }

    // Listening arcs ────────────────────────────────────────────────────────
    const showListen = p.listenOpacity > 0.015;
    this.listenRoot.visible = showListen;
    if (showListen) {
      this.listenRoot.rotation.z = p.listenAngle;
      for (let k = 0; k < this.listenArcs.length; k++) {
        const arc = this.listenArcs[k];
        arc.mesh.visible = true;
        const wave = Math.pow(Math.max(0, Math.sin(time * 2.5 - k * 1.18)), 2);
        const pulse = 0.16 + 0.84 * wave;
        arc.mat.opacity = Math.min(1, p.listenOpacity * pulse * (1 - k * 0.12));
        const s = 0.972 + 0.038 * wave + k * 0.0;
        arc.mesh.scale.set(s, s, 1);
      }
    } else {
      for (const arc of this.listenArcs) arc.mesh.visible = false;
    }
  }
}
