// Cúanda Engine — Sculpted Faceted Low-Poly Stylized Character Mesh Library
// Generates crisp flat-shaded anatomical low-poly meshes (head, facial features, layered hair,
// gender-distinct torsos, tapered thighs/calves, articulated sleeves/forearms/hands, shoes & joints)
// compatible with the existing WebGL2 main + 2048x2048 shadow pipeline.

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function pushTri(pos, norm, uv, a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n = normalize3(
    uy * vz - uz * vy,
    uz * vx - ux * vz,
    ux * vy - uy * vx
  );
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  norm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  uv.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
}

function pushQuad(pos, norm, uv, a, b, c, d) {
  pushTri(pos, norm, uv, a, b, c);
  pushTri(pos, norm, uv, a, c, d);
}

function buildVAO(gl, pos, norm, uv) {
  const count = pos.length / 3;
  const idx = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  for (let i = 0; i < count; i++) idx[i] = i;

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const pb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const nb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const ub = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ub);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return {
    vao,
    count,
    idxType: (idx instanceof Uint32Array) ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
  };
}

/**
 * Creates a flat-shaded faceted low-poly loft from cross-section rings.
 * Each ring: { y, rx, rz, ox=0, oz=0, deform?(angle, x, z) -> [x, z] }
 * Angle convention: 0 = +X, PI/2 = +Z (back), PI = -X, 3*PI/2 = -Z (front).
 */
function createLoft(gl, rings, segs = 10, capBottom = true, capTop = true) {
  const pos = [], norm = [], uv = [];
  const ringPts = [];

  for (const r of rings) {
    const pts = [];
    const ox = r.ox || 0, oz = r.oz || 0;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      let x = Math.cos(a) * r.rx;
      let z = Math.sin(a) * r.rz;
      if (r.deform) {
        const d = r.deform(a, x, z);
        x = d[0];
        z = d[1];
      }
      pts.push([x + ox, r.y, z + oz]);
    }
    ringPts.push(pts);
  }

  for (let ri = 0; ri < ringPts.length - 1; ri++) {
    const lo = ringPts[ri];
    const hi = ringPts[ri + 1];
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      // CCW winding outward: lo[i] -> hi[i] -> hi[ni] -> lo[ni]
      pushQuad(pos, norm, uv, lo[i], hi[i], hi[ni], lo[ni]);
    }
  }

  if (capBottom && ringPts.length > 0) {
    const lo = ringPts[0];
    const c = [rings[0].ox || 0, rings[0].y, rings[0].oz || 0];
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      pushTri(pos, norm, uv, c, lo[i], lo[ni]);
    }
  }
  if (capTop && ringPts.length > 0) {
    const hi = ringPts[ringPts.length - 1];
    const last = rings[rings.length - 1];
    const c = [last.ox || 0, last.y, last.oz || 0];
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      pushTri(pos, norm, uv, c, hi[ni], hi[i]);
    }
  }

  return buildVAO(gl, pos, norm, uv);
}

/**
 * Builds a single-mesh faceted hair shell or accessory from multiple sub-lofts / wedges.
 */
function mergeLofts(gl, loftSpecs) {
  const pos = [], norm = [], uv = [];
  for (const spec of loftSpecs) {
    const { rings, segs = 8, capBottom = true, capTop = true } = spec;
    const ringPts = [];
    for (const r of rings) {
      const pts = [];
      const ox = r.ox || 0, oz = r.oz || 0;
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        let x = Math.cos(a) * r.rx;
        let z = Math.sin(a) * r.rz;
        if (r.deform) {
          const d = r.deform(a, x, z);
          x = d[0];
          z = d[1];
        }
        pts.push([x + ox, r.y, z + oz]);
      }
      ringPts.push(pts);
    }
    for (let ri = 0; ri < ringPts.length - 1; ri++) {
      const lo = ringPts[ri], hi = ringPts[ri + 1];
      for (let i = 0; i < segs; i++) {
        const ni = (i + 1) % segs;
        pushQuad(pos, norm, uv, lo[i], hi[i], hi[ni], lo[ni]);
      }
    }
    if (capBottom && ringPts.length > 0) {
      const lo = ringPts[0];
      const c = [rings[0].ox || 0, rings[0].y, rings[0].oz || 0];
      for (let i = 0; i < segs; i++) {
        pushTri(pos, norm, uv, c, lo[i], lo[(i + 1) % segs]);
      }
    }
    if (capTop && ringPts.length > 0) {
      const hi = ringPts[ringPts.length - 1];
      const last = rings[rings.length - 1];
      const c = [last.ox || 0, last.y, last.oz || 0];
      for (let i = 0; i < segs; i++) {
        pushTri(pos, norm, uv, c, hi[(i + 1) % segs], hi[i]);
      }
    }
  }
  return buildVAO(gl, pos, norm, uv);
}

// ---------- Anatomical Deformers ----------

// Stylized angular jaw/face shaping (front is -Z where sin(a) < 0)
function makeHeadDeformer(isFemale) {
  return (ringType) => (a, x, z) => {
    const front = Math.max(0, -Math.sin(a)); // 1 at exact front (-Z)
    const back = Math.max(0, Math.sin(a));   // 1 at exact back (+Z)
    if (ringType === 'chin') {
      // Tapered stylized anime/low-poly chin pointing cleanly forward
      return [x * (isFemale ? 0.78 : 0.94), z - front * 0.018];
    }
    if (ringType === 'jaw') {
      return [x * (1.0 - front * (isFemale ? 0.24 : 0.12)), z - front * 0.012 + back * 0.008];
    }
    if (ringType === 'cheek') {
      return [x * (1.0 + (1.0 - front) * 0.03), z - front * 0.008 + back * 0.014];
    }
    if (ringType === 'brow') {
      return [x, z - front * 0.004 + back * 0.016];
    }
    return [x, z + back * 0.012];
  };
}

// Sculpted stylized female chest/bust + back contour
function femaleChestDeform(bustAmount, backIndent = 0.008) {
  return (a, x, z) => {
    const front = Math.max(0, -Math.sin(a));
    const back = Math.max(0, Math.sin(a));
    // Dual subtle lobe + sternum plane on front (-Z), gentle spine indent on back (+Z)
    const sideSplit = Math.pow(Math.abs(Math.cos(a)), 0.65);
    const bust = front * bustAmount * (0.72 + 0.35 * sideSplit);
    const spine = back * backIndent * (1.0 - Math.abs(Math.cos(a)));
    return [x, z - bust - spine];
  };
}

// Sculpted male pectoral chest + lats
function maleChestDeform(chestAmount) {
  return (a, x, z) => {
    const front = Math.max(0, -Math.sin(a));
    const back = Math.max(0, Math.sin(a));
    return [x, z - front * chestAmount + back * 0.006];
  };
}

// Sculpted pelvis glute curve on +Z back
function pelvisDeform(gluteAmount) {
  return (a, x, z) => {
    const back = Math.max(0, Math.sin(a));
    const front = Math.max(0, -Math.sin(a));
    const hipCurve = Math.abs(Math.cos(a));
    return [x, z + back * gluteAmount * (0.75 + 0.25 * hipCurve) - front * 0.004];
  };
}

// ---------- Build Complete Low-Poly Stylized Character Library ----------
export function buildCharacterLibrary(gl) {
  const lib = {};

  // 1. Sculpted Low-Poly Heads (10-sided crisp planar facets — matching reference sheet!)
  const fHeadD = makeHeadDeformer(true);
  lib.headFemale = createLoft(gl, [
    { y: 0.000, rx: 0.026, rz: 0.032, oz: -0.018, deform: fHeadD('chin') },
    { y: 0.036, rx: 0.064, rz: 0.078, oz: -0.006, deform: fHeadD('jaw') },
    { y: 0.088, rx: 0.090, rz: 0.104, oz: -0.002, deform: fHeadD('cheek') },
    { y: 0.142, rx: 0.094, rz: 0.110, oz:  0.002, deform: fHeadD('brow') },
    { y: 0.194, rx: 0.082, rz: 0.102, oz:  0.006, deform: fHeadD('top') },
    { y: 0.228, rx: 0.040, rz: 0.052, oz:  0.008 }
  ], 10);

  const mHeadD = makeHeadDeformer(false);
  lib.headMale = createLoft(gl, [
    { y: 0.000, rx: 0.036, rz: 0.038, oz: -0.016, deform: mHeadD('chin') },
    { y: 0.040, rx: 0.076, rz: 0.086, oz: -0.005, deform: mHeadD('jaw') },
    { y: 0.094, rx: 0.096, rz: 0.108, oz: -0.001, deform: mHeadD('cheek') },
    { y: 0.148, rx: 0.098, rz: 0.114, oz:  0.003, deform: mHeadD('brow') },
    { y: 0.200, rx: 0.086, rz: 0.106, oz:  0.007, deform: mHeadD('top') },
    { y: 0.236, rx: 0.044, rz: 0.056, oz:  0.008 }
  ], 10);

  // Sculpted Nose wedge (clean angled low-poly bridge pointing -Z)
  lib.nose = createLoft(gl, [
    { y: 0.000, rx: 0.013, rz: 0.018, oz: -0.006 },
    { y: 0.012, rx: 0.015, rz: 0.022, oz: -0.012 },
    { y: 0.044, rx: 0.009, rz: 0.010, oz:  0.002 }
  ], 6);

  // Sculpted Ear shell
  lib.ear = createLoft(gl, [
    { y: 0.000, rx: 0.008, rz: 0.014 },
    { y: 0.022, rx: 0.014, rz: 0.024, oz: 0.004 },
    { y: 0.046, rx: 0.010, rz: 0.018, oz: 0.006 }
  ], 6);

  // Expressive Eye / Iris / Upper Lash / Eyebrow / Mouth wedges (clean low-poly facets)
  lib.eyeSclera = createLoft(gl, [
    { y: -0.009, rx: 0.018, rz: 0.005 },
    { y:  0.000, rx: 0.022, rz: 0.008 },
    { y:  0.009, rx: 0.018, rz: 0.005 }
  ], 6);

  lib.eyeIris = createLoft(gl, [
    { y: -0.009, rx: 0.011, rz: 0.005 },
    { y:  0.000, rx: 0.014, rz: 0.007 },
    { y:  0.009, rx: 0.011, rz: 0.005 }
  ], 6);

  lib.eyeLash = createLoft(gl, [
    { y:  0.007, rx: 0.024, rz: 0.007 },
    { y:  0.012, rx: 0.022, rz: 0.006 }
  ], 6);

  lib.brow = createLoft(gl, [
    { y: 0.000, rx: 0.024, rz: 0.005 },
    { y: 0.005, rx: 0.022, rz: 0.005 }
  ], 6);

  lib.lips = createLoft(gl, [
    { y: -0.005, rx: 0.016, rz: 0.007 },
    { y:  0.000, rx: 0.022, rz: 0.010 },
    { y:  0.005, rx: 0.016, rz: 0.007 }
  ], 6);

  // 2. Sculpted Faceted Low-Poly Hairstyles
  // Ana: Stylized layered bob haircut inspired directly by the reference sheet (sleek angled chin-length bob!)
  lib.hairBob = mergeLofts(gl, [
    // Main layered bob back & crown shell (crisp tapered nape & full faceted crown)
    {
      segs: 10,
      rings: [
        { y: 0.012, rx: 0.082, rz: 0.068, oz:  0.056 },
        { y: 0.054, rx: 0.120, rz: 0.108, oz:  0.044 },
        { y: 0.122, rx: 0.118, rz: 0.120, oz:  0.030 },
        { y: 0.188, rx: 0.110, rz: 0.124, oz:  0.012 },
        { y: 0.232, rx: 0.088, rz: 0.108, oz:  0.006 },
        { y: 0.252, rx: 0.042, rz: 0.056, oz:  0.006 }
      ]
    },
    // Left angled chin-framing bob lock (sweeps cleanly inward at jaw like reference sheet!)
    {
      segs: 6,
      rings: [
        { y: -0.006, rx: 0.014, rz: 0.022, ox: -0.078, oz: -0.046 },
        { y:  0.052, rx: 0.030, rz: 0.052, ox: -0.104, oz: -0.022 },
        { y:  0.132, rx: 0.034, rz: 0.060, ox: -0.102, oz: -0.016 },
        { y:  0.205, rx: 0.038, rz: 0.052, ox: -0.076, oz: -0.026 }
      ]
    },
    // Right angled chin-framing bob lock
    {
      segs: 6,
      rings: [
        { y: -0.006, rx: 0.014, rz: 0.022, ox:  0.078, oz: -0.046 },
        { y:  0.052, rx: 0.030, rz: 0.052, ox:  0.104, oz: -0.022 },
        { y:  0.132, rx: 0.034, rz: 0.060, ox:  0.102, oz: -0.016 },
        { y:  0.205, rx: 0.038, rz: 0.052, ox:  0.076, oz: -0.026 }
      ]
    },
    // Swept parted low-poly bangs across upper forehead (clean asymmetric part like reference sheet!)
    {
      segs: 6,
      rings: [
        { y: 0.160, rx: 0.054, rz: 0.020, ox: -0.038, oz: -0.098 },
        { y: 0.196, rx: 0.072, rz: 0.038, ox: -0.022, oz: -0.088 },
        { y: 0.236, rx: 0.066, rz: 0.044, ox: -0.012, oz: -0.048 }
      ]
    },
    {
      segs: 6,
      rings: [
        { y: 0.168, rx: 0.042, rz: 0.020, ox:  0.048, oz: -0.094 },
        { y: 0.200, rx: 0.056, rz: 0.036, ox:  0.036, oz: -0.084 },
        { y: 0.236, rx: 0.052, rz: 0.042, ox:  0.024, oz: -0.048 }
      ]
    }
  ]);

  // Mateus: Crisp sculpted low-poly short cropped fade with faceted crown volume
  lib.hairShort = mergeLofts(gl, [
    {
      segs: 10,
      rings: [
        { y: 0.125, rx: 0.096, rz: 0.082, oz:  0.040 },
        { y: 0.172, rx: 0.106, rz: 0.118, oz:  0.012 },
        { y: 0.214, rx: 0.102, rz: 0.118, oz:  0.004 },
        { y: 0.246, rx: 0.082, rz: 0.100, oz: -0.002 },
        { y: 0.260, rx: 0.046, rz: 0.060, oz: -0.004 }
      ]
    }
  ]);

  // Kito: Sculpted security cap crown (clears hair cleanly!) + curved visor peak facing -Z
  lib.capCrown = createLoft(gl, [
    { y: 0.162, rx: 0.110, rz: 0.126, oz: 0.004 },
    { y: 0.214, rx: 0.108, rz: 0.124, oz: 0.004 },
    { y: 0.256, rx: 0.088, rz: 0.104, oz: 0.004 },
    { y: 0.274, rx: 0.044, rz: 0.054, oz: 0.006 }
  ], 10);

  lib.capBrim = createLoft(gl, [
    { y: 0.160, rx: 0.098, rz: 0.060, oz: -0.118 },
    { y: 0.171, rx: 0.096, rz: 0.058, oz: -0.114 },
    { y: 0.178, rx: 0.074, rz: 0.038, oz: -0.102 }
  ], 8);

  // 3. Neck (graceful tapered 8-sided column)
  lib.neckFemale = createLoft(gl, [
    { y: 0.00, rx: 0.052, rz: 0.050 },
    { y: 0.05, rx: 0.041, rz: 0.042, oz: -0.003 },
    { y: 0.11, rx: 0.043, rz: 0.044, oz: -0.004 }
  ], 8);

  lib.neckMale = createLoft(gl, [
    { y: 0.00, rx: 0.062, rz: 0.058 },
    { y: 0.05, rx: 0.052, rz: 0.052, oz: -0.002 },
    { y: 0.11, rx: 0.054, rz: 0.054, oz: -0.003 }
  ], 8);

  // 4. Pelvis / Hips (seamless tapered V-base into thighs — zero shelf seam!)
  lib.pelvisFemale = createLoft(gl, [
    { y: -0.098, rx: 0.064, rz: 0.068, oz: 0.004 },
    { y: -0.035, rx: 0.164, rz: 0.102, deform: pelvisDeform(0.022) },
    { y:  0.022, rx: 0.180, rz: 0.112, deform: pelvisDeform(0.028) },
    { y:  0.088, rx: 0.166, rz: 0.102, deform: pelvisDeform(0.018) },
    { y:  0.152, rx: 0.118, rz: 0.086, oz: 0.004 }
  ], 10);

  lib.pelvisMale = createLoft(gl, [
    { y: -0.098, rx: 0.068, rz: 0.072, oz: 0.002 },
    { y: -0.035, rx: 0.156, rz: 0.100, deform: pelvisDeform(0.014) },
    { y:  0.025, rx: 0.166, rz: 0.106, deform: pelvisDeform(0.016) },
    { y:  0.095, rx: 0.156, rz: 0.100, deform: pelvisDeform(0.010) },
    { y:  0.156, rx: 0.146, rz: 0.096 }
  ], 10);

  // Sculpted Waist Belt
  lib.beltFemale = createLoft(gl, [
    { y: 0.136, rx: 0.124, rz: 0.091, oz: 0.004 },
    { y: 0.168, rx: 0.116, rz: 0.087, oz: 0.005 }
  ], 10);

  lib.beltMale = createLoft(gl, [
    { y: 0.138, rx: 0.151, rz: 0.101 },
    { y: 0.172, rx: 0.146, rz: 0.098 }
  ], 10);

  // 5. Sculpted Upper Torsos (smooth natural collarbone-to-shoulder slope — ZERO shoulder-pad bulge!)
  lib.torsoFemale = createLoft(gl, [
    { y: 0.156, rx: 0.112, rz: 0.084, oz: 0.005 },
    { y: 0.245, rx: 0.130, rz: 0.095, oz: 0.002 },
    { y: 0.340, rx: 0.152, rz: 0.106, deform: femaleChestDeform(0.044, 0.010) },
    { y: 0.422, rx: 0.164, rz: 0.090, deform: femaleChestDeform(0.014, 0.006) },
    { y: 0.472, rx: 0.166, rz: 0.078, oz: 0.003 },
    { y: 0.512, rx: 0.120, rz: 0.068, oz: 0.002 },
    { y: 0.542, rx: 0.064, rz: 0.058, oz: 0.001 }
  ], 10);

  lib.torsoMale = createLoft(gl, [
    { y: 0.160, rx: 0.142, rz: 0.095 },
    { y: 0.275, rx: 0.170, rz: 0.110 },
    { y: 0.388, rx: 0.198, rz: 0.120, deform: maleChestDeform(0.022) },
    { y: 0.468, rx: 0.204, rz: 0.102, deform: maleChestDeform(0.008) },
    { y: 0.512, rx: 0.154, rz: 0.084 },
    { y: 0.546, rx: 0.078, rz: 0.068 }
  ], 10);

  // Collar trim
  lib.collar = createLoft(gl, [
    { y: 0.518, rx: 0.076, rz: 0.070 },
    { y: 0.548, rx: 0.066, rz: 0.062 }
  ], 8);

  // 6. Sculpted Tapered Legs (Anatomical Quad -> Knee -> Calf Bulge -> Slender Ankle!)
  lib.thighFemale = createLoft(gl, [
    { y: -0.400, rx: 0.050, rz: 0.054, oz: -0.004 }, // knee
    { y: -0.320, rx: 0.060, rz: 0.064, oz: -0.003 },
    { y: -0.180, rx: 0.082, rz: 0.086, oz: -0.002 }, // mid thigh
    { y: -0.040, rx: 0.092, rz: 0.098, oz:  0.006 }, // sculpted upper thigh
    { y:  0.045, rx: 0.078, rz: 0.082, oz:  0.004 }  // seamless hip socket overlap
  ], 8);

  lib.thighMale = createLoft(gl, [
    { y: -0.400, rx: 0.054, rz: 0.058, oz: -0.003 },
    { y: -0.300, rx: 0.066, rz: 0.070, oz: -0.002 },
    { y: -0.160, rx: 0.082, rz: 0.086 },
    { y: -0.030, rx: 0.088, rz: 0.092, oz:  0.004 },
    { y:  0.045, rx: 0.076, rz: 0.080 }
  ], 8);

  // Sculpted Calf / Shin (gastrocnemius curve toward +Z back like the reference side view!)
  lib.shinFemale = createLoft(gl, [
    { y: -0.400, rx: 0.032, rz: 0.036, oz:  0.000 }, // slender ankle
    { y: -0.290, rx: 0.042, rz: 0.046, oz:  0.006 },
    { y: -0.165, rx: 0.060, rz: 0.068, oz:  0.018 }, // sculpted calf peak (+Z!)
    { y: -0.075, rx: 0.056, rz: 0.062, oz:  0.008 },
    { y:  0.024, rx: 0.048, rz: 0.052, oz: -0.003 }  // knee cap overlap
  ], 8);

  lib.shinMale = createLoft(gl, [
    { y: -0.400, rx: 0.037, rz: 0.041, oz:  0.000 },
    { y: -0.280, rx: 0.047, rz: 0.051, oz:  0.006 },
    { y: -0.155, rx: 0.062, rz: 0.070, oz:  0.016 },
    { y: -0.070, rx: 0.058, rz: 0.064, oz:  0.006 },
    { y:  0.024, rx: 0.052, rz: 0.056, oz: -0.002 }
  ], 8);

  // Sculpted Shoe / Sneaker (heel -> arch -> tapered low-poly toe extending forward -Z!)
  lib.shoe = createLoft(gl, [
    { y: -0.082, rx: 0.050, rz: 0.116, oz: -0.050 }, // flat sole resting on ground
    { y: -0.052, rx: 0.052, rz: 0.120, oz: -0.052 }, // midsole
    { y: -0.018, rx: 0.044, rz: 0.086, oz: -0.030 }, // sloped vamp / instep
    { y:  0.016, rx: 0.040, rz: 0.046, oz:  0.002 }  // ankle collar
  ], 8);

  // 7. Sculpted Arms — sleek natural deltoid slope (NO puffy shoulder pads!) + smooth elbow join!
  lib.sleeveFemale = createLoft(gl, [
    { y: -0.145, rx: 0.042, rz: 0.044 },
    { y: -0.055, rx: 0.048, rz: 0.052 },
    { y:  0.005, rx: 0.046, rz: 0.050 },
    { y:  0.038, rx: 0.028, rz: 0.034 }
  ], 8);

  lib.sleeveMale = createLoft(gl, [
    { y: -0.155, rx: 0.052, rz: 0.054 },
    { y: -0.055, rx: 0.060, rz: 0.062 },
    { y:  0.008, rx: 0.056, rz: 0.058 },
    { y:  0.042, rx: 0.034, rz: 0.038 }
  ], 8);

  lib.upperArmSkinF = createLoft(gl, [
    { y: -0.275, rx: 0.034, rz: 0.036 },
    { y: -0.190, rx: 0.038, rz: 0.040 },
    { y: -0.125, rx: 0.040, rz: 0.042 }
  ], 8);

  lib.upperArmSkinM = createLoft(gl, [
    { y: -0.285, rx: 0.042, rz: 0.044 },
    { y: -0.195, rx: 0.048, rz: 0.050 },
    { y: -0.130, rx: 0.050, rz: 0.052 }
  ], 8);

  lib.forearmF = createLoft(gl, [
    { y: -0.250, rx: 0.023, rz: 0.025 }, // slender wrist
    { y: -0.140, rx: 0.032, rz: 0.034 },
    { y: -0.040, rx: 0.037, rz: 0.039 }, // upper forearm contour
    { y:  0.026, rx: 0.034, rz: 0.036 }  // seamless elbow overlap
  ], 8);

  lib.forearmM = createLoft(gl, [
    { y: -0.260, rx: 0.029, rz: 0.031 },
    { y: -0.145, rx: 0.040, rz: 0.042 },
    { y: -0.045, rx: 0.045, rz: 0.047 },
    { y:  0.028, rx: 0.042, rz: 0.044 }
  ], 8);

  // Stylized Hand (sculpted palm + tapered finger wedge + angled thumb!)
  lib.handLeft = mergeLofts(gl, [
    {
      segs: 6,
      rings: [
        { y: -0.112, rx: 0.012, rz: 0.022, oz: -0.004 }, // fingertips
        { y: -0.068, rx: 0.018, rz: 0.036, oz: -0.002 }, // knuckles
        { y: -0.024, rx: 0.020, rz: 0.034 },             // palm
        { y:  0.008, rx: 0.022, rz: 0.024 }              // wrist join
      ]
    },
    {
      segs: 5,
      rings: [
        { y: -0.072, rx: 0.008, rz: 0.010, ox: 0.018, oz: -0.036 }, // thumb tip (inner +X / -Z)
        { y: -0.030, rx: 0.011, rz: 0.014, ox: 0.012, oz: -0.018 }
      ]
    }
  ]);

  lib.handRight = mergeLofts(gl, [
    {
      segs: 6,
      rings: [
        { y: -0.112, rx: 0.012, rz: 0.022, oz: -0.004 },
        { y: -0.068, rx: 0.018, rz: 0.036, oz: -0.002 },
        { y: -0.024, rx: 0.020, rz: 0.034 },
        { y:  0.008, rx: 0.022, rz: 0.024 }
      ]
    },
    {
      segs: 5,
      rings: [
        { y: -0.072, rx: 0.008, rz: 0.010, ox: -0.018, oz: -0.036 }, // thumb tip (inner -X / -Z)
        { y: -0.030, rx: 0.011, rz: 0.014, ox: -0.012, oz: -0.018 }
      ]
    }
  ]);

  // Joint spheres (prevent any gap when knees or elbows bend 90°!)
  lib.joint = createLoft(gl, [
    { y: -0.045, rx: 0.024, rz: 0.024 },
    { y:  0.000, rx: 0.048, rz: 0.048 },
    { y:  0.045, rx: 0.024, rz: 0.024 }
  ], 8);

  return lib;
}
