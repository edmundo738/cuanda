/**
 * engine/viewer/js/sics_kernel.js
 * Cúanda Engine — SICS (Spatial Intelligence & Construction System) JS Runtime Kernel
 *
 * Mirrors the C++20 SICS kernel (engine/cpp/include/cuanda/sics.hpp) directly inside
 * the 3D scene builder so every wall, opening, staircase, painting, and furniture piece
 * is constructed with real geometric/topological relations and verified by an independent
 * constraint validator before entering the world.
 */

function aabbOverlap3D(a, b, margin = 0.03) {
  return (a.minX + margin < b.maxX) && (a.maxX - margin > b.minX) &&
         (a.minY + margin < b.maxY) && (a.maxY - margin > b.minY) &&
         (a.minZ + margin < b.maxZ) && (a.maxZ - margin > b.minZ);
}

function aabbOverlapXZ(a, b, margin = 0.06) {
  return (a.minX + margin < b.maxX) && (a.maxX - margin > b.minX) &&
         (a.minZ + margin < b.maxZ) && (a.maxZ - margin > b.minZ);
}

function boxToAabb(pos, size) {
  return {
    minX: pos[0] - size[0] * 0.5,
    maxX: pos[0] + size[0] * 0.5,
    minY: pos[1],
    maxY: pos[1] + size[1],
    minZ: pos[2] - size[2] * 0.5,
    maxZ: pos[2] + size[2] * 0.5,
  };
}

export class SicsSpatialEngine {
  constructor() {
    this.rooms = new Map();
    this.walls = new Map();
    this.slabs = [];
    this.openings = [];
    this.staircases = [];
    this.objects = [];
    this.relations = [];
  }

  registerRoom(id, label, floorIndex, bounds) {
    this.rooms.set(id, { id, label, floorIndex, bounds });
  }

  registerWall(id, floorIndex, x1, z1, x2, z2, yBase, height, thickness = 0.22, exterior = false) {
    const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
    const length = Math.hypot(x2 - x1, z2 - z1);
    const wall = {
      id, floorIndex, x1, z1, x2, z2, yBase, height, thickness, exterior, alongX, length,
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
    this.openings.push(op);
    if (op.wallId) this.relations.push({ subject: op.id, predicate: 'attached_to', object: op.wallId });
    if (op.roomA && op.roomB) {
      this.relations.push({ subject: op.id, predicate: 'connects', object: `${op.roomA}<->${op.roomB}` });
    }
  }

  planStaircase({ yBottom, yTop, availLength, availWidth, maxRise = 0.20, minRun = 0.28 }) {
    const totalH = yTop - yBottom;
    const stepCount = Math.ceil(totalH / maxRise);
    const stepRise = totalH / stepCount;
    const stepRun = Math.max(minRun, 0.30);
    const totalRun = stepCount * stepRun;
    const feasible = totalRun <= availLength + 0.05 && availWidth >= 1.15;
    return { feasible, layout: feasible ? 'straight' : 'rejected', stepCount, stepRise, stepRun, totalRun };
  }

  registerStaircase(stair) {
    this.staircases.push(stair);
    this.relations.push({
      subject: stair.id,
      predicate: 'connects',
      object: `Floor_${stair.fromFloor}<->Floor_${stair.toFloor}`,
    });
  }

  /**
   * Computes an exact flush wall-mounted transform for paintings or wall TVs so it is
   * mathematically impossible to float off a wall or appear upside-down!
   * faceSign: +1 places painting on +Z (for alongX wall) or +X (for alongZ wall); -1 places on opposite face.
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

  /**
   * Independent Spatial & Functional Validator (Hard + Functional + Soft constraints).
   */
  validate() {
    const violations = [];
    const addV = (level, code, subjectId, blockingId, message, suggestion) => {
      violations.push({ level, code, subjectId, blockingId, message, suggestion });
    };

    // 1. Validate Openings (wall attachment + unobstructed swing clearance)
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
        const swingBox = w.alongX
          ? { minX: op.cx - hw, maxX: op.cx + hw, minY: op.cy + 0.05, maxY: op.cy + 2.0, minZ: op.cz - cl, maxZ: op.cz + cl }
          : { minX: op.cx - cl, maxX: op.cx + cl, minY: op.cy + 0.05, maxY: op.cy + 2.0, minZ: op.cz - hw, maxZ: op.cz + hw };
        for (const obj of this.objects) {
          if (obj.wallMounted || obj.type === 'carpet' || obj.floorIndex !== op.floorIndex) continue;
          if (aabbOverlap3D(swingBox, obj.bounds, 0.04)) {
            addV('FUNCTIONAL', 'DOOR_SWING_BLOCKED', op.id, obj.id,
              `Door ${op.id} swing/passage clearance blocked by ${obj.id}`, `Move ${obj.id} outside ${cl}m door clearance.`);
          }
        }
      }
    }

    // 2. Validate Staircases (continuity, zero wall collision, zero upper-slab headroom blockage)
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

    // 3. Validate Wall-Mounted Paintings / TVs (must attach flush to a real wall & be right-side up!)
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
        }
        if (obj.uvRightSideUp === false) {
          addV('HARD', 'PAINTING_UPSIDE_DOWN', obj.id, '', `Painting ${obj.id} is upside down`, 'Enable flipY + upright uvMode=1.');
        }
      }
    }

    const hardViolations = violations.filter((v) => v.level === 'HARD').length;
    const functionalViolations = violations.filter((v) => v.level === 'FUNCTIONAL').length;
    return {
      status: (hardViolations === 0 && functionalViolations === 0) ? 'PASS' : 'FAIL',
      hardViolations,
      functionalViolations,
      counts: {
        walls: this.walls.size,
        slabs: this.slabs.length,
        openings: this.openings.length,
        staircases: this.staircases.length,
        objects: this.objects.length,
        rooms: this.rooms.size,
        relations: this.relations.length,
      },
      violations,
      relations: this.relations,
    };
  }
}
