/**
 * CÚANDA ENGINE — WebGL2 Smooth Heightmap Terrain & GPU Height/Slope Splatting Renderer
 * =====================================================================================
 * Directly inspired by:
 *   • Symbios Ground Lab (`assets/shaders/splat.wgsl` & `src/visuals/terrain.rs`):
 *     Per-pixel GPU splat blending across 4 terrain materials (Grass / Dirt / Triplanar Rock / Snow)
 *     plus carved Roads and animated specular Water/Rivers on a smooth continuous triangle mesh!
 *   • procedural-terrain-generator (wrgdevs): Live vertex buffer rebuild & smooth height query.
 *
 * Also exposes `sampleHeightAt(wx, wz)` so Ana's physics & Foot-IK walk cleanly across continuous
 * mountains, valleys, riverbanks, and roads!
 */

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_splat;      // R=Grass, G=Dirt, B=Rock, A=Snow
layout(location = 3) in vec2 a_roadRiver;  // x=RoadMask, y=Water/RiverMask

uniform mat4 u_vp;
uniform float u_baseY;

out vec3 v_worldPos;
out vec3 v_normal;
out vec4 v_splat;
out vec2 v_roadRiver;

void main() {
  vec3 wp = vec3(a_pos.x, a_pos.y + u_baseY, a_pos.z);
  v_worldPos = wp;
  v_normal = normalize(a_normal);
  v_splat = a_splat;
  v_roadRiver = a_roadRiver;
  gl_Position = u_vp * vec4(wp, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_normal;
in vec4 v_splat;
in vec2 v_roadRiver;

uniform vec3 u_camPos;
uniform vec3 u_sunDir;
uniform vec3 u_sunCol;
uniform vec3 u_skyHorizon;
uniform float u_time;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}

// Triplanar rock texture synthesis (Symbios splat.wgsl triplanar rock layer!)
vec3 sampleTriplanarRock(vec3 wp, vec3 n) {
  vec3 blend = pow(abs(n), vec3(4.0));
  blend /= max(0.0001, blend.x + blend.y + blend.z);
  float rx = fbm(wp.yz * 0.95);
  float ry = fbm(wp.xz * 0.95);
  float rz = fbm(wp.xy * 0.95);
  float strata = 0.82 + 0.18 * sin(wp.y * 5.2 + ry * 3.0);
  float rockF = rx * blend.x + ry * blend.y + rz * blend.z;
  return mix(vec3(0.32, 0.30, 0.29), vec3(0.58, 0.55, 0.52), rockF) * strata;
}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_camPos - v_worldPos);
  vec3 L = normalize(u_sunDir);

  // 4-Layer GPU Material Splatting (Grass, Dirt, Triplanar Rock, Snow)
  float gTex = fbm(v_worldPos.xz * 0.85);
  float dTex = fbm(v_worldPos.xz * 1.35 + vec2(11.3, 4.7));
  float sTex = fbm(v_worldPos.xz * 0.65 + vec2(3.1, 19.4));

  vec3 colGrass = mix(vec3(0.24, 0.44, 0.18), vec3(0.46, 0.62, 0.26), gTex);
  vec3 colDirt  = mix(vec3(0.42, 0.31, 0.20), vec3(0.62, 0.48, 0.32), dTex);
  vec3 colRock  = sampleTriplanarRock(v_worldPos, N);
  vec3 colSnow  = mix(vec3(0.84, 0.88, 0.94), vec3(0.96, 0.98, 1.00), sTex);

  vec4 w = max(v_splat, vec4(0.0));
  float wSum = max(0.0001, w.r + w.g + w.b + w.a);
  w /= wSum;
  vec3 albedo = colGrass * w.r + colDirt * w.g + colRock * w.b + colSnow * w.a;

  // Road overlay (Symbios / Cartographer asphalt with subtle surface grain)
  float roadM = smoothstep(0.32, 0.68, v_roadRiver.x);
  if (roadM > 0.01) {
    float asphaltNoise = fbm(v_worldPos.xz * 3.2);
    vec3 colRoad = mix(vec3(0.18, 0.19, 0.22), vec3(0.28, 0.29, 0.32), asphaltNoise);
    albedo = mix(albedo, colRoad, roadM);
  }

  // Animated Water / River overlay with Fresnel specular reflection!
  float waterM = smoothstep(0.35, 0.72, v_roadRiver.y) * (1.0 - roadM * 0.85);
  float roughness = mix(0.86, 0.14, waterM);
  if (waterM > 0.01) {
    float wave1 = sin(v_worldPos.x * 2.8 + u_time * 2.1) * cos(v_worldPos.z * 2.4 - u_time * 1.7);
    float wave2 = sin((v_worldPos.x - v_worldPos.z) * 4.1 + u_time * 3.0);
    N = normalize(mix(N, normalize(vec3(wave1 * 0.08, 1.0, wave2 * 0.08)), waterM));
    vec3 deepWater = vec3(0.07, 0.26, 0.42);
    vec3 shallowWater = vec3(0.16, 0.48, 0.62);
    albedo = mix(albedo, mix(deepWater, shallowWater, 0.45 + 0.25 * wave1), waterM);
  }

  // Stylized PBR Sunlight + Sky Hemisphere Ambient + Specular
  float NdotL = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float specPow = mix(14.0, 96.0, 1.0 - roughness);
  float spec = pow(max(dot(N, H), 0.0), specPow) * mix(0.06, 0.75, waterM);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0) * waterM * 0.42;

  vec3 hemi = mix(vec3(0.22, 0.24, 0.28), u_skyHorizon * 0.85, N.y * 0.5 + 0.5);
  vec3 lit = albedo * (hemi * 0.68 + u_sunCol * NdotL * 0.92) + u_sunCol * spec + u_skyHorizon * fresnel;

  // Distance atmospheric fog
  float dist = length(u_camPos - v_worldPos);
  float fogF = smoothstep(48.0, 185.0, dist);
  vec3 finalCol = mix(lit, u_skyHorizon, fogF);

  fragColor = vec4(finalCol, 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`TerrainSplat shader error: ${log}`);
  }
  return sh;
}

/**
 * Pure CPU mesh builder (testable in Node.js without a WebGL context!).
 * Builds interleaved vertex buffer `[x,y,z, nx,ny,nz, g,d,r,s, road,water]` + uint32 triangle indices
 * from any `DataField2D`.
 */
export function buildSmoothTerrainMeshData(field) {
  const W = field.width;
  const H = field.height;
  const h = field.getLayer('height');
  const gArr = field.getLayer('splatGrass');
  const dArr = field.getLayer('splatDirt');
  const rArr = field.getLayer('splatRock');
  const sArr = field.getLayer('splatSnow');
  const roadArr = field.getLayer('roadMask');
  const riverArr = field.getLayer('riverMask');
  const biomeArr = field.getLayer('biome');
  const waterLevel = field.detail.get('waterLevel') || 0.8;

  const stride = 12; // 3 pos + 3 norm + 4 splat + 2 roadRiver
  const vertices = new Float32Array(W * H * stride);
  const dxStep = Math.max(1e-4, field.cellSizeX);
  const dzStep = Math.max(1e-4, field.cellSizeZ);

  for (let gz = 0; gz < H; gz++) {
    for (let gx = 0; gx < W; gx++) {
      const i = gz * W + gx;
      const [wx, wz] = field.gridToWorld(gx, gz);
      const isWater = (riverArr && riverArr[i] > 0.5) || (biomeArr && biomeArr[i] === 0) || h[i] <= waterLevel;
      const wy = isWater ? Math.max(h[i], waterLevel) : h[i];

      // Central difference smooth normal
      const hL = h[gz * W + Math.max(0, gx - 1)];
      const hR = h[gz * W + Math.min(W - 1, gx + 1)];
      const hD = h[Math.max(0, gz - 1) * W + gx];
      const hU = h[Math.min(H - 1, gz + 1) * W + gx];
      let nx = (hL - hR) / (2 * dxStep);
      let ny = 1.0;
      let nz = (hD - hU) / (2 * dzStep);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;

      const o = i * stride;
      vertices[o + 0] = wx;
      vertices[o + 1] = wy;
      vertices[o + 2] = wz;
      vertices[o + 3] = nx;
      vertices[o + 4] = ny;
      vertices[o + 5] = nz;
      vertices[o + 6] = gArr ? gArr[i] : 0.7;
      vertices[o + 7] = dArr ? dArr[i] : 0.2;
      vertices[o + 8] = rArr ? rArr[i] : 0.1;
      vertices[o + 9] = sArr ? sArr[i] : 0.0;
      vertices[o + 10] = roadArr ? roadArr[i] : 0.0;
      vertices[o + 11] = isWater ? 1.0 : 0.0;
    }
  }

  const quadCount = (W - 1) * (H - 1);
  const indices = new Uint32Array(quadCount * 6);
  let k = 0;
  for (let gz = 0; gz < H - 1; gz++) {
    for (let gx = 0; gx < W - 1; gx++) {
      const i00 = gz * W + gx;
      const i10 = i00 + 1;
      const i01 = i00 + W;
      const i11 = i01 + 1;
      // CCW winding facing +Y
      indices[k++] = i00;
      indices[k++] = i01;
      indices[k++] = i10;
      indices[k++] = i10;
      indices[k++] = i01;
      indices[k++] = i11;
    }
  }

  return {
    vertices,
    indices,
    vertexCount: W * H,
    triangleCount: quadCount * 2,
    bounds: { ...field.region },
  };
}

/**
 * WebGL2 Live Smooth Terrain Splat Renderer Manager.
 * Supports multiple active terrain patches (or updating one in real time as the user sculpts!).
 */
export function createTerrainSplatRenderer(gl) {
  let prog = null;
  let locs = null;
  /** @type {Array<{id:string, field:any, baseY:number, vao:WebGLVertexArrayObject, vbo:WebGLBuffer, ibo:WebGLBuffer, indexCount:number}>} */
  const patches = [];

  function ensureProgram() {
    if (prog) return true;
    try {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog));
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      locs = {
        vp: gl.getUniformLocation(prog, 'u_vp'),
        baseY: gl.getUniformLocation(prog, 'u_baseY'),
        camPos: gl.getUniformLocation(prog, 'u_camPos'),
        sunDir: gl.getUniformLocation(prog, 'u_sunDir'),
        sunCol: gl.getUniformLocation(prog, 'u_sunCol'),
        skyHorizon: gl.getUniformLocation(prog, 'u_skyHorizon'),
        time: gl.getUniformLocation(prog, 'u_time'),
      };
      return true;
    } catch (err) {
      console.error('[TerrainSplatRenderer]', err);
      return false;
    }
  }

  function upsertField(id, field, baseY = 0) {
    if (!field || !ensureProgram()) return null;
    const mesh = buildSmoothTerrainMeshData(field);
    let patch = patches.find((p) => p.id === id);
    if (!patch) {
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      patch = { id, field, baseY, vao, vbo, ibo, indexCount: 0 };
      patches.push(patch);
    }
    patch.field = field;
    patch.baseY = baseY;
    patch.indexCount = mesh.indices.length;

    gl.bindVertexArray(patch.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, patch.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW);
    const bytes = 12 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, bytes, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bytes, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, bytes, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, bytes, 40);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, patch.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return patch;
  }

  function removeField(id) {
    const idx = patches.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const p = patches[idx];
    gl.deleteVertexArray(p.vao);
    gl.deleteBuffer(p.vbo);
    gl.deleteBuffer(p.ibo);
    patches.splice(idx, 1);
  }

  function clear() {
    while (patches.length > 0) removeField(patches[0].id);
  }

  function render(vp, camPos, atmo, timeSec) {
    if (patches.length === 0 || !prog) return 0;
    gl.useProgram(prog);
    gl.uniformMatrix4fv(locs.vp, false, vp);
    gl.uniform3fv(locs.camPos, camPos);
    gl.uniform3fv(locs.sunDir, atmo.sunDir || [0.46, 0.78, 0.42]);
    gl.uniform3fv(locs.sunCol, atmo.sunCol || [1.0, 0.94, 0.84]);
    gl.uniform3fv(locs.skyHorizon, atmo.skyHorizon || [0.48, 0.72, 0.90]);
    gl.uniform1f(locs.time, timeSec || 0);

    let draws = 0;
    for (const p of patches) {
      gl.uniform1f(locs.baseY, p.baseY);
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.indexCount, gl.UNSIGNED_INT, 0);
      draws++;
    }
    gl.bindVertexArray(null);
    return draws;
  }

  /** Continuous terrain height query for Ana's physics & Foot-IK! */
  function sampleHeightAt(wx, wz) {
    let bestY = null;
    for (const p of patches) {
      const r = p.field.region;
      if (wx >= r.minX && wx <= r.maxX && wz >= r.minZ && wz <= r.maxZ) {
        const y = p.baseY + p.field.sampleWorld('height', wx, wz, 0);
        if (bestY === null || y > bestY) bestY = y;
      }
    }
    return bestY;
  }

  return {
    upsertField,
    removeField,
    clear,
    render,
    sampleHeightAt,
    getPatches: () => patches,
  };
}
