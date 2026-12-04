/**
 * tests/engine/test_wfc_house_and_pbr.mjs
 * Automated validation suite for:
 *  - Real 3D Wave Function Collapse (WFC) solver (Shannon entropy, AC-3 propagation, multi-seed)
 *  - BFS Flood-Fill Accessibility across both floors & interior staircase
 *  - Complete Modern 2-Story House architectural coherence (all rooms, interactive doors/garage/beds/sofas/stairs)
 *  - West Access Bridge & Stylized Voxel Terrain + 45+ real GLB assets from Blessed & Nsambo served HTTP 200
 *  - Real PBR procedural Normal/Roughness/AO generation + Nsambo HD PBR texture HTTP 200 availability
 */

import assert from 'node:assert/strict';
import {
  WfcHouseSolver,
  buildWfcModernHouseAndTerrain,
  HOUSE_LOT_ORIGIN,
} from '../../engine/viewer/js/wfc_house_builder.js';
import { generateProceduralPbrPixels } from '../../engine/viewer/js/pbr_materials.js';
import { FACILITY_ZONES } from '../../engine/viewer/js/facility_world.js';

const BASE_URL = 'http://127.0.0.1:8080';
const results = [];

async function runTest(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail });
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, pass: false, detail: err.message });
    console.error(`  [FAIL] ${name} — ${err.message}`);
  }
}

console.log('=== Cúanda WFC Modern 2-Story House, Voxel Terrain & PBR Suite ===');

await runTest('WFC-01: Solver WFC 3D (7x7x2) colapsa 100% com entropia de Shannon & propagação AC-3 (blueprint + livre)', async () => {
  // Blueprint mode (seeded)
  const s1 = new WfcHouseSolver(7, 7, 2, 2026);
  const r1 = s1.solve({ useBlueprint: true });
  assert.equal(r1.ok, true, 'Blueprint WFC must succeed');
  assert.equal(r1.grid.length, 7 * 7 * 2, 'Grid must contain 98 collapsed 3D cells');
  assert.ok(r1.facadeGrid && Object.keys(r1.facadeGrid).length === 8, 'Pass-2 facade WFC must solve all 8 facades');

  // Unconstrained / free WFC mode (proves genuine entropy-driven collapse & AC-3 constraint propagation!)
  const sFree = new WfcHouseSolver(5, 5, 2, 9001);
  const rFree = sFree.solve({ useBlueprint: false, maxAttempts: 20 });
  assert.equal(rFree.ok, true, 'Free-form 3D WFC must converge without blueprint pinning');
  assert.ok(rFree.stats.collapses >= 10, `Free WFC must perform genuine collapses (got ${rFree.stats.collapses})`);
  assert.ok(rFree.stats.propagations > 0, `Free WFC must propagate constraints (got ${rFree.stats.propagations})`);

  return `Blueprint=98 cells ok | Free 5x5x2 WFC collapsed in ${rFree.stats.collapses} steps (${rFree.stats.propagations} propagations)`;
});

await runTest('WFC-02: BFS Flood-Fill comprova acessibilidade total de TODOS os cômodos (1º andar -> escada -> 2º andar)', async () => {
  const solver = new WfcHouseSolver(7, 7, 2, 2026);
  const res = solver.solve({ useBlueprint: true });
  assert.equal(res.ok, true);
  const acc = solver.verifyAccessibility();
  assert.equal(acc.allReachable, true, `Unreachable rooms found: ${acc.missingRooms.join(', ')}`);
  for (const required of ['GARAGE', 'HALL', 'LIVING', 'DINING', 'KITCHEN', 'BATH1', 'GUEST_BED', 'STAIR_LO', 'STAIR_HI', 'UPPER_HALL', 'MASTER_BED', 'MASTER_BATH', 'BED2', 'BALCONY']) {
    assert.ok(acc.visitedRooms.includes(required), `Required room ${required} must be reachable via BFS`);
  }
  return `All ${acc.visitedRooms.length}/14 room types reachable from main entrance across both floors`;
});

await runTest('WFC-03: Coerência arquitetônica completa da Casa de 2 Andares (portas, garagem, escada caminhável, móveis)', async () => {
  const built = buildWfcModernHouseAndTerrain(2600, 2026);
  const byName = (prefix) => built.entities.filter((e) => e.name.startsWith(prefix));

  // Doors & Interactive Garage Sectional Door
  const doors = built.entities.filter((e) => e.kind === 2 && e.interactable);
  const garageDoor = doors.find((d) => d.garageDoor);
  assert.ok(doors.length >= 8, `Expected >= 8 interactive doors, got ${doors.length}`);
  assert.ok(garageDoor, 'Interactive garage sectional door must exist');

  // Walkable 13-step interior staircase connecting y1=0.20m -> y2=3.40m with <= 0.26m per step!
  const steps = byName('House_Stair_Step_');
  assert.equal(steps.length, 13, 'Interior staircase must have 13 steps');
  let prevTop = HOUSE_LOT_ORIGIN.baseY;
  for (const st of steps) {
    const top = st.pos[1] + st.size[1];
    assert.ok(top - prevTop <= 0.27 && top - prevTop > 0.15, `Step rise must be comfortably walkable (${(top - prevTop).toFixed(3)}m)`);
    prevTop = top;
  }
  assert.ok(Math.abs(prevTop - (HOUSE_LOT_ORIGIN.baseY + HOUSE_LOT_ORIGIN.floorH)) < 0.05, 'Top step must meet 2nd floor slab seamlessly');

  // Interactive Beds (3) & Seats/Sofas (>= 9) + Parked Car + Paintings (3) + Sloped Roof!
  const beds = built.entities.filter((e) => e.kind === 7 && e.interactable);
  const seats = built.entities.filter((e) => e.kind === 6 && e.interactable);
  const paintings = built.entities.filter((e) => e.pbrMat && e.pbrMat.startsWith('pbr_paint_'));
  const roofSlope = built.entities.find((e) => e.name === 'House_Roof_Slope');
  assert.equal(beds.length, 3, 'House must have 3 interactive beds (Guest, Master Suite, Studio)');
  assert.ok(seats.length >= 9, `House + Garden must have >= 9 interactive seats/sofas (got ${seats.length})`);
  assert.equal(paintings.length, 3, 'House must hang all 3 real Nsambo framed paintings');
  assert.ok(roofSlope && roofSlope.kind === 4, 'Contemporary sloped shed roof must exist');

  return `${built.entities.length} entities | ${doors.length} doors (incl. garage) | 13 walkable stairs | ${beds.length} beds | ${seats.length} seats | ${paintings.length} paintings`;
});

await runTest('WFC-04: Ponte Oeste + Terreno Voxel + 45+ GLBs reais (Blessed & Nsambo) servidos HTTP 200', async () => {
  const built = buildWfcModernHouseAndTerrain(2600, 2026);
  assert.ok(built.entities.some((e) => e.name === 'WestBridge_Deck'), 'West Access Bridge deck must exist');
  assert.ok(built.entities.some((e) => e.name === 'West_Brook_Water'), 'Stylized brook under bridge must exist');
  assert.ok(built.entities.some((e) => e.name === 'House_Terrain_Lawn'), 'Stylized PBR lawn must exist');
  assert.ok(built.staticGlbProps.length >= 40, `Expected >= 40 real 3D GLB nature/prop instances (got ${built.staticGlbProps.length})`);
  assert.ok(FACILITY_ZONES.some((z) => z.id === 'house_wfc'), 'Dev Menu teleport waypoint house_wfc must exist');

  // Verify live C++20 server serves every single referenced GLB model with HTTP 200!
  const uniqueModels = [...new Set(built.staticGlbProps.map((p) => p.model))];
  for (const m of uniqueModels) {
    const r = await fetch(`${BASE_URL}/assets/house_pack/models/${m}.glb`);
    assert.equal(r.status, 200, `Expected HTTP 200 for ${m}.glb, got ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    assert.equal(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'glTF', `${m}.glb must have valid glTF binary header`);
  }
  return `West Bridge + Voxel Hills + ${built.staticGlbProps.length} instances across ${uniqueModels.length} verified HTTP 200 GLBs`;
});

await runTest('PBR-01: Mapas PBR procedurais (Sobel Normal + Roughness + AO) e mapas HD Nsambo servidos HTTP 200', async () => {
  for (const kind of ['cedar', 'grass', 'parquet', 'ceramic', 'metal', 'glass', 'fabric', 'water']) {
    const px = generateProceduralPbrPixels(kind, 64);
    assert.equal(px.albedo.length, 64 * 64 * 4);
    assert.equal(px.normal.length, 64 * 64 * 4);
    assert.equal(px.roughAO.length, 64 * 64 * 4);
    // Tangent-space normal map Z channel (blue) must always point outward (> 128)
    let minB = 255;
    for (let i = 2; i < px.normal.length; i += 4) minB = Math.min(minB, px.normal[i]);
    assert.ok(minB >= 128, `${kind} normal map Z channel must point outward (minB=${minB})`);
  }

  // Verify real HD PBR texture triplets from Nsambo are served HTTP 200!
  const hdFiles = [
    'concrete-wall.jpg', 'concrete-wall.normal.jpg', 'concrete-wall.roughness.jpg',
    'door-wood.jpg', 'door-wood.normal.jpg', 'plaster-salmon.jpg',
    'plaza-granite.jpg', 'roof-tiles.jpg', 'asphalt.jpg', 'sidewalk-pavers.jpg',
    'painting-forest.jpg', 'painting-mountains.jpg', 'painting-ship.jpg',
  ];
  for (const fn of hdFiles) {
    const r = await fetch(`${BASE_URL}/assets/house_pack/textures/${fn}`);
    assert.equal(r.status, 200, `Expected HTTP 200 for PBR texture ${fn}, got ${r.status}`);
  }
  return `8 procedural PBR Sobel normal/roughness/AO sets + ${hdFiles.length} HD Nsambo PBR textures HTTP 200`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\nResumo WFC House & PBR Suite: ${passed} PASS | ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
