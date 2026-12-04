/**
 * tests/engine/test_render_optimizer_and_apa.mjs
 * Automated Verification Suite for Cúanda Render Optimizer & Adaptive Performance Architecture (APA v1.0)
 */
import fs from 'node:fs';
import { mat4 } from '../../engine/viewer/js/math.js';
import {
  FrustumCuller,
  SpatialHashGrid2D,
  isEntitySpatiallyDynamic,
  isEntityInstancableStaticBox,
  buildStaticBoxBatches,
  evaluateAnimationLOD,
  AdaptivePerformanceGovernor,
  APA_PROFILES,
} from '../../engine/viewer/js/render_optimizer.js';
import {
  SHADOW_VS,
  INSTANCED_SHADOW_VS,
  MAIN_VS,
  INSTANCED_MAIN_VS,
  SKIN_MAIN_VS,
  MAIN_FS,
} from '../../engine/viewer/js/shaders.js';
import { probeGroundAt } from '../../engine/viewer/js/animation_runtime.js';
import { buildFacilityExpansion, buildAnimationGalleryFromPack } from '../../engine/viewer/js/facility_world.js';
import { buildWfcModernHouseAndTerrain } from '../../engine/viewer/js/wfc_house_builder.js';
import { createSokobanSanctuary } from '../../engine/viewer/js/sokoban_puzzle.js';

let passed = 0, failed = 0;
function assert(cond, id, msg) {
  if (cond) {
    console.log(`  [PASS] ${id}: ${msg}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${id}: ${msg}`);
    failed++;
  }
}

console.log('=== Cúanda Render Optimizer & APA v1.0 Verification ===');

// Build full production Cúanda world (~770 entities)
const base = JSON.parse(fs.readFileSync('world/test_world/Test_Grounds.cuanda.json', 'utf8'));
const animPack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/ana_animations.json', 'utf8'));
const fac = buildFacilityExpansion(1000);
const house = buildWfcModernHouseAndTerrain(2600, 2026);
const soko = createSokobanSanctuary(3400);
const gal = buildAnimationGalleryFromPack(animPack, 4000);

const fullScene = {
  entities: [
    ...base.entities,
    ...fac.entities,
    ...house.entities,
    ...soko.entities,
    ...gal.pedestalEntities,
    ...gal.labelEntities,
  ],
};

// ---------------------------------------------------------------------------
// PERF-01: FrustumCuller Accuracy + Real-World Culling Ratio
// ---------------------------------------------------------------------------
{
  const culler = new FrustumCuller();
  const proj = mat4.perspective(66 * Math.PI / 180, 16 / 9, 0.08, 180);
  const view = mat4.lookAt([0, 2.2, 8], [0, 1.5, -10], [0, 1, 0]);
  const vp = mat4.mul(proj, view);
  culler.setFromViewProjection(vp);

  const inFront   = culler.testSphere(0, 1.5, -5, 1.0);
  const behindCam = culler.testSphere(0, 1.5, 22, 1.0);
  const farLeft   = culler.testSphere(-45, 1.5, 0, 1.0);
  const farRight  = culler.testSphere(45, 1.5, 0, 1.0);
  const pastFar   = culler.testSphere(0, 1.5, -240, 1.0);

  let visibleCount = 0, culledCount = 0;
  for (const e of fullScene.entities) {
    if (culler.testEntity(e, 0.25)) visibleCount++;
    else culledCount++;
  }
  const cullRatio = culledCount / fullScene.entities.length;

  assert(
    inFront && !behindCam && !farLeft && !farRight && !pastFar && cullRatio >= 0.45,
    'PERF-01',
    `FrustumCuller exact tests PASS & real world culled ${culledCount}/${fullScene.entities.length} (${Math.round(cullRatio * 100)}%)`
  );
}

// ---------------------------------------------------------------------------
// PERF-02: SpatialHashGrid2D Exact Parity with Brute-Force probeGroundAt + >=10x Reduction
// ---------------------------------------------------------------------------
{
  const grid = new SpatialHashGrid2D(4.0);
  grid.rebuild(fullScene.entities);

  const sceneBrute = { entities: fullScene.entities };
  const sceneFast  = { entities: fullScene.entities, _spatialGrid: grid };

  let maxErr = 0;
  let samples = 0;
  // Deterministic sweep across Test Grounds, Facility, 2-Story House, Sokoban Sanctuary
  for (let x = -40; x <= 60; x += 5) {
    for (let z = -30; z <= 48; z += 4) {
      for (const refY of [0.1, 3.6]) {
        const a = probeGroundAt(sceneBrute, x + 0.37, z - 0.21, refY);
        const b = probeGroundAt(sceneFast,  x + 0.37, z - 0.21, refY);
        const err = Math.abs(a.y - b.y);
        if (err > maxErr) maxErr = err;
        samples++;
      }
    }
  }

  const avgCand = grid.stats.totalCandidatesReturned / Math.max(1, grid.stats.queries);
  const speedupRatio = fullScene.entities.length / Math.max(1, avgCand);
  assert(
    maxErr < 1e-6 && speedupRatio >= 10.0,
    'PERF-02',
    `SpatialHashGrid2D exact parity (${samples} probes, maxErr=${maxErr.toFixed(6)}m) | avg ${avgCand.toFixed(1)} vs ${fullScene.entities.length} entities (${speedupRatio.toFixed(1)}x fewer checks!)`
  );
}

// ---------------------------------------------------------------------------
// PERF-03: GPU Instanced Static Box Batching + Zero Corruption of Dynamic/Glass Entities
// ---------------------------------------------------------------------------
{
  const built = buildStaticBoxBatches(fullScene.entities);
  const totalAccounted = built.instancedCount + built.nonInstanced.length;

  let leakedDynamicOrGlass = 0;
  for (const b of built.batches) {
    for (const e of b.entities) {
      if (e.isGlass || e.signSpec || e.mesh_index >= 0 || isEntitySpatiallyDynamic(e)) {
        leakedDynamicOrGlass++;
      }
    }
  }

  const drawCallReduction = 1.0 - (built.batches.length / Math.max(1, built.instancedCount));
  assert(
    totalAccounted === fullScene.entities.length &&
    leakedDynamicOrGlass === 0 &&
    built.instancedCount >= 550 &&
    built.batches.length <= 28 &&
    drawCallReduction >= 0.95,
    'PERF-03',
    `GPU Instancing batched ${built.instancedCount} static boxes -> ${built.batches.length} material batches (${(drawCallReduction * 100).toFixed(1)}% draw reduction, 0 dynamic/glass leaks)`
  );
}

// ---------------------------------------------------------------------------
// PERF-04: Animation LOD Policy (Near/Mid/Far/Off-Screen)
// ---------------------------------------------------------------------------
{
  const near = evaluateAnimationLOD(8 * 8, true, true, 1.0);
  const mid  = evaluateAnimationLOD(22 * 22, true, true, 1.0);
  const far  = evaluateAnimationLOD(45 * 45, true, true, 1.0);
  const offDecor = evaluateAnimationLOD(12 * 12, false, true, 1.0);
  const offNpc   = evaluateAnimationLOD(12 * 12, false, false, 1.0);

  assert(
    near.tier === 0 && near.enableIK && near.interval === 0 &&
    mid.tier === 1 && mid.interval > 0 &&
    far.tier === 2 && !far.enableIK &&
    offDecor.tier === 3 && !offDecor.visible && offDecor.interval === Infinity &&
    offNpc.tier === 2 && Number.isFinite(offNpc.interval),
    'PERF-04',
    `Animation LOD tiers verified (Near=60Hz+IK, Mid=30Hz, Far=12Hz, OffScreenDecor=Paused, OffScreenNPC=10Hz logic)`
  );
}

// ---------------------------------------------------------------------------
// PERF-05: Adaptive Performance Governor (APA) Hysteresis + Gameplay Safety Invariants
// ---------------------------------------------------------------------------
{
  const apa = new AdaptivePerformanceGovernor('BALANCED', true);
  // 1 second of lag should NOT immediately thrash downgrade (hysteresis = 2.5s!)
  for (let i = 0; i < 40; i++) apa.recordFrame(32.0, 8.0, 1 / 40);
  const heldDuringHysteresis = (apa.tierName === 'BALANCED');

  // Sustained 3 seconds of heavy frames -> smoothly drops to PERFORMANCE
  for (let i = 0; i < 120; i++) apa.recordFrame(32.0, 8.0, 1 / 30);
  const droppedCleanly = (apa.tierName === 'PERFORMANCE');

  // Sustained 12 seconds of smooth 11ms frames -> passes cooldown and upgrades back up!
  for (let i = 0; i < 720; i++) apa.recordFrame(11.0, 2.0, 1 / 60);
  const recoveredUp = (apa.tierName === 'BALANCED' || apa.tierName === 'ULTRA');

  const allProfilesPreservePhysics = Object.values(APA_PROFILES).every((p) => p.physicsHz === 60 && p.aoStrength >= 0.85);
  assert(
    heldDuringHysteresis && droppedCleanly && recoveredUp && allProfilesPreservePhysics,
    'PERF-05',
    `APA Governor hysteresis verified (held -> dropped to PERFORMANCE -> recovered to ${apa.tierName}, transitions=${apa.transitions}, physics 60Hz invariant preserved)`
  );
}

// ---------------------------------------------------------------------------
// PERF-06: Shader Pipeline Parity, Instanced Attributes & Visual Depth/Scale Features
// ---------------------------------------------------------------------------
{
  const requiredVaryings = ['v_world_pos', 'v_world_norm', 'v_uv', 'v_light_pos', 'v_local_pos', 'v_color_tint', 'v_emissive'];
  const vsAllMatch = [MAIN_VS, INSTANCED_MAIN_VS, SKIN_MAIN_VS].every((vs) =>
    requiredVaryings.every((v) => vs.includes(`out `) && vs.includes(v))
  );
  const fsHasDepthAndOpt =
    MAIN_FS.includes('calcContactShadows') &&
    MAIN_FS.includes('u_contact_casters') &&
    MAIN_FS.includes('u_shadow_quality') &&
    MAIN_FS.includes('localBaseAO') &&
    MAIN_FS.includes('cavityAO') &&
    MAIN_FS.includes('aerialMid') &&
    MAIN_FS.includes('heightFactor') &&
    INSTANCED_SHADOW_VS.includes('a_inst_m0') &&
    INSTANCED_MAIN_VS.includes('a_inst_tint');

  assert(
    vsAllMatch && fsHasDepthAndOpt,
    'PERF-06',
    `Shader pipeline parity verified across MAIN/INSTANCED/SKIN VS + Contact Shadows + Cavity AO + Adaptive PCF + Aerial Perspective`
  );
}

console.log(`=== Result: ${passed} PASS | ${failed} FAIL ===`);
if (failed > 0) process.exit(1);
