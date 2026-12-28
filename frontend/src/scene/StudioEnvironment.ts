import * as THREE from 'three';

/**
 * Builds a compact HDR-ish studio environment from emissive panels and bakes it
 * with PMREM. The chrome core reflects these softboxes; the black latex shell
 * picks up just enough sheen to separate its lobes from the background.
 */
export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x020203);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const panel = (
    width: number,
    height: number,
    position: [number, number, number],
    color: [number, number, number],
    intensity: number,
    lookAt: [number, number, number] = [0, 0, 0],
  ) => {
    const geo = new THREE.PlaneGeometry(width, height);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(color[0] * intensity, color[1] * intensity, color[2] * intensity),
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...position);
    mesh.lookAt(...lookAt);
    envScene.add(mesh);
    geometries.push(geo);
    materials.push(mat);
  };

  // Key softbox — upper left, warm white.
  // Deliberately kept in the 2–3.5 range: PMREM stores linear HDR values and the
  // chrome core adds its own envMapIntensity on top. Higher values blow out
  // the whole entity to white once bloom runs.
  panel(4.6, 2.6, [-3.5, 3.5, 3.8], [1.0, 0.95, 0.88], 3.0);

  // Tall cool strip on the right: the signature vertical chrome highlight.
  panel(0.8, 7.0, [4.4, 0.4, 1.8], [0.72, 0.84, 1.0], 2.9);

  // Narrow secondary strip for a second, sharper highlight.
  panel(0.3, 4.2, [3.0, 1.4, 3.4], [1.0, 0.97, 0.93], 2.0);

  // Long top light.
  panel(7.0, 0.42, [-0.4, 5.6, 0.6], [1.0, 0.96, 0.9], 2.2);

  // Large, low front fill so the chrome never goes fully black.
  panel(9.0, 5.0, [0.6, 0.2, 7.0], [0.13, 0.15, 0.2], 0.32);

  // Warm left kicker (bone tone).
  panel(0.55, 3.0, [-4.8, -0.3, 1.4], [1.0, 0.78, 0.56], 1.7);

  // Dark card in front-right: gives the chrome deep contrast bands.
  const darkGeo = new THREE.PlaneGeometry(2.6, 5.0);
  const darkMat = new THREE.MeshBasicMaterial({ color: 0x010102, side: THREE.DoubleSide });
  const darkCard = new THREE.Mesh(darkGeo, darkMat);
  darkCard.position.set(1.75, 0.0, 4.7);
  darkCard.lookAt(0, 0, 0);
  envScene.add(darkCard);
  geometries.push(darkGeo);
  materials.push(darkMat);

  // Floor bounce (dim, warm grey).
  panel(5.0, 1.6, [0.2, -4.4, 2.2], [0.55, 0.5, 0.44], 0.25);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.035, 0.1, 100);
  pmrem.dispose();

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());

  return target.texture;
}
