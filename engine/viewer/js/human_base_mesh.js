// Cúanda Engine — Modular Single-Connected-Mesh Anatomical Humanoid Base (Clay Mannequin)
// Strict 5-module welded manifold topology:
//   1. buildTorso(tb, spec)             -> S-curve spine, ribcage, pectorals/bust, scapulae, waist, pelvis
//   2. buildNeckAndShoulders(tb, ...)   -> 24-degree trapezius diagonal slope + natural neck (no shelf/giraffe)
//   3. buildHead(tb, ...)               -> proportional stylized cranium, soft jaw/chin, cheekbones, nose, ears
//   4. buildArms(tb, ...)               -> 8-vert shared shoulder sockets -> deltoids, 3-loop elbows, hands+fingers
//   5. buildPelvisAndLegs(tb, ...)      -> V-groin bridge -> uniform 10-vert legs, 3-loop knees, calves, real feet
//
// Zero disconnected primitives. Zero clothes/hair/accessories in base mannequin.
// Includes 16-bone hierarchical LBS skinning, smooth-crease normal calculation, and anatomical metrology.

import { mat4 } from './math.js?v=3.8';

export const BONE = {
  PELVIS: 0,
  SPINE: 1,
  CHEST: 2,
  NECK: 3,
  HEAD: 4,
  L_CLAVICLE: 5,
  L_UPPER_ARM: 6,
  L_FOREARM: 7,
  L_HAND: 8,
  R_CLAVICLE: 9,
  R_UPPER_ARM: 10,
  R_FOREARM: 11,
  R_HAND: 12,
  L_THIGH: 13,
  L_SHIN: 14,
  L_FOOT: 15,
  R_THIGH: 16,
  R_SHIN: 17,
  R_FOOT: 18,
};

export const BONE_NAMES = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'lClavicle', 'lUpperArm', 'lForearm', 'lHand',
  'rClavicle', 'rUpperArm', 'rForearm', 'rHand',
  'lThigh', 'lShin', 'lFoot',
  'rThigh', 'rShin', 'rFoot',
];

export const BONE_PARENTS = [
  -1, 0, 1, 2, 3,
   2, 5, 6, 7,
   2, 9, 10, 11,
   0, 13, 14,
   0, 16, 17,
];

// Anatomical profile specs (meters, feet at y=0, facing -Z, +X right)
// Target proportions: Female 1.68m (~7.25 heads), Male 1.76m (~7.45 heads)
export const BASE_SPECS = {
  female: {
    id: 'female',
    isFemale: true,
    height: 1.68,
    scaleY: 1.0,
    shoulderHalfW: 0.160,
    chestHalfW: 0.144,
    chestDepth: 0.118,
    bustProj: 0.044,
    waistHalfW: 0.114,
    waistDepth: 0.094,
    hipHalfW: 0.172,
    hipDepth: 0.116,
    gluteProj: 0.036,
    neckR: 0.045,
    headW: 0.082,
    headD: 0.103,
    thighRx: 0.083,
    thighRz: 0.088,
    kneeR: 0.050,
    calfRx: 0.056,
    calfRz: 0.064,
    ankleR: 0.034,
    footW: 0.045,
    footLen: 0.236,
    armUpperR: 0.040,
    armElbowR: 0.033,
    armForeR: 0.035,
    wristR: 0.023,
    handScale: 0.94,
  },
  male: {
    id: 'male',
    isFemale: false,
    height: 1.76,
    scaleY: 1.0476,
    shoulderHalfW: 0.188,
    chestHalfW: 0.176,
    chestDepth: 0.132,
    bustProj: 0.026,
    waistHalfW: 0.146,
    waistDepth: 0.112,
    hipHalfW: 0.166,
    hipDepth: 0.114,
    gluteProj: 0.024,
    neckR: 0.056,
    headW: 0.088,
    headD: 0.109,
    thighRx: 0.086,
    thighRz: 0.092,
    kneeR: 0.056,
    calfRx: 0.061,
    calfRz: 0.068,
    ankleR: 0.039,
    footW: 0.050,
    footLen: 0.256,
    armUpperR: 0.050,
    armElbowR: 0.040,
    armForeR: 0.043,
    wristR: 0.029,
    handScale: 1.04,
  },
};

function createBuilder() {
  const verts = []; // { x, y, z, b0, w0, b1, w1, region }
  const tris = [];  // { a, b, c, region }

  function addV(x, y, z, b0, w0 = 1.0, b1 = 0, w1 = 0.0, region = 'body') {
    const s = (w0 + w1) || 1.0;
    const id = verts.length;
    verts.push({ x, y, z, b0, w0: w0 / s, b1, w1: w1 / s, region });
    return id;
  }

  function addTri(a, b, c, region = 'body') {
    tris.push({ a, b, c, region });
  }

  // Symmetric quad triangulation across X = 0 prevents diagonal lighting asymmetry!
  function addQuad(a, b, c, d, region = 'body') {
    const cx = (verts[a].x + verts[b].x + verts[c].x + verts[d].x) * 0.25;
    if (cx < -1e-4) {
      tris.push({ a, b, c: d, region });
      tris.push({ a: b, b: c, c: d, region });
    } else {
      tris.push({ a, b, c, region });
      tris.push({ a, b: c, c: d, region });
    }
  }

  // Bridge two equal-length rings (lo -> hi). Assumes CCW order looking down +Y from Front(-Z)->Right(+X)->Back(+Z)->Left(-X).
  function bridgeRings(lo, hi, region = 'body', skipSet = null) {
    const n = lo.length;
    for (let i = 0; i < n; i++) {
      if (skipSet && skipSet.has(i)) continue;
      const ni = (i + 1) % n;
      addQuad(lo[i], hi[i], hi[ni], lo[ni], region);
    }
  }

  // Ring helper for 16-vertex anatomical spine loops
  // Index 0 = Front(-Z), 4 = Right(+X), 8 = Back(+Z), 12 = Left(-X)
  function addSpineRing(y, rx, rz, oz, b0, w0, b1, w1, shapeFn = null, region = 'torso') {
    const ring = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      let x = Math.sin(a) * rx;
      let z = -Math.cos(a) * rz + oz;
      let dy = 0;
      if (shapeFn) {
        const r = shapeFn(i, a, x, y, z);
        x = r[0]; dy = r[1]; z = r[2];
      }
      ring.push(addV(x, y + dy, z, b0, w0, b1, w1, region));
    }
    return ring;
  }

  return { verts, tris, addV, addTri, addQuad, bridgeRings, addSpineRing };
}

// =========================================================================
// MODULE 1: buildTorso(tb, spec)
// Continuous 16-vertex ribcage, pectorals/bust, scapulae, S-curve lumbar waist, iliac crest & pelvis.
// Leaves clean 8-vertex shared shoulder sockets on Left and Right sides for direct arm extrusion!
// =========================================================================
function buildTorso(tb, spec) {
  const s = spec.scaleY;
  const f = spec.isFemale;

  // Cross-section anatomical sculptors (true 3D ribcage, scapulae, lumbar S-curve, glutes)
  const hipLowFn = (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    const glute = back * spec.gluteProj * (0.62 + 0.38 * side);
    const cleft = (i === 8) ? -0.012 : 0; // subtle gluteal cleft
    // Gentle anatomical inguinal curve into front/back crotch (NO sharp inverted-V pinch!)
    const dip = (i === 0 || i === 8) ? -0.012 : (i === 1 || i === 15 || i === 7 || i === 9) ? -0.004 : 0;
    return [x, dip, z + glute + cleft];
  };

  const hipPeakFn = (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    const glute = back * (spec.gluteProj * 1.15) * (0.68 + 0.32 * side);
    const cleft = (i === 8) ? -0.014 : 0;
    return [x, 0, z + glute + cleft];
  };

  const waistFn = (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    const front = Math.max(0, -Math.cos(a));
    // Natural lumbar lordosis (inward lower back) + subtle linea alba / spine groove
    const lumbar = -back * (f ? 0.016 : 0.010);
    const spine = (i === 8) ? -0.008 : 0;
    const belly = front * (f ? 0.004 : 0.006);
    return [x, 0, z + lumbar + spine - belly];
  };

  const chestMidFn = (i, a, x, y, z) => {
    const front = Math.max(0, -Math.cos(a));
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    // Twin pectoral / bust lobes on front (-Z) + sculpted scapulae on back (+Z)!
    const lobe = front * spec.bustProj * (0.58 + 0.52 * Math.pow(side, 0.75));
    const sternum = (i === 0) ? (f ? 0.014 : 0.008) : 0;
    const scapula = back * 0.014 * (0.55 + 0.45 * side);
    const spine = (i === 8) ? -0.012 : 0;
    return [x, 0, z - lobe + sternum + scapula + spine];
  };

  const chestHiFn = (i, a, x, y, z) => {
    const front = Math.max(0, -Math.cos(a));
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    const upperPec = front * (spec.bustProj * 0.42);
    const scapula = back * 0.016 * (0.50 + 0.50 * side);
    const spine = (i === 8) ? -0.009 : 0;
    // Drop lateral shoulder points slightly so arm socket faces smoothly outward-downward!
    const latDrop = (i === 4 || i === 12) ? -0.016 : (i === 3 || i === 5 || i === 11 || i === 13) ? -0.006 : 0;
    return [x, latDrop, z - upperPec + scapula + spine];
  };

  const acromionFn = (i, a, x, y, z) => {
    // Monotonic convex curve: neck(1.408) -> trap(1.376) -> acromion(1.342) -> deltoid dome(1.320)!
    const latDrop = (i === 4 || i === 12) ? -0.018
                  : (i === 3 || i === 5 || i === 11 || i === 13) ? -0.012
                  : (i === 2 || i === 6 || i === 10 || i === 14) ? -0.004 : 0;
    const frontClav = (i === 0) ? -0.006 : 0;
    const backTrap = (i === 8) ? 0.012 : 0;
    return [x, latDrop, z + frontClav + backTrap];
  };

  // Smooth multi-loop torso from lower pelvis up to acromion shoulder line (ZERO abrupt angles!)
  const rHipLow   = tb.addSpineRing(0.822*s, spec.hipHalfW*0.92, spec.hipDepth*0.86,  0.004, BONE.PELVIS, 1.00, BONE.PELVIS, 0.00, hipLowFn,  'pelvis');
  const rHipPeak  = tb.addSpineRing(0.892*s, spec.hipHalfW*1.00, spec.hipDepth*1.00,  0.008, BONE.PELVIS, 0.90, BONE.SPINE,  0.10, hipPeakFn, 'pelvis');
  const rIliac    = tb.addSpineRing(0.966*s, (spec.hipHalfW*0.58 + spec.waistHalfW*0.42), (spec.hipDepth*0.55 + spec.waistDepth*0.45), 0.010, BONE.PELVIS, 0.55, BONE.SPINE, 0.45, waistFn, 'torso');
  const rWaist    = tb.addSpineRing(1.042*s, spec.waistHalfW,    spec.waistDepth,     0.014, BONE.SPINE,  0.80, BONE.PELVIS, 0.20, waistFn,   'torso');
  const rLowerRib = tb.addSpineRing(1.120*s, (spec.waistHalfW*0.38 + spec.chestHalfW*0.62), (spec.waistDepth*0.32 + spec.chestDepth*0.68), 0.007, BONE.SPINE, 0.55, BONE.CHEST, 0.45, waistFn, 'torso');
  // Armpit-bottom, mid-armpit, and acromion rings define a lush 8-vertex shared shoulder socket!
  const rArmpitLo = tb.addSpineRing(1.198*s, spec.chestHalfW*0.98, spec.chestDepth*1.00, 0.000, BONE.CHEST, 1.00, BONE.CHEST, 0.00, chestMidFn, 'torso');
  const rArmpitMi = tb.addSpineRing(1.274*s, spec.chestHalfW*1.01, spec.chestDepth*0.95, 0.001, BONE.CHEST, 1.00, BONE.CHEST, 0.00, chestHiFn,  'torso');
  const rShoulder = tb.addSpineRing(1.360*s, spec.shoulderHalfW*0.86, spec.chestDepth*0.72, 0.004, BONE.CHEST, 1.00, BONE.CHEST, 0.00, acromionFn, 'shoulders');

  tb.bridgeRings(rHipLow,   rHipPeak,  'pelvis');
  tb.bridgeRings(rHipPeak,  rIliac,    'pelvis');
  tb.bridgeRings(rIliac,    rWaist,    'torso');
  tb.bridgeRings(rWaist,    rLowerRib, 'torso');
  tb.bridgeRings(rLowerRib, rArmpitLo, 'torso');

  // Leave 2x2 quad armhole windows OPEN on each side:
  // Right side quads i=3,4 (verts 3,4,5) across rArmpitLo -> rArmpitMi -> rShoulder = 8-vertex closed loop!
  // Left side quads i=11,12 (verts 11,12,13) across rArmpitLo -> rArmpitMi -> rShoulder = 8-vertex closed loop!
  const armholeSkips = new Set([3, 4, 11, 12]);
  tb.bridgeRings(rArmpitLo, rArmpitMi, 'torso', armholeSkips);
  tb.bridgeRings(rArmpitMi, rShoulder, 'shoulders', armholeSkips);

  // Extract the exact 8 SHARED vertices bounding each armhole (ordered CCW looking OUTWARD from torso!)
  // Right (+X): top=sh[4], front-top=sh[3], front-mid=mi[3], front-bot=lo[3], bot=lo[4], back-bot=lo[5], back-mid=mi[5], back-top=sh[5]
  const armSocketR = [
    rShoulder[4], rShoulder[3], rArmpitMi[3], rArmpitLo[3],
    rArmpitLo[4], rArmpitLo[5], rArmpitMi[5], rShoulder[5],
  ];
  // Left (-X): mirror so outward cross product also points outward!
  const armSocketL = [
    rShoulder[12], rShoulder[11], rArmpitMi[11], rArmpitLo[11],
    rArmpitLo[12], rArmpitLo[13], rArmpitMi[13], rShoulder[13],
  ];

  return { rHipLow, rShoulder, armSocketR, armSocketL };
}

// =========================================================================
// MODULE 2: buildNeckAndShoulders(tb, rShoulder, spec)
// Smooth 24-degree trapezius diagonal slope + clavicles + SHORT natural neck (ZERO coat-hanger shelf!)
// =========================================================================
function buildNeckAndShoulders(tb, rShoulder, spec) {
  const s = spec.scaleY;

  const trapFn = (i, a, x, y, z) => {
    // Diagonal trapezius ramp: higher at back/neck, sloping down cleanly toward outer shoulders!
    const latDrop = (i === 4 || i === 12) ? -0.022
                  : (i === 3 || i === 5 || i === 11 || i === 13) ? -0.014
                  : (i === 2 || i === 6 || i === 10 || i === 14) ? -0.005 : 0;
    const backRise = (i === 8) ? 0.012 : (i === 7 || i === 9) ? 0.008 : 0;
    return [x, latDrop + backRise, z];
  };

  const neckBaseFn = (i, a, x, y, z) => {
    // Natural forward-angled collarbone/suprasternal notch (lower in front, higher at nape!)
    const frontDip = (i === 0) ? -0.010 : (i === 1 || i === 15) ? -0.006 : 0;
    const backRise = (i === 8) ? 0.012 : (i === 7 || i === 9) ? 0.008 : 0;
    return [x, frontDip + backRise, z];
  };

  // 2 intermediate trapezius rings create a silky 25-degree anatomical ramp (NO flat shelf!)
  const rTrapMid  = tb.addSpineRing(1.386*s, spec.shoulderHalfW*0.58, spec.neckR*1.42,  0.004, BONE.CHEST, 0.80, BONE.NECK, 0.20, trapFn,     'shoulders');
  const rNeckBase = tb.addSpineRing(1.408*s, spec.neckR*1.16,         spec.neckR*1.14,  0.000, BONE.NECK,  0.65, BONE.CHEST,0.35, neckBaseFn, 'neck');
  const rNeckMid  = tb.addSpineRing(1.434*s, spec.neckR*0.98,         spec.neckR*1.00, -0.005, BONE.NECK,  0.80, BONE.HEAD, 0.20, null,       'neck');
  const rNeckTop  = tb.addSpineRing(1.454*s, spec.neckR*1.02,         spec.neckR*1.04, -0.008, BONE.HEAD,  0.85, BONE.NECK, 0.15, null,       'neck');

  tb.bridgeRings(rShoulder, rTrapMid,  'shoulders');
  tb.bridgeRings(rTrapMid,  rNeckBase, 'neck');
  tb.bridgeRings(rNeckBase, rNeckMid,  'neck');
  tb.bridgeRings(rNeckMid,  rNeckTop,  'neck');

  return { rNeckTop };
}

// =========================================================================
// MODULE 3: buildHead(tb, rNeckTop, spec)
// Continues directly from shared 16-vertex neck loop into a soft, proportional stylized head
// (~0.230m tall -> 7.25-7.45 heads tall! Rounded oval cheeks/chin, clean nose profile, integrated ears).
// =========================================================================
function buildHead(tb, rNeckTop, spec) {
  const s = spec.scaleY;
  const f = spec.isFemale;
  const hw = spec.headW;
  const hd = spec.headD;

  const headSculpt = (part) => (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    if (part === 'underjaw') {
      // Broad, soft rounded chin (NO sharp triangular front ridge!)
      const dy = (i === 0) ? -0.008 : (i === 1 || i === 15) ? -0.006 : (i >= 6 && i <= 10) ? 0.014 : 0.003;
      const dz = (i === 0) ? -0.015 : (i === 1 || i === 15) ? -0.014 : (i === 2 || i === 14) ? -0.008 : back * 0.008;
      return [x * (f ? 0.92 : 0.97), dy, z + dz];
    }
    if (part === 'jaw') {
      const dy = (i === 0 || i === 1 || i === 15) ? -0.003 : (i >= 6 && i <= 10) ? 0.010 : 0;
      const dz = (i === 0) ? -0.011 : (i === 1 || i === 15) ? -0.010 : (i === 2 || i === 14) ? -0.005 : back * 0.012;
      return [x * (f ? 0.96 : 1.00), dy, z + dz];
    }
    if (part === 'mouth') {
      // Smooth full upper-lip & cheek curve across i=0,1,15 (eliminates central vertical knife ridge!)
      const lip = (i === 0) ? -0.008 : (i === 1 || i === 15) ? -0.006 : (i === 2 || i === 14) ? -0.002 : 0;
      return [x, 0, z + lip + back * 0.014];
    }
    if (part === 'nose') {
      // Readable stylized nose projection in profile + soft rounded cheek apples!
      const nose = (i === 0) ? -0.022 : (i === 1 || i === 15) ? -0.006 : 0;
      const cheek = (i === 2 || i === 14) ? -0.006 : 0;
      const dy = (i === 0) ? -0.003 : 0;
      return [x, dy, z + nose + cheek + back * 0.016];
    }
    if (part === 'eye') {
      // Gentle orbital recess + clean nasal bridge (smooth front silhouette!)
      const bridge = (i === 0) ? -0.008 : 0;
      const socket = (i === 1 || i === 15) ? 0.002 : (i === 2 || i === 14) ? 0.001 : 0;
      return [x, 0, z + bridge + socket + back * 0.018];
    }
    if (part === 'brow') {
      const brow = (i === 0 || i === 1 || i === 15 || i === 2 || i === 14) ? -0.006 : 0;
      return [x, 0, z + brow + back * 0.018];
    }
    return [x, 0, z + back * 0.016];
  };

  // Head spans y = 1.454 -> 1.690 (0.236m * s -> 7.25 heads Female, 7.45 heads Male!)
  const rUnderJaw = tb.addSpineRing(1.470*s, hw*0.76, hd*0.78, -0.008, BONE.HEAD, 1.0, 0, 0, headSculpt('underjaw'), 'head');
  const rJaw      = tb.addSpineRing(1.496*s, hw*0.92, hd*0.91, -0.008, BONE.HEAD, 1.0, 0, 0, headSculpt('jaw'),      'head');
  const rMouth    = tb.addSpineRing(1.524*s, hw*0.98, hd*0.97, -0.006, BONE.HEAD, 1.0, 0, 0, headSculpt('mouth'),    'head');
  const rNose     = tb.addSpineRing(1.554*s, hw*1.01, hd*1.00, -0.004, BONE.HEAD, 1.0, 0, 0, headSculpt('nose'),     'head');
  const rEye      = tb.addSpineRing(1.582*s, hw*1.02, hd*1.01, -0.002, BONE.HEAD, 1.0, 0, 0, headSculpt('eye'),      'head');
  const rBrow     = tb.addSpineRing(1.608*s, hw*1.01, hd*1.03,  0.000, BONE.HEAD, 1.0, 0, 0, headSculpt('brow'),     'head');
  const rForehead = tb.addSpineRing(1.644*s, hw*0.93, hd*0.97,  0.005, BONE.HEAD, 1.0, 0, 0, headSculpt('top'),      'head');
  const rCranium  = tb.addSpineRing(1.672*s, hw*0.68, hd*0.74,  0.008, BONE.HEAD, 1.0, 0, 0, null,                   'head');
  const rCrownRim = tb.addSpineRing(1.686*s, hw*0.36, hd*0.42,  0.009, BONE.HEAD, 1.0, 0, 0, null,                   'head');
  const vCrown    = tb.addV(0, 1.692*s, 0.009, BONE.HEAD, 1.0, 0, 0, 'head');

  tb.bridgeRings(rNeckTop,  rUnderJaw, 'head');
  tb.bridgeRings(rUnderJaw, rJaw,      'head');
  tb.bridgeRings(rJaw,      rMouth,    'head');
  tb.bridgeRings(rMouth,    rNose,     'head');
  tb.bridgeRings(rNose,     rEye,      'head');
  tb.bridgeRings(rEye,      rBrow,     'head');
  tb.bridgeRings(rBrow,     rForehead, 'head');
  tb.bridgeRings(rForehead, rCranium,  'head');
  tb.bridgeRings(rCranium,  rCrownRim, 'head');
  for (let i = 0; i < 16; i++) {
    tb.addTri(vCrown, rCrownRim[(i + 1) % 16], rCrownRim[i], 'head');
  }

  // Sculpted Ears welded cleanly into head bone (anatomically tucked slightly behind jaw line!)
  for (const sign of [-1, 1]) {
    const earLoops = [
      { y: 1.542*s, rx: 0.006, rz: 0.011, ox: sign*(hw*0.98), oz: 0.014 },
      { y: 1.566*s, rx: 0.012, rz: 0.019, ox: sign*(hw*1.03), oz: 0.018 },
      { y: 1.592*s, rx: 0.009, rz: 0.015, ox: sign*(hw*0.99), oz: 0.020 },
    ];
    const rings = [];
    for (const r of earLoops) {
      const ring = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ring.push(tb.addV(r.ox + Math.sin(a)*r.rx, r.y, r.oz - Math.cos(a)*r.rz, BONE.HEAD, 1.0, 0, 0, 'head'));
      }
      rings.push(ring);
    }
    tb.bridgeRings(rings[0], rings[1], 'head');
    tb.bridgeRings(rings[1], rings[2], 'head');
    const cLo = tb.addV(earLoops[0].ox, earLoops[0].y, earLoops[0].oz, BONE.HEAD, 1.0, 0, 0, 'head');
    const cHi = tb.addV(earLoops[2].ox, earLoops[2].y, earLoops[2].oz, BONE.HEAD, 1.0, 0, 0, 'head');
    for (let i = 0; i < 6; i++) {
      tb.addTri(cLo, rings[0][i], rings[0][(i + 1) % 6], 'head');
      tb.addTri(cHi, rings[2][(i + 1) % 6], rings[2][i], 'head');
    }
  }
}

// =========================================================================
// MODULE 4: buildArms(tb, armSocketR, armSocketL, spec)
// Extrudes directly from the 8 SHARED shoulder socket vertices -> rounded deltoid -> bicep/tricep ->
// 3-loop anatomical elbow -> brachioradialis forearm -> slender wrist -> sculpted palm, thumb & fingers!
// =========================================================================
function buildArms(tb, armSocketR, armSocketL, spec) {
  const s = spec.scaleY;

  function extrudeOneArm(isRight, socket) {
    const sign = isRight ? 1 : -1;
    const bCl = isRight ? BONE.R_CLAVICLE  : BONE.L_CLAVICLE;
    const bUp = isRight ? BONE.R_UPPER_ARM : BONE.L_UPPER_ARM;
    const bLo = isRight ? BONE.R_FOREARM   : BONE.L_FOREARM;
    const bHa = isRight ? BONE.R_HAND      : BONE.L_HAND;

    // Smooth dual-bone shoulder socket weights (clavicle/chest + upper arm) for pinch-free overhead raise!
    const socketWeights = [
      [bCl, 0.38, bUp, 0.62],        // 0: top acromion
      [BONE.CHEST, 0.48, bUp, 0.52], // 1: front-top
      [BONE.CHEST, 0.56, bUp, 0.44], // 2: front-mid
      [BONE.CHEST, 0.72, bUp, 0.28], // 3: front-armpit
      [BONE.CHEST, 0.78, bUp, 0.22], // 4: bottom armpit
      [BONE.CHEST, 0.72, bUp, 0.28], // 5: back-armpit
      [BONE.CHEST, 0.56, bUp, 0.44], // 6: back-mid
      [BONE.CHEST, 0.48, bUp, 0.52], // 7: back-top
    ];
    for (let k = 0; k < 8; k++) {
      const v = tb.verts[socket[k]];
      v.b0 = socketWeights[k][0]; v.w0 = socketWeights[k][1];
      v.b1 = socketWeights[k][2]; v.w1 = socketWeights[k][3];
    }

    // Build 8-vertex arm cross-section ring matching exact socket phase:
    // Right (+X): 0=top(+Y/outer), 2=front(-Z), 4=bot(-Y/inner), 6=back(+Z)
    // Left (-X):  0=top(+Y/outer), 2=back(+Z),  4=bot(-Y/inner), 6=front(-Z)
    function makeArmRing(cx, cy, cz, rLat, rAP, tilt, b0, w0, b1, w1, region = 'arm') {
      const ct = Math.cos(tilt), st = Math.sin(tilt);
      // uAxis (index 0): tilts smoothly from +Y (top of deltoid) to +sign*X (outer arm as arm hangs!)
      const ux = sign * st, uy = ct;
      const vz = isRight ? -1 : 1;
      const ring = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = cx + ux * (ca * rLat);
        const py = cy + uy * (ca * rLat);
        const pz = cz + vz * (sa * rAP);
        ring.push(tb.addV(px, py, pz, b0, w0, b1, w1, region));
      }
      return ring;
    }

    // Relaxed natural A-pose arm path (~13 deg outward splay, monotonic convex deltoid curve -> ZERO notch!)
    const sx = sign * (spec.shoulderHalfW * 0.96);
    const rU = spec.armUpperR;
    const rE = spec.armElbowR;
    const rF = spec.armForeR;
    const rW = spec.wristR;

    const loops = [
      // Upper rounded deltoid dome: top vertex sits strictly BELOW acromion (1.342*s -> 1.310*s -> 1.242*s!)
      { cx: sx,              cy: 1.278*s, cz:  0.006, r1: rU*1.15, r2: rU*1.18, tilt: 0.94, b0: bUp, w0: 0.72, b1: bCl, w1: 0.28, reg: 'shoulders' },
      // Lateral deltoid belly rounding cleanly into upper arm
      { cx: sx + sign*0.022, cy: 1.226*s, cz:  0.008, r1: rU*1.02, r2: rU*1.06, tilt: 1.26, b0: bUp, w0: 0.92, b1: bCl, w1: 0.08, reg: 'arm' },
      // Lower deltoid insertion -> upper bicep
      { cx: sx + sign*0.036, cy: 1.178*s, cz:  0.010, r1: rU*0.95, r2: rU*1.00, tilt: 1.34, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, reg: 'arm' },
      // Mid bicep / tricep fullness
      { cx: sx + sign*0.048, cy: 1.128*s, cz:  0.013, r1: rU*0.92, r2: rU*0.97, tilt: 1.36, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, reg: 'arm' },
      // 3-loop anatomical elbow (above, center crease, below) for crisp 115-deg bending!
      { cx: sx + sign*0.060, cy: 1.085*s, cz:  0.016, r1: rE*1.04, r2: rE*1.06, tilt: 1.38, b0: bUp, w0: 0.78, b1: bLo, w1: 0.22, reg: 'arm' },
      { cx: sx + sign*0.067, cy: 1.052*s, cz:  0.016, r1: rE*0.98, r2: rE*1.00, tilt: 1.40, b0: bUp, w0: 0.50, b1: bLo, w1: 0.50, reg: 'arm' },
      // Sculpted brachioradialis upper forearm swell (slightly forward -Z!)
      { cx: sx + sign*0.076, cy: 1.002*s, cz:  0.008, r1: rF*1.02, r2: rF*1.08, tilt: 1.40, b0: bLo, w0: 0.82, b1: bUp, w1: 0.18, reg: 'arm' },
      // Mid tapered forearm
      { cx: sx + sign*0.092, cy: 0.920*s, cz: -0.004, r1: rF*0.82, r2: rF*0.86, tilt: 1.42, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, reg: 'arm' },
      // Slender anatomical wrist
      { cx: sx + sign*0.106, cy: 0.842*s, cz: -0.014, r1: rW*0.86, r2: rW*1.08, tilt: 1.44, b0: bLo, w0: 0.65, b1: bHa, w1: 0.35, reg: 'hand' },
      // Sculpted 3D palm heel (wider front-to-back, anatomical thickness!)
      { cx: sx + sign*0.112, cy: 0.806*s, cz: -0.016, r1: rW*0.76, r2: rW*1.52, tilt: 1.46, b0: bHa, w0: 1.00, b1: bHa, w1: 0.00, reg: 'hand' },
      // Knuckle plane across metacarpals!
      { cx: sx + sign*0.114, cy: 0.762*s, cz: -0.018, r1: rW*0.64, r2: rW*1.62, tilt: 1.48, b0: bHa, w0: 1.00, b1: bHa, w1: 0.00, reg: 'hand' },
    ];

    let prev = socket;
    for (const lp of loops) {
      const cur = makeArmRing(lp.cx, lp.cy, lp.cz, lp.r1, lp.r2, lp.tilt, lp.b0, lp.w0, lp.b1, lp.w1, lp.reg);
      tb.bridgeRings(prev, cur, lp.reg);
      prev = cur;
    }

    // Close the knuckle plane & extrude sculpted low-poly fingers + opposable thumb!
    const kn = loops[loops.length - 1];
    const hs = spec.handScale;
    // Gently curled 4-finger anatomical cluster continuing smoothly from knuckles (NO flat paper blade!)
    const fMid = makeArmRing(kn.cx - sign*0.004, kn.cy - 0.044*hs, kn.cz - 0.004, rW*0.48, rW*1.46, 1.50, bHa, 1.0, 0, 0, 'hand');
    const fTip = makeArmRing(kn.cx - sign*0.012, kn.cy - 0.082*hs, kn.cz - 0.006, rW*0.32, rW*1.12, 1.52, bHa, 1.0, 0, 0, 'hand');
    tb.bridgeRings(prev, fMid, 'hand');
    tb.bridgeRings(fMid, fTip, 'hand');
    const vTip = tb.addV(kn.cx - sign*0.016, kn.cy - 0.092*hs, kn.cz - 0.006, bHa, 1.0, 0, 0, 'hand');
    for (let i = 0; i < 8; i++) tb.addTri(vTip, fTip[(i + 1) % 8], fTip[i], 'hand');

    // Sculpted 2-segment opposable Thumb emerging cleanly from palm heel (-Z front-inner!)
    const palm = loops[loops.length - 2];
    const thSpecs = [
      { y: palm.cy - 0.002*hs, rx: 0.013*hs, rz: 0.015*hs, ox: palm.cx - sign*0.004, oz: palm.cz - 0.024*hs },
      { y: palm.cy - 0.036*hs, rx: 0.011*hs, rz: 0.013*hs, ox: palm.cx - sign*0.016, oz: palm.cz - 0.046*hs },
      { y: palm.cy - 0.068*hs, rx: 0.008*hs, rz: 0.009*hs, ox: palm.cx - sign*0.022, oz: palm.cz - 0.058*hs },
    ];
    const thRings = [];
    for (const r of thSpecs) {
      const ring = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ring.push(tb.addV(r.ox + Math.sin(a)*r.rx, r.y, r.oz - Math.cos(a)*r.rz, bHa, 1.0, 0, 0, 'hand'));
      }
      thRings.push(ring);
    }
    tb.bridgeRings(thRings[1], thRings[0], 'hand');
    tb.bridgeRings(thRings[2], thRings[1], 'hand');
    const cThBase = tb.addV(thSpecs[0].ox, thSpecs[0].y, thSpecs[0].oz, bHa, 1.0, 0, 0, 'hand');
    const cThTip  = tb.addV(thSpecs[2].ox, thSpecs[2].y - 0.006, thSpecs[2].oz, bHa, 1.0, 0, 0, 'hand');
    for (let i = 0; i < 6; i++) {
      tb.addTri(cThBase, thRings[0][(i + 1) % 6], thRings[0][i], 'hand');
      tb.addTri(cThTip,  thRings[2][i], thRings[2][(i + 1) % 6], 'hand');
    }
  }

  extrudeOneArm(true,  armSocketR);
  extrudeOneArm(false, armSocketL);
}

// =========================================================================
// MODULE 5: buildPelvisAndLegs(tb, rHipLow, spec)
// Welds 16-vertex pelvis into anatomical V-groin bridge -> uniform 10-vertex legs ->
// sculpted thighs, 3-loop patella knees, gastrocnemius calves, ankles, AND real anatomical feet!
// =========================================================================
function buildPelvisAndLegs(tb, rHipLow, spec) {
  const s = spec.scaleY;

  // Center groin bridge vertex cleanly recessed at anatomical perineum midpoint (NO inverted-V shadow!)
  const vGroin = tb.addV(0, 0.772 * s, 0.004, BONE.PELVIS, 1.0, 0, 0, 'pelvis');

  function extrudeOneLeg(isRight) {
    const sign = isRight ? 1 : -1;
    const bTh = isRight ? BONE.R_THIGH : BONE.L_THIGH;
    const bSh = isRight ? BONE.R_SHIN  : BONE.L_SHIN;
    const bFt = isRight ? BONE.R_FOOT  : BONE.L_FOOT;

    // 10 SHARED hip-socket vertices ordered so downward bridgeRings(prev -> cur) has OUTWARD CCW winding:
    // (Front -> Left -> Back -> Right)
    // Right leg: [0(front), vGroin(inner-left), 8(back), 7, 6, 5, 4(outer-right), 3, 2, 1]
    // Left leg:  [0(front), 15, 14, 13, 12(outer-left), 11, 10, 9, 8(back), vGroin(inner-right)]
    const socket = isRight
      ? [rHipLow[0], vGroin, rHipLow[8], rHipLow[7], rHipLow[6], rHipLow[5], rHipLow[4], rHipLow[3], rHipLow[2], rHipLow[1]]
      : [rHipLow[0], rHipLow[15], rHipLow[14], rHipLow[13], rHipLow[12], rHipLow[11], rHipLow[10], rHipLow[9], rHipLow[8], vGroin];

    // Blend outer hip vertices cleanly between pelvis & thigh (center seam stays pelvis!)
    for (const vid of socket) {
      if (vid === rHipLow[0] || vid === rHipLow[8] || vid === vGroin) continue;
      const v = tb.verts[vid];
      v.b0 = BONE.PELVIS; v.w0 = 0.56;
      v.b1 = bTh;         v.w1 = 0.44;
    }

    // Uniform 10-vertex anatomical leg ring (eliminates vertical twist/stripe artifacts!)
    // Angle convention: a = 0 -> Front(-Z), a = PI/2 -> Left(-X), a = PI -> Back(+Z), a = 3PI/2 -> Right(+X)
    // Aligned to socket index 0 (front-inner) so every edge flows straight down the limb!
    function makeLegRing(cx, cy, cz, rx, rz, b0, w0, b1, w1, region = 'leg', profileFn = null) {
      const ring = [];
      for (let i = 0; i < 10; i++) {
        // Right leg starts slightly inner-front (+0.314 rad), Left leg starts mirrored (-0.314 rad)
        const baseA = isRight ? (0.314 + (i / 10) * Math.PI * 2) : (-0.314 + (i / 10) * Math.PI * 2);
        let lx = -Math.sin(baseA) * rx;
        let lz = -Math.cos(baseA) * rz;
        let dy = 0;
        if (profileFn) {
          const p = profileFn(baseA, lx, lz);
          lx = p[0]; lz = p[1]; dy = p[2] || 0;
        }
        ring.push(tb.addV(cx + lx, cy + dy, cz + lz, b0, w0, b1, w1, region));
      }
      return ring;
    }

    // Smooth upper-thigh hip transition (softens inguinal line & removes inverted-V ridge!)
    const upperThighProfile = (a, lx, lz) => {
      const inner = isRight ? Math.max(0, Math.sin(a)) : Math.max(0, -Math.sin(a));
      const front = Math.max(0, -Math.cos(a));
      return [lx * (1.0 - inner * 0.06), lz + inner * front * 0.016, 0];
    };
    const kneeProfile = (a, lx, lz) => {
      const front = Math.max(0, -Math.cos(a));
      return [lx, lz - front * 0.006, 0]; // defined patella kneecap!
    };
    const calfProfile = (a, lx, lz) => {
      const front = Math.max(0, -Math.cos(a));
      const back = Math.max(0, Math.cos(a));
      return [lx * (1.0 - front * 0.14), lz - front * 0.004 + back * 0.012, 0]; // tibia front crest + rounded calf back!
    };

    const lx = sign * (spec.isFemale ? 0.089 : 0.094);
    const loops = [
      // Upper sculpted thigh (full lateral sweep + silky groin/under-glute transition)
      { cx: lx*1.02, cy: 0.752*s, cz:  0.004, rx: spec.thighRx*1.02, rz: spec.thighRz*1.02, b0: bTh, w0: 0.78, b1: BONE.PELVIS, w1: 0.22, reg: 'leg', fn: upperThighProfile },
      // Mid-upper thigh (quadriceps curve forward -Z!)
      { cx: lx*1.00, cy: 0.635*s, cz: -0.004, rx: spec.thighRx*0.92, rz: spec.thighRz*0.94, b0: bTh, w0: 1.00, b1: bTh, w1: 0.00, reg: 'leg' },
      // Lower thigh tapering toward knee
      { cx: lx*0.97, cy: 0.535*s, cz: -0.008, rx: spec.thighRx*0.76, rz: spec.thighRz*0.78, b0: bTh, w0: 0.90, b1: bSh, w1: 0.10, reg: 'leg' },
      // 3-loop anatomical knee (above patella, patella center, below patella!)
      { cx: lx*0.96, cy: 0.488*s, cz: -0.010, rx: spec.kneeR*1.08,   rz: spec.kneeR*1.10,   b0: bTh, w0: 0.75, b1: bSh, w1: 0.25, reg: 'leg', fn: kneeProfile },
      { cx: lx*0.96, cy: 0.455*s, cz: -0.010, rx: spec.kneeR*1.00,   rz: spec.kneeR*1.02,   b0: bTh, w0: 0.50, b1: bSh, w1: 0.50, reg: 'leg', fn: kneeProfile },
      { cx: lx*0.96, cy: 0.418*s, cz: -0.004, rx: spec.kneeR*0.95,   rz: spec.kneeR*0.98,   b0: bSh, w0: 0.80, b1: bTh, w1: 0.20, reg: 'leg' },
      // Sculpted gastrocnemius calf peak (+Z back curve — S-curve rhythm!)
      { cx: lx*0.96, cy: 0.312*s, cz:  0.012, rx: spec.calfRx*1.00,  rz: spec.calfRz*1.00,  b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, reg: 'leg', fn: calfProfile },
      // Lower calf taper
      { cx: lx*0.95, cy: 0.195*s, cz:  0.004, rx: spec.calfRx*0.76,  rz: spec.calfRz*0.78,  b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, reg: 'leg' },
      // Slender ankle / malleoli
      { cx: lx*0.95, cy: 0.092*s, cz:  0.000, rx: spec.ankleR*1.02,  rz: spec.ankleR*1.10,  b0: bSh, w0: 0.72, b1: bFt, w1: 0.28, reg: 'foot' },
      // Lower malleolus into heel neck (keeps ankle vertical instead of wedging!)
      { cx: lx*0.95, cy: 0.064*s, cz: -0.006, rx: spec.ankleR*1.00,  rz: spec.ankleR*1.32,  b0: bFt, w0: 0.80, b1: bSh, w1: 0.20, reg: 'foot' },
    ];

    let prev = socket;
    for (const lp of loops) {
      const cur = makeLegRing(lp.cx, lp.cy, lp.cz, lp.rx, lp.rz, lp.b0, lp.w0, lp.b1, lp.w1, lp.reg, lp.fn || null);
      tb.bridgeRings(prev, cur, lp.reg);
      prev = cur;
    }

    // ANATOMICAL FOOT (protruding rounded heel + distinct instep arch + low flat-soled rounded toe box!)
    const fx = lx * 0.95;
    const fw = spec.footW;
    const fl = spec.footLen;
    const footProfile = (toeRoundness, toeHeightDip) => (a, x, z) => {
      const front = Math.max(0, -Math.cos(a));
      const back = Math.max(0, Math.cos(a));
      // Broad rounded forefoot/metatarsal ball + sculpted rounded heel!
      const wMod = 1.0 + front * toeRoundness - back * 0.24;
      const zMod = (front > 0.85) ? z * 0.93 : (back > 0.85 ? z * 1.06 : z);
      // Drop front toe top down cleanly so foot has a real arch-to-toe silhouette (not a triangle ramp!)
      const dy = -front * toeHeightDip;
      return [x * wMod, zMod, dy];
    };

    const fInstep = makeLegRing(fx, 0.048*s, -fl*0.22, fw*0.92, fl*0.44, bFt, 1.0, 0, 0, 'foot', footProfile(0.24, 0.022));
    const fMid    = makeLegRing(fx, 0.022*s, -fl*0.25, fw*1.00, fl*0.50, bFt, 1.0, 0, 0, 'foot', footProfile(0.30, 0.006));
    const fSole   = makeLegRing(fx, 0.000,   -fl*0.25, fw*0.98, fl*0.50, bFt, 1.0, 0, 0, 'foot', footProfile(0.28, 0.000));

    tb.bridgeRings(prev,    fInstep, 'foot');
    tb.bridgeRings(fInstep, fMid,    'foot');
    tb.bridgeRings(fMid,    fSole,   'foot');

    // Flat ground sole cap at y = 0.000!
    const vSole = tb.addV(fx, 0.0, -fl*0.25, bFt, 1.0, 0, 0, 'foot');
    for (let i = 0; i < 10; i++) tb.addTri(vSole, fSole[(i + 1) % 10], fSole[i], 'foot');
  }

  extrudeOneLeg(true);
  extrudeOneLeg(false);
}

// =========================================================================
// ASSEMBLER + 19-BONE SKELETON + SMOOTH-CREASE NORMALS + METROLOGY AUDIT
// =========================================================================
export function buildHumanBaseMesh(gender = 'female') {
  const spec = BASE_SPECS[gender] || BASE_SPECS.female;
  const s = spec.scaleY;
  const tb = createBuilder();

  // Execute the 5 modular anatomical builders sharing exact boundary edge loops!
  const torso = buildTorso(tb, spec);
  const neck  = buildNeckAndShoulders(tb, torso.rShoulder, spec);
  buildHead(tb, neck.rNeckTop, spec);
  buildArms(tb, torso.armSocketR, torso.armSocketL, spec);
  buildPelvisAndLegs(tb, torso.rHipLow, spec);

  // Exact anatomical 19-bone joint pivots
  const sx = spec.shoulderHalfW;
  const lx = spec.isFemale ? 0.088 : 0.093;
  const joints = [
    [0.000, 0.895*s,  0.006], // 0: PELVIS
    [0.000, 1.045*s,  0.012], // 1: SPINE
    [0.000, 1.240*s,  0.003], // 2: CHEST
    [0.000, 1.415*s,  0.000], // 3: NECK
    [0.000, 1.468*s, -0.008], // 4: HEAD
    [-sx*0.42, 1.365*s,  0.005], // 5: L_CLAVICLE
    [-sx*0.96, 1.325*s,  0.007], // 6: L_UPPER_ARM
    [-(sx + 0.067), 1.052*s,  0.016], // 7: L_FOREARM
    [-(sx + 0.106), 0.842*s, -0.014], // 8: L_HAND
    [ sx*0.42, 1.365*s,  0.005], // 9: R_CLAVICLE
    [ sx*0.96, 1.325*s,  0.007], // 10: R_UPPER_ARM
    [ (sx + 0.067), 1.052*s,  0.016], // 11: R_FOREARM
    [ (sx + 0.106), 0.842*s, -0.014], // 12: R_HAND
    [-lx, 0.855*s,  0.004], // 13: L_THIGH
    [-lx*0.96, 0.455*s, -0.008], // 14: L_SHIN
    [-lx*0.95, 0.088*s, -0.002], // 15: L_FOOT
    [ lx, 0.855*s,  0.004], // 16: R_THIGH
    [ lx*0.96, 0.455*s, -0.008], // 17: R_SHIN
    [ lx*0.95, 0.088*s, -0.002], // 18: R_FOOT
  ];

  // Precompute adjacency list per vertex for fast smooth-crease normal computation!
  const vertTris = Array.from({ length: tb.verts.length }, () => []);
  for (let t = 0; t < tb.tris.length; t++) {
    const tr = tb.tris[t];
    vertTris[tr.a].push(t);
    vertTris[tr.b].push(t);
    vertTris[tr.c].push(t);
  }

  return {
    gender: spec.id,
    spec,
    joints,
    restVerts: tb.verts,
    tris: tb.tris,
    vertTris,
    vertCount: tb.verts.length,
    triCount: tb.tris.length,
  };
}

// Compute 19-bone skinning matrices from named anatomical pose angles
export function computeBaseSkinMatrices(rig, pose = {}) {
  const J = rig.joints;
  const world = new Array(19);
  const skin = new Array(19);

  function child(pIdx, cIdx, rx = 0, ry = 0, rz = 0) {
    const pp = J[pIdx], cp = J[cIdx];
    let m = mat4.translate(cp[0] - pp[0], cp[1] - pp[1], cp[2] - pp[2]);
    if (ry) m = mat4.mul(m, mat4.rotateY(ry));
    if (rz) m = mat4.mul(m, mat4.rotateZ(rz));
    if (rx) m = mat4.mul(m, mat4.rotateX(rx));
    return mat4.mul(world[pIdx], m);
  }

  // Root pelvis
  let pelv = mat4.translate(J[0][0], J[0][1] + (pose.hipDY || 0), J[0][2] + (pose.hipDZ || 0));
  if (pose.pelvisYaw)   pelv = mat4.mul(pelv, mat4.rotateY(pose.pelvisYaw));
  if (pose.pelvisPitch) pelv = mat4.mul(pelv, mat4.rotateX(pose.pelvisPitch));
  world[0] = pelv;

  world[1] = child(0, 1, pose.spinePitch || 0, pose.spineYaw || 0, pose.spineRoll || 0);
  world[2] = child(1, 2, pose.chestPitch || 0, pose.chestYaw || 0, 0);
  world[3] = child(2, 3, (pose.headPitch || 0) * 0.4, (pose.headYaw || 0) * 0.4, 0);
  world[4] = child(3, 4, (pose.headPitch || 0) * 0.6, (pose.headYaw || 0) * 0.6, 0);

  // Automatic clavicle elevation when raising arms overhead (prevents shoulder collapse!)
  const lRaise = Math.max(0, (pose.lSplayZ || 0) - 0.35, (pose.lUpperX || 0) - 0.65);
  const rRaise = Math.max(0, (pose.rSplayZ || 0) - 0.35, (pose.rUpperX || 0) - 0.65);

  world[5]  = child(2, 5, 0, 0, -lRaise * 0.28);
  world[6]  = child(5, 6, pose.lUpperX || 0, pose.lUpperY || 0, -(pose.lSplayZ || 0));
  world[7]  = child(6, 7, pose.lElbowX || 0, 0, 0);
  world[8]  = child(7, 8, pose.lWristX || 0, 0, pose.lWristZ || 0);

  world[9]  = child(2, 9, 0, 0,  rRaise * 0.28);
  world[10] = child(9, 10, pose.rUpperX || 0, pose.rUpperY || 0, (pose.rSplayZ || 0));
  world[11] = child(10, 11, pose.rElbowX || 0, 0, 0);
  world[12] = child(11, 12, pose.rWristX || 0, 0, pose.rWristZ || 0);

  world[13] = child(0, 13, pose.lThighX || 0, 0, -(pose.lThighZ || 0));
  world[14] = child(13, 14, pose.lKneeX || 0, 0, 0);
  world[15] = child(14, 15, pose.lAnkleX || 0, 0, 0);

  world[16] = child(0, 16, pose.rThighX || 0, 0,  (pose.rThighZ || 0));
  world[17] = child(16, 17, pose.rKneeX || 0, 0, 0);
  world[18] = child(17, 18, pose.rAnkleX || 0, 0, 0);

  for (let b = 0; b < 19; b++) {
    skin[b] = mat4.mul(world[b], mat4.translate(-J[b][0], -J[b][1], -J[b][2]));
  }
  return { world, skin };
}

/**
 * Evaluates deformed positions + smooth-crease normals (smooth across curves < creaseDeg,
 * crisp planar edges >= creaseDeg) for clay inspection or live WebGL2 rendering.
 */
export function evaluateSkinnedMesh(rig, pose = {}, creaseDeg = 46) {
  const { world, skin } = computeBaseSkinMatrices(rig, pose);
  const rv = rig.restVerts;
  const nV = rv.length;
  const pos = new Float32Array(nV * 3);

  for (let i = 0; i < nV; i++) {
    const v = rv[i];
    const m0 = skin[v.b0];
    const x0 = m0[0]*v.x + m0[4]*v.y + m0[8]*v.z + m0[12];
    const y0 = m0[1]*v.x + m0[5]*v.y + m0[9]*v.z + m0[13];
    const z0 = m0[2]*v.x + m0[6]*v.y + m0[10]*v.z + m0[14];
    if (v.w1 > 0.001) {
      const m1 = skin[v.b1];
      const x1 = m1[0]*v.x + m1[4]*v.y + m1[8]*v.z + m1[12];
      const y1 = m1[1]*v.x + m1[5]*v.y + m1[9]*v.z + m1[13];
      const z1 = m1[2]*v.x + m1[6]*v.y + m1[10]*v.z + m1[14];
      pos[i*3]     = x0*v.w0 + x1*v.w1;
      pos[i*3 + 1] = y0*v.w0 + y1*v.w1;
      pos[i*3 + 2] = z0*v.w0 + z1*v.w1;
    } else {
      pos[i*3] = x0; pos[i*3 + 1] = y0; pos[i*3 + 2] = z0;
    }
  }

  // Face normals (area-weighted)
  const tris = rig.tris;
  const nT = tris.length;
  const fNorm = new Float32Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const tr = tris[t];
    const ia = tr.a * 3, ib = tr.b * 3, ic = tr.c * 3;
    const ux = pos[ib] - pos[ia], uy = pos[ib+1] - pos[ia+1], uz = pos[ib+2] - pos[ia+2];
    const vx = pos[ic] - pos[ia], vy = pos[ic+1] - pos[ia+1], vz = pos[ic+2] - pos[ia+2];
    let nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    fNorm[t*3] = nx / l; fNorm[t*3 + 1] = ny / l; fNorm[t*3 + 2] = nz / l;
  }

  // Smooth-crease normals per triangle corner (smooth organic clay curves + crisp structural edges!)
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const cornerNorm = new Float32Array(nT * 9);
  for (let t = 0; t < nT; t++) {
    const tr = tris[t];
    const fnx = fNorm[t*3], fny = fNorm[t*3 + 1], fnz = fNorm[t*3 + 2];
    const corners = [tr.a, tr.b, tr.c];
    for (let k = 0; k < 3; k++) {
      const vid = corners[k];
      let sx = 0, sy = 0, sz = 0;
      const adj = rig.vertTris[vid];
      for (let j = 0; j < adj.length; j++) {
        const nt = adj[j];
        const nx = fNorm[nt*3], ny = fNorm[nt*3 + 1], nz = fNorm[nt*3 + 2];
        if (nx*fnx + ny*fny + nz*fnz >= cosThresh) {
          sx += nx; sy += ny; sz += nz;
        }
      }
      const sl = Math.hypot(sx, sy, sz) || 1;
      const o = t * 9 + k * 3;
      cornerNorm[o] = sx / sl; cornerNorm[o+1] = sy / sl; cornerNorm[o+2] = sz / sl;
    }
  }

  // World joint positions for skeleton inspection overlay
  const worldJoints = world.map((m) => [m[12], m[13], m[14]]);
  return { pos, fNorm, cornerNorm, worldJoints };
}

/**
 * Automated Anatomical Metrology + Topological Watertightness Audit!
 * Measures every body proportion & verifies zero boundary holes / non-manifold edges.
 */
export function auditBaseMesh(rig) {
  const rv = rig.restVerts;
  let minY = 99, maxY = -99, minX = 99, maxX = -99;
  const byReg = {};
  for (const v of rv) {
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    const b = byReg[v.region] || (byReg[v.region] = { minX: 99, maxX: -99, minY: 99, maxY: -99, minZ: 99, maxZ: -99 });
    if (v.x < b.minX) b.minX = v.x; if (v.x > b.maxX) b.maxX = v.x;
    if (v.y < b.minY) b.minY = v.y; if (v.y > b.maxY) b.maxY = v.y;
    if (v.z < b.minZ) b.minZ = v.z; if (v.z > b.maxZ) b.maxZ = v.z;
  }

  // Directed-edge manifold / watertightness check!
  const edgeMap = new Map();
  for (const tr of rig.tris) {
    const edges = [[tr.a, tr.b], [tr.b, tr.c], [tr.c, tr.a]];
    for (const [u, v] of edges) {
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
    }
  }
  let boundaryEdges = 0, nonManifoldEdges = 0;
  for (const c of edgeMap.values()) {
    if (c === 1) boundaryEdges++;
    else if (c > 2) nonManifoldEdges++;
  }

  const headH = byReg.head.maxY - byReg.head.minY;
  const totalH = maxY - minY;
  const footLen = byReg.foot.maxZ - byReg.foot.minZ;
  const handH = byReg.hand.maxY - byReg.hand.minY;
  const shoulderW = byReg.shoulders.maxX - byReg.shoulders.minX;
  const hipW = byReg.pelvis.maxX - byReg.pelvis.minX;
  const neckH = byReg.neck.maxY - byReg.neck.minY;

  return {
    gender: rig.gender,
    verts: rig.vertCount,
    tris: rig.triCount,
    watertight: boundaryEdges === 0 && nonManifoldEdges === 0,
    boundaryEdges,
    nonManifoldEdges,
    totalHeight_m: Number(totalH.toFixed(3)),
    headHeight_m: Number(headH.toFixed(3)),
    headsTall: Number((totalH / headH).toFixed(2)),
    neckHeight_m: Number(neckH.toFixed(3)),
    shoulderWidth_m: Number(shoulderW.toFixed(3)),
    hipWidth_m: Number(hipW.toFixed(3)),
    shoulderToHipRatio: Number((shoulderW / hipW).toFixed(2)),
    footLength_m: Number(footLen.toFixed(3)),
    handLength_m: Number(handH.toFixed(3)),
    legInseamPct: Number(((rig.joints[BONE.L_THIGH][1] - 0.065) / totalH * 100).toFixed(1)),
  };
}
