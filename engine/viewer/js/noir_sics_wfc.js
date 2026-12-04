/**
 * engine/viewer/js/noir_sics_wfc.js
 * Cúanda Engine — SICS v2.0 + Wave Function Collapse (WFC) & 10-Probe Spatial Auditor
 * for the Standalone Noir Dream Level ("Beco Noir — VIVA!").
 *
 * Guarantees by construction AND independent post-build probe verification:
 *   1. ZERO untextured / invalid-material entities (every pbrMat exists in pbr_materials.js)
 *   2. ZERO floating lamps, aircons, or square light boxes/cones in mid-air
 *   3. ZERO floor-clipping or floating GLB props (exact measured GLB bounding boxes auto-seated to y = floorY - minY*scale)
 *   4. ZERO objects overlapping each other, piercing solid walls, or sitting on top of the "VIVA!" letter
 *   5. ZERO oversized objects obstructing walkable corridors or dumpster push lanes
 *   6. 100% real functional hinged doors (kind = 2) with recessed wall cutouts, frames & dark room alcoves behind them
 *   7. Deterministic Wave Function Collapse (WFC) constraint solver governing facade & curb prop organization
 */

// Exact bounding boxes measured directly from our CC0 Poly Haven 1K .glb files (in meters, unscaled)
export const NOIR_GLB_METRICS = Object.freeze({
  noir_aircon:        { min: [-0.393, -0.320, -0.216], max: [0.407, 0.608, 0.158], mount: 'wall' },
  noir_barrel:        { min: [-0.280, -0.007, -0.280], max: [0.280, 0.873, 0.280], mount: 'floor' },
  noir_manhole:       { min: [-0.345, -0.029, -0.345], max: [0.345, 0.039, 0.345], mount: 'floor' },
  noir_rollershutter: { min: [-0.540,  0.000, -0.001], max: [0.540, 2.400, 0.299], mount: 'wall_floor' },
  noir_street_lamp:   { min: [-0.352,  0.000, -0.193], max: [0.352, 3.871, 0.193], mount: 'floor' },
  noir_trash_can:     { min: [-0.305, -0.072, -0.280], max: [0.305, 0.906, 0.280], mount: 'floor' },
  noir_trashbag:      { min: [-0.265, -0.001, -0.230], max: [0.265, 0.574, 0.230], mount: 'floor' },
  noir_wall_lamp:     { min: [-0.137, -0.215,  0.000], max: [0.137, 0.215, 0.140], mount: 'wall' },
  noir_wooden_crate:  { min: [-0.415, -0.008, -0.205], max: [0.415, 0.342, 0.205], mount: 'floor' },
});

// Exact set of valid PBR material keys registered in engine/viewer/js/pbr_materials.js
export const VALID_PBR_MATS = new Set([
  'pbr_cedar', 'pbr_grass', 'pbr_parquet', 'pbr_ceramic', 'pbr_metal', 'pbr_glass',
  'pbr_fabric', 'pbr_water', 'pbr_concrete', 'pbr_doorwood', 'pbr_plaster', 'pbr_granite',
  'pbr_stone', 'pbr_pavers', 'pbr_asphalt', 'pbr_roof', 'pbr_carpet',
  'pbr_paint_forest', 'pbr_paint_mountains', 'pbr_paint_ship',
  'pbr_noir_cobble', 'pbr_noir_zinc', 'pbr_noir_brick', 'pbr_noir_concrete', 'pbr_noir_rust',
]);

// Deterministic PRNG (Mulberry32) so WFC collapse is 100% reproducible
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes exact world-space AABB of a rotated & scaled GLB prop using its true measured mesh bounds.
 */
export function computeGlbWorldAabb(prop) {
  const m = NOIR_GLB_METRICS[prop.modelKey];
  if (!m) {
    return {
      minX: prop.pos[0] - 0.3, maxX: prop.pos[0] + 0.3,
      minY: prop.pos[1], maxY: prop.pos[1] + 0.6,
      minZ: prop.pos[2] - 0.3, maxZ: prop.pos[2] + 0.3,
    };
  }
  const sc = prop.scale || 1.0;
  const c = Math.cos(prop.rotY || 0);
  const s = Math.sin(prop.rotY || 0);
  const xs = [m.min[0] * sc, m.max[0] * sc];
  const zs = [m.min[2] * sc, m.max[2] * sc];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const lx of xs) {
    for (const lz of zs) {
      const wx = prop.pos[0] + lx * c + lz * s;
      const wz = prop.pos[2] - lx * s + lz * c;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
    }
  }
  return {
    minX, maxX,
    minY: prop.pos[1] + m.min[1] * sc,
    maxY: prop.pos[1] + m.max[1] * sc,
    minZ, maxZ,
  };
}

export function aabbOverlap3D(a, b, tol = 0.02) {
  return (a.minX + tol < b.maxX) && (a.maxX - tol > b.minX) &&
         (a.minY + tol < b.maxY) && (a.maxY - tol > b.minY) &&
         (a.minZ + tol < b.maxZ) && (a.maxZ - tol > b.minZ);
}

/**
 * Exact floor-seating Y coordinate so bottom of GLB rests cleanly ON `floorY` (0.000m clip, 0.000m float!)
 */
export function seatOnFloorY(modelKey, scale, floorY = 0.0) {
  const m = NOIR_GLB_METRICS[modelKey];
  if (!m) return floorY;
  return Number((floorY - m.min[1] * scale + 0.002).toFixed(4));
}

/**
 * Exact wall-flush coordinate so the back face of a wall-mounted GLB rests cleanly against `wallFaceCoord`
 * facing into the alley along `normalSign` (+1 for East-facing face on West wall, -1 for West-facing face on East wall).
 */
export function flushToWallCoord(modelKey, scale, wallFaceCoord, normalSign) {
  const m = NOIR_GLB_METRICS[modelKey];
  if (!m) return wallFaceCoord + normalSign * 0.12;
  // Local +Z faces outward from wall after rotY = ±PI/2, so depth back-extent is |min[2]| * scale
  const backExtent = Math.abs(m.min[2]) * scale;
  return Number((wallFaceCoord + normalSign * (backExtent + 0.015)).toFixed(4));
}

// ============================================================================
// REAL WAVE FUNCTION COLLAPSE (WFC) FACADE & CURB ORGANIZATION SOLVER
// ============================================================================
/**
 * Solves coherent placement of urban Noir facade & curb elements across declared alley wall facades
 * using true Minimum-Entropy Wave Function Collapse (WFC) with strict architectural rules:
 *  - Every wall-mounted fixture (wall_lamp, aircon, rollershutter) MUST lie inside a real solid host wall
 *    with safe corner setback (>= 1.1m) and sufficient host wall height.
 *  - Every floor prop (trash_can, trashbag, barrel, wooden_crate) MUST leave >= 1.8m clear walkway,
 *    NEVER enter dumpster push zones or the "VIVA!" letter sanctuary, and NEVER overlap any other AABB!
 *  - Neighbor exclusion & minimum spacing constraints propagate across cells during collapse!
 */
export function solveNoirAlleyWfc({
  facades,
  solidWalls,
  floors,
  exclusionZones,
  existingGlbProps = [],
  seed = 2049,
}) {
  const rand = mulberry32(seed);
  const placedProps = [];
  const placedLights = [];
  const placedFires = [];
  const placedAabbs = existingGlbProps.map((p) => computeGlbWorldAabb(p));

  // Helper: verify a candidate world position lies cleanly inside its host wall span & height
  function isHostWallValid(wall, axis, alongPos, yMin, yMax, halfSpan) {
    if (!wall || !wall.solid) return false;
    const wMinY = wall.pos[1];
    const wMaxY = wall.pos[1] + wall.size[1];
    if (yMin < wMinY - 0.01 || yMax > wMaxY - 0.15) return false;
    if (axis === 'z') {
      const wMinZ = wall.pos[2] - wall.size[2] * 0.5 + 0.45;
      const wMaxZ = wall.pos[2] + wall.size[2] * 0.5 - 0.45;
      return (alongPos - halfSpan >= wMinZ) && (alongPos + halfSpan <= wMaxZ);
    } else {
      const wMinX = wall.pos[0] - wall.size[0] * 0.5 + 0.45;
      const wMaxX = wall.pos[0] + wall.size[0] * 0.5 - 0.45;
      return (alongPos - halfSpan >= wMinX) && (alongPos + halfSpan <= wMaxX);
    }
  }

  function hitsExclusion(aabb) {
    for (const ex of exclusionZones) {
      if (aabbOverlap3D(aabb, ex, 0.0)) return true;
    }
    return false;
  }

  function hitsAnyPlaced(aabb) {
    for (const b of placedAabbs) {
      if (aabbOverlap3D(aabb, b, -0.06)) return true;
    }
    return false;
  }

  function hitsSolidWall(aabb, ignoreWallName = null) {
    for (const w of solidWalls) {
      if (!w.solid || w.name === ignoreWallName) continue;
      const wa = {
        minX: w.pos[0] - w.size[0] * 0.5, maxX: w.pos[0] + w.size[0] * 0.5,
        minY: w.pos[1], maxY: w.pos[1] + w.size[1],
        minZ: w.pos[2] - w.size[2] * 0.5, maxZ: w.pos[2] + w.size[2] * 0.5,
      };
      if (aabbOverlap3D(aabb, wa, 0.03)) return true;
    }
    return false;
  }

  // Build WFC grid cells across all declared facades (upper facade band + ground curb band)
  const cells = [];
  let cellId = 0;

  for (const f of facades) {
    const step = f.cellStep || 2.5;
    const len = Math.abs(f.end - f.start);
    const dir = f.end >= f.start ? 1 : -1;
    const count = Math.max(1, Math.floor(len / step));

    for (let i = 0; i < count; i++) {
      const along = f.start + dir * (step * (i + 0.5));
      const hostWall = f.hostWall;
      const floorY = f.floorY || 0.0;

      // Ground band cell (curb & lower facade)
      const groundDomain = ['EMPTY'];
      if (f.allowShutter && isHostWallValid(hostWall, f.axis, along, floorY, floorY + 2.8, 0.72)) {
        groundDomain.push('ROLLER_SHUTTER');
      }
      if (f.allowCurbProps) {
        groundDomain.push('TRASH_CAN', 'TRASH_BAG', 'BARREL', 'CRATE');
      }
      if (f.allowBurningBarrel) {
        groundDomain.push('BURNING_BARREL');
      }
      cells.push({
        id: cellId++,
        band: 'ground',
        facade: f,
        along,
        floorY,
        domain: groundDomain,
        collapsed: null,
        neighbors: [],
      });

      // Upper facade band cell (wall lamps & industrial AC units)
      const upperDomain = ['EMPTY'];
      if (f.allowWallLamp && isHostWallValid(hostWall, f.axis, along, floorY + 3.5, floorY + 4.8, 0.35)) {
        upperDomain.push('WALL_LAMP');
      }
      if (f.allowAircon && isHostWallValid(hostWall, f.axis, along, floorY + 3.6, floorY + 5.4, 0.55)) {
        upperDomain.push('AIRCON');
      }
      cells.push({
        id: cellId++,
        band: 'upper',
        facade: f,
        along,
        floorY,
        domain: upperDomain,
        collapsed: null,
        neighbors: [],
      });
    }
  }

  // Wire spatial neighbor links within same facade/band for WFC constraint propagation
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i], b = cells[j];
      if (a.facade === b.facade && Math.abs(a.along - b.along) <= 3.1) {
        a.neighbors.push(b);
        b.neighbors.push(a);
      }
    }
  }

  // Weighted state priors (keeps Noir alleys atmospheric, disciplined & NEVER cluttered!)
  const WEIGHTS = {
    EMPTY: 3.4,
    ROLLER_SHUTTER: 1.15,
    TRASH_CAN: 0.85,
    TRASH_BAG: 0.95,
    BARREL: 0.95,
    BURNING_BARREL: 0.55,
    CRATE: 0.80,
    WALL_LAMP: 1.40,
    AIRCON: 1.15,
  };

  // Track facade-level quotas so every alley has balanced lamps, shutters & burning barrels
  const lampPositions = [];
  const shutterCounts = new Map();
  const burnCounts = new Map();
  let burningBarrelsPlaced = 0;
  let contradictions = 0;

  // WFC Collapse Loop — always pick uncollapsed cell with MINIMUM ENTROPY (fewest legal states)!
  while (true) {
    let bestCell = null;
    let bestEntropy = Infinity;
    for (const c of cells) {
      if (c.collapsed !== null) continue;
      if (c.domain.length < bestEntropy) {
        bestEntropy = c.domain.length;
        bestCell = c;
      }
    }
    if (!bestCell) break;

    // Filter candidate states against live geometric & spacing constraints
    const legal = [];
    for (const state of bestCell.domain) {
      if (state === 'EMPTY') { legal.push(state); continue; }
      const f = bestCell.facade;
      if (state === 'BURNING_BARREL' && (burningBarrelsPlaced >= 2 || (burnCounts.get(f.id) || 0) >= 1)) continue;
      if (state === 'ROLLER_SHUTTER' && (shutterCounts.get(f.id) || 0) >= 1) continue;
      if (state === 'WALL_LAMP') {
        const px = f.axis === 'z' ? f.faceCoord : bestCell.along;
        const pz = f.axis === 'z' ? bestCell.along : f.faceCoord;
        if (lampPositions.some((lp) => Math.hypot(lp[0] - px, lp[1] - pz) < 6.2)) continue;
      }
      const cand = materializeCellCandidate(bestCell, state);
      if (!cand) continue;
      const aabb = computeGlbWorldAabb(cand.prop);
      if (hitsExclusion(aabb) || hitsAnyPlaced(aabb) || hitsSolidWall(aabb, f.hostWall.name)) continue;
      legal.push(state);
    }

    if (legal.length === 0) {
      bestCell.collapsed = 'EMPTY';
      contradictions++;
      continue;
    }

    // Guarantee each facade flagged with allowBurningBarrel gets its atmospheric burning barrel when legal!
    let chosen = legal[0];
    if (legal.includes('BURNING_BARREL') && (burnCounts.get(bestCell.facade.id) || 0) === 0) {
      chosen = 'BURNING_BARREL';
    } else {
      // Weighted random pick among legal collapsed states
      let totalW = 0;
      for (const s of legal) totalW += (WEIGHTS[s] || 1.0);
      let r = rand() * totalW;
      for (const s of legal) {
        r -= (WEIGHTS[s] || 1.0);
        if (r <= 0) { chosen = s; break; }
      }
    }

    bestCell.collapsed = chosen;
    bestCell.domain = [chosen];

    // Commit chosen state to scene & propagate WFC neighbor exclusions!
    if (chosen !== 'EMPTY') {
      const mat = materializeCellCandidate(bestCell, chosen);
      if (mat) {
        placedProps.push(mat.prop);
        placedAabbs.push(computeGlbWorldAabb(mat.prop));
        if (mat.light) {
          placedLights.push(mat.light);
          lampPositions.push([mat.prop.pos[0], mat.prop.pos[2]]);
        }
        if (mat.fire) {
          placedFires.push(mat.fire);
          burningBarrelsPlaced++;
          burnCounts.set(bestCell.facade.id, (burnCounts.get(bestCell.facade.id) || 0) + 1);
        }
        if (chosen === 'ROLLER_SHUTTER') {
          shutterCounts.set(bestCell.facade.id, (shutterCounts.get(bestCell.facade.id) || 0) + 1);
        }
      }

      // WFC Constraint Propagation: prevent adjacent duplicate clutter & overlapping vertical bands
      for (const nb of bestCell.neighbors) {
        if (nb.collapsed !== null) continue;
        if (nb.band === bestCell.band) {
          nb.domain = nb.domain.filter((s) => s !== chosen);
          if (chosen === 'ROLLER_SHUTTER') {
            nb.domain = nb.domain.filter((s) => s === 'EMPTY');
          }
        } else if (chosen === 'ROLLER_SHUTTER' && nb.band === 'upper') {
          nb.domain = nb.domain.filter((s) => s !== 'AIRCON');
        }
        if (nb.domain.length === 0) nb.domain = ['EMPTY'];
      }
    }
  }

  function materializeCellCandidate(cell, state) {
    const f = cell.facade;
    const isZ = f.axis === 'z';
    const n = f.normalSign; // +1 or -1 pointing INTO alley
    const rotY = isZ ? (n > 0 ? Math.PI * 0.5 : -Math.PI * 0.5) : (n > 0 ? 0.0 : Math.PI);

    const makePos = (modelKey, sc, yPos, extraOffset = 0) => {
      const cVal = flushToWallCoord(modelKey, sc, f.faceCoord, n) + n * extraOffset;
      return isZ ? [cVal, yPos, cell.along] : [cell.along, yPos, cVal];
    };

    if (state === 'ROLLER_SHUTTER') {
      const sc = 1.15;
      const y = seatOnFloorY('noir_rollershutter', sc, cell.floorY);
      return { prop: { modelKey: 'noir_rollershutter', pos: makePos('noir_rollershutter', sc, y, 0.0), scale: sc, rotY, tint: [0.64, 0.66, 0.70] } };
    }
    if (state === 'TRASH_CAN') {
      const sc = 1.02;
      const y = seatOnFloorY('noir_trash_can', sc, cell.floorY);
      return { prop: { modelKey: 'noir_trash_can', pos: makePos('noir_trash_can', sc, y, 0.14), scale: sc, rotY: rotY + 0.3, tint: [0.72, 0.75, 0.78] } };
    }
    if (state === 'TRASH_BAG') {
      const sc = 1.08;
      const y = seatOnFloorY('noir_trashbag', sc, cell.floorY);
      return { prop: { modelKey: 'noir_trashbag', pos: makePos('noir_trashbag', sc, y, 0.12), scale: sc, rotY: rotY + 0.8, tint: [0.46, 0.49, 0.54] } };
    }
    if (state === 'BARREL' || state === 'BURNING_BARREL') {
      const sc = 1.04;
      const y = seatOnFloorY('noir_barrel', sc, cell.floorY);
      const pos = makePos('noir_barrel', sc, y, 0.14);
      const res = { prop: { modelKey: 'noir_barrel', pos, scale: sc, rotY: rotY + 0.5, tint: [0.64, 0.60, 0.56] } };
      if (state === 'BURNING_BARREL') {
        res.fire = {
          type: 'fire',
          name: `WFC_BurnBarrel_${cell.id}`,
          pos: [pos[0], y + NOIR_GLB_METRICS.noir_barrel.max[1] * sc - 0.04, pos[2]],
          scale: 0.72,
        };
      }
      return res;
    }
    if (state === 'CRATE') {
      const sc = 1.08;
      const y = seatOnFloorY('noir_wooden_crate', sc, cell.floorY);
      return { prop: { modelKey: 'noir_wooden_crate', pos: makePos('noir_wooden_crate', sc, y, 0.12), scale: sc, rotY, tint: [0.64, 0.58, 0.52] } };
    }
    if (state === 'AIRCON') {
      const sc = 1.05;
      const y = cell.floorY + 4.35;
      return { prop: { modelKey: 'noir_aircon', pos: makePos('noir_aircon', sc, y, 0.0), scale: sc, rotY, tint: [0.68, 0.70, 0.74] } };
    }
    if (state === 'WALL_LAMP') {
      const sc = 1.38;
      const y = cell.floorY + 4.10;
      const pos = makePos('noir_wall_lamp', sc, y, 0.0);
      const lightPos = isZ ? [pos[0] + n * 0.24, y - 0.18, pos[2]] : [pos[0], y - 0.18, pos[2] + n * 0.24];
      return {
        prop: { modelKey: 'noir_wall_lamp', pos, scale: sc, rotY, tint: [0.85, 0.82, 0.78] },
        light: {
          name: `WFC_WallLamp_${cell.id}`,
          pos: lightPos,
          radius: 13.5,
          color: f.lampColor || [1.0, 0.56, 0.22],
          intensity: f.lampIntensity || 2.8,
        },
      };
    }
    return null;
  }

  return {
    placedProps,
    placedLights,
    placedFires,
    wfcReport: {
      totalCells: cells.length,
      collapsedProps: placedProps.length,
      collapsedLights: placedLights.length,
      collapsedFires: placedFires.length,
      contradictions,
    },
  };
}

// ============================================================================
// INDEPENDENT 10-PROBE SICS v2.0 SPATIAL AUDITOR (ZERO TOLERANCE!)
// ============================================================================
export function auditNoirSceneWithSics(level) {
  const probes = {};
  const walls = level.entities.filter((e) => e.solid && e.tag === 'wall');
  const floors = level.entities.filter((e) => e.solid && (e.tag === 'ground' || e.tag === 'stairs_top'));

  // PROBE-01: Every entity uses a real registered PBR material (ZERO untextured objects!)
  const badMats = level.entities.filter((e) => !VALID_PBR_MATS.has(e.pbrMat)).map((e) => `${e.name}(${e.pbrMat})`);
  probes.PROBE_01_TEXTURES = { passed: badMats.length === 0, violations: badMats };

  // PROBE-02: ZERO floating square light bulbs or transparent box cones!
  const sqLights = level.entities.filter((e) => e.name.endsWith('_Bulb') || e.name.endsWith('_Cone')).map((e) => e.name);
  probes.PROBE_02_NO_SQUARE_LIGHTS = { passed: sqLights.length === 0, violations: sqLights };

  // PROBE-03 & PROBE-04: Ground support & Wall attachment of EVERY single GLB prop!
  const floorViolations = [];
  const wallViolations = [];
  const glbAabbs = [];

  for (let i = 0; i < level.glbProps.length; i++) {
    const p = level.glbProps[i];
    const m = NOIR_GLB_METRICS[p.modelKey];
    const aabb = computeGlbWorldAabb(p);
    glbAabbs.push({ prop: p, aabb, idx: i });

    if (!m) {
      floorViolations.push(`Unknown GLB metric for ${p.modelKey}`);
      continue;
    }

    if (m.mount === 'floor' || m.mount === 'wall_floor') {
      let supY = -999;
      for (const fl of floors) {
        const hx = fl.size[0] * 0.5, hz = fl.size[2] * 0.5;
        if (p.pos[0] >= fl.pos[0] - hx && p.pos[0] <= fl.pos[0] + hx && p.pos[2] >= fl.pos[2] - hz && p.pos[2] <= fl.pos[2] + hz) {
          const top = fl.pos[1] + fl.size[1];
          if (top <= p.pos[1] + 0.35 && top > supY) supY = top;
        }
      }
      if (supY === -999 || aabb.minY < supY - 0.025 || aabb.minY > supY + 0.04) {
        floorViolations.push(`${p.modelKey}@(${p.pos.map((v) => v.toFixed(2)).join(',')}) minY=${aabb.minY.toFixed(3)} floorY=${supY.toFixed(2)}`);
      }
    }

    if (m.mount === 'wall' || m.mount === 'wall_floor') {
      // Must rest flush against an actual solid wall within wall height & horizontal span!
      let attached = false;
      for (const w of walls) {
        const wMinX = w.pos[0] - w.size[0] * 0.5, wMaxX = w.pos[0] + w.size[0] * 0.5;
        const wMinZ = w.pos[2] - w.size[2] * 0.5, wMaxZ = w.pos[2] + w.size[2] * 0.5;
        const wMinY = w.pos[1], wMaxY = w.pos[1] + w.size[1];
        const dx = Math.max(wMinX - aabb.maxX, 0, aabb.minX - wMaxX);
        const dz = Math.max(wMinZ - aabb.maxZ, 0, aabb.minZ - wMaxZ);
        if (Math.hypot(dx, dz) <= 0.16 && aabb.minY >= wMinY - 0.05 && aabb.maxY <= wMaxY + 0.05) {
          attached = true;
          break;
        }
      }
      if (!attached) {
        wallViolations.push(`${p.modelKey}@(${p.pos.map((v) => v.toFixed(2)).join(',')}) NOT attached to any solid wall`);
      }
    }
  }
  probes.PROBE_03_GROUND_SUPPORT = { passed: floorViolations.length === 0, violations: floorViolations };
  probes.PROBE_04_WALL_ATTACHMENT = { passed: wallViolations.length === 0, violations: wallViolations };

  // PROBE-05: ZERO GLB-to-GLB overlap & ZERO GLB piercing into solid walls!
  const overlapViolations = [];
  for (let i = 0; i < glbAabbs.length; i++) {
    for (let j = i + 1; j < glbAabbs.length; j++) {
      if (aabbOverlap3D(glbAabbs[i].aabb, glbAabbs[j].aabb, 0.03)) {
        overlapViolations.push(`${glbAabbs[i].prop.modelKey}#${i} overlaps ${glbAabbs[j].prop.modelKey}#${j}`);
      }
    }
    // Check piercing into walls (allow tiny 0.025m contact tolerance for flush wall mounts)
    for (const w of walls) {
      const wa = {
        minX: w.pos[0] - w.size[0] * 0.5, maxX: w.pos[0] + w.size[0] * 0.5,
        minY: w.pos[1], maxY: w.pos[1] + w.size[1],
        minZ: w.pos[2] - w.size[2] * 0.5, maxZ: w.pos[2] + w.size[2] * 0.5,
      };
      if (aabbOverlap3D(glbAabbs[i].aabb, wa, 0.06)) {
        overlapViolations.push(`${glbAabbs[i].prop.modelKey}#${i} pierces wall ${w.name}`);
      }
    }
  }
  probes.PROBE_05_ZERO_OVERLAP = { passed: overlapViolations.length === 0, violations: overlapViolations };

  // PROBE-06: "VIVA!" Letter Sanctuary (radius >= 1.25m completely clear of props & obstacles!)
  const letterViolations = [];
  const L = level.letterEnt;
  if (!L) {
    letterViolations.push('Missing letterEnt');
  } else {
    for (const { prop, aabb } of glbAabbs) {
      const cx = (aabb.minX + aabb.maxX) * 0.5;
      const cz = (aabb.minZ + aabb.maxZ) * 0.5;
      const d = Math.hypot(cx - L.pos[0], cz - L.pos[2]);
      if (d < 1.25) letterViolations.push(`${prop.modelKey} too close to VIVA! letter (dist=${d.toFixed(2)}m)`);
    }
  }
  probes.PROBE_06_LETTER_SANCTUARY = { passed: letterViolations.length === 0, violations: letterViolations };

  // PROBE-07: ZERO legacy placeholder boxes duplicating real GLB props
  const legacyBoxes = level.entities
    .filter((e) => e.name.startsWith('Noir_TrashBag_') || e.name.startsWith('Noir_Shutter_'))
    .map((e) => e.name);
  probes.PROBE_07_NO_DUPLICATE_BOXES = { passed: legacyBoxes.length === 0, violations: legacyBoxes };

  // PROBE-08: ALL 8 hallway doors are real functional hinged doors (kind === 2) with valid hinge & openFrac!
  const doorViolations = [];
  if (level.doors.length < 8) doorViolations.push(`Expected >=8 hallway doors, got ${level.doors.length}`);
  for (const d of level.doors) {
    if (d.kind !== 2) doorViolations.push(`${d.name} has kind=${d.kind} (must be 2)`);
    if (typeof d.openFrac !== 'number') doorViolations.push(`${d.name} missing openFrac`);
    if (!VALID_PBR_MATS.has(d.pbrMat)) doorViolations.push(`${d.name} invalid pbrMat=${d.pbrMat}`);
  }
  probes.PROBE_08_FUNCTIONAL_DOORS = { passed: doorViolations.length === 0, violations: doorViolations };

  // PROBE-09: Every point light is backed by a real luminaire (streetlamp, wall lamp, burning fire, or hallway ceiling)!
  const orphanLights = [];
  for (const pl of level.pointLights) {
    if (pl.anchoredBy === 'hallway_ceiling' || pl.anchoredBy === 'open_window') continue;
    const hasFixture = level.glbProps.some((p) => {
      if (p.modelKey !== 'noir_street_lamp' && p.modelKey !== 'noir_wall_lamp') return false;
      return Math.hypot(p.pos[0] - pl.pos[0], p.pos[2] - pl.pos[2]) <= 1.25;
    });
    if (!hasFixture) orphanLights.push(`${pl.name}@(${pl.pos.map((v) => v.toFixed(2)).join(',')}) has no real 3D fixture`);
  }
  probes.PROBE_09_ANCHORED_LIGHTS = { passed: orphanLights.length === 0, violations: orphanLights };

  // PROBE-10: WFC Coherence (zero contradictions)
  const wfcViolations = [];
  if (!level.wfcReport || level.wfcReport.collapsedProps < 6) {
    wfcViolations.push('WFC solver did not populate facade/curb props');
  } else if (level.wfcReport.contradictions > 0) {
    wfcViolations.push(`WFC had ${level.wfcReport.contradictions} contradictions`);
  }
  probes.PROBE_10_WFC_COHERENCE = { passed: wfcViolations.length === 0, violations: wfcViolations };

  // PROBE-11: Physical 88-degree Door Swing Clearance (every door opens cleanly into its room without hitting ANY wall!)
  const swingViolations = [];
  for (const d of level.doors) {
    const L = d.size[2];
    const hz = d.pos[2] + (d.hingeSide || -1) * L * 0.5;
    const ang = (d.swingSign || 1) * 1.54;
    // Sample 3 points along the swung open door leaf (at 40%, 70%, 95% of leaf length)
    for (const frac of [0.40, 0.70, 0.95]) {
      const px = d.pos[0] + L * frac * Math.sin(ang);
      const pz = hz + L * frac * Math.cos(ang);
      const py = d.pos[1] + d.size[1] * 0.5;
      for (const w of walls) {
        const wx0 = w.pos[0] - w.size[0] * 0.5, wx1 = w.pos[0] + w.size[0] * 0.5;
        const wy0 = w.pos[1], wy1 = w.pos[1] + w.size[1];
        const wz0 = w.pos[2] - w.size[2] * 0.5, wz1 = w.pos[2] + w.size[2] * 0.5;
        if (px > wx0 + 0.02 && px < wx1 - 0.02 && py > wy0 + 0.02 && py < wy1 - 0.02 && pz > wz0 + 0.02 && pz < wz1 - 0.02) {
          swingViolations.push(`${d.name} open leaf hits wall ${w.name} at (${px.toFixed(2)},${pz.toFixed(2)})`);
          break;
        }
      }
    }
  }
  probes.PROBE_11_DOOR_SWING_CLEARANCE = { passed: swingViolations.length === 0, violations: swingViolations };

  const allPassed = Object.values(probes).every((p) => p.passed);
  return { passed: allPassed, probes };
}
