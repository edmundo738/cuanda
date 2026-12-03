// Cúanda Engine — 120Hz Client-Predicted Continuous NPC Locomotion & Smooth Reconciliation
// Architecture:
//   1. C++20 Server is the authoritative Brain (Utility AI, A* pathfinding, tasks, slots, world items).
//   2. Client runs continuous 120Hz local locomotion along the server's planned A* route — JUST LIKE THE PLAYER —
//      completely immune to HTTP round-trip latency (even 300-1000ms RTT!). Zero freezes, zero turn-based steps, zero teleports!
//   3. Procedural Animation (legs, knees, pelvis, arms, banking, gaze) adapts purely to this silky-smooth local velocity.

import { entityAABB, rampHeightAt } from './math.js?v=4.0';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function wrapAngle(a) {
  while (a >  Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Ingests an authoritative /api/scene or /api/sync NPC snapshot WITHOUT ever interrupting or snapping smooth local walk!
 */
export function ingestNpcServerSnapshot(npcs, srvNpcs, createLocomotionController) {
  if (!Array.isArray(srvNpcs)) return npcs;

  if (npcs.length !== srvNpcs.length) {
    return srvNpcs.map((n, idx) => {
      const vel = Array.isArray(n.vel) ? n.vel : [0, 0, 0];
      const route = Array.isArray(n.route) ? n.route.map((pt) => [pt[0], pt[1]]) : [];
      return {
        id: n.id, actor_id: n.actor_id || '', name: n.name, role: n.role,
        // Local 120Hz continuous state (just like the player!)
        x: n.pos[0], y: n.pos[1], z: n.pos[2],
        vx: vel[0] || 0, vy: vel[1] || 0, vz: vel[2] || 0,
        yaw: n.yaw || 0,
        angVel: 0, accelFwd: 0, slope: 0, localSpeed: Math.hypot(vel[0] || 0, vel[2] || 0),
        walkSpeed: n.walk_speed || 1.62,
        // Server authoritative brain state (soft reconciliation reference)
        srvX: n.pos[0], srvY: n.pos[1], srvZ: n.pos[2],
        srvVx: vel[0] || 0, srvVy: vel[1] || 0, srvVz: vel[2] || 0,
        srvYaw: n.yaw || 0,
        route,
        routeIdx: 0,
        routeGoal: route.length ? route[route.length - 1] : null,
        // Metadata & task state
        shirt: n.shirt, pants: n.pants, skin: n.skin,
        speech: n.speech || '', state: (n.state_name || 'WALKING').toLowerCase(),
        mood: n.mood || 'Contente', taskLabel: n.task_label || '',
        heldEntityId: n.held_entity_id || '',
        reachTimer: n.reach_timer || 0,
        waveTimer: n.wave_timer || 0,
        walkPhase: 0, idlePhase: 0,
        seated: Boolean(n.seated), lying: Boolean(n.lying),
        standUpGrace: 0,
        needs: n.needs || { energy: 85, social: 65, curiosity: 55, comfort: 72 },
        loco: createLocomotionController(idx * 1.9 + 0.5),
      };
    });
  }

  for (let i = 0; i < srvNpcs.length; i++) {
    const s = srvNpcs[i], n = npcs[i];
    const vel = Array.isArray(s.vel) ? s.vel : [0, 0, 0];
    const newRoute = Array.isArray(s.route) ? s.route.map((pt) => [pt[0], pt[1]]) : [];
    const newGoal = newRoute.length ? newRoute[newRoute.length - 1] : null;

    n.srvX = s.pos[0]; n.srvY = s.pos[1]; n.srvZ = s.pos[2];
    n.srvVx = vel[0] || 0; n.srvVy = vel[1] || 0; n.srvVz = vel[2] || 0;
    n.srvYaw = s.yaw || 0;
    if (s.walk_speed) n.walkSpeed = s.walk_speed;

    // Only replace local route if destination meaningfully changed (prevents mid-stride hiccups!)
    if (newRoute.length > 0) {
      const sameGoal = n.routeGoal && newGoal &&
        Math.hypot(newGoal[0] - n.routeGoal[0], newGoal[1] - n.routeGoal[1]) < 0.38;
      if (!sameGoal || n.route.length === 0) {
        n.route = newRoute;
        n.routeGoal = newGoal;
        // Start from the closest forward waypoint so we don't turn backward!
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let k = 0; k < newRoute.length; k++) {
          const d = Math.hypot(newRoute[k][0] - n.x, newRoute[k][1] - n.z);
          if (d < bestDist) { bestDist = d; bestIdx = k; }
        }
        // If already very close to bestIdx and there's a next waypoint, target the next one!
        if (bestDist < 0.55 && bestIdx + 1 < newRoute.length) bestIdx++;
        n.routeIdx = bestIdx;
      }
    } else if ((s.state_name || '').toLowerCase() !== 'walking') {
      n.route = [];
      n.routeGoal = null;
      n.routeIdx = 0;
    }

    // Extreme hard-teleport guard ONLY (e.g., player pressed Scene Reset > 4.5m away)
    const drift = Math.hypot(n.srvX - n.x, n.srvZ - n.z);
    if (drift > 4.5) {
      n.x = n.srvX; n.y = n.srvY; n.z = n.srvZ;
      n.vx = n.srvVx; n.vz = n.srvVz;
    }

    const wasPosture = (n.seated || n.lying);
    const isPosture = (Boolean(s.seated) || Boolean(s.lying));
    if (wasPosture && !isPosture) {
      // Standing up from chair/bed: brief grace period so furniture AABB never pops the NPC sideways!
      n.standUpGrace = 0.55;
    }
    n.seated = Boolean(s.seated);
    n.lying = Boolean(s.lying);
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
 * Resolves solid world collisions locally (identical to C++20 NpcSystem::resolve_solid_collisions)
 * so client-predicted continuous walking NEVER clips through walls, tables, or furniture!
 */
function resolveNpcSolidCollisions(n, sceneData) {
  if (!sceneData || n.seated || n.lying) return;
  const minR = 0.36;
  for (const e of sceneData.entities) {
    if (!e.solid) continue;
    if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' ||
        e.tag === 'stairs' || e.tag === 'stairs_top' || e.tag === 'ramp') continue;
    if (e.kind === 4) continue; // Ramp
    if (e.kind === 2 && e.state_open) continue; // Open door
    if ((n.standUpGrace || 0) > 0 && (e.kind === 6 || e.kind === 7)) continue; // Chair/Bed stand-up grace!

    const b = entityAABB(e);
    if (b[4] <= n.y + 0.25 || b[1] >= n.y + 1.85) continue;

    const cx = clamp(n.x, b[0], b[3]);
    const cz = clamp(n.z, b[2], b[5]);
    const dx = n.x - cx;
    const dz = n.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < minR * minR) {
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = Math.min(minR - d, 0.015);
        n.x += (dx / d) * push;
        n.z += (dz / d) * push;
      } else {
        const pL = n.x - b[0], pR = b[3] - n.x, pB = n.z - b[2], pF = b[5] - n.z;
        const m = Math.min(pL, pR, pB, pF);
        const push = 0.015;
        if (m === pL) n.x -= push;
        else if (m === pR) n.x += push;
        else if (m === pB) n.z -= push;
        else n.z += push;
      }
    }
  }
  n.x = clamp(n.x, -18.3, 18.3);
  n.z = clamp(n.z, -18.3, 18.3);
}

/**
 * Smooth continuous ground, ramp, sidewalk & stair elevation (identical to player/C++20!)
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
 * Steps ALL NPCs at 120Hz (inside the exact same FIXED_DT loop as the player!)
 * Pure continuous local movement FIRST — zero network stalls, zero jumps, zero turn-based feel!
 */
export function stepNpcsLocalPhysics(npcs, dt, sceneData, player) {
  if (!npcs || npcs.length === 0) return;

  for (const n of npcs) {
    if (n.standUpGrace > 0) n.standUpGrace = Math.max(0, n.standUpGrace - dt);

    // 1. Seated / Lying posture: smooth human-speed glide onto chair/bed (ZERO snap or teleport!)
    if (n.seated || n.lying) {
      const dx = n.srvX - n.x, dy = n.srvY - n.y, dz = n.srvZ - n.z;
      const d = Math.hypot(dx, dz);
      const maxStep = 2.0 * dt;
      if (d > 0.002) {
        const s = Math.min(d, maxStep) / d;
        n.x += dx * s;
        n.z += dz * s;
      }
      n.y += dy * (1 - Math.exp(-8.0 * dt));
      n.yaw += wrapAngle(n.srvYaw - n.yaw) * (1 - Math.exp(-8.0 * dt));
      n.vx = 0; n.vy = 0; n.vz = 0;
      n.localSpeed = 0;
      n.angVel = 0;
      n.accelFwd = 0;
      n.slope = 0;
      continue;
    }

    const oldX = n.x, oldY = n.y, oldZ = n.z, oldYaw = n.yaw;
    const prevSpd = n.localSpeed || 0;
    const baseWalkSpd = n.walkSpeed || 1.62;

    let desiredVx = 0;
    let desiredVz = 0;
    let targetYaw = n.srvYaw;
    let hasMoveTarget = false;

    const srvSpd = Math.hypot(n.srvVx || 0, n.srvVz || 0);
    const wantsWalk = (n.state === 'walking') || (n.route && n.routeIdx < n.route.length && srvSpd > 0.15);

    if (wantsWalk) {
      // Follow planned A* route locally with Pure-Pursuit Look-Ahead!
      let steerX = n.srvX + (n.srvVx || 0) * 0.65;
      let steerZ = n.srvZ + (n.srvVz || 0) * 0.65;
      let distToFinal = Math.hypot(steerX - n.x, steerZ - n.z);

      if (n.route && n.route.length > 0) {
        // Advance passed intermediate waypoints continuously
        while (n.routeIdx + 1 < n.route.length) {
          const wp = n.route[n.routeIdx];
          if (Math.hypot(wp[0] - n.x, wp[1] - n.z) < 0.62) n.routeIdx++;
          else break;
        }
        const curWp = n.route[Math.min(n.routeIdx, n.route.length - 1)];
        const lastWp = n.route[n.route.length - 1];
        distToFinal = Math.hypot(lastWp[0] - n.x, lastWp[1] - n.z);

        // Pure-Pursuit Look-Ahead (0.85m along polyline for organic curved trajectories!)
        steerX = curWp[0];
        steerZ = curWp[1];
        const segD = Math.hypot(steerX - n.x, steerZ - n.z);
        if (n.routeIdx + 1 < n.route.length && segD < 0.85) {
          const nxt = n.route[n.routeIdx + 1];
          const nx = nxt[0] - steerX, nz = nxt[1] - steerZ;
          const nlen = Math.hypot(nx, nz);
          if (nlen > 0.01) {
            const rem = Math.min(nlen, 0.85 - segD);
            steerX += (nx / nlen) * rem;
            steerZ += (nz / nlen) * rem;
          }
        }
      }

      const toX = steerX - n.x;
      const toZ = steerZ - n.z;
      const dist = Math.hypot(toX, toZ);

      if (dist > 0.18 && distToFinal > 0.22) {
        hasMoveTarget = true;
        let dirX = toX / dist;
        let dirZ = toZ / dist;

        // Smooth arrival deceleration on final 1.3m
        let spd = baseWalkSpd;
        if (distToFinal < 1.30) {
          spd *= clamp(0.32 + 0.68 * (distToFinal / 1.30), 0.32, 1.0);
        }

        // Invisible elastic speed reconciliation against server position (NEVER freezes or teleports!)
        const errX = n.srvX - n.x;
        const errZ = n.srvZ - n.z;
        const errLen = Math.hypot(errX, errZ);
        if (errLen > 0.20) {
          const along = errX * dirX + errZ * dirZ; // + if server is ahead of us, - if behind
          // Gently speed up (+18% max) or slow down (-15% max) along path to stay naturally synced
          const speedMod = clamp(1.0 + along * 0.14, 0.85, 1.18);
          spd *= speedMod;
          // Tiny cross-track nudge if off-line (capped very low so motion stays 100% silky!)
          const cross = Math.min(0.28, errLen * 0.22);
          dirX += (errX / errLen) * cross * 0.35;
          dirZ += (errZ / errLen) * cross * 0.35;
          const dl = Math.hypot(dirX, dirZ) || 1;
          dirX /= dl; dirZ /= dl;
        }

        // Gentle personal-space tangential steering around player & other NPCs
        let avX = 0, avZ = 0;
        const avoid = (ox, oz, minD, wt) => {
          const ax = n.x - ox, az = n.z - oz;
          const d = Math.hypot(ax, az);
          if (d > 0.02 && d < minD) {
            const s = ((minD - d) / minD) * wt;
            const nx = ax / d, nz = az / d;
            avX += (nx * 0.70 - nz * 0.55) * s;
            avZ += (nz * 0.70 + nx * 0.55) * s;
          }
        };
        if (player) avoid(player.x, player.z, 1.10, 1.15);
        for (const other of npcs) {
          if (other.id !== n.id && !other.seated && !other.lying) {
            avoid(other.x, other.z, 1.05, 1.25);
          }
        }

        desiredVx = dirX * spd + avX;
        desiredVz = dirZ * spd + avZ;
        const dSpd = Math.hypot(desiredVx, desiredVz);
        if (dSpd > baseWalkSpd * 1.18) {
          desiredVx *= (baseWalkSpd * 1.18) / dSpd;
          desiredVz *= (baseWalkSpd * 1.18) / dSpd;
        }

        if (dSpd > 0.10) {
          targetYaw = Math.atan2(desiredVx, -desiredVz);
          const yawDiff = wrapAngle(targetYaw - n.yaw);
          // Natural human turn-speed coupling: slow gently in tight corners so feet never skate sideways!
          const align = clamp(Math.cos(yawDiff), 0.38, 1.0);
          desiredVx *= align;
          desiredVz *= align;
        }
      }
    } else {
      // Idle / ReactPlayer / Socializing / UsingObject: gentle final drift to exact server spot if >0.35m away
      const errX = n.srvX - n.x;
      const errZ = n.srvZ - n.z;
      const errD = Math.hypot(errX, errZ);
      if (errD > 0.35 && errD < 3.0) {
        hasMoveTarget = true;
        const settleSpd = clamp(errD * 1.1, 0.35, baseWalkSpd * 0.75);
        desiredVx = (errX / errD) * settleSpd;
        desiredVz = (errZ / errD) * settleSpd;
        targetYaw = Math.atan2(desiredVx, -desiredVz);
      }
    }

    // Smooth inertial velocity update (IDENTICAL philosophy to player's 120Hz smooth physics!)
    const desiredSpd = Math.hypot(desiredVx, desiredVz);
    const accelRate = hasMoveTarget ? (desiredSpd > prevSpd ? 4.2 : 6.0) : 6.8;
    const vAlpha = 1 - Math.exp(-accelRate * dt);
    n.vx += (desiredVx - n.vx) * vAlpha;
    n.vz += (desiredVz - n.vz) * vAlpha;
    if (!hasMoveTarget && Math.hypot(n.vx, n.vz) < 0.025) {
      n.vx = 0; n.vz = 0;
    }

    // Smooth rate-limited heading rotation (NO robotic snaps!)
    const yawDiff = wrapAngle(targetYaw - n.yaw);
    const maxTurn = 4.6 * dt;
    const smoothTurn = yawDiff * (1 - Math.exp(-7.5 * dt));
    n.yaw = wrapAngle(n.yaw + clamp(smoothTurn, -maxTurn, maxTurn));

    // Integrate continuous position + collisions + ground elevation
    n.x += n.vx * dt;
    n.z += n.vz * dt;
    resolveNpcSolidCollisions(n, sceneData);
    resolveNpcGroundY(n, sceneData, dt);

    // True post-collision continuous kinematics for procedural animation (clamped to human speed so depenetration NEVER spikes velocity!)
    let actVx = (n.x - oldX) / Math.max(0.0005, dt);
    const actVy = (n.y - oldY) / Math.max(0.0005, dt);
    let actVz = (n.z - oldZ) / Math.max(0.0005, dt);
    let hSpd = Math.hypot(actVx, actVz);
    const maxPhysSpd = baseWalkSpd * 1.25;
    if (hSpd > maxPhysSpd) {
      actVx *= maxPhysSpd / hSpd;
      actVz *= maxPhysSpd / hSpd;
      hSpd = maxPhysSpd;
    }
    n.vx = actVx; n.vy = actVy; n.vz = actVz;

    n.localSpeed = hSpd;
    const instAng = wrapAngle(n.yaw - oldYaw) / Math.max(0.0005, dt);
    n.angVel += (instAng - n.angVel) * (1 - Math.exp(-10.0 * dt));
    const instAcc = clamp((hSpd - prevSpd) / Math.max(0.0005, dt), -4.0, 4.0);
    n.accelFwd += (instAcc - n.accelFwd) * (1 - Math.exp(-8.0 * dt));
    const instSlope = (hSpd > 0.14) ? clamp(actVy / hSpd, -0.5, 0.5) : 0;
    n.slope += (instSlope - n.slope) * (1 - Math.exp(-8.0 * dt));
  }

  // Pairwise soft separation so walking NPCs never pass through each other
  for (let i = 0; i < npcs.length; i++) {
    const a = npcs[i];
    if (a.seated || a.lying) continue;
    for (let j = i + 1; j < npcs.length; j++) {
      const b = npcs[j];
      if (b.seated || b.lying) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const minSep = 0.76;
      const d2 = dx * dx + dz * dz;
      if (d2 < minSep * minSep && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = (minSep - d) * 0.25;
        const nx = dx / d, nz = dz / d;
        a.x -= nx * push; a.z -= nz * push;
        b.x += nx * push; b.z += nz * push;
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
