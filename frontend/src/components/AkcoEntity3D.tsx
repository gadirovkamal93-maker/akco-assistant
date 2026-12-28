import React, { useEffect, useRef } from "react";
import * as THREE from "three";

export type EntityState =
  | "idle"
  | "listening"
  | "thinking"
  | "working"
  | "deep_sleep"
  | "response"
  | "error";

export type PersonalityMode = "calm_mentor" | "concise_partner" | "lively_friend";

interface AkcoEntity3DProps {
  state: EntityState;
  personality: PersonalityMode;
  wakeTrigger: number;
}

const PERSONALITY_MOTION: Record<PersonalityMode, { eyeSpeed: number; blinkEvery: number }> = {
  calm_mentor: { eyeSpeed: 0.06, blinkEvery: 4.5 },
  concise_partner: { eyeSpeed: 0.12, blinkEvery: 3.6 },
  lively_friend: { eyeSpeed: 0.18, blinkEvery: 2.3 },
};

function createStarShape(radius: number, pinch = 0.44, points = 160): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i <= points; i++) {
    const a = (i / points) * Math.PI * 2;
    const cos4 = Math.pow(Math.abs(Math.cos(a)), 1.65);
    const sin4 = Math.pow(Math.abs(Math.sin(a)), 1.65);
    const r = radius / Math.pow(cos4 + sin4, pinch);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  return shape;
}

function createStudioEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090b10);

  const panelMat1 = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const panelMat2 = new THREE.MeshBasicMaterial({ color: 0x9ec0ff });
  const panelMat3 = new THREE.MeshBasicMaterial({ color: 0xffe6cc });

  const topLight = new THREE.Mesh(new THREE.PlaneGeometry(10, 4), panelMat1);
  topLight.position.set(0, 6, 3);
  topLight.lookAt(0, 0, 0);
  envScene.add(topLight);

  const leftRim = new THREE.Mesh(new THREE.PlaneGeometry(4, 10), panelMat2);
  leftRim.position.set(-7, 1, 2);
  leftRim.lookAt(0, 0, 0);
  envScene.add(leftRim);

  const rightRim = new THREE.Mesh(new THREE.PlaneGeometry(4, 8), panelMat3);
  rightRim.position.set(7, -1, 3);
  rightRim.lookAt(0, 0, 0);
  envScene.add(rightRim);

  const renderTarget = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return renderTarget.texture;
}

export const AkcoEntity3D: React.FC<AkcoEntity3DProps> = ({ state, personality, wakeTrigger }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<EntityState>(state);
  const personalityRef = useRef<PersonalityMode>(personality);
  const sweepRef = useRef<number>(-1);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    personalityRef.current = personality;
  }, [personality]);

  useEffect(() => {
    if (wakeTrigger > 0) {
      sweepRef.current = 0;
    }
  }, [wakeTrigger]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 380;
    const height = container.clientHeight || 340;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    const envMap = createStudioEnvMap(renderer);
    scene.environment = envMap;

    // Studio Lights
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(3, 4, 5);
    scene.add(keyLight);

    const coolFill = new THREE.PointLight(0x5b8cff, 1.5, 15);
    coolFill.position.set(-4, -2, 3);
    scene.add(coolFill);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // 1. Matte Black Latex 4-Petal Body
    const bodyShape = createStarShape(1.45, 0.44);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.22,
      bevelSize: 0.18,
      bevelSegments: 16,
      curveSegments: 64,
    });
    bodyGeo.center();

    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0x101216,
      roughness: 0.62,
      metalness: 0.08,
      clearcoat: 0.28,
      clearcoatRoughness: 0.45,
      envMapIntensity: 0.9,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    rootGroup.add(bodyMesh);

    // 2. Bone-White / Amber Contour Rim
    const rimPoints = bodyShape.getPoints(160).map((p) => new THREE.Vector3(p.x * 1.07, p.y * 1.07, 0.18));
    const rimCurve = new THREE.CatmullRomCurve3(rimPoints, true);
    const rimGeo = new THREE.TubeGeometry(rimCurve, 180, 0.022, 12, true);
    const rimMat = new THREE.MeshBasicMaterial({ color: 0xeae6df, transparent: true, opacity: 0.9 });
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rootGroup.add(rimMesh);

    // Wake-up Sweep Gleam Orb
    const gleamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
    const gleamMesh = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 16), gleamMat);
    rootGroup.add(gleamMesh);

    // 3. Liquid Chrome Core (High-res Sphere deformed by organic waves)
    const coreGeo = new THREE.IcosahedronGeometry(0.76, 5);
    const basePositions = Float32Array.from(coreGeo.attributes.position.array);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0xd0d6e0,
      metalness: 1.0,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.3,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.z = 0.22;
    coreMesh.scale.set(1, 1, 0.58);
    rootGroup.add(coreMesh);

    // 4. Embedded Light-Structure Eyes
    const eyesGroup = new THREE.Group();
    eyesGroup.position.z = 0.68;
    rootGroup.add(eyesGroup);

    const eyeGeo = new THREE.CapsuleGeometry(0.048, 0.075, 8, 16);
    const leftEyeMat = new THREE.MeshBasicMaterial({ color: 0xf9f7f2, transparent: true, opacity: 0.95 });
    const rightEyeMat = new THREE.MeshBasicMaterial({ color: 0xf9f7f2, transparent: true, opacity: 0.95 });
    const leftEye = new THREE.Mesh(eyeGeo, leftEyeMat);
    const rightEye = new THREE.Mesh(eyeGeo, rightEyeMat);
    leftEye.position.set(-0.22, 0.02, 0);
    rightEye.position.set(0.22, 0.02, 0);
    eyesGroup.add(leftEye, rightEye);

    // 5. Orbital Lines (for Listening / Thinking / Working)
    const orbitGroup = new THREE.Group();
    rootGroup.add(orbitGroup);
    const orbitMat = new THREE.MeshBasicMaterial({ color: 0xeae6df, transparent: true, opacity: 0 });
    const orbitRing = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.008, 8, 120), orbitMat);
    orbitGroup.add(orbitRing);

    // Pointer tracking
    let targetLookX = 0;
    let targetLookY = 0;
    let lookX = 0;
    let lookY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      targetLookX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      targetLookY = -((e.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove);

    let rafId = 0;
    const clock = new THREE.Clock();
    let blinkTimer = 0;
    let isBlinking = false;

    const boneWhite = new THREE.Color(0xeae6df);
    const amberError = new THREE.Color(0xff7a1a);
    const sleepDim = new THREE.Color(0x4b505c);
    const blueCore = new THREE.Color(0x4b7bec);
    const chromeSilver = new THREE.Color(0xd0d6e0);
    const brightResponse = new THREE.Color(0xffffff);

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();
      const st = stateRef.current;
      const motion = PERSONALITY_MOTION[personalityRef.current];

      // Smooth pointer look
      lookX += (targetLookX * 0.14 - lookX) * motion.eyeSpeed;
      lookY += (targetLookY * 0.1 - lookY) * motion.eyeSpeed;

      // Blink timer
      blinkTimer += dt;
      if (blinkTimer > motion.blinkEvery) {
        isBlinking = true;
        if (blinkTimer > motion.blinkEvery + 0.13) {
          isBlinking = false;
          blinkTimer = 0;
        }
      }

      // Morph liquid chrome vertices smoothly
      const posAttr = coreGeo.attributes.position;
      const waveAmp = st === "thinking" ? 0.042 : st === "working" ? 0.055 : st === "listening" ? 0.032 : 0.014;
      const waveSpeed = st === "working" ? 3.2 : st === "thinking" ? 1.8 : 1.1;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const n =
          Math.sin(bx * 3.5 + t * waveSpeed) *
          Math.cos(by * 3.5 - t * waveSpeed * 0.8) *
          waveAmp;
        const scale = 1 + n;
        posAttr.setXYZ(i, bx * scale, by * scale, bz * scale);
      }
      posAttr.needsUpdate = true;
      coreGeo.computeVertexNormals();

      // State-driven colors & transforms
      const targetRimColor =
        st === "error" ? amberError : st === "deep_sleep" ? sleepDim : boneWhite;
      rimMat.color.lerp(targetRimColor, 0.12);

      const targetCoreColor =
        st === "thinking" ? blueCore : st === "response" ? brightResponse : chromeSilver;
      coreMat.color.lerp(targetCoreColor, 0.1);
      coreMat.emissive.lerp(st === "thinking" ? blueCore : new THREE.Color(0x000000), 0.1);
      coreMat.emissiveIntensity += ((st === "thinking" ? 0.45 : 0.0) - coreMat.emissiveIntensity) * 0.1;

      // Body tilt
      const targetRotY = st === "listening" ? -0.18 + lookX * 0.4 : lookX * 0.45;
      const targetRotX = st === "listening" ? 0.08 - lookY * 0.3 : -lookY * 0.35;
      rootGroup.rotation.y += (targetRotY - rootGroup.rotation.y) * 0.08;
      rootGroup.rotation.x += (targetRotX - rootGroup.rotation.x) * 0.08;
      rootGroup.position.y = Math.sin(t * 1.4) * (st === "deep_sleep" ? 0.02 : 0.06);

      // Eyes visibility & shape (hidden in thinking & deep_sleep!)
      const hideEyes = st === "thinking" || st === "deep_sleep";
      const targetEyeOpacity = hideEyes ? 0 : 0.95;
      leftEyeMat.opacity += (targetEyeOpacity - leftEyeMat.opacity) * 0.18;
      rightEyeMat.opacity += (targetEyeOpacity - rightEyeMat.opacity) * 0.18;

      eyesGroup.position.x = lookX * 0.45;
      eyesGroup.position.y = lookY * 0.35;

      const eyeScaleY = isBlinking || st === "idle" ? 0.22 : st === "response" ? 1.15 : 0.95;
      leftEye.scale.y += (eyeScaleY - leftEye.scale.y) * 0.25;
      rightEye.scale.y += ((st === "error" ? 0.45 : eyeScaleY) - rightEye.scale.y) * 0.25;
      leftEye.rotation.z += ((st === "error" ? 0.28 : 0) - leftEye.rotation.z) * 0.2;

      // Orbital ring & Wake-Up Sweep
      const showOrbit = st === "thinking" || st === "working" || st === "listening";
      orbitMat.opacity += ((showOrbit ? 0.28 : 0) - orbitMat.opacity) * 0.1;
      orbitMat.color.lerp(st === "thinking" ? blueCore : boneWhite, 0.1);
      orbitGroup.rotation.z += dt * (st === "working" ? 1.1 : 0.45);
      orbitGroup.rotation.x = Math.sin(t * 0.6) * 0.25;

      if (sweepRef.current >= 0) {
        sweepRef.current += dt * 1.15;
        const p = rimCurve.getPointAt(Math.min(sweepRef.current, 1));
        gleamMesh.position.copy(p);
        gleamMat.opacity = 1;
        if (sweepRef.current >= 1) {
          sweepRef.current = -1;
          gleamMat.opacity = 0;
        }
      } else if (st === "thinking" || st === "working") {
        const p = rimCurve.getPointAt((t * 0.35) % 1);
        gleamMesh.position.copy(p);
        gleamMat.opacity = 0.85;
      } else {
        gleamMat.opacity += (0 - gleamMat.opacity) * 0.15;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      renderer.dispose();
      envMap.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={mountRef} className="w-full h-[340px] flex items-center justify-center" />;
};
