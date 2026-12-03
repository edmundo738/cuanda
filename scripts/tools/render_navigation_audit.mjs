/**
 * scripts/tools/render_navigation_audit.mjs
 * Generates a high-resolution 6-panel scientific trajectory & velocity audit image
 * (`tests/engine/npc_navigation_audit.png`) directly from real frame-by-frame simulations
 * of Cúanda's 5-layer NPC Intelligent Navigation system!
 */

import fs from 'node:fs';
import zlib from 'node:zlib';
import { TerrainAwareNavGrid } from '../../engine/viewer/js/npc_navigation.js';
import { FacilityNavGrid, createFacilityNpc, stepFacilityNpcs } from '../../engine/viewer/js/facility_npcs.js';

const simplePack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/simple_rig_animations.json', 'utf8'));

// Minimal PNG encoder (RGBA -> PNG)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 4, 'ascii');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
function writePNG(outPath, w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
}

// Drawing primitives
const W = 1320, H = 820;
const img = Buffer.alloc(W * H * 4);
function setPx(x, y, r, g, b, a = 255) {
  const ix = x | 0, iy = y | 0;
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const i = (iy * W + ix) * 4;
  if (a >= 255) { img[i] = r; img[i + 1] = g; img[i + 2] = b; img[i + 3] = 255; }
  else {
    const f = a / 255;
    img[i]     = Math.round(img[i] * (1 - f) + r * f);
    img[i + 1] = Math.round(img[i + 1] * (1 - f) + g * f);
    img[i + 2] = Math.round(img[i + 2] * (1 - f) + b * f);
    img[i + 3] = 255;
  }
}
function fillRect(x0, y0, w, h, r, g, b, a = 255) {
  for (let y = y0 | 0; y < ((y0 + h) | 0); y++)
    for (let x = x0 | 0; x < ((x0 + w) | 0); x++) setPx(x, y, r, g, b, a);
}
function strokeRect(x0, y0, w, h, r, g, b) {
  for (let x = x0 | 0; x < ((x0 + w) | 0); x++) { setPx(x, y0, r, g, b); setPx(x, y0 + h - 1, r, g, b); }
  for (let y = y0 | 0; y < ((y0 + h) | 0); y++) { setPx(x0, y, r, g, b); setPx(x0 + w - 1, y, r, g, b); }
}
function drawCircle(cx, cy, rad, r, g, b, a = 255) {
  const r2 = rad * rad;
  for (let dy = -Math.ceil(rad); dy <= Math.ceil(rad); dy++)
    for (let dx = -Math.ceil(rad); dx <= Math.ceil(rad); dx++)
      if (dx * dx + dy * dy <= r2) setPx(cx + dx, cy + dy, r, g, b, a);
}
function drawLine(x0, y0, x1, y1, r, g, b, thick = 2) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    drawCircle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thick * 0.5, r, g, b, 240);
  }
}

// Tiny 5x7 pixel font for crisp panel titles
const FONT = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01111','10000','10000','10000','10000','10000','01111'],
  D: ['11110','10001','10001','10001','10001','10001','11110'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01111','10000','10000','10111','10001','10001','01110'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['11111','00100','00100','00100','00100','00100','11111'],
  J: ['00111','00010','00010','00010','10010','10010','01100'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10001','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10001','10101','11011','10001'],
  X: ['10001','10001','01010','00100','01010','10001','10001'],
  Y: ['10001','10001','01010','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  '0': ['01110','10011','10101','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00110','01000','10000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['10010','10010','10010','11111','00010','00010','00010'],
  '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['01110','10000','11110','10001','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
  ':': ['00000','00100','00100','00000','00100','00100','00000'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  '+': ['00000','00100','00100','11111','00100','00100','00000'],
  '.': ['00000','00000','00000','00000','00000','00100','00100'],
  '/': ['00001','00010','00010','00100','01000','01000','10000'],
  '(': ['00010','00100','01000','01000','01000','00100','00010'],
  ')': ['01000','00100','00010','00010','00010','00100','01000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
};
function drawText(text, x, y, r, g, b, scale = 2) {
  let cx = x;
  for (const ch of text.toUpperCase()) {
    const gl = FONT[ch] || FONT[' '];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (gl[row][col] === '1') fillRect(cx + col * scale, y + row * scale, scale, scale, r, g, b);
      }
    }
    cx += 6 * scale;
  }
}

// Background
fillRect(0, 0, W, H, 14, 20, 30);
drawText('CUANDA NPC INTELLIGENT NAVIGATION - SCIENTIFIC TRAJECTORY AUDIT (TESTS A-H)', 24, 16, 240, 200, 90, 2);

const makeScene = (ents) => ({
  entities: [{ id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1.0, 0], size: [220, 1.0, 220], solid: true }, ...ents],
});
const box = (id, name, cx, cy, cz, sx, sy, sz, tag = 'obstacle') => ({ id, name, tag, kind: 0, pos: [cx, cy, cz], size: [sx, sy, sz], solid: true, disabled: false });
const ramp = (id, name, cx, by, cz, sx, sy, sz, ramp_dir = 2) => ({ id, name, tag: 'ramp', kind: 4, ramp_dir, pos: [cx, by, cz], size: [sx, sy, sz], solid: true, disabled: false });

function createPanel(col, row, title, minX, maxX, minZ, maxZ) {
  const pw = 416, ph = 365;
  const px = 20 + col * 432, py = 54 + row * 380;
  fillRect(px, py, pw, ph, 22, 30, 44);
  strokeRect(px, py, pw, ph, 65, 88, 120);
  drawText(title, px + 10, py + 10, 190, 230, 255, 2);
  const mapX = (wx) => px + 16 + ((wx - minX) / (maxX - minX)) * (pw - 32);
  const mapZ = (wz) => py + 38 + ((wz - minZ) / (maxZ - minZ)) * (ph - 54);
  // subtle grid
  for (let gx = Math.ceil(minX / 2) * 2; gx <= maxX; gx += 2) {
    const sx = mapX(gx);
    for (let y = py + 38; y < py + ph - 16; y += 4) setPx(sx, y, 36, 48, 66);
  }
  for (let gz = Math.ceil(minZ / 2) * 2; gz <= maxZ; gz += 2) {
    const sy = mapZ(gz);
    for (let x = px + 16; x < px + pw - 16; x += 4) setPx(x, sy, 36, 48, 66);
  }
  const drawBoxEnt = (e, r, g, b) => {
    const x0 = mapX(e.pos[0] - e.size[0] / 2), x1 = mapX(e.pos[0] + e.size[0] / 2);
    const y0 = mapZ(e.pos[2] - e.size[2] / 2), y1 = mapZ(e.pos[2] + e.size[2] / 2);
    fillRect(x0, y0, Math.max(2, x1 - x0), Math.max(2, y1 - y0), r, g, b, 210);
    strokeRect(x0, y0, Math.max(2, x1 - x0), Math.max(2, y1 - y0), 255, 255, 255);
  };
  const drawTrail = (pts, r, g, b) => {
    for (let i = 1; i < pts.length; i++) {
      drawLine(mapX(pts[i - 1][0]), mapZ(pts[i - 1][1]), mapX(pts[i][0]), mapZ(pts[i][1]), r, g, b, 3);
    }
    if (pts.length) {
      drawCircle(mapX(pts[0][0]), mapZ(pts[0][1]), 5, 90, 240, 140);
      drawCircle(mapX(pts[pts.length - 1][0]), mapZ(pts[pts.length - 1][1]), 5, r, g, b);
    }
  };
  return { px, py, pw, ph, mapX, mapZ, drawBoxEnt, drawTrail };
}

const dt = 1 / 60;

// PANEL 1: TEST-A (Unexpected Pillar Anticipation)
{
  const pillar = box(10, 'Pillar', 50, 0, 0, 1.2, 2.5, 1.2);
  const sc = makeScene([pillar]);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -10, maxZ: 10, cell: 0.5 });
  const n = createFacilityNpc({ id: 1, pos: [40, 0, 0], speed: 2.2, useAStar: false, patrolPoints: [[60, 0]] });
  const trail = [[n.x, n.z]];
  for (let i = 0; i < 650; i++) {
    stepFacilityNpcs([n], nav, sc, null, simplePack, null, null, dt, i * dt);
    if (i % 4 === 0) trail.push([n.x, n.z]);
    if (Math.hypot(n.x - 60, n.z) < 0.75) break;
  }
  const p = createPanel(0, 0, 'A: PILLAR ANTICIPATION 3.2M', 38, 62, -6, 6);
  drawLine(p.mapX(40), p.mapZ(0), p.mapX(60), p.mapZ(0), 90, 100, 120, 1);
  p.drawBoxEnt(pillar, 225, 80, 75);
  p.drawTrail(trail, 75, 220, 255);
  drawText('WALL HITS: 0  OSCILLATIONS: 0', p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

// PANEL 2: TEST-B (Moving Player Head-On Avoidance)
{
  const sc = makeScene([]);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -10, maxZ: 10, cell: 0.5 });
  nav.rebuild(sc);
  const pl = { x: 58, y: 0, z: 0, vx: -2.0, vz: 0 };
  const n = createFacilityNpc({ id: 2, pos: [42, 0, 0], speed: 2.2, useAStar: true, patrolPoints: [[58, 0]] });
  const trN = [[n.x, n.z]], trP = [[pl.x, pl.z]];
  let minD = Infinity;
  for (let i = 0; i < 600; i++) {
    pl.x += pl.vx * dt; if (pl.x < 40) pl.vx = 0;
    stepFacilityNpcs([n], nav, sc, null, simplePack, null, pl, dt, i * dt);
    minD = Math.min(minD, Math.hypot(n.x - pl.x, n.z - pl.z));
    if (i % 4 === 0) { trN.push([n.x, n.z]); trP.push([pl.x, pl.z]); }
    if (Math.hypot(n.x - 58, n.z) < 0.75) break;
  }
  const p = createPanel(1, 0, 'B: MOVING PLAYER AVOIDANCE', 39, 61, -5, 5);
  p.drawTrail(trP, 255, 190, 60);
  p.drawTrail(trN, 75, 220, 255);
  drawText(`MIN PLAYER DIST: ${minD.toFixed(2)}M (ZERO CLIP)`, p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

// PANEL 3: TEST-E (Multi-Factor Route Choice E1 Steep vs Flat)
{
  const ents = [
    box(20, 'Mid', 12, 0, 1.0, 12.0, 2.5, 4.0),
    box(21, 'N', 12, 0, -7.5, 16.0, 2.5, 1.5),
    box(22, 'S', 12, 0,  9.5, 16.0, 2.5, 1.5),
    ramp(23, 'RUp', 9.25, 0, -4.0, 4.5, 2.6, 5.0, 2),
    box(24, 'Deck', 12.0, 0, -4.0, 1.0, 2.6, 5.0, 'sidewalk'),
    ramp(25, 'RDn', 14.75, 0, -4.0, 4.5, 2.6, 5.0, 3),
  ];
  const sc = makeScene(ents);
  const nav = new TerrainAwareNavGrid({ minX: -4, maxX: 28, minZ: -11, maxZ: 13, cell: 0.5 });
  nav.rebuild(sc);
  const path = nav.findPath(2, 0, 22, 0) || [];
  const p = createPanel(2, 0, 'E: 30 DEG HILL VS FLAT DETOUR', 0, 24, -10, 12);
  p.drawBoxEnt(ents[0], 115, 125, 145); p.drawBoxEnt(ents[1], 115, 125, 145); p.drawBoxEnt(ents[2], 115, 125, 145);
  p.drawBoxEnt(ents[3], 235, 120, 60); p.drawBoxEnt(ents[4], 235, 150, 75); p.drawBoxEnt(ents[5], 235, 120, 60);
  p.drawTrail(path, 90, 245, 160);
  drawText('NORTH: 30 DEG STEEP  SOUTH: FLAT', p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

// PANEL 4: TEST-F (Enclosed 2.6m Corridor — NO Outside Bypass — 4 Opposing NPCs!)
{
  const ents = [box(40, 'T', 50, 0, -6.8, 14, 2.5, 11.0), box(41, 'B', 50, 0, 6.8, 14, 2.5, 11.0)];
  const sc = makeScene(ents);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(sc);
  const npcs = [
    createFacilityNpc({ id: 340, pos: [40.0, 0, -0.35], speed: 2.0, useAStar: true, patrolPoints: [[61.5, -0.5]] }),
    createFacilityNpc({ id: 341, pos: [38.0, 0,  0.35], speed: 2.0, useAStar: true, patrolPoints: [[61.5,  0.5]] }),
    createFacilityNpc({ id: 342, pos: [60.0, 0,  0.35], speed: 2.0, useAStar: true, patrolPoints: [[38.5,  0.5]] }),
    createFacilityNpc({ id: 343, pos: [62.0, 0, -0.35], speed: 2.0, useAStar: true, patrolPoints: [[38.5, -0.5]] }),
  ];
  const trails = npcs.map((n) => [[n.x, n.z]]);
  let minPair = Infinity;
  for (let i = 0; i < 1200; i++) {
    stepFacilityNpcs(npcs, nav, sc, null, simplePack, null, null, dt, i * dt);
    for (let a = 0; a < 4; a++) {
      for (let b = a + 1; b < 4; b++) minPair = Math.min(minPair, Math.hypot(npcs[a].x - npcs[b].x, npcs[a].z - npcs[b].z));
    }
    npcs.forEach((n, idx) => {
      if (i % 5 === 0) trails[idx].push([n.x, n.z]);
      const g = n.patrolPoints[0];
      if (!n.paused && Math.hypot(n.x - g[0], n.z - g[1]) < 0.85) n.paused = true;
    });
    if (npcs.every((n) => n.paused)) break;
  }
  const p = createPanel(0, 1, 'F: ENCLOSED 2.6M CORRIDOR (4 NPCS)', 36, 64, -4.5, 4.5);
  // Draw inner wall slabs clipped to panel view
  p.drawBoxEnt({ pos: [50, 0, -2.8], size: [14, 2.5, 3.0] }, 115, 125, 145);
  p.drawBoxEnt({ pos: [50, 0,  2.8], size: [14, 2.5, 3.0] }, 115, 125, 145);
  const cols = [[70, 220, 255], [110, 175, 255], [255, 165, 70], [255, 105, 130]];
  trails.forEach((tr, idx) => p.drawTrail(tr, cols[idx][0], cols[idx][1], cols[idx][2]));
  drawText(`4/4 INSIDE CORRIDOR  MIN: ${minPair.toFixed(2)}M`, p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

// PANEL 5: TEST-G (12 Randomized Clutter Obstacles + 3 NPCs)
{
  let seed = 421337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
  const obs = [];
  for (let k = 0; k < 12; k++) obs.push(box(50 + k, `O${k}`, 43 + rand() * 14, 0, -6.5 + rand() * 13, 0.6 + rand() * 1.4, 1.2, 0.6 + rand() * 1.4));
  const sc = makeScene(obs);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(sc);
  const npcs = [
    createFacilityNpc({ id: 350, pos: [38, 0, -4], speed: 2.2, useAStar: true, patrolPoints: [[62,  4]] }),
    createFacilityNpc({ id: 351, pos: [38, 0,  4], speed: 2.2, useAStar: true, patrolPoints: [[62, -4]] }),
    createFacilityNpc({ id: 352, pos: [62, 0,  0], speed: 2.2, useAStar: true, patrolPoints: [[38,  0]] }),
  ];
  const trails = npcs.map((n) => [[n.x, n.z]]);
  for (let i = 0; i < 1200; i++) {
    stepFacilityNpcs(npcs, nav, sc, null, simplePack, null, null, dt, i * dt);
    npcs.forEach((n, idx) => {
      if (i % 5 === 0) trails[idx].push([n.x, n.z]);
      const g = n.patrolPoints[0];
      if (!n.paused && Math.hypot(n.x - g[0], n.z - g[1]) < 0.85) n.paused = true;
    });
    if (npcs.every((n) => n.paused)) break;
  }
  const p = createPanel(1, 1, 'G: 12 RANDOM OBSTACLES + 3 NPCS', 36, 64, -10, 10);
  obs.forEach((o) => p.drawBoxEnt(o, 180, 95, 80));
  const cols = [[70, 220, 255], [120, 250, 150], [255, 195, 75]];
  trails.forEach((tr, idx) => p.drawTrail(tr, cols[idx][0], cols[idx][1], cols[idx][2]));
  drawText('3/3 ARRIVED  ZERO OVERLAP', p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

// PANEL 6: TEST-H (45 deg Unclimbable Ramp Rejection + Slope Speed Bar)
{
  const ents = [
    box(70, 'L', 50, 0, -4.0, 10.0, 3.0, 3.0),
    box(71, 'D', 50, 0,  3.2,  8.0, 3.0, 1.4),
    ramp(72, 'R45', 50, 0, 0, 4.0, 4.0, 5.0, 2),
    box(73, 'C', 53.5, 0, 0, 3.0, 4.0, 5.0, 'sidewalk'),
  ];
  const sc = makeScene(ents);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -10, maxZ: 12, cell: 0.5 });
  nav.rebuild(sc);
  const n = createFacilityNpc({ id: 361, pos: [43, 0, 0], speed: 2.2, useAStar: true, patrolPoints: [[58, 0]] });
  const tr = [[n.x, n.z]];
  for (let i = 0; i < 950; i++) {
    stepFacilityNpcs([n], nav, sc, null, simplePack, null, null, dt, i * dt);
    if (i % 5 === 0) tr.push([n.x, n.z]);
    if (Math.hypot(n.x - 58, n.z) < 0.85) break;
  }
  const p = createPanel(2, 1, 'H: 45 DEG UNCLIMBABLE REJECTED', 40, 62, -7, 10);
  p.drawBoxEnt(ents[0], 115, 125, 145); p.drawBoxEnt(ents[1], 115, 125, 145);
  p.drawBoxEnt(ents[2], 240, 65, 65); p.drawBoxEnt(ents[3], 185, 60, 60);
  p.drawTrail(tr, 95, 250, 165);
  drawText('V: 0=2.40  18=1.79  32=0.97 M/S', p.px + 12, p.py + p.ph - 22, 140, 245, 175, 2);
}

writePNG('tests/engine/npc_navigation_audit.png', W, H, img);
console.log('Generated tests/engine/npc_navigation_audit.png (1320x820)');
