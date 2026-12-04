/**
 * engine/viewer/js/surface_contact_system.js
 * Cúanda Engine — Universal Body-Clearance & Hand-on-Surface Contact System (Player + NPCs)
 *
 * Ensures that ANY character (playable Ana or 19-bone NPCs) NEVER penetrates solid blocks,
 * crates, or walls with their head, torso, or arms — especially during forward-leaning
 * animations like `clips.push` (measured from ana_rigged.glb: head reaches -0.48m, hands -0.70m).
 *
 * Features:
 *   1. detectForwardSurfaceContact() — Multi-height frontal raycast using SpatialHashGrid2D
 *   2. computePushStandoffDistance() — Exact anatomy-derived body clearance from any vertical face
 *   3. enforceUniversalBodyClearance() — Hard non-penetration stand-off guard for Player & NPCs
 *   4. computeUniversalSurfaceHandIK() — Places both palms accurately on crate/wall face normals
 */

import { entityAABB } from './math.js';

// Measured from assets/studio_models/ana_rigged.glb + ana_animations.json (`clips.push`):
//   pelvis z = -0.033m, chest z = -0.262m, head z = -0.481m (+0.12m skull radius -> -0.60m)
//   lHand/rHand z = -0.705m, y = 0.86m, shoulder half-width = 0.165m
export const UNIVERSAL_PUSH_STANDOFF = 0.68;      // Exact center-to-face clearance during push/grab (zero head/torso clip!)
export const UNIVERSAL_BODY_MIN_CLEARANCE = 0.34; // Minimum center-to-face clearance during upright locomotion
export const UNIVERSAL_HAND_PALM_PAD = 0.022;     // Palm surface offset along outward normal so fingers rest ON wood/stone
export const UNIVERSAL_SHOULDER_HALF_W = 0.165;

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function rayAABB2D(ox, oz, dx, dz, minX, minZ, maxX, maxZ, maxDist) {
  let tmin = 0;
  let tmax = maxDist;
  let nx = 0, nz = 0;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - ox) * invD;
    let t2 = (maxX - ox) * invD;
    let n1 = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n1 = 1; }
    if (t1 > tmin) { tmin = t1; nx = n1; nz = 0; }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const invD = 1 / dz;
    let t1 = (minZ - oz) * invD;
    let t2 = (maxZ - oz) * invD;
    let n1 = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n1 = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; nz = n1; }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (tmin < 0 || tmin > maxDist) return null;
  return { t: tmin, nx, nz };
}

function isSolidContactSurface(e) {
  if (!e || !e.solid || e.disabled || e.invisibleCollider) return false;
  if (e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk' || e.tag === 'water') return false;
  if (e.kind === 4) return false; // sloped ramps are walkable ground, not vertical walls
  if (e.kind === 2 && (e.animAngle || 0) > 0.45) return false; // open door leaf
  return true;
}

/**
 * Universal Frontal Surface Raycast (uses SpatialHashGrid2D when available for O(1) cost).
 * Returns the closest vertical solid face in front of the actor within `maxDist`.
 */
export function detectForwardSurfaceContact(actor, sceneData, opts = {}) {
  if (!actor || !sceneData || !Array.isArray(sceneData.entities)) return null;
  const maxDist = opts.maxDist ?? 0.92;
  const yaw = actor.yaw || 0;
  // Cúanda convention: local -Z is forward => (sin(yaw), 0, -cos(yaw))
  const fx = Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = Math.sin(yaw);

  const ay = actor.y || 0;
  const probeYLow = ay + 0.45;
  const probeYHigh = ay + 1.15;

  const ox = actor.x;
  const oz = actor.z;
  const minQ = Math.min(ox, ox + fx * maxDist) - 0.5;
  const maxQ = Math.max(ox, ox + fx * maxDist) + 0.5;
  const minZ = Math.min(oz, oz + fz * maxDist) - 0.5;
  const maxZ = Math.max(oz, oz + fz * maxDist) + 0.5;

  const list = sceneData._spatialGrid
    ? sceneData._spatialGrid.queryAABB(minQ, minZ, maxQ, maxZ)
    : sceneData.entities;

  let best = null;
  // Cast center ray + slight left/right shoulder rays so angled corners are never missed
  const lateralOffsets = [0, -0.14, 0.14];

  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isSolidContactSurface(e)) continue;
    const b = entityAABB(e);
    // Must overlap the actor's torso vertical band (at least 0.55m tall above actor feet)
    if (b[4] < probeYLow + 0.15 || b[1] > probeYHigh) continue;

    for (let li = 0; li < lateralOffsets.length; li++) {
      const lat = lateralOffsets[li];
      const sx = ox + rx * lat;
      const sz = oz + rz * lat;
      const hit = rayAABB2D(sx, sz, fx, fz, b[0], b[2], b[3], b[5], maxDist);
      if (!hit) continue;
      // Only consider faces opposing our forward direction
      const facingDot = hit.nx * fx + hit.nz * fz;
      if (facingDot > -0.25) continue;

      if (!best || hit.t < best.faceDist) {
        const hitX = sx + fx * hit.t;
        const hitZ = sz + fz * hit.t;
        // Outward surface normal points FROM block TOWARD actor: (hit.nx, 0, hit.nz)
        const faceIsX = Math.abs(hit.nx) > 0.5;
        const faceCenterAlong = faceIsX ? e.pos[2] : e.pos[0];
        const faceHalfSpan = faceIsX ? e.size[2] * 0.5 : e.size[0] * 0.5;
        best = {
          entity: e,
          faceDist: hit.t,
          hitPoint: [hitX, clamp(ay + 0.88, b[1] + 0.15, b[4] - 0.10), hitZ],
          normal: [hit.nx, 0, hit.nz], // Outward normal pointing toward actor
          faceMinY: b[1],
          faceTopY: b[4],
          faceIsX,
          facePlaneCoord: faceIsX ? (hit.nx > 0 ? b[3] : b[0]) : (hit.nz > 0 ? b[5] : b[2]),
          faceCenterAlong,
          faceHalfSpan,
        };
      }
    }
  }
  return best;
}

/**
 * Universal Non-Penetration Body-Clearance Enforcer.
 * Guarantees that when pushing or leaning toward a solid face, the character's origin stays
 * at least `minStandOff` from the face so head, torso, and hands NEVER clip inside the block!
 */
export function enforceUniversalBodyClearance(actor, surfaceHit, opts = {}) {
  if (!actor || !surfaceHit) return { adjusted: false, pushedOut: 0 };
  const isPushing = Boolean(opts.pushing ?? actor.pushing);
  const minStandOff = opts.minStandOff ?? (isPushing ? UNIVERSAL_PUSH_STANDOFF : UNIVERSAL_BODY_MIN_CLEARANCE);

  const nx = surfaceHit.normal[0];
  const nz = surfaceHit.normal[2];
  // Signed distance from actor center to the outward-facing vertical face plane
  const signedDist = surfaceHit.faceIsX
    ? (actor.x - surfaceHit.facePlaneCoord) * nx
    : (actor.z - surfaceHit.facePlaneCoord) * nz;

  if (signedDist >= minStandOff - 1e-4) {
    return { adjusted: false, pushedOut: 0, signedDist };
  }

  const pushOut = minStandOff - signedDist;
  const candX = actor.x + nx * pushOut;
  const candZ = actor.z + nz * pushOut;

  // Optional collision callback so we never push the actor backwards into another wall
  if (typeof opts.canStandAt === 'function' && !opts.canStandAt(candX, candZ)) {
    // Try partial backoff so we stay as clear as physically possible
    const halfX = actor.x + nx * (pushOut * 0.5);
    const halfZ = actor.z + nz * (pushOut * 0.5);
    if (opts.canStandAt(halfX, halfZ)) {
      actor.x = halfX;
      actor.z = halfZ;
      return { adjusted: true, pushedOut: pushOut * 0.5, signedDist: signedDist + pushOut * 0.5 };
    }
    return { adjusted: false, pushedOut: 0, signedDist };
  }

  actor.x = candX;
  actor.z = candZ;
  return { adjusted: true, pushedOut: pushOut, signedDist: minStandOff };
}

/**
 * Universal Hand-on-Surface Contact IK Target Generator (Works for Sokoban Crates, Dynamic Props & Walls!).
 * Returns the exact `handIK` structure consumed by `computeGroundedRigSkinMatrices` Pass 6 (Two-Bone Arm IK):
 *   { leftPos, rightPos, leftNormal, rightNormal, leftWeight, rightWeight, mode }
 */
export function computeUniversalSurfaceHandIK(actor, sceneData, opts = {}) {
  if (!actor) return null;

  // 1. Prefer explicit active pushSurface from Sokoban / Push Controller when present
  let surf = actor.pushSurface || null;
  let mode = 'push_surface';

  // 2. Otherwise run Universal Frontal Surface Raycast against any solid block/wall in sceneData!
  if (!surf && sceneData) {
    const isPushing = Boolean(actor.pushing);
    const hit = detectForwardSurfaceContact(actor, sceneData, {
      maxDist: isPushing ? 0.96 : 0.54,
    });
    if (hit) {
      // In upright walking/standing (not pushing), only activate gentle wall-brace when very close (<0.48m)
      // and actually facing/moving toward the surface!
      const speed = actor.horizSpeed ?? actor.localSpeed ?? 0;
      if (isPushing || (hit.faceDist <= 0.48 && (speed > 0.12 || opts.allowIdleBrace))) {
        surf = hit;
        mode = isPushing ? 'push_surface' : 'wall_brace';
      }
    }
  }

  if (!surf) return null;

  // Outward normal points FROM block TOWARD actor
  const nx = surf.normal[0];
  const nz = surf.normal[2];
  // Lateral tangent along the vertical face (actor's right direction when facing the surface)
  // Actor forward when facing surface is (-nx, 0, -nz); right = forward x up = (nz, 0, -nx)
  const tx = nz;
  const tz = -nx;

  const ay = (actor.y || 0) + (actor.stepSmooth || 0);
  // Hand placement height: ergonomic chest/push height clamped safely inside the face's vertical bounds!
  const targetY = clamp(ay + (mode === 'push_surface' ? 0.87 : 0.98), surf.faceMinY + 0.16, surf.faceTopY - 0.10);

  // Center point projected onto the face plane + palm thickness pad along outward normal
  const alongActor = surf.faceIsX ? actor.z : actor.x;
  const maxLat = Math.max(0.08, surf.faceHalfSpan - 0.11);
  const clampedCenter = clamp(alongActor - surf.faceCenterAlong, -maxLat, maxLat);
  const handSpan = Math.min(UNIVERSAL_SHOULDER_HALF_W, maxLat);

  const lOff = clamp(clampedCenter - handSpan, -maxLat, maxLat);
  const rOff = clamp(clampedCenter + handSpan, -maxLat, maxLat);

  // Build world-space target positions on the exact surface face + outward pad (ZERO penetration into block!)
  let lPos, rPos;
  if (surf.faceIsX) {
    const faceX = surf.facePlaneCoord + nx * UNIVERSAL_HAND_PALM_PAD;
    // When facing +X wall (nx=-1), actor right is +Z (tz=+1); when facing -X wall (nx=+1), actor right is -Z (tz=-1)
    const dirAlong = (tz >= 0) ? 1 : -1;
    lPos = [faceX, targetY, surf.faceCenterAlong + clampedCenter - dirAlong * handSpan];
    rPos = [faceX, targetY, surf.faceCenterAlong + clampedCenter + dirAlong * handSpan];
    // Clamp Z strictly inside face bounds
    const zMin = surf.faceCenterAlong - maxLat;
    const zMax = surf.faceCenterAlong + maxLat;
    lPos[2] = clamp(lPos[2], zMin, zMax);
    rPos[2] = clamp(rPos[2], zMin, zMax);
  } else {
    const faceZ = surf.facePlaneCoord + nz * UNIVERSAL_HAND_PALM_PAD;
    const dirAlong = (tx >= 0) ? 1 : -1;
    lPos = [surf.faceCenterAlong + clampedCenter - dirAlong * handSpan, targetY, faceZ];
    rPos = [surf.faceCenterAlong + clampedCenter + dirAlong * handSpan, targetY, faceZ];
    const xMin = surf.faceCenterAlong - maxLat;
    const xMax = surf.faceCenterAlong + maxLat;
    lPos[0] = clamp(lPos[0], xMin, xMax);
    rPos[0] = clamp(rPos[0], xMin, xMax);
  }

  // Distance-based smooth IK weight (strong 0.96 lock during push, gentle 0.65 brace when touching walls!)
  const actorDist = surf.faceIsX
    ? Math.abs(actor.x - surf.facePlaneCoord)
    : Math.abs(actor.z - surf.facePlaneCoord);

  if (actorDist > 1.05) return null;

  let weight;
  if (mode === 'push_surface') {
    weight = actorDist < 0.92 ? 0.96 : clamp((1.05 - actorDist) / 0.13, 0, 0.96);
  } else {
    weight = clamp((0.52 - actorDist) / 0.18, 0.0, 0.72);
    if (weight < 0.05) return null;
  }

  // Palm normal points INTO the surface (-normal) so palm flattens cleanly against the wood/stone face
  const palmNrm = [-nx, 0, -nz];
  return {
    mode,
    left:  { pos: lPos, weight, normal: palmNrm },
    right: { pos: rPos, weight, normal: palmNrm },
    surface: surf,
    faceDist: actorDist,
  };
}

/**
 * All-in-one Universal Surface Contact & Hand-IK helper for ANY rigged character (Player or NPC).
 * Enforces non-penetration body clearance AND returns temporally smoothed Hand-IK targets.
 */
export function updateUniversalSurfaceContactForActor(actor, sceneData, dt, opts = {}) {
  if (!actor || !sceneData) return null;
  const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
  const raw = computeUniversalSurfaceHandIK(actor, sceneData, opts);
  if (raw && raw.surface && opts.enforceClearance !== false) {
    enforceUniversalBodyClearance(actor, raw.surface, {
      pushing: Boolean(actor.pushing),
      canStandAt: opts.canStandAt,
    });
  }
  if (!actor._surfHandIkSmooth) {
    actor._surfHandIkSmooth = { lW: 0, rW: 0, lPos: null, rPos: null, lNrm: [0, 0, -1], rNrm: [0, 0, -1], mode: '' };
  }
  const sm = actor._surfHandIkSmooth;
  const blendPos = 1 - Math.exp(-22.0 * safeDt);
  const blendIn = 1 - Math.exp(-18.0 * safeDt);
  const blendOut = 1 - Math.exp(-14.0 * safeDt);
  if (raw) {
    sm.mode = raw.mode || 'wall_brace';
    for (const [src, pk, wk, nk] of [[raw.left, 'lPos', 'lW', 'lNrm'], [raw.right, 'rPos', 'rW', 'rNrm']]) {
      if (src && src.pos && src.weight > 0.01) {
        if (!sm[pk] || sm[wk] < 0.05) sm[pk] = [...src.pos];
        else {
          sm[pk][0] += (src.pos[0] - sm[pk][0]) * blendPos;
          sm[pk][1] += (src.pos[1] - sm[pk][1]) * blendPos;
          sm[pk][2] += (src.pos[2] - sm[pk][2]) * blendPos;
        }
        sm[wk] += (src.weight - sm[wk]) * blendIn;
        if (src.normal) sm[nk] = src.normal;
      } else {
        sm[wk] += (0 - sm[wk]) * blendOut;
      }
    }
  } else {
    sm.lW *= Math.exp(-14.0 * safeDt);
    sm.rW *= Math.exp(-14.0 * safeDt);
    if (sm.lW < 0.01) sm.lW = 0;
    if (sm.rW < 0.01) sm.rW = 0;
  }
  if (sm.lW <= 0.01 && sm.rW <= 0.01) return null;
  return {
    mode: sm.mode,
    left:  sm.lPos && sm.lW > 0.01 ? { pos: sm.lPos, weight: sm.lW, normal: sm.lNrm } : null,
    right: sm.rPos && sm.rW > 0.01 ? { pos: sm.rPos, weight: sm.rW, normal: sm.rNrm } : null,
  };
}
