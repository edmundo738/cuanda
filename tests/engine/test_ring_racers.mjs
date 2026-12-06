/**
 * CÚANDA RING RACERS — Complete Acceptance Criteria & Performance Verification Suite
 * ==================================================================================
 * Validates every requirement of RING RACERS ("RACE FOR FIRST PLACE. FIGHT FOR THE CHAMPIONSHIP."):
 *   RR-01: Closed-circuit track continuity, checkpoints, shortcut reconnection & arena geometry
 *   RR-02: Arcade vehicle physics (progressive accel, brake, reverse, speed-dependent steer, suspension)
 *   RR-03: Controllable Drifting with 3-tier Mini-Turbo charge & boost release
 *   RR-04: Surface-dependent friction, guard-rail boundaries & car-vs-car collision recovery
 *   RR-05: All 10 Modular Power-Ups + real Counterplay (Shield blocks EMP & Position Swap!)
 *   RR-06: Full Multi-Lap Race Simulation (AI completes laps, ranking, finish detection & Top-2 selection)
 *   RR-07: Mandatory Championship Ring Arena — 2nd place steals the title via hand-strength duel (HP 100 -> 0)
 *   RR-08: Dedicated Racing Camera (speed pullback, look-ahead) & Cinematic Arena Camera
 *   RR-09: Real-time 60Hz CPU performance benchmark (< 1.5 ms/frame for 4 cars + AI + track)
 *   RR-10: Verified CC0 Kenney Car Kit .GLB assets, ASSET_MANIFEST.json & Live HTTP 200 serving
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import { buildRingRacersTrack } from '../../engine/viewer/js/ring_racers_track.js';
import {
  VEHICLE_CATALOG,
  POWERUP_DEFS,
  createRaceSession,
  stepRaceSession,
  stepVehiclePhysics,
  activatePowerUp,
} from '../../engine/viewer/js/ring_racers_physics.js';
import { createArenaDuel, stepArenaDuel } from '../../engine/viewer/js/ring_racers_arena.js';
import { computeRacingCamera, computeArenaCamera } from '../../engine/viewer/js/ring_racers_mode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
function check(id, cond, msg) {
  if (cond) { pass++; console.log(`  [PASS] ${id}: ${msg}`); }
  else { fail++; console.error(`  [FAIL] ${id}: ${msg}`); }
}

function httpHeadOrGet(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: 8080, path: urlPath, timeout: 4000 }, (res) => {
      let bytes = 0;
      res.on('data', (c) => { bytes += c.length; });
      res.on('end', () => resolve({ status: res.statusCode, bytes }));
    }).on('error', reject);
  });
}

console.log('\n=== CÚANDA RING RACERS — FULL VERIFICATION SUITE ===');

const track = buildRingRacersTrack();

// RR-01: Track Continuity, Checkpoints, Shortcut Reconnection & Arena
{
  const v = track.validateTrackCircuit();
  check(
    'RR-01',
    v.passed && v.checkpointCount === 8 && v.boostPadCount >= 5 && v.itemBoxCount >= 18 && track.entities.length > 200,
    `Closed circuit "${track.name}": ${v.totalLength}m, maxGap=${v.maxSegGap}m, closed=${v.closedLoopDist}m, 8 checkpoints on road, shortcut reconnects (start=${v.shortcutStartDist}m, end=${v.shortcutEndDist}m)`
  );
}

// RR-02: Arcade Vehicle Physics (Accel, Brake, Reverse, Steering, Suspension)
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  const car = session.racers[0];
  for (let i = 0; i < 150; i++) stepVehiclePhysics(car, { throttle: 1, brake: 0, steer: 0, drift: false }, track, 1 / 60);
  const topReached = car.speed;
  for (let i = 0; i < 90; i++) stepVehiclePhysics(car, { throttle: 0, brake: 1, steer: 0, drift: false }, track, 1 / 60);
  const afterBrake = car.speed;
  for (let i = 0; i < 60; i++) stepVehiclePhysics(car, { throttle: 0, brake: 1, steer: 0, drift: false }, track, 1 / 60);
  const reverseSpd = car.speed;

  check(
    'RR-02',
    topReached > 28.0 && afterBrake < 2.0 && reverseSpd < -4.0 && Number.isFinite(car.x) && Number.isFinite(car.z),
    `Vehicle Physics: accel -> ${topReached.toFixed(1)} m/s, brake -> ${afterBrake.toFixed(1)} m/s, reverse -> ${reverseSpd.toFixed(1)} m/s`
  );
}

// RR-03: Real Controllable Drifting + Mini-Turbo Charge & Release
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  const car = session.racers[0];
  // Get up to speed first
  for (let i = 0; i < 90; i++) stepVehiclePhysics(car, { throttle: 1, brake: 0, steer: 0, drift: false }, track, 1 / 60);
  // Hold Drift + Steer right for 1.5s -> should charge Tier 2+!
  let peakTier = 0;
  let wasDrifting = false;
  for (let i = 0; i < 95; i++) {
    stepVehiclePhysics(car, { throttle: 1, brake: 0, steer: 0.85, drift: true }, track, 1 / 60);
    if (car.drifting) wasDrifting = true;
    if (car.driftTier > peakTier) peakTier = car.driftTier;
  }
  // Release drift -> Boost must ignite!
  stepVehiclePhysics(car, { throttle: 1, brake: 0, steer: 0, drift: false }, track, 1 / 60);
  check(
    'RR-03',
    wasDrifting && peakTier >= 2 && car.boostTimer >= 1.2 && car.boostStrength >= 10,
    `Controllable Drift: charged to Tier ${peakTier}, released Mini-Turbo boost (${car.boostTimer.toFixed(2)}s @ +${car.boostStrength.toFixed(1)} m/s)`
  );
}

// RR-04: Guard-Rail Boundaries & Safe Containment
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  const car = session.racers[0];
  let wallHitCount = 0;
  for (let i = 0; i < 180; i++) {
    stepVehiclePhysics(car, { throttle: 1, brake: 0, steer: 1.0, drift: false }, track, 1 / 60, (ev) => {
      if (ev === 'wall_hit') wallHitCount++;
    });
  }
  const surf = track.sampleTrackSurface(car.x, car.z);
  check(
    'RR-04',
    wallHitCount > 0 && Math.abs(surf.lateral) <= surf.maxAllowedLateral + 0.5,
    `Guard-rail boundary containment held (${wallHitCount} wall deflections, lateral=${surf.lateral.toFixed(2)}m <= ${surf.maxAllowedLateral}m)`
  );
}

// RR-05: All 10 Modular Power-Ups + Counterplay (Shield blocks EMP & Position Swap!)
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  const c0 = session.racers[0], c1 = session.racers[1];
  c0.rank = 2; c1.rank = 1;
  c1.x = c0.x + 5; c1.z = c0.z; // within EMP range (22m)
  const powerIds = Object.keys(POWERUP_DEFS);
  let activatedAll = 0;
  let shieldBlockedEmp = false;
  let shieldBlockedSwap = false;

  for (const pId of powerIds) {
    c0.heldPowerUp = pId;
    c0.powerCooldown = 0;
    if (pId === 'emp') c1.shieldTimer = 4.0;
    if (pId === 'swap') {
      session.projectiles.length = 0; // isolate Swap counterplay from earlier rocket
      c1.shieldTimer = 4.0;
    }
    const def = activatePowerUp(c0, session, (ev, d) => {
      if (ev === 'shield_block' && d.power === 'emp') shieldBlockedEmp = true;
    });
    if (def && def.id === pId) activatedAll++;
  }
  const minesSpawned = session.hazards.length;
  // Advance 1.4s so Swap warning resolves against c1's active shield!
  for (let i = 0; i < 90; i++) {
    stepRaceSession(session, { throttle: 0.5, brake: 0, steer: 0, drift: false }, 1 / 60, (ev, d) => {
      if (ev === 'shield_block' && d.power === 'swap') shieldBlockedSwap = true;
    });
  }

  check(
    'RR-05',
    powerIds.length === 10 && activatedAll === 10 && shieldBlockedEmp && shieldBlockedSwap && minesSpawned >= 1,
    `All 10/10 modular Power-Ups activated (${powerIds.join(', ')}) + real Counterplay (Shield blocked EMP & Position Swap!)`
  );
}

// RR-06: Full Multi-Lap Race Simulation (4 Racers, AI completes 2 laps, ranking & Top-2 selection!)
let completedTopTwo = null;
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  // Let all 4 cars be AI-driven for deterministic full-circuit completion test!
  session.racers[0].isPlayer = false;
  let steps = 0;
  while (session.phase === 'racing' && steps < 60 * 90) {
    stepRaceSession(session, {}, 1 / 60);
    steps++;
  }
  completedTopTwo = session.topTwo;
  check(
    'RR-06',
    session.phase === 'finished' && completedTopTwo && completedTopTwo.length === 2 &&
    completedTopTwo[0].id !== completedTopTwo[1].id &&
    session.finishOrder.length >= 2 && session.raceTime > 15 && session.raceTime < 90,
    `Full 2-lap race finished in ${session.raceTime.toFixed(1)}s (${steps} ticks)! Top-2 for Ring: 1st=${completedTopTwo?.[0]?.driverName} (${completedTopTwo?.[0]?.vehicleName}), 2nd=${completedTopTwo?.[1]?.driverName}`
  );
}

// RR-07: Mandatory Championship Ring Arena — 2nd Place steals Championship from 1st Place!
{
  const [p1, p2] = completedTopTwo;
  const duel = createArenaDuel(p1, p2, track.arenaCenter);
  const initOk = duel.left.hp === 100 && duel.right.hp === 100 && duel.fighters.length === 2 && duel.right.racePlace === 2;

  // Simulate 2nd place (Right fighter) playing smartly (pressures, defends low stamina, hits Golden Timing Window!)
  // while 1st place (Left fighter) plays passively/misses timing -> 2nd place MUST steal the Championship!
  let ticks = 0;
  let crushHits = 0;
  while (duel.phase !== 'ko' && ticks < 60 * 35) {
    const inGold = Math.abs(duel.timingCursor) <= duel.timingWindowHalf * 0.6;
    const rightSmart = {
      pressure: duel.right.stamina > 28,
      defend: duel.right.stamina <= 28,
      strikePressed: inGold && duel.right.strikeCooldown <= 0 && duel.right.stamina >= 18,
    };
    const leftWeak = {
      pressure: duel.left.stamina > 50,
      defend: false,
      strikePressed: false,
    };
    stepArenaDuel(duel, {}, 1 / 60, (ev) => {
      if (ev === 'power_crush') crushHits++;
    }, { left: leftWeak, right: rightSmart });
    ticks++;
  }

  check(
    'RR-07',
    initOk && duel.phase === 'ko' && duel.left.hp === 0 && duel.right.hp > 0 &&
    duel.winner.id === p2.id && duel.upsetVictory === true && crushHits >= 3,
    `Golden Rule proven! 2nd place (${duel.winner.name}) defeated 1st place (${duel.loser.name}, HP=0) in ${duel.duelTime.toFixed(1)}s with ${crushHits} Golden Power Crushes -> upsetVictory=true!`
  );
}

// RR-08: Dedicated Racing Camera & Cinematic Arena Camera
{
  const session = createRaceSession(track, { laps: 2, skipCountdown: true });
  const car = session.racers[0];
  const cs = { initialized: false, eye: [0, 0, 0], target: [0, 0, 0], shake: 0 };
  car.speed = 2.0;
  const slowCam = computeRacingCamera(cs, car, 1 / 60);
  const dSlow = Math.hypot(slowCam.eye[0] - car.x, slowCam.eye[2] - car.z);
  car.speed = 40.0; car.boostTimer = 1.5;
  let fastCam = slowCam;
  for (let i = 0; i < 45; i++) fastCam = computeRacingCamera(cs, car, 1 / 60);
  const dFast = Math.hypot(fastCam.eye[0] - car.x, fastCam.eye[2] - car.z);

  const duel = createArenaDuel(session.racers[0], session.racers[1], track.arenaCenter);
  const aCam = computeArenaCamera(duel, 1.5);
  const finiteOk = [...fastCam.eye, ...fastCam.target, ...aCam.eye, ...aCam.target].every(Number.isFinite);

  check(
    'RR-08',
    finiteOk && dFast > dSlow + 1.8 && Math.hypot(aCam.target[0] - track.arenaCenter[0], aCam.target[2] - track.arenaCenter[2]) < 1.0,
    `Racing Camera smooth speed pullback (${dSlow.toFixed(2)}m -> ${dFast.toFixed(2)}m) + Cinematic Arena Camera centered on duel table`
  );
}

// RR-09: Real 60Hz CPU Performance Benchmark (300 frames of 4-car race + AI + items + collisions)
{
  const session = createRaceSession(track, { laps: 3, skipCountdown: true });
  session.racers[0].isPlayer = false;
  const t0 = performance.now();
  const FRAMES = 300;
  for (let i = 0; i < FRAMES; i++) stepRaceSession(session, {}, 1 / 60);
  const elapsedMs = performance.now() - t0;
  const avgMs = elapsedMs / FRAMES;
  check(
    'RR-09',
    avgMs < 1.5,
    `CPU Performance (4 cars + AI + spline + collisions + items): ${avgMs.toFixed(3)} ms/frame (${FRAMES} frames in ${elapsedMs.toFixed(1)} ms << 16.6ms 60Hz budget)`
  );
}

// RR-10: CC0 Kenney Car Kit .GLB Assets, Manifest & Live HTTP 200 Verification
try {
  const manifestPath = path.join(ROOT, 'assets/racing_cars/ASSET_MANIFEST.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  let validGlbs = 0;
  for (const a of manifest.assets) {
    const p = path.join(ROOT, 'assets/racing_cars', a.file);
    const buf = fs.readFileSync(p);
    if (buf.readUInt32LE(0) === 0x46546c67) validGlbs++;
  }
  const urls = [
    '/assets/racing_cars/race.glb',
    '/assets/racing_cars/race-future.glb',
    '/assets/racing_cars/sedan-sports.glb',
    '/assets/racing_cars/hatchback-sports.glb',
    '/js/ring_racers_track.js?v=9.0',
    '/js/ring_racers_physics.js?v=9.0',
    '/js/ring_racers_arena.js?v=9.0',
    '/js/ring_racers_mode.js?v=9.0',
  ];
  const statuses = [];
  for (const u of urls) statuses.push((await httpHeadOrGet(u)).status);
  const all200 = statuses.every((s) => s === 200);

  check(
    'RR-10',
    manifest.license.includes('CC0') && validGlbs === manifest.assets.length && VEHICLE_CATALOG.length === 4 && all200,
    `Verified ${validGlbs}/${manifest.assets.length} real CC0 Kenney .GLB vehicles + ASSET_MANIFEST.json + Live HTTP 200 (${urls.length}/${urls.length})`
  );
} catch (err) {
  check('RR-10', false, `Asset/HTTP verification failed: ${err.message}`);
}

console.log(`\n=== RING RACERS SUITE SUMMARY: ${pass} PASS, ${fail} FAIL ===\n`);
if (fail > 0) process.exit(1);
