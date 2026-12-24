/* BRAIN LOCKDOWN 3D — 3D layer: lobby background, five themed rooms, avatars,
   third-person movement, interaction, host spectator camera, 3D trophy. */
import * as THREE from 'three';

const BL = (window.BL = window.BL || {});
const canvas = document.getElementById('bg');

// Must match server.js
const ROOM = { minX: -7.3, maxX: 7.3, minZ: -13.3, maxZ: 13.3, doorHalf: 1.1, wallHalf: 0.5 };
const CLUE_POS = [[6, -12], [-6.4, -1.8], [5.8, -7.8], [-2.5, -12.4]];
const TERMINALS = [[-4.5, 3.5], [-5.2, -5], [5.2, -4], [0, -8.5], [3.2, -12.2]];
const TERMINAL_NAMES = ['NUMBER LOCK', 'MEMORY WALL', 'LOGIC TERMINAL', 'SECRET CODE', 'EXIT CONSOLE'];
const SPEED = 4.5;
const INTERACT_DIST = 2.2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function constrain(prev, next, doorOpen) {
  const x = clamp(next.x, ROOM.minX, ROOM.maxX);
  let z = clamp(next.z, ROOM.minZ, ROOM.maxZ);
  const prevSide = prev.z >= 0 ? 1 : -1;
  const inGap = Math.abs(x) < ROOM.doorHalf;
  if (Math.abs(z
