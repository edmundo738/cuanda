/**
 * CÚANDA ENGINE — CICS v2.0 Layer 1: Deterministic Procedural DAG & Multi-Layer Data Fields
 * ==========================================================================================
 * Synthesizes core architectural patterns studied from:
 *   • Ymir (liminalfield/ymir): Multi-layer 2D Field (`height`, `slope`, `curvature`, `waterFlow`,
 *     `sediment`, `temperature`, `moisture`, `biome`, `roadMask`, `buildingMask`) with canonical
 *     FNV-1a content hashing and copy-on-write layer sharing.
 *   • TopoTopo (topotopo-dev/topotopo): Pull-based lazy DAG evaluation with content-addressed
 *     signature caching (`hash(type, resolvedParams, inputSigs)`), cycle validation & per-node timing.
 *   • davudk/procedural-world-generation & AuraLite-world-generator: Hierarchical staged pipeline
 *     with deterministic forked PRNG streams so editing a downstream stage reuses upstream outputs.
 */

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (PCG32-inspired Mulberry32 + FNV-1a 64/32 Hash)
// ---------------------------------------------------------------------------
export function fnv1a32(str, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function hashObject(obj) {
  const canonical = JSON.stringify(obj, (k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Float32Array) && !(v instanceof Uint8Array)) {
      const sorted = {};
      for (const key of Object.keys(v).sort()) sorted[key] = v[key];
      return sorted;
    }
    return v;
  });
  return fnv1a32(canonical).toString(16).padStart(8, '0');
}

export class SeededRng {
  constructor(seed = 1337) {
    this.state = (typeof seed === 'string' ? fnv1a32(seed) : (seed >>> 0)) || 1;
  }
  next() {
    let t = (this.state += 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  fork(label) {
    const mixed = fnv1a32(String(label), this.state ^ 0x9e3779b9);
    return new SeededRng(mixed);
  }
}

// ---------------------------------------------------------------------------
// Ymir-inspired Multi-Layer 2D Field (`DataField2D`)
// ---------------------------------------------------------------------------
export class DataField2D {
  /**
   * @param {number} width  Grid resolution in X
   * @param {number} height Grid resolution in Z
   * @param {{minX:number, maxX:number, minZ:number, maxZ:number}} region World bounds
   */
  constructor(width, height, region = null) {
    this.width = Math.max(2, width | 0);
    this.height = Math.max(2, height | 0);
    this.len = this.width * this.height;
    this.region = region || { minX: -24, maxX: 24, minZ: -24, maxZ: 24 };
    this.cellSizeX = (this.region.maxX - this.region.minX) / (this.width - 1);
    this.cellSizeZ = (this.region.maxZ - this.region.minZ) / (this.height - 1);
    /** @type {Map<string, Float32Array>} */
    this.layers = new Map();
    /** @type {Map<string, number>} */
    this.detail = new Map();
  }

  /** Shallow copy-on-write clone (unchanged layers share underlying Float32Array like Ymir Arc<Layer>). */
  cloneShallow() {
    const f = new DataField2D(this.width, this.height, { ...this.region });
    for (const [k, arr] of this.layers.entries()) f.layers.set(k, arr);
    for (const [k, v] of this.detail.entries()) f.detail.set(k, v);
    return f;
  }

  /** Ensure a mutable copy of a named layer exists. */
  ensureMutableLayer(name, initVal = 0) {
    const prev = this.layers.get(name);
    const next = new Float32Array(this.len);
    if (prev) next.set(prev);
    else if (initVal !== 0) next.fill(initVal);
    this.layers.set(name, next);
    return next;
  }

  setLayer(name, data) {
    if (!(data instanceof Float32Array) || data.length !== this.len) {
      throw new Error(`DataField2D.setLayer(${name}): expected Float32Array(${this.len})`);
    }
    this.layers.set(name, data);
    return this;
  }

  getLayer(name) {
    return this.layers.get(name) || null;
  }

  layerNames() {
    return [...this.layers.keys()].sort();
  }

  idx(x, z) {
    return z * this.width + x;
  }

  gridToWorld(gx, gz) {
    return [
      this.region.minX + gx * this.cellSizeX,
      this.region.minZ + gz * this.cellSizeZ,
    ];
  }

  worldToGrid(wx, wz) {
    return [
      (wx - this.region.minX) / this.cellSizeX,
      (wz - this.region.minZ) / this.cellSizeZ,
    ];
  }

  /** Bilinear sample of any layer in world coordinates (wx, wz). */
  sampleWorld(layerName, wx, wz, fallback = 0) {
    const arr = this.layers.get(layerName);
    if (!arr) return fallback;
    const [gx, gz] = this.worldToGrid(wx, wz);
    return this.sampleGrid(arr, gx, gz);
  }

  /** Bilinear sample of a Float32Array in grid coordinates (gx, gz). */
  sampleGrid(arr, gx, gz) {
    const x = Math.max(0, Math.min(this.width - 1.0001, gx));
    const z = Math.max(0, Math.min(this.height - 1.0001, gz));
    const x0 = x | 0;
    const z0 = z | 0;
    const x1 = Math.min(this.width - 1, x0 + 1);
    const z1 = Math.min(this.height - 1, z0 + 1);
    const tx = x - x0;
    const tz = z - z0;
    const v00 = arr[z0 * this.width + x0];
    const v10 = arr[z0 * this.width + x1];
    const v01 = arr[z1 * this.width + x0];
    const v11 = arr[z1 * this.width + x1];
    return (v00 * (1 - tx) + v10 * tx) * (1 - tz) + (v01 * (1 - tx) + v11 * tx) * tz;
  }

  /** Compute Ymir-style derived topographic layers: slope (radians & normalized) + Laplacian curvature. */
  computeSlopeAndCurvature(heightLayer = 'height') {
    const h = this.layers.get(heightLayer);
    if (!h) return this;
    const W = this.width;
    const H = this.height;
    const slope = new Float32Array(this.len);
    const slopeDeg = new Float32Array(this.len);
    const curvature = new Float32Array(this.len);
    const dxInv = 1 / (2 * Math.max(1e-4, this.cellSizeX));
    const dzInv = 1 / (2 * Math.max(1e-4, this.cellSizeZ));

    for (let z = 0; z < H; z++) {
      const zm = Math.max(0, z - 1);
      const zp = Math.min(H - 1, z + 1);
      for (let x = 0; x < W; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(W - 1, x + 1);
        const i = z * W + x;
        const hc = h[i];
        const gx = (h[z * W + xp] - h[z * W + xm]) * dxInv;
        const gz = (h[zp * W + x] - h[zm * W + x]) * dzInv;
        const grad = Math.hypot(gx, gz);
        slope[i] = Math.min(1.0, grad);
        slopeDeg[i] = Math.atan(grad) * (180 / Math.PI);
        const lap = (h[z * W + xp] + h[z * W + xm] + h[zp * W + x] + h[zm * W + x] - 4 * hc);
        curvature[i] = Math.max(-1, Math.min(1, lap * 2.5));
      }
    }
    this.layers.set('slope', slope);
    this.layers.set('slopeDeg', slopeDeg);
    this.layers.set('curvature', curvature);
    return this;
  }

  /** Canonical deterministic content hash across ordered layers (Ymir FNV-1a pattern). */
  contentHash() {
    let h = 0x811c9dc5;
    h = fnv1a32(`${this.width}x${this.height}`, h);
    for (const name of this.layerNames()) {
      h = fnv1a32(name, h);
      const arr = this.layers.get(name);
      const stride = Math.max(1, (arr.length / 64) | 0);
      for (let i = 0; i < arr.length; i += stride) {
        h = fnv1a32(Math.round(arr[i] * 1000).toString(36), h);
      }
    }
    return h.toString(16).padStart(8, '0');
  }
}

// ---------------------------------------------------------------------------
// TopoTopo-inspired Pull-Based Content-Addressed Procedural DAG Engine
// ---------------------------------------------------------------------------
export class ProceduralDAG {
  constructor() {
    /** @type {Map<string, {type:string, params:object, inputs:string[]}>} */
    this.nodes = new Map();
    /** @type {Map<string, (inputs:any[], params:object, ctx:object) => any>} */
    this.operators = new Map();
    /** @type {Map<string, {sig:string, value:any, ms:number}>} */
    this.cache = new Map();
    this.lastReport = [];
  }

  registerOperator(type, fn) {
    this.operators.set(type, fn);
    return this;
  }

  addNode(id, type, params = {}, inputs = []) {
    if (!this.operators.has(type)) {
      throw new Error(`ProceduralDAG: unknown operator '${type}' for node '${id}'`);
    }
    this.nodes.set(id, { id, type, params: { ...params }, inputs: [...inputs] });
    return this;
  }

  setParam(id, key, value) {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`ProceduralDAG.setParam: unknown node '${id}'`);
    n.params = { ...n.params, [key]: value };
    return this;
  }

  /** Topological validation (detects missing inputs and cycles before cooking). */
  validate(targetId) {
    const state = new Map(); // 0=unvisited, 1=visiting, 2=done
    const order = [];
    const visit = (id) => {
      const s = state.get(id) || 0;
      if (s === 1) throw new Error(`ProceduralDAG: cycle detected at node '${id}'`);
      if (s === 2) return;
      const node = this.nodes.get(id);
      if (!node) throw new Error(`ProceduralDAG: missing node '${id}'`);
      state.set(id, 1);
      for (const inp of node.inputs) visit(inp);
      state.set(id, 2);
      order.push(id);
    };
    visit(targetId);
    return order;
  }

  /**
   * Pull-based lazy cook with content-addressed caching (TopoTopo pattern):
   * unchanged upstream nodes return cached outputs in 0.00ms!
   */
  cook(targetId, context = {}) {
    const order = this.validate(targetId);
    const sigByNode = new Map();
    const valByNode = new Map();
    const report = [];

    for (const id of order) {
      const node = this.nodes.get(id);
      const inputSigs = node.inputs.map((inp) => sigByNode.get(inp));
      const sig = hashObject({ type: node.type, params: node.params, inputSigs });
      sigByNode.set(id, sig);

      const cached = this.cache.get(id);
      if (cached && cached.sig === sig) {
        valByNode.set(id, cached.value);
        report.push({ id, type: node.type, sig, cached: true, ms: 0 });
        continue;
      }

      const op = this.operators.get(node.type);
      const inputs = node.inputs.map((inp) => valByNode.get(inp));
      const t0 = performance.now();
      const value = op(inputs, node.params, { ...context, nodeId: id, sig });
      const ms = Number((performance.now() - t0).toFixed(2));

      this.cache.set(id, { sig, value, ms });
      valByNode.set(id, value);
      report.push({ id, type: node.type, sig, cached: false, ms });
    }

    this.lastReport = report;
    return {
      value: valByNode.get(targetId),
      signature: sigByNode.get(targetId),
      report,
    };
  }

  clearCache() {
    this.cache.clear();
  }
}
