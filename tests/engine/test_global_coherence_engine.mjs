/**
 * tests/engine/test_global_coherence_engine.mjs
 * Automated Verification Suite — Cúanda Global Coherence Engine (SICS v2.0 Core)
 *
 * Proves that the Global Coherence Engine is an integral part of Cúanda Engine's core
 * and guarantees ZERO untextured surfaces, ZERO coplanar Z-fighting, 100% functional
 * doors, ZERO floating lights/props, and ZERO sanctuary violations across EVERY map:
 *   - Main Mechanics & Training Map (Test_Grounds + WFC House + Facility + Sokoban)
 *   - Noir Dream Level #1 ("O Beco Noir — VIVA!")
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {
  enforceGlobalSceneCoherence,
  detectCoplanarZFighting,
  ENGINE_VALID_PBR_MATS,
} from '../../engine/viewer/js/cuanda_coherence_engine.js';
import { buildWfcModernHouseAndTerrain } from '../../engine/viewer/js/wfc_house_builder.js';
import { buildFacilityExpansion } from '../../engine/viewer/js/facility_world.js';
import { createSokobanSanctuary } from '../../engine/viewer/js/sokoban_puzzle.js';
import { createNoirDreamLevel } from '../../engine/viewer/js/noir_dream_level.js';

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.message}`);
    failed++;
  }
}

console.log('=== Cúanda Engine — Global Coherence Engine Verification Suite ===');

await test('GLOBAL-01: Main Mechanics & Training Map (Test_Grounds + WFC House + Facility + Sokoban) passes 8/8 Global Probes', () => {
  const baseScene = JSON.parse(fs.readFileSync('world/test_world/Test_Grounds.cuanda.json', 'utf8'));
  const mainEnts = [...baseScene.entities];
  mainEnts.push(...buildWfcModernHouseAndTerrain(1000).entities);
  const fac = buildFacilityExpansion(mainEnts, 2000);
  mainEnts.push(...(Array.isArray(fac) ? fac : fac.entities));
  mainEnts.push(...createSokobanSanctuary(5000).entities);

  const mainScene = { name: 'Main Mechanics & Training Grounds', entities: mainEnts };
  const rep = enforceGlobalSceneCoherence(mainScene, { isNoir: false });

  assert.equal(rep.passed, true, `Main map failed global probes: ${JSON.stringify(rep.probes)}`);
  assert.equal(rep.passedCount, 8);
  assert.equal(rep.probes.GPROBE_01_PBR_MATERIALS.violations.length, 0, '0 untextured surfaces in Main Map');
  assert.equal(rep.probes.GPROBE_02_ZERO_Z_FIGHTING.totalCount, 0, '0 coplanar Z-fights in Main Map');
  assert.equal(rep.probes.GPROBE_03_FUNCTIONAL_DOORS.violations.length, 0, '100% functional doors in Main Map');
  assert.ok(rep.autoHealed.materialsFixed >= 150, `Expected >=150 untextured training entities upgraded to PBR (got ${rep.autoHealed.materialsFixed})`);
  // Ensure Test_Door_01 is now a real functional kind=2 door
  const testDoor = mainEnts.find((e) => e.name === 'Test_Door_01');
  assert.ok(testDoor && testDoor.kind === 2 && ENGINE_VALID_PBR_MATS.has(testDoor.pbrMat), 'Test_Door_01 must be functional kind=2 with PBR');
  // Ensure walkable ramps were NEVER shrunk by Z-fighting resolution
  const ramp = mainEnts.find((e) => e.name === 'Ramp_Slope_01');
  assert.ok(ramp && (ramp.kind === 4 || ramp.kind === 'ramp') && Math.abs(ramp.size[1] - 1.25) < 1e-4, 'Walkable ramps keep exact geometry');
});

await test('GLOBAL-02: Noir Dream Level #1 passes 8/8 Global Probes + 11/11 SICS Probes + 0 Z-fighting + facade windows', () => {
  const noir = createNoirDreamLevel(6000);
  assert.ok(noir.coherenceReport, 'Noir level runs Global Coherence Engine automatically');
  assert.equal(noir.coherenceReport.passed, true, `Noir Global Coherence failed: ${JSON.stringify(noir.coherenceReport.probes)}`);
  assert.equal(noir.coherenceReport.probes.GPROBE_02_ZERO_Z_FIGHTING.totalCount, 0, '0 coplanar Z-fights in Noir Dream');
  assert.equal(detectCoplanarZFighting(noir.entities).length, 0, 'Independent Z-fighting check = 0');
  assert.equal(noir.sicsAudit.passed, true, 'All 11 Noir SICS probes pass after Global Coherence Engine');
  const facadeWins = noir.entities.filter((e) => e.name.includes('_Win') && e.pbrMat === 'pbr_glass');
  assert.ok(facadeWins.length >= 30, `Noir buildings must have realistic upper-story windows (got ${facadeWins.length})`);
});

await test('GLOBAL-03: Global Coherence Engine is wired natively into renderer.js for BOTH Main Map & Noir Dream + served HTTP 200', async () => {
  const rendJs = fs.readFileSync('engine/viewer/renderer.js', 'utf8');
  const idxHtml = fs.readFileSync('engine/viewer/index.html', 'utf8');
  assert.ok(idxHtml.includes('/renderer.js?v=7.9'), 'index.html loads /renderer.js?v=7.9');
  assert.ok(rendJs.includes("from '/js/cuanda_coherence_engine.js?v=7.9'"), 'renderer.js imports cuanda_coherence_engine.js');
  assert.ok(rendJs.includes('enforceGlobalSceneCoherence(sceneData'), 'renderer.js enforces Global Coherence on Main Map');
  assert.ok(rendJs.includes('window.__CUANDA_COHERENCE__'), 'renderer.js exposes live global coherence report');

  const r = await httpGet('http://127.0.0.1:8080/js/cuanda_coherence_engine.js?v=7.9');
  assert.equal(r.status, 200, 'Live server serves /js/cuanda_coherence_engine.js?v=7.9');
  assert.ok(r.body.includes('enforceGlobalSceneCoherence'), 'Served module exports enforceGlobalSceneCoherence');
});

console.log(`\nResult: ${passed}/${passed + failed} Global Coherence Engine tests passed.`);
if (failed > 0) process.exit(1);
