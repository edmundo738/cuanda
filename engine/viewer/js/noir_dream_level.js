/**
 * engine/viewer/js/noir_dream_level.js
 * Cúanda Engine — Nível 1 do Sonho: "O Beco Noir — VIVA!"
 *
 * Claustrophobic Blade Runner 2049 / Color-Transition Era Film Noir standalone mission level:
 *   Act 1: Dark foggy alley blocked by corrugated zinc sheets -> push Dumpster #1 to low roof wall
 *   Act 2: Climb onto wet industrial roof -> enter glowing Open Window -> long Door-Lined Hallway
 *   Act 3: Descend fire escape to enclosed courtyard across the street -> push Dumpster #2 to jump courtyard wall
 *   Act 4: Navigate the empty, claustrophobic infinite-feeling industrial alley labyrinth with stone arches & steam
 *   Act 5: Find the lone spotlight letter at the dead-end ("VIVA!") -> Ana kneels on wet cobblestones ->
 *          cinematic crane-up camera rising above the city mist + letterbox finale!
 */

import { UNIVERSAL_PUSH_STANDOFF } from './surface_contact_system.js';

export const NOIR_SPAWN = Object.freeze({
  pos: [-0.2, 0.0, 16.4],
  yaw: 0.0, // Facing -Z straight down the foggy alley
});

export const NOIR_OBJECTIVES = [
  { id: 'alley_blocked', title: 'ATO I · BECO BLOQUEADO', text: 'As chapas de zinco fecham o beco. Arrasta o contentor de lixo até ao muro baixo à direita para subir ao telhado.' },
  { id: 'roof_window',   title: 'ATO II · O TELHADO',     text: 'Entra pela janela aberta iluminada em âmbar para atravessar o prédio.' },
  { id: 'hallway',       title: 'ATO III · CORREDOR DAS PORTAS', text: 'Percorre o corredor cheio de portas até às escadas do outro lado da rua.' },
  { id: 'courtyard',     title: 'ATO IV · O QUINTAL',     text: 'Empurra o segundo contentor até ao muro do fundo para saltar do quintal para os becos.' },
  { id: 'labyrinth',     title: 'ATO V · LABIRINTO SEM FIM', text: 'Atravessa os becos claustrofóbicos e descobre o que existe no fundo.' },
  { id: 'letter',        title: 'ATO VI · A CARTA',       text: 'Aproxima-te da carta sob o poste de luz e prime [E] para ler.' },
  { id: 'finale',        title: 'VIVA!',                  text: 'Primeiro Sonho concluído.' },
];

export function createNoirDreamLevel(startId = 6000, callbacks = null) {
  let nextId = startId;
  const entities = [];
  const dumpsters = []; // Pushable industrial metal dumpsters (continuous AAA push/pull + Universal Hand-IK!)
  const pointLights = []; // Dynamic streetlight & window pools (fed to MAIN_FS u_point_pos/u_point_col!)
  const steamVents = []; // Cold fog / ground steam emitters (animated translucent rising mist columns!)
  const lightCones = []; // Volumetric amber/cyan streetlight cones!
  const doors = [];
  const glbProps = []; // Genuine CC0 Poly Haven 3D models (street lamps, wall lamps, manholes, trash cans, bags, barrels, aircons, shutters, crates!)
  const vfxAnchors = []; // Real 3D Raymarched Volumetric VFX anchors (cold steam plumes, burning barrels, arcing electrical lamps!)

  const addGlbProp = (modelKey, x, y, z, scale = 1.0, rotY = 0, tint = [0.76, 0.79, 0.83]) => {
    glbProps.push({ modelKey, pos: [x, y, z], scale, rotY, tint });
  };

  const mkBox = (name, tag, pbrMat, pos, size, color = [1, 1, 1], opts = {}) => {
    // Automatically upgrade generic PBR materials to genuine CC0 AmbientCG 1K Noir PBR maps!
    let resolvedMat = pbrMat || 'pbr_noir_concrete';
    if (resolvedMat === 'pbr_brick') resolvedMat = 'pbr_noir_brick';
    else if (resolvedMat === 'pbr_concrete') resolvedMat = 'pbr_noir_concrete';
    const e = {
      id: nextId++,
      entity_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + (nextId - startId),
      name,
      tag,
      kind: opts.kind ?? 1,
      pos: [pos[0], pos[1], pos[2]],
      size: [size[0], size[1], size[2]],
      color: [color[0], color[1], color[2]],
      solid: opts.solid !== undefined ? opts.solid : true,
      disabled: false,
      emissive: opts.emissive || 0,
      pbrMat: resolvedMat,
      isGlass: Boolean(opts.isGlass),
      alpha: opts.alpha ?? 1.0,
      dynamic: Boolean(opts.dynamic),
      noirDumpster: Boolean(opts.noirDumpster),
      noirLetter: Boolean(opts.noirLetter),
      noirSteam: Boolean(opts.noirSteam),
      noirCone: Boolean(opts.noirCone),
      rotation_y: opts.rotY || 0,
    };
    entities.push(e);
    return e;
  };

  // Helper: industrial tall building block with recessed dark windows & optional yellow/rust pipes!
  const addBuilding = (name, cx, cz, w, d, h = 14.5, tint = [0.22, 0.24, 0.27], mat = 'pbr_noir_brick') => {
    mkBox(name, 'wall', mat, [cx, 0, cz], [w, h, d], tint);
    // Rooftop parapet trim
    mkBox(`${name}_Trim`, 'wall', 'pbr_noir_concrete', [cx, h, cz], [w + 0.14, 0.28, d + 0.14], [0.16, 0.18, 0.21]);
  };

  // Helper: Noir streetlight with real Poly Haven 3D lamp model + glowing emitter + dynamic point light + soft volumetric cone!
  const addStreetLamp = (name, x, y, z, color = [1.0, 0.54, 0.20], intensity = 2.6, radius = 12.5, poleSideX = 0) => {
    if (poleSideX !== 0) {
      // Real CC0 Poly Haven industrial wall sconce mounted on alley wall!
      const wallX = x + poleSideX * 0.58;
      const rotY = poleSideX < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      addGlbProp('noir_wall_lamp', wallX, y + 0.05, z, 1.45, rotY, [0.85, 0.82, 0.78]);
    } else if (y >= 3.8 && y <= 5.2) {
      // Real CC0 Poly Haven freestanding Noir street lamp!
      addGlbProp('noir_street_lamp', x, 0.0, z, y / 3.87, 0.0, [0.74, 0.76, 0.80]);
    }
    mkBox(`${name}_Bulb`, 'decor', 'pbr_metal', [x, y, z], [0.24, 0.10, 0.20], color, { solid: false, emissive: 2.1 });
    // Soft volumetric light haze cone descending from fixture
    const cone = mkBox(`${name}_Cone`, 'decor', 'pbr_glass', [x, Math.max(0.1, y - 2.6), z], [1.45, 2.55, 1.45], color, {
      solid: false, isGlass: true, alpha: 0.075, emissive: 0.45, noirCone: true, dynamic: true,
    });
    lightCones.push(cone);
    pointLights.push({ name, pos: [x, y - 0.12, z], radius, color, intensity });
  };

  // Helper: Cold-weather 3D Volumetric Raymarched Steam Plume rising from real Poly Haven manhole cover!
  const addSteamVent = (name, x, y, z) => {
    addGlbProp('noir_manhole', x, y + 0.015, z, 1.15, (x * 1.3 + z * 0.7) % 6.28, [0.58, 0.60, 0.64]);
    vfxAnchors.push({ type: 'steam', name, pos: [x, y + 0.04, z], scale: 1.08 });
    // Lightweight metadata anchor for simulation tracking (rendered via real 3D Raymarched CuandaVFX Pro — zero box cubes!)
    const puffs = [{ ent: { pos: [x, y + 0.2, z], size: [0.6, 0.6, 0.6], alpha: 0.12 }, baseX: x, baseY: y + 0.18, baseZ: z, phase: x * 0.17 + z * 0.11 }];
    steamVents.push({ x, y, z, puffs });
  };

  // Helper: Pushable industrial rusted metal dumpster (real CC0 AmbientCG Rust PBR!)
  const addDumpster = (name, x, z, bounds) => {
    const ent = mkBox(name, 'sokoban_box', 'pbr_noir_rust', [x, 0.02, z], [1.22, 1.12, 1.22], [0.40, 0.48, 0.44], {
      kind: 13, solid: true, dynamic: true, noirDumpster: true,
    });
    const obj = {
      name,
      ent,
      x,
      z,
      vx: 0,
      vz: 0,
      half: 0.61,
      bounds, // { minX, maxX, minZ, maxZ } keeps dumpster cleanly inside its puzzle zone
    };
    dumpsters.push(obj);
    return obj;
  };

  // =========================================================================
  // 0. WET COBBLESTONE GROUND PLANE (Real CC0 AmbientCG PavingStones005 PBR!)
  // =========================================================================
  mkBox('Noir_Cobblestone_Ground', 'ground', 'pbr_noir_cobble', [0, -0.5, -18], [54, 0.5, 92], [0.46, 0.50, 0.54]);

  // =========================================================================
  // ACT 1 — CLAUSTROPHOBIC STARTING ALLEY (X: -3.2..+3.2, Z: +2.6..+20.5)
  // =========================================================================
  // Back dead-end arch + locked grate so alley feels endless behind Ana!
  mkBox('Noir_BackArch_L', 'wall', 'pbr_stone', [-2.6, 0, 20.8], [1.6, 5.2, 1.8], [0.18, 0.20, 0.23]);
  mkBox('Noir_BackArch_R', 'wall', 'pbr_stone', [ 2.6, 0, 20.8], [1.6, 5.2, 1.8], [0.18, 0.20, 0.23]);
  mkBox('Noir_BackArch_Top', 'wall', 'pbr_stone', [0, 4.2, 20.8], [6.8, 3.8, 1.8], [0.18, 0.20, 0.23]);
  mkBox('Noir_BackGrate', 'wall', 'pbr_metal', [0, 0, 21.4], [5.8, 4.3, 0.16], [0.11, 0.12, 0.14]);
  // Distant ghost alley walls behind the back grate for endless city illusion!
  addBuilding('Noir_GhostBack_L', -5.4, 29.0, 5.0, 14.0, 15.0, [0.16, 0.18, 0.21]);
  addBuilding('Noir_GhostBack_R',  5.4, 29.0, 5.0, 14.0, 15.0, [0.17, 0.19, 0.22]);

  // Left claustrophobic towering brick tenement along Act 1 alley
  addBuilding('Noir_Alley1_WestWall', -6.8, 11.2, 7.2, 18.6, 15.0, [0.26, 0.22, 0.20], 'pbr_brick');
  // Corrugated shuttered shopfront + industrial yellow gas pipe on West wall (matching reference images!)
  mkBox('Noir_Shutter_W1', 'wall', 'pbr_metal', [-3.16, 0, 13.8], [0.14, 3.1, 3.8], [0.32, 0.23, 0.18]);
  mkBox('Noir_Pipe_Yellow_W', 'decor', 'pbr_metal', [-3.08, 1.45, 11.0], [0.14, 0.14, 15.0], [0.76, 0.58, 0.18], { solid: false });
  mkBox('Noir_Pipe_Vert_W', 'decor', 'pbr_metal', [-3.08, 0.0, 16.8], [0.14, 9.5, 0.14], [0.68, 0.52, 0.18], { solid: false });
  // Garbage bags & wet concrete curb along West side
  mkBox('Noir_TrashBag_1', 'decor', 'pbr_dark_wood', [-2.72, 0, 15.6], [0.58, 0.46, 0.56], [0.09, 0.10, 0.11], { solid: true });
  mkBox('Noir_TrashBag_2', 'decor', 'pbr_dark_wood', [-2.68, 0, 14.9], [0.48, 0.38, 0.46], [0.08, 0.09, 0.10], { solid: true });

  // Right side of Act 1 alley: high wall behind spawn + LOW ROOF WALL (y=2.10m) for Dumpster #1 climb!
  addBuilding('Noir_Alley1_EastSouth', 6.8, 16.5, 7.2, 9.4, 14.8, [0.22, 0.24, 0.27], 'pbr_concrete');
  // Low roof / concrete awning building (walkable roof at y = 2.10m, X: +3.2..+9.6, Z: +4.8..+11.8!)
  mkBox('Noir_LowRoof_Block', 'stairs_top', 'pbr_concrete', [6.4, 0, 8.3], [6.4, 2.10, 7.0], [0.24, 0.26, 0.29], { solid: true });
  // Outer parapet on East edge of roof so Ana can't fall out of the map
  mkBox('Noir_LowRoof_EastWall', 'wall', 'pbr_brick', [10.0, 0, 8.3], [0.8, 13.5, 8.0], [0.20, 0.22, 0.25]);
  // Visual subtle concrete ledge accent along the climbable roof edge (Z=+5.5..+11.2, X=+3.2)
  mkBox('Noir_RoofEdge_Trim', 'decor', 'pbr_metal', [3.22, 2.04, 8.3], [0.14, 0.10, 6.8], [0.42, 0.36, 0.28], { solid: false });

  // CORRUGATED ZINC SHEETS (Real CC0 AmbientCG CorrugatedSteel005 PBR!) & INDUSTRIAL DEBRIS BLOCKING ALLEY AT Z=+2.8!
  mkBox('Noir_ZincSheet_1', 'wall', 'pbr_noir_zinc', [-1.55, 0, 2.9], [3.3, 3.6, 0.24], [0.58, 0.56, 0.54], { rotY: 0.06 });
  mkBox('Noir_ZincSheet_2', 'wall', 'pbr_noir_zinc', [ 1.65, 0, 2.7], [3.2, 3.3, 0.24], [0.52, 0.56, 0.60], { rotY: -0.05 });
  mkBox('Noir_Debris_Beam', 'wall', 'pbr_noir_rust', [0.0, 0, 3.25], [2.4, 1.35, 0.72], [0.42, 0.36, 0.32]);
  // Closed overhead bridge / fire escape framing the blocked passage
  mkBox('Noir_Alley1_Overhead', 'wall', 'pbr_noir_rust', [0, 5.2, 3.0], [6.6, 0.45, 2.4], [0.24, 0.26, 0.29]);

  // Genuine CC0 Poly Haven 3D Urban Noir Dressing — Act 1 Alley!
  addGlbProp('noir_rollershutter', -3.05, 0.0, 13.8, 1.25,  Math.PI * 0.5, [0.68, 0.66, 0.64]);
  addGlbProp('noir_rollershutter', -3.05, 0.0,  7.4, 1.15,  Math.PI * 0.5, [0.58, 0.62, 0.66]);
  addGlbProp('noir_aircon',        -2.98, 4.6, 15.2, 1.10,  Math.PI * 0.5, [0.70, 0.72, 0.76]);
  addGlbProp('noir_aircon',        -2.98, 5.1,  9.2, 1.05,  Math.PI * 0.5, [0.66, 0.68, 0.72]);
  addGlbProp('noir_aircon',         3.02, 4.8, 14.4, 1.10, -Math.PI * 0.5, [0.68, 0.70, 0.74]);
  addGlbProp('noir_trash_can',     -2.55, 0.07, 16.4, 1.05, 0.4,          [0.72, 0.75, 0.78]);
  addGlbProp('noir_trashbag',      -2.45, 0.00, 15.5, 1.15, 0.9,          [0.45, 0.48, 0.52]);
  addGlbProp('noir_trashbag',      -2.38, 0.00, 14.8, 0.95, 2.1,          [0.42, 0.45, 0.48]);
  addGlbProp('noir_barrel',         2.45, 0.00, 15.4, 1.08, 0.3,          [0.64, 0.60, 0.56]);
  addGlbProp('noir_barrel',         2.55, 0.00, 14.6, 1.02, 1.7,          [0.58, 0.62, 0.66]);
  addGlbProp('noir_wooden_crate',  -2.30, 0.00,  4.5, 1.15, 0.25,         [0.64, 0.58, 0.52]);
  addGlbProp('noir_trash_can',      2.45, 0.07,  4.4, 1.00, -0.5,         [0.66, 0.68, 0.72]);
  // Low roof industrial dressing (aircon unit + crate beside open window)
  addGlbProp('noir_aircon',         9.42, 2.55,  8.6, 1.15, -Math.PI * 0.5, [0.68, 0.70, 0.74]);
  addGlbProp('noir_wooden_crate',   8.65, 2.10, 10.6, 1.10,  0.4,          [0.62, 0.58, 0.54]);
  // Act 4 Courtyard industrial dressing
  addGlbProp('noir_rollershutter', -5.05, 0.0, -14.8, 1.20,  Math.PI * 0.5, [0.62, 0.64, 0.68]);
  addGlbProp('noir_aircon',        -4.98, 4.4, -12.6, 1.10,  Math.PI * 0.5, [0.66, 0.68, 0.72]);
  addGlbProp('noir_barrel',         3.45, 0.0, -17.8, 1.08,  0.8,           [0.64, 0.60, 0.56]);
  addGlbProp('noir_trash_can',     -4.45, 0.07, -17.4, 1.05, 0.2,           [0.68, 0.70, 0.74]);
  addGlbProp('noir_trashbag',      -4.20, 0.00, -16.6, 1.10, 1.5,           [0.44, 0.46, 0.50]);
  addGlbProp('noir_wooden_crate',   3.20, 0.00, -16.6, 1.15, -0.3,          [0.62, 0.56, 0.50]);
  // Act 5 & 6 Claustrophobic Labyrinth & Finale Alley real 3D props!
  addGlbProp('noir_aircon',         3.35, 4.2, -24.5, 1.10, -Math.PI * 0.5, [0.66, 0.68, 0.72]);
  addGlbProp('noir_aircon',        -2.75, 4.7, -33.8, 1.10,  Math.PI * 0.5, [0.66, 0.68, 0.72]);
  addGlbProp('noir_rollershutter', -2.85, 0.0, -31.2, 1.15,  Math.PI * 0.5, [0.58, 0.60, 0.64]);
  addGlbProp('noir_barrel',        -2.20, 0.0, -25.4, 1.05,  1.1,           [0.60, 0.58, 0.54]);
  addGlbProp('noir_trashbag',      -2.10, 0.0, -26.2, 1.10,  0.4,           [0.44, 0.46, 0.50]);
  addGlbProp('noir_trash_can',      2.90, 0.07, -28.4, 1.02, -0.6,          [0.68, 0.70, 0.74]);
  addGlbProp('noir_barrel',        -7.40, 0.0, -45.6, 1.05,  0.5,           [0.60, 0.58, 0.54]);
  addGlbProp('noir_trashbag',      -7.35, 0.0, -46.5, 1.05,  2.2,           [0.44, 0.46, 0.50]);
  addGlbProp('noir_aircon',        -7.65, 4.5, -48.0, 1.12,  Math.PI * 0.5, [0.66, 0.68, 0.72]);
  // Iconic solitary Noir streetlamp illuminating the "VIVA!" letter at the dead-end!
  addGlbProp('noir_street_lamp',   -3.85, 0.0, -50.8, 1.14, -Math.PI * 0.5, [0.76, 0.78, 0.82]);

  // Real 3D Volumetric Raymarched Burning Barrels (Blade Runner 2049 warm fire vs cold mist contrast!)
  vfxAnchors.push({ type: 'fire', name: 'BurnBarrel_Alley1',    pos: [ 2.45, 0.88, 15.4], scale: 0.72 });
  vfxAnchors.push({ type: 'fire', name: 'BurnBarrel_Courtyard', pos: [ 3.45, 0.88, -17.8], scale: 0.76 });
  // Periodic arcing electric sparks from faulty industrial lamp in the labyrinth!
  vfxAnchors.push({ type: 'arc_lamp', name: 'FaultyLamp_Labyrinth', pos: [2.6, 3.85, -28.4], target: [2.9, 0.15, -28.4], scale: 0.55 });

  // DUMPSTER #1 (Push to right wall X ≈ +2.55, Z ∈ [+5.6..+10.8] -> climb onto roof y=2.10m!)
  addDumpster('Noir_Dumpster_1', -1.55, 10.6, { minX: -2.48, maxX: 2.55, minZ: 4.35, maxZ: 15.8 });

  // Act 1 Lights & Cold Steam
  addStreetLamp('Lamp_Alley1_Warm',  -2.4, 4.3, 12.2, [1.0, 0.56, 0.22], 3.1, 13.5, -1);
  addStreetLamp('Lamp_Alley1_Climb',  2.5, 4.1,  7.8, [0.95, 0.62, 0.30], 2.5, 11.5,  1);
  addSteamVent('Steam_Alley1_A', -0.9, 0, 13.8);
  addSteamVent('Steam_Alley1_B',  0.6, 0,  6.2);

  // =========================================================================
  // ACT 2 & 3 — OPEN WINDOW ON ROOF -> LONG DOOR-LINED HALLWAY (y = 2.10m)
  // =========================================================================
  // North facade of the roof with a REAL WALKABLE OPEN WINDOW at X = +5.5..+7.3 (center 6.4, Z = +4.8)!
  // Left & right piers framing the open window opening (gap = 1.80m wide, 2.25m high!)
  mkBox('Noir_WinWall_L', 'wall', 'pbr_brick', [4.35, 2.10, 4.8], [2.30, 6.2, 0.42], [0.24, 0.22, 0.21]);
  mkBox('Noir_WinWall_R', 'wall', 'pbr_brick', [8.45, 2.10, 4.8], [2.30, 6.2, 0.42], [0.24, 0.22, 0.21]);
  mkBox('Noir_WinWall_Top', 'wall', 'pbr_brick', [6.40, 4.35, 4.8], [1.90, 3.95, 0.42], [0.24, 0.22, 0.21]);
  // Window sill (low 0.14m step so Ana walks smoothly right through the open window!) + open swung sash!
  mkBox('Noir_OpenWin_Sill', 'stairs_top', 'pbr_wood', [6.40, 2.10, 4.8], [1.82, 0.14, 0.48], [0.36, 0.26, 0.18]);
  mkBox('Noir_OpenWin_Sash', 'decor', 'pbr_glass', [5.52, 2.24, 4.35], [0.10, 2.05, 0.85], [0.58, 0.72, 0.82], {
    solid: false, isGlass: true, alpha: 0.45, rotY: 0.45,
  });
  // Warm glowing beacon inside the open window so player immediately spots it from the roof!
  addStreetLamp('Lamp_OpenWindow', 6.40, 4.15, 3.85, [1.0, 0.64, 0.26], 2.8, 10.5, 0);

  // Hallway Floor Slab (y = 2.10m, X: +4.2..+8.6, Z: -8.6..+4.8) + solid under-block so street below is enclosed!
  mkBox('Noir_Hallway_Floor', 'stairs_top', 'pbr_wood', [6.4, 0.0, -1.9], [4.4, 2.10, 13.4], [0.20, 0.18, 0.16]);
  // Hallway Ceiling (low claustrophobic 2.85m clearance above floor -> y = 4.95m)
  mkBox('Noir_Hallway_Roof', 'wall', 'pbr_concrete', [6.4, 4.95, -1.9], [4.8, 3.5, 13.6], [0.16, 0.17, 0.19]);
  // Hallway Left & Right Walls (X = +4.2 and X = +8.6)
  mkBox('Noir_Hallway_WallW', 'wall', 'pbr_concrete', [4.2, 2.10, -1.9], [0.35, 3.0, 13.4], [0.25, 0.24, 0.22]);
  mkBox('Noir_Hallway_WallE', 'wall', 'pbr_concrete', [8.6, 2.10, -1.9], [0.35, 3.0, 13.4], [0.25, 0.24, 0.22]);

  // 8 Atmospheric Apartment Doors lining BOTH sides of the dark hallway!
  const doorZs = [2.4, -0.4, -3.2, -6.0];
  doorZs.forEach((dz, idx) => {
    // West side door
    const dW = mkBox(`Noir_HallDoor_W${idx + 1}`, 'door', 'pbr_dark_wood', [4.42, 2.12, dz], [0.10, 2.08, 1.04], [0.30, 0.22, 0.16], { solid: true });
    mkBox(`Noir_HallDoor_W${idx + 1}_Handle`, 'decor', 'pbr_metal', [4.50, 3.08, dz + 0.36], [0.06, 0.05, 0.12], [0.76, 0.66, 0.42], { solid: false });
    doors.push(dW);
    // East side door
    const dE = mkBox(`Noir_HallDoor_E${idx + 1}`, 'door', 'pbr_dark_wood', [8.38, 2.12, dz], [0.10, 2.08, 1.04], [0.28, 0.21, 0.17], { solid: true });
    mkBox(`Noir_HallDoor_E${idx + 1}_Handle`, 'decor', 'pbr_metal', [8.30, 3.08, dz - 0.36], [0.06, 0.05, 0.12], [0.76, 0.66, 0.42], { solid: false });
    doors.push(dE);
  });
  // Flickering cold corridor ceiling light in the middle of the hallway
  addStreetLamp('Lamp_Hallway_Mid', 6.4, 4.78, -2.0, [0.72, 0.88, 0.96], 2.2, 10.5, 0);

  // Exit Balcony at Z = -9.6 + Fire-Escape Stairs descending cleanly from y=2.10m to Courtyard (y=0.0m)!
  mkBox('Noir_Exit_Landing', 'stairs_top', 'pbr_metal', [6.4, 0.0, -9.8], [4.2, 2.10, 2.4], [0.19, 0.21, 0.24]);
  // Back wall closing off North of landing so Ana walks cleanly down the stairs to the West!
  mkBox('Noir_Exit_NorthWall', 'wall', 'pbr_brick', [6.4, 0.0, -11.4], [4.8, 11.5, 0.8], [0.20, 0.22, 0.24]);
  mkBox('Noir_Exit_EastWall', 'wall', 'pbr_brick', [9.0, 0.0, -9.8], [0.9, 11.5, 4.0], [0.20, 0.22, 0.24]);
  // 10 ergonomic metal fire-escape steps descending West from X=+4.3 (y=2.10m) -> X=+0.8 (y=0.0m)!
  const numSteps = 10;
  for (let s = 0; s < numSteps; s++) {
    const stepTop = 2.10 * (1 - (s + 1) / (numSteps + 1));
    const sx = 4.12 - s * 0.34;
    mkBox(`Noir_FireStep_${s + 1}`, 'stairs', 'pbr_metal', [sx, 0, -9.8], [0.36, stepTop, 2.1], [0.22, 0.25, 0.28]);
  }
  // Railing along the fire escape edge
  mkBox('Noir_FireRail_N', 'railing', 'pbr_metal', [2.5, 1.5, -10.85], [3.6, 0.85, 0.08], [0.16, 0.18, 0.20]);

  // =========================================================================
  // ACT 4 — ENCLOSED COURTYARD ACROSS THE STREET (X: -5.2..+4.2, Z: -19.6..-8.4)
  // =========================================================================
  // Massive buildings framing the courtyard on South (separating from Act 1 street!), West, and East!
  addBuilding('Noir_StreetBarrier_Mid', -1.8, -4.4, 11.8, 8.2, 13.5, [0.22, 0.23, 0.26], 'pbr_concrete');
  addBuilding('Noir_Courtyard_WestBldg', -8.8, -14.2, 7.2, 12.6, 15.2, [0.24, 0.22, 0.21], 'pbr_brick');
  addBuilding('Noir_Courtyard_EastBldg',  7.8, -15.6, 7.2, 9.0, 14.5, [0.20, 0.22, 0.25], 'pbr_concrete');

  // COURTYARD BACK WALL (Z = -19.6, height = 2.12m -> jump over using Dumpster #2!)
  mkBox('Noir_Courtyard_Wall', 'wall', 'pbr_concrete', [-0.6, 0, -19.6], [9.4, 2.12, 0.55], [0.28, 0.30, 0.33]);
  // Visual industrial highlight strip on top of the climbable courtyard wall
  mkBox('Noir_Courtyard_WallCap', 'decor', 'pbr_metal', [-0.6, 2.08, -19.6], [9.4, 0.08, 0.62], [0.46, 0.40, 0.32], { solid: false });
  // Safe drop-down crate on the other side of the wall so landing in the labyrinth is smooth!
  mkBox('Noir_DropCrate', 'stairs_top', 'pbr_wood', [-0.6, 0, -20.55], [2.4, 0.68, 1.1], [0.24, 0.20, 0.16]);

  // DUMPSTER #2 (Push toward Z = -18.7 against Noir_Courtyard_Wall -> climb & jump over into Labyrinth!)
  addDumpster('Noir_Dumpster_2', -2.9, -14.2, { minX: -4.45, maxX: 3.40, minZ: -18.65, maxZ: -11.4 });

  // Courtyard lighting + steam
  addStreetLamp('Lamp_Courtyard_Cold', -4.5, 4.4, -15.2, [0.68, 0.86, 0.96], 2.7, 13.5, -1);
  addStreetLamp('Lamp_Courtyard_Wall',  0.2, 4.0, -19.0, [1.0, 0.58, 0.24], 2.5, 11.5, 0);
  addSteamVent('Steam_Courtyard', -1.4, 0, -16.8);

  // =========================================================================
  // ACT 5 — CLAUSTROPHOBIC INFINITE-FEELING LABYRINTH OF ALLEYS (Z: -20..-53)
  // =========================================================================
  // Building blocks carving tight 3.0m-3.4m wide dark alleys, dead-ends & stone arches!
  // Left & Right outer city walls closing the labyrinth
  addBuilding('Noir_Lab_OuterW', -15.5, -37.0, 7.0, 36.0, 16.5, [0.19, 0.21, 0.24], 'pbr_brick');
  addBuilding('Noir_Lab_OuterE',  14.5, -37.0, 7.0, 36.0, 16.5, [0.19, 0.21, 0.24], 'pbr_concrete');
  addBuilding('Noir_Lab_OuterN',  -0.5, -56.2, 36.0, 6.0, 17.0, [0.18, 0.20, 0.23], 'pbr_brick');

  // Block A (West of Entry Corridor: X -12..-2.2, Z -27.2..-20.0)
  addBuilding('Noir_Lab_BlockA', -7.1, -23.6, 9.8, 7.2, 14.2, [0.23, 0.22, 0.22], 'pbr_brick');
  // Block B (East of Entry Corridor: X +2.2..+11.0, Z -27.2..-20.0)
  addBuilding('Noir_Lab_BlockB',  6.6, -23.6, 8.8, 7.2, 14.8, [0.20, 0.22, 0.25], 'pbr_concrete');

  // Dramatic Stone Arch #1 spanning Entry Corridor at Z = -25.0 (inspired by reference images-5.jpg!)
  mkBox('Noir_Arch1_Top', 'wall', 'pbr_stone', [0.0, 3.6, -25.0], [4.6, 3.2, 1.8], [0.16, 0.17, 0.20]);
  mkBox('Noir_Arch1_PillarL', 'wall', 'pbr_stone', [-1.85, 0, -25.0], [0.75, 3.8, 1.8], [0.16, 0.17, 0.20]);
  mkBox('Noir_Arch1_PillarR', 'wall', 'pbr_stone', [ 1.85, 0, -25.0], [0.75, 3.8, 1.8], [0.16, 0.17, 0.20]);

  // Cross-alley at Z = -29.0 (X: -11.5..+10.5)
  // False dead-end to the West (X = -11.5) with eerie barred alley continuing into the fog!
  mkBox('Noir_FalseDeadEnd_W_Grate', 'wall', 'pbr_metal', [-11.5, 0, -29.0], [0.18, 4.2, 3.8], [0.12, 0.13, 0.15]);
  // Central Mega-Block C forcing path East to X = +7.5! (X: -12.0..+5.5, Z: -37.2..-30.8)
  addBuilding('Noir_Lab_BlockC', -3.25, -34.0, 17.5, 6.4, 15.6, [0.22, 0.21, 0.23], 'pbr_brick');
  // East narrow corridor (X: +5.5..+9.0, Z: -29.0..-46.0) with yellow industrial pipe!
  addBuilding('Noir_Lab_BlockE_Side', 10.6, -39.0, 3.2, 22.0, 15.0, [0.20, 0.23, 0.26], 'pbr_concrete');
  mkBox('Noir_Pipe_Lab_Yellow', 'decor', 'pbr_metal', [5.58, 1.55, -34.0], [0.14, 0.14, 6.6], [0.78, 0.60, 0.16], { solid: false });
  // False straight dead-end at South-East (Z = -45.5, blocked by corrugated zinc sheets!)
  mkBox('Noir_Lab_FalseSheet_E', 'wall', 'pbr_metal', [7.2, 0, -45.5], [3.6, 3.4, 0.24], [0.27, 0.25, 0.24]);

  // Second cross-alley at Z = -39.0 (X: -8.0..+8.0) leading West through Stone Arch #2!
  mkBox('Noir_Arch2_Top', 'wall', 'pbr_stone', [1.2, 3.5, -39.0], [1.9, 3.4, 3.8], [0.16, 0.18, 0.21]);
  // South-West Mega-Block D (X: -3.2..+5.5, Z: -53.0..-40.8) separating the Final Lonely Alley!
  addBuilding('Noir_Lab_BlockD', 1.15, -46.9, 8.7, 12.2, 16.0, [0.20, 0.22, 0.24], 'pbr_concrete');
  // West wall of the Final Alley (X: -12.0..-7.6, Z: -53.2..-40.8)
  addBuilding('Noir_Lab_FinalW', -9.8, -47.0, 4.4, 12.4, 16.2, [0.23, 0.21, 0.21], 'pbr_brick');

  // Labyrinth Atmospheric Lighting & Cold Vapor
  addStreetLamp('Lamp_Lab_Cross',    1.5, 4.3, -29.0, [0.76, 0.88, 0.96], 2.5, 13.0, 0);
  addStreetLamp('Lamp_Lab_EastPipe', 7.2, 4.3, -36.5, [1.0, 0.54, 0.20], 2.6, 12.5, 1);
  addSteamVent('Steam_Lab_A',  0.2, 0, -28.8);
  addSteamVent('Steam_Lab_B',  7.1, 0, -34.2);
  addSteamVent('Steam_Lab_C', -5.4, 0, -43.5);

  // =========================================================================
  // ACT 6 — DEAD-END FINAL ALLEY & THE LETTER "VIVA!" (X = -5.4, Z = -50.8)
  // =========================================================================
  // Solitary dramatic spotlight right above the letter on wet cobblestones!
  addStreetLamp('Lamp_Finale_Viva', -5.4, 4.6, -50.5, [1.0, 0.84, 0.62], 3.8, 12.0, 0);
  // The Letter on the wet ground ("VIVA!") — glowing crisp white parchment!
  const letterEnt = mkBox('Noir_Letter_Viva', 'interactable', 'pbr_plaster', [-5.4, 0.02, -50.8], [0.34, 0.025, 0.44], [0.98, 0.95, 0.88], {
    solid: false, emissive: 0.95, noirLetter: true, dynamic: true, rotY: 0.28,
  });

  // =========================================================================
  // RUNTIME STATE & CONTINUOUS AAA DUMPSTER PUSH/PULL + CINEMATIC FINALE!
  // =========================================================================
  const state = {
    active: true,
    objectiveIdx: 0,
    grabbedIdx: -1,
    grabNormal: [0, 1],
    finaleActive: false,
    finaleTimer: 0,
    finaleLetterShown: false,
    finaleDone: false,
    finaleOrigin: [-5.4, 0, -50.8],
    elapsed: 0,
    onObjectiveChange: callbacks?.onObjectiveChange || null,
    onEventMsg: callbacks?.onEventMsg || null,
    onFinaleStart: callbacks?.onFinaleStart || null,
    onFinaleComplete: callbacks?.onFinaleComplete || null,
  };

  function setObjective(idx) {
    if (idx > state.objectiveIdx && idx < NOIR_OBJECTIVES.length) {
      state.objectiveIdx = idx;
      if (state.onObjectiveChange) state.onObjectiveChange(NOIR_OBJECTIVES[idx], idx);
    }
  }

  function faceNormalFromPlayerToDumpster(player, d) {
    const dx = d.x - player.x;
    const dz = d.z - player.z;
    if (Math.abs(dx) >= Math.abs(dz)) return [dx >= 0 ? 1 : -1, 0];
    return [0, dz >= 0 ? 1 : -1];
  }

  function buildDumpsterSurfaceInfo(d, nx, nz) {
    const e = d.ent;
    const faceIsX = Math.abs(nx) > 0.5;
    const half = d.half;
    return {
      entity: e,
      normal: [-nx, 0, -nz], // Outward normal pointing toward Ana
      faceIsX,
      facePlaneCoord: faceIsX ? (d.x - nx * half) : (d.z - nz * half),
      faceMinY: e.pos[1],
      faceTopY: e.pos[1] + e.size[1],
      faceCenterAlong: faceIsX ? d.z : d.x,
      faceHalfSpan: half,
    };
  }

  function moveDumpsterContinuous(idx, dx, dz) {
    const d = dumpsters[idx];
    if (!d) return [0, 0];
    const b = d.bounds;
    const nx = Math.max(b.minX, Math.min(b.maxX, d.x + dx));
    const nz = Math.max(b.minZ, Math.min(b.maxZ, d.z + dz));
    const mx = nx - d.x;
    const mz = nz - d.z;
    d.x = nx;
    d.z = nz;
    d.ent.pos[0] = nx;
    d.ent.pos[2] = nz;
    return [mx, mz];
  }

  function findNearbyDumpster(player) {
    let best = null, bestD = 1.65;
    for (let i = 0; i < dumpsters.length; i++) {
      const d = dumpsters[i];
      const dx = Math.max(0, Math.abs(player.x - d.x) - d.half);
      const dz = Math.max(0, Math.abs(player.z - d.z) - d.half);
      const dist = Math.hypot(dx, dz);
      if (dist < bestD && Math.abs(player.y) < 0.35) {
        bestD = dist;
        best = { idx: i, dumpster: d, dist };
      }
    }
    return best;
  }

  function toggleGrabDumpster(player, idx = -1) {
    if (state.grabbedIdx >= 0) {
      state.grabbedIdx = -1;
      if (player) { player.pushing = false; player.pushSurface = null; player.pushDir = 0; }
      return { grabbed: false, released: true };
    }
    const pick = idx >= 0 ? idx : (findNearbyDumpster(player)?.idx ?? -1);
    if (pick < 0 || !dumpsters[pick]) return { grabbed: false, released: false };
    const d = dumpsters[pick];
    state.grabbedIdx = pick;
    state.grabNormal = faceNormalFromPlayerToDumpster(player, d);
    if (state.onEventMsg) state.onEventMsg('🗑️ Contentor agarrado! Usa WASD para Empurrar/Puxar até ao muro · [E/Espaço] Soltar');
    return { grabbed: true, idx: pick };
  }

  function triggerFinale(player) {
    if (state.finaleActive) return;
    state.finaleActive = true;
    state.finaleTimer = 0;
    state.finaleLetterShown = true;
    state.finaleDone = false;
    state.grabbedIdx = -1;
    setObjective(6);
    if (player) {
      player.vx = player.vy = player.vz = 0;
      player.horizSpeed = 0;
      player.pushing = false;
      player.pushSurface = null;
      player.kneeling = true;
      // Face the letter directly under the solitary streetlight!
      const dx = letterEnt.pos[0] - player.x;
      const dz = letterEnt.pos[2] - player.z;
      if (Math.hypot(dx, dz) > 0.05) {
        player.yaw = Math.atan2(dx, -dz);
      }
      state.finaleOrigin = [player.x, player.y, player.z];
    }
    if (state.onFinaleStart) state.onFinaleStart();
  }

  /**
   * Computes cinematic Crane-Up Camera during the "VIVA!" finale:
   * Starts intimately beside kneeling Ana, orbits slowly, then rises majestically
   * above the claustrophobic buildings into the thick Noir mist!
   */
  function getCinematicCamera(player) {
    if (!state.finaleActive) return null;
    const t = state.finaleTimer;
    const ox = state.finaleOrigin[0];
    const oy = state.finaleOrigin[1];
    const oz = state.finaleOrigin[2];
    // Phase 1 (0..2.2s): Gentle close-in hold as Ana kneels & reads "VIVA!"
    // Phase 2 (2.2..11.0s): Smooth ease-in-out vertical crane ascent (1.25m -> 19.5m!)
    const u = Math.max(0, Math.min(1, (t - 1.8) / 8.8));
    const ease = u * u * (3 - 2 * u);
    const angle = 0.25 + ease * 0.72;
    const horizDist = 2.35 + ease * 5.8;
    const camH = 1.18 + ease * 18.2;
    const eye = [
      ox + Math.sin(angle) * horizDist,
      oy + camH,
      oz + Math.cos(angle) * horizDist,
    ];
    const target = [
      ox,
      oy + 0.55 + ease * 1.4,
      oz - 0.15,
    ];
    return { eye, target, progress: ease };
  }

  /**
   * Picks the 8 closest dynamic Noir streetlights/windows around Ana for WebGL2 MAIN_FS!
   */
  function getActivePointLights(refX, refZ) {
    const scored = pointLights.map((pl) => ({
      pl,
      d2: (pl.pos[0] - refX) ** 2 + (pl.pos[2] - refZ) ** 2,
    }));
    scored.sort((a, b) => a.d2 - b.d2);
    return scored.slice(0, 8).map((s) => s.pl);
  }

  /**
   * Per-frame Noir Dream simulation tick:
   *  - Animates rising cold steam vents & subtle streetlight flicker
   *  - Drives continuous AAA Dumpster #1 & #2 Push/Pull (with Universal Hand-IK!)
   *  - Tracks story objectives & triggers the "VIVA!" kneeling + crane-up finale!
   */
  function stepNoirDream(dt, player, moveWishX = 0, moveWishZ = 0, opts = {}) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    state.elapsed += safeDt;

    // 1. Animate cold steam plumes drifting up from grates in the freezing alley
    for (let i = 0; i < steamVents.length; i++) {
      const sv = steamVents[i];
      for (let k = 0; k < sv.puffs.length; k++) {
        const pf = sv.puffs[k];
        const cycle = (state.elapsed * 0.34 + pf.phase) % 1;
        pf.ent.pos[0] = pf.baseX + Math.sin(state.elapsed * 1.1 + pf.phase * 6.0) * (0.14 + cycle * 0.25);
        pf.ent.pos[1] = pf.baseY + cycle * 2.45;
        pf.ent.pos[2] = pf.baseZ + Math.cos(state.elapsed * 0.9 + pf.phase * 5.0) * (0.10 + cycle * 0.20);
        const s = 0.45 + cycle * 0.95;
        pf.ent.size[0] = s;
        pf.ent.size[1] = 0.42 + cycle * 0.45;
        pf.ent.size[2] = s;
        pf.ent.alpha = Math.sin(cycle * Math.PI) * 0.13;
      }
    }

    // 2. If "VIVA!" Finale is playing, advance cinematic crane timer and keep Ana kneeling!
    if (state.finaleActive) {
      state.finaleTimer += safeDt;
      if (player) {
        player.vx = player.vy = player.vz = 0;
        player.horizSpeed = 0;
        player.kneeling = true;
      }
      if (!state.finaleDone && state.finaleTimer >= 8.2) {
        state.finaleDone = true;
        if (state.onFinaleComplete) state.onFinaleComplete();
      }
      return { handled: true, finale: true, prompt: '' };
    }

    if (!player) return { handled: false, finale: false, prompt: '' };

    // 3. Progressive Story Objective tracking based on Ana's location in the Dream!
    if (player.y >= 1.8 && player.z > 4.6 && player.x > 3.0) setObjective(1);
    if (player.y >= 1.8 && player.z <= 4.6 && player.x > 3.5) setObjective(2);
    if (player.z <= -9.5 && player.z >= -19.5 && player.y < 1.2) setObjective(3);
    if (player.z < -20.0) setObjective(4);
    const distLetter = Math.hypot(player.x - letterEnt.pos[0], player.z - letterEnt.pos[2]);
    if (distLetter < 7.5 && player.z < -42.0) setObjective(5);

    // 4. Letter "VIVA!" Interaction Trigger
    if (distLetter < 2.25 && Math.abs(player.y - letterEnt.pos[1]) < 1.2) {
      if (opts.interactPressed) {
        triggerFinale(player);
        return { handled: true, finale: true, prompt: '' };
      }
      return { handled: false, finale: false, prompt: '[E] Ler a Carta no Chão ("VIVA!")', nearLetter: true };
    }

    // 5. Continuous AAA Dumpster Push / Pull (identical tactile feel + Universal Hand-IK, ZERO clipping!)
    player.pushSurface = null;
    player.pushDir = 0;
    const PUSH_SPEED = 1.48;
    const PULL_SPEED = 1.22;
    const wishMag = Math.hypot(moveWishX, moveWishZ);
    const wx = wishMag > 1e-4 ? moveWishX / wishMag : 0;
    const wz = wishMag > 1e-4 ? moveWishZ / wishMag : 0;

    let handled = false;
    let prompt = '';
    const canPush = (player.posture === 'standing' && Math.abs(player.y) < 0.35 && !player.kneeling);

    // Grab-lock mode ([E])
    if (canPush && state.grabbedIdx >= 0 && dumpsters[state.grabbedIdx]) {
      if (opts.jumpPressed || opts.interactPressed) {
        toggleGrabDumpster(player);
      } else {
        handled = true;
        const d = dumpsters[state.grabbedIdx];
        const [nx, nz] = state.grabNormal;
        const handDist = d.half + UNIVERSAL_PUSH_STANDOFF;
        const along = moveWishX * nx + moveWishZ * nz;
        let moveAmt = 0;
        if (Math.abs(along) > 0.12) {
          const spd = along > 0 ? PUSH_SPEED : PULL_SPEED;
          const desired = Math.max(-1, Math.min(1, along)) * spd * safeDt;
          const [mx, mz] = moveDumpsterContinuous(state.grabbedIdx, nx * desired, nz * desired);
          moveAmt = mx * nx + mz * nz;
        }
        const targetPx = d.x - nx * handDist;
        const targetPz = d.z - nz * handDist;
        const follow = Math.min(1, safeDt * 18.0);
        player.x += (targetPx - player.x) * follow;
        player.z += (targetPz - player.z) * follow;
        player.vx = (nx * moveAmt) / safeDt;
        player.vz = (nz * moveAmt) / safeDt;
        player.horizSpeed = Math.abs(moveAmt) / safeDt;
        player.pushing = true;
        player.pushDir = Math.abs(moveAmt) > 1e-4 ? (moveAmt > 0 ? 1 : -1) : 0;
        player.pushSurface = buildDumpsterSurfaceInfo(d, nx, nz);
        const targetYaw = Math.atan2(nx, -nz);
        const dyaw = Math.atan2(Math.sin(targetYaw - player.yaw), Math.cos(targetYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + dyaw * Math.min(1, safeDt * 16.0)), Math.cos(player.yaw + dyaw * Math.min(1, safeDt * 16.0)));
        prompt = `${d.name} [WASD: Arrastar / Empurrar · E / Espaço: Soltar]`;
      }
    }

    // Direct Walk-Push into Dumpster #1 or #2!
    if (!handled && canPush && wishMag > 0.12) {
      let bestIdx = -1, bestScore = -1, bestNorm = [0, 1];
      for (let i = 0; i < dumpsters.length; i++) {
        const d = dumpsters[i];
        const dx = d.x - player.x;
        const dz = d.z - player.z;
        const surfX = Math.max(0, Math.abs(dx) - d.half);
        const surfZ = Math.max(0, Math.abs(dz) - d.half);
        const surfDist = Math.hypot(surfX, surfZ);
        if (surfDist > UNIVERSAL_PUSH_STANDOFF + 0.14) continue;
        const [nx, nz] = faceNormalFromPlayerToDumpster(player, d);
        const align = wx * nx + wz * nz;
        const lateral = nx !== 0 ? Math.abs(dz) : Math.abs(dx);
        if (align > 0.38 && lateral <= d.half + 0.16) {
          const score = align - surfDist;
          if (score > bestScore) { bestScore = score; bestIdx = i; bestNorm = [nx, nz]; }
        }
      }

      if (bestIdx >= 0) {
        handled = true;
        const d = dumpsters[bestIdx];
        const [nx, nz] = bestNorm;
        const targetVx = (nx * 0.85 + wx * 0.15) * PUSH_SPEED * Math.min(1, wishMag);
        const targetVz = (nz * 0.85 + wz * 0.15) * PUSH_SPEED * Math.min(1, wishMag);
        const accel = 1 - Math.exp(-14.0 * safeDt);
        d.vx += (targetVx - d.vx) * accel;
        d.vz += (targetVz - d.vz) * accel;
        const [mx, mz] = moveDumpsterContinuous(bestIdx, d.vx * safeDt, d.vz * safeDt);
        const actualSpd = Math.hypot(mx, mz) / safeDt;
        d.vx = mx / safeDt;
        d.vz = mz / safeDt;

        player.pushing = true;
        player.pushDir = actualSpd > 0.04 ? 1 : 0;
        const targetYaw = Math.atan2(nx, -nz);
        const dyaw = Math.atan2(Math.sin(targetYaw - player.yaw), Math.cos(targetYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + dyaw * Math.min(1, safeDt * 14.0)), Math.cos(player.yaw + dyaw * Math.min(1, safeDt * 14.0)));

        const idealDist = d.half + UNIVERSAL_PUSH_STANDOFF;
        const curFaceDist = (d.x - player.x) * nx + (d.z - player.z) * nz;
        const distErr = curFaceDist - idealDist;
        const corr = distErr < 0
          ? Math.max(distErr, -Math.max(0.08, Math.abs(distErr) * Math.min(1, safeDt * 22.0)))
          : Math.min(distErr, Math.min(0.06, distErr * Math.min(1, safeDt * 14.0)));
        player.x += mx + nx * corr;
        player.z += mz + nz * corr;
        player.vx = d.vx;
        player.vz = d.vz;
        player.horizSpeed = actualSpd;
        player.pushSurface = buildDumpsterSurfaceInfo(d, nx, nz);
        prompt = `${d.name} [A Empurrar Contentor · E: Agarrar p/ Puxar]`;
      }
    }

    // Offer [E] Grab prompt when standing near a dumpster
    if (!handled && canPush) {
      const near = findNearbyDumpster(player);
      if (near && near.dist < 1.15) {
        if (opts.interactPressed) {
          toggleGrabDumpster(player, near.idx);
          return { handled: true, finale: false, prompt: 'Contentor agarrado!' };
        }
        prompt = `[E] Agarrar ${near.dumpster.name} (ou anda contra ele para empurrar até ao muro)`;
      }
    }

    return { handled, finale: false, prompt };
  }

  function resetLevel(player) {
    state.objectiveIdx = 0;
    state.grabbedIdx = -1;
    state.finaleActive = false;
    state.finaleTimer = 0;
    state.finaleLetterShown = false;
    state.finaleDone = false;
    // Restore Dumpster #1 and #2 to initial puzzle positions
    dumpsters[0].x = -1.55; dumpsters[0].z = 10.6; dumpsters[0].vx = dumpsters[0].vz = 0;
    dumpsters[0].ent.pos[0] = -1.55; dumpsters[0].ent.pos[2] = 10.6;
    dumpsters[1].x = -2.9;  dumpsters[1].z = -14.2; dumpsters[1].vx = dumpsters[1].vz = 0;
    dumpsters[1].ent.pos[0] = -2.9;  dumpsters[1].ent.pos[2] = -14.2;
    if (player) {
      player.x = NOIR_SPAWN.pos[0];
      player.y = NOIR_SPAWN.pos[1];
      player.z = NOIR_SPAWN.pos[2];
      player.yaw = NOIR_SPAWN.yaw;
      player.camYaw = NOIR_SPAWN.yaw;
      player.camPitch = -0.14;
      player.vx = player.vy = player.vz = 0;
      player.grounded = true;
      player.posture = 'standing';
      player.kneeling = false;
      player.pushing = false;
      player.pushSurface = null;
    }
    if (state.onObjectiveChange) state.onObjectiveChange(NOIR_OBJECTIVES[0], 0);
  }

  return {
    entities,
    dumpsters,
    pointLights,
    steamVents,
    lightCones,
    doors,
    glbProps,
    vfxAnchors,
    letterEnt,
    state,
    spawn: NOIR_SPAWN,
    stepNoirDream,
    toggleGrabDumpster,
    triggerFinale,
    getCinematicCamera,
    getActivePointLights,
    resetLevel,
  };
}

/**
 * Procedural WebAudio Blade Runner / Film Noir Atmosphere:
 * Cold alley wind noise + deep sodium lamp hum + emotional dark chord on "VIVA!" finale!
 */
export function createNoirAmbientAudio() {
  let ctx = null;
  let master = null;
  let running = false;

  function start() {
    if (running || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.setValueAtTime(0.001, ctx.currentTime);
      master.gain.exponentialRampToValueAtTime(0.24, ctx.currentTime + 1.8);
      master.connect(ctx.destination);

      // Cold wind hiss through claustrophobic alleys (bandpass filtered noise)
      const bufSize = ctx.sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 310;
      bp.Q.value = 2.6;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.22;
      noise.connect(bp); bp.connect(nGain); nGain.connect(master);
      noise.start();

      // Deep Blade Runner 2049 analog synth drone (D1 + A1 + F2)
      [36.71, 55.0, 110.0].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 0 ? 'sawtooth' : 'sine';
        osc.frequency.value = freq;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 140 + idx * 60;
        const g = ctx.createGain();
        g.gain.value = idx === 0 ? 0.14 : 0.08;
        osc.connect(lp); lp.connect(g); g.connect(master);
        osc.start();
      });
      running = true;
    } catch (_) {}
  }

  function playFinaleChord() {
    if (!ctx || !master) start();
    if (!ctx || !master) return;
    try {
      const now = ctx.currentTime;
      // Haunting warm Blade Runner pad swelling as camera cranes up above the alleys
      [146.83, 220.0, 261.63, 329.63].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.exponentialRampToValueAtTime(0.11 / (1 + i * 0.25), now + 2.2);
        g.gain.exponentialRampToValueAtTime(0.001, now + 10.5);
        osc.connect(g); g.connect(master);
        osc.start(now);
        osc.stop(now + 10.8);
      });
    } catch (_) {}
  }

  function stop() {
    if (!running || !ctx) return;
    try {
      ctx.close();
    } catch (_) {}
    ctx = null;
    master = null;
    running = false;
  }

  return { start, playFinaleChord, stop };
}

/**
 * Minimalist Noir Mission HUD + "VIVA!" Letter Overlay + 2.39:1 Cinematic Letterbox Finale!
 */
export function initNoirDreamUI({ onReplay, onExit }) {
  if (typeof document === 'undefined') return { setVisible() {}, updateObjective() {}, showFinale() {}, showEndCard() {}, hideFinale() {} };

  // 1. Minimal Noir Mission Objective Pill (top-left, right under HUD)
  const hud = document.createElement('div');
  hud.id = 'noir-dream-hud';
  hud.style.cssText = `
    position:fixed; left:12px; top:124px; width:340px; display:none; z-index:16;
    background:rgba(8,12,16,0.88); border:1px solid rgba(235,148,72,0.52);
    border-left:3px solid #f09242; border-radius:6px; padding:10px 12px;
    color:#dfe6ec; font-family:ui-monospace,Menlo,monospace; font-size:11.5px;
    box-shadow:0 12px 32px rgba(0,0,0,0.65); backdrop-filter:blur(6px);
  `;
  hud.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
      <span id="noir-obj-title" style="color:#f4a259;font-weight:700;letter-spacing:1.1px;font-size:11px;">ATO I · BECO BLOQUEADO</span>
      <span style="font-size:10px;color:#7f96a8;">SONHO #01 · NOIR</span>
    </div>
    <div id="noir-obj-text" style="color:#cfd9e1;line-height:1.45;font-size:11.5px;"></div>
    <div style="display:flex;gap:6px;margin-top:8px;">
      <button id="noir-btn-reset" class="btn" style="font-size:10.5px;padding:3px 8px;">↺ Reiniciar Sonho</button>
      <button id="noir-btn-exit" class="btn" style="font-size:10.5px;padding:3px 8px;border-color:#d98a4a;">🏙️ Sair do Sonho</button>
    </div>
  `;
  document.body.appendChild(hud);

  // 2. Cinematic 2.39:1 Letterbox Bars (top & bottom)
  const barTop = document.createElement('div');
  const barBot = document.createElement('div');
  const barCss = `
    position:fixed; left:0; right:0; height:0px; background:#030508; z-index:40;
    transition:height 1.4s cubic-bezier(0.22,1,0.36,1); pointer-events:none;
  `;
  barTop.style.cssText = barCss + 'top:0;';
  barBot.style.cssText = barCss + 'bottom:0;';
  document.body.appendChild(barTop);
  document.body.appendChild(barBot);

  // 3. Aged Noir Parchment Letter Card ("VIVA!")
  const letterOverlay = document.createElement('div');
  letterOverlay.id = 'noir-letter-overlay';
  letterOverlay.style.cssText = `
    position:fixed; left:50%; top:24%; transform:translate(-50%,-50%) scale(0.92);
    opacity:0; pointer-events:none; z-index:45;
    transition:opacity 1.6s ease, transform 1.6s ease;
    background:linear-gradient(160deg,#e9e0cc 0%,#cfc2a8 100%);
    color:#161311; padding:26px 54px; border-radius:3px;
    border:1px solid rgba(50,36,24,0.45);
    box-shadow:0 24px 70px rgba(0,0,0,0.85), inset 0 0 40px rgba(62,42,20,0.22);
    text-align:center; font-family:Georgia, 'Times New Roman', serif;
  `;
  letterOverlay.innerHTML = `
    <div style="font-size:42px;font-weight:700;letter-spacing:10px;color:#141110;text-shadow:0 1px 0 rgba(255,255,255,0.45);">VIVA!</div>
  `;
  document.body.appendChild(letterOverlay);

  // 4. Cinematic Fade-To-Title End Card ("VIVA! — FIM DO PRIMEIRO SONHO")
  const endCard = document.createElement('div');
  endCard.id = 'noir-end-card';
  endCard.style.cssText = `
    position:fixed; inset:0; background:rgba(4,7,11,0.0); opacity:0; pointer-events:none; z-index:50;
    display:flex; flex-direction:column; align-items:center; justify-content:center;
    transition:opacity 2.4s ease, background 2.4s ease;
    font-family:Georgia, 'Times New Roman', serif; text-align:center;
  `;
  endCard.innerHTML = `
    <div style="font-size:56px;letter-spacing:16px;color:#f3d2a6;text-shadow:0 0 36px rgba(240,146,66,0.45);margin-bottom:12px;">VIVA!</div>
    <div style="font-family:ui-monospace,Menlo,monospace;font-size:12px;letter-spacing:4px;color:#8ea4b5;margin-bottom:28px;">FIM DO PRIMEIRO SONHO · CÚANDA</div>
    <div style="display:flex;gap:12px;">
      <button id="noir-end-replay" class="btn" style="padding:8px 18px;font-size:12px;border-color:#f09242;background:rgba(240,146,66,0.16);">🔁 Rejogar Sonho</button>
      <button id="noir-end-exit" class="btn" style="padding:8px 18px;font-size:12px;">🏙️ Voltar à Cidade</button>
    </div>
  `;
  document.body.appendChild(endCard);

  hud.querySelector('#noir-btn-reset')?.addEventListener('click', () => onReplay && onReplay());
  hud.querySelector('#noir-btn-exit')?.addEventListener('click', () => onExit && onExit());
  endCard.querySelector('#noir-end-replay')?.addEventListener('click', () => onReplay && onReplay());
  endCard.querySelector('#noir-end-exit')?.addEventListener('click', () => onExit && onExit());

  return {
    setVisible(vis) {
      hud.style.display = vis ? 'block' : 'none';
      if (!vis) this.hideFinale();
    },
    updateObjective(obj) {
      if (!obj) return;
      const t = hud.querySelector('#noir-obj-title');
      const d = hud.querySelector('#noir-obj-text');
      if (t) t.textContent = obj.title;
      if (d) d.textContent = obj.text;
    },
    showFinale() {
      barTop.style.height = '11vh';
      barBot.style.height = '11vh';
      letterOverlay.style.opacity = '1';
      letterOverlay.style.transform = 'translate(-50%, -50%) scale(1.0)';
    },
    showEndCard() {
      letterOverlay.style.opacity = '0';
      endCard.style.background = 'rgba(4,7,11,0.88)';
      endCard.style.opacity = '1';
      endCard.style.pointerEvents = 'auto';
    },
    hideFinale() {
      barTop.style.height = '0px';
      barBot.style.height = '0px';
      letterOverlay.style.opacity = '0';
      letterOverlay.style.transform = 'translate(-50%, -50%) scale(0.92)';
      endCard.style.opacity = '0';
      endCard.style.background = 'rgba(4,7,11,0.0)';
      endCard.style.pointerEvents = 'none';
    },
  };
}
