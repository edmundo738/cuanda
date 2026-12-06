import * as THREE from './three-webgpu.js';
import { GLTFLoader } from './three-gltfloader.js';
import { generateProceduralPbrPixels } from './pbr_materials.js';

// Reuse Cúanda's own textures, but Three.js UV mapping is not yet identical to
// the legacy box shader's world-scaled/triplanar mapping.
const MATERIALS = {
  pbr_cedar: ['cedar', null, .68, 0], pbr_grass: ['grass', null, .86, 0],
  pbr_parquet: ['parquet', null, .42, 0], pbr_ceramic: ['ceramic', null, .26, .04],
  pbr_metal: ['metal', null, .32, .72], pbr_glass: ['glass', null, .12, .18],
  pbr_fabric: ['fabric', null, .90, 0], pbr_water: ['water', null, .14, .06],
  pbr_concrete: ['stone','concrete-wall',.80,0], pbr_doorwood: ['cedar','door-wood',.58,0],
  pbr_plaster: ['stone','plaster-salmon',.84,0], pbr_granite: ['stone','plaza-granite',.36,.05],
  pbr_stone: ['stone','stone-white',.82,0], pbr_pavers: ['stone','sidewalk-pavers',.78,0],
  pbr_asphalt: ['stone','asphalt',.86,0], pbr_roof: ['stone','roof-tiles',.62,.08],
  pbr_carpet: ['fabric','carpet-tile',.94,0],
  pbr_paint_forest: ['stone','painting-forest',.42,0,true],
  pbr_paint_mountains: ['stone','painting-mountains',.42,0,true],
  pbr_paint_ship: ['stone','painting-ship',.42,0,true],
};

export function createThreeMaterials() {
  const cache = new Map(), textures = new Map();
  const progress = { pending:0, loaded:0, failed:0 };
  const loader = new THREE.TextureLoader();
  function remote(url, srgb, repeat) {
    const key = [url,srgb,repeat].join(':');
    if (textures.has(key)) return textures.get(key);
    progress.pending++;
    const tex = loader.load(url, () => { progress.pending--; progress.loaded++; }, undefined, () => { progress.pending--; progress.failed++; });
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    textures.set(key, tex); return tex;
  }
  function generated(kind) {
    if (textures.has('gen:'+kind)) return textures.get('gen:'+kind);
    const pixels = generateProceduralPbrPixels(kind, 64);
    const tex = new THREE.DataTexture(pixels.albedo, pixels.size, pixels.size, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.needsUpdate = true;
    textures.set('gen:'+kind, tex); return tex;
  }
  function factory(e, meshData) {
    const key = JSON.stringify([e.pbrMat, e.material, e.color, e.isGlass, e.alpha, e.kind, meshData?.pbr]);
    if (cache.has(key)) return cache.get(key);
    const glass = Boolean(e.isGlass || e.kind === 11);
    const col = e.color || [0.8,0.8,0.8];
    const pbr = meshData?.pbr;
    const def = MATERIALS[e.pbrMat];
    const tint = pbr?.has_base_color_tex ? (pbr.base_color_factor || [1,1,1]) : col;
    const color = new THREE.Color().setRGB(tint[0], tint[1], tint[2], THREE.SRGBColorSpace);
    const mat = new THREE.MeshStandardMaterial({color, roughness: pbr?.roughness ?? def?.[2] ?? (glass ? .2 : .85),
      metalness: pbr?.metallic ?? def?.[3] ?? 0, transparent:glass,
      opacity:glass ? Math.min(1, Math.max(0, Number.isFinite(e.alpha) ? e.alpha : .35)) : 1,
      depthWrite:!glass, side:glass || pbr?.double_sided ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest:pbr?.alpha_mask ? pbr.alpha_cutoff : 0});
    if (pbr?.has_base_color_tex && pbr.base_color_tex_url) {
      mat.map = remote(pbr.base_color_tex_url, true, true); mat.map.flipY = false;
    } else if (def) {
      const [kind, basename, , , painting] = def;
      mat.map = basename ? remote(`/assets/house_pack/textures/${basename}.jpg`, true, !painting) : generated(kind);
      if (basename && !painting) mat.normalMap = remote(`/assets/house_pack/textures/${basename}.normal.jpg`, false, true);
    }
    cache.set(key, mat); return mat;
  }
  return { factory, progress };
}

// Loads each distinct local GLB once; each placement retains its own transform.
// No invisible collision proxy is substituted if a model fails.
export async function loadHouseProps(root, props, loadModel) {
  const loader = new GLTFLoader();
  const load = loadModel || (name => loader.loadAsync(`/assets/house_pack/models/${encodeURIComponent(name)}.glb`));
  const names = [...new Set(props.map(p => p.model))];
  const results = await Promise.allSettled(names.map(async name => [name, await load(name)]));
  const models = new Map();
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value[1]?.scene) models.set(r.value[0], r.value[1].scene);
    else errors.push({model:names[i], error: r.status === 'rejected' ? String(r.reason) : 'Missing scene'});
  });
  let placed = 0, omitted = 0;
  for (const p of props) {
    const model = models.get(p.model);
    if (!model || !Array.isArray(p.pos) || !p.pos.slice(0,3).every(Number.isFinite)) { omitted++; continue; }
    const object = model.clone(true); object.name = `house-prop:${p.model}`;
    object.position.set(...p.pos); object.rotation.y = p.rotY || 0;
    object.scale.setScalar(Number.isFinite(p.scale) ? p.scale : 1);
    root.add(object); placed++;
  }
  return {placed, omitted, errors};
}
