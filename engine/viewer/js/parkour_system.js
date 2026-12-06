/**
 * engine/viewer/js/parkour_system.js
 * Cúanda Parkour & Wall-Climbing System for Ana (19-bone rigged player)
 *
 * Complete physical parkour state machine — ZERO teleportation, ZERO wall clipping:
 *   1. VAULT (`vault`)        — Low/medium thin walls (0.55m–1.30m, thickness <= 0.95m): vaults over cleanly
 *   2. MANTLE (`climb_up`)    — Medium ledges/blocks (0.60m–1.45m): quick climb onto top surface
 *   3. WALL-RUN (`wall_run`)  — Vertical sprint up high walls (1.25m–3.35m) to reach high ledges!
 *   4. LEDGE HANG (`ledge_hang`) — Hands locked to wall edge; supports:
 *        - [W / Space] Climb up onto ledge (2-phase pull-up + top-out)
 *        - [A / D]     Lateral shimmy along the ledge
 *        - [C / S]     Release ledge cleanly
 *        - [S + Space] Back wall-kick jump
 *   5. WALL-JUMP (`wall_jump`) — Push off tall walls (> 3.2m or mid-climb) for vertical/lateral rebound
 */

import { entityAABB, rampFootprintHeight } from './math.js';
import { probeGroundAt, sampleRetargetedClip } from './animation_runtime.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const PARKOUR_PARAMS = Object.freeze({
  PLAYER_RADIUS: 0.34,
  PLAYER_HEIGHT: 1.76,
  PROBE_REACH: 0.92,
  MIN_VAULT_H: 0.52,
  MAX_VAULT_H: 1.32,
  MAX_VAULT_THICKNESS: 0.95,
  MIN_QUICK_MANTLE_H: 0.58,
  MAX_QUICK_MANTLE_H: 1.48,
  LEDGE_GRAB_MIN_DY: 0.72,     // ledgeY - player.y minimum while airborne
  LEDGE_GRAB_MAX_DY: 2.22,     // ledgeY - player.y maximum while airborne (arms raised!)
  MAX_WALL_RUN_LEDGE_H: 3.45,  // Max ledge height reachable via jump + vertical wall-run!
  WALL_RUN_DURATION: 0.46,     // Seconds of upward vertical wall-run impulse
  WALL_RUN_VY_START: 5.8,
  WALL_RUN_VY_END: 2.1,
  HANG_HAND_OFFSET_Y: 1.28,    // Calibrated to Ana's real 19-bone rig (shoulderY=1.045m, armReach=0.377m) so hands lock flush ON ledge!
  SHIMMY_SPEED: 1.35,          // m/s lateral shimmy along wall edge
  CLIMB_DURATION_HIGH: 0.56,   // 2-phase pull-up + top-out
  CLIMB_DURATION_LOW: 0.42,    // Quick mantle
  VAULT_DURATION: 0.56,        // Smooth athletic parkour vault over wall
  WALL_JUMP_VY: 6.4,
  WALL_JUMP_PUSH: 4.7,
});

export function createParkourState() {
  return {
    state: 'none', // 'none' | 'wall_run' | 'ledge_hang' | 'climb_up' | 'vault' | 'wall_jump'
    timer: 0,
    duration: 0,
    wallId: 0,
    wallName: '',
    wallBox: null,      // [minX, minY, minZ, maxX, maxY, maxZ]
    normalX: 0,
    normalZ: 1,
    ledgeY: 0,
    startPos: [0, 0, 0],
    midPos: [0, 0, 0],
    endPos: [0, 0, 0],
    hangTime: 0,
    shimmyDir: 0,       // -1 left | 0 still | +1 right
    wallRunUsed: false, // Reset upon landing or ledge grab (prevents infinite wall flight!)
    dropCooldown: 0,    // Prevents immediate re-grab after letting go
    wallJumpCooldown: 0,
    vaultExitVel: [0, 0],
    vaultAirDrop: false,
  };
}

/**
 * Checks whether a solid cylinder at `(x, y, z)` with player height fits without intersecting
 * ANY solid blocker OR solid sloped ramp wedge (`kind === 4`) in `sceneData`.
 */
export function hasClearSpaceAt(x, y, z, sceneData, ignoreId = 0, radius = 0.30, height = 1.62) {
  if (!sceneData || !Array.isArray(sceneData.entities)) return true;
  for (const e of sceneData.entities) {
    if (!e || e.disabled || !e.solid || e.id === ignoreId) continue;
    if (e.kind === 2 && e.state_open) continue;
    if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk') continue;
    const b = entityAABB(e);
    if (x + radius <= b[0] || x - radius >= b[3] || z + radius <= b[2] || z - radius >= b[5]) {
      continue;
    }
    if (e.kind === 4) {
      // Sloped ramp solid wedge: volume occupies [b[1], surfY]
      const surfY = rampFootprintHeight(e, x, z, Math.min(radius, 0.28));
      if (y + height > b[1] + 0.05 && y < surfY - 0.06) {
        return false;
      }
      continue;
    }
    if (y + height <= b[1] + 0.05 || y >= b[4] - 0.05) continue;
    return false;
  }
  return true;
}

/**
 * Returns true if an entity is a climbable solid wall / block / structure.
 */
function isClimbableWallEntity(e) {
  if (!e || e.disabled || !e.solid) return false;
  if (e.carrier_actor_id) return false;
  if (e.kind === 4) return false; // sloped ramps are walked, not wall-climbed
  if (e.kind === 13 || e.sokobanBox) return false; // pushable Sokoban crates are pushed, not climbed!
  if (e.kind === 2 && e.state_open) return false;
  if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' || e.tag === 'stairs') return false;
  if (e.tag === 'billboard' || e.tag === 'sign_pillar' || e.signSpec) return false;
  return true;
}

/**
 * Ray-vs-2D-AABB slab intersection in XZ plane to find exact face hit and outward normal.
 */
function raySlab2D(ox, oz, dx, dz, minX, minZ, maxX, maxZ, maxDist) {
  let tMin = 0;
  let tMax = maxDist;
  let hitNX = 0, hitNZ = 0;

  if (Math.abs(dx) < 1e-6) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    let nx = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; nx = 1; }
    if (t1 > tMin) { tMin = t1; hitNX = nx; hitNZ = 0; }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-6) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    let nz = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; nz = 1; }
    if (t1 > tMin) { tMin = t1; hitNX = 0; hitNZ = nz; }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin <= 0.001 || tMin > maxDist) return null;
  if (hitNX === 0 && hitNZ === 0) return null;
  return { t: tMin, nx: hitNX, nz: hitNZ, hitX: ox + dx * tMin, hitZ: oz + dz * tMin };
}

/**
 * Probes directly in front of Ana for a climbable wall, computing:
 *  - Exact hit face & outward normal
 *  - Ledge top height (`ledgeY`) & relative height (`dy = ledgeY - player.y`)
 *  - Whether top landing space is clear (`canClimbTop`)
 *  - Whether wall is thin enough for a Parkour Vault (`canVault`, `vaultLanding`)
 */
export function probeWallAndLedge(player, sceneData, dirX, dirZ, maxDist = PARKOUR_PARAMS.PROBE_REACH) {
  if (!sceneData || !Array.isArray(sceneData.entities)) return null;
  const dl = Math.hypot(dirX, dirZ);
  if (dl < 0.01) return null;
  const dx = dirX / dl, dz = dirZ / dl;

  // Slightly inflate AABB horizontally by 0.06m for reliable face hit detection
  let best = null;
  for (const e of sceneData.entities) {
    if (!isClimbableWallEntity(e)) continue;
    const b = entityAABB(e);
    const dyTop = b[4] - player.y;
    // Must rise meaningfully above feet and overlap player's vertical reach
    if (dyTop < PARKOUR_PARAMS.MIN_VAULT_H) continue;
    if (b[1] > player.y + 1.55) continue;

    const hit = raySlab2D(player.x, player.z, dx, dz, b[0], b[2], b[3], b[5], maxDist);
    if (!hit) continue;
    // Must be approaching the wall roughly face-on (dot(dir, -normal) > 0.45)
    const approachDot = -(dx * hit.nx + dz * hit.nz);
    if (approachDot < 0.45) continue;

    if (!best || hit.t < best.dist) {
      const topY = b[4];
      const thickness = (hit.nx !== 0) ? (b[3] - b[0]) : (b[5] - b[2]);
      const R = PARKOUR_PARAMS.PLAYER_RADIUS;

      // Exact hang position on outside face of wall
      const hangX = hit.hitX + hit.nx * (R + 0.04);
      const hangZ = hit.hitZ + hit.nz * (R + 0.04);

      // Top landing position slightly past the ledge edge
      const topInset = Math.min(thickness * 0.5, R + 0.14);
      const topX = hit.hitX - hit.nx * topInset;
      const topZ = hit.hitZ - hit.nz * topInset;
      const midClimbX = hangX + (topX - hangX) * 0.18;
      const midClimbZ = hangZ + (topZ - hangZ) * 0.18;
      const canClimbTop =
        hasClearSpaceAt(topX, topY + 0.02, topZ, sceneData, e.id, 0.30, 1.62) &&
        hasClearSpaceAt(midClimbX, topY + 0.05, midClimbZ, sceneData, e.id, 0.28, 1.55);

      // Check Parkour Vault over thin walls (e.g. 0.40m arena walls, fences, hurdles!)
      let canVault = false;
      let vaultLanding = null;
      let vaultAirDrop = false;
      if (thickness <= PARKOUR_PARAMS.MAX_VAULT_THICKNESS &&
          dyTop >= PARKOUR_PARAMS.MIN_VAULT_H &&
          dyTop <= PARKOUR_PARAMS.MAX_VAULT_H) {
        const vx = hit.hitX - hit.nx * (thickness + R + 0.36);
        const vz = hit.hitZ - hit.nz * (thickness + R + 0.36);
        // Keep within outer playable world bounds (avoid vaulting outside perimeter into void!)
        const inTestGrounds = (vx >= -19.2 && vx <= 19.2 && vz >= -19.2 && vz <= 19.2);
        const inFacility = (vx >= 18.0 && vx <= 95.5 && vz >= -33.5 && vz <= 35.5);
        const inHouseEstate = (vx >= -77.5 && vx <= -19.0 && vz >= -25.5 && vz <= 21.5);
        if (inTestGrounds || inFacility || inHouseEstate) {
          const gProbe = probeGroundAt(sceneData, vx, vz, topY + 0.3);
          const gy = (gProbe && typeof gProbe === 'object' && Number.isFinite(gProbe.y)) ? gProbe.y : 0.0;
          // If the far side is a steep drop (e.g. elevated bridge railing), release cleanly into natural gravity!
          const steepDrop = (player.y - gy > 1.2) || (topY - gy > 2.2);
          const endY = steepDrop ? Math.max(gy, player.y) : gy;
          const apexX = (player.x + vx) * 0.5;
          const apexZ = (player.z + vz) * 0.5;
          if (topY - gy <= 4.5 &&
              hasClearSpaceAt(apexX, topY + 0.14, apexZ, sceneData, e.id, 0.28, 1.55) &&
              hasClearSpaceAt(vx, endY + 0.05, vz, sceneData, e.id, 0.30, 1.62)) {
            canVault = true;
            vaultLanding = [vx, endY, vz];
            vaultAirDrop = steepDrop;
          }
        }
      }

      best = {
        entity: e,
        box: b,
        dist: hit.t,
        nx: hit.nx,
        nz: hit.nz,
        hitX: hit.hitX,
        hitZ: hit.hitZ,
        ledgeY: topY,
        dyTop,
        thickness,
        hangPos: [hangX, topY - PARKOUR_PARAMS.HANG_HAND_OFFSET_Y, hangZ],
        topPos: [topX, topY, topZ],
        canClimbTop,
        canVault,
        vaultLanding,
        vaultAirDrop,
      };
    }
  }
  return best;
}

/**
 * Helper to start a 2-phase climb-up (`climb_up`) from either a ledge hang or quick mantle.
 */
function beginClimbUp(player, pk, probeOrBox, topPos, duration) {
  pk.state = 'climb_up';
  pk.timer = 0;
  pk.duration = duration;
  pk.startPos = [player.x, player.y, player.z];
  // Phase 1 apex: chest rises cleanly above ledge while staying just outside the edge (ZERO corner clip!)
  const edgeClearX = pk.startPos[0] + (topPos[0] - pk.startPos[0]) * 0.18;
  const edgeClearZ = pk.startPos[2] + (topPos[2] - pk.startPos[2]) * 0.18;
  pk.midPos = [edgeClearX, topPos[1] + 0.05, edgeClearZ];
  pk.endPos = [topPos[0], topPos[1], topPos[2]];
  player.vx = 0; player.vy = 0; player.vz = 0;
  player.grounded = false;
  player.crouching = false;
  player.posture = 'parkour';
  player.lastEvent = `Parkour: A escalar ${pk.wallName || 'muro'} (${topPos[1].toFixed(2)}m)!`;
}

/**
 * Helper to start a Parkour Vault (`vault`) smoothly over a thin wall.
 */
function beginVault(player, pk, probe) {
  pk.state = 'vault';
  pk.timer = 0;
  pk.duration = PARKOUR_PARAMS.VAULT_DURATION;
  pk.wallId = probe.entity.id;
  pk.wallName = probe.entity.name || 'Muro';
  pk.wallBox = probe.box;
  pk.normalX = probe.nx;
  pk.normalZ = probe.nz;
  pk.ledgeY = probe.ledgeY;
  pk.startPos = [player.x, player.y, player.z];
  const midX = (player.x + probe.vaultLanding[0]) * 0.5;
  const midZ = (player.z + probe.vaultLanding[2]) * 0.5;
  // Quadratic Bézier control point so B(0.5).y hits apexY = ledgeY + 0.14m (clears wall top cleanly!)
  const apexY = probe.ledgeY + 0.14;
  const ctrlY = 2.0 * apexY - 0.5 * (player.y + probe.vaultLanding[1]);
  pk.midPos = [midX, ctrlY, midZ];
  pk.endPos = [...probe.vaultLanding];
  pk.vaultExitVel = [-probe.nx * 3.1, -probe.nz * 3.1];
  pk.vaultAirDrop = Boolean(probe.vaultAirDrop);
  player.yaw = Math.atan2(-probe.nx, probe.nz);
  player.vx = 0; player.vy = 0; player.vz = 0;
  player.grounded = false;
  player.crouching = false;
  player.posture = 'parkour';
  player.lastEvent = `Parkour: Vault sobre ${pk.wallName}!`;
}

/**
 * Helper to enter Ledge Hang (`ledge_hang`) with raised hands locked onto the wall edge.
 */
function beginLedgeHang(player, pk, probe) {
  pk.state = 'ledge_hang';
  pk.timer = 0;
  pk.hangTime = 0;
  pk.shimmyDir = 0;
  pk.wallId = probe.entity.id;
  pk.wallName = probe.entity.name || 'Muro';
  pk.wallBox = probe.box;
  pk.normalX = probe.nx;
  pk.normalZ = probe.nz;
  pk.ledgeY = probe.ledgeY;
  pk.wallRunUsed = false; // Grabbing a ledge refreshes wall-run!
  pk.endPos = [...probe.topPos];

  player.x = probe.hangPos[0];
  player.y = Math.max(0.05, probe.hangPos[1]);
  player.z = probe.hangPos[2];
  player.yaw = Math.atan2(-probe.nx, probe.nz); // Face directly into the wall!
  player.vx = 0; player.vy = 0; player.vz = 0;
  player.grounded = false;
  player.crouching = false;
  player.posture = 'parkour';
  player.lastEvent = `Parkour: Agarrou a borda de ${pk.wallName} (${probe.ledgeY.toFixed(2)}m)!`;
}

/**
 * Helper to begin vertical Wall-Run (`wall_run`) up a high wall!
 */
function beginWallRun(player, pk, probe) {
  pk.state = 'wall_run';
  pk.timer = 0;
  pk.duration = PARKOUR_PARAMS.WALL_RUN_DURATION;
  pk.wallId = probe.entity.id;
  pk.wallName = probe.entity.name || 'Muro';
  pk.wallBox = probe.box;
  pk.normalX = probe.nx;
  pk.normalZ = probe.nz;
  pk.ledgeY = probe.ledgeY;
  pk.wallRunUsed = true;

  // Hug the wall cleanly without clipping
  const R = PARKOUR_PARAMS.PLAYER_RADIUS;
  player.x = probe.hitX + probe.nx * (R + 0.04);
  player.z = probe.hitZ + probe.nz * (R + 0.04);
  player.yaw = Math.atan2(-probe.nx, probe.nz);
  player.vx = 0;
  player.vz = 0;
  player.vy = PARKOUR_PARAMS.WALL_RUN_VY_START;
  player.grounded = false;
  player.crouching = false;
  player.posture = 'parkour';
  player.lastEvent = `Parkour: Corrida vertical na parede (${pk.wallName})!`;
}

/**
 * Executes a Wall-Jump rebound away from a wall face.
 */
function executeWallJump(player, pk, nx, nz, wallName) {
  pk.state = 'none';
  pk.timer = 0;
  pk.dropCooldown = 0.24;
  pk.wallJumpCooldown = 0.32;
  player.vx = nx * PARKOUR_PARAMS.WALL_JUMP_PUSH;
  player.vz = nz * PARKOUR_PARAMS.WALL_JUMP_PUSH;
  player.vy = PARKOUR_PARAMS.WALL_JUMP_VY;
  player.yaw = Math.atan2(nx, -nz);
  player.grounded = false;
  player.posture = 'standing';
  player.lastEvent = `Parkour: Wall-Jump a partir de ${wallName || 'parede'}!`;
}

/**
 * Main per-physics-tick Parkour & Climbing update.
 * Returns `{ handled: boolean, event?: string, prompt?: string }`:
 *   - When `handled === true`, the parkour state machine owns Ana's physics for this tick
 *     (normal walking/gravity physics is bypassed while hanging/climbing/vaulting/wall-running).
 *   - When `handled === false`, normal physics runs (and may receive a helpful parkour HUD prompt).
 */
export function stepPlayerParkour(player, sceneData, input, dt) {
  if (!player.parkour) player.parkour = createParkourState();
  const pk = player.parkour;

  pk.dropCooldown = Math.max(0, pk.dropCooldown - dt);
  pk.wallJumpCooldown = Math.max(0, pk.wallJumpCooldown - dt);

  if (player.grounded && pk.state === 'none') {
    pk.wallRunUsed = false;
  }

  // Cannot parkour while sitting, lying, or carrying a heavy two-handed object
  if (player.posture === 'sitting' || player.posture === 'lying' || player.heldEntity || player.heldProp) {
    if (pk.state !== 'none') {
      pk.state = 'none';
      player.posture = 'standing';
    }
    return { handled: false };
  }

  const { fIn = 0, rIn = 0, jumpPressed = false, jumpHeld = false, crouchPressed = false, moveDirX = 0, moveDirZ = 0 } = input;
  const lookFwdX = Math.sin(player.yaw);
  const lookFwdZ = -Math.cos(player.yaw);
  const probeX = (Math.hypot(moveDirX, moveDirZ) > 0.15) ? moveDirX : lookFwdX;
  const probeZ = (Math.hypot(moveDirX, moveDirZ) > 0.15) ? moveDirZ : lookFwdZ;

  // =========================================================================
  // ACTIVE STATE 1: 2-Phase Climb-Up (`climb_up`)
  // =========================================================================
  if (pk.state === 'climb_up') {
    pk.timer += dt;
    const u = clamp(pk.timer / Math.max(0.05, pk.duration), 0, 1);
    if (u < 0.56) {
      // Phase 1: Vertical pull-up to chest-above-ledge
      const t1 = smoothstep(0, 0.56, u);
      player.x = pk.startPos[0] + (pk.midPos[0] - pk.startPos[0]) * t1;
      player.y = pk.startPos[1] + (pk.midPos[1] - pk.startPos[1]) * t1;
      player.z = pk.startPos[2] + (pk.midPos[2] - pk.startPos[2]) * t1;
    } else {
      // Phase 2: Top-out onto solid ledge top surface
      const t2 = smoothstep(0.56, 1.0, u);
      player.x = pk.midPos[0] + (pk.endPos[0] - pk.midPos[0]) * t2;
      player.y = pk.midPos[1] + (pk.endPos[1] - pk.midPos[1]) * t2;
      player.z = pk.midPos[2] + (pk.endPos[2] - pk.midPos[2]) * t2;
    }
    player.vx = 0; player.vy = 0; player.vz = 0;
    if (u >= 1.0) {
      player.x = pk.endPos[0];
      player.y = pk.endPos[1];
      player.z = pk.endPos[2];
      player.grounded = true;
      player.posture = 'standing';
      pk.state = 'none';
      pk.wallRunUsed = false;
      return { handled: true, event: 'PARKOUR_CLIMB_COMPLETE' };
    }
    return { handled: true, prompt: `Parkour: A subir ${pk.wallName}...` };
  }

  // =========================================================================
  // ACTIVE STATE 2: Parkour Vault over Wall (`vault`)
  // =========================================================================
  if (pk.state === 'vault') {
    pk.timer += dt;
    const u = clamp(pk.timer / Math.max(0.05, pk.duration), 0, 1);
    // Quadratic Bézier arc: start -> midPos (above wall top) -> endPos (landing)
    const inv = 1 - u;
    player.x = inv * inv * pk.startPos[0] + 2 * inv * u * pk.midPos[0] + u * u * pk.endPos[0];
    player.y = inv * inv * pk.startPos[1] + 2 * inv * u * pk.midPos[1] + u * u * pk.endPos[1];
    player.z = inv * inv * pk.startPos[2] + 2 * inv * u * pk.midPos[2] + u * u * pk.endPos[2];
    if (u >= 1.0) {
      player.x = pk.endPos[0];
      player.y = pk.endPos[1];
      player.z = pk.endPos[2];
      player.vx = pk.vaultExitVel[0];
      player.vz = pk.vaultExitVel[1];
      if (pk.vaultAirDrop) {
        player.vy = -1.2;
        player.grounded = false;
      } else {
        player.vy = 0;
        player.grounded = true;
      }
      player.posture = 'standing';
      pk.state = 'none';
      pk.vaultAirDrop = false;
      pk.wallRunUsed = false;
      return { handled: true, event: 'PARKOUR_VAULT_COMPLETE' };
    }
    return { handled: true, prompt: `Parkour: Vault sobre ${pk.wallName}!` };
  }

  // =========================================================================
  // ACTIVE STATE 3: Vertical Wall-Run (`wall_run`) up High Walls!
  // =========================================================================
  if (pk.state === 'wall_run') {
    pk.timer += dt;
    const u = clamp(pk.timer / PARKOUR_PARAMS.WALL_RUN_DURATION, 0, 1);
    const vy = PARKOUR_PARAMS.WALL_RUN_VY_START * (1 - u) + PARKOUR_PARAMS.WALL_RUN_VY_END * u;
    const nextY = player.y + vy * dt;
    // Never penetrate overhead ceilings, ramps, or blocks while running up a wall!
    if (!hasClearSpaceAt(player.x, nextY, player.z, sceneData, pk.wallId, 0.28, 1.65)) {
      pk.state = 'none';
      player.posture = 'standing';
      player.vy = 0;
      return { handled: false };
    }
    player.y = nextY;
    player.vy = vy;

    // Check if our hands reached the ledge!
    const dyNow = pk.ledgeY - player.y;
    const wallStillThere = probeWallAndLedge(player, sceneData, -pk.normalX, -pk.normalZ, 0.95);
    if (wallStillThere &&
        dyNow <= PARKOUR_PARAMS.LEDGE_GRAB_MAX_DY &&
        dyNow >= PARKOUR_PARAMS.LEDGE_GRAB_MIN_DY &&
        wallStillThere.canClimbTop) {
      beginLedgeHang(player, pk, wallStillThere);
      // If player is actively pressing W/Space into the wall, flow directly into climb-up!
      if (fIn > 0.35 || jumpHeld) {
        beginClimbUp(player, pk, wallStillThere, wallStillThere.topPos, PARKOUR_PARAMS.CLIMB_DURATION_HIGH);
        return { handled: true, event: 'PARKOUR_WALL_CLIMB' };
      }
      return { handled: true, event: 'PARKOUR_LEDGE_GRAB' };
    }

    // Pressing Space mid-wall-run performs an athletic Wall-Jump!
    if (jumpPressed && pk.timer > 0.12 && pk.wallJumpCooldown <= 0) {
      executeWallJump(player, pk, pk.normalX, pk.normalZ, pk.wallName);
      return { handled: true, event: 'PARKOUR_WALL_JUMP' };
    }

    // End wall-run when impulse finishes or player pulls back (S)
    if (u >= 1.0 || fIn < -0.25 || !wallStillThere) {
      pk.state = 'none';
      player.posture = 'standing';
      player.vy = Math.max(1.2, vy * 0.55);
      return { handled: false };
    }

    return { handled: true, prompt: `Parkour: Corrida vertical em ${pk.wallName}... [Espaço: Wall-Jump]` };
  }

  // =========================================================================
  // ACTIVE STATE 4: Ledge Hang (`ledge_hang` — Pendurada na Borda!)
  // =========================================================================
  if (pk.state === 'ledge_hang') {
    pk.hangTime += dt;
    pk.shimmyDir = 0;

    // 1. Release ledge ([C] or [S] alone without Space)
    if (crouchPressed || (fIn < -0.55 && !jumpPressed)) {
      pk.state = 'none';
      pk.dropCooldown = 0.42;
      player.posture = 'standing';
      player.vx = pk.normalX * 0.9;
      player.vz = pk.normalZ * 0.9;
      player.vy = -0.6;
      player.lastEvent = 'Parkour: Soltou a borda.';
      return { handled: true, event: 'PARKOUR_LEDGE_DROP' };
    }

    // 2. Back Wall-Kick ([S] + [Space])
    if (fIn < -0.35 && jumpPressed) {
      executeWallJump(player, pk, pk.normalX, pk.normalZ, pk.wallName);
      return { handled: true, event: 'PARKOUR_WALL_JUMP' };
    }

    // 3. Climb up onto ledge ([W] or [Space] after brief settle)
    if ((jumpPressed && pk.hangTime > 0.08) || (fIn > 0.45 && pk.hangTime > 0.16)) {
      const topProbe = probeWallAndLedge(player, sceneData, -pk.normalX, -pk.normalZ, 0.95);
      const topTarget = topProbe ? topProbe.topPos : pk.endPos;
      if (!topProbe || topProbe.canClimbTop) {
        beginClimbUp(player, pk, topProbe, topTarget, PARKOUR_PARAMS.CLIMB_DURATION_HIGH);
        return { handled: true, event: 'PARKOUR_CLIMB_START' };
      }
    }

    // 4. Lateral Shimmy along ledge ([A] / [D])
    if (Math.abs(rIn) > 0.25 && pk.wallBox) {
      // Tangent vector pointing to Ana's right while facing into (-nx, -nz)
      const tangX = -pk.normalZ;
      const tangZ = pk.normalX;
      const step = Math.sign(rIn) * PARKOUR_PARAMS.SHIMMY_SPEED * dt;
      const candX = player.x + tangX * step;
      const candZ = player.z + tangZ * step;
      const b = pk.wallBox;
      const margin = 0.24;
      const stillOnWall = (pk.normalX !== 0)
        ? (candZ >= b[2] + margin && candZ <= b[5] - margin)
        : (candX >= b[0] + margin && candX <= b[3] - margin);
      if (stillOnWall && hasClearSpaceAt(candX, player.y + 0.1, candZ, sceneData, pk.wallId, 0.28, 1.50)) {
        player.x = candX;
        player.z = candZ;
        pk.shimmyDir = Math.sign(rIn);
        // Update top landing position to follow shimmy!
        const topProbe = probeWallAndLedge(player, sceneData, -pk.normalX, -pk.normalZ, 0.95);
        if (topProbe) pk.endPos = [...topProbe.topPos];
      }
    }

    player.vx = 0; player.vy = 0; player.vz = 0;
    return {
      handled: true,
      prompt: `Parkour (${pk.wallName}): [W / Espaço: Subir] · [A / D: Deslizar na borda] · [C / S: Soltar]`,
    };
  }

  // =========================================================================
  // ENTRY DETECTION (`state === 'none'`): Vault, Mantle, Wall-Run, Ledge Grab, Wall-Jump
  // =========================================================================
  const probe = probeWallAndLedge(player, sceneData, probeX, probeZ, PARKOUR_PARAMS.PROBE_REACH);
  if (!probe) return { handled: false };

  // A. Grounded / Jump-start triggers (Vault or Quick Mantle or Start Wall-Run)
  if (player.grounded) {
    if (jumpPressed && (fIn > 0.15 || probe.dist < 0.68)) {
      // 1. Thin wall (0.52m..1.32m) -> Parkour Vault over it!
      if (probe.canVault) {
        beginVault(player, pk, probe);
        return { handled: true, event: 'PARKOUR_VAULT_START' };
      }
      // 2. Medium block/ledge (0.58m..1.48m) -> Quick Parkour Mantle onto top!
      if (probe.dyTop >= PARKOUR_PARAMS.MIN_QUICK_MANTLE_H &&
          probe.dyTop <= PARKOUR_PARAMS.MAX_QUICK_MANTLE_H &&
          probe.canClimbTop) {
        pk.wallId = probe.entity.id;
        pk.wallName = probe.entity.name || 'Bloco';
        pk.wallBox = probe.box;
        pk.normalX = probe.nx;
        pk.normalZ = probe.nz;
        pk.ledgeY = probe.ledgeY;
        player.yaw = Math.atan2(-probe.nx, probe.nz);
        beginClimbUp(player, pk, probe, probe.topPos, PARKOUR_PARAMS.CLIMB_DURATION_LOW);
        return { handled: true, event: 'PARKOUR_MANTLE_START' };
      }
      // 3. High wall (1.48m..3.45m) -> Immediate vertical Wall-Run launch!
      if (probe.dyTop > PARKOUR_PARAMS.MAX_QUICK_MANTLE_H &&
          probe.dyTop <= PARKOUR_PARAMS.MAX_WALL_RUN_LEDGE_H &&
          probe.canClimbTop && !pk.wallRunUsed) {
        beginWallRun(player, pk, probe);
        return { handled: true, event: 'PARKOUR_WALL_RUN_START' };
      }
    }

    // Show contextual Parkour prompt when facing a climbable wall!
    let hint = '';
    if (probe.canVault) {
      hint = `Parkour: ${probe.entity.name} (${probe.dyTop.toFixed(1)}m) — [Espaço: Saltar muro (Vault)]`;
    } else if (probe.canClimbTop && probe.dyTop <= PARKOUR_PARAMS.MAX_WALL_RUN_LEDGE_H) {
      hint = `Parkour: ${probe.entity.name} (${probe.dyTop.toFixed(1)}m) — [W + Espaço: Escalar]`;
    }
    return { handled: false, prompt: hint };
  }

  // B. Airborne triggers (Ledge Grab, Mid-Air Vertical Wall-Run, or Wall-Jump!)
  if (pk.dropCooldown <= 0) {
    // 1. Auto Ledge Grab when hands pass near a climbable edge!
    if (probe.dyTop >= PARKOUR_PARAMS.LEDGE_GRAB_MIN_DY &&
        probe.dyTop <= PARKOUR_PARAMS.LEDGE_GRAB_MAX_DY &&
        probe.canClimbTop &&
        player.vy <= 4.2) {
      beginLedgeHang(player, pk, probe);
      return { handled: true, event: 'PARKOUR_LEDGE_GRAB' };
    }

    // 2. Mid-air Vertical Wall-Run if pushing forward into a high wall (1.4m..3.45m)!
    if (!pk.wallRunUsed &&
        (fIn > 0.25 || jumpPressed) &&
        probe.dyTop > PARKOUR_PARAMS.LEDGE_GRAB_MAX_DY * 0.72 &&
        probe.dyTop <= PARKOUR_PARAMS.MAX_WALL_RUN_LEDGE_H &&
        probe.canClimbTop &&
        player.vy > -2.0) {
      beginWallRun(player, pk, probe);
      return { handled: true, event: 'PARKOUR_WALL_RUN_START' };
    }

    // 3. Wall-Jump off very tall walls (> 3.2m or un-climbable top)
    if (jumpPressed && pk.wallJumpCooldown <= 0 && probe.dist < 0.78) {
      executeWallJump(player, pk, probe.nx, probe.nz, probe.entity.name);
      return { handled: true, event: 'PARKOUR_WALL_JUMP' };
    }
  }

  return { handled: false };
}

// ---------------------------------------------------------------------------
// Real 19-Bone Parkour Pose Composer (Uses real CC0 clips from ana_animations!)
// ---------------------------------------------------------------------------
function qSlerpLocal(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0]*bx + a[1]*by + a[2]*bz + a[3]*bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const x = a[0] + (bx - a[0]) * t;
  const y = a[1] + (by - a[1]) * t;
  const z = a[2] + (bz - a[2]) * t;
  const w = a[3] + (bw - a[3]) * t;
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

function blendSampleLocal(sA, sB, w) {
  const quats = new Array(19);
  for (let i = 0; i < 19; i++) quats[i] = qSlerpLocal(sA.quats[i], sB.quats[i], w);
  return {
    pelvis: [
      sA.pelvis[0] + (sB.pelvis[0] - sA.pelvis[0]) * w,
      sA.pelvis[1] + (sB.pelvis[1] - sA.pelvis[1]) * w,
      sA.pelvis[2] + (sB.pelvis[2] - sA.pelvis[2]) * w,
    ],
    quats,
    contactL: 0,
    contactR: 0,
  };
}

const ARMS_BONES = [5, 6, 7, 8, 9, 10, 11, 12];

function maskUpperArms(base, armSource, weight) {
  const quats = base.quats.slice();
  for (const idx of ARMS_BONES) {
    quats[idx] = qSlerpLocal(base.quats[idx], armSource.quats[idx], weight);
  }
  return { ...base, quats, contactL: 0, contactR: 0 };
}

/**
 * Composes an anatomically accurate 19-bone Parkour pose sample from Ana's real CC0 clips
 * (`cheer`, `push`, `crouch_idle`, `run`, `jump_start`, `jump_loop`, `jump_land`).
 * Returns `null` when not in an active parkour state.
 */
export function evaluateParkourAnimSample(parkour, animPack) {
  if (!parkour || parkour.state === 'none' || !animPack || !animPack.clips) return null;
  const c = animPack.clips;

  if (parkour.state === 'wall_run') {
    const runPhase = (parkour.timer * 2.4) % 1.0;
    const sRun = sampleRetargetedClip(c.run || c.jog || c.walk, runPhase);
    const sArmsUp = sampleRetargetedClip(c.cheer || c.jump_loop, 0.5);
    return maskUpperArms(sRun, sArmsUp, 0.85);
  }

  if (parkour.state === 'ledge_hang') {
    const breathe = 0.45 + Math.sin(parkour.hangTime * 2.8) * 0.05;
    const sArmsUp = sampleRetargetedClip(c.cheer || c.jump_loop, breathe);
    const sLegs = sampleRetargetedClip(c.jump_loop || c.crouch_idle, 0.5);
    const base = maskUpperArms(sLegs, sArmsUp, 0.92);
    // Subtle lateral shimmy hip sway when sliding along the ledge
    if (parkour.shimmyDir !== 0) {
      const sway = Math.sin(parkour.hangTime * 11.0) * 0.03;
      base.pelvis = [base.pelvis[0] + sway, base.pelvis[1], base.pelvis[2]];
    }
    return base;
  }

  if (parkour.state === 'climb_up') {
    const u = clamp(parkour.timer / Math.max(0.05, parkour.duration), 0, 1);
    const sArmsUp = sampleRetargetedClip(c.cheer || c.jump_loop, 0.5);
    const sPush = sampleRetargetedClip(c.push || c.interact, 0.4);
    const sCrouch = sampleRetargetedClip(c.crouch_idle || c.jump_land, 0.4);
    const sLand = sampleRetargetedClip(c.jump_land || c.idle, 0.65);

    if (u < 0.55) {
      // Phase 1: Pull-up — arms transition from raised grasp -> downward press while knees tuck
      const t = u / 0.55;
      const body = blendSampleLocal(sArmsUp, sCrouch, t * 0.85);
      return maskUpperArms(body, sPush, t * 0.85);
    } else {
      // Phase 2: Top-out — push off ledge and stand smoothly onto feet
      const t = (u - 0.55) / 0.45;
      const low = maskUpperArms(sCrouch, sPush, (1 - t) * 0.6);
      return blendSampleLocal(low, sLand, smoothstep(0, 1, t));
    }
  }

  if (parkour.state === 'vault') {
    const u = clamp(parkour.timer / Math.max(0.05, parkour.duration), 0, 1);
    const sJump = sampleRetargetedClip(c.jump_start || c.jump_loop, Math.min(1, u * 1.4));
    const sCrouch = sampleRetargetedClip(c.crouch_idle || c.jump_loop, 0.5);
    const sPush = sampleRetargetedClip(c.push || c.interact, 0.35);
    const sLand = sampleRetargetedClip(c.jump_land || c.run, Math.min(1, u));

    if (u < 0.55) {
      const t = u / 0.55;
      return maskUpperArms(blendSampleLocal(sJump, sCrouch, t), sPush, 0.8);
    }
    return blendSampleLocal(sCrouch, sLand, (u - 0.55) / 0.45);
  }

  return null;
}

// ---------------------------------------------------------------------------
// AAA Procedural Hand Placement — Two-Step Raycast Ledge Detection + Hand-IK!
//
// 3 Continuous Steps (same architecture as Assassin's Creed / Uncharted / TLOU):
//   1. Two-Step Raycasting (`detectLedgeTwoStepRaycast`):
//      a) Forward Chest Ray -> hits obstacle face + Wall Normal (nx, 0, nz)
//      b) Downward Top-Surface Ray -> starts above head + slightly forward into
//         obstacle, casting straight down to find exact top face & edge height (topY)
//         and top surface normal!
//   2. Shoulder-Width Dual Hand Targets (`SHOULDER_HALF_W = 0.22m`):
//      Casts per-hand downward surface probes along the ledge tangent so Left & Right
//      hands land on REAL geometry (never floating past corners or clipping walls!).
//   3. Two-Bone Arm IK + Palm Alignment + Smooth IK Weight Blending (0.0 <-> 1.0)
// ---------------------------------------------------------------------------
export const ANA_SHOULDER_HALF_W = 0.18;

/**
 * Casts a vertical downward ray from `(x, topStartY, z)` down to `minY` against solid climbable
 * geometry in `sceneData` (optionally preferring `targetEntity`). Returns `{ y, normal, entity }` or `null`.
 */
export function raycastTopSurfaceDown(x, topStartY, z, minY, sceneData, preferEntity = null) {
  let bestY = -Infinity;
  let bestEnt = null;
  let bestNrm = [0, 1, 0];

  const checkEnt = (e) => {
    if (!e || e.disabled || !e.solid) return;
    if (e.kind === 2 && e.state_open) return;
    if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk') return;
    const b = entityAABB(e);
    if (x < b[0] - 0.005 || x > b[3] + 0.005 || z < b[2] - 0.005 || z > b[5] + 0.005) return;
    let surfY = b[4];
    let nrm = [0, 1, 0];
    if (e.kind === 4) {
      surfY = rampFootprintHeight(e, x, z, 0.02);
      // Approximate slope normal for tilted ramp tops
      const sx = rampFootprintHeight(e, x + 0.08, z, 0.02) - rampFootprintHeight(e, x - 0.08, z, 0.02);
      const sz = rampFootprintHeight(e, x, z + 0.08, 0.02) - rampFootprintHeight(e, x, z - 0.08, 0.02);
      const nl = Math.hypot(-sx, 0.16, -sz) || 1;
      nrm = [-sx / nl, 0.16 / nl, -sz / nl];
    }
    if (surfY <= topStartY + 0.05 && surfY >= minY && surfY > bestY) {
      bestY = surfY;
      bestEnt = e;
      bestNrm = nrm;
    }
  };

  if (preferEntity) checkEnt(preferEntity);
  if (sceneData && Array.isArray(sceneData.entities)) {
    for (const e of sceneData.entities) {
      if (e === preferEntity) continue;
      if (!isClimbableWallEntity(e) && e.kind !== 4 && e.tag !== 'stairs') continue;
      checkEnt(e);
    }
  }
  return bestEnt ? { y: bestY, normal: bestNrm, entity: bestEnt } : null;
}

/**
 * Dynamic Two-Step Raycast Ledge Detector — works automatically on ANY world object
 * without manual tags or markers!
 *  - Step 1 (Forward Chest Ray): from chest `(x, y + 1.15, z)` forward along facing direction
 *    to detect wall contact point `(hitX, hitZ)` and outward wall normal `(nx, 0, nz)`.
 *  - Step 2 (Vertical Top Ray): starts above head `(y + 2.55)` stepped slightly inward past
 *    the wall face and casts straight downward to find the exact top face & edge `(topY, topNormal)`.
 *  - Step 3 (Shoulder-Width Hand Probes): computes Left & Right hand targets using
 *    `ANA_SHOULDER_HALF_W` and verifies each hand's exact top surface height & normal!
 */
export function detectLedgeTwoStepRaycast(player, sceneData, maxReach = 1.05, inwardDepth = 0.10) {
  if (!player || !sceneData || !Array.isArray(sceneData.entities)) return null;
  const fwdX = Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const chestY = player.y + 1.15;

  // Step 1: Forward Chest Ray against every climbable solid obstacle
  let bestHit = null;
  for (const e of sceneData.entities) {
    if (!isClimbableWallEntity(e)) continue;
    const b = entityAABB(e);
    // Obstacle must overlap vertical reach band around chest..head
    if (b[4] < player.y + 0.42 || b[1] > player.y + 2.25) continue;
    const hit = raySlab2D(player.x, player.z, fwdX, fwdZ, b[0], b[2], b[3], b[5], maxReach);
    if (!hit) continue;
    if (hit.nx * fwdX + hit.nz * fwdZ > -0.30) continue; // Must face front of wall
    if (!bestHit || hit.t < bestHit.dist) {
      bestHit = { entity: e, box: b, dist: hit.t, nx: hit.nx, nz: hit.nz };
    }
  }
  if (!bestHit) return null;

  const { entity, box, dist, nx, nz } = bestHit;
  const hitX = player.x + fwdX * dist;
  const hitZ = player.z + fwdZ * dist;
  const alongX = Math.abs(nx) > Math.abs(nz);
  const thickness = alongX ? (box[3] - box[0]) : (box[5] - box[2]);
  const safeInward = Math.min(Math.max(0.03, inwardDepth), Math.max(0.05, thickness * 0.50));

  // Step 2: Vertical Downward Ray above head + inward past wall face -> finds exact top face!
  const probeCenterX = hitX - nx * safeInward;
  const probeCenterZ = hitZ - nz * safeInward;
  const downStartY = Math.max(player.y + 2.55, box[4] + 0.35);
  const centerTop = raycastTopSurfaceDown(probeCenterX, downStartY, probeCenterZ, player.y + 0.40, sceneData, entity);
  if (!centerTop) return null;

  // Step 3: Shoulder-Width Left & Right hand targets along ledge tangent (right = fwd x up = (nz, 0, -nx))
  const rx = nz, rz = -nx;
  const [lxRaw, lzRaw] = clampHandPointOnBox(box, probeCenterX - rx * ANA_SHOULDER_HALF_W, probeCenterZ - rz * ANA_SHOULDER_HALF_W, 0.06);
  const [rxRaw, rzRaw] = clampHandPointOnBox(box, probeCenterX + rx * ANA_SHOULDER_HALF_W, probeCenterZ + rz * ANA_SHOULDER_HALF_W, 0.06);
  const leftTop  = raycastTopSurfaceDown(lxRaw, downStartY, lzRaw, player.y + 0.35, sceneData, entity) || centerTop;
  const rightTop = raycastTopSurfaceDown(rxRaw, downStartY, rzRaw, player.y + 0.35, sceneData, entity) || centerTop;

  return {
    entity,
    wallBox: box,
    dist,
    wallNormal: [nx, 0, nz],
    hitPoint: [hitX, chestY, hitZ],
    topY: centerTop.y,
    topNormal: centerTop.normal,
    leftHandPos:  [lxRaw, leftTop.y + 0.025, lzRaw],
    rightHandPos: [rxRaw, rightTop.y + 0.025, rzRaw],
    leftNormal:  leftTop.normal,
    rightNormal: rightTop.normal,
    inwardDepth: safeInward,
  };
}

function clampHandPointOnBox(box, x, z, margin = 0.07) {
  const minX = box[0] + margin, maxX = box[3] - margin;
  const minZ = box[2] + margin, maxZ = box[5] - margin;
  return [
    minX <= maxX ? clamp(x, minX, maxX) : (box[0] + box[3]) * 0.5,
    minZ <= maxZ ? clamp(z, minZ, maxZ) : (box[2] + box[5]) * 0.5,
  ];
}

function buildEdgeHandPair(box, nx, nz, ledgeY, anchorX, anchorZ, inwardDepth, spread = ANA_SHOULDER_HALF_W, yOffset = 0.025, opts = {}) {
  const alongX = Math.abs(nx) > Math.abs(nz);
  const thickness = alongX ? (box[3] - box[0]) : (box[5] - box[2]);
  const safeInward = Math.min(Math.max(0.01, inwardDepth), Math.max(0.04, thickness * 0.52));

  // Front edge point on the exact face Ana is facing
  const edgeX = alongX ? (nx > 0 ? box[3] : box[0]) : clamp(anchorX, box[0] + 0.08, box[3] - 0.08);
  const edgeZ = alongX ? clamp(anchorZ, box[2] + 0.08, box[5] - 0.08) : (nz > 0 ? box[5] : box[2]);

  // Right-handed tangent along the ledge when Ana faces (-nx, 0, -nz):
  //   right = fwd x up = (nz, 0, -nx),  left = (-nz, 0, nx)
  const rx = nz, rz = -nx;
  const inX = -nx, inZ = -nz;

  const lLat = -spread + (opts.leftLatShift || 0);
  const rLat =  spread + (opts.rightLatShift || 0);
  const lIn  = safeInward + (opts.leftInShift || 0);
  const rIn  = safeInward + (opts.rightInShift || 0);

  const [lx, lz] = clampHandPointOnBox(box, edgeX + rx * lLat + inX * lIn, edgeZ + rz * lLat + inZ * lIn, 0.06);
  const [rxP, rzP] = clampHandPointOnBox(box, edgeX + rx * rLat + inX * rIn, edgeZ + rz * rLat + inZ * rIn, 0.06);

  // Per-hand vertical downward surface probe if sceneData is supplied (handles uneven/stepped ledges!)
  let lSurfY = ledgeY, rSurfY = ledgeY;
  let lNrm = opts.normal || [0, 1, 0];
  let rNrm = opts.normal || [0, 1, 0];
  if (opts.sceneData && opts.leftY == null && opts.rightY == null) {
    const pL = raycastTopSurfaceDown(lx, ledgeY + 0.35, lz, ledgeY - 0.40, opts.sceneData);
    const pR = raycastTopSurfaceDown(rxP, ledgeY + 0.35, rzP, ledgeY - 0.40, opts.sceneData);
    if (pL) { lSurfY = pL.y; lNrm = opts.normal || pL.normal; }
    if (pR) { rSurfY = pR.y; rNrm = opts.normal || pR.normal; }
  }

  const lY = (opts.leftY ?? (lSurfY + yOffset)) + (opts.leftYShift || 0);
  const rY = (opts.rightY ?? (rSurfY + yOffset)) + (opts.rightYShift || 0);

  return {
    left:  { pos: [lx, lY, lz],    weight: opts.leftWeight ?? opts.weight ?? 1.0,  normal: lNrm },
    right: { pos: [rxP, rY, rzP],  weight: opts.rightWeight ?? opts.weight ?? 1.0, normal: rNrm },
    inwardDepth: safeInward,
    ledgeY,
  };
}

/**
 * Computes exact world-space 3D Left & Right Hand IK targets on the edges and top face
 * of objects during ALL Parkour & Climbing maneuvers — plus Two-Step Raycast anticipatory
 * mid-air ledge reach when jumping near ANY climbable edge in the world!
 *
 * Returns `null` when no hand contact/reach applies; otherwise:
 *   `{ mode, left: { pos, weight, normal }, right: { pos, weight, normal }, ledgeY, wallName }`
 */
export function computeParkourHandIKTargets(player, parkour, sceneData = null) {
  if (!player) return null;

  // 1. Active Parkour states using exact locked wallBox geometry + per-hand downward top probes
  if (parkour && parkour.state && parkour.state !== 'none' && parkour.wallBox) {
    const box = parkour.wallBox;
    const nx = parkour.normalX;
    const nz = parkour.normalZ;
    const ledgeY = parkour.ledgeY;
    const u = clamp(parkour.timer / Math.max(0.05, parkour.duration || 1.0), 0, 1);

    // A. LEDGE HANG: both hands locked directly onto the upper edge lip (+ alternating shimmy steps!)
    if (parkour.state === 'ledge_hang') {
      let leftLatShift = 0, rightLatShift = 0, leftYShift = 0, rightYShift = 0;
      if (parkour.shimmyDir !== 0) {
        const s = Math.sin(parkour.hangTime * 9.5);
        const dir = parkour.shimmyDir;
        leftLatShift  = Math.max(0, s) * 0.08 * dir;
        leftYShift    = Math.max(0, s) * 0.055;
        rightLatShift = Math.max(0, -s) * 0.08 * dir;
        rightYShift   = Math.max(0, -s) * 0.055;
      }
      const pair = buildEdgeHandPair(box, nx, nz, ledgeY, player.x, player.z, 0.08, ANA_SHOULDER_HALF_W, 0.025, {
        weight: 1.0,
        leftLatShift, rightLatShift, leftYShift, rightYShift,
        normal: [nx * 0.35, 0.94, nz * 0.35],
        sceneData,
      });
      return { mode: 'ledge_hang', ...pair, wallName: parkour.wallName };
    }

    // B. CLIMB UP / MANTLE: hands grip edge first (pull-up), then plant flat ON TOP FACE to push up!
    if (parkour.state === 'climb_up') {
      const topBlend = smoothstep(0.38, 0.68, u);
      const inward = 0.08 + topBlend * 0.20; // Slides from edge (0.08m) firmly onto TOP SURFACE (0.28m)!
      const weight = u < 0.80 ? 1.0 : (1.0 - smoothstep(0.80, 0.98, u));
      if (weight <= 0.02) return null;
      const anchorX = parkour.startPos ? (parkour.startPos[0] * (1 - u * 0.45) + player.x * (u * 0.45)) : player.x;
      const anchorZ = parkour.startPos ? (parkour.startPos[2] * (1 - u * 0.45) + player.z * (u * 0.45)) : player.z;
      const pair = buildEdgeHandPair(box, nx, nz, ledgeY, anchorX, anchorZ, inward, ANA_SHOULDER_HALF_W + 0.02, 0.025, {
        weight,
        normal: [0, 1, 0], // Palms parallel to the top surface!
        sceneData,
      });
      return { mode: 'climb_up', ...pair, wallName: parkour.wallName };
    }

    // C. VAULT: athletic hands planted directly ON THE TOP FACE of the obstacle while legs vault over!
    if (parkour.state === 'vault') {
      const fadeIn = smoothstep(0.0, 0.14, u);
      const fadeOut = 1.0 - smoothstep(0.66, 0.94, u);
      const weight = fadeIn * fadeOut;
      if (weight <= 0.02) return null;
      const anchorX = parkour.midPos ? parkour.midPos[0] : player.x;
      const anchorZ = parkour.midPos ? parkour.midPos[2] : player.z;
      const pair = buildEdgeHandPair(box, nx, nz, ledgeY, anchorX, anchorZ, 0.26, ANA_SHOULDER_HALF_W + 0.02, 0.025, {
        weight,
        rightInShift: 0.05, // Subtle athletic staggered parkour hand vault!
        leftInShift: -0.02,
        normal: [0, 1, 0],
        sceneData,
      });
      return { mode: 'vault', ...pair, wallName: parkour.wallName };
    }

    // D. WALL RUN: hands climb alternating up the vertical wall face & reach directly for the top edge!
    if (parkour.state === 'wall_run') {
      const dyToLedge = ledgeY - player.y;
      const nearTop = smoothstep(2.15, 1.45, dyToLedge);
      const cyc = Math.sin(parkour.timer * 14.0);
      const baseWallY = Math.min(ledgeY, player.y + 1.48);
      const leftY  = baseWallY * (1 - nearTop) + (ledgeY + 0.025) * nearTop + (1 - nearTop) * Math.max(0, cyc) * 0.16;
      const rightY = baseWallY * (1 - nearTop) + (ledgeY + 0.025) * nearTop + (1 - nearTop) * Math.max(0, -cyc) * 0.16;
      const inward = 0.015 + nearTop * 0.07;
      const pair = buildEdgeHandPair(box, nx, nz, ledgeY, player.x, player.z, inward, ANA_SHOULDER_HALF_W, 0.025, {
        weight: 0.92,
        leftY, rightY,
        normal: nearTop > 0.5 ? [0, 1, 0] : [nx, 0.15, nz],
      });
      return { mode: 'wall_run', ...pair, wallName: parkour.wallName };
    }
  }

  // 2. DYNAMIC TWO-STEP RAYCAST ANTICIPATORY REACH:
  // When jumping in mid-air near ANY unmarked object/ledge, Two-Step Raycast (chest forward + top downward)
  // finds the exact edge & top surface and smoothly blends Ana's hands toward it!
  if (!player.grounded && player.posture === 'standing' && !player.heldProp && !player.heldEntity && sceneData) {
    const det = detectLedgeTwoStepRaycast(player, sceneData, 1.05, 0.12);
    if (det) {
      const dy = det.topY - player.y;
      if (dy >= 0.42 && dy <= 2.35 && det.dist <= 0.96) {
        const proxW = smoothstep(0.96, 0.25, det.dist);
        const heightW = 1.0 - smoothstep(1.98, 2.35, dy);
        const weight = clamp(proxW * heightW * 0.92, 0, 0.92);
        if (weight > 0.08) {
          return {
            mode: 'airborne_reach',
            left:  { pos: det.leftHandPos,  weight, normal: det.leftNormal },
            right: { pos: det.rightHandPos, weight, normal: det.rightNormal },
            inwardDepth: det.inwardDepth,
            ledgeY: det.topY,
            wallName: det.entity.name,
          };
        }
      }
    }
  }

  return null;
}

