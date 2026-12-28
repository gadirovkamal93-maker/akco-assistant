export const TAU = Math.PI * 2;

export const clamp = (value: number, min = 0, max = 1): number =>
  Math.min(max, Math.max(min, value));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Hermite smoothstep for an already normalised t. */
export const smoothstep = (t: number): number => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

/** Frame-rate independent exponential smoothing. */
export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));

export const dampVec3 = (
  current: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  lambda: number,
  dt: number,
): void => {
  const k = 1 - Math.exp(-lambda * dt);
  current.x = lerp(current.x, target.x, k);
  current.y = lerp(current.y, target.y, k);
  current.z = lerp(current.z, target.z, k);
};

/** Smooth pseudo-random 0..1 from an integer, deterministic across runs. */
export const hash01 = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
