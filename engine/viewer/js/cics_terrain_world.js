/**
 * CÚANDA ENGINE — CICS v2.0 Layer 4: Causal World, Hydrology, Erosion, Tensor Roads & Urban Ecosystem
 * ====================================================================================================
 * Synthesizes core world-generation algorithms studied from:
 *   • Symbios Ground Lab (TheJanusStream/symbios-ground-lab): Multi-algorithm terrain (fBm / Ridged /
 *     Voronoi), droplet hydraulic + thermal erosion, tensor-field urban road network & building lots,
 *     terrain carving under roads/lots, height+slope RGBA material splatting (Grass/Dirt/Rock/Snow).
 *   • Cartographer (Jannchie/cartographer): Causal pipeline (tectonics -> erosion -> Priority-Flood
 *     hydrology -> climate -> settlements -> A* roads with slope/river cost & existing-road discount).
 *   • fabio-t/terrain-generator: Hans Theobald Beyer (2015) particle hydraulic erosion with radial
 *     brush & optional basin breaching for drained valleys.
 *   • davudk/procedural-world-generation: Staged climate/aridity/Köppen biome classification.
 *   • procedural-terrain-generator (wrgdevs): Chunked terrain grid & distance-based LOD (0 / 1 / 2).
 *   • AuraLite-world-generator (AlexanderNyr): Slope-aware A* rural roads & biome-coherent forest scattering.
 *   • Ymir + TopoTopo: Executed as a pull-based cached `ProceduralDAG` operating on `DataField2D`!
 */

import { DataField2D, ProceduralDAG, SeededRng } from './cics_node_graph.js?v=9.0';
import { buildSemanticSmartHouse } from './cics_geometry_kernel.js?v=9.0';
import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';

export const BIOME_ID = {
  WATER: 0,
  COAST: 1,
  SAVANNA: 2,
  FOREST: 3,
  ROCK_CLIFF: 4,
  ALPINE_SNOW: 5,
};

export const BIOME_META = [
  { id: 0, name: 'Água / Rio',     pbrMat: 'pbr_water',         color: [0.16, 0.44, 0.66] },
  { id: 1, name: 'Costa / Areia',  pbrMat: 'pbr_sand',          color: [0.84, 0.76, 0.56] },
  { id: 2, name: 'Savana / Prado', pbrMat: 'pbr_grass',         color: [0.56, 0.68, 0.36] },
  { id: 3, name: 'Floresta',       pbrMat: 'pbr_grass',         color: [0.34, 0.56, 0.30] },
  { id: 4, name: 'Rocha / Falésia',pbrMat: 'pbr_stone',         color: [0.54, 0.52, 0.50] },
  { id: 5, name: 'Cume Alpino',    pbrMat: 'pbr_plaster',       color: [0.88, 0.90, 0.94] },
];

// ---------------------------------------------------------------------------
// Fast Deterministic 2D Value/Gradient Noise + fBm + Ridged + Tectonic Plates
// ---------------------------------------------------------------------------
function hash2(ix, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

export function noise2D(x, z, seed = 1337) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = smoothstep(x - ix), fz = smoothstep(z - iz);
  const v00 = hash2(ix, iz, seed);
  const v10 = hash2(ix + 1, iz, seed);
  const v01 = hash2(ix, iz + 1, seed);
  const v11 = hash2(ix + 1, iz + 1, seed);
  return (v00 * (1 - fx) + v10 * fx) * (1 - fz) + (v01 * (1 - fx) + v11 * fx) * fz;
}

export function fbm2D(x, z, seed, octaves = 4, lacunarity = 2.05, gain = 0.5) {
  let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise2D(x * freq, z * freq, seed + o * 1013) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / Math.max(1e-6, norm);
}

// ---------------------------------------------------------------------------
// Stage 1: Tectonic Plates + Multi-Algorithm Base Heightfield
// ---------------------------------------------------------------------------
export function opTectonicTerrain(_inputs, params) {
  const res = Math.max(12, Math.min(96, Number(params.resolution) || 32));
  const worldSize = Math.max(16, Math.min(120, Number(params.worldSize) || 40));
  const ox = Number(params.originX) || 0;
  const oz = Number(params.originZ) || 0;
  const seed = Number(params.seed) || 1337;
  const maxHeight = Math.max(1.5, Math.min(16, Number(params.maxHeight) || 5.2));
  const numPlates = Math.max(3, Math.min(12, Number(params.plates) || 6));
  const algorithm = params.algorithm || 'tectonic_fbm'; // 'tectonic_fbm' | 'ridged' | 'voronoi_terrace'

  const half = worldSize * 0.5;
  const field = new DataField2D(res, res, {
    minX: ox - half, maxX: ox + half,
    minZ: oz - half, maxZ: oz + half,
  });

  const rng = new SeededRng(seed);
  const plates = [];
  for (let p = 0; p < numPlates; p++) {
    plates.push({
      x: rng.range(0.1, 0.9),
      z: rng.range(0.1, 0.9),
      vx: rng.range(-1, 1),
      vz: rng.range(-1, 1),
      baseElev: rng.range(0.18, 0.58),
    });
  }

  const h = field.ensureMutableLayer('height', 0);
  const plateLayer = field.ensureMutableLayer('plateId', 0);

  for (let gz = 0; gz < res; gz++) {
    const nz = gz / (res - 1);
    for (let gx = 0; gx < res; gx++) {
      const nx = gx / (res - 1);
      const i = gz * res + gx;

      // Find nearest & second-nearest Voronoi tectonic plate (Cartographer / davudk style)
      let d1 = Infinity, d2 = Infinity, p1 = 0, p2 = 0;
      for (let p = 0; p < plates.length; p++) {
        const d = Math.hypot(nx - plates[p].x, nz - plates[p].z);
        if (d < d1) { d2 = d1; p2 = p1; d1 = d; p1 = p; }
        else if (d < d2) { d2 = d; p2 = p; }
      }
      plateLayer[i] = p1;

      // Convergent plate boundaries push up mountain ridges!
      const boundaryDist = d2 - d1;
      const boundaryBand = Math.exp(-(boundaryDist * boundaryDist) / 0.012);
      const relV = (plates[p1].vx - plates[p2].vx) * (plates[p2].x - plates[p1].x) +
                   (plates[p1].vz - plates[p2].vz) * (plates[p2].z - plates[p1].z);
      const tectonicLift = boundaryBand * Math.max(-0.22, Math.min(0.45, relV * 0.75));

      const fbm = fbm2D(nx * 3.4, nz * 3.4, seed, 4);
      const ridged = 1.0 - Math.abs(2.0 * fbm2D(nx * 4.2, nz * 4.2, seed + 77, 4) - 1.0);

      let elevNorm;
      const distCenter = Math.hypot(nx - 0.5, nz - 0.5);
      if (algorithm === 'ridged') {
        elevNorm = 0.25 * fbm + 0.55 * ridged * ridged + 0.25 * tectonicLift;
      } else if (algorithm === 'voronoi_terrace') {
        const raw = plates[p1].baseElev + 0.35 * fbm + 0.20 * tectonicLift;
        elevNorm = Math.round(raw * 6) / 6 + (fbm - 0.5) * 0.08;
      } else if (algorithm === 'archipelago') {
        // davudk Islands/Archipelago: volcanic peaks rising from surrounding sea
        const islandFalloff = Math.max(0, 1.0 - Math.pow(distCenter * 2.05, 1.8));
        const subIslands = Math.pow(fbm2D(nx * 4.5, nz * 4.5, seed + 333, 4), 1.35);
        elevNorm = 0.06 + (0.68 * islandFalloff + 0.42 * subIslands) * (0.45 + 0.55 * ridged);
      } else if (algorithm === 'crater') {
        // davudk Impact Crater: raised rim + depressed bowl + subtle central rebound peak
        const rNorm = distCenter / 0.34;
        const rim = Math.exp(-Math.pow((rNorm - 1.0) * 3.4, 2)) * 0.48;
        const bowl = rNorm < 1.0 ? -0.30 * (1.0 - rNorm * rNorm) : 0.0;
        const rebound = Math.exp(-rNorm * rNorm * 18.0) * 0.18;
        elevNorm = 0.36 + rim + bowl + rebound + (fbm - 0.5) * 0.22;
      } else if (algorithm === 'glacial_fjord') {
        // davudk Glacial Fjord: steep U-shaped glacial troughs carved toward coast
        const valley1 = Math.abs(nz - 0.5 - 0.14 * Math.sin(nx * Math.PI * 2.5));
        const valley2 = Math.abs(nx - 0.52 + 0.12 * Math.cos(nz * Math.PI * 2.0));
        const uCarve1 = Math.exp(-Math.pow(valley1 / 0.11, 4)) * 0.58;
        const uCarve2 = Math.exp(-Math.pow(valley2 / 0.09, 4)) * 0.42;
        elevNorm = 0.42 + 0.44 * ridged + 0.22 * fbm - Math.max(uCarve1, uCarve2);
      } else {
        elevNorm = plates[p1].baseElev * 0.55 + 0.42 * fbm + 0.24 * ridged + tectonicLift;
      }

      // Gentle edge taper so borders settle naturally toward valley/water
      const edgeDist = Math.min(nx, 1 - nx, nz, 1 - nz);
      const edgeMask = Math.min(1, edgeDist / 0.14);
      elevNorm = Math.max(0.02, Math.min(1.0, elevNorm * (0.65 + 0.35 * edgeMask)));
      h[i] = elevNorm * maxHeight;
    }
  }

  field.detail.set('maxHeight', maxHeight);
  field.detail.set('waterLevel', maxHeight * (Number(params.waterLevelFrac) || 0.22));
  field.computeSlopeAndCurvature('height');
  return field;
}

// ---------------------------------------------------------------------------
// Stage 2: Beyer (2015) Particle Hydraulic Erosion + Thermal Erosion
//          (fabio-t/terrain-generator + Symbios Ground Lab + Cartographer)
// ---------------------------------------------------------------------------
export function opHydraulicAndThermalErosion([inField], params) {
  const field = inField.cloneShallow();
  const h = field.ensureMutableLayer('height');
  const sedMap = field.ensureMutableLayer('sediment', 0);
  const W = field.width;
  const H = field.height;
  const rng = new SeededRng((Number(params.seed) || 1337) + 4099);

  const droplets = Math.max(0, Math.min(12000, Number(params.droplets) ?? (W * H * 2)));
  const inertia = Number(params.inertia ?? 0.25);
  const capacityFactor = Number(params.capacityFactor ?? 4.0);
  const erosionRate = Number(params.erosionRate ?? 0.28);
  const depositionRate = Number(params.depositionRate ?? 0.28);
  const evapRate = Number(params.evaporationRate ?? 0.02);
  const maxSteps = 32;
  const waterLevel = field.detail.get('waterLevel') || 0.8;

  for (let d = 0; d < droplets; d++) {
    let x = rng.range(1, W - 2.01);
    let z = rng.range(1, H - 2.01);
    let dx = 0, dz = 0, speed = 1.0, water = 1.0, sediment = 0.0;

    for (let step = 0; step < maxSteps; step++) {
      const ix = x | 0, iz = z | 0;
      const fx = x - ix, fz = z - iz;
      const i00 = iz * W + ix;
      const h00 = h[i00], h10 = h[i00 + 1], h01 = h[i00 + W], h11 = h[i00 + W + 1];

      // Bilinear height & gradient
      const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
      const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const oldH = (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;

      dx = dx * inertia - gx * (1 - inertia);
      dz = dz * inertia - gz * (1 - inertia);
      const len = Math.hypot(dx, dz);
      if (len < 1e-5) {
        const ang = rng.range(0, Math.PI * 2);
        dx = Math.cos(ang); dz = Math.sin(ang);
      } else {
        dx /= len; dz /= len;
      }

      const nx = x + dx, nz = z + dz;
      if (nx < 1 || nx >= W - 2 || nz < 1 || nz >= H - 2) break;

      const newH = field.sampleGrid(h, nx, nz);
      const deltaH = newH - oldH;
      const capacity = Math.max(-deltaH * speed * water * capacityFactor, 0.01);

      if (sediment > capacity || deltaH > 0) {
        const deposit = deltaH > 0
          ? Math.min(deltaH, sediment)
          : (sediment - capacity) * depositionRate;
        sediment -= deposit;
        h[i00]     += deposit * (1 - fx) * (1 - fz);
        h[i00 + 1] += deposit * fx * (1 - fz);
        h[i00 + W] += deposit * (1 - fx) * fz;
        h[i00 + W + 1] += deposit * fx * fz;
        sedMap[i00] += deposit;
      } else {
        const erode = Math.min((capacity - sediment) * erosionRate, -deltaH, Math.max(0, oldH - waterLevel * 0.4));
        sediment += erode;
        h[i00]     -= erode * (1 - fx) * (1 - fz);
        h[i00 + 1] -= erode * fx * (1 - fz);
        h[i00 + W] -= erode * (1 - fx) * fz;
        h[i00 + W + 1] -= erode * fx * fz;
        sedMap[i00] -= erode;
      }

      speed = Math.sqrt(Math.max(0.01, speed * speed + Math.max(0, -deltaH) * 4.0));
      water *= (1 - evapRate);
      x = nx; z = nz;
      if (water < 0.02 || newH < waterLevel * 0.5) break;
    }
  }

  // Thermal Erosion pass (Symbios / Cartographer talus slip)
  const thermalIters = Math.max(0, Math.min(20, Number(params.thermalIterations ?? 4)));
  const talus = Number(params.talusThreshold ?? 0.42) * field.cellSizeX;
  const nbrs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let it = 0; it < thermalIters; it++) {
    for (let z = 1; z < H - 1; z++) {
      for (let x = 1; x < W - 1; x++) {
        const i = z * W + x;
        let maxDiff = 0, bestN = -1;
        for (const [ox, oz] of nbrs) {
          const ni = (z + oz) * W + (x + ox);
          const diff = h[i] - h[ni];
          if (diff > maxDiff) { maxDiff = diff; bestN = ni; }
        }
        if (bestN >= 0 && maxDiff > talus) {
          const move = (maxDiff - talus) * 0.25;
          h[i] -= move;
          h[bestN] += move;
        }
      }
    }
  }

  field.computeSlopeAndCurvature('height');
  return field;
}

// ---------------------------------------------------------------------------
// Stage 3: Priority-Flood + ε (Barnes 2014) + Basin Breaching + River Hydrology
//          (Cartographer/hydrology.ts + fabio-t/terrain-generator/breach.rs)
// ---------------------------------------------------------------------------
class MinHeap {
  constructor() { this.keys = []; this.vals = []; }
  get size() { return this.keys.length; }
  push(key, val) {
    let i = this.keys.length;
    this.keys.push(key); this.vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.keys[i] = this.keys[p]; this.vals[i] = this.vals[p];
      i = p;
    }
    this.keys[i] = key; this.vals[i] = val;
  }
  pop() {
    const top = this.vals[0];
    const lk = this.keys.pop(); const lv = this.vals.pop();
    const n = this.keys.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        let l = (i << 1) + 1, r = l + 1, s = i;
        if (l < n && this.keys[l] < lk) s = l;
        if (r < n && this.keys[r] < (s === i ? lk : this.keys[s])) s = r;
        if (s === i) break;
        this.keys[i] = this.keys[s]; this.vals[i] = this.vals[s];
        i = s;
      }
      this.keys[i] = lk; this.vals[i] = lv;
    }
    return top;
  }
}

export function opHydrologyRivers([inField], params) {
  const field = inField.cloneShallow();
  const h = field.ensureMutableLayer('height');
  const W = field.width, H = field.height, N = W * H;
  const waterLevel = field.detail.get('waterLevel') || 0.8;
  const eps = 1e-4;

  // Priority-Flood + ε from border & ocean cells inward (Barnes 2014 / Cartographer)
  const filled = new Float32Array(h);
  const flowDir = new Int32Array(N).fill(-2);
  const order = new Int32Array(N);
  const heap = new MinHeap();
  let ordN = 0;

  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      if (x === 0 || z === 0 || x === W - 1 || z === H - 1 || h[i] <= waterLevel) {
        flowDir[i] = -1;
        heap.push(h[i], i);
      }
    }
  }

  const dirs8 = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
  while (heap.size > 0) {
    const c = heap.pop();
    order[ordN++] = c;
    const cx = c % W, cz = (c - cx) / W;
    const hc = filled[c];
    for (const [dx, dz] of dirs8) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const ni = nz * W + nx;
      if (flowDir[ni] !== -2) continue;
      flowDir[ni] = c;
      const f = h[ni] > hc + eps ? h[ni] : hc + eps;
      filled[ni] = f;
      heap.push(f, ni);
    }
  }

  // Basin breaching (fabio-t): gently carve shallow rims where depressions trapped water
  const breachStrength = Number(params.breachStrength ?? 0.5);
  if (breachStrength > 0) {
    for (let i = 0; i < N; i++) {
      const depth = filled[i] - h[i];
      if (depth > 0.02 && flowDir[i] >= 0) {
        h[i] += depth * (1 - breachStrength);
      }
    }
  }

  // Accumulate D8 water flow upstream -> downstream (reverse priority-flood order!)
  const flow = new Float32Array(N).fill(1.0);
  for (let k = ordN - 1; k >= 0; k--) {
    const i = order[k];
    const dn = flowDir[i];
    if (dn >= 0) flow[dn] += flow[i];
  }

  // Identify river cells & gently incise riverbeds
  const riverThr = Math.max(6, Math.round(N * (Number(params.riverThresholdFrac) || 0.022)));
  const riverMask = new Float32Array(N);
  let riverCells = 0;
  for (let i = 0; i < N; i++) {
    if (flow[i] >= riverThr && h[i] > waterLevel * 0.9) {
      riverMask[i] = 1;
      riverCells++;
      h[i] = Math.max(waterLevel * 0.85, h[i] - Math.min(0.45, Math.log(flow[i] / riverThr + 1) * 0.22));
    }
  }

  field.setLayer('waterFlow', flow);
  field.setLayer('riverMask', riverMask);
  field.detail.set('riverCells', riverCells);
  field.computeSlopeAndCurvature('height');
  return field;
}

// ---------------------------------------------------------------------------
// Stage 4: Climate, Köppen Biomes, RGBA Splatting (Symbios) & LOD Chunks
// ---------------------------------------------------------------------------
export function opClimateBiomesAndSplat([inField], params) {
  const field = inField.cloneShallow();
  const h = field.getLayer('height');
  const slopeDeg = field.getLayer('slopeDeg');
  const flow = field.getLayer('waterFlow');
  const riverMask = field.getLayer('riverMask');
  const W = field.width, H = field.height, N = W * H;

  const waterLevel = field.detail.get('waterLevel') || 0.8;
  const maxHeight = field.detail.get('maxHeight') || 5.2;
  const baseTempC = Number(params.baseTempC ?? 25.0);
  const seed = Number(params.seed) || 1337;

  const temp = new Float32Array(N);
  const moisture = new Float32Array(N);
  const biome = new Float32Array(N);
  // Symbios splat.wgsl 4-layer weights: R=Grass, G=Dirt, B=Rock, A=Snow
  const splatGrass = new Float32Array(N);
  const splatDirt = new Float32Array(N);
  const splatRock = new Float32Array(N);
  const splatSnow = new Float32Array(N);

  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      const elev = h[i];
      const sl = slopeDeg ? slopeDeg[i] : 0;
      const altNorm = Math.max(0, (elev - waterLevel) / Math.max(0.5, maxHeight - waterLevel));

      // Lapse rate drops temperature with elevation (davudk / Cartographer)
      const tC = baseTempC - altNorm * 26.0 + (noise2D(x * 0.12, z * 0.12, seed + 17) - 0.5) * 3.0;
      const riverBoost = Math.min(0.45, Math.log1p(flow ? flow[i] : 0) * 0.12);
      const moist = Math.max(0, Math.min(1, fbm2D(x * 0.08, z * 0.08, seed + 91, 3) + riverBoost));

      temp[i] = tC;
      moisture[i] = moist;

      // Köppen + topographic biome classification
      let b = BIOME_ID.SAVANNA;
      if (elev <= waterLevel || (riverMask && riverMask[i] > 0.5)) {
        b = BIOME_ID.WATER;
      } else if (sl > 30.0) {
        b = BIOME_ID.ROCK_CLIFF;
      } else if (altNorm > 0.78 && tC < 6.0) {
        b = BIOME_ID.ALPINE_SNOW;
      } else if (elev < waterLevel + 0.35) {
        b = BIOME_ID.COAST;
      } else if (moist > 0.52) {
        b = BIOME_ID.FOREST;
      } else {
        b = BIOME_ID.SAVANNA;
      }
      biome[i] = b;

      // Symbios splat.wgsl height & slope material blend weights
      const rockW = Math.max(0, Math.min(1, (sl - 20) / 18));
      const snowW = Math.max(0, Math.min(1, (altNorm - 0.72) / 0.20)) * (1 - rockW * 0.6);
      const dirtW = Math.max(0, Math.min(1, (0.55 - moist) * 1.4)) * (1 - rockW) * (1 - snowW);
      const grassW = Math.max(0, 1 - rockW - snowW - dirtW);
      const sum = grassW + dirtW + rockW + snowW || 1;
      splatGrass[i] = grassW / sum;
      splatDirt[i] = dirtW / sum;
      splatRock[i] = rockW / sum;
      splatSnow[i] = snowW / sum;
    }
  }

  field.setLayer('temperature', temp);
  field.setLayer('moisture', moisture);
  field.setLayer('biome', biome);
  field.setLayer('splatGrass', splatGrass);
  field.setLayer('splatDirt', splatDirt);
  field.setLayer('splatRock', splatRock);
  field.setLayer('splatSnow', splatSnow);
  return field;
}

/**
 * procedural-terrain-generator style Adaptive Chunk LOD Helper (`LOD 0 / 1 / 2`).
 */
export function computeChunkLodGrid(field, camPos = [0, 0, 0], chunkCells = 8) {
  const chunks = [];
  const cxCount = Math.max(1, Math.ceil(field.width / chunkCells));
  const czCount = Math.max(1, Math.ceil(field.height / chunkCells));
  for (let cz = 0; cz < czCount; cz++) {
    for (let cx = 0; cx < cxCount; cx++) {
      const gx = Math.min(field.width - 1, cx * chunkCells + chunkCells * 0.5);
      const gz = Math.min(field.height - 1, cz * chunkCells + chunkCells * 0.5);
      const [wx, wz] = field.gridToWorld(gx, gz);
      const dist = Math.hypot(wx - camPos[0], wz - camPos[2]);
      const lod = dist < 24 ? 0 : (dist < 48 ? 1 : 2);
      const step = lod === 0 ? 1 : (lod === 1 ? 2 : 4);
      chunks.push({ cx, cz, worldCenter: [wx, wz], dist: Number(dist.toFixed(1)), lod, step });
    }
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Stage 5: Symbios Tensor-Field Urban Roads + Cartographer/AuraLite A* Roads
//          + Terrain Carving + Urban Lots + Forest Scattering
// ---------------------------------------------------------------------------
function aStarRoad(W, H, costGrid, startIdx, goalIdx) {
  const N = W * H;
  const gScore = new Float32Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new MinHeap();
  const gx = goalIdx % W, gz = (goalIdx - gx) / W;

  gScore[startIdx] = 0;
  heap.push(0, startIdx);
  const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414]];

  while (heap.size > 0) {
    const cur = heap.pop();
    if (cur === goalIdx) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const x = cur % W, z = (cur - x) / W;
    for (const [dx, dz, stepDist] of dirs) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const ni = nz * W + nx;
      if (closed[ni] || !Number.isFinite(costGrid[ni])) continue;
      const ng = gScore[cur] + costGrid[ni] * stepDist;
      if (ng < gScore[ni]) {
        gScore[ni] = ng;
        prev[ni] = cur;
        const hEst = Math.hypot(gx - nx, gz - nz);
        heap.push(ng + hEst, ni);
      }
    }
  }

  if (prev[goalIdx] < 0) return [];
  const path = [];
  for (let c = goalIdx; c >= 0; c = prev[c]) {
    path.push(c);
    if (c === startIdx) break;
  }
  return path.reverse();
}

export function opUrbanRoadsLotsAndForest([inField], params) {
  const field = inField.cloneShallow();
  const h = field.ensureMutableLayer('height');
  const slopeDeg = field.getLayer('slopeDeg');
  const biome = field.getLayer('biome');
  const riverMask = field.getLayer('riverMask');
  const W = field.width, H = field.height, N = W * H;
  const rng = new SeededRng((Number(params.seed) || 1337) + 8887);

  const roadMask = field.ensureMutableLayer('roadMask', 0);
  const buildMask = field.ensureMutableLayer('buildingMask', 0);
  const waterLevel = field.detail.get('waterLevel') || 0.8;
  const targetLots = Math.max(1, Math.min(8, Number(params.maxBuildings ?? 3)));

  // 1. Score candidate urban lots: flat terrain (low slope), dry land, near water/center (Cartographer causality!)
  const candidates = [];
  for (let z = 3; z < H - 3; z++) {
    for (let x = 3; x < W - 3; x++) {
      const i = z * W + x;
      if (biome[i] === BIOME_ID.WATER || (riverMask && riverMask[i] > 0.5)) continue;
      if (slopeDeg[i] > 18) continue;
      const distCenter = Math.hypot(x - W * 0.5, z - H * 0.5) / (W * 0.5);
      const score = (18 - slopeDeg[i]) * 2.0 + (1.0 - distCenter) * 8.0 + rng.next() * 2.0;
      candidates.push({ x, z, i, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const lots = [];
  const minLotSpacingCells = Math.max(5, Math.round(W * 0.24));
  for (const c of candidates) {
    if (lots.length >= targetLots) break;
    if (lots.some((l) => Math.hypot(l.gx - c.x, l.gz - c.z) < minLotSpacingCells)) continue;
    const [wx, wz] = field.gridToWorld(c.x, c.z);
    // Symbios terrain leveling/carving under each building lot!
    const lotElev = Math.max(waterLevel + 0.35, h[c.i]);
    const padR = 2;
    for (let dz = -padR; dz <= padR; dz++) {
      for (let dx = -padR; dx <= padR; dx++) {
        const nx = c.x + dx, nz = c.z + dz;
        if (nx >= 0 && nx < W && nz >= 0 && nz < H) {
          const ni = nz * W + nx;
          h[ni] = lotElev;
          buildMask[ni] = 1;
        }
      }
    }
    lots.push({
      id: `Lot_${lots.length + 1}`,
      gx: c.x, gz: c.z,
      worldPos: [Number(wx.toFixed(2)), Number(lotElev.toFixed(2)), Number(wz.toFixed(2))],
      width: 6.4,
      depth: 5.6,
    });
  }

  // 2. Symbios Tensor-Field primary street spine + Cartographer/AuraLite A* road network connecting lots!
  // STRICT COEXISTENCE: Roads connect FRONT DOOR CURBS and NEVER cut through buildingMask!
  const costGrid = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (buildMask[i] > 0.5) costGrid[i] = 1000.0; // NEVER route asphalt through a building!
    else if (biome[i] === BIOME_ID.WATER) costGrid[i] = 28.0; // bridge crossing expensive but possible
    else costGrid[i] = 1.0 + slopeDeg[i] * 0.45 + (riverMask && riverMask[i] > 0.5 ? 12.0 : 0);
  }

  const getLotCurbIdx = (lot) => {
    // Pick the front-door curb cell strictly outside the 3x3 buildingMask footprint (preferring South front door!)
    const offsets = [[0, 2], [0, -2], [2, 0], [-2, 0], [1, 2], [-1, 2]];
    for (const [dx, dz] of offsets) {
      const cx = Math.max(1, Math.min(W - 2, lot.gx + dx));
      const cz = Math.max(1, Math.min(H - 2, lot.gz + dz));
      if (buildMask[cz * W + cx] < 0.5) return cz * W + cx;
    }
    return lot.gz * W + lot.gx;
  };

  const roadPaths = [];
  // Connect lot front-door curbs sequentially via slope-aware A* (with existing-road cost discount!)
  for (let li = 1; li < lots.length; li++) {
    const startIdx = getLotCurbIdx(lots[li - 1]);
    const goalIdx = getLotCurbIdx(lots[li]);
    const path = aStarRoad(W, H, costGrid, startIdx, goalIdx);
    if (path.length > 1) {
      const cleanPath = path.filter((idx) => buildMask[idx] < 0.5);
      if (cleanPath.length > 0) roadPaths.push(cleanPath);
      for (const idx of cleanPath) {
        roadMask[idx] = 1;
        costGrid[idx] = Math.min(costGrid[idx], 0.35); // existing road discount -> natural trunk + branch!
      }
    }
  }

  // Also trace one Symbios tensor-field arterial boulevard following terrain contour through center
  const midZ = (H * 0.5) | 0;
  let tx = 2, tz = midZ;
  const tensorPath = [];
  for (let step = 0; step < W - 4; step++) {
    const ix = Math.max(1, Math.min(W - 2, Math.round(tx)));
    const iz = Math.max(1, Math.min(H - 2, Math.round(tz)));
    const i = iz * W + ix;
    if (buildMask[i] < 0.5) {
      tensorPath.push(i);
      roadMask[i] = 1;
    }
    // Tensor eigenvector blends Eastward arterial direction with terrain contour tangent!
    const gxGrad = h[iz * W + Math.min(W - 1, ix + 1)] - h[iz * W + Math.max(0, ix - 1)];
    const gzGrad = h[Math.min(H - 1, iz + 1) * W + ix] - h[Math.max(0, iz - 1) * W + ix];
    const contourZ = -gxGrad * 0.25;
    tx += 1.0;
    tz = Math.max(2, Math.min(H - 3, tz + Math.max(-0.45, Math.min(0.45, contourZ - gzGrad * 0.08))));
  }
  if (tensorPath.length > 2) roadPaths.push(tensorPath);

  // Smooth terrain height along roads (Symbios road carving!)
  for (let i = 0; i < N; i++) {
    if (roadMask[i] > 0.5 && h[i] < waterLevel + 0.15) {
      h[i] = waterLevel + 0.18; // bridge deck above water!
    }
  }

  // 3. AuraLite / TopoTopo Biome-Coherent Forest Scattering (STRICT coexistence: ZERO tree clipping houses or roads!)
  const trees = [];
  const maxTrees = Math.max(0, Math.min(40, Number(params.maxTrees ?? 18)));
  for (let attempt = 0; attempt < 320 && trees.length < maxTrees; attempt++) {
    const gx = rng.int(1, W - 2);
    const gz = rng.int(1, H - 2);
    const i = gz * W + gx;
    if (biome[i] !== BIOME_ID.FOREST && biome[i] !== BIOME_ID.SAVANNA) continue;
    if (roadMask[i] > 0.5 || buildMask[i] > 0.5 || slopeDeg[i] > 24) continue;
    // Keep a 1-cell clearance buffer from all roads & buildings so tree canopies NEVER clip walls or streets!
    let touchesInfra = false;
    for (let dz = -1; dz <= 1 && !touchesInfra; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ni = (gz + dz) * W + (gx + dx);
        if (roadMask[ni] > 0.5 || buildMask[ni] > 0.5) { touchesInfra = true; break; }
      }
    }
    if (touchesInfra) continue;
    const [wx, wz] = field.gridToWorld(gx, gz);
    // Strict Euclidean house footprint clearance!
    if (lots.some((l) => Math.hypot(l.worldPos[0] - wx, l.worldPos[2] - wz) < Math.max(l.width, l.depth) * 0.5 + 2.6)) continue;
    if (trees.some((t) => Math.hypot(t.pos[0] - wx, t.pos[2] - wz) < 3.2)) continue;
    trees.push({
      pos: [Number(wx.toFixed(2)), Number(h[i].toFixed(2)), Number(wz.toFixed(2))],
      scale: Number(rng.range(0.85, 1.35).toFixed(2)),
      biome: biome[i],
    });
  }

  field.computeSlopeAndCurvature('height');
  return { field, lots, roadPaths, trees };
}

// ---------------------------------------------------------------------------
// Full CICS v2.0 World Pipeline DAG (TopoTopo + Ymir + All 7 World Repos!)
// ---------------------------------------------------------------------------
export function createWorldPipelineDAG(params = {}) {
  const dag = new ProceduralDAG();
  dag.registerOperator('tectonic_terrain', opTectonicTerrain);
  dag.registerOperator('hydraulic_thermal_erosion', opHydraulicAndThermalErosion);
  dag.registerOperator('hydrology_rivers', opHydrologyRivers);
  dag.registerOperator('climate_biomes_splat', opClimateBiomesAndSplat);
  dag.registerOperator('urban_roads_lots_forest', opUrbanRoadsLotsAndForest);

  const seed = Number(params.seed) || 2026;
  dag.addNode('base_terrain', 'tectonic_terrain', {
    resolution: params.resolution || 24,
    worldSize: params.worldSize || 36,
    originX: params.origin?.[0] || 0,
    originZ: params.origin?.[2] || 0,
    maxHeight: params.maxHeight || 4.2,
    plates: params.plates || 6,
    algorithm: params.algorithm || 'tectonic_fbm',
    waterLevelFrac: params.waterLevelFrac ?? 0.22,
    seed,
  }, []);

  dag.addNode('eroded_terrain', 'hydraulic_thermal_erosion', {
    droplets: params.droplets ?? 900,
    thermalIterations: params.thermalIterations ?? 4,
    erosionRate: params.erosionRate ?? 0.28,
    depositionRate: params.depositionRate ?? 0.28,
    seed,
  }, ['base_terrain']);

  dag.addNode('hydrology', 'hydrology_rivers', {
    breachStrength: params.breachStrength ?? 0.5,
    riverThresholdFrac: params.riverThresholdFrac ?? 0.025,
  }, ['eroded_terrain']);

  dag.addNode('biomes', 'climate_biomes_splat', {
    baseTempC: params.baseTempC ?? 25.0,
    seed,
  }, ['hydrology']);

  dag.addNode('ecosystem', 'urban_roads_lots_forest', {
    maxBuildings: params.maxBuildings ?? 2,
    maxTrees: params.maxTrees ?? 14,
    seed,
  }, ['biomes']);

  return dag;
}

/**
 * Generate a complete Causal World Ecosystem (Terrain + Erosion + Rivers + Biomes + Roads +
 * Semantic Smart Houses + Forest) directly into playable, SICS-validated Cúanda 3D entities!
 */
export function generateCausalWorldEcosystem(opts = {}) {
  const origin = opts.origin || [0, 0, 0];
  const baseY = Number(origin[1]) || 0;
  const seed = Number(opts.seed) || 2026;
  const worldSize = Math.max(20, Math.min(64, Number(opts.worldSize) || 34));
  const resolution = Math.max(12, Math.min(32, Number(opts.resolution) || 18));
  const groupId = opts.groupId || `CICS_World_${seed}_${Date.now().toString(36).slice(-3)}`;

  const dag = opts.dag || createWorldPipelineDAG({
    origin,
    worldSize,
    resolution,
    maxHeight: opts.maxHeight || 3.6,
    droplets: opts.droplets ?? 800,
    maxBuildings: opts.maxBuildings ?? 2,
    maxTrees: opts.maxTrees ?? 12,
    algorithm: opts.algorithm || 'tectonic_fbm',
    seed,
  });

  const cooked = dag.cook('ecosystem');
  const { field, lots, roadPaths, trees } = cooked.value;
  const lodChunks = computeChunkLodGrid(field, origin, 6);

  const entities = [];
  const glbProps = [];
  let nextId = opts.startId || 97000;
  const cicsParams = {
    type: 'causal_world',
    origin: [...origin],
    worldSize,
    resolution,
    maxHeight: opts.maxHeight || 3.6,
    maxBuildings: opts.maxBuildings ?? 2,
    maxTrees: opts.maxTrees ?? 12,
    algorithm: opts.algorithm || 'tectonic_fbm',
    seed,
  };

  const h = field.getLayer('height');
  const biome = field.getLayer('biome');
  const roadMask = field.getLayer('roadMask');
  const riverMask = field.getLayer('riverMask');
  const waterLevel = field.detail.get('waterLevel') || 0.8;

  // 1. Emit terrain cells (clean non-overlapping terraced columns colored/textured by biome & road splatting!)
  const stride = field.width > 20 ? 2 : 1;
  const cellW = field.cellSizeX * stride - 0.02;
  const cellD = field.cellSizeZ * stride - 0.02;

  for (let gz = 0; gz < field.height - stride; gz += stride) {
    for (let gx = 0; gx < field.width - stride; gx += stride) {
      const i = gz * field.width + gx;
      const [wx, wz] = field.gridToWorld(gx + stride * 0.5, gz + stride * 0.5);
      const elev = Math.max(0.22, h[i]);
      const isRoad = roadMask[i] > 0.5;
      const isRiver = riverMask[i] > 0.5 || biome[i] === BIOME_ID.WATER;
      const bm = BIOME_META[Math.round(biome[i])] || BIOME_META[2];

      const pbrMat = isRoad ? 'pbr_asphalt' : (isRiver ? 'pbr_water' : bm.pbrMat);
      const col = isRoad ? [0.28, 0.30, 0.34] : (isRiver ? [0.16, 0.44, 0.66] : bm.color);
      const colH = isRiver ? Math.max(0.24, waterLevel) : elev;

      entities.push({
        id: nextId++,
        name: `${groupId}_Cell_${gx}_${gz}`,
        tag: isRoad ? 'road' : (isRiver ? 'water' : 'stairs_top'),
        kind: 0,
        pos: [Number(wx.toFixed(3)), Number(baseY.toFixed(3)), Number(wz.toFixed(3))],
        size: [Number(cellW.toFixed(3)), Number(colH.toFixed(3)), Number(cellD.toFixed(3))],
        color: col,
        pbrMat,
        solid: true,
        cicsGroup: groupId,
        cicsParams,
        editorCreated: true,
      });
    }
  }

  // 2. Build real Semantic Smart Houses (Aedifex + OpenGeometry CSG doors/windows!) on leveled urban lots!
  let buildingsBuilt = 0;
  for (let li = 0; li < lots.length; li++) {
    const lot = lots[li];
    const house = buildSemanticSmartHouse({
      name: `${groupId}_House${li + 1}`,
      origin: [lot.worldPos[0], baseY + lot.worldPos[1] + 0.01, lot.worldPos[2]],
      width: lot.width,
      depth: lot.depth,
      wallHeight: 2.9,
      startId: nextId,
      groupId,
      terrainField: null, // lot is already leveled by Symbios terrain carving!
      wallMat: li % 2 === 0 ? 'pbr_plaster' : 'pbr_brick_red',
    });
    nextId = house.nextId;
    for (const e of house.entities) {
      e.cicsParams = cicsParams;
      entities.push(e);
    }
    buildingsBuilt++;
  }

  // 3. Biome-coherent trees (trunk + foliage canopy, zero overlap!)
  for (let ti = 0; ti < trees.length; ti++) {
    const t = trees[ti];
    const trunkH = Number((1.65 * t.scale).toFixed(2));
    const canopyW = Number((1.55 * t.scale).toFixed(2));
    entities.push({
      id: nextId++,
      name: `${groupId}_TreeTrunk_${ti + 1}`,
      tag: 'prop',
      kind: 0,
      pos: [t.pos[0], Number((baseY + t.pos[1] + 0.01).toFixed(3)), t.pos[2]],
      size: [0.34, trunkH, 0.34],
      color: [0.42, 0.28, 0.16],
      pbrMat: 'pbr_wood_dark',
      solid: true,
      cicsGroup: groupId,
      cicsParams,
      editorCreated: true,
    });
    entities.push({
      id: nextId++,
      name: `${groupId}_TreeCanopy_${ti + 1}`,
      tag: 'prop',
      kind: 0,
      pos: [t.pos[0], Number((baseY + t.pos[1] + trunkH + 0.02).toFixed(3)), t.pos[2]],
      size: [canopyW, Number((1.35 * t.scale).toFixed(2)), canopyW],
      color: t.biome === BIOME_ID.FOREST ? [0.22, 0.48, 0.22] : [0.42, 0.58, 0.24],
      pbrMat: 'pbr_grass',
      solid: false,
      cicsGroup: groupId,
      cicsParams,
      editorCreated: true,
    });
  }

  const report = enforceGlobalSceneCoherence({ name: groupId, entities }, { isNoir: false });
  return {
    groupId,
    params: cicsParams,
    dag,
    dagReport: cooked.report,
    field,
    lots,
    roadPaths,
    trees,
    lodChunks,
    buildingsBuilt,
    entities,
    glbProps,
    report,
    nextId,
  };
}

// ---------------------------------------------------------------------------
// Cartographer Cultural Architectural Contexts & Non-Destructive City Expansion
// ---------------------------------------------------------------------------
export const URBAN_CULTURES = {
  luanda_modern:   { label: 'Luanda Moderna',       wallMats: ['pbr_plaster', 'pbr_concrete'],    roofMat: 'pbr_concrete',  floorMat: 'pbr_wood_oak',   lotW: 6.4, lotD: 5.6, wallH: 3.0 },
  angolan_village: { label: 'Aldeia / Savana',      wallMats: ['pbr_wood_cedar', 'pbr_plaster'],  roofMat: 'pbr_wood_dark', floorMat: 'pbr_stone',      lotW: 5.8, lotD: 5.2, wallH: 2.7 },
  noir_industrial: { label: 'Bairro Noir Industrial', wallMats: ['pbr_brick_red', 'pbr_concrete'], roofMat: 'pbr_asphalt',   floorMat: 'pbr_concrete_dark', lotW: 6.8, lotD: 5.8, wallH: 3.2 },
  coastal_citadel: { label: 'Cidadela Costeira',    wallMats: ['pbr_stone', 'pbr_plaster'],       roofMat: 'pbr_brick_red', floorMat: 'pbr_stone',      lotW: 6.2, lotD: 6.0, wallH: 3.1 },
};

/**
 * Cartographer `grow.ts`-inspired Non-Destructive City Expansion:
 * Adds new urban lots + connects them to existing road network via A* (reusing existing roads!)
 * WITHOUT destroying or moving any previously built structures!
 */
export function expandExistingCity(worldState, opts = {}) {
  if (!worldState || !worldState.field) return null;
  const field = worldState.field;
  const h = field.ensureMutableLayer('height');
  const slopeDeg = field.getLayer('slopeDeg');
  const biome = field.getLayer('biome');
  const riverMask = field.getLayer('riverMask');
  const roadMask = field.ensureMutableLayer('roadMask', 0);
  const buildMask = field.ensureMutableLayer('buildingMask', 0);
  const W = field.width, H = field.height, N = W * H;
  const waterLevel = field.detail.get('waterLevel') || 0.8;
  const baseY = Number(worldState.params?.origin?.[1]) || 0;
  const addCount = Math.max(1, Math.min(4, Number(opts.addBuildings) || 2));
  const culture = URBAN_CULTURES[opts.culture] || URBAN_CULTURES.luanda_modern;
  const existingLots = worldState.lots || [];
  const existingCount = existingLots.length;

  // Score free flat dry cells OUTSIDE existing built lots
  const candidates = [];
  for (let z = 3; z < H - 3; z++) {
    for (let x = 3; x < W - 3; x++) {
      const i = z * W + x;
      if (buildMask[i] > 0.5 || biome[i] === BIOME_ID.WATER || (riverMask && riverMask[i] > 0.5)) continue;
      if (slopeDeg[i] > 20) continue;
      // Prefer proximity to existing roads / settlements (organic urban sprawl!)
      let minDistLot = Infinity;
      for (const l of existingLots) minDistLot = Math.min(minDistLot, Math.hypot(l.gx - x, l.gz - z));
      const score = (20 - slopeDeg[i]) * 2.0 - Math.abs(minDistLot - 6.0) * 1.4;
      candidates.push({ x, z, i, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const newLots = [];
  const minSpacing = Math.max(4, Math.round(W * 0.20));
  for (const c of candidates) {
    if (newLots.length >= addCount) break;
    const allLots = [...existingLots, ...newLots];
    if (allLots.some((l) => Math.hypot(l.gx - c.x, l.gz - c.z) < minSpacing)) continue;

    const [wx, wz] = field.gridToWorld(c.x, c.z);
    const lotElev = Math.max(waterLevel + 0.35, h[c.i]);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = c.x + dx, nz = c.z + dz;
        if (nx >= 0 && nx < W && nz >= 0 && nz < H) {
          const ni = nz * W + nx;
          if (buildMask[ni] < 0.5) {
            h[ni] = lotElev;
            buildMask[ni] = 1;
          }
        }
      }
    }
    newLots.push({
      id: `Lot_${existingCount + newLots.length + 1}`,
      gx: c.x, gz: c.z,
      worldPos: [Number(wx.toFixed(2)), Number(lotElev.toFixed(2)), Number(wz.toFixed(2))],
      width: culture.lotW,
      depth: culture.lotD,
    });
  }

  // Connect each new lot to nearest existing lot via A* with existing-road discount!
  const costGrid = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (roadMask[i] > 0.5) costGrid[i] = 0.3;
    else if (biome[i] === BIOME_ID.WATER) costGrid[i] = 28.0;
    else costGrid[i] = 1.0 + slopeDeg[i] * 0.45;
  }

  const newRoadPaths = [];
  const newEntities = [];
  let nextId = opts.startId || (worldState.nextId || 98000);
  const groupId = worldState.groupId || `CICS_Expand_${Date.now().toString(36).slice(-3)}`;

  for (let li = 0; li < newLots.length; li++) {
    const lot = newLots[li];
    // Connect to nearest prior lot
    const anchorPool = existingLots.length > 0 ? existingLots : newLots.slice(0, li);
    if (anchorPool.length > 0) {
      let nearest = anchorPool[0];
      let bestD = Infinity;
      for (const a of anchorPool) {
        const d = Math.hypot(a.gx - lot.gx, a.gz - lot.gz);
        if (d < bestD) { bestD = d; nearest = a; }
      }
      const path = aStarRoad(W, H, costGrid, lot.gz * W + lot.gx, nearest.gz * W + nearest.gx);
      if (path.length > 1) {
        newRoadPaths.push(path);
        for (const idx of path) {
          roadMask[idx] = 1;
          costGrid[idx] = 0.3;
        }
      }
    }

    const house = buildSemanticSmartHouse({
      name: `${groupId}_ExpHouse_${existingCount + li + 1}`,
      origin: [lot.worldPos[0], baseY + lot.worldPos[1] + 0.01, lot.worldPos[2]],
      width: lot.width,
      depth: lot.depth,
      wallHeight: culture.wallH,
      startId: nextId,
      groupId,
      wallMat: culture.wallMats[(existingCount + li) % culture.wallMats.length],
      floorMat: culture.floorMat,
      roofMat: culture.roofMat,
    });
    nextId = house.nextId;
    for (const e of house.entities) newEntities.push(e);
  }

  // Persist into worldState non-destructively!
  worldState.lots = [...existingLots, ...newLots];
  worldState.roadPaths = [...(worldState.roadPaths || []), ...newRoadPaths];
  worldState.buildingsBuilt = (worldState.buildingsBuilt || 0) + newLots.length;
  worldState.nextId = nextId;
  field.computeSlopeAndCurvature('height');

  const report = enforceGlobalSceneCoherence({ name: `${groupId}_Expand`, entities: newEntities }, { isNoir: false });
  return {
    preservedLots: existingCount,
    addedLots: newLots,
    addedRoads: newRoadPaths.length,
    entities: newEntities,
    report,
    nextId,
  };
}

// ---------------------------------------------------------------------------
// Ymir `paint.rs`-inspired Live Interactive Terrain Brush (Sculpt / Road / River)
// ---------------------------------------------------------------------------
export function applyTerrainBrush(field, wx, wz, opts = {}) {
  if (!field) return false;
  const mode = opts.mode || 'raise'; // 'raise' | 'lower' | 'smooth' | 'road' | 'river'
  const radiusM = Math.max(1.5, Math.min(18, Number(opts.radius) || 4.5));
  const strength = Math.max(0.05, Math.min(2.5, Number(opts.strength) || 0.45));
  const h = field.ensureMutableLayer('height');
  const roadMask = field.ensureMutableLayer('roadMask', 0);
  const riverMask = field.ensureMutableLayer('riverMask', 0);
  const W = field.width, H = field.height;
  const waterLevel = field.detail.get('waterLevel') || 0.8;

  let modified = 0;
  const hCopy = mode === 'smooth' ? new Float32Array(h) : null;

  for (let gz = 0; gz < H; gz++) {
    for (let gx = 0; gx < W; gx++) {
      const [cx, cz] = field.gridToWorld(gx, gz);
      const dist = Math.hypot(cx - wx, cz - wz);
      if (dist > radiusM) continue;
      const falloff = Math.pow(1.0 - dist / radiusM, 2);
      const i = gz * W + gx;
      modified++;

      if (mode === 'raise') {
        h[i] += strength * falloff;
      } else if (mode === 'lower') {
        h[i] = Math.max(0.15, h[i] - strength * falloff);
      } else if (mode === 'smooth' && gx > 0 && gx < W - 1 && gz > 0 && gz < H - 1) {
        const avg = (hCopy[i - 1] + hCopy[i + 1] + hCopy[i - W] + hCopy[i + W] + hCopy[i]) / 5.0;
        h[i] = h[i] + (avg - h[i]) * Math.min(1, strength * falloff);
      } else if (mode === 'road') {
        if (falloff > 0.25) {
          roadMask[i] = 1;
          riverMask[i] = 0;
          if (h[i] < waterLevel + 0.2) h[i] = waterLevel + 0.22;
        }
      } else if (mode === 'river') {
        if (falloff > 0.22) {
          riverMask[i] = 1;
          roadMask[i] = 0;
          h[i] = Math.max(0.2, Math.min(h[i], waterLevel * 0.9));
        }
      }
    }
  }

  if (modified > 0) {
    field.computeSlopeAndCurvature('height');
    opClimateBiomesAndSplat([field], { seed: 1337 });
    // Copy updated biome/splat layers back onto `field` in place
    const updated = opClimateBiomesAndSplat([field], { seed: 1337 });
    for (const ln of ['biome', 'temperature', 'moisture', 'splatGrass', 'splatDirt', 'splatRock', 'splatSnow']) {
      const arr = updated.getLayer(ln);
      if (arr) field.setLayer(ln, arr);
    }
  }
  return modified > 0;
}

