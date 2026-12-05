/**
 * CÚANDA RING RACERS — Closed-Circuit Track Builder, Surface Physics & Championship Arena
 * =======================================================================================
 * Track: "Circuito Marginal — Baía do Sol" (~580m closed loop, 18m wide)
 *   • Start/Finish checkered straight + Overhead Gantry + Grandstands
 *   • High-speed Sweeper -> S-Curve Chicane -> Jump Ramp -> Elevated Bridge (+5.2m)
 *   • Tight Drift Hairpin -> Illuminated Neon Tunnel -> Risk/Reward Shortcut (reconnected!)
 *   • Boost Pads, Power-Up Item Boxes, Interactive Cones, Guard Rails & Recovery Zones
 *   • Dedicated Championship Ring Arena at (0, 0, -240) for the mandatory Top-2 physical duel!
 */

const TRACK_HALF_WIDTH = 9.0; // 18m total road width — wide enough for clean overtakes!
const SHORTCUT_HALF_WIDTH = 5.5;

/**
 * Hand-crafted closed circuit control points `[x, y, z, tag]` designed for thrilling arcade racing:
 *   0..2 : Start/Finish Straight (+Z -> -Z? Actually counter-clockwise around the bay!)
 *   3..5 : Sweeping Coastal Turn + S-Curve
 *   6..8 : Jump Ramp + Elevated Bridge (+5.2m) + Landing Downslope
 *   9..11: Tight Hairpin (Drift Charge Level 3!)
 *   12..14: Illuminated Neon Tunnel + Final Chicane -> Back to Start/Finish Straight!
 */
const CIRCUIT_CONTROL_POINTS = [
  [  0.0, 0.0,   0.0, 'start'],     // 0: Start / Finish Line (heading +Z -> wait: toward -Z)
  [  0.0, 0.0, -42.0, 'straight'],  // 1: Fast straight end
  [ 24.0, 0.0, -76.0, 'sweeper'],   // 2: Wide Turn 1 entry
  [ 68.0, 0.4, -84.0, 'sweeper'],   // 3: Wide Turn 1 apex
  [104.0, 0.8, -56.0, 's_curve'],   // 4: S-Curve left
  [ 86.0, 1.4, -18.0, 's_curve'],   // 5: S-Curve right
  [116.0, 3.2,  16.0, 'ramp'],      // 6: Jump Ramp takeoff (+3.2m crest!)
  [112.0, 5.2,  58.0, 'bridge'],    // 7: Elevated Bridge crest (+5.2m)
  [ 82.0, 2.8,  92.0, 'downslope'], // 8: Bridge descent
  [ 34.0, 0.2, 102.0, 'hairpin'],   // 9: Hairpin entry
  [ -8.0, 0.0,  84.0, 'hairpin'],   // 10: Tight Hairpin apex
  [-54.0, 0.0,  96.0, 'tunnel'],    // 11: Neon Tunnel entry
  [-92.0, 0.0,  62.0, 'tunnel'],    // 12: Neon Tunnel mid
  [-86.0, 0.0,  14.0, 'chicane'],   // 13: Tunnel exit -> Final Sweeper
  [-44.0, 0.0,  34.0, 'chicane'],   // 14: Inner chicane bend
  [ -8.0, 0.0,  42.0, 'final'],     // 15: Final corner onto straight
];

/**
 * Risk/Reward Shortcut cutting across the final chicane (from Tunnel Exit #13 directly toward Start Straight #15)!
 * Connects seamlessly back to the main road with a dirt surface & boost pad reward.
 */
const SHORTCUT_CONTROL_POINTS = [
  [-86.0, 0.0, 14.0],
  [-62.0, 0.0,  4.0],
  [-36.0, 0.0, 10.0],
  [-12.0, 0.0, 28.0],
];

function catmullRomPoint(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  const f = (a, b, c, d) => 0.5 * (
    (2 * b) +
    (-a + c) * t +
    (2 * a - 5 * b + 4 * c - d) * t2 +
    (-a + 3 * b - 3 * c + d) * t3
  );
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]), f(p0[2], p1[2], p2[2], p3[2])];
}

function sampleClosedSpline(ctrlPts, samplesPerSeg = 12) {
  const n = ctrlPts.length;
  const raw = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrlPts[(i - 1 + n) % n];
    const p1 = ctrlPts[i];
    const p2 = ctrlPts[(i + 1) % n];
    const p3 = ctrlPts[(i + 2) % n];
    const tag = p1[3] || 'road';
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const pt = catmullRomPoint(p0, p1, p2, p3, t);
      raw.push({ x: pt[0], y: Math.max(0, pt[1]), z: pt[2], tag });
    }
  }

  // Compute arc length, tangents, normals & pitch slope at every sample
  let totalLen = 0;
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i];
    const nxt = raw[(i + 1) % raw.length];
    const prv = raw[(i - 1 + raw.length) % raw.length];
    cur.s = totalLen;
    const dx = nxt.x - cur.x, dy = nxt.y - cur.y, dz = nxt.z - cur.z;
    cur.segLen = Math.hypot(dx, dy, dz);
    totalLen += cur.segLen;

    // Smooth central tangent
    const tx = nxt.x - prv.x;
    const ty = nxt.y - prv.y;
    const tz = nxt.z - prv.z;
    const horiz = Math.hypot(tx, tz) || 1;
    cur.tx = tx / horiz;
    cur.tz = tz / horiz;
    cur.yaw = Math.atan2(cur.tx, cur.tz); // +Z forward matches Kenney GLB cars!
    cur.rx = -cur.tz; // right-hand lateral vector (pointing right of travel)
    cur.rz = cur.tx;
    cur.pitch = Math.atan2(ty, horiz);
  }
  for (let i = 0; i < raw.length; i++) {
    raw[i].u = raw[i].s / Math.max(1e-4, totalLen);
  }
  return { samples: raw, totalLength: totalLen };
}

function sampleOpenSpline(ctrlPts, samplesPerSeg = 8) {
  const n = ctrlPts.length;
  const pts = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrlPts[Math.max(0, i - 1)];
    const p1 = ctrlPts[i];
    const p2 = ctrlPts[i + 1];
    const p3 = ctrlPts[Math.min(n - 1, i + 2)];
    for (let s = 0; s < samplesPerSeg; s++) {
      const pt = catmullRomPoint(p0, p1, p2, p3, s / samplesPerSeg);
      pts.push({ x: pt[0], y: Math.max(0, pt[1]), z: pt[2] });
    }
  }
  const last = ctrlPts[n - 1];
  pts.push({ x: last[0], y: Math.max(0, last[1]), z: last[2] });
  for (let i = 0; i < pts.length; i++) {
    const nxt = pts[Math.min(pts.length - 1, i + 1)];
    const prv = pts[Math.max(0, i - 1)];
    const tx = nxt.x - prv.x, tz = nxt.z - prv.z;
    const l = Math.hypot(tx, tz) || 1;
    pts[i].tx = tx / l; pts[i].tz = tz / l;
    pts[i].yaw = Math.atan2(pts[i].tx, pts[i].tz);
    pts[i].rx = -pts[i].tz; pts[i].rz = pts[i].tx;
  }
  return pts;
}

/**
 * Build the complete closed Ring Racers circuit + Arena + Interactive Track Props + Validation Report.
 */
export function buildRingRacersTrack() {
  const { samples, totalLength } = sampleClosedSpline(CIRCUIT_CONTROL_POINTS, 10);
  const shortcutSamples = sampleOpenSpline(SHORTCUT_CONTROL_POINTS, 7);

  // 8 ordered Checkpoints distributed evenly around the closed loop (u = 0.0, 0.125, ..., 0.875)
  const checkpointCount = 8;
  const checkpoints = [];
  for (let c = 0; c < checkpointCount; c++) {
    const targetU = c / checkpointCount;
    const idx = Math.floor(targetU * samples.length) % samples.length;
    const p = samples[idx];
    checkpoints.push({
      index: c,
      u: p.u,
      s: p.s,
      x: p.x,
      y: p.y,
      z: p.z,
      tx: p.tx,
      tz: p.tz,
      yaw: p.yaw,
      radius: TRACK_HALF_WIDTH + 5.5,
    });
  }

  // Boost Pads placed strategically on the road (straight, after S-curve, bridge crest, shortcut exit)
  const boostPadFractions = [0.06, 0.34, 0.48, 0.69, 0.92];
  const boostPads = boostPadFractions.map((u, idx) => {
    const p = samples[Math.floor(u * samples.length) % samples.length];
    return { id: `boost_${idx}`, x: p.x, y: p.y + 0.03, z: p.z, yaw: p.yaw, radius: 4.0, isShortcut: false };
  });
  // Shortcut reward boost pad!
  const scMid = shortcutSamples[Math.floor(shortcutSamples.length * 0.65)];
  boostPads.push({ id: 'boost_shortcut', x: scMid.x, y: scMid.y + 0.03, z: scMid.z, yaw: scMid.yaw, radius: 3.8, isShortcut: true });

  // Power-Up Item Box rows (3 boxes across the track at 6 locations — deterministic & respawning!)
  const itemRowFractions = [0.11, 0.27, 0.44, 0.61, 0.77, 0.89];
  const itemBoxes = [];
  let boxId = 0;
  for (const u of itemRowFractions) {
    const p = samples[Math.floor(u * samples.length) % samples.length];
    for (const lat of [-4.2, 0.0, 4.2]) {
      itemBoxes.push({
        id: boxId++,
        x: p.x + p.rx * lat,
        y: p.y + 1.05,
        z: p.z + p.rz * lat,
        active: true,
        respawnTimer: 0,
        spin: boxId * 0.9,
      });
    }
  }

  // Collectible golden boost coins along racing lines (attracted by Magnet power-up!)
  const coins = [];
  let coinId = 0;
  for (let i = 4; i < samples.length; i += 7) {
    const p = samples[i];
    const lat = Math.sin(i * 0.5) * 3.0;
    coins.push({
      id: coinId++,
      x: p.x + p.rx * lat,
      y: p.y + 0.75,
      z: p.z + p.rz * lat,
      active: true,
      respawnTimer: 0,
    });
  }

  // Build WebGL2 Scene Entities for the Track, Guard Rails, Bridge Pillars, Neon Tunnel, Shortcut, Grandstands & Arena!
  const entities = [];
  const glbProps = [];
  let eid = 40000;
  const addBox = (name, pos, size, color, pbrMat, opts = {}) => {
    const ent = {
      id: eid++,
      name,
      tag: opts.tag || 'racing_track',
      kind: 0,
      pos: [Number(pos[0].toFixed(3)), Number(pos[1].toFixed(3)), Number(pos[2].toFixed(3))],
      size: [Number(size[0].toFixed(3)), Number(size[1].toFixed(3)), Number(size[2].toFixed(3))],
      rotation_y: opts.rotY || 0,
      color,
      pbrMat,
      solid: opts.solid ?? false,
      emissive: opts.emissive || 0,
      alpha: opts.alpha ?? 1.0,
      isGlass: Boolean(opts.isGlass),
      roughness: opts.roughness ?? 0.65,
      metalness: opts.metalness ?? 0.05,
      dynamic: Boolean(opts.dynamic),
      interactable: false,
    };
    entities.push(ent);
    return ent;
  };

  // Large coastal bay ground plane (turquoise water bay + warm Luanda coastal sand)
  addBox('Track_Ground_Bay', [12, -0.35, 8], [320, 0.30, 320], [0.22, 0.52, 0.34], 'pbr_grass');
  addBox('Track_Bay_Water', [150, -0.18, -110], [180, 0.20, 180], [0.10, 0.44, 0.68], 'pbr_water', { alpha: 0.78 });

  // Road Deck Segments + Red/White Kerbs + Guard Rails + Tunnel Arches + Bridge Pillars
  for (let i = 0; i < samples.length; i += 2) {
    const p = samples[i];
    const nxt = samples[(i + 2) % samples.length];
    const mx = (p.x + nxt.x) * 0.5;
    const my = (p.y + nxt.y) * 0.5;
    const mz = (p.z + nxt.z) * 0.5;
    const segLen = Math.hypot(nxt.x - p.x, nxt.z - p.z) + 1.4;
    const segYaw = Math.atan2(nxt.x - p.x, nxt.z - p.z);
    const rx = -Math.cos(segYaw);
    const rz = Math.sin(segYaw);

    // Main asphalt road surface
    const isStartSeg = i < 4 || i >= samples.length - 2;
    addBox(
      `RoadSeg_${i}`,
      [mx, my - 0.16, mz],
      [TRACK_HALF_WIDTH * 2, 0.20, segLen],
      isStartSeg ? [0.95, 0.95, 0.95] : [0.20, 0.21, 0.24],
      'pbr_asphalt',
      { rotY: segYaw }
    );

    // Center dashed lane stripe
    if (i % 4 === 0 && !isStartSeg) {
      addBox(`LaneDash_${i}`, [mx, my + 0.055, mz], [0.26, 0.02, segLen * 0.55], [0.96, 0.82, 0.22], 'pbr_plaster', { rotY: segYaw, emissive: 0.25 });
    }

    // Racing Kerbs (Red & White alternating) + Outer Guard Rails
    const kerbCol = (Math.floor(i / 2) % 2 === 0) ? [0.88, 0.18, 0.16] : [0.95, 0.95, 0.95];
    for (const side of [-1, 1]) {
      const kx = mx + rx * side * (TRACK_HALF_WIDTH + 0.55);
      const kz = mz + rz * side * (TRACK_HALF_WIDTH + 0.55);
      addBox(`Kerb_${i}_${side > 0 ? 'R' : 'L'}`, [kx, my - 0.08, kz], [1.1, 0.22, segLen], kerbCol, 'pbr_concrete', { rotY: segYaw });

      // Skip right-side guardrail right where the shortcut splits/merges!
      const isShortcutJoin = (i >= 116 && i <= 126) || (i >= 146 && i <= 156);
      if (!(side === -1 && isShortcutJoin)) {
        const gx = mx + rx * side * (TRACK_HALF_WIDTH + 1.45);
        const gz = mz + rz * side * (TRACK_HALF_WIDTH + 1.45);
        addBox(
          `GuardRail_${i}_${side > 0 ? 'R' : 'L'}`,
          [gx, my, gz],
          [0.36, 0.92, segLen],
          p.tag === 'tunnel' ? [0.16, 0.65, 0.95] : [0.82, 0.85, 0.90],
          'pbr_metal_painted',
          { rotY: segYaw, emissive: p.tag === 'tunnel' ? 0.6 : 0 }
        );
      }
    }

    // Elevated Bridge Pillars when road is elevated (> 1.6m)
    if (my > 1.6 && i % 6 === 0) {
      addBox(`BridgePillar_${i}_L`, [mx - rx * 7.2, 0, mz - rz * 7.2], [1.2, my, 1.2], [0.62, 0.64, 0.68], 'pbr_concrete');
      addBox(`BridgePillar_${i}_R`, [mx + rx * 7.2, 0, mz + rz * 7.2], [1.2, my, 1.2], [0.62, 0.64, 0.68], 'pbr_concrete');
    }

    // Illuminated Neon Tunnel Arches!
    if (p.tag === 'tunnel' && i % 4 === 0) {
      addBox(`TunnelPillarL_${i}`, [mx - rx * (TRACK_HALF_WIDTH + 1.2), my, mz - rz * (TRACK_HALF_WIDTH + 1.2)], [0.9, 6.2, 1.2], [0.14, 0.17, 0.24], 'pbr_concrete_dark', { rotY: segYaw });
      addBox(`TunnelPillarR_${i}`, [mx + rx * (TRACK_HALF_WIDTH + 1.2), my, mz + rz * (TRACK_HALF_WIDTH + 1.2)], [0.9, 6.2, 1.2], [0.14, 0.17, 0.24], 'pbr_concrete_dark', { rotY: segYaw });
      addBox(`TunnelRoof_${i}`, [mx, my + 5.8, mz], [TRACK_HALF_WIDTH * 2 + 3.2, 0.8, 3.8], [0.12, 0.15, 0.22], 'pbr_metal_dark', { rotY: segYaw });
      addBox(`TunnelNeon_${i}`, [mx, my + 5.55, mz], [TRACK_HALF_WIDTH * 1.7, 0.18, 0.45], [0.15, 0.92, 1.0], 'pbr_plaster', { rotY: segYaw, emissive: 2.2 });
    }
  }

  // Risk/Reward Shortcut dirt path + glowing chevron markers
  for (let i = 0; i < shortcutSamples.length - 1; i++) {
    const a = shortcutSamples[i], b = shortcutSamples[i + 1];
    const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5, mz = (a.z + b.z) * 0.5;
    const len = Math.hypot(b.x - a.x, b.z - a.z) + 1.2;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    addBox(`ShortcutDirt_${i}`, [mx, my - 0.14, mz], [SHORTCUT_HALF_WIDTH * 2, 0.18, len], [0.68, 0.48, 0.26], 'pbr_brick_red', { rotY: yaw });
    if (i % 4 === 0) {
      glbProps.push({
        modelKey: 'cone',
        modelUrl: '/assets/racing_cars/cone.glb',
        pos: [mx - Math.cos(yaw) * 5.2, my, mz + Math.sin(yaw) * 5.2],
        rotY: yaw,
        scale: 1.5,
      });
    }
  }

  // Start/Finish Gantry Arch + Checkered Banner + Grandstands!
  const s0 = samples[0];
  addBox('Start_Pillar_L', [s0.x - s0.rx * (TRACK_HALF_WIDTH + 1.6), 0, s0.z - s0.rz * (TRACK_HALF_WIDTH + 1.6)], [1.4, 8.5, 1.4], [0.92, 0.22, 0.18], 'pbr_metal_painted');
  addBox('Start_Pillar_R', [s0.x + s0.rx * (TRACK_HALF_WIDTH + 1.6), 0, s0.z + s0.rz * (TRACK_HALF_WIDTH + 1.6)], [1.4, 8.5, 1.4], [0.92, 0.22, 0.18], 'pbr_metal_painted');
  addBox('Start_Gantry_Top', [s0.x, 7.2, s0.z], [TRACK_HALF_WIDTH * 2 + 4.4, 1.5, 1.6], [0.10, 0.12, 0.18], 'pbr_metal_dark', { rotY: s0.yaw });
  addBox('Start_Neon_Banner', [s0.x, 7.55, s0.z - 0.85], [TRACK_HALF_WIDTH * 1.6, 0.65, 0.16], [1.0, 0.78, 0.18], 'pbr_plaster', { rotY: s0.yaw, emissive: 1.8 });
  // Checkered Finish Line Strip
  for (let k = -8; k <= 8; k += 2) {
    const col = ((k / 2) % 2 === 0) ? [0.98, 0.98, 0.98] : [0.08, 0.08, 0.10];
    addBox(`FinishCheck_${k}`, [s0.x + s0.rx * k, 0.06, s0.z + s0.rz * k], [2.0, 0.03, 2.4], col, 'pbr_plaster', { rotY: s0.yaw });
  }
  // Spectators Grandstand beside Start Straight
  for (let tier = 0; tier < 4; tier++) {
    addBox(`Grandstand_Tier_${tier}`, [s0.x + 15.5 + tier * 1.8, tier * 1.1, s0.z - 16], [1.8, 1.0, 34], tier % 2 === 0 ? [0.85, 0.25, 0.22] : [0.95, 0.78, 0.22], 'pbr_concrete');
  }
  addBox('Grandstand_Roof', [s0.x + 18.5, 6.2, s0.z - 16], [8.5, 0.35, 35], [0.92, 0.94, 0.98], 'pbr_metal_painted');

  // Boost Pads Visual Glow Strips
  for (const bp of boostPads) {
    addBox(`BoostPad_${bp.id}`, [bp.x, bp.y + 0.04, bp.z], [3.6, 0.06, 5.2], [0.15, 0.95, 1.0], 'pbr_plaster', { rotY: bp.yaw, emissive: 2.4 });
  }

  // Trackside Decorative Palm / Pine Landmark Trees & Safety Cones
  const treeSpots = [[28, -44], [52, -48], [62, 16], [34, 48], [-32, 68], [-58, -18], [-28, -42], [148, 22]];
  treeSpots.forEach(([tx, tz], idx) => {
    addBox(`TrackTreeTrunk_${idx}`, [tx, 0, tz], [0.7, 5.4, 0.7], [0.46, 0.30, 0.18], 'pbr_wood_dark');
    addBox(`TrackTreeCrown_${idx}`, [tx, 4.8, tz], [3.8, 2.2, 3.8], [0.18, 0.56, 0.24], 'pbr_grass');
  });

  // =========================================================================
  // CHAMPIONSHIP ARENA RING (PHASE B — Mandatory Physical Strength Duel!)
  // =========================================================================
  const arenaCenter = [0, 0, -240];
  addBox('Arena_Base_Floor', [arenaCenter[0], -0.25, arenaCenter[2]], [36, 0.35, 36], [0.14, 0.16, 0.22], 'pbr_concrete_dark');
  addBox('Arena_Ring_Mat', [arenaCenter[0], 0.10, arenaCenter[2]], [14, 0.36, 14], [0.85, 0.22, 0.20], 'pbr_plaster');
  addBox('Arena_Center_Seal', [arenaCenter[0], 0.47, arenaCenter[2]], [5.2, 0.04, 5.2], [0.98, 0.78, 0.18], 'pbr_plaster', { emissive: 0.8 });
  // Physical Arm/Hand Strength Contest Table right in the center of the Ring!
  addBox('Arena_Contest_Table_Base', [arenaCenter[0], 0.46, arenaCenter[2]], [1.4, 1.02, 2.2], [0.18, 0.20, 0.26], 'pbr_metal_dark', { solid: true });
  addBox('Arena_Contest_Table_Top', [arenaCenter[0], 1.48, arenaCenter[2]], [1.65, 0.12, 2.45], [0.95, 0.74, 0.22], 'pbr_wood_oak', { solid: true, emissive: 0.2 });
  // 4 Ring Corner Pillars + Golden Ropes + Stadium Spotlights
  for (const [cx, cz] of [[-6.8, -6.8], [6.8, -6.8], [-6.8, 6.8], [6.8, 6.8]]) {
    addBox(`Arena_Corner_${cx}_${cz}`, [arenaCenter[0] + cx, 0.46, arenaCenter[2] + cz], [0.55, 3.2, 0.55], [0.96, 0.78, 0.20], 'pbr_metal_painted', { emissive: 0.4 });
    addBox(`Arena_Light_${cx}_${cz}`, [arenaCenter[0] + cx, 3.66, arenaCenter[2] + cz], [0.85, 0.42, 0.85], [0.98, 0.94, 0.75], 'pbr_plaster', { emissive: 3.0 });
  }
  for (const ry of [1.25, 2.05, 2.85]) {
    addBox(`Arena_Rope_N_${ry}`, [arenaCenter[0], ry, arenaCenter[2] - 6.8], [13.6, 0.09, 0.09], [0.98, 0.78, 0.20], 'pbr_plaster', { emissive: 0.7 });
    addBox(`Arena_Rope_S_${ry}`, [arenaCenter[0], ry, arenaCenter[2] + 6.8], [13.6, 0.09, 0.09], [0.98, 0.78, 0.20], 'pbr_plaster', { emissive: 0.7 });
    addBox(`Arena_Rope_W_${ry}`, [arenaCenter[0] - 6.8, ry, arenaCenter[2]], [0.09, 0.09, 13.6], [0.98, 0.78, 0.20], 'pbr_plaster', { emissive: 0.7 });
    addBox(`Arena_Rope_E_${ry}`, [arenaCenter[0] + 6.8, ry, arenaCenter[2]], [0.09, 0.09, 13.6], [0.98, 0.78, 0.20], 'pbr_plaster', { emissive: 0.7 });
  }

  /**
   * Fast continuous track query for vehicle physics, AI look-ahead, boundary clamping & recovery!
   */
  function sampleTrackSurface(x, z) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d2 < bestDistSq) { bestDistSq = d2; bestIdx = i; }
    }
    const p = samples[bestIdx];
    const dx = x - p.x;
    const dz = z - p.z;
    const lateral = dx * p.rx + dz * p.rz; // signed lateral offset (+ = right, - = left)
    const dist = Math.sqrt(bestDistSq);

    // Check if vehicle is on the Risk/Reward Shortcut!
    let scDistSq = Infinity;
    let scBest = null;
    for (let i = 0; i < shortcutSamples.length; i++) {
      const sp = shortcutSamples[i];
      const d2 = (x - sp.x) * (x - sp.x) + (z - sp.z) * (z - sp.z);
      if (d2 < scDistSq) { scDistSq = d2; scBest = sp; }
    }
    const onShortcut = scDistSq <= (SHORTCUT_HALF_WIDTH + 1.2) * (SHORTCUT_HALF_WIDTH + 1.2);

    // Check Boost Pads
    let onBoostPad = false;
    for (const bp of boostPads) {
      if ((x - bp.x) * (x - bp.x) + (z - bp.z) * (z - bp.z) <= bp.radius * bp.radius) {
        onBoostPad = true;
        break;
      }
    }

    const onMainRoad = Math.abs(lateral) <= TRACK_HALF_WIDTH + 0.6;
    const onTrack = onMainRoad || onShortcut;
    const surface = onBoostPad
      ? 'boost_pad'
      : (onMainRoad ? 'asphalt' : (onShortcut ? 'shortcut_dirt' : 'offroad_sand'));

    const height = onMainRoad ? p.y : (onShortcut && scBest ? scBest.y : 0.0);

    return {
      onTrack,
      onMainRoad,
      onShortcut,
      onBoostPad,
      surface,
      height,
      slopePitch: onMainRoad ? p.pitch : 0,
      sampleIndex: bestIdx,
      s: p.s,
      u: p.u,
      lateral,
      distFromCenter: dist,
      centerX: p.x,
      centerY: p.y,
      centerZ: p.z,
      tx: p.tx,
      tz: p.tz,
      rx: p.rx,
      rz: p.rz,
      yaw: p.yaw,
      isRamp: p.tag === 'ramp',
      insideTunnel: p.tag === 'tunnel',
      maxAllowedLateral: TRACK_HALF_WIDTH + 0.35,
    };
  }

  /** Sample a point ahead on the racing line by `aheadDist` meters (for AI & Look-ahead camera). */
  function samplePointAtS(sDist) {
    const wrapped = ((sDist % totalLength) + totalLength) % totalLength;
    const targetU = wrapped / totalLength;
    const idx = Math.floor(targetU * samples.length) % samples.length;
    return samples[idx];
  }

  /** Formal mathematical validation of track continuity, checkpoints, shortcut reconnection & boundaries. */
  function validateTrackCircuit() {
    let maxSegGap = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = samples[i], b = samples[(i + 1) % samples.length];
      maxSegGap = Math.max(maxSegGap, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
    }
    const scStart = shortcutSamples[0];
    const scEnd = shortcutSamples[shortcutSamples.length - 1];
    const scStartDist = sampleTrackSurface(scStart.x, scStart.z).distFromCenter;
    const scEndDist = sampleTrackSurface(scEnd.x, scEnd.z).distFromCenter;
    const checkpointsOnRoad = checkpoints.every((cp) => sampleTrackSurface(cp.x, cp.z).onMainRoad);
    const closedLoopDist = Math.hypot(
      samples[samples.length - 1].x - samples[0].x,
      samples[samples.length - 1].z - samples[0].z
    );

    const passed =
      samples.length >= 120 &&
      totalLength >= 400 &&
      maxSegGap <= 8.0 &&
      closedLoopDist <= 8.0 &&
      checkpointsOnRoad &&
      scStartDist <= TRACK_HALF_WIDTH + 2.0 &&
      scEndDist <= TRACK_HALF_WIDTH + 6.0;

    return {
      passed,
      totalLength: Number(totalLength.toFixed(1)),
      sampleCount: samples.length,
      maxSegGap: Number(maxSegGap.toFixed(2)),
      closedLoopDist: Number(closedLoopDist.toFixed(2)),
      checkpointCount: checkpoints.length,
      checkpointsOnRoad,
      shortcutStartDist: Number(scStartDist.toFixed(2)),
      shortcutEndDist: Number(scEndDist.toFixed(2)),
      boostPadCount: boostPads.length,
      itemBoxCount: itemBoxes.length,
    };
  }

  return {
    name: 'Circuito Marginal — Baía do Sol',
    halfWidth: TRACK_HALF_WIDTH,
    totalLength,
    samples,
    shortcutSamples,
    checkpoints,
    boostPads,
    itemBoxes,
    coins,
    arenaCenter,
    entities,
    glbProps,
    sampleTrackSurface,
    samplePointAtS,
    validateTrackCircuit,
  };
}
