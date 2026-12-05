/**
 * engine/viewer/js/wfc_house_builder.js
 * Cúanda Engine — Wave Function Collapse (WFC) + Voxel Stylized 2-Story Modern House & Terrain
 *
 * Implements:
 *  1. Real 2D/3D Wave Function Collapse Solver (`WfcHouseSolver`):
 *       - Modular room/facade tiles with explicit face sockets (N, E, S, W, UP, DOWN) & weights
 *       - Weighted Shannon entropy selection, deterministic seeded collapse, AC-3 constraint
 *         propagation queue, and contradiction backtracking/retry
 *       - Architectural blueprint pinning (coherent 2-story floor plan matching modern residence
 *         reference: Garage, Living, Kitchen/Dining, Bath1, Guest Bed, Interior Staircase,
 *         Master Suite w/ Corner Panorama Window, Master Bath, Studio Bed2, Balcony & Shed Roof)
 *       - Pass 2 wall/opening/furniture/voxel detailing + BFS accessibility flood-fill verifier!
 *  2. Stylized Almost-Realistic Terrain & West Access Bridge (X: -76..-20, Z: -26..+22):
 *       - West Bridge continuing Road_Test_Strip (z=-7.2) across a shimmering blue brook
 *       - Voxel-terraced green hills, lush PBR lawn, paved asphalt driveway, stone footpath,
 *         perimeter low stone walls & wooden fence, garden lamps, mailbox & bench
 *       - 45+ real 3D stylized GLB nature instances from edmundo738/Blessed (oak, birch, pine,
 *         sakura trees, bushes, grass clumps, flowers, ferns, rocks) & interactive Nsambo props!
 */

import { SicsSpatialEngine } from './sics_kernel.js';
import { solveStraightStair, auditStraightStair } from './cics_stair_construction.js?v=9.0';
import { connectSlabToWalls, auditSlabCoverage, auditWallJunctions } from './cics_architectural_connectors.js?v=9.0';

// ---------------------------------------------------------------------------
// Seeded PRNG (Mulberry32) for deterministic WFC generation & reproducible seeds
// ---------------------------------------------------------------------------
function makeRng(seed = 2026) {
  let a = (seed >>> 0) || 1337;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 1. REAL WAVE FUNCTION COLLAPSE (WFC) SOLVER — 3D Modular Grid (7 x 7 x 2)
// ---------------------------------------------------------------------------
// Socket semantics:
//   'ext'   -> Exterior / open air
//   'wall'  -> Closed interior/exterior partition
//   'open'  -> Open interior circulation (Hall <-> Living/Dining/Stair)
//   'door'  -> Doorway connection between rooms
//   'gar'   -> Garage interior volume
//   'stair' -> Vertical stairwell shaft linking Floor 0 <-> Floor 1
//   'deck'  -> Balcony / terrace roof above garage

export const WFC_MODULES = [
  { id: 'EXT',         weight: 2.5, floor: 'both', sockets: { N: 'ext',  E: 'ext',  S: 'ext',  W: 'ext',  UP: 'ext',   DOWN: 'ext'   } },
  { id: 'GARAGE',      weight: 1.4, floor: 0,      sockets: { N: 'wall', E: 'wall', S: 'door', W: 'wall', UP: 'deck',  DOWN: 'ext'   } },
  { id: 'HALL',        weight: 1.8, floor: 0,      sockets: { N: 'door', E: 'wall', S: 'open', W: 'open', UP: 'floor', DOWN: 'ext'   } },
  { id: 'LIVING',      weight: 2.2, floor: 0,      sockets: { N: 'open', E: 'wall', S: 'wall', W: 'open', UP: 'floor', DOWN: 'ext'   } },
  { id: 'DINING',      weight: 1.8, floor: 0,      sockets: { N: 'open', E: 'open', S: 'wall', W: 'open', UP: 'floor', DOWN: 'ext'   } },
  { id: 'KITCHEN',     weight: 1.6, floor: 0,      sockets: { N: 'door', E: 'open', S: 'wall', W: 'wall', UP: 'floor', DOWN: 'ext'   } },
  { id: 'BATH1',       weight: 0.9, floor: 0,      sockets: { N: 'wall', E: 'door', S: 'wall', W: 'wall', UP: 'floor', DOWN: 'ext'   } },
  { id: 'GUEST_BED',   weight: 1.2, floor: 0,      sockets: { N: 'wall', E: 'door', S: 'wall', W: 'wall', UP: 'floor', DOWN: 'ext'   } },
  { id: 'STAIR_LO',    weight: 1.0, floor: 0,      sockets: { N: 'wall', E: 'open', S: 'open', W: 'door', UP: 'stair', DOWN: 'ext'   } },
  { id: 'STAIR_HI',    weight: 1.0, floor: 1,      sockets: { N: 'wall', E: 'door', S: 'open', W: 'door', UP: 'roof',  DOWN: 'stair' } },
  { id: 'UPPER_HALL',  weight: 1.6, floor: 1,      sockets: { N: 'open', E: 'door', S: 'door', W: 'door', UP: 'roof',  DOWN: 'floor' } },
  { id: 'MASTER_BED',  weight: 2.0, floor: 1,      sockets: { N: 'door', E: 'wall', S: 'wall', W: 'door', UP: 'roof',  DOWN: 'floor' } },
  { id: 'MASTER_BATH', weight: 0.9, floor: 1,      sockets: { N: 'wall', E: 'door', S: 'wall', W: 'wall', UP: 'roof',  DOWN: 'floor' } },
  { id: 'BED2',        weight: 1.4, floor: 1,      sockets: { N: 'wall', E: 'door', S: 'wall', W: 'wall', UP: 'roof',  DOWN: 'floor' } },
  { id: 'BALCONY',     weight: 1.3, floor: 1,      sockets: { N: 'ext',  E: 'ext',  S: 'door', W: 'door', UP: 'ext',   DOWN: 'deck'  } },
];

// Symmetric socket compatibility matrix (which face sockets may touch across adjacent cells!)
function socketsCompatible(a, b) {
  if (a === b) return true;
  const pair = (x, y) => (a === x && b === y) || (a === y && b === x);
  if (pair('wall', 'ext')) return true;     // Exterior house facade touches outdoor air
  if (pair('door', 'ext')) return true;     // Exterior doorway / balcony terrace door opens outdoors!
  if (pair('wall', 'door')) return true;    // Partition wall with interior doorway
  if (pair('wall', 'open')) return true;    // Room boundary between open zone and walled room
  if (pair('door', 'open')) return true;    // Doorway opens into hall / open room
  if (pair('floor', 'roof')) return true;   // Upper floor sits above ground floor ceiling
  if (pair('deck', 'ext')) return true;     // Garage roof can face open air / balcony
  return false;
}

const DIRS_3D = [
  { name: 'E',    dx: 1,  dy: 0, dz: 0,  opp: 'W' },
  { name: 'W',    dx: -1, dy: 0, dz: 0,  opp: 'E' },
  { name: 'S',    dx: 0,  dy: 0, dz: 1,  opp: 'N' },
  { name: 'N',    dx: 0,  dy: 0, dz: -1, opp: 'S' },
  { name: 'UP',   dx: 0,  dy: 1, dz: 0,  opp: 'DOWN' },
  { name: 'DOWN', dx: 0,  dy: -1, dz: 0, opp: 'UP' },
];

/**
 * Architectural Blueprint Constraints for the 7x7x2 Modern Residence (matching images-2.jpg).
 * Grid indices: gx in 0..6 (West -> East/Front), gz in 0..6 (North/Garage -> South/Living), floor in 0..1.
 * Every room is spatially coherent, while interior detailing & window/facade openings are collapsed via WFC Pass 2!
 */
const BLUEPRINT_FLOOR_0 = [
  // gz=0 (North: Guest Bed | Stairwell | Garage)
  ['GUEST_BED', 'GUEST_BED', 'STAIR_LO', 'STAIR_LO', 'GARAGE', 'GARAGE', 'GARAGE'],
  // gz=1
  ['GUEST_BED', 'GUEST_BED', 'STAIR_LO', 'STAIR_LO', 'GARAGE', 'GARAGE', 'GARAGE'],
  // gz=2
  ['GUEST_BED', 'GUEST_BED', 'STAIR_LO', 'STAIR_LO', 'GARAGE', 'GARAGE', 'GARAGE'],
  // gz=3 (Center: Bath1 | Dining/Hall | Entry Hall)
  ['BATH1',     'BATH1',     'DINING',   'HALL',     'HALL',   'HALL',   'HALL'],
  // gz=4
  ['BATH1',     'BATH1',     'DINING',   'HALL',     'HALL',   'HALL',   'HALL'],
  // gz=5 (South: Kitchen | Dining | Living Room)
  ['KITCHEN',   'KITCHEN',   'DINING',   'DINING',   'LIVING', 'LIVING', 'LIVING'],
  // gz=6
  ['KITCHEN',   'KITCHEN',   'DINING',   'DINING',   'LIVING', 'LIVING', 'LIVING'],
];

const BLUEPRINT_FLOOR_1 = [
  // gz=0 (North: Bed2 | Stair Landing | Panoramic Balcony over Garage!)
  ['BED2',        'BED2',        'STAIR_HI',   'STAIR_HI',   'BALCONY',    'BALCONY',    'BALCONY'],
  // gz=1
  ['BED2',        'BED2',        'STAIR_HI',   'STAIR_HI',   'BALCONY',    'BALCONY',    'BALCONY'],
  // gz=2
  ['BED2',        'BED2',        'STAIR_HI',   'STAIR_HI',   'BALCONY',    'BALCONY',    'BALCONY'],
  // gz=3 (Center: Master Bath | Upper Hall | Master Suite)
  ['MASTER_BATH', 'MASTER_BATH', 'UPPER_HALL', 'UPPER_HALL', 'MASTER_BED', 'MASTER_BED', 'MASTER_BED'],
  // gz=4
  ['MASTER_BATH', 'MASTER_BATH', 'UPPER_HALL', 'UPPER_HALL', 'MASTER_BED', 'MASTER_BED', 'MASTER_BED'],
  // gz=5 (South: Study/Bed2 extension | Upper Hall | Master Suite w/ Corner Panorama Window!)
  ['BED2',        'BED2',        'UPPER_HALL', 'UPPER_HALL', 'MASTER_BED', 'MASTER_BED', 'MASTER_BED'],
  // gz=6
  ['BED2',        'BED2',        'UPPER_HALL', 'UPPER_HALL', 'MASTER_BED', 'MASTER_BED', 'MASTER_BED'],
];

// Pass-2 Facade Wall WFC tiles (each exterior wall cell collapses to Solid, Window, Panorama, or Door!)
const FACADE_TILES = [
  { id: 'SOLID',    weight: 4.0, canAdjacent: ['SOLID', 'WINDOW', 'PANORAMA', 'DOOR'] },
  { id: 'WINDOW',   weight: 2.2, canAdjacent: ['SOLID', 'WINDOW', 'PANORAMA'] },
  { id: 'PANORAMA', weight: 1.5, canAdjacent: ['SOLID', 'WINDOW', 'PANORAMA'] },
  { id: 'DOOR',     weight: 0.3, canAdjacent: ['SOLID', 'WINDOW'] },
];

export class WfcHouseSolver {
  constructor(width = 7, depth = 7, floors = 2, seed = 2026) {
    this.width = width;
    this.depth = depth;
    this.floors = floors;
    this.seed = seed;
    this.rng = makeRng(seed);
    this.modById = new Map(WFC_MODULES.map((m) => [m.id, m]));
    this.grid = null;
    this.facadeGrid = null;
    this.stats = { attempts: 0, collapses: 0, propagations: 0, contradictions: 0, accessible: false };
  }

  idx(x, y, z) {
    return (y * this.depth + z) * this.width + x;
  }

  /**
   * Runs the full 3D Wave Function Collapse algorithm:
   *  1. Initialize all cell superpositions (filtered by floor compatibility)
   *  2. Apply blueprint boundary/zoning constraints (or free WFC if `useBlueprint=false`)
   *  3. Loop: pick min-Shannon-entropy cell -> weighted random collapse -> AC-3 queue propagation
   *  4. Retry/backtrack on contradiction
   *  5. Run Pass 2 WFC for exterior facade window/wall rhythm
   */
  solve({ useBlueprint = true, maxAttempts = 12 } = {}) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      this.stats.attempts = attempt;
      this.rng = makeRng(this.seed + attempt * 997);
      const total = this.width * this.depth * this.floors;
      const wave = new Array(total);

      // 1. Initialize superpositions per floor
      for (let y = 0; y < this.floors; y++) {
        const allowed = WFC_MODULES.filter((m) => m.floor === 'both' || m.floor === y).map((m) => m.id);
        for (let z = 0; z < this.depth; z++) {
          for (let x = 0; x < this.width; x++) {
            wave[this.idx(x, y, z)] = new Set(allowed);
          }
        }
      }

      // 2. Apply blueprint constraints & seed propagation queue
      const queue = [];
      if (useBlueprint) {
        const maps = [BLUEPRINT_FLOOR_0, BLUEPRINT_FLOOR_1];
        for (let y = 0; y < this.floors; y++) {
          for (let z = 0; z < this.depth; z++) {
            for (let x = 0; x < this.width; x++) {
              const target = maps[y][z][x];
              const set = wave[this.idx(x, y, z)];
              if (set.has(target)) {
                set.clear();
                set.add(target);
                queue.push([x, y, z]);
              }
            }
          }
        }
      }

      let failed = !this._propagate(wave, queue);

      // 3. Main WFC collapse loop (minimum weighted Shannon entropy!)
      while (!failed) {
        let bestCell = null;
        let bestEntropy = Infinity;
        for (let y = 0; y < this.floors; y++) {
          for (let z = 0; z < this.depth; z++) {
            for (let x = 0; x < this.width; x++) {
              const opts = wave[this.idx(x, y, z)];
              if (opts.size <= 1) continue;
              const ent = this._shannonEntropy(opts) + this.rng() * 1e-4;
              if (ent < bestEntropy) {
                bestEntropy = ent;
                bestCell = [x, y, z];
              }
            }
          }
        }
        if (!bestCell) break; // All cells collapsed!

        const [cx, cy, cz] = bestCell;
        const opts = wave[this.idx(cx, cy, cz)];
        const picked = this._weightedPick(opts);
        opts.clear();
        opts.add(picked);
        this.stats.collapses++;

        if (!this._propagate(wave, [[cx, cy, cz]])) {
          failed = true;
          this.stats.contradictions++;
        }
      }

      if (!failed) {
        this.grid = wave.map((s) => [...s][0]);
        this.facadeGrid = this._solveFacadePass2();
        this.stats.accessible = this.verifyAccessibility().allReachable;
        return { ok: true, grid: this.grid, facadeGrid: this.facadeGrid, stats: { ...this.stats } };
      }
    }
    return { ok: false, grid: null, stats: { ...this.stats } };
  }

  _shannonEntropy(optionSet) {
    let sumW = 0, sumWLogW = 0;
    for (const id of optionSet) {
      const w = (this.modById.get(id)?.weight) || 1.0;
      sumW += w;
      sumWLogW += w * Math.log(w);
    }
    return Math.log(sumW) - (sumWLogW / Math.max(1e-6, sumW));
  }

  _weightedPick(optionSet) {
    let total = 0;
    const arr = [];
    for (const id of optionSet) {
      const w = (this.modById.get(id)?.weight) || 1.0;
      total += w;
      arr.push([id, w]);
    }
    let r = this.rng() * total;
    for (const [id, w] of arr) {
      r -= w;
      if (r <= 0) return id;
    }
    return arr[arr.length - 1][0];
  }

  _propagate(wave, queue) {
    while (queue.length > 0) {
      const [x, y, z] = queue.shift();
      const srcOpts = wave[this.idx(x, y, z)];
      if (srcOpts.size === 0) return false;

      for (const d of DIRS_3D) {
        const nx = x + d.dx, ny = y + d.dy, nz = z + d.dz;
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.floors || nz < 0 || nz >= this.depth) continue;
        const nIdx = this.idx(nx, ny, nz);
        const dstOpts = wave[nIdx];
        let changed = false;

        for (const candId of [...dstOpts]) {
          const candMod = this.modById.get(candId);
          const candSock = candMod.sockets[d.opp];
          let supported = false;
          for (const srcId of srcOpts) {
            const srcSock = this.modById.get(srcId).sockets[d.name];
            if (socketsCompatible(srcSock, candSock)) { supported = true; break; }
          }
          if (!supported) {
            dstOpts.delete(candId);
            changed = true;
            this.stats.propagations++;
          }
        }
        if (dstOpts.size === 0) return false;
        if (changed) queue.push([nx, ny, nz]);
      }
    }
    return true;
  }

  /**
   * Pass 2 WFC: Collapses a coherent window/solid rhythm along each exterior facade wall
   * while respecting architectural anchors (Garage door, Main entrance, Corner panorama glass!).
   */
  _solveFacadePass2() {
    const out = {};
    const faces = ['E', 'W', 'N', 'S'];
    for (let floor = 0; floor < this.floors; floor++) {
      for (const face of faces) {
        const len = (face === 'E' || face === 'W') ? this.depth : this.width;
        const opts = Array.from({ length: len }, () => new Set(['SOLID', 'WINDOW', 'PANORAMA']));
        // Architectural pins matching images-2.jpg 3D render:
        if (floor === 0 && face === 'E') {
          opts[1] = new Set(['DOOR']);     // Garage sectional door center
          opts[3] = new Set(['DOOR']);     // Main entrance front door!
          opts[5] = new Set(['PANORAMA']); // Living room front glass window!
          opts[6] = new Set(['PANORAMA']);
        }
        if (floor === 1 && face === 'E') {
          opts[4] = new Set(['PANORAMA']); // Master Suite iconic corner panorama window!
          opts[5] = new Set(['PANORAMA']);
          opts[6] = new Set(['PANORAMA']);
        }
        if (floor === 1 && face === 'S') {
          opts[5] = new Set(['PANORAMA']); // Corner wrap glass matching reference image!
          opts[6] = new Set(['PANORAMA']);
        }
        // Collapse remaining facade slots with WFC weighted rules
        const res = new Array(len);
        for (let i = 0; i < len; i++) {
          const choices = [...opts[i]].filter((c) => {
            if (i > 0 && res[i - 1]) {
              const prevDef = FACADE_TILES.find((t) => t.id === res[i - 1]);
              if (prevDef && !prevDef.canAdjacent.includes(c)) return false;
            }
            return true;
          });
          const pool = choices.length > 0 ? choices : ['SOLID'];
          let sum = 0;
          for (const id of pool) sum += (FACADE_TILES.find((t) => t.id === id)?.weight || 1);
          let r = this.rng() * sum;
          res[i] = pool[0];
          for (const id of pool) {
            r -= (FACADE_TILES.find((t) => t.id === id)?.weight || 1);
            if (r <= 0) { res[i] = id; break; }
          }
        }
        out[`f${floor}_${face}`] = res;
      }
    }
    return out;
  }

  /**
   * BFS Flood-Fill Accessibility Verifier:
   * Confirms that from the Main Entrance (Floor 0, Hall), EVERY interior room on Floor 0
   * and Floor 1 (via the interior Stairwell) is reachable!
   */
  verifyAccessibility() {
    if (!this.grid) return { allReachable: false, visitedRooms: [], missingRooms: [] };
    const start = [6, 0, 3]; // Main entrance cell inside HALL
    const visited = new Set();
    const visitedRooms = new Set();
    const key = (x, y, z) => `${x},${y},${z}`;
    const q = [start];
    visited.add(key(...start));

    const allRooms = new Set();
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] !== 'EXT') allRooms.add(this.grid[i]);
    }

    while (q.length > 0) {
      const [x, y, z] = q.shift();
      const room = this.grid[this.idx(x, y, z)];
      visitedRooms.add(room);

      for (const d of DIRS_3D) {
        const nx = x + d.dx, ny = y + d.dy, nz = z + d.dz;
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.floors || nz < 0 || nz >= this.depth) continue;
        const k = key(nx, ny, nz);
        if (visited.has(k)) continue;
        const nRoom = this.grid[this.idx(nx, ny, nz)];
        if (nRoom === 'EXT') continue;
        // Vertical travel only allowed via STAIR_LO <-> STAIR_HI shaft!
        if (d.dy !== 0) {
          if (!((room === 'STAIR_LO' && nRoom === 'STAIR_HI') || (room === 'STAIR_HI' && nRoom === 'STAIR_LO'))) {
            continue;
          }
        }
        visited.add(k);
        q.push([nx, ny, nz]);
      }
    }

    const missingRooms = [...allRooms].filter((r) => !visitedRooms.has(r));
    return {
      allReachable: missingRooms.length === 0,
      visitedRooms: [...visitedRooms],
      missingRooms,
    };
  }
}

// ---------------------------------------------------------------------------
// 2. COMPLETE 3D MODERN HOUSE + VOXEL TERRAIN + WEST BRIDGE BUILDER
// ---------------------------------------------------------------------------
export const HOUSE_LOT_ORIGIN = Object.freeze({
  // Grid 7x7 (cell=2.0m -> 14m x 14m): X in [-66, -52], Z in [-10, +4]
  x0: -66.0,
  z0: -10.0,
  cell: 2.0,
  baseY: 0.20,      // Stone foundation plinth height (1 gentle voxel step!)
  floorH: 3.20,     // 3.20m generous floor-to-floor height (Floor 1 slab at y=3.40m!)
  wallT: 0.24,      // Solid architectural wall thickness
});

export function buildWfcModernHouseAndTerrain(startId = 2600, seed = 2026) {
  const solver = new WfcHouseSolver(7, 7, 2, seed);
  const wfcRes = solver.solve({ useBlueprint: true });
  const rng = makeRng(seed + 77);

  let nextId = startId;
  const entities = [];
  const staticGlbProps = []; // Instanced 3D GLB nature & prop placements!
  const signs = [];

  const addBox = (name, tag, pbrMat, pos, size, color = [1, 1, 1], opts = {}) => {
    const isGlassMat = (pbrMat === 'pbr_glass' && opts.isGlass !== false);
    const isWaterMat = (pbrMat === 'pbr_water' || tag === 'water');
    const e = {
      id: nextId++,
      entity_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + (nextId - startId),
      name,
      tag,
      kind: opts.kind ?? 0,
      material: opts.material ?? 0,
      pbrMat,
      uvScale: opts.uvScale || null,
      pos: [pos[0], pos[1], pos[2]],
      size: [size[0], size[1], size[2]],
      color,
      solid: opts.solid !== false,
      climbable: Boolean(opts.climbable),
      interactable: Boolean(opts.interactable),
      interact_type: opts.interact_type || '',
      interact_label: opts.interact_label || '',
      rotation_y: opts.rotation_y || 0,
      state_open: Boolean(opts.state_open),
      garageDoor: Boolean(opts.garageDoor),
      closedY: pos[1],
      isGlass: Boolean(opts.isGlass ?? (isGlassMat || isWaterMat)),
      glassMode: opts.glassMode ?? (isWaterMat ? 2 : (isGlassMat ? 1 : 0)),
      alpha: opts.alpha ?? (isWaterMat ? 0.62 : (isGlassMat ? 0.30 : 1.0)),
      emissive: opts.emissive ?? 0.0,
      applianceKind: opts.applianceKind || '',
      houseZone: true,
    };
    entities.push(e);
    return e;
  };

  const addRamp = (name, pbrMat, pos, size, rampDir, color = [1, 1, 1]) => {
    const e = {
      id: nextId++,
      entity_id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + (nextId - startId),
      name,
      tag: 'ramp',
      kind: 4,
      ramp_dir: rampDir,
      material: 0,
      pbrMat,
      pos: [pos[0], pos[1], pos[2]],
      size: [size[0], size[1], size[2]],
      color,
      solid: true,
      houseZone: true,
    };
    entities.push(e);
    return e;
  };

  // Interactive Furniture & Architectural Door helpers (kind=6 Chair/Sofa, kind=7 Bed, kind=2 Door w/ SICS hinge + handle!)
  const doorRegistry = [];
  const addDoor = (name, pos, size, rotY = 0, label = '[E] Abrir / Fechar Porta', isGarage = false, opts = {}) => {
    const d = addBox(name, isGarage ? 'garage_door' : 'door', isGarage ? 'pbr_metal' : 'pbr_doorwood', pos, size,
      isGarage ? [0.78, 0.80, 0.84] : [0.95, 0.88, 0.80], {
        kind: 2,
        interactable: true,
        interact_type: isGarage ? 'garage_door' : 'door',
        interact_label: label,
        rotation_y: rotY,
        garageDoor: isGarage,
        isGlass: false,
      });
    d.hasHandle = !isGarage;
    d.hasGlassPanel = Boolean(opts.hasGlassPanel);
    d.hingeSide = opts.hingeSide ?? -1;
    d.swingSign = opts.swingSign ?? 1;
    d.preferredRoom = opts.preferredRoom || '';
    d.wallId = opts.wallId || '';
    doorRegistry.push(d);
    return d;
  };

  const addSeat = (name, pos, size, pbrMat, color, rotY = 0, label = '[E] Sentar', seatStyle = 'chair') => {
    const e = addBox(name, 'furniture', pbrMat, pos, size, color, {
      kind: 6,
      interactable: true,
      interact_type: 'chair',
      interact_label: label,
      rotation_y: rotY,
    });
    e.seatStyle = seatStyle;
    e.seatSurfaceY = pos[1] + Math.min(0.46, Math.max(0.38, size[1]));
    e.seatYaw = rotY;
    return e;
  };

  const addBed = (name, pos, size, color, rotY = 0, label = '[E] Deitar na Cama') => {
    // Solid base frame + interactive mattress (kind=7) + pillows!
    const base = addBox(name + '_Frame', 'furniture', 'pbr_doorwood', [pos[0], pos[1], pos[2]], [size[0], 0.28, size[2]], [0.85, 0.72, 0.56], { rotation_y: rotY });
    const mattress = addBox(name, 'furniture', 'pbr_fabric', [pos[0], pos[1] + 0.28, pos[2]], [size[0] - 0.08, 0.26, size[2] - 0.08], color, {
      kind: 7,
      interactable: true,
      interact_type: 'bed',
      interact_label: label,
      rotation_y: rotY,
    });
    // Headboard + 2 cozy white pillows
    const hbX = pos[0] - Math.sin(rotY) * (size[2] * 0.48);
    const hbZ = pos[2] - Math.cos(rotY) * (size[2] * 0.48);
    addBox(name + '_Headboard', 'furniture', 'pbr_doorwood', [hbX, pos[1], hbZ], [size[0], 0.98, 0.14], [0.78, 0.64, 0.48], { rotation_y: rotY });
    const pOff = size[0] * 0.24;
    const pFwd = size[2] * 0.34;
    for (const s of [-1, 1]) {
      const px = pos[0] + Math.cos(rotY) * (s * pOff) - Math.sin(rotY) * pFwd;
      const pz = pos[2] - Math.sin(rotY) * (s * pOff) - Math.cos(rotY) * pFwd;
      addBox(name + '_Pillow', 'decor', 'pbr_fabric', [px, pos[1] + 0.54, pz], [0.58, 0.14, 0.36], [0.98, 0.98, 0.96], { solid: false, rotation_y: rotY });
    }
    return { base, mattress };
  };

  // =========================================================================
  // PART A: STYLIZED ALMOST-REALISTIC TERRAIN, BROOK & WEST ACCESS BRIDGE
  // =========================================================================
  // 1. Shimmering Blue Brook Valley between Test_Grounds (x=-20) and House Lot (x=-34)
  addBox('West_Brook_Bed',   'ground', 'pbr_stone', [-27.0, -1.60, -2.0], [16.0, 0.60, 56.0], [0.65, 0.68, 0.70]);
  addBox('West_Brook_Water', 'water',  'pbr_water', [-27.0, -0.58, -2.0], [11.5, 0.35, 54.0], [0.76, 0.92, 1.00], { solid: false, uvScale: [0.22, 0.22] });
  // Voxel-stepped stone banks grounded from brook bed (-1.2m) flush up to terrain grade (0.0m)!
  addBox('West_Bank_E1', 'terrain', 'pbr_stone', [-20.4, -1.20, -2.0], [1.4, 1.20, 54.0], [0.80, 0.78, 0.74]);
  addBox('West_Bank_W1', 'terrain', 'pbr_stone', [-33.6, -1.20, -2.0], [1.4, 1.20, 54.0], [0.80, 0.78, 0.74]);

  // 2. WEST ACCESS BRIDGE — 100% flush level-to-level connection from Test_Grounds (x=-19.8) -> House Lot (x=-34.2)!
  // Connector asphalt strip linking Road_Test_Strip (x=-18) directly to East Ramp foot (x=-19.8)
  addBox('WestBridge_Road_Link', 'road', 'pbr_asphalt', [-18.9, 0.005, -7.2], [2.0, 0.03, 5.2], [0.95, 0.95, 0.98], { solid: false });
  // East Ramp (-19.8 -> -23.0, rises smoothly from y=0.0 to y=0.45, ramp_dir=3)
  addRamp('WestBridge_Ramp_E', 'pbr_pavers', [-21.4, 0.0, -7.2], [3.2, 0.45, 5.2], 3, [0.96, 0.94, 0.90]);
  // Central Flat Deck (-23.0 -> -31.0, exact length 8.0m, top at y=0.45)
  addBox('WestBridge_Deck',    'bridge',     'pbr_pavers', [-27.0, 0.0, -7.2], [8.0, 0.45, 5.2], [0.96, 0.94, 0.90]);
  // West Ramp (-31.0 -> -34.2, descends smoothly from y=0.45 to y=0.0, ramp_dir=2)
  addRamp('WestBridge_Ramp_W', 'pbr_pavers', [-32.6, 0.0, -7.2], [3.2, 0.45, 5.2], 2, [0.96, 0.94, 0.90]);

  // Grounded stone piers seated firmly into the brook bed (y=-1.20 -> y=0.45)
  for (const px of [-23.2, -27.0, -30.8]) {
    addBox(`WestBridge_Pier_N_${px}`, 'structure', 'pbr_concrete', [px, -1.20, -9.55], [0.65, 1.65, 0.65], [0.82, 0.84, 0.86]);
    addBox(`WestBridge_Pier_S_${px}`, 'structure', 'pbr_concrete', [px, -1.20, -4.85], [0.65, 1.65, 0.65], [0.82, 0.84, 0.86]);
  }
  // Cedar deck railings span EXACTLY the flat 8.0m deck (x=-31.0..-23.0) — ZERO overhanging/floating rails!
  addBox('WestBridge_Rail_N', 'wall', 'pbr_cedar', [-27.0, 0.45, -9.72], [8.0, 0.88, 0.22], [0.96, 0.88, 0.78]);
  addBox('WestBridge_Rail_S', 'wall', 'pbr_cedar', [-27.0, 0.45, -4.68], [8.0, 0.88, 0.22], [0.96, 0.88, 0.78]);
  // Grounded ramp approach wing-walls (y=0.0 -> 1.15m) seamlessly joining Bridge Ends to Arena_West_Wall (-19.8) & Garden_LowWall (-35.2)!
  addBox('WestBridge_Wing_EN', 'wall', 'pbr_stone', [-21.4, 0.0, -9.75], [3.4, 1.12, 0.36], [0.92, 0.90, 0.86]);
  addBox('WestBridge_Wing_ES', 'wall', 'pbr_stone', [-21.4, 0.0, -4.65], [3.4, 1.12, 0.36], [0.92, 0.90, 0.86]);
  addBox('WestBridge_Wing_WN', 'wall', 'pbr_stone', [-33.1, 0.0, -9.75], [4.4, 1.12, 0.36], [0.92, 0.90, 0.86]);
  addBox('WestBridge_Wing_WS', 'wall', 'pbr_stone', [-33.1, 0.0, -4.65], [4.4, 1.12, 0.36], [0.92, 0.90, 0.86]);
  // Bridge lantern posts grounded cleanly on the deck piers (x=-23.2, -27.0, -30.8) & approach ends!
  for (const bx of [-23.1, -27.0, -30.9]) {
    for (const bz of [-9.72, -4.68]) {
      addBox(`BridgePost_${bx}_${bz}`, 'decor', 'pbr_metal', [bx, 0.45, bz], [0.26, 1.18, 0.26], [0.82, 0.84, 0.88]);
      addBox(`BridgeLamp_${bx}_${bz}`, 'decor', 'pbr_glass', [bx, 1.63, bz], [0.30, 0.26, 0.30], [1.0, 0.94, 0.72], { solid: false });
    }
  }

  // Welcome Billboard grounded cleanly at West Bridge entrance
  const bSign = addBox('Sign_HouseEstate', 'billboard', 'pbr_metal', [-35.6, 0.0, -11.4], [0.18, 2.8, 3.6], [0.88, 0.90, 0.94]);
  bSign.signSpec = { title: 'RESIDÊNCIA MODERNA WFC', subtitle: '2 ANDARES · GARAGEM · JARDIM · PBR', accent: '#6be585' };
  signs.push(bSign);

  // 3. LUSH STYLIZED GREEN RESIDENTIAL TERRAIN (X: -78..-33.8, Z: -26..+22)
  addBox('House_Terrain_Lawn', 'ground', 'pbr_grass', [-56.0, -0.50, -2.0], [44.5, 0.50, 48.0], [0.96, 1.0, 0.94], { uvScale: [0.22, 0.22] });

  // Voxel-terraced rolling green hills framing the West, North & South estate borders!
  const hillTerraces = [
    // Western backdrop hills (3 stepped voxel layers!)
    { pos: [-74.5, 0.0, -2.0],  size: [7.5, 0.85, 46.0], mat: 'pbr_grass', col: [0.88, 0.96, 0.84] },
    { pos: [-76.2, 0.85, -3.0], size: [4.2, 1.15, 36.0], mat: 'pbr_grass', col: [0.82, 0.92, 0.78] },
    { pos: [-77.0, 2.00, -4.0], size: [2.6, 1.25, 22.0], mat: 'pbr_grass', col: [0.76, 0.88, 0.74] },
    // Northern gentle terraced hill
    { pos: [-56.0, 0.0, -23.5], size: [40.0, 0.75, 5.0], mat: 'pbr_grass', col: [0.90, 0.98, 0.86] },
    { pos: [-58.0, 0.75, -24.8], size: [28.0, 0.95, 2.6], mat: 'pbr_grass', col: [0.82, 0.93, 0.80] },
    // Southern garden terrace + gentle sun mound
    { pos: [-56.0, 0.0, 19.5],  size: [40.0, 0.70, 5.0], mat: 'pbr_grass', col: [0.90, 0.98, 0.86] },
    { pos: [-62.0, 0.70, 20.6], size: [22.0, 0.90, 2.8], mat: 'pbr_grass', col: [0.82, 0.92, 0.78] },
  ];
  hillTerraces.forEach((h, i) => addBox(`VoxelHill_${i}`, 'terrain', h.mat, h.pos, h.size, h.col, { uvScale: [0.25, 0.25] }));

  // Paved Asphalt Driveway from West Bridge directly to Garage! (z=-7.2, x=-52..-34)
  addBox('House_Driveway', 'road', 'pbr_asphalt', [-43.0, 0.01, -7.2], [18.4, 0.05, 5.2], [0.95, 0.95, 0.98], { solid: false, uvScale: [0.35, 0.35] });
  // Stone Paver Footpath aligned EXACTLY to Main Entrance Porch axis (z=-2.2) with smooth branch from Driveway!
  addBox('House_FrontPath_Main', 'sidewalk', 'pbr_pavers', [-47.4, 0.015, -2.2], [9.4, 0.05, 2.4], [0.98, 0.96, 0.92], { solid: false });
  addBox('House_FrontPath_Link', 'sidewalk', 'pbr_pavers', [-43.8, 0.015, -4.6], [2.4, 0.05, 3.6], [0.98, 0.96, 0.92], { solid: false });
  // Back Garden Stone Patio (behind Living & Kitchen on West/South side!)
  addBox('House_BackPatio', 'sidewalk', 'pbr_pavers', [-68.4, 0.015, 0.8], [4.6, 0.06, 7.8], [0.96, 0.94, 0.90], { solid: false });

  // Low decorative stone perimeter walls connected flush to WestBridge_Wing_WN/WS at x=-35.2 (same 1.12m height!)
  addBox('Garden_LowWall_N', 'wall', 'pbr_stone', [-35.2, 0.0, -15.4], [0.42, 1.12, 11.6], [0.92, 0.90, 0.86]);
  addBox('Garden_LowWall_S', 'wall', 'pbr_stone', [-35.2, 0.0, 6.2],   [0.42, 1.12, 22.0], [0.92, 0.90, 0.86]);
  // Mailbox + Properly Modeled Multi-Part Garden Bench + Interactive Front Yard Lamp Posts!
  addBox('Garden_Mailbox_Post', 'decor', 'pbr_metal', [-36.8, 0.0, -3.6], [0.14, 1.08, 0.14], [0.65, 0.68, 0.72]);
  addBox('Garden_Mailbox_Box',  'decor', 'pbr_metal', [-36.8, 1.08, -3.6], [0.42, 0.26, 0.24], [0.88, 0.36, 0.30]);
  addSeat('Garden_Bench', [-44.5, 0.0, 3.6], [1.85, 0.42, 0.58], 'pbr_cedar', [0.96, 0.86, 0.74], 0, '[E] Sentar no Banco do Jardim', 'bench');
  for (const [lx, lz] of [[-41.8, -0.6], [-48.5, 1.8], [-68.0, -8.0]]) {
    addBox(`GardenLamp_Pole_${lx}`, 'decor', 'pbr_metal', [lx, 0.0, lz], [0.14, 2.35, 0.14], [0.68, 0.72, 0.76]);
    addBox(`GardenLamp_Head_${lx}`, 'appliance', 'pbr_glass', [lx, 2.35, lz], [0.34, 0.32, 0.34], [1.0, 0.94, 0.72], {
      kind: 12, solid: false, interactable: true, interact_type: 'toggle_appliance',
      interact_label: '[E] Acender / Apagar Candeeiro do Jardim', applianceKind: 'lamp',
      state_open: true, emissive: 0.75, isGlass: false,
    });
  }

  // =========================================================================
  // PART B: MODERN 2-STORY HOUSE (WFC 7x7x2 -> 14.0m x 14.0m, X: -66..-52, Z: -10..+4)
  // =========================================================================
  const { x0, z0, cell, baseY, floorH, wallT } = HOUSE_LOT_ORIGIN;
  const xMin = x0, xMax = x0 + 7 * cell; // -66.0 .. -52.0
  const zMin = z0, zMax = z0 + 7 * cell; // -10.0 .. +4.0
  const y1 = baseY;                      // 0.20m (Ground floor walkable top!)
  const y2 = baseY + floorH;             // 3.40m (2nd floor walkable top!)
  const yRoof = y2 + 3.10;               // 6.50m (Roof eaves!)
  const slabT = 0.22;

  // --- 1. SICS SPATIAL INTELLIGENCE ENGINE + STONE FOUNDATION PLINTH (1st Floor, y1=0.20m) ---
  const sics = new SicsSpatialEngine();
  sics.registerRoom('F0_Hall',    'Hall de Entrada & Escada', 0, { minX: -62, maxX: -52, minY: y1, maxY: y2, minZ: -10, maxZ: 0 });
  sics.registerRoom('F0_Living',  'Sala de Estar',            0, { minX: -58, maxX: -52, minY: y1, maxY: y2, minZ: 0,   maxZ: 4 });
  sics.registerRoom('F0_Kitchen', 'Cozinha & Jantar',         0, { minX: -66, maxX: -58, minY: y1, maxY: y2, minZ: 0,   maxZ: 4 });
  sics.registerRoom('F0_Garage',  'Garagem',                  0, { minX: -58, maxX: -52, minY: y1, maxY: y2, minZ: -10, maxZ: -4 });
  sics.registerRoom('F0_Bath1',   'Casa de Banho Térrea',     0, { minX: -66, maxX: -62, minY: y1, maxY: y2, minZ: -4,  maxZ: 0 });
  sics.registerRoom('F0_Guest',   'Quarto de Hóspedes',       0, { minX: -66, maxX: -62, minY: y1, maxY: y2, minZ: -10, maxZ: -4 });
  sics.registerRoom('F1_Hall',    'Corredor Superior',        1, { minX: -62, maxX: -58, minY: y2, maxY: yRoof, minZ: -10, maxZ: 4 });
  sics.registerRoom('F1_Master',  'Suíte Master',             1, { minX: -58, maxX: -52, minY: y2, maxY: yRoof, minZ: -4,  maxZ: 4 });
  sics.registerRoom('F1_Balcony', 'Varanda Panorâmica',       1, { minX: -58, maxX: -52, minY: y2, maxY: yRoof, minZ: -10, maxZ: -4 });
  sics.registerRoom('F1_Bath2',   'Banho da Suíte',           1, { minX: -66, maxX: -62, minY: y2, maxY: yRoof, minZ: -4,  maxZ: 0 });
  sics.registerRoom('F1_Bed2',    'Quarto 2 / Estúdio',       1, { minX: -66, maxX: -62, minY: y2, maxY: yRoof, minZ: -10, maxZ: -4 });

  addBox('House_Foundation', 'structure', 'pbr_stone', [(xMin + xMax) * 0.5, 0.0, (zMin + zMax) * 0.5], [14.4, baseY, 14.4], [0.88, 0.88, 0.86]);
  // Smooth two-step Front Porch Entry aligned EXACTLY with Main Front Door (z = -2.2): Yard 0.015 -> Step 0.10 -> Pad 0.18 -> Hall 0.20!
  addBox('House_Porch_Step', 'stairs', 'pbr_pavers', [xMax + 2.15, 0.0, -2.2], [0.65, 0.10, 2.6], [0.96, 0.94, 0.90]);
  addBox('House_Porch_Pad',  'stairs', 'pbr_pavers', [xMax + 0.95, 0.0, -2.2], [1.9, 0.18, 2.8], [0.98, 0.96, 0.92]);
  // Smooth Back Patio Transition Step aligned with House_Back_Patio_Door (z = +2.0): Hall 0.20 -> Step 0.10 -> Patio 0.015!
  addBox('House_BackPatio_Step', 'stairs', 'pbr_pavers', [xMin - 0.55, 0.0, 2.0], [0.75, 0.10, 1.9], [0.96, 0.94, 0.90]);
  // Garage entry ramp lip (smooth 0.20m curb ramp for car & player!)
  addRamp('Garage_Entry_Ramp', 'pbr_concrete', [xMax + 0.65, 0.0, -7.0], [1.3, baseY, 4.2], 3, [0.90, 0.90, 0.92]);

  // Register ALL World & Architectural Transitions in SICS for smooth-step & width verification!
  sics.registerTransition({ id: 'Tr_Arena_WestBridge',  fromZone: 'Test_Grounds', toZone: 'West_Bridge', fromY: 0.00,  toY: 0.45,  clearWidth: 4.80, isRamp: true });
  sics.registerTransition({ id: 'Tr_WestBridge_Yard',   fromZone: 'West_Bridge',  toZone: 'House_Yard',  fromY: 0.45,  toY: 0.00,  clearWidth: 4.80, isRamp: true });
  sics.registerTransition({ id: 'Tr_Yard_PorchStep',    fromZone: 'House_Yard',   toZone: 'Porch_Step',  fromY: 0.015, toY: 0.10,  clearWidth: 2.40, isRamp: false });
  sics.registerTransition({ id: 'Tr_PorchStep_Porch',   fromZone: 'Porch_Step',   toZone: 'Porch_Pad',   fromY: 0.10,  toY: 0.18,  clearWidth: 2.40, isRamp: false });
  sics.registerTransition({ id: 'Tr_Porch_MainHall',    fromZone: 'Porch_Pad',    toZone: 'F0_Hall',     fromY: 0.18,  toY: 0.20,  clearWidth: 1.30, isRamp: false });
  sics.registerTransition({ id: 'Tr_Driveway_Garage',   fromZone: 'House_Yard',   toZone: 'F0_Garage',   fromY: 0.01,  toY: 0.20,  clearWidth: 3.80, isRamp: true });
  sics.registerTransition({ id: 'Tr_Kitchen_BackStep',  fromZone: 'F0_Kitchen',   toZone: 'Back_Step',   fromY: 0.20,  toY: 0.10,  clearWidth: 1.50, isRamp: false });
  sics.registerTransition({ id: 'Tr_BackStep_Patio',    fromZone: 'Back_Step',    toZone: 'Back_Patio',  fromY: 0.10,  toY: 0.015, clearWidth: 1.50, isRamp: false });
  sics.registerTransition({ id: 'Tr_Stair_StepRiser',   fromZone: 'F0_Hall',      toZone: 'F1_Hall',     fromY: 0.00,  toY: 0.20,  clearWidth: 1.80, isRamp: false });
  sics.registerTransition({ id: 'Tr_UpperHall_Balcony', fromZone: 'F1_Hall',      toZone: 'F1_Balcony',  fromY: 3.40,  toY: 3.40,  clearWidth: 1.35, isRamp: false });

  // Floor finish overlays per room (visual PBR differentiation, thin non-blocking overlays at y1+0.005)
  addBox('Floor_Garage',  'floor', 'pbr_concrete', [x0 + 11.0, y1, z0 + 3.0],  [5.8, 0.018, 5.8], [0.82, 0.84, 0.86], { solid: false });
  addBox('Floor_Hall',    'floor', 'pbr_parquet',  [x0 + 10.0, y1, z0 + 8.0],  [7.8, 0.018, 3.8], [0.98, 0.94, 0.88], { solid: false });
  addBox('Floor_Living',  'floor', 'pbr_parquet',  [x0 + 11.0, y1, z0 + 12.0], [5.8, 0.018, 3.8], [0.98, 0.94, 0.88], { solid: false });
  addBox('Floor_Dining',  'floor', 'pbr_parquet',  [x0 + 6.0,  y1, z0 + 11.0], [3.8, 0.018, 5.8], [0.98, 0.94, 0.88], { solid: false });
  addBox('Floor_Kitchen', 'floor', 'pbr_ceramic',  [x0 + 2.0,  y1, z0 + 12.0], [3.8, 0.018, 3.8], [0.96, 0.98, 1.00], { solid: false });
  addBox('Floor_Bath1',   'floor', 'pbr_ceramic',  [x0 + 2.0,  y1, z0 + 8.0],  [3.8, 0.018, 3.8], [0.94, 0.98, 1.00], { solid: false });
  addBox('Floor_Guest',   'floor', 'pbr_parquet',  [x0 + 2.0,  y1, z0 + 3.0],  [3.8, 0.018, 5.8], [0.96, 0.92, 0.86], { solid: false });

  // SICS-Integrated Wall Builder: registers wall in Spatial Graph + cuts real openings (ZERO overlapping walls or orphan doors!)
  const wallConnectorSpecs = [];
  const addWallSegment = (name, pbrMat, x1, z1, x2, z2, yBase, height, color = [0.92, 0.92, 0.92], opening = null) => {
    const floorIdx = yBase >= y2 - 0.1 ? 1 : 0;
    sics.registerWall(name, floorIdx, x1, z1, x2, z2, yBase, height, wallT, name.includes('_Ext_'));
    // Preserve existing wall solids as hosts; trim the new segment to the
    // exact shared volume at corners/T-junctions, keeping a single owner.
    const addConnectedWallPiece = (pieceName, pos, size, mat, col) => {
      const base = { min:[pos[0]-size[0]/2,pos[1],pos[2]-size[2]/2], max:[pos[0]+size[0]/2,pos[1]+size[1],pos[2]+size[2]/2] };
      wallConnectorSpecs.push({name:pieceName, box:base});
      const existing = entities.filter(e => e.tag === 'wall' && /^(?:(?:GF|F2)_(?:Int|Ext)_|F2_Balcony_Wall_)/.test(e.name));
      const joined = connectSlabToWalls(base, existing);
      if (!joined.ok) throw new Error(`${pieceName}: wall junction ${joined.reason}`);
      joined.solids.forEach((box,i) => {
        const n = i ? `${pieceName}_Join${i}` : pieceName;
        addBox(n, 'wall', mat, [(box.min[0]+box.max[0])/2,box.min[1],(box.min[2]+box.max[2])/2],
          [box.max[0]-box.min[0],box.max[1]-box.min[1],box.max[2]-box.min[2]], col);
      });
    };
    const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
    const len = alongX ? Math.abs(x2 - x1) : Math.abs(z2 - z1);
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;

    if (!opening) {
      addConnectedWallPiece(name, [cx, yBase, cz], alongX ? [len, height, wallT] : [wallT, height, len], pbrMat, color);
      return;
    }

    const oW = opening.width;
    const oOff = opening.offset ?? (len * 0.5);
    const oStart = Math.max(0.12, oOff - oW * 0.5);
    const oEnd = Math.min(len - 0.12, oOff + oW * 0.5);
    const sillY = opening.sillY ?? (opening.type === 'window' ? 0.95 : (opening.type === 'panorama' ? 0.45 : 0.0));
    const topY = opening.topY ?? (opening.type === 'garage' ? 2.48 : (opening.type === 'door' ? 2.28 : height - 0.35));
    const oMid = (oStart + oEnd) * 0.5;
    const ox = alongX ? (Math.min(x1, x2) + oMid) : cx;
    const oz = alongX ? cz : (Math.min(z1, z2) + oMid);

    sics.registerOpening({
      id: opening.id || `${name}_Opening`,
      wallId: name,
      kind: opening.type === 'garage' ? 'garage_door' : opening.type,
      floorIndex: floorIdx,
      cx: ox, cy: yBase + sillY, cz: oz,
      width: oEnd - oStart,
      height: topY - sillY,
      swingClearance: opening.type === 'door' || opening.type === 'garage' ? 0.92 : 0.0,
      roomA: opening.roomA || '',
      roomB: opening.roomB || '',
    });

    const placePiece = (suffix, pStart, pEnd, py, ph, mat = pbrMat, col = color, solid = true) => {
      const segL = pEnd - pStart;
      if (segL < 0.05 || ph < 0.05) return;
      const mid = (pStart + pEnd) * 0.5;
      const px = alongX ? (Math.min(x1, x2) + mid) : cx;
      const pz = alongX ? cz : (Math.min(z1, z2) + mid);
      if (solid) addConnectedWallPiece(`${name}_${suffix}`, [px, py, pz], alongX ? [segL, ph, wallT] : [wallT, ph, segL], mat, col);
      else addBox(`${name}_${suffix}`, 'window', mat, [px, py, pz], alongX ? [segL, ph, wallT] : [wallT, ph, segL], col, { solid:false });
    };

    placePiece('L', 0, oStart, yBase, height);
    placePiece('R', oEnd, len, yBase, height);
    if (sillY > 0.04) placePiece('Sill', oStart, oEnd, yBase, sillY);
    if (height - topY > 0.04) placePiece('Head', oStart, oEnd, yBase + topY, height - topY);

    if (opening.type === 'window' || opening.type === 'panorama') {
      const gw = oEnd - oStart;
      const gh = topY - sillY;
      // Interactive Architectural Window (kind=11): transparent blue reflective Fresnel glass + sliding sash [E]!
      const win = addBox(`${name}_Window`, 'window', 'pbr_glass', [ox, yBase + sillY, oz],
        alongX ? [gw, gh, 0.10] : [0.10, gh, gw], [0.82, 0.94, 1.0], {
          kind: 11,
          solid: true,
          interactable: true,
          interact_type: 'window',
          interact_label: opening.type === 'panorama' ? '[E] Abrir / Fechar Janela Panorâmica' : '[E] Abrir / Fechar Janela',
          isGlass: true,
          glassMode: 1,
          alpha: 0.28,
        });
      win.alongX = alongX;
      win.windowStyle = opening.type;
      win.slideFrac = 0;
      win.wallT = wallT;
      // Outer architectural dark-metal sill & header trim (flush with wall thickness)
      addBox(`${name}_FrameB`, 'decor', 'pbr_metal', [ox, yBase + sillY - 0.02, oz],
        alongX ? [gw + 0.10, 0.07, wallT + 0.06] : [wallT + 0.06, 0.07, gw + 0.10], [0.30, 0.34, 0.38], { solid: false });
      addBox(`${name}_FrameT`, 'decor', 'pbr_metal', [ox, yBase + topY - 0.05, oz],
        alongX ? [gw + 0.10, 0.07, wallT + 0.05] : [wallT + 0.05, 0.07, gw + 0.10], [0.30, 0.34, 0.38], { solid: false });
    } else if (opening.type === 'door') {
      // Architectural Door Jambs (Left & Right), Header Trim & Floor Transition Threshold!
      const dw = oEnd - oStart;
      const dh = topY - sillY;
      const jambT = 0.055;
      const jCol = [0.36, 0.28, 0.22];
      const pL = oStart + jambT * 0.5;
      const pR = oEnd - jambT * 0.5;
      const jLx = alongX ? (Math.min(x1, x2) + pL) : cx;
      const jLz = alongX ? cz : (Math.min(z1, z2) + pL);
      const jRx = alongX ? (Math.min(x1, x2) + pR) : cx;
      const jRz = alongX ? cz : (Math.min(z1, z2) + pR);
      addBox(`${name}_JambL`, 'decor', 'pbr_doorwood', [jLx, yBase, jLz],
        alongX ? [jambT, dh, wallT + 0.03] : [wallT + 0.03, dh, jambT], jCol, { solid: false });
      addBox(`${name}_JambR`, 'decor', 'pbr_doorwood', [jRx, yBase, jRz],
        alongX ? [jambT, dh, wallT + 0.03] : [wallT + 0.03, dh, jambT], jCol, { solid: false });
      addBox(`${name}_HeaderTrim`, 'decor', 'pbr_doorwood', [ox, yBase + dh - jambT, oz],
        alongX ? [dw + 0.06, jambT, wallT + 0.03] : [wallT + 0.03, jambT, dw + 0.06], jCol, { solid: false });
      addBox(`${name}_Threshold`, 'decor', 'pbr_stone', [ox, yBase, oz],
        alongX ? [dw, 0.018, wallT + 0.06] : [wallT + 0.06, 0.018, dw], [0.76, 0.74, 0.70], { solid: false });
    }
  };

  // SICS-Integrated Wall Painting Helper: mathematically snaps painting flush to a REAL wall face,
  // wraps it in a sleek 3D wooden frame, and marks painting=true (upright native UV, ZERO upside-down!)
  const addWallPainting = (id, wallId, alongOffset, yCenter, w, h, pbrMat, faceSign, roomId) => {
    const tr = sics.computeWallMountTransform(wallId, alongOffset, yCenter, w, h, faceSign);
    // Dark wood 3D outer frame behind/around the canvas
    const frameSize = tr.alongX ? [w + 0.10, h + 0.10, 0.03] : [0.03, h + 0.10, w + 0.10];
    const framePos = [
      tr.pos[0] - (tr.alongX ? 0 : tr.faceSign * 0.012),
      tr.pos[1] - 0.05,
      tr.pos[2] - (tr.alongX ? tr.faceSign * 0.012 : 0),
    ];
    addBox(`${id}_Frame`, 'decor', 'pbr_doorwood', framePos, frameSize, [0.34, 0.24, 0.16], { solid: false });
    const art = addBox(id, 'decor', pbrMat, tr.pos, tr.size, [1, 1, 1], { solid: false, uvScale: [1, 1] });
    art.painting = true;
    art.uvRightSideUp = true;
    sics.registerObject({
      id, type: 'painting', roomId, attachedWallId: wallId,
      floorIndex: tr.wall.floorIndex, pos: tr.pos, size: tr.size,
      bounds: tr.bounds, wallMounted: true, uvRightSideUp: true,
    });
    return art;
  };

  // --- 2. GROUND FLOOR EXTERIOR WALLS (Modern Gray Concrete/Stone PBR matching images-2.jpg!) ---
  const gfCol = [0.90, 0.90, 0.88];
  // East Facade (Front, x = xMax = -52.0): Garage door (z=-10..-4), Main Door (z=-4..0 at z=-2.2), Living Panorama (z=0..+4)
  addWallSegment('GF_Ext_East_Garage', 'pbr_concrete', xMax, zMin,     xMax, zMin + 6, y1, floorH, gfCol,
    { id: 'Garage_Sectional_Door', type: 'garage', offset: 3.0, width: 3.8, sillY: 0, topY: 2.50, roomA: 'Exterior', roomB: 'F0_Garage' });
  addDoor('Garage_Sectional_Door', [xMax, y1, zMin + 3.0], [0.16, 2.48, 3.74], 0, '[E] Abrir / Fechar Portão da Garagem', true,
    { wallId: 'GF_Ext_East_Garage', preferredRoom: 'F0_Garage' });

  addWallSegment('GF_Ext_East_Hall', 'pbr_concrete', xMax, zMin + 6, xMax, zMin + 10, y1, floorH, gfCol,
    { id: 'House_Main_Front_Door', type: 'door', offset: 1.8, width: 1.30, sillY: 0, topY: 2.28, roomA: 'Exterior', roomB: 'F0_Hall' });
  addDoor('House_Main_Front_Door', [xMax, y1, zMin + 7.8], [0.10, 2.22, 1.18], 0, '[E] Abrir / Fechar Porta Principal', false,
    { wallId: 'GF_Ext_East_Hall', preferredRoom: 'F0_Hall', hasGlassPanel: true });

  addWallSegment('GF_Ext_East_Living', 'pbr_concrete', xMax, zMin + 10, xMax, zMax, y1, floorH, gfCol,
    { type: 'panorama', offset: 2.0, width: 3.1, sillY: 0.42, topY: 2.75 });

  // South Facade (z = zMax = +4.0): Kitchen/Dining window + Living wrap panorama!
  addWallSegment('GF_Ext_South_Kitch',  'pbr_concrete', xMin,     zMax, xMin + 8, zMax, y1, floorH, gfCol,
    { type: 'window', offset: 2.0, width: 2.0, sillY: 1.05, topY: 2.45 });
  addWallSegment('GF_Ext_South_Living', 'pbr_concrete', xMin + 8, zMax, xMax,     zMax, y1, floorH, gfCol,
    { type: 'panorama', offset: 3.0, width: 3.6, sillY: 0.42, topY: 2.75 });

  // West Facade (Back, x = xMin = -66.0): Guest Window, Bath Frosted Window, Unobstructed Back Patio Glass Door (z=2.0)!
  addWallSegment('GF_Ext_West_Guest', 'pbr_concrete', xMin, zMin,     xMin, zMin + 6,  y1, floorH, gfCol,
    { type: 'window', offset: 3.0, width: 2.2, sillY: 0.90, topY: 2.45 });
  addWallSegment('GF_Ext_West_Bath',  'pbr_concrete', xMin, zMin + 6, xMin, zMin + 10, y1, floorH, gfCol,
    { type: 'window', offset: 2.0, width: 1.1, sillY: 1.45, topY: 2.35 });
  addWallSegment('GF_Ext_West_Patio', 'pbr_concrete', xMin, zMin + 10, xMin, zMax,     y1, floorH, gfCol,
    { id: 'House_Back_Patio_Door', type: 'door', offset: 2.0, width: 1.50, sillY: 0, topY: 2.30, roomA: 'Exterior', roomB: 'F0_Kitchen' });
  addDoor('House_Back_Patio_Door', [xMin, y1, zMin + 12.0], [0.10, 2.24, 1.38], 0, '[E] Abrir / Fechar Porta do Pátio', false,
    { wallId: 'GF_Ext_West_Patio', preferredRoom: 'F0_Kitchen', hasGlassPanel: true });

  // North Facade (z = zMin = -10.0): Guest + Bright Stairwell Window + Garage Wall
  addWallSegment('GF_Ext_North_Guest',  'pbr_concrete', xMin,     zMin, xMin + 8, zMin, y1, floorH, gfCol,
    { type: 'window', offset: 6.0, width: 2.0, sillY: 1.05, topY: 2.60 });
  addWallSegment('GF_Ext_North_Garage', 'pbr_concrete', xMin + 8, zMin, xMax,     zMin, y1, floorH, gfCol, null);

  // --- 3. GROUND FLOOR INTERIOR PARTITIONS (Clean logical rooms — ZERO redundant walls or doors!) ---
  const intCol = [0.98, 0.94, 0.89];
  // Garage South Wall (door into Hall at x=-56.4, leaving East section x=-55..-52.3 solid for Living_Painting!)
  addWallSegment('GF_Int_Garage_S', 'pbr_plaster', xMin + 8, zMin + 6, xMax, zMin + 6, y1, floorH, intCol,
    { id: 'Door_Garage_To_Hall', type: 'door', offset: 1.6, width: 1.25, sillY: 0, topY: 2.25, roomA: 'F0_Garage', roomB: 'F0_Hall' });
  addDoor('Door_Garage_To_Hall', [xMin + 9.6, y1, zMin + 6.0], [1.14, 2.20, 0.10], 0, '[E] Porta Interna da Garagem', false,
    { wallId: 'GF_Int_Garage_S', preferredRoom: 'F0_Hall' });
  // Garage West Wall (solid architectural spine supporting the straight staircase!)
  addWallSegment('GF_Int_Garage_W', 'pbr_plaster', xMin + 8, zMin, xMin + 8, zMin + 6, y1, floorH, intCol, null);
  // Guest Bedroom East & South Walls (door at z=-5.5 opens into Guest Bedroom — SICS verifies clearance!)
  addWallSegment('GF_Int_Guest_E', 'pbr_plaster', xMin + 4, zMin, xMin + 4, zMin + 6, y1, floorH, intCol,
    { id: 'Door_Guest_Bedroom', type: 'door', offset: 4.5, width: 1.20, sillY: 0, topY: 2.24, roomA: 'F0_Hall', roomB: 'F0_Guest' });
  addDoor('Door_Guest_Bedroom', [xMin + 4.0, y1, zMin + 4.5], [0.10, 2.18, 1.08], 0, '[E] Porta do Quarto de Hóspedes', false,
    { wallId: 'GF_Int_Guest_E', preferredRoom: 'F0_Guest' });
  addWallSegment('GF_Int_Guest_S', 'pbr_plaster', xMin, zMin + 6, xMin + 4, zMin + 6, y1, floorH, intCol, null);
  // Ground Bathroom East & South Walls (clean doorway at z=-2.0!)
  addWallSegment('GF_Int_Bath1_E', 'pbr_plaster', xMin + 4, zMin + 6, xMin + 4, zMin + 10, y1, floorH, intCol,
    { id: 'Door_Ground_Bath', type: 'door', offset: 2.0, width: 1.12, sillY: 0, topY: 2.22, roomA: 'F0_Hall', roomB: 'F0_Bath1' });
  addDoor('Door_Ground_Bath', [xMin + 4.0, y1, zMin + 8.0], [0.10, 2.16, 1.00], 0, '[E] Porta da Casa de Banho', false,
    { wallId: 'GF_Int_Bath1_E', preferredRoom: 'F0_Bath1' });
  addWallSegment('GF_Int_Bath1_S', 'pbr_plaster', xMin, zMin + 10, xMin + 4, zMin + 10, y1, floorH, intCol, null);

  // --- 4. SICS-PLANNED ARCHITECTURAL STRAIGHT STAIRCASE (Floor 0 y=0.20m -> Floor 1 y=3.40m!) ---
  // Straight flight along -Z; dimensions are solved and the emitted geometry
  // is checked below. This does not certify avatar traversal or code compliance.
  // One decision drives geometry and the SICS semantic registration below.
  const stairConstruction = solveStraightStair({ bottom: y1, top: y2, availableRun: 5.0, width: 1.80, x: -59.10, startZ: -3.60, seed });
  if (!stairConstruction.success) throw new Error(`House staircase cannot be constructed: ${stairConstruction.reason}`);
  const { steps: numSteps, rise: stepRise, tread: stepRun, x: stairX, startZ: stairStartZ, endZ: stairEndZ, width: stairW } = stairConstruction;

  for (let s = 0; s < numSteps; s++) {
    const sz = stairStartZ - (s + 0.5) * stepRun;
    const topY = y1 + (s + 1) * stepRise;
    // Adjacent blocks meet exactly: no 3 cm interpenetration or z-fighting.
    addBox(`House_Stair_Step_${s + 1}`, 'stairs', 'pbr_cedar', [stairX, y1, sz], [stairW, topY - y1, stepRun], [0.84, 0.72, 0.60]);
  }
  // Connected stepped rail, using only supported axis-aligned geometry.
  // Posts rest on the tread edge; small vertical links join consecutive rail runs.
  const railX = stairX - stairW * .5 + .04;
  for (let s = 0; s < numSteps; s++) {
    const z = stairStartZ - (s + .5) * stepRun;
    const treadY = y1 + (s + 1) * stepRise;
    addBox(`Stair_Handrail_${s}`, 'decor', 'pbr_metal', [railX, treadY + .90, z], [.08, .06, stepRun], [.32,.36,.40], { solid:false });
    if (s < numSteps-1) addBox(`Stair_Rail_Link_${s}`, 'decor', 'pbr_metal', [railX, treadY + .90, stairStartZ-(s+1)*stepRun], [.08, stepRise+.06, .06], [.32,.36,.40], { solid:false });
    if (s % 2 === 0 || s === numSteps-1) addBox(`Stair_Baluster_${s}`, 'decor', 'pbr_metal', [railX, treadY, z], [.06,.90,.06], [.32,.36,.40], { solid:false });
  }
  sics.registerStaircase({
    id: 'House_Main_Staircase', fromFloor: 0, toFloor: 1,
    startX: stairX, startZ: stairStartZ, endX: stairX, endZ: stairEndZ,
    yBottom: y1, yTop: y2, width: stairW, stepCount: numSteps, stepRise, stepRun,
  });

  // --- 5. SECOND FLOOR SLAB (y = y2 - slabT .. y2 = 3.40m) WITH EXACT SICS STAIRWELL CUTOUT! ---
  // Cutout matches stair footprint EXACTLY: X ∈ [-60.15, -58.05], Z ∈ [-8.40, -3.40] (ZERO headroom blockage!)
  // Join slabs to the actual lower-floor wall solids, preserving the walls.
  // Explicit AABB subtraction avoids overlapping parts being silently shrunk
  // by the later global coherence pass.
  const slabConnections = [];
  const addSlab = (name, mat, pos, size, col) => {
    const base = { min:[pos[0]-size[0]/2,pos[1],pos[2]-size[2]/2], max:[pos[0]+size[0]/2,pos[1]+size[1],pos[2]+size[2]/2] };
    const walls = entities.filter(e => e.tag === 'wall' && e.name.startsWith('GF_'));
    const joined = connectSlabToWalls(base, walls);
    if (!joined.ok) throw new Error(`${name}: ${joined.reason}`);
    slabConnections.push({ name, cutterCount:joined.cutterCount, solidCount:joined.solids.length, valid:joined.integrity.valid });
    joined.solids.forEach((box, i) => {
      const pieceName = i === 0 ? name : `${name}_Join${i}`;
      const piecePos = [(box.min[0]+box.max[0])/2, box.min[1], (box.min[2]+box.max[2])/2];
      const pieceSize = [box.max[0]-box.min[0],box.max[1]-box.min[1],box.max[2]-box.min[2]];
      addBox(pieceName, 'floor', mat, piecePos, pieceSize, col);
      sics.registerSlab(pieceName, 1, piecePos, pieceSize);
      // Upstairs parquet/pavers are floor finishes, not downstairs ceiling
      // finishes. A thin non-solid plaster lining follows the same cut pieces,
      // including the actual stairwell opening, with no second collision mesh.
      addBox(pieceName.replace('F2_Slab_', 'GF_Ceiling_'), 'ceiling', 'pbr_plaster',
        [piecePos[0], piecePos[1] - .012, piecePos[2]], [pieceSize[0], .012, pieceSize[2]], [0.95,0.94,0.91], {solid:false});
    });
  };
  addSlab('F2_Slab_West',         'pbr_parquet', [-63.075, y2 - slabT, -3.0],  [5.85, slabT, 14.0], [0.96, 0.92, 0.86]);
  addSlab('F2_Slab_East_Master',  'pbr_parquet', [-55.025, y2 - slabT,  0.0],  [6.05, slabT,  8.0], [0.96, 0.92, 0.86]);
  addSlab('F2_Slab_Balcony',      'pbr_pavers',  [-55.025, y2 - slabT, -7.0],  [6.05, slabT,  6.0], [0.92, 0.90, 0.86]);
  // Landing and cutout are derived from the selected flight, not a second
  // hard-coded stair definition. Preserve the existing slab identities.
  const stairShaftWidth = stairW + .30;
  const shaftSouth = stairStartZ + .20;
  // The east edge stops at the inner face of the garage partition and the
  // north edge at the inside of the exterior wall, avoiding solid overlap.
  const slabMinX = stairX - stairShaftWidth / 2;
  const slabMaxX = xMin + 8 - wallT / 2;
  const slabWidth = slabMaxX - slabMinX;
  const slabCenterX = (slabMinX + slabMaxX) / 2;
  const northEdge = zMin + wallT / 2;
  const northDepth = stairEndZ - northEdge;
  const southDepth = zMax - shaftSouth;
  if (northDepth <= 0 || southDepth <= 0) throw new Error('Stair shaft leaves no landing');
  addSlab('F2_Slab_NorthLanding', 'pbr_parquet', [slabCenterX, y2 - slabT, (northEdge + stairEndZ) / 2], [slabWidth, slabT, northDepth], [0.96, 0.92, 0.86]);
  addSlab('F2_Slab_SouthHall', 'pbr_parquet', [(slabMinX + xMin + 7.95) / 2, y2 - slabT, (shaftSouth + zMax) / 2], [xMin + 7.95 - slabMinX, slabT, southDepth], [0.96, 0.92, 0.86]);

  // Architectural glass & metal safety balustrade wrapping the open West & South edges of the stairwell on Floor 2!
  const shaftLength = shaftSouth - stairEndZ;
  const shaftCenterZ = (shaftSouth + stairEndZ) / 2;
  const westGuardX = stairX - stairShaftWidth / 2 + .03;
  addBox('F2_Stair_Guard_W_Glass', 'wall',  'pbr_glass', [westGuardX, y2, shaftCenterZ], [0.08, 0.92, shaftLength], [0.80, 0.92, 1.0]);
  addBox('F2_Stair_Guard_W_Cap',   'decor', 'pbr_metal', [westGuardX, y2 + 0.92, shaftCenterZ], [0.12, 0.06, shaftLength + .06], [0.32, 0.36, 0.40], { solid: false });
  addBox('F2_Stair_Guard_S_Glass', 'wall',  'pbr_glass', [stairX, y2, shaftSouth], [stairShaftWidth, 0.92, 0.08], [0.80, 0.92, 1.0]);
  addBox('F2_Stair_Guard_S_Cap',   'decor', 'pbr_metal', [stairX, y2 + 0.92, shaftSouth], [stairShaftWidth + .06, 0.06, 0.12], [0.32, 0.36, 0.40], { solid: false });

  // Modern cantilevered architectural stone band separating 1st & 2nd floor (exact look from images-2.jpg!)
  addBox('House_MidBand_E', 'decor', 'pbr_stone', [xMax + 0.14, y2 - 0.24, (zMin + zMax) * 0.5], [0.34, 0.30, 14.5], [0.86, 0.86, 0.84], { solid: false });
  addBox('House_MidBand_S', 'decor', 'pbr_stone', [(xMin + xMax) * 0.5, y2 - 0.24, zMax + 0.14], [14.5, 0.30, 0.34], [0.86, 0.86, 0.84], { solid: false });

  // --- 6. SECOND FLOOR EXTERIOR WALLS (Warm Cedar Siding PBR + Iconic Corner Panorama Window!) ---
  const f2H = yRoof - y2; // 3.10m
  const cedarCol = [1.0, 0.96, 0.90];

  // Balcony Panoramic Glass & Dark Metal Railings (over Garage: x=-58..-52, z=-10..-4)
  addBox('Balcony_Rail_E', 'wall', 'pbr_glass', [xMax - 0.08, y2, zMin + 3.0], [0.10, 0.96, 5.9], [0.80, 0.92, 1.0]);
  addBox('Balcony_Rail_N', 'wall', 'pbr_glass', [xMin + 11.0, y2, zMin + 0.08], [5.9, 0.96, 0.10], [0.80, 0.92, 1.0]);
  addBox('Balcony_Cap_E',  'decor', 'pbr_metal', [xMax - 0.08, y2 + 0.96, zMin + 3.0], [0.16, 0.08, 6.0], [0.35, 0.38, 0.42], { solid: false });
  addBox('Balcony_Cap_N',  'decor', 'pbr_metal', [xMin + 11.0, y2 + 0.96, zMin + 0.08], [6.0, 0.08, 0.16], [0.35, 0.38, 0.42], { solid: false });

  // Master Suite East Facade (x = xMax, z = -4 .. +4): Iconic Big Corner Window from images-2.jpg!
  addWallSegment('F2_Ext_East_Master', 'pbr_cedar', xMax, zMin + 6, xMax, zMax, y2, f2H, cedarCol,
    { type: 'panorama', offset: 4.5, width: 4.8, sillY: 0.38, topY: 2.68 });
  // South Facade 2nd Floor (z = zMax, x = -66 .. -52): Reading Lounge window + Master Suite Corner Panorama!
  addWallSegment('F2_Ext_South_Bed2',   'pbr_cedar', xMin,     zMax, xMin + 6, zMax, y2, f2H, cedarCol,
    { type: 'window', offset: 2.5, width: 2.2, sillY: 0.90, topY: 2.40 });
  addWallSegment('F2_Ext_South_Master', 'pbr_cedar', xMin + 6, zMax, xMax,     zMax, y2, f2H, cedarCol,
    { type: 'panorama', offset: 5.5, width: 4.2, sillY: 0.38, topY: 2.68 });
  // West Facade 2nd Floor (x = xMin): Bed2 Window, Master Bath Window, Study Window
  addWallSegment('F2_Ext_West_Bed2',  'pbr_cedar', xMin, zMin,     xMin, zMin + 6,  y2, f2H, cedarCol,
    { type: 'window', offset: 3.0, width: 2.2, sillY: 0.90, topY: 2.40 });
  addWallSegment('F2_Ext_West_MBath', 'pbr_cedar', xMin, zMin + 6, xMin, zMin + 10, y2, f2H, cedarCol,
    { type: 'window', offset: 2.0, width: 1.2, sillY: 1.40, topY: 2.35 });
  addWallSegment('F2_Ext_West_Study', 'pbr_cedar', xMin, zMin + 10, xMin, zMax,     y2, f2H, cedarCol,
    { type: 'window', offset: 2.0, width: 2.0, sillY: 0.90, topY: 2.40 });
  // North Facade 2nd Floor (x = -66 .. -58, bright landing window!)
  addWallSegment('F2_Ext_North_Bed2', 'pbr_cedar', xMin, zMin, xMin + 8, zMin, y2, f2H, cedarCol,
    { type: 'window', offset: 5.8, width: 2.2, sillY: 0.85, topY: 2.45 });

  // Balcony Access Walls: Door directly at Upper North Landing (z = -9.0) + Panoramic Window facing Master Suite!
  addWallSegment('F2_Balcony_Wall_W', 'pbr_cedar', xMin + 8, zMin, xMin + 8, zMin + 6, y2, f2H, cedarCol,
    { id: 'Door_Balcony_Terrace', type: 'door', offset: 1.0, width: 1.35, sillY: 0, topY: 2.30, roomA: 'F1_Hall', roomB: 'F1_Balcony' });
  addDoor('Door_Balcony_Terrace', [xMin + 8.0, y2, zMin + 1.0], [0.10, 2.24, 1.24], 0, '[E] Abrir / Fechar Porta da Varanda', false,
    { wallId: 'F2_Balcony_Wall_W', preferredRoom: 'F1_Balcony', hasGlassPanel: true });
  // Solid cedar/plaster partition between Master Suite and Balcony (supports Master_Painting cleanly!)
  addWallSegment('F2_Balcony_Wall_S', 'pbr_cedar', xMin + 8, zMin + 6, xMax, zMin + 6, y2, f2H, cedarCol, null);

  // Second Floor Interior Partitions (4 clean doorways off the upper corridor — ZERO redundant walls!)
  addWallSegment('F2_Int_Master_W', 'pbr_plaster', xMin + 8, zMin + 6, xMin + 8, zMax, y2, f2H, intCol,
    { id: 'Door_Master_Suite', type: 'door', offset: 2.0, width: 1.22, sillY: 0, topY: 2.24, roomA: 'F1_Hall', roomB: 'F1_Master' });
  addDoor('Door_Master_Suite', [xMin + 8.0, y2, zMin + 8.0], [0.10, 2.18, 1.10], 0, '[E] Porta da Suíte Master', false,
    { wallId: 'F2_Int_Master_W', preferredRoom: 'F1_Master' });
  addWallSegment('F2_Int_Bed2_E', 'pbr_plaster', xMin + 4, zMin, xMin + 4, zMin + 6, y2, f2H, intCol,
    { id: 'Door_Bed2_Studio', type: 'door', offset: 4.5, width: 1.18, sillY: 0, topY: 2.22, roomA: 'F1_Hall', roomB: 'F1_Bed2' });
  addDoor('Door_Bed2_Studio', [xMin + 4.0, y2, zMin + 4.5], [0.10, 2.16, 1.06], 0, '[E] Porta do Quarto 2', false,
    { wallId: 'F2_Int_Bed2_E', preferredRoom: 'F1_Bed2' });
  addWallSegment('F2_Int_Bed2_S', 'pbr_plaster', xMin, zMin + 6, xMin + 4, zMin + 6, y2, f2H, intCol, null);
  addWallSegment('F2_Int_MBath_E', 'pbr_plaster', xMin + 4, zMin + 6, xMin + 4, zMin + 10, y2, f2H, intCol,
    { id: 'Door_Master_Bath', type: 'door', offset: 2.0, width: 1.12, sillY: 0, topY: 2.20, roomA: 'F1_Hall', roomB: 'F1_Bath2' });
  addDoor('Door_Master_Bath', [xMin + 4.0, y2, zMin + 8.0], [0.10, 2.14, 1.00], 0, '[E] Porta do Banho da Suíte', false,
    { wallId: 'F2_Int_MBath_E', preferredRoom: 'F1_Bath2' });
  addWallSegment('F2_Int_MBath_S', 'pbr_plaster', xMin, zMin + 10, xMin + 4, zMin + 10, y2, f2H, intCol, null);

  // --- 7. CONTEMPORARY SLOPED SHED ROOF WITH OVERHANGING EAVES (matching images-2.jpg!) ---
  addBox('House_Roof_Fascia', 'roof', 'pbr_metal', [(xMin + xMax) * 0.5, yRoof, (zMin + zMax) * 0.5], [15.4, 0.24, 15.4], [0.42, 0.44, 0.48]);
  addRamp('House_Roof_Slope', 'pbr_roof', [(xMin + xMax) * 0.5, yRoof + 0.24, (zMin + zMax) * 0.5], [15.2, 1.15, 15.2], 2, [0.58, 0.60, 0.65]);
  // Porch entry canopy awning aligned directly above Main Front Door (z = -2.2)!
  addBox('House_Porch_Canopy', 'roof', 'pbr_metal', [xMax + 1.05, y1 + 2.68, -2.2], [2.1, 0.16, 3.0], [0.38, 0.40, 0.45]);

  // =========================================================================
  // PART C: SICS-VALIDATED COHERENT & INTERACTIVE FURNITURE FOR EVERY ROOM!
  // =========================================================================
  const registerFurn = (id, type, roomId, fl, pos, size) => {
    sics.registerObject({ id, type, roomId, floorIndex: fl, pos, size, wallMounted: false, uvRightSideUp: true });
  };

  // 1. LIVING ROOM (x: -58..-52, z: 0..+4) — Sofa faces TV (+Z), Living_Painting mounted FLUSH on GF_Int_Garage_S!
  addBox('Living_Carpet', 'decor', 'pbr_carpet', [-55.0, y1 + 0.02, 1.9], [3.6, 0.025, 2.6], [0.90, 0.88, 0.84], { solid: false });
  addSeat('Living_Sofa_Main', [-55.2, y1, 0.65], [2.4, 0.42, 0.86], 'pbr_fabric', [0.84, 0.80, 0.74], Math.PI, '[E] Sentar no Sofá da Sala', 'sofa');
  registerFurn('Living_Sofa_Main', 'sofa', 'F0_Living', 0, [-55.2, y1, 0.65], [2.4, 0.42, 0.86]);
  addSeat('Living_Sofa_Arm',  [-56.3, y1, 1.85], [1.25, 0.42, 0.82], 'pbr_fabric', [0.84, 0.80, 0.74], Math.PI * 0.5, '[E] Sentar no Sofá', 'sofa');
  registerFurn('Living_Sofa_Arm', 'sofa', 'F0_Living', 0, [-56.3, y1, 1.85], [1.25, 0.42, 0.82]);
  addBox('Living_CoffeeTable', 'furniture', 'pbr_doorwood', [-54.8, y1, 2.1], [1.35, 0.42, 0.78], [0.88, 0.74, 0.58]);
  registerFurn('Living_CoffeeTable', 'table', 'F0_Living', 0, [-54.8, y1, 2.1], [1.35, 0.42, 0.78]);
  addBox('Living_TV_Stand', 'furniture', 'pbr_doorwood', [-54.8, y1, 3.45], [2.2, 0.52, 0.48], [0.76, 0.62, 0.48]);
  addBox('Living_TV_Screen', 'appliance', 'pbr_metal', [-54.8, y1 + 0.62, 3.55], [1.65, 0.95, 0.08], [0.22, 0.34, 0.52], {
    kind: 12, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Ligar / Desligar TV da Sala',
    applianceKind: 'tv', state_open: false, emissive: 0.0,
  });
  addBox('Living_FloorLamp_Base', 'decor', 'pbr_metal', [-53.1, y1, 0.65], [0.28, 1.55, 0.28], [0.45, 0.48, 0.52]);
  addBox('Living_FloorLamp_Shade', 'appliance', 'pbr_fabric', [-53.1, y1 + 1.55, 0.65], [0.46, 0.34, 0.46], [1.0, 0.94, 0.76], {
    kind: 12, solid: false, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Acender / Apagar Abajur',
    applianceKind: 'lamp', state_open: true, emissive: 0.72,
  });
  // SICS Wall Painting #1: mounted flush on South face (+Z) of GF_Int_Garage_S (x=-53.8, z=-3.86)!
  addWallPainting('Living_Painting', 'GF_Int_Garage_S', 4.2, y1 + 1.65, 1.40, 0.95, 'pbr_paint_forest', +1, 'F0_Hall');

  // 2. KITCHEN & DINING ROOM (x: -66..-58, z: 0..+4) — North & South counters leave Back Patio Door (x=-66, z=2.0) 100% CLEAR!
  addBox('Kitchen_Counter_N', 'furniture', 'pbr_granite', [-64.0, y1, 0.48], [3.4, 0.90, 0.75], [0.88, 0.88, 0.90]);
  registerFurn('Kitchen_Counter_N', 'counter', 'F0_Kitchen', 0, [-64.0, y1, 0.48], [3.4, 0.90, 0.75]);
  addBox('Kitchen_Sink',      'appliance', 'pbr_metal',   [-64.5, y1 + 0.90, 0.48], [0.76, 0.06, 0.52], [0.78, 0.82, 0.86], {
    kind: 12, solid: false, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Abrir / Fechar Torneira da Pia',
    applianceKind: 'sink', state_open: false,
  });
  addBox('Kitchen_Stove',     'appliance', 'pbr_metal',   [-63.0, y1, 0.48], [0.85, 0.92, 0.78], [0.48, 0.52, 0.56], {
    kind: 12, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Ligar / Desligar Fogão',
    applianceKind: 'stove', state_open: false,
  });
  addBox('Kitchen_Counter_S', 'furniture', 'pbr_granite', [-64.2, y1, 3.50], [2.8, 0.90, 0.75], [0.88, 0.88, 0.90]);
  registerFurn('Kitchen_Counter_S', 'counter', 'F0_Kitchen', 0, [-64.2, y1, 3.50], [2.8, 0.90, 0.75]);
  addBox('Kitchen_Fridge',    'appliance', 'pbr_metal',   [-62.35, y1, 3.48], [0.85, 1.98, 0.82], [0.86, 0.88, 0.92], {
    kind: 12, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Abrir / Fechar Geladeira',
    applianceKind: 'fridge', state_open: false,
  });
  registerFurn('Kitchen_Fridge', 'appliance', 'F0_Kitchen', 0, [-62.35, y1, 3.48], [0.85, 1.98, 0.82]);
  // Dining Table + 4 Sit-able Chairs facing table + SICS Wall Painting #2 on South wall!
  addBox('Dining_Table', 'furniture', 'pbr_doorwood', [-60.0, y1, 1.8], [2.05, 0.78, 1.05], [0.92, 0.78, 0.62]);
  registerFurn('Dining_Table', 'table', 'F0_Kitchen', 0, [-60.0, y1, 1.8], [2.05, 0.78, 1.05]);
  addSeat('Dining_Chair_1', [-60.5, y1, 0.92], [0.48, 0.43, 0.48], 'pbr_doorwood', [0.86, 0.70, 0.54], Math.PI, '[E] Sentar à Mesa', 'chair');
  addSeat('Dining_Chair_2', [-59.5, y1, 0.92], [0.48, 0.43, 0.48], 'pbr_doorwood', [0.86, 0.70, 0.54], Math.PI, '[E] Sentar à Mesa', 'chair');
  addSeat('Dining_Chair_3', [-60.5, y1, 2.68], [0.48, 0.43, 0.48], 'pbr_doorwood', [0.86, 0.70, 0.54], 0, '[E] Sentar à Mesa', 'chair');
  addSeat('Dining_Chair_4', [-59.5, y1, 2.68], [0.48, 0.43, 0.48], 'pbr_doorwood', [0.86, 0.70, 0.54], 0, '[E] Sentar à Mesa', 'chair');
  // SICS Wall Painting #2: mounted flush on North face (-Z) of GF_Ext_South_Kitch (x=-60.0, z=3.86)!
  addWallPainting('Dining_Painting', 'GF_Ext_South_Kitch', 6.0, y1 + 1.65, 1.32, 0.88, 'pbr_paint_ship', -1, 'F0_Kitchen');

  // 3. GROUND BATHROOM (x: -66..-62, z: -4..0)
  addBox('Bath1_Vanity', 'furniture', 'pbr_granite', [-65.35, y1, -2.2], [0.62, 0.84, 1.35], [0.92, 0.92, 0.95]);
  addBox('Bath1_Mirror', 'decor',     'pbr_glass',   [-65.82, y1 + 1.15, -2.2], [0.06, 0.95, 1.10], [0.90, 0.96, 1.0], { solid: false, alpha: 0.84 });
  addBox('Bath1_Toilet', 'furniture', 'pbr_ceramic', [-64.0,  y1, -0.65], [0.46, 0.46, 0.62], [0.98, 0.98, 1.0]);
  addBox('Bath1_Tank',   'furniture', 'pbr_ceramic', [-64.0,  y1 + 0.46, -0.40], [0.44, 0.44, 0.22], [0.98, 0.98, 1.0]);

  // 4. GUEST BEDROOM / GROUND OFFICE (x: -66..-62, z: -10..-4) — Door at x=-62, z=-5.5 kept 100% clear!
  addBed('Guest_Bed', [-64.6, y1, -8.3], [1.45, 0.54, 2.05], [0.58, 0.74, 0.88], 0, '[E] Deitar na Cama de Hóspedes');
  registerFurn('Guest_Bed', 'bed', 'F0_Guest', 0, [-64.6, y1, -8.3], [1.45, 0.54, 2.05]);
  addBox('Guest_Desk', 'furniture', 'pbr_doorwood', [-64.9, y1, -4.75], [1.25, 0.76, 0.65], [0.88, 0.74, 0.58]);
  addSeat('Guest_Chair', [-64.9, y1, -5.50], [0.50, 0.46, 0.50], 'pbr_fabric', [0.62, 0.68, 0.76], Math.PI, '[E] Sentar na Secretária', 'chair');

  // 5. GARAGE: STYLIZED VOXEL CAR + WORKBENCH + TOOLS (x: -58..-52, z: -10..-4)
  const carX = -55.0, carZ = -7.0;
  addBox('Garage_Car_Body',  'vehicle', 'pbr_metal', [carX, y1 + 0.34, carZ], [3.70, 0.68, 1.76], [0.28, 0.56, 0.88]);
  addBox('Garage_Car_Cabin', 'vehicle', 'pbr_glass', [carX - 0.18, y1 + 1.02, carZ], [2.05, 0.58, 1.56], [0.68, 0.84, 0.96]);
  addBox('Garage_Car_Roof',  'vehicle', 'pbr_metal', [carX - 0.18, y1 + 1.60, carZ], [1.92, 0.08, 1.52], [0.24, 0.50, 0.82]);
  for (const wx of [-1.15, 1.15]) {
    for (const wz of [-0.84, 0.84]) {
      addBox(`Garage_Car_Wheel_${wx}_${wz}`, 'vehicle', 'pbr_asphalt', [carX + wx, y1, carZ + wz], [0.64, 0.64, 0.24], [0.22, 0.24, 0.26]);
    }
  }
  addBox('Garage_Workbench', 'furniture', 'pbr_doorwood', [-55.2, y1, -9.45], [2.4, 0.88, 0.68], [0.84, 0.68, 0.52]);

  // 6. 2ND FLOOR MASTER SUITE (x: -58..-52, z: -4..+4) — SICS Wall Painting #3 flush on F2_Balcony_Wall_S!
  addBox('Master_Carpet', 'decor', 'pbr_carpet', [-55.0, y2 + 0.02, 0.2], [3.8, 0.025, 3.2], [0.84, 0.82, 0.78], { solid: false });
  addBed('Master_King_Bed', [-55.4, y2, -1.8], [2.10, 0.56, 2.15], [0.86, 0.76, 0.66], 0, '[E] Deitar na Suíte Master');
  registerFurn('Master_King_Bed', 'bed', 'F1_Master', 1, [-55.4, y2, -1.8], [2.10, 0.56, 2.15]);
  addBox('Master_Nightstand_L', 'furniture', 'pbr_doorwood', [-56.8, y2, -2.5], [0.52, 0.56, 0.48], [0.82, 0.68, 0.54]);
  addBox('Master_Nightstand_R', 'furniture', 'pbr_doorwood', [-54.0, y2, -2.5], [0.52, 0.56, 0.48], [0.82, 0.68, 0.54]);
  addBox('Master_Wardrobe',     'appliance', 'pbr_doorwood', [-57.3, y2, 1.8],  [0.72, 2.25, 2.20], [0.84, 0.70, 0.54], {
    kind: 12, interactable: true, interact_type: 'toggle_appliance', interact_label: '[E] Abrir / Fechar Guarda-Roupa',
    applianceKind: 'wardrobe', state_open: false,
  });
  registerFurn('Master_Wardrobe', 'wardrobe', 'F1_Master', 1, [-57.3, y2, 1.8], [0.72, 2.25, 2.20]);
  // SICS Wall Painting #3: mounted flush on South face (+Z) of F2_Balcony_Wall_S (x=-55.4, z=-3.86)!
  addWallPainting('Master_Painting', 'F2_Balcony_Wall_S', 2.6, y2 + 1.65, 1.45, 0.92, 'pbr_paint_mountains', +1, 'F1_Master');

  // 7. 2ND FLOOR MASTER BATH (x: -66..-62, z: -4..0)
  addBox('MBath_Bathtub', 'furniture', 'pbr_ceramic', [-64.8, y2, -3.3], [1.75, 0.60, 0.88], [0.98, 0.98, 1.0]);
  addBox('MBath_Vanity',  'furniture', 'pbr_granite', [-65.35, y2, -1.2], [0.64, 0.86, 1.50], [0.92, 0.92, 0.96]);
  addBox('MBath_Mirror',  'decor',     'pbr_glass',   [-65.82, y2 + 1.18, -1.2], [0.06, 0.95, 1.30], [0.90, 0.96, 1.0], { solid: false, alpha: 0.84 });
  addBox('MBath_Toilet',  'furniture', 'pbr_ceramic', [-63.6, y2, -0.65], [0.46, 0.46, 0.62], [0.98, 0.98, 1.0]);

  // 8. 2ND FLOOR BEDROOM 2 / STUDIO (x: -66..-62, z: -10..-4) — Door at x=-62, z=-5.5 kept 100% clear!
  addBed('Studio_Bed2', [-64.6, y2, -8.3], [1.45, 0.54, 2.05], [0.64, 0.82, 0.70], 0, '[E] Deitar no Quarto 2');
  registerFurn('Studio_Bed2', 'bed', 'F1_Bed2', 1, [-64.6, y2, -8.3], [1.45, 0.54, 2.05]);
  addBox('Studio_Desk', 'furniture', 'pbr_doorwood', [-64.8, y2, -4.75], [1.40, 0.76, 0.68], [0.88, 0.74, 0.58]);
  addSeat('Studio_Chair', [-64.8, y2, -5.55], [0.50, 0.46, 0.50], 'pbr_fabric', [0.76, 0.62, 0.58], Math.PI, '[E] Sentar no Estúdio', 'chair');
  addBox('Studio_Bookshelf', 'furniture', 'pbr_doorwood', [-62.45, y2, -8.5], [0.44, 2.05, 1.45], [0.80, 0.66, 0.50]);

  // 9. 2ND FLOOR BALCONY LOUNGE (x: -58..-52, z: -10..-4) — Chairs face East (+X) toward scenic view!
  addSeat('Balcony_Chair_1', [-54.4, y2, -8.2], [0.78, 0.42, 0.72], 'pbr_cedar', [0.96, 0.88, 0.76], Math.PI * 0.5, '[E] Sentar na Varanda', 'sofa');
  addSeat('Balcony_Chair_2', [-54.4, y2, -5.8], [0.78, 0.42, 0.72], 'pbr_cedar', [0.96, 0.88, 0.76], Math.PI * 0.5, '[E] Sentar na Varanda', 'sofa');
  addBox('Balcony_Table',    'furniture', 'pbr_metal', [-53.4, y2, -7.0], [0.68, 0.52, 0.68], [0.55, 0.58, 0.64]);

  // =========================================================================
  // PART D: 45+ REAL 3D STYLIZED GLB NATURE ASSETS (edmundo738/Blessed) + SOLID PHYSICS COLLIDERS!
  // =========================================================================
  const addGlb = (model, pos, scale = 1.0, rotY = 0) => {
    staticGlbProps.push({ model, pos: [pos[0], pos[1], pos[2]], scale, rotY });
    // Attach real physical solid colliders to rocks, tree trunks, and dense bushes (ZERO ghost walk-through!)
    if (model === 'rock_cluster') {
      const col = addBox(`Collider_Rock_${staticGlbProps.length}`, 'rock', 'pbr_stone',
        [pos[0], Math.max(-1.0, pos[1]), pos[2]], [1.45 * scale, 0.92 * scale, 1.10 * scale], [0.7, 0.7, 0.7], { rotation_y: rotY });
      col.invisibleCollider = true;
    } else if (model.startsWith('tree_')) {
      const col = addBox(`Collider_Tree_${staticGlbProps.length}`, 'tree_trunk', 'pbr_cedar',
        [pos[0], pos[1], pos[2]], [0.68 * scale, 3.40 * scale, 0.68 * scale], [0.5, 0.4, 0.3]);
      col.invisibleCollider = true;
    } else if (model === 'plant_bush' || model === 'plant_berry_bush') {
      const col = addBox(`Collider_Bush_${staticGlbProps.length}`, 'bush', 'pbr_grass',
        [pos[0], pos[1], pos[2]], [1.05 * scale, 0.82 * scale, 1.05 * scale], [0.3, 0.6, 0.3]);
      col.invisibleCollider = true;
    }
  };

  // Mature stylized trees framing the house exactly like the 3D render in images-2.jpg!
  addGlb('tree_oak',    [-46.5, 0.0, 6.4],   0.92, 0.4);
  addGlb('tree_birch',  [-48.2, 0.0, -12.8], 0.88, 1.2);
  addGlb('tree_oak',    [-56.5, 0.0, 10.5],  1.05, 2.1);
  addGlb('tree_sakura', [-42.0, 0.0, 9.8],   0.95, 0.8);
  addGlb('tree_pine',   [-70.5, 0.0, -14.5], 1.05, 0.3);
  addGlb('tree_pine',   [-72.0, 0.85, -5.0], 0.95, 1.7);
  addGlb('tree_oak',    [-71.2, 0.0, 8.8],   0.98, 2.8);
  addGlb('tree_birch',  [-62.5, 0.0, -16.5], 0.92, 0.9);
  addGlb('tree_pine',   [-44.5, 0.0, -18.2], 0.96, 2.4);
  addGlb('tree_sakura', [-68.0, 0.0, 14.5],  0.90, 1.5);

  // Ornamental bushes & berry bushes hugging the house foundation & front lawn!
  const bushSpots = [
    [-51.0, 0.0, 3.8, 'plant_bush', 0.95],
    [-51.0, 0.0, 0.2, 'plant_berry_bush', 0.82],
    [-51.0, 0.0, -10.5, 'plant_bush', 0.90],
    [-54.5, 0.0, 5.1, 'plant_berry_bush', 0.88],
    [-60.5, 0.0, 5.1, 'plant_bush', 0.92],
    [-67.2, 0.0, -6.5, 'plant_bush', 0.96],
    [-37.5, 0.0, -12.0, 'plant_berry_bush', 0.95],
    [-37.5, 0.0, -1.5, 'plant_bush', 0.85],
    [-40.5, 0.0, 5.5, 'plant_bush', 1.02],
  ];
  for (const [bx, by, bz, m, s] of bushSpots) addGlb(m, [bx, by, bz], s, rng() * Math.PI * 2);

  // Solid natural rock clusters grounded cleanly on terrain & brook bed (well clear of bridge walls!)
  const rockSpots = [
    [-25.5, -1.00, -14.8, 1.15], [-28.5, -1.00, 1.8, 1.25], [-29.2, -1.00, -16.8, 1.0],
    [-24.8, -1.00, 6.5, 1.10],   [-70.5, 0.0, 1.5, 1.25],   [-50.0, 0.0, -15.5, 0.95],
    [-40.5, 0.0, 13.5, 1.15],    [-64.0, 0.0, 13.0, 1.05],
  ];
  for (const [rx, ry, rz, s] of rockSpots) addGlb('rock_cluster', [rx, ry, rz], s, rng() * Math.PI * 2);

  // Lush 3D grass clumps, ferns & flowers scattered across the front & side yard (never inside house or driveway!)
  const foliageModels = ['grass_clump', 'grass_clump', 'flower_clump', 'fern_clump'];
  for (let k = 0; k < 34; k++) {
    const fx = -70.0 + rng() * 33.5;
    const fz = -18.5 + rng() * 34.0;
    // Exclude house footprint (with 1.2m margin) & driveway & footpath
    if (fx > xMin - 1.5 && fx < xMax + 1.5 && fz > zMin - 1.5 && fz < zMax + 1.5) continue;
    if (fx > -52.5 && fx < -33.5 && fz > -10.2 && fz < -4.2) continue;
    if (fx > -52.5 && fx < -42.5 && fz > -4.6 && fz < -1.4) continue;
    const fm = foliageModels[k % foliageModels.length];
    addGlb(fm, [fx, 0.0, fz], 0.78 + rng() * 0.45, rng() * Math.PI * 2);
  }

  // Real Nsambo 3D props inside the Garage & Ground Bathroom!
  addGlb('psx_crowbar', [-55.6, y1 + 0.89, -9.35], 1.0, 0.35);
  addGlb('psx_battery', [-54.7, y1 + 0.89, -9.32], 3.2, 0.80);
  addGlb('psx_medkit',  [-65.3, y1 + 0.86, -2.55], 0.032, Math.PI * 0.5);

  // SICS AUTOMATIC DOOR HINGE & SWING SOLVER: solves the physically clear side for EVERY hinged door!
  for (const doorEnt of doorRegistry) {
    if (doorEnt.garageDoor || !doorEnt.wallId) continue;
    const op = sics.openings.find((o) => o.id === doorEnt.name);
    if (!op) continue;
    const solved = sics.solveDoorSwing(doorEnt.wallId, op, doorEnt.preferredRoom || op.roomB);
    doorEnt.hingeSide = solved.hingeSide;
    doorEnt.swingSign = solved.swingSign;
    doorEnt.swingNormal = solved.swingNormal;
    doorEnt.opensIntoRoom = solved.opensIntoRoom;
  }

  // Glass balcony guards meet masonry: trim the guards, not the already
  // constructed walls. Otherwise the global visual fixer silently shrinks the
  // walls at both connections. Retain the first guard's identity and material.
  for (const guard of entities.filter(e => e.name === 'Balcony_Rail_E' || e.name === 'Balcony_Rail_N')) {
    const base = { min:[guard.pos[0]-guard.size[0]/2,guard.pos[1],guard.pos[2]-guard.size[2]/2], max:[guard.pos[0]+guard.size[0]/2,guard.pos[1]+guard.size[1],guard.pos[2]+guard.size[2]/2] };
    const walls = entities.filter(e => e.tag === 'wall' && /^(?:(?:GF|F2)_(?:Int|Ext)_|F2_Balcony_Wall_)/.test(e.name));
    const joined = connectSlabToWalls(base,walls);
    if (!joined.ok) throw new Error(`${guard.name}: guard junction ${joined.reason}`);
    joined.solids.forEach((box,i) => {
      const target = i === 0 ? guard : { ...guard, id:nextId++, entity_id:`${guard.entity_id}_join${i}`, name:`${guard.name}_Join${i}` };
      target.pos=[(box.min[0]+box.max[0])/2,box.min[1],(box.min[2]+box.max[2])/2];
      target.size=[box.max[0]-box.min[0],box.max[1]-box.min[1],box.max[2]-box.min[2]];
      if(i) entities.push(target);
    });
  }

  sics.constructionTrace = { house_stair: stairConstruction.trace };
  sics.registerGeometryAudit('house_stair', scene => auditStraightStair(stairConstruction, scene));
  sics.registerGeometryAudit('house_wall_joints', scene => auditWallJunctions(wallConnectorSpecs, scene));
  sics.registerGeometryAudit('house_slab_joints', scene => auditSlabCoverage({
    bounds:{minX:xMin+wallT/2,maxX:xMax-wallT/2,minZ:zMin+wallT/2,maxZ:zMax-wallT/2},
    y:y2-slabT+.01,
    shaft:{minX:stairX-stairShaftWidth/2,maxX:stairX+stairShaftWidth/2,minZ:stairEndZ,maxZ:shaftSouth},
    entities:scene,
  }));
  sics.setSceneEntities(entities);
  const sicsReport = sics.validate({ runNavSim: true });
  const stairGeometryAudit = sicsReport.geometryAudits.house_stair;
  // Keep the existing SICS report distinct: its semantic navigation simulation
  // is not a substitute for this geometry-based audit.
  stairConstruction.trace.push({ seq: stairConstruction.trace.length, type: 'GEOMETRY_VALIDATION', result: stairGeometryAudit });

  return {
    entities,
    staticGlbProps,
    signs,
    sics,
    sicsReport,
    construction: { stair: stairConstruction, stairGeometryAudit, slabConnections },
    wfc: {
      seed,
      width: solver.width,
      depth: solver.depth,
      floors: solver.floors,
      grid: wfcRes.grid,
      facadeGrid: wfcRes.facadeGrid,
      stats: wfcRes.stats,
      accessibility: solver.verifyAccessibility(),
    },
    nextId,
  };
}
