/* BRAIN LOCKDOWN 3D — 3D layer (complete)
   Lobby background, five themed rooms, avatars, third-person movement,
   interaction, host spectator camera, 3D trophy + confetti. */
import * as THREE from 'three';

const BL = (window.BL = window.BL || {});
const canvas = document.getElementById('bg');
const $ = (s) => document.querySelector(s);

// ---------- Shared geometry (must match server.js) ----------
const ROOM = { minX: -7.3, maxX: 7.3, minZ: -13.3, maxZ: 13.3, doorHalf: 1.1, wallHalf: 0.5 };
const CLUE_POS = [[6, -12], [-6.4, -1.8], [5.8, -7.8], [-2.5, -12.4]];
const TERMINALS = [[-4.5, 3.5], [-5.2, -5], [5.2, -4], [0, -8.5], [3.2, -12.2]];
const TERMINAL_NAMES = ['NUMBER LOCK', 'MEMORY WALL', 'LOGIC TERMINAL', 'SECRET CODE', 'EXIT CONSOLE'];
const KEY_SPOTS = [[-6.8, -13], [6.8, -5.8], [-3.2, -2.8], [2.2, -6], [-6.8, 9], [6.6, 3.5], [-2.4, 12.9]];
const SPEED = 4.5;
const INTERACT_DIST = 2.2;
const CLUE_DIST = 2.6;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function constrain(prev, next, doorOpen) {
  const x = clamp(next.x, ROOM.minX, ROOM.maxX);
  let z = clamp(next.z, ROOM.minZ, ROOM.maxZ);
  const prevSide = prev.z >= 0 ? 1 : -1;
  const inGap = Math.abs(x) < ROOM.doorHalf;
  if (Math.abs(z) < ROOM.wallHalf || (z >= 0 ? 1 : -1) !== prevSide) {
    if (!(doorOpen && inGap)) z = prevSide * ROOM.wallHalf;
  }
  return { x, z };
}

// ---------- Themes (one per room) ----------
const THEMES = [
  { name: 'CYBER LAB',       floor: 0x0b1a2e, wall: 0x10223d, accent: 0x00d4ff, accent2: 0x8b5cf6, fog: 0x061020, light: 0x9fdcff, decor: 'cyber' },
  { name: 'MYSTERY LIBRARY', floor: 0x3b2414, wall: 0x4a2f1c, accent: 0xe0a458, accent2: 0xff9f43, fog: 0x1a0f08, light: 0xffd9a0, decor: 'library' },
  { name: 'LASER VAULT',     floor: 0x141418, wall: 0x1e1e26, accent: 0xff3b6b, accent2: 0xffd700, fog: 0x0a0508, light: 0xffc0c8, decor: 'laser' },
  { name: 'SPACE STATION',   floor: 0x1a1830, wall: 0x26234a, accent: 0x8b5cf6, accent2: 0x00d4ff, fog: 0x05040f, light: 0xd8ccff, decor: 'space' },
  { name: 'TEMPLE OF LOGIC', floor: 0x8a7046, wall: 0x9c8152, accent: 0xffd700, accent2: 0x3ef0a0, fog: 0x2a1e0e, light: 0xffe2a8, decor: 'temple' },
];
THEMES.forEach((t) => { t.hex = '#' + t.accent.toString(16).padStart(6, '0'); });

// ---------- Helpers ----------
function stdMat(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, ...o });
}
function glowMat(color, intensity = 1.6, o = {}) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4, ...o });
}
function mesh(geo, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  if (shadow) { m.castShadow = true; m.receiveShadow = true; }
  return m;
}
const boxGeo = (w, h, d) => new THREE.BoxGeometry(w, h, d);

function seeded(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function makeLabel(text, color = '#ffffff', w = 2.6) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(16,22,41,0.78)';
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(8, 16, 496, 96, 40); ctx.fill(); }
  else ctx.fillRect(8, 16, 496, 96);
  ctx.font = 'bold 52px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 256, 66, 470);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(w, w / 4, 1);
  return sp;
}

let _stars = null;
function starTexture() {
  if (_stars) return _stars;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#02010a';
  x.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 140; i++) {
    x.fillStyle = `rgba(255,255,255,${Math.random()})`;
    x.fillRect(Math.random() * 256, Math.random() * 128, 1.5, 1.5);
  }
  const gr = x.createRadialGradient(190, 80, 4, 190, 80, 34);
  gr.addColorStop(0, '#c9a2ff');
  gr.addColorStop(1, '#3b1d7a');
  x.fillStyle = gr;
  x.beginPath(); x.arc(190, 80, 30, 0, Math.PI * 2); x.fill();
  _stars = new THREE.CanvasTexture(c);
  _stars.colorSpace = THREE.SRGBColorSpace;
  return _stars;
}

function lerpAngle(a, b, t) {
  let d = (b - a + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return a + (d - Math.PI) * t;
}

function isTyping() {
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
}

// ---------- Decorations per theme ----------
const DECOR = {
  cyber(d, i, R, th, rnd) {
    if (i % 2 === 0) {
      d.add(mesh(boxGeo(1.4, 3, 0.6), stdMat(0x111a2c, { metalness: 0.7, roughness: 0.3 }), 0, 1.5, 0));
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 3; c++) {
          const lm = glowMat(rnd() < 0.5 ? th.accent : 0x3ef0a0, 2);
          d.add(mesh(boxGeo(0.25, 0.05, 0.02), lm, -0.4 + c * 0.4, 0.5 + r * 0.32, 0.31, false));
          if (rnd() < 0.3) R.flicker.push({ mat: lm, base: 2, speed: 2 + rnd() * 6, ph: rnd() * 6 });
        }
      }
    } else {
      const metal = stdMat(0x1b2238, { metalness: 0.7 });
      d.add(mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.3, 20), metal, 0, 0.15, 0));
      d.add(mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.3, 20), metal, 0, 3.05, 0));
      const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(0.5, 0.5, 2.6, 20, 1, true),
        new THREE.MeshStandardMaterial({ color: th.accent, transparent: true, opacity: 0.18, side: THREE.DoubleSide, roughness: 0.1 }));
      glass.position.y = 1.6;
      d.add(glass);
      const orb = mesh(new THREE.IcosahedronGeometry(0.28, 1), glowMat(th.accent2, 2.5), 0, 1.6, 0, false);
      d.add(orb);
      R.spin.push({ obj: orb, speed: 1.5, bob: 0.25, baseY: 1.6, ph: i });
    }
  },

  library(d, i, R, th, rnd) {
    const wood = stdMat(0x5a3a22, { roughness: 0.9 });
    d.add(mesh(boxGeo(1.9, 3.6, 0.12), wood, 0, 1.8, -0.24));
    d.add(mesh(boxGeo(0.1, 3.6, 0.6), wood, -0.9, 1.8, 0));
    d.add(mesh(boxGeo(0.1, 3.6, 0.6), wood, 0.9, 1.8, 0));
    for (let s = 0; s < 5; s++) d.add(mesh(boxGeo(1.8, 0.06, 0.6), wood, 0, 0.05 + s * 0.85, 0));
    const books = new THREE.InstancedMesh(boxGeo(1, 1, 1), stdMat(0xffffff, { roughness: 0.8 }), 80);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const pal = [0x8b1e1e, 0x1e4d8b, 0x2e6b34, 0x6b4a1e, 0x4b1e6b, 0xc9a227, 0x333333];
    let n = 0;
    for (let s = 0; s < 4; s++) {
      let x = -0.82;
      while (x < 0.75 && n < 80) {
        const w = 0.07 + rnd() * 0.08, h = 0.45 + rnd() * 0.3;
        dummy.position.set(x + w / 2, 0.08 + s * 0.85 + h / 2, 0.02);
        dummy.scale.set(w, h, 0.42);
        dummy.updateMatrix();
        books.setMatrixAt(n, dummy.matrix);
        col.setHex(pal[Math.floor(rnd() * pal.length)]);
        books.setColorAt(n, col);
        n++;
        x += w + 0.01;
      }
    }
    books.count = n;
    books.castShadow = true;
    books.instanceMatrix.needsUpdate = true;
    if (books.instanceColor) books.instanceColor.needsUpdate = true;
    d.add(books);
    if (i === 2 || i === 5) {
      const sb = mesh(boxGeo(0.12, 0.5, 0.4), glowMat(th.accent, 2.5), 0.3, 2.85, 0.15, false);
      d.add(sb);
      R.flicker.push({ mat: sb.material, base: 2.5, speed: 3, ph: i });
    }
  },

  laser(d, i, R, th) {
    const metal = stdMat(0x2b2b33, { metalness: 0.8, roughness: 0.3 });
    if (i % 2 === 0) {
      d.add(mesh(boxGeo(0.25, 3, 0.3), metal, -1.2, 1.5, 0));
      d.add(mesh(boxGeo(0.25, 3, 0.3), metal, 1.2, 1.5, 0));
      [0.6, 1.2, 1.8, 2.4].forEach((y, k) => {
        const lm = glowMat(th.accent, 3, { transparent: true, opacity: 0.85 });
        const b = mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 6), lm, 0, y, 0.05, false);
        b.rotation.z = Math.PI / 2;
        d.add(b);
        R.flicker.push({ mat: lm, base: 3, speed: 8 + k, ph: k });
      });
    } else {
      d.add(mesh(boxGeo(1.4, 0.9, 0.7), metal, 0, 0.45, 0));
      const gold = stdMat(th.accent2, { metalness: 1, roughness: 0.25, emissive: 0x332200, emissiveIntensity: 0.4 });
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3 - r; c++) {
          d.add(mesh(boxGeo(0.36, 0.14, 0.2), gold, -0.38 + c * 0.38 + r * 0.19, 0.97 + r * 0.15, 0));
        }
      }
      const glassCase = new THREE.Mesh(boxGeo(1.3, 0.8, 0.6),
        new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, roughness: 0.05 }));
      glassCase.position.set(0, 1.3, 0);
      d.add(glassCase);
    }
  },

  space(d, i, R, th, rnd) {
    const frame = stdMat(0x3a3760, { metalness: 0.7, roughness: 0.3 });
    d.add(mesh(boxGeo(2.4, 1.8, 0.15), frame, 0, 2.3, -0.2));
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.5), new THREE.MeshBasicMaterial({ map: starTexture() }));
    win.position.set(0, 2.3, -0.11);
    d.add(win);
    d.add(mesh(boxGeo(2.4, 0.05, 0.05), glowMat(th.accent2, 2), 0, 1.38, -0.1, false));
    d.add(mesh(boxGeo(1.8, 0.9, 0.5), frame, 0, 0.45, 0.05));
    for (let k = 0; k < 5; k++) {
      const bm = glowMat([0x3ef0a0, 0xff3b6b, th.accent2, 0xffd700][Math.floor(rnd() * 4)], 2);
      d.add(mesh(boxGeo(0.18, 0.05, 0.12), bm, -0.6 + k * 0.3, 0.93, 0.1, false));
      if (rnd() < 0.5) R.flicker.push({ mat: bm, base: 2, speed: 3 + rnd() * 5, ph: rnd() * 6 });
    }
  },

  temple(d, i, R, th) {
    const stone = stdMat(0xb89a64, { roughness: 0.95 });
    d.add(mesh(new THREE.CylinderGeometry(0.42, 0.5, 4.2, 14), stone, 0, 2.1, 0));
    d.add(mesh(boxGeo(1.1, 0.3, 1.1), stone, 0, 0.15, 0));
    d.add(mesh(boxGeo(1.1, 0.3, 1.1), stone, 0, 4.35, 0));
    [1.2, 3.0].forEach((y) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.03, 8, 32), glowMat(th.accent2, 1.8));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      d.add(ring);
    });
    if (i < 4) {
      const holder = mesh(new THREE.ConeGeometry(0.14, 0.4, 8), stdMat(0x3a2a1a), 0, 2.9, 0.6);
      holder.rotation.x = Math.PI;
      d.add(holder);
      const flameM = glowMat(0xff8a1e, 3, { transparent: true, opacity: 0.9 });
      const flame = mesh(new THREE.SphereGeometry(0.13, 10, 10), flameM, 0, 3.2, 0.6, false);
      flame.scale.y = 1.6;
      d.add(flame);
      R.flicker.push({ mat: flameM, base: 3, speed: 12, ph: i * 1.7, flame });
      if (i < 2) {
        const pl = new THREE.PointLight(0xff9a3c, 12, 10, 2);
        pl.position.set(0, 3.3, 0.9);
        d.add(pl);
        R.torches.push({ light: pl, base: 12, ph: i * 2.1 });
      }
    }
  },
};

const EXTRA = {
  library(g) {
    const rug = stdMat(0x7a1f2b, { roughness: 1 });
    [[0, 6], [0, -7]].forEach(([x, z]) => {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(5, 7), rug);
      r.rotation.x = -Math.PI / 2;
      r.position.set(x, 0.015, z);
      r.receiveShadow = true;
      g.add(r);
    });
  },
  laser(g, R, th) {
    [[-7.7, -13.7], [7.7, -13.7], [-7.7, 13.7], [7.7, 13.7]].forEach(([x, z], k) => {
      const m = glowMat(th.accent, 3);
      g.add(mesh(new THREE.SphereGeometry(0.15, 12, 12), m, x, 4.3, z, false));
      R.flicker.push({ mat: m, base: 3, speed: 6, ph: k * 1.5 });
    });
  },
  space(g, R, th) {
    const holo = new THREE.Mesh(new THREE.SphereGeometry(0.8, 16, 12),
      new THREE.MeshBasicMaterial({ color: th.accent2, wireframe: true, transparent: true, opacity: 0.6 }));
    holo.position.set(0, 3.6, 7);
    g.add(holo);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.03, 8, 48), new THREE.MeshBasicMaterial({ color: th.accent }));
    ring.rotation.x = Math.PI / 2.4;
    holo.add(ring);
    R.spin.push({ obj: holo, speed: 0.6, bob: 0.15, baseY: 3.6, ph: 0 });
  },
  temple(g, R, th) {
    [7, -7].forEach((z) => {
      const emblem = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.06, 8, 48), glowMat(th.accent, 1.5));
      emblem.rotation.x = Math.PI / 2;
      emblem.position.set(0, 0.03, z);
      g.add(emblem);
    });
  },
};

// ---------- Build one themed room ----------
function buildRoom(id) {
  const th = THEMES[id];
  const rnd = seeded((id + 1) * 7919);
  const g = new THREE.Group();
  const R = { group: g, theme: th, terminals: [], clues: [], flicker: [], spin: [], torches: [] };
  const H = 4.6;
  const shiny = th.decor === 'cyber' || th.decor === 'space';
  const wallM = stdMat(th.wall, { roughness: 0.85 });
  const floorM = stdMat(th.floor, { roughness: shiny ? 0.35 : 0.9, metalness: shiny ? 0.4 : 0.05 });
  const accentM = glowMat(th.accent, 2);
  const accent2M = glowMat(th.accent2, 1.6);

  // Floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(16.4, 28.8), floorM);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  if (th.decor !== 'library') {
    const grid = new THREE.GridHelper(28, 28, th.accent, th.accent);
    grid.material.transparent = true;
    grid.material.opacity = th.decor === 'temple' ? 0.25 : 0.18;
    grid.position.y = 0.01;
    grid.scale.x = 16 / 28;
    g.add(grid);
  }

  // Walls
  const addWall = (w, h, d, x, y, z) => g.add(mesh(boxGeo(w, h, d), wallM, x, y, z));
  addWall(0.4, H, 28.8, -8.2, H / 2, 0);
  addWall(0.4, H, 28.8, 8.2, H / 2, 0);
  addWall(16.8, H, 0.4, 0, H / 2, 14.2);
  addWall(7, H, 0.4, -4.9, H / 2, -14.2);
  addWall(7, H, 0.4, 4.9, H / 2, -14.2);
  addWall(2.6, H - 3, 0.4, 0, 3 + (H - 3) / 2, -14.2);
  addWall(6.9, H, 0.6, -4.75, H / 2, 0);
  addWall(6.9, H, 0.6, 4.75, H / 2, 0);
  addWall(2.6, H - 3.2, 0.6, 0, 3.2 + (H - 3.2) / 2, 0);

  // Neon strips
  const strip = (w, h, d, x, y, z, m = accentM) => g.add(mesh(boxGeo(w, h, d), m, x, y, z, false));
  strip(0.06, 0.06, 28, -7.98, H - 0.15, 0);
  strip(0.06, 0.06, 28, 7.98, H - 0.15, 0);
  strip(0.06, 0.06, 28, -7.98, 0.08, 0, accent2M);
  strip(0.06, 0.06, 28, 7.98, 0.08, 0, accent2M);
  strip(0.08, 3.2, 0.7, -1.32, 1.6, 0);
  strip(0.08, 3.2, 0.7, 1.32, 1.6, 0);
  strip(2.7, 0.08, 0.7, 0, 3.22, 0);
  strip(0.08, 3, 0.5, -1.32, 1.5, -14);
  strip(0.08, 3, 0.5, 1.32, 1.5, -14);
  strip(2.7, 0.08, 0.5, 0, 3.02, -14);

  // Middle door (opens after puzzle 1)
  R.door = mesh(boxGeo(2.5, 3.1, 0.25),
    stdMat(th.accent2, { metalness: 0.6, roughness: 0.3, emissive: th.accent2, emissiveIntensity: 0.25 }), 0, 1.55, 0);
  g.add(R.door);
  R.lock = mesh(new THREE.SphereGeometry(0.12, 12, 12), glowMat(0xff3355, 3), 0, 0.05, 0.16, false);
  R.door.add(R.lock);

  // Exit door (opens on escape)
  R.exit = mesh(boxGeo(2.5, 2.9, 0.2),
    stdMat(0xffd700, { metalness: 0.8, roughness: 0.3, emissive: 0xffd700, emissiveIntensity: 0.3 }), 0, 1.45, -14.05);
  g.add(R.exit);
  const exitLabel = makeLabel('🚪 EXIT', '#FFD700', 2);
  exitLabel.position.set(0, 3.7, -13.8);
  g.add(exitLabel);

  const title = makeLabel(`ROOM ${id + 1} · ${th.name}`, th.hex, 4);
  title.position.set(0, 4.9, 0.4);
  g.add(title);

  // Puzzle terminals
  TERMINALS.forEach(([x, z], i) => {
    const tg = new THREE.Group();
    tg.position.set(x, 0, z);
    const tz = x === 0 ? z + 1 : z;
    tg.rotation.y = Math.atan2(0 - x, tz - z);
    tg.add(mesh(boxGeo(1.1, 1.0, 0.7), stdMat(0x1b2238, { metalness: 0.6, roughness: 0.35 }), 0, 0.5, 0));
    const bezel = mesh(boxGeo(1.05, 0.72, 0.08), stdMat(0x0d1222), 0, 1.3, 0.08);
    bezel.rotation.x = -0.35;
    tg.add(bezel);
    const scrM = glowMat(th.accent, 1.5);
    const scr = mesh(boxGeo(0.95, 0.62, 0.04), scrM, 0, 1.3, 0.13, false);
    scr.rotation.x = -0.35;
    tg.add(scr);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.04, 8, 48), glowMat(th.accent, 2.5));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    tg.add(ring);
    const label = makeLabel(`${i + 1} · ${TERMINAL_NAMES[i]}`, th.hex, 2.4);
    label.position.set(0, 2.25, 0);
    tg.add(label);
    g.add(tg);
    R.terminals.push({ scrM, ring });
  });

  // Clue crystals
  CLUE_POS.forEach(([x, z]) => {
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.4, 0.8, 12), stdMat(0x2a2f45, { metalness: 0.5 }), x, 0.4, z));
    const cm = glowMat(th.accent2, 2.2, { transparent: true, opacity: 0.95 });
    const c = mesh(new THREE.OctahedronGeometry(0.32), cm, x, 1.35, z, false);
    g.add(c);
    R.clues.push({ mesh: c, mat: cm, baseY: 1.35 });
  });

  // Lights
    // Key crates
  R.crates = [];
  KEY_SPOTS.forEach(([x, z], i) => {
    const cg = new THREE.Group();
    cg.position.set(x, 0, z);
    const crateM = stdMat(th.wall, { roughness: 0.6, metalness: 0.3 });
    const bandM = glowMat(th.accent, 0.6);
    cg.add(mesh(boxGeo(0.9, 0.6, 0.7), crateM, 0, 0.3, 0));
    cg.add(mesh(boxGeo(0.92, 0.06, 0.72), bandM, 0, 0.45, 0, false));
    const lid = new THREE.Group();
    lid.position.set(0, 0.6, -0.35);
    lid.add(mesh(boxGeo(0.94, 0.1, 0.74), crateM, 0, 0.05, 0.35));
    cg.add(lid);
    const lbl = makeLabel(`🗝 CRATE ${i + 1}`, '#FFD700', 1.6);
    lbl.position.y = 1.4;
    lbl.visible = false;
    cg.add(lbl);
    g.add(cg);
    R.crates.push({ bandM, lid, lbl });
  });
  const keyM = glowMat(0xffd700, 2, { metalness: 1, roughness: 0.2 });
  R.key = new THREE.Group();
  const kRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.045, 10, 24), keyM);
  kRing.position.y = 0.25;
  R.key.add(kRing, mesh(boxGeo(0.06, 0.45, 0.06), keyM, 0, -0.05, 0, false),
    mesh(boxGeo(0.14, 0.06, 0.06), keyM, 0.07, -0.22, 0, false));
  R.key.visible = false;
  g.add(R.key);

  // Lights
  g.add(new THREE.AmbientLight(th.light, 0.55));
  g.add(new THREE.HemisphereLight(th.light, th.floor, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(6, 16, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -14; sc.right = 14; sc.top = 18; sc.bottom = -18; sc.near = 1; sc.far = 45;
  sun.shadow.bias = -0.0005;
  g.add(sun);
  g.add(sun.target);
  [7, -7].forEach((z) => {
    const pl = new THREE.PointLight(th.accent, 30, 20, 2);
    pl.position.set(0, 3.8, z);
    g.add(pl);
  });

  // Decorations along the walls (visual only, same layout in every room)
  const SLOTS = [[-7.4, 11], [7.4, 11], [-7.4, 7], [7.4, 7], [-7.4, -10], [7.4, -1.5]];
  SLOTS.forEach(([x, z], i) => {
    const d = new THREE.Group();
    d.position.set(x, 0, z);
    d.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    DECOR[th.decor](d, i, R, th, rnd);
    g.add(d);
  });
  if (EXTRA[th.decor]) EXTRA[th.decor](g, R, th, rnd);

  return R;
}
const th_accent = (R) => R.theme.accent;
function updateRoomVisuals(R, stage, escaped, found, dt, t, searched = [], keySpot = null) {
  if (!R) return;
  if (R.crates) {
    R.crates.forEach((C, i) => {
      const done = searched.includes(i);
      const active = stage >= 5 && !escaped && !done;
      const col = done ? 0x555a70 : active ? 0xffd700 : th_accent(R);
      C.bandM.color.setHex(col);
      C.bandM.emissive.setHex(col);
      C.bandM.emissiveIntensity = active ? 1.8 + Math.sin(t * 5 + i) * 0.9 : done ? 0.2 : 0.6;
      const open = done || keySpot === i;
      C.lid.rotation.x += ((open ? -1.9 : 0) - C.lid.rotation.x) * Math.min(1, dt * 4);
      C.lbl.visible = active;
    });
    const showKey = keySpot !== null && keySpot !== undefined && keySpot >= 0;
    R.key.visible = showKey;
    if (showKey) {
      const [kx, kz] = KEY_SPOTS[keySpot];
      R.key.position.set(kx, 1.3 + Math.sin(t * 2) * 0.12, kz);
      R.key.rotation.y += dt * 2;
    }
  }
  const th = R.theme;
  const doorY = stage >= 1 ? 4.75 : 1.55;
  R.door.position.y += (doorY - R.door.position.y) * Math.min(1, dt * 2.5);
  const lockCol = stage >= 1 ? 0x3ef0a0 : 0xff3355;
  R.lock.material.color.setHex(lockCol);
  R.lock.material.emissive.setHex(lockCol);
  const exitY = escaped ? 4.4 : 1.45;
  R.exit.position.y += (exitY - R.exit.position.y) * Math.min(1, dt * 2);

  R.terminals.forEach((T, i) => {
    const solved = escaped || i < stage;
    const active = !escaped && i === stage;
    const c = solved ? 0x3ef0a0 : active ? th.accent : 0x5a2233;
    T.scrM.color.setHex(c);
    T.scrM.emissive.setHex(c);
    T.scrM.emissiveIntensity = active ? 1.4 + Math.sin(t * 4) * 0.7 : solved ? 1.2 : 0.5;
    T.ring.visible = active;
    T.ring.scale.setScalar(1 + Math.sin(t * 3) * 0.06);
  });

  R.clues.forEach((C, i) => {
    const got = found.includes(i);
    C.mesh.rotation.y += dt * (got ? 0.6 : 1.8);
    C.mesh.position.y = C.baseY + Math.sin(t * 2 + i) * 0.12;
    const col = got ? 0x3ef0a0 : th.accent2;
    C.mat.color.setHex(col);
    C.mat.emissive.setHex(col);
    C.mat.emissiveIntensity = stage >= 1 && !got ? 2.2 + Math.sin(t * 5 + i) * 0.8 : 0.8;
  });

  R.flicker.forEach((F) => {
    F.mat.emissiveIntensity = F.base * (0.7 + 0.3 * Math.sin(t * F.speed + F.ph));
    if (F.flame) F.flame.scale.set(1 + Math.random() * 0.15, 1.5 + Math.random() * 0.3, 1);
  });
  R.torches.forEach((L) => {
    L.light.intensity = L.base * (0.8 + 0.15 * Math.sin(t * 13 + L.ph) + 0.1 * Math.random());
  });
  R.spin.forEach((S) => {
    S.obj.rotation.y += S.speed * dt;
    if (S.bob) S.obj.position.y = S.baseY + Math.sin(t * 1.5 + S.ph) * S.bob;
  });
}

// ---------- Avatars ----------
function makeAvatar(p) {
  const color = new THREE.Color();
  try { color.set(p.color || '#00d4ff'); } catch (e) { color.set('#00d4ff'); }
  const g = new THREE.Group();
  const bodyM = stdMat(color, { roughness: 0.45, metalness: 0.2 });
  const dark = stdMat(0x1b2238, { metalness: 0.6 });
  const body = mesh(new THREE.CapsuleGeometry(0.3, 0.55, 4, 12), bodyM, 0, 0.98, 0);
  const head = mesh(new THREE.SphereGeometry(0.27, 18, 14), bodyM, 0, 1.62, 0);
  const visor = mesh(boxGeo(0.36, 0.13, 0.08), glowMat(0xffffff, 1.8), 0, 1.65, 0.24, false);
  const pack = mesh(boxGeo(0.34, 0.4, 0.16), dark, 0, 1.05, -0.3);
  g.add(body, head, visor, pack);
  const legs = [-0.13, 0.13].map((x) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.55, 0);
    pivot.add(mesh(boxGeo(0.15, 0.5, 0.17), dark, 0, -0.25, 0));
    g.add(pivot);
    return pivot;
  });
  const label = makeLabel(p.name || 'Player', p.color || '#ffffff', 2.2);
  label.position.y = 2.25;
  g.add(label);
  return { group: g, legs, body, label, target: { x: p.x || 0, z: p.z || 0, ry: p.ry || 0 }, moving: false, phase: 0 };
}

// ======================= MAIN =======================
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
} catch (e) {
  console.error('WebGL not available:', e);
}

if (!renderer) {
  BL.noWebGL = true;
  window.addEventListener('load', () =>
    alert('Your browser does not support WebGL 3D graphics. Please use the latest Chrome, Edge, Firefox or Safari.'));
} else {
  start();
}

function start() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
  const clock = new THREE.Clock();

  // ----- Lobby background scene -----
  const lobbyScene = new THREE.Scene();
  lobbyScene.fog = new THREE.FogExp2(0x101629, 0.045);
  const lobbyGrid = new THREE.GridHelper(80, 60, 0x8b5cf6, 0x00d4ff);
  lobbyGrid.material.opacity = 0.25;
  lobbyGrid.material.transparent = true;
  lobbyGrid.position.y = -3;
  lobbyScene.add(lobbyGrid);
  const shapes = [];
  const shapeCols = [0x00d4ff, 0x8b5cf6, 0xffd700, 0xff3b6b, 0x3ef0a0];
  for (let i = 0; i < 18; i++) {
    const geo = i % 3 === 0 ? new THREE.IcosahedronGeometry(0.6, 0)
      : i % 3 === 1 ? new THREE.OctahedronGeometry(0.5, 0)
      : new THREE.TorusKnotGeometry(0.35, 0.12, 64, 8);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: shapeCols[i % 5], wireframe: true, transparent: true, opacity: 0.7 }));
    m.position.set((Math.random() - 0.5) * 24, Math.random() * 8 - 1, -Math.random() * 20);
    m.userData = { speed: 0.2 + Math.random() * 0.6, phase: Math.random() * Math.PI * 2 };
    lobbyScene.add(m);
    shapes.push(m);
  }
  let mx = 0, my = 0;
  window.addEventListener('pointermove', (e) => {
    mx = (e.clientX / window.innerWidth - 0.5) * 2;
    my = (e.clientY / window.innerHeight - 0.5) * 2;
  });

  function updateLobby(t) {
    shapes.forEach((s) => {
      s.rotation.x += 0.009 * s.userData.speed;
      s.rotation.y += 0.012 * s.userData.speed;
      s.position.y += Math.sin(t * s.userData.speed + s.userData.phase) * 0.004;
    });
    lobbyGrid.position.z = (t * 1.5) % 1.33;
    camera.position.x += (mx * 1.5 - camera.position.x) * 0.03;
    camera.position.y += (2 - my - camera.position.y) * 0.03;
    camera.position.z = 12;
    camera.lookAt(0, 1, 0);
  }

  // ----- Room scene -----
  const roomScene = new THREE.Scene();
  const roomCache = {};
  const avatars = new Map();
  let currentRoomId = -1;

  function clearAvatars() {
    for (const a of avatars.values()) {
      roomScene.remove(a.group);
      a.label.material.map.dispose();
    }
    avatars.clear();
  }

  function showRoom(id) {
    if (id === currentRoomId) return;
    if (currentRoomId >= 0 && roomCache[currentRoomId]) roomScene.remove(roomCache[currentRoomId].group);
    if (!roomCache[id]) roomCache[id] = buildRoom(id);
    roomScene.add(roomCache[id].group);
    const th = THEMES[id];
    roomScene.fog = new THREE.Fog(th.fog, 18, 45);
    roomScene.background = new THREE.Color(th.fog);
    currentRoomId = id;
    clearAvatars();
  }

  function syncAvatars(list, selfId) {
    const seen = new Set();
    for (const p of list) {
      seen.add(p.id);
      let a = avatars.get(p.id);
      if (!a) {
        a = makeAvatar(p);
        a.group.position.set(p.x, 0, p.z);
        a.group.rotation.y = p.ry;
        roomScene.add(a.group);
        avatars.set(p.id, a);
      }
      if (p.id !== selfId) {
        a.target.x = p.x;
        a.target.z = p.z;
        a.target.ry = p.ry;
        a.moving = p.m;
      }
    }
    for (const [id, a] of avatars) {
      if (!seen.has(id)) {
        roomScene.remove(a.group);
        a.label.material.map.dispose();
        avatars.delete(id);
      }
    }
  }

  function animateAvatars(dt, selfId) {
    for (const [id, a] of avatars) {
      if (id === selfId) {
        a.group.position.set(me.x, 0, me.z);
        a.group.rotation.y = lerpAngle(a.group.rotation.y, me.ry, Math.min(1, dt * 14));
        a.moving = me.moving;
      } else {
        const k = Math.min(1, dt * 12);
        a.group.position.x += (a.target.x - a.group.position.x) * k;
        a.group.position.z += (a.target.z - a.group.position.z) * k;
        a.group.rotation.y = lerpAngle(a.group.rotation.y, a.target.ry, k);
      }
      if (a.moving) a.phase += dt * 11;
      const sw = a.moving ? Math.sin(a.phase) * 0.7 : 0;
      a.legs[0].rotation.x += (sw - a.legs[0].rotation.x) * 0.3;
      a.legs[1].rotation.x += (-sw - a.legs[1].rotation.x) * 0.3;
      a.body.position.y = 0.98 + (a.moving ? Math.abs(Math.sin(a.phase)) * 0.05 : 0);
    }
  }

  // ----- Camera control -----
  const cam = { yaw: 0, pitch: 0.38, dist: 6.5 };
  let drag = null;

  canvas.addEventListener('pointerdown', (e) => {
    if (BL.mode !== 'play' && BL.mode !== 'spectate') return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    cam.yaw -= dx * 0.006;
    cam.pitch = clamp(cam.pitch + dy * 0.004, 0.05, 1.35);
  });
  const endDrag = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (BL.mode !== 'play' && BL.mode !== 'spectate') return;
    e.preventDefault();
    const max = BL.mode === 'spectate' && !(BL.spectate && BL.spectate.follow) ? 34 : 12;
    cam.dist = clamp(cam.dist * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, max);
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function placeCamera(tx, ty, tz, clampInside) {
    const cp = Math.cos(cam.pitch);
    let x = tx + Math.sin(cam.yaw) * cp * cam.dist;
    let y = ty + Math.sin(cam.pitch) * cam.dist;
    let z = tz + Math.cos(cam.yaw) * cp * cam.dist;
    if (clampInside) {
      x = clamp(x, -7.7, 7.7);
      z = clamp(z, -13.7, 13.7);
      if (Math.abs(tz) > 0.6 && Math.sign(z) !== Math.sign(tz)) z = Math.sign(tz) * 0.4;
      y = Math.max(y, 0.6);
    }
    camera.position.set(x, y, z);
    camera.lookAt(tx, ty, tz);
  }

  // ----- Keyboard -----
  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    if (isTyping()) return;
    keys.add(e.code);
    if (e.code === 'KeyE' && !e.repeat) tryInteract();
    if (BL.mode === 'play' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('focusin', () => { if (isTyping()) keys.clear(); });

  // ----- Touch joystick -----
  const joy = { x: 0, y: 0, id: null };
  const joyEl = $('#joy'), knob = $('#joy-knob');
  if (joyEl && knob) {
    const moveJoy = (e) => {
      const r = joyEl.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2);
      let dy = e.clientY - (r.top + r.height / 2);
      const max = r.width / 2;
      const len = Math.hypot(dx, dy);
      if (len > max) { dx *= max / len; dy *= max / len; }
      joy.x = dx / max;
      joy.y = dy / max;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    joyEl.addEventListener('pointerdown', (e) => {
      joy.id = e.pointerId;
      try { joyEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      moveJoy(e);
      e.preventDefault();
    });
    joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joy.id) moveJoy(e); });
    const endJoy = (e) => {
      if (e.pointerId !== joy.id) return;
      joy.id = null; joy.x = 0; joy.y = 0;
      knob.style.transform = '';
    };
    joyEl.addEventListener('pointerup', endJoy);
    joyEl.addEventListener('pointercancel', endJoy);
  }
  const btnE = $('#btn-e');
  if (btnE) btnE.addEventListener('click', () => tryInteract());

  // ----- Local player -----
  const me = { x: 0, z: 11, ry: Math.PI, init: false, moving: false };
  let sendAcc = 0, lastSentMoving = false, currentTarget = null;
  const keyHint = () => (matchMedia('(pointer: coarse)').matches ? 'Tap E' : 'Press E');

  function nearest(stage, escaped) {
    let best = null, bd = Infinity;
    TERMINALS.forEach(([x, z], i) => {
      const d = Math.hypot(me.x - x, me.z - z);
      if (d < INTERACT_DIST && d < bd) {
        bd = d;
        const st = escaped || i < stage ? '✅ solved' : i === stage ? '' : '🔒 locked';
        best = { kind: 'terminal', stage: i, text: `${keyHint()} · ${TERMINAL_NAMES[i]}${st ? ' (' + st + ')' : ''}` };
      }
    });
    if (stage >= 1) {
      CLUE_POS.forEach(([x, z], i) => {
        const d = Math.hypot(me.x - x, me.z - z);
        if (d < CLUE_DIST && d < bd) {
          bd = d;
          best = { kind: 'clue', i, text: `${keyHint()} · Inspect Crystal ${i + 1}` };
        }
      });
    }
        if (stage >= 5 && !escaped) {
      const searchedNow = (BL.team && BL.team.searched) || [];
      KEY_SPOTS.forEach(([x, z], i) => {
        const d = Math.hypot(me.x - x, me.z - z);
        if (d < CLUE_DIST && d < bd) {
          bd = d;
          best = { kind: 'crate', i, text: `${keyHint()} · Search Crate ${i + 1}${searchedNow.includes(i) ? ' (empty)' : ''}` };
        }
      });
    }
    return best;
  }

  function tryInteract() {
    if (BL.mode === 'play' && currentTarget && !BL.uiBlocking && typeof BL.interact === 'function') {
      BL.interact(currentTarget);
    }
  }

  function updatePlay(dt, t) {
    const s = BL.state, tv = BL.team;
    if (!s || !BL.me) return;
    let teamId = tv ? tv.teamId : null;
    if (teamId == null) {
      const mine = s.teams.find((tt) => tt.players.some((p) => p.id === BL.me.id));
      if (!mine) return;
      teamId = mine.id;
    }
    showRoom(teamId);

    const list = BL.positions || [];
    const selfE = list.find((p) => p.id === BL.me.id);
    const playing = s.phase === 'playing';
    if (selfE && (!me.init || !playing)) {
      me.x = selfE.x;
      me.z = selfE.z;
      me.ry = selfE.ry;
      me.init = true;
    }
    syncAvatars(list, BL.me.id);

    const stage = tv ? tv.stage : 0;
    const escaped = tv ? tv.escaped : false;
    let moving = false;

    if (me.init && playing && !BL.uiBlocking && !isTyping()) {
      let f = 0, r = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) r += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) r -= 1;
      f -= joy.y;
      r += joy.x;
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      let vx = fx * f + rx * r, vz = fz * f + rz * r;
      const len = Math.hypot(vx, vz);
      if (len > 0.08) {
        if (len > 1) { vx /= len; vz /= len; }
        const c = constrain(me, { x: me.x + vx * SPEED * dt, z: me.z + vz * SPEED * dt }, stage >= 1);
        me.x = c.x;
        me.z = c.z;
        me.ry = Math.atan2(vx, vz);
        moving = true;
      }
    }
    me.moving = moving;

    // Server correction if we drift too far from the authoritative position
    if (selfE && playing && Math.hypot(selfE.x - me.x, selfE.z - me.z) > 2.5) {
      me.x = selfE.x;
      me.z = selfE.z;
    }

    sendAcc += dt;
    if (sendAcc >= 0.066) {
      sendAcc = 0;
      if (playing && (moving || lastSentMoving) && typeof BL.sendMove === 'function') {
        BL.sendMove({ x: +me.x.toFixed(2), z: +me.z.toFixed(2), ry: +me.ry.toFixed(2), m: moving });
        lastSentMoving = moving;
      }
    }

    animateAvatars(dt, BL.me.id);
    if (me.init) placeCamera(me.x, 1.4, me.z, true);
        updateRoomVisuals(roomCache[teamId], stage, escaped, tv ? tv.clues.map((c) => c.i) : [], dt, t,
      tv ? (tv.searched || []) : [], tv ? tv.keySpot : null);

    currentTarget = playing && !BL.uiBlocking && me.init ? nearest(stage, escaped) : null;
    if (typeof BL.setPrompt === 'function') BL.setPrompt(currentTarget ? currentTarget.text : null);
  }

  // ----- Host spectator -----
  let lastFollow = null;
  function updateSpectate(dt, t) {
    const s = BL.state;
    if (!s || !BL.spectate) return;
    const id = BL.spectate.team;
    showRoom(id);
    const entry = (BL.posAll || []).find((e) => e && e.team === id);
    syncAvatars(entry ? entry.list : [], null);
    animateAvatars(dt, null);

    if (BL.spectate.follow !== lastFollow) {
      lastFollow = BL.spectate.follow;
      if (lastFollow) { cam.dist = 7; cam.pitch = 0.45; }
      else { cam.dist = 26; cam.pitch = 0.95; }
    }
    const fa = BL.spectate.follow ? avatars.get(BL.spectate.follow) : null;
    if (fa) {
      if (!drag) cam.yaw = lerpAngle(cam.yaw, fa.group.rotation.y + Math.PI, Math.min(1, dt * 2));
      placeCamera(fa.group.position.x, 1.4, fa.group.position.z, true);
    } else {
      placeCamera(0, 0.5, 0, false);
    }
    const ts = s.teams[id];
    const d = BL.hostDetail && BL.hostDetail[id];
    const found = d && d.clues ? d.clues.map((c) => c.i) : [];
       updateRoomVisuals(roomCache[id], ts ? ts.stage : 0, ts ? ts.escaped : false, found, dt, t,
      d && d.searched ? d.searched : [], d ? d.keySpot : null);
  }

  // ----- Trophy scene -----
  const trophyScene = new THREE.Scene();
  trophyScene.add(new THREE.AmbientLight(0xffffff, 0.6));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(3, 6, 5);
  trophyScene.add(keyLight);
  const rimA = new THREE.PointLight(0x8b5cf6, 40, 20, 2);
  rimA.position.set(-3, 3, -2);
  trophyScene.add(rimA);
  const rimB = new THREE.PointLight(0x00d4ff, 40, 20, 2);
  rimB.position.set(3, 1, -2);
  trophyScene.add(rimB);

  const trophy = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({
    color: 0xffd700, metalness: 1, roughness: 0.22, emissive: 0x553300, emissiveIntensity: 0.35, side: THREE.DoubleSide,
  });
  const profile = [[0, 0], [0.55, 0], [0.55, 0.12], [0.2, 0.2], [0.14, 0.5], [0.12, 0.9], [0.25, 1.05],
    [0.55, 1.3], [0.78, 1.7], [0.85, 2.2], [0.8, 2.25], [0.7, 1.75], [0.45, 1.35], [0, 1.25]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  trophy.add(new THREE.Mesh(new THREE.LatheGeometry(profile, 48), gold));
  [-1, 1].forEach((sx) => {
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 12, 32), gold);
    h.position.set(sx * 0.9, 1.75, 0);
    trophy.add(h);
  });
  const baseM = stdMat(0x101629, { metalness: 0.6, roughness: 0.3 });
  trophy.add(mesh(boxGeo(1.5, 0.4, 1.5), baseM, 0, -0.2, 0, false));
  const plateM = glowMat(0x00d4ff, 2);
  trophy.add(mesh(boxGeo(1.52, 0.06, 1.52), plateM, 0, -0.05, 0, false));
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.25), glowMat(0xffd700, 2.5));
  star.position.y = 2.7;
  trophy.add(star);
  trophy.position.y = 0.3;
  trophyScene.add(trophy);

  const CONF_N = 260;
  const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.16),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONF_N);
  const confData = [];
  const confCols = [0x00d4ff, 0x8b5cf6, 0xffd700, 0xff3b6b, 0x3ef0a0, 0xffffff];
  const tmpCol = new THREE.Color();
  for (let i = 0; i < CONF_N; i++) {
    confData.push({
      x: (Math.random() - 0.5) * 9, y: Math.random() * 8 - 1, z: (Math.random() - 0.5) * 5 - 1,
      v: 0.8 + Math.random() * 1.4, r: Math.random() * 6, rs: (Math.random() - 0.5) * 8,
    });
    tmpCol.setHex(confCols[i % confCols.length]);
    confetti.setColorAt(i, tmpCol);
  }
  if (confetti.instanceColor) confetti.instanceColor.needsUpdate = true;
  trophyScene.add(confetti);
  const dummy = new THREE.Object3D();

  function updateTrophy(dt, t) {
    trophy.rotation.y += dt * 0.8;
    star.rotation.y += dt * 2;
    star.rotation.x += dt;
    const s = BL.state;
    if (s && s.rankings && s.rankings.length) {
      const w = s.teams[s.rankings[0]];
      if (w) { plateM.color.set(w.color); plateM.emissive.set(w.color); }
    }
    confData.forEach((d, i) => {
      d.y -= d.v * dt;
      d.r += d.rs * dt;
      if (d.y < -2) d.y = 6.5;
      dummy.position.set(d.x + Math.sin(t + i) * 0.2, d.y, d.z);
      dummy.rotation.set(d.r, d.r * 0.7, 0);
      dummy.updateMatrix();
      confetti.setMatrixAt(i, dummy.matrix);
    });
    confetti.instanceMatrix.needsUpdate = true;
    camera.position.set(0, 1.8, 7);
    camera.lookAt(0, 0.3, 0);
  }

  // ----- Resize -----
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  // ----- Mode changes -----
  let prevMode = null;
  function onModeChange(mode) {
    if (mode === 'play') {
      cam.yaw = 0; cam.pitch = 0.38; cam.dist = 6.5;
      me.init = false;
      lastSentMoving = false;
      clearAvatars();
    } else if (mode === 'spectate') {
      cam.yaw = 0.6; cam.pitch = 0.95; cam.dist = 26;
      lastFollow = null;
      clearAvatars();
    } else {
      clearAvatars();
    }
    if (mode !== 'play' && typeof BL.setPrompt === 'function') BL.setPrompt(null);
  }

  // ----- Render loop -----
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const mode = BL.mode || 'lobby';
    if (mode !== prevMode) { onModeChange(mode); prevMode = mode; }

    try {
      if (mode === 'play' && BL.role === 'player') {
        updatePlay(dt, t);
        renderer.render(roomScene, camera);
      } else if (mode === 'spectate') {
        updateSpectate(dt, t);
        renderer.render(roomScene, camera);
      } else if (mode === 'trophy') {
        updateTrophy(dt, t);
        renderer.render(trophyScene, camera);
      } else {
        updateLobby(t);
        renderer.render(lobbyScene, camera);
      }
    } catch (err) {
      console.error('Render error:', err);
    }
  }
  animate();
}
// ===== END OF game.js =====
