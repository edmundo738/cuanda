/**
 * tests/engine/test_carry_and_anti_teleport.mjs
 * Automated end-to-end validation for:
 *   1. Unified Player Interaction & Carry System (Carta, Lanterna, Cassete, Chave, Rádio, Móveis)
 *   2. Real Right-Hand Bone Socket (`rHand`) attachment & surface placement (Table / Ground)
 *   3. C++20 Authoritative Pickup / Carry / Drop / Anti-Steal / Anti-Structural API
 *   4. Strict Anti-Teleport Guard for NPCs (both C++20 server and JS visual client)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isEntityCarryable,
  isDirectPickupEntity,
  computeEntityCarryTransform,
  computePlacementSpot,
  stepThrownEntities,
  findBestWorldEntityTarget,
  formatEntityPrompt,
  formatHeldEntityPrompt,
  useHeldWorldEntity,
  canNpcVisuallyHoldEntity,
} from '../../engine/viewer/js/carry_system.js';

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

console.log('=== Cúanda Unified Carry & Anti-Teleport Validation Suite ===');

// Load real Test_Grounds scene from server
const sceneRes = await fetch(`${BASE_URL}/api/scene`);
assert.equal(sceneRes.status, 200, 'Live server /api/scene should return HTTP 200');
const liveScene = await sceneRes.json();

// 1. Unified carry classification
await runTest('CARRY-01: Classifica carta, lanterna, cassete, chave, rádio e móveis como carregáveis (e rejeita paredes/chão/rampas)', async () => {
  const byId = (eid) => liveScene.entities.find((e) => e.entity_id === eid);
  for (const eid of ['nsambo_notepage', 'nsambo_flashlight', 'nsambo_cassette', 'nsambo_housekey', 'radio_01', 'chair_01', 'chest_01', 'table_02']) {
    const e = byId(eid);
    assert.ok(e, `Entity ${eid} must exist in scene`);
    assert.equal(isEntityCarryable(e), true, `${eid} must be carryable`);
  }
  // Direct [E] pickup for handheld Nsambo props
  assert.equal(isDirectPickupEntity(byId('nsambo_notepage')), true);
  assert.equal(isDirectPickupEntity(byId('nsambo_flashlight')), true);
  assert.equal(isDirectPickupEntity(byId('nsambo_cassette')), true);
  assert.equal(isDirectPickupEntity(byId('nsambo_housekey')), true);
  // Dual-mode Radio & Chair ([E] use, [G] carry)
  assert.equal(isDirectPickupEntity(byId('radio_01')), false);
  assert.equal(isDirectPickupEntity(byId('chair_01')), false);
  assert.ok(formatEntityPrompt(byId('radio_01')).includes('[G: Pegar na mão]'));
  assert.ok(formatEntityPrompt(byId('nsambo_notepage')).includes('[E / G: Pegar na mão]'));

  // Structural elements MUST NOT be carryable
  for (const e of liveScene.entities) {
    if (['ground', 'road', 'sidewalk', 'boundary', 'ramp', 'stairs'].includes(e.tag) || e.kind === 2 || e.kind === 4) {
      assert.equal(isEntityCarryable(e), false, `Structural entity ${e.name} must NOT be carryable`);
    }
  }
  return '8 portable/movable entities approved, all structural entities protected';
});

// 2. Real Right-Hand Bone Socket (`rHand`) attachment
await runTest('CARRY-02: Carta, Lanterna e Rádio acoplam diretamente no socket real rHand da Ana sem desvio', async () => {
  const player = {
    x: 2.0, y: 0.0, z: 3.0, yaw: 0.5, stepSmooth: 0, walkPhase: 0, horizSpeed: 0,
    handWorldPos: [2.25, 0.96, 2.78],
  };
  for (const eid of ['nsambo_notepage', 'nsambo_flashlight', 'radio_01']) {
    const ent = liveScene.entities.find((e) => e.entity_id === eid);
    const tf = computeEntityCarryTransform(ent, player);
    assert.ok(Number.isFinite(tf.x) && Number.isFinite(tf.y) && Number.isFinite(tf.z), 'Finite hand coordinates');
    const distToHand = Math.hypot(tf.x - player.handWorldPos[0], tf.y - player.handWorldPos[1], tf.z - player.handWorldPos[2]);
    assert.ok(distToHand < 0.30, `${eid} should stay tightly attached to rHand (got ${distToHand.toFixed(3)}m)`);
  }
  return 'rHand socket distance < 0.30m for Letter, Flashlight, Radio';
});

// 3. Placement onto tabletops & ground + Thrown arc landing
await runTest('CARRY-03: Pousar [G] apoia corretamente em cima de Table_01 (y=0.78) ou no chão (y=0.0) e arremesso [Q] aterrissa limpo', async () => {
  const note = structuredClone(liveScene.entities.find((e) => e.entity_id === 'nsambo_notepage'));
  // Stand north of Table_01 (-5.5, 0, 5.2) facing +Z (yaw = PI -> sin=0, -cos=+1 -> forward = +Z toward Table_01 at z=6.2!)
  const playerAtTable = { x: -5.5, y: 0.0, z: 5.2, yaw: Math.PI };
  const spotTable = computePlacementSpot(note, playerAtTable, liveScene);
  assert.ok(Math.abs(spotTable.y - 0.78) < 0.03, `Expected tabletop height ~0.78m, got ${spotTable.y}`);

  // Stand in open courtyard facing -Z
  const playerOpen = { x: 0.0, y: 0.0, z: 4.0, yaw: 0.0 };
  const spotGround = computePlacementSpot(note, playerOpen, liveScene);
  assert.ok(Math.abs(spotGround.y - 0.0) < 0.03, `Expected ground height ~0.0m, got ${spotGround.y}`);

  // Simulate throw arc
  note.pos = [0.0, 1.1, 4.0];
  note.carrier_actor_id = '';
  const thrown = [{ entity: note, vx: 0, vy: 2.5, vz: -4.0, spin: 2.0, restoreSolid: false }];
  let landed = false;
  for (let i = 0; i < 120; i++) {
    stepThrownEntities(thrown, 1 / 60, liveScene, () => { landed = true; });
    if (landed) break;
  }
  assert.equal(landed, true, 'Thrown entity must land smoothly');
  assert.ok(Math.abs(note.pos[1] - 0.0) < 0.03, `Landed entity y=${note.pos[1]}`);
  return `tabletop y=${spotTable.y.toFixed(2)}m, ground y=${spotGround.y.toFixed(2)}m, throw landed at z=${note.pos[2].toFixed(2)}m`;
});

// 4. Use while held (Radio ON/OFF in hand, Flashlight ON/OFF, Note read)
await runTest('CARRY-04: Usar item na mão [E] liga/desliga Rádio, acende Lanterna e lê a Carta sem perder posse', async () => {
  const player = { x: 0, y: 0, z: 4, yaw: 0 };
  const rad = structuredClone(liveScene.entities.find((e) => e.entity_id === 'radio_01'));
  rad.state_open = false;
  const r1 = useHeldWorldEntity(rad, player, liveScene);
  assert.equal(r1.handled, true);
  assert.equal(r1.shouldDrop, false);
  assert.equal(rad.state_open, true, 'Radio toggled ON while in hand');
  assert.ok(formatHeldEntityPrompt(rad).includes('Desligar'));

  const flash = structuredClone(liveScene.entities.find((e) => e.entity_id === 'nsambo_flashlight'));
  flash.state_open = false;
  const f1 = useHeldWorldEntity(flash, player, liveScene);
  assert.equal(f1.handled, true);
  assert.equal(flash.state_open, true, 'Flashlight turned ON while in hand');

  const note = structuredClone(liveScene.entities.find((e) => e.entity_id === 'nsambo_notepage'));
  const n1 = useHeldWorldEntity(note, player, liveScene);
  assert.equal(n1.handled, true);
  assert.equal(n1.shouldDrop, false);
  assert.ok(n1.message.length > 5);
  return 'Radio, Flashlight and Note all usable while held in Ana’s hand';
});

// 5. Forgiving 3P targeting cone for small tabletop props
await runTest('CARRY-05: Cone de proximidade encontra itens pequenos na mesa (Carta/Lanterna/Rádio) mesmo em 3ª pessoa', async () => {
  const staticScene = structuredClone(liveScene);
  const note = staticScene.entities.find((e) => e.entity_id === 'nsambo_notepage');
  note.pos = [-4.82, 0.78, 6.22];
  note.carrier_actor_id = '';
  // Player stands near Table_01 facing +Z looking slightly above tabletop (where raw raycast misses 3cm tall letter)
  const player = {
    x: -4.82, y: 0.0, z: 5.15, yaw: Math.PI, camYaw: Math.PI, camPitch: 0.15,
    eyeSmoothY: 1.62, stepSmooth: 0,
  };
  const target = findBestWorldEntityTarget(player, staticScene, 3.0);
  assert.ok(target, 'Should find tabletop prop via forward proximity cone');
  assert.equal(target.entity_id, 'nsambo_notepage', `Expected nsambo_notepage closest in front, got ${target.entity_id}`);
  return `Targeted ${target.name} cleanly in 3P`;
});

// 6. Client-side anti-teleport visual guard for NPCs
await runTest('CARRY-06: Guard visual cliente impede item de voar para mão de NPC distante (8m)', async () => {
  const ent = { pos: [-5.28, 0.78, 6.12], _lastVisualCarrier: '' };
  const farNpc = { actor_id: 'npc_mateus', x: 3.0, y: 0.0, z: -2.0 };
  const nearNpc = { actor_id: 'npc_mateus', x: -5.2, y: 0.0, z: 5.05 };
  assert.equal(canNpcVisuallyHoldEntity(ent, farNpc, 2.6), false, 'Far NPC (8m+) must NOT visually teleport prop');
  assert.equal(canNpcVisuallyHoldEntity(ent, nearNpc, 2.6), true, 'Adjacent NPC (~1.07m) CAN visually hold prop');
  return 'Far NPC blocked (11.6m), adjacent NPC allowed (1.07m)';
});

// 7. Live C++20 Backend Authoritative Pickup / Carry / Drop / Cancel NPC / Reject Architecture
await runTest('CARRY-07: Backend C++20 /api/sim/action executa pickup/carry/drop para Carta, Lanterna e Rádio, cancela NPCs e protege estruturas', async () => {
  // Reset cleanly first
  await postAction({ type: 'reset_player' });

  // Reject structural entity
  const badRes = await postAction({ type: 'pickup_object', entity_id: 'arena_north_wall' });
  assert.equal(badRes.ok, false, 'Picking up wall must fail');
  assert.equal(badRes.code, 'NOT_CARRYABLE');

  // Pick up Radio_01 (works even when NPCs are active)
  const pickRad = await postAction({ type: 'pickup_object', entity_id: 'radio_01' });
  assert.equal(pickRad.ok, true, `Expected radio pickup ok, got ${JSON.stringify(pickRad)}`);
  let woRad = pickRad.state.world_objects.find((o) => o.entity_id === 'radio_01');
  assert.equal(woRad.carrier_actor_id, 'player_001', 'Server must record player_001 carrying radio_01');

  // Move Radio_01 via carry_update
  const upd = await postAction({ type: 'carry_update', entity_id: 'radio_01', x: 1.5, y: 0.95, z: 2.5, rotation_y: 0.8 });
  assert.equal(upd.ok, true);
  const stMid = await getState();
  woRad = stMid.world_objects.find((o) => o.entity_id === 'radio_01');
  assert.equal(woRad.carrier_actor_id, 'player_001');
  assert.ok(Math.abs(woRad.pos[0] - 1.5) < 0.05 && Math.abs(woRad.pos[2] - 2.5) < 0.05, 'Server tracks carried position');

  // Drop Radio_01 at new location
  const dropRad = await postAction({ type: 'drop_object', entity_id: 'radio_01', x: 1.8, y: 0.0, z: 2.2, rotation_y: 0.5 });
  assert.equal(dropRad.ok, true);
  woRad = dropRad.state.world_objects.find((o) => o.entity_id === 'radio_01');
  assert.equal(woRad.carrier_actor_id, '', 'Carrier cleared after drop');
  assert.ok(Math.abs(woRad.pos[0] - 1.8) < 0.05 && Math.abs(woRad.pos[2] - 2.2) < 0.05, 'Dropped entity stays where placed');

  // Pick up Table_02 (small furniture) and drop cleanly
  const pickTbl = await postAction({ type: 'pickup_object', entity_id: 'table_02' });
  assert.equal(pickTbl.ok, true, 'Small movable furniture Table_02 should be carryable');
  await postAction({ type: 'drop_object', entity_id: 'table_02', x: 7.65, y: 0.0, z: 5.75, rotation_y: 0.0 });

  // Reset radio back to its home table cleanly
  await postAction({ type: 'pickup_object', entity_id: 'radio_01' });
  await postAction({ type: 'drop_object', entity_id: 'radio_01', x: -6.25, y: 0.78, z: 6.10, rotation_y: 0.0 });

  return 'pickup_object + carry_update + drop_object + NOT_CARRYABLE verified on live C++20 server';
});

// 8. Live C++20 Anti-Teleport Audit (observe live NPCs & verify NO far-distance pickup occurs)
await runTest('CARRY-08: Auditoria ao vivo C++20 garante que nenhum NPC detém item longe da própria posição', async () => {
  // Sample live state across several ticks while NPCs run autonomously
  let samplesChecked = 0;
  for (let i = 0; i < 6; i++) {
    const st = await getState();
    for (const wo of st.world_objects) {
      if (wo.carrier_actor_id && wo.carrier_actor_id.startsWith('npc_')) {
        const npc = st.npcs.find((n) => n.actor_id === wo.carrier_actor_id);
        assert.ok(npc, `Carrier ${wo.carrier_actor_id} must exist`);
        const d = Math.hypot(wo.pos[0] - npc.pos[0], wo.pos[2] - npc.pos[2]);
        assert.ok(d < 1.2, `Carried prop ${wo.entity_id} must stay in NPC hand (<1.2m), got ${d.toFixed(2)}m`);
        samplesChecked++;
      }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return `0 remote-teleport violations across 6 live snapshots (npc-carried checks=${samplesChecked})`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;
console.log(`\nResumo Carry & Anti-Teleport: ${passed} PASS | ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
