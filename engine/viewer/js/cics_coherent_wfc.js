/**
 * CÚANDA ENGINE — Coherent 3D WFC & Unified Construction Engine
 * ==============================================================
 * Built directly on the 3D WFC socket architecture (Marian42 / Martin Donald / Tom Bruh /
 * Oskar Stålberg):
 *   • Strict 6-direction Socket Grammar:
 *       - '-1'       : Air / Empty space (only connects to '-1')
 *       - '<id>s'    : Symmetrical horizontal socket (connects to same '<id>s')
 *       - '<id>a'    : Asymmetrical socket (ONLY connects to flipped '<id>af')
 *       - '<id>_vR'  : Vertical rotational socket (R in 0..3, rotates with tile, exact match!)
 *   • Unified Urban + Architectural Tileset:
 *       Roads (Straight, Turn, Tee, Cross, Cul-de-sac), Grass/Plaza, Building Entrances
 *       (doors ALWAYS face a road/sidewalk!), Interior Rooms, Windowed Facades, Mitered
 *       Corners, Aligned Walkable Stairs + Upper Landings, and Roof Caps — ALL solved on
 *       ONE unified 3D occupancy grid!
 *   • True WFC Solver: Minimum Shannon Entropy + Weighted Collapse + AC-3 Stack Propagation
 *     + Snapshot Backtracking (zero broken tiles!).
 *   • Dynamic Interactive Auto-Connect (`placeAndAutoConnect`): placing a road, room, door
 *     or stair automatically updates neighboring tiles so roads form turns/intersections,
 *     doors face the street, and walls join cleanly!
 *   • Strict Mathematical Coexistence Verifier (`verifyCoexistenceAndConnectivity`):
 *       Proves 0 solid-vs-solid overlaps, 0 socket mismatches, 0 disconnected doors,
 *       0 broken road ends, 0 floating upper floors, and 0 misaligned stairs!
 *   • WFC Module Museum ("Zoo") generator to inspect every module & its 6 sockets side-by-side!
 */

import { SeededRng } from './cics_node_graph.js?v=9.0';
import { solidSubtractBoxes } from './cics_geometry_kernel.js?v=9.0';
import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';

export const DIRS_6 = [
  { name: 'px', dx:  1, dy:  0, dz:  0, opp: 'nx' },
  { name: 'nx', dx: -1, dy:  0, dz:  0, opp: 'px' },
  { name: 'pz', dx:  0, dy:  0, dz:  1, opp: 'nz' },
  { name: 'nz', dx:  0, dy:  0, dz: -1, opp: 'pz' },
  { name: 'py', dx:  0, dy:  1, dz:  0, opp: 'ny' },
  { name: 'ny', dx:  0, dy: -1, dz:  0, opp: 'py' },
];

/**
 * Exact Marian42 / Martin Donald / Tom Bruh Socket Compatibility Rule:
 *   - '-1' connects ONLY to '-1'
 *   - Vertical sockets ('*_vR') require exact match (same base & rotation index R)
 *   - Horizontal symmetrical ('*s') connect to identical '*s'
 *   - Horizontal asymmetrical ('*a') connect ONLY to mirrored '*af' (and vice-versa)
 */
export function socketsCompatible(sockA, sockB, isVertical = false) {
  if (sockA === '-1' || sockB === '-1') return sockA === sockB;
  if (isVertical) {
    // Vertical caps ending in 's' / 'i' OR exact rotational '_vR'
    return sockA === sockB;
  }
  if (sockA.endsWith('s') && sockB.endsWith('s')) return sockA === sockB;
  const aIsFlip = sockA.endsWith('af');
  const bIsFlip = sockB.endsWith('af');
  const aIsAsym = !aIsFlip && sockA.endsWith('a');
  const bIsAsym = !bIsFlip && sockB.endsWith('a');
  if (aIsFlip || bIsFlip || aIsAsym || bIsAsym) {
    if (aIsFlip && bIsAsym) return sockA.slice(0, -2) === sockB.slice(0, -1);
    if (aIsAsym && bIsFlip) return sockA.slice(0, -1) === sockB.slice(0, -2);
    return false; // Asymmetric sockets NEVER connect to the same polarity (*a <-> *a is forbidden!)
  }
  return sockA === sockB;
}

/** Rotate a vertical socket tag `<base>_v<r>` clockwise by `rot` quarter turns. */
function rotateVerticalSocket(sock, rot) {
  const m = /^(.+)_v([0-3])$/.exec(sock);
  if (!m) return sock;
  return `${m[1]}_v${(Number(m[2]) + rot) % 4}`;
}

/** Rotate horizontal sockets clockwise by `rot` * 90deg around +Y.
 *  Clockwise (+Y view looking down): +Z -> -X -> -Z -> +X
 *  Let's keep consistent with Three/WebGL right-handed rotateY(+90deg):
 *    local +X -> -Z, local +Z -> +X, local -X -> +Z, local -Z -> -X
 *  Wait: rotateY(theta) maps (x, z) -> (x*cos + z*sin, -x*sin + z*cos).
 *  At theta = +90deg (+PI/2): (1, 0) -> (0, -1) [-Z]; (0, 1) -> (1, 0) [+X]; (-1, 0) -> (0, 1) [+Z]; (0, -1) -> (-1, 0) [-X].
 *  So in world space after rotateY(+90deg):
 *    world +X gets old +Z; world -Z gets old +X; world -X gets old -Z; world +Z gets old -X!
 */
export function rotateSocketsY(s, rot) {
  let { px, nx, pz, nz, py, ny } = s;
  const r = ((rot % 4) + 4) % 4;
  for (let i = 0; i < r; i++) {
    const opx = px, onx = nx, opz = pz, onz = nz;
    px = opz;
    nz = opx;
    nx = onz;
    pz = onx;
  }
  return {
    px, nx, pz, nz,
    py: rotateVerticalSocket(py, r),
    ny: rotateVerticalSocket(ny, r),
  };
}

/**
 * UNIFIED URBAN + ARCHITECTURAL 3D WFC MODULE DEFINITIONS
 * =======================================================
 * Horizontal Sockets:
 *   - 'road_s'      : Asphalt street lane with kerbs (connects ONLY road-to-road!)
 *   - 'sidewalk_s'  : Pedestrian sidewalk / street frontage (connects roadsides to building entrances & plazas!)
 *   - 'ground_s'    : Open lawn / yard / courtyard (connects plazas & building backs!)
 *   - 'room_int_s'  : Open interior room passage (connects rooms, entrances, corners & stairs seamlessly!)
 *   - 'ext_air_s'   : Open outdoor air above street/yard on upper floors (y >= 1)
 *   - '-1'          : Pure empty sky above roofs
 *
 * Vertical Sockets:
 *   - 'ground_base_s' : Ground contact at y = 0
 *   - 'open_sky_s'    : Open sky above ground/road (only 'upper_air' or '-1' may sit above!)
 *   - 'slab_s'        : Structural floor/ceiling slab (supports upper room or roof cap!)
 *   - 'stair_v0'      : Rotational staircase shaft (guarantees stair landing aligns 100% with stairs!)
 */
export const COHERENT_WFC_MODULES = [
  // ---- OPEN SPACE / UPPER AIR ----
  {
    id: 'air_sky',
    category: 'air',
    label: 'Ar Livre (Céu)',
    weight: 3.5,
    yMin: 1, yMax: 6,
    rotations: [0],
    sockets: { px: 'ext_air_s', nx: 'ext_air_s', pz: 'ext_air_s', nz: 'ext_air_s', py: 'open_sky_s', ny: 'open_sky_s' },
  },
  {
    id: 'grass_plaza',
    category: 'terrain',
    label: 'Praça / Jardim',
    weight: 2.2,
    yMin: 0, yMax: 0,
    rotations: [0],
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'sidewalk_s', nz: 'sidewalk_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },

  // ---- CONNECTED ROAD NETWORK (y = 0) ----
  {
    id: 'road_straight',
    category: 'road',
    label: 'Estrada Reta',
    weight: 2.6,
    yMin: 0, yMax: 0,
    rotations: [0, 1],
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'road_s', nz: 'road_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },
  {
    id: 'road_turn',
    category: 'road',
    label: 'Curva de Estrada 90°',
    weight: 1.8,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'road_s', nx: 'sidewalk_s', pz: 'road_s', nz: 'sidewalk_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },
  {
    id: 'road_tee',
    category: 'road',
    label: 'Entroncamento T',
    weight: 1.4,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'road_s', nx: 'road_s', pz: 'road_s', nz: 'sidewalk_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },
  {
    id: 'road_cross',
    category: 'road',
    label: 'Cruzamento X',
    weight: 0.9,
    yMin: 0, yMax: 0,
    rotations: [0],
    sockets: { px: 'road_s', nx: 'road_s', pz: 'road_s', nz: 'road_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },
  {
    id: 'road_culdesac',
    category: 'road',
    label: 'Praça Final de Rua',
    weight: 0.7,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'road_s', nz: 'sidewalk_s', py: 'open_sky_s', ny: 'ground_base_s' },
  },

  // ---- ARCHITECTURAL MODULES (GROUND FLOOR y = 0, CONNECTED TO SIDEWALK!) ----
  {
    id: 'bldg_entrance',
    category: 'architecture',
    label: 'Entrada c/ Porta CSG (Virada p/ Rua)',
    weight: 2.2,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    // +Z faces the street/sidewalk with a real CSG hinged door + connecting walkway!
    // -Z, +X, -X can connect to interior rooms or exterior facades cleanly!
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'sidewalk_s', nz: 'room_int_s', py: 'slab_s', ny: 'ground_base_s' },
  },
  {
    id: 'bldg_entrance_solo',
    category: 'architecture',
    label: 'Pavilhão / Loja Compacta c/ Porta',
    weight: 1.2,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'sidewalk_s', nz: 'sidewalk_s', py: 'slab_s', ny: 'ground_base_s' },
  },
  {
    id: 'bldg_room_window',
    category: 'architecture',
    label: 'Sala Térrea c/ Janela CSG',
    weight: 2.0,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'room_int_s', nz: 'sidewalk_s', py: 'slab_s', ny: 'ground_base_s' },
  },
  {
    id: 'bldg_room_corner',
    category: 'architecture',
    label: 'Esquina de Edifício (2 Janelas CSG)',
    weight: 1.8,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'room_int_s', nx: 'sidewalk_s', pz: 'room_int_s', nz: 'sidewalk_s', py: 'slab_s', ny: 'ground_base_s' },
  },
  {
    id: 'bldg_room_center',
    category: 'architecture',
    label: 'Salão Central Aberto',
    weight: 1.3,
    yMin: 0, yMax: 0,
    rotations: [0],
    sockets: { px: 'room_int_s', nx: 'room_int_s', pz: 'room_int_s', nz: 'room_int_s', py: 'slab_s', ny: 'ground_base_s' },
  },
  {
    id: 'bldg_stair_base',
    category: 'architecture',
    label: 'Caixa de Escada (Base Alinhada)',
    weight: 1.0,
    yMin: 0, yMax: 0,
    rotations: [0, 1, 2, 3],
    // Vertical rotational socket 'stair_v0' FORCES upper cell to place matching 'upper_stair_landing' rotated identically!
    sockets: { px: 'sidewalk_s', nx: 'sidewalk_s', pz: 'room_int_s', nz: 'sidewalk_s', py: 'stair_v0', ny: 'ground_base_s' },
  },

  // ---- UPPER FLOORS (y >= 1) — STRICTLY SUPPORTED BY 'slab_s' OR 'stair_vR'! ----
  {
    id: 'upper_room_window',
    category: 'upper',
    label: 'Piso Superior c/ Janelas',
    weight: 1.8,
    yMin: 1, yMax: 4,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'ext_air_s', nx: 'ext_air_s', pz: 'room_int_s', nz: 'ext_air_s', py: 'slab_s', ny: 'slab_s' },
  },
  {
    id: 'upper_room_solo',
    category: 'upper',
    label: 'Torre / Piso Superior Completo',
    weight: 1.5,
    yMin: 1, yMax: 4,
    rotations: [0],
    sockets: { px: 'ext_air_s', nx: 'ext_air_s', pz: 'ext_air_s', nz: 'ext_air_s', py: 'slab_s', ny: 'slab_s' },
  },
  {
    id: 'upper_stair_landing',
    category: 'upper',
    label: 'Patamar de Escada (Alinhado vR)',
    weight: 1.6,
    yMin: 1, yMax: 3,
    rotations: [0, 1, 2, 3],
    sockets: { px: 'ext_air_s', nx: 'ext_air_s', pz: 'room_int_s', nz: 'ext_air_s', py: 'slab_s', ny: 'stair_v0' },
  },
  {
    id: 'roof_terrace',
    category: 'roof',
    label: 'Cobertura / Terraço',
    weight: 2.8,
    yMin: 1, yMax: 5,
    rotations: [0],
    sockets: { px: 'ext_air_s', nx: 'ext_air_s', pz: 'ext_air_s', nz: 'ext_air_s', py: 'open_sky_s', ny: 'slab_s' },
  },
];

/** Expand module definitions into all rotated prototypes & precompute 6-direction neighbor tables! */
export function buildCoherentPrototypeTable(modules = COHERENT_WFC_MODULES) {
  const protos = [];
  for (const mod of modules) {
    const rots = mod.rotations || [0];
    for (const rot of rots) {
      protos.push({
        protoIdx: protos.length,
        id: mod.id,
        baseId: mod.id,
        key: `${mod.id}_r${rot}`,
        category: mod.category,
        label: mod.label,
        rot,
        weight: mod.weight ?? 1.0,
        yMin: mod.yMin ?? 0,
        yMax: mod.yMax ?? 10,
        sockets: rotateSocketsY(mod.sockets, rot),
        validNeighbors: { px: [], nx: [], pz: [], nz: [], py: [], ny: [] },
      });
    }
  }

  // Precompute Marian42 6-direction valid neighbor lists!
  for (const a of protos) {
    for (const dir of DIRS_6) {
      const isVert = dir.name === 'py' || dir.name === 'ny';
      const sA = a.sockets[dir.name];
      for (const b of protos) {
        const sB = b.sockets[dir.opp];
        if (socketsCompatible(sA, sB, isVert)) {
          a.validNeighbors[dir.name].push(b.protoIdx);
        }
      }
    }
  }

  // Attach convenient alias while staying an Array for direct iteration
  protos.prototypes = protos;
  return protos;
}

/** Normalize pins from either an Array `[{x,y,z,...}]` or a Map `{'x,y,z': 'moduleId'|spec}`. */
function normalizePins(pins) {
  if (pins == null) return [];
  if (Array.isArray(pins)) return pins;
  if (typeof pins !== 'object') return [{ invalidPin: pins }];
  const arr = [];
  for (const [k, v] of Object.entries(pins)) {
    const parts = k.split(',').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isInteger(n)) || !(typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v)))) {
      arr.push({ invalidPin: { key: k, value: v } });
      continue;
    }
    const [x, y, z] = parts;
    if (typeof v === 'string') arr.push({ x, y, z, moduleId: v });
    else arr.push({ ...v, x, y, z });
  }
  return arr;
}

/**
 * True 3D Wave Function Collapse Solver with:
 *   • Minimum Shannon Entropy selection
 *   • AC-3 Stack Propagation in all 6 directions
 *   • Snapshot Backtracking on local contradiction
 *   • Optional pinned cell seeds (`pins: [{x, y, z, moduleId, rot}]`) for interactive editing!
 */
export function solveCoherentWfc3D(opts = {}) {
  const width  = Math.max(3, Math.min(10, Number(opts.width) || 5));
  const height = Math.max(2, Math.min(4, Number(opts.height) || 3));
  const depth  = Math.max(3, Math.min(10, Number(opts.depth) || 5));
  const seed   = Number(opts.seed) || 2026;
  const protos = buildCoherentPrototypeTable(opts.modules || COHERENT_WFC_MODULES);
  const P = protos.length;
  const totalCells = width * height * depth;
  const cellIndex = (x, y, z) => (y * depth + z) * width + x;

  // Build neighbor bitsets/sets for ultra-fast AC-3 intersection
  const neighborSets = protos.map((p) => {
    const map = {};
    for (const d of DIRS_6) map[d.name] = new Set(p.validNeighbors[d.name]);
    return map;
  });

  function initDomains(pins = []) {
    const domains = new Array(totalCells);
    for (let y = 0; y < height; y++) {
      for (let z = 0; z < depth; z++) {
        for (let x = 0; x < width; x++) {
          const allowed = [];
          for (let p = 0; p < P; p++) {
            const pr = protos[p];
            if (y < pr.yMin || y > pr.yMax) continue;
            // Enforce clean outer boundaries: no road or open room spilling out into void!
            const onBorderX0 = x === 0, onBorderX1 = x === width - 1;
            const onBorderZ0 = z === 0, onBorderZ1 = z === depth - 1;
            if (onBorderX0 && pr.sockets.nx === 'room_int_s') continue;
            if (onBorderX1 && pr.sockets.px === 'room_int_s') continue;
            if (onBorderZ0 && pr.sockets.nz === 'room_int_s') continue;
            if (onBorderZ1 && pr.sockets.pz === 'room_int_s') continue;
            // Top layer must cap cleanly with open sky (no uncapped walls/stairs sticking into air!)
            if (y === height - 1 && pr.sockets.py !== 'open_sky_s') continue;
            // Ground layer must sit on ground_base_s
            if (y === 0 && pr.sockets.ny !== 'ground_base_s') continue;
            allowed.push(p);
          }
          domains[cellIndex(x, y, z)] = allowed;
        }
      }
    }

    // Apply pinned constraints (e.g., guaranteed main street + building entrance or user brush pins!)
    const stack = [];
    for (const pin of pins) {
      if (!pin || typeof pin !== 'object' || pin.invalidPin !== undefined || !Number.isInteger(pin.x) || !Number.isInteger(pin.y) || !Number.isInteger(pin.z)) return { error: { code: 'PIN_INVALID', pin } };
      if (pin.x < 0 || pin.x >= width || pin.y < 0 || pin.y >= height || pin.z < 0 || pin.z >= depth) return { error: { code: 'PIN_OUT_OF_BOUNDS', pin } };
      const idx = cellIndex(pin.x, pin.y, pin.z);
      const matches = domains[idx].filter((pi) => {
        const pr = protos[pi];
        if (pin.moduleId && pr.id !== pin.moduleId) return false;
        if (pin.category && pr.category !== pin.category) return false;
        if (pin.rot !== undefined && pr.rot !== pin.rot) return false;
        if (pin.requiredSockets) {
          for (const [dName, reqSock] of Object.entries(pin.requiredSockets)) {
            if (pr.sockets[dName] !== reqSock) return false;
          }
        }
        return true;
      });
      if (!matches.length) return { error: { code: 'PIN_NO_MATCH', pin } };
      domains[idx] = matches;
      stack.push(idx);
    }
    return { domains, stack };
  }

  function propagate(domains, stack) {
    while (stack.length > 0) {
      const idx = stack.pop();
      const domA = domains[idx];
      if (domA.length === 0) return false;

      const x = idx % width;
      const tmp = (idx - x) / width;
      const z = tmp % depth;
      const y = (tmp - z) / depth;

      for (const dir of DIRS_6) {
        const nx = x + dir.dx, ny = y + dir.dy, nz = z + dir.dz;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || nz < 0 || nz >= depth) continue;
        const nIdx = cellIndex(nx, ny, nz);
        const domB = domains[nIdx];
        if (domB.length === 0) return false;

        // Union of valid neighbors of all remaining states in cell A along `dir`
        const filtered = [];
        for (let bi = 0; bi < domB.length; bi++) {
          const bProto = domB[bi];
          let ok = false;
          for (let ai = 0; ai < domA.length; ai++) {
            if (neighborSets[domA[ai]][dir.name].has(bProto)) { ok = true; break; }
          }
          if (ok) filtered.push(bProto);
        }

        if (filtered.length < domB.length) {
          domains[nIdx] = filtered;
          if (filtered.length === 0) return false;
          stack.push(nIdx);
        }
      }
    }
    return true;
  }

  // Default smart urban seed pins if caller didn't supply custom pins:
  // Ensures every generated block has a REAL connected main road + at least one building facing it!
  const defaultPins = [];
  if (!opts.pins) {
    const roadZ = Math.floor(depth / 2);
    defaultPins.push({ x: 1, y: 0, z: roadZ, category: 'road' });
    defaultPins.push({ x: Math.min(width - 2, 2), y: 0, z: roadZ, category: 'road' });
    if (roadZ > 0) {
      defaultPins.push({ x: 1, y: 0, z: roadZ - 1, moduleId: 'bldg_entrance', rot: 0 });
    }
  }
  const activePins = opts.pins !== undefined ? normalizePins(opts.pins) : defaultPins;

  // Solve with up to 16 attempts + backtracking snapshots!
  let totalBacktracks = 0;
  for (let attempt = 1; attempt <= 16; attempt++) {
    const rng = new SeededRng(seed + attempt * 7919);
    const { domains, stack, error } = initDomains(activePins);
    if (error) {
      // Default seeds are optional; explicit user pins are never discarded.
      if (opts.pins === undefined) return solveCoherentWfc3D({ ...opts, pins: [] });
      return { ok:false, success:false, error, reason:error.code, attempts:0, backtracks:0, dims:{width,height,depth}, protos, grid:[], cellIndex, idx:cellIndex, pins:activePins };
    }
    // Initial global arc-consistency pass
    for (let i = 0; i < totalCells; i++) stack.push(i);
    if (!propagate(domains, stack)) continue;

    const checkpoints = []; // Snapshot stack for true backtracking!
    let solved = false;
    let guard = 0;

    while (guard++ < totalCells * 8) {
      // Pick uncollapsed cell with lowest Shannon Entropy
      let bestIdx = -1;
      let bestEnt = Infinity;
      for (let i = 0; i < totalCells; i++) {
        const d = domains[i];
        if (d.length <= 1) continue;
        let sumW = 0, sumWLogW = 0;
        for (let k = 0; k < d.length; k++) {
          const w = Math.max(0.01, protos[d[k]].weight);
          sumW += w;
          sumWLogW += w * Math.log(w);
        }
        const ent = Math.log(sumW) - sumWLogW / sumW + rng.next() * 1e-4;
        if (ent < bestEnt) { bestEnt = ent; bestIdx = i; }
      }

      if (bestIdx === -1) { solved = true; break; }

      // Weighted random pick from cell's superposition
      const dom = domains[bestIdx];
      let totalW = 0;
      for (const p of dom) totalW += Math.max(0.01, protos[p].weight);
      let r = rng.next() * totalW;
      let chosen = dom[dom.length - 1];
      for (const p of dom) {
        r -= Math.max(0.01, protos[p].weight);
        if (r <= 0) { chosen = p; break; }
      }

      // Save backtrack checkpoint with `chosen` excluded
      const remaining = dom.filter((p) => p !== chosen);
      if (remaining.length > 0 && checkpoints.length < 24) {
        checkpoints.push({
          domains: domains.map((arr) => arr.slice()),
          cellIdx: bestIdx,
          remaining,
        });
      }

      domains[bestIdx] = [chosen];
      if (!propagate(domains, [bestIdx])) {
        // Backtrack to last valid decision!
        totalBacktracks++;
        if (checkpoints.length > 0) {
          const cp = checkpoints.pop();
          for (let i = 0; i < totalCells; i++) domains[i] = cp.domains[i];
          domains[cp.cellIdx] = cp.remaining;
          if (!propagate(domains, [cp.cellIdx])) break;
        } else {
          break;
        }
      }
    }

    if (solved) {
      const grid = new Array(totalCells);
      for (let i = 0; i < totalCells; i++) grid[i] = protos[domains[i][0]];
      return {
        ok: true,
        success: true,
        attempts: attempt,
        backtracks: totalBacktracks,
        dims: { width, height, depth },
        protos,
        grid,
        cellIndex,
        idx: cellIndex,
        pins: activePins,
      };
    }
  }

  // Fallback without default pins if custom grid was over-constrained
  if (opts.pins === undefined) {
    return solveCoherentWfc3D({ ...opts, pins: [] });
  }
  return {
    ok: false,
    success: false,
    attempts: 16,
    backtracks: totalBacktracks,
    dims: { width, height, depth },
    protos,
    grid: [],
    cellIndex,
    idx: cellIndex,
    pins: activePins,
  };
}

/**
 * Interactive Auto-Connect Placement (Townscaper / Wawa School of Magic Build Mode!):
 * Given an existing pin list/map & a user intent ('road' | 'entrance' | 'room' | 'stair' | 'plaza' | 'erase'),
 * updates the pin and AUTOMATICALLY re-propagates neighboring roads, corners, doors & upper stairs!
 */
export function placeAndAutoConnect(currentPins, dims, x, y, z, intent = 'road', seed = 2026) {
  const basePins = normalizePins(currentPins).map((p) => {
    const { requiredSockets, ...rest } = p;
    return rest;
  });
  const nextPins = basePins.filter((p) => !(p.x === x && p.y === y && p.z === z));
  if (intent === 'road') {
    nextPins.push({ x, y: 0, z, category: 'road' });
  } else if (intent === 'entrance') {
    nextPins.push({ x, y: 0, z, moduleId: 'bldg_entrance' });
  } else if (intent === 'room') {
    nextPins.push({ x, y, z, moduleId: y === 0 ? 'bldg_room_window' : 'upper_room_window' });
  } else if (intent === 'stair') {
    nextPins.push({ x, y: 0, z, moduleId: 'bldg_stair_base' });
  } else if (intent === 'plaza') {
    nextPins.push({ x, y: 0, z, moduleId: 'grass_plaza' });
  }

  // Smart Auto-Connect: any two adjacent user-painted road pins MUST connect via 'road_s'
  // so painting an L, T, or X automatically morphs roads into turns, T-junctions & crossroads!
  const roadSet = new Set(
    nextPins.filter((p) => p.category === 'road' || (p.moduleId && p.moduleId.startsWith('road_')))
      .map((p) => `${p.x},${p.y},${p.z}`)
  );
  for (const p of nextPins) {
    if (p.category === 'road' || (p.moduleId && p.moduleId.startsWith('road_'))) {
      const req = {};
      for (const dir of DIRS_6.slice(0, 4)) {
        if (roadSet.has(`${p.x + dir.dx},${p.y},${p.z + dir.dz}`)) {
          req[dir.name] = 'road_s';
        }
      }
      if (Object.keys(req).length > 0) p.requiredSockets = req;
    }
  }

  const res = solveCoherentWfc3D({ ...dims, pins: nextPins, seed });
  return { pins: nextPins, solved: res };
}

/**
 * Rotate a local box `(lx, ly, lz, sx, sy, sz)` around the cell center `(0, 0, 0)` by `rot * 90deg` (+Y).
 * Matches `rotateSocketsY` EXACTLY:
 *   rot=1 (+90deg): (x, z) -> (z, -x), (sx, sz) -> (sz, sx)
 */
function transformLocalBox(lx, ly, lz, sx, sy, sz, rot) {
  const r = ((rot % 4) + 4) % 4;
  let rx = lx, rz = lz, rsx = sx, rsz = sz;
  for (let i = 0; i < r; i++) {
    const ox = rx, oz = rz, osx = rsx, osz = rsz;
    rx = oz;
    rz = -ox;
    rsx = osz;
    rsz = osx;
  }
  return { lx: rx, ly, lz: rz, sx: rsx, sy, sz: rsz };
}

/**
 * Build ZERO-OVERLAP 3D Geometry for ONE collapsed WFC module cell!
 * Every sub-solid stays strictly inside `[cx - cellSize/2, cx + cellSize/2]` with a 2mm
 * structural clearance on outer wall edges so adjacent modules kiss cleanly with 0.000m³ overlap!
 */
export function emitModuleGeometry(proto, cx, cy, cz, opts = {}) {
  const C = opts.cellSize || 4.0;
  const H = opts.floorH || 3.2;
  const wallT = 0.22;
  const slabT = 0.16;
  const eps = 0.004; // 4mm seam clearance guarantees 0.000m³ solid overlap between neighboring cells!
  const half = C * 0.5;
  const innerSpan = C - 2 * wallT - 2 * eps;
  const groupId = opts.groupId || 'WFC_Coherent';
  const style = opts.style || {
    wallMat: 'pbr_plaster', wallCol: [0.90, 0.87, 0.80],
    floorMat: 'pbr_wood_oak', floorCol: [0.68, 0.56, 0.42],
    roofMat: 'pbr_concrete', roofCol: [0.46, 0.48, 0.52],
    roadMat: 'pbr_asphalt', roadCol: [0.22, 0.23, 0.26],
    sidewalkMat: 'pbr_stone', sidewalkCol: [0.72, 0.71, 0.68],
  };

  let nextId = opts.startId || 60000;
  const ents = [];

  const emitLocal = (name, lx, ly, lz, sx, sy, sz, color, pbrMat, extra = {}) => {
    const t = transformLocalBox(lx, ly, lz, sx, sy, sz, proto.rot);
    ents.push({
      id: nextId++,
      name: `${groupId}_${proto.id}_${name}_${nextId}`,
      tag: extra.tag || 'wfc_module',
      kind: extra.kind ?? 0,
      pos: [Number((cx + t.lx).toFixed(4)), Number((cy + t.ly).toFixed(4)), Number((cz + t.lz).toFixed(4))],
      size: [Number(t.sx.toFixed(4)), Number(t.sy.toFixed(4)), Number(t.sz.toFixed(4))],
      rotation_y: extra.rotY || 0,
      color,
      pbrMat,
      solid: extra.solid ?? true,
      dynamic: Boolean(extra.dynamic),
      interactable: Boolean(extra.interactable),
      state_open: false,
      hingeOffset: extra.hingeOffset,
      alpha: extra.alpha ?? 1.0,
      isGlass: Boolean(extra.isGlass),
      emissive: extra.emissive || 0,
      cicsGroup: groupId,
      editorCreated: true,
    });
  };

  // Emit a wall along a local side (`'pz' | 'nz' | 'px' | 'nx'`) with optional CSG Door or Window!
  const emitSideWall = (side, opening = 'solid') => {
    const wallY = slabT + eps;
    const wallH = H - slabT - 2 * eps;
    const isZ = side === 'pz' || side === 'nz';
    const sign = (side === 'pz' || side === 'px') ? 1 : -1;
    const offset = sign * (half - wallT * 0.5 - eps);
    // Keep Z walls full inner span and X walls tucked strictly between Z walls -> ZERO corner overlap!
    const span = isZ ? (C - 2 * eps) : innerSpan;

    const wallBox = isZ
      ? { min: [-span * 0.5, wallY, offset - wallT * 0.5], max: [span * 0.5, wallY + wallH, offset + wallT * 0.5] }
      : { min: [offset - wallT * 0.5, wallY, -span * 0.5], max: [offset + wallT * 0.5, wallY + wallH, span * 0.5] };

    if (opening === 'solid') {
      emitLocal(
        `Wall_${side}`,
        (wallBox.min[0] + wallBox.max[0]) * 0.5,
        wallBox.min[1],
        (wallBox.min[2] + wallBox.max[2]) * 0.5,
        wallBox.max[0] - wallBox.min[0],
        wallBox.max[1] - wallBox.min[1],
        wallBox.max[2] - wallBox.min[2],
        style.wallCol,
        style.wallMat,
        { tag: 'wall' }
      );
      return;
    }

    const openW = opening === 'door' ? 1.12 : 1.35;
    const openH = opening === 'door' ? 2.15 : 1.15;
    const openY0 = opening === 'door' ? wallY : (wallY + 0.85);
    const hole = isZ
      ? { min: [-openW * 0.5, openY0, wallBox.min[2] - 0.05], max: [openW * 0.5, openY0 + openH, wallBox.max[2] + 0.05] }
      : { min: [wallBox.min[0] - 0.05, openY0, -openW * 0.5], max: [wallBox.max[0] + 0.05, openY0 + openH, openW * 0.5] };

    // Exact CSG subtraction (OpenGeometry kernel) -> zero overlapping sub-solids!
    const pieces = solidSubtractBoxes(wallBox, [hole]);
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      emitLocal(
        `Wall_${side}_CSG_${i}`,
        (p.min[0] + p.max[0]) * 0.5, p.min[1], (p.min[2] + p.max[2]) * 0.5,
        p.max[0] - p.min[0], p.max[1] - p.min[1], p.max[2] - p.min[2],
        style.wallCol, style.wallMat, { tag: 'wall' }
      );
    }

    if (opening === 'door') {
      const leafT = 0.07;
      const dSx = isZ ? (openW - 0.06) : leafT;
      const dSz = isZ ? leafT : (openW - 0.06);
      emitLocal(
        `Door_${side}`,
        isZ ? 0 : offset,
        openY0 + 0.01,
        isZ ? offset : 0,
        dSx, openH - 0.04, dSz,
        [0.44, 0.28, 0.16], 'pbr_doorwood',
        { tag: 'door', kind: 2, dynamic: true, interactable: true, hingeOffset: isZ ? [-dSx * 0.5, 0] : [0, -dSz * 0.5] }
      );
    } else if (opening === 'window') {
      const gT = 0.04;
      emitLocal(
        `Glass_${side}`,
        isZ ? 0 : offset,
        openY0 + 0.02,
        isZ ? offset : 0,
        isZ ? (openW - 0.04) : gT, openH - 0.04, isZ ? gT : (openW - 0.04),
        [0.52, 0.78, 0.96], 'pbr_glass',
        { tag: 'window', solid: false, isGlass: true, alpha: 0.42 }
      );
    }
  };

  const id = proto.id;

  if (id === 'air_sky') {
    return { entities: ents, nextId };
  }

  // ---- GRASS / PLAZA ----
  if (id === 'grass_plaza') {
    emitLocal('PlazaPad', 0, 0, 0, C - 2 * eps, slabT, C - 2 * eps, [0.34, 0.56, 0.28], 'pbr_grass', { tag: 'ground' });
    // Decorative low stone bench centered neatly (zero edge contact!)
    emitLocal('PlazaBorder', 0, slabT + eps, 0, 1.4, 0.12, 1.4, style.sidewalkCol, style.sidewalkMat, { tag: 'plaza_accent', solid: false });
    return { entities: ents, nextId };
  }

  // ---- CONNECTED ROADS (exact edge-to-edge asphalt + side kerbs!) ----
  if (id.startsWith('road_')) {
    const roadW = C * 0.56; // 2.24m wide roadway centered in 4m tile -> 0.88m sidewalk on each side!
    const swW = (C - roadW) * 0.5 - eps;
    const roadH = slabT;
    const swH = slabT + 0.06;

    // Base road center square
    emitLocal('RoadCore', 0, 0, 0, roadW - eps, roadH, roadW - eps, style.roadCol, style.roadMat, { tag: 'road' });

    // For each of the 4 local sides, emit EITHER a connecting road arm OR a raised pedestrian sidewalk!
    const localSides = [
      { key: 'pz', sock: COHERENT_WFC_MODULES.find((m) => m.id === id).sockets.pz, lx: 0, lz: (roadW + swW) * 0.5, sx: roadW - eps, sz: swW - eps },
      { key: 'nz', sock: COHERENT_WFC_MODULES.find((m) => m.id === id).sockets.nz, lx: 0, lz: -(roadW + swW) * 0.5, sx: roadW - eps, sz: swW - eps },
      { key: 'px', sock: COHERENT_WFC_MODULES.find((m) => m.id === id).sockets.px, lx: (roadW + swW) * 0.5, lz: 0, sx: swW - eps, sz: roadW - eps },
      { key: 'nx', sock: COHERENT_WFC_MODULES.find((m) => m.id === id).sockets.nx, lx: -(roadW + swW) * 0.5, lz: 0, sx: swW - eps, sz: roadW - eps },
    ];
    for (const s of localSides) {
      if (s.sock === 'road_s') {
        emitLocal(`RoadArm_${s.key}`, s.lx, 0, s.lz, s.sx, roadH, s.sz, style.roadCol, style.roadMat, { tag: 'road' });
        // Crisp center yellow lane dash!
        const isZ = s.key === 'pz' || s.key === 'nz';
        emitLocal(`Lane_${s.key}`, s.lx, roadH + 0.004, s.lz, isZ ? 0.10 : (s.sx * 0.65), 0.014, isZ ? (s.sz * 0.65) : 0.10, [0.95, 0.80, 0.20], 'pbr_plaster', { tag: 'road_mark', solid: false });
      } else {
        emitLocal(`Sidewalk_${s.key}`, s.lx, 0, s.lz, s.sx, swH, s.sz, style.sidewalkCol, style.sidewalkMat, { tag: 'sidewalk' });
      }
    }
    // 4 Corner Sidewalk Quadrants (strictly non-overlapping with arms!)
    const cornerOff = (roadW + swW) * 0.5;
    for (const [sx, sz, tag] of [[1,1,'NE'], [-1,1,'NW'], [1,-1,'SE'], [-1,-1,'SW']]) {
      emitLocal(`CornerSW_${tag}`, sx * cornerOff, 0, sz * cornerOff, swW - eps, swH, swW - eps, style.sidewalkCol, style.sidewalkMat, { tag: 'sidewalk' });
    }
    return { entities: ents, nextId };
  }

  // ---- ROOF CAP ----
  if (id === 'roof_terrace') {
    emitLocal('RoofSlab', 0, 0, 0, C - 2 * eps, slabT, C - 2 * eps, style.roofCol, style.roofMat, { tag: 'roof' });
    // Low architectural parapet trim on all 4 edges (tucked cleanly -> 0 overlap!)
    const pH = 0.34, pT = 0.16;
    emitLocal('Parapet_PZ', 0, slabT + eps, half - pT * 0.5 - eps, C - 2 * eps, pH, pT, style.wallCol, style.wallMat, { tag: 'roof_trim' });
    emitLocal('Parapet_NZ', 0, slabT + eps, -(half - pT * 0.5 - eps), C - 2 * eps, pH, pT, style.wallCol, style.wallMat, { tag: 'roof_trim' });
    emitLocal('Parapet_PX', half - pT * 0.5 - eps, slabT + eps, 0, pT, pH, C - 2 * pT - 4 * eps, style.wallCol, style.wallMat, { tag: 'roof_trim' });
    emitLocal('Parapet_NX', -(half - pT * 0.5 - eps), slabT + eps, 0, pT, pH, C - 2 * pT - 4 * eps, style.wallCol, style.wallMat, { tag: 'roof_trim' });
    return { entities: ents, nextId };
  }

  // ---- ARCHITECTURAL ROOMS, ENTRANCES & ALIGNED STAIRS ----
  // Floor slab (always sits cleanly inside cell footprint!)
  emitLocal('Floor', 0, 0, 0, C - 2 * eps, slabT, C - 2 * eps, style.floorCol, style.floorMat, { tag: 'floor' });

  if (id === 'bldg_entrance') {
    emitSideWall('pz', 'door');     // Hinged Door ALWAYS faces sidewalk/road (+Z)!
    emitSideWall('px', 'window');
    emitSideWall('nx', 'window');
    // -Z is 'room_int_s' -> OPEN doorway/arch into connected interior room!
  } else if (id === 'bldg_entrance_solo') {
    emitSideWall('pz', 'door');
    emitSideWall('nz', 'window');
    emitSideWall('px', 'window');
    emitSideWall('nx', 'window');
  } else if (id === 'bldg_room_window' || id === 'upper_room_window') {
    emitSideWall('nz', 'window');
    emitSideWall('px', 'window');
    emitSideWall('nx', 'window');
    // +Z is 'room_int_s' -> OPEN to adjacent room!
  } else if (id === 'bldg_room_corner') {
    emitSideWall('nz', 'window');
    emitSideWall('nx', 'window');
    // +Z and +X are 'room_int_s' -> OPEN L-shaped room interior!
  } else if (id === 'bldg_room_center') {
    // 4-way open hall with sleek corner support columns (strictly inside footprint)
    const cOff = half - 0.18;
    for (const [cx0, cz0, nm] of [[1,1,'C1'], [-1,1,'C2'], [1,-1,'C3'], [-1,-1,'C4']]) {
      emitLocal(`Col_${nm}`, cx0 * cOff, slabT + eps, cz0 * cOff, 0.24, H - slabT - 2 * eps, 0.24, style.wallCol, style.wallMat, { tag: 'column' });
    }
  } else if (id === 'upper_room_solo') {
    emitSideWall('pz', 'window');
    emitSideWall('nz', 'window');
    emitSideWall('px', 'window');
    emitSideWall('nx', 'window');
  } else if (id === 'bldg_stair_base') {
    // Exterior walls on 3 sides, open entry on +Z ('room_int_s'), and walkable staircase ascending toward -Z!
    emitSideWall('nz', 'solid');
    emitSideWall('px', 'window');
    emitSideWall('nx', 'solid');
    const steps = 8;
    const stepH = (H - slabT - 0.12) / steps;
    const stairW = 1.35;
    const startZ = 0.95;
    const stepD = 0.28;
    for (let s = 0; s < steps; s++) {
      emitLocal(
        `StairStep_${s}`,
        0,
        slabT + eps + s * stepH,
        startZ - s * stepD,
        stairW,
        stepH - 0.006,
        stepD - 0.008,
        style.floorCol,
        'pbr_wood_oak',
        { tag: 'stairs' }
      );
    }
  } else if (id === 'upper_stair_landing') {
    // Upper stair landing rotated identically to base stair! Open floor stairwell in center-back + landing at +Z!
    emitSideWall('nz', 'window');
    emitSideWall('px', 'window');
    emitSideWall('nx', 'solid');
    // Handrail along stairwell safety edge
    emitLocal('StairRail', 0.78, slabT + eps, -0.25, 0.08, 0.95, 1.9, [0.22, 0.24, 0.28], 'pbr_metal_dark', { tag: 'railing' });
  }

  return { entities: ents, nextId };
}

/**
 * STRICT MATHEMATICAL COEXISTENCE & CONNECTIVITY VERIFIER
 * =======================================================
 * Proves that NOTHING is "thrown randomly" or overlapping:
 *   1. ZERO solid-vs-solid 3D box overlaps (`overlapPairs === 0`)
 *   2. ZERO 6-direction WFC socket mismatches (`socketMismatches === 0`)
 *   3. ZERO ground-floor doors facing blocked walls (`disconnectedDoors === 0`)
 *   4. ZERO road segments ending inside a building or disconnected (`brokenRoadEnds === 0`)
 *   5. ZERO floating upper-floor architecture (`floatingCells === 0`)
 *   6. ZERO misaligned vertical staircases (`misalignedStairs === 0`)
 */
export function verifyCoexistenceAndConnectivity(solved, entities) {
  const { width, height, depth } = solved.dims;
  const at = (x, y, z) => solved.grid[solved.cellIndex(x, y, z)];

  let socketMismatches = 0;
  let disconnectedDoors = 0;
  let brokenRoadEnds = 0;
  let floatingCells = 0;
  let misalignedStairs = 0;

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const a = at(x, y, z);
        if (!a) continue;

        // 1. Check all 6 socket contracts with actual grid neighbors
        for (const dir of DIRS_6) {
          const nx = x + dir.dx, ny = y + dir.dy, nz = z + dir.dz;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || nz < 0 || nz >= depth) continue;
          const b = at(nx, ny, nz);
          const isVert = dir.name === 'py' || dir.name === 'ny';
          if (!socketsCompatible(a.sockets[dir.name], b.sockets[dir.opp], isVert)) {
            socketMismatches++;
          }
        }

        // 2. Every ground entrance door must face sidewalk/road/plaza (NEVER a solid wall or void!)
        if (a.id === 'bldg_entrance' || a.id === 'bldg_entrance_solo') {
          const frontDirs = ['pz', 'px', 'nz', 'nx']; // local +Z rotated by rot
          const fd = DIRS_6.find((d) => d.name === frontDirs[a.rot % 4]);
          const fx = x + fd.dx, fz = z + fd.dz;
          if (fx >= 0 && fx < width && fz >= 0 && fz < depth) {
            const frontCell = at(fx, 0, fz);
            if (frontCell.sockets[fd.opp] !== 'sidewalk_s') disconnectedDoors++;
          }
        }

        // 3. Every road socket pointing inside the grid must meet another road!
        if (a.category === 'road') {
          for (const dir of DIRS_6.slice(0, 4)) {
            if (a.sockets[dir.name] !== 'road_s') continue;
            const nx = x + dir.dx, nz = z + dir.dz;
            if (nx >= 0 && nx < width && nz >= 0 && nz < depth) {
              const nb = at(nx, 0, nz);
              if (nb.category !== 'road' || nb.sockets[dir.opp] !== 'road_s') brokenRoadEnds++;
            }
          }
        }

        // 4. Vertical support check (no floating architecture!)
        if (y > 0 && a.category !== 'air') {
          const below = at(x, y - 1, z);
          if (!below || below.category === 'air' || below.category === 'road' || below.category === 'terrain') {
            floatingCells++;
          }
        }

        // 5. Staircase vertical rotation alignment check!
        if (a.id === 'bldg_stair_base') {
          const above = y + 1 < height ? at(x, y + 1, z) : null;
          if (!above || above.id !== 'upper_stair_landing' || above.rot !== a.rot) {
            misalignedStairs++;
          }
        }
      }
    }
  }

  // 6. Exact 3D AABB Solid-vs-Solid Overlap Check across ALL emitted entities!
  const solids = entities.filter((e) => e.solid && e.kind === 0);
  let overlapPairs = 0;
  let maxOverlapVol = 0;
  for (let i = 0; i < solids.length; i++) {
    const a = solids[i];
    const ax0 = a.pos[0] - a.size[0] * 0.5, ax1 = a.pos[0] + a.size[0] * 0.5;
    const ay0 = a.pos[1],                   ay1 = a.pos[1] + a.size[1];
    const az0 = a.pos[2] - a.size[2] * 0.5, az1 = a.pos[2] + a.size[2] * 0.5;
    for (let j = i + 1; j < solids.length; j++) {
      const b = solids[j];
      const ox = Math.min(ax1, b.pos[0] + b.size[0] * 0.5) - Math.max(ax0, b.pos[0] - b.size[0] * 0.5);
      if (ox <= 0.002) continue;
      const oy = Math.min(ay1, b.pos[1] + b.size[1]) - Math.max(ay0, b.pos[1]);
      if (oy <= 0.002) continue;
      const oz = Math.min(az1, b.pos[2] + b.size[2] * 0.5) - Math.max(az0, b.pos[2] - b.size[2] * 0.5);
      if (oz <= 0.002) continue;
      const vol = ox * oy * oz;
      if (vol > 0.0005) {
        overlapPairs++;
        if (vol > maxOverlapVol) maxOverlapVol = vol;
      }
    }
  }

  const passed =
    socketMismatches === 0 &&
    disconnectedDoors === 0 &&
    brokenRoadEnds === 0 &&
    floatingCells === 0 &&
    misalignedStairs === 0 &&
    overlapPairs === 0;

  return {
    passed,
    overlapPairs,
    maxOverlapVol: Number(maxOverlapVol.toFixed(6)),
    socketMismatches,
    disconnectedDoors,
    brokenRoadEnds,
    floatingCells,
    misalignedStairs,
  };
}

/**
 * Full High-Level Coherent WFC City Block Generator!
 * Solves roads + sidewalks + buildings + doors + windows + stairs + roofs on ONE grid,
 * emits zero-overlap CSG geometry, runs Coexistence Proof + Global SICS 8/8!
 */
export function generateCoherentWfcCityBlock(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const cellSize = opts.cellSize || 4.0;
  const floorH = opts.floorH || 3.2;
  const groupId = opts.groupId || `WFC_City_${Date.now().toString(36).slice(-4)}`;
  const solved = opts.solved || solveCoherentWfc3D(opts);
  if (!solved.ok) return { ok: false, groupId, solved, entities: [], nextId: opts.startId || 60000 };

  const { width, height, depth } = solved.dims;
  const entities = [];
  let nextId = opts.startId || 60000;
  let roadCells = 0, buildingCells = 0, doorCount = 0, stairCount = 0;

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const proto = solved.grid[solved.cellIndex(x, y, z)];
        if (!proto || proto.id === 'air_sky') continue;
        if (proto.category === 'road') roadCells++;
        if (proto.category === 'architecture' || proto.category === 'upper') buildingCells++;
        if (proto.id === 'bldg_stair_base') stairCount++;

        const cx = origin[0] + (x - (width - 1) * 0.5) * cellSize;
        const cy = origin[1] + y * floorH;
        const cz = origin[2] + (z - (depth - 1) * 0.5) * cellSize;
        const out = emitModuleGeometry(proto, cx, cy, cz, { cellSize, floorH, groupId, startId: nextId, style: opts.style });
        nextId = out.nextId;
        for (const e of out.entities) {
          if (e.kind === 2) doorCount++;
          entities.push(e);
        }
      }
    }
  }

  const coexistence = verifyCoexistenceAndConnectivity(solved, entities);
  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });

  return {
    ok: true,
    groupId,
    solved,
    cellSize,
    floorH,
    roadCells,
    buildingCells,
    doorCount,
    stairCount,
    stats: {
      roads: roadCells,
      entrances: doorCount,
      rooms: buildingCells,
      stairs: stairCount,
    },
    entities,
    coexistence,
    report,
    nextId,
  };
}

/**
 * WFC MODULE MUSEUM ("Zoo" — inspired by Wawa School of Magic!)
 * Lays out every single WFC module side-by-side in a neat inspection grid WITH color-coded
 * 6-direction socket markers so artists & developers can verify every connection visually!
 */
export function generateWfcModuleMuseum(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const spacing = opts.spacing || 6.5;
  const cellSize = opts.cellSize || 4.0;
  const floorH = opts.floorH || 3.2;
  const groupId = opts.groupId || `WFC_Museum_${Date.now().toString(36).slice(-4)}`;
  const modules = COHERENT_WFC_MODULES.filter((m) => m.id !== 'air_sky');
  const cols = 4;
  const entities = [];
  let nextId = opts.startId || 65000;

  const socketColor = (sock) => {
    if (sock === 'road_s') return [0.15, 0.55, 1.0];       // Blue = Road
    if (sock === 'sidewalk_s') return [0.22, 0.85, 0.42];  // Green = Sidewalk/Street
    if (sock === 'room_int_s') return [0.98, 0.65, 0.14];  // Amber = Interior Room
    if (sock.startsWith('stair_')) return [0.78, 0.25, 1.0]; // Purple = Aligned Stair Shaft
    if (sock === 'slab_s') return [0.92, 0.92, 0.96];      // White = Structural Slab
    return [0.45, 0.52, 0.60];
  };

  modules.forEach((mod, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = origin[0] + (col - (cols - 1) * 0.5) * spacing;
    const cy = origin[1];
    const cz = origin[2] + row * spacing;
    const proto = { ...mod, rot: 0, sockets: { ...mod.sockets } };
    const out = emitModuleGeometry(proto, cx, cy, cz, { cellSize, floorH, groupId, startId: nextId });
    nextId = out.nextId;
    for (const e of out.entities) entities.push(e);

    // Visual Socket Badges floating just outside each of the 4 horizontal faces (non-solid markers!)
    const badgeOff = cellSize * 0.5 + 0.35;
    for (const dir of DIRS_6.slice(0, 4)) {
      const sk = mod.sockets[dir.name];
      entities.push({
        id: nextId++,
        name: `${groupId}_Sock_${mod.id}_${dir.name}_${sk}`,
        tag: 'wfc_socket_marker',
        kind: 0,
        pos: [cx + dir.dx * badgeOff, cy + 0.55, cz + dir.dz * badgeOff],
        size: [0.34, 0.34, 0.34],
        color: socketColor(sk),
        pbrMat: 'pbr_plaster',
        solid: false,
        emissive: 1.5,
        cicsGroup: groupId,
        editorCreated: true,
      });
    }
  });

  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });
  return {
    ok: true,
    groupId,
    moduleCount: modules.length,
    entities,
    report,
    nextId,
  };
}
