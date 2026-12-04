// Cúanda Engine — Phase 2 Stage 1: Adaptive Catch-Up Locomotion (120Hz Continuous, Zero Teleports)
// Architecture:
//   1. C++20 Server is the authoritative Brain (Utility AI, A* pathfinding, tasks, slots, world items,
//      activity interruption policy, and authoritative walk_speed / max_catchup_speed limits).
//   2. Client runs continuous 120Hz local locomotion along the server's navigable route:
//      - Arc-length progress tracking: progress_error = expected_progress - actual_progress (+ = behind).
//      - Filtered PD controller + deadband + smooth gait regimes (normal -> brisk -> jog -> run -> decel).
//      - Strict 2nd/3rd-order kinematic limits (max speed, max accel, max decel, max jerk).
//      - Zero teleportation during normal synchronization (authorized reset ONLY via explicit sceneEpoch change).
//      - Explicit handling of comms loss/blackout, invalid/empty routes, rerouting, obstacles/stuck guard,
//        graceful posture exit (sit/lie), and held-item preservation.

import { entityAABB, rampHeightAt } from './math.js?v=4.0';
import {
  computePredictiveAgentCoordination,
  enforceHardAgentSeparation,
} from './npc_navigation.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function wrapAngle(a) {
  while (a >  Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Explicitly justified & testable Adaptive Catch-Up parameters.
 * Every speed limit scales from the server-authoritative NPC walkSpeed and maxCatchupSpeed.
 */
export const CATCHUP_CONFIG = Object.freeze({
  DEADBAND_M: 0.22,            // Enter catch-up only when |progress_error| > 0.22m (prevents micro-hunting)
  DEADBAND_EXIT_M: 0.08,       // Exit catch-up cleanly once |progress_error| <= 0.08m (eliminates steady-state offset)
  KP: 0.62,                    // Proportional gain (1/s): 0.8m->+0.44m/s, 2.2m->+1.31m/s, 6.0m->run cap
  KD: 0.30,                    // Filtered derivative damping (prevents overshoot on catch-up arrival)
  DERIV_TAU_S: 0.22,           // Low-pass filter time constant for derivative term (s)
  MIN_SPEED_RATIO: 0.62,       // Floor ratio when locally ahead of server (never stops/reverses)
  DEFAULT_MAX_CATCHUP_RATIO: 2.15, // Authoritative default run ceiling (~3.35-3.87 m/s)
  MAX_ACCEL_MPS2: 2.80,        // Smooth human acceleration limit (no sudden "magic boost")
  MAX_DECEL_MPS2: 4.20,        // Smooth braking limit
  MAX_JERK_MPS3: 8.50,         // C2 acceleration slew-rate limit (m/s^3)
  BRAKE_DECEL_MPS2: 1.55,      // Kinematic arrival braking deceleration near goal
  MAX_EXTRAPOLATION_S: 0.45,   // Max time last server packet is extrapolated (never infinite!)
  EXTRAP_DECAY_TAU_S: 0.28,    // Exponential decay on extrapolation confidence
  COMMS_STALE_S: 1.25,         // Threshold to flag comms loss / blackout mode
  MAX_TURN_RATE_RAD: 4.6,      // Maximum human yaw rate (rad/s)
  ROUTE_BLEND_S: 0.45,         // Smooth steering transition window after route change
  COLLISION_PUSH_CAP_M: 0.015, // Per-120Hz-step solid depenetration cap (separate from locomotion)
  BLOCKED_TRIGGER_S: 0.25,     // Persistent wall contact / low progress before tangential obstacle bypass
  EVADE_HOLD_S: 0.90,          // Minimum tangential clearance hold so NPC clears crate corners cleanly
  BLOCKED_GIVEUP_S: 1.65,      // Wall-contact time before halting to await server replan
  STUCK_PROGRESS_WINDOW_S: 2.4,// Max seconds without >=0.35m net progress toward goal (catches U-shaped dead-ends!)
  STUCK_PROGRESS_MIN_M: 0.35,  // Minimum net progress toward goal required inside STUCK_PROGRESS_WINDOW_S
  SIT_EXIT_DURATION_S: 0.65,   // Graceful stand-up duration from chair before walking
  LIE_EXIT_DURATION_S: 0.95,   // Graceful get-up duration from bed before walking
  POSTURE_APPROACH_ENTER_M: 0.75, // Distance within which local NPC can enter seated/lying posture
  REGIME_BRISK_RATIO: 1.08,
  REGIME_JOG_RATIO: 1.38,
  REGIME_RUN_RATIO: 1.78,
});

/**
 * Builds an arc-length-parameterized 2D polyline from an array of [x, z] points.
 */
export function buildRoutePolyline(points) {
  const pts = [];
  if (Array.isArray(points)) {
    for (const p of points) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]), z = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      if (pts.length > 0) {
        const prev = pts[pts.length - 1];
        if (Math.hypot(x - prev[0], z - prev[1]) < 1e-4) continue;
      }
      pts.push([x, z]);
    }
  }
  const cumLen = [0];
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cumLen.push(totalLen);
  }
  return { pts, cumLen, totalLen };
}

/**
 * Projects a 2D point (x, z) onto a route polyline and returns arc-length progress,
 * cross-track distance, closest point, and local forward unit tangent.
 */
export function projectOntoPolyline(poly, x, z, hintArc = null) {
  if (!poly || !poly.pts || poly.pts.length === 0) {
    return { valid: false, arcLen: 0, distToPath: 0, segIdx: 0, closestX: x, closestZ: z, tangentX: 0, tangentZ: -1 };
  }
  if (poly.pts.length === 1) {
    const p = poly.pts[0];
    const dx = p[0] - x, dz = p[1] - z;
    const d = Math.hypot(dx, dz);
    return {
      valid: true, arcLen: 0, distToPath: d, segIdx: 0,
      closestX: p[0], closestZ: p[1],
      tangentX: d > 1e-4 ? dx / d : 0,
      tangentZ: d > 1e-4 ? dz / d : -1,
    };
  }

  let bestScore = Infinity;
  let best = null;
  for (let i = 0; i < poly.pts.length - 1; i++) {
    const a = poly.pts[i], b = poly.pts[i + 1];
    const sx = b[0] - a[0], sz = b[1] - a[1];
    const segLenSq = sx * sx + sz * sz;
    const segLen = Math.sqrt(segLenSq);
    const t = segLenSq > 1e-8 ? clamp(((x - a[0]) * sx + (z - a[1]) * sz) / segLenSq, 0, 1) : 0;
    const cx = a[0] + sx * t;
    const cz = a[1] + sz * t;
    const dist = Math.hypot(x - cx, z - cz);
    const arcLen = poly.cumLen[i] + segLen * t;

    // Tiny tie-breaker toward previous arc progress prevents jumping across U-turns/loops
    const hintPenalty = (hintArc != null) ? Math.abs(arcLen - hintArc) * 0.03 : 0;
    const score = dist + hintPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = {
        valid: true,
        arcLen,
        distToPath: dist,
        segIdx: i,
        closestX: cx,
        closestZ: cz,
        tangentX: segLen > 1e-5 ? sx / segLen : 0,
        tangentZ: segLen > 1e-5 ? sz / segLen : -1,
      };
    }
  }
  return best;
}

/**
 * Samples a point at a given arc-length along a polyline (used for Pure-Pursuit look-ahead).
 */
export function samplePolylineAtArc(poly, targetArc) {
  if (!poly || !poly.pts || poly.pts.length === 0) return null;
  if (poly.pts.length === 1 || targetArc <= 0) return [poly.pts[0][0], poly.pts[0][1]];
  if (targetArc >= poly.totalLen) {
    const last = poly.pts[poly.pts.length - 1];
    return [last[0], last[1]];
  }
  for (let i = 0; i < poly.pts.length - 1; i++) {
    if (targetArc <= poly.cumLen[i + 1]) {
      const segLen = Math.max(1e-6, poly.cumLen[i + 1] - poly.cumLen[i]);
      const t = clamp((targetArc - poly.cumLen[i]) / segLen, 0, 1);
      const a = poly.pts[i], b = poly.pts[i + 1];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  const last = poly.pts[poly.pts.length - 1];
  return [last[0], last[1]];
}

export function classifyGaitRegime(speed, baseWalkSpd, accel = 0) {
  if (speed < 0.12) return 'idle';
  const ratio = speed / Math.max(0.2, baseWalkSpd);
  if (accel < -0.55 && ratio > CATCHUP_CONFIG.REGIME_BRISK_RATIO) return 'decelerating';
  if (ratio >= CATCHUP_CONFIG.REGIME_RUN_RATIO) return 'run';
  if (ratio >= CATCHUP_CONFIG.REGIME_JOG_RATIO) return 'jog';
  if (ratio >= CATCHUP_CONFIG.REGIME_BRISK_RATIO) return 'brisk';
  return 'normal';
}

function recordDiagnosticEvent(n, type, detail = '') {
  if (!n.catchupDiagnostics) {
    n.catchupDiagnostics = { events: [], blockedCount: 0, commsLossCount: 0, authorizedResetCount: 0 };
  }
  const evs = n.catchupDiagnostics.events;
  const last = evs.length ? evs[evs.length - 1] : null;
  // Deduplicate immediate back-to-back identical events
  if (last && last.type === type && last.detail === detail) return;
  evs.push({ type, detail, simTime: n.lastServerSimTime || 0 });
  if (evs.length > 48) evs.shift();
}

function buildEffectiveRoute(n, rawRoute, routeOrigin) {
  const pts = [];
  if (Array.isArray(routeOrigin) && routeOrigin.length >= 2 &&
      Number.isFinite(routeOrigin[0]) && Number.isFinite(routeOrigin[1])) {
    pts.push([routeOrigin[0], routeOrigin[1]]);
  } else if (rawRoute.length > 0) {
    pts.push([n.x, n.z]);
  }
  for (const wp of rawRoute) {
    if (Array.isArray(wp) && wp.length >= 2) pts.push([wp[0], wp[1]]);
  }
  return buildRoutePolyline(pts);
}

/**
 * Ingests an authoritative /api/scene or /api/sync NPC snapshot WITHOUT EVER teleporting
 * during normal synchronization! Authorized hard resets happen ONLY on explicit sceneEpoch change.
 */
export function ingestNpcServerSnapshot(npcs, srvNpcs, createLocomotionController, opts = {}) {
  if (!Array.isArray(srvNpcs)) return npcs;
  const incomingEpoch = (opts && opts.sceneEpoch != null) ? opts.sceneEpoch : null;
  const incomingSimTime = (opts && opts.simTime != null) ? opts.simTime : null;
  const explicitReset = Boolean(opts && opts.isSceneReset);

  if (npcs.length !== srvNpcs.length) {
    return srvNpcs.map((n, idx) => {
      const vel = Array.isArray(n.vel) ? n.vel : [0, 0, 0];
      const rawRoute = Array.isArray(n.route) ? n.route.map((pt) => [pt[0], pt[1]]) : [];
      const baseWalk = n.walk_speed || 1.62;
      const maxCatchup = n.max_catchup_speed || (baseWalk * CATCHUP_CONFIG.DEFAULT_MAX_CATCHUP_RATIO);
      const initSpeed = Math.hypot(vel[0] || 0, vel[2] || 0);
      const npcObj = {
        id: n.id, actor_id: n.actor_id || '', name: n.name, role: n.role,
        // Local 120Hz continuous state
        x: n.pos[0], y: n.pos[1], z: n.pos[2],
        vx: vel[0] || 0, vy: vel[1] || 0, vz: vel[2] || 0,
        yaw: n.yaw || 0,
        angVel: 0, accelFwd: 0, slope: 0, localSpeed: initSpeed,
        walkSpeed: baseWalk,
        maxCatchupSpeed: maxCatchup,
        // Server authoritative brain state
        srvX: n.pos[0], srvY: n.pos[1], srvZ: n.pos[2],
        srvVx: vel[0] || 0, srvVy: vel[1] || 0, srvVz: vel[2] || 0,
        srvYaw: n.yaw || 0,
        srvRouteProgress: n.route_progress || 0,
        srvRouteTotalLen: n.route_total_length || 0,
        routeId: n.route_id || 0,
        route: rawRoute,
        routePoly: null,
        routeIdx: 0,
        routeGoal: rawRoute.length ? rawRoute[rawRoute.length - 1] : null,
        // Adaptive Catch-Up state
        cmdSpeed: initSpeed,
        cmdAccel: 0,
        actualProgress: 0,
        expectedProgress: n.route_progress || 0,
        progressError: 0,
        prevProgressError: 0,
        dErrFilt: 0,
        catchupActive: false,
        gaitRegime: classifyGaitRegime(initSpeed, baseWalk, 0),
        routeBlendTimer: 0,
        lastSyncAge: 0,
        lastServerSimTime: incomingSimTime || 0,
        sceneEpoch: incomingEpoch,
        commsLost: false,
        // Obstacle & stuck guard
        blocked: false,
        blockedAwaitingReplan: false,
        blockedTimer: 0,
        progressStuckTimer: 0,
        bestDistToFinal: Infinity,
        evadeHoldTimer: 0,
        evadeSide: 1,
        evadeAnchorX: n.pos[0],
        evadeAnchorZ: n.pos[2],
        blockedNormalX: 0,
        blockedNormalZ: 0,
        lastLocomotionStep: 0,
        lastCollisionPush: 0,
        // Metadata, posture & activity policy state
        shirt: n.shirt, pants: n.pants, skin: n.skin,
        speech: n.speech || '', state: (n.state_name || 'WALKING').toLowerCase(),
        mood: n.mood || 'Contente', taskLabel: n.task_label || '',
        heldEntityId: n.held_entity_id || '',
        interruptPolicy: n.interrupt_policy || 'IMMEDIATE',
        postureTransition: (n.posture_transition || 'NONE').toLowerCase(),
        reachTimer: n.reach_timer || 0,
        waveTimer: n.wave_timer || 0,
        walkPhase: 0, idlePhase: 0,
        srvSeated: Boolean(n.seated),
        srvLying: Boolean(n.lying),
        seated: Boolean(n.seated),
        lying: Boolean(n.lying),
        postureExitTimer: 0,
        postureExitDuration: 0,
        standUpGrace: 0,
        needs: n.needs || { energy: 85, social: 65, curiosity: 55, comfort: 72 },
        loco: createLocomotionController(idx * 1.9 + 0.5),
        catchupDiagnostics: { events: [], blockedCount: 0, commsLossCount: 0, authorizedResetCount: 0 },
      };
      npcObj.routePoly = buildEffectiveRoute(npcObj, rawRoute, n.route_origin);
      const proj = projectOntoPolyline(npcObj.routePoly, npcObj.x, npcObj.z);
      npcObj.actualProgress = proj.arcLen;
      npcObj.expectedProgress = proj.arcLen;
      return npcObj;
    });
  }

  for (let i = 0; i < srvNpcs.length; i++) {
    const s = srvNpcs[i], n = npcs[i];
    const vel = Array.isArray(s.vel) ? s.vel : [0, 0, 0];
    const newRoute = Array.isArray(s.route) ? s.route.map((pt) => [pt[0], pt[1]]) : [];
    const newGoal = newRoute.length ? newRoute[newRoute.length - 1] : null;

    // Detect explicit authorized Scene Reset ONLY via sceneEpoch change or isSceneReset flag!
    const isAuthorizedReset = explicitReset ||
      (incomingEpoch != null && n.sceneEpoch != null && incomingEpoch !== n.sceneEpoch);

    n.srvX = s.pos[0]; n.srvY = s.pos[1]; n.srvZ = s.pos[2];
    n.srvVx = vel[0] || 0; n.srvVy = vel[1] || 0; n.srvVz = vel[2] || 0;
    n.srvYaw = s.yaw || 0;
    if (s.walk_speed) n.walkSpeed = s.walk_speed;
    n.maxCatchupSpeed = s.max_catchup_speed || (n.walkSpeed * CATCHUP_CONFIG.DEFAULT_MAX_CATCHUP_RATIO);
    if (s.route_progress != null) n.srvRouteProgress = s.route_progress;
    if (s.route_total_length != null) n.srvRouteTotalLen = s.route_total_length;

    n.lastSyncAge = 0;
    if (incomingSimTime != null) n.lastServerSimTime = incomingSimTime;
    if (incomingEpoch != null) n.sceneEpoch = incomingEpoch;
    if (n.commsLost) {
      n.commsLost = false;
      recordDiagnosticEvent(n, 'comms_restored', `dist=${Math.hypot(n.srvX - n.x, n.srvZ - n.z).toFixed(2)}m`);
    }

    if (isAuthorizedReset) {
      n.x = n.srvX; n.y = n.srvY; n.z = n.srvZ;
      n.vx = n.srvVx; n.vy = n.srvVy; n.vz = n.srvVz;
      n.yaw = n.srvYaw;
      n.cmdSpeed = Math.hypot(n.vx, n.vz);
      n.cmdAccel = 0;
      n.catchupActive = false;
      n.blocked = false;
      n.blockedAwaitingReplan = false;
      n.blockedTimer = 0;
      n.progressStuckTimer = 0;
      n.bestDistToFinal = Infinity;
      n.evadeHoldTimer = 0;
      n.seated = Boolean(s.seated);
      n.lying = Boolean(s.lying);
      n.srvSeated = n.seated;
      n.srvLying = n.lying;
      n.postureExitTimer = 0;
      n.catchupDiagnostics.authorizedResetCount++;
      recordDiagnosticEvent(n, 'authorized_scene_reset', `epoch=${incomingEpoch}`);
    }

    // Route change detection (via authoritative route_id OR goal delta > 0.38m)
    const incomingRouteId = (s.route_id != null) ? s.route_id : null;
    if (newRoute.length > 0) {
      const sameGoal = n.routeGoal && newGoal &&
        Math.hypot(newGoal[0] - n.routeGoal[0], newGoal[1] - n.routeGoal[1]) < 0.38;
      const routeIdChanged = (incomingRouteId != null && n.routeId != null && incomingRouteId !== n.routeId);
      const needRebuild = isAuthorizedReset || routeIdChanged || !sameGoal || !n.routePoly || n.routePoly.pts.length === 0;

      if (needRebuild) {
        n.routeId = incomingRouteId != null ? incomingRouteId : ((n.routeId || 0) + 1);
        n.route = newRoute;
        n.routeGoal = newGoal;
        n.routePoly = buildEffectiveRoute(n, newRoute, s.route_origin);
        // Re-project local position onto new route smoothly without snapping heading!
        const localProj = projectOntoPolyline(n.routePoly, n.x, n.z, null);
        const srvProj = projectOntoPolyline(n.routePoly, n.srvX, n.srvZ, null);
        n.actualProgress = localProj.arcLen;
        n.expectedProgress = srvProj.arcLen;
        n.progressError = n.expectedProgress - n.actualProgress;
        n.prevProgressError = n.progressError;
        n.dErrFilt = 0;
        n.routeBlendTimer = CATCHUP_CONFIG.ROUTE_BLEND_S;
        // Clear stale blocked state when server issues a fresh replan
        n.blocked = false;
        n.blockedAwaitingReplan = false;
        n.blockedTimer = 0;
        n.progressStuckTimer = 0;
        n.bestDistToFinal = Infinity;
        n.evadeHoldTimer = 0;
        recordDiagnosticEvent(n, 'route_changed', `route_id=${n.routeId}`);
      }
    } else if ((s.state_name || '').toLowerCase() !== 'walking') {
      n.route = [];
      n.routeGoal = null;
      n.routePoly = buildRoutePolyline([]);
      n.routeIdx = 0;
    }

    // Activity & Posture Transition Coherence (NEVER teleport off chair/bed or into distant chair!)
    const prevSrvPosture = (n.srvSeated || n.srvLying);
    const nextSrvSeated = Boolean(s.seated);
    const nextSrvLying = Boolean(s.lying);
    const nextSrvPosture = (nextSrvSeated || nextSrvLying);
    const srvPostureTrans = (s.posture_transition || 'NONE').toLowerCase();
    n.postureTransition = srvPostureTrans;
    n.interruptPolicy = s.interrupt_policy || n.interruptPolicy || 'IMMEDIATE';

    if ((prevSrvPosture || n.seated || n.lying) && (!nextSrvPosture || srvPostureTrans === 'standing_up' || srvPostureTrans === 'getting_up')) {
      // Graceful exit: stand up / get up FIRST before walking!
      if (n.postureExitTimer <= 0 && (n.seated || n.lying)) {
        const dur = (n.lying || srvPostureTrans === 'getting_up')
          ? CATCHUP_CONFIG.LIE_EXIT_DURATION_S
          : CATCHUP_CONFIG.SIT_EXIT_DURATION_S;
        n.postureExitDuration = dur;
        n.postureExitTimer = dur;
        n.standUpGrace = dur + 0.35;
        n.cmdSpeed = 0;
        n.cmdAccel = 0;
        recordDiagnosticEvent(n, 'posture_graceful_exit', n.lying ? 'from_bed' : 'from_chair');
      }
    }

    n.srvSeated = nextSrvSeated;
    n.srvLying = nextSrvLying;

    // Only enter local seated/lying posture if already close to the furniture!
    // If client is far behind (>0.75m), keep walking smoothly to the furniture first (ZERO snap!).
    if (nextSrvPosture && !isAuthorizedReset) {
      const distToFurn = Math.hypot(n.srvX - n.x, n.srvZ - n.z);
      if (distToFurn <= CATCHUP_CONFIG.POSTURE_APPROACH_ENTER_M) {
        n.seated = nextSrvSeated;
        n.lying = nextSrvLying;
        n.postureExitTimer = 0;
      } else {
        n.seated = false;
        n.lying = false;
      }
    } else if (!nextSrvPosture && n.postureExitTimer <= 0) {
      n.seated = false;
      n.lying = false;
    }

    n.state = (s.state_name || 'IDLE').toLowerCase();
    n.mood = s.mood || n.mood;
    n.taskLabel = s.task_label || '';
    n.heldEntityId = s.held_entity_id || '';
    n.reachTimer = s.reach_timer || 0;
    n.waveTimer = s.wave_timer || 0;
    n.speech = s.speech || '';
    n.needs = s.needs || n.needs;
  }
  return npcs;
}

/**
 * Resolves solid world collisions locally (matching C++20 NpcSystem::resolve_solid_collisions).
 * Returns collision telemetry separately from locomotor displacement so tests and blocked-guards
 * can inspect collision resolution independently!
 */
function resolveNpcSolidCollisions(n, sceneData) {
  const res = { pushed: false, pushDist: 0, normalX: 0, normalZ: 0 };
  if (!sceneData || n.seated || n.lying) return res;
  const minR = 0.36;
  let totalPushX = 0;
  let totalPushZ = 0;

  for (const e of sceneData.entities) {
    if (!e.solid) continue;
    // Note: `stairs_top` (e.g. Elevated_Deck h=1.25m) is ONLY walkable once NPC is near its top
    // (handled by `b[4] <= n.y + 0.42` below) — skipping it unconditionally let ground-level NPCs clip inside it!
    if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' ||
        e.tag === 'stairs' || e.tag === 'ramp') continue;
    if (e.kind === 4) continue; // Ramp
    if (e.kind === 2 && e.state_open) continue; // Open door
    if ((n.standUpGrace || 0) > 0 && (e.kind === 6 || e.kind === 7)) continue; // Chair/Bed exit grace

    const b = entityAABB(e);
    if (b[4] <= n.y + 0.42 || b[1] >= n.y + 1.85) continue;

    const cx = clamp(n.x, b[0], b[3]);
    const cz = clamp(n.z, b[2], b[5]);
    const dx = n.x - cx;
    const dz = n.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < minR * minR) {
      let px = 0, pz = 0;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = Math.min(minR - d, CATCHUP_CONFIG.COLLISION_PUSH_CAP_M);
        px = (dx / d) * push;
        pz = (dz / d) * push;
      } else {
        const pL = n.x - b[0], pR = b[3] - n.x, pB = n.z - b[2], pF = b[5] - n.z;
        const m = Math.min(pL, pR, pB, pF);
        const push = CATCHUP_CONFIG.COLLISION_PUSH_CAP_M;
        if (m === pL) px = -push;
        else if (m === pR) px = push;
        else if (m === pB) pz = -push;
        else pz = push;
      }
      n.x += px;
      n.z += pz;
      totalPushX += px;
      totalPushZ += pz;
    }
  }

  n.x = clamp(n.x, -18.3, 18.3);
  n.z = clamp(n.z, -18.3, 18.3);

  const pushMag = Math.hypot(totalPushX, totalPushZ);
  if (pushMag > 1e-6) {
    res.pushed = true;
    res.pushDist = pushMag;
    res.normalX = totalPushX / pushMag;
    res.normalZ = totalPushZ / pushMag;
  }
  return res;
}

/**
 * Smooth continuous ground, ramp, sidewalk & stair elevation.
 */
function resolveNpcGroundY(n, sceneData, dt) {
  if (!sceneData || n.seated || n.lying) return;
  let targetY = 0;
  const pad = 0.22;
  for (const e of sceneData.entities) {
    const b = entityAABB(e);
    if (n.x < b[0] - pad || n.x > b[3] + pad || n.z < b[2] - pad || n.z > b[5] + pad) continue;
    if (e.kind === 4) {
      targetY = Math.max(targetY, rampHeightAt(e, n.x, n.z));
    } else if (e.solid && (e.tag === 'sidewalk' || e.tag === 'road' ||
                           e.tag === 'stairs' || e.tag === 'stairs_top' || e.tag === 'climb_pad')) {
      if (b[4] <= n.y + 0.55) targetY = Math.max(targetY, b[4]);
    }
  }
  const follow = 1 - Math.exp(-18.0 * dt);
  n.y += (targetY - n.y) * follow;
}

/**
 * Computes bounded, confidence-decayed expected arc-length progress on the route.
 * Never assumes the last authoritative packet remains valid indefinitely!
 */
function computeExpectedProgress(n, srvProjArc, totalLen) {
  const srvSpd = Math.hypot(n.srvVx || 0, n.srvVz || 0);
  const age = Math.max(0, n.lastSyncAge || 0);
  // Bounded time integral of exp(-t / tau) capped at MAX_EXTRAPOLATION_S:
  // at t=0 -> 0s; at t=0.45s -> ~0.22s effective lead; at t>0.45s -> stops advancing!
  const tClamped = Math.min(age, CATCHUP_CONFIG.MAX_EXTRAPOLATION_S);
  const tau = CATCHUP_CONFIG.EXTRAP_DECAY_TAU_S;
  const effectiveLeadSec = tau * (1 - Math.exp(-tClamped / tau));
  return clamp(srvProjArc + srvSpd * effectiveLeadSec, 0, totalLen);
}

/**
 * Steps ALL NPCs at 120Hz with Adaptive Catch-Up Locomotion.
 * Guarantees: zero teleports, bounded speed/accel/jerk, graceful posture exits,
 * obstacle/blocked protection, and clean return to normal walking speed.
 */
export function stepNpcsLocalPhysics(npcs, dt, sceneData, player) {
  if (!npcs || npcs.length === 0) return;
  const safeDt = clamp(dt || (1 / 120), 0.0005, 0.05);

  for (const n of npcs) {
    n.lastSyncAge = (n.lastSyncAge || 0) + safeDt;
    if (n.standUpGrace > 0) n.standUpGrace = Math.max(0, n.standUpGrace - safeDt);
    if (n.routeBlendTimer > 0) n.routeBlendTimer = Math.max(0, n.routeBlendTimer - safeDt);

    // Flag communication loss / blackout explicitly without blind acceleration
    if (n.lastSyncAge > CATCHUP_CONFIG.COMMS_STALE_S && !n.commsLost) {
      n.commsLost = true;
      if (n.catchupDiagnostics) n.catchupDiagnostics.commsLossCount++;
      recordDiagnosticEvent(n, 'comms_loss_detected', `age=${n.lastSyncAge.toFixed(2)}s`);
    }

    const baseWalkSpd = n.walkSpeed || 1.62;
    const maxCatchupSpd = n.maxCatchupSpeed || (baseWalkSpd * CATCHUP_CONFIG.DEFAULT_MAX_CATCHUP_RATIO);
    n.lastLocomotionStep = 0;
    n.lastCollisionPush = 0;

    // -----------------------------------------------------------------------
    // 1. Graceful Posture Exit (stand up from chair / get up from bed FIRST!)
    // -----------------------------------------------------------------------
    if (n.postureExitTimer > 0) {
      n.postureExitTimer = Math.max(0, n.postureExitTimer - safeDt);
      const prog = n.postureExitDuration > 1e-4
        ? clamp(1 - n.postureExitTimer / n.postureExitDuration, 0, 1)
        : 1;

      if (prog < 0.45) {
        // Phase A: rise upright in place (ZERO horizontal travel while still seated/lying!)
        n.vx = 0; n.vy = 0; n.vz = 0;
        n.localSpeed = 0;
        n.cmdSpeed = 0;
        n.cmdAccel = 0;
        n.gaitRegime = 'posture_exit';
      } else {
        // Phase B: smoothly step clear of chair/bed toward server exit spot (<= 1.25 m/s)
        n.seated = false;
        n.lying = false;
        const dx = n.srvX - n.x;
        const dz = n.srvZ - n.z;
        const d = Math.hypot(dx, dz);
        const stepSpd = Math.min(1.25, d / Math.max(0.08, n.postureExitTimer + safeDt));
        if (d > 0.02) {
          const stepD = Math.min(d, stepSpd * safeDt);
          n.x += (dx / d) * stepD;
          n.z += (dz / d) * stepD;
          n.lastLocomotionStep = stepD;
          n.vx = (dx / d) * (stepD / safeDt);
          n.vz = (dz / d) * (stepD / safeDt);
          n.localSpeed = stepD / safeDt;
          n.cmdSpeed = n.localSpeed;
          n.yaw = wrapAngle(n.yaw + clamp(wrapAngle(Math.atan2(dx, -dz) - n.yaw), -4.0 * safeDt, 4.0 * safeDt));
        } else {
          n.vx = 0; n.vz = 0; n.localSpeed = 0; n.cmdSpeed = 0;
        }
        n.gaitRegime = 'posture_exit';
      }
      n.y += (0 - n.y) * (1 - Math.exp(-8.0 * safeDt));
      n.angVel = 0;
      n.accelFwd = 0;
      n.slope = 0;
      if (n.postureExitTimer <= 0) {
        n.seated = false;
        n.lying = false;
        n.cmdAccel = 0;
      }
      continue;
    }

    // -----------------------------------------------------------------------
    // 2. Seated / Lying posture (smooth human-speed settle when already close)
    // -----------------------------------------------------------------------
    if (n.seated || n.lying) {
      const dx = n.srvX - n.x, dy = n.srvY - n.y, dz = n.srvZ - n.z;
      const d = Math.hypot(dx, dz);
      const maxStep = 1.65 * safeDt;
      if (d > 0.002) {
        const s = Math.min(d, maxStep) / d;
        n.x += dx * s;
        n.z += dz * s;
        n.lastLocomotionStep = Math.min(d, maxStep);
      }
      n.y += dy * (1 - Math.exp(-8.0 * safeDt));
      n.yaw += wrapAngle(n.srvYaw - n.yaw) * (1 - Math.exp(-8.0 * safeDt));
      n.vx = 0; n.vy = 0; n.vz = 0;
      n.localSpeed = 0;
      n.cmdSpeed = 0;
      n.cmdAccel = 0;
      n.angVel = 0;
      n.accelFwd = 0;
      n.slope = 0;
      n.progressError = 0;
      n.dErrFilt = 0;
      n.gaitRegime = n.lying ? 'lying' : 'seated';
      continue;
    }

    // -----------------------------------------------------------------------
    // 3. Standing / Walking / Adaptive Catch-Up Locomotion
    // -----------------------------------------------------------------------
    const oldX = n.x, oldY = n.y, oldZ = n.z, oldYaw = n.yaw;
    const prevSpd = n.localSpeed || 0;

    const poly = n.routePoly;
    const hasRoute = Boolean(poly && poly.pts && poly.pts.length >= 2 && poly.totalLen > 0.05);
    const distToSrv = Math.hypot(n.srvX - n.x, n.srvZ - n.z);

    // Check if NPC should enter seated/lying posture once it physically arrived at the chair/bed!
    if ((n.srvSeated || n.srvLying) && distToSrv <= CATCHUP_CONFIG.POSTURE_APPROACH_ENTER_M) {
      n.seated = n.srvSeated;
      n.lying = n.srvLying;
      n.cmdSpeed = 0;
      n.cmdAccel = 0;
      continue;
    }

    let dirX = Math.sin(n.yaw);
    let dirZ = -Math.cos(n.yaw);
    let hasMoveTarget = false;
    let targetSpeed = 0;
    let distToFinal = distToSrv;

    const srvSpd = Math.hypot(n.srvVx || 0, n.srvVz || 0);
    const wantsWalk = (n.state === 'walking') || (hasRoute && srvSpd > 0.12) ||
                      (n.srvSeated || n.srvLying) || distToSrv > 0.35;

    if (wantsWalk) {
      if (hasRoute && (n.state === 'walking' || n.commsLost)) {
        // === A. Navigable Arc-Length Route Tracking ===
        const localProj = projectOntoPolyline(poly, n.x, n.z, n.actualProgress);
        const srvProj = projectOntoPolyline(poly, n.srvX, n.srvZ, n.expectedProgress);
        n.actualProgress = localProj.arcLen;
        n.expectedProgress = computeExpectedProgress(n, srvProj.arcLen, poly.totalLen);

        // Mandatory sign convention: progress_error = expected_progress - actual_progress (+ = behind)
        const rawErr = n.expectedProgress - n.actualProgress;
        const rawDErr = (rawErr - (n.prevProgressError ?? rawErr)) / safeDt;
        const dAlpha = 1 - Math.exp(-safeDt / CATCHUP_CONFIG.DERIV_TAU_S);
        n.dErrFilt = (n.dErrFilt || 0) + (clamp(rawDErr, -8.0, 8.0) - (n.dErrFilt || 0)) * dAlpha;
        n.prevProgressError = rawErr;
        n.progressError = rawErr;

        const remOnRoute = Math.max(0, poly.totalLen - n.actualProgress);
        const lastPt = poly.pts[poly.pts.length - 1];
        distToFinal = Math.max(remOnRoute, Math.hypot(lastPt[0] - n.x, lastPt[1] - n.z));

        if (distToFinal > 0.22) {
          hasMoveTarget = true;

          // Dynamic Pure-Pursuit Look-Ahead scales smoothly with speed (0.85m walk -> 1.35m run)
          const lookAhead = clamp(0.85 + Math.max(0, (n.cmdSpeed || baseWalkSpd) - baseWalkSpd) * 0.28, 0.85, 1.40);
          const targetArc = Math.min(poly.totalLen, n.actualProgress + lookAhead);
          const aimPt = samplePolylineAtArc(poly, targetArc);
          const toX = aimPt[0] - n.x;
          const toZ = aimPt[1] - n.z;
          const toLen = Math.hypot(toX, toZ);
          if (toLen > 1e-4) {
            dirX = toX / toLen;
            dirZ = toZ / toLen;
          } else {
            dirX = localProj.tangentX;
            dirZ = localProj.tangentZ;
          }

          // Adaptive Speed Controller (Hysteresis Deadband + Filtered PD)
          if (n.commsLost) {
            // In blackout/comms loss: cruise smoothly at normal walk speed along known route (NEVER accelerate blindly!)
            targetSpeed = baseWalkSpd;
            n.catchupActive = false;
          } else {
            const absErr = Math.abs(rawErr);
            if (!n.catchupActive && absErr > CATCHUP_CONFIG.DEADBAND_M) {
              n.catchupActive = true;
            } else if (n.catchupActive && absErr <= CATCHUP_CONFIG.DEADBAND_EXIT_M) {
              n.catchupActive = false;
            }

            let errEff = 0;
            if (n.catchupActive) {
              // While active, drive error cleanly all the way down to DEADBAND_EXIT_M (zero steady-state offset!)
              errEff = Math.sign(rawErr) * Math.max(0, absErr - CATCHUP_CONFIG.DEADBAND_EXIT_M * 0.5);
            }
            const uPD = n.catchupActive
              ? (CATCHUP_CONFIG.KP * errEff + CATCHUP_CONFIG.KD * n.dErrFilt)
              : 0;
            targetSpeed = clamp(
              baseWalkSpd + uPD,
              baseWalkSpd * CATCHUP_CONFIG.MIN_SPEED_RATIO,
              maxCatchupSpd
            );
          }

          // Smooth kinematic braking near final route destination (prevents overshoot even from a run!)
          const brakeZone = Math.max(1.35, (n.cmdSpeed * n.cmdSpeed) / (2 * CATCHUP_CONFIG.BRAKE_DECEL_MPS2) + 0.35);
          if (distToFinal < brakeZone) {
            const vBrake = Math.sqrt(Math.max(0.08, 2 * CATCHUP_CONFIG.BRAKE_DECEL_MPS2 * distToFinal));
            targetSpeed = Math.min(targetSpeed, clamp(vBrake, baseWalkSpd * 0.30, maxCatchupSpd));
          }
        } else {
          // Reached end of current route
          n.progressError = 0;
          n.dErrFilt = 0;
        }
      } else if (distToSrv > 0.32) {
        // === B. Route empty/ended or posture target far away: controlled continuous approach (ZERO teleport!) ===
        hasMoveTarget = true;
        dirX = (n.srvX - n.x) / distToSrv;
        dirZ = (n.srvZ - n.z) / distToSrv;
        distToFinal = distToSrv;

        // Track radial progress error smoothly
        const rawErr = distToSrv;
        const rawDErr = (rawErr - (n.prevProgressError ?? rawErr)) / safeDt;
        const dAlpha = 1 - Math.exp(-safeDt / CATCHUP_CONFIG.DERIV_TAU_S);
        n.dErrFilt = (n.dErrFilt || 0) + (clamp(rawDErr, -8.0, 8.0) - (n.dErrFilt || 0)) * dAlpha;
        n.prevProgressError = rawErr;
        n.progressError = rawErr;

        const errEff = Math.max(0, rawErr - CATCHUP_CONFIG.DEADBAND_M);
        const uPD = CATCHUP_CONFIG.KP * errEff + CATCHUP_CONFIG.KD * n.dErrFilt;
        // Slightly more conservative ceiling when off-route to keep obstacle negotiation safe
        const offRouteMax = Math.min(maxCatchupSpd, baseWalkSpd * 1.85);
        targetSpeed = clamp(baseWalkSpd + uPD, baseWalkSpd * 0.40, offRouteMax);

        const brakeZone = Math.max(1.25, (n.cmdSpeed * n.cmdSpeed) / (2 * CATCHUP_CONFIG.BRAKE_DECEL_MPS2) + 0.25);
        if (distToFinal < brakeZone) {
          const vBrake = Math.sqrt(Math.max(0.06, 2 * CATCHUP_CONFIG.BRAKE_DECEL_MPS2 * distToFinal));
          targetSpeed = Math.min(targetSpeed, clamp(vBrake, baseWalkSpd * 0.28, offRouteMax));
        }

        if (distToSrv > 1.8 && n.route.length === 0) {
          recordDiagnosticEvent(n, 'out_of_route_approach', `dist=${distToSrv.toFixed(2)}m`);
        }
      }
    }

    // -----------------------------------------------------------------------
    // 4. Obstacle / Blocked Guard (NEVER accelerate into a wall or obstacle!)
    // -----------------------------------------------------------------------
    if (n.evadeHoldTimer > 0) n.evadeHoldTimer = Math.max(0, n.evadeHoldTimer - safeDt);

    if (n.blockedAwaitingReplan) {
      // Latched halt against impassable obstacle: stay stopped until server issues a new route!
      targetSpeed = 0;
      hasMoveTarget = false;
      n.blocked = true;
    } else if (hasMoveTarget && (n.blocked || n.evadeHoldTimer > 0)) {
      if (n.blockedTimer >= CATCHUP_CONFIG.BLOCKED_GIVEUP_S) {
        // Dead-end / stuck despite tangential bypass attempt: halt and await server replan!
        n.blocked = true;
        n.blockedAwaitingReplan = true;
        targetSpeed = 0;
        hasMoveTarget = false;
        recordDiagnosticEvent(n, 'blocked_awaiting_replan', `timer=${n.blockedTimer.toFixed(2)}s`);
      } else {
        // Consistent tangential bypass around obstacle at controlled speed (NO push inward into wall!)
        const nx = n.blockedNormalX, nz = n.blockedNormalZ;
        if (Math.hypot(nx, nz) > 0.1) {
          const sgn = n.evadeSide || 1;
          const tx = -nz * sgn;
          const tz = nx * sgn;
          // Pure tangent + slight outward clearance along wall normal so NPC slides cleanly past corner!
          dirX = tx * 0.94 + nx * 0.22;
          dirZ = tz * 0.94 + nz * 0.22;
          const dl = Math.hypot(dirX, dirZ) || 1;
          dirX /= dl; dirZ /= dl;
        }
        targetSpeed = Math.min(targetSpeed, baseWalkSpd * 0.78);
      }
    }

    // Predictive Velocity-Obstacle (TTC) steering around player & peer NPCs
    if (hasMoveTarget) {
      const peers = [];
      if (player) {
        peers.push({
          id: -1, isPlayer: true,
          x: player.x, y: player.y || 0, z: player.z,
          vx: player.vx || 0, vz: player.vz || 0,
        });
      }
      for (const other of npcs) {
        if (other.id !== n.id && !other.seated && !other.lying) {
          peers.push(other);
        }
      }
      if (peers.length > 0) {
        const coord = computePredictiveAgentCoordination(n, dirX, dirZ, targetSpeed, peers, 2.0, 2.0);
        if (coord.active) {
          dirX = coord.steerX;
          dirZ = coord.steerZ;
          targetSpeed *= coord.speedScale;
        }
      }
    }

    // -----------------------------------------------------------------------
    // 5. Smooth Heading Rotation + Turn-Speed Coupling (No impossible turns!)
    // -----------------------------------------------------------------------
    const desiredYaw = hasMoveTarget ? Math.atan2(dirX, -dirZ) : n.srvYaw;
    const yawDiff = wrapAngle(desiredYaw - n.yaw);
    // Slightly gentler yaw limit during route transitions to guarantee organic curve entry
    const turnRateCap = (n.routeBlendTimer > 0)
      ? (CATCHUP_CONFIG.MAX_TURN_RATE_RAD * 0.78)
      : CATCHUP_CONFIG.MAX_TURN_RATE_RAD;
    const maxTurnStep = turnRateCap * safeDt;
    const smoothTurn = yawDiff * (1 - Math.exp(-7.5 * safeDt));
    n.yaw = wrapAngle(n.yaw + clamp(smoothTurn, -maxTurnStep, maxTurnStep));

    if (hasMoveTarget) {
      const postYawDiff = Math.abs(wrapAngle(desiredYaw - n.yaw));
      // Slow naturally in tight corners so feet never skate sideways!
      const align = clamp(Math.cos(postYawDiff), 0.35, 1.0);
      targetSpeed *= align;
    } else {
      targetSpeed = 0;
    }

    // -----------------------------------------------------------------------
    // 6. 3rd-Order Kinematic Speed Limiter (Bounded Speed, Accel, Decel, Jerk!)
    // -----------------------------------------------------------------------
    const speedErr = targetSpeed - (n.cmdSpeed || 0);
    const desiredAccel = clamp(
      speedErr / 0.22,
      -CATCHUP_CONFIG.MAX_DECEL_MPS2,
      CATCHUP_CONFIG.MAX_ACCEL_MPS2
    );
    const maxAccelDelta = CATCHUP_CONFIG.MAX_JERK_MPS3 * safeDt;
    n.cmdAccel = clamp(
      (n.cmdAccel || 0) + clamp(desiredAccel - (n.cmdAccel || 0), -maxAccelDelta, maxAccelDelta),
      -CATCHUP_CONFIG.MAX_DECEL_MPS2,
      CATCHUP_CONFIG.MAX_ACCEL_MPS2
    );
    n.cmdSpeed = clamp((n.cmdSpeed || 0) + n.cmdAccel * safeDt, 0, maxCatchupSpd);
    if (!hasMoveTarget && n.cmdSpeed < 0.025) {
      n.cmdSpeed = 0;
      n.cmdAccel = 0;
    }

    // Apply bounded heading-aligned velocity (smoothly follows body heading!)
    const moveDirX = Math.sin(n.yaw);
    const moveDirZ = -Math.cos(n.yaw);
    const desiredVx = moveDirX * n.cmdSpeed;
    const desiredVz = moveDirZ * n.cmdSpeed;

    // Velocity vector tracks commanded heading smoothly without jumping magnitude
    const vBlend = 1 - Math.exp(-14.0 * safeDt);
    n.vx += (desiredVx - n.vx) * vBlend;
    n.vz += (desiredVz - n.vz) * vBlend;
    const vMag = Math.hypot(n.vx, n.vz);
    if (vMag > maxCatchupSpd) {
      n.vx *= maxCatchupSpd / vMag;
      n.vz *= maxCatchupSpd / vMag;
    }
    if (!hasMoveTarget && vMag < 0.02) {
      n.vx = 0; n.vz = 0;
    }

    // -----------------------------------------------------------------------
    // 7. Integrate Locomotion FIRST, then Resolve Collisions SEPARATELY
    // -----------------------------------------------------------------------
    const preColX = n.x + n.vx * safeDt;
    const preColZ = n.z + n.vz * safeDt;
    n.lastLocomotionStep = Math.hypot(preColX - oldX, preColZ - oldZ);

    n.x = preColX;
    n.z = preColZ;
    const col = resolveNpcSolidCollisions(n, sceneData);
    // Hard non-overlap safety layer against Player & active peer NPCs (never clips through characters!)
    if (!n.seated && !n.lying) {
      const hardPeers = [];
      if (player) hardPeers.push({ id: -1, isPlayer: true, x: player.x, y: player.y || 0, z: player.z });
      for (const other of npcs) {
        if (other.id !== n.id && !other.seated && !other.lying) hardPeers.push(other);
      }
      if (hardPeers.length > 0) {
        enforceHardAgentSeparation(n, hardPeers, null);
        resolveNpcSolidCollisions(n, sceneData);
      }
    }
    n.lastCollisionPush = col.pushDist;
    resolveNpcGroundY(n, sceneData, safeDt);

    // Update Blocked Detector (compares actual physical displacement + net goal progress!)
    if (!n.blockedAwaitingReplan) {
      const netDisp = Math.hypot(n.x - oldX, n.z - oldZ);
      const wantMove = hasMoveTarget && targetSpeed > 0.30;
      const lowProgress = wantMove && (netDisp < Math.max(0.18, targetSpeed * 0.25) * safeDt);
      const wallOpposing = col.pushed && wantMove && ((col.normalX * moveDirX + col.normalZ * moveDirZ) < -0.20);

      // Net goal-progress watchdog: catches U-shaped dead-ends where NPC bounces off walls without advancing!
      if (hasMoveTarget && distToFinal > 0.45) {
        if (n.bestDistToFinal == null || !Number.isFinite(n.bestDistToFinal)) {
          n.bestDistToFinal = distToFinal;
          n.progressStuckTimer = 0;
        } else if (distToFinal < n.bestDistToFinal - CATCHUP_CONFIG.STUCK_PROGRESS_MIN_M) {
          n.bestDistToFinal = distToFinal;
          n.progressStuckTimer = 0;
        } else {
          n.progressStuckTimer = (n.progressStuckTimer || 0) + safeDt;
          if (n.progressStuckTimer >= CATCHUP_CONFIG.STUCK_PROGRESS_WINDOW_S) {
            n.blocked = true;
            n.blockedAwaitingReplan = true;
            if (n.catchupDiagnostics) n.catchupDiagnostics.blockedCount++;
            recordDiagnosticEvent(n, 'blocked_awaiting_replan', `no_net_progress=${n.progressStuckTimer.toFixed(2)}s`);
          }
        }
      } else {
        n.progressStuckTimer = 0;
        n.bestDistToFinal = Infinity;
      }

      if (wallOpposing || lowProgress) {
        n.blockedTimer = (n.blockedTimer || 0) + safeDt;
        if (col.pushed) {
          const prevDot = col.normalX * (n.blockedNormalX || 0) + col.normalZ * (n.blockedNormalZ || 0);
          if (n.evadeHoldTimer <= 0 || prevDot > 0.5) {
            n.blockedNormalX = col.normalX;
            n.blockedNormalZ = col.normalZ;
          }
        }
        if (n.blockedTimer >= CATCHUP_CONFIG.BLOCKED_TRIGGER_S && !n.blocked) {
          n.blocked = true;
          n.evadeHoldTimer = CATCHUP_CONFIG.EVADE_HOLD_S;
          n.evadeAnchorX = n.x;
          n.evadeAnchorZ = n.z;
          // Choose tangential side consistent with route goal (deterministic +1 on exact head-on symmetry)
          const t1x = -n.blockedNormalZ, t1z = n.blockedNormalX;
          const dotGoal = t1x * dirX + t1z * dirZ;
          n.evadeSide = (dotGoal < -0.05) ? -1 : 1;
          if (n.catchupDiagnostics) n.catchupDiagnostics.blockedCount++;
          recordDiagnosticEvent(n, 'obstacle_blocked', `push=${col.pushDist.toFixed(4)}m`);
        }
      } else if (n.evadeHoldTimer > 0) {
        // Moving tangentially during bypass: check if we made real lateral/forward clearance (>0.95m from anchor)
        const cleared = Math.hypot(n.x - (n.evadeAnchorX ?? n.x), n.z - (n.evadeAnchorZ ?? n.z));
        if (cleared > 0.95) {
          n.blocked = false;
          n.blockedTimer = 0;
          n.evadeHoldTimer = 0;
        }
      } else if (!col.pushed) {
        n.blockedTimer = Math.max(0, (n.blockedTimer || 0) - safeDt * 1.5);
        if (n.blockedTimer <= 0.05) {
          n.blocked = false;
        }
      }
    }

    // -----------------------------------------------------------------------
    // 8. Post-Collision Kinematics for Procedural Animation (Bounded!)
    // -----------------------------------------------------------------------
    let actVx = (n.x - oldX) / safeDt;
    const actVy = (n.y - oldY) / safeDt;
    let actVz = (n.z - oldZ) / safeDt;
    let hSpd = Math.hypot(actVx, actVz);
    if (hSpd > maxCatchupSpd) {
      actVx *= maxCatchupSpd / hSpd;
      actVz *= maxCatchupSpd / hSpd;
      hSpd = maxCatchupSpd;
    }
    n.vx = actVx; n.vy = actVy; n.vz = actVz;
    // Synchronize cmdSpeed downward if collision absorbed forward momentum (never wind up cmdSpeed into wall!)
    if (col.pushed && hSpd < n.cmdSpeed) {
      n.cmdSpeed = hSpd;
      n.cmdAccel = Math.min(0, n.cmdAccel);
    }

    n.localSpeed = hSpd;
    n.gaitRegime = n.blocked
      ? 'blocked_evade'
      : classifyGaitRegime(hSpd, baseWalkSpd, n.cmdAccel);

    const instAng = wrapAngle(n.yaw - oldYaw) / safeDt;
    n.angVel += (instAng - n.angVel) * (1 - Math.exp(-10.0 * safeDt));
    const instAcc = clamp((hSpd - prevSpd) / safeDt, -CATCHUP_CONFIG.MAX_DECEL_MPS2, CATCHUP_CONFIG.MAX_ACCEL_MPS2);
    n.accelFwd += (instAcc - n.accelFwd) * (1 - Math.exp(-8.0 * safeDt));
    const instSlope = (hSpd > 0.14) ? clamp(actVy / hSpd, -0.5, 0.5) : 0;
    n.slope += (instSlope - n.slope) * (1 - Math.exp(-8.0 * safeDt));
  }

  // Pairwise soft separation so walking NPCs never pass through each other
  for (let i = 0; i < npcs.length; i++) {
    const a = npcs[i];
    if (a.seated || a.lying || a.postureExitTimer > 0) continue;
    for (let j = i + 1; j < npcs.length; j++) {
      const b = npcs[j];
      if (b.seated || b.lying || b.postureExitTimer > 0) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const minSep = 0.76;
      const d2 = dx * dx + dz * dz;
      if (d2 < minSep * minSep && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = Math.min((minSep - d) * 0.25, CATCHUP_CONFIG.COLLISION_PUSH_CAP_M);
        const nx = dx / d, nz = dz / d;
        a.x -= nx * push; a.z -= nz * push;
        b.x += nx * push; b.z += nz * push;
        a.lastCollisionPush += push;
        b.lastCollisionPush += push;
      }
    }
  }
}

/**
 * Feeds the silky-smooth 120Hz local velocity directly into each NPC's procedural animation controller!
 */
export function stepNpcsProceduralAnimation(npcs, dt, player, stepLocomotionController) {
  for (const n of npcs) {
    if (!n.loco) continue;

    // Gaze look-at toward player when within 6m and mostly in front
    let lookYaw = 0, lookPitch = 0;
    if (player && !n.lying) {
      const dxP = player.x - n.x;
      const dzP = player.z - n.z;
      const distP = Math.hypot(dxP, dzP);
      if (distP > 0.25 && distP < 6.0) {
        const worldAngle = Math.atan2(dxP, -dzP);
        const relYaw = wrapAngle(worldAngle - n.yaw);
        if (Math.abs(relYaw) < 1.35) {
          lookYaw = clamp(-relYaw * 0.78, -0.72, 0.72);
          const dyEye = (player.y + player.eyeSmoothY) - (n.y + 1.34);
          lookPitch = clamp(Math.atan2(dyEye, distP) * 0.65, -0.32, 0.32);
        }
      }
    }

    stepLocomotionController(n.loco, {
      speed: n.localSpeed || 0,
      angularVel: n.angVel || 0,
      accelFwd: n.accelFwd || 0,
      groundSlope: n.slope || 0,
      sitting: n.seated && !n.lying,
      lying: n.lying,
      lookYaw,
      lookPitch,
    }, dt);

    n.walkPhase = n.loco.walkPhase;
    n.idlePhase = n.loco.time;
  }
}
