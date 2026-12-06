/**
 * tests/engine/test_noir_sics_wfc.mjs
 * Automated SICS v2.0 + Wave Function Collapse (WFC) 11-Probe Verification Suite
 * for Noir Dream Level #1 ("O Beco Noir — VIVA!").
 *
 * Guarantees ZERO construction defects:
 *   SICSWFC-01: All 11 SICS v2.0 probes PASS with 0 violations
 *   SICSWFC-02: Zero untextured / invalid PBR material keys (100% registered in pbr_materials.js)
 *   SICSWFC-03: Zero floating square light boxes (*_Bulb / *_Cone) & every point light backed by real fixture
 *   SICSWFC-04: Zero GLB props floating, clipping into floor, detached from host wall, or overlapping each other/walls
 *   SICSWFC-05: "VIVA!" Letter Sanctuary completely clear (dist >= 1.25m from every prop & streetlamp)
 *   SICSWFC-06: All 8 hallway doors are real functional hinged doors (kind = 2) with 88-deg unobstructed room swing & [E] toggle
 *   SICSWFC-07: Deterministic WFC facade & curb solver (0 contradictions, reproducible across runs)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createNoirDreamLevel } from '../../engine/viewer/js/noir_dream_level.js';
import { auditNoirSceneWithSics, VALID_PBR_MATS } from '../../engine/viewer/js/noir_sics_wfc.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.message}`);
    failed++;
  }
}

console.log('=== Cúanda Engine — SICS v2.0 + WFC 11-Probe Noir Verification Suite ===');

const level = createNoirDreamLevel(6000);

test('SICSWFC-01: All 11 SICS v2.0 spatial probes PASS with 0 violations', () => {
  const audit = auditNoirSceneWithSics(level);
  const keys = Object.keys(audit.probes);
  assert.equal(keys.length, 11, `Expected 11 probes, got ${keys.length}`);
  for (const [probeName, res] of Object.entries(audit.probes)) {
    assert.equal(res.passed, true, `${probeName} failed: ${res.violations.join('; ')}`);
    assert.equal(res.violations.length, 0, `${probeName} has violations: ${res.violations.join('; ')}`);
  }
  assert.equal(audit.passed, true, 'Overall SICS v2.0 audit must pass');
});

test('SICSWFC-02: Every entity pbrMat exists verbatim in engine/viewer/js/pbr_materials.js', () => {
  const pbrSrc = fs.readFileSync('engine/viewer/js/pbr_materials.js', 'utf8');
  const registered = new Set([...pbrSrc.matchAll(/register(?:Procedural|RemotePbr|Painting)\(\s*'(pbr_[a-z0-9_]+)'/g)].map((m) => m[1]));
  assert.ok(registered.size >= 25, `Expected >=25 PBR mats in pbr_materials.js, got ${registered.size}`);
  for (const e of level.entities) {
    assert.ok(registered.has(e.pbrMat), `Entity ${e.name} uses unregistered material ${e.pbrMat}`);
    assert.ok(VALID_PBR_MATS.has(e.pbrMat), `VALID_PBR_MATS missing ${e.pbrMat}`);
  }
});

test('SICSWFC-03: ZERO square floating light bulbs/cones (*_Bulb / *_Cone) and ZERO orphan point lights', () => {
  const bad = level.entities.filter((e) => e.name.endsWith('_Bulb') || e.name.endsWith('_Cone'));
  assert.equal(bad.length, 0, `Found square light boxes: ${bad.map((e) => e.name).join(', ')}`);
  assert.equal(level.lightCones.length, 0, 'lightCones box array must be empty');
  assert.ok(level.sicsAudit.probes.PROBE_09_ANCHORED_LIGHTS.passed, 'Every point light must have a real luminaire');
});

test('SICSWFC-04: ZERO floor-clipping, ZERO floating wall lamps, ZERO GLB-vs-GLB or GLB-vs-wall overlaps', () => {
  assert.equal(level.sicsAudit.probes.PROBE_03_GROUND_SUPPORT.passed, true);
  assert.equal(level.sicsAudit.probes.PROBE_04_WALL_ATTACHMENT.passed, true);
  assert.equal(level.sicsAudit.probes.PROBE_05_ZERO_OVERLAP.passed, true);
  assert.equal(level.sicsAudit.probes.PROBE_07_NO_DUPLICATE_BOXES.passed, true);
});

test('SICSWFC-05: "VIVA!" Letter Sanctuary is 100% clear (solitary streetlamp illuminates from beside, >= 1.25m away)', () => {
  assert.equal(level.sicsAudit.probes.PROBE_06_LETTER_SANCTUARY.passed, true);
  const L = level.letterEnt;
  const finaleLamp = level.glbProps.find((p) => p.modelKey === 'noir_street_lamp' && p.pos[2] < -45);
  assert.ok(finaleLamp, 'Solitary finale streetlamp must exist');
  const dist = Math.hypot(finaleLamp.pos[0] - L.pos[0], finaleLamp.pos[2] - L.pos[2]);
  assert.ok(dist >= 1.35 && dist <= 2.4, `Finale streetlamp should sit cleanly beside letter (dist=${dist.toFixed(2)}m)`);
});

test('SICSWFC-06: All 8 hallway doors are real functional kind=2 hinged doors with 88-deg clearance & [E] toggle', () => {
  assert.equal(level.doors.length, 8, 'Hallway must have 8 functional doors');
  assert.equal(level.sicsAudit.probes.PROBE_08_FUNCTIONAL_DOORS.passed, true);
  assert.equal(level.sicsAudit.probes.PROBE_11_DOOR_SWING_CLEARANCE.passed, true);

  // Test interactive [E] opening & closing of door W1
  const d0 = level.doors[0];
  assert.equal(d0.kind, 2);
  assert.equal(d0.state_open, false);
  const player = {
    x: d0.pos[0] + 0.8, y: d0.pos[1], z: d0.pos[2],
    yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, posture: 'standing', horizSpeed: 0,
  };
  const openRes = level.stepNoirDream(0.016, player, 0, 0, { interactPressed: true });
  assert.equal(openRes.handled, true, 'Pressing [E] near hallway door must handle interaction');
  assert.equal(d0.state_open, true, 'Door must open on [E]');
  for (let i = 0; i < 30; i++) level.stepNoirDream(0.03, player, 0, 0, {});
  assert.ok(d0.openFrac > 0.85, `openFrac should smoothly approach 1.0 (got ${d0.openFrac.toFixed(2)})`);
  level.resetLevel(player);
  assert.equal(d0.state_open, false, 'resetLevel must close hallway doors');
});

test('SICSWFC-07: Deterministic WFC solver collapses props with 0 contradictions and reproducible output', () => {
  assert.equal(level.wfcReport.contradictions, 0);
  assert.ok(level.wfcReport.collapsedProps >= 15, `Expected >=15 WFC props, got ${level.wfcReport.collapsedProps}`);
  const level2 = createNoirDreamLevel(6000);
  assert.deepEqual(level.wfcReport, level2.wfcReport, 'WFC collapse must be 100% deterministic');
  assert.equal(level.glbProps.length, level2.glbProps.length);
});

console.log(`\nResult: ${passed}/${passed + failed} SICS+WFC tests passed.`);
if (failed > 0) process.exit(1);
