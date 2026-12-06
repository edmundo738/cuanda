/**
 * engine/viewer/js/static_glb_loader.js
 * Lightweight multi-primitive WebGL2 GLB loader for stylized nature assets
 * (edmundo738/Blessed trees, bushes, grass, flowers, rocks) and Nsambo props.
 *
 * Preserves per-primitive PBR baseColorFactor & embedded PNG/JPG textures,
 * with automatic vertex-normal fallback and node-transform baking.
 */

function mulMat4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function nodeLocalMat(node) {
  if (node.matrix && node.matrix.length === 16) return new Float32Array(node.matrix);
  const t = node.translation || [0, 0, 0];
  const r = node.rotation || [0, 0, 0, 1];
  const s = node.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float32Array(16);
  m[0] = (1 - (yy + zz)) * s[0]; m[1] = (xy + wz) * s[0];       m[2] = (xz - wy) * s[0];       m[3] = 0;
  m[4] = (xy - wz) * s[1];       m[5] = (1 - (xx + zz)) * s[1]; m[6] = (yz + wx) * s[1];       m[7] = 0;
  m[8] = (xz + wy) * s[2];       m[9] = (yz - wx) * s[2];       m[10] = (1 - (xx + yy)) * s[2]; m[11] = 0;
  m[12] = t[0];                  m[13] = t[1];                  m[14] = t[2];                  m[15] = 1;
  return m;
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const compCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const nComp = compCounts[acc.type] || 1;
  const byteOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || 0;
  const ct = acc.componentType;
  const bytesPer = (ct === 5126 || ct === 5125) ? 4 : (ct === 5123 || ct === 5122 ? 2 : 1);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = (ct === 5125) ? new Uint32Array(acc.count * nComp)
            : (ct === 5123) ? new Uint16Array(acc.count * nComp)
            : new Float32Array(acc.count * nComp);
  const step = stride || (nComp * bytesPer);
  for (let i = 0; i < acc.count; i++) {
    const base = byteOff + i * step;
    for (let k = 0; k < nComp; k++) {
      const o = base + k * bytesPer;
      if (ct === 5126) out[i * nComp + k] = dv.getFloat32(o, true);
      else if (ct === 5125) out[i * nComp + k] = dv.getUint32(o, true);
      else if (ct === 5123) out[i * nComp + k] = dv.getUint16(o, true);
      else if (ct === 5121) out[i * nComp + k] = dv.getUint8(o);
      else if (ct === 5122) out[i * nComp + k] = dv.getInt16(o, true);
      else out[i * nComp + k] = dv.getInt8(o);
    }
  }
  return out;
}

function decodeEmbeddedTexture(gl, gltf, bin, imgIdx) {
  const imgDef = gltf.images && gltf.images[imgIdx];
  if (!imgDef || imgDef.bufferView === undefined) return null;
  const bv = gltf.bufferViews[imgDef.bufferView];
  const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
  const blob = new Blob([slice], { type: imgDef.mimeType || 'image/png' });
  const url = URL.createObjectURL(blob);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([220, 220, 220, 255]));
  const img = new Image();
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
  return tex;
}

/**
 * Loads a static multi-material GLB and returns `{ primitives: [{ vao, count, color, tex, doubleSided }], minY, maxY }`.
 */
export async function loadStaticGlb(gl, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch GLB ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error(`Invalid GLB header for ${url}`);

  let offset = 12;
  let gltf = null, bin = null;
  while (offset + 8 <= buf.byteLength) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (chunkType === 0x4e4f534a) {
      gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, offset, chunkLen)));
    } else if (chunkType === 0x004e4942) {
      bin = new Uint8Array(buf, offset, chunkLen);
    }
    offset += chunkLen;
  }
  if (!gltf || !bin) throw new Error(`Incomplete GLB chunks in ${url}`);

  // Decode embedded textures once
  const texCache = new Map();
  const getTexForMat = (mat) => {
    const pbr = mat && mat.pbrMetallicRoughness;
    const ti = pbr && pbr.baseColorTexture && pbr.baseColorTexture.index;
    if (ti === undefined) return null;
    const texDef = gltf.textures && gltf.textures[ti];
    if (!texDef || texDef.source === undefined) return null;
    if (!texCache.has(texDef.source)) {
      texCache.set(texDef.source, decodeEmbeddedTexture(gl, gltf, bin, texDef.source));
    }
    return texCache.get(texDef.source);
  };

  // Traverse scene graph to collect world transforms per mesh instance
  const meshInstances = [];
  const ident = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  const visit = (nodeIdx, parentM) => {
    const node = gltf.nodes[nodeIdx];
    const worldM = mulMat4(parentM, nodeLocalMat(node));
    if (node.mesh !== undefined) meshInstances.push({ meshIdx: node.mesh, mat: worldM });
    if (node.children) for (const c of node.children) visit(c, worldM);
  };
  if (gltf.scenes && gltf.scenes.length > 0) {
    const sc = gltf.scenes[gltf.scene || 0];
    for (const root of (sc.nodes || [])) visit(root, ident);
  } else if (gltf.meshes) {
    for (let i = 0; i < gltf.meshes.length; i++) meshInstances.push({ meshIdx: i, mat: ident });
  }

  const primitives = [];
  let minY = Infinity, maxY = -Infinity;

  for (const inst of meshInstances) {
    const mesh = gltf.meshes[inst.meshIdx];
    const m = inst.mat;
    for (const pr of (mesh.primitives || [])) {
      if (pr.attributes.POSITION === undefined) continue;
      const posRaw = readAccessor(gltf, bin, pr.attributes.POSITION);
      const normRaw = (pr.attributes.NORMAL !== undefined) ? readAccessor(gltf, bin, pr.attributes.NORMAL) : null;
      const uvRaw = (pr.attributes.TEXCOORD_0 !== undefined) ? readAccessor(gltf, bin, pr.attributes.TEXCOORD_0) : null;
      const idxRaw = (pr.indices !== undefined) ? readAccessor(gltf, bin, pr.indices) : null;

      const vCount = posRaw.length / 3;
      const tPos = new Float32Array(vCount * 3);
      const tNorm = new Float32Array(vCount * 3);
      for (let i = 0; i < vCount; i++) {
        const px = posRaw[i * 3], py = posRaw[i * 3 + 1], pz = posRaw[i * 3 + 2];
        const wx = m[0] * px + m[4] * py + m[8]  * pz + m[12];
        const wy = m[1] * px + m[5] * py + m[9]  * pz + m[13];
        const wz = m[2] * px + m[6] * py + m[10] * pz + m[14];
        tPos[i * 3] = wx; tPos[i * 3 + 1] = wy; tPos[i * 3 + 2] = wz;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (normRaw) {
          const nx = normRaw[i * 3], ny = normRaw[i * 3 + 1], nz = normRaw[i * 3 + 2];
          let wnx = m[0] * nx + m[4] * ny + m[8]  * nz;
          let wny = m[1] * nx + m[5] * ny + m[9]  * nz;
          let wnz = m[2] * nx + m[6] * ny + m[10] * nz;
          const nl = Math.hypot(wnx, wny, wnz) || 1;
          tNorm[i * 3] = wnx / nl; tNorm[i * 3 + 1] = wny / nl; tNorm[i * 3 + 2] = wnz / nl;
        } else {
          tNorm[i * 3] = 0; tNorm[i * 3 + 1] = 1; tNorm[i * 3 + 2] = 0;
        }
      }

      // Expand into non-indexed triangles for universal drawArrays compatibility & clean flat normals if needed
      const triCount = idxRaw ? idxRaw.length : vCount;
      const vertData = new Float32Array(triCount * 8);
      for (let k = 0; k < triCount; k++) {
        const vi = idxRaw ? idxRaw[k] : k;
        vertData[k * 8 + 0] = tPos[vi * 3];
        vertData[k * 8 + 1] = tPos[vi * 3 + 1];
        vertData[k * 8 + 2] = tPos[vi * 3 + 2];
        vertData[k * 8 + 3] = tNorm[vi * 3];
        vertData[k * 8 + 4] = tNorm[vi * 3 + 1];
        vertData[k * 8 + 5] = tNorm[vi * 3 + 2];
        vertData[k * 8 + 6] = uvRaw ? uvRaw[vi * 2] : 0;
        vertData[k * 8 + 7] = uvRaw ? uvRaw[vi * 2 + 1] : 0;
      }

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, vertData, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      gl.bindVertexArray(null);

      const mat = (pr.material !== undefined && gltf.materials) ? gltf.materials[pr.material] : null;
      const bcf = (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor) || [1, 1, 1, 1];
      // Convert linear sRGB baseColorFactor gently to vibrant stylized albedo
      const color = [
        Math.pow(Math.max(0, Math.min(1, bcf[0])), 0.85),
        Math.pow(Math.max(0, Math.min(1, bcf[1])), 0.85),
        Math.pow(Math.max(0, Math.min(1, bcf[2])), 0.85),
      ];
      primitives.push({
        vao,
        count: triCount,
        color,
        tex: getTexForMat(mat),
        doubleSided: Boolean(mat && mat.doubleSided),
      });
    }
  }

  return {
    primitives,
    minY: Number.isFinite(minY) ? minY : 0,
    maxY: Number.isFinite(maxY) ? maxY : 1,
  };
}
