/**
 * CÚANDA ENGINE — CICS v2.0 Verification Suite (13/13 Research Repositories Integrated)
 * ====================================================================================
 * Tests every major capability absorbed from all 13 studied repositories:
 *   CICS2-01 (TopoTopo + Ymir): Pull-based DAG caching, partial downstream recook, cycle guard & DataField2D
 *   CICS2-02 (OpenGeometry): Exact 3D CSG solid subtraction (`Wall - Door - Window`) & volume conservation
 *   CICS2-03 (Aedifex + OpenGeometry): Wall T/X auto-split, corner mitering, auto room detection & terrain adaptation
 *   CICS2-04 (three-collapse + arpentry + evesfect): 6-dir 3D WFC tileset validation, deterministic collapse & spatial weights
 *   CICS2-05 (Symbios + Cartographer + fabio-t + davudk + wrgdevs + AuraLite): Full causal world DAG
 *            (tectonics, Beyer hydraulic erosion, thermal erosion, Priority-Flood rivers, Köppen biomes,
 *            RGBA splatting, chunk LOD, tensor + A* roads, lot leveling, smart houses, forest & SICS 8/8)
 *   CICS2-06 (Editor & Live Server): All 6 CICS dispatcher modes, DataField2D UI preview & HTTP 200 serving
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import { DataField2D, ProceduralDAG } from '../../engine/viewer/js/cics_node_graph.js';
import {
  ArchitecturalGraph,
  buildSemanticSmartHouse,
  solidSubtractBoxes,
  verifySolidSet,
  boxVolume,
} from '../../engine/viewer/js/cics_geometry_kernel.js';
import {
  validateTileset,
  solveWfc3D,
  generateWfc3DStructure,
} from '../../engine/viewer/js/cics_wfc3d_solver.js';
import {
  createWorldPipelineDAG,
  generateCausalWorldEcosystem,
  computeChunkLodGrid,
} from '../../engine/viewer/js/cics_terrain_world.js';
import { generateCicsStructure } from '../../engine/viewer/js/cics_procedural_creator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
function check(id, cond, msg) {
  if (cond) {
    pass++;
    console.log(`  [PASS] ${id}: ${msg}`);
  } else {
    fail++;
    console.error(`  [FAIL] ${id}: ${msg}`);
  }
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port: 8080, path: urlPath, timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

console.log('\n=== CICS v2.0 INTELLIGENT WORLD & BUILDING ENGINE TEST SUITE (13/13 REPOS) ===');

// CICS2-01: TopoTopo Pull-Based DAG Caching + Cycle Guard + Ymir DataField2D Determinism
{
  const dag = createWorldPipelineDAG({ resolution: 16, worldSize: 28, droplets: 200, seed: 4242 });
  const r1 = dag.cook('ecosystem');
  const r2 = dag.cook('ecosystem'); // identical params -> 100% cache hit!
  const allCachedOnSecond = r2.report.every((n) => n.cached === true);

  // Edit ONLY downstream node ('biomes') -> upstream 3 nodes MUST stay cached, only biomes & ecosystem recook!
  dag.setParam('biomes', 'baseTempC', 14.0);
  const r3 = dag.cook('ecosystem');
  const upstreamCached = r3.report.slice(0, 3).every((n) => n.cached === true);
  const downstreamRecooked = r3.report.slice(3).every((n) => n.cached === false);

  // Cycle detection guard
  const cycDag = new ProceduralDAG();
  cycDag.registerOperator('id', (ins) => ins[0] || 0);
  cycDag.addNode('a', 'id', {}, ['b']);
  cycDag.addNode('b', 'id', {}, ['a']);
  let cycleCaught = false;
  try { cycDag.cook('a'); } catch (e) { cycleCaught = /cycle/i.test(e.message); }

  // Determinism check: identical seed produces identical Ymir contentHash()
  const dagCopy = createWorldPipelineDAG({ resolution: 16, worldSize: 28, droplets: 200, seed: 4242 });
  const rCopy = dagCopy.cook('ecosystem');
  const deterministic = r1.value.field.contentHash() === rCopy.value.field.contentHash();

  check(
    'CICS2-01',
    allCachedOnSecond && upstreamCached && downstreamRecooked && cycleCaught && deterministic,
    `DAG pull-cache (2nd cook 5/5 cached, partial recook 3 upstream cached / 2 downstream recooked), cycle guard OK, Ymir DataField2D hash=${r1.value.field.contentHash()} deterministic`
  );
}

// CICS2-02: OpenGeometry Exact 3D CSG Solid Subtraction & Conservation of Volume
{
  const wallBox = { min: [0, 0, -0.12], max: [6.0, 3.0, 0.12] };
  const doorCut = { min: [1.0, 0.0, -0.16], max: [2.2, 2.2, 0.16] };
  const winCut  = { min: [3.6, 0.9, -0.16], max: [5.1, 2.1, 0.16] };

  const subDoor = solidSubtractBoxes(wallBox, [doorCut]);
  const vDoor = verifySolidSet(subDoor, wallBox, [doorCut]);

  const subBoth = solidSubtractBoxes(wallBox, [doorCut, winCut]);
  const vBoth = verifySolidSet(subBoth);
  const expectedVol = boxVolume(wallBox) - (1.2 * 2.2 * 0.24) - (1.5 * 1.2 * 0.24);
  const actualVol = subBoth.reduce((a, s) => a + boxVolume(s), 0);
  const volDiff = Math.abs(actualVol - expectedVol);

  check(
    'CICS2-02',
    vDoor.valid && vBoth.valid && vBoth.overlapPairs === 0 && volDiff < 1e-4 && subBoth.length >= 5,
    `CSG Wall - Door - Window -> ${subBoth.length} non-overlapping solids, exact volume=${actualVol.toFixed(4)} m³ (err=${volDiff.toExponential(1)}), area=${vBoth.totalSurfaceArea} m²`
  );
}

// CICS2-03: Aedifex Semantic Graph (T-Junction Auto-Split + Corner Mitering + Auto Room Detection + Terrain Adaptation)
{
  // Create a sloped DataField2D to test foundation adaptation to irregular terrain!
  const sloped = new DataField2D(12, 12, { minX: -20, maxX: 20, minZ: -20, maxZ: 20 });
  const h = sloped.ensureMutableLayer('height', 0);
  for (let z = 0; z < 12; z++) {
    for (let x = 0; x < 12; x++) h[z * 12 + x] = -0.35 + (x / 11) * 0.95;
  }

  const house = buildSemanticSmartHouse({
    origin: [0, 0, 0],
    width: 10,
    depth: 8,
    wallHeight: 3.1,
    terrainField: sloped,
    startId: 95000,
  });

  const doors = house.entities.filter((e) => e.kind === 2);
  const windows = house.entities.filter((e) => e.tag === 'window' && e.pbrMat === 'pbr_glass');
  const adaptedDeep = house.entities.some((e) => e.tag === 'wall' && e.pos[1] < -0.05);
  const allSolidsValid = house.solidReports.every((r) => r.valid);

  check(
    'CICS2-03',
    house.splitCount >= 2 && house.rooms.length === 2 && doors.length === 2 && windows.length === 4 && adaptedDeep && allSolidsValid && house.coherence.passed,
    `Aedifex SmartHouse: ${house.splitCount} T-junction splits, ${house.rooms.length} auto-detected rooms (${house.rooms.map((r) => r.areaM2 + 'm²').join(' + ')}), ${doors.length} hinged doors, ${windows.length} CSG windows, terrain foundation adapted, SICS ${house.coherence.passedCount}/${house.coherence.totalCount} PASS`
  );
}

// CICS2-04: three-collapse + arpentry + evesfect True 3D WFC (6-Dir Sockets + Spatial Weights + Determinism)
{
  const val = validateTileset();
  const s1 = solveWfc3D({ width: 4, height: 3, depth: 4, seed: 777 });
  const s2 = solveWfc3D({ width: 4, height: 3, depth: 4, seed: 777 });
  const det = s1.ok && s2.ok && s1.cells.every((c, idx) => c.proto.protoId === s2.cells[idx].proto.protoId);
  const compiled = generateWfc3DStructure({ origin: [20, 0, 20], width: 4, height: 3, depth: 4, seed: 777, style: 'modern_luanda' });

  check(
    'CICS2-04',
    val.valid && s1.ok && det && compiled.entities.length >= 20 && compiled.report.passed,
    `WFC 3D: tileset valid (${val.prototypeCount} rotated 6-dir prototypes), deterministic 4×3×4 collapse (${s1.attempts} attempt), ${compiled.entities.length} entities, ${compiled.doorCount} hinged door(s), SICS ${compiled.report.passedCount}/${compiled.report.totalCount} PASS`
  );
}

// CICS2-05: Full Causal World Ecosystem (Symbios + Cartographer + fabio-t + davudk + wrgdevs + AuraLite)
{
  const world = generateCausalWorldEcosystem({
    origin: [40, 0, -40],
    worldSize: 34,
    resolution: 18,
    maxHeight: 4.0,
    droplets: 700,
    maxBuildings: 2,
    maxTrees: 12,
    seed: 2026,
  });
  const f = world.field;
  const requiredLayers = ['height', 'slope', 'curvature', 'sediment', 'waterFlow', 'riverMask', 'temperature', 'moisture', 'biome', 'splatGrass', 'splatRock', 'roadMask', 'buildingMask'];
  const hasAllLayers = requiredLayers.every((l) => f.getLayer(l) !== null);
  const lodOk = world.lodChunks.length >= 4 && world.lodChunks.every((c) => c.lod >= 0 && c.lod <= 2);
  const hasSplatSum1 = Math.abs(
    f.getLayer('splatGrass')[0] + f.getLayer('splatDirt')[0] + f.getLayer('splatRock')[0] + f.getLayer('splatSnow')[0] - 1.0
  ) < 1e-4;

  check(
    'CICS2-05',
    hasAllLayers && hasSplatSum1 && lodOk && world.buildingsBuilt >= 1 && world.roadPaths.length >= 1 && world.trees.length >= 1 && world.report.passed,
    `Causal World: ${requiredLayers.length} DataField2D layers, ${world.lodChunks.length} LOD chunks, ${world.buildingsBuilt} smart houses, ${world.roadPaths.length} road(s), ${world.trees.length} trees, ${world.entities.length} ents, SICS ${world.report.passedCount}/${world.report.totalCount} PASS`
  );
}

// CICS2-06: Dispatcher + Editor UI + Live HTTP 200 serving of all 4 new CICS v2.0 modules
try {
  const modes = ['causal_world', 'smart_house', 'wfc3d', 'building', 'room', 'terrain'];
  const modeOk = modes.every((t) => {
    const r = generateCicsStructure({ type: t, origin: [0, 0, 0], width: 8, depth: 7, floors: 2, height: 2, resolution: 14, droplets: 100, seed: 99 });
    return r && Array.isArray(r.entities) && r.entities.length >= 4 && r.report && r.report.passed;
  });
  const edSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/js/cuanda_editor.js'), 'utf8');
  const uiHasV2 = ['causal_world', 'smart_house', 'wfc3d', 'cics-field-canvas', 'DataField2D'].every((tok) => edSrc.includes(tok));

  const urls = [
    '/js/cics_node_graph.js?v=9.0',
    '/js/cics_geometry_kernel.js?v=9.0',
    '/js/cics_wfc3d_solver.js?v=9.0',
    '/js/cics_terrain_world.js?v=9.0',
    '/js/cics_procedural_creator.js?v=9.0',
  ];
  const statuses = [];
  for (const u of urls) {
    const r = await httpGet(u);
    statuses.push(`${u}:${r.status}`);
  }
  const all200 = statuses.every((s) => s.endsWith(':200'));
  check(
    'CICS2-06',
    modeOk && uiHasV2 && all200,
    `All 6 CICS dispatcher modes PASS SICS 8/8, Editor DataField2D UI wired, live HTTP 200 (${statuses.length}/5 modules)`
  );
} catch (err) {
  check('CICS2-06', false, `Live test error: ${err.message}`);
}

console.log(`\n=== CICS v2.0 SUITE SUMMARY: ${pass} PASS, ${fail} FAIL ===\n`);
if (fail > 0) process.exit(1);
