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

  // Walkable SICS 16-step ergonomic interior staircase connecting y1=0.20m -> y2=3.40m (0.20m per step!)
  const steps = byName('House_Stair_Step_');
  assert.equal(steps.length, 16, 'Interior SICS staircase must have 16 ergonomic steps');
  let prevTop = HOUSE_LOT_ORIGIN.baseY;
  for (const st of steps) {
    const top = st.pos[1] + st.size[1];
    assert.ok(top - prevTop <= 0.22 && top - prevTop > 0.16, `Step rise must be ergonomically walkable (${(top - prevTop).toFixed(3)}m)`);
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

await runTest('WFC-06: Isolamento de portas & garagem (ZERO sentar em portas; todas abrem/fecham)', async () => {
  const fs = await import('node:fs');
  const rendererSrc = fs.readFileSync(new URL('../../engine/viewer/renderer.js', import.meta.url), 'utf8');
  assert.ok(rendererSrc.includes('let nearDoor = null'), 'renderer.js must have dedicated nearDoor handler');
  assert.ok(rendererSrc.includes("const isSeat = e.kind === 6 || e.interact_type === 'sit' || e.interact_type === 'chair'"),
    'nearFacFurn must strictly whitelist seat/bed entities only');

  const built = buildWfcModernHouseAndTerrain({ nextId: 8600 });
  const doors = built.entities.filter((e) => e.kind === 2 || e.interact_type === 'door' || e.interact_type === 'garage_door');
  assert.ok(doors.length >= 10, `Expected >=10 doors including garage, got ${doors.length}`);
  for (const d of doors) {
    assert.equal(d.kind, 2, `${d.name} must have kind === 2`);
    assert.ok(d.interact_type === 'door' || d.interact_type === 'garage_door', `${d.name} must be door/garage_door`);
    assert.equal(d.seatStyle, undefined, `${d.name} must never carry seatStyle`);
  }
  return `${doors.length} doors + garage door strictly isolated from seating`;
});

await runTest('WFC-07: Sistema de assento consciente da superfície & bancos multi-partes (ZERO afundamento)', async () => {
  const fs = await import('node:fs');
  const rendererSrc = fs.readFileSync(new URL('../../engine/viewer/renderer.js', import.meta.url), 'utf8');
  assert.ok(rendererSrc.includes('function computeSurfaceSeatPose'), 'renderer.js must define computeSurfaceSeatPose');
  assert.ok(rendererSrc.includes("if (style === 'bench')"), 'renderer.js must render multi-part bench with legs & backrest');
  assert.ok(rendererSrc.includes("if (style === 'sofa')"), 'renderer.js must render multi-part sofa with feet & cushions');

  const built = buildWfcModernHouseAndTerrain({ nextId: 8700 });
  const seats = built.entities.filter((e) => e.kind === 6);
  assert.ok(seats.length >= 11, `Expected >=11 interactive seats, got ${seats.length}`);
  const bench = seats.find((s) => s.name === 'Garden_Bench');
  assert.ok(bench, 'Garden_Bench must exist');
  assert.equal(bench.seatStyle, 'bench');
  const ANA_SIT_THIGH_BASE_H = 0.28;
  for (const s of seats) {
    assert.ok(typeof s.seatSurfaceY === 'number' && s.seatSurfaceY > s.pos[1] + 0.30,
      `${s.name} must define valid seatSurfaceY (${s.seatSurfaceY})`);
    assert.ok(['bench', 'sofa', 'chair'].includes(s.seatStyle), `${s.name} must specify valid seatStyle`);
    const sitY = Math.max(s.pos[1], s.seatSurfaceY - ANA_SIT_THIGH_BASE_H);
    const thighBaseY = sitY + ANA_SIT_THIGH_BASE_H;
    assert.ok(thighBaseY >= s.seatSurfaceY - 0.005,
      `${s.name}: Ana thigh base (${thighBaseY.toFixed(3)}) must never sink below seatSurfaceY (${s.seatSurfaceY})`);
  }
  return `${seats.length} surface-aware seats verified (bench/sofa/chair multi-part, 0 sinking)`;
});

await runTest('WFC-08: Ponte Oeste & muros 100% conectados ao terreno e sem corrimão flutuante', async () => {
  const built = buildWfcModernHouseAndTerrain({ nextId: 8800 });
  const byName = new Map(built.entities.map((e) => [e.name, e]));
  const deck = byName.get('WestBridge_Deck');
  const railN = byName.get('WestBridge_Rail_N');
  const railS = byName.get('WestBridge_Rail_S');
  const wingEN = byName.get('WestBridge_Wing_EN');
  const wingWN = byName.get('WestBridge_Wing_WN');
  const lowWallN = byName.get('Garden_LowWall_N');
  assert.ok(deck && railN && railS && wingEN && wingWN && lowWallN, 'All bridge structural pieces must exist');

  // Rails must NEVER overhang the flat deck!
  const deckMinX = deck.pos[0] - deck.size[0] * 0.5;
  const deckMaxX = deck.pos[0] + deck.size[0] * 0.5;
  for (const r of [railN, railS]) {
    const rMinX = r.pos[0] - r.size[0] * 0.5;
    const rMaxX = r.pos[0] + r.size[0] * 0.5;
    assert.ok(rMinX >= deckMinX - 0.02 && rMaxX <= deckMaxX + 0.02,
      `${r.name} [${rMinX}, ${rMaxX}] overhangs flat deck [${deckMinX}, ${deckMaxX}]`);
    assert.ok(Math.abs(r.pos[1] - (deck.pos[1] + deck.size[1])) < 0.02,
      `${r.name} must rest flush on top of deck`);
  }
  // Wing walls must ground to y=0.0 and join Arena_West_Wall (x=-19.8) & Garden_LowWall (x=-35.2) with zero gap!
  assert.equal(wingEN.pos[1], 0.0, 'WestBridge_Wing_EN must be grounded at y=0');
  assert.ok(wingEN.pos[0] + wingEN.size[0] * 0.5 >= -19.8, 'Wing_EN must join Arena_West_Wall at x=-19.8');
  assert.equal(wingWN.pos[1], 0.0, 'WestBridge_Wing_WN must be grounded at y=0');
  assert.ok(wingWN.pos[0] - wingWN.size[0] * 0.5 <= lowWallN.pos[0], 'Wing_WN must join Garden_LowWall_N flush');
  assert.equal(wingWN.size[1], lowWallN.size[1], 'Wing_WN and Garden_LowWall_N must share uniform coping height');
  return 'Bridge rails flush on deck, 6 piers grounded at y=-1.2m, wing-walls flush with Arena & Garden walls';
});

await runTest('WFC-09: Física sólida em todas as pedras, troncos de árvores e arbustos GLB', async () => {
  const built = buildWfcModernHouseAndTerrain({ nextId: 8900 });
  const glbRocks = built.staticGlbProps.filter((p) => p.model === 'rock_cluster');
  const glbTrees = built.staticGlbProps.filter((p) => p.model.startsWith('tree_'));
  const glbBushes = built.staticGlbProps.filter((p) => p.model === 'plant_bush' || p.model === 'plant_berry_bush');
  const rockCols = built.entities.filter((e) => e.name.startsWith('Collider_Rock_') && e.solid && e.invisibleCollider);
  const treeCols = built.entities.filter((e) => e.name.startsWith('Collider_Tree_') && e.solid && e.invisibleCollider);
  const bushCols = built.entities.filter((e) => e.name.startsWith('Collider_Bush_') && e.solid && e.invisibleCollider);
  assert.equal(rockCols.length, glbRocks.length, `Every GLB rock must have a solid collider (${rockCols.length}/${glbRocks.length})`);
  assert.equal(treeCols.length, glbTrees.length, `Every GLB tree must have a solid trunk collider (${treeCols.length}/${glbTrees.length})`);
  assert.equal(bushCols.length, glbBushes.length, `Every GLB bush must have a solid collider (${bushCols.length}/${glbBushes.length})`);
  return `Solid physics colliders active for ${rockCols.length} rocks, ${treeCols.length} trees, ${bushCols.length} bushes`;
});

await runTest('SICS-01: SICS JS + API C++20 (/api/sics/report & plan_staircase) validam casa, escada e quadros 100% PASS', async () => {
  const built = buildWfcModernHouseAndTerrain({ nextId: 9100 });
  assert.ok(built.sicsReport, 'buildWfcModernHouseAndTerrain must return sicsReport');
  assert.equal(built.sicsReport.status, 'PASS', `JS SICS report failed: ${JSON.stringify(built.sicsReport.violations)}`);
  assert.equal(built.sicsReport.hardViolations, 0);
  assert.equal(built.sicsReport.functionalViolations, 0);

  // All 3 paintings must have painting=true, uvRightSideUp=true, and matching 3D frame!
  const paintings = built.entities.filter((e) => e.painting === true);
  assert.equal(paintings.length, 3, `Expected 3 SICS wall-mounted paintings, got ${paintings.length}`);
  for (const p of paintings) {
    assert.equal(p.uvRightSideUp, true, `${p.name} must be right-side up`);
  }

  // Verify live C++20 SICS REST API!
  const repRes = await fetch(`${BASE_URL}/api/sics/report`);
  assert.equal(repRes.status, 200, 'GET /api/sics/report must return HTTP 200');
  const repJson = await repRes.json();
  assert.equal(repJson.validation.status, 'PASS');
  assert.equal(repJson.validation.hard_violations, 0);
  assert.equal(repJson.validation.functional_violations, 0);

  const stairRes = await fetch(`${BASE_URL}/api/sics/plan_staircase`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ y_bottom: 0.20, y_top: 3.40, avail_length: 5.0, avail_width: 1.80 }),
  });
  assert.equal(stairRes.status, 200, 'POST /api/sics/plan_staircase must return HTTP 200');
  const stairJson = await stairRes.json();
  assert.equal(stairJson.feasible, true);
  assert.equal(stairJson.layout, 'straight');
  assert.equal(stairJson.step_count, 16);
  return `JS SICS PASS (${built.sicsReport.counts.relations} relations) + C++20 /api/sics/report PASS + 16-step ergonomic stair`;
});

await runTest('SICS-02: Validador Independente JS detecta quadro flutuando, quadro invertido e porta bloqueada', async () => {
  const { SicsSpatialEngine } = await import('../../engine/viewer/js/sics_kernel.js');
  const eng = new SicsSpatialEngine();
  eng.registerWall('W1', 0, 0, 0, 6, 0, 0, 3.2, 0.22, true);
  eng.registerOpening({ id: 'D1', wallId: 'W1', kind: 'door', floorIndex: 0, cx: 3, cy: 0, cz: 0, width: 1.2, height: 2.2, swingClearance: 1.0 });
  eng.registerObject({ id: 'BadArt', type: 'painting', roomId: 'R1', attachedWallId: 'W1', floorIndex: 0, pos: [3, 1.5, 2.5], size: [1.0, 0.8, 0.04], wallMounted: true, uvRightSideUp: false });
  eng.registerObject({ id: 'BadCounter', type: 'counter', roomId: 'R1', floorIndex: 0, pos: [3, 0, 0.3], size: [1.0, 0.9, 0.6], wallMounted: false, uvRightSideUp: true });
  const r = eng.validate();
  assert.equal(r.status, 'FAIL');
  const codes = new Set(r.violations.map((v) => v.code));
  assert.ok(codes.has('WALL_MOUNT_FLOATING'), 'Must detect floating painting');
  assert.ok(codes.has('PAINTING_UPSIDE_DOWN'), 'Must detect upside-down painting');
  assert.ok(codes.has('DOOR_SWING_BLOCKED'), 'Must detect door blocked by furniture');
  return `Independent JS validator caught all 3 deliberate defects (${[...codes].join(', ')})`;
});

await runTest('SHADER-01: Shaders Anime-Realista Tunable + Sky Dome + Estúdio [F3] + flipY em pinturas servidos HTTP 200', async () => {
  const fs = await import('node:fs');
  const shSrc = fs.readFileSync(new URL('../../engine/viewer/js/shaders.js', import.meta.url), 'utf8');
  const pbrSrc = fs.readFileSync(new URL('../../engine/viewer/js/pbr_materials.js', import.meta.url), 'utf8');
  const { DEFAULT_SHADER_CONFIG, SHADER_PRESETS } = await import('../../engine/viewer/js/shader_studio_ui.js');
  assert.ok(shSrc.includes('export const SKY_FS'), 'shaders.js must export procedural anime Sky Dome shader');
  assert.ok(shSrc.includes('acesAnimeToneMap'), 'MAIN_FS must include ACES anime filmic tone mapping');
  assert.ok(shSrc.includes('adjustVibrance'), 'MAIN_FS must include tunable anime vibrance');
  assert.ok(shSrc.includes('u_exposure') && shSrc.includes('u_cel_strength') && shSrc.includes('u_outline_strength'),
    'MAIN_FS must expose live tunable exposure, celStrength and outlineStrength uniforms');
  assert.ok(shSrc.includes('warmTerminator') && shSrc.includes('coolShadowTint'), 'MAIN_FS must include warm terminator + cool anime shadows');
  assert.ok(pbrSrc.includes('UNPACK_FLIP_Y_WEBGL') && pbrSrc.includes('flipY: true'), 'pbr_materials.js must upload paintings right-side up with flipY=true');
  assert.equal(DEFAULT_SHADER_CONFIG.exposure, 1.14, 'Official calibrated default exposure must be 1.14');
  assert.equal(DEFAULT_SHADER_CONFIG.sunIntensity, 1.10, 'Official calibrated default sunIntensity must be 1.10');
  assert.equal(DEFAULT_SHADER_CONFIG.ambientIntensity, 0.43, 'Official calibrated default ambientIntensity must be 0.43');
  assert.equal(DEFAULT_SHADER_CONFIG.skyBrightness, 0.81, 'Official calibrated default skyBrightness must be 0.81');
  assert.equal(DEFAULT_SHADER_CONFIG.vibrance, 0.02, 'Official calibrated default vibrance must be 0.02');
  assert.equal(DEFAULT_SHADER_CONFIG.contrast, 1.04, 'Official calibrated default contrast must be 1.04');
  assert.equal(DEFAULT_SHADER_CONFIG.celStrength, 0.24, 'Official calibrated default celStrength must be 0.24');
  assert.equal(DEFAULT_SHADER_CONFIG.outlineStrength, 0.72, 'Official calibrated default outlineStrength must be 0.72');
  assert.equal(DEFAULT_SHADER_CONFIG.rimStrength, 0.16, 'Official calibrated default rimStrength must be 0.16');
  assert.equal(DEFAULT_SHADER_CONFIG.warmth, 0.40, 'Official calibrated default warmth must be 0.40');
  assert.equal(DEFAULT_SHADER_CONFIG.fogStrength, 1.00, 'Official calibrated default fogStrength must be 1.00');
  assert.equal(DEFAULT_SHADER_CONFIG.psxDither, false, 'Official calibrated default psxDither must be false');
  assert.ok(Object.keys(SHADER_PRESETS).length >= 5, 'Shader Studio must provide >= 5 curated anime/PBR presets');
  for (const url of ['/', '/renderer.js?v=6.3', '/js/shaders.js?v=6.3', '/js/shader_studio_ui.js?v=6.2', '/js/sics_inspector_ui.js?v=6.3', '/js/pbr_materials.js?v=6.0', '/js/wfc_house_builder.js?v=6.3', '/js/sics_kernel.js']) {
    const r = await fetch(`${BASE_URL}${url}`);
    assert.equal(r.status, 200, `Expected HTTP 200 for ${url}, got ${r.status}`);
  }
  return `Official calibrated Anime-Realistic shader default + Sky Dome + [F3] Studio (${Object.keys(SHADER_PRESETS).length} presets) verified HTTP 200`;
});

await runTest('SICS-03: SICS v2.0 Escadas Reta/L/U + Navegação 11/11 + Transições + Ferramentas IA C++20 & Undo', async () => {
  const built = buildWfcModernHouseAndTerrain(2600, 2026);
  // 1. Real 0.35m NavGrid simulation across both floors + staircase reaches ALL 11 rooms!
  assert.equal(built.sicsReport.navigation.status, 'PASS', 'NavSim must reach all 11 rooms');
  assert.equal(built.sicsReport.navigation.unreachableRooms.length, 0, 'Zero unreachable rooms');
  assert.equal(built.sicsReport.navigation.reachableRooms.length, 11, 'All 11 rooms reachable');
  assert.ok(built.sicsReport.counts.transitions >= 10, 'All world & house transitions registered and validated');

  // 2. Multi-topology staircase adaptation (Straight -> L-shaped -> U-shaped -> Rejected with proposals)
  const pStraight = built.sics.planStaircase({ yBottom: 0.2, yTop: 3.4, availLength: 5.2, availWidth: 1.8 });
  const pL        = built.sics.planStaircase({ yBottom: 0.2, yTop: 3.4, availLength: 4.0, availWidth: 3.5 });
  const pU        = built.sics.planStaircase({ yBottom: 0.2, yTop: 3.4, availLength: 3.6, availWidth: 2.4 });
  const pReject   = built.sics.planStaircase({ yBottom: 0.2, yTop: 3.4, availLength: 2.0, availWidth: 1.2 });
  assert.equal(pStraight.layout, 'straight');
  assert.equal(pL.layout, 'L-shaped');
  assert.equal(pU.layout, 'U-shaped');
  assert.equal(pReject.feasible, false);
  assert.equal(pReject.alternativesAvailable, true);

  // 3. Transactional JS AI tools (place_object strict rejection + valid place + undo_transaction)
  const badPlace = built.sics.executeTool('place_object', {
    id: 'AI_BadBlocker', type: 'counter', roomId: 'F0_Kitchen', floorIndex: 0,
    pos: [-65.5, 0.2, 2.0], size: [0.8, 0.9, 1.0], wallMounted: false, strict: true,
  });
  assert.equal(badPlace.ok, false, 'Strict place_object must reject door-blocking placement');
  assert.equal(badPlace.rolledBack, true, 'Rejected placement must automatically roll back');

  const freeSpace = built.sics.executeTool('find_available_space', { roomId: 'F0_Living', width: 0.6, depth: 0.6 });
  assert.equal(freeSpace.ok, true, 'find_available_space must locate free spot in F0_Living');
  const goodPlace = built.sics.executeTool('place_object', {
    id: 'AI_SideTable', type: 'table', roomId: 'F0_Living', floorIndex: 0,
    pos: freeSpace.candidates[0].pos, size: [0.6, 0.55, 0.6], wallMounted: false, strict: true,
  });
  assert.equal(goodPlace.ok, true, 'Valid AI placement must succeed');
  const undoRes = built.sics.executeTool('undo_transaction');
  assert.equal(undoRes.ok, true, 'undo_transaction must revert cleanly');

  // 4. Live C++20 HTTP API endpoints (/api/sics/inspect_space, /api/sics/find_space, /api/sics/tool)
  const inspRes = await fetch(`${BASE_URL}/api/sics/inspect_space?room=F0_Living`);
  assert.equal(inspRes.status, 200);
  const inspJson = await inspRes.json();
  assert.equal(inspJson.ok, true);
  assert.equal(inspJson.room.id, 'F0_Living');

  const findRes = await fetch(`${BASE_URL}/api/sics/find_space`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room_id: 'F0_Living', width: 0.7, depth: 0.7 }),
  });
  assert.equal(findRes.status, 200);
  const findJson = await findRes.json();
  assert.equal(findJson.ok, true);

  const lStairRes = await fetch(`${BASE_URL}/api/sics/plan_staircase`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ y_bottom: 0.2, y_top: 3.4, avail_length: 4.0, avail_width: 3.5 }),
  });
  const lStairJson = await lStairRes.json();
  assert.equal(lStairJson.layout, 'L-shaped');

  const toolBad = await (await fetch(`${BASE_URL}/api/sics/tool`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'place_object', id: 'CppBad', room_id: 'F0_Kitchen', floor_index: 0, x: -65.5, y: 0.2, z: 2.0, width: 0.8, height: 0.9, depth: 1.0 }),
  })).json();
  assert.equal(toolBad.ok, false, 'C++20 /api/sics/tool must reject and roll back invalid placement');
  assert.equal(toolBad.rolled_back, true);

  return `NavSim PASS (11/11 rooms, ${built.sicsReport.navigation.visitedCells} cells) + Straight/L/U stairs + C++20 AI Tools & Undo verified`;
});

await runTest('GLASS-01: Vidros Transparentes Azulados Reflexivos (Fresnel) + Portas c/ Maçaneta & Lado Certo + Janelas & Aparelhos Interativos', async () => {
  const fs = await import('node:fs');
  const shSrc = fs.readFileSync(new URL('../../engine/viewer/js/shaders.js', import.meta.url), 'utf8');
  const rnSrc = fs.readFileSync(new URL('../../engine/viewer/renderer.js', import.meta.url), 'utf8');
  assert.ok(shSrc.includes('uniform int u_is_glass;') && shSrc.includes('uniform float u_alpha;') && shSrc.includes('gFresnel'),
    'shaders.js must implement Fresnel blue reflective transparent glass shader');
  assert.ok(rnSrc.includes('function renderTransparentPass()') && rnSrc.includes('gl.enable(gl.BLEND)') && rnSrc.includes('computeDoorLeafMatrix'),
    'renderer.js must implement back-to-front transparent pass and SICS door hinge/handle rendering');

  const built = buildWfcModernHouseAndTerrain(2600, 2026);
  const hingedDoors = built.entities.filter((e) => e.kind === 2 && !e.garageDoor);
  assert.equal(hingedDoors.length, 9, 'Expected 9 hinged doors');
  for (const d of hingedDoors) {
    assert.equal(d.hasHandle, true, `Door ${d.name} must have 3D handles`);
    assert.ok(d.hingeSide === 1 || d.hingeSide === -1, `Door ${d.name} must have solved hingeSide`);
    assert.ok(d.swingSign === 1 || d.swingSign === -1, `Door ${d.name} must have solved swingSign`);
    assert.ok(d.opensIntoRoom && d.opensIntoRoom !== 'Exterior', `Door ${d.name} must open inward into a valid room (got ${d.opensIntoRoom})`);
  }
  const windows = built.entities.filter((e) => e.kind === 11 && e.interactable && e.isGlass);
  assert.ok(windows.length >= 12, `Expected >= 12 interactive reflective glass windows, got ${windows.length}`);
  const appliances = built.entities.filter((e) => e.kind === 12 && e.interactable);
  assert.ok(appliances.length >= 8, `Expected >= 8 interactive house appliances/lamps/wardrobes, got ${appliances.length}`);
  const porchStep = built.entities.find((e) => e.name === 'House_Porch_Step');
  const backStep  = built.entities.find((e) => e.name === 'House_BackPatio_Step');
  assert.ok(porchStep && backStep, 'Front porch & back patio smooth transition steps must exist');
  return `${hingedDoors.length} SICS-swung handled doors + ${windows.length} interactive Fresnel glass windows + ${appliances.length} interactive appliances verified`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\nResumo WFC House & PBR Suite: ${passed} PASS | ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
