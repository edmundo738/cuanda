/**
 * CÚANDA ENGINE — Complete 13/13 Research Repositories Zero-Leftovers Verification Suite
 * =====================================================================================
 * Verifies every remaining capability absorbed across all 13 repositories:
 *   FULL-01: OpenGeometry Boolean Union, Intersect, Shell & Catmull-Rom Sweep
 *   FULL-02: Aedifex + OpenGeometry Direct CSG Door/Window Carving on ANY existing wall entity
 *   FULL-03: TopoTopo 3D Implicit SDF Natural Cave & Grotto generator (SICS 8/8)
 *   FULL-04: davudk Advanced Geology (Archipelago, Impact Crater, Glacial Fjord)
 *   FULL-05: Cartographer Cultural Contexts & Non-Destructive City Expansion (`expandExistingCity`)
 *   FULL-06: Ymir Interactive Terrain Brush + Symbios Continuous WebGL2 GPU Splatting Mesh
 *   FULL-07: Real Binary glTF 2.0 `.GLB` & Wavefront `.OBJ` 3D Exporters
 *   FULL-08: Live HTTP 200 serving & Cúanda Editor UI wiring of all 13-repo tools
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import {
  solidUnionBoxes,
  solidIntersectBoxes,
  shellSolid,
  sweepProfileAlongPath,
  cutOpeningInEntity,
  generateSdfCaveSystem,
  verifySolidSet,
  boxVolume,
} from '../../engine/viewer/js/cics_geometry_kernel.js';
import {
  generateCausalWorldEcosystem,
  expandExistingCity,
  applyTerrainBrush,
  URBAN_CULTURES,
} from '../../engine/viewer/js/cics_terrain_world.js';
import { buildSmoothTerrainMeshData } from '../../engine/viewer/js/terrain_splat_renderer.js';
import { exportToGLB, exportToOBJ } from '../../engine/viewer/js/cics_exporters.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
function check(id, cond, msg) {
  if (cond) { pass++; console.log(`  [PASS] ${id}: ${msg}`); }
  else { fail++; console.error(`  [FAIL] ${id}: ${msg}`); }
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: 8080, path: urlPath, timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

console.log('\n=== CÚANDA COMPLETE 13/13 REPOSITORIES ZERO-LEFTOVERS TEST SUITE ===');

// FULL-01: OpenGeometry Union / Intersect / Shell / Catmull-Rom Sweep
{
  const A = { min: [0, 0, 0], max: [4, 3, 2] };
  const B = { min: [2, 0, 0], max: [6, 3, 2] };
  const union = solidUnionBoxes(A, B);
  const vUnion = verifySolidSet(union);
  const inter = solidIntersectBoxes(A, B);
  const interVol = inter.length === 1 ? boxVolume(inter[0]) : 0;
  const shell = shellSolid({ min: [0, 0, 0], max: [4, 3, 4] }, 0.25);
  const vShell = verifySolidSet(shell);
  const expectedShellVol = (4 * 3 * 4) - (3.5 * 2.5 * 3.5);
  const shellErr = Math.abs(vShell.totalVolume - expectedShellVol);
  const sweep = sweepProfileAlongPath([[0, 0, 0], [3, 0, 1], [6, 0, -1], [9, 0, 0]], { width: 0.35, height: 2.2 });

  check(
    'FULL-01',
    vUnion.valid && Math.abs(vUnion.totalVolume - 36) < 1e-4 &&
    Math.abs(interVol - 12) < 1e-4 &&
    vShell.valid && shellErr < 1e-3 &&
    sweep.entities.length >= 10 && sweep.report.passed,
    `CSG Union (vol=${vUnion.totalVolume}m³, 0 overlap), Intersect (vol=${interVol}m³), Shell (${shell.length} solids, err=${shellErr.toFixed(5)}), Catmull-Rom Sweep (${sweep.entities.length} segs, SICS 8/8)`
  );
}

// FULL-02: Direct CSG Door & Window Carving on ANY wall entity
{
  const wall = { id: 10, name: 'TestWall', tag: 'wall', kind: 0, pos: [0, 0, 0], size: [6.0, 3.0, 0.24], color: [0.8, 0.8, 0.8], pbrMat: 'pbr_plaster', solid: true };
  const doorCut = cutOpeningInEntity(wall, { type: 'door', width: 1.2, height: 2.2 }, 500);
  const winCut = cutOpeningInEntity(wall, { type: 'window', width: 1.5, height: 1.2, sillHeight: 0.9 }, 600);
  const hasDoorLeaf = doorCut.entities.some((e) => e.kind === 2);
  const hasGlassPane = winCut.entities.some((e) => e.tag === 'window' && e.pbrMat === 'pbr_glass');

  check(
    'FULL-02',
    doorCut.verification.valid && hasDoorLeaf && winCut.verification.valid && hasGlassPane,
    `Direct Wall CSG Cut -> Door (${doorCut.entities.length} ents, kind=2 leaf, volErr=${doorCut.verification.volumeError}) & Window (${winCut.entities.length} ents, pbr_glass, volErr=${winCut.verification.volumeError})`
  );
}

// FULL-03: TopoTopo 3D Implicit SDF Natural Cave & Grotto
{
  const cave = generateSdfCaveSystem({ origin: [0, 0, 0], seed: 404, voxelSize: 1.0, gridX: 9, gridY: 5, gridZ: 10 });
  check(
    'FULL-03',
    cave.rockVoxels >= 40 && cave.openVoxels >= 40 && cave.entities.length >= 40 && cave.report.passed,
    `SDF Natural Cave: ${cave.rockVoxels} rock voxels, ${cave.openVoxels} carved interior air voxels, ${cave.entities.length} ents, SICS ${cave.report.passedCount}/${cave.report.totalCount} PASS`
  );
}

// FULL-04: davudk Advanced Geology (Archipelago, Impact Crater, Glacial Fjord)
{
  const algos = ['archipelago', 'crater', 'glacial_fjord'];
  const hashes = new Set();
  let allPass = true;
  for (const algo of algos) {
    const w = generateCausalWorldEcosystem({ origin: [0, 0, 0], resolution: 16, worldSize: 28, droplets: 200, maxBuildings: 1, maxTrees: 6, algorithm: algo, seed: 555 });
    hashes.add(w.field.contentHash());
    if (!w.report.passed) allPass = false;
  }
  check(
    'FULL-04',
    allPass && hashes.size === 3,
    `All 3 davudk geologies (${algos.join(', ')}) produce distinct terrains (${hashes.size} unique hashes) & pass SICS 8/8`
  );
}

// FULL-05: Cartographer Cultural Contexts & Non-Destructive City Expansion
{
  const world = generateCausalWorldEcosystem({ origin: [0, 0, 0], resolution: 20, worldSize: 36, droplets: 250, maxBuildings: 2, maxTrees: 8, seed: 808 });
  const initialLots = world.lots.length;
  const initialLotIds = world.lots.map((l) => l.id);
  const exp = expandExistingCity(world, { addBuildings: 2, culture: 'coastal_citadel', startId: world.nextId });
  const preservedAll = initialLotIds.every((id) => world.lots.some((l) => l.id === id));

  check(
    'FULL-05',
    Object.keys(URBAN_CULTURES).length === 4 && exp && exp.preservedLots === initialLots && preservedAll &&
    exp.addedLots.length >= 1 && exp.entities.length >= 10 && exp.report.passed,
    `Non-destructive city expansion (${Object.keys(URBAN_CULTURES).length} cultures): preserved ${exp.preservedLots} existing lots, added +${exp.addedLots.length} lots & +${exp.addedRoads} A* roads, SICS ${exp.report.passedCount}/${exp.report.totalCount} PASS`
  );
}

// FULL-06: Ymir Live Terrain Brush + Symbios Smooth WebGL2 GPU Splatting Mesh
{
  const world = generateCausalWorldEcosystem({ origin: [0, 0, 0], resolution: 16, worldSize: 30, droplets: 150, maxBuildings: 1, maxTrees: 4, seed: 101 });
  const f = world.field;
  const hBefore = f.sampleWorld('height', 0, 0);
  const raised = applyTerrainBrush(f, 0, 0, { mode: 'raise', radius: 6, strength: 1.5 });
  const hAfter = f.sampleWorld('height', 0, 0);
  const paintedRoad = applyTerrainBrush(f, 4, 4, { mode: 'road', radius: 4, strength: 1.0 });
  const roadAt44 = f.sampleWorld('roadMask', 4, 4);

  const mesh = buildSmoothTerrainMeshData(f);
  const n0Len = Math.hypot(mesh.vertices[3], mesh.vertices[4], mesh.vertices[5]);
  const splatSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/js/terrain_splat_renderer.js'), 'utf8');
  const rendSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/renderer.js'), 'utf8');
  const wired = splatSrc.includes('sampleTriplanarRock') && rendSrc.includes('createTerrainSplatRenderer') && rendSrc.includes('terrainSplat.sampleHeightAt');

  check(
    'FULL-06',
    raised && hAfter > hBefore + 0.5 && paintedRoad && roadAt44 > 0.5 &&
    mesh.vertexCount === 256 && mesh.triangleCount === 450 && Math.abs(n0Len - 1.0) < 1e-4 && wired,
    `Terrain Brush (+${(hAfter - hBefore).toFixed(2)}m raise, roadMask=${roadAt44.toFixed(2)}) + Smooth Mesh (${mesh.vertexCount} verts, ${mesh.triangleCount} tris, unit normals) + WebGL2 GPU Triplanar Splatting wired in renderer.js`
  );
}

// FULL-07: Real Binary glTF 2.0 `.GLB` & Wavefront `.OBJ` Exporters
{
  const cave = generateSdfCaveSystem({ origin: [0, 0, 0], seed: 77, gridX: 7, gridY: 4, gridZ: 8 });
  const world = generateCausalWorldEcosystem({ origin: [0, 0, 0], resolution: 12, worldSize: 20, droplets: 50, maxBuildings: 1, maxTrees: 2, seed: 77 });
  const glb = exportToGLB(cave.entities.slice(0, 12), world.field, { name: 'Cuanda_Test' });
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const totalLen = dv.getUint32(8, true);
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  const jsonStr = new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)).trim();
  const gltfJson = JSON.parse(jsonStr);

  const obj = exportToOBJ(cave.entities.slice(0, 6), world.field, { name: 'Cuanda_Test' });
  const vCount = (obj.match(/^v /gm) || []).length;
  const fCount = (obj.match(/^f /gm) || []).length;

  check(
    'FULL-07',
    magic === 0x46546c67 && version === 2 && totalLen === glb.byteLength &&
    jsonType === 0x4e4f534a && gltfJson.asset.version === '2.0' && gltfJson.accessors.length === 4 &&
    vCount > 200 && fCount > 200,
    `Real Exporters: valid binary glTF 2.0 .GLB (${(glb.byteLength / 1024).toFixed(1)} KB, magic=glTF v2, 4 accessors) + Wavefront .OBJ (${vCount} verts, ${fCount} tris)`
  );
}

// FULL-08: Live HTTP 200 serving & Complete Editor UI wiring
try {
  const edSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/js/cuanda_editor.js'), 'utf8');
  const uiTokens = [
    '#ins-csg-door', '#ins-csg-win', '#cics-expand-btn', '#cics-brush-btns',
    '#cics-dag-nodes', '#cics-wfc-json', '#cics-exp-glb', '#cics-exp-obj', '#cics-exp-png',
    'sdf_cave', 'archipelago', 'crater', 'glacial_fjord', 'cics-smooth-gpu',
  ];
  const miss = uiTokens.filter((t) => !edSrc.includes(t));
  const r1 = await httpGet('/js/terrain_splat_renderer.js?v=9.0');
  const r2 = await httpGet('/js/cics_exporters.js?v=9.0');
  check(
    'FULL-08',
    miss.length === 0 && r1.status === 200 && r2.status === 200,
    miss.length === 0
      ? `Editor UI exposes all ${uiTokens.length} 13-repo tools + live HTTP 200 for terrain_splat_renderer.js & cics_exporters.js`
      : `Missing UI tokens: ${miss.join(', ')}`
  );
} catch (err) {
  check('FULL-08', false, `Live HTTP error: ${err.message}`);
}

console.log(`\n=== COMPLETE 13/13 SUITE SUMMARY: ${pass} PASS, ${fail} FAIL ===\n`);
if (fail > 0) process.exit(1);
