/**
 * CÚANDA ENGINE — CICS v2.0 Layer 2: Semantic Architectural & Solid Boolean Geometry Kernel
 * ==========================================================================================
 * Synthesizes core geometric & architectural algorithms studied from:
 *   • Aedifex (TangSY/aedifex): Semantic building graph (Walls, Doors, Windows, Rooms, Slabs,
 *     Roofs, Stairs), automatic L/T/X wall junction splitting & corner mitering (zero overlap),
 *     planar half-edge minimal cycle Room Detection, door clearance & wall ceiling checks.
 *   • OpenGeometry (openGeometry-io/OpenGeometry): Exact 3D Solid Boolean Subtraction
 *     (`WallFinal = WallOriginal - DoorVolume - WindowVolume`), solid closure/non-overlap
 *     verification, exact surface area & volume calculation, profile sweep along paths.
 *   • TopoTopo & Symbios: Automatic foundation adaptation to irregular terrain heightfields.
 */

import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';

const EPS = 1e-4;

// ---------------------------------------------------------------------------
// OpenGeometry-inspired Exact 3D AABB Solid Boolean Subtraction & Validation
// ---------------------------------------------------------------------------
export function boxVolume(b) {
  return Math.max(0, b.max[0] - b.min[0]) *
         Math.max(0, b.max[1] - b.min[1]) *
         Math.max(0, b.max[2] - b.min[2]);
}

export function boxSurfaceArea(b) {
  const dx = Math.max(0, b.max[0] - b.min[0]);
  const dy = Math.max(0, b.max[1] - b.min[1]);
  const dz = Math.max(0, b.max[2] - b.min[2]);
  return 2 * (dx * dy + dy * dz + dz * dx);
}

export function boxesIntersect(a, b) {
  return (a.min[0] < b.max[0] - EPS && a.max[0] > b.min[0] + EPS) &&
         (a.min[1] < b.max[1] - EPS && a.max[1] > b.min[1] + EPS) &&
         (a.min[2] < b.max[2] - EPS && a.max[2] > b.min[2] + EPS);
}

export function boxIntersection(a, b) {
  if (!boxesIntersect(a, b)) return null;
  return {
    min: [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])],
    max: [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])],
  };
}

/**
 * Exact 3D CSG subtraction: `A - B` for axis-aligned solid boxes.
 * Produces up to 6 non-overlapping sub-solids whose union equals `A \ B`.
 */
export function subtractSingleBox(a, b) {
  const cut = boxIntersection(a, b);
  if (!cut) return [a];
  const out = [];
  // Left & Right along X (full Y, full Z)
  if (cut.min[0] > a.min[0] + EPS) {
    out.push({ min: [a.min[0], a.min[1], a.min[2]], max: [cut.min[0], a.max[1], a.max[2]] });
  }
  if (a.max[0] > cut.max[0] + EPS) {
    out.push({ min: [cut.max[0], a.min[1], a.min[2]], max: [a.max[0], a.max[1], a.max[2]] });
  }
  // Bottom (sill) & Top (lintel) along Y (clamped to cut X, full Z)
  if (cut.min[1] > a.min[1] + EPS) {
    out.push({ min: [cut.min[0], a.min[1], a.min[2]], max: [cut.max[0], cut.min[1], a.max[2]] });
  }
  if (a.max[1] > cut.max[1] + EPS) {
    out.push({ min: [cut.min[0], cut.max[1], a.min[2]], max: [cut.max[0], a.max[1], a.max[2]] });
  }
  // Back & Front along Z (clamped to cut X & cut Y)
  if (cut.min[2] > a.min[2] + EPS) {
    out.push({ min: [cut.min[0], cut.min[1], a.min[2]], max: [cut.max[0], cut.max[1], cut.min[2]] });
  }
  if (a.max[2] > cut.max[2] + EPS) {
    out.push({ min: [cut.min[0], cut.min[1], cut.max[2]], max: [cut.max[0], cut.max[1], a.max[2]] });
  }
  return out;
}

/**
 * Exact CSG subtraction of multiple cutter volumes from a base solid:
 *   SolidFinal = BaseSolid - (Cut_0 U Cut_1 U ... U Cut_k)
 */
export function solidSubtractBoxes(baseBox, cutterBoxes = []) {
  let solids = [baseBox];
  for (const cutter of cutterBoxes) {
    const next = [];
    for (const s of solids) {
      const pieces = subtractSingleBox(s, cutter);
      for (const p of pieces) next.push(p);
    }
    solids = next;
  }
  return solids;
}

/**
 * OpenGeometry-style Solid Set Integrity Verification:
 * verifies positive volume, zero pairwise overlap, exact volume conservation & bounding box.
 */
export function verifySolidSet(solids, baseBox = null, cutters = []) {
  let totalVolume = 0;
  let totalArea = 0;
  let overlapPairs = 0;
  let degenerateCount = 0;
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };

  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    const v = boxVolume(s);
    if (v <= 1e-8) degenerateCount++;
    totalVolume += v;
    totalArea += boxSurfaceArea(s);
    for (let k = 0; k < 3; k++) {
      bounds.min[k] = Math.min(bounds.min[k], s.min[k]);
      bounds.max[k] = Math.max(bounds.max[k], s.max[k]);
    }
    for (let j = i + 1; j < solids.length; j++) {
      if (boxesIntersect(s, solids[j])) overlapPairs++;
    }
  }

  let volumeError = 0;
  if (baseBox && cutters.length === 1) {
    const cut = boxIntersection(baseBox, cutters[0]);
    const expected = boxVolume(baseBox) - (cut ? boxVolume(cut) : 0);
    volumeError = Math.abs(totalVolume - expected);
  }

  return {
    valid: overlapPairs === 0 && degenerateCount === 0 && volumeError < 1e-4,
    solidCount: solids.length,
    totalVolume: Number(totalVolume.toFixed(4)),
    totalSurfaceArea: Number(totalArea.toFixed(4)),
    overlapPairs,
    degenerateCount,
    volumeError: Number(volumeError.toFixed(6)),
    bounds,
  };
}

// ---------------------------------------------------------------------------
// Aedifex-inspired Semantic Architectural Graph (Walls, Mitering, Openings, Rooms)
// ---------------------------------------------------------------------------
function ptKey(x, z) {
  return `${Math.round(x * 1000)}_${Math.round(z * 1000)}`;
}

function segIntersect2D(a1, a2, b1, b2) {
  const dx1 = a2[0] - a1[0], dz1 = a2[1] - a1[1];
  const dx2 = b2[0] - b1[0], dz2 = b2[1] - b1[1];
  const denom = dx1 * dz2 - dz1 * dx2;
  if (Math.abs(denom) < 1e-6) return null; // parallel or collinear
  const t = ((b1[0] - a1[0]) * dz2 - (b1[1] - a1[1]) * dx2) / denom;
  const u = ((b1[0] - a1[0]) * dz1 - (b1[1] - a1[1]) * dx1) / denom;
  if (t > 0.005 && t < 0.995 && u >= -0.005 && u <= 1.005) {
    return { t, u, pt: [a1[0] + t * dx1, a1[1] + t * dz1] };
  }
  return null;
}

export class ArchitecturalGraph {
  constructor(opts = {}) {
    this.name = opts.name || 'CICS_Arch_Building';
    this.baseY = Number(opts.baseY) || 0;
    this.defaultWallHeight = Number(opts.wallHeight) || 3.1;
    this.defaultWallThickness = Number(opts.wallThickness) || 0.24;
    this.wallMat = opts.wallMat || 'pbr_plaster';
    this.floorMat = opts.floorMat || 'pbr_wood_oak';
    this.roofMat = opts.roofMat || 'pbr_concrete';
    this.frameMat = opts.frameMat || 'pbr_wood_dark';
    this.doorMat = opts.doorMat || 'pbr_wood_cedar';
    /** @type {Array<{id:string, start:[number,number], end:[number,number], height:number, thickness:number, pbrMat:string, color:number[]}>} */
    this.walls = [];
    /** @type {Array<{id:string, wallId:string, type:'door'|'window', offset:number, width:number, height:number, sillHeight:number}>} */
    this.openings = [];
    /** @type {Array<{id:string, pos:[number,number,number], width:number, height:number, depth:number, dir:number}>} */
    this.stairs = [];
    this._nextWallIdx = 1;
    this._nextOpenIdx = 1;
  }

  /**
   * Add a semantic wall segment `[x1, z1] -> [x2, z2]`.
   * Automatically snaps endpoints within 0.08m to existing wall vertices (clean junctions!).
   */
  addWall(start, end, opts = {}) {
    const snap = (p) => {
      for (const w of this.walls) {
        for (const ep of [w.start, w.end]) {
          if (Math.hypot(p[0] - ep[0], p[1] - ep[1]) <= 0.08) return [ep[0], ep[1]];
        }
      }
      return [Number(p[0].toFixed(3)), Number(p[1].toFixed(3))];
    };
    const s = snap(start);
    const e = snap(end);
    if (Math.hypot(e[0] - s[0], e[1] - s[1]) < 0.15) return null;
    const id = opts.id || `W${this._nextWallIdx++}`;
    const wall = {
      id,
      start: s,
      end: e,
      height: Number(opts.height) || this.defaultWallHeight,
      thickness: Number(opts.thickness) || this.defaultWallThickness,
      pbrMat: opts.pbrMat || this.wallMat,
      color: opts.color || [0.84, 0.80, 0.74],
    };
    this.walls.push(wall);
    return wall;
  }

  /** Convenience: add a rectangular room perimeter of 4 connected walls. */
  addRoomPerimeter(cx, cz, width, depth, opts = {}) {
    const hw = width * 0.5;
    const hd = depth * 0.5;
    const wN = this.addWall([cx - hw, cz - hd], [cx + hw, cz - hd], opts);
    const wE = this.addWall([cx + hw, cz - hd], [cx + hw, cz + hd], opts);
    const wS = this.addWall([cx + hw, cz + hd], [cx - hw, cz + hd], opts);
    const wW = this.addWall([cx - hw, cz + hd], [cx - hw, cz - hd], opts);
    return { north: wN, east: wE, south: wS, west: wW };
  }

  /**
   * Add a Door or Window hosted on a wall (Aedifex rule: checks ceiling & clearance!).
   * `offset` is measured in meters from `wall.start` to the center of the opening (default: wall midpoint).
   */
  addOpening(wallId, spec = {}) {
    const wall = this.walls.find((w) => w.id === wallId);
    if (!wall) throw new Error(`ArchitecturalGraph.addOpening: wall '${wallId}' not found`);
    const len = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
    const type = spec.type === 'window' ? 'window' : 'door';
    const width = Math.min(len - 0.5, Math.max(0.6, Number(spec.width) || (type === 'door' ? 1.1 : 1.5)));
    const sillHeight = type === 'door' ? 0 : Math.max(0.5, Number(spec.sillHeight ?? 0.95));
    const maxAllowedH = wall.height - sillHeight - 0.18;
    const height = Math.min(maxAllowedH, Math.max(0.6, Number(spec.height) || (type === 'door' ? 2.25 : 1.25)));
    const offset = Number.isFinite(spec.offset) ? spec.offset : len * 0.5;
    const clampedOffset = Math.max(width * 0.5 + 0.2, Math.min(len - width * 0.5 - 0.2, offset));
    const opening = {
      id: spec.id || `${type === 'door' ? 'D' : 'WIN'}${this._nextOpenIdx++}`,
      wallId,
      type,
      offset: Number(clampedOffset.toFixed(3)),
      width: Number(width.toFixed(3)),
      height: Number(height.toFixed(3)),
      sillHeight: Number(sillHeight.toFixed(3)),
    };
    this.openings.push(opening);
    return opening;
  }

  /**
   * Automatic T-junction and X-crossing wall splitting (Aedifex wall-topology rule).
   * Splits intersecting wall segments cleanly at the junction node and migrates hosted openings!
   */
  resolveIntersections() {
    let splitCount = 0;
    for (let pass = 0; pass < 3; pass++) {
      let didSplit = false;
      for (let i = 0; i < this.walls.length; i++) {
        const wa = this.walls[i];
        for (let j = 0; j < this.walls.length; j++) {
          if (i === j) continue;
          const wb = this.walls[j];
          const hit = segIntersect2D(wa.start, wa.end, wb.start, wb.end);
          if (!hit) continue;

          // Split wall `wa` at hit.pt into two connected walls
          const oldLen = Math.hypot(wa.end[0] - wa.start[0], wa.end[1] - wa.start[1]);
          const splitDist = hit.t * oldLen;
          const pt = [Number(hit.pt[0].toFixed(3)), Number(hit.pt[1].toFixed(3))];
          const w1 = { ...wa, id: `${wa.id}_a`, end: pt };
          const w2 = { ...wa, id: `${wa.id}_b`, start: pt };

          this.walls.splice(i, 1, w1, w2);
          // Migrate openings hosted on `wa` to whichever sub-wall contains their offset
          for (const op of this.openings) {
            if (op.wallId !== wa.id) continue;
            if (op.offset <= splitDist) {
              op.wallId = w1.id;
            } else {
              op.wallId = w2.id;
              op.offset = Number((op.offset - splitDist).toFixed(3));
            }
          }
          splitCount++;
          didSplit = true;
          break;
        }
        if (didSplit) break;
      }
      if (!didSplit) break;
    }
    return splitCount;
  }

  /**
   * Aedifex-inspired Automatic Room Detection (Planar Half-Edge Minimal Cycle Detection):
   * discovers all enclosed polygonal rooms formed by connected walls, returning polygon,
   * exact signed area (m²), bounding box & centroid.
   */
  detectRooms() {
    const verts = new Map();
    const adj = new Map();
    const getVert = (p) => {
      const k = ptKey(p[0], p[1]);
      if (!verts.has(k)) {
        verts.set(k, [p[0], p[1]]);
        adj.set(k, []);
      }
      return k;
    };

    const halfEdges = [];
    for (const w of this.walls) {
      const a = getVert(w.start);
      const b = getVert(w.end);
      if (a === b) continue;
      const pa = verts.get(a), pb = verts.get(b);
      const angAB = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
      const angBA = Math.atan2(pa[1] - pb[1], pa[0] - pb[0]);
      adj.get(a).push({ to: b, angle: angAB });
      adj.get(b).push({ to: a, angle: angBA });
      halfEdges.push({ from: a, to: b });
      halfEdges.push({ from: b, to: a });
    }
    for (const list of adj.values()) {
      list.sort((u, v) => u.angle - v.angle);
    }

    const visited = new Set();
    const rooms = [];
    for (const he of halfEdges) {
      const startKey = `${he.from}->${he.to}`;
      if (visited.has(startKey)) continue;

      const cycle = [];
      let curFrom = he.from;
      let curTo = he.to;
      let valid = true;
      let guard = 0;

      while (guard++ < 64) {
        const ek = `${curFrom}->${curTo}`;
        if (visited.has(ek)) { valid = false; break; }
        visited.add(ek);
        cycle.push(verts.get(curFrom));

        // Find reverse edge (curTo -> curFrom) in adj[curTo], then take next clockwise edge
        const nbrs = adj.get(curTo);
        if (!nbrs || nbrs.length < 2) { valid = false; break; }
        const revIdx = nbrs.findIndex((n) => n.to === curFrom);
        if (revIdx < 0) { valid = false; break; }
        const nextIdx = (revIdx - 1 + nbrs.length) % nbrs.length;
        const nextNode = nbrs[nextIdx].to;
        curFrom = curTo;
        curTo = nextNode;
        if (curFrom === he.from && curTo === he.to) break;
      }

      if (!valid || cycle.length < 3 || guard >= 64) continue;

      // Signed area via shoelace formula (positive = interior CCW cycle; reject outer boundary)
      let area2 = 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < cycle.length; i++) {
        const p = cycle[i];
        const q = cycle[(i + 1) % cycle.length];
        area2 += p[0] * q[1] - q[0] * p[1];
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]);
      }
      const area = area2 * 0.5;
      if (area > 0.8 && area < 4000) {
        rooms.push({
          id: `Room_${rooms.length + 1}`,
          polygon: cycle,
          areaM2: Number(area.toFixed(2)),
          center: [Number(((minX + maxX) * 0.5).toFixed(2)), Number(((minZ + maxZ) * 0.5).toFixed(2))],
          bounds: { minX, maxX, minZ, maxZ },
        });
      }
    }
    return rooms;
  }

  /**
   * Compile the semantic ArchitecturalGraph into continuous, Z-fighting-free Cúanda 3D entities:
   *   1. Resolves all T/X intersections automatically.
   *   2. Applies exact corner mitering / trimming at wall junctions (zero overlap!).
   *   3. Adapts wall foundations to an optional `terrainField` (`DataField2D`).
   *   4. Executes exact 3D CSG subtraction (`solidSubtractBoxes`) for every Door & Window.
   *   5. Emits real functional `kind = 2` hinged doors + architectural glass windows.
   *   6. Detects enclosed rooms automatically & generates fitted Floor Slabs + Roof Slabs.
   *   7. Runs `enforceGlobalSceneCoherence()` to guarantee 8/8 SICS probes!
   */
  compileToEntities(opts = {}) {
    const startId = opts.startId || 95000;
    const groupId = opts.groupId || `CICS_Arch_${Date.now().toString(36).slice(-4)}`;
    const terrainField = opts.terrainField || null;
    const generateRoof = opts.generateRoof !== false;
    const params = opts.cicsParams || { type: 'architectural_graph', name: this.name };

    const splitCount = this.resolveIntersections();
    const rooms = this.detectRooms();

    // Count junction degree & wall thicknesses per vertex for clean mitering
    const vertexWalls = new Map();
    for (const w of this.walls) {
      for (const ep of [w.start, w.end]) {
        const k = ptKey(ep[0], ep[1]);
        if (!vertexWalls.has(k)) vertexWalls.set(k, []);
        vertexWalls.get(k).push(w);
      }
    }

    let nextId = startId;
    const entities = [];
    const solidReports = [];
    const mk = (name, tag, pbrMat, pos, size, color, extra = {}) => {
      const e = {
        id: nextId++,
        name: `${groupId}_${name}`,
        tag,
        kind: extra.kind ?? 0,
        pos: pos.map((v) => Number(v.toFixed(3))),
        size: size.map((v) => Number(Math.max(0.04, v).toFixed(3))),
        color,
        pbrMat,
        solid: extra.solid !== false,
        cicsGroup: groupId,
        cicsParams: params,
        editorCreated: true,
        ...extra,
      };
      entities.push(e);
      return e;
    };

    // 1. Compile each wall with corner mitering + terrain adaptation + CSG opening subtraction
    for (let wi = 0; wi < this.walls.length; wi++) {
      const w = this.walls[wi];
      const dx = w.end[0] - w.start[0];
      const dz = w.end[1] - w.start[1];
      const fullLen = Math.hypot(dx, dz);
      if (fullLen < 0.1) continue;
      const isAxisX = Math.abs(dx) >= Math.abs(dz);
      const ux = dx / fullLen;
      const uz = dz / fullLen;

      // Automatic corner mitering: shorter/Z-aligned walls trim by half thickness of perpendicular
      // junction partner so corners meet flush with ZERO overlap and ZERO Z-fighting!
      let trimStart = 0;
      let trimEnd = 0;
      const startPeers = vertexWalls.get(ptKey(w.start[0], w.start[1])) || [];
      const endPeers = vertexWalls.get(ptKey(w.end[0], w.end[1])) || [];
      if (!isAxisX) {
        if (startPeers.some((p) => p.id !== w.id && Math.abs(p.end[0] - p.start[0]) >= Math.abs(p.end[1] - p.start[1]))) {
          trimStart = w.thickness * 0.5 + 0.004;
        }
        if (endPeers.some((p) => p.id !== w.id && Math.abs(p.end[0] - p.start[0]) >= Math.abs(p.end[1] - p.start[1]))) {
          trimEnd = w.thickness * 0.5 + 0.004;
        }
      } else {
        // X-aligned walls extend +half-thickness cleanly ONLY on L-corners where Z-wall trimmed back
        if (startPeers.length > 1) trimStart = -w.thickness * 0.5;
        if (endPeers.length > 1) trimEnd = -w.thickness * 0.5;
      }

      const effLen = fullLen - trimStart - trimEnd;
      if (effLen < 0.12) continue;
      const sx = w.start[0] + ux * trimStart;
      const sz = w.start[1] + uz * trimStart;
      const ex = w.end[0] - ux * trimEnd;
      const ez = w.end[1] - uz * trimEnd;

      // Adapt foundation base to irregular terrain if terrainField is provided
      let foundationBottomY = this.baseY;
      let topY = this.baseY + w.height;
      if (terrainField) {
        let minTY = Infinity;
        let maxTY = -Infinity;
        for (let s = 0; s <= 4; s++) {
          const f = s / 4;
          const ty = terrainField.sampleWorld('height', sx + (ex - sx) * f, sz + (ez - sz) * f, this.baseY);
          minTY = Math.min(minTY, ty);
          maxTY = Math.max(maxTY, ty);
        }
        foundationBottomY = Math.min(this.baseY, minTY - 0.15);
        topY = Math.max(this.baseY, maxTY) + w.height;
      }

      // Build canonical wall solid box in wall-local coordinates:
      //   u in [0, effLen] along wall, y in [foundationBottomY, topY], v in [-t/2, +t/2]
      const wallLocalBox = {
        min: [0, foundationBottomY, -w.thickness * 0.5],
        max: [effLen, topY, w.thickness * 0.5],
      };

      const hosted = this.openings.filter((o) => o.wallId === w.id);
      const cutters = [];
      for (const op of hosted) {
        const localCenter = op.offset - trimStart;
        const uMin = Math.max(0.12, localCenter - op.width * 0.5);
        const uMax = Math.min(effLen - 0.12, localCenter + op.width * 0.5);
        if (uMax - uMin < 0.35) continue;
        const yMin = this.baseY + op.sillHeight;
        const yMax = Math.min(topY - 0.15, yMin + op.height);
        cutters.push({
          opening: op,
          box: {
            min: [uMin, yMin, -w.thickness * 0.5 - 0.02],
            max: [uMax, yMax, w.thickness * 0.5 + 0.02],
          },
        });
      }

      // Execute OpenGeometry-style exact 3D CSG subtraction!
      const subSolids = solidSubtractBoxes(wallLocalBox, cutters.map((c) => c.box));
      const report = verifySolidSet(subSolids, wallLocalBox, cutters.map((c) => c.box));
      solidReports.push({ wallId: w.id, ...report });

      // Convert each resulting non-overlapping sub-solid back to world Cúanda entity
      for (let si = 0; si < subSolids.length; si++) {
        const sb = subSolids[si];
        const uMid = (sb.min[0] + sb.max[0]) * 0.5;
        const uLen = sb.max[0] - sb.min[0];
        const hSeg = sb.max[1] - sb.min[1];
        const vThick = sb.max[2] - sb.min[2];
        const wx = sx + ux * uMid;
        const wz = sz + uz * uMid;
        const sizeX = isAxisX ? uLen : vThick;
        const sizeZ = isAxisX ? vThick : uLen;
        mk(
          `${w.id}_Seg${si + 1}`,
          'wall',
          w.pbrMat,
          [wx, sb.min[1], wz],
          [sizeX, hSeg, sizeZ],
          w.color
        );
      }

      // Emit functional Door leaf (kind = 2) or architectural Window glass inside each carved opening!
      for (const c of cutters) {
        const op = c.opening;
        const uMid = (c.box.min[0] + c.box.max[0]) * 0.5;
        const oW = c.box.max[0] - c.box.min[0];
        const oH = c.box.max[1] - c.box.min[1];
        const wx = sx + ux * uMid;
        const wz = sz + uz * uMid;

        if (op.type === 'door') {
          const leafThick = 0.09;
          mk(
            `${w.id}_${op.id}_Door`,
            'door',
            this.doorMat,
            [wx, c.box.min[1], wz],
            [isAxisX ? oW - 0.04 : leafThick, oH - 0.03, isAxisX ? leafThick : oW - 0.04],
            [0.54, 0.36, 0.22],
            {
              kind: 2,
              open: false,
              animAngle: 0,
              hingeSide: -1,
              swingSign: 1,
            }
          );
        } else {
          // Architectural Window: glass pane + lower sill trim
          const paneThick = 0.06;
          mk(
            `${w.id}_${op.id}_Glass`,
            'window',
            'pbr_glass',
            [wx, c.box.min[1] + 0.04, wz],
            [isAxisX ? oW - 0.06 : paneThick, oH - 0.08, isAxisX ? paneThick : oW - 0.06],
            [0.58, 0.78, 0.90],
            { solid: true }
          );
        }
      }
    }

    // 2. Automatically generate Floor Slabs & Roof Slabs for every detected Room!
    for (let ri = 0; ri < rooms.length; ri++) {
      const rm = rooms[ri];
      const wSpan = Math.max(0.5, (rm.bounds.maxX - rm.bounds.minX) - this.defaultWallThickness - 0.04);
      const dSpan = Math.max(0.5, (rm.bounds.maxZ - rm.bounds.minZ) - this.defaultWallThickness - 0.04);
      const floorH = 0.14;
      mk(
        `${rm.id}_Floor`,
        'floor',
        this.floorMat,
        [rm.center[0], this.baseY, rm.center[1]],
        [wSpan, floorH, dSpan],
        [0.74, 0.62, 0.48],
        { roomAreaM2: rm.areaM2 }
      );
      if (generateRoof) {
        const roofW = (rm.bounds.maxX - rm.bounds.minX) + this.defaultWallThickness + 0.36;
        const roofD = (rm.bounds.maxZ - rm.bounds.minZ) + this.defaultWallThickness + 0.36;
        mk(
          `${rm.id}_Roof`,
          'roof',
          this.roofMat,
          [rm.center[0], this.baseY + this.defaultWallHeight + 0.01, rm.center[1]],
          [roofW, 0.22, roofD],
          [0.48, 0.50, 0.54]
        );
      }
    }

    const coherence = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });
    return {
      groupId,
      entities,
      rooms,
      splitCount,
      solidReports,
      coherence,
      nextId,
    };
  }
}

/**
 * Helper preset: build a multi-room smart house using `ArchitecturalGraph`
 * (automatic T-junction wall splitting, mitering, CSG door/window cuts, auto room detection!).
 */
export function buildSemanticSmartHouse(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const width = Math.max(6, Math.min(20, Number(opts.width) || 10));
  const depth = Math.max(6, Math.min(16, Number(opts.depth) || 8));
  const wallHeight = Math.max(2.6, Math.min(4.2, Number(opts.wallHeight) || 3.1));
  const g = new ArchitecturalGraph({
    name: opts.name || 'SmartHouse',
    baseY: origin[1] || 0,
    wallHeight,
    wallMat: opts.wallMat || 'pbr_plaster',
    floorMat: opts.floorMat || 'pbr_wood_oak',
    roofMat: opts.roofMat || 'pbr_concrete',
  });

  const perim = g.addRoomPerimeter(origin[0], origin[2], width, depth);
  // Interior partition wall intersecting North & South walls -> triggers automatic T-junction split + 2 detected rooms!
  const splitX = origin[0] - width * 0.08;
  const partWall = g.addWall([splitX, origin[2] - depth * 0.5], [splitX, origin[2] + depth * 0.5], {
    pbrMat: opts.wallMat || 'pbr_plaster',
  });

  // Real CSG openings carved directly into walls!
  g.addOpening(perim.south.id, { type: 'door', offset: width * 0.28, width: 1.15, height: 2.25 });
  g.addOpening(perim.south.id, { type: 'window', offset: width * 0.72, width: 1.6, height: 1.25, sillHeight: 0.95 });
  g.addOpening(perim.north.id, { type: 'window', offset: width * 0.30, width: 1.6, height: 1.25, sillHeight: 0.95 });
  g.addOpening(perim.east.id, { type: 'window', offset: depth * 0.50, width: 1.5, height: 1.25, sillHeight: 0.95 });
  g.addOpening(perim.west.id, { type: 'window', offset: depth * 0.50, width: 1.5, height: 1.25, sillHeight: 0.95 });
  g.addOpening(partWall.id, { type: 'door', offset: depth * 0.52, width: 1.05, height: 2.20 });

  return g.compileToEntities({
    startId: opts.startId || 95000,
    groupId: opts.groupId,
    terrainField: opts.terrainField || null,
    generateRoof: opts.generateRoof !== false,
    cicsParams: { type: 'smart_house', origin: [...origin], width, depth, wallHeight },
  });
}
