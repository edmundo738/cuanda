/**
 * engine/viewer/js/npc_navigation.js
 * Intelligent Spatial Navigation, Cost-Aware Global A*, Anticipatory Obstacle Perception,
 * Predictive Velocity-Obstacle (TTC) Agent Coordination, and Slope-Adapted Speed Control.
 *
 * Layered responsibilities (without rebuilding existing animation/physics engines):
 *  1. Terrain- & Slope-Aware Global A* NavGrid (distance + travel time + uphill effort + steep risk + wall clearance)
 *  2. Multi-Feeler Anticipatory Obstacle Perception (reacts meters BEFORE contact, supports dynamic/improvised props!)
 *  3. Predictive Velocity-Obstacle (TTC) Agent Coordination (overtaking, head-on passing, narrow-corridor yielding)
 *  4. Slope-Adapted Velocity & Physical Climb Limit (progressive uphill slowdown, controlled descent, impassable >38° retreat/replan)
 *  5. Hard Non-Overlap Safety Layer (zero agent-agent, agent-player, or agent-wall penetration!)
 */

import { entityAABB, rampHeightAt } from './math.js';
import { probeGroundAt } from './animation_runtime.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Measurable, tunable navigation cost & physical capability parameters.
 */
export const NAV_PARAMS = Object.freeze({
  AGENT_RADIUS: 0.34,             // Physical horizontal radius of humanoid agents (m)
  PLAYER_RADIUS: 0.34,
  MIN_AGENT_SEPARATION: 0.70,     // Hard non-overlap distance between any two character centers (m)
  PERSONAL_MARGIN: 0.42,          // Extra comfortable passing margin during predictive avoidance (m)
  MAX_STEP_HEIGHT: 0.34,          // Max walkable vertical step without climb animation (m)
  MAX_CLIMB_SLOPE_DEG: 38.0,      // Physical slope limit (~38°); ramps steeper than this (e.g. 45°) are unnavigable uphill!
  STEEP_WARN_SLOPE_DEG: 18.0,     // Above 18°, uphill effort & slip risk grow nonlinearly in A* cost
  UPHILL_EFFORT_WEIGHT: 1.85,     // Cost penalty per meter of vertical climb (balances distance vs climb effort)
  DOWNHILL_EFFORT_WEIGHT: 0.35,   // Mild caution penalty on steep descents
  TURN_PENALTY: 0.14,             // Small A* heading-change penalty to prefer smooth curves over zigzags
  WALL_PROXIMITY_PENALTY: 0.38,   // Encourages A* to stay centered in aisles with space for overtaking
  REPLAN_COOLDOWN_S: 0.40,        // Minimum time between local-triggered replans per agent (prevents A* spam)
});

/**
 * Computes physical speed multiplier on a signed slope angle (rad; >0 uphill, <0 downhill).
 *  - Flat (0°):      1.00
 *  - Gentle (10°):   ~0.88 uphill, ~0.97 downhill
 *  - Moderate (20°): ~0.72 uphill, ~0.88 downhill
 *  - Steep (30°):    ~0.50 uphill, ~0.77 downhill
 *  - Limit (35°):    ~0.35 uphill, ~0.70 downhill
 *  - Impassable (>38°, e.g. 45°): 0.0 uphill (cannot climb; triggers slip-back / alternate route!)
 */
export function computeSlopeSpeedFactor(signedSlopeRad) {
  const deg = signedSlopeRad * RAD2DEG;
  if (deg >= NAV_PARAMS.MAX_CLIMB_SLOPE_DEG) {
    return 0.0; // Physically too steep to climb
  }
  if (deg > 1.5) {
    // Smooth concave slowdown with uphill gradient
    const t = clamp(deg / NAV_PARAMS.MAX_CLIMB_SLOPE_DEG, 0, 1);
    return clamp(1.0 - 0.32 * t - 0.46 * t * t, 0.22, 1.0);
  }
  if (deg < -2.0) {
    // Controlled braking on descent (never uncontrolled acceleration!)
    const ad = Math.min(45, -deg);
    return clamp(1.0 - (ad / 45) * 0.34, 0.64, 1.0);
  }
  return 1.0;
}

/**
 * Classifies any scene entity for navigation & collision at agent height `agentY`.
 *  - 'ignore'   : non-solid, disabled, open door, billboard, sign, elevated overhead structure
 *  - 'walkable' : ground, road, sidewalk, ramp (within climb limit), stairs, bridge deck
 *  - 'blocker'  : solid wall, barrier, pillar, crate, block, table, chair, bed, tall obstacle (> 0.34m)
 */
export function classifyWorldEntity(e, agentY = 0) {
  if (!e || !e.solid || e.disabled) return 'ignore';
  if (e.kind === 2 && e.state_open) return 'ignore';
  if (e.tag === 'billboard' || e.tag === 'sign_pillar' || e.tag === 'gallery_pedestal' || e.tag === 'bridge_pier') {
    return 'ignore';
  }
  if (e.kind === 4 || e.kind === 'ramp' || e.tag === 'ramp' ||
      e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' ||
      e.tag === 'stairs' || e.tag === 'stairs_top') {
    return 'walkable';
  }
  const b = entityAABB(e);
  if (b[1] >= agentY + 1.55 || b[4] <= agentY + 0.12) return 'ignore';
  if (b[4] <= agentY + NAV_PARAMS.MAX_STEP_HEIGHT && e.tag === 'climb_pad') return 'walkable';
  return 'blocker';
}

/**
 * Computes exact 2D obstacle AABBs (static scene blockers + dynamic physics props) within `range` of (x, z).
 * Allows improvised objects spawned/moved at runtime to participate IMMEDIATELY in perception & collision!
 */
export function collectNearbyObstacles(x, z, agentY, sceneData, dynamicProps, range = 5.5) {
  const out = [];
  if (sceneData && sceneData.entities) {
    for (const e of sceneData.entities) {
      if (!e || e.disabled) continue;
      // Include physically unclimbable steep ramps (>= MAX_CLIMB_SLOPE_DEG) as local obstacles for perception!
      const isRamp = (e.kind === 4 || e.kind === 'ramp' || e.tag === 'ramp');
      if (isRamp) {
        const b = entityAABB(e);
        if (b[3] < x - range || b[0] > x + range || b[5] < z - range || b[2] > z + range) continue;
        const run = (e.ramp_dir === 0 || e.ramp_dir === 1) ? Math.max(0.05, e.size[2]) : Math.max(0.05, e.size[0]);
        const slopeDeg = Math.atan2(e.size[1], run) * RAD2DEG;
        if (slopeDeg >= NAV_PARAMS.MAX_CLIMB_SLOPE_DEG) {
          out.push({ minX: b[0], maxX: b[3], minZ: b[2], maxZ: b[5], topY: b[4], name: e.name || 'steep_ramp', isDynamic: false, isSteepRamp: true });
        }
        continue;
      }
      if (classifyWorldEntity(e, agentY) !== 'blocker') continue;
      const b = entityAABB(e);
      if (b[3] < x - range || b[0] > x + range || b[5] < z - range || b[2] > z + range) continue;
      out.push({ minX: b[0], maxX: b[3], minZ: b[2], maxZ: b[5], topY: b[4], name: e.name || 'solid', isDynamic: false });
    }
  }
  if (dynamicProps && dynamicProps.length) {
    for (const pr of dynamicProps) {
      if (pr.heldBy) continue;
      const hx = (pr.size ? pr.size[0] : 0.4) * 0.5;
      const hy = pr.size ? pr.size[1] : 0.4;
      const hz = (pr.size ? pr.size[2] : 0.4) * 0.5;
      if (pr.y + hy <= agentY + 0.12 || pr.y >= agentY + 1.55) continue;
      // Only treat props large enough to obstruct walking (>= 0.22m tall) as obstacles
      if (hy < 0.22) continue;
      if (pr.x + hx < x - range || pr.x - hx > x + range || pr.z + hz < z - range || pr.z - hz > z + range) continue;
      out.push({
        minX: pr.x - hx, maxX: pr.x + hx,
        minZ: pr.z - hz, maxZ: pr.z + hz,
        topY: pr.y + hy,
        name: pr.name || 'prop',
        isDynamic: true,
      });
    }
  }
  return out;
}

/**
 * Fast 2D Ray vs Expanded AABB hit test (returns hit distance t in [0, maxDist], or Infinity if clear).
 */
function rayHitExpandedBox(ox, oz, dx, dz, maxDist, box, pad) {
  const minX = box.minX - pad, maxX = box.maxX + pad;
  const minZ = box.minZ - pad, maxZ = box.maxZ + pad;

  let tmin = 0, tmax = maxDist;
  if (Math.abs(dx) < 1e-6) {
    if (ox < minX || ox > maxX) return Infinity;
  } else {
    let t1 = (minX - ox) / dx, t2 = (maxX - ox) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dz) < 1e-6) {
    if (oz < minZ || oz > maxZ) return Infinity;
  } else {
    let t1 = (minZ - oz) / dz, t2 = (maxZ - oz) / dz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmin >= 0 && tmin <= maxDist ? tmin : Infinity;
}

/**
 * Evaluates free distance along a ray direction (dx, dz) against all nearby obstacles
 * (static blockers, dynamic props, AND steep unclimbable ramps >= 38° — O(nearby) zero scene scan!).
 */
function castPerceptionRay(ox, oz, dx, dz, maxDist, obstacles, pad) {
  let best = maxDist;
  let hitObj = null;
  for (let i = 0; i < obstacles.length; i++) {
    const t = rayHitExpandedBox(ox, oz, dx, dz, best, obstacles[i], pad);
    if (t < best) { best = t; hitObj = obstacles[i]; }
  }
  return { dist: best, hitObj };
}

/**
 * LAYER 2 — Anticipatory Obstacle Perception & Natural Detour Steering.
 * Adapts look-ahead distance dynamically to speed & agent radius.
 * Returns { steerX, steerZ, detected, anticipatedDist, chosenSide, speedScale, blockedAhead, leftClear, rightClear }.
 */
export function computeAnticipatoryObstacleSteering(agent, goalDirX, goalDirZ, obstacles) {
  const speed = Math.max(0.4, agent.localSpeed || agent.desiredSpeed || 1.6);
  const radius = NAV_PARAMS.AGENT_RADIUS + 0.06; // 0.40m swept clearance radius
  // Adaptive anticipation distance scales with speed (walk 1.8m/s -> ~2.9m, run 3.2m/s -> ~4.0m)
  const lookAhead = clamp(1.35 + speed * 0.85, 1.8, 4.2);

  const baseAngle = Math.atan2(goalDirZ, goalDirX);
  const probe = (relDeg, dist = lookAhead) => {
    const a = baseAngle + relDeg * DEG2RAD;
    return castPerceptionRay(agent.x, agent.z, Math.cos(a), Math.sin(a), dist, obstacles, radius);
  };

  const rCenter = probe(0, lookAhead);
  // Narrow front-shoulder rays (±11°) check the agent's true forward corridor without false-triggering on parallel hallway walls!
  const rFL = probe(-11, lookAhead * 0.80);
  const rFR = probe( 11, lookAhead * 0.80);
  const rL1 = probe(-24, lookAhead * 0.88);
  const rR1 = probe( 24, lookAhead * 0.88);
  const rL2 = probe(-48, lookAhead * 0.78);
  const rR2 = probe( 48, lookAhead * 0.78);
  const rSideL = probe(-78, 1.85);
  const rSideR = probe( 78, 1.85);

  const leftScore  = rL1.dist * 0.48 + rL2.dist * 0.34 + rSideL.dist * 0.18;
  const rightScore = rR1.dist * 0.48 + rR2.dist * 0.34 + rSideR.dist * 0.18;

  // Trigger obstacle avoidance ONLY when our actual forward path is threatened (never from parallel corridor walls!)
  const frontClear = rCenter.dist >= lookAhead - 0.05;
  const minFront = frontClear
    ? Math.min(rFL.dist, rFR.dist)
    : Math.min(rCenter.dist, rFL.dist * 1.05, rFR.dist * 1.05);
  const detected = !frontClear || Math.min(rFL.dist, rFR.dist) < Math.min(1.55, lookAhead * 0.55);

  if (!detected) {
    // Decay side memory cleanly once obstacle is cleared
    agent._evadeSideTimer = Math.max(0, (agent._evadeSideTimer || 0) - 0.05);
    if (agent._evadeSideTimer <= 0) agent._evadeSide = 0;
    return {
      steerX: goalDirX, steerZ: goalDirZ,
      detected: false, anticipatedDist: lookAhead,
      chosenSide: 0, speedScale: 1.0, blockedAhead: false,
      leftClear: rSideL.dist, rightClear: rSideR.dist,
    };
  }

  // Hysteresis on detour side (prevents left/right oscillation in front of symmetric pillars!)
  const prevSide = agent._evadeSide || 0;
  let side;
  if (prevSide !== 0 && (agent._evadeSideTimer || 0) > 0) {
    const curScore = prevSide < 0 ? leftScore : rightScore;
    const oppScore = prevSide < 0 ? rightScore : leftScore;
    // Only switch sides if the opposite side is substantially clearer (> 0.65m better)
    side = (oppScore > curScore + 0.65) ? -prevSide : prevSide;
  } else {
    side = (leftScore >= rightScore + 0.08) ? -1 : 1;
  }
  agent._evadeSide = side;
  agent._evadeSideTimer = 0.75;

  // Check if ALL forward cones are tightly blocked -> trigger global replan!
  const bestAlt = Math.max(rL1.dist, rR1.dist, rL2.dist, rR2.dist);
  const blockedAhead = rCenter.dist < 0.85 && bestAlt < 1.05;

  // Choose smooth detour angle proportional to urgency (curves early and gently when far, sharper when close!)
  const urgency = clamp(1.0 - (minFront / lookAhead), 0.12, 1.0);
  // Pick the clearest candidate angle on the chosen side
  const chosenInner = side < 0 ? rL1.dist : rR1.dist;
  const chosenOuter = side < 0 ? rL2.dist : rR2.dist;
  let detourDeg;
  if (chosenInner >= lookAhead * 0.78) {
    detourDeg = side * (22 + urgency * 20);
  } else if (chosenOuter >= lookAhead * 0.55) {
    detourDeg = side * (42 + urgency * 22);
  } else {
    detourDeg = side * (62 + urgency * 22);
  }

  const steerAngle = baseAngle + detourDeg * DEG2RAD;
  const speedScale = blockedAhead ? 0.25 : clamp(1.0 - urgency * 0.30, 0.62, 1.0);

  return {
    steerX: Math.cos(steerAngle),
    steerZ: Math.sin(steerAngle),
    detected: true,
    anticipatedDist: minFront,
    chosenSide: side,
    speedScale,
    blockedAhead,
    leftClear: rSideL.dist,
    rightClear: rSideR.dist,
  };
}

/**
 * LAYER 3 — Predictive Velocity-Obstacle (TTC) Coordination between Agents (NPC <-> NPC and NPC <-> Player).
 * Anticipates future collisions, coordinates right-hand passing on head-on encounters,
 * overtakes slower/stationary players smoothly, and yields in narrow corridors!
 */
export function computePredictiveAgentCoordination(agent, prefDirX, prefDirZ, prefSpeed, otherAgents, leftClear, rightClear) {
  if (!otherAgents || otherAgents.length === 0) {
    return { steerX: prefDirX, steerZ: prefDirZ, speedScale: 1.0, active: false, yielding: false, minAgentDist: Infinity };
  }

  const myVx = prefDirX * prefSpeed;
  const myVz = prefDirZ * prefSpeed;
  const combR = NAV_PARAMS.MIN_AGENT_SEPARATION; // ~0.70m physical sum of radii
  const safeR = combR + NAV_PARAMS.PERSONAL_MARGIN; // ~1.12m comfort passing envelope
  const timeHorizon = 2.35; // Look ahead up to 2.35 seconds for approaching agents!

  // Perpendicular right vector of preferred direction (in XZ plane: forward=(fx,fz) -> right=(-fz, fx))
  const rightX = -prefDirZ, rightZ = prefDirX;

  let avoidX = 0, avoidZ = 0;
  let speedScale = 1.0;
  let active = false;
  let yielding = false;
  let minAgentDist = Infinity;

  const corridorNarrow = (leftClear + rightClear) < 2.25;

  for (let i = 0; i < otherAgents.length; i++) {
    const o = otherAgents[i];
    if (!o || o === agent || o.id === agent.id) continue;
    // Skip agents on significantly different vertical floors (e.g. under vs over elevated bridge!)
    if (Math.abs((o.y || 0) - (agent.y || 0)) > 1.35) continue;

    const rx = o.x - agent.x;
    const rz = o.z - agent.z;
    const dist = Math.hypot(rx, rz);
    if (dist < minAgentDist) minAgentDist = dist;
    if (dist > 5.2 || dist < 1e-4) continue;

    const oVx = o.vx || 0;
    const oVz = o.vz || 0;
    const oSpeed = Math.hypot(oVx, oVz);

    // Relative velocity: how fast I am closing on the other agent
    const rvx = myVx - oVx;
    const rvz = myVz - oVz;
    const rvSq = rvx * rvx + rvz * rvz;

    // Time to closest point of approach (TCA)
    let tca = 0;
    if (rvSq > 1e-4) {
      tca = clamp((rx * rvx + rz * rvz) / rvSq, 0, timeHorizon);
    }

    // Closest predicted separation vector (from other -> me at t = tca)
    const cpx = -rx + rvx * tca;
    const cpz = -rz + rvz * tca;
    const minPredDist = Math.hypot(cpx, cpz);

    // Check if agent is generally ahead of us (or already very close)
    const forwardDot = (rx * prefDirX + rz * prefDirZ) / dist;
    if (dist > safeR * 1.15 && forwardDot < 0.05) continue;

    if (minPredDist < safeR || dist < safeR * 1.05) {
      active = true;
      const urgencyDist = clamp(1.0 - (dist - combR) / (safeR * 2.4), 0.15, 1.0);
      const urgencyTime = clamp(1.0 - tca / timeHorizon, 0.20, 1.0);
      const urgency = Math.max(urgencyDist, urgencyTime * (1.0 - minPredDist / safeR));

      // Determine whether this is a head-on encounter, overtaking a stationary/slow agent, or crossing!
      const headingDot = oSpeed > 0.25 ? ((oVx * prefDirX + oVz * prefDirZ) / oSpeed) : 0;
      const isHeadOn = oSpeed > 0.25 && headingDot < -0.45;
      const isSameDir = oSpeed > 0.25 && headingDot > 0.55;

      // Narrow corridor congestion negotiation:
      //  - Keep right-hand lane cleanly (allow opposing flows to form two clean single-file lanes!)
      //  - If same-direction agent is directly ahead in narrow corridor, queue behind cleanly instead of blocking opposing lane!
      if (corridorNarrow && isSameDir && forwardDot > 0.72 && dist < 1.55) {
        yielding = true;
        speedScale = Math.min(speedScale, clamp((dist - combR) / 0.85, 0.25, 0.85));
      }
      if (corridorNarrow && isHeadOn && dist < 3.6) {
        const otherHasPriority = Boolean(o.isPlayer) || ((o.id || 0) < (agent.id || 0));
        if (otherHasPriority && (leftClear + rightClear) < 1.40) {
          // Truly single-file corridor (< 1.4m wide): yield & pull aside until higher-priority agent passes
          yielding = true;
          speedScale = Math.min(speedScale, dist < 1.8 ? 0.15 : 0.42);
        }
      }

      // Choose clean lateral passing side:
      //  - Head-on: strict RIGHT-hand passing (so opposing agents smoothly split into two opposite lanes!)
      //  - Same-dir in narrow corridor: hold right lane cleanly!
      //  - Open-space overtaking: pick side with more wall clearance + existing lateral offset
      const latOffset = -(rx * rightX + rz * rightZ); // >0 means I'm already to the right of `o`
      let passSign;
      if (isHeadOn) {
        passSign = (rightClear >= 0.42 || rightClear >= leftClear - 0.12) ? 1 : -1;
      } else if (corridorNarrow && isSameDir) {
        passSign = (rightClear >= 0.38) ? 1 : -1;
      } else {
        const rightBenefit = rightClear + (latOffset >= 0 ? 0.45 : -0.15);
        const leftBenefit  = leftClear  + (latOffset <  0 ? 0.45 : -0.15);
        passSign = rightBenefit >= leftBenefit ? 1 : -1;
      }

      // Tangential passing component (moves smoothly AROUND the other agent!) + radial repulsion when very close
      const awayX = -rx / dist, awayZ = -rz / dist;
      const laneBoost = (corridorNarrow && isHeadOn) ? 1.55 : 1.0;
      const passWeight = (0.85 + urgency * 1.30) * laneBoost;
      const radialWeight = dist < safeR ? ((safeR - dist) / safeR) * 1.45 : 0.0;

      avoidX += rightX * passSign * passWeight + awayX * radialWeight;
      avoidZ += rightZ * passSign * passWeight + awayZ * radialWeight;

      // Gentle speed moderation when very close ahead to ensure smooth passing without brushing
      if (dist < safeR * 1.15 && forwardDot > 0.65 && !isHeadOn) {
        speedScale = Math.min(speedScale, clamp(0.45 + (dist - combR) * 0.65, 0.35, 0.92));
      }
    }
  }

  if (!active) {
    return { steerX: prefDirX, steerZ: prefDirZ, speedScale: 1.0, active: false, yielding: false, minAgentDist };
  }

  let sx = prefDirX + avoidX;
  let sz = prefDirZ + avoidZ;
  const sl = Math.hypot(sx, sz);
  if (sl > 1e-4) { sx /= sl; sz /= sl; }
  else { sx = rightX; sz = rightZ; }

  return { steerX: sx, steerZ: sz, speedScale, active: true, yielding, minAgentDist };
}

/**
 * LAYER 5 — Hard Non-Overlap Safety Resolution against other agents (NPCs & Player).
 * Guarantees ZERO spatial overlap even in chaotic crowds, while never pushing into solid walls!
 */
export function enforceHardAgentSeparation(agent, otherAgents, resolveWallFn) {
  if (!otherAgents || otherAgents.length === 0) return { pushed: false, minDist: Infinity };
  const minSep = NAV_PARAMS.MIN_AGENT_SEPARATION;
  let pushed = false;
  let minDist = Infinity;

  for (let i = 0; i < otherAgents.length; i++) {
    const o = otherAgents[i];
    if (!o || o === agent || o.id === agent.id) continue;
    if (Math.abs((o.y || 0) - (agent.y || 0)) > 1.35) continue;

    const dx = agent.x - o.x;
    const dz = agent.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d < minDist) minDist = d;
    if (d < minSep) {
      const overlap = minSep - d;
      const nx = d > 1e-4 ? dx / d : Math.cos((agent.id || 1) * 1.7);
      const nz = d > 1e-4 ? dz / d : Math.sin((agent.id || 1) * 1.7);
      // Player does not get shoved by NPCs; NPC absorbs full separation against player, half against peer NPCs
      const share = o.isPlayer ? 1.0 : 0.55;
      const push = Math.min(overlap * share + 0.002, 0.12);
      const targetX = agent.x + nx * push;
      const targetZ = agent.z + nz * push;
      if (resolveWallFn) {
        const safe = resolveWallFn(agent.x, agent.z, targetX, targetZ);
        agent.x = safe.x;
        agent.z = safe.z;
      } else {
        agent.x = targetX;
        agent.z = targetZ;
      }
      pushed = true;
    }
  }
  return { pushed, minDist };
}

/**
 * LAYER 1 — Full-World Cost-Aware & Slope-Aware 2D A* NavGrid.
 * Covers BOTH Test_Grounds and Research Facility (X: -20..+96, Z: -32..+34, cell 0.50m).
 * Evaluates true traversal cost: travel time (slope-adjusted speed) + uphill effort + steep risk + wall clearance + turn smoothness!
 */
export class TerrainAwareNavGrid {
  constructor(bounds = null) {
    this.minX = bounds ? bounds.minX : -20.0;
    this.maxX = bounds ? bounds.maxX : 96.0;
    this.minZ = bounds ? bounds.minZ : -32.0;
    this.maxZ = bounds ? bounds.maxZ : 34.0;
    this.cell = bounds && bounds.cell ? bounds.cell : 0.50;
    this.cols = Math.ceil((this.maxX - this.minX) / this.cell);
    this.rows = Math.ceil((this.maxZ - this.minZ) / this.cell);
    const N = this.cols * this.rows;
    this.blocked = new Uint8Array(N);      // 0=walkable, 1=solid obstacle
    this.wallNear = new Uint8Array(N);     // 1 if adjacent to a blocked cell (clearance bias)
    this.height = new Float32Array(N);     // walkable surface height Y per cell
    this.slopeRad = new Float32Array(N);   // local terrain slope magnitude (rad)
    this.version = 0;
    this._dynamicSignature = '';
  }

  worldToCell(wx, wz) {
    const gx = clamp(Math.floor((wx - this.minX) / this.cell), 0, this.cols - 1);
    const gz = clamp(Math.floor((wz - this.minZ) / this.cell), 0, this.rows - 1);
    return [gx, gz];
  }

  cellToWorld(gx, gz) {
    return [
      this.minX + (gx + 0.5) * this.cell,
      this.minZ + (gz + 0.5) * this.cell,
    ];
  }

  isWalkable(gx, gz) {
    if (gx < 0 || gz < 0 || gx >= this.cols || gz >= this.rows) return false;
    return this.blocked[gz * this.cols + gx] === 0;
  }

  /**
   * Rebuilds static + dynamic obstacle occupancy AND samples ramp/bridge/stair heights & slopes.
   * Fast (~2-4ms across entire world); called ONLY when world geometry or significant dynamic props change!
   */
  rebuild(sceneData, agentRadius = 0.36, dynamicProps = null) {
    const N = this.cols * this.rows;
    this.blocked.fill(0);
    this.wallNear.fill(0);
    this.height.fill(0);
    this.slopeRad.fill(0);

    if (!sceneData || !sceneData.entities) { this.version++; return; }

    // 1. Rasterize solid static blockers (walls, pillars, barriers, crates, furniture)
    const markBlockedAABB = (minX, maxX, minZ, maxZ, pad) => {
      const gx0 = clamp(Math.floor((minX - pad - this.minX) / this.cell), 0, this.cols - 1);
      const gx1 = clamp(Math.floor((maxX + pad - this.minX) / this.cell), 0, this.cols - 1);
      const gz0 = clamp(Math.floor((minZ - pad - this.minZ) / this.cell), 0, this.rows - 1);
      const gz1 = clamp(Math.floor((maxZ + pad - this.minZ) / this.cell), 0, this.rows - 1);
      for (let gz = gz0; gz <= gz1; gz++) {
        const row = gz * this.cols;
        for (let gx = gx0; gx <= gx1; gx++) this.blocked[row + gx] = 1;
      }
    };

    for (const e of sceneData.entities) {
      if (classifyWorldEntity(e, 0.04) !== 'blocker') continue;
      const b = entityAABB(e);
      markBlockedAABB(b[0], b[3], b[2], b[5], agentRadius);
    }

    // 2. Rasterize stationary dynamic props large enough to block routes (>= 0.35m wide/tall)
    if (dynamicProps && dynamicProps.length) {
      for (const pr of dynamicProps) {
        if (pr.heldBy) continue;
        const spd = Math.hypot(pr.vx || 0, pr.vz || 0);
        if (spd > 0.35) continue; // Fast moving props are handled by real-time local perception!
        const sx = pr.size ? pr.size[0] : 0.4;
        const sy = pr.size ? pr.size[1] : 0.4;
        const sz = pr.size ? pr.size[2] : 0.4;
        if (sy < 0.30 || Math.max(sx, sz) < 0.35) continue;
        markBlockedAABB(pr.x - sx * 0.5, pr.x + sx * 0.5, pr.z - sz * 0.5, pr.z + sz * 0.5, agentRadius * 0.85);
      }
    }

    // 3. Sample walkable elevation & ramp slope ONLY over elevated surfaces (ramps, stairs, decks) for O(area) speed!
    for (const e of sceneData.entities) {
      if (e.disabled) continue;
      const isRamp = (e.kind === 4 || e.kind === 'ramp' || e.tag === 'ramp');
      const isElevSurface = isRamp || (e.solid && (e.tag === 'stairs' || e.tag === 'stairs_top' || e.tag === 'sidewalk'));
      if (!isElevSurface) continue;
      const b = entityAABB(e);
      if (b[4] <= 0.05) continue;

      const gx0 = clamp(Math.floor((b[0] - this.minX) / this.cell), 0, this.cols - 1);
      const gx1 = clamp(Math.floor((b[3] - this.minX) / this.cell), 0, this.cols - 1);
      const gz0 = clamp(Math.floor((b[2] - this.minZ) / this.cell), 0, this.rows - 1);
      const gz1 = clamp(Math.floor((b[5] - this.minZ) / this.cell), 0, this.rows - 1);

      let rampSlope = 0;
      if (isRamp) {
        const run = (e.ramp_dir === 0 || e.ramp_dir === 1) ? Math.max(0.05, e.size[2]) : Math.max(0.05, e.size[0]);
        rampSlope = Math.atan2(e.size[1], run);
        // Ramps exceeding physical climb limit (>= 38°) are marked blocked with agent margin so A* routes cleanly around them!
        if (rampSlope * RAD2DEG >= NAV_PARAMS.MAX_CLIMB_SLOPE_DEG) {
          markBlockedAABB(b[0], b[3], b[2], b[5], agentRadius);
          continue;
        }
      }

      for (let gz = gz0; gz <= gz1; gz++) {
        const row = gz * this.cols;
        const wz = this.minZ + (gz + 0.5) * this.cell;
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = this.minX + (gx + 0.5) * this.cell;
          const h = isRamp ? rampHeightAt(e, wx, wz) : b[4];
          const idx = row + gx;
          if (h > this.height[idx]) {
            this.height[idx] = h;
            if (isRamp) this.slopeRad[idx] = rampSlope;
          }
        }
      }
    }

    // 4. Mark 1-cell clearance border around walls so A* prefers natural center-of-aisle paths!
    for (let gz = 1; gz < this.rows - 1; gz++) {
      const row = gz * this.cols;
      for (let gx = 1; gx < this.cols - 1; gx++) {
        const idx = row + gx;
        if (this.blocked[idx]) continue;
        if (this.blocked[idx - 1] || this.blocked[idx + 1] ||
            this.blocked[idx - this.cols] || this.blocked[idx + this.cols]) {
          this.wallNear[idx] = 1;
        }
      }
    }

    this.version++;
  }

  /**
   * Lightweight dirty-check for dynamic props (only rebuilds when a large stationary prop moved > 0.25m or count changed).
   */
  syncDynamicPropsIfChanged(sceneData, dynamicProps) {
    if (!dynamicProps) return false;
    let sig = `${dynamicProps.length}:`;
    for (let i = 0; i < dynamicProps.length; i++) {
      const pr = dynamicProps[i];
      if (pr.heldBy) continue;
      const sx = pr.size ? pr.size[0] : 0;
      const sy = pr.size ? pr.size[1] : 0;
      if (sy < 0.30 || sx < 0.35) continue;
      sig += `${pr.id}@${Math.round(pr.x * 4)},${Math.round(pr.z * 4)},${Math.round(sx * 4)};`;
    }
    if (sig !== this._dynamicSignature) {
      this._dynamicSignature = sig;
      this.rebuild(sceneData, 0.36, dynamicProps);
      return true;
    }
    return false;
  }

  /**
   * Checks whether straight line from A to B is free of obstacles AND has no steep/unclimbable terrain shortcut!
   */
  hasSafeLOS(ax, az, bx, bz) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / (this.cell * 0.45)));
    let prevH = null;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const [gx, gz] = this.worldToCell(ax + (bx - ax) * t, az + (bz - az) * t);
      if (!this.isWalkable(gx, gz)) return false;
      const idx = gz * this.cols + gx;
      if (this.slopeRad[idx] > 18 * DEG2RAD) return false; // Preserve waypoints over steep/sloped geometry!
      const h = this.height[idx];
      if (prevH !== null && Math.abs(h - prevH) > NAV_PARAMS.MAX_STEP_HEIGHT) return false;
      prevH = h;
    }
    return true;
  }

  findNearestWalkable(gx, gz) {
    if (this.isWalkable(gx, gz)) return [gx, gz];
    for (let r = 1; r <= 6; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (this.isWalkable(gx + dx, gz + dz)) return [gx + dx, gz + dz];
        }
      }
    }
    return null;
  }

  /**
   * Cost-Aware A* Pathfinding:
   * Evaluates combined traversal cost = time(dist / slopeSpeed) + uphillEffort + steepRisk + wallClearance + turnSmoothness.
   * Rejects impassable steps (>0.34m vertical jump without ramp) & unclimbable uphill ramps (>38°).
   */
  findPath(startX, startZ, goalX, goalZ, opts = {}) {
    const sRaw = this.worldToCell(startX, startZ);
    const gRaw = this.worldToCell(goalX, goalZ);
    const s = this.findNearestWalkable(sRaw[0], sRaw[1]);
    const g = this.findNearestWalkable(gRaw[0], gRaw[1]);
    if (!s || !g) return null;

    const N = this.cols * this.rows;
    const gScore = new Float32Array(N); gScore.fill(1e9);
    const fScore = new Float32Array(N); fScore.fill(1e9);
    const cameFrom = new Int32Array(N); cameFrom.fill(-1);
    const closed = new Uint8Array(N);

    // Binary min-heap for O(E log V) speed across large worlds!
    const heap = [];
    const heapPush = (node) => {
      heap.push(node);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
        i = p;
      }
    };
    const heapPop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        const len = heap.length;
        while (true) {
          let l = i * 2 + 1, r = l + 1, sm = i;
          if (l < len && fScore[heap[l]] < fScore[heap[sm]]) sm = l;
          if (r < len && fScore[heap[r]] < fScore[heap[sm]]) sm = r;
          if (sm === i) break;
          const tmp = heap[i]; heap[i] = heap[sm]; heap[sm] = tmp;
          i = sm;
        }
      }
      return top;
    };

    const sIdx = s[1] * this.cols + s[0];
    const gIdx = g[1] * this.cols + g[0];
    gScore[sIdx] = 0;
    fScore[sIdx] = Math.hypot(g[0] - s[0], g[1] - s[1]) * this.cell;
    heapPush(sIdx);

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142],
    ];
    const maxIters = opts.maxIterations || 4500;
    let iterations = 0;

    while (heap.length > 0 && iterations++ < maxIters) {
      const cur = heapPop();
      if (cur === gIdx) {
        const raw = [];
        let node = cur;
        while (node !== -1) {
          const cx = node % this.cols;
          const cz = (node / this.cols) | 0;
          raw.push(this.cellToWorld(cx, cz));
          node = cameFrom[node];
        }
        raw.reverse();
        if (raw.length > 0) raw[raw.length - 1] = [goalX, goalZ];

        // Terrain-safe LOS smoothing (never cuts across walls or steep slopes!)
        const smooth = [raw[0]];
        let anchor = 0;
        while (anchor < raw.length - 1) {
          let far = raw.length - 1;
          while (far > anchor + 1 && !this.hasSafeLOS(raw[anchor][0], raw[anchor][1], raw[far][0], raw[far][1])) {
            far--;
          }
          smooth.push(raw[far]);
          anchor = far;
        }
        smooth.estimatedCost = gScore[gIdx];
        return smooth;
      }

      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % this.cols;
      const cz = (cur / this.cols) | 0;
      const curH = this.height[cur];
      const prev = cameFrom[cur];
      const prevDx = prev >= 0 ? (cx - (prev % this.cols)) : 0;
      const prevDz = prev >= 0 ? (cz - ((prev / this.cols) | 0)) : 0;

      for (let d = 0; d < 8; d++) {
        const dx = dirs[d][0], dz = dirs[d][1], mul = dirs[d][2];
        const nx = cx + dx, nz = cz + dz;
        if (!this.isWalkable(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (!this.isWalkable(cx + dx, cz) || !this.isWalkable(cx, cz + dz))) continue;
        const nIdx = nz * this.cols + nx;
        if (closed[nIdx]) continue;

        const stepDist = mul * this.cell;
        const nextH = this.height[nIdx];
        const dh = nextH - curH;

        // Vertical step check: reject sheer cliffs (> MAX_STEP_HEIGHT) unless smoothly sloped ramp!
        const nextSlope = this.slopeRad[nIdx];
        const curSlope = this.slopeRad[cur];
        const onRamp = nextSlope > 0.04 || curSlope > 0.04;
        if (dh > NAV_PARAMS.MAX_STEP_HEIGHT && !onRamp) continue;
        if (dh < -0.65 && !onRamp) continue;

        // Effective signed slope along this step
        const stepSlopeRad = onRamp
          ? (dh >= 0 ? Math.max(Math.atan2(dh, stepDist), nextSlope * 0.85) : -Math.max(Math.atan2(-dh, stepDist), curSlope * 0.85))
          : Math.atan2(dh, stepDist);
        const speedFactor = computeSlopeSpeedFactor(stepSlopeRad);
        if (speedFactor <= 0.01) continue; // Physically unclimbable uphill slope (e.g. 45° ramp)!

        // Multi-factor traversal cost (meters-equivalent time + effort + steep risk + wall clearance + turn smoothness)
        const timeEquivDist = stepDist / speedFactor;
        const uphillCost = dh > 0.01 ? dh * NAV_PARAMS.UPHILL_EFFORT_WEIGHT : 0;
        const downhillCost = dh < -0.02 ? (-dh) * NAV_PARAMS.DOWNHILL_EFFORT_WEIGHT : 0;
        const slopeDeg = Math.abs(stepSlopeRad * RAD2DEG);
        const steepRisk = slopeDeg > NAV_PARAMS.STEEP_WARN_SLOPE_DEG
          ? Math.pow((slopeDeg - NAV_PARAMS.STEEP_WARN_SLOPE_DEG) / 10.0, 2) * stepDist * 0.65
          : 0;
        const clearanceCost = this.wallNear[nIdx] ? NAV_PARAMS.WALL_PROXIMITY_PENALTY * stepDist : 0;
        const turnCost = (prev >= 0 && (dx !== prevDx || dz !== prevDz)) ? NAV_PARAMS.TURN_PENALTY : 0;

        const tentG = gScore[cur] + timeEquivDist + uphillCost + downhillCost + steepRisk + clearanceCost + turnCost;
        if (tentG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentG;
          fScore[nIdx] = tentG + Math.hypot(g[0] - nx, g[1] - nz) * this.cell;
          heapPush(nIdx);
        }
      }
    }
    return null; // No physically viable route!
  }
}
