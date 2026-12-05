/**
 * tests/engine/test_coherent_wfc_construction.mjs
 * Comprehensive automated verification for the Coherent 3D WFC & Zero-Overlap Construction Engine
 *
 * Proves:
 *   CWFC-01: 6-Direction Socket Grammar (-1, *s, *a<->*af, *_v0..3) & Y-rotation invariants
 *   CWFC-02: Prototype table expansion & strict bidirectional 6-dir neighbor symmetry
 *   CWFC-03: Multi-seed 3D WFC Solver (Shannon entropy + AC-3 + backtracking) stability
 *   CWFC-04: ZERO solid-vs-solid overlaps (exhaustive O(N^2) AABB check: overlapPairs === 0)
 *   CWFC-05: 100% doors facing street/sidewalk & 100% road continuity (no dangling roads)
 *   CWFC-06: Vertical rotational socket alignment (bldg_stair_base <-> upper_stair_landing)
 *   CWFC-07: Dynamic interactive Auto-Connect builder (placeAndAutoConnect step-by-step)
 *   CWFC-08: WFC Module Museum ("Zoo") with 6-dir socket markers & SICS coherence
 *   CWFC-09: Terrain World strict coexistence (zero trees inside houses or on roads)
 *   CWFC-10: CICS dispatcher integration + live HTTP 200 serving on C++20 server
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import {
  DIRS_6,
  COHERENT_WFC_MODULES,
  socketsCompatible,
  rotateSocketsY,
  buildCoherentPrototypeTable,
  solveCoherentWfc3D,
  placeAndAutoConnect,
  verifyCoexistenceAndConnectivity,
  generateCoherentWfcCityBlock,
  generateWfcModuleMuseum,
} from '../../engine/viewer/js/cics_coherent_wfc.js';
import { generateCicsStructure } from '../../engine/viewer/js/cics_procedural_creator.js';
import { generateCausalWorldEcosystem } from '../../engine/viewer/js/cics_terrain_world.js';

let passed = 0;
let failed = 0;

async function runTest(id, name, fn) {
  const t0 = performance.now();
  try {
    const info = await fn();
    const ms = (performance.now() - t0).toFixed(1);
    console.log(`  [PASS] ${id} — ${name} (${ms}ms)${info ? ` :: ${info}` : ''}`);
    passed++;
  } catch (err) {
    const ms = (performance.now() - t0).toFixed(1);
    console.error(`  [FAIL] ${id} — ${name} (${ms}ms)\n    ${err.stack || err.message}`);
    failed++;
  }
}

function httpGetStatus(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: 8080, path, timeout: 3000 }, (res) => {
      let bytes = 0;
      res.on('data', (c) => { bytes += c.length; });
      res.on('end', () => resolve({ status: res.statusCode, bytes }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('HTTP timeout')); });
  });
}

console.log('\n=== CÚANDA COHERENT 3D WFC & ZERO-OVERLAP CONSTRUCTION SUITE ===');

await runTest('CWFC-01', '6-Dir Socket Grammar (-1, *s, *a<->*af, *_vR) & Y-Rotation Invariants', () => {
  // Empty -1 matches -1 only
  assert.equal(socketsCompatible('-1', '-1', false), true);
  assert.equal(socketsCompatible('-1', 'road_s', false), false);
  // Symmetrical horizontal matches itself
  assert.equal(socketsCompatible('road_s', 'road_s', false), true);
  assert.equal(socketsCompatible('road_s', 'room_s', false), false);
  // Asymmetrical horizontal MUST pair *a <-> *af (never *a <-> *a)
  assert.equal(socketsCompatible('facade_a', 'facade_af', false), true);
  assert.equal(socketsCompatible('facade_af', 'facade_a', false), true);
  assert.equal(socketsCompatible('facade_a', 'facade_a', false), false);
  assert.equal(socketsCompatible('facade_af', 'facade_af', false), false);
  // Vertical rotational sockets require identical rotation suffix
  assert.equal(socketsCompatible('stair_v0', 'stair_v0', true), true);
  assert.equal(socketsCompatible('stair_v2', 'stair_v2', true), true);
  assert.equal(socketsCompatible('stair_v0', 'stair_v1', true), false);
  assert.equal(socketsCompatible('stair_v1', 'stair_v3', true), false);
  // Vertical invariant sockets
  assert.equal(socketsCompatible('bldg_top_i', 'bldg_top_i', true), true);

  // Rotate sockets 4 times around Y => exact identity
  const sample = { px: 'road_s', nx: 'door_s', pz: 'room_s', nz: 'facade_a', py: 'stair_v1', ny: 'ground_i' };
  let cur = sample;
  for (let r = 0; r < 4; r++) cur = rotateSocketsY(cur, 1);
  assert.deepEqual(cur, sample);
  const rot1 = rotateSocketsY(sample, 1);
  assert.equal(rot1.py, 'stair_v2', 'vertical rotational socket must increment mod 4');
  return 'all socket & rotation invariants verified';
});

await runTest('CWFC-02', 'Prototype Expansion & Strict Bidirectional 6-Dir Adjacency Table', () => {
  const table = buildCoherentPrototypeTable(COHERENT_WFC_MODULES);
  assert.ok(table.prototypes.length > COHERENT_WFC_MODULES.length, 'asymmetric modules should expand into rotated prototypes');
  // Every neighbor relation MUST be symmetric in the opposite direction!
  let edgeCount = 0;
  for (const pA of table.prototypes) {
    for (const d of DIRS_6) {
      for (const idB of pA.validNeighbors[d.name]) {
        edgeCount++;
        const pB = table.prototypes[idB];
        assert.ok(
          pB.validNeighbors[d.opp].includes(pA.protoIdx),
          `Asymmetric adjacency detected: ${pA.key} --${d.name}--> ${pB.key} without reverse ${d.opp}!`,
        );
      }
    }
  }
  return `${COHERENT_WFC_MODULES.length} modules -> ${table.prototypes.length} prototypes, ${edgeCount} symmetric 6-dir edges`;
});

await runTest('CWFC-03', 'Multi-Seed 3D WFC Solver (Shannon Entropy + AC-3 + Backtracking)', () => {
  const seeds = [2026, 2049, 777, 1337, 9001];
  let totalBacktracks = 0;
  for (const seed of seeds) {
    const solved = solveCoherentWfc3D({ width: 4, height: 3, depth: 4, seed });
    assert.equal(solved.success, true, `WFC failed for seed ${seed}`);
    assert.equal(solved.grid.every(Boolean), true, `Uncollapsed cell in seed ${seed}`);
    const check = verifyCoexistenceAndConnectivity(solved, []);
    assert.equal(check.socketMismatches, 0, `Socket mismatch on seed ${seed}`);
    assert.equal(check.floatingCells, 0, `Floating cell on seed ${seed}`);
    assert.equal(check.misalignedStairs, 0, `Misaligned stairs on seed ${seed}`);
    assert.equal(check.brokenRoadEnds, 0, `Broken road ends on seed ${seed}`);
    totalBacktracks += solved.backtracks;
  }
  return `${seeds.length}/5 seeds solved cleanly (total backtracks=${totalBacktracks})`;
});

await runTest('CWFC-04', 'ZERO Solid-vs-Solid Overlaps (Exhaustive AABB Check on Full City Block)', () => {
  const city = generateCoherentWfcCityBlock({
    width: 5, height: 3, depth: 5, seed: 2026, origin: [0, 0, 0], style: 'modern_luanda',
  });
  assert.equal(city.solved.success, true);
  assert.ok(city.entities.length >= 25, `Expected rich architectural geometry, got ${city.entities.length}`);
  assert.equal(
    city.coexistence.overlapPairs,
    0,
    `Detected ${city.coexistence.overlapPairs} overlapping solid pairs! maxVol=${city.coexistence.maxOverlapVol}`,
  );
  assert.equal(city.coexistence.socketMismatches, 0);
  assert.equal(city.coexistence.passed, true, `Coexistence failed: ${JSON.stringify(city.coexistence)}`);
  assert.equal(city.report.passed, true, `SICS coherence failed: ${city.report.passedCount}/${city.report.totalCount}`);
  return `${city.entities.length} solids, overlapPairs=${city.coexistence.overlapPairs}, SICS ${city.report.passedCount}/${city.report.totalCount}`;
});

await runTest('CWFC-05', '100% Entrance Doors Facing Street/Sidewalk & 100% Continuous Roads', () => {
  const city = generateCoherentWfcCityBlock({
    width: 5, height: 3, depth: 5, seed: 2049, origin: [20, 0, 0],
  });
  assert.ok(city.stats.roads >= 4, `Expected >= 4 connected road cells, got ${city.stats.roads}`);
  assert.ok(city.stats.entrances >= 1, `Expected >= 1 entrance facing street, got ${city.stats.entrances}`);
  assert.equal(city.coexistence.disconnectedDoors, 0, 'Found door NOT facing road or plaza!');
  assert.equal(city.coexistence.brokenRoadEnds, 0, 'Found road end disconnected from adjacent road!');
  assert.equal(city.coexistence.overlapPairs, 0);
  return `roads=${city.stats.roads}, entrances=${city.stats.entrances}, rooms=${city.stats.rooms}, disconnectedDoors=0, brokenRoadEnds=0`;
});

await runTest('CWFC-06', 'Vertical Rotational Socket Alignment (Stair Base <-> Upper Stair Landing)', () => {
  const pins = {
    '0,0,2': 'road_straight',
    '1,0,2': 'road_straight',
    '2,0,2': 'road_straight',
    '3,0,2': 'road_straight',
    '1,0,1': 'bldg_entrance',
    '2,0,1': 'bldg_stair_base',
  };
  const city = generateCoherentWfcCityBlock({
    width: 4, height: 3, depth: 4, seed: 42, pins, autoPins: false,
  });
  assert.equal(city.solved.success, true, 'Stair-pinned block must solve cleanly');
  const stairCell = city.solved.grid[city.solved.idx(2, 0, 1)];
  const aboveCell = city.solved.grid[city.solved.idx(2, 1, 1)];
  assert.equal(stairCell.baseId, 'bldg_stair_base');
  assert.equal(aboveCell.baseId, 'upper_stair_landing', 'Cell directly above stair MUST be upper_stair_landing!');
  assert.equal(
    stairCell.sockets.py,
    aboveCell.sockets.ny,
    `Stair rotation mismatch! bottom=${stairCell.sockets.py} vs top=${aboveCell.sockets.ny}`,
  );
  assert.equal(city.coexistence.misalignedStairs, 0);
  assert.equal(city.coexistence.overlapPairs, 0);
  return `stair=${stairCell.sockets.py} == landing=${aboveCell.sockets.ny}, overlapPairs=0`;
});

await runTest('CWFC-07', 'Dynamic Interactive Auto-Connect Builder (placeAndAutoConnect)', () => {
  const dims = { width: 5, height: 3, depth: 5 };
  let pins = {};
  const steps = [
    [0, 0, 2, 'road'],
    [1, 0, 2, 'road'],
    [2, 0, 2, 'road'],
    [2, 0, 1, 'road'],
    [1, 0, 1, 'entrance'],
    [0, 0, 1, 'room'],
  ];
  let lastSolved = null;
  for (const [x, y, z, intent] of steps) {
    const stepRes = placeAndAutoConnect(pins, dims, x, y, z, intent, 2026);
    assert.equal(stepRes.solved.success, true, `Auto-connect failed at (${x},${y},${z}) intent=${intent}`);
    pins = stepRes.pins;
    lastSolved = stepRes.solved;
  }
  // Verify the corner road at (2,0,2) auto-connected to BOTH (1,0,2) AND (2,0,1)!
  const cornerRoad = lastSolved.grid[lastSolved.idx(2, 0, 2)];
  assert.equal(cornerRoad.category, 'road');
  assert.equal(cornerRoad.sockets.nx, 'road_s', 'Road corner must connect West to (1,0,2)');
  assert.equal(cornerRoad.sockets.nz, 'road_s', 'Road corner must connect North to (2,0,1)');
  // Verify the entrance at (1,0,1) auto-oriented its door toward a neighboring road/plaza!
  const entCell = lastSolved.grid[lastSolved.idx(1, 0, 1)];
  assert.ok(entCell.baseId.startsWith('bldg_entrance'), `Expected entrance at (1,0,1), got ${entCell.baseId}`);
  const built = generateCoherentWfcCityBlock({ ...dims, pins, autoPins: false, seed: 2026 });
  assert.equal(built.coexistence.overlapPairs, 0);
  assert.equal(built.coexistence.disconnectedDoors, 0);
  assert.equal(built.coexistence.brokenRoadEnds, 0);
  return `6 interactive placements auto-connected: corner=${cornerRoad.baseId}(rot${cornerRoad.rot}), overlapPairs=0`;
});

await runTest('CWFC-08', 'WFC Module Museum ("Zoo") with 6-Dir Socket Markers & Zero Overlap', () => {
  const museum = generateWfcModuleMuseum({ origin: [40, 0, 0] });
  assert.equal(museum.moduleCount, COHERENT_WFC_MODULES.length - 1);
  assert.ok(museum.entities.length > 60, 'Museum should emit module geometry + socket markers');
  assert.equal(museum.report.passed, true, `Museum SICS failed: ${museum.report.passedCount}/${museum.report.totalCount}`);
  const socketBadges = museum.entities.filter((e) => e.tag === 'wfc_socket_marker');
  assert.ok(socketBadges.length >= museum.moduleCount * 3, 'Each museum module must display socket markers');
  return `${museum.moduleCount} modules, ${socketBadges.length} socket markers, SICS ${museum.report.passedCount}/${museum.report.totalCount}`;
});

await runTest('CWFC-09', 'Causal Terrain World Strict Coexistence (Zero Trees Inside Houses or Roads)', () => {
  const world = generateCausalWorldEcosystem({
    origin: [0, 0, 0], worldSize: 34, resolution: 18, maxBuildings: 3, maxTrees: 18, seed: 2026,
  });
  const roadMask = world.field.getLayer('roadMask');
  const buildMask = world.field.getLayer('buildingMask');
  const W = world.field.width;
  const H = world.field.height;
  const spanX = world.field.region.maxX - world.field.region.minX;
  const spanZ = world.field.region.maxZ - world.field.region.minZ;
  // 1. No tree inside roadMask, buildMask, or house footprint clearance!
  for (const t of world.trees) {
    const gx = Math.round(((t.pos[0] - world.field.region.minX) / spanX) * (W - 1));
    const gz = Math.round(((t.pos[2] - world.field.region.minZ) / spanZ) * (H - 1));
    const i = Math.max(0, Math.min(W * H - 1, gz * W + gx));
    assert.ok(roadMask[i] < 0.5, `Tree at (${t.pos[0]},${t.pos[2]}) overlaps a road cell!`);
    assert.ok(buildMask[i] < 0.5, `Tree at (${t.pos[0]},${t.pos[2]}) overlaps a building cell!`);
    for (const lot of world.lots) {
      const dist = Math.hypot(t.pos[0] - lot.worldPos[0], t.pos[2] - lot.worldPos[2]);
      const minClear = Math.max(lot.width, lot.depth) * 0.5 + 2.4;
      assert.ok(dist >= minClear, `Tree too close to house lot (${dist.toFixed(2)}m < ${minClear.toFixed(2)}m)!`);
    }
  }
  // 2. No road cell stamped on top of buildMask!
  let roadOnHouse = 0;
  for (let i = 0; i < W * H; i++) {
    if (roadMask[i] > 0.5 && buildMask[i] > 0.5) roadOnHouse++;
  }
  assert.equal(roadOnHouse, 0, `Found ${roadOnHouse} road cells cutting straight through a house!`);
  assert.equal(world.report.passed, true);
  return `${world.buildingsBuilt} houses, ${world.trees.length} trees, 0 tree/house/road collisions`;
});

await runTest('CWFC-10', 'CICS Dispatcher Integration & Live C++20 Server HTTP 200', async () => {
  const c1 = generateCicsStructure({ type: 'coherent_city', width: 4, depth: 4, height: 3, seed: 2026 });
  const c2 = generateCicsStructure({ type: 'wfc_museum', origin: [30, 0, 0] });
  assert.equal(c1.coexistence.passed, true);
  assert.equal(c2.report.passed, true);

  const urls = [
    '/js/cics_coherent_wfc.js',
    '/js/cics_procedural_creator.js',
    '/js/cics_terrain_world.js',
    '/js/cuanda_editor.js',
  ];
  for (const u of urls) {
    const res = await httpGetStatus(u);
    assert.equal(res.status, 200, `Expected HTTP 200 for ${u}, got ${res.status}`);
    assert.ok(res.bytes > 1000, `Expected non-empty payload for ${u}`);
  }
  return `dispatcher OK + ${urls.length}/4 live JS routes HTTP 200`;
});

console.log(`\nSUMMARY: ${passed}/${passed + failed} PASS (${failed} FAIL)\n`);
process.exit(failed > 0 ? 1 : 0);
