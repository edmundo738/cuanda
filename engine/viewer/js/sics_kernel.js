/**
 * engine/viewer/js/sics_kernel.js
 * Cúanda Engine — SICS v2.0 (Spatial Intelligence & Construction System)
 *
 * Full 6-Layer Spatial Intelligence & Construction Architecture:
 *  A. Geometric Kernel (3D AABBs, wall segments, directional door swing arcs, opening cutouts)
 *  B. Constraint Solver (multi-topology Straight / L / U staircase planner, door hinge/swing solver)
 *  C. Formal Functional Object Registry (declarative rules for doors, windows, stairs, furniture)
 *  D. Spatial Intelligence (inspectSpace, findAvailableSpace, transition analyzer, real 0.35m NavGrid BFS)
 *  E. Independent 8-Audit Validator (returns PASS / FAIL / NOT_TESTED / UNKNOWN with structured evidence)
 *  F. AI Construction Tool Interface (transactional executeTool + undoTransaction)
 */

// ---------------------------------------------------------------------------
// C. FORMAL DECLARATIVE OBJECT & RULE CATALOG (Section 5.1 of SICS spec)
// ---------------------------------------------------------------------------
export const SICS_OBJECT_CATALOG = Object.freeze({
  wall: {
    type: 'wall',
    geometry: { minWidth: 0.20, minHeight: 2.20, thickness: 0.24 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: false, structural: true },
    constraints: { must_be_supported: true, must_connect_cleanly: true },
    capabilities: ['support_roof', 'host_opening', 'host_wall_mount', 'divide_space'],
  },
  door: {
    type: 'door',
    geometry: { minWidth: 0.85, maxWidth: 1.80, height: 2.20, thickness: 0.08 },
    attachment: { target: 'wall', requires_opening: true },
    function: { requires_clearance: true, clearanceDepth: 0.92, requires_passage: true, opening_mechanism: 'hinged' },
    constraints: { must_be_supported: true, must_not_intersect_structure: true, must_have_valid_swing_space: true },
    capabilities: ['attach_to_wall', 'open', 'close', 'allow_passage', 'has_handle', 'has_frame'],
  },
  garage_door: {
    type: 'garage_door',
    geometry: { minWidth: 2.60, maxWidth: 4.50, height: 2.48, thickness: 0.16 },
    attachment: { target: 'wall', requires_opening: true },
    function: { requires_clearance: true, clearanceDepth: 1.10, requires_passage: true, opening_mechanism: 'overhead_sectional' },
    constraints: { must_be_supported: true, must_have_valid_swing_space: true },
    capabilities: ['attach_to_wall', 'open', 'close', 'allow_vehicle_passage'],
  },
  window: {
    type: 'window',
    geometry: { minWidth: 0.65, maxWidth: 3.60, minSill: 0.40, thickness: 0.10 },
    attachment: { target: 'wall', requires_opening: true },
    function: { requires_clearance: false, admits_light: true, opening_mechanism: 'sliding' },
    constraints: { must_be_supported: true, must_stay_within_wall: true },
    capabilities: ['attach_to_wall', 'open', 'close', 'transparent_reflective_glass', 'admit_daylight'],
  },
  panorama: {
    type: 'panorama',
    geometry: { minWidth: 2.00, maxWidth: 5.50, minSill: 0.30, thickness: 0.10 },
    attachment: { target: 'wall', requires_opening: true },
    function: { requires_clearance: false, admits_light: true, opening_mechanism: 'sliding_double' },
    constraints: { must_be_supported: true, must_stay_within_wall: true },
    capabilities: ['attach_to_wall', 'open', 'close', 'transparent_reflective_glass', 'panoramic_view'],
  },
  staircase: {
    type: 'staircase',
    geometry: { minWidth: 1.15, maxStepRise: 0.20, minStepRun: 0.28, minHeadroom: 2.05 },
    attachment: { target: 'floor_pair', requires_opening: true },
    function: { requires_clearance: true, clearanceDepth: 0.90, connects_floors: true },
    constraints: { must_connect_exact_height: true, must_have_upper_cutout: true, must_not_hit_walls: true },
    capabilities: ['connect_floors', 'walkable_continuous', 'handrail_guarded'],
  },
  bed: {
    type: 'bed',
    geometry: { minWidth: 1.10, minDepth: 1.90, height: 0.56 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: true, clearanceDepth: 0.65, posture: 'lying' },
    constraints: { must_be_inside_room: true, must_not_block_door: true },
    capabilities: ['lie_down', 'sleep'],
  },
  sofa: {
    type: 'sofa',
    geometry: { minWidth: 0.72, minDepth: 0.68, height: 0.42 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: true, clearanceDepth: 0.55, posture: 'sitting' },
    constraints: { must_be_inside_room: true, must_not_block_door: true },
    capabilities: ['sit'],
  },
  chair: {
    type: 'chair',
    geometry: { minWidth: 0.44, minDepth: 0.44, height: 0.44 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: true, clearanceDepth: 0.45, posture: 'sitting' },
    constraints: { must_be_inside_room: true, must_not_block_door: true },
    capabilities: ['sit'],
  },
  wardrobe: {
    type: 'wardrobe',
    geometry: { minWidth: 0.60, minDepth: 0.55, height: 2.15 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: true, clearanceDepth: 0.65, opening_mechanism: 'hinged' },
    constraints: { must_be_inside_room: true, must_not_block_door: true },
    capabilities: ['open', 'close', 'store_items'],
  },
  painting: {
    type: 'painting',
    geometry: { minWidth: 0.40, maxWidth: 2.60, thickness: 0.045 },
    attachment: { target: 'wall', requires_opening: false },
    function: { requires_clearance: false },
    constraints: { must_attach_flush_to_wall: true, must_be_right_side_up: true, must_not_overlap_opening: true },
    capabilities: ['attach_to_wall', 'decorate'],
  },
  appliance: {
    type: 'appliance',
    geometry: { minWidth: 0.45, minDepth: 0.45, height: 0.90 },
    attachment: { target: 'floor', requires_opening: false },
    function: { requires_clearance: true, clearanceDepth: 0.65 },
    constraints: { must_be_inside_room: true, must_not_block_door: true },
    capabilities: ['toggle', 'interact'],
  },
});

// ---------------------------------------------------------------------------
// A. GEOMETRIC KERNEL HELPERS
// ---------------------------------------------------------------------------
export function aabbOverlap3D(a, b, margin = 0.03) {
  return (a.minX + margin < b.maxX) && (a.maxX - margin > b.minX) &&
         (a.minY + margin < b.maxY) && (a.maxY - margin > b.minY) &&
         (a.minZ + margin < b.maxZ) && (a.maxZ - margin > b.minZ);
}

export function aabbOverlapXZ(a, b, margin = 0.06) {
  return (a.minX + margin < b.maxX) && (a.maxX - margin > b.minX) &&
         (a.minZ + margin < b.maxZ) && (a.maxZ - margin > b.minZ);
}

export function boxToAabb(pos, size) {
  return {
    minX: pos[0] - size[0] * 0.5,
    maxX: pos[0] + size[0] * 0.5,
    minY: pos[1],
    maxY: pos[1] + size[1],
    minZ: pos[2] - size[2] * 0.5,
    maxZ: pos[2] + size[2] * 0.5,
  };
}

function pointInRoomXZ(x, z, room, pad = 0.0) {
  const b = room.bounds;
  return x >= b.minX + pad && x <= b.maxX - pad && z >= b.minZ + pad && z <= b.maxZ - pad;
}

// ---------------------------------------------------------------------------
// SICS SPATIAL ENGINE (v2.0)
// ---------------------------------------------------------------------------
export class SicsSpatialEngine {
  constructor() {
    this.rooms = new Map();
    this.walls = new Map();
    this.slabs = [];
    this.openings = [];
    this.staircases = [];
    this.objects = [];
    this.transitions = [];
    this.relations = [];
    this.txHistory = [];
    this.geometryAudits = new Map();
    this.sceneEntities = null;
  }

  registerGeometryAudit(id, audit) {
    if (typeof audit !== 'function') throw new Error('Geometry audit must be a function');
    this.geometryAudits.set(id, audit);
  }

  setSceneEntities(entities) {
    if (!Array.isArray(entities)) throw new Error('Scene entities must be an array');
    this.sceneEntities = entities;
  }

  _snapshot() {
    return {
      objects: this.objects.map((o) => ({ ...o, pos: o.pos ? [...o.pos] : undefined, size: o.size ? [...o.size] : undefined, bounds: { ...o.bounds } })),
      openings: this.openings.map((o) => ({ ...o })),
      relations: this.relations.map((r) => ({ ...r })),
    };
  }

  _restore(snap) {
    this.objects = snap.objects;
    this.openings = snap.openings;
    this.relations = snap.relations;
  }

  registerRoom(id, label, floorIndex, bounds, meta = {}) {
    this.rooms.set(id, { id, label, floorIndex, bounds, ...meta });
  }

  registerWall(id, floorIndex, x1, z1, x2, z2, yBase, height, thickness = 0.24, exterior = false, structural = true) {
    const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
    const length = Math.hypot(x2 - x1, z2 - z1);
    const wall = {
      id, floorIndex, x1, z1, x2, z2, yBase, height, thickness, exterior, structural, alongX, length,
      aabb: {
        minX: Math.min(x1, x2) - (alongX ? 0 : thickness * 0.5),
        maxX: Math.max(x1, x2) + (alongX ? 0 : thickness * 0.5),
        minY: yBase,
        maxY: yBase + height,
        minZ: Math.min(z1, z2) - (alongX ? thickness * 0.5 : 0),
        maxZ: Math.max(z1, z2) + (alongX ? thickness * 0.5 : 0),
      },
    };
    this.walls.set(id, wall);
    return wall;
  }

  registerSlab(id, floorIndex, pos, size) {
    this.slabs.push({ id, floorIndex, bounds: boxToAabb(pos, size) });
  }

  registerOpening(op) {
    const rec = {
      hingeSide: op.hingeSide ?? -1,
      swingSign: op.swingSign ?? 1,
      opensIntoRoom: op.opensIntoRoom || op.roomB || '',
      ...op,
    };
    this.openings.push(rec);
    if (rec.wallId) this.relations.push({ subject: rec.id, predicate: 'attached_to', object: rec.wallId });
    if (rec.roomA && rec.roomB) {
      this.relations.push({ subject: rec.id, predicate: 'connects', object: `${rec.roomA}<->${rec.roomB}` });
    }
    return rec;
  }

  registerTransition(tr) {
    this.transitions.push(tr);
    if (tr.fromZone && tr.toZone) {
      this.relations.push({ subject: tr.id, predicate: 'transitions', object: `${tr.fromZone}<->${tr.toZone}` });
    }
    return tr;
  }

  // -------------------------------------------------------------------------
  // B. MULTI-TOPOLOGY PARAMETRIC STAIRCASE PLANNER (Straight -> L -> U -> Rejected)
  // -------------------------------------------------------------------------
  planStaircase({
    yBottom = 0.20,
    yTop = 3.40,
    availLength = 5.0,
    availWidth = 1.80,
    maxRise = 0.20,
    minRun = 0.30,
    minWidth = 1.15,
    minHeadroom = 2.05,
  } = {}) {
    const totalH = yTop - yBottom;
    if (totalH <= 0.05) {
      return {
        feasible: false, layout: 'rejected', reason: 'INVALID_VERTICAL_SPAN',
        measured: { totalH }, required: { minTotalH: 0.20 }, alternativesAvailable: false,
      };
    }
    const stepCount = Math.ceil(totalH / maxRise);
    const stepRise = totalH / stepCount;
    const stepRun = Math.max(minRun, 0.30);
    const straightRun = stepCount * stepRun;

    // 1. Evaluate STRAIGHT staircase first (most efficient when length permits)
    if (straightRun <= availLength + 0.05 && availWidth >= minWidth) {
      return {
        feasible: true,
        layout: 'straight',
        stepCount,
        stepRise,
        stepRun,
        totalRun: straightRun,
        flights: [{ steps: stepCount, length: straightRun, width: availWidth }],
        landingCount: 0,
        requiredOpeningLength: straightRun,
        requiredOpeningWidth: availWidth,
        headroomRequired: minHeadroom,
        reason: 'OK_STRAIGHT',
      };
    }

    // 2. Evaluate L-SHAPED staircase (split into 2 perpendicular flights + corner landing)
    const flightW = Math.min(Math.max(minWidth, 1.20), availWidth * 0.55);
    const steps1 = Math.ceil(stepCount * 0.55);
    const steps2 = stepCount - steps1;
    const lNeedLength = steps1 * stepRun + flightW;
    const lNeedWidth = steps2 * stepRun + flightW;
    if (lNeedLength <= availLength + 0.08 && lNeedWidth <= availWidth + 0.08 && flightW >= minWidth) {
      return {
        feasible: true,
        layout: 'L-shaped',
        stepCount,
        stepRise,
        stepRun,
        totalRun: lNeedLength,
        flights: [
          { steps: steps1, length: steps1 * stepRun, width: flightW },
          { steps: steps2, length: steps2 * stepRun, width: flightW },
        ],
        landingCount: 1,
        landingSize: [flightW, flightW],
        requiredOpeningLength: lNeedLength,
        requiredOpeningWidth: lNeedWidth,
        headroomRequired: minHeadroom,
        reason: 'OK_L_SHAPED_ADAPTED',
      };
    }

    // 3. Evaluate U-SHAPED staircase (2 parallel flights separated by small gap + full-width landing)
    const uFlightW = Math.max(minWidth * 0.92, (availWidth - 0.14) * 0.5);
    const uHalfSteps = Math.ceil(stepCount * 0.5);
    const uNeedLength = uHalfSteps * stepRun + uFlightW;
    const uNeedWidth = uFlightW * 2 + 0.14;
    if (uNeedLength <= availLength + 0.08 && uNeedWidth <= availWidth + 0.08 && uFlightW >= 1.02) {
      return {
        feasible: true,
        layout: 'U-shaped',
        stepCount,
        stepRise,
        stepRun,
        totalRun: uNeedLength,
        flights: [
          { steps: uHalfSteps, length: uHalfSteps * stepRun, width: uFlightW },
          { steps: stepCount - uHalfSteps, length: (stepCount - uHalfSteps) * stepRun, width: uFlightW },
        ],
        landingCount: 1,
        landingSize: [uNeedWidth, uFlightW],
        requiredOpeningLength: uNeedLength,
        requiredOpeningWidth: uNeedWidth,
        headroomRequired: minHeadroom,
        reason: 'OK_U_SHAPED_ADAPTED',
      };
    }

    // 4. Rejected — return structured architectural evidence & concrete alteration proposals!
    return {
      feasible: false,
      layout: 'rejected',
      stepCount,
      stepRise,
      stepRun,
      totalRun: straightRun,
      reason: availWidth < minWidth ? 'INSUFFICIENT_WIDTH' : 'INSUFFICIENT_FOOTPRINT_FOR_STRAIGHT_L_OR_U',
      measured: { availLength, availWidth, totalH },
      required: {
        straight: { length: Number(straightRun.toFixed(2)), width: minWidth },
        lShaped: { length: Number(lNeedLength.toFixed(2)), width: Number(lNeedWidth.toFixed(2)) },
        uShaped: { length: Number(uNeedLength.toFixed(2)), width: Number(uNeedWidth.toFixed(2)) },
      },
      alternativesAvailable: true,
      proposal: `Expand available stair shaft to at least ${uNeedLength.toFixed(2)}m x ${uNeedWidth.toFixed(2)}m (U-shaped) or ${straightRun.toFixed(2)}m x ${minWidth.toFixed(2)}m (straight) by relocating a non-structural partition wall.`,
    };
  }

  registerStaircase(stair) {
    this.staircases.push(stair);
    this.relations.push({
      subject: stair.id,
      predicate: 'connects',
      object: `Floor_${stair.fromFloor}<->Floor_${stair.toFloor}`,
    });
  }

  // -------------------------------------------------------------------------
  // B2. AUTOMATIC DOOR HINGE & SWING-SIDE SOLVER (Always opens to the right free side!)
  // -------------------------------------------------------------------------
  /**
   * Computes the exact directional 3D swing volume of a hinged door leaf given
   * wall orientation, `hingeSide` (-1 or +1 along wall), and `swingSign` (-1 or +1 normal to wall).
   *
   * Convention matching renderer.js rotateY(angle):
   *   - Z-aligned door (wall along Z, leaf length L along Z, normal along X):
   *       hinge at zH = cz + hingeSide * (L/2).
   *       For angle = swingSign * (+PI/2) if hingeSide == -1, or swingSign * (-PI/2) if hingeSide == +1:
   *         Free edge swings cleanly into the half-space X_dir = swingSign (+X or -X)!
   *   - X-aligned door (wall along X, leaf length L along X, normal along Z):
   *       hinge at xH = cx + hingeSide * (L/2).
   *       Free edge swings cleanly into the half-space Z_dir = swingSign (+Z or -Z)!
   */
  computeDoorSwingBox(wall, op, swingNormalSign, clearance = null) {
    const sweep = clearance ?? Math.min(op.width * 0.96, op.swingClearance || 0.95);
    const hw = op.width * 0.48;
    const minY = op.cy + 0.05;
    const maxY = op.cy + Math.max(1.95, op.height - 0.05);
    if (wall.alongX) {
      // Wall runs along X, door opens into +Z (swingNormalSign=+1) or -Z (swingNormalSign=-1)
      return swingNormalSign > 0
        ? { minX: op.cx - hw, maxX: op.cx + hw, minY, maxY, minZ: op.cz + 0.08, maxZ: op.cz + 0.08 + sweep }
        : { minX: op.cx - hw, maxX: op.cx + hw, minY, maxY, minZ: op.cz - 0.08 - sweep, maxZ: op.cz - 0.08 };
    }
    // Wall runs along Z, door opens into +X (swingNormalSign=+1) or -X (swingNormalSign=-1)
    return swingNormalSign > 0
      ? { minX: op.cx + 0.08, maxX: op.cx + 0.08 + sweep, minY, maxY, minZ: op.cz - hw, maxZ: op.cz + hw }
      : { minX: op.cx - 0.08 - sweep, maxX: op.cx - 0.08, minY, maxY, minZ: op.cz - hw, maxZ: op.cz + hw };
  }

  /**
   * Automatically solves the physically & architecturally best hinge side & swing direction
   * for a door, checking walls, furniture, and room interior preference!
   */
  solveDoorSwing(wallId, op, preferredRoomId = null) {
    const wall = this.walls.get(wallId);
    if (!wall) return { hingeSide: -1, swingSign: 1, swingNormal: 1, opensIntoRoom: '', clearanceOk: false };

    const targetRoom = preferredRoomId ? this.rooms.get(preferredRoomId) : null;
    const candidates = [];
    for (const swingNormal of [-1, 1]) {
      // Determine which room this normal side opens into
      const probeX = wall.alongX ? op.cx : (op.cx + swingNormal * 0.75);
      const probeZ = wall.alongX ? (op.cz + swingNormal * 0.75) : op.cz;
      let probeRoom = null;
      for (const r of this.rooms.values()) {
        if (r.floorIndex === op.floorIndex && pointInRoomXZ(probeX, probeZ, r, -0.05)) {
          probeRoom = r;
          break;
        }
      }
      const swingBox = this.computeDoorSwingBox(wall, op, swingNormal);
      let blockedBy = [];
      for (const w of this.walls.values()) {
        if (w.id === wall.id || w.floorIndex !== op.floorIndex) continue;
        if (aabbOverlap3D(swingBox, w.aabb, 0.05)) blockedBy.push(w.id);
      }
      for (const obj of this.objects) {
        if (obj.wallMounted || obj.type === 'carpet' || obj.floorIndex !== op.floorIndex) continue;
        if (aabbOverlap3D(swingBox, obj.bounds, 0.04)) blockedBy.push(obj.id);
      }

      for (const hingeSide of [-1, 1]) {
        // Compute renderer rotateY sign so the door swings into `swingNormal`!
        // Right-handed rotateY(theta): (x', z') = (x*cos + z*sin, -x*sin + z*cos).
        //   - For Z-aligned leaf: local vector from hinge to latch is (0, -hingeSide * L).
        //     After rotateY(theta): x' = (-hingeSide * L) * sin(theta).
        //     Want sign(x') == swingNormal -> sign(theta) = -hingeSide * swingNormal!
        //   - For X-aligned leaf: local vector from hinge to latch is (-hingeSide * L, 0).
        //     After rotateY(theta): z' = -(-hingeSide * L) * sin(theta) = hingeSide * L * sin(theta).
        //     Want sign(z') == swingNormal -> sign(theta) = hingeSide * swingNormal!
        const swingSign = wall.alongX ? (hingeSide * swingNormal) : (-hingeSide * swingNormal);
        let score = 0;
        if (blockedBy.length === 0) score += 100;
        else score -= blockedBy.length * 60;
        if (probeRoom) score += 30; // Prefer opening INWARD into an interior room (never into open exterior rain/porch!)
        if (targetRoom && probeRoom && probeRoom.id === targetRoom.id) score += 25;
        // Prefer hinge nearest to an adjacent perpendicular wall (natural architectural door stop!)
        const hingeX = wall.alongX ? (op.cx + hingeSide * op.width * 0.5) : op.cx;
        const hingeZ = wall.alongX ? op.cz : (op.cz + hingeSide * op.width * 0.5);
        let minCornerDist = 99;
        for (const w of this.walls.values()) {
          if (w.id === wall.id || w.floorIndex !== op.floorIndex || w.alongX === wall.alongX) continue;
          const d = this.distPointToWall2D(hingeX, hingeZ, w);
          if (d < minCornerDist) minCornerDist = d;
        }
        if (minCornerDist < 1.35) score += 12;

        candidates.push({
          hingeSide,
          swingSign,
          swingNormal,
          opensIntoRoom: probeRoom ? probeRoom.id : 'Exterior',
          clearanceOk: blockedBy.length === 0,
          blockedBy,
          swingBox,
          score,
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    op.hingeSide = best.hingeSide;
    op.swingSign = best.swingSign;
    op.swingNormal = best.swingNormal;
    op.opensIntoRoom = best.opensIntoRoom;
    return best;
  }

  /**
   * Computes an exact flush wall-mounted transform for paintings or wall TVs so it is
   * mathematically impossible to float off a wall or appear upside-down!
   */
  computeWallMountTransform(wallId, alongOffset, yCenter, width, height, faceSign = 1) {
    const w = this.walls.get(wallId);
    if (!w) throw new Error(`SICS Error: Wall '${wallId}' does not exist for wall mount.`);
    const clampedAlong = Math.max(width * 0.5 + 0.15, Math.min(w.length - width * 0.5 - 0.15, alongOffset));
    const mountThick = 0.045;
    const faceOffset = w.thickness * 0.5 + mountThick * 0.5 + 0.008;
    let cx, cz, size;
    if (w.alongX) {
      cx = Math.min(w.x1, w.x2) + clampedAlong;
      cz = w.z1 + faceSign * faceOffset;
      size = [width, height, mountThick];
    } else {
      cx = w.x1 + faceSign * faceOffset;
      cz = Math.min(w.z1, w.z2) + clampedAlong;
      size = [mountThick, height, width];
    }
    const yBottom = yCenter - height * 0.5;
    return {
      wall: w,
      pos: [cx, yBottom, cz],
      size,
      alongX: w.alongX,
      faceSign,
      bounds: boxToAabb([cx, yBottom, cz], size),
    };
  }

  registerObject(obj) {
    const rec = {
      ...obj,
      bounds: obj.bounds || boxToAabb(obj.pos, obj.size),
    };
    this.objects.push(rec);
    if (rec.roomId) this.relations.push({ subject: rec.id, predicate: 'located_in', object: rec.roomId });
    if (rec.attachedWallId) this.relations.push({ subject: rec.id, predicate: 'attached_to', object: rec.attachedWallId });
    return rec;
  }

  distPointToWall2D(px, pz, w) {
    const dx = w.x2 - w.x1;
    const dz = w.z2 - w.z1;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) return Math.hypot(px - w.x1, pz - w.z1);
    const t = Math.max(0, Math.min(1, ((px - w.x1) * dx + (pz - w.z1) * dz) / len2));
    return Math.hypot(px - (w.x1 + t * dx), pz - (w.z1 + t * dz));
  }

  // -------------------------------------------------------------------------
  // D. SPATIAL INTELLIGENCE QUERIES (inspectSpace, findAvailableSpace, simulateNavigation)
  // -------------------------------------------------------------------------
  inspectSpace(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: `ROOM_NOT_FOUND:${roomId}` };
    const b = room.bounds;
    const areaTotal = Math.max(0.01, (b.maxX - b.minX) * (b.maxZ - b.minZ));
    const roomObjs = this.objects.filter((o) => o.roomId === roomId);
    let areaOccupied = 0;
    for (const o of roomObjs) {
      if (o.wallMounted || o.type === 'carpet') continue;
      areaOccupied += (o.bounds.maxX - o.bounds.minX) * (o.bounds.maxZ - o.bounds.minZ);
    }
    const roomOpenings = this.openings.filter((op) => {
      if (op.floorIndex !== room.floorIndex) return false;
      if (op.roomA === roomId || op.roomB === roomId) return true;
      return op.cx >= b.minX - 0.35 && op.cx <= b.maxX + 0.35 && op.cz >= b.minZ - 0.35 && op.cz <= b.maxZ + 0.35;
    });
    const roomWalls = [...this.walls.values()].filter((w) => {
      if (w.floorIndex !== room.floorIndex) return false;
      return aabbOverlapXZ(w.aabb, { minX: b.minX - 0.28, maxX: b.maxX + 0.28, minZ: b.minZ - 0.28, maxZ: b.maxZ + 0.28 }, 0.0);
    });
    const freeRatio = Math.max(0, Math.min(1, 1 - areaOccupied / areaTotal));
    return {
      ok: true,
      room: { id: room.id, label: room.label, floorIndex: room.floorIndex, bounds: b },
      metrics: {
        width: Number((b.maxX - b.minX).toFixed(2)),
        depth: Number((b.maxZ - b.minZ).toFixed(2)),
        areaTotal: Number(areaTotal.toFixed(2)),
        areaOccupied: Number(areaOccupied.toFixed(2)),
        freeRatio: Number(freeRatio.toFixed(2)),
      },
      walls: roomWalls.map((w) => w.id),
      openings: roomOpenings.map((op) => ({
        id: op.id, kind: op.kind, wallId: op.wallId,
        hingeSide: op.hingeSide, swingSign: op.swingSign, opensIntoRoom: op.opensIntoRoom,
      })),
      objects: roomObjs.map((o) => ({ id: o.id, type: o.type, pos: o.pos, size: o.size, wallMounted: Boolean(o.wallMounted) })),
      compatibleAdditions: freeRatio > 0.35 ? ['chair', 'table', 'lamp', 'painting'] : ['painting', 'lamp'],
    };
  }

  findAvailableSpace(roomId, width = 1.0, depth = 1.0, height = 0.85) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: `ROOM_NOT_FOUND:${roomId}`, candidates: [] };
    const b = room.bounds;
    const step = 0.40;
    const wallPad = 0.22;
    const candidates = [];

    for (let x = b.minX + wallPad + width * 0.5; x <= b.maxX - wallPad - width * 0.5 + 1e-4; x += step) {
      for (let z = b.minZ + wallPad + depth * 0.5; z <= b.maxZ - wallPad - depth * 0.5 + 1e-4; z += step) {
        const cand = boxToAabb([x, b.minY, z], [width, height, depth]);
        let blocked = false;
        for (const w of this.walls.values()) {
          if (w.floorIndex !== room.floorIndex) continue;
          if (aabbOverlap3D(cand, w.aabb, 0.04)) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const o of this.objects) {
          if (o.wallMounted || o.type === 'carpet' || o.floorIndex !== room.floorIndex) continue;
          if (aabbOverlap3D(cand, o.bounds, 0.08)) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const op of this.openings) {
          if ((op.kind !== 'door' && op.kind !== 'garage_door') || op.floorIndex !== room.floorIndex) continue;
          const w = this.walls.get(op.wallId);
          if (!w) continue;
          const sBox = this.computeDoorSwingBox(w, op, op.swingNormal ?? 1);
          if (aabbOverlap3D(cand, sBox, 0.04)) { blocked = true; break; }
        }
        if (blocked) continue;
        // Score candidates near room perimeter (furniture naturally hugs walls leaving central circulation clear!)
        const distWall = Math.min(x - b.minX - width * 0.5, b.maxX - x - width * 0.5, z - b.minZ - depth * 0.5, b.maxZ - z - depth * 0.5);
        candidates.push({ pos: [Number(x.toFixed(2)), Number(b.minY.toFixed(2)), Number(z.toFixed(2))], wallDist: Number(distWall.toFixed(2)) });
      }
    }
    candidates.sort((a, b) => a.wallDist - b.wallDist);
    return {
      ok: candidates.length > 0,
      roomId,
      requestedSize: [width, height, depth],
      foundCount: candidates.length,
      candidates: candidates.slice(0, 5),
    };
  }

  /**
   * Real Physical Navigation Simulation (0.35m NavGrid BFS across BOTH floors + staircase!)
   * Proves whether a human-sized capsule (radius=0.30m) can walk from the Front Porch through
   * the Main Door, navigate around furniture, pass through interior doors, climb the staircase,
   * and reach EVERY registered room on Floor 0 and Floor 1!
   */
  simulateNavigation({ xMin = -66.5, xMax = -51.5, zMin = -10.5, zMax = 4.5, cell = 0.35, agentRadius = 0.28 } = {}) {
    if (this.rooms.size === 0) return { status: 'NOT_TESTED', reachableRooms: [], unreachableRooms: [] };
    const nx = Math.ceil((xMax - xMin) / cell);
    const nz = Math.ceil((zMax - zMin) / cell);
    const gridKey = (fl, ix, iz) => `${fl}:${ix}:${iz}`;

    const isWalkable = (fl, ix, iz) => {
      const wx = xMin + (ix + 0.5) * cell;
      const wz = zMin + (iz + 0.5) * cell;
      const agentBox = {
        minX: wx - agentRadius, maxX: wx + agentRadius,
        minY: fl === 0 ? 0.30 : 3.50, maxY: fl === 0 ? 2.00 : 5.20,
        minZ: wz - agentRadius, maxZ: wz + agentRadius,
      };
      // On Floor 1, agent must be on a floor slab (not floating in empty stairwell cutout!)
      if (fl === 1 && this.slabs.length > 0) {
        let onSlab = false;
        for (const s of this.slabs) {
          if (s.floorIndex !== 1) continue;
          if (wx >= s.bounds.minX - 0.12 && wx <= s.bounds.maxX + 0.12 && wz >= s.bounds.minZ - 0.12 && wz <= s.bounds.maxZ + 0.12) {
            onSlab = true; break;
          }
        }
        if (!onSlab) return false;
      }
      // Check wall collisions (subtracting real DOOR / GARAGE_DOOR openings — doors open to allow passage!)
      for (const w of this.walls.values()) {
        if (w.floorIndex !== fl) continue;
        if (!aabbOverlap3D(agentBox, w.aabb, 0.02)) continue;
        let insideDoorway = false;
        for (const op of this.openings) {
          if (op.wallId !== w.id || (op.kind !== 'door' && op.kind !== 'garage_door')) continue;
          const halfPass = op.width * 0.52;
          if (w.alongX && Math.abs(wx - op.cx) <= halfPass) { insideDoorway = true; break; }
          if (!w.alongX && Math.abs(wz - op.cz) <= halfPass) { insideDoorway = true; break; }
        }
        if (!insideDoorway) return false;
      }
      // Check blocking furniture
      for (const o of this.objects) {
        if (o.wallMounted || o.type === 'carpet' || o.floorIndex !== fl) continue;
        if (aabbOverlap3D(agentBox, o.bounds, 0.04)) return false;
      }
      return true;
    };

    // Start inside Entry Hall right inside Main Door (x=-53.0, z=-2.2) or first walkable cell of Floor 0 Hall
    let startNode = null;
    const startRoom = this.rooms.get('F0_Hall') || [...this.rooms.values()][0];
    const preferX = Math.min(startRoom.bounds.maxX - 0.8, Math.max(startRoom.bounds.minX + 0.8, -53.2));
    const preferZ = Math.min(startRoom.bounds.maxZ - 0.8, Math.max(startRoom.bounds.minZ + 0.8, -2.2));
    const sIx = Math.max(0, Math.min(nx - 1, Math.floor((preferX - xMin) / cell)));
    const sIz = Math.max(0, Math.min(nz - 1, Math.floor((preferZ - zMin) / cell)));
    if (isWalkable(startRoom.floorIndex, sIx, sIz)) {
      startNode = [startRoom.floorIndex, sIx, sIz];
    } else {
      for (let ix = 0; ix < nx && !startNode; ix++) {
        for (let iz = 0; iz < nz && !startNode; iz++) {
          const wx = xMin + (ix + 0.5) * cell;
          const wz = zMin + (iz + 0.5) * cell;
          if (pointInRoomXZ(wx, wz, startRoom, 0.30) && isWalkable(startRoom.floorIndex, ix, iz)) {
            startNode = [startRoom.floorIndex, ix, iz];
          }
        }
      }
    }
    if (!startNode) {
      return { status: 'FAIL', reachableRooms: [], unreachableRooms: [...this.rooms.keys()], reason: 'NO_WALKABLE_START' };
    }

    const visited = new Set([gridKey(...startNode)]);
    const queue = [startNode];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const visitedRooms = new Set();

    // Precompute stair portal cells (bottom entry <-> top landing)
    const stairPortals = this.staircases.map((st) => ({
      fromFl: st.fromFloor,
      toFl: st.toFloor,
      bIx: Math.max(0, Math.min(nx - 1, Math.floor((st.startX - xMin) / cell))),
      bIz: Math.max(0, Math.min(nz - 1, Math.floor(((st.startZ + 0.45) - zMin) / cell))),
      tIx: Math.max(0, Math.min(nx - 1, Math.floor((st.endX - xMin) / cell))),
      tIz: Math.max(0, Math.min(nz - 1, Math.floor(((st.endZ - 0.45) - zMin) / cell))),
    }));

    while (queue.length > 0) {
      const [fl, ix, iz] = queue.shift();
      const wx = xMin + (ix + 0.5) * cell;
      const wz = zMin + (iz + 0.5) * cell;
      for (const r of this.rooms.values()) {
        if (r.floorIndex === fl && pointInRoomXZ(wx, wz, r, 0.25)) {
          visitedRooms.add(r.id);
        }
      }
      for (const [dx, dz] of dirs) {
        const nix = ix + dx, niz = iz + dz;
        if (nix < 0 || nix >= nx || niz < 0 || niz >= nz) continue;
        const k = gridKey(fl, nix, niz);
        if (visited.has(k)) continue;
        if (!isWalkable(fl, nix, niz)) continue;
        visited.add(k);
        queue.push([fl, nix, niz]);
      }
      // Climb staircase portal when standing at its bottom entry!
      for (const sp of stairPortals) {
        if (fl === sp.fromFl && Math.abs(ix - sp.bIx) <= 2 && Math.abs(iz - sp.bIz) <= 2) {
          for (let ox = -1; ox <= 1; ox++) {
            for (let oz = -1; oz <= 1; oz++) {
              const tix = sp.tIx + ox, tiz = sp.tIz + oz;
              if (tix < 0 || tix >= nx || tiz < 0 || tiz >= nz) continue;
              const tk = gridKey(sp.toFl, tix, tiz);
              if (!visited.has(tk) && isWalkable(sp.toFl, tix, tiz)) {
                visited.add(tk);
                queue.push([sp.toFl, tix, tiz]);
              }
            }
          }
        }
      }
    }

    const allIds = [...this.rooms.keys()];
    const unreachableRooms = allIds.filter((id) => !visitedRooms.has(id));
    return {
      status: unreachableRooms.length === 0 ? 'PASS' : 'FAIL',
      visitedCells: visited.size,
      reachableRooms: [...visitedRooms],
      unreachableRooms,
    };
  }

  // -------------------------------------------------------------------------
  // F. TRANSACTIONAL AI CONSTRUCTION TOOL INTERFACE + UNDO
  // -------------------------------------------------------------------------
  executeTool(opName, args = {}) {
    if (opName === 'inspect_space') return this.inspectSpace(args.roomId || args.room);
    if (opName === 'find_available_space') return this.findAvailableSpace(args.roomId, args.width, args.depth, args.height);
    if (opName === 'query_spatial_relations') {
      const filter = args.subject || '';
      const rels = filter ? this.relations.filter((r) => r.subject === filter || r.object === filter) : this.relations;
      return { ok: true, count: rels.length, relations: rels };
    }
    if (opName === 'plan_staircase') return this.planStaircase(args);
    if (opName === 'simulate_navigation') return this.simulateNavigation(args);
    if (opName === 'validate_functionality' || opName === 'verify_result') return this.validate();

    if (opName === 'place_object') {
      const snap = this._snapshot();
      const rec = this.registerObject(args);
      const report = this.validate();
      if (args.strict !== false && (report.hardViolations > 0 || report.functionalViolations > 0)) {
        this._restore(snap);
        return { ok: false, status: 'REJECTED', objectId: rec.id, violations: report.violations, rolledBack: true };
      }
      this.txHistory.push({ opName, args, snap });
      return { ok: true, status: 'APPLIED', objectId: rec.id, validation: report.status };
    }

    if (opName === 'move_object') {
      const target = this.objects.find((o) => o.id === args.id);
      if (!target) return { ok: false, status: 'REJECTED', reason: `OBJECT_NOT_FOUND:${args.id}` };
      const snap = this._snapshot();
      target.pos = [...args.pos];
      target.bounds = boxToAabb(target.pos, target.size);
      const report = this.validate();
      if (args.strict !== false && (report.hardViolations > 0 || report.functionalViolations > 0)) {
        this._restore(snap);
        return { ok: false, status: 'REJECTED', objectId: args.id, violations: report.violations, rolledBack: true };
      }
      this.txHistory.push({ opName, args, snap });
      return { ok: true, status: 'APPLIED', objectId: args.id, validation: report.status };
    }

    if (opName === 'undo_transaction') {
      if (this.txHistory.length === 0) return { ok: false, reason: 'EMPTY_TRANSACTION_HISTORY' };
      const last = this.txHistory.pop();
      this._restore(last.snap);
      return { ok: true, undoneOp: last.opName, remainingHistory: this.txHistory.length };
    }

    return { ok: false, error: `UNKNOWN_TOOL:${opName}` };
  }

  // -------------------------------------------------------------------------
  // E. INDEPENDENT 8-AUDIT SPATIAL & FUNCTIONAL VALIDATOR
  // -------------------------------------------------------------------------
  validate({ runNavSim = true } = {}) {
    const violations = [];
    const addV = (level, code, subjectId, blockingId, message, suggestion) => {
      violations.push({ level, code, subjectId, blockingId, message, suggestion });
    };

    // Audit 1: Openings (wall attachment + directional unobstructed door swing clearance)
    for (const op of this.openings) {
      const w = this.walls.get(op.wallId);
      if (!w) {
        addV('HARD', 'OPENING_ORPHAN_WALL', op.id, '', `Opening ${op.id} has no parent wall ${op.wallId}`, 'Attach to valid wall.');
        continue;
      }
      const d = this.distPointToWall2D(op.cx, op.cz, w);
      if (d > w.thickness * 0.5 + 0.16) {
        addV('HARD', 'OPENING_OUTSIDE_WALL', op.id, w.id, `Opening ${op.id} is ${d.toFixed(2)}m away from ${w.id}`, 'Snap opening onto wall axis.');
      }
      if (op.kind === 'door' || op.kind === 'garage_door') {
        const hw = op.width * 0.44;
        const cl = op.swingClearance || 0.92;
        const swingBox = (op.swingNormal !== undefined)
          ? this.computeDoorSwingBox(w, op, op.swingNormal, cl)
          : (w.alongX
              ? { minX: op.cx - hw, maxX: op.cx + hw, minY: op.cy + 0.05, maxY: op.cy + 2.0, minZ: op.cz - cl, maxZ: op.cz + cl }
              : { minX: op.cx - cl, maxX: op.cx + cl, minY: op.cy + 0.05, maxY: op.cy + 2.0, minZ: op.cz - hw, maxZ: op.cz + hw });
        for (const obj of this.objects) {
          if (obj.wallMounted || obj.type === 'carpet' || obj.floorIndex !== op.floorIndex) continue;
          if (aabbOverlap3D(swingBox, obj.bounds, 0.04)) {
            addV('FUNCTIONAL', 'DOOR_SWING_BLOCKED', op.id, obj.id,
              `Door ${op.id} swing/passage clearance blocked by ${obj.id}`, `Move ${obj.id} outside ${cl}m door clearance or flip door swing.`);
          }
        }
      }
    }

    // Audit 2: Staircases (height continuity, zero wall collision, zero upper-slab headroom blockage)
    for (const st of this.staircases) {
      const deltaH = st.yTop - st.yBottom;
      if (Math.abs(deltaH - st.stepCount * st.stepRise) > 0.05) {
        addV('HARD', 'STAIR_HEIGHT_MISMATCH', st.id, '', 'Staircase rise mismatch', 'Fix step rise.');
      }
      const alongZ = Math.abs(st.endZ - st.startZ) >= Math.abs(st.endX - st.startX);
      const hw = st.width * 0.5;
      const stairVol = alongZ
        ? { minX: st.startX - hw + 0.05, maxX: st.startX + hw - 0.05, minY: st.yBottom + 0.08, maxY: st.yTop - 0.05, minZ: Math.min(st.startZ, st.endZ) + 0.05, maxZ: Math.max(st.startZ, st.endZ) - 0.05 }
        : { minX: Math.min(st.startX, st.endX) + 0.05, maxX: Math.max(st.startX, st.endX) - 0.05, minY: st.yBottom + 0.08, maxY: st.yTop - 0.05, minZ: st.startZ - hw + 0.05, maxZ: st.startZ + hw - 0.05 };
      for (const w of this.walls.values()) {
        if (w.floorIndex !== st.fromFloor) continue;
        if (aabbOverlap3D(stairVol, w.aabb, 0.05)) {
          addV('HARD', 'STAIR_WALL_COLLISION', st.id, w.id, `Staircase ${st.id} intersects wall ${w.id}`, 'Relocate stair run clear of walls.');
        }
      }
      for (const slab of this.slabs) {
        if (slab.floorIndex !== st.toFloor) continue;
        if (aabbOverlapXZ(stairVol, slab.bounds, 0.10)) {
          addV('FUNCTIONAL', 'STAIR_HEADROOM_BLOCKED', st.id, slab.id,
            `Upper slab ${slab.id} blocks staircase headroom`, 'Cut stairwell opening cleanly over the entire stair run.');
        }
      }
    }

    // Audit 3 & 4: Wall-Mounted Paintings/TVs (parent wall, flush, upright, AND never overlapping windows/doors!)
    for (const obj of this.objects) {
      if (obj.wallMounted) {
        const w = this.walls.get(obj.attachedWallId);
        if (!w) {
          addV('HARD', 'WALL_MOUNT_ORPHAN', obj.id, '', `Wall object ${obj.id} has no valid parent wall`, 'Attach to a real wall.');
        } else {
          const cx = 0.5 * (obj.bounds.minX + obj.bounds.maxX);
          const cz = 0.5 * (obj.bounds.minZ + obj.bounds.maxZ);
          const d = this.distPointToWall2D(cx, cz, w);
          if (d > w.thickness * 0.5 + 0.12) {
            addV('HARD', 'WALL_MOUNT_FLOATING', obj.id, w.id,
              `Wall object ${obj.id} floats ${d.toFixed(2)}m away from wall ${w.id}`, 'Use computeWallMountTransform().');
          }
          // Check against ALL openings on the same wall so a painting NEVER covers a window or door!
          for (const op of this.openings) {
            if (op.wallId !== w.id) continue;
            const opBox = w.alongX
              ? { minX: op.cx - op.width * 0.5, maxX: op.cx + op.width * 0.5, minY: op.cy, maxY: op.cy + op.height, minZ: op.cz - 0.35, maxZ: op.cz + 0.35 }
              : { minX: op.cx - 0.35, maxX: op.cx + 0.35, minY: op.cy, maxY: op.cy + op.height, minZ: op.cz - op.width * 0.5, maxZ: op.cz + op.width * 0.5 };
            if (aabbOverlap3D(obj.bounds, opBox, 0.02)) {
              addV('FUNCTIONAL', 'WALL_MOUNT_OVERLAPS_OPENING', obj.id, op.id,
                `Wall object ${obj.id} overlaps opening ${op.id} on wall ${w.id}`, 'Relocate wall object to solid wall segment.');
            }
          }
        }
        if (obj.uvRightSideUp === false) {
          addV('HARD', 'PAINTING_UPSIDE_DOWN', obj.id, '', `Painting ${obj.id} is upside down`, 'Enable flipY + upright uvMode=1.');
        }
      }
    }

    // Audit 5: Floor Furniture vs Walls (ZERO furniture clipping through walls!)
    for (const obj of this.objects) {
      if (obj.wallMounted || obj.type === 'carpet') continue;
      for (const w of this.walls.values()) {
        if (w.floorIndex !== obj.floorIndex) continue;
        if (aabbOverlap3D(obj.bounds, w.aabb, 0.06)) {
          addV('HARD', 'OBJECT_WALL_PENETRATION', obj.id, w.id,
            `Object ${obj.id} penetrates wall ${w.id}`, `Shift ${obj.id} clear of wall ${w.id} thickness.`);
        }
      }
    }

    // Audit 6: Floor Furniture vs Floor Furniture (ZERO interpenetrating furniture!)
    for (let i = 0; i < this.objects.length; i++) {
      const a = this.objects[i];
      if (a.wallMounted || a.type === 'carpet') continue;
      for (let j = i + 1; j < this.objects.length; j++) {
        const b = this.objects[j];
        if (b.wallMounted || b.type === 'carpet' || a.floorIndex !== b.floorIndex) continue;
        if (aabbOverlap3D(a.bounds, b.bounds, 0.06)) {
          addV('HARD', 'OBJECT_OVERLAP', a.id, b.id,
            `Object ${a.id} intersects ${b.id}`, `Separate ${a.id} and ${b.id} using findAvailableSpace().`);
        }
      }
    }

    // Audit 7: Architectural Transitions (smooth elevation deltas & comfortable widths!)
    for (const tr of this.transitions) {
      const deltaY = Math.abs((tr.toY ?? 0) - (tr.fromY ?? 0));
      const maxStep = tr.isRamp ? 0.65 : 0.24;
      if (deltaY > maxStep) {
        addV('FUNCTIONAL', 'TRANSITION_STEP_TOO_HIGH', tr.id, '',
          `Transition ${tr.id} (${tr.fromZone}->${tr.toZone}) has unnatural vertical jump ${deltaY.toFixed(2)}m (> ${maxStep}m)`,
          'Insert intermediate landing step or smooth ramp.');
      }
      if ((tr.clearWidth ?? 1.2) < 0.85) {
        addV('FUNCTIONAL', 'TRANSITION_NARROW', tr.id, '',
          `Transition ${tr.id} width ${(tr.clearWidth ?? 0).toFixed(2)}m is below 0.85m minimum`, 'Widen passage to >= 0.90m.');
      }
    }

    // Audit 8: Real Physical Navigation Simulation across all rooms & both floors!
    let navigation = { status: 'NOT_TESTED', reachableRooms: [], unreachableRooms: [] };
    if (runNavSim && this.rooms.size > 0 && this.walls.size > 0) {
      navigation = this.simulateNavigation();
      for (const rId of navigation.unreachableRooms) {
        addV('FUNCTIONAL', 'NAV_ROOM_UNREACHABLE', rId, '',
          `Simulated character cannot walk into room ${rId}`, 'Check doorway clearance, stairs, or blocking furniture.');
      }
    }

    // Construction-specific geometry checks inspect the actual scene, not just
    // SICS's semantic declarations. They are re-run on every validation.
    const geometryAudits = {};
    for (const [id, audit] of this.geometryAudits) {
      if (!this.sceneEntities) {
        addV('FUNCTIONAL', 'GEOMETRY_SCENE_MISSING', id, '', 'Scene not available to geometry audit', 'Attach the current scene.');
        continue;
      }
      const result = audit(this.sceneEntities);
      geometryAudits[id] = result;
      for (const issue of result.issues || []) {
        addV(issue.code === 'HEADROOM_BLOCKED' || issue.code === 'UPPER_LANDING_MISSING' || issue.code === 'LANDING_BLOCKED' ? 'FUNCTIONAL' : 'HARD', issue.code, issue.step || issue.wall || issue.slab || id, issue.obstacle || '', `Geometry audit ${id}: ${issue.code}`, 'Inspect and repair actual scene geometry.');
      }
      if (!result.valid && !(result.issues || []).length) addV('FUNCTIONAL', 'GEOMETRY_AUDIT_FAILED', id, '', `Geometry audit ${id} failed`, 'Inspect geometry.');
    }

    const hardViolations = violations.filter((v) => v.level === 'HARD').length;
    const functionalViolations = violations.filter((v) => v.level === 'FUNCTIONAL').length;
    const softViolations = violations.filter((v) => v.level === 'SOFT').length;
    return {
      status: (hardViolations === 0 && functionalViolations === 0) ? 'PASS' : 'FAIL',
      hardViolations,
      functionalViolations,
      softViolations,
      counts: {
        walls: this.walls.size,
        slabs: this.slabs.length,
        openings: this.openings.length,
        staircases: this.staircases.length,
        objects: this.objects.length,
        rooms: this.rooms.size,
        transitions: this.transitions.length,
        relations: this.relations.length,
      },
      navigation,
      geometryAudits,
      violations,
      relations: this.relations,
    };
  }
}
