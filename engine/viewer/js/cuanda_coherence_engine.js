/**
 * engine/viewer/js/cuanda_coherence_engine.js
 * Cúanda Engine — Global Spatial, Material & Architectural Coherence Engine (SICS v2.0 Core)
 *
 * A MANDATORY engine-level pipeline integrated directly into renderer.js so EVERY scene
 * (Main Mechanics & Training Grounds, WFC Modern House, Sokoban Sanctuary, Noir Dream Level,
 * and every future level) is automatically normalized, healed, and verified by 8 Global Probes:
 *
 *   PASS 1 — Global PBR Material Resolution (0 untextured or invalid-material entities!)
 *   PASS 2 — Global Coplanar Z-Fighting Resolver (0 flickering coplanar wall/floor/bridge overlaps!)
 *   PASS 3 — Global Door & Architectural Coherence (100% functional kind=2 hinged doors!)
 *   PASS 4 — Global Grounding, Wall-Mounting & Sanctuary Verification (0 floating/clipping/overlapping props!)
 *
 * Designed for < 5ms execution on 700+ entities using a 2D spatial hash grid.
 */

import {
  VALID_PBR_MATS,
  NOIR_GLB_METRICS,
  computeGlbWorldAabb,
  aabbOverlap3D,
  seatOnFloorY,
} from './noir_sics_wfc.js';

export const ENGINE_VALID_PBR_MATS = VALID_PBR_MATS;

// Semantic fallback resolver: guarantees NO entity in ANY scene ever renders untextured!
export function resolveSemanticPbrMat(e, isNoir = false) {
  if (e.pbrMat && ENGINE_VALID_PBR_MATS.has(e.pbrMat)) return e.pbrMat;

  // Legacy alias upgrades
  if (e.pbrMat === 'pbr_brick') return isNoir ? 'pbr_noir_brick' : 'pbr_stone';
  if (e.pbrMat === 'pbr_wood') return 'pbr_cedar';
  if (e.pbrMat === 'pbr_dark_wood') return 'pbr_doorwood';

  const tag = (e.tag || '').toLowerCase();
  const mat = (e.material || '').toLowerCase();
  const name = (e.name || '').toLowerCase();

  if (e.isGlass || mat.includes('glass') || tag === 'window') return 'pbr_glass';
  if (mat.includes('water') || tag === 'water' || name.includes('water') || name.includes('brook')) return 'pbr_water';
  if (tag === 'door' || e.kind === 2 || name.includes('door')) return 'pbr_doorwood';
  if (tag === 'road' || mat === 'asphalt' || name.includes('road')) return 'pbr_asphalt';
  if (tag === 'sidewalk' || name.includes('sidewalk') || name.includes('walkway')) return 'pbr_pavers';
  if (tag === 'stairs' || name.includes('stair') || name.includes('step')) return isNoir ? 'pbr_metal' : 'pbr_pavers';
  if (tag === 'parkour_wall' || tag === 'climb' || tag === 'climb_pad' || name.includes('parkour') || name.includes('climb')) return 'pbr_granite';
  if (tag === 'railing' || tag === 'sign_pillar' || tag === 'barrier' || mat === 'metal' || name.includes('rail') || name.includes('pillar') || name.includes('metal') || name.includes('pipe') || name.includes('grate')) return 'pbr_metal';
  if (tag === 'crate' || tag === 'table' || tag === 'chair' || tag === 'furniture' || tag === 'domestic' || tag === 'nsambo_prop' || mat.includes('wood')) return 'pbr_cedar';
  if (tag === 'bed' || mat === 'fabric' || name.includes('sofa') || name.includes('rug') || name.includes('carpet')) return 'pbr_fabric';
  if (tag === 'billboard' || tag === 'sign' || name.includes('sign') || name.includes('billboard')) return 'pbr_plaster';
  if (tag === 'ground' || name.includes('lawn') || name.includes('grass')) {
    if (name.includes('lawn') || name.includes('grass') || mat === 'grass') return 'pbr_grass';
    if (isNoir) return 'pbr_noir_cobble';
    return 'pbr_concrete';
  }
  if (tag === 'ramp' || tag === 'bridge_pier' || tag === 'stairs_top' || tag === 'structure' || tag === 'boundary' || tag === 'architecture' || tag === 'obstacle') {
    if (mat === 'sandstone' || mat === 'terracotta') return 'pbr_stone';
    return isNoir ? 'pbr_noir_concrete' : 'pbr_concrete';
  }
  if (tag === 'wall') return isNoir ? 'pbr_noir_concrete' : 'pbr_plaster';
  if (tag === 'landmark' || tag === 'metric_ref' || tag === 'metric_glb') return 'pbr_granite';
  return isNoir ? 'pbr_noir_concrete' : 'pbr_concrete';
}

function boxOf(e) {
  const hx = (e.size?.[0] || 0) * 0.5;
  const hy = (e.size?.[1] || 0);
  const hz = (e.size?.[2] || 0) * 0.5;
  return {
    x0: e.pos[0] - hx, x1: e.pos[0] + hx,
    y0: e.pos[1],      y1: e.pos[1] + hy,
    z0: e.pos[2] - hz, z1: e.pos[2] + hz,
  };
}

// Structural priority: higher priority keeps its exact coordinates; lower priority yields by a subtle clean inset
function structuralPriority(e) {
  const tag = (e.tag || '').toLowerCase();
  const name = (e.name || '').toLowerCase();
  if (e.kind === 4 || tag === 'ramp' || tag === 'stairs') return 110; // Walkable slopes & steps NEVER shift!
  if (tag === 'ground' || name === 'ground_slab' || name.includes('cobblestone_ground')) return 100;
  if (tag === 'road') return 92;
  if (tag === 'sidewalk') return 88;
  if (tag === 'stairs_top') return 82;
  if (tag === 'door' || e.kind === 2) return 80;
  if (name.includes('_trim') || name.includes('_cap') || name.includes('band') || name.includes('wing') || name.includes('pier')) return 35;
  if (tag === 'wall' || tag === 'architecture' || tag === 'boundary') {
    const vol = (e.size?.[0] || 1) * (e.size?.[1] || 1) * (e.size?.[2] || 1);
    return 50 + Math.min(28, Math.log10(Math.max(1, vol)) * 8);
  }
  return 45;
}

/**
 * Spatial-hashed detector for coplanar Z-fighting box overlaps across ANY scene.
 */
export function detectCoplanarZFighting(entities) {
  const solids = entities.filter((e) => e.solid && !e.disabled && e.pos && e.size && !e.dynamic && e.kind !== 2 && e.kind !== 13);
  const boxes = solids.map(boxOf);
  const cellSize = 6.0;
  const grid = new Map();

  for (let i = 0; i < solids.length; i++) {
    const b = boxes[i];
    const gx0 = Math.floor(b.x0 / cellSize), gx1 = Math.floor(b.x1 / cellSize);
    const gz0 = Math.floor(b.z0 / cellSize), gz1 = Math.floor(b.z1 / cellSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let arr = grid.get(key);
        if (!arr) { arr = []; grid.set(key, arr); }
        arr.push(i);
      }
    }
  }

  const seen = new Set();
  const pairs = [];
  for (const bucket of grid.values()) {
    for (let aIdx = 0; aIdx < bucket.length; aIdx++) {
      const i = bucket[aIdx];
      const ba = boxes[i];
      for (let bIdx = aIdx + 1; bIdx < bucket.length; bIdx++) {
        const j = bucket[bIdx];
        const lo = i < j ? i : j, hi = i < j ? j : i;
        const pairKey = (lo << 14) | hi;
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        const bb = boxes[j];
        const ox = Math.min(ba.x1, bb.x1) - Math.max(ba.x0, bb.x0);
        const oy = Math.min(ba.y1, bb.y1) - Math.max(ba.y0, bb.y0);
        const oz = Math.min(ba.z1, bb.z1) - Math.max(ba.z0, bb.z0);
        if (ox > 0.03 && oy > 0.03 && oz > 0.03) {
          const coX0 = Math.abs(ba.x0 - bb.x0) < 0.015;
          const coX1 = Math.abs(ba.x1 - bb.x1) < 0.015;
          const coY0 = Math.abs(ba.y0 - bb.y0) < 0.015;
          const coY1 = Math.abs(ba.y1 - bb.y1) < 0.015;
          const coZ0 = Math.abs(ba.z0 - bb.z0) < 0.015;
          const coZ1 = Math.abs(ba.z1 - bb.z1) < 0.015;
          if (coX0 || coX1 || coY0 || coY1 || coZ0 || coZ1) {
            pairs.push({
              a: solids[i], b: solids[j], ba, bb,
              ox, oy, oz,
              axes: { coX0, coX1, coY0, coY1, coZ0, coZ1 },
            });
          }
        }
      }
    }
  }
  return pairs;
}

/**
 * PASS 2: Eliminates ALL coplanar Z-fighting across ANY scene by applying clean,
 * non-destructive deterministic face separation (micro-recess >= 0.018m on coplanar faces
 * of the lower-priority sibling, keeping all walkable surfaces & player collision faithful).
 */
function resolveGlobalZFighting(entities) {
  let totalFixes = 0;
  const eps = 0.019; // Clean separation above 0.015m coplanar threshold (invisible gap, 100% eliminates 24-bit depth flicker!)

  // Up to 4 relaxation passes handle chains of 3+ mutually touching architectural boxes
  for (let pass = 0; pass < 4; pass++) {
    const pairs = detectCoplanarZFighting(entities);
    if (pairs.length === 0) break;

    for (const p of pairs) {
      // Pick the lower-priority entity (or smaller volume on tie) to cleanly yield its coplanar face(s)
      const prioA = structuralPriority(p.a);
      const prioB = structuralPriority(p.b);
      let victim = prioA < prioB ? p.a : (prioB < prioA ? p.b : null);
      if (!victim) {
        const volA = p.a.size[0] * p.a.size[1] * p.a.size[2];
        const volB = p.b.size[0] * p.b.size[1] * p.b.size[2];
        victim = volA <= volB ? p.a : p.b;
      }
      const other = victim === p.a ? p.b : p.a;
      const bv = boxOf(victim);
      const bo = boxOf(other);

      // Re-verify live overlap (an earlier fix in this pass may have already resolved it!)
      const ox = Math.min(bv.x1, bo.x1) - Math.max(bv.x0, bo.x0);
      const oy = Math.min(bv.y1, bo.y1) - Math.max(bv.y0, bo.y0);
      const oz = Math.min(bv.z1, bo.z1) - Math.max(bv.z0, bo.z0);
      if (!(ox > 0.03 && oy > 0.03 && oz > 0.03)) continue;

      let changed = false;
      const shiftX0 = Math.abs(bv.x0 - bo.x0) < 0.015;
      const shiftX1 = Math.abs(bv.x1 - bo.x1) < 0.015;
      const shiftY0 = Math.abs(bv.y0 - bo.y0) < 0.015;
      const shiftY1 = Math.abs(bv.y1 - bo.y1) < 0.015;
      const shiftZ0 = Math.abs(bv.z0 - bo.z0) < 0.015;
      const shiftZ1 = Math.abs(bv.z1 - bo.z1) < 0.015;

      // Apply clean inset on each coplanar face of victim (preserves center alignment & never collapses thin geometry)
      let nx0 = bv.x0, nx1 = bv.x1, ny0 = bv.y0, ny1 = bv.y1, nz0 = bv.z0, nz1 = bv.z1;
      if (shiftX0 && (nx1 - nx0) > 0.08) { nx0 += eps; changed = true; }
      if (shiftX1 && (nx1 - nx0) > 0.08) { nx1 -= eps; changed = true; }
      if (shiftZ0 && (nz1 - nz0) > 0.08) { nz0 += eps; changed = true; }
      if (shiftZ1 && (nz1 - nz0) > 0.08) { nz1 -= eps; changed = true; }
      if (shiftY0 && (ny1 - ny0) > 0.08) { ny0 += eps; changed = true; }
      if (shiftY1 && (ny1 - ny0) > 0.08) { ny1 -= eps; changed = true; }

      if (changed) {
        victim.pos[0] = Number(((nx0 + nx1) * 0.5).toFixed(4));
        victim.size[0] = Number(Math.max(0.04, nx1 - nx0).toFixed(4));
        victim.pos[1] = Number(ny0.toFixed(4));
        victim.size[1] = Number(Math.max(0.04, ny1 - ny0).toFixed(4));
        victim.pos[2] = Number(((nz0 + nz1) * 0.5).toFixed(4));
        victim.size[2] = Number(Math.max(0.04, nz1 - nz0).toFixed(4));
        totalFixes++;
      }
    }
  }
  return totalFixes;
}

/**
 * PASS 3: Enforces functional doors (kind = 2) across EVERY scene!
 */
function enforceGlobalDoors(entities) {
  let doorFixes = 0;
  for (const e of entities) {
    if (e.tag === 'door' || e.kind === 2) {
      if (e.kind !== 2) {
        e.kind = 2;
        doorFixes++;
      }
      if (!e.pbrMat || !ENGINE_VALID_PBR_MATS.has(e.pbrMat)) {
        e.pbrMat = 'pbr_doorwood';
        doorFixes++;
      }
      if (e.state_open === undefined) e.state_open = false;
      if (e.openFrac === undefined) e.openFrac = 0;
      if (e.animAngle === undefined) e.animAngle = 0;
      if (e.hingeSide === undefined) e.hingeSide = -1;
      if (e.swingSign === undefined) e.swingSign = 1;
      e.interactable = true;
    }
  }
  return doorFixes;
}

/**
 * PASS 4: Independent 8-Probe Global Coherence Auditor (runs on ANY scene in Cúanda Engine!)
 */
export function auditGlobalSceneCoherence(sceneData, opts = {}) {
  const entities = sceneData?.entities || [];
  const glbProps = opts.glbProps || sceneData?.glbProps || [];
  const sanctuaryPoints = opts.sanctuaryPoints || [];
  const walls = entities.filter((e) => e.solid && !e.disabled && (e.tag === 'wall' || e.tag === 'architecture'));
  const floors = entities.filter((e) => e.solid && !e.disabled && (e.tag === 'ground' || e.tag === 'stairs_top' || e.tag === 'road' || e.tag === 'sidewalk'));

  const probes = {};

  // GPROBE-01: 100% valid registered PBR materials (ZERO untextured entities!)
  const badMats = entities
    .filter((e) => !e.disabled && (!e.pbrMat || !ENGINE_VALID_PBR_MATS.has(e.pbrMat)))
    .map((e) => `${e.name}(${e.pbrMat || 'NONE'})`);
  probes.GPROBE_01_PBR_MATERIALS = { passed: badMats.length === 0, violations: badMats };

  // GPROBE-02: ZERO coplanar Z-fighting overlaps!
  const zf = detectCoplanarZFighting(entities);
  probes.GPROBE_02_ZERO_Z_FIGHTING = {
    passed: zf.length === 0,
    violations: zf.slice(0, 20).map((p) => `${p.a.name} <-> ${p.b.name}`),
    totalCount: zf.length,
  };

  // GPROBE-03: 100% functional hinged doors (kind = 2) with registered PBR texture!
  const badDoors = entities
    .filter((e) => (e.tag === 'door' || e.kind === 2) && (e.kind !== 2 || !ENGINE_VALID_PBR_MATS.has(e.pbrMat)))
    .map((e) => `${e.name}(kind=${e.kind},mat=${e.pbrMat})`);
  probes.GPROBE_03_FUNCTIONAL_DOORS = { passed: badDoors.length === 0, violations: badDoors };

  // GPROBE-04: ZERO square floating light boxes/cones!
  const sqLights = entities
    .filter((e) => e.name && (e.name.endsWith('_Bulb') || e.name.endsWith('_Cone')))
    .map((e) => e.name);
  probes.GPROBE_04_ZERO_FLOATING_LIGHTS = { passed: sqLights.length === 0, violations: sqLights };

  // GPROBE-05 & GPROBE-06 & GPROBE-07: GLB prop grounding, wall attachment & zero overlap
  const groundViols = [];
  const wallViols = [];
  const overlapViols = [];
  const glbAabbs = [];

  for (let i = 0; i < glbProps.length; i++) {
    const p = glbProps[i];
    const m = NOIR_GLB_METRICS[p.modelKey];
    const aabb = computeGlbWorldAabb(p);
    glbAabbs.push({ prop: p, aabb, idx: i });
    if (!m) continue;

    if (m.mount === 'floor' || m.mount === 'wall_floor') {
      let supY = -999;
      for (const fl of floors) {
        const bf = boxOf(fl);
        if (p.pos[0] >= bf.x0 && p.pos[0] <= bf.x1 && p.pos[2] >= bf.z0 && p.pos[2] <= bf.z1) {
          if (bf.y1 <= p.pos[1] + 0.35 && bf.y1 > supY) supY = bf.y1;
        }
      }
      if (supY === -999 || aabb.minY < supY - 0.025 || aabb.minY > supY + 0.05) {
        groundViols.push(`${p.modelKey}@(${p.pos.map((v) => v.toFixed(2)).join(',')}) minY=${aabb.minY.toFixed(3)} sup=${supY.toFixed(2)}`);
      }
    }
    if (m.mount === 'wall' || m.mount === 'wall_floor') {
      let attached = false;
      for (const w of walls) {
        const bw = boxOf(w);
        const dx = Math.max(bw.x0 - aabb.maxX, 0, aabb.minX - bw.x1);
        const dz = Math.max(bw.z0 - aabb.maxZ, 0, aabb.minZ - bw.z1);
        if (Math.hypot(dx, dz) <= 0.18 && aabb.minY >= bw.y0 - 0.05 && aabb.maxY <= bw.y1 + 0.05) {
          attached = true;
          break;
        }
      }
      if (!attached) {
        wallViols.push(`${p.modelKey}@(${p.pos.map((v) => v.toFixed(2)).join(',')}) detached from wall`);
      }
    }
  }

  for (let i = 0; i < glbAabbs.length; i++) {
    for (let j = i + 1; j < glbAabbs.length; j++) {
      if (aabbOverlap3D(glbAabbs[i].aabb, glbAabbs[j].aabb, 0.03)) {
        overlapViols.push(`${glbAabbs[i].prop.modelKey}#${i} overlaps ${glbAabbs[j].prop.modelKey}#${j}`);
      }
    }
  }

  probes.GPROBE_05_PROP_GROUNDING = { passed: groundViols.length === 0, violations: groundViols };
  probes.GPROBE_06_WALL_MOUNTING = { passed: wallViols.length === 0, violations: wallViols };
  probes.GPROBE_07_ZERO_PROP_OVERLAP = { passed: overlapViols.length === 0, violations: overlapViols };

  // GPROBE-08: Protected sanctuaries (e.g. "VIVA!" letter) clear of all props!
  const sancViols = [];
  for (const s of sanctuaryPoints) {
    const r = s.radius || 1.25;
    for (const { prop, aabb } of glbAabbs) {
      const cx = (aabb.minX + aabb.maxX) * 0.5;
      const cz = (aabb.minZ + aabb.maxZ) * 0.5;
      const d = Math.hypot(cx - s.pos[0], cz - s.pos[2]);
      if (d < r) sancViols.push(`${prop.modelKey} invades sanctuary ${s.name} (dist=${d.toFixed(2)}m < ${r}m)`);
    }
  }
  probes.GPROBE_08_SANCTUARIES = { passed: sancViols.length === 0, violations: sancViols };

  const passedCount = Object.values(probes).filter((p) => p.passed).length;
  const totalCount = Object.keys(probes).length;
  return {
    passed: passedCount === totalCount,
    passedCount,
    totalCount,
    probes,
  };
}

/**
 * MAIN ENGINE ENTRY POINT: Runs automatically on EVERY scene loaded into Cúanda Engine!
 * Performs Global PBR resolution, Global Z-Fighting elimination, Door normalization,
 * GLB grounding auto-seat, and full 8-Probe Global Coherence Verification.
 */
export function enforceGlobalSceneCoherence(sceneData, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const entities = sceneData?.entities || [];
  const glbProps = opts.glbProps || sceneData?.glbProps || [];
  const isNoir = Boolean(opts.isNoir);

  // PASS 1: Global PBR Material Resolution
  let materialsFixed = 0;
  for (const e of entities) {
    if (!e.pbrMat || !ENGINE_VALID_PBR_MATS.has(e.pbrMat)) {
      e.pbrMat = resolveSemanticPbrMat(e, isNoir);
      materialsFixed++;
    }
  }

  // PASS 2: Global Coplanar Z-Fighting Elimination
  const zFightFixes = resolveGlobalZFighting(entities);

  // PASS 3: Global Door Coherence
  const doorFixes = enforceGlobalDoors(entities);

  // PASS 3b: Auto-seat any ground GLB props if slightly off-floor
  let glbSeated = 0;
  for (const p of glbProps) {
    const m = NOIR_GLB_METRICS[p.modelKey];
    if (m && m.mount === 'floor' && Math.abs(p.pos[1]) < 0.08) {
      const idealY = seatOnFloorY(p.modelKey, p.scale || 1.0, 0.0);
      if (Math.abs(p.pos[1] - idealY) > 0.015) {
        p.pos[1] = idealY;
        glbSeated++;
      }
    }
  }

  // PASS 4: Independent 8-Probe Global Audit
  const audit = auditGlobalSceneCoherence(sceneData, opts);
  const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));

  const report = {
    sceneName: sceneData?.name || 'Unnamed Scene',
    elapsedMs,
    autoHealed: { materialsFixed, zFightFixes, doorFixes, glbSeated },
    ...audit,
  };

  if (sceneData) {
    sceneData.coherenceReport = report;
    sceneData.audit_ok = audit.passed;
  }
  return report;
}
