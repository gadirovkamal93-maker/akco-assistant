import * as THREE from 'three';
import { clamp, smoothstep, TAU } from './math';

export interface EyeParams {
  /** 0 = closed, ~0.38 = relaxed half-lidded, 1 = open, 1.25 = startled. */
  open: number;
  /** 0 = oval eyes, 1 = happy upward arcs. */
  smile: number;
  /** 0..1 raises and tilts the eyes into a worried expression. */
  worry: number;
  /** -1..1 gaze, shared by both eyes. */
  lookX: number;
  lookY: number;
  /** 0..1 opacity of the whole eye layer (used for wake-up blink). */
  visibility: number;
}

const CANVAS_SIZE = 192;
const PLANE_SIZE = 0.56;

interface EyeUnit {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
  side: -1 | 1;
  signature: string;
}

/**
 * Eyes as light inside the liquid core — not painted-on googly eyes.
 * Each eye is a small emissive canvas texture over a soft dark socket, so it
 * reads as a highlight/dimple in the chrome. The shapes morph between
 * half-lidded idle, open listening, focused thinking, startled error and
 * happy response arcs.
 */
export class Eyes {
  readonly group = new THREE.Group();
  private readonly units: EyeUnit[] = [];
  private redrawAccumulator = 0;

  constructor() {
    this.group.name = 'akco-eyes';
    this.units.push(this.createUnit(-1, -0.215));
    this.units.push(this.createUnit(1, 0.215));
  }

  private createUnit(side: -1 | 1, x: number): EyeUnit {
    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_SIZE;
    canvas.height = CANVAS_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available for AKCO eyes');

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    // Push bone-white highlights slightly above 1.0 so they pick up a touch of bloom.
    material.color.setRGB(1.22, 1.16, 1.05);

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE), material);
    mesh.position.set(x, 0.04, 0);
    mesh.renderOrder = 20;

    this.group.add(mesh);
    return { canvas, ctx, texture, material, mesh, side, signature: '' };
  }

  update(dt: number, p: EyeParams, force = false): void {
    // 30 fps is plenty for a 192px morph and halves texture uploads.
    this.redrawAccumulator += dt;
    const shouldRedraw = force || this.redrawAccumulator >= 1 / 30;
    if (!shouldRedraw) return;
    this.redrawAccumulator = 0;

    this.group.visible = p.visibility > 0.004;
    if (!this.group.visible) return;

    const signature = [
      p.open.toFixed(3),
      p.smile.toFixed(3),
      p.worry.toFixed(3),
      p.lookX.toFixed(3),
      p.lookY.toFixed(3),
      p.visibility.toFixed(3),
    ].join('|');

    for (const unit of this.units) {
      unit.material.opacity = p.visibility;
      unit.mesh.rotation.z = unit.side * 0.13 * p.worry;
      if (unit.signature === signature) continue;
      unit.signature = signature;
      this.drawEye(unit, p);
    }
  }

  private drawEye(unit: EyeUnit, p: EyeParams): void {
    const { ctx, side } = unit;
    const S = CANVAS_SIZE;
    ctx.clearRect(0, 0, S, S);

    const alpha = clamp(p.visibility);
    if (alpha <= 0.004) {
      unit.texture.needsUpdate = true;
      return;
    }

    const cx = 96 + p.lookX * 7 + side * p.worry * 3;
    const cy = 93 + p.lookY * 6 - p.worry * 4 - p.smile * 2;
    const open = clamp(p.open, 0, 1.4);
    const smileAmt = smoothstep(clamp((p.smile - 0.12) / 0.74));
    const worry = clamp(p.worry);

    // Soft dark socket: gives the white light something to sit deep inside.
    const socket = ctx.createRadialGradient(cx, cy + 3, 6, cx, cy + 3, 60);
    socket.addColorStop(0, `rgba(0, 0, 0, ${0.78 * alpha})`);
    socket.addColorStop(0.5, `rgba(0, 0, 0, ${0.46 * alpha})`);
    socket.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.translate(cx, cy + 3);
    ctx.scale(1.02, 0.88 + 0.12 * worry);
    ctx.fillStyle = socket;
    ctx.beginPath();
    ctx.arc(0, 0, 60, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.shadowColor = `rgba(255, 243, 220, ${0.92 * alpha})`;
    ctx.shadowBlur = 14;

    const rx = 28 + worry * 5.5;
    const ry = (6 + 27 * open + worry * 7) * (1 - smileAmt);

    if (smileAmt < 0.985 && p.open > 0.02) {
      ctx.globalAlpha = 1 - smileAmt;
      ctx.fillStyle = `rgba(255, 248, 236, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, Math.max(1.4, ry), 0, 0, TAU);
      ctx.fill();
    }

    if (smileAmt > 0.02) {
      // Happy "∩" arc, drawn with a round cap.
      ctx.globalAlpha = smileAmt;
      ctx.strokeStyle = `rgba(255, 248, 236, ${alpha})`;
      ctx.lineWidth = 13.5;
      ctx.lineCap = 'round';
      const baseY = cy + 13;
      const apexY = cy - 11 - 22 * smileAmt;
      ctx.beginPath();
      ctx.moveTo(cx - 28, baseY);
      ctx.quadraticCurveTo(cx, apexY, cx + 28, baseY);
      ctx.stroke();
    }

    ctx.restore();
    unit.texture.needsUpdate = true;
  }
}
