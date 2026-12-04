/**
 * tests/engine/test_parkour_and_throw_fix.mjs
 * Automated validation for:
 *   1. Throw Anti-Rubberband fix (no returning to hand after throwing!)
 *   2. Thrown solid-wall collision & live C++20 two-stage drop_object persistence
 *   3. Full Parkour & High-Wall Climbing mechanics:
 *        - Vault over thin walls (1.05m)
 *        - Quick Mantle onto medium blocks (1.20m)
 *        - Vertical Wall-Run + 2-phase Climb-Up onto high walls (2.55m)
 *        - Super-High Wall (3.05m) Ledge Hang + Lateral Shimmy + Climb-Up
 *        - Ledge Drop ([C]) + Wall-Jump off tall walls (5.0m)
 *        - 19-bone CC0 real animation pose integrity (zero NaN, unit quaternions)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  stepThrownEntities,
  shouldAcceptServerObjectSync,
} from '../../engine/viewer/js/carry_system.js';
import {
  createParkourState,
  hasClearSpaceAt,
  probeWallAndLedge,
  stepPlayerParkour,
  evaluateParkourAnimSample,
} from '../../engine/viewer/js/parkour_system.js';
import {
  isInsideRampSolid,
  rampFootprintHeight,
} from '../../engine/viewer/js/math.js';
import { buildFacilityExpansion } from '../../engine/viewer/js/facility_world.js';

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

async function postAction(payload) {
  const res = await fetch(`${BASE_URL}/api/sim/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function getState() {
  const res = await fetch(`${BASE_URL}/api/state`);
  return res.json();
}

console.log('=== Cúanda Parkour & Throw Anti-Rubberband Validation Suite ===');

const sceneRes = await fetch(`${BASE_URL}/api/scene`);
assert.equal(sceneRes.status, 200);
const baseScene = await sceneRes.json();
const fac = buildFacilityExpansion(1000);
const fullScene = {
  ...baseScene,
  entities: [...baseScene.entities, ...fac.entities],
};
const anaPack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/ana_animations.json', 'utf8'));

function makePlayer(x, y, z, yaw = Math.PI * 0.5) {
  return {
    x, y, z, vx: 0, vy: 0, vz: 0, yaw,
    grounded: true, posture: 'standing', crouching: false,
    heldProp: null, heldEntity: null, lastEvent: '',
    parkour: createParkourState(),
  };
}

// ---------------------------------------------------------------------------
// PART 1: THROW ANTI-RUBBERBAND FIX
// ---------------------------------------------------------------------------
await runTest('THROW-01: Guard anti-rubberband impede snapshots atrasados de puxar item arremessado de volta para a mão', async () => {
  const ent = { id: 25, name: 'Nsambo_Flashlight', pos: [1, 1, 1], _localControlUntil: 5000 };
  const player = makePlayer(0, 0, 0);
  const thrown = [{ entity: ent, vx: 6, vy: 2, vz: 0 }];

  // 1. Mid-flight -> must reject server snapshot
  assert.equal(
    shouldAcceptServerObjectSync(ent, { pos: [0, 1, 0], carrier_actor_id: 'player_001' }, player, thrown, 3000),
    false, 'Must reject sync while thrown item is in flight'
  );
  // 2. Just landed (within _localControlUntil) -> must reject stale server snapshot
  assert.equal(
    shouldAcceptServerObjectSync(ent, { pos: [0, 1, 0], carrier_actor_id: '' }, player, [], 4200),
    false, 'Must reject sync within local control grace window'
  );
  // 3. Even after grace window, NEVER accept stale snapshot claiming player_001 holds it when player.heldEntity is null!
  assert.equal(
    shouldAcceptServerObjectSync(ent, { pos: [0, 1, 0], carrier_actor_id: 'player_001' }, player, [], 6000),
    false, 'Must NEVER accept stale player_001 carrier when hand is empty'
  );
  // 4. After grace window, clean server sync (e.g. NPC picked it up later) is accepted
  assert.equal(
    shouldAcceptServerObjectSync(ent, { pos: [3, 0, 3], carrier_actor_id: 'npc_mateus' }, player, [], 6000),
    true, 'Clean post-grace sync should be accepted'
  );
  return 'All 4 anti-rubberband conditions enforced';
});

await runTest('THROW-02: Objeto arremessado contra parede sólida ricocheteia e pousa no chão sem atravessar a parede', async () => {
  const wallScene = {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1, 0], size: [40, 1, 40], solid: true },
      { id: 2, name: 'Brick_Wall', tag: 'parkour_wall', kind: 0, pos: [3.0, 0, 0], size: [0.5, 3.0, 6.0], solid: true },
    ],
  };
  const item = { id: 99, name: 'Nsambo_Flashlight', pos: [0.5, 1.1, 0.0], rotation_y: 0, carrier_actor_id: '' };
  const thrown = [{ entity: item, vx: 8.5, vy: 2.0, vz: 0.0, spin: 3.0, restoreSolid: false }];
  let landed = false;
  for (let i = 0; i < 180; i++) {
    stepThrownEntities(thrown, 1 / 60, wallScene, () => { landed = true; });
    assert.ok(item.pos[0] < 2.76, `Thrown object must NOT penetrate wall (x=${item.pos[0].toFixed(2)})`);
    if (landed) break;
  }
  assert.equal(landed, true, 'Thrown object should land cleanly after bouncing off wall');
  assert.ok(Math.abs(item.pos[1] - 0.0) < 0.02, `Landed y=${item.pos[1]}`);
  return `Bounced off wall at x<2.75 and landed cleanly at (${item.pos[0].toFixed(2)}, ${item.pos[1].toFixed(2)})`;
});

await runTest('THROW-03: Servidor C++20 suporta release imediato no throw + atualização final de pouso sem ping-pong', async () => {
  await postAction({ type: 'reset_player' });
  const pRes = await postAction({ type: 'pickup_object', entity_id: 'radio_01' });
  assert.equal(pRes.ok, true);

  // Stage 1: Immediate release upon throw (clears carrier_actor_id immediately!)
  const relRes = await postAction({ type: 'drop_object', entity_id: 'radio_01', x: 0.2, y: 1.0, z: 3.0, rotation_y: 0.2 });
  assert.equal(relRes.ok, true);
  let wo = relRes.state.world_objects.find((o) => o.entity_id === 'radio_01');
  assert.equal(wo.carrier_actor_id, '', 'Carrier cleared immediately on throw release');

  // Stage 2: Final landing position update (even though carrier_actor_id is already empty!)
  const landRes = await postAction({ type: 'drop_object', entity_id: 'radio_01', x: 4.2, y: 0.0, z: 1.5, rotation_y: 1.1 });
  assert.equal(landRes.ok, true);
  wo = landRes.state.world_objects.find((o) => o.entity_id === 'radio_01');
  assert.equal(wo.carrier_actor_id, '', 'Carrier stays empty after landing');
  assert.ok(Math.abs(wo.pos[0] - 4.2) < 0.05 && Math.abs(wo.pos[2] - 1.5) < 0.05, 'Final landing coordinates persisted');

  // Restore radio cleanly to home table
  await postAction({ type: 'drop_object', entity_id: 'radio_01', x: -6.25, y: 0.78, z: 6.10, rotation_y: 0.0 });
  return 'Two-stage throw release + landing sync verified with zero hand return';
});

// ---------------------------------------------------------------------------
// PART 2: PARKOUR & HIGH-WALL CLIMBING MECHANICS
// ---------------------------------------------------------------------------
await runTest('PARKOUR-01: Vault fluido sobre muro fino de 1.05m (Parkour_Vault_Wall_1.05m) sem penetração', async () => {
  // Vault wall is centered at [11.8, 0, 11.2], size [0.45, 1.05, 3.6] -> X spans [11.575 .. 12.025]
  const player = makePlayer(10.95, 0.0, 11.2, Math.PI * 0.5); // Facing +X toward wall!
  const probe = probeWallAndLedge(player, fullScene, 1, 0);
  assert.ok(probe && probe.canVault, '1.05m thin wall must be detected as vaultable');

  const dt = 1 / 120;
  let peakY = 0, maxStep = 0, completed = false;
  for (let i = 0; i < 120; i++) {
    const px = player.x, py = player.y;
    const res = stepPlayerParkour(player, fullScene, {
      fIn: 1, rIn: 0, jumpPressed: i === 0, jumpHeld: i < 10, moveDirX: 1, moveDirZ: 0,
    }, dt);
    peakY = Math.max(peakY, player.y);
    maxStep = Math.max(maxStep, Math.hypot(player.x - px, player.y - py));
    if (res.event === 'PARKOUR_VAULT_COMPLETE') { completed = true; break; }
  }
  assert.equal(completed, true, 'Vault must complete smoothly');
  assert.ok(peakY >= 1.10, `Peak Y must clear 1.05m wall top (got ${peakY.toFixed(2)}m)`);
  assert.ok(player.x > 12.35, `Ana must land cleanly on far side of wall (x=${player.x.toFixed(2)})`);
  assert.ok(maxStep < 0.08, `Continuous motion with zero teleport (maxStep=${maxStep.toFixed(3)}m)`);
  return `Vaulted 1.05m wall: peakY=${peakY.toFixed(2)}m, landX=${player.x.toFixed(2)}m, maxStep=${(maxStep*100).toFixed(1)}cm`;
});

await runTest('PARKOUR-02: Mantle rápido em bloco médio de 1.20m sobe até o topo sem teletransporte', async () => {
  const blockScene = {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1, 0], size: [40, 1, 40], solid: true },
      { id: 2, name: 'Block_120', tag: 'parkour_wall', kind: 0, pos: [2.0, 0, 0], size: [2.0, 1.20, 2.0], solid: true },
    ],
  };
  const player = makePlayer(0.45, 0.0, 0.0, Math.PI * 0.5);
  const dt = 1 / 120;
  let completed = false;
  for (let i = 0; i < 120; i++) {
    const res = stepPlayerParkour(player, blockScene, {
      fIn: 1, rIn: 0, jumpPressed: i === 0, jumpHeld: i < 10, moveDirX: 1, moveDirZ: 0,
    }, dt);
    if (res.event === 'PARKOUR_CLIMB_COMPLETE') { completed = true; break; }
  }
  assert.equal(completed, true, 'Quick mantle must complete');
  assert.ok(Math.abs(player.y - 1.20) < 0.02, `Must stand on top of 1.20m block (y=${player.y.toFixed(2)})`);
  assert.equal(player.grounded, true);
  return `Quick mantle completed cleanly onto y=${player.y.toFixed(2)}m`;
});

await runTest('PARKOUR-03: Muro alto de 2.55m (Parkour_High_Wall_2.55m) — Corrida Vertical (Wall-Run) + Escalada até o topo!', async () => {
  // High wall at [14.6, 0, 15.6], size [2.10, 2.55, 3.4] -> X spans [13.55 .. 15.65]
  const player = makePlayer(13.0, 0.0, 15.6, Math.PI * 0.5);
  const dt = 1 / 120;
  let sawWallRun = false, sawClimbDone = false;
  for (let i = 0; i < 240; i++) {
    const res = stepPlayerParkour(player, fullScene, {
      fIn: 1, rIn: 0, jumpPressed: i === 0, jumpHeld: i < 60, moveDirX: 1, moveDirZ: 0,
    }, dt);
    if (player.parkour.state === 'wall_run' || res.event === 'PARKOUR_WALL_RUN_START') sawWallRun = true;
    if (res.event === 'PARKOUR_CLIMB_COMPLETE') { sawClimbDone = true; break; }
  }
  assert.equal(sawWallRun, true, 'Must trigger vertical Wall-Run to scale 2.55m high wall');
  assert.equal(sawClimbDone, true, 'Must complete 2-phase Climb-Up onto top');
  assert.ok(Math.abs(player.y - 2.55) < 0.02, `Expected top y=2.55m, got ${player.y.toFixed(2)}m`);
  assert.ok(player.x >= 13.55 && player.x <= 15.65, `Ana stands securely on top of wall (x=${player.x.toFixed(2)})`);
  return `Scaled 2.55m high wall via Wall-Run -> Climb-Up (end=${player.x.toFixed(2)}, ${player.y.toFixed(2)})`;
});

await runTest('PARKOUR-04: Muro super alto de 3.05m — Agarre de Borda (Ledge Hang) + Shimmy Lateral [D] + Subida [Espaço]', async () => {
  // Tower wall at [10.6, 0, 16.0], size [2.20, 3.05, 3.2] -> X spans [9.5 .. 11.7], Z spans [14.4 .. 17.6]
  const player = makePlayer(8.95, 0.0, 16.0, Math.PI * 0.5);
  const dt = 1 / 120;
  let sawHang = false;
  let zAtHang = 0;
  // Phase 1: Jump + Wall-Run releasing W so Ana hangs on the ledge!
  for (let i = 0; i < 160; i++) {
    stepPlayerParkour(player, fullScene, {
      fIn: i === 0 ? 1 : 0, rIn: 0, jumpPressed: i === 0, jumpHeld: false, moveDirX: 1, moveDirZ: 0,
    }, dt);
    if (player.parkour.state === 'ledge_hang') {
      sawHang = true;
      zAtHang = player.z;
      break;
    }
  }
  assert.equal(sawHang, true, 'Ana must grab and hang on 3.05m ledge');

  // Phase 2: Lateral shimmy right [D] for 0.45s along the edge
  for (let i = 0; i < 54; i++) {
    stepPlayerParkour(player, fullScene, { fIn: 0, rIn: 1, jumpPressed: false, jumpHeld: false }, dt);
  }
  const shimmyDisp = Math.abs(player.z - zAtHang);
  assert.ok(shimmyDisp > 0.35, `Lateral shimmy must move Ana along ledge (got ${shimmyDisp.toFixed(2)}m)`);

  // Phase 3: Press Space to climb up onto 3.05m tower top!
  let climbed = false;
  for (let i = 0; i < 140; i++) {
    const res = stepPlayerParkour(player, fullScene, { fIn: 0, rIn: 0, jumpPressed: i === 0, jumpHeld: false }, dt);
    if (res.event === 'PARKOUR_CLIMB_COMPLETE') { climbed = true; break; }
  }
  assert.equal(climbed, true, 'Must climb up onto 3.05m tower top from ledge hang');
  assert.ok(Math.abs(player.y - 3.05) < 0.02, `Expected tower top y=3.05m, got ${player.y.toFixed(2)}m`);
  return `3.05m Tower: Ledge Hang -> Shimmy ${shimmyDisp.toFixed(2)}m -> Climbed to y=${player.y.toFixed(2)}m`;
});

await runTest('PARKOUR-05: Soltar borda [C] desengata limpo + Wall-Jump em parede de 5.0m impulsiona para cima e para trás', async () => {
  const tallScene = {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1, 0], size: [40, 1, 40], solid: true },
      { id: 2, name: 'Climb_2m', tag: 'parkour_wall', kind: 0, pos: [2.0, 0, 0], size: [1.5, 2.0, 4.0], solid: true },
      { id: 3, name: 'Tall_Wall_5m', tag: 'parkour_wall', kind: 0, pos: [10.0, 0, 0], size: [1.0, 5.0, 6.0], solid: true },
    ],
  };
  // Part A: Grab 2.0m ledge mid-air then press [C] to drop
  const p1 = makePlayer(0.85, 0.75, 0, Math.PI * 0.5);
  p1.grounded = false; p1.vy = 1.0;
  stepPlayerParkour(p1, tallScene, { fIn: 1, rIn: 0, jumpPressed: false, moveDirX: 1, moveDirZ: 0 }, 1 / 120);
  assert.equal(p1.parkour.state, 'ledge_hang');
  const dropRes = stepPlayerParkour(p1, tallScene, { fIn: 0, rIn: 0, crouchPressed: true }, 1 / 120);
  assert.equal(dropRes.event, 'PARKOUR_LEDGE_DROP');
  assert.equal(p1.parkour.state, 'none');
  assert.ok(p1.parkour.dropCooldown > 0.2, 'Drop cooldown prevents immediate re-grab');

  // Part B: Airborne against 5.0m un-climbable wall -> Space triggers Wall-Jump away from wall (-X normal)
  const p2 = makePlayer(9.0, 1.2, 0, Math.PI * 0.5);
  p2.grounded = false; p2.vy = 0.5;
  const wjRes = stepPlayerParkour(p2, tallScene, { fIn: 1, rIn: 0, jumpPressed: true, moveDirX: 1, moveDirZ: 0 }, 1 / 120);
  assert.equal(wjRes.event, 'PARKOUR_WALL_JUMP', 'Tall 5.0m wall must trigger Wall-Jump');
  assert.ok(p2.vy >= 6.0 && p2.vx < -3.5, `Wall-Jump must push up & away (vx=${p2.vx.toFixed(2)}, vy=${p2.vy.toFixed(2)})`);
  return `Ledge drop clean (cd=${p1.parkour.dropCooldown.toFixed(2)}s) + Wall-Jump (vx=${p2.vx.toFixed(2)}, vy=${p2.vy.toFixed(2)})`;
});

await runTest('PARKOUR-06: Poses 19-bone de Parkour (wall_run, ledge_hang, climb_up, vault) retornam 19 quaternions unitários válidos', async () => {
  for (const st of ['wall_run', 'ledge_hang', 'climb_up', 'vault']) {
    const pk = createParkourState();
    pk.state = st;
    pk.timer = 0.25;
    pk.duration = 0.50;
    pk.hangTime = 0.6;
    pk.shimmyDir = 1;
    const sample = evaluateParkourAnimSample(pk, anaPack);
    assert.ok(sample && sample.quats && sample.quats.length === 19, `${st} must produce 19 bone quats`);
    for (let b = 0; b < 19; b++) {
      const q = sample.quats[b];
      const len = Math.hypot(q[0], q[1], q[2], q[3]);
      assert.ok(Number.isFinite(len) && Math.abs(len - 1.0) < 0.01, `${st} bone[${b}] non-unit quat len=${len}`);
    }
  }
  return 'All 4 parkour animation states produce valid 19-bone unit quaternions (0 NaN)';
});

await runTest('COLLIDE-01: Parkour REJEITA escalar sub-bloco embaixo de rampa inclinada (Track1_SubBase_2 -> Track1_Ramp_Up2)', async () => {
  const subBase = fullScene.entities.find((e) => e.name === 'Track1_SubBase_2');
  const rampUp2 = fullScene.entities.find((e) => e.name === 'Track1_Ramp_Up2');
  assert.ok(subBase && rampUp2, 'Track1_SubBase_2 and Track1_Ramp_Up2 must exist in Facility scene');

  // Exact player coordinates from User Report #0001 / #0002 (approaching SubBase_2 from North side toward +Z)
  const player = makePlayer(56.0, 0.0, -2.25, Math.PI); // facing +Z (dirX=0, dirZ=+1)
  const probe = probeWallAndLedge(player, fullScene, 0, 1);
  if (probe && probe.entity.name === 'Track1_SubBase_2') {
    assert.equal(probe.canClimbTop, false, 'Must NEVER allow climbing into the solid wedge of Track1_Ramp_Up2!');
  }
  assert.equal(
    hasClearSpaceAt(56.02, 0.90, -1.22, fullScene, subBase.id, 0.30, 1.62),
    false,
    'hasClearSpaceAt must reject coordinates inside Track1_Ramp_Up2 wedge'
  );
  // Attempting jump/mantle here must NOT enter parkour climb_up into the ramp!
  const res = stepPlayerParkour(player, fullScene, { fIn: 1, rIn: 0, jumpPressed: true, jumpHeld: true, moveDirX: 0, moveDirZ: 1 }, 1 / 120);
  assert.notEqual(res.event, 'PARKOUR_MANTLE_START', 'Must NOT mantle into ramp underside');
  assert.equal(player.parkour.state, 'none', 'Parkour must stay idle when blocked by overhead ramp');
  return 'Blocked Track1_SubBase_2 climb into Track1_Ramp_Up2 cleanly (ZERO ramp clipping)';
});

await runTest('COLLIDE-02: Cunha sólida de rampa (isInsideRampSolid) bloqueia entrada lateral mas permite subir pela superfície', async () => {
  const rampUp2 = fullScene.entities.find((e) => e.name === 'Track1_Ramp_Up2');
  assert.ok(rampUp2, 'Track1_Ramp_Up2 must exist');
  const surfMid = rampFootprintHeight(rampUp2, 56.0, -1.2, 0.28);
  assert.ok(surfMid > 1.7, `Expected Track1_Ramp_Up2 surface > 1.7m at x=56, got ${surfMid.toFixed(2)}m`);

  // Standing INSIDE the ramp wedge at y=0.90m (like screenshot #1!) MUST be detected as solid collision!
  assert.equal(
    isInsideRampSolid(rampUp2, 56.0, 0.90, -1.2, 0.34, 1.76, 0.34),
    true,
    'Lateral entry into ramp interior at y=0.90m (below surfY~2.0m) must be blocked as SOLID!'
  );
  // Standing ON TOP of the ramp surface (y=surfMid) MUST be walkable (NOT blocked)!
  assert.equal(
    isInsideRampSolid(rampUp2, 56.0, surfMid, -1.2, 0.34, 1.76, 0.34),
    false,
    'Walking on top of ramp surface must remain freely walkable'
  );
  // Stepping onto the low entry lip of the ramp (x=51.5 where surfY≈0.95m, y=0.90m) MUST be walkable!
  assert.equal(
    isInsideRampSolid(rampUp2, 51.5, 0.90, -1.2, 0.34, 1.76, 0.34),
    false,
    'Entering low lip of ramp must remain smoothly walkable'
  );
  return `Ramp solid wedge enforced (interior y=0.90m blocked vs surface y=${surfMid.toFixed(2)}m walkable)`;
});

await runTest('COLLIDE-03: Vault sobre corrimão elevado (Track1_Rail_S) solta no ar sob gravidade + collidesAt definido (zero crash)', async () => {
  // Verify collidesAt is properly defined in renderer.js (eliminates Uncaught ReferenceError crash!)
  const rendererSrc = fs.readFileSync('engine/viewer/renderer.js', 'utf8');
  assert.ok(/function\s+collidesAt\s*\(/.test(rendererSrc), 'renderer.js must define function collidesAt(...)');
  assert.ok(/try\s*\{\s*frameInner\(now\)/.test(rendererSrc), 'renderer.js frame loop must have crash guard');

  // Vaulting over Track1_Rail_S on the 2.40m bridge deck toward +Z (drop to y=0.0m) must set vaultAirDrop=true!
  const railS = fullScene.entities.find((e) => e.name === 'Track1_Rail_S');
  assert.ok(railS, 'Track1_Rail_S must exist');
  const p = makePlayer(60.6, 2.40, 1.22, Math.PI); // facing +Z toward Track1_Rail_S
  const probe = probeWallAndLedge(p, fullScene, 0, 1);
  assert.ok(probe && probe.entity.name === 'Track1_Rail_S', 'Must detect Track1_Rail_S');
  assert.equal(probe.canVault, true, 'Track1_Rail_S must be vaultable');
  assert.equal(probe.vaultAirDrop, true, 'Elevated bridge railing drop must enable vaultAirDrop');
  assert.ok(probe.vaultLanding[1] >= 2.35, `Vault must release at deck height (${probe.vaultLanding[1].toFixed(2)}m), not snap 2.4m down`);
  return `collidesAt + frame guard verified; elevated railing vault releases cleanly at y=${probe.vaultLanding[1].toFixed(2)}m (airDrop=true)`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\nResumo Parkour & Throw Fix Suite: ${passed} PASS | ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
