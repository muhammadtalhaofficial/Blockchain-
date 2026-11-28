import React, { useRef, useMemo } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Float, Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';

/**
 * Faithful to the Vaultline reference:
 *  • A PERSISTENT slender obsidian LENS (marquise) is the core object — it never
 *    changes shape. It rotates slowly and drifts with scroll.
 *  • A translucent glass CUBE with bright wireframe edges FORMS AROUND the lens
 *    across a mid-scroll window (the lens stays visible inside it), then recedes.
 *  • Glowing wireframe canopy above, animated particle-wave floor below, starfield.
 */

// Slim, sharply-pointed marquise lens (surface of revolution around Y).
function useLensGeometry() {
  return useMemo(() => {
    const geo = new THREE.SphereGeometry(1, 96, 128);
    const pos = geo.attributes.position;
    const H = 1.55;   // vertical half-height (tall)
    const Rmax = 0.62; // belly radius (slim)
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const a = THREE.MathUtils.clamp(v.y, -1, 1); // cos(polar)
      const profile = Math.pow(Math.cos((Math.PI / 2) * a), 0.8); // 0 at poles → sharp tips
      const rho = Rmax * profile;
      const h = Math.hypot(v.x, v.z) || 1e-5;
      pos.setXYZ(i, (v.x / h) * rho, a * H, (v.z / h) * rho);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);
}

function ObsidianLens({ lensRef }) {
  const geo = useLensGeometry();
  return (
    <mesh ref={lensRef} geometry={geo}>
      <meshPhysicalMaterial
        color="#0a0a0c"
        metalness={0.2}
        roughness={0.14}
        clearcoat={1}
        clearcoatRoughness={0.16}
        envMapIntensity={1.9}
        transmission={0.16}
        ior={1.5}
        thickness={2}
        transparent
        attenuationColor="#ffffff"
        attenuationDistance={3}
      />
    </mesh>
  );
}

// Translucent glass CUBE + bright wireframe edges that forms around the lens.
const CUBE = 3.8;
function GlassCube({ cubeRef }) {
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(CUBE, CUBE, CUBE)), []);
  return (
    <group ref={cubeRef} scale={0.001}>
      <mesh>
        <boxGeometry args={[CUBE, CUBE, CUBE]} />
        <meshPhysicalMaterial
          color="#eef0f6"
          transmission={0.86}
          transparent
          opacity={0.28}
          roughness={0.05}
          metalness={0}
          ior={1.28}
          thickness={1.2}
          clearcoat={1}
          side={THREE.DoubleSide}
        />
      </mesh>
      <lineSegments geometry={edges} renderOrder={10}>
        <lineBasicMaterial color="#ffffff" transparent opacity={0.9} depthTest={false} depthWrite={false} />
      </lineSegments>
    </group>
  );
}

// Scroll choreography keyframes — the exact reference sequence:
//  center+forward → move right+back → return center → come forward + CUBE forms
//  → cube moves up → then down.  (x,y = group position, s = scale, cube = cube amount)
const KEYS = [
  { at: 0.0, x: 0.0, y: 0.0, s: 1.35, cube: 0 },   // page 1: hero — centered, forward
  { at: 0.22, x: 1.55, y: -0.2, s: 0.9, cube: 0 }, // page 2: move right + back
  { at: 0.46, x: 0.0, y: 0.15, s: 1.0, cube: 0 },  // page 3: return to center
  { at: 0.66, x: 0.0, y: 0.0, s: 1.15, cube: 1 },  // page 4: come forward + hex forms
  { at: 0.84, x: 0.0, y: 1.1, s: 1.1, cube: 1 },   // page 5: hex moves up
  { at: 1.0, x: 0.0, y: -0.6, s: 1.05, cube: 1 },  // page 6: then down
];

function sampleKeys(p) {
  if (p <= KEYS[0].at) return KEYS[0];
  if (p >= KEYS[KEYS.length - 1].at) return KEYS[KEYS.length - 1];
  for (let i = 0; i < KEYS.length - 1; i++) {
    const a = KEYS[i];
    const b = KEYS[i + 1];
    if (p >= a.at && p <= b.at) {
      let t = (p - a.at) / (b.at - a.at);
      t = t * t * (3 - 2 * t); // smoothstep
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        s: a.s + (b.s - a.s) * t,
        cube: a.cube + (b.cube - a.cube) * t,
      };
    }
  }
  return KEYS[KEYS.length - 1];
}

function Assembly({ scrollProgress, mouse }) {
  const groupRef = useRef();
  const lensRef = useRef();
  const cubeRef = useRef();
  const prevMouse = useRef({ x: 0, y: 0 });
  const energy = useRef(0);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const sp = THREE.MathUtils.clamp(scrollProgress, 0, 1);
    const k = sampleKeys(sp);

    // Pointer energy (drives a subtle size pulse → "size motion with cursor").
    const dx = mouse.normalizedX - prevMouse.current.x;
    const dy = mouse.normalizedY - prevMouse.current.y;
    energy.current = THREE.MathUtils.lerp(energy.current, Math.min(Math.hypot(dx, dy) * 6, 1), 0.12);
    prevMouse.current = { x: mouse.normalizedX, y: mouse.normalizedY };

    // ── Group: keyframed position + overall scale, plus cursor parallax ──
    const g = groupRef.current;
    if (g) {
      g.position.x = THREE.MathUtils.lerp(g.position.x, k.x + mouse.normalizedX * 0.45, 0.06);
      g.position.y = THREE.MathUtils.lerp(g.position.y, k.y + mouse.normalizedY * 0.45, 0.06);
      const s = k.s * (1 + Math.sin(t * 0.6) * 0.02 + energy.current * 0.06);
      g.scale.setScalar(THREE.MathUtils.lerp(g.scale.x, s, 0.07));
    }

    // ── Lens: persistent, slow spin mostly around Y + cursor steer.
    //     Shrinks as the cube forms so the cube clearly encloses it. ──
    const lens = lensRef.current;
    if (lens) {
      const rotY = t * 0.12 + sp * Math.PI * 1.1 + mouse.normalizedX * 0.4;
      const rotX = Math.sin(t * 0.3) * 0.08 + mouse.normalizedY * 0.25;
      lens.rotation.y = THREE.MathUtils.lerp(lens.rotation.y, rotY, 0.05);
      lens.rotation.x = THREE.MathUtils.lerp(lens.rotation.x, rotX, 0.05);
      const lensScale = 1 - 0.5 * k.cube; // 1 → 0.5 when the cube is fully formed
      lens.scale.setScalar(THREE.MathUtils.lerp(lens.scale.x, lensScale, 0.08));
    }

    // ── Cube: keyframed amount (forms AROUND the lens), tumbling ──
    const cube = cubeRef.current;
    if (cube) {
      cube.scale.setScalar(THREE.MathUtils.lerp(cube.scale.x, Math.max(k.cube, 0.001), 0.08));
      cube.visible = cube.scale.x > 0.02;
      cube.rotation.y = t * 0.25 + mouse.normalizedX * 0.3;
      cube.rotation.x = t * 0.18 + 0.3;
    }
  });

  return (
    <Float speed={1} rotationIntensity={0.08} floatIntensity={0.3}>
      <group ref={groupRef}>
        <ObsidianLens lensRef={lensRef} />
        <GlassCube cubeRef={cubeRef} />
      </group>
    </Float>
  );
}

/** Soft glowing wireframe canopy draped over the object. */
function Canopy() {
  const ref = useRef();
  useFrame((state, delta) => {
    if (ref.current) {
      ref.current.rotation.y += delta * 0.04;
      ref.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.1) * 0.1;
    }
  });
  return (
    <mesh ref={ref} position={[0, 1.4, -1]} scale={5}>
      <icosahedronGeometry args={[1, 2]} />
      <meshBasicMaterial color="#ffffff" wireframe transparent opacity={0.07} />
    </mesh>
  );
}

/** Animated particle-wave floor (dot-matrix terrain) at the bottom. */
function ParticleWave() {
  const ref = useRef();
  const { positions, cols, rows } = useMemo(() => {
    const cols = 74;
    const rows = 54;
    const spacing = 0.34;
    const positions = new Float32Array(cols * rows * 3);
    let i = 0;
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        positions[i++] = (x - cols / 2) * spacing;
        positions[i++] = 0;
        positions[i++] = (z - rows / 2) * spacing;
      }
    }
    return { positions, cols, rows };
  }, []);

  useFrame((state) => {
    const pts = ref.current;
    if (!pts) return;
    const t = state.clock.elapsedTime;
    const arr = pts.geometry.attributes.position.array;
    for (let idx = 0; idx < cols * rows; idx++) {
      const x = arr[idx * 3];
      const z = arr[idx * 3 + 2];
      arr[idx * 3 + 1] = Math.sin(x * 0.6 + t * 0.9) * 0.22 + Math.cos(z * 0.5 + t * 0.6) * 0.22;
    }
    pts.geometry.attributes.position.needsUpdate = true;
  });

  return (
    <points ref={ref} position={[0, -3.4, 0]}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" count={positions.length / 3} array={positions} itemSize={3} />
      </bufferGeometry>
      <pointsMaterial size={0.02} color="#ffffff" transparent opacity={0.4} sizeAttenuation />
    </points>
  );
}

function Starfield({ count = 150 }) {
  const ref = useRef();
  const positions = useMemo(() => {
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p[i * 3] = (Math.random() - 0.5) * 18;
      p[i * 3 + 1] = (Math.random() - 0.5) * 18;
      p[i * 3 + 2] = (Math.random() - 0.5) * 18;
    }
    return p;
  }, [count]);
  useFrame((state, delta) => {
    if (ref.current) ref.current.rotation.y += delta * 0.015;
  });
  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" count={positions.length / 3} array={positions} itemSize={3} />
      </bufferGeometry>
      <pointsMaterial size={0.018} color="#ffffff" transparent opacity={0.35} sizeAttenuation />
    </points>
  );
}

export default function CrystalScene({ scrollProgress, mouse }) {
  const compact = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  return (
    // z-[1]: above the volumetric light (z-0), beneath all text/content (z-10+).
    <div className="fixed inset-0 pointer-events-none z-[1]">
      <Canvas camera={{ position: [0, 0, 7], fov: 45 }} gl={{ antialias: !compact, alpha: true }} dpr={compact ? 1 : [1, 1.75]} frameloop={compact ? 'demand' : 'always'}>
        <ambientLight intensity={0.3} />
        <directionalLight position={[6, 9, 8]} intensity={1.1} color="#ffffff" />
        <directionalLight position={[-8, -4, -4]} intensity={0.35} color="#9ca3af" />

        <Environment resolution={256}>
          <group>
            <Lightformer form="rect" intensity={3} position={[0, 3, 3]} scale={[7, 3, 1]} color="#ffffff" />
            <Lightformer form="rect" intensity={1.4} position={[-4, 0, 2]} scale={[3, 7, 1]} color="#cbd5e1" />
            <Lightformer form="rect" intensity={1.4} position={[4, 0, 2]} scale={[3, 7, 1]} color="#cbd5e1" />
            <Lightformer form="circle" intensity={2} position={[0, -3, 2]} scale={[4, 4, 1]} color="#ffffff" />
          </group>
        </Environment>

        <Canopy />
        <Assembly scrollProgress={scrollProgress} mouse={mouse} />
        {!compact && <ParticleWave />}
        <Starfield count={compact ? 60 : 160} />
      </Canvas>
    </div>
  );
}
