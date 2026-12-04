#!/usr/bin/env node
/**
 * tests/engine/test_sokoban_puzzle.mjs
 * Automated Verification Suite for the 3D Sokoban Puzzle Sanctuary:
 *  - SOKO-01: A* Mathematical Solvability proof for all 3 levels (Level 1, 2, 3)
 *  - SOKO-02: Spatial Integrity & World Bounds (South Zone Z >= 19.5, unique IDs)
 *  - SOKO-03: Walk-Push Physics, [E] Interact Push & Classic Double-Box Block Rule
 *  - SOKO-04: Undo ([Backspace]), Reset ([R]) & Corner Deadlock Detection
 *  - SOKO-05: Full End-to-End Level 1 Playthrough -> Victory, Glass Reward Gate & Kwanza Credit
 *  - SOKO-06: Live HTTP Server Delivery (sokoban_puzzle.js, renderer.js, index.html)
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
  isSimpleCornerDeadlock,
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

console.log('\n=== CÚANDA 3D SOKOBAN PUZZLE SANCTUARY TEST SUITE ===\n');

await test('SOKO-01: All 3 Sokoban levels are mathematically proven solvable by the A* solver', () => {
  assert.equal(SOKOBAN_LEVELS.length, 3, 'Expected 3 progressive Sokoban levels');
  for (let i = 0; i < SOKOBAN_LEVELS.length; i++) {
    const parsed = parseSokobanLevel(SOKOBAN_LEVELS[i]);
    assert.equal(parsed.boxes.length, parsed.goals.size, `Level ${i + 1}: boxes must equal goals`);
    const t0 = performance.now();
    const sol = solveSokobanLevel(i);
    const ms = performance.now() - t0;
    assert.equal(sol.solvable, true, `Level ${i + 1} (${SOKOBAN_LEVELS[i].name}) must be solvable!`);
    assert.ok(sol.pushes >= 6, `Level ${i + 1} should require real strategy (got ${sol.pushes} pushes)`);
    assert.ok(ms < 500, `Level ${i + 1} solver should be fast for real-time hints (took ${ms.toFixed(1)}ms)`);
    console.log(`      • ${SOKOBAN_LEVELS[i].name}: ${parsed.boxes.length} caixas, ${sol.pushes} empurrões ótimos (${ms.toFixed(1)}ms)`);
  }
});

await test('SOKO-02: Spatial placement in South Zone (Z >= 19.5), unique IDs & world bounds updated', () => {
  const s = createSokobanSanctuary(3400);
  assert.ok(s.entities.length >= 40, 'Sanctuary should spawn promenade, board, walls, goals, crates, gate & trophy');
  const idSet = new Set();
  for (const e of s.entities) {
    assert.ok(!idSet.has(e.id), `Duplicate entity ID detected: ${e.id}`);
    idSet.add(e.id);
    if (!e.disabled) {
      assert.ok(e.pos[2] >= 19.5, `Active Sokoban entity ${e.name} leaked north into Test_Grounds (z=${e.pos[2]})`);
    }
  }
  // Check cellToWorld / worldToCell round-trip
  const [wx, wz] = cellToWorld(4, 4);
  assert.ok(Math.abs(wx - SOKOBAN_ORIGIN.centerX) < 1e-6 && Math.abs(wz - SOKOBAN_ORIGIN.centerZ) < 1e-6);
  const [rc, rr] = worldToCell(wx, wz);
  assert.deepEqual([rc, rr], [4, 4]);

  assert.ok(FACILITY_WORLD_BOUNDS.maxZ >= 52.0, `FACILITY_WORLD_BOUNDS.maxZ must cover Sokoban (got ${FACILITY_WORLD_BOUNDS.maxZ})`);
  assert.ok(FACILITY_ZONES.some((z) => z.id === 'sokoban_puzzle'), 'FACILITY_ZONES must include sokoban_puzzle waypoint');
});

await test('SOKO-03: Walk-Push physics, [E] interact push & double-box / wall collision rules', () => {
  const s = createSokobanSanctuary(3400);
  // First box in Level 1 is at (3, 2); stand north of it at (3, 1) and push South (+Z, dr=+1)
  const [bx, bz] = cellToWorld(3, 2);
  const player = { x: bx, y: 0.03, z: bz - 1.05, yaw: Math.PI, posture: 'standing' };

  // Walk against the crate southward (+Z) for 0.24s -> triggers Walk-Push!
  for (let i = 0; i < 8; i++) s.update(0.04, player, 0, 1.0);
  const st1 = s.getSnapshot();
  assert.equal(st1.moves, 1, 'Walk-Push should move the crate 1 cell and increment moves');
  assert.deepEqual(st1.boxes[0], [3, 3], 'Box 0 should now be at cell (3, 3)');

  // Finish slide animation so crate is settled at (3, 3)
  for (let i = 0; i < 12; i++) s.update(0.05, player, 0, 0);

  // Now push same crate via [E] from west side -> east (+X, dc=+1) to (4, 3)
  const [bx2, bz2] = cellToWorld(3, 3);
  player.x = bx2 - 1.05;
  player.z = bz2;
  const near = s.findNearbyCrate(player);
  assert.ok(near && near.idx === 0, 'findNearbyCrate must locate Box 0');
  assert.equal(s.pushCrateByInteract(player, near.idx), true, '[E] interact push should succeed when space behind crate is free');
  assert.deepEqual(s.getSnapshot().boxes[0], [4, 3], 'Box 0 should move to (4, 3)');

  // Push Box 1 at (5, 2) North to (5, 1), then try pushing again into solid North Wall (5, 0) -> MUST fail!
  for (let i = 0; i < 12; i++) s.update(0.05, player, 0, 0);
  const [b1x, b1z] = cellToWorld(5, 2);
  player.x = b1x; player.z = b1z + 1.05;
  assert.equal(s.pushCrateByInteract(player, 1), true);
  for (let i = 0; i < 12; i++) s.update(0.05, player, 0, 0);
  const [b1x2, b1z2] = cellToWorld(5, 1);
  player.x = b1x2; player.z = b1z2 + 1.05;
  assert.equal(s.pushCrateByInteract(player, 1), false, 'Pushing crate into a solid wall must be blocked');
});

await test('SOKO-04: Undo ([Backspace]), Reset ([R]) & Corner Deadlock Detection', () => {
  const messages = [];
  const s = createSokobanSanctuary(3400, { onEventMsg: (m) => messages.push(m) });
  const settle = () => { for (let i = 0; i < 6; i++) s.update(0.06, null, 0, 0); };
  // Push Box 0 at (3,2) West to (2,2), then West to (1,2), then North to (1,1) -> CORNER DEADLOCK!
  assert.equal(s.tryPushBox(0, -1, 0), true); settle();
  assert.equal(s.tryPushBox(0, -1, 0), true); settle();
  assert.equal(s.tryPushBox(0, 0, -1), true); settle();
  assert.deepEqual(s.getSnapshot().boxes[0], [1, 1]);
  assert.equal(s.getSnapshot().moves, 3);
  assert.ok(messages.some((m) => m.includes('canto') || m.includes('encurralada') || m.includes('Desfazer')), 'Corner deadlock warning should trigger');

  // Verify pure deadlock detector
  const p1 = parseSokobanLevel(SOKOBAN_LEVELS[0]);
  assert.equal(isSimpleCornerDeadlock(1, 1, p1.walls, p1.goals), true);
  assert.equal(isSimpleCornerDeadlock(2, 6, p1.walls, p1.goals), false); // goal cell is never a deadlock!

  // Undo last move -> box returns to (1, 2)
  assert.equal(s.undoMove(), true);
  assert.deepEqual(s.getSnapshot().boxes[0], [1, 2]);
  assert.equal(s.getSnapshot().moves, 2);

  // Reset level -> moves === 0 and original coordinates restored
  s.resetLevel();
  assert.equal(s.getSnapshot().moves, 0);
  assert.deepEqual(s.getSnapshot().boxes[0], [3, 2]);
});

await test('SOKO-05: Full Level 1 Solution Replay -> Victory, Glass Gate Open & +5.000 Kz Reward', () => {
  let creditedKz = 0;
  const s = createSokobanSanctuary(3400, {
    onRewardKz: (kz) => { creditedKz += kz; },
  });
  const sol = solveSokobanLevel(0);
  assert.equal(sol.solvable, true);

  // Replay every single optimal push from the solver directly on the 3D sanctuary!
  for (const step of sol.steps) {
    const st = s.getSnapshot();
    const bIdx = st.boxes.findIndex(([c, r]) => c === step.from[0] && r === step.from[1]);
    assert.ok(bIdx >= 0, `Could not find box at [${step.from}]`);
    const ok = s.tryPushBox(bIdx, step.dc, step.dr);
    assert.equal(ok, true, `Solver push ${JSON.stringify(step)} must succeed!`);
    for (let i = 0; i < 6; i++) s.update(0.06, null, 0, 0);
  }

  const finalState = s.getSnapshot();
  assert.equal(finalState.solved, true, 'Level 1 must be marked SOLVED after replaying solution');
  assert.equal(finalState.onGoals, finalState.totalBoxes, 'All crates must be locked on goal pads');
  assert.equal(creditedKz, 5000, `Expected +5000 Kz reward on Level 1 clear (got ${creditedKz})`);

  // Step animation so Glass Reward Gate opens completely
  const dummyPlayer = { x: 0, y: 0.03, z: 34.0, posture: 'standing' };
  for (let i = 0; i < 40; i++) s.update(0.05, dummyPlayer, 0, 0);
  const gate = s.entities.find((e) => e.name === 'Sokoban_Reward_Gate');
  assert.ok(gate, 'Sokoban_Reward_Gate must exist');
  assert.equal(gate.solid, false, 'Reward Gate must become non-solid once Level is solved');
  assert.ok(gate.pos[1] > 1.8, `Reward Gate should slide upward (y=${gate.pos[1].toFixed(2)})`);

  // Verify Hint works on Level 2 immediately after switching
  s.loadLevel(1);
  const hint = s.requestHint(dummyPlayer);
  assert.ok(typeof hint === 'string' && hint.includes('💡'), `Live AI Hint must return actionable guidance (got: ${hint})`);
});

await test('SOKO-06: Live HTTP server serves Sokoban module, updated renderer & index.html', async () => {
  const r1 = await httpGet('http://127.0.0.1:8080/js/sokoban_puzzle.js?v=6.5');
  assert.equal(r1.status, 200, 'sokoban_puzzle.js must return HTTP 200');
  assert.ok(r1.body.includes('createSokobanSanctuary') && r1.body.includes('sokTargetXZ'));
  assert.ok(!r1.body.includes('.targetPos'), 'Sokoban crates must NEVER set .targetPos (conflicts with renderer 3D interpolation)');

  const r2 = await httpGet('http://127.0.0.1:8080/renderer.js?v=6.5');
  assert.equal(r2.status, 200, 'renderer.js must return HTTP 200');
  assert.ok(r2.body.includes('createSokobanSanctuary') && r2.body.includes('Arena_South_Wall_East'));
  assert.ok(r2.body.includes('!e.sokobanBox'), 'renderer.js must guard 3D targetPos interpolation against sokobanBox');

  const r3 = await httpGet('http://127.0.0.1:8080/');
  assert.equal(r3.status, 200, 'index.html must return HTTP 200');
  assert.ok(r3.body.includes('btn-puzzle') && r3.body.includes('/renderer.js?v=6.5'));
});

await test('SOKO-07: Regression guard — all active crates stay grounded at y=0.02 with finite XYZ & zero targetPos conflict', () => {
  const s = createSokobanSanctuary(3400);
  const activeCrates = s.entities.filter((e) => e.sokobanBox && !e.disabled);
  assert.equal(activeCrates.length, 2, 'Level 1 must have 2 visible active pushable crates');
  for (const c of activeCrates) {
    assert.equal(c.targetPos, undefined, 'Crate must NOT define targetPos (uses sokTargetXZ)');
    assert.ok(Number.isFinite(c.pos[0]) && Number.isFinite(c.pos[1]) && Number.isFinite(c.pos[2]), 'Crate pos must be finite');
    assert.ok(Math.abs(c.pos[1] - 0.02) < 1e-4, `Crate must sit flush on floor at y=0.02 (got ${c.pos[1]})`);
  }
  // Push crate and step animation — verify pos stays grounded at y=0.02 and finite at every frame
  assert.equal(s.tryPushBox(0, 0, 1), true);
  for (let i = 0; i < 15; i++) {
    s.update(0.03, null, 0, 0);
    for (const c of activeCrates) {
      assert.ok(Number.isFinite(c.pos[0]) && Number.isFinite(c.pos[1]) && Number.isFinite(c.pos[2]));
      assert.ok(Math.abs(c.pos[1] - 0.02) < 1e-4, `Crate y drifted during slide: ${c.pos[1]}`);
    }
  }
});

console.log(`\n=== SOKOBAN SUITE SUMMARY: ${passed} PASS | ${failed} FAIL ===\n`);
if (failed > 0) process.exit(1);
