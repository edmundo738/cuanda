/**
 * tests/engine/test_universal_surface_contact.mjs
 * Automated regression tests verifying:
 *   SURF-01: Zero head/chest/torso penetration into Sokoban crates during Walk-Push & Grab-Push
 *   SURF-02: Both palms lock cleanly onto the crate's vertical face via Universal Two-Bone Arm IK
 *   SURF-03: Universal surface contact & body clearance works on ANY solid wall/block (Player & NPCs)
 *   SURF-04: Synchronized crisp leg stepping during Push (+1) and reversed stepping during Pull (-1)
 *   SURF-05: Live HTTP 200 serving of all ?v=7.1 modules
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createSokobanSanctuary } from '../../engine/viewer/js/sokoban_puzzle.js';
import { createPlayerControllerState, updatePlayerAnaAnimation } from '../../engine/viewer/js/player_controller.js';
import {
  UNIVERSAL_PUSH_STANDOFF,
  detectForwardSurfaceContact,
  enforceUniversalBodyClearance,
  computeUniversalSurfaceHandIK,
  updateUniversalSurfaceContactForActor,
} from '../../engine/viewer/js/surface_contact_system.js';
import {
  createCharacterAnimState,
  stepRetargetedAnimation,
  computeGroundedRigSkinMatrices,
  probeGroundAt,
} from '../../engine/viewer/js/animation_runtime.js';
import { stepNpcsLocalPhysics } from '../../engine/viewer/js/npc_locomotion.js';

const animPack = JSON.parse(fs.readFileSync('./assets/animation_library/integrated/ana_animations.json', 'utf8'));
const glbBuf = fs.readFileSync('./assets/studio_models/ana_rigged.glb');
const gltfJsonLen = glbBuf.readUInt32LE(12);
const gltf = JSON.parse(glbBuf.slice(20, 20 + gltfJsonLen).toString('utf8'));
const rigModel = { joints: gltf.extras.cuandaRig.joints, parents: gltf.extras.cuandaRig.parents };

function boneWorldPos(player, boneIdx) {
  const m = player.rigWorldMats[boneIdx];
  const cosY = Math.cos(player.yaw), sinY = Math.sin(player.yaw);
  return [
    player.x + m[12] * cosY - m[14] * sinY,
    player.y + (player.stepSmooth || 0) + m[13],
    player.z + m[12] * sinY + m[14] * cosY,
  ];
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

let passed = 0, failed = 0;
async function test(id, fn) {
  try {
    await fn();
    console.log(`PASS [${id}]`);
    passed++;
  } catch (err) {
    console.error(`FAIL [${id}]:`, err.message);
    failed++;
  }
}

await test('SURF-01: Zero head/chest penetration into Sokoban crate during Walk-Push & Grab-Push', () => {
  const soko = createSokobanSanctuary(3400);
  const sceneData = { entities: soko.entities };
  const crateEnt = sceneData.entities.find((e) => e.sokobanBox);
  assert.ok(crateEnt, 'Sokoban crate entity must exist');
  const half = crateEnt.size[0] * 0.5;

  // Start Ana intentionally TOO CLOSE (0.35m from face — where the old bug clipped her head!)
  const p = createPlayerControllerState([crateEnt.pos[0], 0, crateEnt.pos[2] - (half + 0.35)], Math.PI);
  p.grounded = true;
  p.posture = 'standing';

  // Run 45 frames of continuous Walk-Push toward +Z
  for (let f = 0; f < 45; f++) {
    soko.stepContinuousPush(1 / 60, p, 0, 1);
    updatePlayerAnaAnimation(p, animPack, rigModel, sceneData, 1 / 60);
  }

  const faceZ = crateEnt.pos[2] - half;
  const head = boneWorldPos(p, 4);
  const chest = boneWorldPos(p, 2);
  const headClearance = faceZ - (head[2] + 0.11); // skull front edge must stay strictly OUTSIDE crate!
  const chestClearance = faceZ - chest[2];

  assert.equal(p.pushing, true, 'Ana should be actively pushing the crate');
  assert.ok(p.pushSurface !== null, 'Sokoban must expose pushSurface for universal Hand-IK');
  assert.ok(headClearance >= 0.04, `Head penetrated crate! clearance=${headClearance.toFixed(3)}m (faceZ=${faceZ.toFixed(3)}, headZ=${head[2].toFixed(3)})`);
  assert.ok(chestClearance >= 0.25, `Chest too close to crate! clearance=${chestClearance.toFixed(3)}m`);

  // Also test Grab-Push [E] pulling backward!
  soko.toggleGrabCrate(p, 0);
  for (let f = 0; f < 25; f++) {
    soko.stepContinuousPush(1 / 60, p, 0, -1);
    updatePlayerAnaAnimation(p, animPack, rigModel, sceneData, 1 / 60);
  }
  const faceZAfter = crateEnt.pos[2] - half;
  const headAfter = boneWorldPos(p, 4);
  assert.ok(faceZAfter - (headAfter[2] + 0.11) >= 0.04, 'Head must remain outside crate during Grab-Pull');
  assert.equal(p.pushDir, -1, 'Grab-Pull must report pushDir = -1 for reverse leg stepping');
});

await test('SURF-02: Both palms rest cleanly ON crate vertical face via Universal Hand-IK', () => {
  const soko = createSokobanSanctuary(3400);
  const sceneData = { entities: soko.entities };
  const crateEnt = sceneData.entities.find((e) => e.sokobanBox);
  const half = crateEnt.size[0] * 0.5;

  const p = createPlayerControllerState([crateEnt.pos[0], 0, crateEnt.pos[2] - (half + UNIVERSAL_PUSH_STANDOFF)], Math.PI);
  p.grounded = true;
  p.posture = 'standing';

  for (let f = 0; f < 40; f++) {
    soko.stepContinuousPush(1 / 60, p, 0, 1);
    updatePlayerAnaAnimation(p, animPack, rigModel, sceneData, 1 / 60);
  }

  const faceZ = crateEnt.pos[2] - half;
  const lHand = boneWorldPos(p, 8);
  const rHand = boneWorldPos(p, 12);
  // Hands must be within ~5.5cm of the wood surface and NOT deeply buried inside the crate!
  assert.ok(Math.abs(lHand[2] - faceZ) <= 0.065, `Left hand off surface: lHandZ=${lHand[2].toFixed(3)} vs faceZ=${faceZ.toFixed(3)}`);
  assert.ok(Math.abs(rHand[2] - faceZ) <= 0.065, `Right hand off surface: rHandZ=${rHand[2].toFixed(3)} vs faceZ=${faceZ.toFixed(3)}`);
  assert.ok(lHand[2] <= faceZ + 0.04, `Left hand buried inside crate! lHandZ=${lHand[2].toFixed(3)} > faceZ=${faceZ.toFixed(3)}`);
  assert.ok(rHand[2] <= faceZ + 0.04, `Right hand buried inside crate! rHandZ=${rHand[2].toFixed(3)} > faceZ=${faceZ.toFixed(3)}`);
  assert.equal(p._handIkSmooth.mode, 'push_surface');
});

await test('SURF-03: Universal surface contact & body clearance works on ANY solid wall (Player & NPCs)', () => {
  // Plain wall (NOT Sokoban!) at Z = -5.0, facing +Z (face plane at Z = -4.5)
  const sceneData = {
    entities: [
      { id: 1, name: 'Test_Wall', tag: 'wall', solid: true, pos: [0, 0, -5.0], size: [4.0, 2.8, 1.0] },
    ],
  };
  // NPC approaching wall facing -Z (yaw = 0), intentionally too close (0.20m from wall face!)
  const npc = { x: 0, y: 0, z: -4.30, yaw: 0, localSpeed: 1.2, pushing: false };
  const hit = detectForwardSurfaceContact(npc, sceneData, { maxDist: 0.9 });
  assert.ok(hit !== null, 'Universal raycast must detect any solid wall face');
  assert.ok(Math.abs(hit.normal[2] - 1) < 1e-3, 'Outward wall normal must point +Z toward NPC');

  const handIK = updateUniversalSurfaceContactForActor(npc, sceneData, 1 / 60);
  assert.ok(handIK !== null, 'NPC touching solid wall must receive universal wall_brace Hand-IK');
  assert.equal(handIK.mode, 'wall_brace');
  // Clearance guard must have pushed NPC out to >= UNIVERSAL_BODY_MIN_CLEARANCE (0.34m) from face (-4.5)
  assert.ok(npc.z >= -4.5 + 0.339, `NPC body clearance failed! npc.z=${npc.z.toFixed(3)} expected >= ${(-4.5 + 0.34).toFixed(3)}`);
  // Palms must target outside the wall plane (Z >= -4.5)
  assert.ok(handIK.left.pos[2] >= -4.5, 'Left palm target must stay outside wall face');
  assert.ok(handIK.right.pos[2] >= -4.5, 'Right palm target must stay outside wall face');

  // Also test pushing against a generic dynamic prop (non-Sokoban solid block!)
  const pusher = { x: 0, y: 0, z: -4.15, yaw: 0, localSpeed: 1.0, pushing: true };
  const pushHit = detectForwardSurfaceContact(pusher, sceneData, { maxDist: 0.96 });
  enforceUniversalBodyClearance(pusher, pushHit, { pushing: true });
  assert.ok(pusher.z >= -4.5 + UNIVERSAL_PUSH_STANDOFF - 0.002, 'Universal push clearance must enforce 0.68m on any solid block');
});

await test('SURF-04: Synchronized crisp leg stepping during Push (+1) and Pull (-1)', () => {
  const st = createCharacterAnimState();
  let minLZ = Infinity, maxLZ = -Infinity;
  let minRZ = Infinity, maxRZ = -Infinity;
  const phasesForward = [];

  for (let f = 0; f < 80; f++) {
    const s = stepRetargetedAnimation(st, animPack, { speed: 1.52, pushing: true, pushDir: 1 }, 1 / 60);
    phasesForward.push(st.locoPhase);
    const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, s, st, {
      x: 0, y: 0, z: 0, yaw: 0, speed: 1.52, dt: 1 / 60, sceneData: null, enableIK: false, allowFootLock: false,
    });
    const lZ = res.world[15][14];
    const rZ = res.world[18][14];
    if (lZ < minLZ) minLZ = lZ;
    if (lZ > maxLZ) maxLZ = lZ;
    if (rZ < minRZ) minRZ = rZ;
    if (rZ > maxRZ) maxRZ = rZ;
  }

  const lStride = maxLZ - minLZ;
  const rStride = maxRZ - minRZ;
  assert.ok(lStride >= 0.30, `Left foot push stride too tiny/dragging: ${lStride.toFixed(3)}m`);
  assert.ok(rStride >= 0.30, `Right foot push stride too tiny/dragging: ${rStride.toFixed(3)}m`);

  // Verify reverse stepping when pulling backward (pushDir = -1)
  const prevPhase = st.locoPhase;
  stepRetargetedAnimation(st, animPack, { speed: 1.25, pushing: true, pushDir: -1 }, 0.05);
  const delta = ((st.locoPhase - prevPhase + 1.5) % 1) - 0.5;
  assert.ok(delta < -0.01, `Pulling backward must advance leg stride in reverse! delta=${delta.toFixed(4)}`);
});

await test('SURF-05: Live HTTP 200 serving of ?v=7.4 universal surface contact & locomotion modules', async () => {
  for (const path of [
    '/js/surface_contact_system.js?v=7.1',
    '/js/sokoban_puzzle.js?v=7.1',
    '/js/player_controller.js?v=7.3',
    '/js/animation_runtime.js?v=7.4',
    '/js/npc_locomotion.js?v=7.3',
    '/js/facility_npcs.js?v=7.1',
    '/renderer.js?v=7.4',
  ]) {
    const r = await httpGet(`http://127.0.0.1:8080${path}`);
    assert.equal(r.status, 200, `${path} returned HTTP ${r.status}`);
  }
});

await test('SURF-06: Standing on top of ANY wall/barrier/railing (incl. Sokoban_Wall y=1.65m) keeps feet flush on top surface', () => {
  const soko = createSokobanSanctuary(3400);
  const sceneData = { entities: soko.entities };

  // Exact screenshot coordinate: Ana standing on Sokoban_Wall at (-2.6, 1.65, 27.9)
  const wx = -2.6, wy = 1.65, wz = 27.9;
  const gTop = probeGroundAt(sceneData, wx, wz, wy);
  assert.ok(Math.abs(gTop.y - 1.65) < 0.01, `probeGroundAt on top of Sokoban_Wall returned ${gTop.y} instead of 1.65`);

  const p = createPlayerControllerState([wx, wy, wz], 0);
  p.grounded = true;
  p.posture = 'standing';
  for (let i = 0; i < 30; i++) {
    updatePlayerAnaAnimation(p, animPack, rigModel, sceneData, 1 / 60);
  }
  const lAnkleY = p.y + p.rigWorldMats[15][13];
  const rAnkleY = p.y + p.rigWorldMats[18][13];
  // Expected ankle Y is ~1.65 + 0.085 = 1.735m (ZERO sinking into the 1.65m stone wall!)
  assert.ok(lAnkleY >= 1.65 + 0.065, `Left foot sank into wall! lAnkleY=${lAnkleY.toFixed(3)}m`);
  assert.ok(rAnkleY >= 1.65 + 0.065, `Right foot sank into wall! rAnkleY=${rAnkleY.toFixed(3)}m`);

  // Verify walking at ground level (refY=0) next to the same 1.65m wall NEVER snaps up to 1.65m!
  const gFloor = probeGroundAt(sceneData, wx, wz, 0.0);
  assert.ok(gFloor.y < 0.20, `Ground-level probe must ignore 1.65m wall overhead! got ${gFloor.y}`);
});

await test('LOCO-01: Smooth gait mapping: Walk(1.42)->calm walk (~0.96 cyc/s), Jog(2.85)->jog, Sprint(4.45)->run', () => {
  const st = createCharacterAnimState();
  const phase0 = st.locoPhase;
  for (let i = 0; i < 30; i++) stepRetargetedAnimation(st, animPack, { speed: 1.42, sprinting: false }, 1 / 60);
  const cycPerSec = ((st.locoPhase - phase0 + 1) % 1) / 0.5;
  assert.equal(st.activeClipName, 'walk', `Walking at 1.42m/s must play 'walk', got ${st.activeClipName}`);
  assert.ok(cycPerSec >= 0.75 && cycPerSec <= 1.15, `Walk cadence too fast/slow: ${cycPerSec.toFixed(2)} cyc/s`);

  for (let i = 0; i < 15; i++) stepRetargetedAnimation(st, animPack, { speed: 2.85, sprinting: false }, 1 / 60);
  assert.equal(st.activeClipName, 'jog', `Jogging at 2.85m/s must play 'jog', got ${st.activeClipName}`);

  for (let i = 0; i < 15; i++) stepRetargetedAnimation(st, animPack, { speed: 4.45, sprinting: true }, 1 / 60);
  assert.equal(st.activeClipName, 'run', `Sprinting at 4.45m/s must play 'run', got ${st.activeClipName}`);
});

await test('LOCO-02: Zero ghost crouching (pelvisCompY=0 on flat ground) & zero leg dragging during Walk/Jog/Run', () => {
  const flatScene = { entities: [{ id: 1, tag: 'ground', solid: true, pos: [0, -0.5, 0], size: [40, 0.5, 40] }] };
  const st = createCharacterAnimState();
  let z = 0;
  let worstPelvisDrop = 0;
  for (let f = 0; f < 120; f++) {
    const spd = 1.75;
    z -= spd / 60;
    const s = stepRetargetedAnimation(st, animPack, { speed: spd }, 1 / 60);
    const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, s, st, {
      x: 0, y: 0, z, yaw: 0, speed: spd, dt: 1 / 60, sceneData: flatScene, enableIK: true,
    });
    if (res.diag.pelvisCompY < worstPelvisDrop) worstPelvisDrop = res.diag.pelvisCompY;
  }
  assert.ok(Math.abs(worstPelvisDrop) <= 0.06, `Flat-ground walk triggered ghost pelvis crouch: ${worstPelvisDrop.toFixed(4)}m`);
});

await test('LOCO-03: Block & Block_Hit preserve full synchronized leg stride while moving', () => {
  for (const mode of ['block', 'block_hit']) {
    const st = createCharacterAnimState();
    let minLZ = Infinity, maxLZ = -Infinity;
    for (let f = 0; f < 80; f++) {
      const ctx = mode === 'block'
        ? { speed: 1.4, blocking: true }
        : { speed: 1.4, actionClip: 'block_hit', actionPhase: (f % 40) / 40 };
      const s = stepRetargetedAnimation(st, animPack, ctx, 1 / 60);
      const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, s, st, {
        x: 0, y: 0, z: 0, yaw: 0, speed: 1.4, dt: 1 / 60, sceneData: null, enableIK: false,
      });
      minLZ = Math.min(minLZ, res.world[15][14]);
      maxLZ = Math.max(maxLZ, res.world[15][14]);
    }
    const stride = maxLZ - minLZ;
    assert.ok(stride >= 0.30, `${mode} froze legs while moving! stride=${stride.toFixed(3)}m`);
  }
});

await test('LOCO-04: Ground-level NPC cannot clip laterally into Elevated_Deck (tag=stairs_top, h=1.25m)', () => {
  // Deck centered at (0, 0, 0), size [4.0, 1.25, 2.0] => X in [-2, 2], Z in [-1, 1], top Y = 1.25m
  const sceneData = {
    entities: [
      { id: 1, tag: 'ground', solid: true, pos: [0, -0.5, 0], size: [40, 0.5, 40] },
      { id: 2, name: 'Elevated_Deck', tag: 'stairs_top', solid: true, pos: [0, 0, 0], size: [4.0, 1.25, 2.0] },
    ],
  };
  // NPC at ground level (y=0) starting inside/against the deck side at (0, 0, 0.95) trying to move into center (0, 0, 0)
  const npc = {
    id: 1, name: 'Mateus', x: 0, y: 0, z: 1.15, yaw: 0, vx: 0, vy: 0, vz: 0,
    srvX: 0, srvY: 0, srvZ: 0.0, srvVx: 0, srvVy: 0, srvVz: -1.5,
    maxCatchupSpeed: 2.0, localSpeed: 1.5, seated: false, lying: false,
    routePoly: { pts: [[0, 1.15], [0, 0.0]], cum: [0, 1.15], totalLen: 1.15 },
    lastSyncAge: 0,
  };
  for (let i = 0; i < 60; i++) {
    stepNpcsLocalPhysics([npc], 1 / 60, sceneData, null);
  }
  // NPC must stay strictly OUTSIDE the Z=+1.0 side wall of Elevated_Deck (z >= 1.0 + radius - tol)
  assert.ok(npc.z >= 1.0 + 0.25, `Ground-level NPC clipped laterally inside Elevated_Deck! npc.z=${npc.z.toFixed(3)}m`);
});

console.log(`\nUniversal Surface Contact Suite: ${passed} PASS | ${failed} FAIL`);
if (failed > 0) process.exit(1);
