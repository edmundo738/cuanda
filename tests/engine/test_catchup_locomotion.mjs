#!/usr/bin/env node
// Cúanda Engine — Phase 2 Stage 1 Automated Verification Suite
// Tests all 12 mandatory Adaptive Catch-Up & Activity Interruption scenarios + Live C++20 Integration + CPU Scaling

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  CATCHUP_CONFIG,
  buildRoutePolyline,
  projectOntoPolyline,
  samplePolylineAtArc,
  ingestNpcServerSnapshot,
  stepNpcsLocalPhysics,
  stepNpcsProceduralAnimation,
} from '../../engine/viewer/js/npc_locomotion.js';
import {
  createLocomotionController,
  stepLocomotionController,
} from '../../engine/viewer/js/character_animator.js';

const DT = 1 / 120; // Exact 120Hz local physics timestep
const BASE_WALK = 1.60;
const MAX_CATCHUP = BASE_WALK * CATCHUP_CONFIG.DEFAULT_MAX_CATCHUP_RATIO; // 3.44 m/s
// Theoretical max locomotor displacement per 120Hz step (with 2% numerical tolerance)
const MAX_LOCO_STEP_ALLOWED = MAX_CATCHUP * DT * 1.02 + 1e-4;
// Unauthorized teleport threshold per 120Hz step (excludes explicit authorized scene_epoch reset)
const TELEPORT_STEP_THRESHOLD = MAX_CATCHUP * DT * 1.6 + 0.02;

function wrapAngle(a) {
  while (a >  Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function makeEmptyScene(extraEntities = []) {
  return {
    entities: [
      { id: 1, tag: 'ground', kind: 0, solid: true, pos: [0, -0.5, 0], size: [40, 1, 40], rotation_y: 0 },
      ...extraEntities,
    ],
  };
}

function makeSrvNpc(overrides = {}) {
  return {
    id: 2,
    actor_id: 'npc_ana',
    name: 'Ana',
    role: 'Arquiteta Local',
    pos: [0, 0, 0],
    vel: [BASE_WALK, 0, 0],
    yaw: Math.PI * 0.5, // Facing +X: sin(yaw)=1, -cos(yaw)=0
    walk_speed: BASE_WALK,
    max_catchup_speed: MAX_CATCHUP,
    route_id: 1,
    route_origin: [0, 0],
    route: [[0, 0], [18, 0]],
    route_progress: 0,
    route_total_length: 18,
    state_name: 'WALKING',
    mood: 'Contente',
    task_label: 'Teste',
    held_entity_id: '',
    seated: false,
    lying: false,
    posture_transition: 'NONE',
    interrupt_policy: 'IMMEDIATE',
    reach_timer: 0,
    wave_timer: 0,
    speech: '',
    shirt: [0.2, 0.6, 0.5],
    pants: [0.2, 0.2, 0.2],
    skin: [0.5, 0.3, 0.2],
    ...overrides,
  };
}

/**
 * Simulates a scripted server-vs-client scenario at 120Hz and gathers exact kinematic telemetry.
 */
function runScenario({
  name,
  durationSec,
  scene,
  initSrv,
  initLocalOverride,
  onTick,
  syncIntervalSec = 0.05,
  jitterFn = null,
}) {
  let npcs = ingestNpcServerSnapshot([], [initSrv], createLocomotionController, { sceneEpoch: 1, simTime: 0 });
  const n = npcs[0];
  if (initLocalOverride) initLocalOverride(n);

  const metrics = {
    name,
    teleports: 0,
    maxLocomotionStep: 0,
    maxCollisionPush: 0,
    maxTotalStep: 0,
    maxSpeed: 0,
    maxCmdSpeed: 0,
    maxCmdAccel: 0,
    maxCmdDecel: 0,
    maxCmdJerk: 0,
    maxYawRate: 0,
    regimesSeen: new Set(),
    minProgressErrorAfterCatchup: Infinity,
    maxOvershootNegative: 0,
    signFlipsAfterCatchup: 0,
    caughtUpAtSec: null,
    finalSpeed: 0,
    finalProgressError: 0,
    finalDistToSrv: 0,
    samples: [],
  };

  let nextSyncAt = syncIntervalSec;
  let prevCmdAccel = n.cmdAccel || 0;
  let prevSign = 0;
  const totalTicks = Math.round(durationSec / DT);

  for (let tick = 1; tick <= totalTicks; tick++) {
    const t = tick * DT;
    const prevX = n.x, prevZ = n.z, prevYaw = n.yaw;

    const hook = onTick ? onTick(t, tick, n, npcs) : null;
    const srvSnap = hook && hook.srv ? hook.srv : null;
    const suppressSync = Boolean(hook && hook.suppressSync);
    const forceSync = Boolean(hook && hook.forceSync);

    if (!suppressSync && srvSnap && (forceSync || t >= nextSyncAt - 1e-9)) {
      npcs = ingestNpcServerSnapshot(npcs, [srvSnap], createLocomotionController, {
        sceneEpoch: hook.sceneEpoch ?? 1,
        simTime: t,
        isSceneReset: Boolean(hook.isSceneReset),
      });
      const stepSync = jitterFn ? jitterFn(t, tick) : syncIntervalSec;
      nextSyncAt = t + stepSync;
    }

    stepNpcsLocalPhysics(npcs, DT, scene, null);
    stepNpcsProceduralAnimation(npcs, DT, null, stepLocomotionController);

    const totalStep = Math.hypot(n.x - prevX, n.z - prevZ);
    const locoStep = n.lastLocomotionStep || 0;
    const colPush = n.lastCollisionPush || 0;
    const yawRate = Math.abs(wrapAngle(n.yaw - prevYaw)) / DT;
    const cmdJerk = Math.abs((n.cmdAccel || 0) - prevCmdAccel) / DT;
    prevCmdAccel = n.cmdAccel || 0;

    const isResetTick = Boolean(hook && hook.isSceneReset);
    if (!isResetTick && locoStep > TELEPORT_STEP_THRESHOLD) {
      metrics.teleports++;
    }
    if (locoStep > metrics.maxLocomotionStep) metrics.maxLocomotionStep = locoStep;
    if (colPush > metrics.maxCollisionPush) metrics.maxCollisionPush = colPush;
    if (totalStep > metrics.maxTotalStep) metrics.maxTotalStep = totalStep;
    if ((n.localSpeed || 0) > metrics.maxSpeed) metrics.maxSpeed = n.localSpeed;
    if ((n.cmdSpeed || 0) > metrics.maxCmdSpeed) metrics.maxCmdSpeed = n.cmdSpeed;
    if ((n.cmdAccel || 0) > metrics.maxCmdAccel) metrics.maxCmdAccel = n.cmdAccel;
    if (-(n.cmdAccel || 0) > metrics.maxCmdDecel) metrics.maxCmdDecel = -n.cmdAccel;
    if (cmdJerk > metrics.maxCmdJerk) metrics.maxCmdJerk = cmdJerk;
    if (yawRate > metrics.maxYawRate) metrics.maxYawRate = yawRate;
    if (n.gaitRegime) metrics.regimesSeen.add(n.gaitRegime);

    if (metrics.caughtUpAtSec == null && Math.abs(n.progressError) <= CATCHUP_CONFIG.DEADBAND_M && t > 0.3) {
      metrics.caughtUpAtSec = t;
    }
    if (metrics.caughtUpAtSec != null) {
      if (n.progressError < metrics.minProgressErrorAfterCatchup) {
        metrics.minProgressErrorAfterCatchup = n.progressError;
      }
      if (-n.progressError > metrics.maxOvershootNegative) {
        metrics.maxOvershootNegative = -n.progressError;
      }
      const s = Math.abs(n.progressError) > 0.08 ? Math.sign(n.progressError) : 0;
      if (s !== 0 && prevSign !== 0 && s !== prevSign) metrics.signFlipsAfterCatchup++;
      if (s !== 0) prevSign = s;
    }

    if (tick % 30 === 0) {
      metrics.samples.push({
        t: Number(t.toFixed(2)),
        x: Number(n.x.toFixed(3)),
        z: Number(n.z.toFixed(3)),
        spd: Number((n.localSpeed || 0).toFixed(3)),
        err: Number((n.progressError || 0).toFixed(3)),
        regime: n.gaitRegime,
        blocked: n.blocked,
        held: n.heldEntityId,
        seated: n.seated,
        lying: n.lying,
      });
    }
  }

  metrics.finalSpeed = n.localSpeed || 0;
  metrics.finalProgressError = n.progressError || 0;
  metrics.finalDistToSrv = Math.hypot(n.srvX - n.x, n.srvZ - n.z);
  metrics.npc = n;
  return metrics;
}

const results = [];
function runTest(id, title, fn) {
  try {
    const info = fn();
    results.push({ id, title, passed: true, info });
    console.log(`  [PASS] #${id} ${title} :: ${info}`);
  } catch (err) {
    results.push({ id, title, passed: false, error: err.message });
    console.error(`  [FAIL] #${id} ${title} :: ${err.message}`);
  }
}

console.log('=== Cúanda Engine — Phase 2 Stage 1: 12 Mandatory Catch-Up & Policy Tests ===\n');

// ---------------------------------------------------------------------------
// Helper for straight-corridor lag recovery tests (#1, #2, #3, #12)
// ---------------------------------------------------------------------------
function makeLagScenario(lagMeters, durationSec) {
  const startSrvX = -12 + lagMeters;
  const route = [[-12, 0], [16, 0]];
  const initSrv = makeSrvNpc({
    pos: [startSrvX, 0, 0],
    vel: [BASE_WALK, 0, 0],
    route_origin: [-12, 0],
    route,
    route_progress: lagMeters,
    route_total_length: 28,
  });
  return runScenario({
    name: `lag_${lagMeters}m`,
    durationSec,
    scene: makeEmptyScene(),
    initSrv,
    initLocalOverride: (n) => {
      n.x = -12; n.z = 0;
      n.vx = BASE_WALK; n.vz = 0;
      n.cmdSpeed = BASE_WALK; n.localSpeed = BASE_WALK;
      n.actualProgress = 0;
      n.expectedProgress = lagMeters;
      n.progressError = lagMeters;
      n.prevProgressError = lagMeters;
    },
    onTick: (t) => {
      const sx = Math.min(16, startSrvX + BASE_WALK * t);
      const moving = sx < 15.95;
      return {
        srv: makeSrvNpc({
          pos: [sx, 0, 0],
          vel: [moving ? BASE_WALK : 0, 0, 0],
          route_origin: [-12, 0],
          route,
          route_progress: sx - (-12),
          route_total_length: 28,
          state_name: moving ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
}

// #1: Atraso de 0.8 m
runTest(1, 'Atraso de 0,8 m (brisk walk -> retorno suave)', () => {
  const m = makeLagScenario(0.8, 7.0);
  assert.equal(m.teleports, 0, `Teleports=${m.teleports}`);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED, `locoStep=${m.maxLocomotionStep}`);
  assert.ok(m.maxSpeed > BASE_WALK * 1.08 && m.maxSpeed <= MAX_CATCHUP + 0.05, `maxSpeed=${m.maxSpeed}`);
  assert.ok(m.maxCmdAccel <= CATCHUP_CONFIG.MAX_ACCEL_MPS2 + 0.05, `maxAccel=${m.maxCmdAccel}`);
  assert.ok(m.maxCmdJerk <= CATCHUP_CONFIG.MAX_JERK_MPS3 + 0.15, `maxJerk=${m.maxCmdJerk}`);
  assert.ok(Math.abs(m.finalProgressError) <= 0.30, `finalErr=${m.finalProgressError}`);
  assert.ok(m.maxOvershootNegative < 0.35, `overshoot=${m.maxOvershootNegative}`);
  assert.ok(m.signFlipsAfterCatchup <= 2, `oscillations=${m.signFlipsAfterCatchup}`);
  return `maxSpd=${m.maxSpeed.toFixed(2)}m/s, caughtUp=${(m.caughtUpAtSec ?? -1).toFixed(2)}s, finalErr=${m.finalProgressError.toFixed(3)}m, regimes=[${[...m.regimesSeen].join(',')}]`;
});

// #2: Atraso de 2.2 m
runTest(2, 'Atraso de 2,2 m (walk -> brisk -> jog -> normal)', () => {
  const m = makeLagScenario(2.2, 8.5);
  assert.equal(m.teleports, 0);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED);
  assert.ok(m.regimesSeen.has('jog') || m.regimesSeen.has('brisk'), `regimes=${[...m.regimesSeen]}`);
  assert.ok(m.maxSpeed > BASE_WALK * 1.38 && m.maxSpeed <= MAX_CATCHUP + 0.05, `maxSpeed=${m.maxSpeed}`);
  assert.ok(m.maxCmdAccel <= CATCHUP_CONFIG.MAX_ACCEL_MPS2 + 0.05);
  assert.ok(m.maxCmdJerk <= CATCHUP_CONFIG.MAX_JERK_MPS3 + 0.15);
  assert.ok(Math.abs(m.finalProgressError) <= 0.30, `finalErr=${m.finalProgressError}`);
  assert.ok(m.maxOvershootNegative < 0.35, `overshoot=${m.maxOvershootNegative}`);
  return `maxSpd=${m.maxSpeed.toFixed(2)}m/s, caughtUp=${(m.caughtUpAtSec ?? -1).toFixed(2)}s, finalErr=${m.finalProgressError.toFixed(3)}m, regimes=[${[...m.regimesSeen].join(',')}]`;
});

// #3: Atraso de 6.0 m (EX-SNAP >4.5m! Deve recuperar com corrida suave, ZERO teletransporte)
runTest(3, 'Atraso de 6,0 m (ZERO teletransporte, walk -> brisk -> jog -> run -> decel)', () => {
  const m = makeLagScenario(6.0, 10.5);
  assert.equal(m.teleports, 0, `Teleports=${m.teleports}`);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED, `maxLocoStep=${m.maxLocomotionStep}`);
  assert.ok(m.regimesSeen.has('run'), `Expected 'run' regime, saw: ${[...m.regimesSeen]}`);
  assert.ok(m.regimesSeen.has('jog') && m.regimesSeen.has('brisk'), `Expected smooth tier ramp, saw: ${[...m.regimesSeen]}`);
  assert.ok(m.maxSpeed > BASE_WALK * 1.78 && m.maxSpeed <= MAX_CATCHUP + 0.05, `maxSpeed=${m.maxSpeed}`);
  assert.ok(m.maxCmdAccel <= CATCHUP_CONFIG.MAX_ACCEL_MPS2 + 0.05, `maxAccel=${m.maxCmdAccel}`);
  assert.ok(m.maxCmdJerk <= CATCHUP_CONFIG.MAX_JERK_MPS3 + 0.15, `maxJerk=${m.maxCmdJerk}`);
  assert.ok(Math.abs(m.finalProgressError) <= 0.30, `finalErr=${m.finalProgressError}`);
  assert.ok(m.maxOvershootNegative < 0.35, `overshoot=${m.maxOvershootNegative}`);
  return `teleports=0, maxSpd=${m.maxSpeed.toFixed(2)}m/s, maxLocoStep=${m.maxLocomotionStep.toFixed(4)}m, caughtUp=${(m.caughtUpAtSec ?? -1).toFixed(2)}s, regimes=[${[...m.regimesSeen].join(',')}]`;
});

// #4: Blackout de 3.5 segundos
runTest(4, 'Blackout de 3,5 segundos (deteta perda de comms, ZERO teletransporte, recupera pós-reconexão)', () => {
  const route = [[-14, 0], [16, 0]];
  let srvX = -14;
  let speedDuringBlackoutPeak = 0;
  const initSrv = makeSrvNpc({ pos: [srvX, 0, 0], route_origin: [-14, 0], route, route_total_length: 30 });
  const m = runScenario({
    name: 'blackout_3_5s',
    durationSec: 12.5,
    scene: makeEmptyScene(),
    initSrv,
    initLocalOverride: (n) => {
      n.x = -14; n.z = 0; n.vx = BASE_WALK; n.cmdSpeed = BASE_WALK; n.localSpeed = BASE_WALK;
    },
    onTick: (t, _tick, n) => {
      // Server advances faster slightly or client paused briefly before blackout so blackout opens ~4.2m gap
      const srvSpd = (t >= 1.0 && t < 4.5) ? BASE_WALK : BASE_WALK;
      srvX = Math.min(16, -14 + srvSpd * t);
      const inBlackout = (t >= 1.0 && t < 4.5);
      // Simulate client stall/detour during blackout (e.g. client was slowed to 0.35 m/s by lag/obstacle -> 4.4m gap on reconnect)
      if (inBlackout && t >= 2.2) {
        if (n.commsLost && n.localSpeed > speedDuringBlackoutPeak) {
          speedDuringBlackoutPeak = n.localSpeed;
        }
      }
      // At reconnect (t=4.5), also advance server ahead by extra 3.5m to guarantee large post-blackout drift!
      const effectiveSrvX = Math.min(16, srvX + (t >= 4.5 ? 3.5 : 0));
      const moving = effectiveSrvX < 15.95;
      return {
        suppressSync: inBlackout,
        forceSync: Math.abs(t - 4.5) < DT * 0.6,
        srv: makeSrvNpc({
          pos: [effectiveSrvX, 0, 0],
          vel: [moving ? BASE_WALK : 0, 0, 0],
          route_origin: [-14, 0],
          route,
          route_progress: effectiveSrvX - (-14),
          route_total_length: 30,
          state_name: moving ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
  assert.equal(m.teleports, 0, `Teleports=${m.teleports}`);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED);
  assert.ok(m.npc.catchupDiagnostics.commsLossCount >= 1, 'Expected comms_loss_detected event');
  assert.ok(speedDuringBlackoutPeak <= BASE_WALK * 1.10, `Blackout blind boost! peak=${speedDuringBlackoutPeak}`);
  assert.ok(m.finalDistToSrv < 0.45, `Failed to recover post-blackout: dist=${m.finalDistToSrv}`);
  return `teleports=0, commsLoss=${m.npc.catchupDiagnostics.commsLossCount}, blackoutSpd=${speedDuringBlackoutPeak.toFixed(2)}m/s, postRecoveryDist=${m.finalDistToSrv.toFixed(3)}m`;
});

// #5: Jitter de 60–600 ms
runTest(5, 'Jitter de 60–600 ms (estabilidade contínua, ZERO teletransportes, sem oscilações)', () => {
  const route = [[-12, -2], [0, -2], [10, 4]];
  const poly = buildRoutePolyline(route);
  const initSrv = makeSrvNpc({
    pos: [-12, 0, -2],
    vel: [BASE_WALK, 0, 0],
    route_origin: [-12, -2],
    route,
    route_total_length: poly.totalLen,
  });
  let seed = 42;
  const nextRand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const m = runScenario({
    name: 'jitter_60_600ms',
    durationSec: 11.0,
    scene: makeEmptyScene(),
    initSrv,
    jitterFn: () => 0.06 + nextRand() * 0.54, // 60ms .. 600ms variable RTT/jitter!
    onTick: (t) => {
      const arc = Math.min(poly.totalLen, BASE_WALK * t);
      const pt = samplePolylineAtArc(poly, arc);
      const ptNext = samplePolylineAtArc(poly, Math.min(poly.totalLen, arc + 0.1));
      const dx = ptNext[0] - pt[0], dz = ptNext[1] - pt[1];
      const dl = Math.hypot(dx, dz) || 1;
      const moving = arc < poly.totalLen - 0.05;
      return {
        srv: makeSrvNpc({
          pos: [pt[0], 0, pt[1]],
          vel: [moving ? (dx / dl) * BASE_WALK : 0, 0, moving ? (dz / dl) * BASE_WALK : 0],
          yaw: Math.atan2(dx, -dz),
          route_origin: [-12, -2],
          route,
          route_progress: arc,
          route_total_length: poly.totalLen,
          state_name: moving ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED);
  assert.ok(m.maxSpeed <= MAX_CATCHUP + 0.05);
  assert.ok(m.maxCmdAccel <= CATCHUP_CONFIG.MAX_ACCEL_MPS2 + 0.05);
  assert.ok(m.maxCmdJerk <= CATCHUP_CONFIG.MAX_JERK_MPS3 + 0.15);
  assert.ok(m.finalDistToSrv < 0.65, `finalDist=${m.finalDistToSrv}`);
  return `teleports=0, maxSpd=${m.maxSpeed.toFixed(2)}m/s, maxJerk=${m.maxCmdJerk.toFixed(2)}m/s³, finalDist=${m.finalDistToSrv.toFixed(3)}m`;
});

// #6: Mudança de destino durante catch-up
runTest(6, 'Mudança de destino durante catch-up (curva orgânica sem yaw snap, ZERO teletransporte)', () => {
  const routeA = [[-12, 0], [14, 0]];
  const routeB = [[-4, 0], [-4, 12]]; // Orthogonal 90-deg new destination mid-catch-up!
  const initSrv = makeSrvNpc({
    pos: [-7, 0, 0], // 5m ahead -> triggers catch-up jog/run!
    route_origin: [-12, 0],
    route: routeA,
    route_progress: 5.0,
    route_total_length: 26,
  });
  const m = runScenario({
    name: 'reroute_mid_catchup',
    durationSec: 10.0,
    scene: makeEmptyScene(),
    initSrv,
    initLocalOverride: (n) => {
      n.x = -12; n.z = 0; n.vx = BASE_WALK; n.cmdSpeed = BASE_WALK; n.localSpeed = BASE_WALK;
    },
    onTick: (t) => {
      if (t < 1.8) {
        const sx = -7 + BASE_WALK * t;
        return {
          srv: makeSrvNpc({
            pos: [sx, 0, 0],
            vel: [BASE_WALK, 0, 0],
            route_id: 1,
            route_origin: [-12, 0],
            route: routeA,
            route_progress: sx - (-12),
            route_total_length: 26,
          }),
        };
      }
      const dt2 = t - 1.8;
      const sz = Math.min(12, BASE_WALK * dt2);
      const moving = sz < 11.95;
      return {
        forceSync: Math.abs(t - 1.8) < DT * 0.6,
        srv: makeSrvNpc({
          pos: [-4, 0, sz],
          vel: [0, 0, moving ? BASE_WALK : 0],
          yaw: Math.PI, // Facing +Z
          route_id: 2,
          route_origin: [-4, 0],
          route: routeB,
          route_progress: sz,
          route_total_length: 12,
          state_name: moving ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(m.maxLocomotionStep <= MAX_LOCO_STEP_ALLOWED);
  assert.ok(m.maxYawRate <= CATCHUP_CONFIG.MAX_TURN_RATE_RAD + 0.15, `maxYawRate=${m.maxYawRate}`);
  assert.ok(m.npc.z > 9.0, `Failed to reach new destination on +Z: z=${m.npc.z}`);
  assert.ok(m.finalDistToSrv < 0.75, `finalDist=${m.finalDistToSrv}`);
  return `teleports=0, maxYawRate=${m.maxYawRate.toFixed(2)}rad/s (cap ${CATCHUP_CONFIG.MAX_TURN_RATE_RAD}), finalZ=${m.npc.z.toFixed(2)}m, finalDist=${m.finalDistToSrv.toFixed(3)}m`;
});

// #7: Obstáculo durante recuperação
runTest(7, 'Obstáculo durante recuperação (deteta colisão, evita acelerar contra obstáculo, contorna)', () => {
  // Place a solid 1.0m x 1.0m crate right on the path at x=-6, z=0!
  const obstacleScene = makeEmptyScene([
    { id: 99, tag: 'crate', kind: 1, solid: true, pos: [-6, 0.6, 0], size: [1.0, 1.2, 1.0], rotation_y: 0 },
  ]);
  const route = [[-10, 0], [8, 0]];
  const initSrv = makeSrvNpc({
    pos: [-6.5, 0, 0], // 3.5m ahead of local NPC -> triggers catch-up toward the crate!
    route_origin: [-10, 0],
    route,
    route_progress: 3.5,
    route_total_length: 18,
  });
  const m = runScenario({
    name: 'obstacle_during_catchup',
    durationSec: 9.0,
    scene: obstacleScene,
    initSrv,
    initLocalOverride: (n) => {
      n.x = -10; n.z = 0; n.vx = BASE_WALK; n.cmdSpeed = BASE_WALK; n.localSpeed = BASE_WALK;
    },
    onTick: (t) => {
      const sx = Math.min(8, -6.5 + BASE_WALK * t);
      const moving = sx < 7.95;
      return {
        srv: makeSrvNpc({
          pos: [sx, 0, 0],
          vel: [moving ? BASE_WALK : 0, 0, 0],
          route_origin: [-10, 0],
          route,
          route_progress: sx - (-10),
          route_total_length: 18,
          state_name: moving ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(m.maxCollisionPush <= CATCHUP_CONFIG.COLLISION_PUSH_CAP_M + 1e-4, `colPush=${m.maxCollisionPush}`);
  // NPC must navigate around the crate (z offset != 0 at some point) and pass x > -4 without clipping through crate!
  assert.ok(m.npc.x > -3.0, `Stuck before obstacle: x=${m.npc.x}`);
  const passedAround = m.samples.some((s) => Math.abs(s.z) > 0.35);
  assert.ok(passedAround, 'Expected tangential obstacle bypass');
  return `teleports=0, maxColPush=${m.maxCollisionPush.toFixed(4)}m, bypassedObstacle=${passedAround}, finalX=${m.npc.x.toFixed(2)}m`;
});

// #8: NPC bloqueado (beco sem saída) — NÃO acelera indefinidamente contra parede!
runTest(8, 'NPC bloqueado (parede fechada -> desativa catch-up, pára e aguarda replaneamento)', () => {
  // U-shaped dead-end box around NPC at x=0, z=0 blocking +X, +Z, -Z!
  const deadEndScene = makeEmptyScene([
    { id: 101, tag: 'wall', kind: 1, solid: true, pos: [1.0, 1.0, 0], size: [0.5, 2.0, 3.0], rotation_y: 0 },
    { id: 102, tag: 'wall', kind: 1, solid: true, pos: [0.0, 1.0, 1.0], size: [2.5, 2.0, 0.5], rotation_y: 0 },
    { id: 103, tag: 'wall', kind: 1, solid: true, pos: [0.0, 1.0, -1.0], size: [2.5, 2.0, 0.5], rotation_y: 0 },
  ]);
  const route = [[0, 0], [10, 0]];
  const initSrv = makeSrvNpc({
    pos: [5.0, 0, 0], // 5m behind wall -> would cause runaway speed without blocked guard!
    route_origin: [0, 0],
    route,
    route_progress: 5.0,
    route_total_length: 10,
  });
  const m = runScenario({
    name: 'npc_blocked',
    durationSec: 4.5,
    scene: deadEndScene,
    initSrv,
    initLocalOverride: (n) => { n.x = 0; n.z = 0; n.cmdSpeed = 1.2; },
    onTick: () => ({ srv: initSrv }),
  });
  assert.equal(m.teleports, 0);
  assert.ok(m.npc.blocked, 'Expected npc.blocked === true');
  assert.ok(m.npc.catchupDiagnostics.events.some((e) => e.type === 'blocked_awaiting_replan'),
    'Expected blocked_awaiting_replan diagnostic event');
  assert.ok(m.finalSpeed < 0.15, `NPC kept running into wall! finalSpeed=${m.finalSpeed}`);
  assert.ok(m.npc.cmdSpeed < 0.15, `cmdSpeed wound up against wall! cmdSpeed=${m.npc.cmdSpeed}`);
  return `blocked=${m.npc.blocked}, finalSpd=${m.finalSpeed.toFixed(3)}m/s, cmdSpd=${m.npc.cmdSpeed.toFixed(3)}m/s, events=${m.npc.catchupDiagnostics.events.map((e) => e.type).join(',')}`;
});

// #9: Interrupção de atividade sentado
runTest(9, 'Interrupção de atividade sentado (levanta primeiro, só depois caminha, ZERO snap)', () => {
  const chairPos = [-6.15, 0, 7.35];
  const exitPos = [-5.47, 0, 7.20];
  const routeAfter = [[-5.47, 7.20], [0, 7.20]];
  const initSrv = makeSrvNpc({
    pos: chairPos,
    vel: [0, 0, 0],
    yaw: 0,
    seated: true,
    lying: false,
    state_name: 'USING_OBJECT',
    interrupt_policy: 'GRACEFUL_EXIT',
    route: [],
  });
  let maxMoveDuringStandPhase = 0;
  let startedWalkingAfterStand = false;
  const m = runScenario({
    name: 'interrupt_seated',
    durationSec: 4.0,
    scene: makeEmptyScene(),
    initSrv,
    onTick: (t, _tick, n) => {
      if (t < 0.4) {
        return { srv: initSrv };
      }
      // At t=0.4s: interrupt seated activity -> server starts StandingUp then Walking!
      const dtInt = t - 0.4;
      if (dtInt < 0.25) {
        const d = Math.hypot(n.x - chairPos[0], n.z - chairPos[2]);
        if (d > maxMoveDuringStandPhase) maxMoveDuringStandPhase = d;
      }
      if (dtInt > 1.2 && n.localSpeed > 0.8) startedWalkingAfterStand = true;
      const walkT = Math.max(0, dtInt - 0.65);
      const sx = Math.min(0, exitPos[0] + BASE_WALK * walkT);
      return {
        forceSync: Math.abs(t - 0.4) < DT * 0.6,
        srv: makeSrvNpc({
          pos: dtInt < 0.65 ? exitPos : [sx, 0, 7.20],
          vel: dtInt < 0.65 ? [0, 0, 0] : [BASE_WALK, 0, 0],
          seated: false,
          lying: false,
          posture_transition: dtInt < 0.65 ? 'STANDING_UP' : 'NONE',
          state_name: dtInt < 0.65 ? 'USING_OBJECT' : 'WALKING',
          route_id: 2,
          route_origin: exitPos,
          route: dtInt < 0.65 ? [] : routeAfter,
          route_progress: Math.max(0, sx - exitPos[0]),
          route_total_length: 5.47,
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(maxMoveDuringStandPhase < 0.03, `Moved while still seated! d=${maxMoveDuringStandPhase}`);
  assert.ok(m.regimesSeen.has('posture_exit'), 'Expected posture_exit regime');
  assert.ok(startedWalkingAfterStand, 'NPC should walk smoothly after finishing stand-up');
  return `standPhaseDisp=${maxMoveDuringStandPhase.toFixed(4)}m, walkedAfterStand=${startedWalkingAfterStand}, maxLocoStep=${m.maxLocomotionStep.toFixed(4)}m`;
});

// #10: Interrupção de atividade deitado
runTest(10, 'Interrupção de atividade deitado (sai gradualmente da cama antes de caminhar, ZERO snap)', () => {
  const bedPos = [6.2, 0, 6.4];
  const exitPos = [4.95, 0, 6.4];
  const routeAfter = [[4.95, 6.4], [-2.0, 6.4]];
  const initSrv = makeSrvNpc({
    pos: bedPos,
    vel: [0, 0, 0],
    yaw: 0,
    seated: false,
    lying: true,
    state_name: 'USING_OBJECT',
    interrupt_policy: 'GRACEFUL_EXIT',
    route: [],
  });
  let maxMoveDuringRisePhase = 0;
  let walkedAfterRise = false;
  const m = runScenario({
    name: 'interrupt_lying',
    durationSec: 4.5,
    scene: makeEmptyScene(),
    initSrv,
    onTick: (t, _tick, n) => {
      if (t < 0.4) return { srv: initSrv };
      const dtInt = t - 0.4;
      if (dtInt < 0.35) {
        const d = Math.hypot(n.x - bedPos[0], n.z - bedPos[2]);
        if (d > maxMoveDuringRisePhase) maxMoveDuringRisePhase = d;
      }
      if (dtInt > 1.5 && n.localSpeed > 0.8) walkedAfterRise = true;
      const walkT = Math.max(0, dtInt - 0.95);
      const sx = Math.max(-2.0, exitPos[0] - BASE_WALK * walkT);
      return {
        forceSync: Math.abs(t - 0.4) < DT * 0.6,
        srv: makeSrvNpc({
          pos: dtInt < 0.95 ? exitPos : [sx, 0, 6.4],
          vel: dtInt < 0.95 ? [0, 0, 0] : [-BASE_WALK, 0, 0],
          yaw: -Math.PI * 0.5,
          seated: false,
          lying: false,
          posture_transition: dtInt < 0.95 ? 'GETTING_UP' : 'NONE',
          state_name: dtInt < 0.95 ? 'USING_OBJECT' : 'WALKING',
          route_id: 3,
          route_origin: exitPos,
          route: dtInt < 0.95 ? [] : routeAfter,
          route_progress: Math.max(0, exitPos[0] - sx),
          route_total_length: 6.95,
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(maxMoveDuringRisePhase < 0.03, `Moved while still lying! d=${maxMoveDuringRisePhase}`);
  assert.ok(m.regimesSeen.has('posture_exit'));
  assert.ok(walkedAfterRise);
  return `risePhaseDisp=${maxMoveDuringRisePhase.toFixed(4)}m, walkedAfterRise=${walkedAfterRise}, maxLocoStep=${m.maxLocomotionStep.toFixed(4)}m`;
});

// #11: Atividade com objeto na mão
runTest(11, 'Atividade com objeto na mão (preserva posse coerente durante catch-up e interrupção)', () => {
  const route = [[-10, 2], [8, 2]];
  const initSrv = makeSrvNpc({
    pos: [-7.5, 0, 2],
    held_entity_id: 'nsambo_cassette',
    interrupt_policy: 'PRESERVE_HELD_ITEM',
    route_origin: [-10, 2],
    route,
    route_progress: 2.5,
    route_total_length: 18,
  });
  let heldPreservedAllFrames = true;
  const m = runScenario({
    name: 'held_item_catchup',
    durationSec: 6.0,
    scene: makeEmptyScene(),
    initSrv,
    initLocalOverride: (n) => { n.x = -10; n.z = 2; n.cmdSpeed = BASE_WALK; },
    onTick: (t, _tick, n) => {
      if (n.heldEntityId !== 'nsambo_cassette') heldPreservedAllFrames = false;
      const sx = Math.min(8, -7.5 + BASE_WALK * t);
      return {
        srv: makeSrvNpc({
          pos: [sx, 0, 2],
          vel: [sx < 7.95 ? BASE_WALK : 0, 0, 0],
          held_entity_id: 'nsambo_cassette',
          interrupt_policy: 'PRESERVE_HELD_ITEM',
          route_origin: [-10, 2],
          route,
          route_progress: sx - (-10),
          route_total_length: 18,
          state_name: sx < 7.95 ? 'WALKING' : 'IDLE',
        }),
      };
    },
  });
  assert.equal(m.teleports, 0);
  assert.ok(heldPreservedAllFrames, 'Held item ID dropped during catch-up!');
  assert.ok(m.finalDistToSrv < 0.40);
  return `heldPreserved=100%, maxSpd=${m.maxSpeed.toFixed(2)}m/s, finalDist=${m.finalDistToSrv.toFixed(3)}m`;
});

// #12: Regresso à velocidade normal depois de recuperar o atraso
runTest(12, 'Regresso automático à velocidade normal após recuperar atraso (zero overshoot persistente)', () => {
  const m = makeLagScenario(3.2, 10.0);
  assert.equal(m.teleports, 0);
  assert.ok(m.caughtUpAtSec != null && m.caughtUpAtSec < 7.0, `caughtUpAt=${m.caughtUpAtSec}`);
  // After recovery, final speed must settle back to BASE_WALK (within +/- 0.12 m/s) in 'normal' regime!
  const steadySamples = m.samples.filter((s) => s.t >= m.caughtUpAtSec + 1.2 && s.t <= 9.5);
  assert.ok(steadySamples.length >= 4, 'Need steady-state samples after catch-up');
  const maxSteadyDev = Math.max(...steadySamples.map((s) => Math.abs(s.spd - BASE_WALK)));
  assert.ok(maxSteadyDev < 0.15, `Failed to return to normal walk speed! maxDev=${maxSteadyDev.toFixed(3)}m/s`);
  assert.equal(steadySamples[steadySamples.length - 1].regime, 'normal',
    `Expected final regime 'normal', got '${steadySamples[steadySamples.length - 1].regime}'`);
  return `caughtUp=${m.caughtUpAtSec.toFixed(2)}s, steadyWalkDev=${maxSteadyDev.toFixed(4)}m/s, finalRegime=${steadySamples[steadySamples.length - 1].regime}`;
});

// ---------------------------------------------------------------------------
// Bonus #13: Live Integration Test against C++20 Server (127.0.0.1:8080)
//            + Authorized scene_epoch reset test + CPU scaling benchmark
// ---------------------------------------------------------------------------
async function runLiveIntegrationAndBench() {
  console.log('\n=== Live C++20 Server Integration (Jitter 60-600ms + 3.5s Blackout + CPU Scaling) ===\n');
  try {
    const sceneRes = await fetch('http://127.0.0.1:8080/api/scene');
    assert.equal(sceneRes.status, 200);
    const scene = await sceneRes.json();
    assert.ok(scene.scene_epoch >= 1, 'Server /api/scene must expose scene_epoch');

    const stRes = await fetch('http://127.0.0.1:8080/api/state');
    const st0 = await stRes.json();
    assert.ok(Array.isArray(st0.npcs) && st0.npcs.length === 3);
    assert.ok(st0.npcs[0].max_catchup_speed > st0.npcs[0].walk_speed * 2.0, 'Server must expose max_catchup_speed');
    assert.ok(st0.npcs[0].interrupt_policy != null, 'Server must expose interrupt_policy');

    let npcs = ingestNpcServerSnapshot([], st0.npcs, createLocomotionController, {
      sceneEpoch: st0.scene_epoch,
      simTime: st0.sim_time,
    });

    // Run 6s live simulation against real C++20 server with 120Hz local physics + simulated 2.5s blackout!
    let liveTeleports = 0;
    let liveMaxLocoStep = 0;
    let liveMaxColPush = 0;
    const totalWallSec = 6.0;
    const tStart = performance.now();
    let lastTick = tStart;
    let nextFetchAt = 0.20;
    let seed = 1337;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };

    while ((performance.now() - tStart) / 1000 < totalWallSec) {
      const now = performance.now();
      const wallElapsed = (now - tStart) / 1000;
      const dtWall = Math.min(0.05, (now - lastTick) / 1000);
      lastTick = now;

      const steps = Math.max(1, Math.round(dtWall / DT));
      for (let k = 0; k < steps; k++) {
        stepNpcsLocalPhysics(npcs, DT, scene, { x: 0, y: 0, z: 12, eyeSmoothY: 1.62 });
        for (const n of npcs) {
          const cap = (n.maxCatchupSpeed || 3.9) * DT * 1.6 + 0.02;
          if (n.lastLocomotionStep > cap) liveTeleports++;
          if (n.lastLocomotionStep > liveMaxLocoStep) liveMaxLocoStep = n.lastLocomotionStep;
          if (n.lastCollisionPush > liveMaxColPush) liveMaxColPush = n.lastCollisionPush;
        }
      }
      stepNpcsProceduralAnimation(npcs, dtWall, { x: 0, y: 0, z: 12, eyeSmoothY: 1.62 }, stepLocomotionController);

      const inBlackout = wallElapsed >= 1.5 && wallElapsed < 4.0;
      if (!inBlackout && wallElapsed >= nextFetchAt) {
        const r = await fetch('http://127.0.0.1:8080/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ x: 0, y: 0, z: 12, yaw: 0, pitch: 0, dt: 0.2 }),
        });
        const d = await r.json();
        npcs = ingestNpcServerSnapshot(npcs, d.npcs, createLocomotionController, {
          sceneEpoch: d.scene_epoch,
          simTime: d.sim_time,
        });
        nextFetchAt = wallElapsed + (0.06 + rand() * 0.54);
      }
      await new Promise((res) => setTimeout(res, 16));
    }

    assert.equal(liveTeleports, 0, `Live teleports=${liveTeleports}`);
    console.log(`  [PASS] #13 Live C++20 /api/sync (6s, jitter 60-600ms + 2.5s blackout) :: teleports=0, maxLocoStep=${liveMaxLocoStep.toFixed(4)}m, maxColPush=${liveMaxColPush.toFixed(4)}m`);
    results.push({ id: 13, title: 'Live C++20 /api/sync Integration', passed: true });

    // CPU scaling benchmark (3, 10, 30 NPCs at 120Hz = 2 substeps per 60FPS frame)
    for (const count of [3, 10, 30]) {
      const srvList = [];
      for (let i = 0; i < count; i++) {
        srvList.push(makeSrvNpc({
          id: i + 1,
          actor_id: `bench_${i}`,
          pos: [-10 + (i % 6) * 2.5, 0, -6 + Math.floor(i / 6) * 2.5],
          route_origin: [-10, 0],
          route: [[-10, 0], [0, 2], [10, 0]],
          route_total_length: 20.4,
        }));
      }
      const benchNpcs = ingestNpcServerSnapshot([], srvList, createLocomotionController, { sceneEpoch: 1, simTime: 0 });
      // Warmup
      for (let w = 0; w < 20; w++) {
        stepNpcsLocalPhysics(benchNpcs, DT, scene, null);
        stepNpcsProceduralAnimation(benchNpcs, 1 / 60, null, stepLocomotionController);
      }
      const frames = 180;
      const b0 = performance.now();
      for (let f = 0; f < frames; f++) {
        stepNpcsLocalPhysics(benchNpcs, DT, scene, null);
        stepNpcsLocalPhysics(benchNpcs, DT, scene, null);
        stepNpcsProceduralAnimation(benchNpcs, 1 / 60, null, stepLocomotionController);
      }
      const msPerFrame = (performance.now() - b0) / frames;
      console.log(`  [BENCH] ${count} NPCs (120Hz physics + 60Hz anim controller): ${msPerFrame.toFixed(3)} ms/frame`);
    }
  } catch (err) {
    console.error(`  [FAIL] #13 Live C++20 Integration :: ${err.message}`);
    results.push({ id: 13, title: 'Live C++20 Integration', passed: false, error: err.message });
  }
}

await runLiveIntegrationAndBench();

const passed = results.filter((r) => r.passed).length;
const failed = results.filter((r) => !r.passed).length;
console.log(`\n=== Resumo Catch-Up & Policy Suite: ${passed} PASSOU | ${failed} FALHOU ===`);
process.exit(failed === 0 ? 0 : 1);
