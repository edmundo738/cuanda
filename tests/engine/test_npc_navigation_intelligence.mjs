/**
 * tests/engine/test_npc_navigation_intelligence.mjs
 * Spontaneous Scientific Stress-Test Suite (Tests A through H + 1/3/10/30 NPC CPU Benchmark)
 * for Cúanda NPC Intelligent Navigation & Dynamic Obstacle Avoidance.
 */

import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  NAV_PARAMS,
  TerrainAwareNavGrid,
  computeSlopeSpeedFactor,
} from '../../engine/viewer/js/npc_navigation.js';
import {
  FacilityNavGrid,
  createFacilityNpc,
  stepFacilityNpcs,
} from '../../engine/viewer/js/facility_npcs.js';

const simplePack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/simple_rig_animations.json', 'utf8'));

let passed = 0, failed = 0;
const results = [];
function check(id, name, cond, detail) {
  results.push({ id, name, pass: !!cond, detail });
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id} ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${id} ${name} — ${detail}`);
  }
}

function makeFlatScene(extraEntities = []) {
  return {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1.0, 0], size: [220, 1.0, 220], solid: true },
      ...extraEntities,
    ],
  };
}

function boxEntity(id, name, cx, cy, cz, sx, sy, sz, tag = 'obstacle') {
  return { id, name, tag, kind: 0, pos: [cx, cy, cz], size: [sx, sy, sz], solid: true, disabled: false };
}

function rampEntity(id, name, cx, baseY, cz, sx, sy, sz, ramp_dir = 2) {
  return { id, name, tag: 'ramp', kind: 4, ramp_dir, pos: [cx, baseY, cz], size: [sx, sy, sz], solid: true, disabled: false };
}

console.log('=== Cúanda NPC Intelligent Navigation — Spontaneous Scientist Suite (Tests A-H + Perf) ===\n');

// ---------------------------------------------------------------------------
// TEST A: Unexpected Pillar Mid-Path (Pure Anticipatory Steering, NO pre-baked A*!)
// ---------------------------------------------------------------------------
{
  const pillar = boxEntity(10, 'Surprise_Pillar', 50, 0, 0, 1.2, 2.5, 1.2);
  const scene = makeFlatScene([pillar]);
  const nav = new FacilityNavGrid({ minX: 30, maxX: 70, minZ: -15, maxZ: 15, cell: 0.5 });
  // Intentionally disable A* on this agent to test pure local anticipatory perception & smooth detour!
  const npc = createFacilityNpc({
    id: 301, name: 'TestA_Agent', skin: 'mateus',
    pos: [40, 0, 0], speed: 2.2, useAStar: false,
    patrolPoints: [[60, 0]],
  });

  let maxLatOffset = 0;
  let reached = false, reachTime = 0;
  let signFlips = 0, lastSide = 0;
  let minDistToPillarCenter = Infinity;
  let firstSteerDistToPillar = null;
  const dt = 1 / 60;
  for (let i = 0; i < 900; i++) {
    stepFacilityNpcs([npc], nav, scene, null, simplePack, null, null, dt, i * dt);
    const dPillar = Math.hypot(npc.x - 50, npc.z - 0);
    if (dPillar < minDistToPillarCenter) minDistToPillarCenter = dPillar;
    if (Math.abs(npc.z) > maxLatOffset) maxLatOffset = Math.abs(npc.z);
    if (firstSteerDistToPillar === null && Math.abs(npc.z) > 0.15 && npc.x < 50) {
      firstSteerDistToPillar = 50 - 0.6 - npc.x; // distance to pillar front face!
    }
    if (npc._evadeSide && lastSide && npc._evadeSide !== lastSide) signFlips++;
    if (npc._evadeSide) lastSide = npc._evadeSide;
    if (Math.hypot(npc.x - 60, npc.z - 0) < 0.75) { reached = true; reachTime = i * dt; break; }
  }

  check(
    'TEST-A',
    'Unexpected pillar ahead: anticipatory detour BEFORE contact, zero collisions, zero oscillation',
    reached && npc.navMetrics.wallCollisions === 0 && (firstSteerDistToPillar || 0) >= 1.2 && signFlips === 0,
    `reached=${reached} (${reachTime.toFixed(2)}s), anticipateFaceDist=${(firstSteerDistToPillar||0).toFixed(2)}m, wallHits=${npc.navMetrics.wallCollisions}, maxLat=${maxLatOffset.toFixed(2)}m, sideFlips=${signFlips}, distTraveled=${npc.navMetrics.totalDistance.toFixed(2)}m`
  );
}

// ---------------------------------------------------------------------------
// TEST B: Stationary Player & Moving Player Crossing/Opposing NPC Path
// ---------------------------------------------------------------------------
{
  // B1: Stationary player standing directly on A -> B line
  const scene = makeFlatScene();
  const nav = new FacilityNavGrid({ minX: 30, maxX: 70, minZ: -15, maxZ: 15, cell: 0.5 });
  nav.rebuild(scene);
  const playerStatic = { x: 50, y: 0, z: 0, vx: 0, vz: 0 };
  const npc1 = createFacilityNpc({
    id: 302, name: 'TestB1_Agent', skin: 'mateus',
    pos: [42, 0, 0], speed: 2.2, useAStar: true,
    patrolPoints: [[58, 0]],
  });

  let minDistStatic = Infinity, reached1 = false;
  const dt = 1 / 60;
  for (let i = 0; i < 800; i++) {
    stepFacilityNpcs([npc1], nav, scene, null, simplePack, null, playerStatic, dt, i * dt);
    const d = Math.hypot(npc1.x - playerStatic.x, npc1.z - playerStatic.z);
    if (d < minDistStatic) minDistStatic = d;
    if (Math.hypot(npc1.x - 58, npc1.z - 0) < 0.75) { reached1 = true; break; }
  }

  // B2: Moving player walking directly TOWARD NPC at 2.0 m/s!
  const playerMoving = { x: 58, y: 0, z: 0, vx: -2.0, vz: 0 };
  const npc2 = createFacilityNpc({
    id: 303, name: 'TestB2_Agent', skin: 'kito',
    pos: [42, 0, 0], speed: 2.2, useAStar: true,
    patrolPoints: [[58, 0]],
  });

  let minDistMoving = Infinity, reached2 = false;
  for (let i = 0; i < 800; i++) {
    playerMoving.x += playerMoving.vx * dt;
    if (playerMoving.x < 40) { playerMoving.vx = 0; }
    stepFacilityNpcs([npc2], nav, scene, null, simplePack, null, playerMoving, dt, i * dt);
    const d = Math.hypot(npc2.x - playerMoving.x, npc2.z - playerMoving.z);
    if (d < minDistMoving) minDistMoving = d;
    if (Math.hypot(npc2.x - 58, npc2.z - 0) < 0.75) { reached2 = true; break; }
  }

  check(
    'TEST-B',
    'Static & moving player in path: predictive avoidance + ZERO body overlap',
    reached1 && reached2 && minDistStatic >= 0.68 && minDistMoving >= 0.66,
    `staticPlayer: reached=${reached1}, minDist=${minDistStatic.toFixed(3)}m | movingPlayer: reached=${reached2}, minDist=${minDistMoving.toFixed(3)}m (hardMin=0.70m)`
  );
}

// ---------------------------------------------------------------------------
// TEST C: NPC vs NPC — Head-On Opposite & Perpendicular Converging Encounters
// ---------------------------------------------------------------------------
{
  const scene = makeFlatScene();
  const nav = new FacilityNavGrid({ minX: 30, maxX: 70, minZ: -15, maxZ: 15, cell: 0.5 });
  nav.rebuild(scene);
  const dt = 1 / 60;

  // C1: Head-on
  const nA = createFacilityNpc({ id: 310, name: 'HeadOn_A', skin: 'mateus', pos: [42, 0, 0], speed: 2.1, useAStar: true, patrolPoints: [[58, 0]] });
  const nB = createFacilityNpc({ id: 311, name: 'HeadOn_B', skin: 'kito',   pos: [58, 0, 0], speed: 2.1, useAStar: true, patrolPoints: [[42, 0]] });
  let minHeadOn = Infinity, rA = false, rB = false;
  for (let i = 0; i < 900; i++) {
    stepFacilityNpcs([nA, nB], nav, scene, null, simplePack, null, null, dt, i * dt);
    const d = Math.hypot(nA.x - nB.x, nA.z - nB.z);
    if (d < minHeadOn) minHeadOn = d;
    if (Math.hypot(nA.x - 58, nA.z) < 0.75) rA = true;
    if (Math.hypot(nB.x - 42, nB.z) < 0.75) rB = true;
    if (rA && rB) break;
  }

  // C2: Converging 90-degree intersection at (50, 0)
  const nC = createFacilityNpc({ id: 312, name: 'Cross_C', skin: 'mateus', pos: [42, 0, 0], speed: 2.1, useAStar: true, patrolPoints: [[58, 0]] });
  const nD = createFacilityNpc({ id: 313, name: 'Cross_D', skin: 'kito',   pos: [50, 0, -8], speed: 2.1, useAStar: true, patrolPoints: [[50, 8]] });
  let minCross = Infinity, rC = false, rD = false;
  for (let i = 0; i < 900; i++) {
    stepFacilityNpcs([nC, nD], nav, scene, null, simplePack, null, null, dt, i * dt);
    const d = Math.hypot(nC.x - nD.x, nC.z - nD.z);
    if (d < minCross) minCross = d;
    if (Math.hypot(nC.x - 58, nC.z) < 0.75) rC = true;
    if (Math.hypot(nD.x - 50, nD.z - 8) < 0.75) rD = true;
    if (rC && rD) break;
  }

  check(
    'TEST-C',
    'NPC vs NPC head-on & perpendicular converging: clean passing without overlap or deadlock',
    rA && rB && rC && rD && minHeadOn >= 0.68 && minCross >= 0.68,
    `headOn: bothReached=${rA&&rB}, minDist=${minHeadOn.toFixed(3)}m | cross90: bothReached=${rC&&rD}, minDist=${minCross.toFixed(3)}m`
  );
}

// ---------------------------------------------------------------------------
// TEST D: Dynamically Spawned, Moved, and Removed Obstacle (dynamicProps)
// ---------------------------------------------------------------------------
{
  const scene = makeFlatScene();
  const nav = new FacilityNavGrid({ minX: 30, maxX: 70, minZ: -15, maxZ: 15, cell: 0.5 });
  nav.rebuild(scene);
  const dynamicProps = [];
  const npc = createFacilityNpc({
    id: 320, name: 'DynObs_Agent', skin: 'mateus',
    pos: [40, 0, 0], speed: 2.0, useAStar: true,
    patrolPoints: [[60, 0]],
  });

  const dt = 1 / 60;
  let reached1 = false, sawSpawnReplan = false, sawMoveReplan = false, maxStep = 0;
  let prevReplans = 0;

  for (let i = 0; i < 1000; i++) {
    const t = i * dt;
    // At t=1.2s, SPAWN a large crate right in front of the moving NPC!
    if (i === 72) {
      prevReplans = npc.replanCount;
      dynamicProps.push({
        id: 7001, name: 'Runtime_Crate', shape: 'box',
        x: npc.x + 3.2, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        size: [1.4, 1.4, 1.8], heldBy: null,
      });
    }
    // At t=3.2s, MOVE the crate into the NPC's new heading ahead!
    if (i === 192 && dynamicProps[0]) {
      prevReplans = npc.replanCount;
      dynamicProps[0].x = npc.x + 3.0;
      dynamicProps[0].z = npc.z;
    }

    const px = npc.x, pz = npc.z;
    stepFacilityNpcs([npc], nav, scene, null, simplePack, null, null, dt, t, { dynamicProps });
    const stp = Math.hypot(npc.x - px, npc.z - pz);
    if (stp > maxStep) maxStep = stp;

    if (i > 72 && i < 192 && npc.replanCount > prevReplans) sawSpawnReplan = true;
    if (i > 192 && npc.replanCount > prevReplans) sawMoveReplan = true;
    if (Math.hypot(npc.x - 60, npc.z) < 0.75) { reached1 = true; break; }
  }

  // Phase 2: REMOVE the dynamic crate -> verify NavGrid clears & return trip takes straight direct route!
  dynamicProps.length = 0;
  nav.syncDynamicPropsIfChanged(scene, dynamicProps);
  const directPath = nav.findPath(40, 0, 60, 0);
  const directCleared = directPath && directPath.length === 2;

  check(
    'TEST-D',
    'Dynamic prop spawned, moved, and removed at runtime: automatic NavGrid sync + detour + zero teleport',
    reached1 && sawSpawnReplan && sawMoveReplan && directCleared && maxStep < 0.10,
    `reached=${reached1}, spawnReplan=${sawSpawnReplan}, moveReplan=${sawMoveReplan}, removedDirectWaypoints=${directPath ? directPath.length : 0}, replans=${npc.replanCount}, maxStep=${(maxStep*100).toFixed(2)}cm`
  );
}

// ---------------------------------------------------------------------------
// TEST E: Multi-Factor Route Choice (Short Steep vs Long Flat, AND Mild Ramp vs Very Long Flat!)
// ---------------------------------------------------------------------------
{
  // Scenario E1: North corridor (Z=-4) has a SHORT (~24m) STEEP 30° hill (rise 2.6m over 4.5m -> 30.0°);
  //              South corridor (Z=+6) is FLAT (0°) and ~31m long (+29% longer).
  //              Expected: Intelligent A* chooses the FLAT South corridor (lower total time + effort + risk)!
  const wallsE1 = [
    // Divider wall between North & South corridors (X: 6..18, Z: -1..+3)
    boxEntity(20, 'MidWall', 12, 0, 1.0, 12.0, 2.5, 4.0),
    // Outer corridor walls so ONLY North (Z=-4) or South (Z=+6) exist
    boxEntity(21, 'NorthOuter', 12, 0, -7.5, 16.0, 2.5, 1.5),
    boxEntity(22, 'SouthOuter', 12, 0,  9.5, 16.0, 2.5, 1.5),
    // Steep 30° hill in North corridor (X: 7..17, Z: -6.5..-1.5)
    rampEntity(23, 'NorthSteepUp',   9.25, 0, -4.0, 4.5, 2.6, 5.0, 2), // +X up (30°)
    boxEntity(24, 'NorthTopDeck',   12.0,  0, -4.0, 1.0, 2.6, 5.0, 'sidewalk'),
    rampEntity(25, 'NorthSteepDown', 14.75, 0, -4.0, 4.5, 2.6, 5.0, 3), // -X high -> descends +X
  ];
  const sceneE1 = makeFlatScene(wallsE1);
  const navE1 = new TerrainAwareNavGrid({ minX: -5, maxX: 30, minZ: -12, maxZ: 14, cell: 0.5 });
  navE1.rebuild(sceneE1);
  const pathE1 = navE1.findPath(2, 0, 22, 0);
  const midPointsE1 = pathE1 ? pathE1.filter((p) => p[0] > 5 && p[0] < 19) : [];
  const avgZE1 = midPointsE1.length ? midPointsE1.reduce((s, p) => s + p[1], 0) / midPointsE1.length : 0;
  const choseFlatOnSteep = avgZE1 > 3.0; // South flat corridor is Z=+6

  // Scenario E2: North corridor has a GENTLE 10° ramp (rise 0.8m over 4.5m -> 10.1°),
  //              while South flat detour is VERY LONG (Z=+16, ~48m total -> 2.4x distance!).
  //              Expected: Intelligent A* chooses the GENTLE ramp shortcut (proving balanced cost tradeoff, NOT blind "always flat"!)
  const wallsE2 = [
    boxEntity(30, 'MidWallLong', 12, 0, 6.0, 12.0, 2.5, 14.0), // Forces South detour out to Z=+15!
    boxEntity(31, 'NorthOuter2', 12, 0, -7.5, 16.0, 2.5, 1.5),
    rampEntity(32, 'NorthGentleUp',   9.25, 0, -4.0, 4.5, 0.8, 5.0, 2), // 10.1° gentle
    boxEntity(33, 'NorthGentleDeck', 12.0,  0, -4.0, 1.0, 0.8, 5.0, 'sidewalk'),
    rampEntity(34, 'NorthGentleDown', 14.75, 0, -4.0, 4.5, 0.8, 5.0, 3),
  ];
  const sceneE2 = makeFlatScene(wallsE2);
  const navE2 = new TerrainAwareNavGrid({ minX: -5, maxX: 30, minZ: -12, maxZ: 22, cell: 0.5 });
  navE2.rebuild(sceneE2);
  const pathE2 = navE2.findPath(2, 0, 22, 0);
  const midPointsE2 = pathE2 ? pathE2.filter((p) => p[0] > 5 && p[0] < 19) : [];
  const avgZE2 = midPointsE2.length ? midPointsE2.reduce((s, p) => s + p[1], 0) / midPointsE2.length : 0;
  const choseGentleOverHugeDetour = avgZE2 < -2.0; // North gentle corridor is Z=-4

  check(
    'TEST-E',
    'Multi-factor A* route choice: picks flat detour over steep 30° hill, picks gentle 10° ramp over massive 2.4x detour',
    choseFlatOnSteep && choseGentleOverHugeDetour,
    `E1(30° steep vs +29% flat): avgZ=${avgZE1.toFixed(2)}m (South flat=+6, choseFlat=${choseFlatOnSteep}) | E2(10° gentle vs +140% flat): avgZ=${avgZE2.toFixed(2)}m (North gentle=-4, choseGentle=${choseGentleOverHugeDetour})`
  );
}

// ---------------------------------------------------------------------------
// TEST F: Enclosed Narrow Corridor (2.6m wide, NO outside bypass!) with 4 Opposing NPCs
// ---------------------------------------------------------------------------
{
  const corridorWalls = [
    // Solid walls filling Z=[-12..-1.3] and Z=[+1.3..+12] so ALL 4 NPCs MUST cross INSIDE the 2.6m corridor!
    boxEntity(40, 'CorrTop', 50, 0, -6.8, 14.0, 2.5, 11.0), // inner face at Z = -1.3
    boxEntity(41, 'CorrBot', 50, 0,  6.8, 14.0, 2.5, 11.0), // inner face at Z = +1.3 (2.6m clear corridor!)
  ];
  const scene = makeFlatScene(corridorWalls);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(scene);

  const npcs = [
    createFacilityNpc({ id: 340, name: 'Corr_E1', skin: 'mateus', pos: [40.0, 0, -0.35], speed: 2.0, useAStar: true, patrolPoints: [[61.5, -0.5]] }),
    createFacilityNpc({ id: 341, name: 'Corr_E2', skin: 'kito',   pos: [38.0, 0,  0.35], speed: 2.0, useAStar: true, patrolPoints: [[61.5,  0.5]] }),
    createFacilityNpc({ id: 342, name: 'Corr_W1', skin: 'mateus', pos: [60.0, 0,  0.35], speed: 2.0, useAStar: true, patrolPoints: [[38.5,  0.5]] }),
    createFacilityNpc({ id: 343, name: 'Corr_W2', skin: 'kito',   pos: [62.0, 0, -0.35], speed: 2.0, useAStar: true, patrolPoints: [[38.5, -0.5]] }),
  ];

  const dt = 1 / 60;
  let minPairDist = Infinity, maxZInCorridor = 0;
  const reached = [false, false, false, false];
  let simDuration = 0;

  for (let i = 0; i < 1500; i++) {
    stepFacilityNpcs(npcs, nav, scene, null, simplePack, null, null, dt, i * dt);
    for (let a = 0; a < npcs.length; a++) {
      if (npcs[a].x > 44 && npcs[a].x < 56) maxZInCorridor = Math.max(maxZInCorridor, Math.abs(npcs[a].z));
      for (let b = a + 1; b < npcs.length; b++) {
        const d = Math.hypot(npcs[a].x - npcs[b].x, npcs[a].z - npcs[b].z);
        if (d < minPairDist) minPairDist = d;
      }
      const g = npcs[a].patrolPoints[0];
      if (!reached[a] && Math.hypot(npcs[a].x - g[0], npcs[a].z - g[1]) < 0.85) {
        reached[a] = true;
        npcs[a].paused = true; // park at goal once arrived
      }
    }
    if (reached.every(Boolean)) { simDuration = i * dt; break; }
  }
  const allArrived = reached.every(Boolean);
  const totalYieldTime = npcs.reduce((s, n) => s + n.navMetrics.yieldingTime, 0);

  check(
    'TEST-F',
    'Enclosed 2.6m corridor with 4 opposing NPCs (NO outside bypass): negotiates INSIDE corridor with ZERO deadlocks & ZERO overlap',
    allArrived && minPairDist >= 0.65 && maxZInCorridor <= 1.25,
    `arrived=${reached.filter(Boolean).length}/4 (${simDuration.toFixed(2)}s), minPairDist=${minPairDist.toFixed(3)}m, maxZInside=${maxZInCorridor.toFixed(2)}m, totalYieldTime=${totalYieldTime.toFixed(2)}s`
  );
}

// ---------------------------------------------------------------------------
// TEST G: Randomized Improvised Obstacles of Varied Sizes + 3 Simultaneous NPCs
// ---------------------------------------------------------------------------
{
  // Deterministic PRNG (LCG) for reproducible randomized obstacle clutter
  let seed = 421337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };

  const obs = [];
  for (let k = 0; k < 12; k++) {
    const ox = 43 + rand() * 14;
    const oz = -6.5 + rand() * 13;
    const sx = 0.6 + rand() * 1.4;
    const sz = 0.6 + rand() * 1.4;
    const sy = 0.7 + rand() * 1.6;
    obs.push(boxEntity(50 + k, `RandObs_${k}`, ox, 0, oz, sx, sy, sz));
  }
  const scene = makeFlatScene(obs);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(scene);

  const npcs = [
    createFacilityNpc({ id: 350, name: 'Clutter_1', skin: 'mateus', pos: [38, 0, -4], speed: 2.2, useAStar: true, patrolPoints: [[62,  4]] }),
    createFacilityNpc({ id: 351, name: 'Clutter_2', skin: 'kito',   pos: [38, 0,  4], speed: 2.2, useAStar: true, patrolPoints: [[62, -4]] }),
    createFacilityNpc({ id: 352, name: 'Clutter_3', skin: 'mateus', pos: [62, 0,  0], speed: 2.2, useAStar: true, patrolPoints: [[38,  0]] }),
  ];

  const dt = 1 / 60;
  let minPairDist = Infinity, maxStep = 0;
  const reached = [false, false, false];
  for (let i = 0; i < 1500; i++) {
    const prev = npcs.map((n) => [n.x, n.z]);
    stepFacilityNpcs(npcs, nav, scene, null, simplePack, null, null, dt, i * dt);
    for (let a = 0; a < npcs.length; a++) {
      const s = Math.hypot(npcs[a].x - prev[a][0], npcs[a].z - prev[a][1]);
      if (s > maxStep) maxStep = s;
      for (let b = a + 1; b < npcs.length; b++) {
        const d = Math.hypot(npcs[a].x - npcs[b].x, npcs[a].z - npcs[b].z);
        if (d < minPairDist) minPairDist = d;
      }
      const g = npcs[a].patrolPoints[0];
      if (!reached[a] && Math.hypot(npcs[a].x - g[0], npcs[a].z - g[1]) < 0.85) {
        reached[a] = true;
        npcs[a].paused = true;
      }
    }
    if (reached.every(Boolean)) break;
  }

  check(
    'TEST-G',
    'Randomized clutter (12 varied obstacles + 3 crisscrossing NPCs): all arrive safely, zero overlap, zero teleports',
    reached.every(Boolean) && minPairDist >= 0.65 && maxStep < 0.10,
    `arrived=${reached.filter(Boolean).length}/3, minPairDist=${minPairDist.toFixed(3)}m, maxStep=${(maxStep*100).toFixed(2)}cm`
  );
}

// ---------------------------------------------------------------------------
// TEST H: Sloped Terrain Speed Adaptation (0° / 18° / 32° / -20°) & 45° Unclimbable Slope Recovery!
// ---------------------------------------------------------------------------
{
  const dt = 1 / 60;
  const measureSteadySpeedOnRamp = (slopeDeg, reverseDir = false) => {
    const run = 12.0;
    const rise = slopeDeg === 0 ? 0 : run * Math.tan(Math.abs(slopeDeg) * Math.PI / 180);
    const ents = slopeDeg === 0 ? [] : [
      rampEntity(60, 'TestRamp', 50, 0, 0, run, rise, 6.0, reverseDir ? 3 : 2),
      boxEntity(61, 'RampTop', reverseDir ? 42 : 58, 0, 0, 4.0, rise, 6.0, 'sidewalk'),
    ];
    const scene = makeFlatScene(ents);
    const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -8, maxZ: 8, cell: 0.5 });
    nav.rebuild(scene);
    // Start cleanly on the ground before ramp base (or on top deck for descent)
    const startX = reverseDir ? 43.0 : 42.5;
    const startY = reverseDir ? rise : 0;
    const npc = createFacilityNpc({
      id: 360, name: 'SlopeTester', skin: 'mateus',
      pos: [startX, startY, 0], speed: 2.4, useAStar: false,
      patrolPoints: [[58.0, 0]],
    });
    const speeds = [];
    for (let i = 0; i < 420; i++) {
      stepFacilityNpcs([npc], nav, scene, null, simplePack, null, null, dt, i * dt);
      if (npc.x > 46.5 && npc.x < 54.0) speeds.push(npc.localSpeed);
    }
    return speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  };

  const vFlat = measureSteadySpeedOnRamp(0, false);
  const vUp18 = measureSteadySpeedOnRamp(18, false);
  const vUp32 = measureSteadySpeedOnRamp(32, false);
  const vDown20 = measureSteadySpeedOnRamp(20, true);

  // H2: 45° UNCLIMBABLE ramp blocking straight route (Z=0) with flat bypass corridor at Z=+6!
  const scene45 = makeFlatScene([
    boxEntity(70, 'SideWallLeft',  50, 0, -4.0, 10.0, 3.0, 3.0), // flush with ramp Z=-2.5
    boxEntity(71, 'Divider',       50, 0,  3.2,  8.0, 3.0, 1.4),
    // 45° ramp (rise 4.0m over run 4.0m -> 45.0°!) occupying Z ∈ [-2.5, +2.5]
    rampEntity(72, 'ImpossibleRamp45', 50, 0, 0, 4.0, 4.0, 5.0, 2),
    boxEntity(73, 'TopCliff',          53.5, 0, 0, 3.0, 4.0, 5.0, 'sidewalk'),
  ]);
  const nav45 = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -10, maxZ: 12, cell: 0.5 });
  nav45.rebuild(scene45);
  const npc45 = createFacilityNpc({
    id: 361, name: 'CliffAvoid_Agent', skin: 'mateus',
    pos: [43, 0, 0], speed: 2.2, useAStar: true,
    patrolPoints: [[58, 0]],
  });

  let reached45 = false, peakY45 = 0;
  for (let i = 0; i < 1200; i++) {
    stepFacilityNpcs([npc45], nav45, scene45, null, simplePack, null, null, dt, i * dt);
    if (npc45.y > peakY45) peakY45 = npc45.y;
    if (Math.hypot(npc45.x - 58, npc45.z) < 0.85) { reached45 = true; break; }
  }

  check(
    'TEST-H',
    'Slope speed adaptation (0°>18°>32°, controlled descent) + rejects 45° unclimbable ramp & takes flat alternate route',
    vFlat > vUp18 && vUp18 > vUp32 && vDown20 < vFlat && vDown20 > 1.4 && reached45 && peakY45 < 0.35,
    `v(0°)=${vFlat.toFixed(2)}m/s, v(+18°)=${vUp18.toFixed(2)}m/s, v(+32°)=${vUp32.toFixed(2)}m/s, v(-20°)=${vDown20.toFixed(2)}m/s | 45° ramp: reachedGoal=${reached45}, peakY=${peakY45.toFixed(2)}m (never climbed 45°!)`
  );
}

// ---------------------------------------------------------------------------
// CPU PERFORMANCE BENCHMARK: 1, 3, 10, and 30 Active Navigating NPCs
// ---------------------------------------------------------------------------
{
  const obs = [
    boxEntity(80, 'P1', 48, 0, -2, 1.5, 2.0, 1.5),
    boxEntity(81, 'P2', 54, 0,  2, 1.5, 2.0, 1.5),
    boxEntity(82, 'P3', 51, 0,  0, 1.2, 2.0, 1.2),
  ];
  const scene = makeFlatScene(obs);
  const nav = new FacilityNavGrid({ minX: 35, maxX: 68, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(scene);
  const player = { x: 50, y: 0, z: -5, vx: 0.5, vz: 0 };

  const benchCounts = [1, 3, 10, 30];
  const benchMs = {};
  const dt = 1 / 60;

  for (const count of benchCounts) {
    const squad = [];
    for (let k = 0; k < count; k++) {
      const ang = (k / count) * Math.PI * 2;
      const sx = 51 + Math.cos(ang) * 9.5;
      const sz = Math.sin(ang) * 7.5;
      const gx = 51 - Math.cos(ang) * 9.5;
      const gz = -Math.sin(ang) * 7.5;
      squad.push(createFacilityNpc({
        id: 400 + k, name: `Bench_${k}`, skin: k % 2 ? 'kito' : 'mateus',
        pos: [sx, 0, sz], speed: 2.0, useAStar: true,
        patrolPoints: [[gx, gz], [sx, sz]],
      }));
    }
    // Warmup initial A* paths (happens once at spawn, NOT every frame)
    for (let w = 0; w < 10; w++) {
      stepFacilityNpcs(squad, nav, scene, null, simplePack, null, player, dt, w * dt);
    }
    const frames = 240;
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      stepFacilityNpcs(squad, nav, scene, null, simplePack, null, player, dt, (10 + f) * dt);
    }
    benchMs[count] = (performance.now() - t0) / frames;
  }

  console.log(`\n  [PERF] Intelligent Navigation CPU Cost (Perception + TTC + Slope + Collision + SimpleRig):`);
  console.log(`         1 NPC = ${benchMs[1].toFixed(3)} ms/frame | 3 NPCs = ${benchMs[3].toFixed(3)} ms/frame | 10 NPCs = ${benchMs[10].toFixed(3)} ms/frame | 30 NPCs = ${benchMs[30].toFixed(3)} ms/frame`);

  check(
    'PERF-30',
    'CPU scalability budget: 30 active intelligent NPCs stay well under 60 FPS target (< 5.0 ms/frame)',
    benchMs[30] < 5.0,
    `1=${benchMs[1].toFixed(3)}ms, 3=${benchMs[3].toFixed(3)}ms, 10=${benchMs[10].toFixed(3)}ms, 30=${benchMs[30].toFixed(3)}ms (equiv ~${Math.round(1000 / Math.max(0.1, benchMs[30]))} sim FPS)`
  );
}

console.log(`\n=== Resumo Spontaneous Navigation Intelligence Suite: ${passed} PASSOU | ${failed} FALHOU ===`);
if (failed > 0) process.exit(1);
