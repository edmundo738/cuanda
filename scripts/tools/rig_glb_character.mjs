#!/usr/bin/env node
// Cúanda Engine — Automated Anatomical Auto-Rigger, Geodesic Heat-Weight Solver & Rigged GLB Exporter
// Input:  assets/studio_models/textured_mesh.glb (T-pose)
// Output: assets/studio_models/ana_rigged.glb (19-bone rigged GLB with JOINTS_0, WEIGHTS_0 & embedded PBR texture)
// Audit:  tests/engine/character_audit/ana_rigged_animation_sheet.png (7-panel visual verification)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  parseGLB,
  rotateWholeMesh,
  groundAndNormalize,
  computeMeshStats,
} from '../../engine/viewer/js/studio_mesh.js';
import {
  RIG_BONE,
  RIG_BONE_NAMES,
  RIG_BONE_PARENTS,
  evaluateNaturalTargetPose,
  computeRigSkinMatrices,
} from '../../engine/viewer/js/character_animator.js';
import { mat4 } from '../../engine/viewer/js/math.js';

const INPUT_GLB = process.argv[2] || 'assets/studio_models/textured_mesh.glb';
const OUTPUT_GLB = process.argv[3] || 'assets/studio_models/ana_rigged.glb';
const TARGET_HEIGHT = Number(process.argv[4] || 1.56);

// =========================================================================
// 1. AUTOMATED ANATOMICAL LANDMARK DETECTOR (Cross-Section Geometry Scanner)
// =========================================================================
function detectAnatomicalSkeleton(mesh) {
  const pos = mesh.positions;
  const nV = pos.length / 3;
  const st = computeMeshStats(mesh);
  const H = st.size[1];

  // Scan Y slices to find exact crotch split (where gap at |x|<0.025 closes), neck pinch, and arm band!
  let yCrotch = H * 0.32;
  for (let y = H * 0.10; y <= H * 0.55; y += 0.01) {
    let midCnt = 0;
    for (let i = 0; i < nV; i++) {
      if (Math.abs(pos[i*3+1] - y) <= 0.015 && Math.abs(pos[i*3]) < 0.022) midCnt++;
    }
    if (midCnt >= 20) { yCrotch = y; break; }
  }

  // Find arm height band (maximum width > 0.65 * H!)
  let armYMin = 9, armYMax = -9, maxSpanX = 0;
  for (let i = 0; i < nV; i++) {
    const ax = Math.abs(pos[i*3]);
    if (ax > maxSpanX) maxSpanX = ax;
    if (ax > H * 0.28) {
      const py = pos[i*3+1];
      if (py < armYMin) armYMin = py;
      if (py > armYMax) armYMax = py;
    }
  }
  const armYMid = (armYMin + armYMax) * 0.5;

  // Find neck pinch (minimum width above armYMax and below H*0.86)
  let yNeck = armYMax + 0.04, minNeckW = 99;
  for (let y = armYMax + 0.01; y <= H * 0.84; y += 0.01) {
    let mn = 9, mx = -9, cnt = 0;
    for (let i = 0; i < nV; i++) {
      if (Math.abs(pos[i*3+1] - y) <= 0.012) {
        const x = pos[i*3];
        if (x < mn) mn = x; if (x > mx) mx = x; cnt++;
      }
    }
    if (cnt > 20 && (mx - mn) < minNeckW) {
      minNeckW = mx - mn;
      yNeck = y;
    }
  }

  // Helper: centroid (x,y,z) of vertices matching predicate
  function sliceCenter(pred, fallback) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let i = 0; i < nV; i++) {
      const x = pos[i*3], y = pos[i*3+1], z = pos[i*3+2];
      if (pred(x, y, z)) { sx += x; sy += y; sz += z; c++; }
    }
    return c > 0 ? [sx/c, sy/c, sz/c] : fallback;
  }

  // Exact arm shoulder X (where Y thickness drops from torso into sleeve!)
  let xShoulder = H * 0.115;
  for (let x = H * 0.07; x <= H * 0.18; x += 0.008) {
    let mnY = 9, mxY = -9, c = 0;
    for (let i = 0; i < nV; i++) {
      const px = Math.abs(pos[i*3]), py = pos[i*3+1];
      if (Math.abs(px - x) <= 0.012 && py >= armYMin - 0.10 && py <= armYMax + 0.05) {
        if (py < mnY) mnY = py; if (py > mxY) mxY = py; c++;
      }
    }
    if (c > 15 && (mxY - mnY) < H * 0.095) { xShoulder = x; break; }
  }

  // Exact wrist X (minimum Y-thickness along arm between 65% and 85% of arm span!)
  let xWrist = maxSpanX * 0.74, minArmThick = 99;
  for (let x = xShoulder + (maxSpanX - xShoulder) * 0.55; x <= maxSpanX * 0.85; x += 0.01) {
    let mnY = 9, mxY = -9, c = 0;
    for (let i = 0; i < nV; i++) {
      const px = Math.abs(pos[i*3]), py = pos[i*3+1];
      if (Math.abs(px - x) <= 0.012 && py >= armYMin - 0.04 && py <= armYMax + 0.04) {
        if (py < mnY) mnY = py; if (py > mxY) mxY = py; c++;
      }
    }
    if (c > 12 && (mxY - mnY) < minArmThick) {
      minArmThick = mxY - mnY;
      xWrist = x;
    }
  }
  const xElbow = xShoulder + (xWrist - xShoulder) * 0.54;

  // Measure actual Z/Y centerlines at each landmark!
  const cPelvis = sliceCenter((x,y) => Math.abs(y - (yCrotch + 0.08)) < 0.025, [0, yCrotch + 0.08, -0.025]);
  const cSpine  = sliceCenter((x,y) => Math.abs(y - (yCrotch + (armYMid - yCrotch)*0.45)) < 0.025, [0, 0.74, -0.03]);
  const cChest  = sliceCenter((x,y) => Math.abs(y - (armYMid - 0.11)) < 0.025 && Math.abs(x) < xShoulder, [0, 0.94, -0.035]);
  const cNeck   = sliceCenter((x,y) => Math.abs(y - (yNeck - 0.035)) < 0.02 && Math.abs(x) < 0.10, [0, yNeck - 0.035, -0.04]);
  const cHead   = sliceCenter((x,y) => Math.abs(y - (yNeck + 0.020)) < 0.02 && Math.abs(x) < 0.12, [0, yNeck + 0.02, -0.05]);

  const armBand = (xTarget, side) => sliceCenter(
    (x, y) => Math.abs(x - side * xTarget) < 0.02 && y >= armYMin - 0.04 && y <= armYMax + 0.04,
    [side * xTarget, armYMid, -0.02]
  );
  const legBand = (yTarget, side) => sliceCenter(
    (x, y) => Math.abs(y - yTarget) < 0.02 && (side < 0 ? x < -0.01 : x > 0.01),
    [side * 0.095, yTarget, -0.01]
  );

  const yHip   = yCrotch + 0.075;
  const yKnee  = yCrotch * 0.67;
  const yAnkle = H * 0.058;

  const shL = armBand(xShoulder, -1), shR = armBand(xShoulder, 1);
  const elL = armBand(xElbow, -1),    elR = armBand(xElbow, 1);
  const wrL = armBand(xWrist, -1),    wrR = armBand(xWrist, 1);
  const hpL = legBand(yHip, -1),      hpR = legBand(yHip, 1);
  const knL = legBand(yKnee, -1),     knR = legBand(yKnee, 1);
  const anL = legBand(yAnkle, -1),    anR = legBand(yAnkle, 1);

  // Enforce exact bilateral symmetry on joints so gait & poses stay balanced!
  const sym = (l, r) => {
    const ax = (Math.abs(l[0]) + Math.abs(r[0])) * 0.5;
    const ay = (l[1] + r[1]) * 0.5;
    const az = (l[2] + r[2]) * 0.5;
    return [[-ax, ay, az], [ax, ay, az]];
  };
  const [sShL, sShR] = sym(shL, shR);
  const [sElL, sElR] = sym(elL, elR);
  const [sWrL, sWrR] = sym(wrL, wrR);
  const [sHpL, sHpR] = sym(hpL, hpR);
  const [sKnL, sKnR] = sym(knL, knR);
  const [sAnL, sAnR] = sym(anL, anR);

  const clavL = [-sShL[0] * -0.44, sShL[1] + 0.008, (cChest[2] + sShL[2]) * 0.5];
  const clavR = [ sShR[0] *  0.44, sShR[1] + 0.008, (cChest[2] + sShR[2]) * 0.5];

  const joints = [
    [0, cPelvis[1], cPelvis[2]], // 0: PELVIS
    [0, cSpine[1],  cSpine[2]],  // 1: SPINE
    [0, cChest[1],  cChest[2]],  // 2: CHEST
    [0, cNeck[1],   cNeck[2]],   // 3: NECK
    [0, cHead[1],   cHead[2]],   // 4: HEAD
    clavL,                       // 5: L_CLAVICLE
    sShL,                        // 6: L_UPPER_ARM
    sElL,                        // 7: L_FOREARM
    sWrL,                        // 8: L_HAND
    clavR,                       // 9: R_CLAVICLE
    sShR,                        // 10: R_UPPER_ARM
    sElR,                        // 11: R_FOREARM
    sWrR,                        // 12: R_HAND
    sHpL,                        // 13: L_THIGH
    sKnL,                        // 14: L_SHIN
    sAnL,                        // 15: L_FOOT
    sHpR,                        // 16: R_THIGH
    sKnR,                        // 17: R_SHIN
    sAnR,                        // 18: R_FOOT
  ].map(j => j.map(v => Number(v.toFixed(4))));

  return {
    joints,
    landmarks: { H, yCrotch, yNeck, armYMin, armYMax, xShoulder, xElbow, xWrist, maxSpanX, yHip, yKnee, yAnkle },
  };
}

// =========================================================================
// 2. TOPOLOGY-AWARE GEODESIC LAPLACIAN HEAT-DIFFUSION SKIN WEIGHT SOLVER
// =========================================================================
function computeGeodesicSkinWeights(mesh, joints, lm) {
  const pos = mesh.positions;
  const idx = mesh.indices;
  const nV = pos.length / 3;
  const nT = idx.length / 3;

  // Build spatially-welded vertex adjacency graph (bridges all UV seam splits!)
  const posKey = (v) => `${Math.round(pos[v*3]*1e4)}_${Math.round(pos[v*3+1]*1e4)}_${Math.round(pos[v*3+2]*1e4)}`;
  const keyToRep = new Map();
  const vToRep = new Int32Array(nV);
  const repPos = [];
  let nRep = 0;

  for (let v = 0; v < nV; v++) {
    const k = posKey(v);
    let r = keyToRep.get(k);
    if (r === undefined) {
      r = nRep++;
      keyToRep.set(k, r);
      repPos.push(pos[v*3], pos[v*3+1], pos[v*3+2]);
    }
    vToRep[v] = r;
  }

  const adj = Array.from({ length: nRep }, () => new Set());
  for (let t = 0; t < nT; t++) {
    const a = vToRep[idx[t*3]], b = vToRep[idx[t*3+1]], c = vToRep[idx[t*3+2]];
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  const adjArr = adj.map(s => Array.from(s));

  // Initial anatomical segmentation weights (19 bones per welded vertex)
  let W = new Float32Array(nRep * 19);
  const pinned = new Uint8Array(nRep);

  for (let r = 0; r < nRep; r++) {
    const x = repPos[r*3], y = repPos[r*3+1], z = repPos[r*3+2];
    const ax = Math.abs(x);
    let b = RIG_BONE.SPINE;

    if (y >= lm.yNeck + 0.005) {
      b = RIG_BONE.HEAD;
      if (y >= lm.yNeck + 0.055) pinned[r] = 1; // Keep head + Afro puffs 100% rigid!
    } else if (y >= lm.yNeck - 0.055 && ax < lm.xShoulder * 0.56) {
      b = RIG_BONE.NECK;
    } else if (ax >= lm.xShoulder * 0.90 && y >= lm.armYMin - 0.06 && y <= lm.armYMax + 0.06) {
      // Arms (strictly left vs right!)
      const isR = x >= 0;
      if (ax >= lm.xWrist) {
        b = isR ? RIG_BONE.R_HAND : RIG_BONE.L_HAND;
        if (ax >= lm.xWrist + 0.03) pinned[r] = 1;
      } else if (ax >= lm.xElbow) {
        b = isR ? RIG_BONE.R_FOREARM : RIG_BONE.L_FOREARM;
      } else {
        b = isR ? RIG_BONE.R_UPPER_ARM : RIG_BONE.L_UPPER_ARM;
      }
    } else if (y >= lm.yCrotch + 0.015) {
      // Anatomical hip/shorts boundary:
      // Outer thigh & shorts legs follow L_THIGH / R_THIGH up to the iliac crease (~yHip + 0.038),
      // tapering smoothly down to yCrotch + 0.025 at the medial crotch seam so the denim shorts
      // deform WITH the thighs during Sprint, Kick, Sit, and Crouch (zero shorts-vs-leg tear!).
      const hipSeamY = lm.yCrotch + 0.020 + Math.min(1.0, ax / 0.11) * ((lm.yHip - lm.yCrotch) + 0.035);
      if (y < hipSeamY && ax > 0.014) {
        b = x >= 0 ? RIG_BONE.R_THIGH : RIG_BONE.L_THIGH;
      } else if (y >= joints[RIG_BONE.CHEST][1] + 0.075 && ax >= lm.xShoulder * 0.45) {
        b = x >= 0 ? RIG_BONE.R_CLAVICLE : RIG_BONE.L_CLAVICLE;
      } else if (y >= (joints[RIG_BONE.SPINE][1] + joints[RIG_BONE.CHEST][1]) * 0.5) {
        b = RIG_BONE.CHEST;
      } else if (y >= (joints[RIG_BONE.PELVIS][1] + joints[RIG_BONE.SPINE][1]) * 0.5) {
        b = RIG_BONE.SPINE;
      } else {
        b = RIG_BONE.PELVIS;
      }
    } else {
      // Legs (strictly split by X sign!)
      const isR = x >= 0;
      if (y <= lm.yAnkle) {
        b = isR ? RIG_BONE.R_FOOT : RIG_BONE.L_FOOT;
        if (y <= lm.yAnkle * 0.58) pinned[r] = 1; // Keep sneaker soles crisp!
      } else if (y <= lm.yKnee) {
        b = isR ? RIG_BONE.R_SHIN : RIG_BONE.L_SHIN;
      } else {
        b = isR ? RIG_BONE.R_THIGH : RIG_BONE.L_THIGH;
      }
    }
    W[r * 19 + b] = 1.0;
  }

  // Topology-aware Laplacian heat diffusion (32 iterations -> silky organic bends across shorts/hips/knees!)
  const ITERS = 32;
  let Wnext = new Float32Array(nRep * 19);
  for (let it = 0; it < ITERS; it++) {
    for (let r = 0; r < nRep; r++) {
      const o = r * 19;
      if (pinned[r]) {
        for (let b = 0; b < 19; b++) Wnext[o + b] = W[o + b];
        continue;
      }
      const nb = adjArr[r];
      const deg = nb.length;
      if (deg === 0) {
        for (let b = 0; b < 19; b++) Wnext[o + b] = W[o + b];
        continue;
      }
      const inv = 1.0 / deg;
      for (let b = 0; b < 19; b++) {
        let avg = 0;
        for (let k = 0; k < deg; k++) avg += W[nb[k] * 19 + b];
        Wnext[o + b] = W[o + b] * 0.52 + (avg * inv) * 0.48;
      }
    }
    const tmp = W; W = Wnext; Wnext = tmp;
  }

  // Extract top-4 normalized bone influences per original mesh vertex (exact UV-seam continuity!)
  const jointsOut = new Uint8Array(nV * 4);
  const weightsOut = new Float32Array(nV * 4);
  const boneCounts = new Int32Array(19);

  for (let v = 0; v < nV; v++) {
    const r = vToRep[v];
    const o = r * 19;
    const pairs = [];
    for (let b = 0; b < 19; b++) {
      const w = W[o + b];
      if (w > 0.004) pairs.push([b, w]);
    }
    pairs.sort((a, b) => b[1] - a[1]);
    const top = pairs.slice(0, 4);
    let sum = 0;
    for (const p of top) sum += p[1];
    if (sum <= 1e-6) {
      jointsOut[v*4] = 0; weightsOut[v*4] = 1.0;
    } else {
      boneCounts[top[0][0]]++;
      for (let k = 0; k < 4; k++) {
        if (k < top.length) {
          jointsOut[v*4 + k] = top[k][0];
          weightsOut[v*4 + k] = top[k][1] / sum;
        } else {
          jointsOut[v*4 + k] = 0;
          weightsOut[v*4 + k] = 0;
        }
      }
    }
  }

  return { jointsOut, weightsOut, boneCounts };
}

// =========================================================================
// 3. EXPORT RIGGED GLB (With JOINTS_0, WEIGHTS_0, Embedded Texture & Rig Metadata!)
// =========================================================================
function exportRiggedGLB(mesh, joints, jointsOut, weightsOut) {
  const nV = mesh.positions.length / 3;
  const nI = mesh.indices.length;

  let minX=1e9,minY=1e9,minZ=1e9, maxX=-1e9,maxY=-1e9,maxZ=-1e9;
  for (let i = 0; i < nV; i++) {
    const x = mesh.positions[i*3], y = mesh.positions[i*3+1], z = mesh.positions[i*3+2];
    if (x<minX) minX=x; if (x>maxX) maxX=x;
    if (y<minY) minY=y; if (y>maxY) maxY=y;
    if (z<minZ) minZ=z; if (z>maxZ) maxZ=z;
  }

  const posBytes = new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength);
  const nrmBytes = new Uint8Array(mesh.normals.buffer,   mesh.normals.byteOffset,   mesh.normals.byteLength);
  const uvBytes  = new Uint8Array(mesh.uvs.buffer,       mesh.uvs.byteOffset,       mesh.uvs.byteLength);
  const jntBytes = jointsOut;
  const wgtBytes = new Uint8Array(weightsOut.buffer,     weightsOut.byteOffset,     weightsOut.byteLength);
  const idxBytes = new Uint8Array(mesh.indices.buffer,   mesh.indices.byteOffset,   mesh.indices.byteLength);
  const hasImg   = mesh.textureBytes && mesh.textureBytes.byteLength > 0;

  const align4 = (n) => (n + 3) & ~3;
  const oPos = 0;
  const oNrm = align4(oPos + posBytes.byteLength);
  const oUv  = align4(oNrm + nrmBytes.byteLength);
  const oJnt = align4(oUv  + uvBytes.byteLength);
  const oWgt = align4(oJnt + jntBytes.byteLength);
  const oIdx = align4(oWgt + wgtBytes.byteLength);
  const oImg = align4(oIdx + idxBytes.byteLength);
  const binLen = hasImg ? align4(oImg + mesh.textureBytes.byteLength) : oImg;

  const binBuf = new Uint8Array(binLen);
  binBuf.set(posBytes, oPos);
  binBuf.set(nrmBytes, oNrm);
  binBuf.set(uvBytes,  oUv);
  binBuf.set(jntBytes, oJnt);
  binBuf.set(wgtBytes, oWgt);
  binBuf.set(idxBytes, oIdx);
  if (hasImg) binBuf.set(mesh.textureBytes, oImg);

  const pbrMat = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.0, roughnessFactor: 0.85 };
  if (hasImg) pbrMat.baseColorTexture = { index: 0 };

  const gltf = {
    asset: { version: '2.0', generator: 'Cuanda Auto-Rigger v1.0 (19-Bone Geodesic Heat Skin)' },
    extras: {
      cuandaRig: {
        bindPose: 't-pose',
        forwardAxis: '-Z',
        boneCount: 19,
        names: RIG_BONE_NAMES,
        parents: RIG_BONE_PARENTS,
        joints,
      },
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'Ana_Rigged' }],
    materials: [{ name: 'Ana_PBR', pbrMetallicRoughness: pbrMat }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, JOINTS_0: 3, WEIGHTS_0: 4 },
        indices: 5,
        material: 0,
      }],
    }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: oPos, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oNrm, byteLength: nrmBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oUv,  byteLength: uvBytes.byteLength,  target: 34962 },
      { buffer: 0, byteOffset: oJnt, byteLength: jntBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oWgt, byteLength: wgtBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oIdx, byteLength: idxBytes.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: nV, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: nV, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: nV, type: 'VEC2' },
      { bufferView: 3, componentType: 5121, count: nV, type: 'VEC4' },
      { bufferView: 4, componentType: 5126, count: nV, type: 'VEC4' },
      { bufferView: 5, componentType: 5125, count: nI, type: 'SCALAR' },
    ],
  };
  if (hasImg) {
    gltf.bufferViews.push({ buffer: 0, byteOffset: oImg, byteLength: mesh.textureBytes.byteLength });
    gltf.images = [{ bufferView: 6, mimeType: mesh.textureMime || 'image/jpeg' }];
    gltf.textures = [{ source: 0 }];
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLen = align4(jsonRaw.byteLength);
  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonLen; i++) out[20 + i] = 0x20;
  const binOff = 20 + jsonLen;
  dv.setUint32(binOff, binLen, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  out.set(binBuf, binOff + 8);
  return out;
}

// =========================================================================
// 4. SOFTWARE AUDIT RENDERER (7-Panel Rig, Weight Map & Animation Stress Sheet!)
// =========================================================================
const BONE_PALETTE = [
  [0.95, 0.35, 0.35], // 0 pelvis
  [0.95, 0.62, 0.25], // 1 spine
  [0.95, 0.88, 0.25], // 2 chest
  [0.55, 0.90, 0.40], // 3 neck
  [0.25, 0.82, 0.85], // 4 head
  [0.45, 0.60, 0.98], // 5 L clav
  [0.32, 0.45, 0.95], // 6 L upper
  [0.58, 0.35, 0.95], // 7 L fore
  [0.85, 0.35, 0.92], // 8 L hand
  [0.95, 0.48, 0.68], // 9 R clav
  [0.92, 0.28, 0.55], // 10 R upper
  [0.96, 0.55, 0.40], // 11 R fore
  [0.98, 0.78, 0.45], // 12 R hand
  [0.25, 0.78, 0.48], // 13 L thigh
  [0.20, 0.62, 0.72], // 14 L shin
  [0.35, 0.40, 0.80], // 15 L foot
  [0.62, 0.85, 0.28], // 16 R thigh
  [0.40, 0.75, 0.35], // 17 R shin
  [0.22, 0.55, 0.42], // 18 R foot
];

function skinCPU(mesh, jointsOut, weightsOut, skinFlat) {
  const nV = mesh.positions.length / 3;
  const out = new Float32Array(nV * 3);
  const pos = mesh.positions;
  for (let i = 0; i < nV; i++) {
    const px = pos[i*3], py = pos[i*3+1], pz = pos[i*3+2];
    let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < 4; k++) {
      const w = weightsOut[i*4 + k];
      if (w <= 0.0001) continue;
      const b = jointsOut[i*4 + k] * 16;
      ox += (skinFlat[b]*px + skinFlat[b+4]*py + skinFlat[b+8]*pz + skinFlat[b+12]) * w;
      oy += (skinFlat[b+1]*px + skinFlat[b+5]*py + skinFlat[b+9]*pz + skinFlat[b+13]) * w;
      oz += (skinFlat[b+2]*px + skinFlat[b+6]*py + skinFlat[b+10]*pz + skinFlat[b+14]) * w;
    }
    out[i*3] = ox; out[i*3+1] = oy; out[i*3+2] = oz;
  }
  return out;
}

function writePng(filepath, W, H, rgb) {
  const crc32 = (b) => { let c=0xffffffff; for(let i=0;i<b.length;i++){c^=b[i]; for(let k=0;k<8;k++) c=(c>>>1)^(0xedb88320&-(c&1));} return (c^0xffffffff)>>>0; };
  const chunk = (tag, data) => { const t=Buffer.from(tag), l=Buffer.alloc(4), c=Buffer.alloc(4); l.writeUInt32BE(data.length,0); c.writeUInt32BE(crc32(Buffer.concat([t,data])),0); return Buffer.concat([l,t,data,c]); };
  const scan = Buffer.alloc((W*3+1)*H);
  for (let y = 0; y < H; y++) { scan[y*(W*3+1)] = 0; Buffer.from(rgb.buffer, y*W*3, W*3).copy(scan, y*(W*3+1)+1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W,0); ihdr.writeUInt32BE(H,4); ihdr[8]=8; ihdr[9]=2;
  fs.mkdirSync(path.dirname(filepath), { recursive: true });
  fs.writeFileSync(filepath, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR',ihdr), chunk('IDAT',zlib.deflateSync(scan,{level:6})), chunk('IEND',Buffer.alloc(0))]));
}

function renderAuditSheet(mesh, joints, jointsOut, weightsOut, outPath) {
  const pw = 220, W = pw * 7, H = 480;
  const rgb = new Uint8Array(W * H * 3);
  const zbuf = new Float32Array(W * H).fill(-1e9);
  for (let i = 0; i < W*H; i++) { rgb[i*3]=38; rgb[i*3+1]=44; rgb[i*3+2]=52; }

  const drawLine = (x0, y0, x1, y1, col, th = 2) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1-x0, y1-y0)));
    for (let s = 0; s <= steps; s++) {
      const px = Math.round(x0 + (x1-x0)*(s/steps)), py = Math.round(y0 + (y1-y0)*(s/steps));
      for (let dy = -th+1; dy < th; dy++) for (let dx = -th+1; dx < th; dx++) {
        const xx = px+dx, yy = py+dy;
        if (xx>=0 && xx<W && yy>=0 && yy<H) { const i=(yy*W+xx)*3; rgb[i]=col[0]; rgb[i+1]=col[1]; rgb[i+2]=col[2]; }
      }
    }
  };
  const drawDot = (cx, cy, r, col) => {
    for (let dy=-r; dy<=r; dy++) for (let dx=-r; dx<=r; dx++) {
      if (dx*dx+dy*dy <= r*r) {
        const xx=Math.round(cx+dx), yy=Math.round(cy+dy);
        if (xx>=0 && xx<W && yy>=0 && yy<H) { const i=(yy*W+xx)*3; rgb[i]=col[0]; rgb[i+1]=col[1]; rgb[i+2]=col[2]; }
      }
    }
  };

  const panels = [
    // 0: T-Pose + 19-Bone Skeleton
    { pose: {}, yaw: Math.PI, scale: 145, mode: 'skel' },
    // 1: Bone Weight Segmentation Heatmap (T-Pose)
    { pose: {}, yaw: Math.PI, scale: 145, mode: 'weights' },
    // 2: Natural Relaxed Idle (Arms Lowered 68 deg from T-Pose! Critical Shoulder Test!)
    { pose: evaluateNaturalTargetPose({ t: 0.4, speed: 0, posture: 'standing' }), yaw: Math.PI * 0.92, scale: 235, mode: 'clay' },
    // 3: Natural Walk Mid-Stride (3/4 Front)
    { pose: evaluateNaturalTargetPose({ t: 1.0, phase: 1.35, speed: 1.25, posture: 'standing' }), yaw: Math.PI * 0.78, scale: 235, mode: 'clay' },
    // 4: Natural Walk Side Profile
    { pose: evaluateNaturalTargetPose({ t: 1.0, phase: 1.35, speed: 1.25, posture: 'standing' }), yaw: Math.PI * 0.50, scale: 235, mode: 'clay' },
    // 5: Friendly Greeting Wave
    { pose: evaluateNaturalTargetPose({ t: 0.6, speed: 0, posture: 'standing', greeting: true, lookYaw: 0.15 }), yaw: Math.PI * 0.90, scale: 225, mode: 'clay' },
    // 6: Seated 90 deg Chair Pose
    { pose: evaluateNaturalTargetPose({ t: 0.5, speed: 0, posture: 'sitting' }), yaw: Math.PI * 0.62, scale: 235, mode: 'clay' },
  ];

  const idx = mesh.indices;
  const K = [0.42/0.99, 0.72/0.99, 0.55/0.99];

  for (let pi = 0; pi < panels.length; pi++) {
    const pan = panels[pi];
    const cx = pi * pw + pw * 0.5;
    const baseY = 445;
    const xLo = pi * pw + 2, xHi = (pi + 1) * pw - 2;

    const { world, skinFlat } = computeRigSkinMatrices(joints, pan.pose);
    const skinned = skinCPU(mesh, jointsOut, weightsOut, skinFlat);
    const rot = mat4.rotateY(pan.yaw);

    const xp = (i) => [
      rot[0]*skinned[i] + rot[4]*skinned[i+1] + rot[8]*skinned[i+2],
      rot[1]*skinned[i] + rot[5]*skinned[i+1] + rot[9]*skinned[i+2],
      rot[2]*skinned[i] + rot[6]*skinned[i+1] + rot[10]*skinned[i+2],
    ];

    for (let t = 0; t < idx.length; t += 3) {
      const va = idx[t], vb = idx[t+1], vc = idx[t+2];
      const a = xp(va*3), b = xp(vb*3), c = xp(vc*3);
      const ax = cx + a[0]*pan.scale, ay = baseY - a[1]*pan.scale;
      const bx = cx + b[0]*pan.scale, by = baseY - b[1]*pan.scale;
      const cxp = cx + c[0]*pan.scale, cyp = baseY - c[1]*pan.scale;
      const area = (bx-ax)*(cyp-ay) - (by-ay)*(cxp-ax);
      if (area >= 0) continue;

      const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2], vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
      let nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
      const nl = Math.hypot(nx,ny,nz)||1; nx/=nl; ny/=nl; nz/=nl;
      const lit = 0.25 + Math.max(0, nx*K[0]+ny*K[1]+nz*K[2])*0.68 + Math.max(0, -nx*0.6+ny*0.2+nz*0.7)*0.18;

      let cr = 0.76, cg = 0.74, cb = 0.72;
      if (pan.mode === 'weights') {
        cr = 0; cg = 0; cb = 0;
        for (let k = 0; k < 4; k++) {
          const w = weightsOut[va*4 + k];
          const p = BONE_PALETTE[jointsOut[va*4 + k]];
          cr += p[0]*w; cg += p[1]*w; cb += p[2]*w;
        }
      } else if (pan.mode === 'skel') {
        cr = 0.45; cg = 0.48; cb = 0.52;
      }

      const rr = Math.max(0, Math.min(255, Math.round(Math.pow(cr*lit, 1/2.15)*255)));
      const gg = Math.max(0, Math.min(255, Math.round(Math.pow(cg*lit, 1/2.15)*255)));
      const bb = Math.max(0, Math.min(255, Math.round(Math.pow(cb*lit, 1/2.15)*255)));

      const minX = Math.max(xLo, Math.floor(Math.min(ax,bx,cxp)));
      const maxX = Math.min(xHi, Math.ceil(Math.max(ax,bx,cxp)));
      const minY = Math.max(0, Math.floor(Math.min(ay,by,cyp)));
      const maxY = Math.min(H-1, Math.ceil(Math.max(ay,by,cyp)));

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const w0 = ((bx-ax)*(py-ay)-(by-ay)*(px-ax))/area;
          const w1 = ((cxp-bx)*(py-by)-(cyp-by)*(px-bx))/area;
          const w2 = 1 - w0 - w1;
          if (w0>=0 && w1>=0 && w2>=0) {
            const z = w0*c[2] + w1*a[2] + w2*b[2];
            const idxP = py*W + px;
            if (z > zbuf[idxP]) {
              zbuf[idxP] = z;
              rgb[idxP*3] = rr; rgb[idxP*3+1] = gg; rgb[idxP*3+2] = bb;
            }
          }
        }
      }
    }

    if (pan.mode === 'skel') {
      const pts = world.map(m => {
        const px = rot[0]*m[12]+rot[4]*m[13]+rot[8]*m[14];
        const py = rot[1]*m[12]+rot[5]*m[13]+rot[9]*m[14];
        return [cx + px*pan.scale, baseY - py*pan.scale];
      });
      for (let b = 1; b < 19; b++) {
        const pr = RIG_BONE_PARENTS[b];
        if (pr >= 0) drawLine(pts[pr][0], pts[pr][1], pts[b][0], pts[b][1], [255, 204, 60], 2);
      }
      for (let b = 0; b < 19; b++) drawDot(pts[b][0], pts[b][1], 4, b === 0 ? [255, 70, 90] : [70, 230, 255]);
    }
    if (pi > 0) drawLine(pi * pw, 0, pi * pw, H - 1, [75, 86, 100], 1);
  }

  writePng(outPath, W, H, rgb);
}

// =========================================================================
// MAIN EXECUTION
// =========================================================================
const rawBuf = fs.readFileSync(INPUT_GLB);
const mesh = parseGLB(rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength), path.basename(INPUT_GLB));
rotateWholeMesh(mesh, 0, 180, 0);        // Face -Z (Cúanda engine forward!)
groundAndNormalize(mesh, TARGET_HEIGHT); // Feet at Y=0, natural height

const { joints, landmarks } = detectAnatomicalSkeleton(mesh);
const { jointsOut, weightsOut, boneCounts } = computeGeodesicSkinWeights(mesh, joints, landmarks);

console.log('=== AUTO-RIGGED ANATOMICAL LANDMARKS ===');
console.log(landmarks);
console.log('=== 19-BONE SKELETON & PRIMARY VERTEX DISTRIBUTION ===');
for (let b = 0; b < 19; b++) {
  console.log(`  [${String(b).padStart(2)}] ${RIG_BONE_NAMES[b].padEnd(11)} parent=${String(RIG_BONE_PARENTS[b]).padStart(2)} pos=(${joints[b].map(v=>v.toFixed(3)).join(', ')}) verts=${boneCounts[b]}`);
}

const riggedGlb = exportRiggedGLB(mesh, joints, jointsOut, weightsOut);
fs.writeFileSync(OUTPUT_GLB, riggedGlb);
console.log(`Saved rigged GLB: ${OUTPUT_GLB} (${(riggedGlb.byteLength/1024/1024).toFixed(2)} MB)`);

const auditPng = 'tests/engine/character_audit/ana_rigged_animation_sheet.png';
renderAuditSheet(mesh, joints, jointsOut, weightsOut, auditPng);
console.log(`Saved 7-panel rig & animation audit: ${auditPng}`);
