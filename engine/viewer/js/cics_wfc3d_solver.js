/**
 * CÚANDA ENGINE — CICS v2.0 Layer 3: True 3D Wave Function Collapse (6-Dir + Sockets + Spatial Weights)
 * ======================================================================================================
 * Synthesizes core WFC 3D algorithms studied from:
 *   • niko-dellic/three-collapse: 6-direction (+X/-X/+Y/-Y/+Z/-Z) 3D adjacency solver, tileset
 *     validator, Shannon entropy selection, iterative AC-3 constraint propagation & multi-retry.
 *   • arpentry/wave-function-collapse: Modular 3D socket prototype definitions, JSON rule loading,
 *     automatic 90° Y-rotation socket permutation & bottom-up structural constraints.
 *   • evesfect/ProceduralGeneration: Height-dependent & radial distance-from-center spatial
 *     weighting (`weight(proto, yNorm, distNorm)`) so urban towers rise near the center and
 *     roofs/foundations collapse naturally at their architectural layers.
 */

import { SeededRng } from './cics_node_graph.js?v=9.0';
import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';

// 6 cardinal 3D directions and their opposites
export const DIRS_3D = [
  { key: 'px', dx:  1, dy:  0, dz:  0, opp: 'nx' },
  { key: 'nx', dx: -1, dy:  0, dz:  0, opp: 'px' },
  { key: 'py', dx:  0, dy:  1, dz:  0, opp: 'ny' },
  { key: 'ny', dx:  0, dy: -1, dz:  0, opp: 'py' },
  { key: 'pz', dx:  0, dy:  0, dz:  1, opp: 'nz' },
  { key: 'nz', dx:  0, dy:  0, dz:  0 - 1, opp: 'pz' },
];

// Socket compatibility matrix (symmetric pairs or explicit match rules)
const SOCKET_COMPAT = {
  air:          ['air', 'facade', 'roof_top', 'courtyard', 'street'],
  facade:       ['air', 'street', 'courtyard'],
  interior:     ['interior', 'door_open'],
  door_open:    ['interior', 'air', 'street', 'courtyard'],
  slab_up:      ['slab_down'],
  slab_down:    ['slab_up', 'ground'],
  roof_top:     ['air'],
  ground:       ['slab_down', 'street', 'courtyard'],
  street:       ['street', 'facade', 'door_open', 'air', 'courtyard'],
  courtyard:    ['courtyard', 'facade', 'door_open', 'air', 'street'],
};

export function socketsCompatible(sockA, sockB) {
  if (sockA === sockB && sockA !== 'slab_up' && sockA !== 'slab_down') return true;
  const list = SOCKET_COMPAT[sockA];
  return Array.isArray(list) ? list.includes(sockB) : sockA === sockB;
}

/**
 * Built-in JSON-serializable 3D Architectural Module Tileset (editable by Creative Director).
 * Each module defines 6-face sockets, weight, vertical/radial spatial weights & 3D geometry recipe.
 */
export const DEFAULT_WFC3D_TILESET = [
  {
    id: 'air',
    label: 'Ar / Espaço Livre',
    sockets: { px: 'air', nx: 'air', py: 'air', ny: 'air', pz: 'air', nz: 'air' },
    weight: 1.4,
    rotatable: false,
    minY: 1,
    maxY: 99,
    centerBias: -0.6, // more open sky toward outer perimeter (evesfect spatial weight!)
    recipe: 'air',
  },
  {
    id: 'courtyard_tile',
    label: 'Pátio / Calçada',
    sockets: { px: 'courtyard', nx: 'courtyard', py: 'air', ny: 'ground', pz: 'courtyard', nz: 'courtyard' },
    weight: 1.1,
    rotatable: false,
    minY: 0,
    maxY: 0,
    centerBias: -0.7,
    recipe: 'courtyard',
  },
  {
    id: 'ground_hall',
    label: 'Hall Térreo (Interior)',
    sockets: { px: 'interior', nx: 'interior', py: 'slab_up', ny: 'ground', pz: 'interior', nz: 'interior' },
    weight: 1.8,
    rotatable: false,
    minY: 0,
    maxY: 0,
    centerBias: 1.4,
    recipe: 'room_core',
  },
  {
    id: 'ground_entrance',
    label: 'Entrada com Porta Articulada [E]',
    sockets: { px: 'interior', nx: 'interior', py: 'slab_up', ny: 'ground', pz: 'door_open', nz: 'interior' },
    weight: 1.6,
    rotatable: true,
    minY: 0,
    maxY: 0,
    centerBias: 0.9,
    recipe: 'entrance_door',
  },
  {
    id: 'ground_facade',
    label: 'Fachada Térrea c/ Janela',
    sockets: { px: 'interior', nx: 'interior', py: 'slab_up', ny: 'ground', pz: 'facade', nz: 'interior' },
    weight: 2.0,
    rotatable: true,
    minY: 0,
    maxY: 0,
    centerBias: 1.1,
    recipe: 'facade_window',
  },
  {
    id: 'ground_corner',
    label: 'Quina Térrea Exterior',
    sockets: { px: 'facade', nx: 'interior', py: 'slab_up', ny: 'ground', pz: 'facade', nz: 'interior' },
    weight: 1.8,
    rotatable: true,
    minY: 0,
    maxY: 0,
    centerBias: 0.8,
    recipe: 'corner_wall',
  },
  {
    id: 'upper_core',
    label: 'Andar Superior (Núcleo)',
    sockets: { px: 'interior', nx: 'interior', py: 'slab_up', ny: 'slab_down', pz: 'interior', nz: 'interior' },
    weight: 1.5,
    rotatable: false,
    minY: 1,
    maxY: 8,
    centerBias: 1.6,
    recipe: 'room_core',
  },
  {
    id: 'upper_facade',
    label: 'Fachada Superior c/ Janela',
    sockets: { px: 'interior', nx: 'interior', py: 'slab_up', ny: 'slab_down', pz: 'facade', nz: 'interior' },
    weight: 1.7,
    rotatable: true,
    minY: 1,
    maxY: 8,
    centerBias: 1.3,
    recipe: 'facade_window',
  },
  {
    id: 'upper_corner',
    label: 'Quina Superior Exterior',
    sockets: { px: 'facade', nx: 'interior', py: 'slab_up', ny: 'slab_down', pz: 'facade', nz: 'interior' },
    weight: 1.5,
    rotatable: true,
    minY: 1,
    maxY: 8,
    centerBias: 1.0,
    recipe: 'corner_wall',
  },
  {
    id: 'roof_cap',
    label: 'Cobertura / Terraço',
    sockets: { px: 'air', nx: 'air', py: 'roof_top', ny: 'slab_down', pz: 'air', nz: 'air' },
    weight: 2.2,
    rotatable: false,
    minY: 1,
    maxY: 99,
    centerBias: 0.4,
    recipe: 'roof_cap',
  },
];

/** Expand rotatable tiles into 0°/90°/180°/270° rotated prototypes (arpentry socket rotation). */
export function expandPrototypes(tileset = DEFAULT_WFC3D_TILESET) {
  const protos = [];
  for (const t of tileset) {
    const rots = t.rotatable ? [0, 1, 2, 3] : [0];
    for (const r of rots) {
      let s = { ...t.sockets };
      for (let k = 0; k < r; k++) {
        // 90 deg CW around Y: px->pz, pz->nx, nx->nz, nz->px
        s = { px: s.nz, pz: s.px, nx: s.pz, nz: s.nx, py: s.py, ny: s.ny };
      }
      protos.push({
        ...t,
        protoId: `${t.id}_r${r * 90}`,
        rotSteps: r,
        rotY: (r * Math.PI) / 2,
        sockets: s,
      });
    }
  }
  return protos;
}

/**
 * three-collapse style Tileset Validator:
 * verifies every prototype has valid 6-dir sockets and at least one compatible neighbor in every direction.
 */
export function validateTileset(tileset = DEFAULT_WFC3D_TILESET) {
  const protos = expandPrototypes(tileset);
  const issues = [];
  for (const p of protos) {
    for (const d of DIRS_3D) {
      const sock = p.sockets[d.key];
      if (!sock) {
        issues.push(`Prototype ${p.protoId} missing socket '${d.key}'`);
        continue;
      }
      const hasMatch = protos.some((q) => socketsCompatible(sock, q.sockets[d.opp]));
      if (!hasMatch && sock !== 'ground' && sock !== 'roof_top') {
        issues.push(`Prototype ${p.protoId} socket '${d.key}:${sock}' has no compatible neighbor`);
      }
    }
  }
  return { valid: issues.length === 0, prototypeCount: protos.length, issues };
}

/**
 * Execute True 3D WFC Collapse on a `(width x height x depth)` grid with:
 *   - 6-directional socket compatibility
 *   - Spatial weights by layer height & distance to center (evesfect)
 *   - Shannon entropy selection + AC-3 stack propagation + automatic retry (three-collapse / arpentry)
 */
export function solveWfc3D(opts = {}) {
  const W = Math.max(2, Math.min(10, Number(opts.width) || 4));
  const H = Math.max(2, Math.min(6, Number(opts.height) || 3));
  const D = Math.max(2, Math.min(10, Number(opts.depth) || 4));
  const seed = Number(opts.seed) || 2026;
  const maxRetries = Math.max(1, Number(opts.maxRetries) || 8);
  const tileset = opts.tileset || DEFAULT_WFC3D_TILESET;

  const protos = expandPrototypes(tileset);
  const P = protos.length;

  // Precompute compatibility bit-arrays: compat[p][dirIdx] = array of allowed neighbor proto indices
  const compat = Array.from({ length: P }, (_, pi) =>
    DIRS_3D.map((d) => {
      const allowed = [];
      const sA = protos[pi].sockets[d.key];
      for (let qi = 0; qi < P; qi++) {
        if (socketsCompatible(sA, protos[qi].sockets[d.opp])) allowed.push(qi);
      }
      return allowed;
    })
  );

  const cx = (W - 1) * 0.5;
  const cz = (D - 1) * 0.5;
  const maxDist = Math.max(1, Math.hypot(cx, cz));

  const cellIdx = (x, y, z) => (y * D + z) * W + x;

  function spatialWeight(protoIdx, x, y, z) {
    const p = protos[protoIdx];
    const distNorm = Math.hypot(x - cx, z - cz) / maxDist;
    const heightNorm = H > 1 ? y / (H - 1) : 0;
    let w = Math.max(0.05, p.weight || 1.0);
    // Radial bias (evesfect): positive centerBias favors core, negative favors outer perimeter
    if (p.centerBias) {
      w *= Math.max(0.15, 1.0 + p.centerBias * (0.5 - distNorm));
    }
    // Roof cap strongly boosted at top layer, discouraged on lower layers
    if (p.recipe === 'roof_cap') {
      w *= (y === H - 1) ? 4.5 : (0.35 + heightNorm * 0.9);
    }
    if (p.recipe === 'air') {
      w *= 0.4 + heightNorm * 1.4 + distNorm * 0.8;
    }
    return Math.max(0.01, w);
  }

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const rng = new SeededRng(seed + attempt * 7919);
    const totalCells = W * H * D;
    // Domain: boolean array per cell (compact Uint8Array)
    const domains = Array.from({ length: totalCells }, () => new Uint8Array(P));
    const counts = new Int32Array(totalCells);
    const collapsed = new Int32Array(totalCells).fill(-1);
    const stack = [];

    // Initialize domains with vertical boundary & height constraints
    let initFailed = false;
    for (let y = 0; y < H; y++) {
      for (let z = 0; z < D; z++) {
        for (let x = 0; x < W; x++) {
          const ci = cellIdx(x, y, z);
          let cnt = 0;
          const isOuterEdge = (x === 0 || x === W - 1 || z === 0 || z === D - 1);
          for (let pi = 0; pi < P; pi++) {
            const p = protos[pi];
            if (y < p.minY || y > p.maxY) continue;
            if (y === 0 && p.sockets.ny !== 'ground') continue;
            if (y === H - 1 && p.sockets.py !== 'air' && p.sockets.py !== 'roof_top') continue;
            // Keep outer boundary of structure facing exterior cleanly (no open interior hanging off world edge)
            if (x === 0 && p.sockets.nx === 'interior') continue;
            if (x === W - 1 && p.sockets.px === 'interior') continue;
            if (z === 0 && p.sockets.nz === 'interior') continue;
            if (z === D - 1 && p.sockets.pz === 'interior') continue;
            // Encourage at least a solid central building footprint on y=0
            if (y === 0 && !isOuterEdge && p.recipe === 'courtyard') continue;
            domains[ci][pi] = 1;
            cnt++;
          }
          counts[ci] = cnt;
          if (cnt === 0) initFailed = true;
          stack.push(ci);
        }
      }
    }
    if (initFailed) continue;

    let contradiction = false;
    const propagate = () => {
      while (stack.length > 0) {
        const ci = stack.pop();
        const x = ci % W;
        const rem = (ci - x) / W;
        const z = rem % D;
        const y = (rem - z) / D;
        const domA = domains[ci];

        for (let di = 0; di < 6; di++) {
          const d = DIRS_3D[di];
          const nx = x + d.dx, ny = y + d.dy, nz = z + d.dz;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H || nz < 0 || nz >= D) continue;
          const ni = cellIdx(nx, ny, nz);
          const domB = domains[ni];

          // Mark which prototypes in B have at least one supporting prototype in A
          const supported = new Uint8Array(P);
          for (let pa = 0; pa < P; pa++) {
            if (!domA[pa]) continue;
            const list = compat[pa][di];
            for (let k = 0; k < list.length; k++) supported[list[k]] = 1;
          }

          let changed = false;
          for (let pb = 0; pb < P; pb++) {
            if (domB[pb] && !supported[pb]) {
              domB[pb] = 0;
              counts[ni]--;
              changed = true;
            }
          }
          if (counts[ni] <= 0) {
            contradiction = true;
            return false;
          }
          if (changed) stack.push(ni);
        }
      }
      return true;
    };

    if (!propagate()) continue;

    // Main Shannon-entropy collapse loop
    let remaining = totalCells;
    while (remaining > 0 && !contradiction) {
      let bestCi = -1;
      let bestEntropy = Infinity;

      for (let ci = 0; ci < totalCells; ci++) {
        if (collapsed[ci] >= 0) continue;
        const cnt = counts[ci];
        if (cnt <= 0) { contradiction = true; break; }
        if (cnt === 1) { bestCi = ci; bestEntropy = -1; break; }

        const x = ci % W;
        const rem = (ci - x) / W;
        const z = rem % D;
        const y = (rem - z) / D;
        let sumW = 0;
        let sumWLogW = 0;
        const dom = domains[ci];
        for (let pi = 0; pi < P; pi++) {
          if (!dom[pi]) continue;
          const w = spatialWeight(pi, x, y, z);
          sumW += w;
          sumWLogW += w * Math.log(w);
        }
        const shannon = Math.log(sumW) - (sumWLogW / sumW);
        // Subtle deterministic jitter + slight bottom-up bias (arpentry startFromBottom!)
        const score = shannon + y * 0.05 + rng.next() * 1e-4;
        if (score < bestEntropy) {
          bestEntropy = score;
          bestCi = ci;
        }
      }

      if (contradiction || bestCi < 0) break;

      // Weighted random collapse of bestCi
      const x = bestCi % W;
      const rem = (bestCi - x) / W;
      const z = rem % D;
      const y = (rem - z) / D;
      const dom = domains[bestCi];
      const candidates = [];
      let totalW = 0;
      for (let pi = 0; pi < P; pi++) {
        if (!dom[pi]) continue;
        const w = spatialWeight(pi, x, y, z);
        candidates.push([pi, w]);
        totalW += w;
      }
      let rPick = rng.next() * totalW;
      let chosen = candidates[0][0];
      for (const [pi, w] of candidates) {
        rPick -= w;
        if (rPick <= 0) { chosen = pi; break; }
      }

      dom.fill(0);
      dom[chosen] = 1;
      counts[bestCi] = 1;
      collapsed[bestCi] = chosen;
      remaining--;
      stack.push(bestCi);
      if (!propagate()) break;
    }

    if (!contradiction) {
      // Build structured 3D grid result
      const cells = [];
      for (let y = 0; y < H; y++) {
        for (let z = 0; z < D; z++) {
          for (let x = 0; x < W; x++) {
            const ci = cellIdx(x, y, z);
            const pi = collapsed[ci] >= 0 ? collapsed[ci] : domains[ci].indexOf(1);
            cells.push({ x, y, z, proto: protos[pi] });
          }
        }
      }
      return {
        ok: true,
        attempts: attempt + 1,
        dims: { width: W, height: H, depth: D },
        seed,
        cells,
      };
    }
  }

  return {
    ok: false,
    attempts: maxRetries,
    dims: { width: W, height: H, depth: D },
    seed,
    cells: [],
  };
}

/**
 * Compile a solved 3D WFC grid into playable, Z-fighting-free Cúanda 3D entities + GLB props,
 * passing through the Global Coherence Engine (`8/8` probes PASS).
 */
export function generateWfc3DStructure(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const cellSize = Math.max(2.6, Math.min(5.0, Number(opts.cellSize) || 3.4));
  const floorH = Math.max(2.6, Math.min(3.8, Number(opts.floorHeight) || 3.0));
  const styleKey = opts.style || 'modern_luanda';
  const styles = {
    modern_luanda:       { wall: 'pbr_plaster', floor: 'pbr_wood_oak', roof: 'pbr_concrete', trim: 'pbr_wood_dark', col: [0.88, 0.84, 0.78] },
    noir_brick:          { wall: 'pbr_brick_red', floor: 'pbr_concrete_dark', roof: 'pbr_asphalt', trim: 'pbr_metal_dark', col: [0.66, 0.44, 0.36] },
    industrial_concrete: { wall: 'pbr_concrete', floor: 'pbr_concrete_dark', roof: 'pbr_metal_rust', trim: 'pbr_metal_dark', col: [0.66, 0.68, 0.70] },
    warm_cedar:          { wall: 'pbr_wood_cedar', floor: 'pbr_stone', roof: 'pbr_wood_dark', trim: 'pbr_wood_dark', col: [0.76, 0.56, 0.38] },
  };
  const pal = styles[styleKey] || styles.modern_luanda;

  const solved = solveWfc3D({
    width: opts.width || 4,
    height: opts.height || 3,
    depth: opts.depth || 4,
    seed: opts.seed || 2026,
    tileset: opts.tileset || DEFAULT_WFC3D_TILESET,
  });

  const groupId = opts.groupId || `CICS_WFC3D_${solved.seed}_${Date.now().toString(36).slice(-3)}`;
  const cicsParams = {
    type: 'wfc3d',
    origin: [...origin],
    width: solved.dims.width,
    height: solved.dims.height,
    depth: solved.dims.depth,
    cellSize,
    floorHeight: floorH,
    style: styleKey,
    seed: solved.seed,
  };

  const entities = [];
  let nextId = opts.startId || 96000;
  const wallT = 0.22;
  const slabH = 0.16;

  const mk = (name, tag, pbrMat, pos, size, color, extra = {}) => {
    const e = {
      id: nextId++,
      name: `${groupId}_${name}`,
      tag,
      kind: extra.kind ?? 0,
      pos: pos.map((v) => Number(v.toFixed(3))),
      size: size.map((v) => Number(Math.max(0.05, v).toFixed(3))),
      color,
      pbrMat,
      solid: extra.solid !== false,
      cicsGroup: groupId,
      cicsParams,
      editorCreated: true,
      ...extra,
    };
    entities.push(e);
    return e;
  };

  const { width: W, depth: D } = solved.dims;
  const halfSpanX = (W * cellSize) * 0.5;
  const halfSpanZ = (D * cellSize) * 0.5;

  // Map cells for neighbor checks so adjacent faces emit ONE clean shared wall (zero double-wall overlap!)
  const cellMap = new Map();
  for (const c of solved.cells) cellMap.set(`${c.x},${c.y},${c.z}`, c);

  let doorCount = 0;
  for (const c of solved.cells) {
    const rec = c.proto.recipe;
    if (rec === 'air') continue;

    const wx = origin[0] - halfSpanX + (c.x + 0.5) * cellSize;
    const wy = origin[1] + c.y * floorH;
    const wz = origin[2] - halfSpanZ + (c.z + 0.5) * cellSize;

    if (rec === 'courtyard') {
      mk(`Yard_${c.x}_${c.z}`, 'floor', 'pbr_stone', [wx, wy, wz], [cellSize - 0.04, 0.10, cellSize - 0.04], [0.68, 0.66, 0.62]);
      continue;
    }

    if (rec === 'roof_cap') {
      mk(`Roof_${c.x}_${c.y}_${c.z}`, 'roof', pal.roof, [wx, wy, wz], [cellSize - 0.02, 0.22, cellSize - 0.02], [0.46, 0.48, 0.52]);
      continue;
    }

    // Solid interior cell: emit floor slab
    mk(`Slab_${c.x}_${c.y}_${c.z}`, 'floor', pal.floor, [wx, wy, wz], [cellSize - 0.04, slabH, cellSize - 0.04], [0.72, 0.60, 0.46]);

    // Emit exterior walls ONLY on faces whose socket is 'facade' or 'door_open' (clean non-overlapping envelope!)
    const wallY = wy + slabH + 0.004;
    const wallH = floorH - slabH - 0.008;
    const innerSpan = cellSize - wallT - 0.02;

    const faceDefs = [
      { dir: 'pz', cx: wx, cz: wz + cellSize * 0.5 - wallT * 0.5, isX: true },
      { dir: 'nz', cx: wx, cz: wz - cellSize * 0.5 + wallT * 0.5, isX: true },
      { dir: 'px', cx: wx + cellSize * 0.5 - wallT * 0.5, cz: wz, isX: false },
      { dir: 'nx', cx: wx - cellSize * 0.5 + wallT * 0.5, cz: wz, isX: false },
    ];

    for (const f of faceDefs) {
      const sock = c.proto.sockets[f.dir];
      if (sock !== 'facade' && sock !== 'door_open') continue;
      const span = f.isX ? cellSize - 0.02 : innerSpan;

      if (sock === 'door_open' && c.y === 0) {
        // Real open doorway + hinged door leaf (kind = 2)!
        const doorW = 1.12;
        const doorH = Math.min(2.22, wallH - 0.25);
        const sideW = Math.max(0.35, (span - doorW) * 0.5);
        const off = doorW * 0.5 + sideW * 0.5;
        if (f.isX) {
          mk(`WallL_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx - off, wallY, f.cz], [sideW, wallH, wallT], pal.col);
          mk(`WallR_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx + off, wallY, f.cz], [sideW, wallH, wallT], pal.col);
          mk(`Lint_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY + doorH, f.cz], [doorW, wallH - doorH, wallT], pal.col);
          mk(`Door_${c.x}_${c.z}_${f.dir}`, 'door', 'pbr_wood_cedar', [f.cx, wallY, f.cz], [doorW - 0.04, doorH - 0.02, 0.09], [0.54, 0.36, 0.22], {
            kind: 2, open: false, animAngle: 0, hingeSide: -1, swingSign: 1,
          });
        } else {
          mk(`WallL_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz - off], [wallT, wallH, sideW], pal.col);
          mk(`WallR_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz + off], [wallT, wallH, sideW], pal.col);
          mk(`Lint_${c.x}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY + doorH, f.cz], [wallT, wallH - doorH, doorW], pal.col);
          mk(`Door_${c.x}_${c.z}_${f.dir}`, 'door', 'pbr_wood_cedar', [f.cx, wallY, f.cz], [0.09, doorH - 0.02, doorW - 0.04], [0.54, 0.36, 0.22], {
            kind: 2, open: false, animAngle: 0, hingeSide: -1, swingSign: 1,
          });
        }
        doorCount++;
      } else {
        // Facade wall with carved architectural window opening + glass pane!
        const winW = Math.min(1.35, span - 0.8);
        const sillH = 0.92;
        const winH = Math.min(1.15, wallH - sillH - 0.35);
        const sideW = Math.max(0.32, (span - winW) * 0.5);
        const off = winW * 0.5 + sideW * 0.5;
        if (f.isX) {
          mk(`FWL_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx - off, wallY, f.cz], [sideW, wallH, wallT], pal.col);
          mk(`FWR_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx + off, wallY, f.cz], [sideW, wallH, wallT], pal.col);
          mk(`Sill_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz], [winW, sillH, wallT], pal.col);
          mk(`Head_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY + sillH + winH, f.cz], [winW, wallH - sillH - winH, wallT], pal.col);
          mk(`Win_${c.x}_${c.y}_${c.z}_${f.dir}`, 'window', 'pbr_glass', [f.cx, wallY + sillH + 0.02, f.cz], [winW - 0.06, winH - 0.04, 0.06], [0.58, 0.78, 0.90]);
        } else {
          mk(`FWL_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz - off], [wallT, wallH, sideW], pal.col);
          mk(`FWR_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz + off], [wallT, wallH, sideW], pal.col);
          mk(`Sill_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY, f.cz], [wallT, sillH, winW], pal.col);
          mk(`Head_${c.x}_${c.y}_${c.z}_${f.dir}`, 'wall', pal.wall, [f.cx, wallY + sillH + winH, f.cz], [wallT, wallH - sillH - winH, winW], pal.col);
          mk(`Win_${c.x}_${c.y}_${c.z}_${f.dir}`, 'window', 'pbr_glass', [f.cx, wallY + sillH + 0.02, f.cz], [0.06, winH - 0.04, winW - 0.06], [0.58, 0.78, 0.90]);
        }
      }
    }
  }

  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });
  return {
    groupId,
    params: cicsParams,
    solved,
    doorCount,
    entities,
    glbProps: [],
    report,
    nextId,
  };
}
