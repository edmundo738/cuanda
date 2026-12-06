// Cúanda Engine — WebGL2 Hardware-Skinned Rigged GLB Character Loader
// Loads binary GLB models baked with JOINTS_0, WEIGHTS_0, embedded PBR baseColorTexture & cuandaRig skeleton.

export async function loadRiggedGLB(gl, url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
  const ab = await resp.arrayBuffer();
  const dv = new DataView(ab);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB header');
  }

  let offset = 12;
  let gltf = null;
  let bin = null;
  while (offset + 8 <= dv.byteLength) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    if (type === 0x4e4f534a) {
      gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, start, len)));
    } else if (type === 0x004e4942) {
      bin = new Uint8Array(ab, start, len);
    }
    offset = start + len;
  }
  if (!gltf || !bin) throw new Error('Incomplete rigged GLB');

  const rigMeta = gltf.extras && gltf.extras.cuandaRig;
  if (!rigMeta || !rigMeta.joints) throw new Error('Missing cuandaRig metadata in GLB');

  const prim = gltf.meshes[0].primitives[0];
  const COMP_SIZE = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 };
  const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

  function readF32(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const n = acc.count * TYPE_COUNT[acc.type];
    const off = bin.byteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    if (acc.componentType === 5126) {
      return new Float32Array(bin.buffer.slice(off, off + n * 4));
    }
    const out = new Float32Array(n);
    const view = new DataView(bin.buffer, off);
    const cs = COMP_SIZE[acc.componentType];
    for (let i = 0; i < n; i++) {
      if (acc.componentType === 5121) out[i] = view.getUint8(i * cs);
      else if (acc.componentType === 5123) out[i] = view.getUint16(i * cs, true);
      else if (acc.componentType === 5125) out[i] = view.getUint32(i * cs, true);
    }
    return out;
  }

  function readU32(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const off = bin.byteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    if (acc.componentType === 5125) {
      return new Uint32Array(bin.buffer.slice(off, off + acc.count * 4));
    }
    const out = new Uint32Array(acc.count);
    const view = new DataView(bin.buffer, off);
    for (let i = 0; i < acc.count; i++) {
      out[i] = acc.componentType === 5123 ? view.getUint16(i * 2, true) : view.getUint8(i);
    }
    return out;
  }

  const pos     = readF32(prim.attributes.POSITION);
  const norm    = readF32(prim.attributes.NORMAL);
  const uv      = readF32(prim.attributes.TEXCOORD_0);
  const joints  = readF32(prim.attributes.JOINTS_0);
  const weights = readF32(prim.attributes.WEIGHTS_0);
  const indices = readU32(prim.indices);

  // Build static WebGL2 VAO for hardware GPU skinning!
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const bind = (loc, data, size) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  bind(0, pos,     3);
  bind(1, norm,    3);
  bind(2, uv,      2);
  bind(3, joints,  4);
  bind(4, weights, 4);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // Load embedded baseColorTexture into WebGL2 texture
  let tex = null;
  if (gltf.images && gltf.images[0] && gltf.images[0].bufferView !== undefined) {
    const bv = gltf.bufferViews[gltf.images[0].bufferView];
    const slice = bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const blobUrl = URL.createObjectURL(new Blob([slice], { type: gltf.images[0].mimeType || 'image/jpeg' }));
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([195, 160, 130, 255]));
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      URL.revokeObjectURL(blobUrl);
    };
    img.src = blobUrl;
  }

  return {
    vao,
    tex,
    indexCount: indices.length,
    vertCount: pos.length / 3,
    joints: rigMeta.joints,
    names: rigMeta.names,
    parents: rigMeta.parents,
  };
}
