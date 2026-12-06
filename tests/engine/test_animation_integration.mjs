/**
 * tests/engine/test_animation_integration.mjs
 * Automated verification suite for:
 *  - External CC0 Retargeted Animation Packs (Ana 19-bone + Mateus/Kito 12-bone)
 *  - Proportion & bone-length preservation (zero limb stretching/deformation)
 *  - Multi-speed locomotion transitions (Idle -> Walk -> Jog -> Run -> Stop)
 *  - Before vs After: Foot Sliding, Ground Probing, World-Space Foot Locking,
 *    Pelvis Compensation, Two-Bone Analytical Leg IK on Flat Ground, 24.4° Ramp & 0.25m Stairs
 *  - Posture & Upper-body layers (Sit/Lie/Wave/Carry/Interact) + rigWorldMats hand socket fix
 *  - CPU Performance scaling (3 / 10 / 30 NPCs)
 */

import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import {
  computeRigSkinMatrices,
  createZeroPose,
  evaluateNaturalTargetPose,
} from '../../engine/viewer/js/character_animator.js';
import {
  createCharacterAnimState,
  stepRetargetedAnimation,
  computeGroundedRigSkinMatrices,
  evaluateSimpleRigFromPack,
  probeGroundAt,
  sampleRetargetedClip,
} from '../../engine/viewer/js/animation_runtime.js';

const ROOT = process.cwd();

function loadAnaRigFromGlb() {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/studio_models/ana_rigged.glb'));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const rigMeta = gltf.extras.cuandaRig;
  return { joints: rigMeta.joints, parents: rigMeta.parents, names: rigMeta.names };
}

function loadScene() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'world/test_world/Test_Grounds.cuanda.json'), 'utf8'));
}

const anaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/ana_animations.json'), 'utf8'));
const simplePack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/simple_rig_animations.json'), 'utf8'));
const { joints, parents } = loadAnaRigFromGlb();
const sceneData = loadScene();

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function dist3(ax, ay, az, bx, by, bz) {
  return Math.hypot(ax - bx, ay - by, az - bz);
}

function jointPos(worldMats, idx) {
  const m = worldMats[idx];
  return [m[12], m[13], m[14]];
}

console.log('=== Cúanda Animation Retargeting & Ground Contact Verification Suite ===');

// 1. Confirm rigWorldMats bug fix & hand socket validity
{
  const procRes = computeRigSkinMatrices(joints, createZeroPose());
  const st = createCharacterAnimState();
  const sample = stepRetargetedAnimation(st, anaPack, { speed: 0 }, 0.016);
  const groundedRes = computeGroundedRigSkinMatrices(joints, parents, sample, st, {
    x: 0, y: 0, z: 0, yaw: 0, dt: 0.016, sceneData, enableIK: true,
  });
  check(
    'rigWorldMats property contract (world exists, worldMats undefined)',
    Array.isArray(procRes.world) && procRes.world.length === 19 && procRes.worldMats === undefined &&
    Array.isArray(groundedRes.world) && groundedRes.world.length === 19,
    `world.length=${groundedRes.world.length}, rHandY=${groundedRes.world[12][13].toFixed(3)}m`
  );
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/renderer.js'), 'utf8');
  check(
    'renderer.js assigns npc.rigWorldMats = res.world (no res.worldMats)',
    !rendererSrc.includes('res.worldMats') && rendererSrc.includes('npc.rigWorldMats = res.world'),
    'verified in engine/viewer/renderer.js'
  );
}

// 2. Pack integrity & bone proportion preservation across ALL 25 Ana clips
{
  const clipNames = Object.keys(anaPack.clips);
  check('Ana pack contains >= 20 real CC0 retargeted clips', clipNames.length >= 20, `${clipNames.length} clips`);
  const simpleNames = Object.keys(simplePack.clips);
  check('Mateus/Kito 12-bone pack contains >= 12 real CC0 clips', simpleNames.length >= 12, `${simpleNames.length} clips`);

  // Measure rest bone segment lengths on Ana
  const restSegs = [];
  for (let i = 1; i < joints.length; i++) {
    const p = parents[i];
    const len = dist3(joints[i][0], joints[i][1], joints[i][2],
                      joints[p][0], joints[p][1], joints[p][2]);
    restSegs.push({ i, p, len });
  }

  let maxBoneLenErr = 0;
  let badQuats = 0;
  let nanCount = 0;
  for (const name of clipNames) {
    const clip = anaPack.clips[name];
    for (let s = 0; s < 10; s++) {
      const u = s / 10;
      const sample = sampleRetargetedClip(clip, u);
      for (let b = 0; b < 19; b++) {
        const q = sample.quats[b];
        const qn = Math.hypot(q[0], q[1], q[2], q[3]);
        if (!Number.isFinite(qn) || Math.abs(qn - 1.0) > 1e-3) badQuats++;
      }
      const st = createCharacterAnimState();
      const res = computeGroundedRigSkinMatrices(joints, parents, sample, st, {
        x: 0, y: 0, z: 0, yaw: 0, dt: 0.016, sceneData, enableIK: false,
      });
      for (let v = 0; v < res.skinFlat.length; v++) {
        if (!Number.isFinite(res.skinFlat[v])) nanCount++;
      }
      for (const seg of restSegs) {
        const a = jointPos(res.world, seg.i);
        const b = jointPos(res.world, seg.p);
        const err = Math.abs(dist3(a[0], a[1], a[2], b[0], b[1], b[2]) - seg.len);
        if (err > maxBoneLenErr) maxBoneLenErr = err;
      }
    }
  }
  check(
    'Zero NaN/Inf and unit quaternions across all 25 Ana clips',
    badQuats === 0 && nanCount === 0,
    `badQuats=${badQuats}, nanCount=${nanCount}`
  );
  check(
    'Zero bone stretching / limb deformation across all 25 Ana clips (FK)',
    maxBoneLenErr < 1e-4,
    `maxBoneLenErr=${(maxBoneLenErr * 1000).toFixed(4)} mm`
  );
}

// 3. Multi-speed locomotion Idle -> Walk -> Jog -> Run -> Stop + Foot Sliding BEFORE vs AFTER
function runFlatWalkMeasure(enableIK) {
  const st = createCharacterAnimState();
  const dt = 1 / 60;
  let x = 0, z = 4.0;
  let prevL = null, prevR = null;
  let slideAccum = 0, contactSteps = 0;
  let maxPen = 0, maxFloat = 0;
  let maxJointJumpDeg = 0;
  let prevQuats = null;
  const speedSchedule = [
    { dur: 0.5, v: 0.0 },
    { dur: 1.5, v: 1.35 }, // Walk
    { dur: 1.5, v: 2.35 }, // Jog
    { dur: 1.5, v: 3.35 }, // Run
    { dur: 0.8, v: 0.0 },  // Stop -> Idle
  ];

  for (const seg of speedSchedule) {
    const steps = Math.round(seg.dur / dt);
    for (let k = 0; k < steps; k++) {
      z -= seg.v * dt; // Ana faces -Z at yaw=0
      const sample = stepRetargetedAnimation(st, anaPack, { speed: seg.v }, dt);
      if (prevQuats) {
        for (let b = 0; b < 19; b++) {
          const a = prevQuats[b], c = sample.quats[b];
          const dot = Math.min(1, Math.abs(a[0]*c[0] + a[1]*c[1] + a[2]*c[2] + a[3]*c[3]));
          const deg = (2 * Math.acos(dot) * 180) / Math.PI;
          if (deg > maxJointJumpDeg) maxJointJumpDeg = deg;
        }
      }
      prevQuats = sample.quats.map((q) => [q[0], q[1], q[2], q[3]]);

      const res = computeGroundedRigSkinMatrices(joints, parents, sample, st, {
        x, y: 0, z, yaw: 0, dt, sceneData, enableIK,
      });

      const lAnk = jointPos(res.world, 15);
      const rAnk = jointPos(res.world, 18);
      const lW = [x + lAnk[0], lAnk[1], z + lAnk[2]];
      const rW = [x + rAnk[0], rAnk[1], z + rAnk[2]];
      const soleOff = 0.0848; // Ana's ankleRestY

      const lGround = probeGroundAt(sceneData, lW[0], lW[2], 0).y;
      const rGround = probeGroundAt(sceneData, rW[0], rW[2], 0).y;
      const lSoleErr = (lW[1] - soleOff) - lGround;
      const rSoleErr = (rW[1] - soleOff) - rGround;
      const minSoleErr = Math.min(lSoleErr, rSoleErr);
      if (minSoleErr < 0 && -minSoleErr > maxPen) maxPen = -minSoleErr;

      // Measure horizontal foot slip during stance (when contact weight > 0.70)
      if (seg.v > 0.4 && seg.v < 1.6) {
        if (sample.contactL > 0.70 && prevL) {
          slideAccum += Math.hypot(lW[0] - prevL[0], lW[2] - prevL[2]);
          contactSteps++;
        }
        if (sample.contactR > 0.70 && prevR) {
          slideAccum += Math.hypot(rW[0] - prevR[0], rW[2] - prevR[2]);
          contactSteps++;
        }
      }
      // Track steady-state idle float relative to actual probed surface (including sidewalks!)
      if (seg.v < 0.05 && k > 15 && minSoleErr > maxFloat) maxFloat = minSoleErr;
      prevL = lW;
      prevR = rW;
    }
  }
  const avgSlipRate = contactSteps > 0 ? (slideAccum / (contactSteps * dt)) : 0;
  return { avgSlipRate, maxPenCm: maxPen * 100, maxFloatCm: maxFloat * 100, maxJointJumpDeg };
}

{
  const before = runFlatWalkMeasure(false);
  const after = runFlatWalkMeasure(true);
  console.log(`  [METRIC] Flat Walk->Jog->Run->Stop BEFORE (FK only): slip=${before.avgSlipRate.toFixed(3)} m/s, maxPen=${before.maxPenCm.toFixed(2)} cm, idleFloat=${before.maxFloatCm.toFixed(2)} cm, maxJointStep=${before.maxJointJumpDeg.toFixed(1)}°`);
  console.log(`  [METRIC] Flat Walk->Jog->Run->Stop AFTER  (IK+Lock): slip=${after.avgSlipRate.toFixed(3)} m/s, maxPen=${after.maxPenCm.toFixed(2)} cm, idleFloat=${after.maxFloatCm.toFixed(2)} cm, maxJointStep=${after.maxJointJumpDeg.toFixed(1)}°`);
  check(
    'World-Space Foot Locking significantly reduces walk stance foot sliding',
    after.avgSlipRate < before.avgSlipRate * 0.5,
    `${before.avgSlipRate.toFixed(3)} -> ${after.avgSlipRate.toFixed(3)} m/s (-${(((before.avgSlipRate - after.avgSlipRate) / Math.max(1e-6, before.avgSlipRate)) * 100).toFixed(1)}%)`
  );
  check(
    'Zero foot penetration & floating on flat ground with IK',
    after.maxPenCm < 1.0 && after.maxFloatCm < 1.5,
    `maxPen=${after.maxPenCm.toFixed(2)}cm, idleFloat=${after.maxFloatCm.toFixed(2)}cm`
  );
  check(
    'Smooth Idle -> Walk -> Jog -> Run -> Stop transitions (no quaternion snap)',
    after.maxJointJumpDeg < 22.0,
    `maxJointStep=${after.maxJointJumpDeg.toFixed(1)}°/frame`
  );
}

// 4. Ramp (24.4° Ramp_01) & Stairs (0.25m steps) BEFORE vs AFTER Ground Contact IK
function measureUnevenTerrain(label, points, enableIK) {
  const st = createCharacterAnimState();
  const dt = 1 / 60;
  let maxPen = 0, maxFloat = 0, sumErr = 0, count = 0;
  let maxLegLenErrMm = 0;
  const restThighL = dist3(...joints[13], ...joints[14]);
  const restShinL = dist3(...joints[14], ...joints[15]);
  const soleOff = 0.0848;

  for (const pt of points) {
    const baseProbe = probeGroundAt(sceneData, pt.x, pt.z, pt.yHint);
    const rootY = baseProbe.y;
    // Settle 20 frames at this position (idle/standing on slope or step)
    let res = null;
    for (let k = 0; k < 20; k++) {
      const sample = stepRetargetedAnimation(st, anaPack, { speed: 0.0 }, dt);
      res = computeGroundedRigSkinMatrices(joints, parents, sample, st, {
        x: pt.x, y: rootY, z: pt.z, yaw: pt.yaw, dt, sceneData, enableIK,
      });
    }
    const sinY = Math.sin(pt.yaw), cosY = Math.cos(pt.yaw);
    for (const ankleIdx of [15, 18]) {
      const a = jointPos(res.world, ankleIdx);
      const wx = pt.x + a[0] * cosY - a[2] * sinY;
      const wz = pt.z + a[0] * sinY + a[2] * cosY;
      const wy = rootY + a[1];
      const footGround = probeGroundAt(sceneData, wx, wz, rootY);
      const soleY = wy - soleOff;
      const err = soleY - footGround.y;
      if (err < 0 && -err > maxPen) maxPen = -err;
      if (err > 0 && err > maxFloat) maxFloat = err;
      sumErr += Math.abs(err);
      count++;
    }
    // Check two-bone IK preserves exact femur & tibia lengths
    const hipL = jointPos(res.world, 13), kneeL = jointPos(res.world, 14), ankL = jointPos(res.world, 15);
    const e1 = Math.abs(dist3(...hipL, ...kneeL) - restThighL) * 1000;
    const e2 = Math.abs(dist3(...kneeL, ...ankL) - restShinL) * 1000;
    if (e1 > maxLegLenErrMm) maxLegLenErrMm = e1;
    if (e2 > maxLegLenErrMm) maxLegLenErrMm = e2;
  }
  return {
    label,
    meanErrCm: (sumErr / Math.max(1, count)) * 100,
    maxPenCm: maxPen * 100,
    maxFloatCm: maxFloat * 100,
    maxLegLenErrMm,
  };
}

{
  // Ramp_Slope_01 in Test_Grounds.cuanda.json: pos [-8.5, 0, 0.5], size [2.6, 1.25, 2.75], ramp_dir 0 (rises along -Z from z=1.875 to z=-0.875)
  // Standing sideways (yaw = PI/2) puts left & right feet at different heights along the 24.4° slope!
  const rampPoints = [
    { x: -8.5, z: 1.10, yHint: 0.35, yaw: Math.PI * 0.5 },
    { x: -8.5, z: 0.50, yHint: 0.62, yaw: Math.PI * 0.5 },
    { x: -8.5, z: -0.10, yHint: 0.90, yaw: Math.PI * 0.35 },
  ];
  const rampBefore = measureUnevenTerrain('Ramp_Slope_01 (24.4°)', rampPoints, false);
  const rampAfter = measureUnevenTerrain('Ramp_Slope_01 (24.4°)', rampPoints, true);
  console.log(`  [METRIC] Ramp 24.4° BEFORE (FK): meanErr=${rampBefore.meanErrCm.toFixed(2)}cm, maxPen=${rampBefore.maxPenCm.toFixed(2)}cm, maxFloat=${rampBefore.maxFloatCm.toFixed(2)}cm`);
  console.log(`  [METRIC] Ramp 24.4° AFTER  (IK): meanErr=${rampAfter.meanErrCm.toFixed(2)}cm, maxPen=${rampAfter.maxPenCm.toFixed(2)}cm, maxFloat=${rampAfter.maxFloatCm.toFixed(2)}cm, legLenErr=${rampAfter.maxLegLenErrMm.toFixed(3)}mm`);

  check(
    'Ramp 24.4° Ground Probing + Pelvis + Two-Bone Leg IK eliminates foot penetration/floating',
    rampAfter.meanErrCm < rampBefore.meanErrCm * 0.35 && rampAfter.maxPenCm < 1.2 && rampAfter.maxFloatCm < 1.5,
    `meanErr ${rampBefore.meanErrCm.toFixed(2)} -> ${rampAfter.meanErrCm.toFixed(2)} cm`
  );
  check(
    'Two-Bone Analytical Leg IK preserves exact femur & tibia lengths (zero stretching)',
    rampAfter.maxLegLenErrMm < 0.5,
    `maxLegLenErr=${rampAfter.maxLegLenErrMm.toFixed(4)} mm`
  );

  // Stair_Step_1..5 in Test_Grounds.cuanda.json: x=-5.6, z=1.6, 1.05, 0.50, -0.05, -0.60 (depth 0.55m, height +0.25m per step)
  // Step boundaries at z = 1.325 (step 1->2), z = 0.775 (step 2->3), z = 0.225 (step 3->4): straddling puts feet 0.25m apart vertically!
  const stairPoints = [
    { x: -5.6, z: 1.325, yHint: 0.45, yaw: Math.PI * 0.5 },
    { x: -5.6, z: 0.775, yHint: 0.70, yaw: Math.PI * 0.5 },
    { x: -5.6, z: 0.225, yHint: 0.95, yaw: Math.PI * 0.5 },
  ];
  const stairBefore = measureUnevenTerrain('Stairs (0.25m)', stairPoints, false);
  const stairAfter = measureUnevenTerrain('Stairs (0.25m)', stairPoints, true);
  console.log(`  [METRIC] Stairs 0.25m BEFORE (FK): meanErr=${stairBefore.meanErrCm.toFixed(2)}cm, maxPen=${stairBefore.maxPenCm.toFixed(2)}cm, maxFloat=${stairBefore.maxFloatCm.toFixed(2)}cm`);
  console.log(`  [METRIC] Stairs 0.25m AFTER  (IK): meanErr=${stairAfter.meanErrCm.toFixed(2)}cm, maxPen=${stairAfter.maxPenCm.toFixed(2)}cm, maxFloat=${stairAfter.maxFloatCm.toFixed(2)}cm`);

  check(
    'Stairs 0.25m Ground Probing + Pelvis + Two-Bone Leg IK adapts both feet accurately',
    stairAfter.meanErrCm < stairBefore.meanErrCm * 0.35 && stairAfter.maxPenCm < 1.5,
    `meanErr ${stairBefore.meanErrCm.toFixed(2)} -> ${stairAfter.meanErrCm.toFixed(2)} cm`
  );
}

// 5. Posture transitions & Upper-Body Layers + Simple 12-bone Rig (Mateus/Kito)
{
  const st = createCharacterAnimState();
  let ok = true;
  const states = [
    { speed: 0, sitting: true },
    { speed: 0, sitting: true, postureExiting: true },
    { speed: 0, lying: true },
    { speed: 1.3, greeting: true },
    { speed: 1.3, carrying: true },
    { speed: 0, interacting: true },
  ];
  for (const s of states) {
    for (let k = 0; k < 20; k++) {
      const sample = stepRetargetedAnimation(st, anaPack, s, 1 / 60);
      const res = computeGroundedRigSkinMatrices(joints, parents, sample, st, {
        x: 0, y: 0, z: 0, yaw: 0, dt: 1 / 60, sceneData,
        sitting: Boolean(s.sitting), lying: Boolean(s.lying),
        enableIK: !s.sitting && !s.lying,
      });
      for (let v = 0; v < res.skinFlat.length; v++) {
        if (!Number.isFinite(res.skinFlat[v])) ok = false;
      }
    }
  }
  check('All posture & upper-body layers (Sit/Lie/Wave/Carry/Interact) run cleanly', ok);

  const stSimple = createCharacterAnimState();
  const poseWalk = evaluateSimpleRigFromPack(stSimple, simplePack, { smoothSpeed: 1.4 }, {}, 0.016);
  const poseSit = evaluateSimpleRigFromPack(stSimple, simplePack, { smoothSpeed: 0 }, { sitting: true }, 0.016);
  const simpleOk = Number.isFinite(poseWalk.lThighX) && Number.isFinite(poseSit.hipDY) && poseSit.lThighX > 1.0 && poseSit.lKneeX < -1.0;
  check(
    'Simple 12-bone rig (Mateus/Kito) driven by real retargeted CC0 pack',
    simpleOk,
    `walk.lThighX=${poseWalk.lThighX.toFixed(2)}rad, sit.lThighX=${poseSit.lThighX.toFixed(2)}rad, sit.lKneeX=${poseSit.lKneeX.toFixed(2)}rad`
  );
}

// 6. CPU Performance Scaling Benchmark (3 / 10 / 30 NPCs with full retargeted sampling + Ground Probing + Two-Bone IK)
{
  function bench(count) {
    const states = Array.from({ length: count }, () => createCharacterAnimState());
    // Warmup
    for (let f = 0; f < 10; f++) {
      for (let i = 0; i < count; i++) {
        const s = stepRetargetedAnimation(states[i], anaPack, { speed: 1.4 + (i % 3) * 0.7 }, 1 / 60);
        computeGroundedRigSkinMatrices(joints, parents, s, states[i], {
          x: -6.5 + (i % 5) * 1.5, y: 0, z: -3.5 + (i % 4), yaw: 0.4 * i, dt: 1 / 60, sceneData, enableIK: true,
        });
      }
    }
    const frames = 200;
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      for (let i = 0; i < count; i++) {
        const s = stepRetargetedAnimation(states[i], anaPack, { speed: 1.4 + (i % 3) * 0.7 }, 1 / 60);
        computeGroundedRigSkinMatrices(joints, parents, s, states[i], {
          x: -6.5 + (i % 5) * 1.5, y: 0, z: -3.5 + (i % 4), yaw: 0.4 * i, dt: 1 / 60, sceneData, enableIK: true,
        });
      }
    }
    return (performance.now() - t0) / frames;
  }
  const ms3 = bench(3);
  const ms10 = bench(10);
  const ms30 = bench(30);
  console.log(`  [PERF] Retargeted Anim + Ground Probing + Two-Bone Leg IK: 3 NPCs=${ms3.toFixed(3)} ms/frame | 10 NPCs=${ms10.toFixed(3)} ms/frame | 30 NPCs=${ms30.toFixed(3)} ms/frame`);
  check(
    'CPU Performance stays well within 60Hz budget (30 NPCs < 3.0 ms/frame)',
    ms30 < 3.0,
    `3=${ms3.toFixed(3)}ms, 10=${ms10.toFixed(3)}ms, 30=${ms30.toFixed(3)}ms`
  );
}

console.log(`\nResumo Animation & IK Suite: ${passed} PASSOU | ${failed} FALHOU`);
process.exit(failed > 0 ? 1 : 0);
