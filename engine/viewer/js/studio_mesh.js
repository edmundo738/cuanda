// Cúanda 3D Studio — Universal GLB/OBJ Loader, GLB Exporter, Raycaster & Live Mesh Surgery Engine
// Zero external dependencies. Designed to inspect, annotate, and surgically repair AI-generated 3D models.

import { buildHumanBaseMesh, evaluateSkinnedMesh } from './human_base_mesh.js?v=3.8';

export function mat4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

export function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c*4 + r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
    }
  }
  return o;
}

function mat4FromTRS(t = [0,0,0], q = [0,0,0,1], s = [1,1,1]) {
  const [x, y, z, w] = q;
  const x2 = x+x, y2 = y+y, z2 = z+z;
  const xx = x*x2, xy = x*y2, xz = x*z2;
  const yy = y*y2, yz = y*z2, zz = z*z2;
  const wx = w*x2, wy = w*y2, wz = w*z2;
  const [sx, sy, sz] = s;
  return new Float32Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx,       (xz - wy) * sx,       0,
    (xy - wz) * sy,       (1 - (xx + zz)) * sy, (yz + wx) * sy,       0,
    (xz + wy) * sz,       (yz - wx) * sz,       (1 - (xx + yy)) * sz, 0,
    t[0],                 t[1],                 t[2],                 1,
  ]);
}

function transformPoint(m, x, y, z) {
  return [
    m[0]*x + m[4]*y + m[8]*z + m[12],
    m[1]*x + m[5]*y + m[9]*z + m[13],
    m[2]*x + m[6]*y + m[10]*z + m[14],
  ];
}

// Recompute clean area-weighted smooth normals for any editable mesh
export function recomputeNormals(mesh) {
  const nV = mesh.positions.length / 3;
  const norms = new Float32Array(nV * 3);
  const pos = mesh.positions;
  const idx = mesh.indices;

  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i+1] * 3, c = idx[i+2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b+1] - pos[a+1], uz = pos[b+2] - pos[a+2];
    const vx = pos[c] - pos[a], vy = pos[c+1] - pos[a+1], vz = pos[c+2] - pos[a+2];
    const nx = uy*vz - uz*vy;
    const ny = uz*vx - ux*vz;
    const nz = ux*vy - uy*vx;
    norms[a] += nx; norms[a+1] += ny; norms[a+2] += nz;
    norms[b] += nx; norms[b+1] += ny; norms[b+2] += nz;
    norms[c] += nx; norms[c+1] += ny; norms[c+2] += nz;
  }

  for (let i = 0; i < nV; i++) {
    const o = i * 3;
    const l = Math.hypot(norms[o], norms[o+1], norms[o+2]) || 1;
    norms[o] /= l; norms[o+1] /= l; norms[o+2] /= l;
  }
  mesh.normals = norms;
  return mesh;
}

export function cloneMesh(mesh) {
  return {
    name: mesh.name,
    positions: new Float32Array(mesh.positions),
    normals: new Float32Array(mesh.normals),
    uvs: new Float32Array(mesh.uvs),
    colors: new Float32Array(mesh.colors),
    indices: new Uint32Array(mesh.indices),
    textureUrl: mesh.textureUrl || null,
    textureBytes: mesh.textureBytes || null,
    textureMime: mesh.textureMime || null,
  };
}

export function createFromBaseMannequin(gender = 'female') {
  const rig = buildHumanBaseMesh(gender);
  const ev = evaluateSkinnedMesh(rig, {}, 64);
  const nV = rig.vertCount;
  const positions = new Float32Array(ev.pos);
  const uvs = new Float32Array(nV * 2);
  const colors = new Float32Array(nV * 3);
  for (let i = 0; i < nV; i++) {
    colors[i*3] = 0.78; colors[i*3+1] = 0.77; colors[i*3+2] = 0.75;
  }
  const indices = new Uint32Array(rig.tris.length * 3);
  for (let t = 0; t < rig.tris.length; t++) {
    indices[t*3] = rig.tris[t].a;
    indices[t*3+1] = rig.tris[t].b;
    indices[t*3+2] = rig.tris[t].c;
  }
  const mesh = {
    name: gender === 'male' ? 'cuanda_base_male.glb' : 'cuanda_base_female.glb',
    positions,
    normals: new Float32Array(nV * 3),
    uvs,
    colors,
    indices,
    textureUrl: null,
  };
  return recomputeNormals(mesh);
}

// =========================================================================
// GLB (glTF 2.0 Binary) PARSER — Handles node hierarchy, textures, vertex colors!
// =========================================================================
export function parseGLB(arrayBuffer, filename = 'model.glb') {
  const dv = new DataView(arrayBuffer);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Ficheiro inválido: cabeçalho GLB (glTF) não encontrado.');
  }
  let offset = 12;
  let gltf = null;
  let binChunk = null;

  while (offset + 8 <= dv.byteLength) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    if (chunkType === 0x4e4f534a) {
      const txt = new TextDecoder().decode(new Uint8Array(arrayBuffer, start, chunkLen));
      gltf = JSON.parse(txt);
    } else if (chunkType === 0x004e4942) {
      binChunk = new Uint8Array(arrayBuffer, start, chunkLen);
    }
    offset = start + chunkLen;
  }
  if (!gltf || !binChunk) throw new Error('GLB incompleto (falta chunk JSON ou BIN).');

  const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function readAccessor(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const compSize = COMP_SIZE[acc.componentType];
    const numComp = TYPE_COUNT[acc.type];
    const stride = bv.byteStride || (compSize * numComp);
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const out = new Float32Array(acc.count * numComp);
    const view = new DataView(binChunk.buffer, binChunk.byteOffset, binChunk.byteLength);

    for (let i = 0; i < acc.count; i++) {
      const p = base + i * stride;
      for (let k = 0; k < numComp; k++) {
        const o = p + k * compSize;
        let v = 0;
        switch (acc.componentType) {
          case 5126: v = view.getFloat32(o, true); break;
          case 5125: v = view.getUint32(o, true); break;
          case 5123: v = view.getUint16(o, true) / (acc.normalized ? 65535 : 1); break;
          case 5122: v = view.getInt16(o, true) / (acc.normalized ? 32767 : 1); break;
          case 5121: v = view.getUint8(o) / (acc.normalized ? 255 : 1); break;
          case 5120: v = view.getInt8(o) / (acc.normalized ? 127 : 1); break;
        }
        out[i * numComp + k] = v;
      }
    }
    return { data: out, count: acc.count, numComp };
  }

  // Extract baseColorTexture (following glTF material -> texture -> image source!)
  let textureUrl = null;
  let textureBytes = null;
  let textureMime = null;
  if (gltf.images && gltf.images.length > 0) {
    let imgIdx = 0;
    const mat0 = gltf.materials && gltf.materials[0];
    const texIdx = mat0?.pbrMetallicRoughness?.baseColorTexture?.index;
    if (texIdx !== undefined && gltf.textures && gltf.textures[texIdx] && gltf.textures[texIdx].source !== undefined) {
      imgIdx = gltf.textures[texIdx].source;
    }
    const img0 = gltf.images[imgIdx] || gltf.images[0];
    if (img0 && img0.bufferView !== undefined && gltf.bufferViews && gltf.bufferViews[img0.bufferView]) {
      const bv = gltf.bufferViews[img0.bufferView];
      textureBytes = binChunk.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      textureMime = img0.mimeType || 'image/png';
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        textureUrl = URL.createObjectURL(new Blob([textureBytes], { type: textureMime }));
      }
    }
  }

  const allPos = [];
  const allUv = [];
  const allCol = [];
  const allIdx = [];
  let vertBase = 0;

  function appendPrimitive(prim, worldM) {
    if (prim.attributes.POSITION === undefined) return;
    const posAcc = readAccessor(prim.attributes.POSITION);
    const uvAcc = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(prim.attributes.TEXCOORD_0) : null;
    const colAcc = prim.attributes.COLOR_0 !== undefined ? readAccessor(prim.attributes.COLOR_0) : null;

    let matFactor = [0.80, 0.79, 0.77];
    if (prim.material !== undefined && gltf.materials && gltf.materials[prim.material]) {
      const pbr = gltf.materials[prim.material].pbrMetallicRoughness;
      if (pbr && pbr.baseColorFactor) matFactor = pbr.baseColorFactor.slice(0, 3);
    }

    for (let i = 0; i < posAcc.count; i++) {
      const pt = transformPoint(worldM, posAcc.data[i*3], posAcc.data[i*3+1], posAcc.data[i*3+2]);
      allPos.push(pt[0], pt[1], pt[2]);
      if (uvAcc) allUv.push(uvAcc.data[i*2], uvAcc.data[i*2+1]);
      else allUv.push(0, 0);
      if (colAcc) {
        const cStr = colAcc.numComp;
        allCol.push(colAcc.data[i*cStr] * matFactor[0], colAcc.data[i*cStr+1] * matFactor[1], colAcc.data[i*cStr+2] * matFactor[2]);
      } else {
        allCol.push(matFactor[0], matFactor[1], matFactor[2]);
      }
    }

    if (prim.indices !== undefined) {
      const idxAcc = readAccessor(prim.indices);
      for (let i = 0; i < idxAcc.count; i++) allIdx.push(vertBase + Math.round(idxAcc.data[i]));
    } else {
      for (let i = 0; i < posAcc.count; i++) allIdx.push(vertBase + i);
    }
    vertBase += posAcc.count;
  }

  // Traverse node graph with world matrices
  const nodes = gltf.nodes || [];
  function visitNode(nIdx, parentM) {
    const n = nodes[nIdx];
    if (!n) return;
    let localM = mat4Identity();
    if (n.matrix) localM = new Float32Array(n.matrix);
    else if (n.translation || n.rotation || n.scale) {
      localM = mat4FromTRS(n.translation || [0,0,0], n.rotation || [0,0,0,1], n.scale || [1,1,1]);
    }
    const worldM = mat4Mul(parentM, localM);
    if (n.mesh !== undefined && gltf.meshes && gltf.meshes[n.mesh]) {
      for (const prim of gltf.meshes[n.mesh].primitives) appendPrimitive(prim, worldM);
    }
    if (n.children) {
      for (const c of n.children) visitNode(c, worldM);
    }
  }

  const sceneIdx = gltf.scene || 0;
  if (gltf.scenes && gltf.scenes[sceneIdx] && gltf.scenes[sceneIdx].nodes) {
    for (const rootIdx of gltf.scenes[sceneIdx].nodes) visitNode(rootIdx, mat4Identity());
  } else if (gltf.meshes) {
    for (const m of gltf.meshes) {
      for (const prim of m.primitives) appendPrimitive(prim, mat4Identity());
    }
  }

  if (allPos.length === 0) throw new Error('GLB não contém geometria 3D.');

  const mesh = {
    name: filename,
    positions: new Float32Array(allPos),
    normals: new Float32Array(allPos.length),
    uvs: new Float32Array(allUv),
    colors: new Float32Array(allCol),
    indices: new Uint32Array(allIdx),
    textureUrl,
    textureBytes,
    textureMime,
  };
  return recomputeNormals(mesh);
}

// =========================================================================
// OBJ PARSER (Supports quads, ngons, vertex colors, negative indices!)
// =========================================================================
export function parseOBJ(text, filename = 'model.obj') {
  const rawV = [];
  const rawC = [];
  const rawVT = [];
  const outPos = [];
  const outUv = [];
  const outCol = [];
  const outIdx = [];
  const vertMap = new Map();

  for (const lineRaw of text.split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p[0] === 'v' && p.length >= 4) {
      rawV.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
      if (p.length >= 7) rawC.push([parseFloat(p[4]), parseFloat(p[5]), parseFloat(p[6])]);
      else rawC.push([0.78, 0.77, 0.75]);
    } else if (p[0] === 'vt' && p.length >= 3) {
      rawVT.push([parseFloat(p[1]), 1.0 - parseFloat(p[2])]);
    } else if (p[0] === 'f' && p.length >= 4) {
      const faceVerts = [];
      for (let i = 1; i < p.length; i++) {
        const seg = p[i].split('/');
        let vi = parseInt(seg[0], 10);
        vi = vi < 0 ? rawV.length + vi : vi - 1;
        let vti = seg[1] ? parseInt(seg[1], 10) : 0;
        vti = vti < 0 ? rawVT.length + vti : vti - 1;
        const key = `${vi}_${vti}`;
        let id = vertMap.get(key);
        if (id === undefined) {
          id = outPos.length / 3;
          const v = rawV[vi] || [0,0,0];
          const c = rawC[vi] || [0.78, 0.77, 0.75];
          const uv = (vti >= 0 && rawVT[vti]) ? rawVT[vti] : [0, 0];
          outPos.push(v[0], v[1], v[2]);
          outCol.push(c[0], c[1], c[2]);
          outUv.push(uv[0], uv[1]);
          vertMap.set(key, id);
        }
        faceVerts.push(id);
      }
      for (let k = 1; k + 1 < faceVerts.length; k++) {
        outIdx.push(faceVerts[0], faceVerts[k], faceVerts[k+1]);
      }
    }
  }
  if (outPos.length === 0) throw new Error('OBJ sem vértices válidos.');
  return recomputeNormals({
    name: filename,
    positions: new Float32Array(outPos),
    normals: new Float32Array(outPos.length),
    uvs: new Float32Array(outUv),
    colors: new Float32Array(outCol),
    indices: new Uint32Array(outIdx),
    textureUrl: null,
  });
}

// =========================================================================
// SPEC-COMPLIANT GLB (glTF 2.0) EXPORTER
// =========================================================================
export function exportGLB(mesh) {
  const nV = mesh.positions.length / 3;
  const nI = mesh.indices.length;

  let minX=1e9, minY=1e9, minZ=1e9, maxX=-1e9, maxY=-1e9, maxZ=-1e9;
  for (let i = 0; i < nV; i++) {
    const x = mesh.positions[i*3], y = mesh.positions[i*3+1], z = mesh.positions[i*3+2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const posBytes = new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength);
  const nrmBytes = new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength);
  const uvBytes  = new Uint8Array(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.byteLength);
  const colBytes = new Uint8Array(mesh.colors.buffer, mesh.colors.byteOffset, mesh.colors.byteLength);
  const idxBytes = new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);

  const align4 = (n) => (n + 3) & ~3;
  const hasImg = mesh.textureBytes && mesh.textureBytes.byteLength > 0;
  const oPos = 0;
  const oNrm = align4(oPos + posBytes.byteLength);
  const oUv  = align4(oNrm + nrmBytes.byteLength);
  const oCol = align4(oUv  + uvBytes.byteLength);
  const oIdx = align4(oCol + colBytes.byteLength);
  const oImg = align4(oIdx + idxBytes.byteLength);
  const binLen = hasImg ? align4(oImg + mesh.textureBytes.byteLength) : oImg;

  const binBuf = new Uint8Array(binLen);
  binBuf.set(posBytes, oPos);
  binBuf.set(nrmBytes, oNrm);
  binBuf.set(uvBytes,  oUv);
  binBuf.set(colBytes, oCol);
  binBuf.set(idxBytes, oIdx);
  if (hasImg) binBuf.set(mesh.textureBytes, oImg);

  const pbrMat = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.0, roughnessFactor: 0.85 };
  if (hasImg) pbrMat.baseColorTexture = { index: 0 };

  const gltf = {
    asset: { version: '2.0', generator: 'Cuanda 3D Studio Editor' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: mesh.name || 'EditedModel' }],
    materials: [{
      name: 'CuandaStudioMat',
      pbrMetallicRoughness: pbrMat,
    }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 },
        indices: 4,
        material: 0,
      }],
    }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: oPos, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oNrm, byteLength: nrmBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oUv,  byteLength: uvBytes.byteLength,  target: 34962 },
      { buffer: 0, byteOffset: oCol, byteLength: colBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oIdx, byteLength: idxBytes.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: nV, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: nV, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: nV, type: 'VEC2' },
      { bufferView: 3, componentType: 5126, count: nV, type: 'VEC3' },
      { bufferView: 4, componentType: 5125, count: nI, type: 'SCALAR' },
    ],
  };
  if (hasImg) {
    gltf.bufferViews.push({ buffer: 0, byteOffset: oImg, byteLength: mesh.textureBytes.byteLength });
    gltf.images = [{ bufferView: 5, mimeType: mesh.textureMime || 'image/png' }];
    gltf.textures = [{ source: 0 }];
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLen = align4(jsonRaw.byteLength);
  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonLen; i++) out[20 + i] = 0x20;
  const binOff = 20 + jsonLen;
  dv.setUint32(binOff, binLen, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  out.set(binBuf, binOff + 8);
  return out;
}

// =========================================================================
// RAY-TRIANGLE INTERSECTION + SELECTION + LIVE MESH SURGERY
// =========================================================================
export function raycastMesh(mesh, ro, rd) {
  const pos = mesh.positions;
  const idx = mesh.indices;
  let bestT = 1e9;
  let hit = null;

  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t+1], ic = idx[t+2];
    const ax = pos[ia*3], ay = pos[ia*3+1], az = pos[ia*3+2];
    const e1x = pos[ib*3] - ax, e1y = pos[ib*3+1] - ay, e1z = pos[ib*3+2] - az;
    const e2x = pos[ic*3] - ax, e2y = pos[ic*3+1] - ay, e2z = pos[ic*3+2] - az;

    const hx = rd[1]*e2z - rd[2]*e2y;
    const hy = rd[2]*e2x - rd[0]*e2z;
    const hz = rd[0]*e2y - rd[1]*e2x;
    const a = e1x*hx + e1y*hy + e1z*hz;
    if (Math.abs(a) < 1e-7) continue;
    const f = 1.0 / a;
    const sx = ro[0] - ax, sy = ro[1] - ay, sz = ro[2] - az;
    const u = f * (sx*hx + sy*hy + sz*hz);
    if (u < 0 || u > 1) continue;
    const qx = sy*e1z - sz*e1y;
    const qy = sz*e1x - sx*e1z;
    const qz = sx*e1y - sy*e1x;
    const v = f * (rd[0]*qx + rd[1]*qy + rd[2]*qz);
    if (v < 0 || u + v > 1) continue;
    const dist = f * (e2x*qx + e2y*qy + e2z*qz);
    if (dist > 0.001 && dist < bestT) {
      bestT = dist;
      let nx = e1y*e2z - e1z*e2y, ny = e1z*e2x - e1x*e2z, nz = e1x*e2y - e1y*e2x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      hit = {
        t: dist,
        point: [ro[0] + rd[0]*dist, ro[1] + rd[1]*dist, ro[2] + rd[2]*dist],
        normal: [nx/nl, ny/nl, nz/nl],
        triIndex: t / 3,
        verts: [ia, ib, ic],
      };
    }
  }
  return hit;
}

export function selectVertsInSphere(mesh, center, radius) {
  const nV = mesh.positions.length / 3;
  const r2 = radius * radius;
  const out = [];
  for (let i = 0; i < nV; i++) {
    const dx = mesh.positions[i*3] - center[0];
    const dy = mesh.positions[i*3+1] - center[1];
    const dz = mesh.positions[i*3+2] - center[2];
    if (dx*dx + dy*dy + dz*dz <= r2) out.push(i);
  }
  return out;
}

export function selectConnectedIsland(mesh, seedTri) {
  const pos = mesh.positions;
  const idx = mesh.indices;
  const nT = idx.length / 3;
  const nV = pos.length / 3;
  // Spatial weld map bridges UV-seam split vertices so entire 3D floating pieces select in 1 click!
  const posKey = (v) => `${Math.round(pos[v*3]*1e4)}_${Math.round(pos[v*3+1]*1e4)}_${Math.round(pos[v*3+2]*1e4)}`;
  const keyToVerts = new Map();
  for (let v = 0; v < nV; v++) {
    const k = posKey(v);
    let arr = keyToVerts.get(k);
    if (!arr) { arr = []; keyToVerts.set(k, arr); }
    arr.push(v);
  }
  const vToT = Array.from({ length: nV }, () => []);
  for (let t = 0; t < nT; t++) {
    vToT[idx[t*3]].push(t);
    vToT[idx[t*3+1]].push(t);
    vToT[idx[t*3+2]].push(t);
  }
  const visitedT = new Uint8Array(nT);
  const queue = [seedTri];
  visitedT[seedTri] = 1;
  const vertSet = new Set();
  while (queue.length > 0) {
    const t = queue.pop();
    for (let k = 0; k < 3; k++) {
      const v = idx[t*3 + k];
      vertSet.add(v);
      const siblings = keyToVerts.get(posKey(v)) || [v];
      for (const sv of siblings) {
        vertSet.add(sv);
        for (const nt of vToT[sv]) {
          if (!visitedT[nt]) { visitedT[nt] = 1; queue.push(nt); }
        }
      }
    }
  }
  return Array.from(vertSet);
}

// Delete all triangles touching selected vertices (with clean vertex compaction!)
export function deleteSelectedVerts(mesh, selectedVertSet) {
  const idx = mesh.indices;
  const keptIdx = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t+1], c = idx[t+2];
    if (selectedVertSet.has(a) || selectedVertSet.has(b) || selectedVertSet.has(c)) continue;
    keptIdx.push(a, b, c);
  }
  if (keptIdx.length === 0) return mesh;

  // Compact surviving vertices
  const remap = new Int32Array(mesh.positions.length / 3).fill(-1);
  const newPos = [], newUv = [], newCol = [];
  const newIdx = new Uint32Array(keptIdx.length);
  let nextId = 0;
  for (let i = 0; i < keptIdx.length; i++) {
    const oldV = keptIdx[i];
    let nv = remap[oldV];
    if (nv === -1) {
      nv = nextId++;
      remap[oldV] = nv;
      newPos.push(mesh.positions[oldV*3], mesh.positions[oldV*3+1], mesh.positions[oldV*3+2]);
      newUv.push(mesh.uvs[oldV*2], mesh.uvs[oldV*2+1]);
      newCol.push(mesh.colors[oldV*3], mesh.colors[oldV*3+1], mesh.colors[oldV*3+2]);
    }
    newIdx[i] = nv;
  }
  mesh.positions = new Float32Array(newPos);
  mesh.normals = new Float32Array(newPos.length);
  mesh.uvs = new Float32Array(newUv);
  mesh.colors = new Float32Array(newCol);
  mesh.indices = newIdx;
  return recomputeNormals(mesh);
}

// Volume-preserving Taubin smooth on selected vertices!
export function smoothSelectedVerts(mesh, selectedVertSet, iterations = 3, lambda = 0.45, mu = -0.47) {
  const nV = mesh.positions.length / 3;
  const idx = mesh.indices;
  const adj = Array.from({ length: nV }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t+1], c = idx[t+2];
    adj[a].add(b); adj[a].add(c);
    adj[b].add(a); adj[b].add(c);
    adj[c].add(a); adj[c].add(b);
  }
  const verts = Array.from(selectedVertSet);
  for (let it = 0; it < iterations; it++) {
    for (const factor of [lambda, mu]) {
      const next = new Float32Array(mesh.positions);
      for (const v of verts) {
        const nb = adj[v];
        if (!nb || nb.size === 0) continue;
        let sx = 0, sy = 0, sz = 0;
        for (const u of nb) {
          sx += mesh.positions[u*3]; sy += mesh.positions[u*3+1]; sz += mesh.positions[u*3+2];
        }
        const inv = 1 / nb.size;
        next[v*3]     = mesh.positions[v*3]     + factor * (sx*inv - mesh.positions[v*3]);
        next[v*3 + 1] = mesh.positions[v*3 + 1] + factor * (sy*inv - mesh.positions[v*3 + 1]);
        next[v*3 + 2] = mesh.positions[v*3 + 2] + factor * (sz*inv - mesh.positions[v*3 + 2]);
      }
      mesh.positions = next;
    }
  }
  return recomputeNormals(mesh);
}

export function transformSelectedVerts(mesh, selectedVertSet, { dx = 0, dy = 0, dz = 0, scale = 1.0 }) {
  const verts = selectedVertSet.size > 0 ? Array.from(selectedVertSet) : Array.from({ length: mesh.positions.length / 3 }, (_, i) => i);
  let cx = 0, cy = 0, cz = 0;
  for (const v of verts) {
    cx += mesh.positions[v*3]; cy += mesh.positions[v*3+1]; cz += mesh.positions[v*3+2];
  }
  cx /= verts.length || 1; cy /= verts.length || 1; cz /= verts.length || 1;
  for (const v of verts) {
    mesh.positions[v*3]     = cx + (mesh.positions[v*3] - cx) * scale + dx;
    mesh.positions[v*3 + 1] = cy + (mesh.positions[v*3 + 1] - cy) * scale + dy;
    mesh.positions[v*3 + 2] = cz + (mesh.positions[v*3 + 2] - cz) * scale + dz;
  }
  return recomputeNormals(mesh);
}

export function groundAndNormalize(mesh, targetHeight = 1.70) {
  const stats = computeMeshStats(mesh);
  const h = stats.size[1] || 1;
  const sc = targetHeight > 0 ? (targetHeight / h) : 1.0;
  const cx = (stats.min[0] + stats.max[0]) * 0.5;
  const cz = (stats.min[2] + stats.max[2]) * 0.5;
  const minY = stats.min[1];
  const nV = mesh.positions.length / 3;
  for (let i = 0; i < nV; i++) {
    mesh.positions[i*3]     = (mesh.positions[i*3] - cx) * sc;
    mesh.positions[i*3 + 1] = (mesh.positions[i*3 + 1] - minY) * sc;
    mesh.positions[i*3 + 2] = (mesh.positions[i*3 + 2] - cz) * sc;
  }
  return recomputeNormals(mesh);
}

export function rotateWholeMesh(mesh, rxDeg, ryDeg, rzDeg) {
  const rx = rxDeg * Math.PI / 180, ry = ryDeg * Math.PI / 180, rz = rzDeg * Math.PI / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const nV = mesh.positions.length / 3;
  for (let i = 0; i < nV; i++) {
    let x = mesh.positions[i*3], y = mesh.positions[i*3+1], z = mesh.positions[i*3+2];
    if (rxDeg) { const ny = y*cx - z*sx, nz = y*sx + z*cx; y = ny; z = nz; }
    if (ryDeg) { const nx = x*cy + z*sy, nz = -x*sy + z*cy; x = nx; z = nz; }
    if (rzDeg) { const nx = x*cz - y*sz, ny = x*sz + y*cz; x = nx; y = ny; }
    mesh.positions[i*3] = x; mesh.positions[i*3+1] = y; mesh.positions[i*3+2] = z;
  }
  return recomputeNormals(mesh);
}

export function computeMeshStats(mesh) {
  const nV = mesh.positions.length / 3;
  const nT = mesh.indices.length / 3;
  let minX=1e9, minY=1e9, minZ=1e9, maxX=-1e9, maxY=-1e9, maxZ=-1e9;
  for (let i = 0; i < nV; i++) {
    const x = mesh.positions[i*3], y = mesh.positions[i*3+1], z = mesh.positions[i*3+2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  // Open boundary edge count (fast heuristic for meshes <= 40k tris)
  let boundaryEdges = 0;
  if (nT <= 40000) {
    const edges = new Map();
    const idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t+1], c = idx[t+2];
      for (const [u, v] of [[a,b],[b,c],[c,a]]) {
        const k = u < v ? `${u}_${v}` : `${v}_${u}`;
        edges.set(k, (edges.get(k) || 0) + 1);
      }
    }
    for (const c of edges.values()) if (c === 1) boundaryEdges++;
  }
  return {
    verts: nV,
    tris: nT,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    center: [(minX + maxX)*0.5, (minY + maxY)*0.5, (minZ + maxZ)*0.5],
    boundaryEdges,
  };
}
