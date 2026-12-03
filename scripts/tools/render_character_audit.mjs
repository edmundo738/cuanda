#!/usr/bin/env node
// Production Character Audit Renderer — Neutral Studio Clay Orthographics, Close-Ups, Wireframe, Skeleton & Rig Stress Matrix
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildHumanBaseMesh,
  evaluateSkinnedMesh,
  auditBaseMesh,
  BONE_PARENTS,
} from '../../engine/viewer/js/human_base_mesh.js';
import { mat4 } from '../../engine/viewer/js/math.js';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writePng(filepath, W, H, rgb) {
  const chunk = (tag, data) => {
    const t = Buffer.from(tag);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const scan = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    scan[y * (W * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, y * W * 3, W * 3).copy(scan, y * (W * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(scan, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(filepath), { recursive: true });
  fs.writeFileSync(filepath, png);
}

function createCanvas(W, H, bg = [42, 48, 56]) {
  const rgb = new Uint8Array(W * H * 3);
  const zbuf = new Float32Array(W * H).fill(-1e9);
  for (let i = 0; i < W * H; i++) {
    rgb[i * 3] = bg[0]; rgb[i * 3 + 1] = bg[1]; rgb[i * 3 + 2] = bg[2];
  }
  return { W, H, rgb, zbuf };
}

function drawLine(canv, x0, y0, x1, y1, col, thickness = 1) {
  const { W, H, rgb } = canv;
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = Math.round(x0 + (x1 - x0) * t);
    const py = Math.round(y0 + (y1 - y0) * t);
    for (let dy = -thickness + 1; dy < thickness; dy++) {
      for (let dx = -thickness + 1; dx < thickness; dx++) {
        const xx = px + dx, yy = py + dy;
        if (xx >= 0 && xx < W && yy >= 0 && yy < H) {
          const i = (yy * W + xx) * 3;
          rgb[i] = col[0]; rgb[i + 1] = col[1]; rgb[i + 2] = col[2];
        }
      }
    }
  }
}

function drawCircle(canv, cx, cy, r, col) {
  const { W, H, rgb } = canv;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r * r) {
        const xx = Math.round(cx + dx), yy = Math.round(cy + dy);
        if (xx >= 0 && xx < W && yy >= 0 && yy < H) {
          const i = (yy * W + xx) * 3;
          rgb[i] = col[0]; rgb[i + 1] = col[1]; rgb[i + 2] = col[2];
        }
      }
    }
  }
}

// Neutral clay studio shading (key + fill + rim — reveals EVERY surface & silhouette flaw honestly!)
const keyL = [0.42, 0.72, 0.55];
const fillL = [-0.65, 0.25, 0.72];
const norm3 = (v) => { const l = Math.hypot(...v) || 1; return [v[0]/l, v[1]/l, v[2]/l]; };
const K = norm3(keyL), F = norm3(fillL);

function renderClayMesh(canv, rig, pose, opts) {
  const {
    yaw = Math.PI, pitch = 0, cx = 200, baseY = 480, scale = 250,
    focusX = 0, focusY = 0, focusZ = 0,
    wireframe = false, skeleton = false, clayColor = [0.74, 0.73, 0.71],
    creaseDeg = 64, clip = null,
  } = opts;

  const ev = evaluateSkinnedMesh(rig, pose, creaseDeg);
  const rot = mat4.mul(mat4.rotateX(pitch), mat4.rotateY(yaw));

  const xformPt = (x, y, z) => {
    const px = x - focusX, py = y - focusY, pz = z - focusZ;
    return [
      rot[0]*px + rot[4]*py + rot[8]*pz,
      rot[1]*px + rot[5]*py + rot[9]*pz,
      rot[2]*px + rot[6]*py + rot[10]*pz,
    ];
  };
  const xformN = (x, y, z) => {
    const nx = rot[0]*x + rot[4]*y + rot[8]*z;
    const ny = rot[1]*x + rot[5]*y + rot[9]*z;
    const nz = rot[2]*x + rot[6]*y + rot[10]*z;
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx/l, ny/l, nz/l];
  };

  const { W, H, rgb, zbuf } = canv;
  const xLo = clip ? Math.max(0, clip[0]) : 0;
  const yLo = clip ? Math.max(0, clip[1]) : 0;
  const xHi = clip ? Math.min(W - 1, clip[2]) : (W - 1);
  const yHi = clip ? Math.min(H - 1, clip[3]) : (H - 1);
  const tris = rig.tris;

  for (let t = 0; t < tris.length; t++) {
    const tr = tris[t];
    const ia = tr.a * 3, ib = tr.b * 3, ic = tr.c * 3;
    const a = xformPt(ev.pos[ia], ev.pos[ia+1], ev.pos[ia+2]);
    const b = xformPt(ev.pos[ib], ev.pos[ib+1], ev.pos[ib+2]);
    const c = xformPt(ev.pos[ic], ev.pos[ic+1], ev.pos[ic+2]);

    const ax = cx + a[0]*scale, ay = baseY - a[1]*scale, az = a[2];
    const bx = cx + b[0]*scale, by = baseY - b[1]*scale, bz = b[2];
    const cxp = cx + c[0]*scale, cyp = baseY - c[1]*scale, cz = c[2];
    const area = (bx - ax)*(cyp - ay) - (by - ay)*(cxp - ax);
    if (area >= 0) continue; // CCW backface cull

    const o = t * 9;
    const na = xformN(ev.cornerNorm[o],   ev.cornerNorm[o+1], ev.cornerNorm[o+2]);
    const nb = xformN(ev.cornerNorm[o+3], ev.cornerNorm[o+4], ev.cornerNorm[o+5]);
    const nc = xformN(ev.cornerNorm[o+6], ev.cornerNorm[o+7], ev.cornerNorm[o+8]);

    const minX = Math.max(xLo, Math.floor(Math.min(ax, bx, cxp)));
    const maxX = Math.min(xHi, Math.ceil(Math.max(ax, bx, cxp)));
    const minY = Math.max(yLo, Math.floor(Math.min(ay, by, cyp)));
    const maxY = Math.min(yHi, Math.ceil(Math.max(ay, by, cyp)));

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const w0 = ((bx - ax)*(py - ay) - (by - ay)*(px - ax)) / area; // weight of c
        const w1 = ((cxp - bx)*(py - by) - (cyp - by)*(px - bx)) / area; // weight of a
        const w2 = 1 - w0 - w1; // weight of b
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          const z = w0*cz + w1*az + w2*bz;
          const pi = py * W + px;
          if (z > zbuf[pi]) {
            zbuf[pi] = z;
            // Interpolated smooth-crease clay normal!
            let nx = w1*na[0] + w2*nb[0] + w0*nc[0];
            let ny = w1*na[1] + w2*nb[1] + w0*nc[1];
            let nz = w1*na[2] + w2*nb[2] + w0*nc[2];
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;

            const kDot = Math.max(0, nx*K[0] + ny*K[1] + nz*K[2]);
            const fDot = Math.max(0, nx*F[0] + ny*F[1] + nz*F[2]);
            const rim = Math.pow(1 - Math.max(0, nz), 2.8) * 0.14;
            const amb = 0.24 + 0.12 * (ny * 0.5 + 0.5);
            const lit = amb + kDot * 0.68 + fDot * 0.22;

            let r = clayColor[0] * lit + rim * 0.7;
            let g = clayColor[1] * lit + rim * 0.8;
            let bl = clayColor[2] * lit + rim * 0.9;

            if (wireframe && (w0 < 0.045 || w1 < 0.045 || w2 < 0.045)) {
              r *= 0.28; g *= 0.34; bl *= 0.42;
            }
            if (skeleton) {
              r *= 0.55; g *= 0.58; bl *= 0.62;
            }

            rgb[pi*3]     = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, r), 1/2.15) * 255)));
            rgb[pi*3 + 1] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, g), 1/2.15) * 255)));
            rgb[pi*3 + 2] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, bl), 1/2.15) * 255)));
          }
        }
      }
    }
  }

  if (skeleton) {
    const pts = ev.worldJoints.map((j) => {
      const p = xformPt(j[0], j[1], j[2]);
      return [cx + p[0]*scale, baseY - p[1]*scale];
    });
    for (let b = 1; b < pts.length; b++) {
      const pIdx = BONE_PARENTS[b];
      if (pIdx >= 0) drawLine(canv, pts[pIdx][0], pts[pIdx][1], pts[b][0], pts[b][1], [255, 196, 56], 2);
    }
    for (let b = 0; b < pts.length; b++) {
      drawCircle(canv, pts[b][0], pts[b][1], 4, b === 0 ? [255, 80, 80] : [80, 235, 255]);
    }
  }
}

// =========================================================================
// BUILD, AUDIT METROLOGY, AND RENDER ALL 3 INSPECTION SHEETS!
// =========================================================================
const female = buildHumanBaseMesh('female');
const male   = buildHumanBaseMesh('male');

const femAudit  = auditBaseMesh(female);
const maleAudit = auditBaseMesh(male);
console.log('=== ANATOMICAL METROLOGY & MANIFOLD AUDIT ===');
console.table([femAudit, maleAudit]);

const outDir = path.resolve('tests/engine/character_audit');

// Sheet 1: Neutral Clay Orthographics (Front, Side, Back, 3/4 for Female & Male + 7.5-head proportion grid!)
{
  const c = createCanvas(1440, 540, [44, 50, 58]);
  const scale = 265, baseY = 505;
  // Horizontal proportion lines every 1 head height (0.23m)
  for (let h = 0; h <= 8; h++) {
    const y = Math.round(baseY - h * 0.23 * scale);
    if (y >= 10 && y < c.H - 10) drawLine(c, 0, y, c.W - 1, y, h === 0 ? [95, 105, 118] : [58, 66, 76], 1);
  }
  const rest = {};
  // Female: Front, Side, Back, 3/4
  renderClayMesh(c, female, rest, { yaw: Math.PI,        cx: 105,  baseY, scale });
  renderClayMesh(c, female, rest, { yaw: Math.PI * 0.5,  cx: 270,  baseY, scale });
  renderClayMesh(c, female, rest, { yaw: 0,              cx: 435,  baseY, scale });
  renderClayMesh(c, female, rest, { yaw: Math.PI * 0.78, cx: 615,  baseY, scale });
  // Vertical divider
  drawLine(c, 720, 0, 720, c.H - 1, [80, 92, 106], 2);
  // Male: Front, Side, Back, 3/4
  renderClayMesh(c, male,   rest, { yaw: Math.PI,        cx: 825,  baseY, scale });
  renderClayMesh(c, male,   rest, { yaw: Math.PI * 0.5,  cx: 995,  baseY, scale });
  renderClayMesh(c, male,   rest, { yaw: 0,              cx: 1165, baseY, scale });
  renderClayMesh(c, male,   rest, { yaw: Math.PI * 0.78, cx: 1340, baseY, scale });
  writePng(path.join(outDir, '01_clay_orthographics.png'), c.W, c.H, c.rgb);
}

// Sheet 2: Close-Ups (Head Front, Head Profile, Shoulders/Neck, Hand, Foot) + Wireframe + 19-Bone Skeleton
{
  const c = createCanvas(1470, 520, [44, 50, 58]);
  const rest = {};
  const pw = 210;
  const clipBox = (idx) => [idx * pw + 2, 2, (idx + 1) * pw - 2, c.H - 2];

  // 0. Female Head Front close-up
  renderClayMesh(c, female, rest, { yaw: Math.PI,        cx: pw*0.5, baseY: 270, scale: 1050, focusY: 1.54, clip: clipBox(0) });
  // 1. Female Head Profile close-up
  renderClayMesh(c, female, rest, { yaw: Math.PI * 0.5,  cx: pw*1.5, baseY: 270, scale: 1050, focusY: 1.54, clip: clipBox(1) });
  // 2. Shoulders/Trapezius/Neck close-up (Male)
  renderClayMesh(c, male,   rest, { yaw: Math.PI * 0.90, cx: pw*2.5, baseY: 310, scale: 620,  focusY: 1.40, clip: clipBox(2) });
  // 3. Right Hand close-up (isolated with arm splayed slightly out so thumb & fingers read cleanly!)
  renderClayMesh(c, female, { rSplayZ: 0.42 }, { yaw: Math.PI * 0.65, cx: pw*3.5, baseY: 270, scale: 1200, focusX: 0.48, focusY: 0.87, focusZ: -0.02, clip: clipBox(3) });
  // 4. Right Foot close-up (Male, side 3/4 showing full heel -> arch -> rounded toes!)
  renderClayMesh(c, male,   rest, { yaw: Math.PI * 0.56, cx: pw*4.5, baseY: 345, scale: 620,  focusX: 0.09, focusY: 0.05, focusZ: -0.05, clip: clipBox(4) });
  // 5. Full Wireframe (Female)
  renderClayMesh(c, female, rest, { yaw: Math.PI * 0.88, cx: pw*5.5, baseY: 495, scale: 265,  wireframe: true, clip: clipBox(5) });
  // 6. 19-Bone Skeleton Overlay (Male)
  renderClayMesh(c, male,   rest, { yaw: Math.PI,        cx: pw*6.5, baseY: 495, scale: 265,  skeleton: true,  clip: clipBox(6) });

  for (let i = 1; i < 7; i++) drawLine(c, i * pw, 0, i * pw, c.H - 1, [74, 84, 98], 2);
  writePng(path.join(outDir, '02_closeups_wire_skeleton.png'), c.W, c.H, c.rgb);
}

// Sheet 3: Extreme Rig Deformation Matrix (6 Stress Poses!)
{
  const c = createCanvas(1440, 520, [44, 50, 58]);
  const scale = 235, baseY = 485;
  // 1. Arms Raised Overhead 140 deg (clavicle + shoulder socket stress!)
  renderClayMesh(c, female, { lSplayZ: 2.35, rSplayZ: 2.35, lElbowX: 0.25, rElbowX: 0.25 }, { yaw: Math.PI * 0.92, cx: 120, baseY, scale });
  // 2. T-Pose Lateral 75 deg + Elbows Bent 110 deg (shoulder + elbow crease stress!)
  renderClayMesh(c, male,   { lSplayZ: 1.25, rSplayZ: 1.25, lElbowX: 1.85, rElbowX: 1.85 }, { yaw: Math.PI * 0.85, cx: 365, baseY, scale });
  // 3. Arms Crossed Forward + Head Turned 40 deg
  renderClayMesh(c, female, { lUpperX: 1.05, rUpperX: 1.05, lSplayZ: -0.35, rSplayZ: -0.35, lElbowX: 1.35, rElbowX: 1.35, headYaw: 0.65, headPitch: -0.15 }, { yaw: Math.PI * 0.82, cx: 605, baseY, scale });
  // 4. Seated 90 deg Chair Pose (hips + groin + 3-loop knees!)
  renderClayMesh(c, female, { hipDY: -0.34, lThighX: 1.50, rThighX: 1.50, lKneeX: -1.46, rKneeX: -1.46, lUpperX: 0.48, rUpperX: 0.48, lElbowX: 0.82, rElbowX: 0.82 }, { yaw: Math.PI * 0.62, cx: 835, baseY, scale });
  // 5. Deep Stride / Running Gait + Counter-Twist
  renderClayMesh(c, male,   { pelvisYaw: 0.16, chestYaw: -0.22, lThighX: 0.72, rThighX: -0.62, lKneeX: -0.20, rKneeX: -0.95, lUpperX: -0.58, rUpperX: 0.68, lElbowX: 0.55, rElbowX: 0.95 }, { yaw: Math.PI * 0.68, cx: 1085, baseY, scale });
  // 6. Spine Forward Bend + Reach Down
  renderClayMesh(c, female, { spinePitch: -0.32, chestPitch: -0.22, headPitch: 0.30, rUpperX: 1.25, rElbowX: 0.35, lUpperX: -0.25, lKneeX: -0.28, rKneeX: -0.28, lThighX: 0.25, rThighX: 0.25 }, { yaw: Math.PI * 0.62, cx: 1320, baseY, scale });
  writePng(path.join(outDir, '03_rig_deformation_matrix.png'), c.W, c.H, c.rgb);
}

console.log(`Saved 3 audit sheets in ${outDir}`);
