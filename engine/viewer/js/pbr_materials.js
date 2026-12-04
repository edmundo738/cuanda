/**
 * engine/viewer/js/pbr_materials.js
 * Cúanda Engine — Real PBR Material System (Albedo + Sobel Normal Map + Roughness + AO)
 *
 * Combines:
 *  1. High-resolution real PBR texture maps imported from edmundo738/Nsambo
 *     (/assets/house_pack/textures/*.jpg — albedo, normal, roughness, ao, paintings)
 *  2. Deterministic procedural PBR texture generator (Height -> Sobel Normal Map +
 *     Roughness + Ambient Occlusion) for stylized-realistic cedar wood, lush grass,
 *     oak parquet, ceramic bathroom/kitchen tile, architectural glass, dark anodized
 *     metal, cozy sofa fabric, and shimmering stream water!
 */

function hash2(x, y, seed = 17) {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoiseTileable(u, v, period, seed) {
  const gx = u * period;
  const gy = v * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (k) => ((k % period) + period) % period;
  const n00 = hash2(wrap(x0), wrap(y0), seed);
  const n10 = hash2(wrap(x0 + 1), wrap(y0), seed);
  const n01 = hash2(wrap(x0), wrap(y0 + 1), seed);
  const n11 = hash2(wrap(x0 + 1), wrap(y0 + 1), seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbmTileable(u, v, basePeriod, seed, octaves = 4) {
  let sum = 0, amp = 0.5, total = 0, p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoiseTileable(u, v, p, seed + i * 31) * amp;
    total += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / total;
}

/**
 * Computes a real tangent-space RGB Normal Map from a scalar tileable Height Map using a 3x3 Sobel kernel.
 */
export function heightToNormalMap(heightField, size, strength = 2.6) {
  const out = new Uint8Array(size * size * 4);
  const at = (x, y) => heightField[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l = at(x - 1, y),                        r = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const idx = (y * size + x) * 4;
      out[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function applyAnisotropy(gl) {
  const ext = gl._anisoExt !== undefined
    ? gl._anisoExt
    : (gl._anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') ||
                      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
                      gl.getExtension('MOZ_EXT_texture_filter_anisotropic') || null);
  if (ext) {
    const maxA = gl._maxAniso || (gl._maxAniso = Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4));
    gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, maxA);
  }
}

function uploadDataTex(gl, pixels, size, repeat = true) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  applyAnisotropy(gl);
  return tex;
}

function loadImageIntoTex(gl, tex, url, repeat = true, flipY = false) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY ? 1 : 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    applyAnisotropy(gl);
  };
  img.src = url;
}

/**
 * Generates a full procedural PBR texture triplet (Albedo RGBA, Sobel Normal RGBA, Roughness+AO RGBA).
 */
export function generateProceduralPbrPixels(kind, size = 128) {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const roughAO = new Uint8Array(size * size * 4);

  const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      const p = i * 4;
      let r = 180, g = 180, b = 180, h = 0.5, rough = 0.72, ao = 1.0;

      if (kind === 'cedar') {
        // Warm horizontal cedar wood siding planks (2nd floor modern architecture!)
        const planks = 6;
        const py = (v * planks) % 1;
        const plankIdx = Math.floor(v * planks);
        const groove = (py < 0.065 || py > 0.96) ? 0.0 : 1.0;
        const grain = fbmTileable(u * 1.0, (v * 6.0 + plankIdx * 0.37) % 1, 8, 101 + plankIdx * 7, 3);
        const streak = Math.sin((v * 48 + grain * 4.5) * Math.PI) * 0.5 + 0.5;
        const tone = 0.86 + 0.14 * hash2(plankIdx, 3, 55) + (grain - 0.5) * 0.18 + (streak - 0.5) * 0.08;
        r = 184 * tone * (0.45 + 0.55 * groove);
        g = 118 * tone * (0.45 + 0.55 * groove);
        b = 64  * tone * (0.45 + 0.55 * groove);
        h = groove * (0.65 + 0.22 * grain + 0.10 * streak);
        rough = groove ? (0.58 + 0.16 * (1 - grain)) : 0.92;
        ao = groove ? (0.88 + 0.12 * Math.min(1, py * 6)) : 0.42;
      } else if (kind === 'grass') {
        // Stylized almost-realistic vibrant green lawn grass with blades & subtle clover patches
        const macro = fbmTileable(u, v, 4, 211, 4);
        const micro = fbmTileable(u, v, 16, 229, 3);
        const blade = valueNoiseTileable(u, v, 32, 241);
        const lush = 0.78 + 0.28 * macro + (blade - 0.5) * 0.16;
        r = 76 * lush + micro * 16;
        g = 148 * lush + micro * 26;
        b = 58 * lush + micro * 10;
        h = 0.35 + 0.35 * micro + 0.30 * blade;
        rough = 0.78 + 0.14 * (1 - blade);
        ao = 0.72 + 0.28 * h;
      } else if (kind === 'parquet') {
        // Warm oak interior flooring planks
        const cols = 4, rows = 8;
        const row = Math.floor(v * rows);
        const ox = (row % 2) * 0.5;
        const lu = ((u * cols + ox) % 1);
        const lv = (v * rows) % 1;
        const seam = (lu < 0.04 || lv < 0.05) ? 0.0 : 1.0;
        const gNoise = fbmTileable(u, v, 8, 307 + row, 3);
        const shade = 0.85 + 0.16 * hash2(Math.floor(u * cols + ox), row, 313) + (gNoise - 0.5) * 0.14;
        r = 178 * shade * (0.55 + 0.45 * seam);
        g = 132 * shade * (0.55 + 0.45 * seam);
        b = 84  * shade * (0.55 + 0.45 * seam);
        h = seam * (0.70 + 0.20 * gNoise);
        rough = seam ? (0.34 + 0.14 * gNoise) : 0.88;
        ao = seam ? 0.94 : 0.52;
      } else if (kind === 'ceramic') {
        // Clean glazed bathroom/kitchen ceramic tiles with grout lines
        const tiles = 4;
        const tu = (u * tiles) % 1;
        const tv = (v * tiles) % 1;
        const grout = (tu < 0.045 || tv < 0.045 || tu > 0.975 || tv > 0.975);
        const n = fbmTileable(u, v, 8, 409, 2);
        if (grout) {
          r = 145; g = 148; b = 152; h = 0.18; rough = 0.90; ao = 0.60;
        } else {
          r = 224 + n * 16; g = 230 + n * 16; b = 236 + n * 14;
          h = 0.82 + n * 0.08; rough = 0.18 + n * 0.08; ao = 0.98;
        }
      } else if (kind === 'metal') {
        // Brushed dark architectural aluminum / sectional garage door panels
        const panel = (v * 4) % 1;
        const rib = (panel < 0.07) ? 0.0 : 1.0;
        const brush = fbmTileable(u, v * 0.25, 16, 503, 2);
        const s = 0.86 + 0.14 * brush;
        r = 66 * s * (0.55 + 0.45 * rib);
        g = 72 * s * (0.55 + 0.45 * rib);
        b = 80 * s * (0.55 + 0.45 * rib);
        h = rib * (0.65 + 0.15 * brush);
        rough = rib ? (0.28 + 0.10 * brush) : 0.72;
        ao = rib ? 0.95 : 0.50;
      } else if (kind === 'glass') {
        // Architectural sky-tinted reflective window glass with subtle vertical mullion reflection
        const grad = 0.80 + 0.20 * v;
        const sheen = Math.sin((u * 2.0 + v * 1.2) * Math.PI) * 0.08;
        r = (118 + sheen * 80) * grad;
        g = (168 + sheen * 80) * grad;
        b = (212 + sheen * 70) * grad;
        h = 0.90; rough = 0.08; ao = 1.0;
      } else if (kind === 'fabric') {
        // Cozy woven upholstery fabric (sofa, beds, cushions)
        const weave = ((x % 4 < 2) ^ (y % 4 < 2)) ? 1.0 : 0.86;
        const n = fbmTileable(u, v, 8, 607, 3);
        r = (196 + n * 24) * weave;
        g = (188 + n * 24) * weave;
        b = (178 + n * 22) * weave;
        h = 0.45 + 0.35 * weave + 0.15 * n;
        rough = 0.88;
        ao = 0.84 + 0.16 * weave;
      } else if (kind === 'water') {
        // Stylized clear blue brook / stream water with soft wave normals
        const w1 = fbmTileable(u, v, 6, 701, 3);
        const w2 = fbmTileable(u + 0.3, v + 0.1, 12, 719, 2);
        const foam = Math.max(0, (w1 * w2 - 0.36) * 2.2);
        r = 56 + foam * 145;
        g = 148 + w1 * 32 + foam * 90;
        b = 205 + w2 * 30 + foam * 45;
        h = 0.45 + 0.35 * w1 + 0.20 * w2;
        rough = 0.10 + foam * 0.25;
        ao = 0.96;
      } else {
        // Generic stone/plaster fallback
        const n = fbmTileable(u, v, 8, 809, 4);
        r = 165 + n * 40; g = 162 + n * 38; b = 156 + n * 36;
        h = n; rough = 0.76; ao = 0.80 + 0.20 * n;
      }

      albedo[p] = clamp255(r);
      albedo[p + 1] = clamp255(g);
      albedo[p + 2] = clamp255(b);
      albedo[p + 3] = 255;
      height[i] = h;
      roughAO[p] = clamp255(rough * 255);
      roughAO[p + 1] = clamp255(ao * 255);
      roughAO[p + 2] = 255;
      roughAO[p + 3] = 255;
    }
  }

  const normalStrength = (kind === 'glass' || kind === 'water') ? 1.1 : 2.8;
  const normal = heightToNormalMap(height, size, normalStrength);
  return { albedo, normal, roughAO, height, size };
}

/**
 * Builds the WebGL2 PBR Material Library (procedural immediate textures + async HD Nsambo PBR maps).
 */
export function createPbrMaterialLibrary(gl) {
  const lib = {};

  const registerProcedural = (name, kind, opts = {}) => {
    const px = generateProceduralPbrPixels(kind, opts.size || 128);
    const repeat = opts.repeat !== false;
    lib[name] = {
      name,
      albedoTex: uploadDataTex(gl, px.albedo, px.size, repeat),
      normalTex: uploadDataTex(gl, px.normal, px.size, repeat),
      roughTex:  uploadDataTex(gl, px.roughAO, px.size, repeat),
      roughness: opts.roughness ?? 0.72,
      metallic:  opts.metallic ?? 0.0,
      normalStrength: opts.normalStrength ?? 0.82,
      uvScale: opts.uvScale || [0.45, 0.45],
    };
    return lib[name];
  };

  // Procedural stylized-realistic PBR materials (instant GPU availability!)
  registerProcedural('pbr_cedar',   'cedar',   { roughness: 0.68, metallic: 0.0,  normalStrength: 0.92, uvScale: [0.50, 0.50] });
  registerProcedural('pbr_grass',   'grass',   { roughness: 0.86, metallic: 0.0,  normalStrength: 0.88, uvScale: [0.32, 0.32] });
  registerProcedural('pbr_parquet', 'parquet', { roughness: 0.42, metallic: 0.0,  normalStrength: 0.78, uvScale: [0.55, 0.55] });
  registerProcedural('pbr_ceramic', 'ceramic', { roughness: 0.26, metallic: 0.04, normalStrength: 0.75, uvScale: [0.85, 0.85] });
  registerProcedural('pbr_metal',   'metal',   { roughness: 0.32, metallic: 0.72, normalStrength: 0.78, uvScale: [0.55, 0.55] });
  registerProcedural('pbr_glass',   'glass',   { roughness: 0.12, metallic: 0.18, normalStrength: 0.35, uvScale: [0.45, 0.45] });
  registerProcedural('pbr_fabric',  'fabric',  { roughness: 0.90, metallic: 0.0,  normalStrength: 0.68, uvScale: [1.10, 1.10] });
  registerProcedural('pbr_water',   'water',   { roughness: 0.14, metallic: 0.06, normalStrength: 0.65, uvScale: [0.28, 0.28] });

  // Real HD PBR texture sets from edmundo738/Nsambo (/assets/house_pack/textures/*)
  const registerRemotePbr = (name, baseFile, opts = {}) => {
    const entry = registerProcedural(name, opts.fallbackKind || 'stone', opts);
    const repeat = opts.repeat !== false;
    const flipY = opts.flipY === true;
    loadImageIntoTex(gl, entry.albedoTex, `/assets/house_pack/textures/${baseFile}.jpg`, repeat, flipY);
    if (opts.hasNormal !== false) {
      loadImageIntoTex(gl, entry.normalTex, `/assets/house_pack/textures/${baseFile}.normal.jpg`, repeat, flipY);
    }
    if (opts.hasRough !== false) {
      loadImageIntoTex(gl, entry.roughTex, `/assets/house_pack/textures/${baseFile}.roughness.jpg`, repeat, flipY);
    }
    return entry;
  };

  registerRemotePbr('pbr_concrete', 'concrete-wall',   { roughness: 0.80, metallic: 0.0,  normalStrength: 0.95, uvScale: [0.42, 0.42] });
  registerRemotePbr('pbr_doorwood', 'door-wood',       { roughness: 0.58, metallic: 0.0,  normalStrength: 0.88, uvScale: [0.55, 0.55], fallbackKind: 'cedar' });
  registerRemotePbr('pbr_plaster',  'plaster-salmon',  { roughness: 0.84, metallic: 0.0,  normalStrength: 0.65, uvScale: [0.45, 0.45] });
  registerRemotePbr('pbr_granite',  'plaza-granite',   { roughness: 0.36, metallic: 0.05, normalStrength: 0.78, uvScale: [0.65, 0.65] });
  registerRemotePbr('pbr_stone',    'stone-white',     { roughness: 0.82, metallic: 0.0,  normalStrength: 0.90, uvScale: [0.45, 0.45] });
  registerRemotePbr('pbr_pavers',   'sidewalk-pavers', { roughness: 0.78, metallic: 0.0,  normalStrength: 0.92, uvScale: [0.48, 0.48] });
  registerRemotePbr('pbr_asphalt',  'asphalt',         { roughness: 0.86, metallic: 0.0,  normalStrength: 0.85, uvScale: [0.35, 0.35] });
  registerRemotePbr('pbr_roof',     'roof-tiles',      { roughness: 0.62, metallic: 0.08, normalStrength: 0.90, uvScale: [0.45, 0.45] });
  registerRemotePbr('pbr_carpet',   'carpet-tile',     { roughness: 0.94, metallic: 0.0,  normalStrength: 0.72, uvScale: [0.80, 0.80], fallbackKind: 'fabric' });

  // Real framed paintings from Nsambo (stretched 1:1 per frame, flipY=true so ALWAYS right-side up!)
  registerRemotePbr('pbr_paint_forest',    'painting-forest',    { hasNormal: false, hasRough: false, roughness: 0.42, normalStrength: 0.12, repeat: false, flipY: true, uvScale: [1, 1] });
  registerRemotePbr('pbr_paint_mountains', 'painting-mountains', { hasNormal: false, hasRough: false, roughness: 0.42, normalStrength: 0.12, repeat: false, flipY: true, uvScale: [1, 1] });
  registerRemotePbr('pbr_paint_ship',      'painting-ship',      { hasNormal: false, hasRough: false, roughness: 0.42, normalStrength: 0.12, repeat: false, flipY: true, uvScale: [1, 1] });

  // Real CC0 AmbientCG 1K PBR textures for Standalone Noir Dream Level ("Beco Noir — VIVA!")
  registerRemotePbr('pbr_noir_cobble',   'noir_cobble_diff',   { hasNormal: false, hasRough: false, roughness: 0.34, metallic: 0.04, normalStrength: 0.92, uvScale: [0.45, 0.45] });
  registerRemotePbr('pbr_noir_zinc',     'noir_zinc_diff',     { hasNormal: false, hasRough: false, roughness: 0.42, metallic: 0.68, normalStrength: 0.96, uvScale: [0.55, 0.55], fallbackKind: 'metal' });
  registerRemotePbr('pbr_noir_brick',    'noir_brick_diff',    { hasNormal: false, hasRough: false, roughness: 0.86, metallic: 0.00, normalStrength: 0.92, uvScale: [0.42, 0.42] });
  registerRemotePbr('pbr_noir_concrete', 'noir_concrete_diff', { hasNormal: false, hasRough: false, roughness: 0.78, metallic: 0.02, normalStrength: 0.82, uvScale: [0.38, 0.38] });
  registerRemotePbr('pbr_noir_rust',     'noir_rust_diff',     { hasNormal: false, hasRough: false, roughness: 0.56, metallic: 0.54, normalStrength: 0.94, uvScale: [0.60, 0.60], fallbackKind: 'metal' });

  return lib;
}
