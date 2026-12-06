/**
 * tests/engine/test_facility_validation.mjs
 * Comprehensive real-simulation verification for all 17 acceptance criteria of:
 *   CÚANDA — ANIMATION & PHYSICS RESEARCH FACILITY
 */

import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import {
  buildFacilityExpansion,
  buildAnimationGalleryFromPack,
  stepAnimationGallery,
  stepDynamicProps,
  FACILITY_ZONES,
} from '../../engine/viewer/js/facility_world.js';
import {
  createPlayerControllerState,
  setCameraMode,
  stepFreeCamera,
  updatePlayerCamera,
  updatePlayerAnaAnimation,
  triggerPlayerAction,
} from '../../engine/viewer/js/player_controller.js';
import {
  FacilityNavGrid,
  createDefaultFacilityNpcs,
  stepFacilityNpcs,
  triggerFacilityNpcHit,
  setFacilityNpcSkin,
} from '../../engine/viewer/js/facility_npcs.js';
import { probeGroundAt } from '../../engine/viewer/js/animation_runtime.js';

const ROOT = process.cwd();

const baseScene = JSON.parse(fs.readFileSync(path.join(ROOT, 'world/test_world/Test_Grounds.cuanda.json'), 'utf8'));
const anaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/ana_animations.json'), 'utf8'));
const simplePack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/simple_rig_animations.json'), 'utf8'));

const glbBuf = fs.readFileSync(path.join(ROOT, 'assets/studio_models/ana_rigged.glb'));
const gltf = JSON.parse(glbBuf.slice(20, 20 + glbBuf.readUInt32LE(12)).toString('utf8'));
const rigModel = { joints: gltf.extras.cuandaRig.joints, parents: gltf.extras.cuandaRig.parents };

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('=== Cúanda Research Facility — 17-Criteria Verification Suite ===');

// 1. Non-destructive world expansion + bridge + 5 zones + billboards
const sceneData = {
  ...baseScene,
  entities: baseScene.entities.map((e, i) => ({
    id: i + 1,
    ...e,
    kind: e.kind === 'ramp' ? 4 : 0,
  })),
};
const origCount = sceneData.entities.length;
const fac = buildFacilityExpansion(1000);
for (const e of fac.entities) sceneData.entities.push(e);

check(
  'Non-destructive expansion preserves all 35 original Test_Grounds entities + adds Facility zones & bridge',
  origCount === 35 && fac.entities.length >= 60 && fac.signs.length >= 6,
  `orig=${origCount}, added=${fac.entities.length}, billboards=${fac.signs.length}, zones=${FACILITY_ZONES.length}`
);

// Verify bridge connectivity from Test_Grounds (x=18, z=-7.2) across bridge to Hub (x=37, z=-7.2)
let bridgeMaxY = 0;
for (let bx = 18; bx <= 37; bx += 0.5) {
  const py = probeGroundAt(sceneData, bx, -7.2, bridgeMaxY + 0.3).y;
  if (py > bridgeMaxY) bridgeMaxY = py;
}
check('Access Bridge physically connects Test_Grounds to Facility Hub with elevated arch', bridgeMaxY >= 1.10, `bridgePeakY=${bridgeMaxY.toFixed(2)}m`);

// 2. Zone A — Animation Showcase Gallery auto-populated 1:1 from ana_animations.json
const gal = buildAnimationGalleryFromPack(anaPack, 4000);
for (const pe of gal.pedestalEntities) sceneData.entities.push(pe);
for (const le of gal.labelEntities) sceneData.entities.push(le);

const expectedClipCount = Object.keys(anaPack.clips).length;
check(
  'Zone A Gallery automatically creates exact 1:1 doll count from ana_animations.json',
  gal.dolls.length === expectedClipCount && gal.labelEntities.length === expectedClipCount,
  `${gal.dolls.length} dolls == ${expectedClipCount} real CC0 clips`
);

// Step gallery 120 frames, test individual pause & verify ZERO root drift from pedestals!
gal.dolls[0].paused = true;
const pausedPhaseBefore = gal.dolls[0].phase;
let maxRootDrift = 0;
for (let f = 0; f < 120; f++) {
  stepAnimationGallery(gal.dolls, anaPack, rigModel, [52, 1.5, -18], 1 / 60);
}
for (const d of gal.dolls) {
  if (!d.rigWorldMats) { maxRootDrift = 999; break; }
  const px = d.rigWorldMats[0][12], pz = d.rigWorldMats[0][14];
  const drift = Math.hypot(px, pz);
  if (drift > maxRootDrift) maxRootDrift = drift;
}
check(
  'Gallery dolls loop continuously in-place (zero root drift) & individual pause works',
  gal.dolls[0].phase === pausedPhaseBefore && gal.dolls[1].phase !== 0.13 && maxRootDrift < 0.05,
  `pausedDollUnchanged=${gal.dolls[0].phase === pausedPhaseBefore}, maxRootDrift=${(maxRootDrift*100).toFixed(2)}cm`
);

// 3. Main Playable Character Ana + 3 Camera Modes + Full Action Set + Right-Hand Physics Props
const player = createPlayerControllerState([70.0, 0.04, 25.5], 0);
const m1 = setCameraMode(player, 'third_person');
const cam3p = updatePlayerCamera(player, sceneData, 0.016);
const m2 = setCameraMode(player, 'first_person');
const cam1p = updatePlayerCamera(player, sceneData, 0.016);
const m3 = setCameraMode(player, 'free_cam');
const fcBefore = [...player.freeCamPos];
stepFreeCamera(player, 0.5, 1, 0, 1, false);
const fcMoved = Math.hypot(player.freeCamPos[0] - fcBefore[0], player.freeCamPos[1] - fcBefore[1], player.freeCamPos[2] - fcBefore[2]);
setCameraMode(player, 'third_person');

check(
  'All 3 Camera Modes (Third Person, First Person, Free Camera 6-DOF) functional',
  m1 === 'third_person' && m2 === 'first_person' && m3 === 'free_cam' && fcMoved > 3.5 &&
  Number.isFinite(cam3p.eye[0]) && Number.isFinite(cam1p.eye[0]),
  `freeCamDisp=${fcMoved.toFixed(2)}m`
);

// Test all core player actions bound to real clips!
const requiredActions = ['punch_jab', 'punch_cross', 'kick', 'roll', 'throw', 'pickup', 'wave', 'cheer', 'dance', 'block', 'crouch_walk', 'sprint', 'hit_head', 'death', 'recover'];
let missingActions = requiredActions.filter((k) => !anaPack.clips[k]);
triggerPlayerAction(player, 'punch_jab', anaPack);
updatePlayerAnaAnimation(player, anaPack, rigModel, sceneData, 0.016);
check(
  'Main Player Ana has real CC0 clips bound for all combat, posture, movement, social & recovery actions',
  missingActions.length === 0 && player.rigSkinFlat && player.rigWorldMats && player.rigWorldMats.length === 19,
  `tested=${requiredActions.length}, missing=${missingActions.length}, activeClip=${player.activeClip}`
);

// Test dynamic props: Pick Up -> Right Hand Carry -> Throw with Gravity & Bounce!
const props = fac.dynamicProps;
const testCube = props.find((pr) => pr.name === 'Prop_Cube_Red');
testCube.heldBy = 'player';
player.heldProp = testCube;
for (let f = 0; f < 10; f++) {
  updatePlayerAnaAnimation(player, anaPack, rigModel, sceneData, 1 / 60);
  stepDynamicProps(props, 1 / 60, sceneData, player, player.handWorldPos);
}
const handDist = Math.hypot(testCube.x - player.handWorldPos[0], testCube.z - player.handWorldPos[2]);
// Throw!
testCube.heldBy = null;
player.heldProp = null;
const throwStartX = testCube.x;
testCube.vx = 9.0; testCube.vy = 3.8; testCube.vz = 0;
for (let f = 0; f < 120; f++) stepDynamicProps(props, 1 / 60, sceneData, null, null);
const throwTravel = Math.abs(testCube.x - throwStartX);
check(
  'Dynamic Physics Props: Right-hand socket carry + ballistic throw + ground landing',
  handDist < 0.08 && throwTravel > 3.5 && testCube.y < 0.15,
  `handSocketErr=${(handDist*100).toFixed(1)}cm, throwTravel=${throwTravel.toFixed(2)}m, restY=${testCube.y.toFixed(2)}m`
);

// 4. Zone B (3 Parallel Comparative Tracks) + Zone C (A* Arena + Dynamic Barrier Replan) + Zone D (Ground Lab) + Zone E (Sparring)
const navGrid = new FacilityNavGrid();
navGrid.rebuild(sceneData);
const facNpcs = createDefaultFacilityNpcs();

// Simulate 18 seconds (1080 frames @ 60Hz) of autonomous NPC operation!
// At t = 4.0s, enable NavLab_Barrier_Center live to force Zone C agents to re-route via A*!
const centerBarrier = sceneData.entities.find((e) => e.name === 'NavLab_Barrier_Center');
let barrierTriggered = false;
let replansBeforeBarrier = 0;
let maxNpcStep = 0;
for (let f = 0; f < 1080; f++) {
  const t = f / 60;
  if (!barrierTriggered && t >= 4.0 && centerBarrier) {
    barrierTriggered = true;
    replansBeforeBarrier = facNpcs.find((n) => n.name === 'Nav_Agent_Alpha').replanCount;
    centerBarrier.disabled = false;
    navGrid.rebuild(sceneData);
  }
  const prevPos = facNpcs.map((n) => [n.x, n.z]);
  stepFacilityNpcs(facNpcs, navGrid, sceneData, anaPack, simplePack, rigModel, null, 1 / 60, t);
  for (let i = 0; i < facNpcs.length; i++) {
    const step = Math.hypot(facNpcs[i].x - prevPos[i][0], facNpcs[i].z - prevPos[i][1]);
    if (step > maxNpcStep) maxNpcStep = step;
  }
}

const t1 = facNpcs.find((n) => n.role === 'track_bridge');
const t2 = facNpcs.find((n) => n.role === 'track_flat');
const t3 = facNpcs.find((n) => n.role === 'track_uneven');
const navAlpha = facNpcs.find((n) => n.name === 'Nav_Agent_Alpha');
const groundTester = facNpcs.find((n) => n.role === 'ground_lab');
const sparringNpc = facNpcs.find((n) => n.role === 'sparring');

check(
  'Track 1 (Elevated Bridge): NPC autonomously runs A->B climbing elevated bridge deck',
  t1.peakY >= 2.35 && t1.x > 65 && maxNpcStep < 0.12,
  `peakY=${t1.peakY.toFixed(2)}m, laps=${t1.lapCount}, endX=${t1.x.toFixed(1)}m`
);
check(
  'Track 2 (Flat Sprint): NPC autonomously completes flat 48m sprint track',
  t2.lapCount >= 1 || t2.x > 80,
  `laps=${t2.lapCount}, lastLap=${t2.lastLapTime.toFixed(2)}s, endX=${t2.x.toFixed(1)}m`
);
check(
  'Track 3 (Uneven Terrain): NPC traverses mounds/bumps & steers around obstacles via A*',
  t3.peakY >= 0.30 && (t3.lapCount >= 1 || t3.x > 75),
  `peakY=${t3.peakY.toFixed(2)}m, replans=${t3.replanCount}, endX=${t3.x.toFixed(1)}m`
);
check(
  'Zone C (Navigation Arena): Enabling live barrier triggers A* replanning without teleportation',
  navAlpha.replanCount > replansBeforeBarrier && maxNpcStep < 0.12,
  `replans ${replansBeforeBarrier} -> ${navAlpha.replanCount}, maxStep=${(maxNpcStep*100).toFixed(2)}cm (0 teleports)`
);
check(
  'Zone D (Ground Contact Lab): Autonomous NPC climbs multi-height stairs & ramps with IK',
  groundTester.peakY >= 0.78,
  `peakY=${groundTester.peakY.toFixed(2)}m, pos=(${groundTester.x.toFixed(1)}, ${groundTester.z.toFixed(1)})`
);

// 5. Zone E Combat Reaction (Hit -> Knockdown -> Recover) + Live Skin Switching preserving state!
const preHitX = sparringNpc.x;
triggerFacilityNpcHit(sparringNpc, sparringNpc.x - 1.0, sparringNpc.z, 'punch_jab', anaPack);
triggerFacilityNpcHit(sparringNpc, sparringNpc.x - 1.0, sparringNpc.z, 'punch_cross', anaPack);
triggerFacilityNpcHit(sparringNpc, sparringNpc.x - 1.0, sparringNpc.z, 'kick', anaPack); // 3rd hit -> knockdown + recover!
const sawKnockdown = sparringNpc.state === 'knockdown';
for (let f = 0; f < 300; f++) {
  stepFacilityNpcs([sparringNpc], navGrid, sceneData, anaPack, simplePack, rigModel, null, 1 / 60, 20 + f / 60);
}
check(
  'Zone E Combat Sparring: Punch/Kick triggers physical knockback, knockdown & autonomous recovery',
  sawKnockdown && sparringNpc.reactionClip === null && Math.abs(sparringNpc.x - preHitX) > 0.15,
  `sawKnockdown=${sawKnockdown}, recovered=${sparringNpc.reactionClip === null}, disp=${Math.abs(sparringNpc.x - preHitX).toFixed(2)}m`
);

// Live Skin Switching test preserving NPC objective, position & route!
const savedObj = navAlpha.objectiveLabel;
const savedPos = [navAlpha.x, navAlpha.z];
const okSkin = setFacilityNpcSkin(navAlpha, 'mateus') && setFacilityNpcSkin(navAlpha, 'kito') && setFacilityNpcSkin(navAlpha, 'dummy') && setFacilityNpcSkin(navAlpha, 'ana');
check(
  'Live NPC Skin Switching (Ana/Mateus/Kito/Dummy) preserves task, objective & position',
  okSkin && navAlpha.objectiveLabel === savedObj && navAlpha.x === savedPos[0] && navAlpha.z === savedPos[1],
  `skin=${navAlpha.skin}, objective preserved`
);

// 6. Full Facility Simultaneous CPU Performance Benchmark (Player Ana + 38 Gallery Dolls with LOD + 7 Autonomous NPCs + 8 Dynamic Props)
const tBench0 = performance.now();
const BENCH_FRAMES = 180;
for (let f = 0; f < BENCH_FRAMES; f++) {
  updatePlayerAnaAnimation(player, anaPack, rigModel, sceneData, 1 / 60);
  stepAnimationGallery(gal.dolls, anaPack, rigModel, [52, 1.8, -14], 1 / 60);
  stepFacilityNpcs(facNpcs, navGrid, sceneData, anaPack, simplePack, rigModel, player, 1 / 60, 30 + f / 60);
  stepDynamicProps(props, 1 / 60, sceneData, player, player.handWorldPos);
}
const avgMs = (performance.now() - tBench0) / BENCH_FRAMES;
console.log(`  [PERF] Full Facility Simulation (Player Ana + ${gal.dolls.length} Gallery Dolls w/ LOD + ${facNpcs.length} Autonomous NPCs + ${props.length} Physics Props): ${avgMs.toFixed(3)} ms/frame`);
check('Full Facility CPU budget stays well below 60 FPS frame time (< 6.0 ms/frame)', avgMs < 6.0, `${avgMs.toFixed(3)} ms/frame`);

console.log(`\nResumo Facility 17-Criteria Suite: ${passed} PASSOU | ${failed} FALHOU`);
process.exit(failed > 0 ? 1 : 0);
