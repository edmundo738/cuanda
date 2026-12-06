/**
 * Automated Verification Suite — Primeiro Nível do Sonho: "Beco Noir — VIVA!" (?v=7.5)
 * Validates:
 *   NOIR-01: Complete standalone level architecture (zinc sheet blockage, 2 dumpsters,
 *            low roof, open window, 8-door corridor, fire escape, courtyard, labyrinth, "VIVA!" letter)
 *   NOIR-02: Corrugated zinc sheets physically block 100% of direct passage down the opening alley
 *   NOIR-03: Continuous physical push/pull of Dumpster #1 (with Hand-IK pushSurface) to reach the 2.10m low roof
 *   NOIR-04: Unobstructed Open Window + 8-door hallway + 10-step fire escape descent to courtyard
 *   NOIR-05: Continuous physical push/pull of Dumpster #2 in courtyard to vault the 2.12m courtyard wall
 *   NOIR-06: Claustrophobic industrial alley labyrinth leads cleanly to the "VIVA!" letter
 *   NOIR-07: "VIVA!" letter interaction triggers Ana kneeling pose ('kneel') + smooth cinematic crane-up camera
 *   NOIR-08: Blade Runner 2049 Noir shader uniforms (u_noir_mode + 8 dynamic streetlights) & rising steam animation
 *   NOIR-09: Standalone UI/renderer separation + Live HTTP 200 verification
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NOIR_SPAWN,
  NOIR_OBJECTIVES,
  createNoirDreamLevel,
} from '../../engine/viewer/js/noir_dream_level.js';
import {
  createCharacterAnimState,
  stepRetargetedAnimation,
} from '../../engine/viewer/js/animation_runtime.js';
import {
  createPlayerControllerState,
} from '../../engine/viewer/js/player_controller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

console.log('\n╔══════════════════════════════════════════════════════════════════╗');
console.log('║  NOIR DREAM LEVEL #1 ("Beco Noir — VIVA!") VERIFICATION SUITE    ║');
console.log('╚══════════════════════════════════════════════════════════════════╝\n');

const animPack = JSON.parse(fs.readFileSync(path.join(REPO, 'assets/animation_library/integrated/ana_animations.json'), 'utf8'));

let finaleStarted = false;
let finaleCompleted = false;
const objectiveLog = [];

const level = createNoirDreamLevel(6000, {
  onObjectiveChange: (obj) => objectiveLog.push(obj.id),
  onFinaleStart: () => { finaleStarted = true; },
  onFinaleComplete: () => { finaleCompleted = true; },
});

await test('NOIR-01: Complete Noir Dream standalone architecture & props exist', () => {
  assert.ok(level.entities.length >= 100, `Expected >=100 Noir entities, got ${level.entities.length}`);
  assert.equal(level.dumpsters.length, 2, 'Exactly 2 pushable dumpsters (#1 alley, #2 courtyard)');
  assert.ok(level.steamVents.length >= 6, `Expected >=6 steam vents, got ${level.steamVents.length}`);
  assert.ok(level.pointLights.length >= 8, `Expected >=8 streetlight/window point lights, got ${level.pointLights.length}`);
  assert.ok(level.letterEnt && level.letterEnt.noirLetter, 'VIVA! letter entity present');
  assert.ok(level.doors.length >= 8, `Hallway must have >=8 doors, got ${level.doors.length}`);

  const zincSheets = level.entities.filter((e) => e.name.startsWith('Noir_ZincSheet_'));
  assert.ok(zincSheets.length >= 2, `Opening alley must be blocked by corrugated zinc sheets, got ${zincSheets.length}`);

  const arches = level.entities.filter((e) => e.name.includes('Arch'));
  assert.ok(arches.length >= 4, `Level must include moody stone arch passages, got ${arches.length}`);

  // Guard: never define invalid 2-element targetPos on any entity
  for (const e of level.entities) {
    assert.equal(e.targetPos, undefined, `Entity ${e.name} must not define targetPos`);
    assert.equal(e.pos.length, 3, `Entity ${e.name} pos must have 3 elements`);
    assert.equal(e.size.length, 3, `Entity ${e.name} size must have 3 elements`);
  }
});

await test('NOIR-02: Corrugated zinc sheets block 100% of direct passage down the opening alley', () => {
  const sheets = level.entities.filter((e) => e.name.startsWith('Noir_ZincSheet_') && e.solid);
  // Alley floor spans X in [-3.1, +3.1]; verify zero gap across [-3.0, +3.0] near Z=2.8
  for (const xSample of [-3.0, -2.4, -1.2, 0.0, 1.2, 2.4, 3.0]) {
    const blocked = sheets.some((c) => {
      const hx = c.size[0] * 0.5;
      return xSample >= c.pos[0] - hx && xSample <= c.pos[0] + hx && c.size[1] >= 3.0;
    });
    assert.ok(blocked, `Alley must be blocked at x=${xSample}`);
  }
});

await test('NOIR-03: Continuous Dumpster #1 push with Hand-IK reaches the 2.10m Low Roof wall', () => {
  const player = createPlayerControllerState();
  level.resetLevel(player);
  const d1 = level.dumpsters[0];
  const startX = d1.ent.pos[0];

  // Position Ana immediately West of Dumpster #1 pushing East (+X) toward the Low Roof wall (X=+3.2)
  player.x = startX - d1.ent.size[0] * 0.5 - 0.56;
  player.y = 0;
  player.z = d1.ent.pos[2];

  let handIkSeen = false;
  let maxDeltaPerFrame = 0;
  let prevX = d1.ent.pos[0];
  for (let i = 0; i < 240; i++) {
    const res = level.stepNoirDream(1 / 60, player, 1.0, 0.0, { interactPressed: false, jumpPressed: false });
    if (res.handled && player.pushing && player.pushSurface) handIkSeen = true;
    const dx = Math.abs(d1.ent.pos[0] - prevX);
    if (dx > maxDeltaPerFrame) maxDeltaPerFrame = dx;
    prevX = d1.ent.pos[0];
  }

  assert.ok(handIkSeen, 'Dumpster #1 push must engage Ana pushing state & universal Hand-IK pushSurface');
  assert.ok(maxDeltaPerFrame < 0.08, `Push must be smooth continuous motion (maxDelta=${maxDeltaPerFrame.toFixed(4)}m)`);
  assert.ok(d1.ent.pos[0] >= 2.45, `Dumpster #1 must reach Low Roof wall (got X=${d1.ent.pos[0].toFixed(2)})`);

  // Verify climb reachability: dumpster top 1.14m -> low roof 2.10m (delta 0.96m <= 1.10m Ana jump/climb)
  const lowRoof = level.entities.find((e) => e.name === 'Noir_LowRoof_Block');
  assert.ok(lowRoof, 'Noir_LowRoof_Block exists');
  const climbDelta = (lowRoof.pos[1] + lowRoof.size[1]) - (d1.ent.pos[1] + d1.ent.size[1]);
  assert.ok(climbDelta > 0.5 && climbDelta <= 1.10, `Climb delta from Dumpster #1 to Low Roof must be reachable (got ${climbDelta.toFixed(2)}m)`);
});

await test('NOIR-04: Open Window on roof -> 8-door corridor -> 10-step fire escape is unobstructed', () => {
  const blockers = level.entities.filter((e) => {
    if (!e.solid || e.name === 'Noir_OpenWin_Sill' || e.name === 'Noir_LowRoof_Block' || e.name === 'Noir_Hall_Floor') return false;
    const minX = e.pos[0] - e.size[0] * 0.5;
    const maxX = e.pos[0] + e.size[0] * 0.5;
    const minY = e.pos[1];
    const maxY = e.pos[1] + e.size[1];
    const minZ = e.pos[2] - e.size[2] * 0.5;
    const maxZ = e.pos[2] + e.size[2] * 0.5;
    return (6.4 > minX && 6.4 < maxX) && (4.8 > minZ && 4.8 < maxZ) && (maxY > 2.4 && minY < 4.1);
  });
  assert.equal(blockers.length, 0, `Open window gap must be clear, blocked by: ${blockers.map((b) => b.name).join(', ')}`);

  const steps = level.entities.filter((e) => e.name.startsWith('Noir_FireStep_'));
  assert.equal(steps.length, 10, 'Fire escape has 10 smooth steps');
  assert.ok(Math.abs((steps[0].pos[1] + steps[0].size[1]) - 1.89) < 0.05, 'First step starts just below 2.10m hallway');
  assert.ok((steps[steps.length - 1].pos[1] + steps[steps.length - 1].size[1]) <= 0.25, 'Last step reaches ground level');
});

await test('NOIR-05: Continuous Dumpster #2 push in courtyard reaches the 2.12m Courtyard Wall', () => {
  const player = createPlayerControllerState();
  const d2 = level.dumpsters[1];

  // Position Ana South (+Z) of Dumpster #2 pushing North (-Z) toward Courtyard Wall at Z=-19.6
  player.x = d2.ent.pos[0];
  player.y = 0;
  player.z = d2.ent.pos[2] + d2.ent.size[2] * 0.5 + 0.56;

  for (let i = 0; i < 240; i++) {
    level.stepNoirDream(1 / 60, player, 0.0, -1.0, { interactPressed: false, jumpPressed: false });
  }

  assert.ok(d2.ent.pos[2] <= -18.55, `Dumpster #2 must reach Courtyard Wall Z=-19.6 (got Z=${d2.ent.pos[2].toFixed(2)})`);
  const wall = level.entities.find((e) => e.name === 'Noir_Courtyard_Wall');
  assert.ok(wall, 'Noir_Courtyard_Wall exists');
  const vaultDelta = (wall.pos[1] + wall.size[1]) - (d2.ent.pos[1] + d2.ent.size[1]);
  assert.ok(vaultDelta > 0.5 && vaultDelta <= 1.10, `Vault delta from Dumpster #2 to Courtyard Wall must be reachable (got ${vaultDelta.toFixed(2)}m)`);
});

await test('NOIR-06: Alley labyrinth leads to the "VIVA!" letter & exposes proximity prompt', () => {
  const player = createPlayerControllerState();
  const letter = level.letterEnt;
  player.x = letter.pos[0];
  player.y = 0;
  player.z = letter.pos[2] + 1.1;

  const res = level.stepNoirDream(1 / 60, player, 0, 0, { interactPressed: false, jumpPressed: false });
  assert.ok(res.prompt && res.prompt.includes('VIVA!'), `Expected VIVA! interact prompt, got "${res.prompt}"`);
  assert.equal(level.state.objectiveIdx, 5, 'Approaching letter updates objective to Act VI ("VIVA!")');
});

await test('NOIR-07: "VIVA!" interaction -> Ana kneels ("kneel") + smooth cinematic crane-up camera', () => {
  const player = createPlayerControllerState();
  const letter = level.letterEnt;
  player.x = letter.pos[0];
  player.y = 0;
  player.z = letter.pos[2] + 0.85;

  const res = level.stepNoirDream(1 / 60, player, 0, 0, { interactPressed: true, jumpPressed: false });
  assert.ok(res.handled && res.finale, 'Interacting with VIVA! letter activates cinematic finale');
  assert.equal(player.kneeling, true, 'Player MUST kneel upon reading "VIVA!"');
  assert.equal(finaleStarted, true, 'onFinaleStart callback fired');

  const animState = createCharacterAnimState();
  let pose = null;
  // Step 1.2s so Ana completes the smooth standing -> kneeling descent (`kneel_enter` -> `kneel`)
  for (let kf = 0; kf < 72; kf++) {
    pose = stepRetargetedAnimation(animState, animPack, {
      speed: 0,
      vx: 0,
      vz: 0,
      grounded: true,
      kneeling: true,
    }, 1 / 60);
  }
  assert.equal(animState.activeClipName, 'kneel', `Animation clip name must be 'kneel', got '${animState.activeClipName}'`);
  assert.equal(pose.quats.length, 19, 'Kneel pose has all 19 rig bones');
  for (let b = 0; b < 19; b++) {
    for (let k = 0; k < 4; k++) {
      assert.ok(Number.isFinite(pose.quats[b][k]), `Bone ${b} quat[${k}] finite`);
    }
  }
  assert.ok(pose.pelvis[1] < -0.20, `Pelvis lowers smoothly onto cobblestones during kneeling (got pelvis.y=${pose.pelvis[1].toFixed(3)})`);

  // Step 10 seconds of cinematic crane-up transition & verify monotonic smooth camera rise!
  const camStart = level.getCinematicCamera(player);
  assert.ok(camStart && Number.isFinite(camStart.eye[1]), 'Initial cinematic camera valid');
  let prevY = camStart.eye[1];
  for (let s = 0; s < 600; s++) {
    level.stepNoirDream(1 / 60, player, 0, 0, { interactPressed: false, jumpPressed: false });
    const c = level.getCinematicCamera(player);
    assert.ok(c.eye[1] >= prevY - 1e-4, `Crane-up camera must rise smoothly (prev=${prevY.toFixed(3)}, cur=${c.eye[1].toFixed(3)})`);
    prevY = c.eye[1];
  }
  const camEnd = level.getCinematicCamera(player);
  assert.ok(camEnd.eye[1] - camStart.eye[1] >= 15.0, `Crane-up must rise dramatically (>=15m, rose ${(camEnd.eye[1] - camStart.eye[1]).toFixed(2)}m)`);
  assert.equal(finaleCompleted, true, 'onFinaleComplete callback fired after crane-up rise');
});

await test('NOIR-08: Blade Runner 2049 Noir shaders, dynamic point lights & rising steam animation', () => {
  const shadersSrc = fs.readFileSync(path.join(REPO, 'engine/viewer/js/shaders.js'), 'utf8');
  assert.ok(shadersSrc.includes('uniform float u_noir_mode;'), 'shaders.js declares u_noir_mode');
  assert.ok(shadersSrc.includes('uniform int u_point_count;'), 'shaders.js declares u_point_count');
  assert.ok(shadersSrc.includes('uniform vec4 u_point_pos[8];'), 'shaders.js declares u_point_pos[8]');
  assert.ok(shadersSrc.includes('uniform vec4 u_point_col[8];'), 'shaders.js declares u_point_col[8]');
  assert.ok(shadersSrc.includes('u_is_glass == 3'), 'shaders.js supports soft volumetric Noir steam/mist mode');

  const activeLights = level.getActivePointLights(NOIR_SPAWN.pos[0], NOIR_SPAWN.pos[2]);
  assert.equal(activeLights.length, 8, 'getActivePointLights returns top 8 nearest dynamic streetlights');
  const d0 = Math.hypot(activeLights[0].pos[0] - NOIR_SPAWN.pos[0], activeLights[0].pos[2] - NOIR_SPAWN.pos[2]);
  const d7 = Math.hypot(activeLights[7].pos[0] - NOIR_SPAWN.pos[0], activeLights[7].pos[2] - NOIR_SPAWN.pos[2]);
  assert.ok(d0 <= d7, 'Point lights sorted by distance from player');

  // Verify steam puffs rise smoothly over time
  const puff0 = level.steamVents[0].puffs[0].ent;
  const s0Y = puff0.pos[1];
  const p = createPlayerControllerState();
  level.resetLevel(p);
  for (let i = 0; i < 30; i++) level.stepNoirDream(1 / 60, p, 0, 0, {});
  assert.notEqual(puff0.pos[1], s0Y, 'Steam vents rise smoothly over time');
});

await test('NOIR-09: Standalone UI integration & Live HTTP 200 verification', async () => {
  const idxHtml = fs.readFileSync(path.join(REPO, 'engine/viewer/index.html'), 'utf8');
  const rendJs = fs.readFileSync(path.join(REPO, 'engine/viewer/renderer.js'), 'utf8');
  assert.ok(idxHtml.includes('id="btn-noir"'), 'index.html includes #btn-noir switcher');
  assert.ok(idxHtml.includes('id="btn-noir-splash"'), 'index.html includes #btn-noir-splash direct dream launcher');
  assert.ok(idxHtml.includes('/js/viewer_boot.js'), 'index.html loads viewer boot');
  assert.ok(fs.readFileSync('engine/viewer/js/viewer_boot.js','utf8').includes('/renderer.js?v=9.1'), 'boot defaults to WebGL renderer');
  assert.ok(rendJs.includes('function enterNoirDreamLevel()'), 'renderer.js defines enterNoirDreamLevel()');
  assert.ok(rendJs.includes('function exitNoirDreamLevel()'), 'renderer.js defines exitNoirDreamLevel()');
  assert.ok(rendJs.includes("from '/js/noir_dream_level.js?v=9.0'"), 'renderer.js imports noir_dream_level.js?v=9.0');
  assert.ok(rendJs.includes('function renderNoirGlbProps()'), 'renderer.js renders real CC0 Poly Haven Noir GLB props');

  const r1 = await httpGet('http://127.0.0.1:8080/js/noir_dream_level.js?v=9.0');
  assert.equal(r1.status, 200, 'Live server serves /js/noir_dream_level.js?v=9.0');
  assert.ok(r1.body.includes('VIVA!'), 'Served noir_dream_level.js contains "VIVA!" finale');

  const r1b = await httpGet('http://127.0.0.1:8080/js/noir_sics_wfc.js');
  assert.equal(r1b.status, 200, 'Live server serves /js/noir_sics_wfc.js');

  const r2 = await httpGet('http://127.0.0.1:8080/renderer.js?v=9.0');
  assert.equal(r2.status, 200, 'Live server serves /renderer.js?v=9.0');
});

await test('NOIR-10: Anatomical 3D knee-bend audit on real CC0 Quaternius UAL clips.kneel (zero inverted knees!)', () => {
  const kClip = animPack.clips.kneel;
  assert.ok(kClip, 'ana_animations.json contains real retargeted clips.kneel');
  assert.equal(kClip.sourceClip, 'Fixing_Kneeling', 'clips.kneel comes from Quaternius UAL Fixing_Kneeling');
  assert.equal(kClip.license, 'CC0-1.0', 'clips.kneel is CC0-1.0');

  // Evaluate real 19-bone FK on ana_rigged.glb to verify shins bend BACKWARD (+Z when Ana faces -Z)!
  const anaBuf = fs.readFileSync(path.join(REPO, 'assets/studio_models/ana_rigged.glb'));
  const anaJson = JSON.parse(anaBuf.subarray(20, 20 + anaBuf.readUInt32LE(12)).toString('utf8'));
  const { joints, parents } = anaJson.extras.cuandaRig;

  const qMul = (a, b) => [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
  const qRot = (q, v) => {
    const [qx, qy, qz, qw] = q;
    const [vx, vy, vz] = v;
    const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
    return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)];
  };

  for (let fi = 0; fi < kClip.frames.length; fi++) {
    const fr = kClip.frames[fi];
    const wPos = new Array(19);
    const wRot = new Array(19);
    wPos[0] = [joints[0][0] + fr.p[0], joints[0][1] + fr.p[1], joints[0][2] + fr.p[2]];
    wRot[0] = [fr.q[0], fr.q[1], fr.q[2], fr.q[3]];
    for (let b = 1; b < 19; b++) {
      const p = parents[b];
      const rel = [joints[b][0] - joints[p][0], joints[b][1] - joints[p][1], joints[b][2] - joints[p][2]];
      const r = qRot(wRot[p], rel);
      wPos[b] = [wPos[p][0] + r[0], wPos[p][1] + r[1], wPos[p][2] + r[2]];
      wRot[b] = qMul(wRot[p], [fr.q[b*4], fr.q[b*4+1], fr.q[b*4+2], fr.q[b*4+3]]);
    }
    const lShinDz = wPos[15][2] - wPos[14][2]; // ankle.z - knee.z (> 0 means natural backward bend!)
    const rShinDz = wPos[18][2] - wPos[17][2];
    assert.ok(lShinDz > 0.04, `Frame ${fi}: Left shin must bend backward (ankle.z-knee.z=${lShinDz.toFixed(3)})`);
    assert.ok(rShinDz > 0.15, `Frame ${fi}: Right kneeling shin must bend backward (ankle.z-knee.z=${rShinDz.toFixed(3)})`);
    assert.ok(wPos[17][1] >= 0.04 && wPos[17][1] <= 0.16, `Frame ${fi}: Right knee grounded naturally (y=${wPos[17][1].toFixed(3)}m)`);
  }
});

await test('NOIR-11: Genuine CC0 Poly Haven 3D models (9 GLBs) & AmbientCG PBR textures (5 JPGs) served live', async () => {
  assert.ok(Array.isArray(level.glbProps) && level.glbProps.length >= 30, `Expected >=30 placed Poly Haven 3D props, got ${level.glbProps?.length}`);
  const glbs = [
    'noir_street_lamp', 'noir_wall_lamp', 'noir_trash_can', 'noir_trashbag',
    'noir_barrel', 'noir_wooden_crate', 'noir_aircon', 'noir_manhole', 'noir_rollershutter',
  ];
  for (const g of glbs) {
    const res = await httpGet(`http://127.0.0.1:8080/assets/house_pack/models/${g}.glb`);
    assert.equal(res.status, 200, `Live server serves Poly Haven CC0 model /assets/house_pack/models/${g}.glb`);
  }
  const texs = ['noir_cobble_diff', 'noir_zinc_diff', 'noir_brick_diff', 'noir_concrete_diff', 'noir_rust_diff'];
  for (const t of texs) {
    const res = await httpGet(`http://127.0.0.1:8080/assets/house_pack/textures/${t}.jpg`);
    assert.equal(res.status, 200, `Live server serves AmbientCG CC0 PBR texture /assets/house_pack/textures/${t}.jpg`);
  }
});

console.log(`\n══════════════════════════════════════════════════════════════════`);
console.log(`  RESULT: ${passed} passed, ${failed} failed`);
console.log(`══════════════════════════════════════════════════════════════════\n`);

if (failed > 0) process.exit(1);
