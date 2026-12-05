/**
 * CÚANDA ENGINE — CICS Layer 4: Spatial Probing System (Raycast / Shape Cast / Swept Volumes)
 * ==========================================================================================
 * Implements the "lines that cross space" family of techniques studied for the
 * intelligent construction core (NOT path tracing — that would mix responsibilities):
 *
 *   • Raycasting        — R(t) = O + t·D, slab-method AABB intersection:
 *                         first hit point, surface normal, distance, object id.
 *   • Shape casting     — sweeps an AABB along a direction until first contact
 *                         (door leaf pull-out, chair extraction, furniture sliding).
 *   • Swept volumes     — V_swept = ∪ T(θ)·V_door for θ in [0, θmax]: a conservative approximation of the
 *                         region a hinged door occupies while opening. Tested
 *                         against furniture/walls to prove swing clearance.
 *   • Spatial queries   — point-in-box, box overlap, clearance boxes, terrain
 *                         height probing (vertical raycast) for floor-on-terrain.
 *
 * All queries operate on plain AABBs `{ min:[x,y,z], max:[x,y,z] }` so they work
 * headless (Node tests) and in the live editor alike. Zero DOM dependency.
 */

import { boxesIntersect, boxIntersection } from './cics_geometry_kernel.js?v=9.0';

const EPS = 1e-6;

// ---------------------------------------------------------------------------
// Basic vector helpers (plain arrays, no allocation-heavy classes)
// ---------------------------------------------------------------------------
export function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function vLen(a) { return Math.hypot(a[0], a[1], a[2]); }
export function vNorm(a) {
  const l = vLen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function makeBox(cx, cy, cz, sx, sy, sz) {
  return {
    min: [cx - sx * 0.5, cy - sy * 0.5, cz - sz * 0.5],
    max: [cx + sx * 0.5, cy + sy * 0.5, cz + sz * 0.5],
  };
}

export function boxFromEntity(e) {
  // Cúanda uses horizontal centre and vertical base.
  return {
    min: [e.pos[0] - e.size[0] / 2, e.pos[1], e.pos[2] - e.size[2] / 2],
    max: [e.pos[0] + e.size[0] / 2, e.pos[1] + e.size[1], e.pos[2] + e.size[2] / 2],
  };
}

export function pointInBox(p, b, pad = 0) {
  return p[0] >= b.min[0] - pad && p[0] <= b.max[0] + pad &&
         p[1] >= b.min[1] - pad && p[1] <= b.max[1] + pad &&
         p[2] >= b.min[2] - pad && p[2] <= b.max[2] + pad;
}

export function boxesOverlap(a, b, pad = 0) {
  if (pad === 0) return boxesIntersect(a, b);
  return (a.min[0] < b.max[0] + pad && a.max[0] > b.min[0] - pad) &&
         (a.min[1] < b.max[1] + pad && a.max[1] > b.min[1] - pad) &&
         (a.min[2] < b.max[2] + pad && a.max[2] > b.min[2] - pad);
}

export function boxIntersectionVolume(a, b) {
  const i = boxIntersection(a, b);
  if (!i) return 0;
  return (i.max[0] - i.min[0]) * (i.max[1] - i.min[1]) * (i.max[2] - i.min[2]);
}

// ---------------------------------------------------------------------------
// Raycasting — slab method against a single AABB
// R(t) = O + t·D ; returns { hit, t, point, normal, axis } or null
// ---------------------------------------------------------------------------
export function raycastAABB(origin, dir, box) {
  let tmin = -Infinity;
  let tmax = Infinity;
  let hitAxis = -1;
  let hitSign = 0;
  for (let a = 0; a < 3; a++) {
    const o = origin[a];
    const d = dir[a];
    if (Math.abs(d) < EPS) {
      if (o < box.min[a] || o > box.max[a]) return null; // parallel & outside slab
    } else {
      let t1 = (box.min[a] - o) / d;
      let t2 = (box.max[a] - o) / d;
      let sign = -1; // entering through min face
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sign = 1; }
      if (t1 > tmin) { tmin = t1; hitAxis = a; hitSign = sign; }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  if (tmax < 0) return null; // box behind ray
  const t = tmin >= 0 ? tmin : 0;
  const point = vAdd(origin, vScale(dir, t));
  const normal = [0, 0, 0];
  if (hitAxis >= 0) normal[hitAxis] = hitSign;
  return { hit: true, t, point, normal, axis: hitAxis };
}

/**
 * Cast a ray against a list of `{ box, id, tag }` obstacles.
 * Returns the NEAREST hit: `{ t, point, normal, id, tag, box }` or null.
 * `t` and `maxDist` are world distances only when dir has unit length.
 */
export function raycastScene(origin, dir, obstacles, maxDist = Infinity) {
  let best = null;
  for (const ob of obstacles) {
    const h = raycastAABB(origin, dir, ob.box);
    if (!h || h.t > maxDist) continue;
    if (!best || h.t < best.t) {
      best = { ...h, id: ob.id ?? null, tag: ob.tag ?? null, box: ob.box };
    }
  }
  return best;
}

/**
 * Vertical probe: sample terrain height at (x, z) by casting a downward ray
 * against terrain/obstacle boxes. Returns hit Y or `fallback`.
 */
export function probeHeightAt(x, z, obstacles, fallback = 0, fromY = 100) {
  const hit = raycastScene([x, fromY, z], [0, -1, 0], obstacles);
  return hit ? hit.point[1] : fallback;
}

// ---------------------------------------------------------------------------
// Shape casting — sweep an AABB along a direction until first contact.
// Returns { distance, hitId, hitTag } — distance = free travel before contact.
// ---------------------------------------------------------------------------
export function shapeCastAABB(movingBox, dir, maxDist, obstacles) {
  if (vLen(dir) < EPS || !Number.isFinite(maxDist) || maxDist < 0) throw new Error('Invalid shape cast');
  const d = vNorm(dir);
  let bestDist = maxDist;
  let bestId = null;
  let bestTag = null;
  for (const ob of obstacles) {
    // Minkowski expansion: grow obstacle by moving box half-extents, cast center ray.
    const c = [
      (movingBox.min[0] + movingBox.max[0]) * 0.5,
      (movingBox.min[1] + movingBox.max[1]) * 0.5,
      (movingBox.min[2] + movingBox.max[2]) * 0.5,
    ];
    const half = [
      (movingBox.max[0] - movingBox.min[0]) * 0.5,
      (movingBox.max[1] - movingBox.min[1]) * 0.5,
      (movingBox.max[2] - movingBox.min[2]) * 0.5,
    ];
    const grown = {
      min: [ob.box.min[0] - half[0], ob.box.min[1] - half[1], ob.box.min[2] - half[2]],
      max: [ob.box.max[0] + half[0], ob.box.max[1] + half[1], ob.box.max[2] + half[2]],
    };
    const h = raycastAABB(c, d, grown);
    if (h && h.t < bestDist) {
      bestDist = h.t;
      bestId = ob.id ?? null;
      bestTag = ob.tag ?? null;
    }
  }
  return { distance: bestDist, hitId: bestId, hitTag: bestTag, blocked: bestDist < maxDist - EPS };
}

// ---------------------------------------------------------------------------
// Swept volume of a hinged door leaf: V_swept = ∪_{θ=0..θmax} T(θ)·V_leaf
// Hinge at `hinge` (world), leaf extends along `leafDir` (unit, in XZ plane)
// with width W, height H, thickness T. Samples `steps+1` rotated AABBs.
// ---------------------------------------------------------------------------
export function sweptDoorVolume(hinge, leafDir, leafW, leafH, leafT, angleMaxDeg = 100, steps = 12) {
  if (!Number.isInteger(steps) || steps < 1 || leafW <= 0 || leafH <= 0 || leafT <= 0 || Math.hypot(leafDir[0], leafDir[2]) < EPS) throw new Error('Invalid door sweep');
  const samples = [];
  // Inflate each sample to cover the rotation halfway to neighbouring samples.
  // Every leaf point moves by at most this chord length between samples.
  const maxRadius = Math.hypot(leafW, leafT / 2);
  const inflation = 2 * maxRadius * Math.sin(Math.min(Math.PI, Math.abs(angleMaxDeg) * Math.PI / 180 / (2 * steps)) / 2);
  const base = Math.atan2(leafDir[2], leafDir[0]); // angle in XZ plane
  for (let s = 0; s <= steps; s++) {
    const theta = (angleMaxDeg * Math.PI / 180) * (s / steps);
    const ang = base + theta;
    const dir = [Math.cos(ang), 0, Math.sin(ang)];
    const center = [
      hinge[0] + dir[0] * leafW * 0.5,
      hinge[1] + leafH * 0.5,
      hinge[2] + dir[2] * leafW * 0.5,
    ];
    // AABB of the rotated thin leaf (conservative: use rotated extents)
    const ex = Math.abs(dir[0]) * leafW * 0.5 + Math.abs(dir[2]) * leafT * 0.5 + inflation;
    const ez = Math.abs(dir[2]) * leafW * 0.5 + Math.abs(dir[0]) * leafT * 0.5 + inflation;
    samples.push({
      min: [center[0] - ex, hinge[1], center[2] - ez],
      max: [center[0] + ex, hinge[1] + leafH, center[2] + ez],
    });
  }
  return samples;
}

/**
 * Test swept-volume samples against obstacle boxes.
 * Returns { clear, conflicts: [{id, tag, volume, atStep}] }.
 */
export function testSweptVolumeClearance(samples, obstacles) {
  const conflicts = [];
  for (let s = 0; s < samples.length; s++) {
    for (const ob of obstacles) {
      const vol = boxIntersectionVolume(samples[s], ob.box);
      if (vol > 1e-6) {
        conflicts.push({ id: ob.id ?? null, tag: ob.tag ?? null, volume: Number(vol.toFixed(5)), atStep: s });
      }
    }
  }
  return { clear: conflicts.length === 0, conflicts };
}

// ---------------------------------------------------------------------------
// Functional usability probes
// ---------------------------------------------------------------------------

/**
 * Chair usability: a chair is usable iff
 *   1. pull-out space behind it (shape cast backward ≥ pullDist) is free, AND
 *   2. sit space in front (the seat zone) is free of obstacles.
 * `chairBox` = chair AABB; `facing` = unit XZ direction the sitter faces.
 */
export function chairUsabilityCheck(chairBox, facing, obstacles, opts = {}) {
  const pullDist = opts.pullDist ?? 0.65;
  const sitDepth = opts.sitDepth ?? 0.55;
  const back = [-facing[0], 0, -facing[2]];

  // 1. Pull-out: sweep the chair body backward
  const pull = shapeCastAABB(chairBox, back, pullDist, obstacles);
  const pullOk = pull.distance >= pullDist - 1e-4;

  // 2. Sit zone: box in front of the chair at seat height
  const seatH = opts.seatH ?? 0.45;
  const seatZone = {
    min: [chairBox.min[0] + Math.min(0, facing[0] * sitDepth), chairBox.min[1], chairBox.min[2] + Math.min(0, facing[2] * sitDepth)],
    max: [chairBox.max[0] + Math.max(0, facing[0] * sitDepth), chairBox.min[1] + seatH, chairBox.max[2] + Math.max(0, facing[2] * sitDepth)],
  };
  const sitBlockers = obstacles.filter((ob) => boxesOverlap(seatZone, ob.box)).map((ob) => ob.id ?? ob.tag);
  const sitOk = sitBlockers.length === 0;

  return {
    usable: pullOk && sitOk,
    pullOutFree: Number(pull.distance.toFixed(3)),
    pullOutRequired: pullDist,
    pullBlockedBy: pull.hitId ?? pull.hitTag,
    sitZoneClear: sitOk,
    sitBlockers,
  };
}

/**
 * Circulation probe: is the straight path from `from` to `to` (at height y,
 * with clearance radius r) free of obstacles? Samples the segment densely.
 */
export function circulationPathClear(from, to, y, radius, obstacles, opts = {}) {
  if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(opts.step ?? 0.15) || (opts.step ?? 0.15) <= 0) throw new Error('Invalid circulation probe');
  const steps = Math.max(4, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (opts.step ?? 0.15)));
  const blockers = new Set();
  for (let s = 0; s <= steps; s++) {
    const f = s / steps;
    const p = [from[0] + (to[0] - from[0]) * f, y, from[1] + (to[1] - from[1]) * f];
    const probe = makeBox(p[0], p[1] + 0.9, p[2], radius * 2 + Math.hypot(to[0] - from[0], to[1] - from[1]) / steps, 1.8, radius * 2 + Math.hypot(to[0] - from[0], to[1] - from[1]) / steps);
    for (const ob of obstacles) {
      if (boxesOverlap(probe, ob.box)) blockers.add(ob.id ?? ob.tag ?? 'obstacle');
    }
  }
  return { clear: blockers.size === 0, blockers: [...blockers] };
}

/**
 * Exhaustive pairwise overlap audit over a set of solid boxes (O(N²)).
 * Returns { overlapPairs, pairs: [{a, b, volume}] }.
 */
export function auditOverlaps(boxes) {
  const pairs = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const vol = boxIntersectionVolume(boxes[i].box, boxes[j].box);
      if (vol > 1e-6) {
        pairs.push({ a: boxes[i].id ?? i, b: boxes[j].id ?? j, volume: Number(vol.toFixed(5)) });
      }
    }
  }
  return { overlapPairs: pairs.length, pairs };
}
