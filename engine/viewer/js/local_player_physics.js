// Shared local movement and collision core extracted from the existing WebGL viewer.
// It is client-side prediction, not the C++ authoritative physics. Both viewers
// use the same implementation to avoid separate collision rules.
import {entityAABB, rampFootprintHeight, isInsideRampSolid} from './math.js';

export const PLAYER_PHYSICS = {
    // Calibrated for smooth natural gait:
    //   WASD -> WALK (1.42 m/s -> calm 03# Walk ~0.95 cycles/s!)
    //   Shift -> JOG (2.85 m/s -> smooth 05# Jog) -> ramps smoothly into SPRINT (4.45 m/s -> #Run)
    GRAVITY: -22.0, WALK: 1.42, JOG: 2.85, SPRINT: 4.45, ACCEL: 20.0, AIR_ACCEL: 11.0, FRICTION: 12.5,
    JUMP: 7.9, STEP_H: 0.34, CLIMB_H: 0.34, COYOTE: 0.12, JBUF: 0.12, MANTLE_T: 0.0,
    RADIUS: 0.34, HEIGHT: 1.76, SKIN: 0.002, VERT_INSET: 0.008, INTERACT_RANGE: 3.0,
  };

export function createLocalPlayerPhysics({getScene, player, keys = new Set(), getDynamicProps = () => [], sampleTerrain = () => null, phys = PLAYER_PHYSICS}) {
  const PHYS = phys;
  // Shared solid, wedge and broad-phase collision queries.
  function isBlocking(e) {
    if (!e.solid || e.disabled) return false;
    if (e.kind === 2 && e.state_open) return false; // open Door
    if (e.kind === 4) return false; // Ramp uses sloped surface solver
    return true;
  }
  // Open-interval strict AABB overlap (eliminates wall/corner boundary-touch snagging!)
  function strictOverlap(a, b) {
    return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
  }
  // Pre-allocated spatial query buffers (Zero-GC, reentrancy-safe!)
  const _overlapCand = [];
  const _rampCand = [];
  const _axisCand = [];

  function findOverlap(box) {
    const sceneData = getScene();
    if (!sceneData) return null;
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(box[0] - 0.1, box[2] - 0.1, box[3] + 0.1, box[5] + 0.1, _overlapCand)
      : sceneData.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!isBlocking(e)) continue;
      if (strictOverlap(box, entityAABB(e))) return e;
    }
    return null;
  }

  function findRampBlock(x, y, z, radius = PHYS.RADIUS) {
    const sceneData = getScene();
    if (!sceneData) return null;
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(x - radius - 0.2, z - radius - 0.2, x + radius + 0.2, z + radius + 0.2, _rampCand)
      : sceneData.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.kind !== 4 || !e.solid || e.disabled) continue;
      if (isInsideRampSolid(e, x, y, z, radius, PHYS.HEIGHT, PHYS.STEP_H)) return e;
    }
    return null;
  }

  // Unified collision query for Player body (solid blocks + solid sloped ramp wedges)
  function collidesAt(x, y, z, radius = PHYS.RADIUS) {
    const sceneData = getScene();
    if (!sceneData) return false;
    const box = [x - radius, y + 0.03, z - radius,
                 x + radius, y + PHYS.HEIGHT - 0.02, z + radius];
    if (findOverlap(box)) return true;
    if (findRampBlock(x, y, z, radius)) return true;
    return false;
  }

  function depenetrateHorizontal() {
    const sceneData = getScene();
    if (!sceneData) return;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      let pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
                player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      const list = sceneData._spatialGrid
        ? sceneData._spatialGrid.queryAABB(pb[0] - 0.2, pb[2] - 0.2, pb[3] + 0.2, pb[5] + 0.2, _axisCand)
        : sceneData.entities;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let blocked = false;
        if (isBlocking(e)) {
          blocked = strictOverlap(pb, entityAABB(e));
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          blocked = isInsideRampSolid(e, player.x, player.y, player.z, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (!blocked) continue;
        const eb = entityAABB(e);
        const pL = pb[3] - eb[0], pR = eb[3] - pb[0], pB = pb[5] - eb[2], pF = eb[5] - pb[2];
        if (Math.min(pL, pR) < Math.min(pB, pF)) {
          player.x = (pL < pR) ? (eb[0] - PHYS.RADIUS - PHYS.SKIN) : (eb[3] + PHYS.RADIUS + PHYS.SKIN);
          player.vx = 0;
        } else {
          player.z = (pB < pF) ? (eb[2] - PHYS.RADIUS - PHYS.SKIN) : (eb[5] + PHYS.RADIUS + PHYS.SKIN);
          player.vz = 0;
        }
        moved = true;
        pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
              player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      }
      if (!moved) break;
    }
  }

  function resolveAxis(delta, isX) {
    const sceneData = getScene();
    if (Math.abs(delta) < 1e-6) return;
    const cx = isX ? player.x + delta : player.x;
    const cz = isX ? player.z : player.z + delta;
    const box = [cx - PHYS.RADIUS, player.y + 0.03, cz - PHYS.RADIUS,
                 cx + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, cz + PHYS.RADIUS];
    const hit = findOverlap(box);
    const rampHit = hit ? null : findRampBlock(cx, player.y, cz, PHYS.RADIUS);
    if (!hit && !rampHit) { player.x = cx; player.z = cz; return; }

    if (hit && player.grounded) {
      const topY = hit.pos[1] + hit.size[1];
      const dh = topY - player.y;
      if (dh > 0.01 && dh <= PHYS.STEP_H + 0.005) {
        const elev = [cx - PHYS.RADIUS, topY + PHYS.SKIN, cz - PHYS.RADIUS,
                      cx + PHYS.RADIUS, topY + PHYS.HEIGHT, cz + PHYS.RADIUS];
        if (!findOverlap(elev) && !findRampBlock(cx, topY + PHYS.SKIN, cz, PHYS.RADIUS)) {
          const oldY = player.y;
          player.x = cx; player.z = cz; player.y = topY;
          player.stepSmooth = Math.max(-0.26, Math.min(0, player.stepSmooth + (oldY - topY)));
          return;
        }
      }
    }

    // Exact face clamping against BOTH solid boxes AND solid ramp side wedges (spatial-hash accelerated!)
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(
          Math.min(player.x, cx) - PHYS.RADIUS - 0.25,
          Math.min(player.z, cz) - PHYS.RADIUS - 0.25,
          Math.max(player.x, cx) + PHYS.RADIUS + 0.25,
          Math.max(player.z, cz) + PHYS.RADIUS + 0.25,
          _axisCand
        )
      : sceneData.entities;
    if (isX) {
      let clamped = cx;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let hitE = false;
        const eb = entityAABB(e);
        if (isBlocking(e)) {
          const tb = [clamped - PHYS.RADIUS, player.y + 0.03, player.z - PHYS.RADIUS,
                      clamped + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
          hitE = strictOverlap(tb, eb);
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          hitE = isInsideRampSolid(e, clamped, player.y, player.z, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (hitE) {
          clamped = delta > 0 ? Math.min(clamped, eb[0] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[3] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.x = clamped; player.vx = 0;
    } else {
      let clamped = cz;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let hitE = false;
        const eb = entityAABB(e);
        if (isBlocking(e)) {
          const tb = [player.x - PHYS.RADIUS, player.y + 0.03, clamped - PHYS.RADIUS,
                      player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, clamped + PHYS.RADIUS];
          hitE = strictOverlap(tb, eb);
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          hitE = isInsideRampSolid(e, player.x, player.y, clamped, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (hitE) {
          clamped = delta > 0 ? Math.min(clamped, eb[2] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[5] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.z = clamped; player.vz = 0;
    }
  }

  function tryMantle() {
    // Explicit rule: no magical teleport-mantling onto tall blocks without a real climbing animation.
    // Walkable stairs (<= 0.34m) are handled continuously by STEP_H; taller obstacles require real Jump or navigation around.
    return false;
  }


  function stepMovement(dt, wx, wz, wl, sprint, jumpPressed) {
    const sceneData = getScene();
    if (!sceneData) return;
    if (player.grounded) player.coyote = PHYS.COYOTE;
    else player.coyote = Math.max(0, player.coyote - dt);
    if (jumpPressed) player.jbuf = PHYS.JBUF;
    else player.jbuf = Math.max(0, player.jbuf - dt);

    // Active Directional Roll physics: moves Ana continuously along rollDir (camera/WASD direction!)
    // instead of braking in place on frame 2!
    const isRolling = (player.actionClip === 'roll' && player.actionDuration > 0.05);
    if (isRolling) {
      const rPhase = Math.max(0, Math.min(1, player.actionTimer / player.actionDuration));
      // Smooth athletic roll impulse: ~4.4 m/s burst tapering gently to ~1.0 m/s as Ana stands up (~2.15m travel!)
      const rollSpd = 1.0 + 3.55 * Math.pow(1 - rPhase, 0.72);
      player.vx = (player.rollDirX || 0) * rollSpd;
      player.vz = (player.rollDirZ || -1) * rollSpd;
      player.yaw = Math.atan2(player.rollDirX || 0, -(player.rollDirZ || -1));
      player.horizSpeed = rollSpd;
    } else {
      // Smoothly turn Ana's body toward her travel direction in Third Person!
      if (player.camMode === 'third_person' && wl > 0.08 && !player.blocking) {
        const targetBodyYaw = Math.atan2(wx, -wz);
        const diff = Math.atan2(Math.sin(targetBodyYaw - player.yaw), Math.cos(targetBodyYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + diff * Math.min(1, dt * 11.5)), Math.cos(player.yaw + diff * Math.min(1, dt * 11.5)));
      } else if (player.camMode === 'third_person' && player.blocking) {
        const diff = Math.atan2(Math.sin(player.camYaw - player.yaw), Math.cos(player.camYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + diff * Math.min(1, dt * 14.0)), Math.cos(player.yaw + diff * Math.min(1, dt * 14.0)));
      }

      // Gait progression:
      //   WASD normal -> WALK (1.75 m/s -> 03# Walk)
      //   Shift + WASD -> JOG (2.95 m/s -> 05# Jog)
      //   Shift held > 0.85s (or Alt + Shift) -> SPRINT (4.45 m/s -> #Run)
      if (sprint && wl > 0.15 && !player.crouching && !player.blocking) {
        player.sprintHoldTime = (player.sprintHoldTime || 0) + dt;
      } else {
        player.sprintHoldTime = 0;
      }
      const fastSprint = sprint && (keys.has('AltLeft') || keys.has('AltRight') || player.sprintHoldTime >= 0.85);
      player.sprinting = fastSprint;

      const crouchFactor = player.crouching ? 0.64 : 1.0;
      const blockFactor = player.blocking ? 0.78 : 1.0; // Natural tactical guard walk so legs step freely!
      const baseMaxSpd = sprint ? (fastSprint ? PHYS.SPRINT : PHYS.JOG) : PHYS.WALK;
      const maxSpd = baseMaxSpd * crouchFactor * blockFactor;
      if (player.grounded) {
        if (wl < 0.01) {
          const drop = Math.exp(-PHYS.FRICTION * dt);
          player.vx *= drop; player.vz *= drop;
          if (Math.abs(player.vx) < 0.02) player.vx = 0;
          if (Math.abs(player.vz) < 0.02) player.vz = 0;
        } else {
          const a = 1 - Math.exp(-(PHYS.ACCEL / Math.max(0.5, maxSpd)) * dt);
          player.vx += (wx * maxSpd - player.vx) * a;
          player.vz += (wz * maxSpd - player.vz) * a;
        }
      } else {
        player.vx += wx * PHYS.AIR_ACCEL * dt;
        player.vz += wz * PHYS.AIR_ACCEL * dt;
        const hs = Math.hypot(player.vx, player.vz);
        if (hs > maxSpd) { player.vx *= maxSpd / hs; player.vz *= maxSpd / hs; }
      }
      player.horizSpeed = Math.hypot(player.vx, player.vz);
    }
    // Check if pushing against a dynamic prop
    player.pushing = false;
    if (wl > 0.2 && !player.heldProp) {
      for (const pr of getDynamicProps()) {
        if (!pr.heldBy && Math.hypot(pr.x - player.x, pr.z - player.z) < 0.85) { player.pushing = true; break; }
      }
    }

    if (player.jbuf > 0) {
      if (tryMantle(wx, wz)) { player.jbuf = 0; player.coyote = 0; return; }
      if (player.coyote > 0) {
        player.vy = PHYS.JUMP;
        player.grounded = false;
        player.coyote = 0; player.jbuf = 0;
        player.lastEvent = 'Salto executado.';
      }
    }

    const prevY = player.y;
    player.vy += PHYS.GRAVITY * dt;
    resolveAxis(player.vx * dt, true);
    resolveAxis(player.vz * dt, false);
    depenetrateHorizontal();

    // Vertical resolution with inset footprint (side walls NEVER catch jumps or teleport player!)
    const vr = Math.max(0.05, PHYS.RADIUS - PHYS.VERT_INSET);
    const dy = player.vy * dt;
    const nextY = player.y + dy;
    const vbox = [player.x - vr, nextY, player.z - vr, player.x + vr, nextY + PHYS.HEIGHT, player.z + vr];

    let hitV = false, bestFloor = -Infinity, bestCeil = Infinity;
    for (const e of sceneData.entities) {
      if (!isBlocking(e)) continue;
      const eb = entityAABB(e);
      if (!strictOverlap(vbox, eb)) continue;
      if (dy <= 0) {
        if (eb[4] <= player.y + PHYS.STEP_H + 0.05) { bestFloor = Math.max(bestFloor, eb[4]); hitV = true; }
      } else {
        if (eb[1] >= player.y + PHYS.HEIGHT - 0.15) { bestCeil = Math.min(bestCeil, eb[1]); hitV = true; }
      }
    }

    if (hitV && dy <= 0 && bestFloor > -1e9) {
      player.y = bestFloor; player.vy = 0; player.grounded = true;
    } else if (hitV && dy > 0 && bestCeil < 1e9) {
      player.y = bestCeil - PHYS.HEIGHT - PHYS.SKIN; player.vy = 0;
    } else {
      player.y = nextY; player.grounded = false;
    }

    // Continuous Sloped Ramp surface follow + anti-penetration solid guard (ZERO sinking into ramps!)
    for (const e of sceneData.entities) {
      if (e.kind !== 4 || !e.solid || e.disabled) continue;
      const rb = entityAABB(e);
      if (player.x + vr > rb[0] && player.x - vr < rb[3] && player.z + vr > rb[2] && player.z - vr < rb[5]) {
        const surfY = rampFootprintHeight(e, player.x, player.z, vr);
        if (hitV && dy <= 0 && bestFloor >= surfY) continue;
        // Landing onto or walking across ramp surface
        if (player.vy <= 0.5 && player.y <= surfY + 0.20 &&
            (player.y >= surfY - PHYS.STEP_H - 0.10 || prevY >= surfY - 0.35)) {
          player.y = surfY; player.vy = 0; player.grounded = true;
        }
      }
    }

    // Continuous Smooth GPU-Splatted Terrain heightmap surface follow (Symbios / Ymir / wrgdevs)
    const smoothTerrainY = sampleTerrain(player.x, player.z);
    if (smoothTerrainY !== null && player.vy <= 0.5 && player.y <= smoothTerrainY + 0.28) {
      if (!hitV || bestFloor < smoothTerrainY) {
        player.y = smoothTerrainY;
        player.vy = 0;
        player.grounded = true;
      }
    }

    // Main playable ground plane safety floor (prevents any sub-floor clipping on low-FPS frames!)
    const overPlayableFloor =
      (player.x >= -20.0 && player.x <= 20.0 && player.z >= -20.0 && player.z <= 20.0) ||
      (player.x >= 18.0 && player.x <= 96.5 && player.z >= -34.5 && player.z <= 36.5) ||
      (player.x >= -78.5 && player.x <= -33.6 && player.z >= -26.5 && player.z <= 22.5) ||
      (player.x >= -15.5 && player.x <= 15.5 && player.z >= 19.0 && player.z <= 52.0);
    if (overPlayableFloor && player.y < 0.0) {
      player.y = 0.0;
      if (player.vy < 0) player.vy = 0;
      player.grounded = true;
    }

    if (player.y < -15) {
      player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
      player.vx = player.vy = player.vz = 0;
    }

  }

  // Shared separation guard from the old viewer: only moves the player when
  // the candidate is free of world geometry. Never changes NPC authority.
  function separateFromNpcs(...lists) {
    const minCharSep = 0.68;
    for (const list of lists) {
      if (!list) continue;
      for (const n of list) {
        if (!n || n.lying) continue;
        if (Math.abs((n.y || 0) - player.y) > 1.35) continue;
        const dx = player.x - n.x, dz = player.z - n.z;
        const d = Math.hypot(dx, dz);
        if (d < minCharSep) {
          const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
          const push = Math.min(minCharSep - d + 0.002, 0.08);
          const candX = player.x + nx * push, candZ = player.z + nz * push;
          if (!collidesAt(candX, player.y, candZ)) { player.x = candX; player.z = candZ; }
        }
      }
    }
    depenetrateHorizontal();
  }

  return {stepMovement, collidesAt, depenetrateHorizontal, separateFromNpcs};
}
