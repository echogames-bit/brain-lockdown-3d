/* BRAIN LOCKDOWN 3D — 3D layer (Phase 1: animated neon lobby background).
   Phase 2 extends this file with the full 3D rooms, avatars and movement. */
import * as THREE from 'three';

const canvas = document.getElementById('bg');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
} catch (e) {
  console.warn('WebGL not available:', e);
}

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x101629, 0.045);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 2, 12);

  // Neon grid floor
  const grid = new THREE.GridHelper(80, 60, 0x8b5cf6, 0x00d4ff);
  grid.material.opacity = 0.25;
  grid.material.transparent = true;
  grid.position.y = -3;
  scene.add(grid);

  // Floating "brain" shapes
  const colors = [0x00d4ff, 0x8b5cf6, 0xffd700, 0xff3b6b, 0x3ef0a0];
  const shapes = [];
  for (let i = 0; i < 18; i++) {
    const geo = i % 3 === 0 ? new THREE.IcosahedronGeometry(0.6, 0)
              : i % 3 === 1 ? new THREE.OctahedronGeometry(0.5, 0)
              : new THREE.TorusKnotGeometry(0.35, 0.12, 64, 8);
    const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], wireframe: true, transparent: true, opacity: 0.7 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set((Math.random() - 0.5) * 24, Math.random() * 8 - 1, -Math.random() * 20);
    m.userData = { speed: 0.2 + Math.random() * 0.6, phase: Math.random() * Math.PI * 2 };
    scene.add(m);
    shapes.push(m);
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  let mx = 0, my = 0;
  window.addEventListener('pointermove', (e) => {
    mx = (e.clientX / window.innerWidth - 0.5) * 2;
    my = (e.clientY / window.innerHeight - 0.5) * 2;
  });

  const clock = new THREE.Clock();
  (function animate() {
    const t = clock.getElapsedTime();
    shapes.forEach((s) => {
      s.rotation.x += 0.003 * s.userData.speed * 3;
      s.rotation.y += 0.004 * s.userData.speed * 3;
      s.position.y += Math.sin(t * s.userData.speed + s.userData.phase) * 0.004;
    });
    grid.position.z = (t * 1.5) % 1.33;
    camera.position.x += (mx * 1.5 - camera.position.x) * 0.03;
    camera.position.y += (2 - my - camera.position.y) * 0.03;
    camera.lookAt(0, 1, 0);
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  })();
}