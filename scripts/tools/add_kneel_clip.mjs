#!/usr/bin/env node
/**
 * Retargets real CC0 Quaternius Universal Animation Library kneeling clip (`Fixing_Kneeling`)
 * directly into `assets/animation_library/integrated/ana_animations.json` as `clips.kneel`
 * using Cúanda's exact World-Space Delta Quaternion Retargeting + anatomical knee-bend audit!
 */
import fs from 'node:fs';
import path from 'node:path';

function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
function qConj(q) { return [-q[0], -q[1], -q[2], q[3]]; }
function qMul(a, b) {
  return [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
}
function qSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0]*bx + a[1]*by + a[2]*bz + a[3]*bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.9995) {
    return qNorm([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinT = Math.sin(theta);
  const w0 = Math.sin((1 - t) * theta) / sinT;
  const w1 = Math.sin(t * theta) / sinT;
  return [a[0]*w0 + bx*w1, a[1]*w0 + by*w1, a[2]*w0 + bz*w1, a[3]*w0 + bw*w1];
}
function qRotateVec(q, v) {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}
const Q_ALIGN_Y180 = [0, 1, 0, 0];
const Q_ALIGN_Y180_INV = qConj(Q_ALIGN_Y180);
function alignQuatToCuanda(q) { return qNorm(qMul(qMul(Q_ALIGN_Y180, q), Q_ALIGN_Y180_INV)); }
function alignVecToCuanda(v) { return [-v[0], v[1], -v[2]]; }

function loadGltfOrGlb(filePath) {
  let gltf, bin;
  if (filePath.endsWith('.glb')) {
    const buf = fs.readFileSync(filePath);
    let off = 12;
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32LE(off);
      const type = buf.readUInt32LE(off + 4);
      if (type === 0x4e4f534a) gltf = JSON.parse(buf.subarray(off + 8, off + 8 + len).toString('utf8'));
      else if (type === 0x004e4942) bin = buf.subarray(off + 8, off + 8 + len);
      off += 8 + len;
    }
  } else {
    gltf = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    bin = fs.readFileSync(path.join(path.dirname(filePath), gltf.buffers[0].uri));
  }
  const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  function readAccessor(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const cnt = acc.count * TYPE_COUNT[acc.type];
    const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + off, cnt);
    if (acc.componentType === 5123) return new Uint16Array(bin.buffer, bin.byteOffset + off, cnt);
    if (acc.componentType === 5125) return new Uint32Array(bin.buffer, bin.byteOffset + off, cnt);
    throw new Error('Unsupported componentType ' + acc.componentType);
  }
  const nodes = gltf.nodes || [];
  const parents = new Array(nodes.length).fill(-1);
  const nameToIdx = new Map();
  nodes.forEach((n, i) => {
    if (n.name) nameToIdx.set(n.name, i);
    for (const c of (n.children || [])) parents[c] = i;
  });
  // Topological order
  const order = [];
  const visited = new Uint8Array(nodes.length);
  function visit(i) {
    if (visited[i]) return;
    if (parents[i] >= 0) visit(parents[i]);
    visited[i] = 1;
    order.push(i);
  }
  for (let i = 0; i < nodes.length; i++) visit(i);

  const animMap = new Map();
  for (const a of (gltf.animations || [])) {
    const channels = [];
    let duration = 0;
    for (const ch of a.channels) {
      if (ch.target.node === undefined) continue;
      const smp = a.samplers[ch.sampler];
      const times = readAccessor(smp.input);
      const vals = readAccessor(smp.output);
      if (times.length > 0) duration = Math.max(duration, times[times.length - 1]);
      channels.push({ node: ch.target.node, path: ch.target.path, times, vals });
    }
    animMap.set(a.name, { name: a.name, duration, channels });
  }

  function sampleTrack(times, vals, stride, t, isQuat) {
    if (times.length === 1 || t <= times[0]) return Array.from(vals.subarray(0, stride));
    const last = times.length - 1;
    if (t >= times[last]) return Array.from(vals.subarray(last * stride, (last + 1) * stride));
    let lo = 0, hi = last;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid; else hi = mid;
    }
    const f = (t - times[lo]) / Math.max(1e-6, times[hi] - times[lo]);
    const a = Array.from(vals.subarray(lo * stride, (lo + 1) * stride));
    const b = Array.from(vals.subarray(hi * stride, (hi + 1) * stride));
    if (isQuat) return qSlerp(qNorm(a), qNorm(b), f);
    return a.map((v, k) => v + (b[k] - v) * f);
  }

  function evaluateWorldPose(animName, t) {
    const localT = nodes.map((n) => n.translation ? [...n.translation] : [0, 0, 0]);
    const localR = nodes.map((n) => n.rotation ? qNorm([...n.rotation]) : [0, 0, 0, 1]);
    const localS = nodes.map((n) => n.scale ? [...n.scale] : [1, 1, 1]);
    const anim = animMap.get(animName);
    if (anim) {
      for (const ch of anim.channels) {
        if (ch.path === 'translation') localT[ch.node] = sampleTrack(ch.times, ch.vals, 3, t, false);
        else if (ch.path === 'rotation') localR[ch.node] = sampleTrack(ch.times, ch.vals, 4, t, true);
        else if (ch.path === 'scale') localS[ch.node] = sampleTrack(ch.times, ch.vals, 3, t, false);
      }
    }
    const worldPos = new Array(nodes.length);
    const worldRot = new Array(nodes.length);
    const worldScale = new Array(nodes.length);
    for (const i of order) {
      const p = parents[i];
      if (p < 0) {
        worldPos[i] = localT[i];
        worldRot[i] = localR[i];
        worldScale[i] = localS[i];
      } else {
        const sT = [localT[i][0] * worldScale[p][0], localT[i][1] * worldScale[p][1], localT[i][2] * worldScale[p][2]];
        const rT = qRotateVec(worldRot[p], sT);
        worldPos[i] = [worldPos[p][0] + rT[0], worldPos[p][1] + rT[1], worldPos[p][2] + rT[2]];
        worldRot[i] = qNorm(qMul(worldRot[p], localR[i]));
        worldScale[i] = [worldScale[p][0] * localS[i][0], worldScale[p][1] * localS[i][1], worldScale[p][2] * localS[i][2]];
      }
    }
    return { worldPos, worldRot };
  }
  return { animMap, nameToIdx, evaluateWorldPose };
}

// Load Ana's 19-bone rig
const anaBuf = fs.readFileSync('assets/studio_models/ana_rigged.glb');
const anaJson = JSON.parse(anaBuf.subarray(20, 20 + anaBuf.readUInt32LE(12)).toString('utf8'));
const ANA_RIG = anaJson.extras.cuandaRig;
const ANA_PARENTS = ANA_RIG.parents;
const ANA_JOINTS = ANA_RIG.joints;
const ANA_THIGH_LEN = Math.hypot(ANA_JOINTS[14][0]-ANA_JOINTS[13][0], ANA_JOINTS[14][1]-ANA_JOINTS[13][1], ANA_JOINTS[14][2]-ANA_JOINTS[13][2]);
const ANA_SHIN_LEN  = Math.hypot(ANA_JOINTS[15][0]-ANA_JOINTS[14][0], ANA_JOINTS[15][1]-ANA_JOINTS[14][1], ANA_JOINTS[15][2]-ANA_JOINTS[14][2]);
const ANA_LEG_LEN = ANA_THIGH_LEN + ANA_SHIN_LEN;
const ANA_ANKLE_REST_Y = ANA_JOINTS[15][1];

const QUATERNIUS_MAP = [
  'DEF-hips', 'DEF-spine.001', 'DEF-spine.003', 'DEF-neck', 'DEF-head',
  'DEF-shoulder.L', 'DEF-upper_arm.L', 'DEF-forearm.L', 'DEF-hand.L',
  'DEF-shoulder.R', 'DEF-upper_arm.R', 'DEF-forearm.R', 'DEF-hand.R',
  'DEF-thigh.L', 'DEF-shin.L', 'DEF-foot.L',
  'DEF-thigh.R', 'DEF-shin.R', 'DEF-foot.R',
];

function evalAnaSkeleton(localQuats, pelvisDelta) {
  const wPos = new Array(19);
  const wRot = new Array(19);
  wPos[0] = [ANA_JOINTS[0][0] + pelvisDelta[0], ANA_JOINTS[0][1] + pelvisDelta[1], ANA_JOINTS[0][2] + pelvisDelta[2]];
  wRot[0] = localQuats[0];
  for (let b = 1; b < 19; b++) {
    const p = ANA_PARENTS[b];
    const rel = [ANA_JOINTS[b][0] - ANA_JOINTS[p][0], ANA_JOINTS[b][1] - ANA_JOINTS[p][1], ANA_JOINTS[b][2] - ANA_JOINTS[p][2]];
    const r = qRotateVec(wRot[p], rel);
    wPos[b] = [wPos[p][0] + r[0], wPos[p][1] + r[1], wPos[p][2] + r[2]];
    wRot[b] = qNorm(qMul(wRot[p], localQuats[b]));
  }
  return wPos;
}

function retargetQuatClip(srcAsset, animName, fps = 24, loop = true) {
  const anim = srcAsset.animMap.get(animName);
  const refPose = srcAsset.evaluateWorldPose('A_TPose', 0);
  const idxHip = srcAsset.nameToIdx.get(QUATERNIUS_MAP[0]);
  const idxThigh = srcAsset.nameToIdx.get(QUATERNIUS_MAP[13]);
  const idxShin = srcAsset.nameToIdx.get(QUATERNIUS_MAP[14]);
  const idxFoot = srcAsset.nameToIdx.get(QUATERNIUS_MAP[15]);
  const dist3 = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
  const srcLegLen = dist3(refPose.worldPos[idxThigh], refPose.worldPos[idxShin]) + dist3(refPose.worldPos[idxShin], refPose.worldPos[idxFoot]);
  const legScale = ANA_LEG_LEN / Math.max(0.1, srcLegLen);
  const srcRefHip = refPose.worldPos[idxHip];
  const duration = Math.max(0.1, anim.duration);
  const numFrames = Math.max(2, Math.round(duration * fps));

  const rawFrames = [];
  for (let f = 0; f < numFrames; f++) {
    const t = loop ? (f / numFrames) * duration : (f / Math.max(1, numFrames - 1)) * duration;
    const pose = srcAsset.evaluateWorldPose(animName, t);
    const targetWorld = new Array(19);
    for (let b = 0; b < 19; b++) {
      const sIdx = srcAsset.nameToIdx.get(QUATERNIUS_MAP[b]);
      if (sIdx === undefined) { targetWorld[b] = [0, 0, 0, 1]; continue; }
      const dQ = qNorm(qMul(pose.worldRot[sIdx], qConj(refPose.worldRot[sIdx])));
      targetWorld[b] = alignQuatToCuanda(dQ);
    }
    const localQ = new Array(19);
    localQ[0] = targetWorld[0];
    for (let b = 1; b < 19; b++) {
      const p = ANA_PARENTS[b];
      localQ[b] = qNorm(qMul(qConj(targetWorld[p]), targetWorld[b]));
    }
    const sHip = pose.worldPos[idxHip];
    const hipD = alignVecToCuanda([
      (sHip[0] - srcRefHip[0]) * legScale,
      (sHip[1] - srcRefHip[1]) * legScale,
      (sHip[2] - srcRefHip[2]) * legScale,
    ]);
    // Strip horizontal drift, keep exact kneeling height
    rawFrames.push({ localQ, pelvis: [0, hipD[1], 0] });
  }

  // Grounding correction: ensure lowest knee/foot joint rests cleanly ON ground (knee pad ~0.055m, sole ~0.085m)
  let minGroundClearance = Infinity;
  for (const fr of rawFrames) {
    const wPos = evalAnaSkeleton(fr.localQ, fr.pelvis);
    const kneeFloor = Math.min(wPos[14][1] - 0.055, wPos[17][1] - 0.055);
    const footFloor = Math.min(wPos[15][1] - ANA_ANKLE_REST_Y, wPos[18][1] - ANA_ANKLE_REST_Y);
    minGroundClearance = Math.min(minGroundClearance, kneeFloor, footFloor);
  }
  const yLift = -minGroundClearance;

  const r4 = (v) => Math.round(v * 10000) / 10000;
  const packed = [];
  let minSole = Infinity, maxSole = -Infinity;
  for (const fr of rawFrames) {
    fr.pelvis[1] += yLift;
    const wPos = evalAnaSkeleton(fr.localQ, fr.pelvis);
    const sY = Math.min(wPos[15][1] - ANA_ANKLE_REST_Y, wPos[18][1] - ANA_ANKLE_REST_Y);
    minSole = Math.min(minSole, sY);
    maxSole = Math.max(maxSole, sY);
    const flatQ = [];
    for (let b = 0; b < 19; b++) flatQ.push(r4(fr.localQ[b][0]), r4(fr.localQ[b][1]), r4(fr.localQ[b][2]), r4(fr.localQ[b][3]));
    packed.push({
      p: [r4(fr.pelvis[0]), r4(fr.pelvis[1]), r4(fr.pelvis[2])],
      q: flatQ,
      c: [1, 1],
    });
  }

  // Anatomical audit on mid-frame!
  const mid = rawFrames[Math.floor(rawFrames.length / 2)];
  const wp = evalAnaSkeleton(mid.localQ, mid.pelvis);
  console.log(`\n=== AUDIT ${animName} (${numFrames}f, ${duration.toFixed(2)}s, yLift=${yLift.toFixed(3)}m) ===`);
  console.log('  pelvis :', wp[0].map(v=>v.toFixed(3)));
  console.log('  LThigh :', wp[13].map(v=>v.toFixed(3)), ' LKnee:', wp[14].map(v=>v.toFixed(3)), ' LAnkle:', wp[15].map(v=>v.toFixed(3)));
  console.log('  RThigh :', wp[16].map(v=>v.toFixed(3)), ' RKnee:', wp[17].map(v=>v.toFixed(3)), ' RAnkle:', wp[18].map(v=>v.toFixed(3)));
  console.log('  LHand  :', wp[8].map(v=>v.toFixed(3)),  ' RHand:', wp[12].map(v=>v.toFixed(3)), ' Head:', wp[4].map(v=>v.toFixed(3)));
  console.log('  Anatomical check (Ana faces -Z -> shin MUST go backward: ankle.z > knee.z):');
  console.log('    L shin dz (ankle.z - knee.z):', (wp[15][2] - wp[14][2]).toFixed(3), (wp[15][2] > wp[14][2] ? '✅ NATURAL BACKWARD' : '❌ INVERTED'));
  console.log('    R shin dz (ankle.z - knee.z):', (wp[18][2] - wp[17][2]).toFixed(3), (wp[18][2] > wp[17][2] ? '✅ NATURAL BACKWARD' : '❌ INVERTED'));

  return {
    source: 'Quaternius UAL',
    sourceClip: animName,
    license: 'CC0-1.0',
    category: 'Posture',
    loop,
    duration: Number(duration.toFixed(4)),
    fps,
    frameCount: numFrames,
    legScale: Number(legScale.toFixed(4)),
    soleRange: [Number(minSole.toFixed(4)), Number(maxSole.toFixed(4))],
    frames: packed,
  };
}

const ual1 = loadGltfOrGlb('/tmp/ual_check/extracted/AnimationLibrary_Godot_Standard.gltf');
const fullKneel = retargetQuatClip(ual1, 'Fixing_Kneeling', 24, false);

// Slice genuine Quaternius UAL Fixing_Kneeling cleanly into:
//   1. `kneel_enter` (frames 0..24, 1.00s, loop=false): smooth standing -> kneeling descent!
//   2. `kneel`       (frames 24..96, 3.00s, loop=true): steady grounded kneeling pose (pelvis.y = -0.242m, zero stand-up!)
const enterFrames = fullKneel.frames.slice(0, 25);
const holdFrames  = fullKneel.frames.slice(24, 97);

const kneelEnterClip = {
  ...fullKneel,
  sourceClip: 'Fixing_Kneeling (enter 0..24)',
  loop: false,
  frameCount: enterFrames.length,
  duration: Number(((enterFrames.length - 1) / fullKneel.fps).toFixed(4)),
  frames: enterFrames,
};
const kneelHoldClip = {
  ...fullKneel,
  sourceClip: 'Fixing_Kneeling',
  loop: true,
  frameCount: holdFrames.length,
  duration: Number(((holdFrames.length - 1) / fullKneel.fps).toFixed(4)),
  frames: holdFrames,
};

// Inject into assets/animation_library/integrated/ana_animations.json!
const packPath = 'assets/animation_library/integrated/ana_animations.json';
const anaPack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
anaPack.clips.kneel_enter = kneelEnterClip;
anaPack.clips.kneel = kneelHoldClip;
fs.writeFileSync(packPath, JSON.stringify(anaPack));
console.log(`\n✅ Saved real CC0 Quaternius UAL clips.kneel_enter (${enterFrames.length}f) + clips.kneel (${holdFrames.length}f) in ${packPath} (${Object.keys(anaPack.clips).length} clips total)`);
