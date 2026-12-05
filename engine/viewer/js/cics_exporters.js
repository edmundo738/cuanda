/**
 * CÚANDA ENGINE — Real 3D Asset Exporters (.OBJ Wavefront, .GLB glTF 2.0 Binary, Heightmap)
 * ==========================================================================================
 * Synthesizes export pipelines studied from:
 *   • Aedifex (GLB / OBJ architectural export)
 *   • AuraLite-world-generator (OBJ scene & heightmap export)
 *   • OpenGeometry & procedural-terrain-generator (solid mesh & heightmap export)
 *
 * Pure zero-dependency ES module — works in both Browser and Node.js!
 */

import { buildSmoothTerrainMeshData } from './terrain_splat_renderer.js?v=9.0';

// 6 faces of a unit box centered on X/Z in [-0.5, 0.5] and Y in [0, 1]
const BOX_FACES = [
  { n: [ 0,  1,  0], v: [[-0.5, 1, -0.5], [-0.5, 1,  0.5], [ 0.5, 1,  0.5], [ 0.5, 1, -0.5]] },
  { n: [ 0, -1,  0], v: [[-0.5, 0,  0.5], [-0.5, 0, -0.5], [ 0.5, 0, -0.5], [ 0.5, 0,  0.5]] },
  { n: [ 0,  0,  1], v: [[-0.5, 0,  0.5], [ 0.5, 0,  0.5], [ 0.5, 1,  0.5], [-0.5, 1,  0.5]] },
  { n: [ 0,  0, -1], v: [[ 0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [ 0.5, 1, -0.5]] },
  { n: [ 1,  0,  0], v: [[ 0.5, 0,  0.5], [ 0.5, 0, -0.5], [ 0.5, 1, -0.5], [ 0.5, 1,  0.5]] },
  { n: [-1,  0,  0], v: [[-0.5, 0, -0.5], [-0.5, 0,  0.5], [-0.5, 1,  0.5], [-0.5, 1, -0.5]] },
];

/** Gather combined triangle geometry (positions, normals, colors, indices) from entities + optional terrainField. */
export function buildCombinedSceneBuffers(entities = [], terrainField = null, terrainBaseY = 0) {
  const posList = [];
  const normList = [];
  const colList = [];
  const idxList = [];
  let vertOffset = 0;

  for (const e of entities) {
    if (!e || !Array.isArray(e.pos) || !Array.isArray(e.size)) continue;
    const [px, py, pz] = e.pos;
    const [sx, sy, sz] = e.size;
    const col = Array.isArray(e.color) ? e.color : [0.75, 0.75, 0.75];

    for (const f of BOX_FACES) {
      const base = vertOffset;
      for (const lv of f.v) {
        posList.push(px + lv[0] * sx, py + lv[1] * sy, pz + lv[2] * sz);
        normList.push(f.n[0], f.n[1], f.n[2]);
        colList.push(col[0], col[1], col[2]);
        vertOffset++;
      }
      idxList.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  if (terrainField) {
    const tm = buildSmoothTerrainMeshData(terrainField);
    const base = vertOffset;
    const stride = 12;
    for (let i = 0; i < tm.vertexCount; i++) {
      const o = i * stride;
      posList.push(tm.vertices[o], tm.vertices[o + 1] + terrainBaseY, tm.vertices[o + 2]);
      normList.push(tm.vertices[o + 3], tm.vertices[o + 4], tm.vertices[o + 5]);
      // Approximate vertex color from splat weights (Grass/Dirt/Rock/Snow)
      const wg = tm.vertices[o + 6], wd = tm.vertices[o + 7], wr = tm.vertices[o + 8], ws = tm.vertices[o + 9];
      const road = tm.vertices[o + 10], water = tm.vertices[o + 11];
      let r = wg * 0.35 + wd * 0.52 + wr * 0.48 + ws * 0.90;
      let g = wg * 0.54 + wd * 0.40 + wr * 0.46 + ws * 0.92;
      let b = wg * 0.24 + wd * 0.26 + wr * 0.44 + ws * 0.96;
      if (road > 0.5) { r = 0.24; g = 0.25; b = 0.28; }
      else if (water > 0.5) { r = 0.14; g = 0.42; b = 0.62; }
      colList.push(r, g, b);
      vertOffset++;
    }
    for (let k = 0; k < tm.indices.length; k++) {
      idxList.push(base + tm.indices[k]);
    }
  }

  return {
    positions: new Float32Array(posList),
    normals: new Float32Array(normList),
    colors: new Float32Array(colList),
    indices: new Uint32Array(idxList),
    vertexCount: vertOffset,
    triangleCount: Math.floor(idxList.length / 3),
  };
}

/**
 * Export entities + optional smooth terrain field to standard Wavefront `.OBJ` text.
 */
export function exportToOBJ(entities = [], terrainField = null, opts = {}) {
  const name = opts.name || 'Cuanda_Scene';
  const buf = buildCombinedSceneBuffers(entities, terrainField, opts.terrainBaseY || 0);
  const lines = [
    `# Exported by Cuanda Engine CICS v2.0`,
    `# Vertices: ${buf.vertexCount} | Triangles: ${buf.triangleCount}`,
    `o ${name}`,
  ];
  for (let i = 0; i < buf.vertexCount; i++) {
    const o = i * 3;
    lines.push(`v ${buf.positions[o].toFixed(4)} ${buf.positions[o + 1].toFixed(4)} ${buf.positions[o + 2].toFixed(4)}`);
  }
  for (let i = 0; i < buf.vertexCount; i++) {
    const o = i * 3;
    lines.push(`vn ${buf.normals[o].toFixed(4)} ${buf.normals[o + 1].toFixed(4)} ${buf.normals[o + 2].toFixed(4)}`);
  }
  for (let t = 0; t < buf.indices.length; t += 3) {
    const a = buf.indices[t] + 1;
    const b = buf.indices[t + 1] + 1;
    const c = buf.indices[t + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Export entities + optional smooth terrain field to a valid Khronos glTF 2.0 Binary (`.GLB`) Uint8Array!
 */
export function exportToGLB(entities = [], terrainField = null, opts = {}) {
  const name = opts.name || 'Cuanda_Scene';
  const buf = buildCombinedSceneBuffers(entities, terrainField, opts.terrainBaseY || 0);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < buf.vertexCount; i++) {
    const o = i * 3;
    const x = buf.positions[o], y = buf.positions[o + 1], z = buf.positions[o + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) { minX = minY = minZ = 0; maxX = maxY = maxZ = 0; }

  const posBytes = buf.positions.byteLength;
  const normBytes = buf.normals.byteLength;
  const colBytes = buf.colors.byteLength;
  const idxBytes = buf.indices.byteLength;
  const binRawLen = posBytes + normBytes + colBytes + idxBytes;
  const binPadLen = (binRawLen + 3) & ~3;

  const gltf = {
    asset: { version: '2.0', generator: 'Cuanda Engine CICS v2.0 Exporter' },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{
      name,
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
        indices: 3,
        mode: 4,
      }],
    }],
    buffers: [{ byteLength: binPadLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes, byteLength: normBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes + normBytes, byteLength: colBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes + normBytes + colBytes, byteLength: idxBytes, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: buf.vertexCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: buf.vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: buf.vertexCount, type: 'VEC3' },
      { bufferView: 3, componentType: 5125, count: buf.indices.length, type: 'SCALAR' },
    ],
  };

  const enc = new TextEncoder();
  const jsonBytes = enc.encode(JSON.stringify(gltf));
  const jsonPadLen = (jsonBytes.length + 3) & ~3;
  const totalLen = 12 + 8 + jsonPadLen + 8 + binPadLen;

  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  // GLB Header: magic 'glTF', version 2, totalLength
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  // Chunk 0: JSON (0x4E4F534A)
  dv.setUint32(12, jsonPadLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = jsonBytes.length; i < jsonPadLen; i++) out[20 + i] = 0x20; // space pad
  // Chunk 1: BIN (0x004E4942)
  const binChunkOff = 20 + jsonPadLen;
  dv.setUint32(binChunkOff, binPadLen, true);
  dv.setUint32(binChunkOff + 4, 0x004e4942, true);
  const binStart = binChunkOff + 8;
  out.set(new Uint8Array(buf.positions.buffer), binStart);
  out.set(new Uint8Array(buf.normals.buffer), binStart + posBytes);
  out.set(new Uint8Array(buf.colors.buffer), binStart + posBytes + normBytes);
  out.set(new Uint8Array(buf.indices.buffer), binStart + posBytes + normBytes + colBytes);

  return out;
}

/** Browser helper to trigger a direct file download (.glb, .obj, .json, .png). */
export function triggerDownload(filename, content, mime = 'application/octet-stream') {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
