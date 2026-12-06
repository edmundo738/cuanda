#!/usr/bin/env node
/**
 * tests/engine/test_sokoban_puzzle.mjs
 * Automated Verification Suite for the 3D Sokoban Puzzle Sanctuary (Continuous AAA Push/Pull):
 *  - SOKO-01: A* Mathematical Solvability proof for all 3 levels
 *  - SOKO-02: Spatial Integrity & World Bounds (South Zone Z >= 19.5, unique IDs)
 *  - SOKO-03: Smooth Continuous Walk-Push (ZERO tile-jumping!), `player.pushing=true` (`clips.push`) & Wall Collision
 *  - SOKO-04: AAA [E] Grab Mode (Continuous Push & Pull!), Undo ([Backspace]) & Reset ([R])
 *  - SOKO-05: Continuous Pressure Plate Depression, Victory, Glass Reward Gate & +5.000 Kz Credit
 *  - SOKO-06: Live HTTP Server Delivery (?v=6.6)
 *  - SOKO-07: Regression Guard — finite grounded XYZ & zero 2D targetPos conflict
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import {
  SOKOBAN_ORIGIN,
  SOKOBAN_LEVELS,
  cellToWorld,
  worldToCell,
  parseSokobanLevel,
  solveSokobanLevel,
  createSokobanSanctuary,
} from '../../engine/viewer/js/sokoban_puzzle.js';
import { FACILITY_WORLD_BOUNDS, FACILITY_ZONES } from '../../engine/viewer/js/facility_world.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

console.log('\n=== CÚANDA 3D SOKOBAN CONTINUOUS AAA PUSH/PULL SUITE ===\n');

await test('SOKO-01: All 3 Sokoban levels are mathematically proven solvable by the A* solver', () => {
  assert.equal(SOKOBAN_LEVELS.length, 3, 'Expected 3 progressive Sokoban levels');
  for (let i = 0; i < SOKOBAN_LEVELS.length; i++) {
    const parsed = parseSokobanLevel(SOKOBAN_LEVELS[i]);
    assert.equal(parsed.boxes.length, parsed.goals.size, `Level ${i + 1}: boxes must equal goals`);
    const t0 = performance.now();
    const sol = solveSokobanLevel(i);
    const ms = performance.now() - t0;
    assert.equal(sol.solvable, true, `Level ${i + 1} must be solvable`);
    assert.ok(sol.pushes >= 6 && ms < 500);
    console.log(`      • ${SOKOBAN_LEVELS[i].name}: ${parsed.boxes.length} caixas, ${sol.pushes} passos A* (${ms.toFixed(1)}ms)`);
  }
});

await test('SOKO-02: Spatial placement in South Zone (Z >= 19.5), unique IDs & world bounds updated', () => {
  const s = createSokobanSanctuary(3400);
  assert.ok(s.entities.length >= 40);
  const idSet = new Set();
  for (const e of s.entities) {
    assert.ok(!idSet.has(e.id), `Duplicate entity ID detected: ${e.id}`);
    idSet.add(e.id);
    if (!e.disabled) {
      assert.ok(e.pos[2] >= 19.5, `Active entity ${e.name} leaked north (z=${e.pos[2]})`);
    }
  }
  const [wx, wz] = cellToWorld(4, 4);
  assert.ok(Math.abs(wx - SOKOBAN_ORIGIN.centerX) < 1e-6 && Math.abs(wz - SOKOBAN_ORIGIN.centerZ) < 1e-6);
  assert.deepEqual(worldToCell(wx, wz), [4, 4]);
  assert.ok(FACILITY_WORLD_BOUNDS.maxZ >= 52.0);
  assert.ok(FACILITY_ZONES.some((z) => z.id === 'sokoban_puzzle'));
});

await test('SOKO-03: Continuous AAA Walk-Push (ZERO tile jump!), activates player.pushing=true & stops at walls', () => {
  const s = createSokobanSanctuary(3400);
  const [bx0, bz0] = s.getSnapshot().boxesWorld[0]; // Box 0 starts at cell (3,2)
  const player = { x: bx0, y: 0.03, z: bz0 - 0.92, vx: 0, vz: 0, yaw: Math.PI, posture: 'standing', pushing: false };

  // Walk smoothly against Box 0 southward (+Z) for 0.16s (5 frames @ 32ms)
  let lastRes = null;
  for (let i = 0; i < 5; i++) {
    lastRes = s.stepContinuousPush(0.032, player, 0, 1.0);
  }
  assert.equal(lastRes.active, true, 'Continuous walk-push must be active');
  assert.equal(lastRes.pushing, true, 'Continuous walk-push must report pushing=true');
  assert.equal(player.pushing, true, 'Must activate Ana real `clips.push` animation (`player.pushing = true`)');

  const [, bzAfter] = s.getSnapshot().boxesWorld[0];
  const deltaZ = bzAfter - bz0;
  // Must move smoothly a continuous fraction (< 0.45m in 0.16s — NEVER a discrete 1.60m tile jump!)
  assert.ok(deltaZ > 0.08 && deltaZ < 0.45, `Crate must slide smoothly & continuously without tile-jumping (moved ${deltaZ.toFixed(3)}m in 0.16s)`);

  // Verify solid wall collision: try moving Box 0 far north through solid North Wall -> must stop cleanly!
  const [mx, mz] = s.moveCrateContinuous(0, 0, -10.0);
  const [, bzWall] = s.getSnapshot().boxesWorld[0];
  const [, northWallZ] = cellToWorld(3, 0);
  assert.ok(bzWall > northWallZ + 1.0, `Crate must never penetrate solid North Wall (bz=${bzWall.toFixed(2)}, wallZ=${northWallZ.toFixed(2)})`);
});

await test('SOKO-04: AAA [E] Grab Mode (Continuous Push & Pull!), Undo ([Backspace]) & Reset ([R])', () => {
  const s = createSokobanSanctuary(3400);
  const [bx0, bz0] = s.getSnapshot().boxesWorld[0];
  const player = { x: bx0, y: 0.03, z: bz0 - 0.96, vx: 0, vz: 0, yaw: Math.PI, posture: 'standing', pushing: false };

  // Grab Box 0 with [E]
  const gRes = s.toggleGrabCrate(player, 0);
  assert.equal(gRes.grabbed, true, '[E] should engage AAA Grab mode');
  assert.equal(s.isGrabbing(), true);

  // Push smoothly southward (+Z) for 0.4s
  for (let i = 0; i < 12; i++) s.stepContinuousPush(0.033, player, 0, 1.0);
  const zPushed = s.getSnapshot().boxesWorld[0][1];
  assert.ok(zPushed > bz0 + 0.35, `Grab-Push must smoothly push box south (delta=${(zPushed - bz0).toFixed(2)}m)`);
  assert.equal(player.pushing, true);

  // Now PULL smoothly backward northward (-Z) for 0.3s!
  for (let i = 0; i < 9; i++) s.stepContinuousPush(0.033, player, 0, -1.0);
  const zPulled = s.getSnapshot().boxesWorld[0][1];
  assert.ok(zPulled < zPushed - 0.20, `Grab-Pull must smoothly pull box back north (pulled ${(zPushed - zPulled).toFixed(2)}m)`);

  // Release with [E]
  s.stepContinuousPush(0.016, player, 0, 0, { interactPressed: true });
  assert.equal(s.isGrabbing(), false, '[E] must release Grab mode');

  // Undo restores exact starting continuous coordinates!
  assert.equal(s.undoMove(), true);
  assert.ok(Math.abs(s.getSnapshot().boxesWorld[0][1] - bz0) < 1e-4, 'Undo must restore continuous box position');

  // Reset restores moves=0 and original positions
  s.moveCrateContinuous(0, 0, 1.0);
  s.resetLevel();
  assert.equal(s.getSnapshot().moves, 0);
  assert.ok(Math.abs(s.getSnapshot().boxesWorld[0][1] - bz0) < 1e-4);
});

await test('SOKO-05: Continuous Pressure Plate Depression -> Victory, Glass Gate Open & +5.000 Kz Reward', () => {
  let creditedKz = 0;
  const s = createSokobanSanctuary(3400, { onRewardKz: (kz) => { creditedKz += kz; } });
  const parsed = parseSokobanLevel(SOKOBAN_LEVELS[0]);
  const goalCells = [...parsed.goals].map((k) => k.split(',').map(Number));
  const goalsWorld = goalCells.map(([c, r]) => cellToWorld(c, r));
  const dummyPlayer = { x: 0, y: 0.03, z: 28.0, posture: 'standing' };

  // Smoothly slide Box 0 onto Goal 0 (2, 6) via clear corridor: West to col 2, then South to row 6
  const [b0x, b0z] = s.getSnapshot().boxesWorld[0];
  s.moveCrateContinuous(0, goalsWorld[0][0] - b0x, 0);
  s.moveCrateContinuous(0, 0, goalsWorld[0][1] - b0z);
  for (let i = 0; i < 15; i++) s.stepContinuousPush(0.04, dummyPlayer, 0, 0);

  // Verify Pressure Plate 0 physically depressed & activated!
  const plate0 = s.entities.find((e) => e.name === 'Sokoban_Goal_0');
  assert.ok(plate0.pos[1] < 0.015, `Weighted pressure plate should physically depress (y=${plate0.pos[1].toFixed(4)})`);
  assert.equal(s.getSnapshot().onGoals, 1);

  // Smoothly slide Box 1 onto Goal 1 (6, 6): East to col 6, then South to row 6
  const [b1x, b1z] = s.getSnapshot().boxesWorld[1];
  s.moveCrateContinuous(1, goalsWorld[1][0] - b1x, 0);
  s.moveCrateContinuous(1, 0, goalsWorld[1][1] - b1z);
  for (let i = 0; i < 40; i++) s.stepContinuousPush(0.05, dummyPlayer, 0, 0);

  const snap = s.getSnapshot();
  assert.equal(snap.solved, true, 'Level 1 must complete when all continuous pressure plates are weighted');
  assert.equal(creditedKz, 5000, `Expected +5000 Kz reward (got ${creditedKz})`);

  const gate = s.entities.find((e) => e.name === 'Sokoban_Reward_Gate');
  assert.equal(gate.solid, false, 'Glass Reward Gate must open & become passable');
  assert.ok(gate.pos[1] > 1.8, `Glass Reward Gate should slide open (y=${gate.pos[1].toFixed(2)})`);
});

await test('SOKO-06: Live HTTP server serves Continuous AAA Sokoban (?v=6.6)', async () => {
  const r1 = await httpGet('http://127.0.0.1:8080/js/sokoban_puzzle.js?v=6.6');
  assert.equal(r1.status, 200);
  assert.ok(r1.body.includes('stepContinuousPush') && r1.body.includes('toggleGrabCrate'));
  assert.ok(!r1.body.includes('.targetPos'));

  const r2 = await httpGet('http://127.0.0.1:8080/renderer.js?v=6.6');
  assert.equal(r2.status, 200);
  assert.ok(r2.body.includes('stepContinuousPush') && r2.body.includes('player.pushing = true'));

  const r3 = await httpGet('http://127.0.0.1:8080/');
  assert.equal(r3.status, 200);
  assert.ok(r3.body.includes('/js/viewer_boot.js'));
  const boot = await httpGet('http://127.0.0.1:8080/js/viewer_boot.js');
  assert.equal(boot.status, 200);
  assert.ok(boot.body.includes('/renderer.js?v=9.1'));
});

await test('SOKO-07: Regression guard — all active crates stay grounded at y=0.02 with finite XYZ & zero targetPos conflict', () => {
  const s = createSokobanSanctuary(3400);
  const activeCrates = s.entities.filter((e) => e.sokobanBox && !e.disabled);
  assert.equal(activeCrates.length, 2);
  for (const c of activeCrates) {
    assert.equal(c.targetPos, undefined);
    assert.ok(Number.isFinite(c.pos[0]) && Number.isFinite(c.pos[1]) && Number.isFinite(c.pos[2]));
    assert.ok(Math.abs(c.pos[1] - 0.02) < 1e-4);
  }
});

console.log(`\n=== SOKOBAN SUITE SUMMARY: ${passed} PASS | ${failed} FAIL ===\n`);
if (failed > 0) process.exit(1);
