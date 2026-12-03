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

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------------------
// 2D A* NavGrid for the Facility (X: 35..95, Z: -30..+33, cell 0.65m)
// ---------------------------------------------------------------------------
export class FacilityNavGrid {
  constructor() {
    this.minX = 35.0;
    this.minZ = -30.0;
    this.cell = 0.65;
    this.cols = Math.ceil((95.0 - 35.0) / this.cell);
    this.rows = Math.ceil((33.0 - -30.0) / this.cell);
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.version = 0;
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

  rebuild(sceneData, agentRadius = 0.36) {
    this.blocked.fill(0);
    if (!sceneData || !sceneData.entities) { this.version++; return; }

    for (const e of sceneData.entities) {
      if (!e.solid || e.disabled) continue;
      // Walkable surfaces are NOT obstacles!
      if (e.kind === 4 || e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' ||
          e.tag === 'stairs' || e.tag === 'stairs_top' || e.tag === 'ramp' || e.tag === 'gallery_pedestal') {
        continue;
      }
      // Elevated bridge railings & high structures above ground don't block ground grid except at ground level
      if (e.pos[1] > 1.35) continue;

      const minX = e.pos[0] - e.size[0] * 0.5 - agentRadius;
      const maxX = e.pos[0] + e.size[0] * 0.5 + agentRadius;
      const minZ = e.pos[2] - e.size[2] * 0.5 - agentRadius;
      const maxZ = e.pos[2] + e.size[2] * 0.5 + agentRadius;

      const gx0 = clamp(Math.floor((minX - this.minX) / this.cell), 0, this.cols - 1);
      const gx1 = clamp(Math.floor((maxX - this.minX) / this.cell), 0, this.cols - 1);
      const gz0 = clamp(Math.floor((minZ - this.minZ) / this.cell), 0, this.rows - 1);
      const gz1 = clamp(Math.floor((maxZ - this.minZ) / this.cell), 0, this.rows - 1);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          this.blocked[gz * this.cols + gx] = 1;
        }
      }
    }
    this.version++;
  }

  hasLOS(ax, az, bx, bz) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / (this.cell * 0.45)));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const [gx, gz] = this.worldToCell(ax + (bx - ax) * t, az + (bz - az) * t);
      if (!this.isWalkable(gx, gz)) return false;
    }
    return true;
  }

  findNearestWalkable(gx, gz) {
    if (this.isWalkable(gx, gz)) return [gx, gz];
    for (let r = 1; r <= 5; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (this.isWalkable(gx + dx, gz + dz)) return [gx + dx, gz + dz];
        }
      }
    }
    return null;
  }

  findPath(startX, startZ, goalX, goalZ) {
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
    const open = [];

    const sIdx = s[1] * this.cols + s[0];
    const gIdx = g[1] * this.cols + g[0];
    gScore[sIdx] = 0;
    fScore[sIdx] = Math.hypot(g[0] - s[0], g[1] - s[1]);
    open.push(sIdx);

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
    ];

    let iterations = 0;
    while (open.length > 0 && iterations++ < 2200) {
      let bestI = 0, bestF = fScore[open[0]];
      for (let i = 1; i < open.length; i++) {
        if (fScore[open[i]] < bestF) { bestF = fScore[open[i]]; bestI = i; }
      }
      const cur = open[bestI];
      open[bestI] = open[open.length - 1];
      open.pop();

      if (cur === gIdx) {
        // Reconstruct raw grid path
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
        // Line-of-Sight path smoothing!
        const smooth = [raw[0]];
        let anchor = 0;
        while (anchor < raw.length - 1) {
          let far = raw.length - 1;
          while (far > anchor + 1 && !this.hasLOS(raw[anchor][0], raw[anchor][1], raw[far][0], raw[far][1])) {
            far--;
          }
          smooth.push(raw[far]);
          anchor = far;
        }
        return smooth;
      }

      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % this.cols;
      const cz = (cur / this.cols) | 0;

      for (const [dx, dz, cost] of dirs) {
        const nx = cx + dx, nz = cz + dz;
        if (!this.isWalkable(nx, nz)) continue;
        // Prevent diagonal corner cutting across solid blocks
        if (dx !== 0 && dz !== 0 && (!this.isWalkable(cx + dx, cz) || !this.isWalkable(cx, cz + dz))) continue;
        const nIdx = nz * this.cols + nx;
        if (closed[nIdx]) continue;
        const tentG = gScore[cur] + cost;
        if (tentG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentG;
          fScore[nIdx] = tentG + Math.hypot(g[0] - nx, g[1] - nz);
          open.push(nIdx);
        }
      }
    }
    return null; // Truly blocked!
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
 * Steps all Autonomous Facility NPCs:
 *  - Dynamic A* planning & automatic replanning when barriers/obstacles change
 *  - Obstacle avoidance & NPC-to-NPC separation
 *  - Stuck detection & alternate route recovery (zero wall grinding, zero teleportation!)
 *  - Full animation evaluation (19-bone GLB with Ground Probing + Two-Bone IK, OR 12-bone Simple Rig)
 */
export function stepFacilityNpcs(facilityNpcs, navGrid, sceneData, anaAnimPack, simpleAnimPack, rigModel, player, dt, simTime) {
  if (!facilityNpcs || !facilityNpcs.length) return;
  const safeDt = clamp(dt, 0.001, 0.05);

  for (const n of facilityNpcs) {
    if (n.paused) {
      n.localSpeed = 0;
      n.state = 'paused';
      n.stateLabel = 'Paused (Dev Menu)';
    } else if (n.reactionClip) {
      // Combat Hit / Stagger / Knockdown / Recovery state!
      n.x += n.knockVx * safeDt;
      n.z += n.knockVz * safeDt;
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
        }
      }
    } else {
      // Autonomous Navigation & Objective Execution!
      const goal = n.patrolPoints[n.patrolIndex % n.patrolPoints.length];
      const distToGoal = Math.hypot(goal[0] - n.x, goal[1] - n.z);

      if (distToGoal < 0.65) {
        // Reached objective waypoint -> advance to next patrol/track target!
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

      // Build or rebuild A* route when NavGrid version changed (e.g. Dev Menu toggled a barrier!) or route empty
      if (n.useAStar && navGrid) {
        if (n.navVersionSeen !== navGrid.version || n.route.length === 0) {
          const path = navGrid.findPath(n.x, n.z, activeGoal[0], activeGoal[1]);
          n.navVersionSeen = navGrid.version;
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
            n.stateLabel = 'Blocked — Awaiting Alternate Path';
          }
        }
      } else {
        n.route = [activeGoal];
        n.routeIdx = 0;
        n.blocked = false;
      }

      if (n.blocked) {
        // Smooth deceleration to zero; periodically try alternate patrol target if stuck > 2.2s
        n.localSpeed *= Math.exp(-9.0 * safeDt);
        n.blockedTimer += safeDt;
        if (n.blockedTimer > 2.2 && n.patrolPoints.length > 1) {
          n.patrolIndex = (n.patrolIndex + 1) % n.patrolPoints.length;
          n.navVersionSeen = -1; // trigger immediate A* attempt to alternate goal!
          n.blockedTimer = 0;
        }
      } else {
        // Follow current waypoint with smooth steering & NPC-to-NPC / player avoidance
        let wp = n.route[Math.min(n.routeIdx, n.route.length - 1)] || activeGoal;
        let dx = wp[0] - n.x, dz = wp[1] - n.z;
        let distWp = Math.hypot(dx, dz);
        if (distWp < 0.55 && n.routeIdx < n.route.length - 1) {
          n.routeIdx++;
          wp = n.route[n.routeIdx];
          dx = wp[0] - n.x; dz = wp[1] - n.z;
          distWp = Math.hypot(dx, dz);
        }

        let dirX = distWp > 1e-4 ? dx / distWp : 0;
        let dirZ = distWp > 1e-4 ? dz / distWp : 0;

        // Soft separation from other Facility NPCs & Player (prevents clipping/stacking!)
        let sepX = 0, sepZ = 0;
        for (const other of facilityNpcs) {
          if (other === n) continue;
          const ox = n.x - other.x, oz = n.z - other.z;
          const od = Math.hypot(ox, oz);
          if (od > 1e-4 && od < 0.95) {
            const w = (0.95 - od) / 0.95;
            sepX += (ox / od) * w * 0.7;
            sepZ += (oz / od) * w * 0.7;
          }
        }
        if (player) {
          const px = n.x - player.x, pz = n.z - player.z;
          const pd = Math.hypot(px, pz);
          if (pd > 1e-4 && pd < 0.95) {
            const w = (0.95 - pd) / 0.95;
            sepX += (px / pd) * w * 0.65;
            sepZ += (pz / pd) * w * 0.65;
          }
        }
        let steerX = dirX + sepX, steerZ = dirZ + sepZ;
        const steerL = Math.hypot(steerX, steerZ);
        if (steerL > 1e-4) { steerX /= steerL; steerZ /= steerL; }

        // Smooth acceleration & arrival braking
        const arrivalScale = clamp(distToGoal / 1.4, 0.35, 1.0);
        const targetSpd = n.desiredSpeed * arrivalScale;
        n.localSpeed += (targetSpd - n.localSpeed) * (1 - Math.exp(-6.5 * safeDt));

        // Smooth yaw turning (local -Z forward -> yaw = atan2(dirX, -dirZ))
        const targetYaw = Math.atan2(steerX, -steerZ);
        const yawDiff = wrapAngle(targetYaw - n.yaw);
        n.yaw = wrapAngle(n.yaw + clamp(yawDiff, -6.5 * safeDt, 6.5 * safeDt));

        const stepX = steerX * n.localSpeed * safeDt;
        const stepZ = steerZ * n.localSpeed * safeDt;
        let nextX = n.x + stepX, nextZ = n.z + stepZ;

        // Solid obstacle collision clamp (non-walkable boxes only)
        let hitWall = false;
        if (sceneData && sceneData.entities) {
          const r = 0.30;
          for (const e of sceneData.entities) {
            if (!e.solid || e.disabled) continue;
            if (e.kind === 4 || e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' ||
                e.tag === 'stairs' || e.tag === 'stairs_top' || e.tag === 'ramp' || e.tag === 'bridge_pier') continue;
            if (e.pos[1] > n.y + 1.4 || e.pos[1] + e.size[1] < n.y + 0.15) continue;
            const minX = e.pos[0] - e.size[0] * 0.5 - r;
            const maxX = e.pos[0] + e.size[0] * 0.5 + r;
            const minZ = e.pos[2] - e.size[2] * 0.5 - r;
            const maxZ = e.pos[2] + e.size[2] * 0.5 + r;
            if (nextX > minX && nextX < maxX && nextZ > minZ && nextZ < maxZ) {
              const pL = nextX - minX, pR = maxX - nextX, pT = nextZ - minZ, pB = maxZ - nextZ;
              const m = Math.min(pL, pR, pT, pB);
              const maxPush = 0.06; // Smooth depenetration cap (zero teleport pop if barrier spawns on NPC!)
              if (m === pL) nextX -= Math.min(pL, maxPush);
              else if (m === pR) nextX += Math.min(pR, maxPush);
              else if (m === pT) nextZ -= Math.min(pT, maxPush);
              else nextZ += Math.min(pB, maxPush);
              hitWall = true;
            }
          }
        }
        n.x = nextX;
        n.z = nextZ;
        n.state = n.localSpeed > 2.2 ? 'running' : 'walking';
        n.stateLabel = n.objectiveLabel;

        // Net-progress stuck watchdog -> force A* replan if stuck > 1.8s!
        n.stuckWatchTimer += safeDt;
        if (n.stuckWatchTimer >= 1.8) {
          const netMoved = Math.hypot(n.x - n.stuckWatchPos[0], n.z - n.stuckWatchPos[1]);
          n.stuckWatchPos = [n.x, n.z];
          n.stuckWatchTimer = 0;
          if ((netMoved < 0.28 || hitWall) && n.useAStar) {
            n.navVersionSeen = -1; // force fresh A* route!
          }
        }
      }
    }

    // Ground height tracking (ramps, bridges, stairs, uneven bumps!)
    const gProbe = probeGroundAt(sceneData, n.x, n.z, n.y + 0.35);
    n.y += (gProbe.y - n.y) * Math.min(1, safeDt * 24.0);
    if (n.y > n.peakY) n.peakY = n.y;

    // Step animation controller (19-bone GLB Ana OR 12-bone Simple Rig Mateus/Kito/Dummy!)
    stepLocomotionController(n.loco, safeDt, n.localSpeed, 0, 0, false);

    if (n.skin === 'ana' && rigModel && anaAnimPack) {
      const actionPhase = n.reactionClip ? clamp(n.reactionTimer / Math.max(0.15, n.reactionDuration), 0, 1) : 0;
      const sample = stepRetargetedAnimation(n.animState, anaAnimPack, {
        speed: n.localSpeed,
        actionClip: n.reactionClip,
        actionPhase,
      }, safeDt);
      const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, sample, n.animState, {
        x: n.x, y: n.y, z: n.z, yaw: n.yaw,
        dt: safeDt, sceneData,
        enableIK: !n.reactionClip || n.reactionClip === 'hit' || n.reactionClip === 'hit_head',
      });
      n.rigSkinFlat = res.skinFlat;
      n.rigWorldMats = res.world;
      n.activeClip = n.animState.activeClipName || 'idle';
    } else if (simpleAnimPack) {
      n.simplePose = evaluateSimpleRigFromPack(n.animState, simpleAnimPack, n.loco, {}, safeDt);
      n.activeClip = n.localSpeed > 2.2 ? 'run' : (n.localSpeed > 0.2 ? 'walk' : 'idle');
    }
  }
}
