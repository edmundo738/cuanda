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
  detectLedgeTwoStepRaycast,
  computeParkourHandIKTargets,
} from '../../engine/viewer/js/parkour_system.js';
import {
  createCharacterAnimState,
  computeGroundedRigSkinMatrices,
} from '../../engine/viewer/js/animation_runtime.js';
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
  // Verify the shared collision implementation is actually bound in the renderer.
  const rendererSrc = fs.readFileSync('engine/viewer/renderer.js', 'utf8');
  const physicsSrc = fs.readFileSync('engine/viewer/js/local_player_physics.js', 'utf8');
  assert.ok(/function\s+collidesAt\s*\(/.test(physicsSrc), 'shared physics must define collidesAt(...)');
  assert.ok(rendererSrc.includes('const {collidesAt, depenetrateHorizontal} = localPhysics'), 'renderer must bind shared collision implementation');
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

// Helper: load Ana's real 19-bone skeleton from ana_rigged.glb + ana_animations.json
function loadRealAnaRig() {
  const buf = fs.readFileSync('assets/studio_models/ana_rigged.glb');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const animPack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/ana_animations.json', 'utf8'));
  return { joints: gltf.extras.cuandaRig.joints, parents: gltf.extras.cuandaRig.parents, animPack };
}
const realRig = loadRealAnaRig();

function boneDist(worldMats, a, b) {
  const ma = worldMats[a], mb = worldMats[b];
  return Math.hypot(ma[12] - mb[12], ma[13] - mb[13], ma[14] - mb[14]);
}

await runTest('HANDIK-01: Two-Step Raycast Ledge Detection encontra parede, normal, face de cima e mãos pela largura dos ombros', async () => {
  // Place Ana facing Climb_Wall_140cm (center x=6.4, z=0.6, size=[3.2, 1.4, 0.9] -> front +Z face at z=1.05, topY=1.40)
  const p = makePlayer(6.4, 0.0, 1.55, 0.0); // yaw=0 faces -Z toward Climb_Wall_140cm
  const det = detectLedgeTwoStepRaycast(p, fullScene, 1.05, 0.12);
  assert.ok(det, 'Two-Step Raycast must detect Climb_Wall_140cm without manual tags');
  assert.equal(det.entity.name, 'Climb_Wall_140cm');
  assert.ok(Math.abs(det.wallNormal[2] - 1.0) < 0.01, `Wall normal must face +Z (got ${det.wallNormal})`);
  assert.ok(Math.abs(det.topY - 1.40) < 0.02, `Downward top ray must find top face at y=1.40m (got ${det.topY})`);
  assert.ok(Math.abs(det.topNormal[1] - 1.0) < 0.01, 'Top surface normal must point +Y');
  const handSpan = Math.hypot(det.rightHandPos[0] - det.leftHandPos[0], det.rightHandPos[2] - det.leftHandPos[2]);
  assert.ok(handSpan >= 0.30 && handSpan <= 0.44, `Left/Right hand spacing must match Ana shoulder width (~0.36m, got ${handSpan.toFixed(3)}m)`);
  assert.ok(det.leftHandPos[2] < 1.05 && det.rightHandPos[2] < 1.05, 'Hand targets must sit inward onto top face past edge z=1.05');
  return `Detected ${det.entity.name} topY=${det.topY.toFixed(2)}m, wallN=[${det.wallNormal}], span=${handSpan.toFixed(2)}m`;
});

await runTest('HANDIK-02: Two-Bone Arm IK crava ambas as mãos na borda (ledge_hang) e na face superior (climb_up) preservando tamanho dos ossos', async () => {
  const { joints, parents, animPack } = realRig;
  const restLUpper = Math.hypot(joints[7][0]-joints[6][0], joints[7][1]-joints[6][1], joints[7][2]-joints[6][2]);
  const restLFore  = Math.hypot(joints[8][0]-joints[7][0], joints[8][1]-joints[7][1], joints[8][2]-joints[7][2]);
  const restRUpper = Math.hypot(joints[11][0]-joints[10][0], joints[11][1]-joints[10][1], joints[11][2]-joints[10][2]);
  const restRFore  = Math.hypot(joints[12][0]-joints[11][0], joints[12][1]-joints[11][1], joints[12][2]-joints[11][2]);

  // Simulate Ledge Hang on High Wall (ledgeY=2.55, feet at y=2.55 - 1.28 = 1.27m — Ana's calibrated reach!)
  const highWall = fullScene.entities.find((e) => e.name === 'Parkour_High_Wall_2.55m');
  assert.ok(highWall, 'Parkour_High_Wall_2.55m must exist');
  const wb = [
    highWall.pos[0] - highWall.size[0]*0.5, highWall.pos[1], highWall.pos[2] - highWall.size[2]*0.5,
    highWall.pos[0] + highWall.size[0]*0.5, highWall.pos[1] + highWall.size[1], highWall.pos[2] + highWall.size[2]*0.5,
  ];
  const p = makePlayer(wb[0] - 0.30, wb[4] - 1.28, highWall.pos[2], Math.PI * 0.5); // Facing +X toward west face of wall
  p.grounded = false;
  p.parkour.state = 'ledge_hang';
  p.parkour.wallBox = wb;
  p.parkour.wallName = highWall.name;
  p.parkour.normalX = -1; p.parkour.normalZ = 0;
  p.parkour.ledgeY = wb[4];

  const handTargets = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.ok(handTargets && handTargets.mode === 'ledge_hang');
  const sample = evaluateParkourAnimSample(p.parkour, animPack);
  const animState = createCharacterAnimState();
  const res = computeGroundedRigSkinMatrices(joints, parents, sample, animState, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, dt: 1/60, airborne: true, enableIK: false, handIK: handTargets,
  });

  assert.equal(res.diag.handIkActive, true, 'Hand IK must be active during ledge_hang');
  assert.ok(Math.abs(res.diag.lHandWorld[1] - wb[4]) < 0.14, `Left hand must reach ledge height (y=${res.diag.lHandWorld[1].toFixed(2)} vs ledge=${wb[4]})`);
  assert.ok(Math.abs(res.diag.rHandWorld[1] - wb[4]) < 0.14, `Right hand must reach ledge height (y=${res.diag.rHandWorld[1].toFixed(2)} vs ledge=${wb[4]})`);

  // Verify ZERO arm bone stretching!
  assert.ok(Math.abs(boneDist(res.world, 6, 7) - restLUpper) < 0.005, 'Left upper arm length must stay exact');
  assert.ok(Math.abs(boneDist(res.world, 7, 8) - restLFore) < 0.005, 'Left forearm length must stay exact');
  assert.ok(Math.abs(boneDist(res.world, 10, 11) - restRUpper) < 0.005, 'Right upper arm length must stay exact');
  assert.ok(Math.abs(boneDist(res.world, 11, 12) - restRFore) < 0.005, 'Right forearm length must stay exact');

  // Now check Climb-Up Phase 2 (u=0.65): hands advance firmly onto the TOP FACE (inward >= 0.24m)!
  p.parkour.state = 'climb_up';
  p.parkour.duration = 0.56;
  p.parkour.timer = 0.36; // u ~ 0.64
  const climbTargets = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.ok(climbTargets && climbTargets.mode === 'climb_up');
  assert.ok(climbTargets.inwardDepth >= 0.22, `Climb-up Phase 2 must place hands flat ON TOP FACE (inward=${climbTargets.inwardDepth.toFixed(2)}m)`);
  assert.ok(climbTargets.left.pos[0] > wb[0] + 0.18 && climbTargets.right.pos[0] > wb[0] + 0.18, 'Hands must plant on top face past edge');

  return `Ledge-Hang hands y=[${res.diag.lHandWorld[1].toFixed(2)}, ${res.diag.rHandWorld[1].toFixed(2)}] on ${wb[4]}m ledge + Climb-Up top-face inward=${climbTargets.inwardDepth.toFixed(2)}m (0mm bone stretch)`;
});

await runTest('HANDIK-03: Vault apoia mãos na face superior do obstáculo com transição suave de IK Weight (0 -> 1 -> 0)', async () => {
  const vaultWall = fullScene.entities.find((e) => e.name === 'Parkour_Vault_Wall_1.05m');
  assert.ok(vaultWall, 'Parkour_Vault_Wall_1.05m must exist');
  const wb = [
    vaultWall.pos[0] - vaultWall.size[0]*0.5, vaultWall.pos[1], vaultWall.pos[2] - vaultWall.size[2]*0.5,
    vaultWall.pos[0] + vaultWall.size[0]*0.5, vaultWall.pos[1] + vaultWall.size[1], vaultWall.pos[2] + vaultWall.size[2]*0.5,
  ];
  const p = makePlayer(vaultWall.pos[0], wb[4] - 0.55, vaultWall.pos[2], Math.PI * 0.5);
  p.parkour.state = 'vault';
  p.parkour.wallBox = wb;
  p.parkour.wallName = vaultWall.name;
  p.parkour.normalX = -1; p.parkour.normalZ = 0;
  p.parkour.ledgeY = wb[4];
  p.parkour.duration = 0.56;
  p.parkour.midPos = [vaultWall.pos[0], wb[4] + 0.08, vaultWall.pos[2]];

  // Start (u=0.05): fading in
  p.parkour.timer = 0.028;
  const tStart = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.ok(tStart && tStart.left.weight > 0.1 && tStart.left.weight < 0.85, 'Vault entry should blend IK weight smoothly');

  // Mid-vault (u=0.40): full hand plant on TOP FACE!
  p.parkour.timer = 0.224;
  const tMid = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.ok(tMid && tMid.left.weight >= 0.99 && tMid.right.weight >= 0.99, 'Mid-vault must have full IK weight = 1.0');
  assert.ok(Math.abs(tMid.left.pos[1] - (wb[4] + 0.025)) < 0.02, 'Vault hands must rest flush on top surface');

  // Exit (u=0.96): released smoothly back to 0!
  p.parkour.timer = 0.54;
  const tEnd = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.equal(tEnd, null, 'Vault exit must smoothly release Hand-IK back to 0');
  return `Vault IK weight ramp verified: entry=${tStart.left.weight.toFixed(2)} -> mid=${tMid.left.weight.toFixed(2)} (topY=${tMid.left.pos[1].toFixed(2)}m) -> exit=0.00`;
});

await runTest('HANDIK-04: Salto no ar perto de borda aciona alcance antecipatório (airborne_reach) para a quina do objeto', async () => {
  // Ana jumps in mid-air near Climb_Wall_140cm (topY=1.40m, front +Z face at z=1.05m)
  const p = makePlayer(6.4, 0.35, 1.50, 0.0); // airborne y=0.35, dist=0.45m from wall
  p.grounded = false;
  p.parkour.state = 'none';

  const reach = computeParkourHandIKTargets(p, p.parkour, fullScene);
  assert.ok(reach && reach.mode === 'airborne_reach', 'Jumping near climbable edge must trigger airborne_reach Hand-IK');
  assert.ok(reach.left.weight > 0.40 && reach.right.weight > 0.40, `Reach IK weight should ramp up smoothly near edge (got ${reach.left.weight.toFixed(2)})`);
  assert.ok(Math.abs(reach.ledgeY - 1.40) < 0.02, 'Reach target must lock onto object upper edge y=1.40m');

  // Verify far away from any obstacle returns null (IK weight = 0)
  const pFar = makePlayer(0.0, 0.50, 8.8, 0.0);
  pFar.grounded = false;
  assert.equal(computeParkourHandIKTargets(pFar, pFar.parkour, fullScene), null, 'Open-air jump far from walls must NOT trigger Hand-IK');
  return `Mid-air reach locked onto ${reach.wallName} (ledgeY=${reach.ledgeY.toFixed(2)}m, weight=${reach.left.weight.toFixed(2)})`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\nResumo Parkour & Throw Fix Suite: ${passed} PASS | ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
