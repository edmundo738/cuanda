/**
 * engine/viewer/js/facility_npcs.js
 * Autonomous NPC System for the Cúanda Animation & Physics Research Facility.
 *
 * Includes:
 *  - Real-time 2D A* NavGrid covering the Facility (rebuilt dynamically when Dev Menu toggles/spawns obstacles)
 *  - 3 Parallel Comparative Track Runners (Bridge / Flat / Uneven) with identical run animation + live lap metrics
 *  - 2 Obstacle Navigation Arena Agents (dynamic obstacle avoidance, route comparison, block detection & A* replan)
 *  - 1 Ground Contact Lab Walker (continuous stairs 16/25/32cm + ramps 12/20/28deg circuit)
 *  - 1 Interactive Physics & Combat Sparring NPC (reacts to player punches/kicks with hit/stagger/knockback/recover)
 *  - Live Skin/Model Switching ('ana' | 'mateus' | 'kito' | 'dummy') preserving NPC task, route & state!
 */

import {
  createCharacterAnimState,
  stepRetargetedAnimation,
  computeGroundedRigSkinMatrices,
  evaluateSimpleRigFromPack,
  probeGroundAt,
} from './animation_runtime.js';
import { createLocomotionController, stepLocomotionController } from './character_animator.js';
import { updateUniversalSurfaceContactForActor } from './surface_contact_system.js';
import { entityAABB } from './math.js';
import {
  NAV_PARAMS,
  TerrainAwareNavGrid,
  classifyWorldEntity,
  collectNearbyObstacles,
  computeAnticipatoryObstacleSteering,
  computePredictiveAgentCoordination,
  computeSlopeSpeedFactor,
  enforceHardAgentSeparation,
} from './npc_navigation.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Explicitly classifies scene entities for NPC navigation & collision.
 * Delegates to the shared world classifier in npc_navigation.js.
 */
export function classifyFacilityEntity(e, agentY = 0) {
  return classifyWorldEntity(e, agentY);
}

// ---------------------------------------------------------------------------
// Cost-Aware & Slope-Aware 2D A* NavGrid covering Test_Grounds + Facility
// ---------------------------------------------------------------------------
export class FacilityNavGrid extends TerrainAwareNavGrid {
  constructor(bounds = null) {
    super(bounds || { minX: -20.0, maxX: 96.0, minZ: -32.0, maxZ: 34.0, cell: 0.50 });
  }
  hasLOS(ax, az, bx, bz) {
    return this.hasSafeLOS(ax, az, bx, bz);
  }
}

// ---------------------------------------------------------------------------
// Create Default Autonomous Facility NPC Roster
// ---------------------------------------------------------------------------
let nextFacilityNpcId = 200;

export function createFacilityNpc(cfg) {
  const id = cfg.id || nextFacilityNpcId++;
  return {
    id,
    isFacilityNpc: true,
    name: cfg.name || `Agent_${id}`,
    role: cfg.role || 'patrol',       // 'track_bridge' | 'track_flat' | 'track_uneven' | 'nav_agent' | 'ground_lab' | 'sparring' | 'custom'
    skin: cfg.skin || 'ana',          // 'ana' | 'mateus' | 'kito' | 'dummy'
    x: cfg.pos[0],
    y: cfg.pos[1] || 0,
    z: cfg.pos[2],
    vx: 0,
    vz: 0,
    yaw: cfg.yaw || 0,
    localSpeed: 0,
    desiredSpeed: cfg.speed || 2.0,
    paused: false,

    // Objective & A* Navigation State
    objectiveLabel: cfg.objectiveLabel || 'Patrol Facility',
    patrolPoints: cfg.patrolPoints || [[cfg.pos[0], cfg.pos[2]]],
    patrolIndex: 0,
    useAStar: cfg.useAStar !== false,
    route: [],
    routeIdx: 0,
    navVersionSeen: -1,
    blocked: false,
    blockedTimer: 0,
    stuckWatchPos: [cfg.pos[0], cfg.pos[2]],
    stuckWatchTimer: 0,
    replanCount: 0,

    // Comparative Track Telemetry (for Zone B parallel tracks!)
    trackLapStart: 0,
    lastLapTime: 0,
    lapCount: 0,
    peakY: 0,
    avgSpeedSamples: [],

    // Contextual Combat / Hit / Recovery State
    hitCount: 0,
    reactionClip: null,
    reactionTimer: 0,
    reactionDuration: 0,
    reactionQueue: [],
    knockVx: 0,
    knockVz: 0,

    // Animation & Rig State
    animState: createCharacterAnimState(),
    loco: createLocomotionController(id * 1.7),
    rigSkinFlat: null,
    rigWorldMats: null,
    simplePose: null,
    activeClip: 'idle',
    state: 'walking',
    stateLabel: cfg.objectiveLabel || 'Active',
  };
}

export function createDefaultFacilityNpcs() {
  return [
    // 1. Track 1 — Elevated Bridge Track Runner (Point A x=40.5 <-> Point B x=87.5 along z=0.0)
    createFacilityNpc({
      id: 201,
      name: 'Track1_BridgeRunner',
      role: 'track_bridge',
      skin: 'ana',
      pos: [40.8, 0.03, 0.0],
      yaw: Math.PI * 0.5,
      speed: 3.15,
      useAStar: false, // follows exact bridge centerline to compare slope physics 1:1
      objectiveLabel: 'Track 1: Elevated Bridge Run (A <-> B)',
      patrolPoints: [[87.2, 0.0], [40.8, 0.0]],
    }),

    // 2. Track 2 — Flat Sprint Track Runner (Point A x=40.5 <-> Point B x=87.5 along z=+6.0)
    createFacilityNpc({
      id: 202,
      name: 'Track2_FlatSprinter',
      role: 'track_flat',
      skin: 'ana',
      pos: [40.8, 0.03, 6.0],
      yaw: Math.PI * 0.5,
      speed: 3.15, // EXACT same speed & run clip as Track 1 & Track 3 for fair comparison!
      useAStar: false,
      objectiveLabel: 'Track 2: Flat Sprint Run (A <-> B)',
      patrolPoints: [[87.2, 6.0], [40.8, 6.0]],
    }),

    // 3. Track 3 — Uneven Terrain Track Runner (Point A x=40.5 <-> Point B x=87.5 along z=+12.0, A* avoids boxes!)
    createFacilityNpc({
      id: 203,
      name: 'Track3_UnevenRunner',
      role: 'track_uneven',
      skin: 'ana',
      pos: [40.8, 0.03, 12.0],
      yaw: Math.PI * 0.5,
      speed: 3.15,
      useAStar: true, // Uses live A* to steer around crates at x=68.5 & x=82.5 while traversing bumps/mounds!
      objectiveLabel: 'Track 3: Uneven Terrain + Obstacle Run (A <-> B)',
      patrolPoints: [[87.2, 12.0], [40.8, 12.0]],
    }),

    // 4. Zone C — Obstacle Navigation Arena Agent Alpha (West <-> East multi-route maze)
    createFacilityNpc({
      id: 204,
      name: 'Nav_Agent_Alpha',
      role: 'nav_agent',
      skin: 'ana',
      pos: [71.5, 0.04, -18.5],
      speed: 1.85,
      useAStar: true,
      objectiveLabel: 'Zone C: Navigate Maze West <-> East',
      patrolPoints: [[89.5, -18.5], [71.5, -18.5], [88.0, -25.5], [72.5, -14.5]],
    }),

    // 5. Zone C — Obstacle Navigation Arena Agent Beta (simplified Mateus skin to showcase multi-rig parity!)
    createFacilityNpc({
      id: 205,
      name: 'Nav_Agent_Beta',
      role: 'nav_agent',
      skin: 'mateus',
      pos: [89.0, 0.04, -14.5],
      speed: 1.70,
      useAStar: true,
      objectiveLabel: 'Zone C: Alternate Route Scout',
      patrolPoints: [[72.0, -24.5], [89.0, -14.5]],
    }),

    // 6. Zone D — Ground Contact Laboratory Continuous Stairs + Ramps Tester
    createFacilityNpc({
      id: 206,
      name: 'GroundLab_IK_Tester',
      role: 'ground_lab',
      skin: 'ana',
      pos: [42.2, 0.04, 19.6],
      speed: 1.45,
      useAStar: false,
      objectiveLabel: 'Zone D: Stairs (16/25/32cm) & Ramps (12/20/28 deg)',
      patrolPoints: [
        [42.2, 24.4], [42.2, 30.2], // up 16cm stairs, down 12° ramp
        [48.5, 30.2], [48.5, 24.2], [48.5, 19.6], // up 20° ramp, down 25cm stairs
        [55.5, 19.6], [55.5, 24.3], [55.5, 30.2], // up 32cm stairs, down 28° ramp
        [42.2, 30.2], [42.2, 19.6],
      ],
    }),

    // 7. Zone E — Interactive Physics & Combat Sparring NPC (reacts to punches/kicks & recovers!)
    createFacilityNpc({
      id: 207,
      name: 'Combat_Sparring_Ana',
      role: 'sparring',
      skin: 'ana',
      pos: [83.5, 0.04, 25.0],
      yaw: -Math.PI * 0.5,
      speed: 1.50,
      useAStar: true,
      objectiveLabel: 'Zone E: Physics Patrol & Combat Sparring',
      patrolPoints: [[83.5, 22.0], [87.5, 26.5], [82.0, 29.0], [83.5, 25.0]],
    }),
  ];
}

/**
 * Triggers realistic physical impact reaction (Hit -> Stagger -> Knockback -> Recovery)
 * when the player punches or kicks a Facility NPC!
 */
export function triggerFacilityNpcHit(npc, attackerX, attackerZ, attackType, anaAnimPack) {
  if (!npc || !anaAnimPack || !anaAnimPack.clips) return;
  const dx = npc.x - attackerX, dz = npc.z - attackerZ;
  const d = Math.hypot(dx, dz) || 1;
  const push = attackType === 'kick' ? 4.8 : (attackType === 'punch_cross' ? 3.4 : 2.3);
  npc.knockVx = (dx / d) * push;
  npc.knockVz = (dz / d) * push;
  npc.yaw = Math.atan2(-dx, dz); // face attacker during hit!
  npc.hitCount++;

  if (npc.hitCount >= 3 && anaAnimPack.clips.death && anaAnimPack.clips.recover) {
    npc.hitCount = 0;
    npc.reactionClip = 'hit_head';
    npc.reactionTimer = 0;
    npc.reactionDuration = anaAnimPack.clips.hit_head ? anaAnimPack.clips.hit_head.duration : 0.42;
    npc.reactionQueue = ['death', 'recover'];
    npc.state = 'knockdown';
    npc.stateLabel = 'Knockdown -> Recovering';
  } else {
    const clip = (attackType === 'punch_cross' && anaAnimPack.clips.hit_head) ? 'hit_head' : 'hit';
    npc.reactionClip = clip;
    npc.reactionTimer = 0;
    npc.reactionDuration = anaAnimPack.clips[clip] ? anaAnimPack.clips[clip].duration : 0.38;
    npc.reactionQueue = [];
    npc.state = 'stagger';
    npc.stateLabel = `Hit Reaction (${clip})`;
  }
}

/**
 * Switches an NPC's visual skin/model ('ana' | 'mateus' | 'kito' | 'dummy')
 * cleanly WITHOUT resetting its task, route, position, or navigation state!
 */
export function setFacilityNpcSkin(npc, skin) {
  const allowed = ['ana', 'mateus', 'kito', 'dummy'];
  if (!npc || !allowed.includes(skin)) return false;
  npc.skin = skin;
  return true;
}

/**
 * Axis-separated solid obstacle resolver for NPCs:
 *  - Prevents passing through walls, closed doors, barriers, crates, furniture AND dynamic/improvised props!
 *  - Uses exact entityAABB() (supports rotated entities)
 *  - Smooth depenetration cap when a barrier spawns on top of an NPC (zero teleport pop)
 */
function resolveNpcSolidMove(curX, curZ, targetX, targetZ, agentY, sceneData, dynamicProps = null, radius = 0.34) {
  let x = targetX, z = curZ;
  let hitWall = false;

  const resolveAxis = (axis) => {
    const checkBox = (minX, maxX, minZ, maxZ) => {
      if (x > minX && x < maxX && z > minZ && z < maxZ) {
        hitWall = true;
        if (axis === 'x') {
          if (curX <= minX) x = minX - 0.002;
          else if (curX >= maxX) x = maxX + 0.002;
          else {
            const pL = x - minX, pR = maxX - x;
            x += (pL < pR) ? -Math.min(pL, 0.055) : Math.min(pR, 0.055);
          }
        } else {
          if (curZ <= minZ) z = minZ - 0.002;
          else if (curZ >= maxZ) z = maxZ + 0.002;
          else {
            const pT = z - minZ, pB = maxZ - z;
            z += (pT < pB) ? -Math.min(pT, 0.055) : Math.min(pB, 0.055);
          }
        }
      }
    };

    if (sceneData && sceneData.entities) {
      for (const e of sceneData.entities) {
        if (classifyFacilityEntity(e, agentY) !== 'blocker') continue;
        const b = entityAABB(e);
        checkBox(b[0] - radius, b[3] + radius, b[2] - radius, b[5] + radius);
      }
    }
    if (dynamicProps && dynamicProps.length) {
      for (const pr of dynamicProps) {
        if (pr.heldBy) continue;
        const hx = (pr.size ? pr.size[0] : 0.4) * 0.5;
        const hy = pr.size ? pr.size[1] : 0.4;
        const hz = (pr.size ? pr.size[2] : 0.4) * 0.5;
        if (hy < 0.22 || pr.y + hy <= agentY + 0.12 || pr.y >= agentY + 1.55) continue;
        checkBox(pr.x - hx - radius, pr.x + hx + radius, pr.z - hz - radius, pr.z + hz + radius);
      }
    }
  };

  resolveAxis('x');
  z = targetZ;
  resolveAxis('z');
  return { x, z, hitWall };
}

/**
 * Steps all Autonomous Facility NPCs with 5-Layer Intelligent Navigation:
 *  1. Cost- & Slope-Aware Global A* (rebuilds only when world/dynamic obstacles change; zero per-frame A* spam!)
 *  2. Anticipatory Multi-Feeler Obstacle Perception (steers smoothly meters BEFORE contact!)
 *  3. Predictive Velocity-Obstacle (TTC) Coordination (NPC<->NPC & NPC<->Player overtaking, head-on, narrow corridors)
 *  4. Slope-Adapted Velocity & Unclimbable Steep-Slope Recognition (>38° slows to 0 & replans alternate route!)
 *  5. Hard Non-Overlap Safety Layer (0.00cm penetration against walls, dynamic props, NPCs & player!)
 */
export function stepFacilityNpcs(facilityNpcs, navGrid, sceneData, anaAnimPack, simpleAnimPack, rigModel, player, dt, simTime, extraOpts = null) {
  if (!facilityNpcs || !facilityNpcs.length) return;
  const safeDt = clamp(dt, 0.001, 0.05);
  const dynamicProps = extraOpts && extraOpts.dynamicProps ? extraOpts.dynamicProps : null;
  const worldNpcs = extraOpts && extraOpts.worldNpcs ? extraOpts.worldNpcs : null;

  // Sync stationary large dynamic props into NavGrid only if moved/added/removed (zero per-frame overhead when unchanged!)
  if (navGrid && dynamicProps && typeof navGrid.syncDynamicPropsIfChanged === 'function') {
    navGrid.syncDynamicPropsIfChanged(sceneData, dynamicProps);
  }

  // Assemble unified peer-agent list once per tick for predictive TTC coordination & hard separation
  const allAgents = [];
  for (let i = 0; i < facilityNpcs.length; i++) allAgents.push(facilityNpcs[i]);
  if (player) {
    allAgents.push({
      id: -1,
      isPlayer: true,
      x: player.x,
      y: player.y || 0,
      z: player.z,
      vx: player.vx || 0,
      vz: player.vz || 0,
    });
  }
  if (worldNpcs && worldNpcs.length) {
    for (let i = 0; i < worldNpcs.length; i++) {
      const wn = worldNpcs[i];
      allAgents.push({
        id: 1000 + (wn.id || i),
        x: wn.x,
        y: wn.y || 0,
        z: wn.z,
        vx: wn.vx || 0,
        vz: wn.vz || 0,
      });
    }
  }

  for (const n of facilityNpcs) {
    const prevX = n.x, prevZ = n.z;
    if (!n.navMetrics) {
      n.navMetrics = {
        anticipatedDetours: 0,
        wallCollisions: 0,
        slopeDeg: 0,
        slopeSpeedFactor: 1,
        minAgentDist: Infinity,
        yieldingTime: 0,
        firstAnticipationDist: null,
        totalDistance: 0,
        steepBlockedEvents: 0,
      };
    }
    n._replanCooldown = Math.max(0, (n._replanCooldown || 0) - safeDt);

    let contextualGuard = false;
    let contextualWave = false;

    if (n.paused) {
      n.localSpeed = 0;
      n.vx = 0; n.vz = 0;
      n.state = 'paused';
      n.stateLabel = 'Paused (Dev Menu)';
    } else if (n.reactionClip) {
      // Combat Hit / Stagger / Knockdown / Recovery state — with solid wall clamping!
      const kRes = resolveNpcSolidMove(n.x, n.z, n.x + n.knockVx * safeDt, n.z + n.knockVz * safeDt, n.y, sceneData, dynamicProps);
      n.x = kRes.x; n.z = kRes.z;
      if (kRes.hitWall) { n.knockVx *= -0.15; n.knockVz *= -0.15; }
      n.knockVx *= Math.exp(-7.5 * safeDt);
      n.knockVz *= Math.exp(-7.5 * safeDt);
      n.localSpeed = 0;
      n.reactionTimer += safeDt;
      if (n.reactionTimer >= n.reactionDuration) {
        if (n.reactionQueue.length > 0) {
          const nextClip = n.reactionQueue.shift();
          n.reactionClip = nextClip;
          n.reactionTimer = 0;
          n.reactionDuration = (anaAnimPack && anaAnimPack.clips[nextClip]) ? anaAnimPack.clips[nextClip].duration : 1.0;
          n.state = nextClip === 'death' ? 'knockdown' : 'recovering';
          n.stateLabel = nextClip === 'death' ? 'Knocked Down' : 'Getting Up...';
        } else {
          n.reactionClip = null;
          n.state = 'walking';
          n.stateLabel = n.objectiveLabel;
          n.navVersionSeen = -1; // Recalculate route cleanly after recovery!
        }
      }
    } else {
      // Contextual sparring guard: when player approaches sparring NPC closely while blocking/attacking, raise guard!
      if (n.role === 'sparring' && player && (player.blocking || player.actionClip === 'punch_jab' || player.actionClip === 'punch_cross')) {
        const dp = Math.hypot(player.x - n.x, player.z - n.z);
        if (dp < 3.0) {
          contextualGuard = true;
          n.yaw = Math.atan2(player.x - n.x, -(player.z - n.z));
          n.localSpeed *= Math.exp(-10.0 * safeDt);
          n.state = 'blocking';
          n.stateLabel = 'Sparring Guard (Blocking)';
        }
      }

      if (!contextualGuard) {
        // Autonomous Navigation & Objective Execution!
        const goal = n.patrolPoints[n.patrolIndex % n.patrolPoints.length];
        const distToGoal = Math.hypot(goal[0] - n.x, goal[1] - n.z);

        if (distToGoal < 0.65) {
          if (n.role.startsWith('track_')) {
            n.lastLapTime = Math.max(0.1, simTime - n.trackLapStart);
            n.lapCount++;
            n.trackLapStart = simTime;
          }
          n.patrolIndex = (n.patrolIndex + 1) % n.patrolPoints.length;
          n.route = [];
          n.routeIdx = 0;
          n.blocked = false;
        }

        const activeGoal = n.patrolPoints[n.patrolIndex % n.patrolPoints.length];

        // LAYER 1 — Build or rebuild Cost-Aware A* route ONLY when NavGrid version changed or replan requested
        if (n.useAStar && navGrid) {
          if (n.navVersionSeen !== navGrid.version || n.route.length === 0) {
            const path = navGrid.findPath(n.x, n.z, activeGoal[0], activeGoal[1]);
            n.navVersionSeen = navGrid.version;
            n._replanCooldown = NAV_PARAMS.REPLAN_COOLDOWN_S;
            if (path && path.length > 0) {
              n.route = path;
              n.routeIdx = path.length > 1 ? 1 : 0;
              n.blocked = false;
              n.blockedTimer = 0;
              n.replanCount++;
            } else {
              n.route = [];
              n.blocked = true;
              n.blockedTimer += safeDt;
              n.state = 'blocked_awaiting_replan';
              n.stateLabel = 'Blocked — Destination Unreachable';
            }
          }
        } else {
          n.route = [activeGoal];
          n.routeIdx = 0;
          n.blocked = false;
        }

        if (n.blocked) {
          // Stop cleanly without grinding into walls; try alternate patrol point after 2.0s
          n.localSpeed *= Math.exp(-10.0 * safeDt);
          n.blockedTimer += safeDt;
          contextualWave = n.blockedTimer > 0.6 && n.blockedTimer < 1.8;
          if (n.blockedTimer > 2.0 && n.patrolPoints.length > 1) {
            n.patrolIndex = (n.patrolIndex + 1) % n.patrolPoints.length;
            n.navVersionSeen = -1;
            n.blockedTimer = 0;
          }
        } else {
          let wp = n.route[Math.min(n.routeIdx, n.route.length - 1)] || activeGoal;
          let dx = wp[0] - n.x, dz = wp[1] - n.z;
          let distWp = Math.hypot(dx, dz);
          if (distWp < 0.62 && n.routeIdx < n.route.length - 1) {
            n.routeIdx++;
            wp = n.route[n.routeIdx];
            dx = wp[0] - n.x; dz = wp[1] - n.z;
            distWp = Math.hypot(dx, dz);
          }

          const goalDirX = distWp > 1e-4 ? dx / distWp : Math.sin(n.yaw);
          const goalDirZ = distWp > 1e-4 ? dz / distWp : -Math.cos(n.yaw);

          // LAYER 2 — Anticipatory Obstacle Perception (static + dynamic/improvised props + steep ramps!)
          const nearbyObs = collectNearbyObstacles(n.x, n.z, n.y, sceneData, dynamicProps, 5.2);
          const obsSteer = computeAnticipatoryObstacleSteering(n, goalDirX, goalDirZ, nearbyObs, sceneData);

          if (obsSteer.detected) {
            if (!n._wasAvoidingObs) {
              n.navMetrics.anticipatedDetours++;
              if (n.navMetrics.firstAnticipationDist === null) {
                n.navMetrics.firstAnticipationDist = obsSteer.anticipatedDist;
              }
            }
            n._wasAvoidingObs = true;
            if (obsSteer.blockedAhead && n.useAStar && n._replanCooldown <= 0) {
              n.navVersionSeen = -1;
            }
          } else {
            n._wasAvoidingObs = false;
          }

          // LAYER 3 — Predictive Velocity-Obstacle (TTC) Coordination with Player & Other NPCs
          const arrivalScale = clamp(distToGoal / 1.4, 0.35, 1.0);
          const desiredSpdPreSlope = n.desiredSpeed * arrivalScale * obsSteer.speedScale;
          const agentCoord = computePredictiveAgentCoordination(
            n, obsSteer.steerX, obsSteer.steerZ, desiredSpdPreSlope,
            allAgents, obsSteer.leftClear, obsSteer.rightClear
          );
          if (agentCoord.minAgentDist < n.navMetrics.minAgentDist) {
            n.navMetrics.minAgentDist = agentCoord.minAgentDist;
          }
          if (agentCoord.yielding) n.navMetrics.yieldingTime += safeDt;

          // Smooth heading blending (prevents high-frequency steering jitter while keeping responsive curves!)
          let steerX = agentCoord.steerX;
          let steerZ = agentCoord.steerZ;
          const sl = Math.hypot(steerX, steerZ);
          if (sl > 1e-4) { steerX /= sl; steerZ /= sl; }

          // LAYER 4 — Terrain Slope Speed Adaptation & Unclimbable Steep-Incline Recognition (>38°)!
          const probeAheadDist = 0.40;
          const gHere = probeGroundAt(sceneData, n.x, n.z, n.y);
          const gAhead = probeGroundAt(sceneData, n.x + steerX * probeAheadDist, n.z + steerZ * probeAheadDist, gHere.y);
          const signedSlopeRad = Math.atan2(gAhead.y - gHere.y, probeAheadDist);
          const slopeSpeedFactor = computeSlopeSpeedFactor(signedSlopeRad);
          n.navMetrics.slopeDeg = signedSlopeRad * (180 / Math.PI);
          n.navMetrics.slopeSpeedFactor = slopeSpeedFactor;

          let targetSpd = desiredSpdPreSlope * agentCoord.speedScale * slopeSpeedFactor;

          if (slopeSpeedFactor <= 0.01) {
            // Physically unclimbable slope ahead (e.g., 45° ramp)! Never push endlessly — brake & replan alternate route!
            n.navMetrics.steepBlockedEvents++;
            n.localSpeed *= Math.exp(-12.0 * safeDt);
            if (n.useAStar && n._replanCooldown <= 0) {
              n.navVersionSeen = -1;
            }
            // Gently step back/sideways away from steep incline instead of grinding into it
            steerX = -steerX * 0.4 + (-steerZ) * 0.6;
            steerZ = -steerZ * 0.4 + (steerX) * 0.6;
            const rl = Math.hypot(steerX, steerZ);
            if (rl > 1e-4) { steerX /= rl; steerZ /= rl; }
            targetSpd = 0.45;
          }

          n.localSpeed += (targetSpd - n.localSpeed) * (1 - Math.exp(-7.5 * safeDt));

          const targetYaw = Math.atan2(steerX, -steerZ);
          const yawDiff = wrapAngle(targetYaw - n.yaw);
          n.yaw = wrapAngle(n.yaw + clamp(yawDiff, -7.2 * safeDt, 7.2 * safeDt));

          // LAYER 5a — Axis-Separated Solid Wall & Dynamic Prop Collision
          const stepX = steerX * n.localSpeed * safeDt;
          const stepZ = steerZ * n.localSpeed * safeDt;
          const moved = resolveNpcSolidMove(n.x, n.z, n.x + stepX, n.z + stepZ, n.y, sceneData, dynamicProps);
          const actualMoved = Math.hypot(moved.x - n.x, moved.z - n.z);
          n.x = moved.x;
          n.z = moved.z;

          // LAYER 5b — Hard Non-Overlap Safety Constraint against Player & All Other NPCs (respecting solid walls!)
          const sepRes = enforceHardAgentSeparation(n, allAgents, (cx, cz, tx, tz) =>
            resolveNpcSolidMove(cx, cz, tx, tz, n.y, sceneData, dynamicProps)
          );
          if (sepRes.minDist < n.navMetrics.minAgentDist) {
            n.navMetrics.minAgentDist = sepRes.minDist;
          }

          if (moved.hitWall) {
            n.navMetrics.wallCollisions++;
            n.localSpeed = Math.min(n.localSpeed, actualMoved / safeDt);
            n.wallHitAccum = (n.wallHitAccum || 0) + safeDt;
            if (n.wallHitAccum > 0.25 && n.useAStar && n._replanCooldown <= 0) {
              n.navVersionSeen = -1; // Immediate A* replan around blocker!
              n.wallHitAccum = 0;
            }
          } else {
            n.wallHitAccum = Math.max(0, (n.wallHitAccum || 0) - safeDt * 2.0);
          }

          n.state = agentCoord.yielding ? 'yielding' : (n.localSpeed > 2.2 ? 'running' : 'walking');
          n.stateLabel = agentCoord.yielding ? 'Yielding Right-of-Way' : n.objectiveLabel;

          // Net-progress stuck watchdog -> force A* replan if stuck > 1.3s!
          n.stuckWatchTimer += safeDt;
          if (n.stuckWatchTimer >= 1.3) {
            const netMoved = Math.hypot(n.x - n.stuckWatchPos[0], n.z - n.stuckWatchPos[1]);
            n.stuckWatchPos = [n.x, n.z];
            n.stuckWatchTimer = 0;
            if ((netMoved < 0.30 || moved.hitWall) && n.useAStar && n._replanCooldown <= 0) {
              n.navVersionSeen = -1;
            }
          }
        }
      }
    }

    // Track actual frame velocity (for other agents' TTC velocity prediction!) & total distance traveled
    const dStep = Math.hypot(n.x - prevX, n.z - prevZ);
    n.vx = (n.x - prevX) / safeDt;
    n.vz = (n.z - prevZ) / safeDt;
    n.navMetrics.totalDistance += dStep;

    // Continuous walkable ground height tracking (ramps, bridges, stairs <= 0.34m — zero magical climbing onto tall blocks!)
    const gProbe = probeGroundAt(sceneData, n.x, n.z, n.y);
    const maxStepPerTick = 0.36;
    if (gProbe.y - n.y <= maxStepPerTick) {
      // Track ramps tightly without vertical lag so steep ramps (20-35°) stay flush with terrain!
      const followRate = gProbe.isRamp ? 1.0 : Math.min(1, safeDt * 24.0);
      n.y += (gProbe.y - n.y) * followRate;
    }
    if (n.y > n.peakY) n.peakY = n.y;

    // Step animation controller (19-bone GLB Ana OR 12-bone Simple Rig Mateus/Kito/Dummy!)
    stepLocomotionController(n.loco, safeDt, n.localSpeed, 0, 0, false);

    const actionPhase = n.reactionClip ? clamp(n.reactionTimer / Math.max(0.15, n.reactionDuration), 0, 1) : 0;
    if (n.skin === 'ana' && rigModel && anaAnimPack) {
      const sample = stepRetargetedAnimation(n.animState, anaAnimPack, {
        speed: n.localSpeed,
        blocking: contextualGuard,
        greeting: contextualWave,
        actionClip: n.reactionClip,
        actionPhase,
      }, safeDt);
      const ikOk = !n.reactionClip || n.reactionClip === 'hit' || n.reactionClip === 'hit_head';
      const npcHandIK = (ikOk && !contextualGuard && !contextualWave)
        ? updateUniversalSurfaceContactForActor(n, sceneData, safeDt)
        : null;
      const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, sample, n.animState, {
        x: n.x, y: n.y, z: n.z, yaw: n.yaw,
        speed: n.localSpeed,
        dt: safeDt, sceneData,
        enableIK: ikOk,
        handIK: npcHandIK,
      });
      n.rigSkinFlat = res.skinFlat;
      n.rigWorldMats = res.world;
      n.activeClip = n.animState.activeClipName || 'idle';
    } else if (simpleAnimPack) {
      n.simplePose = evaluateSimpleRigFromPack(n.animState, simpleAnimPack, n.loco, {
        speed: n.localSpeed,
        blocking: contextualGuard,
        greeting: contextualWave,
        actionClip: n.reactionClip,
        actionPhase,
      }, safeDt);
      n.activeClip = n.reactionClip || (contextualGuard ? 'block' : (n.localSpeed > 2.2 ? 'run' : (n.localSpeed > 0.2 ? 'walk' : 'idle')));
    }
  }
}
