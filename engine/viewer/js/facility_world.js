/**
 * engine/viewer/js/facility_world.js
 * CÚANDA — ANIMATION & PHYSICS RESEARCH FACILITY
 *
 * Non-destructive expansion east of Test_Grounds (X: +18..+96, Z: -32..+34),
 * connected seamlessly to Road_Test_Strip (z=-7.2) by an elevated access bridge.
 *
 * Zones:
 *  - Access Bridge & Central Hub (X: +18..+50)
 *  - Zone A: Animation Showcase Gallery (auto-populated 1:1 from ana_animations.json)
 *  - Zone B: Locomotion Research Track (3 parallel 48m comparative tracks: Bridge / Flat / Uneven)
 *  - Zone C: Obstacle Navigation Arena (corridors, dead-ends, toggleable barriers for live A* testing)
 *  - Zone D: Ground Contact Laboratory (multi-angle ramps 12/20/28 deg + stairs 0.16/0.25/0.32m + curbs)
 *  - Zone E: Interactive Physics & Combat Studio (dynamic grabbable/throwable/pushable props, furniture, sparring)
 */

import {
  createCharacterAnimState,
  sampleRetargetedClip,
  computeGroundedRigSkinMatrices,
  probeGroundAt,
} from './animation_runtime.js';

// Teleport / Waypoint landmarks for Developer Menu & HUD
export const FACILITY_ZONES = [
  { id: 'test_grounds', name: 'Original Test Grounds', pos: [0.0, 0.0, 8.8], yaw: 0.0 },
  { id: 'bridge',       name: 'Access Bridge Portal',  pos: [18.5, 0.05, -7.2], yaw: Math.PI * 0.5 },
  { id: 'hub',          name: 'Facility Central Hub',  pos: [37.5, 0.03, -7.2], yaw: Math.PI * 0.5 },
  { id: 'gallery',      name: 'Zone A: Animation Gallery', pos: [52.0, 0.03, -13.5], yaw: 0.0 },
  { id: 'tracks',       name: 'Zone B: 3 Parallel Tracks', pos: [38.5, 0.03, 6.0], yaw: Math.PI * 0.5 },
  { id: 'nav_lab',      name: 'Zone C: Navigation Arena',  pos: [71.0, 0.03, -18.5], yaw: Math.PI * 0.5 },
  { id: 'ground_lab',   name: 'Zone D: Ground Contact Lab', pos: [41.0, 0.03, 25.0], yaw: Math.PI * 0.5 },
  { id: 'physics_lab',  name: 'Zone E: Physics & Combat Lab', pos: [68.0, 0.03, 25.0], yaw: Math.PI * 0.5 },
  { id: 'parkour',      name: 'Parkour & High-Wall Course', pos: [9.5, 0.0, 12.5], yaw: Math.PI * 0.5 },
  { id: 'west_bridge',  name: 'Ponte Oeste -> Casa WFC', pos: [-18.5, 0.05, -7.2], yaw: -Math.PI * 0.5 },
  { id: 'house_wfc',    name: 'Casa Moderna WFC (2 Andares)', pos: [-38.5, 0.05, -4.8], yaw: -Math.PI * 0.5 },
  { id: 'sokoban_puzzle', name: '🧩 Santuário Puzzle Sokoban (Sul)', pos: [0.0, 0.03, 23.2], yaw: Math.PI },
];

export const FACILITY_WORLD_BOUNDS = {
  minX: -78.0,
  maxX: 95.2,
  minZ: -31.2,
  maxZ: 54.0,
};

/**
 * Generates all static architectural entities, signs, barriers, ramps, stairs,
 * and initial dynamic physics props for the Research Facility.
 * Every entity follows the exact Cúanda scene schema (id, name, tag, kind, pos, size, ...).
 */
export function buildFacilityExpansion(startId = 1000) {
  let nextId = startId;
  const entities = [];
  const signs = [];
  const dynamicProps = [];

  const addBox = (name, tag, material, pos, size, color, opts = {}) => {
    const e = {
      id: nextId++,
      entity_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      name,
      tag,
      kind: 0, // Box
      material,
      pos: [pos[0], pos[1], pos[2]],
      size: [size[0], size[1], size[2]],
      color,
      solid: opts.solid !== false,
      climbable: Boolean(opts.climbable),
      interactable: Boolean(opts.interactable),
      interact_type: opts.interact_type || '',
      interact_label: opts.interact_label || '',
      rotation_y: opts.rotation_y || 0,
      toggleable: Boolean(opts.toggleable),
      disabled: Boolean(opts.disabled),
      facilityZone: opts.zone || 'facility',
    };
    entities.push(e);
    return e;
  };

  // ramp_dir: 0 = rises toward -Z, 1 = rises toward +Z, 2 = rises toward -X, 3 = rises toward +X
  const addRamp = (name, material, pos, size, rampDir, color, opts = {}) => {
    const e = {
      id: nextId++,
      entity_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      name,
      tag: 'ramp',
      kind: 4, // Ramp
      ramp_dir: rampDir,
      material,
      pos: [pos[0], pos[1], pos[2]],
      size: [size[0], size[1], size[2]],
      color,
      solid: true,
      facilityZone: opts.zone || 'facility',
    };
    entities.push(e);
    return e;
  };

  // Large Hollywood / Studio-style welcome billboard with support pillars + canvas texture!
  const addBillboard = (name, title, subtitle, accentHex, pos, rotY = 0, width = 7.4, height = 1.9, elevation = 3.2) => {
    const halfSpan = width * 0.42;
    const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
    // Two metallic support pillars
    for (const sgn of [-1, 1]) {
      const lx = sgn * halfSpan;
      addBox(
        `${name}_Pillar_${sgn < 0 ? 'L' : 'R'}`,
        'sign_pillar',
        'metal',
        [pos[0] + lx * cosR, pos[1], pos[2] - lx * sinR],
        [0.24, elevation + height * 0.5, 0.24],
        [0.28, 0.34, 0.42],
        { solid: true }
      );
    }
    const board = {
      id: nextId++,
      entity_id: name.toLowerCase(),
      name,
      tag: 'billboard',
      kind: 0,
      material: 'concrete',
      pos: [pos[0], pos[1] + elevation, pos[2]],
      size: [width, height, 0.22],
      color: [1.0, 1.0, 1.0],
      solid: false,
      rotation_y: rotY,
      signSpec: { title, subtitle, accent: accentHex, width: 1024, height: 256 },
    };
    entities.push(board);
    signs.push(board);
    return board;
  };

  // =========================================================================
  // 0. MAIN FACILITY GROUND SLAB & ACCESS BRIDGE (Connecting Test_Grounds X=+18 -> Facility X=+36)
  // =========================================================================
  addBox('Facility_Ground_Main', 'ground', 'concrete', [66.0, -0.5, 1.0], [62.0, 0.5, 68.0], [0.80, 0.82, 0.85]);
  // Ground valley bed beneath the Access Bridge (bridges visual gap between Test_Grounds X=20 and Facility X=35)
  addBox('Access_Bridge_Canal_Bed', 'ground', 'concrete', [27.5, -0.55, 1.0], [16.5, 0.5, 68.0], [0.58, 0.66, 0.74]);

  // Connecting road strip from Road_Test_Strip (x=18, z=-7.2) to Access Bridge
  addBox('Connector_Road_West', 'road', 'asphalt', [19.8, 0.0, -7.2], [3.6, 0.03, 5.2], [0.95, 0.95, 0.96]);

  // Elevated Access Bridge (x = 21.6 .. 35.6, z = -7.2, width 5.2m, deck height 1.15m)
  // ramp_dir: 2 rises toward +X (West ascent), 3 rises toward -X (East descent)
  addRamp('Access_Bridge_Ramp_W', 'sandstone', [23.6, 0.0, -7.2], [4.0, 1.15, 5.2], 2, [0.88, 0.86, 0.82], { zone: 'bridge' });
  addBox('Access_Bridge_Deck', 'stairs_top', 'asphalt', [28.6, 0.90, -7.2], [6.0, 0.25, 5.2], [0.86, 0.88, 0.92], { zone: 'bridge' });
  addRamp('Access_Bridge_Ramp_E', 'sandstone', [33.6, 0.0, -7.2], [4.0, 1.15, 5.2], 3, [0.88, 0.86, 0.82], { zone: 'bridge' });
  // Bridge structural piers + safety railings
  addBox('Access_Bridge_Pier_W', 'bridge_pier', 'concrete', [26.4, -0.05, -7.2], [0.65, 0.95, 4.8], [0.55, 0.58, 0.64]);
  addBox('Access_Bridge_Pier_E', 'bridge_pier', 'concrete', [30.8, -0.05, -7.2], [0.65, 0.95, 4.8], [0.55, 0.58, 0.64]);
  for (const rz of [-9.72, -4.68]) {
    addBox(`Access_Bridge_Rail_${rz < -7 ? 'N' : 'S'}`, 'railing', 'metal', [28.6, 1.15, rz], [6.0, 0.95, 0.14], [0.24, 0.48, 0.68]);
  }
  // Hollywood-style Main Entrance Billboard grounded cleanly to the valley floor (zero floating pillars!)
  addBillboard(
    'Billboard_Welcome_Facility',
    'WELCOME TO CUANDA FACILITY',
    'ANIMATION · PHYSICS · LOCOMOTION & AI RESEARCH',
    '#f3b35c',
    [28.6, -0.05, -10.8],
    0,
    9.6,
    2.2,
    4.65
  );

  // Central Hub Plaza & Connecting Roads/Sidewalks linking EVERY zone physically!
  addBox('Facility_Central_Hub', 'road', 'asphalt', [43.0, 0.0, -7.2], [15.0, 0.03, 7.0], [0.88, 0.90, 0.94], { zone: 'hub' });
  // North-South Spine Avenue connecting Zone A (North), Zone B (Mid), Zone D/E (South)
  addBox('Facility_Spine_Road', 'road', 'asphalt', [37.5, 0.0, 4.0], [3.8, 0.03, 56.0], [0.84, 0.87, 0.92], { zone: 'hub' });
  // East Perimeter Road connecting Zone C (North-East), Zone B Finish (East), Zone E (South-East)
  addBox('Facility_East_Road', 'road', 'asphalt', [92.5, 0.0, 4.0], [3.6, 0.03, 56.0], [0.84, 0.87, 0.92], { zone: 'hub' });
  // Cross Avenue between Tracks and Ground/Physics Labs (z = +16.8)
  addBox('Facility_South_Ave', 'sidewalk', 'sandstone', [65.0, 0.0, 16.8], [56.0, 0.08, 2.8], [0.95, 0.93, 0.88], { zone: 'hub' });
  // Cross Avenue between Gallery/NavLab and Hub (z = -10.4)
  addBox('Facility_North_Ave', 'sidewalk', 'sandstone', [65.0, 0.0, -10.4], [56.0, 0.08, 2.6], [0.95, 0.93, 0.88], { zone: 'hub' });

  // =========================================================================
  // ZONE A — ANIMATION SHOWCASE GALLERY (X: 39..68, Z: -29..-12)
  // =========================================================================
  addBox('Gallery_Floor_Plinth', 'sidewalk', 'concrete', [53.5, 0.0, -20.5], [29.0, 0.06, 17.2], [0.88, 0.91, 0.96], { zone: 'gallery' });
  // Decorative modern gallery canopy pillars along back wall
  for (let gx = 40; gx <= 67; gx += 9) {
    addBox(`Gallery_Pillar_${gx}`, 'structure', 'metal', [gx, 0.06, -28.6], [0.35, 3.8, 0.35], [0.22, 0.30, 0.40], { zone: 'gallery' });
  }
  addBox('Gallery_Back_Header', 'structure', 'metal', [53.5, 3.65, -28.6], [28.0, 0.35, 0.45], [0.18, 0.24, 0.34], { solid: false, zone: 'gallery' });
  addBillboard(
    'Billboard_ZoneA_Gallery',
    'ZONE A · ANIMATION GALLERY',
    'AUTO-SYNCED SHOWCASE · ALL RETARGETED CC0 CLIPS',
    '#7ae9b1',
    [53.5, 0.06, -29.8],
    0,
    9.2,
    2.0,
    3.6
  );

  // =========================================================================
  // ZONE B — LOCOMOTION RESEARCH TRACKS (3 PARALLEL 48M TRACKS, X: 40..88)
  // =========================================================================
  addBillboard(
    'Billboard_ZoneB_Tracks',
    'ZONE B · LOCOMOTION TRACKS',
    'TRACK 1: BRIDGE | TRACK 2: FLAT SPRINT | TRACK 3: UNEVEN',
    '#5ec4ff',
    [64.0, 0.0, -4.4],
    0,
    9.8,
    2.0,
    3.4
  );

  // Start Line (A, x=40) & Finish Line (B, x=88) visual strips spanning all 3 tracks
  addBox('Tracks_Start_Strip', 'road', 'sandstone', [40.0, 0.01, 6.0], [0.5, 0.04, 16.5], [0.30, 0.92, 0.55], { zone: 'tracks' });
  addBox('Tracks_Finish_Strip', 'road', 'sandstone', [88.0, 0.01, 6.0], [0.5, 0.04, 16.5], [0.95, 0.35, 0.32], { zone: 'tracks' });

  // --- TRACK 1 (z = 0.0): ELEVATED BRIDGE TRACK (progressive slopes 8.5°, 16.7° -> +2.40m -> descent) ---
  // ramp_dir: 2 rises toward +X (ascent), 3 rises toward -X (descent)
  addBox('Track1_Approach', 'road', 'asphalt', [42.0, 0.0, 0.0], [4.0, 0.03, 3.4], [0.75, 0.80, 0.90], { zone: 'tracks' });
  // Segment 1: gentle 8.5° climb (6m run, +0.9m rise: x=44..50)
  addRamp('Track1_Ramp_Up1', 'sandstone', [47.0, 0.0, 0.0], [6.0, 0.90, 3.4], 2, [0.92, 0.88, 0.80], { zone: 'tracks' });
  addBox('Track1_Landing_1', 'stairs_top', 'concrete', [51.5, 0.0, 0.0], [3.0, 0.90, 3.4], [0.80, 0.83, 0.88], { zone: 'tracks' });
  // Segment 2: steeper 16.7° climb (5m run, +1.5m rise: x=53..58 -> total 2.40m)
  addBox('Track1_SubBase_2', 'stairs_top', 'concrete', [55.5, 0.0, 0.0], [5.0, 0.90, 3.4], [0.64, 0.68, 0.75], { zone: 'tracks' });
  addRamp('Track1_Ramp_Up2', 'sandstone', [55.5, 0.90, 0.0], [5.0, 1.50, 3.4], 2, [0.94, 0.86, 0.74], { zone: 'tracks' });
  // High Elevated Bridge Deck (x=58..70, height 2.40m) with piers & safety rails!
  addBox('Track1_High_Deck', 'stairs_top', 'asphalt', [64.0, 2.15, 0.0], [12.0, 0.25, 3.4], [0.82, 0.86, 0.94], { zone: 'tracks' });
  addBox('Track1_Pier_1', 'bridge_pier', 'concrete', [61.0, 0.0, 0.0], [0.7, 2.15, 3.0], [0.54, 0.58, 0.64], { zone: 'tracks' });
  addBox('Track1_Pier_2', 'bridge_pier', 'concrete', [67.0, 0.0, 0.0], [0.7, 2.15, 3.0], [0.54, 0.58, 0.64], { zone: 'tracks' });
  for (const rz of [-1.62, 1.62]) {
    addBox(`Track1_Rail_${rz < 0 ? 'N' : 'S'}`, 'railing', 'metal', [64.0, 2.40, rz], [12.0, 0.85, 0.12], [0.22, 0.56, 0.82], { zone: 'tracks' });
  }
  // Descent back to ground (x=70..84)
  addBox('Track1_SubBase_Down', 'stairs_top', 'concrete', [72.5, 0.0, 0.0], [5.0, 0.90, 3.4], [0.64, 0.68, 0.75], { zone: 'tracks' });
  addRamp('Track1_Ramp_Down1', 'sandstone', [72.5, 0.90, 0.0], [5.0, 1.50, 3.4], 3, [0.94, 0.86, 0.74], { zone: 'tracks' });
  addBox('Track1_Landing_2', 'stairs_top', 'concrete', [76.5, 0.0, 0.0], [3.0, 0.90, 3.4], [0.80, 0.83, 0.88], { zone: 'tracks' });
  addRamp('Track1_Ramp_Down2', 'sandstone', [81.0, 0.0, 0.0], [6.0, 0.90, 3.4], 3, [0.92, 0.88, 0.80], { zone: 'tracks' });
  addBox('Track1_Exit', 'road', 'asphalt', [86.5, 0.0, 0.0], [5.0, 0.03, 3.4], [0.75, 0.80, 0.90], { zone: 'tracks' });

  // Observation Walkway between Track 1 and Track 2 (z = +3.0)
  addBox('Tracks_Walkway_12', 'sidewalk', 'sandstone', [64.0, 0.0, 3.0], [48.0, 0.10, 1.4], [0.92, 0.90, 0.86], { zone: 'tracks' });

  // --- TRACK 2 (z = +6.0): FLAT SPRINT TRACK (48m perfectly flat + distance markers) ---
  addBox('Track2_Flat_Strip', 'road', 'asphalt', [64.0, 0.0, 6.0], [50.0, 0.03, 3.4], [0.92, 0.94, 0.98], { zone: 'tracks' });
  for (const mx of [52, 64, 76]) {
    addBox(`Track2_Marker_${mx}`, 'road', 'sandstone', [mx, 0.015, 6.0], [0.28, 0.03, 3.2], [0.98, 0.82, 0.34], { zone: 'tracks' });
  }

  // Observation Walkway between Track 2 and Track 3 (z = +9.0)
  addBox('Tracks_Walkway_23', 'sidewalk', 'sandstone', [64.0, 0.0, 9.0], [48.0, 0.10, 1.4], [0.92, 0.90, 0.86], { zone: 'tracks' });

  // --- TRACK 3 (z = +12.0): UNEVEN TERRAIN TRACK (depressions/holes, mounds, ramps, low obstacles) ---
  addBox('Track3_Base_A', 'road', 'asphalt', [42.5, 0.0, 12.0], [5.0, 0.03, 3.4], [0.78, 0.74, 0.68], { zone: 'tracks' });
  // Mound 1 (ramp up -> cap -> ramp down: x=45.8..52.2)
  addRamp('Track3_Mound1_Up', 'terracotta', [47.0, 0.0, 12.0], [2.4, 0.32, 3.4], 2, [0.85, 0.68, 0.52], { zone: 'tracks' });
  addBox('Track3_Mound1_Top', 'stairs', 'terracotta', [49.0, 0.0, 12.0], [1.6, 0.32, 3.4], [0.82, 0.65, 0.50], { zone: 'tracks' });
  addRamp('Track3_Mound1_Dn', 'terracotta', [51.0, 0.0, 12.0], [2.4, 0.32, 3.4], 3, [0.85, 0.68, 0.52], { zone: 'tracks' });
  // Raised shoulders creating a central depression/trench (x=53..59)
  addBox('Track3_Ridge_N', 'stairs', 'sandstone', [56.0, 0.0, 10.9], [5.5, 0.22, 1.1], [0.86, 0.80, 0.70], { zone: 'tracks' });
  addBox('Track3_Ridge_S', 'stairs', 'sandstone', [56.0, 0.0, 13.1], [5.5, 0.22, 1.1], [0.86, 0.80, 0.70], { zone: 'tracks' });
  // Asymmetric staggered bumps (left/right height difference for IK leg compensation!)
  addBox('Track3_Bump_L1', 'stairs', 'concrete', [61.5, 0.0, 11.2], [2.6, 0.18, 1.6], [0.78, 0.76, 0.72], { zone: 'tracks' });
  addBox('Track3_Bump_R1', 'stairs', 'concrete', [63.5, 0.0, 12.8], [2.6, 0.24, 1.6], [0.74, 0.72, 0.68], { zone: 'tracks' });
  // Low obstacle box in center (forces lateral steering / avoidance!)
  addBox('Track3_Obstacle_1', 'obstacle', 'crate', [68.5, 0.0, 11.7], [0.85, 0.75, 0.95], [0.95, 0.62, 0.35], { zone: 'tracks', climbable: false });
  // Steep ripple waves (x=71.9..76.3)
  addRamp('Track3_Wave1_Up', 'sandstone', [73.0, 0.0, 12.0], [2.2, 0.42, 3.4], 2, [0.88, 0.80, 0.68], { zone: 'tracks' });
  addRamp('Track3_Wave1_Dn', 'sandstone', [75.2, 0.0, 12.0], [2.2, 0.42, 3.4], 3, [0.88, 0.80, 0.68], { zone: 'tracks' });
  addBox('Track3_Step_Low', 'stairs', 'concrete', [78.5, 0.0, 12.0], [2.0, 0.20, 3.4], [0.76, 0.78, 0.82], { zone: 'tracks' });
  addBox('Track3_Obstacle_2', 'obstacle', 'crate', [82.5, 0.0, 12.6], [0.85, 0.75, 0.95], [0.95, 0.62, 0.35], { zone: 'tracks', climbable: false });
  addBox('Track3_Base_B', 'road', 'asphalt', [86.8, 0.0, 12.0], [4.6, 0.03, 3.4], [0.78, 0.74, 0.68], { zone: 'tracks' });

  // =========================================================================
  // ZONE C — OBSTACLE & NAVIGATION ARENA (X: 70..91, Z: -28..-12)
  // =========================================================================
  addBox('NavLab_Floor', 'sidewalk', 'concrete', [80.5, 0.0, -20.0], [21.0, 0.04, 16.5], [0.82, 0.86, 0.90], { zone: 'nav_lab' });
  addBillboard(
    'Billboard_ZoneC_NavLab',
    'ZONE C · NAVIGATION ARENA',
    'DYNAMIC A* · OBSTACLE AVOIDANCE · BLOCK RECOVERY',
    '#ff9f5e',
    [80.5, 0.04, -29.8],
    0,
    8.8,
    2.0,
    3.6
  );
  // Outer perimeter low walls with wide West (x=70) & East (x=91) entryways
  addBox('NavLab_Wall_N', 'wall', 'concrete', [80.5, 0.04, -28.0], [21.0, 1.8, 0.35], [0.68, 0.72, 0.78], { zone: 'nav_lab' });
  addBox('NavLab_Wall_S_W', 'wall', 'concrete', [74.5, 0.04, -12.0], [9.0, 1.8, 0.35], [0.68, 0.72, 0.78], { zone: 'nav_lab' });
  addBox('NavLab_Wall_S_E', 'wall', 'concrete', [87.0, 0.04, -12.0], [8.0, 1.8, 0.35], [0.68, 0.72, 0.78], { zone: 'nav_lab' });

  // Interior maze partitions creating 3 routes (North corridor, Center shortcut, South bypass) + Dead-End pocket!
  addBox('NavLab_Divider_1', 'wall', 'concrete', [76.5, 0.04, -22.8], [0.40, 1.6, 5.2], [0.58, 0.66, 0.76], { zone: 'nav_lab' });
  addBox('NavLab_Divider_2', 'wall', 'concrete', [83.5, 0.04, -17.2], [0.40, 1.6, 5.2], [0.58, 0.66, 0.76], { zone: 'nav_lab' });
  addBox('NavLab_DeadEnd_Cap', 'wall', 'terracotta', [80.0, 0.04, -25.2], [6.6, 1.6, 0.35], [0.85, 0.42, 0.36], { zone: 'nav_lab' });
  // Crates inside corridors
  addBox('NavLab_Crate_1', 'crate', 'crate', [79.5, 0.04, -19.8], [1.1, 1.1, 1.1], [0.95, 0.78, 0.52], { zone: 'nav_lab', climbable: true });
  addBox('NavLab_Crate_2', 'crate', 'crate', [86.8, 0.04, -23.5], [1.1, 1.1, 1.1], [0.95, 0.78, 0.52], { zone: 'nav_lab', climbable: true });

  // Toggleable Temporary Barriers (Dev Menu can toggle ON/OFF live to force NPCs to re-route via A*!)
  addBox('NavLab_Barrier_Center', 'barrier', 'metal', [80.0, 0.04, -17.2], [0.35, 1.45, 3.6], [0.96, 0.32, 0.28], {
    zone: 'nav_lab', toggleable: true, disabled: true,
  });
  addBox('NavLab_Barrier_North', 'barrier', 'metal', [83.5, 0.04, -24.0], [0.35, 1.45, 3.8], [0.96, 0.32, 0.28], {
    zone: 'nav_lab', toggleable: true, disabled: true,
  });

  // =========================================================================
  // ZONE D — GROUND CONTACT LABORATORY (X: 39..62, Z: +19..+32)
  // =========================================================================
  addBox('GroundLab_Floor', 'sidewalk', 'concrete', [50.5, 0.0, 25.5], [23.0, 0.04, 13.5], [0.86, 0.88, 0.92], { zone: 'ground_lab' });
  addBillboard(
    'Billboard_ZoneD_GroundLab',
    'ZONE D · GROUND CONTACT LAB',
    'STAIRS (16/25/32CM) · RAMPS (12/20/28 DEG) · TWO-BONE IK',
    '#d29bff',
    [50.5, 0.04, 33.0],
    Math.PI,
    9.2,
    2.0,
    3.4
  );

  // Set 1: Gentle 0.16m Stairs (5 steps -> 0.80m deck) at x=42.0
  for (let s = 0; s < 5; s++) {
    addBox(`GroundLab_Stair16_${s+1}`, 'stairs', 'sandstone', [42.2, 0.04, 21.0 + s * 0.52], [2.4, (s + 1) * 0.16, 0.52], [0.94 - s*0.02, 0.92 - s*0.02, 0.86], { zone: 'ground_lab' });
  }
  addBox('GroundLab_Deck_1', 'stairs_top', 'concrete', [42.2, 0.04, 24.4], [2.6, 0.80, 2.2], [0.76, 0.82, 0.88], { zone: 'ground_lab' });
  // Ramp 12° coming down from Deck 1 toward +Z (ramp_dir: 0 rises toward -Z)
  addRamp('GroundLab_Ramp_12deg', 'sandstone', [42.2, 0.04, 27.4], [2.4, 0.80, 3.8], 0, [0.90, 0.86, 0.78], { zone: 'ground_lab' });

  // Set 2: Standard 0.25m Stairs (4 steps -> 1.00m deck) at x=48.5
  for (let s = 0; s < 4; s++) {
    addBox(`GroundLab_Stair25_${s+1}`, 'stairs', 'sandstone', [48.5, 0.04, 21.0 + s * 0.55], [2.4, (s + 1) * 0.25, 0.55], [0.88, 0.90, 0.94], { zone: 'ground_lab' });
  }
  addBox('GroundLab_Deck_2', 'stairs_top', 'concrete', [48.5, 0.04, 24.2], [2.6, 1.00, 2.2], [0.74, 0.80, 0.88], { zone: 'ground_lab' });
  // Ramp 20° coming down from Deck 2
  addRamp('GroundLab_Ramp_20deg', 'terracotta', [48.5, 0.04, 26.7], [2.4, 1.00, 2.75], 0, [0.92, 0.76, 0.62], { zone: 'ground_lab' });

  // Set 3: Steep 0.32m Stairs (4 steps -> 1.28m deck) + 28° Ramp at x=55.5
  for (let s = 0; s < 4; s++) {
    addBox(`GroundLab_Stair32_${s+1}`, 'stairs', 'terracotta', [55.5, 0.04, 21.0 + s * 0.58], [2.4, (s + 1) * 0.32, 0.58], [0.92, 0.78, 0.66], { zone: 'ground_lab' });
  }
  addBox('GroundLab_Deck_3', 'stairs_top', 'concrete', [55.5, 0.04, 24.3], [2.6, 1.28, 2.2], [0.76, 0.78, 0.84], { zone: 'ground_lab' });
  addRamp('GroundLab_Ramp_28deg', 'terracotta', [55.5, 0.04, 26.6], [2.4, 1.28, 2.40], 0, [0.90, 0.66, 0.54], { zone: 'ground_lab' });

  // Sidewalk curb & stepping-stone jump pads (x=60.0)
  addBox('GroundLab_Curb_14', 'sidewalk', 'sandstone', [59.8, 0.04, 22.0], [1.8, 0.14, 3.2], [0.95, 0.93, 0.88], { zone: 'ground_lab' });
  addBox('GroundLab_Curb_24', 'sidewalk', 'sandstone', [59.8, 0.04, 26.0], [1.8, 0.24, 3.2], [0.90, 0.88, 0.82], { zone: 'ground_lab' });
  addBox('GroundLab_JumpPad', 'climb_pad', 'metal', [59.8, 0.04, 29.6], [1.8, 0.55, 1.8], [0.35, 0.72, 0.92], { zone: 'ground_lab', climbable: true });

  // =========================================================================
  // ZONE E — INTERACTIVE PHYSICS & COMBAT STUDIO (X: 65..91, Z: +19..+32)
  // =========================================================================
  addBox('PhysicsLab_Floor', 'sidewalk', 'concrete', [78.0, 0.0, 25.5], [26.0, 0.04, 13.5], [0.84, 0.86, 0.90], { zone: 'physics_lab' });
  addBillboard(
    'Billboard_ZoneE_PhysicsLab',
    'ZONE E · PHYSICS & COMBAT LAB',
    'PICK UP · THROW · PUSH · SIT · LIE · PUNCH · BLOCK',
    '#ff7888',
    [78.0, 0.04, 33.0],
    Math.PI,
    9.2,
    2.0,
    3.4
  );

  // Interactive Furniture (Sit / Lie / Table) inside Physics Studio!
  addBox('Facility_Table_01', 'table', 'wood', [70.0, 0.04, 23.0], [1.8, 0.76, 1.0], [0.88, 0.76, 0.62], { zone: 'physics_lab' });
  addBox('Facility_Chair_01', 'chair', 'wood', [70.0, 0.04, 24.4], [0.60, 0.50, 0.60], [0.92, 0.76, 0.54], {
    zone: 'physics_lab', interactable: true, interact_type: 'sit', interact_label: '[E] Sentar na Cadeira (Lab)',
  });
  addBox('Facility_Chair_02', 'chair', 'wood', [72.2, 0.04, 24.4], [0.60, 0.50, 0.60], [0.92, 0.76, 0.54], {
    zone: 'physics_lab', interactable: true, interact_type: 'sit', interact_label: '[E] Sentar na Cadeira 2',
  });
  addBox('Facility_Bed_01', 'bed', 'fabric_blue', [67.8, 0.04, 28.8], [2.1, 0.54, 1.15], [0.76, 0.84, 0.96], {
    zone: 'physics_lab', interactable: true, interact_type: 'lie', interact_label: '[E] Deitar na Cama (Lab)',
  });

  // Dynamic Physics Props (Grabbable, Carryable in Ana's Right Hand, Drop, Throw with Gravity/Bounce, Pushable!)
  const addDynamicProp = (name, shape, pos, size, color, mass = 1.0) => {
    dynamicProps.push({
      id: nextId++,
      name,
      shape, // 'box' | 'sphere'
      x: pos[0], y: pos[1], z: pos[2],
      vx: 0, vy: 0, vz: 0,
      rotY: 0,
      size: [size[0], size[1], size[2]],
      color,
      mass,
      heldBy: null, // 'player' | npcId | null
      homePos: [pos[0], pos[1], pos[2]],
    });
  };
  // Stackable crates
  addDynamicProp('Crate_Stack_A', 'box', [76.5, 0.04, 23.0], [0.52, 0.52, 0.52], [0.92, 0.68, 0.36], 1.4);
  addDynamicProp('Crate_Stack_B', 'box', [76.5, 0.56, 23.0], [0.48, 0.48, 0.48], [0.88, 0.60, 0.32], 1.2);
  addDynamicProp('Crate_Push_1',  'box', [78.2, 0.04, 23.8], [0.62, 0.62, 0.62], [0.84, 0.52, 0.30], 2.0);
  // Grabbable / Throwable test cubes & spheres
  addDynamicProp('Prop_Cube_Red',    'box',    [70.2, 0.80, 23.0], [0.24, 0.24, 0.24], [0.95, 0.32, 0.30], 0.6);
  addDynamicProp('Prop_Cube_Cyan',   'box',    [69.6, 0.80, 23.0], [0.24, 0.24, 0.24], [0.30, 0.82, 0.96], 0.6);
  addDynamicProp('Prop_Sphere_Gold', 'sphere', [74.5, 0.04, 26.5], [0.36, 0.36, 0.36], [0.98, 0.78, 0.26], 0.5);
  addDynamicProp('Prop_Sphere_Mint', 'sphere', [76.2, 0.04, 26.8], [0.36, 0.36, 0.36], [0.34, 0.90, 0.66], 0.5);
  addDynamicProp('Prop_Ball_Heavy',  'sphere', [78.0, 0.04, 26.5], [0.46, 0.46, 0.46], [0.76, 0.48, 0.96], 1.5);

  // =========================================================================
  // PARKOUR & HIGH-WALL CLIMBING COURSE (SE Courtyard — immediately visible on spawn!)
  // Escalating heights: 1.05m Vault Wall -> 1.85m Climb Wall -> 2.55m High Wall -> 3.05m Tower!
  // =========================================================================
  addBox('Parkour_Vault_Wall_1.05m', 'parkour_wall', 'brick',    [11.8, 0.0, 11.2], [0.45, 1.05, 3.6], [0.95, 0.62, 0.38], { zone: 'parkour' });
  addBox('Parkour_Climb_Wall_1.85m', 'parkour_wall', 'concrete', [14.6, 0.0, 11.2], [1.90, 1.85, 3.6], [0.84, 0.88, 0.94], { zone: 'parkour' });
  addBox('Parkour_High_Wall_2.55m',  'parkour_wall', 'brick',    [14.6, 0.0, 15.6], [2.10, 2.55, 3.4], [0.90, 0.54, 0.36], { zone: 'parkour' });
  addBox('Parkour_Tower_Wall_3.05m', 'parkour_wall', 'sandstone',[10.6, 0.0, 16.0], [2.20, 3.05, 3.2], [0.94, 0.84, 0.64], { zone: 'parkour' });

  return { entities, signs, dynamicProps, nextId };
}

/**
 * Dynamically builds the Animation Showcase Gallery (Zone A) 1:1 from anaAnimPack.clips!
 * Adding new clips to ana_animations.json automatically spawns new gallery mannequins!
 */
export function buildAnimationGalleryFromPack(anaAnimPack, startEntityId = 4000) {
  if (!anaAnimPack || !anaAnimPack.clips) return { dolls: [], pedestalEntities: [], labelEntities: [] };
  const clipNames = Object.keys(anaAnimPack.clips);
  const dolls = [];
  const pedestalEntities = [];
  const labelEntities = [];
  let eid = startEntityId;

  // Arrange into 3 neat parallel rows with generous walking aisles (4.6m between rows, 2.05m between dolls)
  const colsPerRow = Math.ceil(clipNames.length / 3); // e.g. 38 -> 13 per row
  const rowZ = [-26.2, -21.2, -16.2];
  const startX = 40.8;
  const stepX = Math.min(2.15, 26.4 / Math.max(1, colsPerRow - 1));

  clipNames.forEach((clipKey, i) => {
    const clip = anaAnimPack.clips[clipKey];
    const row = Math.floor(i / colsPerRow);
    const col = i % colsPerRow;
    const x = startX + col * stepX;
    const z = rowZ[Math.min(2, row)];
    const y = 0.06; // Gallery plinth height

    // Small low exhibition pedestal
    pedestalEntities.push({
      id: eid++,
      entity_id: `gallery_pedestal_${clipKey}`,
      name: `Pedestal_${clipKey}`,
      tag: 'gallery_pedestal',
      kind: 0,
      material: 'concrete',
      pos: [x, y, z],
      size: [0.95, 0.08, 0.95],
      color: [0.24, 0.30, 0.40],
      solid: false,
      facilityZone: 'gallery',
    });

    // Individual readable nameplate in front of each doll!
    const catColors = {
      Locomotion: '#7ae9b1',
      Posture: '#5ec4ff',
      Movement: '#ffd166',
      Interaction: '#ff9f5e',
      Social: '#f48fb1',
      Combat: '#ff6b6b',
      Recovery: '#d29bff',
    };
    const labelEnt = {
      id: eid++,
      entity_id: `gallery_label_${clipKey}`,
      name: `Label_${clipKey}`,
      tag: 'billboard',
      kind: 0,
      material: 'concrete',
      pos: [x, y + 0.16, z + 0.72],
      size: [1.18, 0.30, 0.05],
      color: [1, 1, 1],
      solid: false,
      rotation_y: 0,
      signSpec: {
        title: `#${String(i + 1).padStart(2, '0')} ${clipKey.toUpperCase()}`,
        subtitle: `${(clip.category || 'ANIM').toUpperCase()} · ${clip.source}`,
        accent: catColors[clip.category] || '#7ae9b1',
        width: 512,
        height: 128,
      },
    };
    labelEntities.push(labelEnt);

    dolls.push({
      index: i,
      id: `doll_${clipKey}`,
      clipKey,
      category: clip.category || 'General',
      source: clip.source || 'CC0',
      sourceClip: clip.sourceClip || clipKey,
      x,
      y: y + 0.08, // stands right on top of the 8cm exhibition pedestal!
      z,
      yaw: Math.PI, // faces +Z (toward the visitor aisle!)
      phase: (i * 0.13) % 1.0,
      paused: false,
      loop: true,
      speed: 1.0,
      animState: createCharacterAnimState(),
      rigSkinFlat: null,
      rigWorldMats: null,
      lodAccum: 0,
    });
  });

  return { dolls, pedestalEntities, labelEntities };
}

const GALLERY_NO_GROUND_CLIPS = new Set([
  'sit_enter', 'sit_idle', 'sit_exit', 'lie_down', 'lie_idle', 'lie_exit',
  'jump_start', 'jump_loop', 'roll', 'kick', 'death', 'recover',
]);

/**
 * Steps all Gallery Showcase Mannequins with distance + frustum Animation LOD!
 * - Within 14m: full 60Hz update
 * - 14m..28m: 30Hz update
 * - > 28m: 12Hz update (or paused off-screen / culled past maxDist)
 * Strictly fixed world position — zero root drift!
 */
export function stepAnimationGallery(dolls, anaAnimPack, rigModel, camPos, dt, opts = null) {
  if (!dolls || !dolls.length || !anaAnimPack || !rigModel) return;
  const culler = opts && opts.culler ? opts.culler : null;
  const maxDist = (opts && opts.maxDist) ? opts.maxDist : 58;
  const maxDistSq = maxDist * maxDist;
  const lodBias = (opts && opts.lodBias) ? opts.lodBias : 1.0;
  const nearSq = (14 * lodBias) * (14 * lodBias);
  const midSq  = (28 * lodBias) * (28 * lodBias);

  for (let i = 0; i < dolls.length; i++) {
    const d = dolls[i];
    const clip = anaAnimPack.clips[d.clipKey];
    if (!clip) continue;

    const dx = d.x - camPos[0], dz = d.z - camPos[2];
    const distSq = dx * dx + dz * dz;
    if (d.rigSkinFlat) {
      if (distSq > maxDistSq) continue;
      if (culler && !culler.testSphere(d.x, d.y + 0.85, d.z, 1.35)) continue;
    }

    const updateInterval = distSq < nearSq ? 0 : (distSq < midSq ? 1 / 30 : 1 / 12);
    d.lodAccum += dt;
    if (d.rigSkinFlat && d.lodAccum < updateInterval) continue;
    const stepDt = d.lodAccum;
    d.lodAccum = 0;

    if (!d.paused) {
      const dur = Math.max(0.15, clip.duration);
      d.phase += (stepDt * d.speed) / dur;
      if (d.loop) d.phase = ((d.phase % 1) + 1) % 1;
      else d.phase = Math.min(1, d.phase);
    }

    const sample = sampleRetargetedClip(clip, d.phase);
    // Strip any subtle pelvis XZ drift so gallery mannequins stay rigidly centered on their pedestal!
    sample.pelvis[0] = 0;
    sample.pelvis[2] = 0;
    const useGroundIK = distSq < midSq && !GALLERY_NO_GROUND_CLIPS.has(d.clipKey);

    const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, sample, d.animState, {
      x: d.x, y: d.y, z: d.z, yaw: d.yaw,
      speed: 0, allowFootLock: false,
      dt: Math.min(0.05, Math.max(0.016, stepDt)),
      sceneData: null, // probeGroundAt returns flat pedestal top y === d.y!
      enableIK: useGroundIK,
    });
    d.rigSkinFlat = res.skinFlat;
    d.rigWorldMats = res.world;
  }
}

/**
 * Steps dynamic physics props (Zone E + Dev-Menu spawned objects):
 * gravity, ground/ramp/table support, wall bounce, player pushing, and right-hand socket carrying!
 */
export function stepDynamicProps(props, dt, sceneData, player, playerHandWorldPos) {
  if (!props || !props.length) return;
  const G = -16.5;
  for (const p of props) {
    if (p.heldBy === 'player' && playerHandWorldPos) {
      p.x += (playerHandWorldPos[0] - p.x) * Math.min(1, dt * 28);
      p.y += (playerHandWorldPos[1] - p.size[1] * 0.5 - p.y) * Math.min(1, dt * 28);
      p.z += (playerHandWorldPos[2] - p.z) * Math.min(1, dt * 28);
      p.vx = 0; p.vy = 0; p.vz = 0;
      p.rotY = -player.yaw;
      continue;
    }
    if (p.heldBy && p.heldBy !== 'player') continue; // managed by carrier NPC

    // Gravity & integration
    p.vy += G * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;

    // Ground & solid-top support (including Facility_Table_01, floors, ramps, stairs!)
    let floorY = probeGroundAt(sceneData, p.x, p.z, p.y + 0.15).y;
    if (sceneData && sceneData.entities) {
      for (const e of sceneData.entities) {
        if (!e.solid || e.disabled || e.tag === 'ground') continue;
        const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
        if (Math.abs(p.x - e.pos[0]) <= hx + p.size[0] * 0.35 &&
            Math.abs(p.z - e.pos[2]) <= hz + p.size[2] * 0.35) {
          const topY = e.pos[1] + e.size[1];
          if (topY <= p.y + 0.18 && topY > floorY) floorY = topY;
        }
      }
    }
    // Prop-on-prop stacking support!
    for (const other of props) {
      if (other === p || other.heldBy) continue;
      if (Math.abs(p.x - other.x) < (p.size[0] + other.size[0]) * 0.45 &&
          Math.abs(p.z - other.z) < (p.size[2] + other.size[2]) * 0.45) {
        const topY = other.y + other.size[1];
        if (topY <= p.y + 0.16 && topY > floorY) floorY = topY;
      }
    }

    if (p.y <= floorY) {
      p.y = floorY;
      if (p.vy < -1.8) {
        p.vy = -p.vy * (p.shape === 'sphere' ? 0.55 : 0.28);
      } else {
        p.vy = 0;
      }
      const drag = p.shape === 'sphere' ? Math.exp(-1.8 * dt) : Math.exp(-6.5 * dt);
      p.vx *= drag;
      p.vz *= drag;
      if (Math.hypot(p.vx, p.vz) < 0.03) { p.vx = 0; p.vz = 0; }
    } else {
      const airDrag = Math.exp(-0.35 * dt);
      p.vx *= airDrag;
      p.vz *= airDrag;
    }

    // Player physical pushing!
    if (player) {
      const dx = p.x - player.x, dz = p.z - player.z;
      const dist = Math.hypot(dx, dz);
      const minR = 0.38 + Math.max(p.size[0], p.size[2]) * 0.48;
      if (dist > 1e-4 && dist < minR && Math.abs(p.y - player.y) < 1.2) {
        const nx = dx / dist, nz = dz / dist;
        const pushForce = (minR - dist) * 10.5 / Math.max(0.4, p.mass);
        p.vx += nx * pushForce * dt * 12;
        p.vz += nz * pushForce * dt * 12;
        p.x += nx * (minR - dist) * 0.55;
        p.z += nz * (minR - dist) * 0.55;
      }
    }

    // Clamp to facility bounds
    if (p.x < FACILITY_WORLD_BOUNDS.minX) { p.x = FACILITY_WORLD_BOUNDS.minX; p.vx = Math.abs(p.vx) * 0.5; }
    if (p.x > FACILITY_WORLD_BOUNDS.maxX) { p.x = FACILITY_WORLD_BOUNDS.maxX; p.vx = -Math.abs(p.vx) * 0.5; }
    if (p.z < FACILITY_WORLD_BOUNDS.minZ) { p.z = FACILITY_WORLD_BOUNDS.minZ; p.vz = Math.abs(p.vz) * 0.5; }
    if (p.z > FACILITY_WORLD_BOUNDS.maxZ) { p.z = FACILITY_WORLD_BOUNDS.maxZ; p.vz = -Math.abs(p.vz) * 0.5; }
  }
}

/**
 * Generates a crisp WebGL2 texture from a 2D HTMLCanvasElement for Hollywood-style billboards
 * and gallery exhibition nameplates!
 */
export function createSignTexture(gl, spec) {
  const cw = spec.width || 1024;
  const ch = spec.height || 256;
  const cvs = document.createElement('canvas');
  cvs.width = cw;
  cvs.height = ch;
  const ctx = cvs.getContext('2d');

  // Sleek dark research-facility metallic panel gradient
  const grad = ctx.createLinearGradient(0, 0, cw, ch);
  grad.addColorStop(0, '#101824');
  grad.addColorStop(1, '#1c2a3e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cw, ch);

  // Accent top & bottom frame bars
  ctx.fillStyle = spec.accent || '#f3b35c';
  ctx.fillRect(0, 0, cw, Math.max(8, ch * 0.08));
  ctx.fillRect(0, ch - Math.max(6, ch * 0.05), cw, Math.max(6, ch * 0.05));
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, cw - 20, ch - 20);

  // Title text
  ctx.fillStyle = '#f5f8fc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(ch * 0.30)}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  ctx.fillText(spec.title || 'CUANDA', cw * 0.5, ch * 0.44);

  // Subtitle text
  ctx.fillStyle = spec.accent || '#f3b35c';
  ctx.font = `600 ${Math.round(ch * 0.16)}px ui-monospace, Menlo, monospace`;
  ctx.fillText(spec.subtitle || '', cw * 0.5, ch * 0.76);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvs);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  return tex;
}
