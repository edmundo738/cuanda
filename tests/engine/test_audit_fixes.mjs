/**
 * tests/engine/test_audit_fixes.mjs
 * Reproduces every defect captured in the live browser screenshots and verifies each fix quantitatively.
 */

import fs from 'fs';
import path from 'path';
import {
  buildFacilityExpansion,
  buildAnimationGalleryFromPack,
  stepAnimationGallery,
} from '../../engine/viewer/js/facility_world.js';
import {
  createCharacterAnimState,
  sampleRetargetedClip,
  computeGroundedRigSkinMatrices,
  probeGroundAt,
} from '../../engine/viewer/js/animation_runtime.js';
import {
  FacilityNavGrid,
  createFacilityNpc,
  stepFacilityNpcs,
  classifyFacilityEntity,
} from '../../engine/viewer/js/facility_npcs.js';
import { entityAABB } from '../../engine/viewer/js/math.js';

const ROOT = process.cwd();
const baseScene = JSON.parse(fs.readFileSync(path.join(ROOT, 'world/test_world/Test_Grounds.cuanda.json'), 'utf8'));
const anaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/ana_animations.json'), 'utf8'));
const simplePack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/simple_rig_animations.json'), 'utf8'));

const glbBuf = fs.readFileSync(path.join(ROOT, 'assets/studio_models/ana_rigged.glb'));
const jsonLen = glbBuf.readUInt32LE(12);
const gltf = JSON.parse(glbBuf.slice(20, 20 + jsonLen).toString('utf8'));
const bin = glbBuf.slice(20 + jsonLen + 8);
const rigModel = { joints: gltf.extras.cuandaRig.joints, parents: gltf.extras.cuandaRig.parents };
const ankleRestY = rigModel.joints[15][1];

const sceneData = {
  ...baseScene,
  entities: baseScene.entities.map((e, i) => ({ id: i + 1, ...e, kind: e.kind === 'ramp' ? 4 : 0 })),
};
const fac = buildFacilityExpansion(1000);
for (const e of fac.entities) sceneData.entities.push(e);

let passed = 0, failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) { passed++; console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`); }
};

console.log('=== Cúanda Corrective Audit — 7-Defect Regression Verification ===');

// 1. Ramp orientation & continuity (Access Bridge, Track 1 Bridge, Track 3 Mounds/Waves)
const checkMonotonic = (z, x0, x1, expectRising) => {
  const yA = probeGroundAt(sceneData, x0, z, expectRising ? 0.9 : 2.5).y;
  const yB = probeGroundAt(sceneData, x1, z, expectRising ? 2.5 : 0.9).y;
  return { yA, yB, ok: expectRising ? (yB > yA + 0.25) : (yA > yB + 0.25) };
};
const abW = checkMonotonic(-7.2, 21.8, 25.4, true);
const abE = checkMonotonic(-7.2, 31.8, 35.4, false);
const t1U1 = checkMonotonic(0.0, 44.2, 49.8, true);
const t1U2 = checkMonotonic(0.0, 53.2, 57.8, true);
const t1D1 = checkMonotonic(0.0, 70.2, 74.8, false);
const t1D2 = checkMonotonic(0.0, 78.2, 83.8, false);
const t3M1 = checkMonotonic(12.0, 45.9, 48.1, true);
const t3M2 = checkMonotonic(12.0, 49.9, 52.1, false);
check(
  'Fix #1: All Access Bridge, Track 1 & Track 3 ramps oriented in correct direction (zero 180° inversions)',
  abW.ok && abE.ok && t1U1.ok && t1U2.ok && t1D1.ok && t1D2.ok && t3M1.ok && t3M2.ok,
  `BridgeW ${abW.yA.toFixed(2)}->${abW.yB.toFixed(2)}m, BridgeE ${abE.yA.toFixed(2)}->${abE.yB.toFixed(2)}m, T1Up2 ${t1U2.yA.toFixed(2)}->${t1U2.yB.toFixed(2)}m`
);

// 2. Gallery pedestals foot grounding (NO 14cm sinking into pedestals!)
const gal = buildAnimationGalleryFromPack(anaPack, 4000);
for (let f = 0; f < 40; f++) stepAnimationGallery(gal.dolls, anaPack, rigModel, [52, 1.5, -18], 1 / 60);
let worstPedestalPen = 0;
let worstClip = '';
for (const key of ['idle', 'walk', 'wave', 'cheer', 'dance', 'punch_jab', 'punch_cross', 'block', 'interact']) {
  const d = gal.dolls.find((x) => x.clipKey === key);
  const lSoleLocal = d.rigWorldMats[15][13] - ankleRestY;
  const rSoleLocal = d.rigWorldMats[18][13] - ankleRestY;
  const minSole = Math.min(lSoleLocal, rSoleLocal);
  if (minSole < worstPedestalPen) { worstPedestalPen = minSole; worstClip = key; }
}
check(
  'Fix #2A: Gallery mannequins stand flush on pedestals (eliminated -14cm sinking on Wave/Cheer/Dance/Punch)',
  worstPedestalPen > -0.015,
  `worstSolePen=${(worstPedestalPen * 100).toFixed(2)}cm (${worstClip || 'none'})`
);

// 3. Standing on top of solid blocks (Reference_Cube at y=1.00m — NO 32cm leg sinking!)
const refCube = sceneData.entities.find((e) => e.name === 'Reference_Cube' || (e.size && e.size[1] === 1 && e.pos[1] === 0 && e.solid && e.tag !== 'ground'));
const cubeX = refCube ? refCube.pos[0] : 1.7;
const cubeZ = refCube ? refCube.pos[2] : 1.5;
const cubeTop = refCube ? (refCube.pos[1] + refCube.size[1]) : 1.0;
const cubeProbe = probeGroundAt(sceneData, cubeX, cubeZ, cubeTop);
const cubeState = createCharacterAnimState();
const idleSample = sampleRetargetedClip(anaPack.clips.idle, 0.25);
let cubeRes;
for (let f = 0; f < 20; f++) {
  cubeRes = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, idleSample, cubeState, {
    x: cubeX, y: cubeTop, z: cubeZ, yaw: 0, speed: 0, dt: 1 / 60, sceneData, enableIK: true,
  });
}
const cubeSoleL = cubeRes.world[15][13] - ankleRestY;
const cubeSoleR = cubeRes.world[18][13] - ankleRestY;
check(
  'Fix #2B: Standing on top of solid block (y=1.00m) detects block surface & eliminates leg sinking',
  Math.abs(cubeProbe.y - cubeTop) < 0.01 && Math.abs(cubeSoleL) < 0.01 && Math.abs(cubeSoleR) < 0.01,
  `probeY=${cubeProbe.y.toFixed(2)}m (expected ${cubeTop.toFixed(2)}m), soleErrL=${(cubeSoleL*100).toFixed(2)}cm, soleErrR=${(cubeSoleR*100).toFixed(2)}cm`
);

// 4. Stopping & turning in place releases FootLock immediately (feet NEVER stay pinned behind body!)
const turnState = createCharacterAnimState();
const walkSample = sampleRetargetedClip(anaPack.clips.walk, 0.25);
for (let f = 0; f < 25; f++) {
  computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, walkSample, turnState, {
    x: 45 + f * 0.025, y: 0.04, z: 6.0, yaw: Math.PI * 0.5, speed: 1.5, dt: 1 / 60, sceneData, enableIK: true,
  });
}
// Now stop and rotate 180 deg!
const stopRes = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, idleSample, turnState, {
  x: 45.6, y: 0.04, z: 6.0, yaw: -Math.PI * 0.5, speed: 0.0, dt: 1 / 60, sceneData, enableIK: true,
});
check(
  'Fix #6: Stopping / turning in place immediately releases FootLock (feet never drag behind torso)',
  !stopRes.diag.lLocked && !stopRes.diag.rLocked && turnState.footLockL.weight === 0 && turnState.footLockR.weight === 0,
  `lLocked=${stopRes.diag.lLocked}, rLocked=${stopRes.diag.rLocked}`
);

// 5. Ana Rigging — Shorts vertices (Y=0.52..0.56m) properly weighted to thighs!
const readAcc = (idx) => {
  const acc = gltf.accessors[idx], bv = gltf.bufferViews[acc.bufferView];
  const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const n = acc.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type]);
  if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + off, n);
  return new Uint8Array(bin.buffer, bin.byteOffset + off, n);
};
const prim = gltf.meshes[0].primitives[0];
const pos = readAcc(prim.attributes.POSITION);
const jnt = readAcc(prim.attributes.JOINTS_0);
const wgt = readAcc(prim.attributes.WEIGHTS_0);
let shortsThighSum = 0, shortsCnt = 0;
for (let v = 0; v < pos.length / 3; v++) {
  const y = pos[v * 3 + 1];
  if (y >= 0.52 && y <= 0.56) {
    shortsCnt++;
    for (let k = 0; k < 4; k++) if (jnt[v * 4 + k] === 13 || jnt[v * 4 + k] === 16) shortsThighSum += wgt[v * 4 + k];
  }
}
const shortsThighRatio = shortsThighSum / Math.max(1, shortsCnt);
check(
  'Fix #5: Ana shorts region (Y=0.52..0.56m) properly skinned to L_THIGH/R_THIGH (no shorts tear)',
  shortsThighRatio >= 0.75,
  `thighWeightInShorts=${(shortsThighRatio * 100).toFixed(1)}% across ${shortsCnt} verts (was 17.0%)`
);

// 6. Sleeping orientation on bed (horizontal 90° supine/side — NOT 180° feet-in-the-sky!)
const lieSample = sampleRetargetedClip(anaPack.clips.lie_idle, 0.5);
const lieState = createCharacterAnimState();
const lieRes = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, lieSample, lieState, {
  x: 0, y: 0.50, z: 0, yaw: Math.PI, dt: 1 / 60, sceneData: null, lying: true, enableIK: false,
});
const headY = lieRes.world[4][13];
const pelvisY = lieRes.world[0][13];
const footY = lieRes.world[15][13];
const bodyHorizontal = Math.abs(headY - pelvisY) < 0.25 && Math.abs(footY - pelvisY) < 0.30;
check(
  'Fix #4: Bed sleeping pose is horizontal (~90° human lying, NOT 180° inverted feet-up)',
  bodyHorizontal,
  `headY=${headY.toFixed(2)}m, pelvisY=${pelvisY.toFixed(2)}m, footY=${footY.toFixed(2)}m`
);

// 7. NPC solid wall collision (zero wall penetration, zero magic climbing onto tall blocks!)
const wallScene = {
  entities: [
    { id: 1, name: 'Floor', tag: 'ground', kind: 0, pos: [60, -0.5, 0], size: [60, 0.5, 60], solid: true },
    { id: 2, name: 'Solid_Wall', tag: 'wall', kind: 0, pos: [50, 0, 0], size: [0.8, 2.0, 6.0], solid: true },
    { id: 3, name: 'Tall_Block', tag: 'crate', kind: 0, pos: [54, 0, 0], size: [1.2, 1.0, 1.2], solid: true, climbable: true },
  ],
};
const testGrid = new FacilityNavGrid();
testGrid.rebuild(wallScene);
const wallNpc = createFacilityNpc({
  id: 901, name: 'Collision_Tester', role: 'nav_agent', skin: 'ana',
  pos: [47.0, 0.0, 0.0], speed: 2.5, useAStar: true,
  patrolPoints: [[56.0, 0.0]],
});
let penetratedWall = false, climbedTallBlock = false;
const wallBox = entityAABB(wallScene.entities[1]);
const blkBox = entityAABB(wallScene.entities[2]);
for (let f = 0; f < 360; f++) {
  stepFacilityNpcs([wallNpc], testGrid, wallScene, anaPack, simplePack, rigModel, null, 1 / 60, f / 60);
  if (wallNpc.x > wallBox[0] - 0.15 && wallNpc.x < wallBox[3] + 0.15 &&
      wallNpc.z > wallBox[2] - 0.15 && wallNpc.z < wallBox[5] + 0.15) penetratedWall = true;
  if (wallNpc.x > blkBox[0] - 0.15 && wallNpc.x < blkBox[3] + 0.15 &&
      wallNpc.z > blkBox[2] - 0.15 && wallNpc.z < blkBox[5] + 0.15) penetratedWall = true;
  if (wallNpc.y > 0.35) climbedTallBlock = true;
}
const reachedGoal = Math.hypot(wallNpc.x - 56.0, wallNpc.z - 0.0) < 1.2;
check(
  'Fix #3: NPC navigates cleanly around wall & tall block (zero wall penetration, zero magic block climb)',
  !penetratedWall && !climbedTallBlock && reachedGoal && classifyFacilityEntity(wallScene.entities[2], 0) === 'blocker',
  `penetratedWall=${penetratedWall}, climbedTallBlock=${climbedTallBlock}, reachedGoal=${reachedGoal}, end=(${wallNpc.x.toFixed(1)},${wallNpc.y.toFixed(2)},${wallNpc.z.toFixed(1)})`
);

console.log(`\nResumo Corrective Audit Fixes Suite: ${passed} PASSOU | ${failed} FALHOU`);
process.exit(failed > 0 ? 1 : 0);
