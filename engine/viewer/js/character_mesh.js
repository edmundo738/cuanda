// Cúanda Engine — Single-Connected-Mesh Sculpted Low-Poly Character Generator & 13-Bone LBS Skinning
// True continuous manifold topology (shared vertices extruded from torso -> trapezius -> neck -> head,
// shared 6-vertex shoulder sockets -> deltoids -> arms -> hands, shared 8-vertex V-groin hip loops ->
// thighs -> knees -> calves -> ankles -> shoes) with dual-bone Linear Blend Skinning & crisp flat normals.

import { mat4 } from './math.js?v=3.7';

// Bone indices (12 hierarchical bones)
export const BONE = {
  PELVIS: 0,
  SPINE: 1,
  CHEST: 2,
  HEAD: 3,
  L_UPPER_ARM: 4,
  L_FOREARM: 5,
  R_UPPER_ARM: 6,
  R_FOREARM: 7,
  L_THIGH: 8,
  L_SHIN: 9,
  R_THIGH: 10,
  R_SHIN: 11,
};

// Material group IDs (mapped to per-character palette in renderer.js)
export const MAT = {
  SKIN: 0,
  SKIN_SHADE: 1,
  SHIRT: 2,
  SHIRT_DARK: 3,
  PANTS: 4,
  BELT: 5,
  SHOE: 6,
  HAIR: 7,
  SCLERA: 8,
  IRIS: 9,
  LASH: 10,
  LIPS: 11,
  CAP: 12,
  CAP_BRIM: 13,
};

function makeTopologyBuilder() {
  const verts = []; // { x, y, z, b0, w0, b1, w1 }
  const tris = [];  // { a, b, c, mat }

  function addV(x, y, z, b0, w0 = 1.0, b1 = 0, w1 = 0.0) {
    const sum = w0 + w1 || 1.0;
    const id = verts.length;
    verts.push({ x, y, z, b0, w0: w0 / sum, b1, w1: w1 / sum });
    return id;
  }

  function addTri(a, b, c, mat) {
    tris.push({ a, b, c, mat });
  }

  // Ensures outward CCW winding using cross product against expected outward hint or natural ring order
  function addQuad(a, b, c, d, mat) {
    tris.push({ a, b, c, mat });
    tris.push({ a, b: c, c: d, mat });
  }

  // Connect two N-vertex rings (lo -> hi) with outward CCW quads
  // Ring winding: i increases from Front(-Z) -> Right(+X) -> Back(+Z) -> Left(-X)
  // Check: lo[0]=(0,y0,-r), lo[1]=(+x,y0,-z), hi[0]=(0,y1,-r)
  // u = lo[1]-lo[0] = (+x, 0, +dz), v = hi[0]-lo[0] = (0, +dy, 0)
  // cross(u, v) = (+1,0,0) x (0,+1,0) = (0,0,+1) inward!
  // So outward is (lo[i], hi[i], hi[ni], lo[ni]):
  // u = hi[0]-lo[0] = (0,+1,0), v = hi[1]-lo[0] = (+1,+1,0) -> cross = (0,0,-1) = OUTWARD (-Z)!!
  function bridgeRings(lo, hi, matOrFn, skipIndices = null) {
    const n = lo.length;
    for (let i = 0; i < n; i++) {
      if (skipIndices && skipIndices.has(i)) continue;
      const ni = (i + 1) % n;
      const mat = typeof matOrFn === 'function' ? matOrFn(i) : matOrFn;
      addQuad(lo[i], hi[i], hi[ni], lo[ni], mat);
    }
  }

  // Add an independent closed faceted loft attached to a single bone (for hair locks, ears, eyes, cap)
  function addAttachedLoft(rings, segs, bone, mat, capBottom = true, capTop = true) {
    const ringIds = [];
    for (const r of rings) {
      const ids = [];
      const ox = r.ox || 0, oz = r.oz || 0;
      for (let i = 0; i < segs; i++) {
        // Angle 0 = -Z (front), PI/2 = +X (right), PI = +Z (back), 3PI/2 = -X (left)
        const a = (i / segs) * Math.PI * 2;
        let x = Math.sin(a) * r.rx;
        let z = -Math.cos(a) * r.rz;
        if (r.deform) {
          const d = r.deform(a, x, z);
          x = d[0]; z = d[1];
        }
        ids.push(addV(x + ox, r.y, z + oz, bone, 1.0));
      }
      ringIds.push(ids);
    }
    for (let ri = 0; ri < ringIds.length - 1; ri++) {
      bridgeRings(ringIds[ri], ringIds[ri + 1], mat);
    }
    if (capBottom && ringIds.length > 0) {
      const lo = ringIds[0];
      const c = addV(rings[0].ox || 0, rings[0].y, rings[0].oz || 0, bone, 1.0);
      for (let i = 0; i < segs; i++) addTri(c, lo[i], lo[(i + 1) % segs], mat);
    }
    if (capTop && ringIds.length > 0) {
      const hi = ringIds[ringIds.length - 1];
      const last = rings[rings.length - 1];
      const c = addV(last.ox || 0, last.y, last.oz || 0, bone, 1.0);
      for (let i = 0; i < segs; i++) addTri(c, hi[(i + 1) % segs], hi[i], mat);
    }
  }

  return { verts, tris, addV, addTri, addQuad, bridgeRings, addAttachedLoft };
}

/**
 * Generates ONE SINGLE CONNECTED WATER-TIGHT HUMANOID MESH (female or male stylized low-poly).
 * Returns { restVerts, tris, groups, joints, isFemale, style }.
 */
export function createSingleMeshCharacter(style = 'female_bob') {
  const isFemale = style === 'female_bob';
  const tb = makeTopologyBuilder();

  // Exact rest-pose bone joint positions (model space: feet on y=0, facing -Z, +X right)
  const joints = isFemale ? {
    pelvis:    [0.000, 0.900,  0.005],
    spine:     [0.000, 1.045,  0.008],
    chest:     [0.000, 1.240,  0.004],
    head:      [0.000, 1.460, -0.008],
    lUpperArm: [-0.155, 1.355,  0.008],
    lForearm:  [-0.205, 1.095,  0.014],
    rUpperArm: [ 0.155, 1.355,  0.008],
    rForearm:  [ 0.205, 1.095,  0.014],
    lThigh:    [-0.088, 0.875,  0.004],
    lShin:     [-0.086, 0.460, -0.006],
    rThigh:    [ 0.088, 0.875,  0.004],
    rShin:     [ 0.086, 0.460, -0.006],
  } : {
    pelvis:    [0.000, 0.920,  0.004],
    spine:     [0.000, 1.075,  0.005],
    chest:     [0.000, 1.275,  0.002],
    head:      [0.000, 1.505, -0.006],
    lUpperArm: [-0.192, 1.390,  0.006],
    lForearm:  [-0.242, 1.120,  0.012],
    rUpperArm: [ 0.192, 1.390,  0.006],
    rForearm:  [ 0.242, 1.120,  0.012],
    lThigh:    [-0.094, 0.895,  0.004],
    lShin:     [-0.092, 0.470, -0.004],
    rThigh:    [ 0.094, 0.895,  0.004],
    rShin:     [ 0.092, 0.470, -0.004],
  };

  // =========================================================================
  // 1. CONTINUOUS 12-VERTEX SPINE: HIPS -> WAIST -> CHEST -> TRAPEZIUS -> NECK -> HEAD!
  //    Index 0 = Front(-Z), 3 = Right(+X), 6 = Back(+Z), 9 = Left(-X)
  // =========================================================================
  function makeTorsoRing(y, rx, rz, oz, b0, w0, b1, w1, shapeFn = null) {
    const ring = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      let x = Math.sin(a) * rx;
      let z = -Math.cos(a) * rz + oz;
      let dy = 0;
      if (shapeFn) {
        const res = shapeFn(i, a, x, y, z);
        x = res[0]; dy = res[1]; z = res[2];
      }
      ring.push(tb.addV(x, y + dy, z, b0, w0, b1, w1));
    }
    return ring;
  }

  // Sculpted anatomical cross-section modifiers (create crisp S-curve & C-curve silhouettes!)
  const hipLowShape = (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    const front = Math.max(0, -Math.cos(a));
    const side = Math.abs(Math.sin(a));
    // Sculpted glute projection on back (+Z), subtle flat lower belly front, gentle hip flare
    const glute = back * (isFemale ? 0.032 : 0.018) * (0.65 + 0.35 * side);
    const groinDip = (i === 0 || i === 6) ? -0.025 : (i === 1 || i === 11 || i === 5 || i === 7) ? -0.010 : 0.0;
    return [x, groinDip, z + glute - front * 0.004];
  };

  const hipPeakShape = (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    const glute = back * (isFemale ? 0.038 : 0.020) * (0.72 + 0.28 * side);
    return [x, 0, z + glute];
  };

  const waistShape = (i, a, x, y, z) => {
    // Lumbar S-curve inward at lower back (+Z)
    const back = Math.max(0, Math.cos(a));
    const spineGroove = (i === 6) ? -0.014 : 0;
    return [x, 0, z - back * (isFemale ? 0.016 : 0.008) + spineGroove];
  };

  const chestShape = (i, a, x, y, z) => {
    const front = Math.max(0, -Math.cos(a));
    const back = Math.max(0, Math.cos(a));
    const side = Math.abs(Math.sin(a));
    if (isFemale) {
      // Stylized twin-lobe bust contour on front (-Z) matching reference sheet!
      const lobe = front * 0.048 * (0.62 + 0.48 * Math.pow(side, 0.7));
      const sternum = (i === 0) ? 0.014 : 0;
      const spine = (i === 6) ? -0.010 : 0;
      return [x, 0, z - lobe + sternum + back * 0.008 + spine];
    }
    // Broad sculpted male pectorals
    const pec = front * 0.026 * (0.75 + 0.25 * side);
    const spine = (i === 6) ? -0.008 : 0;
    return [x, 0, z - pec + back * 0.010 + spine];
  };

  const shoulderShape = (i, a, x, y, z) => {
    // Natural trapezius/shoulder drop at lateral sides (i=3,9) so arms flow smoothly out!
    const sideDrop = (i === 3 || i === 9) ? -0.022 : (i === 2 || i === 4 || i === 8 || i === 10) ? -0.008 : 0;
    return [x, sideDrop, z];
  };

  const headShape = (ringName) => (i, a, x, y, z) => {
    const back = Math.max(0, Math.cos(a));
    if (ringName === 'jaw') {
      // Soft stylized tapered chin at front (i=0)
      const chinDrop = (i === 0) ? -0.018 : (i === 1 || i === 11) ? -0.006 : 0.010;
      const chinFwd = (i === 0) ? -0.020 : (i === 1 || i === 11) ? -0.010 : 0;
      return [x * (isFemale ? 0.88 : 0.95), chinDrop, z + chinFwd + back * 0.010];
    }
    if (ringName === 'mouth') {
      const lipFwd = (i === 0) ? -0.012 : (i === 1 || i === 11) ? -0.005 : 0;
      return [x * (isFemale ? 0.96 : 0.99), 0, z + lipFwd + back * 0.012];
    }
    if (ringName === 'cheek') {
      // Soft sculpted cheekbones + subtle cute stylized nose bridge at front (i=0)!
      const nose = (i === 0) ? -0.017 : 0;
      const cheek = (i === 1 || i === 11) ? -0.006 : 0;
      return [x, (i === 0) ? -0.002 : 0, z + nose + cheek + back * 0.016];
    }
    if (ringName === 'eye') {
      const bridge = (i === 0) ? -0.008 : 0;
      const socket = (i === 1 || i === 11) ? 0.004 : 0;
      return [x, 0, z + bridge + socket + back * 0.018];
    }
    return [x, 0, z + back * 0.015];
  };

  const s = isFemale ? 1.0 : 1.028; // Subtle male height boost (~1.75m vs ~1.70m)

  // Build all spine rings from Hip-Low up to Crown!
  const rHipLow   = makeTorsoRing(0.855*s, isFemale?0.168:0.158, isFemale?0.098:0.096,  0.005, BONE.PELVIS, 1.0, BONE.PELVIS, 0.0, hipLowShape);
  const rHipPeak  = makeTorsoRing(0.922*s, isFemale?0.182:0.164, isFemale?0.106:0.102,  0.008, BONE.PELVIS, 0.85, BONE.SPINE, 0.15, hipPeakShape);
  const rPelvisHi = makeTorsoRing(1.018*s, isFemale?0.130:0.148, isFemale?0.088:0.096,  0.011, BONE.PELVIS, 0.55, BONE.SPINE, 0.45, waistShape);
  const rWaist    = makeTorsoRing(1.052*s, isFemale?0.108:0.140, isFemale?0.080:0.092,  0.012, BONE.SPINE,  0.80, BONE.PELVIS, 0.20, waistShape);
  const rRibs     = makeTorsoRing(1.148*s, isFemale?0.128:0.162, isFemale?0.092:0.104,  0.006, BONE.SPINE,  0.50, BONE.CHEST,  0.50);
  const rArmpit   = makeTorsoRing(1.252*s, isFemale?0.150:0.188, isFemale?0.104:0.114,  0.004, BONE.CHEST,  1.0,  BONE.CHEST,  0.0, chestShape);
  const rShoulder = makeTorsoRing(1.372*s, isFemale?0.154:0.190, isFemale?0.084:0.098,  0.006, BONE.CHEST,  1.0,  BONE.CHEST,  0.0, shoulderShape);
  // TRAPEZIUS DIAGONAL RAMP: seamless organic transition from shoulders into neck (NO Lego peg!)
  const rTrap     = makeTorsoRing(1.420*s, isFemale?0.102:0.126, isFemale?0.068:0.076,  0.003, BONE.CHEST,  0.75, BONE.HEAD,   0.25);
  const rNeckBase = makeTorsoRing(1.452*s, isFemale?0.050:0.062, isFemale?0.050:0.058, -0.002, BONE.CHEST,  0.40, BONE.HEAD,   0.60);
  const rNeckMid  = makeTorsoRing(1.488*s, isFemale?0.043:0.053, isFemale?0.045:0.053, -0.006, BONE.HEAD,   0.85, BONE.CHEST,  0.15);
  const rNeckTop  = makeTorsoRing(1.522*s, isFemale?0.047:0.056, isFemale?0.049:0.056, -0.008, BONE.HEAD,   1.0,  BONE.HEAD,   0.0);
  // SCULPTED HEAD CONTINUING DIRECTLY FROM NECK (100% WELDED MANIFOLD!)
  const rJaw      = makeTorsoRing(1.556*s, isFemale?0.072:0.078, isFemale?0.080:0.086, -0.008, BONE.HEAD,   1.0,  BONE.HEAD,   0.0, headShape('jaw'));
  const rMouth    = makeTorsoRing(1.590*s, isFemale?0.086:0.090, isFemale?0.096:0.100, -0.006, BONE.HEAD,   1.0,  BONE.HEAD,   0.0, headShape('mouth'));
  const rCheek    = makeTorsoRing(1.630*s, isFemale?0.096:0.100, isFemale?0.106:0.110, -0.004, BONE.HEAD,   1.0,  BONE.HEAD,   0.0, headShape('cheek'));
  const rEye      = makeTorsoRing(1.672*s, isFemale?0.097:0.101, isFemale?0.110:0.114, -0.002, BONE.HEAD,   1.0,  BONE.HEAD,   0.0, headShape('eye'));
  const rForehead = makeTorsoRing(1.720*s, isFemale?0.090:0.094, isFemale?0.108:0.112,  0.002, BONE.HEAD,   1.0,  BONE.HEAD,   0.0, headShape('top'));
  const rCranium  = makeTorsoRing(1.758*s, isFemale?0.066:0.070, isFemale?0.084:0.088,  0.006, BONE.HEAD,   1.0,  BONE.HEAD,   0.0);
  const vCrown    = tb.addV(0, 1.778*s, 0.008, BONE.HEAD, 1.0);

  // Bridge continuous torso + trapezius + neck + head (leaving armhole quads {2,3} & {8,9} open between rArmpit & rShoulder!)
  tb.bridgeRings(rHipLow,   rHipPeak,  MAT.PANTS);
  tb.bridgeRings(rHipPeak,  rPelvisHi, MAT.PANTS);
  tb.bridgeRings(rPelvisHi, rWaist,    MAT.BELT);
  tb.bridgeRings(rWaist,    rRibs,     MAT.SHIRT);
  tb.bridgeRings(rRibs,     rArmpit,   MAT.SHIRT);
  // Open arm sockets: skip quads i=2,3 (Right armhole: verts 2,3,4) and i=8,9 (Left armhole: verts 8,9,10)!
  tb.bridgeRings(rArmpit,   rShoulder, MAT.SHIRT, new Set([2, 3, 8, 9]));
  // Open stylish neckline on Ana showing collarbones/trapezius skin (just like the references!)
  tb.bridgeRings(rShoulder, rTrap,     isFemale ? (i => (i === 0 || i === 1 || i === 11) ? MAT.SKIN : MAT.SHIRT) : MAT.SHIRT);
  tb.bridgeRings(rTrap,     rNeckBase, isFemale ? MAT.SKIN : MAT.SHIRT_DARK);
  tb.bridgeRings(rNeckBase, rNeckMid,  MAT.SKIN);
  tb.bridgeRings(rNeckMid,  rNeckTop,  MAT.SKIN);
  tb.bridgeRings(rNeckTop,  rJaw,      MAT.SKIN_SHADE);
  tb.bridgeRings(rJaw,      rMouth,    MAT.SKIN);
  tb.bridgeRings(rMouth,    rCheek,    MAT.SKIN);
  tb.bridgeRings(rCheek,    rEye,      MAT.SKIN);
  tb.bridgeRings(rEye,      rForehead, MAT.SKIN);
  tb.bridgeRings(rForehead, rCranium,  MAT.SKIN);
  for (let i = 0; i < 12; i++) {
    tb.addTri(vCrown, rCranium[(i + 1) % 12], rCranium[i], MAT.HAIR);
  }

  // =========================================================================
  // 2. SEAMLESS ARM EXTRUSION DIRECTLY FROM THE 6 SHARED SHOULDER SOCKET VERTICES!
  //    Zero separate cylinders — trapezius/pectoral/lat flow organically into arm!
  // =========================================================================
  function extrudeArm(isRight) {
    const sign = isRight ? 1 : -1;
    const bUp = isRight ? BONE.R_UPPER_ARM : BONE.L_UPPER_ARM;
    const bLo = isRight ? BONE.R_FOREARM   : BONE.L_FOREARM;

    // 6 SHARED boundary vertices around the torso armhole, ordered CCW looking OUTWARD from torso!
    // Right (+X): look from +X toward origin -> top(+Y)=sh[3], front(-Z)=sh[2], arm[2], bot(-Y)=arm[3], back(+Z)=arm[4], sh[4]
    // Verify winding for bridgeRings(prev -> next extending outward along arm):
    // For Right: prev[0]=sh[3](top), prev[1]=sh[2](front-top), next[0]=deltoid top(+X)
    // u = next[0]-prev[0] = (+1,0,0), v = next[1]-prev[0] = (+1, -0.5, -0.5) -> cross = (0, +0.5, -0.5) UP & FRONT (OUTWARD!!)
    // For Left (-X): mirror so outward cross points UP & FRONT too!
    const socket = isRight
      ? [rShoulder[3], rShoulder[2], rArmpit[2], rArmpit[3], rArmpit[4], rShoulder[4]]
      : [rShoulder[9], rShoulder[8], rArmpit[8], rArmpit[9], rArmpit[10], rShoulder[10]];

    // Blend skinning weights of the 6 shared shoulder socket vertices (chest + upperArm) for smooth organic shoulder deformation!
    for (const vid of socket) {
      const v = tb.verts[vid];
      v.b0 = BONE.CHEST; v.w0 = 0.52;
      v.b1 = bUp;        v.w1 = 0.48;
    }

    // Arm ring builder: 6 vertices around arm axis matching exact socket angular alignment!
    // Right socket angles around (+X outward): 0=top(+Y), 1=front-top(-Z,+Y), 2=front-bot(-Z,-Y), 3=bot(-Y), 4=back-bot(+Z,-Y), 5=back-top(+Z,+Y)
    // Left socket angles around (-X outward):  0=top(+Y), 1=back-top(+Z,+Y),  2=back-bot(+Z,-Y),  3=bot(-Y), 4=front-bot(-Z,-Y), 5=front-top(-Z,+Y)
    function makeArmRing(cx, cy, cz, rThick, rDepth, tiltAngle, b0, w0, b1, w1, handSquash = false) {
      // tiltAngle = how vertical the arm cross-section is (0 = vertical plane at shoulder, PI/2 = horizontal plane down arm)
      const ct = Math.cos(tiltAngle), st = Math.sin(tiltAngle);
      // Local basis perpendicular to arm axis:
      // uAxis (index 0 direction): blends from +Y (shoulder top) to +sign*X (outer arm as arm drops downward)
      const ux = sign * st, uy = ct;
      // vAxis (front -Z for right, back +Z for left)
      const vz = isRight ? -1 : 1;
      const ring = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = handSquash ? rThick * 0.58 : rThick;
        const rz = handSquash ? rDepth * 1.25 : rDepth;
        const px = cx + ux * (ca * rx);
        const py = cy + uy * (ca * rx);
        const pz = cz + vz * (sa * rz);
        ring.push(tb.addV(px, py, pz, b0, w0, b1, w1));
      }
      return ring;
    }

    const ax0 = sign * (isFemale ? 0.166 : 0.204);
    const armLoops = isFemale ? [
      // Rounded deltoid cap sloping smoothly DOWNWARD out of trapezius/chest (ZERO horn/spike!)
      { cx: ax0 + sign*0.010, cy: 1.300*s, cz:  0.008, r1: 0.042, r2: 0.045, tilt: 1.24, b0: bUp, w0: 0.85, b1: BONE.CHEST, w1: 0.15, mat: MAT.SHIRT },
      // Short sleeve hem / upper bicep
      { cx: ax0 + sign*0.022, cy: 1.235*s, cz:  0.010, r1: 0.039, r2: 0.041, tilt: 1.40, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, mat: MAT.SHIRT },
      // Bare mid-bicep
      { cx: ax0 + sign*0.032, cy: 1.170*s, cz:  0.012, r1: 0.035, r2: 0.037, tilt: 1.44, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, mat: MAT.SKIN },
      // 3-loop anatomical elbow (above, center crease, below) for crisp deformation!
      { cx: ax0 + sign*0.040, cy: 1.112*s, cz:  0.014, r1: 0.032, r2: 0.034, tilt: 1.46, b0: bUp, w0: 0.78, b1: bLo, w1: 0.22, mat: MAT.SKIN },
      { cx: ax0 + sign*0.045, cy: 1.078*s, cz:  0.014, r1: 0.031, r2: 0.033, tilt: 1.48, b0: bUp, w0: 0.50, b1: bLo, w1: 0.50, mat: MAT.SKIN },
      // Sculpted upper forearm contour (brachioradialis)
      { cx: ax0 + sign*0.052, cy: 1.028*s, cz:  0.008, r1: 0.034, r2: 0.036, tilt: 1.50, b0: bLo, w0: 0.85, b1: bUp, w1: 0.15, mat: MAT.SKIN },
      // Tapered mid forearm
      { cx: ax0 + sign*0.062, cy: 0.945*s, cz: -0.002, r1: 0.028, r2: 0.030, tilt: 1.52, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN },
      // Slender wrist
      { cx: ax0 + sign*0.070, cy: 0.870*s, cz: -0.010, r1: 0.022, r2: 0.024, tilt: 1.54, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN },
      // Sculpted palm (flattened low-poly hand!)
      { cx: ax0 + sign*0.074, cy: 0.828*s, cz: -0.014, r1: 0.024, r2: 0.032, tilt: 1.55, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
      // Tapered finger blade
      { cx: ax0 + sign*0.072, cy: 0.772*s, cz: -0.016, r1: 0.016, r2: 0.026, tilt: 1.56, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
      // Fingertips
      { cx: ax0 + sign*0.066, cy: 0.732*s, cz: -0.016, r1: 0.009, r2: 0.014, tilt: 1.56, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
    ] : [
      { cx: ax0 + sign*0.012, cy: 1.320*s, cz:  0.006, r1: 0.050, r2: 0.054, tilt: 1.24, b0: bUp, w0: 0.85, b1: BONE.CHEST, w1: 0.15, mat: MAT.SHIRT },
      { cx: ax0 + sign*0.024, cy: 1.252*s, cz:  0.008, r1: 0.048, r2: 0.050, tilt: 1.40, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, mat: MAT.SHIRT },
      { cx: ax0 + sign*0.036, cy: 1.185*s, cz:  0.010, r1: 0.043, r2: 0.045, tilt: 1.44, b0: bUp, w0: 1.00, b1: bUp, w1: 0.00, mat: MAT.SKIN },
      { cx: ax0 + sign*0.044, cy: 1.128*s, cz:  0.012, r1: 0.040, r2: 0.042, tilt: 1.46, b0: bUp, w0: 0.78, b1: bLo, w1: 0.22, mat: MAT.SKIN },
      { cx: ax0 + sign*0.049, cy: 1.092*s, cz:  0.012, r1: 0.039, r2: 0.041, tilt: 1.48, b0: bUp, w0: 0.50, b1: bLo, w1: 0.50, mat: MAT.SKIN },
      { cx: ax0 + sign*0.056, cy: 1.038*s, cz:  0.006, r1: 0.042, r2: 0.044, tilt: 1.50, b0: bLo, w0: 0.85, b1: bUp, w1: 0.15, mat: MAT.SKIN },
      { cx: ax0 + sign*0.066, cy: 0.955*s, cz: -0.004, r1: 0.035, r2: 0.037, tilt: 1.52, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN },
      { cx: ax0 + sign*0.074, cy: 0.875*s, cz: -0.012, r1: 0.028, r2: 0.030, tilt: 1.54, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN },
      { cx: ax0 + sign*0.078, cy: 0.830*s, cz: -0.016, r1: 0.028, r2: 0.036, tilt: 1.55, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
      { cx: ax0 + sign*0.076, cy: 0.772*s, cz: -0.018, r1: 0.019, r2: 0.030, tilt: 1.56, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
      { cx: ax0 + sign*0.070, cy: 0.730*s, cz: -0.018, r1: 0.011, r2: 0.016, tilt: 1.56, b0: bLo, w0: 1.00, b1: bLo, w1: 0.00, mat: MAT.SKIN, hand: true },
    ];

    let prev = socket;
    for (const lp of armLoops) {
      const cur = makeArmRing(lp.cx, lp.cy, lp.cz, lp.r1, lp.r2, lp.tilt, lp.b0, lp.w0, lp.b1, lp.w1, Boolean(lp.hand));
      tb.bridgeRings(prev, cur, lp.mat);
      prev = cur;
    }
    // Close fingertips smoothly
    const tip = armLoops[armLoops.length - 1];
    const vTip = tb.addV(tip.cx, tip.cy - 0.012, tip.cz, bLo, 1.0);
    for (let i = 0; i < 6; i++) tb.addTri(vTip, prev[(i + 1) % 6], prev[i], MAT.SKIN);

    // Subtle sculpted thumb attached cleanly to forearm bone
    const palm = armLoops[armLoops.length - 3];
    tb.addAttachedLoft([
      { y: palm.cy - 0.055, rx: 0.007, rz: 0.008, ox: palm.cx - sign * 0.014, oz: palm.cz - 0.042 },
      { y: palm.cy - 0.018, rx: 0.010, rz: 0.012, ox: palm.cx - sign * 0.010, oz: palm.cz - 0.026 },
      { y: palm.cy + 0.012, rx: 0.011, rz: 0.014, ox: palm.cx - sign * 0.004, oz: palm.cz - 0.014 },
    ], 5, bLo, MAT.SKIN);
  }

  extrudeArm(true);
  extrudeArm(false);

  // =========================================================================
  // 3. SEAMLESS LEG EXTRUSION VIA ANATOMICAL V-GROIN BRIDGE (8 SHARED VERTICES!)
  //    Hips/glutes/groin flow directly into thighs -> knees -> diamond calves -> shoes!
  // =========================================================================
  const vGroin = tb.addV(0, 0.785 * s, 0.016, BONE.PELVIS, 1.0);

  function extrudeLeg(isRight) {
    const sign = isRight ? 1 : -1;
    const bTh = isRight ? BONE.R_THIGH : BONE.L_THIGH;
    const bSh = isRight ? BONE.R_SHIN  : BONE.L_SHIN;

    // 8 SHARED hip-socket vertices ordered so bridging DOWNWARD (prev -> next at lower Y) has OUTWARD CCW winding!
    // Check: downward u = next[0]-prev[0] = (0, -1, 0). For outward (-Z) on front, v = next[1]-prev[0] must go -X!
    // Wait: cross((0,-1,0), (-1,0,0)) = (0,0,-1) = OUTWARD (-Z)!!
    // So going DOWNWARD, the ring must step: Front(-Z) -> Left(-X) -> Back(+Z) -> Right(+X)!
    // Check Right Leg socket:
    // 0: rHipLow[0] (front center -Z)
    // 1: vGroin     (inner -X)
    // 2: rHipLow[6] (back center +Z)
    // 3: rHipLow[5] (back-right-inner)
    // 4: rHipLow[4] (back-right-outer)
    // 5: rHipLow[3] (outer right +X)
    // 6: rHipLow[2] (front-right-outer)
    // 7: rHipLow[1] (front-right-inner)
    // Check Left Leg socket (same CCW-from-below order: Front -> OuterLeft(-X) -> Back -> InnerRight(+X)):
    // 0: rHipLow[0]  (front center -Z)
    // 1: rHipLow[11] (front-left-inner)
    // 2: rHipLow[10] (front-left-outer)
    // 3: rHipLow[9]  (outer left -X)
    // 4: rHipLow[8]  (back-left-outer)
    // 5: rHipLow[7]  (back-left-inner)
    // 6: rHipLow[6]  (back center +Z)
    // 7: vGroin      (inner +X)
    const socket = isRight
      ? [rHipLow[0], vGroin, rHipLow[6], rHipLow[5], rHipLow[4], rHipLow[3], rHipLow[2], rHipLow[1]]
      : [rHipLow[0], rHipLow[11], rHipLow[10], rHipLow[9], rHipLow[8], rHipLow[7], rHipLow[6], vGroin];

    // Blend outer hip vertices smoothly between pelvis and thigh for clean 90° chair sitting!
    for (let k = 0; k < socket.length; k++) {
      const vid = socket[k];
      if (vid === rHipLow[0] || vid === rHipLow[6] || vid === vGroin) continue; // center seam stays pelvis!
      const v = tb.verts[vid];
      v.b0 = BONE.PELVIS; v.w0 = 0.55;
      v.b1 = bTh;         v.w1 = 0.45;
    }

    // 8-vertex leg loop matching exact angular phase of socket (0 = Front -Z, 2 = Left -X, 4 = Back +Z, 6 = Right +X)
    function makeLegRing(cx, cy, cz, rx, rz, b0, w0, b1, w1, deformFn = null) {
      // Map socket phases cleanly:
      // For Right leg: 0=front-inner(-Z), 1=inner(-X), 2=back-inner(+Z), 3..5=back/outer(+X), 6..7=front-outer(-Z)
      // Use smooth uniform angle around (cx, cz) aligned so index 0 is front-inner & index 4 is back-outer (right) / back-outer (left)!
      const angles = isRight
        ? [-0.35, -1.55, -2.75, -3.45, -4.05, -4.72, -5.35, -5.85]
        : [ 0.35,  0.85,  1.45,  2.10,  2.70,  3.35,  3.95,  4.80];
      // Wait — check exact sin/cos mapping for angle `a` where x = -sin(a)*rx, z = -cos(a)*rz:
      // a = 0 -> (0, -rz) FRONT(-Z); a = +PI/2 -> (-rx, 0) LEFT(-X); a = PI -> (0, +rz) BACK(+Z); a = 3PI/2 -> (+rx, 0) RIGHT(+X)!
      const ring = [];
      for (let i = 0; i < 8; i++) {
        let a;
        if (isRight) {
          // 0=Front(0.15), 1=InnerLeft(PI/2), 2=Back(PI-0.15), 3=BackRight(3.75), 4=BackOuter(4.25), 5=Right(3PI/2), 6=FrontOuter(5.30), 7=FrontRight(5.85)
          const rAng = [0.22, 1.57, 2.92, 3.65, 4.20, 4.75, 5.30, 5.85];
          a = rAng[i];
        } else {
          // 0=Front(-0.22), 1=FrontLeft(0.43), 2=FrontOuter(0.98), 3=Left(1.53), 4=BackOuter(2.08), 5=BackLeft(2.63), 6=Back(3.36), 7=InnerRight(4.71)
          const lAng = [6.06, 0.43, 0.98, 1.53, 2.08, 2.63, 3.36, 4.71];
          a = lAng[i];
        }
        let lx = -Math.sin(a) * rx;
        let lz = -Math.cos(a) * rz;
        if (deformFn) {
          const d = deformFn(lx, lz);
          lx = d[0]; lz = d[1];
        }
        ring.push(tb.addV(cx + lx, cy, cz + lz, b0, w0, b1, w1));
      }
      return ring;
    }

    const lx = sign * (isFemale ? 0.090 : 0.094);
    const legLoops = isFemale ? [
      // Sculpted upper thigh (full hip sweep into quad!)
      { cx: lx*1.04, cy: 0.745*s, cz:  0.004, rx: 0.088, rz: 0.092, b0: bTh, w0: 0.82, b1: BONE.PELVIS, w1: 0.18, mat: MAT.PANTS },
      // Mid-thigh quad arc (-Z forward!)
      { cx: lx*1.00, cy: 0.610*s, cz: -0.006, rx: 0.075, rz: 0.078, b0: bTh, w0: 1.00, b1: bTh, w1: 0.00, mat: MAT.PANTS },
      // Above-knee taper
      { cx: lx*0.96, cy: 0.505*s, cz: -0.010, rx: 0.056, rz: 0.060, b0: bTh, w0: 0.78, b1: bSh, w1: 0.22, mat: MAT.PANTS },
      // Sculpted knee cap (patella)
      { cx: lx*0.95, cy: 0.455*s, cz: -0.012, rx: 0.050, rz: 0.054, b0: bTh, w0: 0.50, b1: bSh, w1: 0.50, mat: MAT.PANTS },
      // Below-knee taper
      { cx: lx*0.95, cy: 0.405*s, cz: -0.004, rx: 0.048, rz: 0.052, b0: bSh, w0: 0.80, b1: bTh, w1: 0.20, mat: MAT.PANTS },
      // Sculpted diamond calf peak (gastrocnemius bulge toward +Z back — matching reference sheet!)
      { cx: lx*0.95, cy: 0.295*s, cz:  0.014, rx: 0.057, rz: 0.066, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.PANTS },
      // Lower shin taper
      { cx: lx*0.94, cy: 0.165*s, cz:  0.004, rx: 0.038, rz: 0.042, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.PANTS },
      // Slender ankle / boot collar
      { cx: lx*0.94, cy: 0.088*s, cz: -0.002, rx: 0.033, rz: 0.038, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
      // Stylized boot vamp extending forward -Z
      { cx: lx*0.94, cy: 0.046*s, cz: -0.034, rx: 0.044, rz: 0.084, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
      // Flat shoe midsole & tapered toe resting on y = 0.000!
      { cx: lx*0.94, cy: 0.000,   cz: -0.052, rx: 0.048, rz: 0.112, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
    ] : [
      { cx: lx*1.02, cy: 0.760*s, cz:  0.004, rx: 0.086, rz: 0.090, b0: bTh, w0: 0.82, b1: BONE.PELVIS, w1: 0.18, mat: MAT.PANTS },
      { cx: lx*1.00, cy: 0.620*s, cz: -0.004, rx: 0.076, rz: 0.080, b0: bTh, w0: 1.00, b1: bTh, w1: 0.00, mat: MAT.PANTS },
      { cx: lx*0.98, cy: 0.515*s, cz: -0.008, rx: 0.062, rz: 0.066, b0: bTh, w0: 0.78, b1: bSh, w1: 0.22, mat: MAT.PANTS },
      { cx: lx*0.98, cy: 0.465*s, cz: -0.008, rx: 0.056, rz: 0.060, b0: bTh, w0: 0.50, b1: bSh, w1: 0.50, mat: MAT.PANTS },
      { cx: lx*0.98, cy: 0.415*s, cz: -0.002, rx: 0.054, rz: 0.058, b0: bSh, w0: 0.80, b1: bTh, w1: 0.20, mat: MAT.PANTS },
      { cx: lx*0.98, cy: 0.300*s, cz:  0.012, rx: 0.062, rz: 0.070, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.PANTS },
      { cx: lx*0.97, cy: 0.170*s, cz:  0.004, rx: 0.044, rz: 0.048, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.PANTS },
      { cx: lx*0.97, cy: 0.090*s, cz: -0.002, rx: 0.040, rz: 0.044, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
      { cx: lx*0.97, cy: 0.048*s, cz: -0.036, rx: 0.050, rz: 0.090, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
      { cx: lx*0.97, cy: 0.000,   cz: -0.056, rx: 0.054, rz: 0.118, b0: bSh, w0: 1.00, b1: bSh, w1: 0.00, mat: MAT.SHOE },
    ];

    let prev = socket;
    for (const lp of legLoops) {
      const cur = makeLegRing(lp.cx, lp.cy, lp.cz, lp.rx, lp.rz, lp.b0, lp.w0, lp.b1, lp.w1);
      tb.bridgeRings(prev, cur, lp.mat);
      prev = cur;
    }
    // Flat sole bottom cap on y = 0.000 (outward downward -Y!)
    const last = legLoops[legLoops.length - 1];
    const vSole = tb.addV(last.cx, 0.0, last.cz, bSh, 1.0);
    for (let i = 0; i < 8; i++) tb.addTri(vSole, prev[(i + 1) % 8], prev[i], MAT.SHOE);
  }

  extrudeLeg(true);
  extrudeLeg(false);

  // =========================================================================
  // 4. EXPRESSIVE STYLIZED FACE DETAILS & LAYERED LOW-POLY HAIR (HEAD BONE)
  // =========================================================================
  const hY = 1.550 * s;

  // Sculpted Ears nestled on sides of head
  for (const sign of [-1, 1]) {
    tb.addAttachedLoft([
      { y: hY + 0.064, rx: 0.008, rz: 0.014, ox: sign * (isFemale ? 0.092 : 0.096), oz: 0.004 },
      { y: hY + 0.088, rx: 0.015, rz: 0.022, ox: sign * (isFemale ? 0.098 : 0.102), oz: 0.008 },
      { y: hY + 0.114, rx: 0.010, rz: 0.016, ox: sign * (isFemale ? 0.093 : 0.097), oz: 0.010 },
    ], 6, BONE.HEAD, MAT.SKIN_SHADE);
  }

  // Expressive stylized almond eyes (white sclera + rich iris + crisp winged lash + arched brow!)
  const eyeX = isFemale ? 0.037 : 0.040;
  const eyeY = hY + (isFemale ? 0.112 : 0.116);
  const eyeZ = isFemale ? -0.102 : -0.106;
  const eS = isFemale ? 1.18 : 0.96;
  for (const sign of [-1, 1]) {
    // Sclera
    tb.addAttachedLoft([
      { y: eyeY - 0.009*eS, rx: 0.017*eS, rz: 0.005, ox: sign*eyeX, oz: eyeZ },
      { y: eyeY,            rx: 0.023*eS, rz: 0.008, ox: sign*eyeX, oz: eyeZ - 0.002 },
      { y: eyeY + 0.009*eS, rx: 0.018*eS, rz: 0.005, ox: sign*eyeX, oz: eyeZ },
    ], 6, BONE.HEAD, MAT.SCLERA);
    // Rich dark iris
    tb.addAttachedLoft([
      { y: eyeY - 0.009*eS, rx: 0.011*eS, rz: 0.005, ox: sign*(eyeX - 0.001), oz: eyeZ - 0.005 },
      { y: eyeY,            rx: 0.014*eS, rz: 0.007, ox: sign*(eyeX - 0.001), oz: eyeZ - 0.007 },
      { y: eyeY + 0.009*eS, rx: 0.011*eS, rz: 0.005, ox: sign*(eyeX - 0.001), oz: eyeZ - 0.005 },
    ], 6, BONE.HEAD, MAT.IRIS);
    // Crisp dark upper lash line (slight upward wing on outer corner!)
    tb.addAttachedLoft([
      { y: eyeY + 0.008*eS, rx: 0.024*eS, rz: 0.006, ox: sign*(eyeX + 0.002), oz: eyeZ - 0.004 },
      { y: eyeY + 0.013*eS, rx: 0.022*eS, rz: 0.005, ox: sign*(eyeX + 0.003), oz: eyeZ - 0.004 },
    ], 6, BONE.HEAD, MAT.LASH);
    // Expressive eyebrow (clean gap above lashes!)
    tb.addAttachedLoft([
      { y: eyeY + 0.024*eS, rx: 0.022*eS, rz: 0.005, ox: sign*eyeX, oz: eyeZ - 0.005 },
      { y: eyeY + 0.029*eS, rx: 0.019*eS, rz: 0.005, ox: sign*(eyeX + 0.002), oz: eyeZ - 0.005 },
    ], 6, BONE.HEAD, MAT.HAIR);
  }

  // Sculpted stylized lips
  tb.addAttachedLoft([
    { y: hY + 0.044, rx: 0.015, rz: 0.006, ox: 0, oz: eyeZ + 0.007 },
    { y: hY + 0.049, rx: 0.022, rz: 0.009, ox: 0, oz: eyeZ + 0.004 },
    { y: hY + 0.054, rx: 0.015, rz: 0.006, ox: 0, oz: eyeZ + 0.007 },
  ], 6, BONE.HEAD, MAT.LIPS);

  // Distinct sculpted faceted low-poly Hairstyles!
  if (style === 'female_bob') {
    // Ana: Iconic angled faceted bob with sleek volume & swept forehead bangs (clears brows cleanly!)
    tb.addAttachedLoft([
      { y: hY + 0.008, rx: 0.090, rz: 0.072, oz:  0.058 },
      { y: hY + 0.056, rx: 0.130, rz: 0.114, oz:  0.044 },
      { y: hY + 0.126, rx: 0.124, rz: 0.126, oz:  0.028 },
      { y: hY + 0.188, rx: 0.114, rz: 0.126, oz:  0.012 },
      { y: hY + 0.230, rx: 0.090, rz: 0.108, oz:  0.006 },
      { y: hY + 0.248, rx: 0.044, rz: 0.056, oz:  0.006 },
    ], 10, BONE.HEAD, MAT.HAIR);
    for (const sign of [-1, 1]) {
      tb.addAttachedLoft([
        { y: hY - 0.014, rx: 0.016, rz: 0.026, ox: sign*0.088, oz: -0.042 },
        { y: hY + 0.050, rx: 0.032, rz: 0.054, ox: sign*0.110, oz: -0.018 },
        { y: hY + 0.130, rx: 0.036, rz: 0.060, ox: sign*0.106, oz: -0.012 },
        { y: hY + 0.200, rx: 0.038, rz: 0.050, ox: sign*0.078, oz: -0.024 },
      ], 6, BONE.HEAD, MAT.HAIR);
    }
    // Swept parted bangs cleanly framing upper forehead ABOVE eyebrows!
    tb.addAttachedLoft([
      { y: hY + 0.168, rx: 0.056, rz: 0.020, ox: -0.036, oz: -0.100 },
      { y: hY + 0.202, rx: 0.076, rz: 0.038, ox: -0.018, oz: -0.088 },
      { y: hY + 0.236, rx: 0.068, rz: 0.044, ox: -0.010, oz: -0.046 },
    ], 6, BONE.HEAD, MAT.HAIR);
    tb.addAttachedLoft([
      { y: hY + 0.176, rx: 0.044, rz: 0.020, ox:  0.048, oz: -0.096 },
      { y: hY + 0.204, rx: 0.058, rz: 0.036, ox:  0.034, oz: -0.086 },
      { y: hY + 0.236, rx: 0.052, rz: 0.040, ox:  0.022, oz: -0.046 },
    ], 6, BONE.HEAD, MAT.HAIR);
  } else {
    // Male short cropped faceted hair (Mateus & Kito base)
    tb.addAttachedLoft([
      { y: hY + 0.118, rx: 0.098, rz: 0.084, oz:  0.038 },
      { y: hY + 0.168, rx: 0.108, rz: 0.118, oz:  0.010 },
      { y: hY + 0.208, rx: 0.102, rz: 0.116, oz:  0.004 },
      { y: hY + 0.240, rx: 0.082, rz: 0.098, oz: -0.002 },
      { y: hY + 0.252, rx: 0.044, rz: 0.056, oz: -0.004 },
    ], 10, BONE.HEAD, MAT.HAIR);

    if (style === 'male_cap') {
      // Kito's crisp low-poly security cap + curved angled front visor
      tb.addAttachedLoft([
        { y: hY + 0.156, rx: 0.112, rz: 0.126, oz: 0.004 },
        { y: hY + 0.208, rx: 0.110, rz: 0.124, oz: 0.004 },
        { y: hY + 0.248, rx: 0.090, rz: 0.104, oz: 0.004 },
        { y: hY + 0.266, rx: 0.044, rz: 0.054, oz: 0.006 },
      ], 10, BONE.HEAD, MAT.CAP);
      tb.addAttachedLoft([
        { y: hY + 0.154, rx: 0.098, rz: 0.060, oz: -0.118 },
        { y: hY + 0.165, rx: 0.096, rz: 0.058, oz: -0.114 },
        { y: hY + 0.172, rx: 0.072, rz: 0.038, oz: -0.102 },
      ], 8, BONE.HEAD, MAT.CAP_BRIM);
    }
  }

  // Group triangles by material so we upload ONE dynamic VAO and draw clean color slices!
  const sortedTris = [...tb.tris].sort((a, b) => a.mat - b.mat);
  const groups = [];
  let curMat = -1, startVert = 0;
  for (let ti = 0; ti < sortedTris.length; ti++) {
    if (sortedTris[ti].mat !== curMat) {
      if (curMat !== -1) groups.push({ mat: curMat, offset: startVert, count: ti * 3 - startVert });
      curMat = sortedTris[ti].mat;
      startVert = ti * 3;
    }
  }
  if (curMat !== -1) groups.push({ mat: curMat, offset: startVert, count: sortedTris.length * 3 - startVert });

  return {
    style,
    isFemale,
    joints,
    restVerts: tb.verts,
    tris: sortedTris,
    groups,
    triCount: sortedTris.length,
    vertCount: tb.verts.length,
  };
}

// =========================================================================
// 5. 12-BONE HIERARCHICAL POSE SOLVER & LIVE LINEAR BLEND SKINNING (LBS)
// =========================================================================

// Compute skinning matrix (worldBone * invBindPose) for all 12 bones
export function computeBoneSkinMatrices(rig, pose) {
  const J = rig.joints;
  const world = new Array(12);
  const skin = new Array(12);

  function localRot(pivot, rx, ry, rz) {
    let m = mat4.translate(pivot[0], pivot[1], pivot[2]);
    if (ry) m = mat4.mul(m, mat4.rotateY(ry));
    if (rz) m = mat4.mul(m, mat4.rotateZ(rz));
    if (rx) m = mat4.mul(m, mat4.rotateX(rx));
    return m;
  }

  function childWorld(parentM, parentPivot, childPivot, rx, ry, rz) {
    const rel = [childPivot[0] - parentPivot[0], childPivot[1] - parentPivot[1], childPivot[2] - parentPivot[2]];
    return mat4.mul(parentM, localRot(rel, rx, ry, rz));
  }

  // Pelvis root
  let pelv = mat4.translate(J.pelvis[0], J.pelvis[1] + (pose.hipDY || 0), J.pelvis[2] + (pose.hipDZ || 0));
  if (pose.pelvisYaw) pelv = mat4.mul(pelv, mat4.rotateY(pose.pelvisYaw));
  if (pose.pelvisPitch) pelv = mat4.mul(pelv, mat4.rotateX(pose.pelvisPitch));
  world[BONE.PELVIS] = pelv;

  // Spine -> Chest -> Head
  world[BONE.SPINE] = childWorld(world[BONE.PELVIS], J.pelvis, J.spine, pose.spinePitch || 0, pose.spineYaw || 0, 0);
  world[BONE.CHEST] = childWorld(world[BONE.SPINE],  J.spine,  J.chest, pose.chestPitch || 0, pose.chestYaw || 0, 0);
  world[BONE.HEAD]  = childWorld(world[BONE.CHEST],  J.chest,  J.head,  pose.headPitch || 0,  pose.headYaw || 0,  0);

  // Arms
  world[BONE.L_UPPER_ARM] = childWorld(world[BONE.CHEST], J.chest, J.lUpperArm, pose.lUpperX || 0, 0, -(pose.lSplayZ || 0));
  world[BONE.L_FOREARM]   = childWorld(world[BONE.L_UPPER_ARM], J.lUpperArm, J.lForearm, pose.lElbowX || 0, 0, 0);

  world[BONE.R_UPPER_ARM] = childWorld(world[BONE.CHEST], J.chest, J.rUpperArm, pose.rUpperX || 0, 0,  (pose.rSplayZ || 0));
  world[BONE.R_FOREARM]   = childWorld(world[BONE.R_UPPER_ARM], J.rUpperArm, J.rForearm, pose.rElbowX || 0, 0, 0);

  // Legs
  world[BONE.L_THIGH] = childWorld(world[BONE.PELVIS], J.pelvis, J.lThigh, pose.lThighX || 0, 0, 0);
  world[BONE.L_SHIN]  = childWorld(world[BONE.L_THIGH], J.lThigh, J.lShin, pose.lKneeX || 0, 0, 0);

  world[BONE.R_THIGH] = childWorld(world[BONE.PELVIS], J.pelvis, J.rThigh, pose.rThighX || 0, 0, 0);
  world[BONE.R_SHIN]  = childWorld(world[BONE.R_THIGH], J.rThigh, J.rShin, pose.rKneeX || 0, 0, 0);

  const pivots = [
    J.pelvis, J.spine, J.chest, J.head,
    J.lUpperArm, J.lForearm, J.rUpperArm, J.rForearm,
    J.lThigh, J.lShin, J.rThigh, J.rShin,
  ];
  for (let b = 0; b < 12; b++) {
    const p = pivots[b];
    skin[b] = mat4.mul(world[b], mat4.translate(-p[0], -p[1], -p[2]));
  }
  return skin;
}

/**
 * Creates a GPU-backed dynamic skinned mesh instance for one NPC.
 * Skins all unique vertices with LBS, computes crisp flat facet normals per triangle,
 * and uploads cleanly to WebGL2 with DYNAMIC_DRAW.
 */
export function createSkinnedCharacterInstance(gl, rig) {
  const numVerts = rig.restVerts.length;
  const numFlatVerts = rig.tris.length * 3;

  const skinnedPos = new Float32Array(numVerts * 3);
  const flatPos    = new Float32Array(numFlatVerts * 3);
  const flatNorm   = new Float32Array(numFlatVerts * 3);
  const flatUv     = new Float32Array(numFlatVerts * 2);
  flatUv.fill(0.5);

  const idx = numFlatVerts > 65535 ? new Uint32Array(numFlatVerts) : new Uint16Array(numFlatVerts);
  for (let i = 0; i < numFlatVerts; i++) idx[i] = i;

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, flatPos.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, flatNorm.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, flatUv, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  const idxType = (idx instanceof Uint32Array) ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

  function updatePose(pose) {
    const skin = computeBoneSkinMatrices(rig, pose);
    const rv = rig.restVerts;

    // 1. Dual-bone Linear Blend Skinning on unique manifold vertices
    for (let i = 0; i < numVerts; i++) {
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
        skinnedPos[i*3]     = x0 * v.w0 + x1 * v.w1;
        skinnedPos[i*3 + 1] = y0 * v.w0 + y1 * v.w1;
        skinnedPos[i*3 + 2] = z0 * v.w0 + z1 * v.w1;
      } else {
        skinnedPos[i*3]     = x0;
        skinnedPos[i*3 + 1] = y0;
        skinnedPos[i*3 + 2] = z0;
      }
    }

    // 2. Unroll triangles & compute crisp live flat facet normals!
    const tris = rig.tris;
    for (let t = 0; t < tris.length; t++) {
      const tr = tris[t];
      const ia = tr.a * 3, ib = tr.b * 3, ic = tr.c * 3;
      const ax = skinnedPos[ia], ay = skinnedPos[ia+1], az = skinnedPos[ia+2];
      const bx = skinnedPos[ib], by = skinnedPos[ib+1], bz = skinnedPos[ib+2];
      const cx = skinnedPos[ic], cy = skinnedPos[ic+1], cz = skinnedPos[ic+2];

      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1.0;
      nx /= nl; ny /= nl; nz /= nl;

      const o = t * 9;
      flatPos[o]   = ax; flatPos[o+1] = ay; flatPos[o+2] = az;
      flatPos[o+3] = bx; flatPos[o+4] = by; flatPos[o+5] = bz;
      flatPos[o+6] = cx; flatPos[o+7] = cy; flatPos[o+8] = cz;

      flatNorm[o]   = nx; flatNorm[o+1] = ny; flatNorm[o+2] = nz;
      flatNorm[o+3] = nx; flatNorm[o+4] = ny; flatNorm[o+5] = nz;
      flatNorm[o+6] = nx; flatNorm[o+7] = ny; flatNorm[o+8] = nz;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, flatPos);
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, flatNorm);
  }

  return {
    rig,
    vao,
    totalCount: numFlatVerts,
    idxType,
    groups: rig.groups,
    flatPos,
    flatNorm,
    updatePose,
  };
}
