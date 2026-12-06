/**
 * CÚANDA ENGINE — Automated Verification Suite: Cúanda Editor v1.0 + Post FX + CICS Procedural Creator
 * ====================================================================================================
 * Verifies:
 *   EDITOR-01: CICS Building generation (multi-floor, kind=2 hinged door, SICS 8/8 global coherence, cicsGroup)
 *   EDITOR-02: CICS Room & Terrain generation across all 4 architectural styles + SICS 8/8 global coherence
 *   EDITOR-03: WebGL2 Post FX Pipeline presets & shader architecture
 *   EDITOR-04: Cúanda Editor module completeness (Undo/Redo, Gizmo 3D, Ray-pick, Inspector, CICS, PostFX, Import GLB)
 *   EDITOR-05: renderer.js & index.html ?v=9.0 live integration ([F1], PostFX pass, editorGlbProps, loadCustomSceneData)
 *   EDITOR-06: Live C++20 API GET /api/editor/assets returns real .glb models (>= 15)
 *   EDITOR-07: Live C++20 API POST /api/editor/scene/save -> GET /api/editor/scenes -> GET /api/editor/scene/<name> roundtrip
 *   EDITOR-08: Live HTTP 200 serving of all new Editor/PostFX/CICS frontend modules
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import {
  CICS_STYLES,
  generateProceduralBuilding,
  generateProceduralRoom,
  generateProceduralTerrain,
  generateCicsStructure,
} from '../../engine/viewer/js/cics_procedural_creator.js';
import { POSTFX_PRESETS, createPostFxPipeline } from '../../engine/viewer/js/postfx_pipeline.js';
import { enforceGlobalSceneCoherence, ENGINE_VALID_PBR_MATS } from '../../engine/viewer/js/cuanda_coherence_engine.js';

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

function httpRequest(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: 8080,
      path: urlPath,
      method,
      headers: body
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        : {},
      timeout: 5000,
    }, (res) => {
      let data = '';
      res.on('data', (ch) => { data += ch; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('HTTP timeout')); });
    if (body) req.write(body);
    req.end();
  });
}

console.log('\n=== CÚANDA EDITOR v1.0 + POST FX + CICS PROCEDURAL CREATOR TEST SUITE ===');

// EDITOR-01: CICS Building Generation + SICS Coherence
{
  const res = generateProceduralBuilding({
    origin: [24, 0, -18],
    width: 10,
    depth: 8,
    floors: 2,
    style: 'modern_luanda',
    seed: 1337,
    startId: 80000,
  });
  const doors = res.entities.filter((e) => e.kind === 2);
  const allTagged = res.entities.every((e) => e.cicsGroup === res.groupId && e.cicsParams && e.cicsParams.type === 'building');
  const allPbrValid = res.entities.every((e) => !e.pbrMat || ENGINE_VALID_PBR_MATS.has(e.pbrMat));
  const audit = enforceGlobalSceneCoherence({ entities: res.entities }, { worldName: 'CICS_Building_Test' });
  check(
    'EDITOR-01',
    res.entities.length >= 16 && doors.length >= 1 && allTagged && allPbrValid && audit.passed,
    `CICS 2-floor building: ${res.entities.length} ents, ${doors.length} hinged door(s), all PBR valid, SICS ${audit.passedCount}/${audit.totalCount} PASS`
  );
}

// EDITOR-02: CICS Room & Terrain across all 4 styles + SICS Coherence
{
  const styles = Object.keys(CICS_STYLES);
  let allOk = styles.length >= 4;
  let totalGenerated = 0;
  for (let i = 0; i < styles.length; i++) {
    const st = styles[i];
    const room = generateProceduralRoom({
      origin: [40 + i * 16, 0, 10],
      width: 6,
      depth: 6,
      style: st,
      seed: 100 + i,
      startId: 81000 + i * 100,
    });
    const rAudit = enforceGlobalSceneCoherence({ entities: room.entities }, { worldName: `CICS_Room_${st}` });
    if (!rAudit.passed || room.entities.length < 7) allOk = false;
    totalGenerated += room.entities.length;
  }
  const terrain = generateProceduralTerrain({
    origin: [-30, 0, 30],
    width: 18,
    depth: 18,
    peakHeight: 3.5,
    style: 'modern_luanda',
    seed: 99,
    startId: 82000,
  });
  const tAudit = enforceGlobalSceneCoherence({ entities: terrain.entities }, { worldName: 'CICS_Terrain_Test' });
  const dispatchCheck = generateCicsStructure({ type: 'building', origin: [0, 0, 0], floors: 1, style: 'noir_brick', seed: 7 });
  const terrainRamps = terrain.entities.filter((e) => e.kind === 4);
  check(
    'EDITOR-02',
    allOk && terrain.entities.length >= 4 && terrainRamps.length === 2 && tAudit.passed && dispatchCheck.entities.length >= 10,
    `CICS Room (4 styles: ${totalGenerated} ents) + Terrain (${terrain.entities.length} ents, ${terrainRamps.length} ramps, SICS ${tAudit.passedCount}/${tAudit.totalCount} PASS) + dispatcher OK`
  );
}

// EDITOR-03: Post FX Pipeline Presets & Architecture
{
  const presetKeys = Object.keys(POSTFX_PRESETS);
  const required = ['clean_studio', 'cinematic_daylight', 'blade_runner_noir', 'golden_hour', 'cyberpunk_neon', 'horror_cold'];
  const hasAll = required.every((k) => POSTFX_PRESETS[k] && typeof POSTFX_PRESETS[k].bloomIntensity === 'number');
  const postFxSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/js/postfx_pipeline.js'), 'utf8');
  const hasEffects = [
    'u_bloomIntensity',
    'u_glareIntensity',
    'u_dofStrength',
    'u_chromaticAberration',
    'u_sharpening',
    'u_vignetteIntensity',
    'u_filmGrain',
    'u_exposure',
    'u_filmicACES',
    'acesFilm',
  ].every((tok) => postFxSrc.includes(tok));
  check(
    'EDITOR-03',
    typeof createPostFxPipeline === 'function' && hasAll && hasEffects,
    `Post FX Pipeline: ${presetKeys.length} presets (${required.join(', ')}) + full WebGL2 shader (Bloom, Glare, DoF, CA, Sharpen, Vignette, Grain, ACES)`
  );
}

// EDITOR-04: Cúanda Editor Module Completeness
{
  const edSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/js/cuanda_editor.js'), 'utf8');
  const features = [
    'export function initCuandaEditor',
    'undoStack',
    'redoStack',
    'rayHitsAabb',
    'renderGizmoOverlay',
    'ce-gizmo-canvas',
    'duplicateSelected',
    'deleteSelected',
    'generateCicsStructure',
    'POSTFX_PRESETS',
    '/api/editor/assets',
    '/api/editor/scene/save',
    '/api/editor/scenes',
    '/api/studio/upload',
  ];
  const missing = features.filter((f) => !edSrc.includes(f));
  check(
    'EDITOR-04',
    missing.length === 0,
    missing.length === 0
      ? `cuanda_editor.js contains all ${features.length} core editor capabilities (Gizmo 3D, Ray-pick, Undo/Redo, CICS, PostFX, GLB Import, Save/Load)`
      : `Missing in cuanda_editor.js: ${missing.join(', ')}`
  );
}

// EDITOR-05: renderer.js & index.html Integration (?v=9.0)
{
  const rendSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/renderer.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'engine/viewer/index.html'), 'utf8');
  const rendTokens = [
    'createPostFxPipeline',
    'initCuandaEditor',
    'editorGlbProps',
    'loadEditorGlbAsset',
    'postFx.beginScenePass',
    'postFx.endAndComposite',
    'cuandaEditor.renderGizmoOverlay',
    'loadCustomSceneData',
    "code === 'F1'",
    '__CUANDA_EDITOR__',
    '__CUANDA_POSTFX__',
  ];
  const htmlTokens = ['id="btn-editor"', 'id="btn-editor-splash"', '/js/viewer_boot.js'];
  const missR = rendTokens.filter((t) => !rendSrc.includes(t));
  if (!fs.readFileSync('engine/viewer/js/viewer_boot.js', 'utf8').includes('/renderer.js?v=9.1')) missR.push('viewer_boot default renderer');
  const missH = htmlTokens.filter((t) => !htmlSrc.includes(t));
  check(
    'EDITOR-05',
    missR.length === 0 && missH.length === 0,
    missR.length === 0 && missH.length === 0
      ? 'renderer.js + index.html fully wired for Cúanda Editor [F1], PostFX FBO pass, Editor GLB rendering & viewer boot'
      : `Missing renderer=[${missR.join(',')}] html=[${missH.join(',')}]`
  );
}

// EDITOR-06, EDITOR-07, EDITOR-08: Live C++20 HTTP Server Tests
try {
  // EDITOR-06: GET /api/editor/assets
  const assetsRes = await httpRequest('GET', '/api/editor/assets');
  const assetsJson = JSON.parse(assetsRes.body);
  check(
    'EDITOR-06',
    assetsRes.status === 200 && assetsJson.ok && Array.isArray(assetsJson.models) && assetsJson.models.length >= 15,
    `GET /api/editor/assets -> HTTP ${assetsRes.status}, ${assetsJson.models?.length || 0} real .glb models discovered`
  );

  // EDITOR-07: Save -> List -> Load roundtrip
  const testName = '__test_cuanda_editor_v1_roundtrip';
  const cicsDemo = generateProceduralRoom({ origin: [0, 0, 0], width: 6, depth: 6, style: 'modern_luanda', seed: 42 });
  const payload = JSON.stringify({
    name: testName,
    version: 'cuanda-editor-1.0',
    mapType: 'main',
    entities: cicsDemo.entities,
    editorGlbProps: [{ id: 99001, name: 'TestProp', modelKey: 'sofa', modelUrl: '/assets/house_pack/models/sofa.glb', pos: [1, 0, 1], scale: 1, rotY: 0 }],
    postFx: POSTFX_PRESETS.cinematic_daylight,
    playerSpawn: [0, 0.03, 5],
  });
  const saveRes = await httpRequest('POST', '/api/editor/scene/save', payload);
  const saveJson = JSON.parse(saveRes.body);
  const listRes = await httpRequest('GET', '/api/editor/scenes');
  const listJson = JSON.parse(listRes.body);
  const savedFile = saveJson.name || saveJson.file || `${testName}.cuanda.json`;
  const loadRes = await httpRequest('GET', `/api/editor/scene/${encodeURIComponent(savedFile)}`);
  const loadedJson = JSON.parse(loadRes.body);

  // Clean up test scene file so workspace stays spotless
  const savedPath = path.join(ROOT, 'world/editor_scenes', savedFile);
  if (fs.existsSync(savedPath)) fs.unlinkSync(savedPath);

  check(
    'EDITOR-07',
    saveRes.status === 200 && saveJson.ok &&
    listRes.status === 200 && listJson.scenes.some((s) => s.name === savedFile) &&
    loadRes.status === 200 && loadedJson.entities.length === cicsDemo.entities.length &&
    loadedJson.editorGlbProps.length === 1 && loadedJson.postFx.bloomIntensity === POSTFX_PRESETS.cinematic_daylight.bloomIntensity,
    `Scene Save/List/Load roundtrip OK (${savedFile}, ${loadedJson.entities?.length} ents, 1 GLB prop, PostFX preserved, cleaned up)`
  );

  // EDITOR-08: HTTP 200 serving of all new viewer assets
  const urls = [
    '/',
    '/renderer.js?v=9.0',
    '/js/cuanda_editor.js?v=9.0',
    '/js/postfx_pipeline.js?v=9.0',
    '/js/cics_procedural_creator.js?v=9.0',
  ];
  const statuses = [];
  for (const u of urls) {
    const r = await httpRequest('GET', u);
    statuses.push(`${u}:${r.status}`);
  }
  const all200 = statuses.every((s) => s.endsWith(':200'));
  check('EDITOR-08', all200, `Live server serves all Editor/PostFX/CICS modules with HTTP 200 (${statuses.join(', ')})`);
} catch (err) {
  check('EDITOR-06/07/08', false, `Live server test error: ${err.message}`);
}

console.log(`\n=== EDITOR SUITE SUMMARY: ${pass} PASS, ${fail} FAIL ===\n`);
if (fail > 0) process.exit(1);
