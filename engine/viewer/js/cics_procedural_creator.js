/**
 * engine/viewer/js/cics_procedural_creator.js
 * Cúanda Intelligent Construction System (CICS) — Parametric + WFC Procedural World Creator
 *
 * Integrated directly inside Cúanda Editor so manual editing, parametric creation,
 * WFC generation, and SICS validation work seamlessly on the EXACT same runtime scene!
 *
 * Features:
 *   - Clean geometric corner resolution (East/West walls trimmed by 2*wallT -> ZERO corner Z-fighting!)
 *   - Parametric doorway cutouts with real functional hinged doors (kind = 2, pbr_doorwood + cedar frames)
 *   - WFC facade window rhythm & urban dressing (seeded & deterministic)
 *   - Localized Regeneration: every generated structure carries `cicsGroup` + `cicsParams`
 */

import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';
import { seatOnFloorY, flushToWallCoord } from './noir_sics_wfc.js';
import { DataField2D, ProceduralDAG } from './cics_node_graph.js?v=9.0';
import {
  ArchitecturalGraph,
  buildSemanticSmartHouse,
  solidSubtractBoxes,
  solidIntersectBoxes,
  solidUnionBoxes,
  shellSolid,
  sweepProfileAlongPath,
  cutOpeningInEntity,
  generateSdfCaveSystem,
  verifySolidSet,
} from './cics_geometry_kernel.js?v=9.0';
import { solveWfc3D, generateWfc3DStructure, validateTileset, DEFAULT_WFC3D_TILESET } from './cics_wfc3d_solver.js?v=9.0';
import {
  COHERENT_WFC_MODULES,
  socketsCompatible,
  rotateSocketsY,
  buildCoherentPrototypeTable,
  solveCoherentWfc3D,
  placeAndAutoConnect,
  verifyCoexistenceAndConnectivity,
  generateCoherentWfcCityBlock,
  generateWfcModuleMuseum,
} from './cics_coherent_wfc.js?v=9.0';
import {
  createWorldPipelineDAG,
  generateCausalWorldEcosystem,
  expandExistingCity,
  applyTerrainBrush,
  URBAN_CULTURES,
  computeChunkLodGrid,
  BIOME_ID,
  BIOME_META,
} from './cics_terrain_world.js?v=9.0';

export {
  DataField2D,
  ProceduralDAG,
  ArchitecturalGraph,
  buildSemanticSmartHouse,
  solidSubtractBoxes,
  solidIntersectBoxes,
  solidUnionBoxes,
  shellSolid,
  sweepProfileAlongPath,
  cutOpeningInEntity,
  generateSdfCaveSystem,
  verifySolidSet,
  solveWfc3D,
  generateWfc3DStructure,
  validateTileset,
  DEFAULT_WFC3D_TILESET,
  COHERENT_WFC_MODULES,
  socketsCompatible,
  rotateSocketsY,
  buildCoherentPrototypeTable,
  solveCoherentWfc3D,
  placeAndAutoConnect,
  verifyCoexistenceAndConnectivity,
  generateCoherentWfcCityBlock,
  generateWfcModuleMuseum,
  createWorldPipelineDAG,
  generateCausalWorldEcosystem,
  expandExistingCity,
  applyTerrainBrush,
  URBAN_CULTURES,
  computeChunkLodGrid,
  BIOME_ID,
  BIOME_META,
};

export const CICS_STYLES = Object.freeze({
  modern_luanda: {
    label: 'Moderno Luanda (Reboco + Cedro + Vidro)',
    wallMat: 'pbr_plaster', wallCol: [0.90, 0.86, 0.80],
    trimMat: 'pbr_concrete', trimCol: [0.68, 0.70, 0.72],
    floorMat: 'pbr_parquet', floorCol: [0.76, 0.64, 0.50],
    roofMat: 'pbr_roof', roofCol: [0.46, 0.48, 0.52],
    frameMat: 'pbr_cedar', frameCol: [0.52, 0.36, 0.24],
    doorCol: [0.56, 0.40, 0.26],
  },
  noir_brick: {
    label: 'Film Noir Urbano (Tijolo + Betão + Zinco)',
    wallMat: 'pbr_noir_brick', wallCol: [0.34, 0.28, 0.26],
    trimMat: 'pbr_noir_concrete', trimCol: [0.24, 0.26, 0.30],
    floorMat: 'pbr_parquet', floorCol: [0.34, 0.28, 0.22],
    roofMat: 'pbr_noir_concrete', roofCol: [0.20, 0.22, 0.26],
    frameMat: 'pbr_cedar', frameCol: [0.32, 0.24, 0.18],
    doorCol: [0.38, 0.28, 0.20],
  },
  industrial_concrete: {
    label: 'Industrial Betão & Aço',
    wallMat: 'pbr_concrete', wallCol: [0.66, 0.69, 0.72],
    trimMat: 'pbr_metal', trimCol: [0.34, 0.38, 0.42],
    floorMat: 'pbr_granite', floorCol: [0.58, 0.60, 0.62],
    roofMat: 'pbr_metal', roofCol: [0.40, 0.44, 0.48],
    frameMat: 'pbr_metal', frameCol: [0.28, 0.32, 0.36],
    doorCol: [0.42, 0.44, 0.48],
  },
  warm_cedar: {
    label: 'Arquitetura Madeira & Pedra',
    wallMat: 'pbr_cedar', wallCol: [0.78, 0.62, 0.46],
    trimMat: 'pbr_stone', trimCol: [0.76, 0.74, 0.70],
    floorMat: 'pbr_parquet', floorCol: [0.74, 0.58, 0.42],
    roofMat: 'pbr_roof', roofCol: [0.48, 0.34, 0.28],
    frameMat: 'pbr_doorwood', frameCol: [0.46, 0.32, 0.22],
    doorCol: [0.54, 0.38, 0.24],
  },
});

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeEntityBuilder(startId, groupId, params) {
  let nextId = startId;
  const entities = [];
  const mk = (name, tag, pbrMat, pos, size, color = [1, 1, 1], opts = {}) => {
    const e = {
      id: nextId++,
      entity_id: `${groupId}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${nextId - startId}`,
      name: `${groupId}_${name}`,
      tag,
      kind: opts.kind ?? 1,
      pos: [Number(pos[0].toFixed(4)), Number(pos[1].toFixed(4)), Number(pos[2].toFixed(4))],
      size: [Number(size[0].toFixed(4)), Number(size[1].toFixed(4)), Number(size[2].toFixed(4))],
      color: [...color],
      solid: opts.solid !== undefined ? opts.solid : true,
      disabled: false,
      emissive: opts.emissive || 0,
      pbrMat,
      isGlass: Boolean(opts.isGlass),
      alpha: opts.alpha ?? 1.0,
      dynamic: Boolean(opts.dynamic),
      rotation_y: opts.rotY || 0,
      ramp_dir: opts.ramp_dir ?? 0,
      state_open: opts.state_open ?? false,
      openFrac: opts.openFrac ?? 0,
      animAngle: opts.animAngle ?? 0,
      hingeSide: opts.hingeSide ?? -1,
      swingSign: opts.swingSign ?? 1,
      interactable: Boolean(opts.interactable),
      cicsGroup: groupId,
      cicsParams: params,
      editorCreated: true,
    };
    entities.push(e);
    return e;
  };
  return { mk, entities, getNextId: () => nextId };
}

/**
 * Generates a coherent multi-story WFC architectural building with:
 *   - Recessed ground-floor doorway with functional hinged door (kind = 2) + doorframe
 *   - Cleanly trimmed corner junctions (ZERO corner Z-fighting!)
 *   - WFC upper-floor window patterns + sills
 *   - Floor slabs + roof parapet + optional GLB exterior fixtures
 */
export function generateProceduralBuilding(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const width = Math.max(4.5, Math.min(20, Number(opts.width) || 8.0));
  const depth = Math.max(4.5, Math.min(18, Number(opts.depth) || 7.0));
  const floors = Math.max(1, Math.min(4, Math.round(Number(opts.floors) || 2)));
  const floorH = 3.10;
  const wallT = 0.28;
  const styleKey = CICS_STYLES[opts.style] ? opts.style : 'modern_luanda';
  const st = CICS_STYLES[styleKey];
  const seed = Math.round(Number(opts.seed) || 1042);
  const rand = mulberry32(seed);
  const groupId = opts.groupId || `CICS_Bldg_${seed}_${Date.now().toString(36).slice(-3)}`;
  const params = { type: 'building', origin: [...origin], width, depth, floors, style: styleKey, seed };

  const { mk, entities, getNextId } = makeEntityBuilder(opts.startId || 9000, groupId, params);
  const glbProps = [];
  const [ox, oy, oz] = origin;
  const totalH = floors * floorH;
  const innerD = Math.max(1.0, depth - 2 * wallT - 0.04); // Trimmed strictly between North & South walls!

  // Ground foundation slab (y = oy .. oy + 0.16)
  mk('Floor_GF', 'stairs_top', st.floorMat, [ox, oy, oz], [width - 0.06, 0.16, depth - 0.06], st.floorCol);

  // Back wall (North, Z = oz - depth/2 + wallT/2)
  const zNorth = oz - depth * 0.5 + wallT * 0.5;
  const zSouth = oz + depth * 0.5 - wallT * 0.5;
  const xWest = ox - width * 0.5 + wallT * 0.5;
  const xEast = ox + width * 0.5 - wallT * 0.5;

  mk('Wall_North', 'wall', st.wallMat, [ox, oy + 0.16, zNorth], [width, totalH, wallT], st.wallCol);
  // Side walls trimmed strictly inside North/South walls -> ZERO corner Z-fighting!
  mk('Wall_West', 'wall', st.wallMat, [xWest, oy + 0.16, oz], [wallT, totalH, innerD], st.wallCol);
  mk('Wall_East', 'wall', st.wallMat, [xEast, oy + 0.16, oz], [wallT, totalH, innerD], st.wallCol);

  // Front facade (South) with REAL recessed entrance doorway cutout (width 1.18m, height 2.18m) + functional kind=2 door!
  const doorW = 1.18;
  const doorH = 2.18;
  const sideW = (width - doorW) * 0.5;
  mk('Wall_South_L', 'wall', st.wallMat, [ox - doorW * 0.5 - sideW * 0.5, oy + 0.16, zSouth], [sideW, doorH, wallT], st.wallCol);
  mk('Wall_South_R', 'wall', st.wallMat, [ox + doorW * 0.5 + sideW * 0.5, oy + 0.16, zSouth], [sideW, doorH, wallT], st.wallCol);
  // Upper front facade above doorway (starts cleanly at oy + 0.16 + doorH -> ZERO overlap with piers!)
  mk('Wall_South_Upper', 'wall', st.wallMat, [ox, oy + 0.16 + doorH, zSouth], [width, totalH - doorH, wallT], st.wallCol);

  // Doorframe jambs + header + REAL functional hinged Door (kind = 2) opening inward (-Z)!
  mk('DoorFrame_L', 'decor', st.frameMat, [ox - doorW * 0.5 + 0.03, oy + 0.16, zSouth], [0.06, doorH, wallT + 0.05], st.frameCol, { solid: false });
  mk('DoorFrame_R', 'decor', st.frameMat, [ox + doorW * 0.5 - 0.03, oy + 0.16, zSouth], [0.06, doorH, wallT + 0.05], st.frameCol, { solid: false });
  mk('DoorFrame_T', 'decor', st.frameMat, [ox, oy + 0.16 + doorH - 0.03, zSouth], [doorW, 0.06, wallT + 0.05], st.frameCol, { solid: false });
  mk('MainDoor', 'door', 'pbr_doorwood', [ox, oy + 0.17, zSouth], [doorW - 0.08, doorH - 0.04, 0.09], st.doorCol, {
    kind: 2, solid: true, dynamic: true, interactable: true,
    state_open: false, openFrac: 0, animAngle: 0, hingeSide: -1, swingSign: 1,
  });

  // Interior upper floor slabs (for multi-story buildings)
  for (let f = 1; f < floors; f++) {
    mk(`Floor_F${f + 1}`, 'stairs_top', st.floorMat, [ox, oy + 0.16 + f * floorH - 0.14, oz], [width - wallT * 2 - 0.08, 0.14, depth - wallT * 2 - 0.08], st.floorCol);
  }

  // Roof slab + parapet trim (seated strictly on top of walls -> ZERO Z-fighting!)
  const roofY = oy + 0.16 + totalH;
  mk('Roof_Slab', 'stairs_top', st.roofMat, [ox, roofY, oz], [width + 0.18, 0.22, depth + 0.18], st.roofCol);
  mk('Roof_Parapet_S', 'wall', st.trimMat, [ox, roofY + 0.22, oz + depth * 0.5 + 0.02], [width + 0.18, 0.34, 0.16], st.trimCol);
  mk('Roof_Parapet_N', 'wall', st.trimMat, [ox, roofY + 0.22, oz - depth * 0.5 - 0.02], [width + 0.18, 0.34, 0.16], st.trimCol);

  // WFC Facade Windows across all stories (with deterministic rhythm & adjacency rule: no two adjacent dark-blank gaps!)
  const cols = Math.max(2, Math.floor((width - 1.4) / 2.2));
  const stepX = (width - 1.4) / cols;
  for (let f = 0; f < floors; f++) {
    const wy = oy + 0.16 + f * floorH + 1.05;
    let prevEmpty = false;
    for (let c = 0; c < cols; c++) {
      const wx = ox - (width - 1.4) * 0.5 + stepX * (c + 0.5);
      // Skip ground-floor center doorway zone
      if (f === 0 && Math.abs(wx - ox) < doorW * 0.95) continue;
      // WFC collapse rule: at most 1 blank bay in a row
      const placeWin = prevEmpty ? true : (rand() > 0.22);
      prevEmpty = !placeWin;
      if (!placeWin) continue;
      const lit = styleKey === 'noir_brick' ? (rand() > 0.55) : (rand() > 0.72);
      const glassCol = lit ? [0.96, 0.72, 0.36] : [0.34, 0.52, 0.66];
      mk(`Win_S_F${f}_C${c}`, 'decor', 'pbr_glass', [wx, wy, oz + depth * 0.5 + 0.025], [1.08, 1.32, 0.04], glassCol, {
        solid: false, emissive: lit ? 0.52 : 0.0,
      });
      mk(`Sill_S_F${f}_C${c}`, 'decor', st.trimMat, [wx, wy - 0.08, oz + depth * 0.5 + 0.06], [1.22, 0.08, 0.10], st.trimCol, { solid: false });
    }
  }

  // WFC Ground Exterior Prop (wall lamp beside front door + optional crate/barrel cleanly seated!)
  const lampX = ox + doorW * 0.5 + 0.45;
  if (lampX < ox + width * 0.5 - 0.4) {
    glbProps.push({
      modelKey: 'noir_wall_lamp',
      pos: [lampX, oy + 1.95, flushToWallCoord('noir_wall_lamp', 1.25, zSouth + wallT * 0.5, 1)],
      scale: 1.25,
      rotY: 0,
      tint: [0.88, 0.84, 0.78],
      cicsGroup: groupId,
    });
  }
  if (styleKey === 'noir_brick' || styleKey === 'industrial_concrete') {
    glbProps.push({
      modelKey: rand() > 0.5 ? 'noir_barrel' : 'noir_wooden_crate',
      pos: [ox - width * 0.5 + 0.65, seatOnFloorY('noir_barrel', 1.0, oy), oz + depth * 0.5 + 0.58],
      scale: 1.0,
      rotY: rand() * 3.14,
      tint: [0.68, 0.64, 0.58],
      cicsGroup: groupId,
    });
  }

  const report = enforceGlobalSceneCoherence({ name: groupId, entities, glbProps }, { isNoir: styleKey === 'noir_brick', glbProps });
  return { groupId, params, entities, glbProps, report, nextId: getNextId() };
}

/**
 * Generates an interior room with functional hinged doors & optional ceiling!
 */
export function generateProceduralRoom(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const width = Math.max(4.0, Math.min(14, Number(opts.width) || 6.0));
  const depth = Math.max(4.0, Math.min(14, Number(opts.depth) || 5.5));
  const height = 3.0;
  const wallT = 0.24;
  const styleKey = CICS_STYLES[opts.style] ? opts.style : 'modern_luanda';
  const st = CICS_STYLES[styleKey];
  const seed = Math.round(Number(opts.seed) || 77);
  const groupId = opts.groupId || `CICS_Room_${seed}_${Date.now().toString(36).slice(-3)}`;
  const params = { type: 'room', origin: [...origin], width, depth, floors: 1, style: styleKey, seed };

  const { mk, entities, getNextId } = makeEntityBuilder(opts.startId || 9400, groupId, params);
  const [ox, oy, oz] = origin;
  const innerD = depth - 2 * wallT - 0.04;
  const doorW = 1.10;
  const doorH = 2.12;
  const sideW = (width - doorW) * 0.5;

  mk('Floor', 'stairs_top', st.floorMat, [ox, oy, oz], [width - 0.06, 0.12, depth - 0.06], st.floorCol);
  mk('Wall_N', 'wall', st.wallMat, [ox, oy + 0.12, oz - depth * 0.5 + wallT * 0.5], [width, height, wallT], st.wallCol);
  mk('Wall_W', 'wall', st.wallMat, [ox - width * 0.5 + wallT * 0.5, oy + 0.12, oz], [wallT, height, innerD], st.wallCol);
  mk('Wall_E', 'wall', st.wallMat, [ox + width * 0.5 - wallT * 0.5, oy + 0.12, oz], [wallT, height, innerD], st.wallCol);

  const zS = oz + depth * 0.5 - wallT * 0.5;
  mk('Wall_SL', 'wall', st.wallMat, [ox - doorW * 0.5 - sideW * 0.5, oy + 0.12, zS], [sideW, doorH, wallT], st.wallCol);
  mk('Wall_SR', 'wall', st.wallMat, [ox + doorW * 0.5 + sideW * 0.5, oy + 0.12, zS], [sideW, doorH, wallT], st.wallCol);
  mk('Wall_S_Top', 'wall', st.wallMat, [ox, oy + 0.12 + doorH, zS], [width, height - doorH, wallT], st.wallCol);
  mk('RoomDoor', 'door', 'pbr_doorwood', [ox, oy + 0.13, zS], [doorW - 0.08, doorH - 0.04, 0.09], st.doorCol, {
    kind: 2, solid: true, dynamic: true, interactable: true, state_open: false, openFrac: 0, animAngle: 0, hingeSide: -1, swingSign: 1,
  });

  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: styleKey === 'noir_brick' });
  return { groupId, params, entities, glbProps: [], report, nextId: getNextId() };
}

/**
 * Generates a coherent stepped terrain hill with an accessible walkable ramp (kind = 4)!
 */
export function generateProceduralTerrain(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const width = Math.max(6, Math.min(24, Number(opts.width) || 10.0));
  const depth = Math.max(6, Math.min(24, Number(opts.depth) || 10.0));
  const peakHeight = Math.max(0.8, Math.min(4.0, Number(opts.peakHeight) || 1.6));
  const seed = Math.round(Number(opts.seed) || 303);
  const groupId = opts.groupId || `CICS_Terr_${seed}_${Date.now().toString(36).slice(-3)}`;
  const params = { type: 'terrain', origin: [...origin], width, depth, peakHeight, style: 'modern_luanda', seed };

  const { mk, entities, getNextId } = makeEntityBuilder(opts.startId || 9700, groupId, params);
  const [ox, oy, oz] = origin;

  // Base terrace + upper terrace cleanly stacked (ZERO Z-fighting!)
  const h1 = Number((peakHeight * 0.5).toFixed(2));
  const h2 = Number((peakHeight - h1).toFixed(2));
  mk('Terrace_Base', 'stairs_top', 'pbr_grass', [ox, oy, oz], [width, h1, depth], [0.56, 0.72, 0.44]);
  mk('Terrace_Top', 'stairs_top', 'pbr_grass', [ox, oy + h1, oz - depth * 0.12], [width * 0.62, h2, depth * 0.62], [0.60, 0.76, 0.46]);
  // Accessible walkable ramps climbing from ground -> Base -> Top!
  mk('Access_Ramp_1', 'ramp', 'pbr_stone', [ox, oy, oz + depth * 0.5 + 1.45], [2.8, h1, 2.8], [0.76, 0.74, 0.68], { kind: 4, ramp_dir: 0 });
  mk('Access_Ramp_2', 'ramp', 'pbr_stone', [ox, oy + h1, oz + depth * 0.19 + 1.15], [2.4, h2, 2.2], [0.78, 0.76, 0.70], { kind: 4, ramp_dir: 0 });

  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });
  return { groupId, params, entities, glbProps: [], report, nextId: getNextId() };
}

export function generateCicsStructure(params) {
  if (params.type === 'room') return generateProceduralRoom(params);
  if (params.type === 'terrain') return generateProceduralTerrain(params);
  if (params.type === 'smart_house') {
    const res = buildSemanticSmartHouse(params);
    return {
      groupId: res.groupId,
      params: { ...params, type: 'smart_house' },
      entities: res.entities,
      glbProps: [],
      rooms: res.rooms,
      splitCount: res.splitCount,
      solidReports: res.solidReports,
      report: res.coherence,
      nextId: res.nextId,
    };
  }
  if (params.type === 'wfc3d') return generateWfc3DStructure(params);
  if (params.type === 'coherent_city') return generateCoherentWfcCityBlock(params);
  if (params.type === 'wfc_museum') return generateWfcModuleMuseum(params);
  if (params.type === 'causal_world') return generateCausalWorldEcosystem(params);
  if (params.type === 'sdf_cave') return generateSdfCaveSystem(params);
  return generateProceduralBuilding(params);
}
