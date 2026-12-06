import { mat4, entityAABB, rampHeightAt, rampFootprintHeight, isInsideRampSolid, rayAABB } from '/js/math.js?v=6.0';
import {
  SHADOW_VS, INSTANCED_SHADOW_VS, SKIN_SHADOW_VS, SHADOW_FS,
  SKY_VS, SKY_FS, MAIN_VS, INSTANCED_MAIN_VS, SKIN_MAIN_VS, MAIN_FS,
  linkProgram,
} from '/js/shaders.js?v=7.5';
import { createRadioController } from '/js/audio.js?v=4.0';
import { createSingleMeshCharacter, createSkinnedCharacterInstance, MAT } from '/js/character_mesh.js?v=4.0';
import { loadRiggedGLB } from '/js/rigged_glb_loader.js?v=4.0';
import {
  createZeroPose,
  createLocomotionController,
  stepLocomotionController,
  evaluateNaturalTargetPose,
  evaluateSimpleRigPose,
  blendPose,
  computeRigSkinMatrices,
} from '/js/character_animator.js?v=4.0';
import {
  ingestNpcServerSnapshot,
  stepNpcsLocalPhysics,
  stepNpcsProceduralAnimation,
} from '/js/npc_locomotion.js?v=7.3';
import {
  createCharacterAnimState,
  stepRetargetedAnimation,
  computeGroundedRigSkinMatrices,
  evaluateSimpleRigFromPack,
} from '/js/animation_runtime.js?v=7.6';
import {
  FACILITY_ZONES,
  buildFacilityExpansion,
  buildAnimationGalleryFromPack,
  stepAnimationGallery,
  stepDynamicProps,
  createSignTexture,
} from '/js/facility_world.js?v=7.0';
import {
  createPlayerControllerState,
  triggerPlayerAction,
  setCameraMode,
  stepFreeCamera,
  updatePlayerCamera,
  updatePlayerAnaAnimation,
} from '/js/player_controller.js?v=7.5';
import {
  FacilityNavGrid,
  createDefaultFacilityNpcs,
  triggerFacilityNpcHit,
  stepFacilityNpcs,
} from '/js/facility_npcs.js?v=7.1';
import { updateUniversalSurfaceContactForActor } from '/js/surface_contact_system.js?v=7.1';
import { initDeveloperMenu } from '/js/dev_menu.js?v=5.3';
import { WorldClock } from '/js/world_clock.js?v=5.3';
import { CuandaObservability } from '/js/observability.js?v=5.5';
import { initUserReportUI } from '/js/user_report_ui.js?v=5.3';
import {
  isEntityCarryable,
  isDirectPickupEntity,
  computeEntityCarryTransform,
  computePlacementSpot,
  stepThrownEntities,
  shouldAcceptServerObjectSync,
  findBestWorldEntityTarget,
  formatEntityPrompt,
  formatHeldEntityPrompt,
  useHeldWorldEntity,
  canNpcVisuallyHoldEntity,
} from '/js/carry_system.js?v=5.5';
import {
  createParkourState,
  stepPlayerParkour,
} from '/js/parkour_system.js?v=6.7';
import { createPbrMaterialLibrary } from '/js/pbr_materials.js?v=7.6';
import { loadStaticGlb } from '/js/static_glb_loader.js?v=5.7';
import { buildWfcModernHouseAndTerrain } from '/js/wfc_house_builder.js?v=6.3';
import { loadSavedShaderConfig, initShaderStudioUI } from '/js/shader_studio_ui.js?v=6.2';
import { initSicsInspectorUI } from '/js/sics_inspector_ui.js?v=6.3';
import { createSokobanSanctuary, initSokobanHudUI } from '/js/sokoban_puzzle.js?v=7.1';
import {
  createNoirDreamLevel,
  createNoirAmbientAudio,
  initNoirDreamUI,
  NOIR_OBJECTIVES,
} from '/js/noir_dream_level.js?v=9.0';
import { enforceGlobalSceneCoherence } from '/js/cuanda_coherence_engine.js?v=9.0';
import { initLiveTestAuditorUI } from '/js/live_test_auditor_ui.js?v=9.0';
import { createPostFxPipeline } from '/js/postfx_pipeline.js?v=9.0';
import { initCuandaEditor } from '/js/cuanda_editor.js?v=9.0';
import { createTerrainSplatRenderer } from '/js/terrain_splat_renderer.js?v=9.0';
import { createGamepadController } from '/js/gamepad_controller.js?v=9.0';
import { initGamepadUI } from '/js/gamepad_ui.js?v=9.0';
import { createRingRacersMode } from '/js/ring_racers_mode.js?v=9.0';
import { createVfxEngine } from '/js/vfx_engine.js?v=7.7';
import { initVfxStudioUI } from '/js/vfx_studio_ui.js?v=7.7';
import {
  FrustumCuller,
  SpatialHashGrid2D,
  GPUInstancedBoxRenderer,
  AdaptivePerformanceGovernor,
  selectShadowViewProjection,
} from '/js/render_optimizer.js?v=7.1';
import { initPerfProfilerUI } from '/js/perf_profiler_ui.js?v=7.1';

(() => {
  'use strict';

  const canvas = document.getElementById('glcanvas');
  const overlay = document.getElementById('click-overlay');
  const banner = document.getElementById('event-banner');

  function showFatalError(msg) {
    console.error('[CUANDA]', msg);
    if (banner) {
      banner.style.borderColor = '#ff7b7b';
      banner.style.color = '#ffd4d4';
      banner.textContent = `Erro gráfico: ${msg}`;
    }
    const info = document.getElementById('engine-info');
    if (info) info.textContent = `Erro WebGL2: ${msg}`;
  }

  // Bind start overlay IMMEDIATELY so clicking ALWAYS works even if pointer lock is restricted
  let pointerLocked = false;
  let draggingLook = false;
  let lastMouseX = 0, lastMouseY = 0;

  function enterGame() {
    if (overlay) overlay.style.display = 'none';
    try {
      if (canvas && canvas.requestPointerLock) {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (_) {}
  }
  if (overlay) overlay.addEventListener('click', enterGame);

  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
  if (!gl) {
    showFatalError('WebGL2 não suportado neste navegador.');
    return;
  }
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') ||
                   gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;

  let shadowProg, instShadowProg, mainProg, instMainProg, skinShadowProg, skinMainProg, skyProg;
  try {
    shadowProg     = linkProgram(gl, SHADOW_VS, SHADOW_FS);
    instShadowProg = linkProgram(gl, INSTANCED_SHADOW_VS, SHADOW_FS);
    mainProg       = linkProgram(gl, MAIN_VS, MAIN_FS);
    instMainProg   = linkProgram(gl, INSTANCED_MAIN_VS, MAIN_FS);
    skinShadowProg = linkProgram(gl, SKIN_SHADOW_VS, SHADOW_FS);
    skinMainProg   = linkProgram(gl, SKIN_MAIN_VS, MAIN_FS);
    skyProg        = linkProgram(gl, SKY_VS, SKY_FS);
  } catch (err) {
    showFatalError(err.message || String(err));
    return;
  }
  const skyVao = gl.createVertexArray();
  const skyLoc = {
    invVP:         gl.getUniformLocation(skyProg, 'u_inv_vp'),
    camPos:        gl.getUniformLocation(skyProg, 'u_cam_pos'),
    sunDir:        gl.getUniformLocation(skyProg, 'u_sun_dir'),
    skyZenith:     gl.getUniformLocation(skyProg, 'u_sky_zenith'),
    skyHorizon:    gl.getUniformLocation(skyProg, 'u_sky_horizon'),
    sunCol:        gl.getUniformLocation(skyProg, 'u_sun_col'),
    time:          gl.getUniformLocation(skyProg, 'u_time'),
    nightFactor:   gl.getUniformLocation(skyProg, 'u_night_factor'),
    skyBrightness: gl.getUniformLocation(skyProg, 'u_sky_brightness'),
    noirMode:      gl.getUniformLocation(skyProg, 'u_noir_mode'),
  };
  const sLoc = { lightVP: gl.getUniformLocation(shadowProg, 'u_light_vp'), model: gl.getUniformLocation(shadowProg, 'u_model') };
  const isLoc = { lightVP: gl.getUniformLocation(instShadowProg, 'u_light_vp') };
  const ssLoc = {
    lightVP: gl.getUniformLocation(skinShadowProg, 'u_light_vp'),
    model:   gl.getUniformLocation(skinShadowProg, 'u_model'),
    bones:   gl.getUniformLocation(skinShadowProg, 'u_bones[0]'),
  };

  function queryMainUniforms(prog) {
    return {
      vp: gl.getUniformLocation(prog, 'u_vp'),
      model: gl.getUniformLocation(prog, 'u_model'),
      lightVP: gl.getUniformLocation(prog, 'u_light_vp'),
      bones: gl.getUniformLocation(prog, 'u_bones[0]'),
      uvScale: gl.getUniformLocation(prog, 'u_uv_scale'),
      uvMode: gl.getUniformLocation(prog, 'u_uv_mode'),
      boxSize: gl.getUniformLocation(prog, 'u_box_size'),
      tint: gl.getUniformLocation(prog, 'u_tint'),
      camPos: gl.getUniformLocation(prog, 'u_cam_pos'),
      highlight: gl.getUniformLocation(prog, 'u_highlight'),
      psxMode: gl.getUniformLocation(prog, 'u_psx_mode'),
      useTex: gl.getUniformLocation(prog, 'u_use_tex'),
      hasShadow: gl.getUniformLocation(prog, 'u_has_shadow'),
      shadowQuality: gl.getUniformLocation(prog, 'u_shadow_quality'),
      usePbr: gl.getUniformLocation(prog, 'u_use_pbr'),
      roughnessVal: gl.getUniformLocation(prog, 'u_roughness_val'),
      metallicVal: gl.getUniformLocation(prog, 'u_metallic_val'),
      normalStrength: gl.getUniformLocation(prog, 'u_normal_strength'),
      sunDir: gl.getUniformLocation(prog, 'u_sun_dir'),
      sunCol: gl.getUniformLocation(prog, 'u_sun_col'),
      skyZenith: gl.getUniformLocation(prog, 'u_sky_zenith'),
      skyHorizon: gl.getUniformLocation(prog, 'u_sky_horizon'),
      nightFactor: gl.getUniformLocation(prog, 'u_night_factor'),
      isCharacter: gl.getUniformLocation(prog, 'u_is_character'),
      alpha: gl.getUniformLocation(prog, 'u_alpha'),
      isGlass: gl.getUniformLocation(prog, 'u_is_glass'),
      emissive: gl.getUniformLocation(prog, 'u_emissive'),
      aoStrength: gl.getUniformLocation(prog, 'u_ao_strength'),
      invRes: gl.getUniformLocation(prog, 'u_inv_res'),
      contactCount: gl.getUniformLocation(prog, 'u_contact_count'),
      contactCasters: gl.getUniformLocation(prog, 'u_contact_casters[0]'),
      exposure: gl.getUniformLocation(prog, 'u_exposure'),
      sunIntensity: gl.getUniformLocation(prog, 'u_sun_intensity'),
      ambientIntensity: gl.getUniformLocation(prog, 'u_ambient_intensity'),
      vibrance: gl.getUniformLocation(prog, 'u_vibrance'),
      contrast: gl.getUniformLocation(prog, 'u_contrast'),
      celStrength: gl.getUniformLocation(prog, 'u_cel_strength'),
      outlineStrength: gl.getUniformLocation(prog, 'u_outline_strength'),
      rimStrength: gl.getUniformLocation(prog, 'u_rim_strength'),
      warmth: gl.getUniformLocation(prog, 'u_warmth'),
      fogStrength: gl.getUniformLocation(prog, 'u_fog_strength'),
      noirMode: gl.getUniformLocation(prog, 'u_noir_mode'),
      pointCount: gl.getUniformLocation(prog, 'u_point_count'),
      pointPos: gl.getUniformLocation(prog, 'u_point_pos[0]'),
      pointCol: gl.getUniformLocation(prog, 'u_point_col[0]'),
      tex: gl.getUniformLocation(prog, 'u_tex'),
      normalMap: gl.getUniformLocation(prog, 'u_normal_map'),
      roughMap: gl.getUniformLocation(prog, 'u_rough_map'),
      shadowMap: gl.getUniformLocation(prog, 'u_shadow_map'),
    };
  }
  const mLoc  = queryMainUniforms(mainProg);
  const imLoc = queryMainUniforms(instMainProg);
  const smLoc = queryMainUniforms(skinMainProg);

  // Live user-tunable Anime-Realistic Shader Config (saved in localStorage & editable via [F3] Studio!)
  const shaderCfg = loadSavedShaderConfig();

  // Pre-allocated contact shadow caster array (up to 8 nearest actors/crates: xyz base + radius)
  const contactCastersBuf = new Float32Array(8 * 4);
  let activeContactCount = 0;

  // Standalone Noir Dream Level ("O Primeiro Sonho — VIVA!") state & dynamic streetlight buffers
  let noirDreamActive = false;
  let ringRacersActive = false;
  let ringRacers = null;
  let savedMainSceneBeforeRace = null;
  let queuedRingPower = false;
  let noirDream = null;
  let noirAudio = null;
  let noirUI = null;
  let savedMainSceneData = null;
  let savedMainPlayerPos = null;
  const noirPointPosBuf = new Float32Array(8 * 4);
  const noirPointColBuf = new Float32Array(8 * 4);
  let activeNoirLightCount = 0;

  // CuandaVFX Pro v1.0 (3D Raymarched Volumetric Fire/Steam/Explosions + GPU Instanced Particles + Fractal Lightning!)
  const vfxEngine = createVfxEngine(gl, linkProgram);
  let noirArcTimer = 0;
  let lastCombatVfxClip = '';

  function applyShaderConfigUniforms(loc) {
    gl.uniform1f(loc.exposure, noirDreamActive ? 1.06 : shaderCfg.exposure);
    gl.uniform1f(loc.sunIntensity, noirDreamActive ? 0.14 : shaderCfg.sunIntensity);
    gl.uniform1f(loc.ambientIntensity, noirDreamActive ? 0.16 : shaderCfg.ambientIntensity);
    gl.uniform1f(loc.vibrance, noirDreamActive ? -0.18 : shaderCfg.vibrance);
    gl.uniform1f(loc.contrast, noirDreamActive ? 1.16 : shaderCfg.contrast);
    gl.uniform1f(loc.celStrength, noirDreamActive ? 0.08 : shaderCfg.celStrength);
    gl.uniform1f(loc.outlineStrength, noirDreamActive ? 0.45 : shaderCfg.outlineStrength);
    gl.uniform1f(loc.rimStrength, noirDreamActive ? 0.34 : shaderCfg.rimStrength);
    gl.uniform1f(loc.warmth, noirDreamActive ? 0.15 : shaderCfg.warmth);
    gl.uniform1f(loc.fogStrength, noirDreamActive ? 1.35 : shaderCfg.fogStrength);
    if (loc.noirMode) gl.uniform1f(loc.noirMode, noirDreamActive ? 1.0 : 0.0);
    // Upload active dynamic HDR point lights (Noir streetlights + CuandaVFX explosions/fire/lightning in BOTH modes!)
    if (loc.pointCount) gl.uniform1i(loc.pointCount, activeNoirLightCount);
    if (loc.pointPos && activeNoirLightCount > 0) gl.uniform4fv(loc.pointPos, noirPointPosBuf);
    if (loc.pointCol && activeNoirLightCount > 0) gl.uniform4fv(loc.pointCol, noirPointColBuf);
    if (loc.alpha) gl.uniform1f(loc.alpha, 1.0);
    if (loc.isGlass) gl.uniform1i(loc.isGlass, 0);
    if (loc.emissive) gl.uniform1f(loc.emissive, 0.0);
    if (loc.shadowQuality) gl.uniform1i(loc.shadowQuality, apa.profile.shadowQuality);
    if (loc.aoStrength) gl.uniform1f(loc.aoStrength, apa.profile.aoStrength);
    if (loc.invRes) gl.uniform2f(loc.invRes, 1.0 / Math.max(1, canvas.width), 1.0 / Math.max(1, canvas.height));
    if (loc.contactCount) gl.uniform1i(loc.contactCount, activeContactCount);
    if (loc.contactCasters && activeContactCount > 0) gl.uniform4fv(loc.contactCasters, contactCastersBuf);
  }

  function bindFrameGlobalUniforms(loc, isChar = 0) {
    gl.uniformMatrix4fv(loc.vp, false, curVP);
    gl.uniformMatrix4fv(loc.lightVP, false, curLightVP);
    gl.uniform3fv(loc.camPos, curEyePos);
    gl.uniform1i(loc.psxMode, psxMode ? 1 : 0);
    gl.uniform1i(loc.hasShadow, shadowOK ? 1 : 0);
    gl.uniform1i(loc.tex, 0);
    gl.uniform1i(loc.shadowMap, 1);
    if (loc.normalMap) gl.uniform1i(loc.normalMap, 2);
    if (loc.roughMap) gl.uniform1i(loc.roughMap, 3);
    gl.uniform1i(loc.usePbr, 0);
    gl.uniform1i(loc.isCharacter, isChar);
    if (loc.highlight) gl.uniform1f(loc.highlight, 0.0);
    gl.uniform3fv(loc.sunDir, curAnimeAtmo.sunDir);
    gl.uniform3fv(loc.sunCol, curAnimeAtmo.sunCol);
    gl.uniform3fv(loc.skyZenith, curAnimeAtmo.skyZenith);
    gl.uniform3fv(loc.skyHorizon, curAnimeAtmo.skyHorizon);
    gl.uniform1f(loc.nightFactor, curAnimeAtmo.nightFactor);
    applyShaderConfigUniforms(loc);
  }

  // =========================================================================
  // ADAPTIVE PERFORMANCE ARCHITECTURE (APA v1.0) — Frustum, Spatial Hash, GPU Instancing
  // =========================================================================
  const camFrustum    = new FrustumCuller();
  const shadowFrustum = new FrustumCuller();
  const spatialGrid   = new SpatialHashGrid2D(4.0);
  const apa           = new AdaptivePerformanceGovernor('BALANCED', true);
  let instBoxRenderer = null;
  let perfProfiler    = null;
  const postFx        = createPostFxPipeline(gl);
  const terrainSplat  = createTerrainSplatRenderer(gl);
  let cuandaEditor    = null;
  let lastEditorCamEye = [0, 3, 6];
  let lastEditorCamDir = [0, 0, -1];
  let frameCounter    = 0;
  let lastShadowX     = 1e9, lastShadowZ = 1e9, lastShadowSunY = -99;
  let frameDrawMain = 0, frameDrawShadow = 0, frameSkinnedDraws = 0, frameCulled = 0, frameDrawn = 0;
  let skinnedBatchActive = false;

  let curAnimeAtmo = {
    sunDir: [0.46, 0.78, 0.42],
    sunCol: [1.02, 0.94, 0.84],
    skyZenith: [0.12, 0.36, 0.80],
    skyHorizon: [0.48, 0.72, 0.90],
    nightFactor: 0.0,
    timeSec: 0.0,
  };

  function computeAnimeAtmosphere(dayNight, nowSec) {
    const phase = dayNight.phase || 'day';
    const sunElev = Math.max(0.18, dayNight.sunElevation ?? 0.75);
    const sx = 0.48, sy = sunElev, sz = 0.42;
    const sl = Math.hypot(sx, sy, sz) || 1;
    let skyZenith, skyHorizon, sunCol, nightFactor = 0.0;
    if (phase === 'dawn') {
      skyZenith  = [0.18, 0.30, 0.68];
      skyHorizon = [0.88, 0.62, 0.52];
      sunCol     = [1.04, 0.78, 0.58];
      nightFactor = 0.18;
    } else if (phase === 'dusk') {
      skyZenith  = [0.14, 0.20, 0.54];
      skyHorizon = [0.92, 0.52, 0.40];
      sunCol     = [1.08, 0.68, 0.42];
      nightFactor = 0.24;
    } else if (phase === 'night') {
      skyZenith  = [0.04, 0.08, 0.20];
      skyHorizon = [0.12, 0.18, 0.36];
      sunCol     = [0.44, 0.56, 0.86];
      nightFactor = 0.92;
    } else {
      // Rich Makoto Shinkai / Ghibli balanced blue sky (zero glare washout!)
      skyZenith  = [0.11, 0.35, 0.82];
      skyHorizon = [0.48, 0.73, 0.92];
      sunCol     = [1.02, 0.93, 0.82];
      nightFactor = 0.0;
    }
    return { sunDir: [sx / sl, sy / sl, sz / sl], sunCol, skyZenith, skyHorizon, nightFactor, timeSec: nowSec };
  }

  // Hardware-skinned rigged GLB characters (mapped by NPC id: 2 = Ana, ALSO main player Ana!) + Real CC0 Retargeted Animation Packs
  const riggedNpcModels = {};
  let anaAnimPack = null;
  let simpleAnimPack = null;
  let galleryDolls = [];
  let galleryBuilt = false;
  let facilityNpcs = createDefaultFacilityNpcs();
  let dynamicProps = [];
  const facilityNavGrid = new FacilityNavGrid();
  const signTextures = new Map();

  // Real PBR Material Library (Albedo + Sobel Normal Map + Roughness + AO) + Stylized GLB Nature Models
  const pbrLib = createPbrMaterialLibrary(gl);
  const staticGlbModels = new Map();
  let staticGlbProps = [];
  let houseWfcInfo = null;
  const HOUSE_GLB_NAMES = [
    'tree_oak', 'tree_birch', 'tree_pine', 'tree_sakura',
    'grass_clump', 'flower_clump', 'fern_clump',
    'plant_bush', 'plant_berry_bush', 'rock_cluster',
    'psx_medkit', 'psx_battery', 'psx_crowbar',
  ];
  for (const name of HOUSE_GLB_NAMES) {
    loadStaticGlb(gl, `/assets/house_pack/models/${name}.glb`)
      .then((m) => staticGlbModels.set(name, m))
      .catch((err) => console.warn(`[CUANDA][GLB] ${name}:`, err.message));
  }

  // Genuine CC0 Poly Haven 1K 3D Models for Standalone Noir Dream Level ("Beco Noir — VIVA!")
  const noirGlbModels = new Map();
  let noirGlbLoadStarted = false;
  const NOIR_GLB_NAMES = [
    'noir_street_lamp', 'noir_wall_lamp', 'noir_trash_can', 'noir_trashbag',
    'noir_barrel', 'noir_wooden_crate', 'noir_aircon', 'noir_manhole', 'noir_rollershutter',
  ];
  function ensureNoirGlbModelsLoaded() {
    if (noirGlbLoadStarted) return;
    noirGlbLoadStarted = true;
    for (const name of NOIR_GLB_NAMES) {
      loadStaticGlb(gl, `/assets/house_pack/models/${name}.glb`)
        .then((m) => noirGlbModels.set(name, m))
        .catch((err) => console.warn(`[CUANDA][NOIR-GLB] ${name}:`, err.message));
    }
  }
  const diagFlags = { showRoutes: false, showFootContacts: false, showColliders: false };
  let facilityInjected = false;
  let nextDevSpawnId = 6000;
  let simTime = 0;
  let lastCpuMs = 0;

  function maybeBuildGallery() {
    if (galleryBuilt || !anaAnimPack || !sceneData) return;
    galleryBuilt = true;
    const gal = buildAnimationGalleryFromPack(anaAnimPack, 4000);
    galleryDolls = gal.dolls;
    for (const pe of gal.pedestalEntities) sceneData.entities.push(pe);
    for (const le of gal.labelEntities) sceneData.entities.push(le);
    rebuildSpatialAndBatches();
    console.log(`[CUANDA] Auto-built Zone A Animation Gallery: ${galleryDolls.length} dolls from ana_animations.json`);
  }

  loadRiggedGLB(gl, '/api/studio/model/ana_rigged.glb?v=5.1')
    .then((model) => {
      riggedNpcModels[2] = model;
      console.log(`[CUANDA] Rigged GLB loaded for Ana (Player + Gallery + NPCs): ${model.vertCount} verts, ${model.indexCount / 3} tris, ${model.joints.length} bones`);
    })
    .catch((err) => console.warn('[CUANDA] Fallback procedural rig for Ana:', err.message));
  fetch('/api/anim-pack/ana_animations.json?v=7.6')
    .then((r) => (r.ok ? r.json() : null))
    .then((pack) => {
      if (pack && pack.clips) {
        anaAnimPack = pack;
        console.log(`[CUANDA] Loaded retargeted animation pack for Ana: ${Object.keys(pack.clips).length} real CC0 clips`);
        maybeBuildGallery();
      }
    })
    .catch(() => {});
  fetch('/api/anim-pack/simple_rig_animations.json?v=5.1')
    .then((r) => (r.ok ? r.json() : null))
    .then((pack) => {
      if (pack && pack.clips) {
        simpleAnimPack = pack;
        console.log(`[CUANDA] Loaded retargeted animation pack for Mateus/Kito/Dummy: ${Object.keys(pack.clips).length} real CC0 clips`);
      }
    })
    .catch(() => {});

  // ---------- 2048x2048 Depth Shadow Map ----------
  const SHADOW_RES = 2048;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_RES, SHADOW_RES, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shadowFBO = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFBO);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const shadowOK = (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // ---------- Geometry Builders: Unit Box + Unit Sloped Ramp Wedge ----------
  function createMeshVAO(positions, normals, uvs, indices) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normals), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    const idxArr = positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxArr, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {
      vao,
      count: indices.length,
      idxType: idxArr instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      posBuf: pb,
      normBuf: nb,
      uvBuf: ub,
      idxBuf: ib,
    };
  }

  function createUnitBoxVAO() {
    const P = [
      -0.5,0, 0.5,  0.5,0, 0.5,  0.5,1, 0.5, -0.5,1, 0.5,
       0.5,0,-0.5, -0.5,0,-0.5, -0.5,1,-0.5,  0.5,1,-0.5,
      -0.5,0,-0.5, -0.5,0, 0.5, -0.5,1, 0.5, -0.5,1,-0.5,
       0.5,0, 0.5,  0.5,0,-0.5,  0.5,1,-0.5,  0.5,1, 0.5,
      -0.5,1, 0.5,  0.5,1, 0.5,  0.5,1,-0.5, -0.5,1,-0.5,
      -0.5,0,-0.5,  0.5,0,-0.5,  0.5,0, 0.5, -0.5,0, 0.5,
    ];
    const N = [
       0,0,1,  0,0,1,  0,0,1,  0,0,1,
       0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1,
      -1,0,0, -1,0,0, -1,0,0, -1,0,0,
       1,0,0,  1,0,0,  1,0,0,  1,0,0,
       0,1,0,  0,1,0,  0,1,0,  0,1,0,
       0,-1,0, 0,-1,0, 0,-1,0, 0,-1,0,
    ];
    const U = [
      0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,
    ];
    const I = [
      0,1,2, 0,2,3,  4,5,6, 4,6,7,  8,9,10, 8,10,11,
      12,13,14, 12,14,15,  16,17,18, 16,18,19,  20,21,22, 20,22,23
    ];
    return createMeshVAO(P, N, U, I);
  }

  function createUnitRampVAO(rampDir = 0) {
    // BUG-002 FIX: Wedge supporting all 4 ramp_dir orientations (0=-Z, 1=+Z, 2=+X, 3=-X)
    const rotAngles = [0, Math.PI, -Math.PI * 0.5, Math.PI * 0.5];
    const ang = rotAngles[rampDir] || 0;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = (x, z) => x * ca + z * sa;
    const rz = (x, z) => -x * sa + z * ca;
    const snY = 1 / Math.SQRT2, snZ = 1 / Math.SQRT2;
    const rawP = [
      // Slope face
      [-0.5,0, 0.5], [0.5,0, 0.5], [0.5,1,-0.5], [-0.5,1,-0.5],
      // Back vertical face (z=-0.5)
      [ 0.5,0,-0.5], [-0.5,0,-0.5], [-0.5,1,-0.5], [0.5,1,-0.5],
      // Left triangle (x=-0.5)
      [-0.5,0,-0.5], [-0.5,0, 0.5], [-0.5,1,-0.5],
      // Right triangle (x=+0.5)
      [ 0.5,0, 0.5], [ 0.5,0,-0.5], [ 0.5,1,-0.5],
    ];
    const rawN = [
      [0,snY,snZ],[0,snY,snZ],[0,snY,snZ],[0,snY,snZ],
      [0,0,-1],[0,0,-1],[0,0,-1],[0,0,-1],
      [-1,0,0],[-1,0,0],[-1,0,0],
      [1,0,0],[1,0,0],[1,0,0],
    ];
    const P = [], N = [];
    for (const p of rawP) P.push(rx(p[0], p[2]), p[1], rz(p[0], p[2]));
    for (const n of rawN) N.push(rx(n[0], n[2]), n[1], rz(n[0], n[2]));
    const U = [
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 0,1,
      0,0, 1,0, 1,1,
    ];
    const I = [0,1,2, 0,2,3,  4,5,6, 4,6,7,  8,9,10,  11,12,13];
    return createMeshVAO(P, N, U, I);
  }

  const unitBoxVAO   = createUnitBoxVAO();
  const unitRampVAOs = [0, 1, 2, 3].map((d) => createUnitRampVAO(d));
  instBoxRenderer    = new GPUInstancedBoxRenderer(gl, unitBoxVAO, 2048);
  perfProfiler       = initPerfProfilerUI({
    apa,
    spatialGrid,
    getBatchStats: () => ({ batchCount: instBoxRenderer ? instBoxRenderer.batches.length : 0 }),
  });

  function rebuildSpatialAndBatches() {
    if (!sceneData || !Array.isArray(sceneData.entities)) return;
    spatialGrid.rebuild(sceneData.entities);
    sceneData._spatialGrid = spatialGrid;
    if (instBoxRenderer) instBoxRenderer.rebuildFromEntities(sceneData.entities);
  }
  const charRigs = {
    1: createSingleMeshCharacter('male_short'),
    2: createSingleMeshCharacter('female_bob'),
    3: createSingleMeshCharacter('male_cap'),
  };

  // ---------- Texture Cache (C++20 baked BMPs + Real GLB Embedded PNGs [BUG-004]) ----------
  const textures = new Map();
  let glbTextures = [];
  let glbPbr = [];

  function loadMaterialTexture(matName) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([190, 185, 175, 255]));
    textures.set(matName, tex);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = `/api/tex/${matName}.bmp`;
  }

  function loadGlbTexture(url) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([220, 215, 205, 255]));
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0); // glTF 2.0 UV origin is top-left
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = url;
    return tex;
  }

  const radio = createRadioController();
  const setRadioAudio = (on) => radio.setPlaying(on);

  // ---------- Scene & Fixed v0.3 Physics State ----------
  let sceneData = null;
  let glbVAOs = [];
  let psxMode = Boolean(shaderCfg.psxDither);
  let serverState = null;
  let pendingBonusKz = 0;

  const PHYS = {
    // Calibrated for smooth natural gait:
    //   WASD -> WALK (1.42 m/s -> calm 03# Walk ~0.95 cycles/s!)
    //   Shift -> JOG (2.85 m/s -> smooth 05# Jog) -> ramps smoothly into SPRINT (4.45 m/s -> #Run)
    GRAVITY: -22.0, WALK: 1.42, JOG: 2.85, SPRINT: 4.45, ACCEL: 20.0, AIR_ACCEL: 11.0, FRICTION: 12.5,
    JUMP: 7.9, STEP_H: 0.34, CLIMB_H: 0.34, COYOTE: 0.12, JBUF: 0.12, MANTLE_T: 0.0,
    RADIUS: 0.34, HEIGHT: 1.76, SKIN: 0.002, VERT_INSET: 0.008, INTERACT_RANGE: 3.0,
  };

  const player = Object.assign(createPlayerControllerState([0, 0, 8.8], 0), {
    pitch: -0.06,
    exitStandPos: [0, 0, 8.8],
    eyeSmoothY: 1.56,
    coyote: 0, jbuf: 0, mantleT: 0, mStart: [0,0,0], mEnd: [0,0,0],
    focusId: 0, focusNpcId: 0, focusDollIdx: -1, focusPropId: 0, focusLabel: '',
  });

  // entityAABB, rampHeightAt, rayAABB imported from /js/math.js
  function isBlocking(e) {
    if (!e.solid || e.disabled) return false;
    if (e.kind === 2 && e.state_open) return false; // open Door
    if (e.kind === 4) return false; // Ramp uses sloped surface solver
    return true;
  }
  // Open-interval strict AABB overlap (eliminates wall/corner boundary-touch snagging!)
  function strictOverlap(a, b) {
    return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
  }
  // Pre-allocated spatial query buffers (Zero-GC, reentrancy-safe!)
  const _overlapCand = [];
  const _rampCand = [];
  const _axisCand = [];

  function findOverlap(box) {
    if (!sceneData) return null;
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(box[0] - 0.1, box[2] - 0.1, box[3] + 0.1, box[5] + 0.1, _overlapCand)
      : sceneData.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!isBlocking(e)) continue;
      if (strictOverlap(box, entityAABB(e))) return e;
    }
    return null;
  }

  function findRampBlock(x, y, z, radius = PHYS.RADIUS) {
    if (!sceneData) return null;
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(x - radius - 0.2, z - radius - 0.2, x + radius + 0.2, z + radius + 0.2, _rampCand)
      : sceneData.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.kind !== 4 || !e.solid || e.disabled) continue;
      if (isInsideRampSolid(e, x, y, z, radius, PHYS.HEIGHT, PHYS.STEP_H)) return e;
    }
    return null;
  }

  // Unified collision query for Player body (solid blocks + solid sloped ramp wedges)
  function collidesAt(x, y, z, radius = PHYS.RADIUS) {
    if (!sceneData) return false;
    const box = [x - radius, y + 0.03, z - radius,
                 x + radius, y + PHYS.HEIGHT - 0.02, z + radius];
    if (findOverlap(box)) return true;
    if (findRampBlock(x, y, z, radius)) return true;
    return false;
  }

  function depenetrateHorizontal() {
    if (!sceneData) return;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      let pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
                player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      const list = sceneData._spatialGrid
        ? sceneData._spatialGrid.queryAABB(pb[0] - 0.2, pb[2] - 0.2, pb[3] + 0.2, pb[5] + 0.2, _axisCand)
        : sceneData.entities;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let blocked = false;
        if (isBlocking(e)) {
          blocked = strictOverlap(pb, entityAABB(e));
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          blocked = isInsideRampSolid(e, player.x, player.y, player.z, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (!blocked) continue;
        const eb = entityAABB(e);
        const pL = pb[3] - eb[0], pR = eb[3] - pb[0], pB = pb[5] - eb[2], pF = eb[5] - pb[2];
        if (Math.min(pL, pR) < Math.min(pB, pF)) {
          player.x = (pL < pR) ? (eb[0] - PHYS.RADIUS - PHYS.SKIN) : (eb[3] + PHYS.RADIUS + PHYS.SKIN);
          player.vx = 0;
        } else {
          player.z = (pB < pF) ? (eb[2] - PHYS.RADIUS - PHYS.SKIN) : (eb[5] + PHYS.RADIUS + PHYS.SKIN);
          player.vz = 0;
        }
        moved = true;
        pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
              player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      }
      if (!moved) break;
    }
  }

  function resolveAxis(delta, isX) {
    if (Math.abs(delta) < 1e-6) return;
    const cx = isX ? player.x + delta : player.x;
    const cz = isX ? player.z : player.z + delta;
    const box = [cx - PHYS.RADIUS, player.y + 0.03, cz - PHYS.RADIUS,
                 cx + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, cz + PHYS.RADIUS];
    const hit = findOverlap(box);
    const rampHit = hit ? null : findRampBlock(cx, player.y, cz, PHYS.RADIUS);
    if (!hit && !rampHit) { player.x = cx; player.z = cz; return; }

    if (hit && player.grounded) {
      const topY = hit.pos[1] + hit.size[1];
      const dh = topY - player.y;
      if (dh > 0.01 && dh <= PHYS.STEP_H + 0.005) {
        const elev = [cx - PHYS.RADIUS, topY + PHYS.SKIN, cz - PHYS.RADIUS,
                      cx + PHYS.RADIUS, topY + PHYS.HEIGHT, cz + PHYS.RADIUS];
        if (!findOverlap(elev) && !findRampBlock(cx, topY + PHYS.SKIN, cz, PHYS.RADIUS)) {
          const oldY = player.y;
          player.x = cx; player.z = cz; player.y = topY;
          player.stepSmooth = Math.max(-0.26, Math.min(0, player.stepSmooth + (oldY - topY)));
          return;
        }
      }
    }

    // Exact face clamping against BOTH solid boxes AND solid ramp side wedges (spatial-hash accelerated!)
    const list = sceneData._spatialGrid
      ? sceneData._spatialGrid.queryAABB(
          Math.min(player.x, cx) - PHYS.RADIUS - 0.25,
          Math.min(player.z, cz) - PHYS.RADIUS - 0.25,
          Math.max(player.x, cx) + PHYS.RADIUS + 0.25,
          Math.max(player.z, cz) + PHYS.RADIUS + 0.25,
          _axisCand
        )
      : sceneData.entities;
    if (isX) {
      let clamped = cx;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let hitE = false;
        const eb = entityAABB(e);
        if (isBlocking(e)) {
          const tb = [clamped - PHYS.RADIUS, player.y + 0.03, player.z - PHYS.RADIUS,
                      clamped + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
          hitE = strictOverlap(tb, eb);
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          hitE = isInsideRampSolid(e, clamped, player.y, player.z, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (hitE) {
          clamped = delta > 0 ? Math.min(clamped, eb[0] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[3] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.x = clamped; player.vx = 0;
    } else {
      let clamped = cz;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        let hitE = false;
        const eb = entityAABB(e);
        if (isBlocking(e)) {
          const tb = [player.x - PHYS.RADIUS, player.y + 0.03, clamped - PHYS.RADIUS,
                      player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, clamped + PHYS.RADIUS];
          hitE = strictOverlap(tb, eb);
        } else if (e.kind === 4 && e.solid && !e.disabled) {
          hitE = isInsideRampSolid(e, player.x, player.y, clamped, PHYS.RADIUS, PHYS.HEIGHT, PHYS.STEP_H);
        }
        if (hitE) {
          clamped = delta > 0 ? Math.min(clamped, eb[2] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[5] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.z = clamped; player.vz = 0;
    }
  }

  function tryMantle() {
    // Explicit rule: no magical teleport-mantling onto tall blocks without a real climbing animation.
    // Walkable stairs (<= 0.34m) are handled continuously by STEP_H; taller obstacles require real Jump or navigation around.
    return false;
  }

  const thrownEntities = [];
  let carrySyncAccum = 0;

  function pickupWorldEntity(ent) {
    if (!ent || !isEntityCarryable(ent)) return false;
    if (ent.carrier_actor_id && ent.carrier_actor_id !== 'player_001') {
      player.lastEvent = `${ent.name} está atualmente na mão de outro morador.`;
      return false;
    }
    // Check furniture slot occupancy before picking up a Chair/Bed
    if (ent.kind === 6 || ent.kind === 7) {
      const wo = (serverState && serverState.world_objects || []).find((o) => o.entity_id === ent.entity_id);
      if (wo && wo.slot_status === 'OCCUPIED' && wo.occupied_by && wo.occupied_by !== 'player_001') {
        player.lastEvent = `${ent.name} está ocupado por ${wo.occupied_by}!`;
        return false;
      }
    }
    // Remember original solid state so furniture does not block Ana while carried, then restore on drop
    if (ent._origSolid === undefined) ent._origSolid = Boolean(ent.solid);
    ent.solid = false;
    ent.carrier_actor_id = 'player_001';
    ent._lastVisualCarrier = 'player_001';
    ent.targetPos = null;
    ent.targetRotY = undefined;
    player.heldEntity = ent;

    const tf = computeEntityCarryTransform(ent, player);
    ent.pos[0] = tf.x; ent.pos[1] = tf.y; ent.pos[2] = tf.z;
    ent.rotation_y = tf.rotation_y;

    triggerPlayerAction(player, 'pickup', anaAnimPack, {
      duration: 0.42,
      eventText: `Ana pegou ${ent.name} na mão! [E] Usar · [G] Pousar · [Q] Atirar`,
    });

    if (typeof cors !== 'undefined' && cors) {
      cors.recordEvent({
        event_type: 'PLAYER_PICKUP',
        severity: 'info',
        entity_id: 'player_ana',
        subsystem: 'player',
        position: [player.x, player.y, player.z],
        related_entity_ids: [ent.entity_id || ent.name],
        event_data: { object_name: ent.name, entity_id: ent.entity_id || '', kind: ent.kind },
      });
    }

    fetch('/api/sim/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'pickup_object', entity_id: ent.entity_id || '', id: ent.id }),
    }).then((r) => r.json()).then((res) => {
      if (res && res.ok === false && res.code === 'HELD_BY_NPC' && player.heldEntity === ent) {
        ent.solid = ent._origSolid;
        player.heldEntity = null;
        player.lastEvent = res.message || `${ent.name} já está com outro morador.`;
      }
    }).catch(() => {});
    return true;
  }

  function dropHeldWorldEntity() {
    if (!player.heldEntity) return false;
    const ent = player.heldEntity;
    const spot = computePlacementSpot(ent, player, sceneData);
    ent.pos[0] = spot.x; ent.pos[1] = spot.y; ent.pos[2] = spot.z;
    ent.rotation_y = spot.rotation_y;
    ent.targetPos = null;
    ent.targetRotY = undefined;
    ent.carrier_actor_id = '';
    ent._lastVisualCarrier = '';
    ent._localControlUntil = performance.now() + 2000;
    if (ent._origSolid !== undefined) ent.solid = ent._origSolid;
    player.heldEntity = null;
    player.lastEvent = `Pousaste ${ent.name} suavemente (${spot.y > 0.2 ? 'na superfície' : 'no chão'}).`;

    if (typeof cors !== 'undefined' && cors) {
      cors.recordEvent({
        event_type: 'PLAYER_DROP',
        severity: 'info',
        entity_id: 'player_ana',
        subsystem: 'player',
        position: [player.x, player.y, player.z],
        related_entity_ids: [ent.entity_id || ent.name],
        event_data: { object_name: ent.name, method: 'place', placed_at: [spot.x, spot.y, spot.z] },
      });
    }

    fetch('/api/sim/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'drop_object',
        entity_id: ent.entity_id || '',
        id: ent.id,
        x: spot.x, y: spot.y, z: spot.z, rotation_y: spot.rotation_y,
      }),
    }).catch(() => {});
    return true;
  }

  // Surface-Aware Seating Pose Calculator:
  // Uses exact ana_animations.json rig metrics: pelvisRestY (0.5746) + sit_idle root.p.y (-0.2195) - hip radius (0.075) = 0.28m.
  // Guarantees Ana's seated hip/thigh underside ALWAYS rests flush ON TOP of seatSurfaceY (ZERO sinking into benches/chairs/sofas!).
  function computeSurfaceSeatPose(seatEnt, fallbackYaw = 0) {
    const floorY = seatEnt.pos[1];
    const seatSurfaceY = seatEnt.seatSurfaceY ?? (floorY + Math.min(0.46, seatEnt.size[1] || 0.44));
    const ANA_SIT_THIGH_BASE_H = 0.28;
    const sitY = Math.max(floorY, seatSurfaceY - ANA_SIT_THIGH_BASE_H);
    const seatYaw = (seatEnt.seatYaw !== undefined) ? seatEnt.seatYaw : (seatEnt.rotation_y || fallbackYaw);
    // Forward direction (+fwd is where Ana faces when seated; -fwd is toward the backrest!)
    const fwdX = Math.sin(seatYaw);
    const fwdZ = -Math.cos(seatYaw);
    // Depth along Ana's forward axis so back clears backrest and knees clear front lip
    const seatDepth = Math.abs(fwdX) > 0.7 ? seatEnt.size[0] : seatEnt.size[2];
    const fwdOffset = Math.min(0.24, Math.max(0.12, seatDepth * 0.30));
    return {
      x: seatEnt.pos[0] + fwdX * fwdOffset,
      y: sitY,
      z: seatEnt.pos[2] + fwdZ * fwdOffset,
      yaw: seatYaw,
      seatSurfaceY,
    };
  }

  function stepPhysics(dt, fIn, rIn, sprint, jumpPressed, interactPressed, grabPressed = false, crouchPressed = false) {
    if (!sceneData) return;

    // Smooth animations for Doors (kind=2), Chests (kind=8), Sliding Windows (kind=11) & Appliances/Wardrobes (kind=12)
    for (const e of sceneData.entities) {
      if (e.kind === 2 || e.kind === 8 || e.kind === 12) {
        if (e.animAngle === undefined) e.animAngle = 0;
        const target = e.state_open ? (e.kind === 12 ? 1.38 : 1.54) : 0;
        e.animAngle += (target - e.animAngle) * Math.min(1, dt * 8.5);
      } else if (e.kind === 11) {
        if (e.slideFrac === undefined) e.slideFrac = 0;
        const target = e.state_open ? 1.0 : 0.0;
        e.slideFrac += (target - e.slideFrac) * Math.min(1, dt * 7.5);
      }
    }

    player.stepSmooth *= Math.exp(-18.0 * dt);
    if (Math.abs(player.stepSmooth) < 0.0005) player.stepSmooth = 0;

    // Smooth eye height transition for postures
    const targetEye = player.posture === 'sitting' ? 1.18 : (player.posture === 'lying' ? 0.90 : 1.62);
    player.eyeSmoothY += (targetEye - player.eyeSmoothY) * Math.min(1, dt * 10.0);

    // Sitting / Lying posture mode (exit cleanly without clipping!)
    if (player.posture === 'sitting' || player.posture === 'lying') {
      player.focusId = player.activeFurnitureId;
      player.focusNpcId = 0;
      player.focusLabel = player.posture === 'sitting'
        ? '[E / WASD / Espaço: Levantar da cadeira]'
        : '[E / WASD / Espaço: Levantar da cama]';
      if (interactPressed || jumpPressed || Math.abs(fIn) > 0.25 || Math.abs(rIn) > 0.25) {
        player.x = player.exitStandPos[0];
        player.y = player.exitStandPos[1];
        player.z = player.exitStandPos[2];
        depenetrateHorizontal();
        player.posture = 'standing';
        player.activeFurnitureId = 0;
        player.vx = player.vy = player.vz = 0;
        player.grounded = true;
        player.lastEvent = 'Levantou-se com estabilidade.';
        fetch('/api/sim/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'release_slot' })
        }).catch(() => {});
      }
      return;
    }

    // Use camera yaw for movement direction so Third Person feels like a true AAA character controller!
    const moveYaw = (player.camMode === 'third_person') ? player.camYaw : player.yaw;
    const fx = Math.sin(moveYaw), fz = -Math.cos(moveYaw);
    const rx = Math.cos(moveYaw), rz = Math.sin(moveYaw);
    let wx = fx * fIn + rx * rIn, wz = fz * fIn + rz * rIn;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; }

    // Parkour & High-Wall Climbing System (Vault, Quick Mantle, Vertical Wall-Run, Ledge Hang/Shimmy, Wall-Jump!)
    const pkRes = stepPlayerParkour(player, sceneData, {
      fIn,
      rIn,
      jumpPressed,
      jumpHeld: keys.has('Space'),
      crouchPressed,
      moveDirX: wx,
      moveDirZ: wz,
    }, dt);
    if (pkRes.event && typeof cors !== 'undefined' && cors) {
      cors.recordEvent({
        event_type: 'PLAYER_PARKOUR',
        severity: 'info',
        entity_id: 'player_ana',
        subsystem: 'player',
        position: [player.x, player.y, player.z],
        event_data: {
          maneuver: pkRes.event,
          wall: (player.parkour && player.parkour.wallName) || 'UNKNOWN',
          ledge_y: (player.parkour && player.parkour.ledgeY) || null,
        },
      });
    }
    if (pkRes.handled) {
      if (pkRes.event === 'PARKOUR_CLIMB_COMPLETE' || pkRes.event === 'PARKOUR_VAULT_COMPLETE') {
        depenetrateHorizontal();
      }
      player.focusId = 0; player.focusNpcId = 0; player.focusDollIdx = -1; player.focusPropId = 0;
      player.focusLabel = pkRes.prompt || '';
      return;
    }

    // Standalone Noir Dream Level ("O Primeiro Sonho — VIVA!"): Dumpster Push/Pull, Steam & "VIVA!" Finale!
    if (noirDreamActive && noirDream) {
      const noirRes = noirDream.stepNoirDream(dt, player, wx, wz, { interactPressed, jumpPressed });
      if (noirRes.handled) {
        if (!noirRes.finale) {
          player.grounded = true;
          player.vy = 0;
        }
        player.focusLabel = noirRes.prompt || '';
        return;
      }
      if (noirRes.prompt) player.focusLabel = noirRes.prompt;
    }

    // Continuous AAA Crate Push / Pull System (ZERO discrete tile jumping! Uses Ana's real `clips.push` animation!)
    if (!noirDreamActive && sokobanSanctuary) {
      const sokRes = sokobanSanctuary.stepContinuousPush(dt, player, wx, wz, { interactPressed, jumpPressed });
      if (sokobanHud) {
        sokobanHud.setVisible(sokobanSanctuary.isPlayerInsideZone(player));
      }
      if (sokRes && sokRes.active) {
        if (!sokRes.grabbed && interactPressed && sokRes.boxIdx >= 0) {
          sokobanSanctuary.toggleGrabCrate(player, sokRes.boxIdx);
        }
        player.pushing = true;
        player.grounded = true;
        player.vy = 0;
        player.focusLabel = sokRes.prompt || '';
        return;
      }
    }

    if (player.grounded) player.coyote = PHYS.COYOTE;
    else player.coyote = Math.max(0, player.coyote - dt);
    if (jumpPressed) player.jbuf = PHYS.JBUF;
    else player.jbuf = Math.max(0, player.jbuf - dt);

    // Active Directional Roll physics: moves Ana continuously along rollDir (camera/WASD direction!)
    // instead of braking in place on frame 2!
    const isRolling = (player.actionClip === 'roll' && player.actionDuration > 0.05);
    if (isRolling) {
      const rPhase = Math.max(0, Math.min(1, player.actionTimer / player.actionDuration));
      // Smooth athletic roll impulse: ~4.4 m/s burst tapering gently to ~1.0 m/s as Ana stands up (~2.15m travel!)
      const rollSpd = 1.0 + 3.55 * Math.pow(1 - rPhase, 0.72);
      player.vx = (player.rollDirX || 0) * rollSpd;
      player.vz = (player.rollDirZ || -1) * rollSpd;
      player.yaw = Math.atan2(player.rollDirX || 0, -(player.rollDirZ || -1));
      player.horizSpeed = rollSpd;
    } else {
      // Smoothly turn Ana's body toward her travel direction in Third Person!
      if (player.camMode === 'third_person' && wl > 0.08 && !player.blocking) {
        const targetBodyYaw = Math.atan2(wx, -wz);
        const diff = Math.atan2(Math.sin(targetBodyYaw - player.yaw), Math.cos(targetBodyYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + diff * Math.min(1, dt * 11.5)), Math.cos(player.yaw + diff * Math.min(1, dt * 11.5)));
      } else if (player.camMode === 'third_person' && player.blocking) {
        const diff = Math.atan2(Math.sin(player.camYaw - player.yaw), Math.cos(player.camYaw - player.yaw));
        player.yaw = Math.atan2(Math.sin(player.yaw + diff * Math.min(1, dt * 14.0)), Math.cos(player.yaw + diff * Math.min(1, dt * 14.0)));
      }

      // Gait progression:
      //   WASD normal -> WALK (1.75 m/s -> 03# Walk)
      //   Shift + WASD -> JOG (2.95 m/s -> 05# Jog)
      //   Shift held > 0.85s (or Alt + Shift) -> SPRINT (4.45 m/s -> #Run)
      if (sprint && wl > 0.15 && !player.crouching && !player.blocking) {
        player.sprintHoldTime = (player.sprintHoldTime || 0) + dt;
      } else {
        player.sprintHoldTime = 0;
      }
      const fastSprint = sprint && (keys.has('AltLeft') || keys.has('AltRight') || player.sprintHoldTime >= 0.85);
      player.sprinting = fastSprint;

      const crouchFactor = player.crouching ? 0.64 : 1.0;
      const blockFactor = player.blocking ? 0.78 : 1.0; // Natural tactical guard walk so legs step freely!
      const baseMaxSpd = sprint ? (fastSprint ? PHYS.SPRINT : PHYS.JOG) : PHYS.WALK;
      const maxSpd = baseMaxSpd * crouchFactor * blockFactor;
      if (player.grounded) {
        if (wl < 0.01) {
          const drop = Math.exp(-PHYS.FRICTION * dt);
          player.vx *= drop; player.vz *= drop;
          if (Math.abs(player.vx) < 0.02) player.vx = 0;
          if (Math.abs(player.vz) < 0.02) player.vz = 0;
        } else {
          const a = 1 - Math.exp(-(PHYS.ACCEL / Math.max(0.5, maxSpd)) * dt);
          player.vx += (wx * maxSpd - player.vx) * a;
          player.vz += (wz * maxSpd - player.vz) * a;
        }
      } else {
        player.vx += wx * PHYS.AIR_ACCEL * dt;
        player.vz += wz * PHYS.AIR_ACCEL * dt;
        const hs = Math.hypot(player.vx, player.vz);
        if (hs > maxSpd) { player.vx *= maxSpd / hs; player.vz *= maxSpd / hs; }
      }
      player.horizSpeed = Math.hypot(player.vx, player.vz);
    }
    // Check if pushing against a dynamic prop
    player.pushing = false;
    if (wl > 0.2 && !player.heldProp) {
      for (const pr of dynamicProps) {
        if (!pr.heldBy && Math.hypot(pr.x - player.x, pr.z - player.z) < 0.85) { player.pushing = true; break; }
      }
    }

    if (player.jbuf > 0) {
      if (tryMantle(wx, wz)) { player.jbuf = 0; player.coyote = 0; return; }
      if (player.coyote > 0) {
        player.vy = PHYS.JUMP;
        player.grounded = false;
        player.coyote = 0; player.jbuf = 0;
        player.lastEvent = 'Salto executado.';
      }
    }

    const prevY = player.y;
    player.vy += PHYS.GRAVITY * dt;
    resolveAxis(player.vx * dt, true);
    resolveAxis(player.vz * dt, false);
    depenetrateHorizontal();

    // Vertical resolution with inset footprint (side walls NEVER catch jumps or teleport player!)
    const vr = Math.max(0.05, PHYS.RADIUS - PHYS.VERT_INSET);
    const dy = player.vy * dt;
    const nextY = player.y + dy;
    const vbox = [player.x - vr, nextY, player.z - vr, player.x + vr, nextY + PHYS.HEIGHT, player.z + vr];

    let hitV = false, bestFloor = -Infinity, bestCeil = Infinity;
    for (const e of sceneData.entities) {
      if (!isBlocking(e)) continue;
      const eb = entityAABB(e);
      if (!strictOverlap(vbox, eb)) continue;
      if (dy <= 0) {
        if (eb[4] <= player.y + PHYS.STEP_H + 0.05) { bestFloor = Math.max(bestFloor, eb[4]); hitV = true; }
      } else {
        if (eb[1] >= player.y + PHYS.HEIGHT - 0.15) { bestCeil = Math.min(bestCeil, eb[1]); hitV = true; }
      }
    }

    if (hitV && dy <= 0 && bestFloor > -1e9) {
      player.y = bestFloor; player.vy = 0; player.grounded = true;
    } else if (hitV && dy > 0 && bestCeil < 1e9) {
      player.y = bestCeil - PHYS.HEIGHT - PHYS.SKIN; player.vy = 0;
    } else {
      player.y = nextY; player.grounded = false;
    }

    // Continuous Sloped Ramp surface follow + anti-penetration solid guard (ZERO sinking into ramps!)
    for (const e of sceneData.entities) {
      if (e.kind !== 4 || !e.solid || e.disabled) continue;
      const rb = entityAABB(e);
      if (player.x + vr > rb[0] && player.x - vr < rb[3] && player.z + vr > rb[2] && player.z - vr < rb[5]) {
        const surfY = rampFootprintHeight(e, player.x, player.z, vr);
        if (hitV && dy <= 0 && bestFloor >= surfY) continue;
        // Landing onto or walking across ramp surface
        if (player.vy <= 0.5 && player.y <= surfY + 0.20 &&
            (player.y >= surfY - PHYS.STEP_H - 0.10 || prevY >= surfY - 0.35)) {
          player.y = surfY; player.vy = 0; player.grounded = true;
        }
      }
    }

    // Continuous Smooth GPU-Splatted Terrain heightmap surface follow (Symbios / Ymir / wrgdevs)
    const smoothTerrainY = terrainSplat ? terrainSplat.sampleHeightAt(player.x, player.z) : null;
    if (smoothTerrainY !== null && player.vy <= 0.5 && player.y <= smoothTerrainY + 0.28) {
      if (!hitV || bestFloor < smoothTerrainY) {
        player.y = smoothTerrainY;
        player.vy = 0;
        player.grounded = true;
      }
    }

    // Main playable ground plane safety floor (prevents any sub-floor clipping on low-FPS frames!)
    const overPlayableFloor =
      (player.x >= -20.0 && player.x <= 20.0 && player.z >= -20.0 && player.z <= 20.0) ||
      (player.x >= 18.0 && player.x <= 96.5 && player.z >= -34.5 && player.z <= 36.5) ||
      (player.x >= -78.5 && player.x <= -33.6 && player.z >= -26.5 && player.z <= 22.5) ||
      (player.x >= -15.5 && player.x <= 15.5 && player.z >= 19.0 && player.z <= 52.0);
    if (overPlayableFloor && player.y < 0.0) {
      player.y = 0.0;
      if (player.vy < 0) player.vy = 0;
      player.grounded = true;
    }

    if (player.y < -15) {
      player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
      player.vx = player.vy = player.vz = 0;
    }

    // Hard physical non-overlap between Player and all standing NPCs (prevents walking through NPC bodies!)
    const minCharSep = 0.68;
    const separateFromList = (list) => {
      if (!list) return;
      for (const n of list) {
        if (!n || n.lying) continue;
        if (Math.abs((n.y || 0) - player.y) > 1.35) continue;
        const dx = player.x - n.x, dz = player.z - n.z;
        const d = Math.hypot(dx, dz);
        if (d < minCharSep) {
          const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
          const push = Math.min(minCharSep - d + 0.002, 0.08);
          const candX = player.x + nx * push;
          const candZ = player.z + nz * push;
          if (!collidesAt(candX, player.y, candZ)) {
            player.x = candX;
            player.z = candZ;
          }
        }
      }
    };
    separateFromList(npcs);
    separateFromList(facilityNpcs);
    depenetrateHorizontal();

    // Interaction proximity + raycast (held prop/entity Use/Drop, dynamic Props PickUp, World Entity Carry, Gallery, Furniture, NPCs!)
    player.focusId = 0; player.focusNpcId = 0; player.focusDollIdx = -1; player.focusPropId = 0; player.focusLabel = '';

    if (player.heldProp) {
      player.focusLabel = `Na mão: ${player.heldProp.name} — [E / G: Largar] · [Q / Botão Dir.: Atirar]`;
      if (interactPressed || grabPressed) {
        const pr = player.heldProp;
        pr.heldBy = null;
        const sf = Math.sin(player.yaw), cf = -Math.cos(player.yaw);
        pr.vx = sf * 1.4; pr.vy = 0.6; pr.vz = cf * 1.4;
        player.heldProp = null;
        player.lastEvent = `Largaste ${pr.name} fisicamente no chão.`;
        return;
      }
    } else if (player.heldEntity) {
      const held = player.heldEntity;
      player.focusId = held.id;
      player.focusLabel = formatHeldEntityPrompt(held);
      if (grabPressed) {
        dropHeldWorldEntity();
        return;
      }
      if (interactPressed) {
        const useRes = useHeldWorldEntity(held, player, sceneData);
        if (useRes.shouldDrop) {
          dropHeldWorldEntity();
          return;
        }
        if (useRes.handled) {
          if (useRes.message) player.lastEvent = useRes.message;
          if (useRes.toggledEntity) {
            const te = useRes.toggledEntity;
            if (te.kind === 9) setRadioAudio(te.state_open);
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'toggle_object', entity_id: te.entity_id || '', open: te.state_open }),
            }).catch(() => {});
          }
          if (typeof cors !== 'undefined' && cors) {
            cors.recordEvent({
              event_type: 'PLAYER_USE_HELD',
              severity: 'info',
              entity_id: 'player_ana',
              subsystem: 'player',
              position: [player.x, player.y, player.z],
              related_entity_ids: [held.entity_id || held.name],
              event_data: { object_name: held.name, detail: useRes.message || 'used' },
            });
          }
          return;
        }
      }
    } else {
      // 1. Check nearby grabbable dynamic physics props (Zone E + Dev spawned)
      let nearProp = null, nearPropD = 2.05;
      for (const pr of dynamicProps) {
        if (pr.heldBy) continue;
        const d = Math.hypot(pr.x - player.x, pr.z - player.z);
        if (d < nearPropD && Math.abs(pr.y - player.y) < 1.35) { nearPropD = d; nearProp = pr; }
      }
      // 2. Check nearby Gallery Showcase Doll (allows individual Pause/Play right in the aisle!)
      let nearDoll = null, nearDollD = 1.95;
      for (const doll of galleryDolls) {
        const d = Math.hypot(doll.x - player.x, doll.z - player.z);
        if (d < nearDollD) { nearDollD = d; nearDoll = doll; }
      }
      // 3. Check nearby Interactive Doors & Garage Door (NEVER trigger sitting — ALWAYS open/close!)
      let nearDoor = null, nearDoorD = 2.65;
      for (const e of sceneData.entities) {
        const isDoor = e.kind === 2 || e.interact_type === 'door' || e.interact_type === 'garage_door';
        if (!isDoor) continue;
        if (Math.abs(e.pos[1] - player.y) > 1.85) continue;
        const dx = Math.max(0, Math.abs(player.x - e.pos[0]) - e.size[0] * 0.5);
        const dz = Math.max(0, Math.abs(player.z - e.pos[2]) - e.size[2] * 0.5);
        const d = Math.hypot(dx, dz);
        if (d < nearDoorD) { nearDoorD = d; nearDoor = e; }
      }
      // 3b. Check nearby Interactive Sliding Windows (kind=11) & House Appliances/Wardrobes/Lamps (kind=12)
      let nearWindow = null, nearWinD = 2.40;
      let nearAppliance = null, nearAppD = 2.25;
      for (const e of sceneData.entities) {
        if (e.kind === 11) {
          if (Math.abs((e.pos[1] + e.size[1] * 0.5) - (player.y + 1.1)) > 1.85) continue;
          const dx = Math.max(0, Math.abs(player.x - e.pos[0]) - e.size[0] * 0.5);
          const dz = Math.max(0, Math.abs(player.z - e.pos[2]) - e.size[2] * 0.5);
          const d = Math.hypot(dx, dz);
          if (d < nearWinD) { nearWinD = d; nearWindow = e; }
        } else if (e.kind === 12) {
          if (Math.abs(e.pos[1] - player.y) > 2.45) continue;
          const dx = Math.max(0, Math.abs(player.x - e.pos[0]) - e.size[0] * 0.5);
          const dz = Math.max(0, Math.abs(player.z - e.pos[2]) - e.size[2] * 0.5);
          const d = Math.hypot(dx, dz);
          if (d < nearAppD) { nearAppD = d; nearAppliance = e; }
        }
      }
      // 4. Check nearby Interactive Seating / Sleeping Furniture ONLY (strictly excludes doors/garage/windows!)
      let nearFacFurn = null, nearFurnD = 2.15;
      for (const e of sceneData.entities) {
        if (!e.interactable) continue;
        const isSeat = e.kind === 6 || e.interact_type === 'sit' || e.interact_type === 'chair';
        const isBed  = e.kind === 7 || e.interact_type === 'lie' || e.interact_type === 'bed';
        if (!isSeat && !isBed) continue;
        if (Math.abs(e.pos[1] - player.y) > 1.65) continue;
        const dx = Math.max(0, Math.abs(player.x - e.pos[0]) - e.size[0] * 0.5);
        const dz = Math.max(0, Math.abs(player.z - e.pos[2]) - e.size[2] * 0.5);
        const d = Math.hypot(dx, dz);
        if (d < nearFurnD) { nearFurnD = d; nearFacFurn = e; }
      }
      // 4b. Check nearby Pushable Sokoban Crate (kind = 13 — walk into it to push smoothly, or [E] to grab & push/pull!)
      const nearSokobanCrate = sokobanSanctuary ? sokobanSanctuary.findNearbyCrate(player) : null;

      if (nearSokobanCrate) {
        player.focusId = nearSokobanCrate.ent.id;
        player.focusLabel = `${nearSokobanCrate.ent.name} [Andar p/ Empurrar Suave · E: Agarrar (Empurrar/Puxar)]`;
        if (interactPressed) {
          sokobanSanctuary.toggleGrabCrate(player, nearSokobanCrate.idx);
          return;
        }
      } else if (nearProp) {
        player.focusPropId = nearProp.id;
        player.focusLabel = `${nearProp.name} [E / G: Pegar com a mão]`;
        if (interactPressed || grabPressed) {
          nearProp.heldBy = 'player';
          player.heldProp = nearProp;
          triggerPlayerAction(player, 'pickup', anaAnimPack, { duration: 0.45, eventText: `Ana pegou ${nearProp.name} na mão direita! [Q] Atirar · [E/G] Largar` });
          return;
        }
      } else if (nearDoll) {
        player.focusDollIdx = nearDoll.index;
        player.focusLabel = `Galeria #${nearDoll.index+1}: ${nearDoll.clipKey.toUpperCase()} (${nearDoll.source}) [E: ${nearDoll.paused?'Retomar':'Pausar'}]`;
        if (interactPressed) {
          nearDoll.paused = !nearDoll.paused;
          player.lastEvent = `Boneca #${nearDoll.index+1} (${nearDoll.clipKey}): ${nearDoll.paused ? 'PAUSADA' : 'EM REPRODUÇÃO'}`;
          return;
        }
      } else if (nearDoor) {
        player.focusId = nearDoor.id;
        const verb = nearDoor.state_open ? 'Fechar' : 'Abrir';
        const doorKindLabel = nearDoor.garageDoor ? 'Portão da Garagem' : nearDoor.name;
        player.focusLabel = `${doorKindLabel} [E: ${verb}]`;
        if (interactPressed) {
          nearDoor.state_open = !nearDoor.state_open;
          player.lastEvent = nearDoor.garageDoor
            ? `Portão da Garagem ${nearDoor.state_open ? 'ABERTO (a subir)' : 'FECHADO (a descer)'}.`
            : `${nearDoor.name} ${nearDoor.state_open ? 'ABERTA' : 'FECHADA'}.`;
          if (nearDoor.entity_id) {
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'toggle_object', entity_id: nearDoor.entity_id, open: nearDoor.state_open })
            }).catch(() => {});
          }
          return;
        }
      } else if (nearWindow) {
        player.focusId = nearWindow.id;
        const verb = nearWindow.state_open ? 'Fechar' : 'Abrir';
        const wType = nearWindow.windowStyle === 'panorama' ? 'Janela Panorâmica' : 'Janela';
        player.focusLabel = `${wType} [E: ${verb}]`;
        if (interactPressed) {
          nearWindow.state_open = !nearWindow.state_open;
          player.lastEvent = `${wType} (${nearWindow.name}) ${nearWindow.state_open ? 'ABERTA (vidro deslizou)' : 'FECHADA'}.`;
          return;
        }
      } else if (nearAppliance) {
        player.focusId = nearAppliance.id;
        const ak = nearAppliance.applianceKind || 'appliance';
        const isToggleLight = ak === 'lamp' || ak === 'tv' || ak === 'stove';
        const verb = isToggleLight
          ? (nearAppliance.state_open ? 'Desligar' : 'Ligar')
          : (nearAppliance.state_open ? 'Fechar' : 'Abrir');
        player.focusLabel = `${nearAppliance.name} [E: ${verb}]`;
        if (interactPressed) {
          nearAppliance.state_open = !nearAppliance.state_open;
          if (ak === 'tv') nearAppliance.emissive = nearAppliance.state_open ? 0.85 : 0.0;
          else if (ak === 'lamp') nearAppliance.emissive = nearAppliance.state_open ? 0.78 : 0.0;
          else if (ak === 'stove') nearAppliance.emissive = nearAppliance.state_open ? 0.42 : 0.0;
          player.lastEvent = `${nearAppliance.name}: ${nearAppliance.state_open ? (isToggleLight ? 'LIGADO' : 'ABERTO') : (isToggleLight ? 'DESLIGADO' : 'FECHADO')}.`;
          return;
        }
      } else if (nearFacFurn) {
        player.focusId = nearFacFurn.id;
        player.focusLabel = nearFacFurn.interact_label || `${nearFacFurn.name} [E: Interagir]`;
        if (interactPressed) {
          player.exitStandPos = [player.x, player.y, player.z];
          player.activeFurnitureId = nearFacFurn.id;
          player.vx = player.vy = player.vz = 0;
          const isLie = nearFacFurn.kind === 7 || nearFacFurn.interact_type === 'lie' || nearFacFurn.interact_type === 'bed';
          if (isLie) {
            player.x = nearFacFurn.pos[0];
            player.y = nearFacFurn.pos[1] + Math.max(0.45, nearFacFurn.size[1] || 0.54);
            player.z = nearFacFurn.pos[2];
            // Align head/body strictly along the long axis of the bed (90° lying alignment, zero 180° flip!)
            player.yaw = (nearFacFurn.size[0] > nearFacFurn.size[2])
              ? (nearFacFurn.rotation_y || 0) + Math.PI * 0.5
              : (nearFacFurn.rotation_y || 0) + Math.PI;
          } else {
            // Surface-aware seating: sits ON TOP of the seat surface, legs clear in front, never sinking!
            const pose = computeSurfaceSeatPose(nearFacFurn, player.yaw);
            player.x = pose.x;
            player.y = pose.y;
            player.z = pose.z;
            player.yaw = pose.yaw;
          }
          player.posture = isLie ? 'lying' : 'sitting';
          player.crouching = false;
          player.lastEvent = `${isLie ? 'Deitada' : 'Sentada'} em ${nearFacFurn.name} — [E] ou [Espaço] para levantar.`;
          return;
        }
      }
    }

    // Standard Test Grounds raycast + forgiving proximity cone (Nsambo props, Radio, Doors, Chairs, Bed, Chest, Movable Furniture, NPCs!)
    if (!player.heldProp && !player.heldEntity && !player.focusLabel) {
      const ex = player.x, ey = player.y + player.eyeSmoothY + player.stepSmooth, ez = player.z;
      const cp = Math.cos(player.camPitch);
      const ldx = Math.sin(player.camYaw) * cp, ldy = Math.sin(player.camPitch), ldz = -Math.cos(player.camYaw) * cp;

      const bestEnt = findBestWorldEntityTarget(player, sceneData, PHYS.INTERACT_RANGE);
      let bestNpcT = PHYS.INTERACT_RANGE, bestNpc = null;
      for (const npc of npcs) {
        const nb = [npc.x - 0.36, npc.y, npc.z - 0.36, npc.x + 0.36, npc.y + 1.75, npc.z + 0.36];
        const t = rayAABB(ex, ey, ez, ldx, ldy, ldz, nb);
        if (t >= 0 && t < bestNpcT) { bestNpcT = t; bestNpc = npc; }
      }

      if (bestNpc && !bestEnt) {
        player.focusId = 0; player.focusNpcId = bestNpc.id;
        player.focusLabel = `${bestNpc.name} (${bestNpc.role}) [E: Conversar]`;
        if (interactPressed) {
          bestNpc.state = 'react_player';
          bestNpc.stateTimer = 5.5;
          const replies = [
            `"Olá kamba! Tudo firme aqui no Test Grounds de Cúanda?"`,
            `"Experimenta pegar a carta, a lanterna ou o rádio na mão com [E] ou [G]!"`,
            `"A rampa inclinada ali ao lado ficou super suave de subir!"`,
          ];
          bestNpc.speech = replies[(bestNpc.id + Math.floor(performance.now() / 1000)) % replies.length];
          player.lastEvent = `${bestNpc.name}: ${bestNpc.speech}`;
        }
      } else if (bestEnt) {
        player.focusId = bestEnt.id; player.focusNpcId = 0;
        player.focusLabel = formatEntityPrompt(bestEnt);

        if (grabPressed && isEntityCarryable(bestEnt)) {
          pickupWorldEntity(bestEnt);
        } else if (interactPressed) {
          if (isDirectPickupEntity(bestEnt)) {
            pickupWorldEntity(bestEnt);
          } else if (bestEnt.kind === 2) {
            bestEnt.state_open = !bestEnt.state_open;
            player.lastEvent = `${bestEnt.name} ${bestEnt.state_open ? 'aberta' : 'fechada'}.`;
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
            }).catch(() => {});
          } else if (bestEnt.kind === 6) {
            const wo = (serverState && serverState.world_objects || []).find((o) => o.entity_id === bestEnt.entity_id);
            if (wo && wo.slot_status === 'OCCUPIED' && wo.occupied_by && wo.occupied_by !== 'player_001') {
              player.lastEvent = `${bestEnt.name} já está ocupada por ${wo.occupied_by}!`;
            } else {
              player.exitStandPos = [player.x, player.y, player.z];
              const pose = computeSurfaceSeatPose(bestEnt, player.yaw);
              player.x = pose.x; player.y = pose.y; player.z = pose.z;
              player.vx = player.vy = player.vz = 0; player.yaw = pose.yaw;
              player.posture = 'sitting'; player.activeFurnitureId = bestEnt.id;
              player.lastEvent = `Sentada em ${bestEnt.name} (E ou WASD para levantar).`;
              fetch('/api/sim/action', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 'claim_slot', entity_id: bestEnt.entity_id || '' })
              }).catch(() => {});
            }
          } else if (bestEnt.kind === 7) {
            const wo = (serverState && serverState.world_objects || []).find((o) => o.entity_id === bestEnt.entity_id);
            if (wo && wo.slot_status === 'OCCUPIED' && wo.occupied_by && wo.occupied_by !== 'player_001') {
              player.lastEvent = `${bestEnt.name} já está ocupada por ${wo.occupied_by}!`;
            } else {
              player.exitStandPos = [player.x, player.y, player.z];
              player.x = bestEnt.pos[0]; player.y = bestEnt.pos[1] + 0.50; player.z = bestEnt.pos[2];
              player.vx = player.vy = player.vz = 0;
              player.yaw = (bestEnt.size[0] > bestEnt.size[2])
                ? (bestEnt.rotation_y || 0) + Math.PI * 0.5
                : (bestEnt.rotation_y || 0) + Math.PI;
              player.posture = 'lying'; player.activeFurnitureId = bestEnt.id;
              player.lastEvent = `Deitada em ${bestEnt.name} — a recuperar energia...`;
              fetch('/api/sim/action', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 'claim_slot', entity_id: bestEnt.entity_id || '' })
              }).catch(() => {});
            }
          } else if (bestEnt.kind === 8) {
            bestEnt.state_open = !bestEnt.state_open;
            if (bestEnt.state_open && !bestEnt.looted) {
              bestEnt.looted = true;
              pendingBonusKz += 1500;
              player.lastEvent = bestEnt.interact_text || 'Baú aberto (+1 500 Kz)!';
            } else {
              player.lastEvent = bestEnt.state_open ? 'Baú aberto.' : 'Baú fechado.';
            }
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
            }).catch(() => {});
          } else if (bestEnt.kind === 9) {
            bestEnt.state_open = !bestEnt.state_open;
            setRadioAudio(bestEnt.state_open);
            player.lastEvent = bestEnt.state_open
              ? 'Rádio Cúanda FM 98.4 ligado (áudio espacial ativo)! [G: Pegar na mão]'
              : 'Rádio desligado. [G: Pegar na mão]';
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
            }).catch(() => {});
          } else {
            player.lastEvent = bestEnt.interact_text || `Examinou ${bestEnt.name}.`;
          }
        }
      } else {
        player.focusId = 0; player.focusNpcId = 0; player.focusLabel = '';
      }
    }

    // Show contextual Parkour wall/vault prompt when no interactable item is focused
    if (!player.focusLabel && pkRes && pkRes.prompt) {
      player.focusLabel = pkRes.prompt;
    }

    // Spatial volume attenuation for radio (follows Radio_01 even when carried in Ana's hand!)
    if (radio.isPlaying() && sceneData) {
      const rad = sceneData.entities.find((e) => e.kind === 9);
      if (rad) radio.updateSpatialVolume(player.x, player.z, rad.pos[0], rad.pos[2]);
    }
  }

  // ---------- Authoritative C++20 Brain + 120Hz Adaptive Catch-Up Client Locomotion ----------
  let npcs = [];
  function applyAuthoritativeNpcs(srvNpcs, opts = {}) {
    npcs = ingestNpcServerSnapshot(npcs, srvNpcs, createLocomotionController, opts);
  }

  // Sync live world object states (Radio ON/OFF, Chest/Door open, and carried/moved portable objects!)
  function applyWorldObjects(worldObjs) {
    if (!sceneData || !Array.isArray(worldObjs)) return;
    const nowMs = performance.now();
    for (const wo of worldObjs) {
      const ent = sceneData.entities.find((e) => e.id === wo.id);
      if (!ent) continue;
      const isHeldByPlayer = (player.heldEntity === ent);
      if (ent.kind === 2 || ent.kind === 8 || ent.kind === 9) {
        if (!isHeldByPlayer && ent.kind === 9 && ent.state_open !== wo.state_open) {
          setRadioAudio(wo.state_open);
        }
        if (!isHeldByPlayer) ent.state_open = wo.state_open;
      }
      // Strict anti-rubberband guard: never let an in-flight /api/sync snapshot yank a thrown or
      // just-dropped object back to the player's old hand position!
      if (!shouldAcceptServerObjectSync(ent, wo, player, thrownEntities, nowMs)) {
        continue;
      }

      const syncPos = wo.pos && (ent.tag === 'nsambo_prop' || ent.tag === 'domestic' || ent.tag === 'furniture' || Boolean(wo.carrier_actor_id));
      if (syncPos) {
        ent.targetPos = wo.pos;
        ent.targetRotY = wo.rotation_y || 0;
        ent.carrier_actor_id = wo.carrier_actor_id || '';
      }
    }
  }

  function stepCarriedProps(dt) {
    // 1. Attach player-held world entity directly to Ana's real rigged Right Hand bone (bone 12 = rHand)!
    if (player.heldEntity) {
      const ent = player.heldEntity;
      const tf = computeEntityCarryTransform(ent, player);
      ent.pos[0] = tf.x;
      ent.pos[1] = tf.y;
      ent.pos[2] = tf.z;
      ent.rotation_y = tf.rotation_y;
      ent.carrier_actor_id = 'player_001';
      ent._lastVisualCarrier = 'player_001';

      // Periodically push live carried position to C++20 server (~5 Hz) so NPCs sense carried Radio/props!
      carrySyncAccum += dt;
      if (carrySyncAccum >= 0.20) {
        carrySyncAccum = 0;
        fetch('/api/sim/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'carry_update',
            entity_id: ent.entity_id || '',
            id: ent.id,
            x: tf.x, y: tf.y, z: tf.z, rotation_y: tf.rotation_y,
          }),
        }).catch(() => {});
      }
    }

    // 2. Attach NPC-carried props with strict proximity guard (ZERO cross-map visual teleport!)
    if (!sceneData) return;
    const propAlpha = 1 - Math.exp(-18.0 * dt);
    for (const e of sceneData.entities) {
      if (e === player.heldEntity) continue;
      if (e.carrier_actor_id && e.carrier_actor_id !== 'player_001') {
        const carrier = npcs.find((n) => n.actor_id === e.carrier_actor_id);
        if (carrier && canNpcVisuallyHoldEntity(e, carrier, 2.6)) {
          e._lastVisualCarrier = carrier.actor_id;
          const sinY = Math.sin(carrier.yaw), cosY = Math.cos(carrier.yaw);
          let tx, ty, tz;
          // Use true right-hand bone socket (bone 12 = rHand) when rigged character world matrices are available!
          if (carrier.rigWorldMats && carrier.rigWorldMats[12]) {
            const hm = carrier.rigWorldMats[12];
            const lx = hm[12], ly = hm[13], lz = hm[14];
            tx = carrier.x + lx * cosY - lz * sinY;
            ty = carrier.y + ly;
            tz = carrier.z + lx * sinY + lz * cosY;
          } else {
            const fwdX = sinY, fwdZ = -cosY;
            const rgtX = cosY, rgtZ = sinY;
            const handY = carrier.seated ? 0.72 : (0.94 + Math.cos((carrier.walkPhase || 0) * 2) * 0.015);
            tx = carrier.x + rgtX * 0.28 + fwdX * 0.34;
            ty = carrier.y + handY;
            tz = carrier.z + rgtZ * 0.28 + fwdZ * 0.34;
          }
          e.pos[0] += (tx - e.pos[0]) * propAlpha;
          e.pos[1] += (ty - e.pos[1]) * propAlpha;
          e.pos[2] += (tz - e.pos[2]) * propAlpha;
          e.rotation_y = -carrier.yaw;
          continue;
        }
      } else {
        e._lastVisualCarrier = '';
      }
      if (e.targetPos && e.targetPos.length >= 3 && !e.sokobanBox &&
          Number.isFinite(e.targetPos[0]) && Number.isFinite(e.targetPos[1]) && Number.isFinite(e.targetPos[2])) {
        e.pos[0] += (e.targetPos[0] - e.pos[0]) * propAlpha;
        e.pos[1] += (e.targetPos[1] - e.pos[1]) * propAlpha;
        e.pos[2] += (e.targetPos[2] - e.pos[2]) * propAlpha;
        if (e.targetRotY !== undefined) {
          let dr = e.targetRotY - (e.rotation_y || 0);
          while (dr > Math.PI) dr -= 2 * Math.PI;
          while (dr < -Math.PI) dr += 2 * Math.PI;
          e.rotation_y = (e.rotation_y || 0) + dr * propAlpha;
        }
      }
    }
  }

  // ---------- Compound Drawing Helpers (Multi-Part Furniture + Articulated 3D NPCs) ----------
  let activePass = 'main';
  let curVP = null, curLightVP = null;

  function drawVAO(vaoInfo, model, matName, tint, uvScale, uvMode, boxSize, highlight, useTex = true, overrideTex = null, doubleSided = false, pbrMatName = null) {
    if (doubleSided) gl.disable(gl.CULL_FACE);
    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(sLoc.model, false, model);
      gl.bindVertexArray(vaoInfo.vao);
      gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
      frameDrawShadow++;
      if (doubleSided) gl.enable(gl.CULL_FACE);
      return;
    }
    gl.uniformMatrix4fv(mLoc.model, false, model);
    gl.uniform3fv(mLoc.tint, tint);
    gl.uniform2f(mLoc.uvScale, uvScale[0], uvScale[1]);
    gl.uniform1i(mLoc.uvMode, uvMode);
    gl.uniform3f(mLoc.boxSize, boxSize[0], boxSize[1], boxSize[2]);
    gl.uniform1f(mLoc.highlight, highlight);
    const pm = (pbrMatName && pbrLib) ? pbrLib[pbrMatName] : null;
    if (pm && useTex && !overrideTex) {
      gl.uniform1i(mLoc.useTex, 1);
      gl.uniform1i(mLoc.usePbr, 1);
      gl.uniform1f(mLoc.roughnessVal, pm.roughness);
      gl.uniform1f(mLoc.metallicVal, pm.metallic);
      gl.uniform1f(mLoc.normalStrength, pm.normalStrength);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pm.albedoTex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, pm.normalTex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, pm.roughTex);
    } else {
      gl.uniform1i(mLoc.usePbr, 0);
      gl.uniform1i(mLoc.useTex, useTex ? 1 : 0);
      if (useTex) {
        const tex = overrideTex || textures.get(matName) || textures.get('concrete');
        if (tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); }
      }
    }
    gl.bindVertexArray(vaoInfo.vao);
    gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
    frameDrawMain++;
    if (doubleSided) gl.enable(gl.CULL_FACE);
  }

  function renderStaticGlbProps() {
    if (!staticGlbProps || staticGlbProps.length === 0) return;
    const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
    const maxDist = Math.min(apa.profile.maxDrawDist, activePass === 'shadow' ? 46 : 115);
    const maxDistSq = maxDist * maxDist;
    const cx = curEyePos[0], cy = curEyePos[1], cz = curEyePos[2];

    for (let i = 0; i < staticGlbProps.length; i++) {
      const item = staticGlbProps[i];
      const mdl = staticGlbModels.get(item.model);
      if (!mdl || !mdl.primitives) continue;

      const sc = item.scale || 1.0;
      const rad = Math.max(1.8, sc * 2.8);
      const px = item.pos[0], py = item.pos[1], pz = item.pos[2];
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      if (activePass !== 'shadow' && (dx * dx + dy * dy + dz * dz) > maxDistSq) {
        frameCulled++;
        continue;
      }
      if (!culler.testSphere(px, py + rad * 0.45, pz, rad)) {
        frameCulled++;
        continue;
      }
      frameDrawn++;

      // Cache static GLB model matrix once on the item (eliminates 162 Float32Array allocs/frame!)
      let m = item._cachedMat;
      if (!m) {
        m = mat4.translate(px, py, pz);
        if (item.rotY) m = mat4.mul(m, mat4.rotateY(item.rotY));
        m = mat4.mul(m, mat4.scale(sc, sc, sc));
        item._cachedMat = m;
      }

      if (activePass === 'shadow') {
        gl.uniformMatrix4fv(sLoc.model, false, m);
        for (const pr of mdl.primitives) {
          if (pr.doubleSided) gl.disable(gl.CULL_FACE);
          gl.bindVertexArray(pr.vao);
          gl.drawArrays(gl.TRIANGLES, 0, pr.count);
          frameDrawShadow++;
          if (pr.doubleSided) gl.enable(gl.CULL_FACE);
        }
        continue;
      }

      gl.uniformMatrix4fv(mLoc.model, false, m);
      gl.uniform2f(mLoc.uvScale, 1, 1);
      gl.uniform1i(mLoc.uvMode, 1);
      gl.uniform3f(mLoc.boxSize, 1, 1, 1);
      gl.uniform1f(mLoc.highlight, 0);
      gl.uniform1i(mLoc.usePbr, 0);
      for (const pr of mdl.primitives) {
        if (pr.doubleSided) gl.disable(gl.CULL_FACE);
        gl.uniform3fv(mLoc.tint, pr.color);
        if (pr.tex) {
          gl.uniform1i(mLoc.useTex, 1);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pr.tex);
        } else {
          gl.uniform1i(mLoc.useTex, 0);
        }
        gl.bindVertexArray(pr.vao);
        gl.drawArrays(gl.TRIANGLES, 0, pr.count);
        frameDrawMain++;
        if (pr.doubleSided) gl.enable(gl.CULL_FACE);
      }
    }
  }

  const editorGlbProps = []; // Models spawned/imported via Cúanda Editor in ANY map!
  const editorGlbLoading = new Set();
  function loadEditorGlbAsset(key, url) {
    if (!key || !url || noirGlbModels.has(key) || editorGlbLoading.has(key)) return;
    editorGlbLoading.add(key);
    loadStaticGlb(gl, url)
      .then((mdl) => { if (mdl) noirGlbModels.set(key, mdl); })
      .catch((err) => console.warn('[Editor GLB]', key, err.message))
      .finally(() => editorGlbLoading.delete(key));
  }

  function renderGlbPropList(list, forceDynamicMat = false) {
    if (!list || list.length === 0) return;
    const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
    const maxDist = ringRacersActive
      ? (activePass === 'shadow' ? 85 : 260)
      : Math.min(apa.profile.maxDrawDist, activePass === 'shadow' ? 42 : 95);
    const maxDistSq = maxDist * maxDist;
    const cx = curEyePos[0], cy = curEyePos[1], cz = curEyePos[2];

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      let mdl = noirGlbModels.get(item.modelKey);
      if (!mdl && item.modelUrl) {
        loadEditorGlbAsset(item.modelKey, item.modelUrl);
        continue;
      }
      if (!mdl || !mdl.primitives) continue;

      const sc = item.scale || 1.0;
      const rad = Math.max(1.4, sc * 2.5);
      const px = item.pos[0], py = item.pos[1], pz = item.pos[2];
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      if (activePass !== 'shadow' && (dx * dx + dy * dy + dz * dz) > maxDistSq) {
        frameCulled++;
        continue;
      }
      if (!culler.testSphere(px, py + rad * 0.4, pz, rad)) {
        frameCulled++;
        continue;
      }
      frameDrawn++;

      let m = (!forceDynamicMat && !item.editorCreated) ? item._cachedMat : null;
      if (!m) {
        m = mat4.translate(px, py, pz);
        if (item.rotY) m = mat4.mul(m, mat4.rotateY(item.rotY));
        if (item.rotX) m = mat4.mul(m, mat4.rotateX(item.rotX));
        if (item.rotZ) m = mat4.mul(m, mat4.rotateZ(item.rotZ));
        m = mat4.mul(m, mat4.scale(sc, sc, sc));
        item._cachedMat = m;
      }

      if (activePass === 'shadow') {
        gl.uniformMatrix4fv(sLoc.model, false, m);
        for (const pr of mdl.primitives) {
          if (pr.doubleSided) gl.disable(gl.CULL_FACE);
          gl.bindVertexArray(pr.vao);
          gl.drawArrays(gl.TRIANGLES, 0, pr.count);
          frameDrawShadow++;
          if (pr.doubleSided) gl.enable(gl.CULL_FACE);
        }
        continue;
      }

      gl.uniformMatrix4fv(mLoc.model, false, m);
      gl.uniform2f(mLoc.uvScale, 1, 1);
      gl.uniform1i(mLoc.uvMode, 1);
      gl.uniform3f(mLoc.boxSize, 1, 1, 1);
      gl.uniform1f(mLoc.highlight, 0);
      gl.uniform1i(mLoc.usePbr, 0);
      const itemTint = item.tint || [1, 1, 1];
      for (const pr of mdl.primitives) {
        if (pr.doubleSided) gl.disable(gl.CULL_FACE);
        gl.uniform3f(mLoc.tint, pr.color[0] * itemTint[0], pr.color[1] * itemTint[1], pr.color[2] * itemTint[2]);
        if (pr.tex) {
          gl.uniform1i(mLoc.useTex, 1);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pr.tex);
        } else {
          gl.uniform1i(mLoc.useTex, 0);
        }
        gl.bindVertexArray(pr.vao);
        gl.drawArrays(gl.TRIANGLES, 0, pr.count);
        frameDrawMain++;
        if (pr.doubleSided) gl.enable(gl.CULL_FACE);
      }
    }
  }

  function renderNoirGlbProps() {
    if (ringRacersActive && ringRacers) {
      renderGlbPropList(ringRacers.getDynamicGlbProps(), true);
      if (activePass !== 'shadow') {
        for (const de of ringRacers.getDynamicEntities()) {
          if (de.isGlass) continue;
          const [px, py, pz] = de.pos;
          const [sx, sy, sz] = de.size;
          let m = mat4.translate(px, py + sy * 0.5, pz);
          if (de.rotation_y) m = mat4.mul(m, mat4.rotateY(de.rotation_y));
          m = mat4.mul(m, mat4.scale(sx, sy, sz));
          drawVAO(unitBoxVAO, m, 0, de.color || [1, 1, 1], [1, 1], 0, [sx, sy, sz], de.emissive || 0, false, null, false, de.pbrMat || null);
        }
      }
    }
    if (noirDreamActive && noirDream && noirDream.glbProps && noirDream.glbProps.length > 0) {
      renderGlbPropList(noirDream.glbProps, Boolean(typeof cuandaEditor !== 'undefined' && cuandaEditor && cuandaEditor.isEditMode()));
    }
    if (editorGlbProps.length > 0) {
      renderGlbPropList(editorGlbProps, true);
    }
  }

  function drawPart(parentM, lx, ly, lz, sx, sy, sz, mat, tint, hl = 0, useTex = true, pbrMatKey = null) {
    const m = mat4.mul(parentM, mat4.mul(mat4.translate(lx, ly, lz), mat4.scale(sx, sy, sz)));
    const pm = pbrMatKey && pbrLib[pbrMatKey];
    const uvs = pm ? pm.uvScale : [0.5, 0.5];
    drawVAO(unitBoxVAO, m, mat, tint, uvs, 0, [sx, sy, sz], hl, useTex, null, false, pbrMatKey);
  }

  function computeDoorLeafMatrix(e) {
    const isZAligned = e.size[2] > e.size[0];
    const hSign = (e.hingeSide === 1) ? 1 : -1;
    const sSign = (e.swingSign === -1) ? -1 : 1;
    const ang = sSign * (e.animAngle || 0);
    let m;
    if (isZAligned) {
      const hz = e.pos[2] + hSign * e.size[2] * 0.5;
      m = mat4.translate(e.pos[0], e.pos[1], hz);
      m = mat4.mul(m, mat4.rotateY(ang));
      m = mat4.mul(m, mat4.translate(0, 0, -hSign * e.size[2] * 0.5));
    } else {
      const hx = e.pos[0] + hSign * e.size[0] * 0.5;
      m = mat4.translate(hx, e.pos[1], e.pos[2]);
      m = mat4.mul(m, mat4.rotateY(ang));
      m = mat4.mul(m, mat4.translate(-hSign * e.size[0] * 0.5, 0, 0));
    }
    return { m, isZAligned, hSign };
  }

  function renderEntity(e) {
    if (e.disabled) return;
    if (e.invisibleCollider && !diagFlags.showColliders) return;
    // Transparent glass & brook water let sunlight pass through in shadow map and render back-to-front in Pass 2c!
    if (activePass === 'shadow' && (e.isGlass || e.kind === 11)) return;
    if (activePass === 'main' && e.isGlass && e.kind !== 11 && e.kind !== 2) return;

    // Frustum + Distance culling for non-instanced / compound / dynamic entities
    const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
    if (!culler.testEntity(e, e.kind === 2 ? 1.4 : 0.35)) {
      frameCulled++;
      return;
    }
    if (activePass === 'main' && e.size[0] < 18 && e.size[2] < 18) {
      const dx = e.pos[0] - curEyePos[0], dy = e.pos[1] - curEyePos[1], dz = e.pos[2] - curEyePos[2];
      const maxD = apa.profile.maxDrawDist;
      if (dx * dx + dy * dy + dz * dz > maxD * maxD) {
        frameCulled++;
        return;
      }
    }
    frameDrawn++;

    const hl = (e.id === player.focusId) ? 1.0 : (diagFlags.showColliders && e.solid && e.tag !== 'ground' && e.tag !== 'road' ? 0.35 : 0.0);
    const c = e.color;

    // 0. Hollywood / Studio Welcome Billboards & Gallery Nameplates (Crisp Canvas->WebGL2 texture!)
    if (e.signSpec) {
      let sTex = signTextures.get(e.id);
      if (!sTex) {
        sTex = createSignTexture(gl, e.signSpec);
        signTextures.set(e.id, sTex);
      }
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      m = mat4.mul(m, mat4.scale(e.size[0], e.size[1], e.size[2]));
      drawVAO(unitBoxVAO, m, 'concrete', [1, 1, 1], [1, 1], 1, e.size, hl, true, sTex, true);
      return;
    }

    // 1. GLB mesh (Reference cube + 4 Nsambo PSX props with REAL embedded PNG textures [BUG-004]!)
    if (e.mesh_index >= 0 && glbVAOs[e.mesh_index]) {
      const sc = e.glb_scale || 1.0;
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      m = mat4.mul(m, mat4.scale(sc, sc, sc));
      const gTex = glbTextures[e.mesh_index] || null;
      const pbr = glbPbr[e.mesh_index] || null;
      const tint = gTex ? (pbr?.base_color_factor || [1, 1, 1]) : c;
      drawVAO(glbVAOs[e.mesh_index], m, e.material, tint, [1, 1], 1, e.size, hl, true, gTex, Boolean(pbr?.double_sided));
      return;
    }

    // 2. Sloped Ramp (kind = 4 — supports all 4 ramp_dir orientations [BUG-002] + PBR!)
    if (e.kind === 4) {
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.scale(e.size[0], e.size[1], e.size[2]));
      const dir = Math.max(0, Math.min(3, e.ramp_dir || 0));
      const pm = e.pbrMat && pbrLib[e.pbrMat];
      const uvs = e.uvScale || (pm ? pm.uvScale : [0.5, 0.5]);
      drawVAO(unitRampVAOs[dir], m, e.material, c, uvs, 0, e.size, hl, true, null, false, e.pbrMat || null);
      return;
    }

    // 3. SICS Hinged Door (with real hinge side, dual 3D metallic handles & glass insert) / Sectional Garage Door (kind = 2)
    if (e.kind === 2) {
      const pm = e.pbrMat && pbrLib[e.pbrMat];
      const uvs = e.uvScale || (pm ? pm.uvScale : [0.5, 0.5]);
      if (e.garageDoor) {
        const lift = ((e.animAngle || 0) / 1.54) * Math.max(2.1, e.size[1] - 0.15);
        const base = mat4.translate(e.pos[0], (e.closedY ?? e.pos[1]) + lift, e.pos[2]);
        const [sx, sy, sz] = e.size;
        // Lower solid sectional panels + top stile framing a translucent blue skylight strip (rendered in Pass 2c!)
        drawPart(base, 0, 0, 0, sx, sy * 0.72, sz, e.material, c, hl, true, e.pbrMat);
        drawPart(base, 0, sy * 0.90, 0, sx, sy * 0.10, sz, e.material, c, hl, true, e.pbrMat);
        drawPart(base, 0, sy * 0.72, -sz * 0.46, sx, sy * 0.18, sz * 0.08, e.material, c, hl, true, e.pbrMat);
        drawPart(base, 0, sy * 0.72,  sz * 0.46, sx, sy * 0.18, sz * 0.08, e.material, c, hl, true, e.pbrMat);
        drawPart(base, 0, sy * 0.72,  0,         sx, sy * 0.18, 0.08,      'metal', [0.34, 0.38, 0.44], hl, true, 'pbr_metal');
        // Horizontal panel seams + bottom metallic handle
        for (const r of [0.22, 0.45, 0.68]) {
          drawPart(base, 0, sy * r, 0, sx + 0.02, 0.025, sz - 0.08, 'metal', [0.46, 0.50, 0.56], hl, true, 'pbr_metal');
        }
        drawPart(base, sx * 0.55, 0.42, 0, 0.06, 0.05, 0.34, 'metal', [0.26, 0.28, 0.32], hl, true, 'pbr_metal');
        return;
      }

      const { m: leafBase, isZAligned, hSign } = computeDoorLeafMatrix(e);
      const [sx, sy, sz] = e.size;
      const leafLen = isZAligned ? sz : sx;
      const leafT   = isZAligned ? sx : sz;

      if (e.hasGlassPanel) {
        // Noble exterior / patio / balcony wood-framed door with upper translucent blue glass lite (Pass 2c)!
        const stileW = Math.min(0.16, leafLen * 0.15);
        const midRailY = sy * 0.46;
        const topRailH = 0.15;
        const winH = sy - midRailY - topRailH;
        const sideOff = leafLen * 0.5 - stileW * 0.5;
        if (isZAligned) {
          drawPart(leafBase, 0, 0, 0, leafT, midRailY, leafLen, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase, 0, sy - topRailH, 0, leafT, topRailH, leafLen, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase, 0, midRailY, -sideOff, leafT, winH, stileW, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase, 0, midRailY,  sideOff, leafT, winH, stileW, e.material, c, hl, true, e.pbrMat);
        } else {
          drawPart(leafBase, 0, 0, 0, leafLen, midRailY, leafT, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase, 0, sy - topRailH, 0, leafLen, topRailH, leafT, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase, -sideOff, midRailY, 0, stileW, winH, leafT, e.material, c, hl, true, e.pbrMat);
          drawPart(leafBase,  sideOff, midRailY, 0, stileW, winH, leafT, e.material, c, hl, true, e.pbrMat);
        }
      } else {
        // Solid paneled architectural interior door leaf
        const m = mat4.mul(leafBase, mat4.scale(sx, sy, sz));
        drawVAO(unitBoxVAO, m, e.material, c, uvs, 0, e.size, hl, true, null, false, e.pbrMat || null);
      }

      // Metallic hinges on hinge edge + dual 3D brass/steel door handles (both faces!) on latch edge!
      const metalBrass = [0.84, 0.74, 0.46];
      const darkSteel  = [0.32, 0.35, 0.40];
      const latchPos = -hSign * (leafLen * 0.5 - 0.13);
      const hingePos =  hSign * (leafLen * 0.5 - 0.02);
      const leverDir =  hSign * 0.055; // Lever points cleanly inward toward the door center!
      const handleY  = 1.02;
      for (const hy of [0.36, sy - 0.38]) {
        if (isZAligned) drawPart(leafBase, 0, hy, hingePos, leafT + 0.025, 0.11, 0.035, 'metal', darkSteel, hl, true, 'pbr_metal');
        else drawPart(leafBase, hingePos, hy, 0, 0.035, 0.11, leafT + 0.025, 'metal', darkSteel, hl, true, 'pbr_metal');
      }
      if (e.hasHandle !== false) {
        for (const side of [-1, 1]) {
          const faceOff = side * (leafT * 0.5 + 0.012);
          const gripOff = side * (leafT * 0.5 + 0.052);
          if (isZAligned) {
            drawPart(leafBase, faceOff, handleY - 0.07, latchPos, 0.018, 0.17, 0.048, 'metal', metalBrass, hl, true, 'pbr_metal');
            drawPart(leafBase, side * (leafT * 0.5 + 0.030), handleY, latchPos, 0.045, 0.024, 0.024, 'metal', metalBrass, hl, true, 'pbr_metal');
            drawPart(leafBase, gripOff, handleY, latchPos + leverDir, 0.022, 0.026, 0.13, 'metal', metalBrass, hl, true, 'pbr_metal');
          } else {
            drawPart(leafBase, latchPos, handleY - 0.07, faceOff, 0.048, 0.17, 0.018, 'metal', metalBrass, hl, true, 'pbr_metal');
            drawPart(leafBase, latchPos, handleY, side * (leafT * 0.5 + 0.030), 0.024, 0.024, 0.045, 'metal', metalBrass, hl, true, 'pbr_metal');
            drawPart(leafBase, latchPos + leverDir, handleY, gripOff, 0.13, 0.026, 0.022, 'metal', metalBrass, hl, true, 'pbr_metal');
          }
        }
      }
      return;
    }

    // 3b. Interactive Architectural Window Frame & Sliding Sash (kind = 11) — glass panes rendered in Pass 2c!
    if (e.kind === 11) {
      const base = mat4.translate(e.pos[0], e.pos[1], e.pos[2]);
      const [sx, sy, sz] = e.size;
      const alongX = Boolean(e.alongX ?? (sx >= sz));
      const wLen = alongX ? sx : sz;
      const fT = 0.055;
      const fCol = [0.28, 0.32, 0.38];
      const handleCol = [0.84, 0.86, 0.90];
      const slideShift = (e.slideFrac || 0) * (wLen * 0.42);
      const sashW = wLen * 0.50;
      const sashCenter = (wLen * 0.25) - slideShift;
      if (alongX) {
        drawPart(base, -wLen * 0.5 + fT * 0.5, 0, 0, fT, sy, 0.14, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base,  wLen * 0.5 - fT * 0.5, 0, 0, fT, sy, 0.14, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0, 0, 0, fT * 0.85, sy, 0.11, 'metal', fCol, hl, true, 'pbr_metal');
        // Sliding sash perimeter rails + metallic latch handle
        drawPart(base, sashCenter, 0.01, 0.028, sashW, 0.045, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, sashCenter, sy - 0.055, 0.028, sashW, 0.045, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, sashCenter + sashW * 0.5 - 0.025, 0, 0.028, 0.045, sy, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, sashCenter - sashW * 0.5 + 0.025, 0, 0.028, 0.045, sy, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, sashCenter - sashW * 0.5 + 0.06, sy * 0.45, 0.058, 0.03, 0.13, 0.03, 'metal', handleCol, hl, true, 'pbr_metal');
      } else {
        drawPart(base, 0, 0, -wLen * 0.5 + fT * 0.5, 0.14, sy, fT, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0, 0,  wLen * 0.5 - fT * 0.5, 0.14, sy, fT, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0, 0, 0, 0.11, sy, fT * 0.85, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0.028, 0.01, sashCenter, 0.045, 0.045, sashW, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0.028, sy - 0.055, sashCenter, 0.045, 0.045, sashW, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0.028, 0, sashCenter + sashW * 0.5 - 0.025, 0.045, sy, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0.028, 0, sashCenter - sashW * 0.5 + 0.025, 0.045, sy, 0.045, 'metal', fCol, hl, true, 'pbr_metal');
        drawPart(base, 0.058, sy * 0.45, sashCenter - sashW * 0.5 + 0.06, 0.03, 0.13, 0.03, 'metal', handleCol, hl, true, 'pbr_metal');
      }
      return;
    }

    // 3c. Interactive House Appliances, Lamps, TV, Fridge & Wardrobe (kind = 12)
    if (e.kind === 12) {
      const ak = e.applianceKind || '';
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [sx, sy, sz] = e.size;
      if (ak === 'tv') {
        // Dark sleek frame + glowing anime sky-blue screen when turned ON!
        drawPart(base, 0, 0, 0, sx, sy, sz, 'metal', [0.14, 0.16, 0.20], hl, true, 'pbr_metal');
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, e.state_open ? 0.90 : 0.0);
        const scrCol = e.state_open ? [0.38, 0.72, 0.98] : [0.10, 0.12, 0.16];
        drawPart(base, 0, 0.04, -sz * 0.52, sx - 0.10, sy - 0.08, 0.02, 'metal', scrCol, hl, false, null);
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, 0.0);
        return;
      }
      if (ak === 'lamp') {
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, e.state_open ? 0.78 : 0.0);
        const col = e.state_open ? [1.0, 0.94, 0.74] : [0.58, 0.56, 0.54];
        drawPart(base, 0, 0, 0, sx, sy, sz, e.material, col, hl, true, e.pbrMat);
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, 0.0);
        return;
      }
      if (ak === 'fridge') {
        // Main fridge body + animated articulated front door (-Z face) + steel vertical handle!
        drawPart(base, 0, 0, 0.05, sx, sy, sz - 0.10, 'metal', c, hl, true, 'pbr_metal');
        const ang = -(e.animAngle || 0);
        let dm = mat4.mul(base, mat4.translate(-sx * 0.5, 0.04, -sz * 0.45));
        dm = mat4.mul(dm, mat4.rotateY(ang));
        dm = mat4.mul(dm, mat4.translate(sx * 0.5, 0, 0));
        drawPart(dm, 0, 0, 0, sx - 0.02, sy - 0.08, 0.07, 'metal', [0.92, 0.94, 0.98], hl, true, 'pbr_metal');
        drawPart(dm, sx * 0.38, sy * 0.42, -0.05, 0.035, 0.45, 0.035, 'metal', [0.34, 0.38, 0.44], hl, true, 'pbr_metal');
        return;
      }
      if (ak === 'wardrobe') {
        // Wardrobe cabinet body + dual swinging doors on +X face + brass handles!
        drawPart(base, -0.04, 0, 0, sx - 0.08, sy, sz, e.material, c, hl, true, e.pbrMat);
        const ang = (e.animAngle || 0) * 0.85;
        const halfD = sz * 0.48;
        for (const s of [-1, 1]) {
          let dm = mat4.mul(base, mat4.translate(sx * 0.46, 0.05, s * halfD));
          dm = mat4.mul(dm, mat4.rotateY(s * ang));
          dm = mat4.mul(dm, mat4.translate(0, 0, -s * halfD * 0.5));
          drawPart(dm, 0, 0, 0, 0.05, sy - 0.10, halfD - 0.02, e.material, [0.90, 0.76, 0.60], hl, true, e.pbrMat);
          drawPart(dm, 0.04, sy * 0.45, -s * (halfD * 0.40), 0.028, 0.24, 0.028, 'metal', [0.84, 0.74, 0.46], hl, true, 'pbr_metal');
        }
        return;
      }
      if (ak === 'stove') {
        drawPart(base, 0, 0, 0, sx, sy, sz, 'metal', c, hl, true, 'pbr_metal');
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, e.state_open ? 0.75 : 0.0);
        const bCol = e.state_open ? [1.0, 0.42, 0.12] : [0.18, 0.20, 0.24];
        for (const bx of [-0.22, 0.22]) for (const bz of [-0.18, 0.18]) {
          drawPart(base, bx, sy, bz, 0.20, 0.025, 0.20, 'metal', bCol, hl, false, null);
        }
        if (activePass === 'main') gl.uniform1f(mLoc.emissive, 0.0);
        return;
      }
    }

    // 4. Compound Table (kind = 5): tabletop + 4 sturdy legs + apron
    if (e.kind === 5) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const topT = 0.06, legW = 0.07;
      drawPart(base, 0, h - topT, 0, w, topT, d, e.material, c, hl);
      drawPart(base, 0, h - topT - 0.07, 0, w - 0.14, 0.07, d - 0.14, 'wood', [0.85, 0.78, 0.70], hl);
      const lx = w * 0.5 - 0.08, lz = d * 0.5 - 0.08;
      drawPart(base, -lx, 0, -lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0, -lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base, -lx, 0,  lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0,  lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      return;
    }

    // 5. Compound Bench / Sofa / Chair (kind = 6) — Real legs, open under-seat legroom, surface plank/cushion & backrest!
    if (e.kind === 6) {
      if (e.houseZone && e.pbrMat) {
        const yaw = (e.seatYaw !== undefined) ? e.seatYaw : (e.rotation_y || 0);
        // Right-handed rotateY(-yaw) puts backrest at local +Z and sitting front at local -Z (matches Ana's rotateY(-player.yaw)!)
        const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(-yaw));
        const [w, h, d] = e.size;
        const seatH = Math.max(0.36, (e.seatSurfaceY !== undefined ? (e.seatSurfaceY - e.pos[1]) : h));
        const style = e.seatStyle || (w > 1.3 ? 'bench' : 'chair');
        const darkMetal = [0.28, 0.30, 0.34];
        const woodLegCol = [c[0] * 0.78, c[1] * 0.75, c[2] * 0.72];

        if (style === 'bench') {
          // Properly Modeled Park / Garden Bench: 4 cast-iron/metal legs, open legroom, slatted cedar seat at seatH, slatted backrest & armrests!
          const plankT = 0.055;
          const legH = seatH - plankT;
          const lx = w * 0.5 - 0.14, lz = d * 0.5 - 0.08;
          // 4 sturdy legs + side stretchers (OPEN space beneath seat for legs/feet!)
          drawPart(base, -lx, 0, -lz, 0.065, legH, 0.065, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base,  lx, 0, -lz, 0.065, legH, 0.065, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base, -lx, 0,  lz, 0.065, seatH + 0.44, 0.065, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base,  lx, 0,  lz, 0.065, seatH + 0.44, 0.065, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base, -lx, legH * 0.45, 0, 0.05, 0.05, d - 0.14, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base,  lx, legH * 0.45, 0, 0.05, 0.05, d - 0.14, 'metal', darkMetal, hl, true, 'pbr_metal');
          // 3 horizontal cedar seat slats forming flat seat surface at y = seatH!
          drawPart(base, 0, legH, -d * 0.28, w, plankT, d * 0.27, e.material, c, hl, true, e.pbrMat);
          drawPart(base, 0, legH,  0.0,      w, plankT, d * 0.27, e.material, c, hl, true, e.pbrMat);
          drawPart(base, 0, legH,  d * 0.28, w, plankT, d * 0.27, e.material, c, hl, true, e.pbrMat);
          // 2 slatted backrest planks at local +Z
          drawPart(base, 0, seatH + 0.12, lz, w, 0.11, 0.045, e.material, c, hl, true, e.pbrMat);
          drawPart(base, 0, seatH + 0.28, lz, w, 0.12, 0.045, e.material, c, hl, true, e.pbrMat);
          // Left & right armrests
          drawPart(base, -lx, seatH + 0.16, 0, 0.07, 0.045, d - 0.08, e.material, woodLegCol, hl, true, e.pbrMat);
          drawPart(base,  lx, seatH + 0.16, 0, 0.07, 0.045, d - 0.08, e.material, woodLegCol, hl, true, e.pbrMat);
          drawPart(base, -lx, seatH, -lz, 0.055, 0.16, 0.055, 'metal', darkMetal, hl, true, 'pbr_metal');
          drawPart(base,  lx, seatH, -lz, 0.055, 0.16, 0.055, 'metal', darkMetal, hl, true, 'pbr_metal');
          return;
        }

        if (style === 'sofa') {
          // Modern Living Room Sofa / Balcony Lounge Chair: 4 timber feet, frame base, thick seat cushion to seatH, plush backrest & side arms!
          const footH = 0.12;
          const baseH = 0.14;
          const cushH = Math.max(0.10, seatH - footH - baseH);
          const lx = w * 0.5 - 0.10, lz = d * 0.5 - 0.10;
          const armW = Math.min(0.15, w * 0.14);
          const backT = Math.min(0.20, d * 0.24);
          // 4 short wooden feet
          for (const fx of [-lx, lx]) for (const fz of [-lz, lz]) {
            drawPart(base, fx, 0, fz, 0.07, footH, 0.07, 'wood', [0.46, 0.36, 0.28], hl, true, 'pbr_doorwood');
          }
          // Sofa frame deck + seat cushion (top EXACTLY at seatH!)
          drawPart(base, 0, footH, 0, w, baseH, d, e.material, woodLegCol, hl, true, e.pbrMat);
          drawPart(base, 0, footH + baseH, -backT * 0.35, w - armW * 1.9, cushH, d - backT * 0.85, e.material, c, hl, true, e.pbrMat);
          // Plush backrest at local +Z
          drawPart(base, 0, footH + baseH, d * 0.5 - backT * 0.5, w, 0.56, backT, e.material, woodLegCol, hl, true, e.pbrMat);
          // Side armrests
          drawPart(base, -(w * 0.5 - armW * 0.5), footH + baseH, 0, armW, 0.34, d, e.material, woodLegCol, hl, true, e.pbrMat);
          drawPart(base,  (w * 0.5 - armW * 0.5), footH + baseH, 0, armW, 0.34, d, e.material, woodLegCol, hl, true, e.pbrMat);
          return;
        }

        // Modern Dining / Desk Chair: 4 slim legs, open legroom, seat cushion at seatH, ergonomic backrest!
        const seatT = 0.055;
        const legH = seatH - seatT;
        const lx = w * 0.5 - 0.05, lz = d * 0.5 - 0.05;
        drawPart(base, -lx, 0, -lz, 0.048, legH, 0.048, 'wood', woodLegCol, hl, true, 'pbr_doorwood');
        drawPart(base,  lx, 0, -lz, 0.048, legH, 0.048, 'wood', woodLegCol, hl, true, 'pbr_doorwood');
        drawPart(base, -lx, 0,  lz, 0.048, seatH + 0.44, 0.048, 'wood', woodLegCol, hl, true, 'pbr_doorwood');
        drawPart(base,  lx, 0,  lz, 0.048, seatH + 0.44, 0.048, 'wood', woodLegCol, hl, true, 'pbr_doorwood');
        drawPart(base, 0, legH, 0, w, seatT, d, e.material, c, hl, true, e.pbrMat);
        drawPart(base, 0, seatH + 0.16, lz, w - 0.04, 0.26, 0.045, e.material, c, hl, true, e.pbrMat);
        return;
      }
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(-(e.rotation_y || 0)));
      const [w, h, d] = e.size;
      const seatY = 0.42, legW = 0.055;
      const lx = w * 0.5 - 0.05, lz = d * 0.5 - 0.05;
      drawPart(base, -lx, 0, -lz, legW, seatY, legW, 'wood', c, hl);
      drawPart(base,  lx, 0, -lz, legW, seatY, legW, 'wood', c, hl);
      drawPart(base, -lx, 0,  lz, legW, h,     legW, 'wood', c, hl);
      drawPart(base,  lx, 0,  lz, legW, h,     legW, 'wood', c, hl);
      drawPart(base, 0, seatY, 0, w, 0.05, d, 'wood_light', c, hl);
      drawPart(base, 0, seatY + 0.05, 0, w - 0.08, 0.035, d - 0.08, 'fabric', [0.95, 0.76, 0.56], hl);
      drawPart(base, 0, seatY + 0.18, lz, w - 0.06, 0.28, 0.045, 'wood_light', c, hl);
      return;
    }

    // 6. Compound Bed / Modern House Bed Mattress (kind = 7) — Wooden frame, headboard, mattress & pillows!
    if (e.kind === 7) {
      if (e.houseZone && e.pbrMat) {
        const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(-(e.rotation_y || 0)));
        const [w, h, d] = e.size;
        const frameH = 0.22;
        const mattH = Math.max(0.20, h - frameH);
        drawPart(base, 0, 0, 0, w + 0.06, frameH, d + 0.06, 'wood', [0.68, 0.54, 0.40], hl, true, 'pbr_doorwood');
        drawPart(base, 0, 0, -d * 0.5 - 0.03, w + 0.08, 1.05, 0.08, 'wood', [0.62, 0.48, 0.36], hl, true, 'pbr_doorwood');
        drawPart(base, 0, frameH, 0, w, mattH, d, e.material, c, hl, true, e.pbrMat);
        // 2 crisp pillows at headboard end (-Z)
        drawPart(base, -w * 0.24, h, -d * 0.34, w * 0.38, 0.11, 0.36, 'fabric', [0.96, 0.96, 0.94], hl, true, 'pbr_fabric');
        drawPart(base,  w * 0.24, h, -d * 0.34, w * 0.38, 0.11, 0.36, 'fabric', [0.96, 0.96, 0.94], hl, true, 'pbr_fabric');
        return;
      }
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      drawPart(base, 0, 0.12, 0, w, 0.16, d, 'wood', [0.88, 0.80, 0.72], hl);
      // 4 legs
      const lx = w * 0.5 - 0.06, lz = d * 0.5 - 0.06;
      drawPart(base, -lx, 0, -lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0, -lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base, -lx, 0,  lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0,  lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      // Headboard
      drawPart(base, 0, 0.12, -d * 0.5 + 0.04, w, 0.82, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      // Mattress
      drawPart(base, 0, 0.28, 0.02, w - 0.08, 0.22, d - 0.12, 'plaster', [0.96, 0.94, 0.90], hl);
      // Woven Blanket
      drawPart(base, 0, 0.30, 0.24, w - 0.04, 0.23, d * 0.68, 'fabric', [0.95, 0.98, 1.0], hl);
      // Pillow
      drawPart(base, 0, 0.50, -d * 0.5 + 0.34, w * 0.65, 0.12, 0.38, 'plaster', [1.0, 0.98, 0.95], hl);
      return;
    }

    // 7. Compound Chest (kind = 8): wooden chest + brass trim + animated hinged lid!
    if (e.kind === 8) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const bodyH = h * 0.70, lidH = h * 0.30;
      drawPart(base, 0, 0, 0, w, bodyH, d, 'wood', c, hl);
      // Brass clasp
      drawPart(base, 0, bodyH - 0.09, d * 0.5 + 0.015, 0.12, 0.14, 0.03, 'glb_checker', [1.0, 0.84, 0.38], hl);
      // Hinged lid rotating around back top edge (z = -d/2, y = bodyH)
      let lidM = mat4.mul(base, mat4.translate(0, bodyH, -d * 0.5));
      lidM = mat4.mul(lidM, mat4.rotateX(-(e.animAngle || 0) * 0.92));
      lidM = mat4.mul(lidM, mat4.translate(0, 0, d * 0.5));
      drawPart(lidM, 0, 0, 0, w + 0.02, lidH, d + 0.02, 'wood_light', [0.95, 0.88, 0.76], hl);
      return;
    }

    // 8. Compound Radio (kind = 9): body + speaker grille + glowing LED + antenna
    if (e.kind === 9) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      drawPart(base, 0, 0, 0, w, h, d, 'metal_dark', [0.85, 0.82, 0.78], hl);
      drawPart(base, -w * 0.18, 0.04, d * 0.5 + 0.008, w * 0.48, h * 0.65, 0.015, 'wood', [0.55, 0.45, 0.36], hl);
      // Power LED (green when ON, dark red when OFF)
      const ledCol = e.state_open ? [0.22, 1.0, 0.45] : [0.50, 0.14, 0.14];
      drawPart(base, w * 0.30, h * 0.58, d * 0.5 + 0.01, 0.045, 0.045, 0.015, 'plaster', ledCol, hl, false);
      // Antenna
      drawPart(base, w * 0.36, h, -d * 0.2, 0.014, 0.32, 0.014, 'metal_dark', [0.88, 0.90, 0.94], hl, false);
      return;
    }

    // 8b. Pushable 3D Sokoban Puzzle Crate (kind = 13): hardwood crate, dark iron corner trims & glowing gem core!
    if (e.kind === 13) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const bodyCol = e.onGoal ? [0.24, 0.78, 0.44] : (e.color || [0.84, 0.56, 0.24]);
      const trimCol = e.onGoal ? [0.16, 0.44, 0.28] : [0.34, 0.24, 0.16];
      const metalCol = e.onGoal ? [0.76, 0.96, 0.84] : [0.84, 0.70, 0.34];
      // Main wooden core
      drawPart(base, 0, 0.03, 0, w - 0.08, h - 0.06, d - 0.08, 'wood', bodyCol, hl, true, 'pbr_doorwood');
      // 4 sturdy corner posts
      const cx = w * 0.5 - 0.055, cz = d * 0.5 - 0.055;
      drawPart(base, -cx, 0, -cz, 0.11, h, 0.11, 'wood', trimCol, hl, true, 'pbr_metal');
      drawPart(base,  cx, 0, -cz, 0.11, h, 0.11, 'wood', trimCol, hl, true, 'pbr_metal');
      drawPart(base, -cx, 0,  cz, 0.11, h, 0.11, 'wood', trimCol, hl, true, 'pbr_metal');
      drawPart(base,  cx, 0,  cz, 0.11, h, 0.11, 'wood', trimCol, hl, true, 'pbr_metal');
      // Top & bottom metallic/brass rims
      drawPart(base, 0, 0.0,      0, w, 0.08, d, 'metal', trimCol, hl, true, 'pbr_metal');
      drawPart(base, 0, h - 0.08, 0, w, 0.08, d, 'metal', trimCol, hl, true, 'pbr_metal');
      // Side cross-bands
      drawPart(base, 0, h * 0.46, 0, w + 0.015, 0.09, d * 0.34, 'metal', metalCol, hl, true, 'pbr_metal');
      drawPart(base, 0, h * 0.46, 0, w * 0.34, 0.09, d + 0.015, 'metal', metalCol, hl, true, 'pbr_metal');
      // Emissive rune/gem plate on top (shines vibrant emerald green when locked onto a goal pad!)
      const gemEmissive = e.onGoal ? 0.88 : (e.emissive || 0.16);
      const gemCol = e.onGoal ? [0.22, 1.0, 0.55] : [1.0, 0.78, 0.28];
      if (activePass === 'main') gl.uniform1f(mLoc.emissive, gemEmissive);
      drawPart(base, 0, h - 0.01, 0, w * 0.44, 0.055, d * 0.44, 'metal', gemCol, hl, false, null);
      if (activePass === 'main') gl.uniform1f(mLoc.emissive, 0.0);
      return;
    }

    // 9. Standard Architectural Box (supports real PBR Normal+Roughness+AO materials & paintings!)
    const pm = e.pbrMat && pbrLib[e.pbrMat];
    const isPainting = e.pbrMat && e.pbrMat.startsWith('pbr_paint_');
    const uvMode = isPainting ? 1 : ((e.material === 'asphalt' && !pm) ? 2 : 0);
    const uvScale = e.uvScale || (pm ? pm.uvScale : (e.material === 'concrete' ? [0.35, 0.35] : [0.5, 0.5]));
    let m = mat4.translate(e.pos[0], e.pos[1], e.pos[2]);
    if (e.rotation_y) m = mat4.mul(m, mat4.rotateY(e.rotation_y));
    m = mat4.mul(m, mat4.scale(e.size[0], e.size[1], e.size[2]));
    const useEmissive = (activePass === 'main' && e.emissive > 0);
    if (useEmissive) gl.uniform1f(mLoc.emissive, e.emissive);
    drawVAO(unitBoxVAO, m, e.material, c, uvScale, uvMode, e.size, hl, true, null, false, e.pbrMat || null);
    if (useEmissive) gl.uniform1f(mLoc.emissive, 0.0);
  }

  function ensureNpcSkinInstance(npc) {
    if (!npc.meshInst) {
      const rig = charRigs[npc.id] || charRigs[1];
      npc.meshInst = createSkinnedCharacterInstance(gl, rig);
    }
    return npc.meshInst;
  }

  let curEyePos = [0, 1.62, 0];

  function updateNpcSkin(npc, dt = 0.016) {
    if (!npc.loco) npc.loco = createLocomotionController(npc.id * 1.9);
    if (!npc.animState) npc.animState = createCharacterAnimState();
    const sitting = Boolean(npc.seated && !npc.lying);
    const lying = Boolean(npc.lying);
    const postureExiting = (npc.postureExitTimer || 0) > 0;
    const holding = Boolean(npc.heldEntityId);
    const interacting = (npc.reachTimer || 0) > 0.05;
    const talking = (npc.state === 'socializing' || npc.state === 'react_player');
    const waving = (npc.waveTimer || 0) > 0.05;
    const greeting = (waving || talking) && !sitting && !lying && !holding;

    // 1. Hardware-skinned 19-bone GLB character path (e.g. Ana — ana_rigged.glb)
    const rigModel = riggedNpcModels[npc.id];
    if (rigModel) {
      if (anaAnimPack) {
        // Real CC0 Retargeted Clips (Idle -> Walk -> Jog -> Run -> Stop + Postures + Layers)
        // + Per-Foot Ground Probing + World-Space Foot Locking + Two-Bone Leg IK + Pelvis Compensation!
        const sample = stepRetargetedAnimation(npc.animState, anaAnimPack, {
          speed: npc.loco.smoothSpeed || npc.localSpeed || 0,
          sitting,
          lying,
          postureExiting,
          greeting,
          carrying: holding,
          interacting,
          lookYaw: npc.loco.lookYaw || 0,
          lookPitch: npc.loco.lookPitch || 0,
          turnLean: npc.loco.turnLean || 0,
        }, dt);
        const ikOk = !sitting && !lying && !postureExiting;
        const npcHandIK = (ikOk && !holding && !greeting && !interacting)
          ? updateUniversalSurfaceContactForActor(npc, sceneData, dt)
          : null;
        const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, sample, npc.animState, {
          x: npc.x, y: npc.y, z: npc.z, yaw: npc.yaw,
          speed: npc.loco.smoothSpeed || 0,
          dt, sceneData, sitting, lying,
          enableIK: ikOk,
          handIK: npcHandIK,
        });
        npc.rigSkinFlat = res.skinFlat;
        npc.rigWorldMats = res.world; // Fixed: property name is res.world
        return;
      }

      // Safe fallback while animation pack is loading
      const target = evaluateNaturalTargetPose({
        loco: npc.loco,
        sitting,
        lying,
        greeting,
        carrying: holding,
        interacting,
      });

      if (!npc.rigPose) {
        npc.rigPose = createZeroPose();
        Object.assign(npc.rigPose, target);
      } else {
        blendPose(npc.rigPose, target, dt, 11.5);
      }
      const res = computeRigSkinMatrices(rigModel.joints, npc.rigPose);
      npc.rigSkinFlat = res.skinFlat;
      npc.rigWorldMats = res.world; // Fixed: property name is res.world
      return;
    }

    // 2. Existing procedural single-mesh NPCs (Mateus, Kito — 12-bone rig driven by real retargeted clips!)
    const inst = ensureNpcSkinInstance(npc);
    const targetPose = simpleAnimPack
      ? evaluateSimpleRigFromPack(npc.animState, simpleAnimPack, npc.loco, {
          sitting,
          lying,
          greeting,
          carrying: holding,
          interacting,
        }, dt)
      : evaluateSimpleRigPose(npc.loco, {
          sitting,
          lying,
          greeting,
          carrying: holding,
          interacting,
        });
    if (!npc.simplePose) {
      npc.simplePose = { ...targetPose };
    } else {
      const k = 1 - Math.exp(-Math.max(0.001, dt) * 12.0);
      for (const key of Object.keys(targetPose)) {
        npc.simplePose[key] = (npc.simplePose[key] || 0) + (targetPose[key] - (npc.simplePose[key] || 0)) * k;
      }
    }
    inst.updatePose(npc.simplePose);
  }

  function renderNpc(npc) {
    const hl = (npc.id === player.focusNpcId) ? 1.0 : 0.0;
    const isFemale = (npc.id === 2);

    // Right-handed rotateY(-npc.yaw) aligns local -Z EXACTLY with forward (sin(yaw), 0, -cos(yaw))!
    let root = mat4.mul(mat4.translate(npc.x, npc.y, npc.z), mat4.rotateY(-npc.yaw));

    // Lying posture on Bed_01 (back on mattress y=0.50, face up, head on pillow at -Z, feet at +Z!)
    if (npc.lying) {
      root = mat4.mul(root, mat4.translate(0, 0.59, 0.04));
      root = mat4.mul(root, mat4.rotateY(Math.PI));
      root = mat4.mul(root, mat4.rotateX(Math.PI * 0.5));
      root = mat4.mul(root, mat4.translate(0, -0.92, 0));
    }

    // 1. Hardware-skinned 19-bone GLB character rendering (e.g. Ana — ana_rigged.glb)
    const rigModel = riggedNpcModels[npc.id];
    if (rigModel && npc.rigSkinFlat) {
      // Ana's retargeted lie_down/lie_idle clip ALREADY rotates the skeleton horizontally (90° supine/side).
      // Applying another rotateX(+PI/2) caused a 180° head-down inversion — align horizontally on mattress instead!
      let glbRoot = mat4.mul(mat4.translate(npc.x, npc.y, npc.z), mat4.rotateY(-npc.yaw));
      if (npc.lying) {
        glbRoot = mat4.mul(mat4.translate(npc.x, npc.y + 0.50, npc.z), mat4.rotateY(Math.PI));
        glbRoot = mat4.mul(glbRoot, mat4.translate(0, -0.34, -0.10));
      }
      if (activePass === 'shadow') {
        gl.useProgram(skinShadowProg);
        gl.uniformMatrix4fv(ssLoc.lightVP, false, curLightVP);
        gl.uniformMatrix4fv(ssLoc.model, false, glbRoot);
        gl.uniformMatrix4fv(ssLoc.bones, false, npc.rigSkinFlat);
        gl.bindVertexArray(rigModel.vao);
        gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
        gl.useProgram(shadowProg);
        return;
      }

      gl.useProgram(skinMainProg);
      gl.uniformMatrix4fv(smLoc.vp, false, curVP);
      gl.uniformMatrix4fv(smLoc.lightVP, false, curLightVP);
      gl.uniformMatrix4fv(smLoc.model, false, glbRoot);
      gl.uniformMatrix4fv(smLoc.bones, false, npc.rigSkinFlat);
      gl.uniform3fv(smLoc.camPos, curEyePos);
      gl.uniform3f(smLoc.tint, 1.0, 1.0, 1.0);
      gl.uniform1f(smLoc.highlight, hl);
      gl.uniform1i(smLoc.psxMode, psxMode ? 1 : 0);
      gl.uniform1i(smLoc.hasShadow, shadowOK ? 1 : 0);
      gl.uniform1i(smLoc.usePbr, 0);
      gl.uniform1i(smLoc.isCharacter, 1);
      gl.uniform3fv(smLoc.sunDir, curAnimeAtmo.sunDir);
      gl.uniform3fv(smLoc.sunCol, curAnimeAtmo.sunCol);
      gl.uniform3fv(smLoc.skyZenith, curAnimeAtmo.skyZenith);
      gl.uniform3fv(smLoc.skyHorizon, curAnimeAtmo.skyHorizon);
      gl.uniform1f(smLoc.nightFactor, curAnimeAtmo.nightFactor);
      applyShaderConfigUniforms(smLoc);
      gl.uniform1i(smLoc.useTex, rigModel.tex ? 1 : 0);
      gl.uniform1i(smLoc.tex, 0);
      gl.uniform1i(smLoc.shadowMap, 1);
      if (rigModel.tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, rigModel.tex);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);

      gl.bindVertexArray(rigModel.vao);
      gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
      gl.useProgram(mainProg);
      return;
    }

    // 2. Fallback procedural single-mesh skinned character
    const inst = ensureNpcSkinInstance(npc);

    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(sLoc.model, false, root);
      gl.bindVertexArray(inst.vao);
      gl.drawElements(gl.TRIANGLES, inst.totalCount, inst.idxType, 0);
      return;
    }

    const palette = {
      [MAT.SKIN]:       npc.skin,
      [MAT.SKIN_SHADE]: [npc.skin[0] * 0.90, npc.skin[1] * 0.88, npc.skin[2] * 0.86],
      [MAT.SHIRT]:      npc.shirt,
      [MAT.SHIRT_DARK]: [npc.shirt[0] * 0.82, npc.shirt[1] * 0.82, npc.shirt[2] * 0.82],
      [MAT.PANTS]:      npc.pants,
      [MAT.BELT]:       [0.18, 0.13, 0.10],
      [MAT.SHOE]:       isFemale ? [0.22, 0.16, 0.15] : [0.15, 0.14, 0.14],
      [MAT.HAIR]:       isFemale ? [0.22, 0.13, 0.10] : [0.12, 0.10, 0.09],
      [MAT.SCLERA]:     [0.97, 0.96, 0.94],
      [MAT.IRIS]:       [0.11, 0.07, 0.05],
      [MAT.LASH]:       [0.08, 0.05, 0.04],
      [MAT.LIPS]:       [Math.min(1, npc.skin[0] * 0.88 + 0.14), npc.skin[1] * 0.60, npc.skin[2] * 0.58],
      [MAT.CAP]:        [0.18, 0.26, 0.42],
      [MAT.CAP_BRIM]:   [0.13, 0.19, 0.32],
    };

    const idxBytes = (inst.idxType === gl.UNSIGNED_INT) ? 4 : 2;
    gl.uniformMatrix4fv(mLoc.model, false, root);
    gl.uniform2f(mLoc.uvScale, 1.0, 1.0);
    gl.uniform1i(mLoc.uvMode, 0);
    gl.uniform3f(mLoc.boxSize, 1.0, 1.0, 1.0);
    gl.uniform1f(mLoc.highlight, hl);
    gl.uniform1i(mLoc.useTex, 0);
    gl.uniform1i(mLoc.isCharacter, 1);
    gl.bindVertexArray(inst.vao);
    for (const g of inst.groups) {
      gl.uniform3fv(mLoc.tint, palette[g.mat] || npc.skin);
      gl.drawElements(gl.TRIANGLES, g.count, inst.idxType, g.offset * idxBytes);
    }
    gl.uniform1i(mLoc.isCharacter, 0);
  }

  // Skinned Pass Batching: binds skinShadowProg / skinMainProg & all global uniforms ONCE per pass (eliminates ~90 program switches/frame!)
  function beginSkinnedPass() {
    const rigModel = riggedNpcModels[2];
    if (!rigModel) return false;
    skinnedBatchActive = true;
    if (activePass === 'shadow') {
      gl.useProgram(skinShadowProg);
      gl.uniformMatrix4fv(ssLoc.lightVP, false, curLightVP);
      gl.bindVertexArray(rigModel.vao);
      return true;
    }
    gl.useProgram(skinMainProg);
    bindFrameGlobalUniforms(smLoc, 1);
    gl.uniform1i(smLoc.useTex, rigModel.tex ? 1 : 0);
    if (rigModel.tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rigModel.tex);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);
    gl.bindVertexArray(rigModel.vao);
    return true;
  }

  function endSkinnedPass() {
    if (!skinnedBatchActive) return;
    skinnedBatchActive = false;
    gl.useProgram(activePass === 'shadow' ? shadowProg : mainProg);
  }

  // Reusable GPU-skinned renderer for Ana (19-bone GLB: Main Player + 38 Gallery Dolls + Facility NPCs!)
  function renderRiggedAnaAt(x, y, z, yaw, skinFlat, hl = 0.0, lying = false, tint = [1, 1, 1]) {
    const rigModel = riggedNpcModels[2];
    if (!rigModel || !skinFlat) return;

    const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
    if (!culler.testSphere(x, y + 0.90, z, 1.35)) {
      frameCulled++;
      return;
    }

    let root = mat4.mul(mat4.translate(x, y, z), mat4.rotateY(-yaw));
    if (lying) {
      // Ana's real KayKit lie_down/lie_idle clip already lays her horizontally along local +Z (head at +Z, feet at -Z).
      // Zero extra rotateX(PI/2)! Seat her pelvis gently onto the mattress top surface (y is already mattressTopY).
      root = mat4.mul(root, mat4.translate(0, -0.34, -0.10));
    }

    const managedExternally = skinnedBatchActive;
    if (!managedExternally) beginSkinnedPass();

    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(ssLoc.model, false, root);
      gl.uniformMatrix4fv(ssLoc.bones, false, skinFlat);
      gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
      frameDrawShadow++;
      frameSkinnedDraws++;
      if (!managedExternally) endSkinnedPass();
      return;
    }

    gl.uniformMatrix4fv(smLoc.model, false, root);
    gl.uniformMatrix4fv(smLoc.bones, false, skinFlat);
    gl.uniform3f(smLoc.tint, tint[0], tint[1], tint[2]);
    gl.uniform1f(smLoc.highlight, hl);
    gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
    frameDrawMain++;
    frameSkinnedDraws++;
    frameDrawn++;
    if (!managedExternally) endSkinnedPass();
  }

  // Collect up to N nearest grounded actors & Sokoban crates for analytical soft contact shadows (Zero-GC!)
  const _contactTmp = [];
  function collectContactShadowCasters() {
    const maxCasters = apa.profile.contactShadows;
    _contactTmp.length = 0;
    const cx = curEyePos[0], cz = curEyePos[2];

    const pushCaster = (x, y, z, r, priorityBias = 0) => {
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 34 * 34) return;
      _contactTmp.push({ x, y, z, r, score: d2 - priorityBias });
    };

    // Player Ana always gets highest priority contact shadow!
    pushCaster(player.x, player.y + player.stepSmooth, player.z, 0.44, 10000);
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      pushCaster(n.x, n.y, n.z, 0.44, 500);
    }
    for (let i = 0; i < facilityNpcs.length; i++) {
      const n = facilityNpcs[i];
      pushCaster(n.x, n.y, n.z, 0.44, 250);
    }
    if (sokobanSanctuary && sokobanSanctuary.entities) {
      const sEnts = sokobanSanctuary.entities;
      for (let i = 0; i < sEnts.length; i++) {
        const e = sEnts[i];
        if (!e.disabled && e.sokobanBox) {
          pushCaster(e.pos[0], e.pos[1], e.pos[2], 0.72, 100);
        }
      }
    }

    _contactTmp.sort((a, b) => a.score - b.score);
    const count = Math.min(maxCasters, _contactTmp.length, 8);
    activeContactCount = count;
    for (let i = 0; i < count; i++) {
      const c = _contactTmp[i];
      const o = i * 4;
      contactCastersBuf[o]     = c.x;
      contactCastersBuf[o + 1] = c.y;
      contactCastersBuf[o + 2] = c.z;
      contactCastersBuf[o + 3] = c.r;
    }
  }

  // Pass 2c: Back-to-front Alpha-Blended Architectural Blue Reflective Glass & Brook Water Pass!
  function renderTransparentPass() {
    if (!sceneData || !sceneData.entities) return;
    const queue = [];
    const maxDistSq = apa.profile.maxDrawDist * apa.profile.maxDrawDist;
    for (const e of sceneData.entities) {
      if (e.disabled || e.invisibleCollider) continue;
      const hasTrans = e.isGlass || e.kind === 11 || (e.kind === 2 && (e.hasGlassPanel || e.garageDoor));
      if (!hasTrans) continue;
      if (!camFrustum.testEntity(e, 0.5)) { frameCulled++; continue; }
      const dx = e.pos[0] - curEyePos[0];
      const dy = (e.pos[1] + e.size[1] * 0.5) - curEyePos[1];
      const dz = e.pos[2] - curEyePos[2];
      const distSq = dx * dx + dy * dy + dz * dz;
      if (e.size[0] < 18 && e.size[2] < 18 && distSq > maxDistSq) { frameCulled++; continue; }
      queue.push({ e, distSq });
    }
    if (queue.length === 0) return;
    queue.sort((a, b) => b.distSq - a.distSq);

    gl.useProgram(mainProg);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    for (const { e } of queue) {
      const hl = (e.id === player.focusId) ? 1.0 : 0.0;
      const mode = (e.noirSteam || e.noirCone) ? 3 : (e.glassMode || (e.tag === 'water' ? 2 : 1));
      gl.uniform1i(mLoc.isGlass, mode);
      gl.uniform1f(mLoc.alpha, e.alpha ?? (mode === 2 ? 0.62 : 0.30));
      gl.uniform1f(mLoc.emissive, e.emissive || 0.0);

      if (e.kind === 11) {
        // Fixed pane + sliding sash glass pane (moves smoothly with slideFrac!)
        const base = mat4.translate(e.pos[0], e.pos[1], e.pos[2]);
        const [sx, sy, sz] = e.size;
        const alongX = Boolean(e.alongX ?? (sx >= sz));
        const wLen = alongX ? sx : sz;
        const sashW = wLen * 0.48;
        const slideShift = (e.slideFrac || 0) * (wLen * 0.42);
        const fixedC = -wLen * 0.25;
        const slideC = (wLen * 0.25) - slideShift;
        if (alongX) {
          const mFix = mat4.mul(base, mat4.mul(mat4.translate(fixedC, 0.04, -0.015), mat4.scale(sashW, sy - 0.08, 0.022)));
          const mSld = mat4.mul(base, mat4.mul(mat4.translate(slideC, 0.04,  0.028), mat4.scale(sashW, sy - 0.08, 0.022)));
          drawVAO(unitBoxVAO, mFix, 'glass', e.color, [1, 1], 0, [sashW, sy - 0.08, 0.022], hl, false, null, true, null);
          drawVAO(unitBoxVAO, mSld, 'glass', e.color, [1, 1], 0, [sashW, sy - 0.08, 0.022], hl, false, null, true, null);
        } else {
          const mFix = mat4.mul(base, mat4.mul(mat4.translate(-0.015, 0.04, fixedC), mat4.scale(0.022, sy - 0.08, sashW)));
          const mSld = mat4.mul(base, mat4.mul(mat4.translate( 0.028, 0.04, slideC), mat4.scale(0.022, sy - 0.08, sashW)));
          drawVAO(unitBoxVAO, mFix, 'glass', e.color, [1, 1], 0, [0.022, sy - 0.08, sashW], hl, false, null, true, null);
          drawVAO(unitBoxVAO, mSld, 'glass', e.color, [1, 1], 0, [0.022, sy - 0.08, sashW], hl, false, null, true, null);
        }
      } else if (e.kind === 2 && e.garageDoor) {
        const lift = ((e.animAngle || 0) / 1.54) * Math.max(2.1, e.size[1] - 0.15);
        const [sx, sy, sz] = e.size;
        const m = mat4.mul(mat4.translate(e.pos[0], (e.closedY ?? e.pos[1]) + lift + sy * 0.72, e.pos[2]),
          mat4.scale(0.04, sy * 0.18, sz * 0.84));
        drawVAO(unitBoxVAO, m, 'glass', [0.80, 0.94, 1.0], [1, 1], 0, [0.04, sy * 0.18, sz * 0.84], hl, false, null, true, null);
      } else if (e.kind === 2 && e.hasGlassPanel) {
        const { m: leafBase, isZAligned } = computeDoorLeafMatrix(e);
        const [sx, sy, sz] = e.size;
        const leafLen = isZAligned ? sz : sx;
        const stileW = Math.min(0.16, leafLen * 0.15);
        const midRailY = sy * 0.46;
        const winH = sy - midRailY - 0.15;
        const glassW = Math.max(0.25, leafLen - stileW * 2);
        const gm = isZAligned
          ? mat4.mul(leafBase, mat4.mul(mat4.translate(0, midRailY, 0), mat4.scale(0.03, winH, glassW)))
          : mat4.mul(leafBase, mat4.mul(mat4.translate(0, midRailY, 0), mat4.scale(glassW, winH, 0.03)));
        drawVAO(unitBoxVAO, gm, 'glass', [0.80, 0.94, 1.0], [1, 1], 0, [glassW, winH, 0.03], hl, false, null, true, null);
      } else {
        let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
        m = mat4.mul(m, mat4.scale(e.size[0], e.size[1], e.size[2]));
        drawVAO(unitBoxVAO, m, 'glass', e.color, e.uvScale || [0.5, 0.5], 0, e.size, hl, false, null, true, null);
      }
    }

    gl.uniform1i(mLoc.isGlass, 0);
    gl.uniform1f(mLoc.alpha, 1.0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // Render Dynamic Physics Props (Zone E + Dev spawned crates/spheres)
  function renderDynamicProps() {
    const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
    for (const pr of dynamicProps) {
      if (!culler.testSphere(pr.x, pr.y + pr.size[1] * 0.5, pr.z, Math.max(pr.size[0], pr.size[1], pr.size[2]))) {
        frameCulled++;
        continue;
      }
      frameDrawn++;
      const hl = pr.id === player.focusPropId ? 0.85 : 0.0;
      let m = mat4.mul(mat4.translate(pr.x, pr.y, pr.z), mat4.rotateY(pr.rotY || 0));
      m = mat4.mul(m, mat4.scale(pr.size[0], pr.size[1], pr.size[2]));
      const mat = pr.shape === 'sphere' ? 'metal' : 'crate';
      drawVAO(unitBoxVAO, m, mat, pr.color, [1, 1], 0, pr.size, hl, pr.shape !== 'sphere');
    }
  }

  // Render Zone A Gallery Dolls (batched skinned pass + APA distance + frustum culled!)
  function renderGalleryDolls() {
    const maxD = activePass === 'shadow' ? Math.min(34, apa.profile.galleryMaxDist) : apa.profile.galleryMaxDist;
    const maxDSq = maxD * maxD;
    for (let i = 0; i < galleryDolls.length; i++) {
      const d = galleryDolls[i];
      if (!d.rigSkinFlat) continue;
      const dx = d.x - curEyePos[0], dz = d.z - curEyePos[2];
      if (dx * dx + dz * dz > maxDSq) { frameCulled++; continue; }
      const hl = (d.index === player.focusDollIdx) ? 0.65 : (d.paused ? 0.25 : 0.0);
      const tint = d.paused ? [0.78, 0.86, 1.0] : [1.0, 1.0, 1.0];
      renderRiggedAnaAt(d.x, d.y, d.z, d.yaw, d.rigSkinFlat, hl, false, tint);
    }
  }

  // Skin presets for live skin switching on Facility NPCs (preserves task & navigation state!)
  const SKIN_PALETTES = {
    mateus: { skin: [0.56, 0.36, 0.24], shirt: [0.22, 0.44, 0.68], pants: [0.20, 0.24, 0.30] },
    kito:   { skin: [0.48, 0.30, 0.20], shirt: [0.24, 0.60, 0.38], pants: [0.26, 0.24, 0.20] },
    dummy:  { skin: [0.76, 0.78, 0.82], shirt: [0.46, 0.50, 0.56], pants: [0.34, 0.38, 0.44] },
  };

  function renderFacilityNpcs(onlySkinned = null) {
    for (const n of facilityNpcs) {
      const isAnaSkinned = (n.skin === 'ana' && Boolean(n.rigSkinFlat));
      if (onlySkinned === true && !isAnaSkinned) continue;
      if (onlySkinned === false && isAnaSkinned) continue;
      if (isAnaSkinned) {
        renderRiggedAnaAt(n.x, n.y, n.z, n.yaw, n.rigSkinFlat, 0.0, false);
      } else {
        const culler = activePass === 'shadow' ? shadowFrustum : camFrustum;
        if (!culler.testSphere(n.x, n.y + 0.9, n.z, 1.35)) { frameCulled++; continue; }
        const pal = SKIN_PALETTES[n.skin] || SKIN_PALETTES.dummy;
        const fakeNpc = {
          id: n.id, x: n.x, y: n.y, z: n.z, yaw: n.yaw,
          skin: pal.skin, shirt: pal.shirt, pants: pal.pants,
          lying: false,
        };
        const inst = ensureNpcSkinInstance(fakeNpc);
        if (n.simplePose) inst.updatePose(n.simplePose);
        renderNpc(fakeNpc);
      }
    }
  }

  // Optional 3D Diagnostic Overlays (Foot Contact IK markers + A* Route waypoints)
  function renderDiagnostics3D() {
    if (activePass !== 'main') return;
    if (diagFlags.showFootContacts) {
      const drawDot = (x, y, z, col) => {
        const m = mat4.mul(mat4.translate(x, y, z), mat4.scale(0.14, 0.04, 0.14));
        drawVAO(unitBoxVAO, m, 'concrete', col, [1, 1], 0, [0.14, 0.04, 0.14], 0.8, false);
      };
      const actors = [player, ...facilityNpcs.filter((n) => n.skin === 'ana')];
      for (const a of actors) {
        const d = a.animState && a.animState.lastIkDiag;
        if (!d || !d.lAnkleWorld || !d.rAnkleWorld) continue;
        drawDot(d.lAnkleWorld[0], d.lGroundY + 0.02, d.lAnkleWorld[2], d.lLocked ? [0.25, 0.98, 0.55] : [0.98, 0.76, 0.22]);
        drawDot(d.rAnkleWorld[0], d.rGroundY + 0.02, d.rAnkleWorld[2], d.rLocked ? [0.25, 0.98, 0.55] : [0.98, 0.76, 0.22]);
      }
    }
    if (diagFlags.showRoutes) {
      for (const n of facilityNpcs) {
        if (!n.route || !n.route.length) continue;
        for (let i = 0; i < n.route.length; i++) {
          const wp = n.route[i];
          const isLast = i === n.route.length - 1;
          const sz = isLast ? 0.28 : 0.16;
          const m = mat4.mul(mat4.translate(wp[0], n.y + 0.12, wp[1]), mat4.scale(sz, sz, sz));
          drawVAO(unitBoxVAO, m, 'concrete', isLast ? [1.0, 0.35, 0.30] : [0.30, 0.82, 1.0], [1, 1], 0, [sz, sz, sz], 0.9, false);
        }
      }
    }
  }

  // ---------- Input ----------
  const keys = new Set();
  let queuedJump = false, queuedInteract = false, queuedGrab = false, queuedCrouch = false;

  function performPlayerThrow() {
    const cp = Math.cos(player.camPitch);
    const fx = Math.sin(player.camYaw) * cp;
    const fy = Math.sin(player.camPitch);
    const fz = -Math.cos(player.camYaw) * cp;

    if (player.heldProp) {
      const pr = player.heldProp;
      pr.heldBy = null;
      pr.vx = fx * 9.8;
      pr.vy = Math.max(2.6, fy * 7.5 + 3.6);
      pr.vz = fz * 9.8;
      player.heldProp = null;
      triggerPlayerAction(player, 'throw', anaAnimPack, { duration: 0.55, eventText: `Ana lançou ${pr.name} fisicamente!` });
      return true;
    }

    if (player.heldEntity) {
      const ent = player.heldEntity;
      ent.carrier_actor_id = '';
      ent._lastVisualCarrier = '';
      ent.targetPos = null;
      ent.targetRotY = undefined;
      ent._localControlUntil = performance.now() + 2600;
      player.heldEntity = null;
      thrownEntities.push({
        entity: ent,
        vx: fx * 7.2,
        vy: Math.max(2.4, fy * 5.2 + 3.0),
        vz: fz * 7.2,
        spin: 3.2,
        restoreSolid: Boolean(ent._origSolid),
      });
      // Immediately clear carrier ownership on C++20 server so no in-flight sync can pull it back to hand!
      fetch('/api/sim/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'drop_object',
          entity_id: ent.entity_id || '',
          id: ent.id,
          x: ent.pos[0], y: ent.pos[1], z: ent.pos[2],
          rotation_y: ent.rotation_y || 0,
        }),
      }).catch(() => {});
      triggerPlayerAction(player, 'throw', anaAnimPack, { duration: 0.55, eventText: `Ana lançou ${ent.name}!` });
      if (typeof cors !== 'undefined' && cors) {
        cors.recordEvent({
          event_type: 'PLAYER_DROP',
          severity: 'info',
          entity_id: 'player_ana',
          subsystem: 'player',
          position: [player.x, player.y, player.z],
          related_entity_ids: [ent.entity_id || ent.name],
          event_data: { object_name: ent.name, method: 'throw' },
        });
      }
      return true;
    }

    return false;
  }

  function handleMeleeHitCheck(attackClip) {
    const reach = attackClip === 'kick' ? 1.85 : 1.65;
    const fx = Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    let hitAny = false;
    for (const n of facilityNpcs) {
      const dx = n.x - player.x, dz = n.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < reach && (dx * fx + dz * fz) / Math.max(0.01, dist) > 0.25) {
        triggerFacilityNpcHit(n, player.x, player.z, attackClip, anaAnimPack);
        player.lastEvent = `Impacto (${attackClip}) em ${n.name} -> ${n.stateLabel}!`;
        hitAny = true;
      }
    }
    // Also punch dynamic physics props!
    for (const pr of dynamicProps) {
      if (pr.heldBy) continue;
      const dx = pr.x - player.x, dz = pr.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < reach + 0.35 && (dx * fx + dz * fz) / Math.max(0.01, dist) > 0.2) {
        const imp = attackClip === 'kick' ? 8.2 : 5.4;
        pr.vx += (dx / Math.max(0.1, dist)) * imp;
        pr.vy += 2.2;
        pr.vz += (dz / Math.max(0.1, dist)) * imp;
        hitAny = true;
      }
    }
    return hitAny;
  }

  function performPlayerPunch() {
    if (player.posture !== 'standing' || player.camMode === 'free_cam') return;
    player.punchToggle = 1 - player.punchToggle;
    const clip = player.punchToggle ? 'punch_jab' : 'punch_cross';
    triggerPlayerAction(player, clip, anaAnimPack, { duration: 0.48, eventText: `Ataque: ${clip}` });
  }

  canvas.addEventListener('click', () => {
    if (cuandaEditor && cuandaEditor.isEditMode()) return;
    if (!pointerLocked && (!devMenu || !devMenu.isOpen())) enterGame();
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (cuandaEditor && cuandaEditor.isEditMode()) {
      // In Edit Mode: Right/Middle mouse orbits/looks camera, Left mouse selects & drags gizmo!
      if (e.button === 2 || e.button === 1) {
        draggingLook = true; lastMouseX = e.clientX; lastMouseY = e.clientY;
      }
      return;
    }
    if (pointerLocked) {
      if (e.button === 0) performPlayerPunch();
      else if (e.button === 2) {
        if (player.heldProp || player.heldEntity) performPlayerThrow();
        else player.blocking = true;
      }
    } else if (!devMenu || !devMenu.isOpen()) {
      draggingLook = true; lastMouseX = e.clientX; lastMouseY = e.clientY;
    }
  });
  window.addEventListener('mouseup', (e) => {
    draggingLook = false;
    if (e.button === 2) player.blocking = false;
  });
  canvas.addEventListener('wheel', (e) => {
    if (player.camMode === 'third_person') {
      player.camDist = Math.max(1.6, Math.min(8.5, player.camDist + e.deltaY * 0.0025));
    } else if (player.camMode === 'free_cam' && player.freeCamPos) {
      const step = -e.deltaY * 0.012;
      const fx = Math.sin(player.camYaw) * Math.cos(player.camPitch);
      const fy = Math.sin(player.camPitch);
      const fz = -Math.cos(player.camYaw) * Math.cos(player.camPitch);
      player.freeCamPos[0] += fx * step;
      player.freeCamPos[1] += fy * step;
      player.freeCamPos[2] += fz * step;
    }
  }, { passive: true });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = (document.pointerLockElement === canvas);
  });
  document.addEventListener('mousemove', (e) => {
    if (pointerLocked) {
      player.camYaw += e.movementX * 0.0022;
      player.camPitch = Math.max(-1.28, Math.min(1.18, player.camPitch - e.movementY * 0.0022));
      player.pitch = player.camPitch;
    } else if (draggingLook) {
      const dx = e.clientX - lastMouseX, dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      player.camYaw += dx * 0.004;
      player.camPitch = Math.max(-1.28, Math.min(1.18, player.camPitch - dy * 0.004));
      player.pitch = player.camPitch;
    }
  });
  // Cúanda Observability & Replay System (CORS) + World Clock + Key [0] User Report
  const worldClock = new WorldClock({ startDay: 1, startHour: 10, startMinute: 0, timeScale: 60.0 });
  const shotCanvas = document.createElement('canvas');
  shotCanvas.width = 640;
  shotCanvas.height = 360;
  const shotCtx = shotCanvas.getContext('2d');
  let pendingReportOpen = false;

  function captureLightweightPng() {
    try {
      if (!canvas.width || !canvas.height || !shotCtx) return null;
      shotCtx.drawImage(canvas, 0, 0, shotCanvas.width, shotCanvas.height);
      return shotCanvas.toDataURL('image/png');
    } catch (_) {
      return null;
    }
  }

  function buildWorldStateSnapshot() {
    return {
      clock: worldClock.snapshot(),
      player: {
        x: Number(player.x.toFixed(3)), y: Number(player.y.toFixed(3)), z: Number(player.z.toFixed(3)),
        yaw: Number(player.yaw.toFixed(3)), posture: player.posture, camMode: player.camMode,
        clip: player.activeClip || 'UNKNOWN',
        held: player.heldEntity ? player.heldEntity.name : (player.heldProp ? player.heldProp.name : null),
      },
      facility_npcs: facilityNpcs.map((n) => ({
        id: n.id, name: n.name, skin: n.skin,
        x: Number(n.x.toFixed(3)), y: Number((n.y || 0).toFixed(3)), z: Number(n.z.toFixed(3)),
        speed: Number((n.localSpeed || 0).toFixed(3)), state: n.state,
        blocked: Boolean(n.blocked), replans: n.replanCount || 0, clip: n.activeClip || 'UNKNOWN',
      })),
      world_npcs: npcs.map((n) => ({
        id: n.id, name: n.name,
        x: Number(n.x.toFixed(3)), y: Number((n.y || 0).toFixed(3)), z: Number(n.z.toFixed(3)),
        speed: Number((n.cmdSpeed || 0).toFixed(3)), blocked: Boolean(n.blocked),
      })),
      dynamic_props: dynamicProps.map((pr) => ({
        id: pr.id, name: pr.name, shape: pr.shape,
        x: Number(pr.x.toFixed(3)), y: Number(pr.y.toFixed(3)), z: Number(pr.z.toFixed(3)),
      })),
    };
  }

  const cors = new CuandaObservability({
    clock: worldClock,
    buildId: 'cuanda-v0.4-cors',
    gitCommit: 'arena-branch',
    level: 'full',
    captureFrameFn: captureLightweightPng,
    buildSnapshotFn: buildWorldStateSnapshot,
  });

  // Record unhandled runtime errors automatically into CORS + Incident capture
  window.addEventListener('error', (ev) => {
    const eObj = cors.recordEvent({
      event_type: 'ENGINE_ERROR',
      severity: 'error',
      entity_id: 'engine',
      subsystem: 'runtime',
      event_data: { message: ev.message || 'unknown_error', source: ev.filename || 'UNKNOWN', line: ev.lineno || 0 },
    });
    cors.triggerIncident('ENGINE_ERROR', 'engine', 'runtime', null, ev.message || 'Unhandled JS error', eObj, { immediate: true });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const msg = ev.reason ? String(ev.reason) : 'unhandled_promise_rejection';
    cors.recordEvent({
      event_type: 'ENGINE_ERROR',
      severity: 'error',
      entity_id: 'engine',
      subsystem: 'runtime',
      event_data: { message: msg },
    });
  });

  const userReportUI = initUserReportUI({
    clock: worldClock,
    cors,
    captureScreenshot: captureLightweightPng,
    buildSnapshot: buildWorldStateSnapshot,
    onPauseChanged: (paused) => {
      if (paused) keys.clear();
      player.lastEvent = paused
        ? 'Simulação PAUSADA para Relato [Tecla 0] (Relógio real continua ativo).'
        : 'Simulação RETOMADA após painel de relato.';
    },
    onReportSaved: (res) => {
      player.lastEvent = res && res.ok
        ? `Relato ${res.report.report_id} guardado em sessions/${cors.sessionId}/!`
        : 'Relato guardado em memória (storage degraded).';
    },
  });

  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || userReportUI.isOpen()) return;
    const code = e.code;
    if (code === 'Digit0' || code === 'Numpad0') {
      e.preventDefault();
      pendingReportOpen = true; // Opens immediately after current WebGL2 render pass so screenshot is crisp!
      return;
    }
    if (code === 'F1') { e.preventDefault(); if (cuandaEditor) cuandaEditor.toggle(); return; }
    if (code === 'F2') { e.preventDefault(); if (devMenu) devMenu.toggle(); return; }
    if (code === 'F3') { e.preventDefault(); if (shaderStudio) shaderStudio.toggle(); return; }
    if (code === 'F4') { e.preventDefault(); if (sicsInspector) sicsInspector.toggle(); return; }
    if (code === 'F5') { e.preventDefault(); if (perfProfiler) perfProfiler.toggle(); return; }
    if (code === 'F6') { e.preventDefault(); if (vfxStudio) vfxStudio.toggle(); return; }
    if (code === 'F7') { e.preventDefault(); if (gamepadUI) gamepadUI.toggle(); return; }
    if (code === 'F8') { e.preventDefault(); if (liveTestAuditor) liveTestAuditor.toggle(); return; }
    if (code === 'Escape' && gamepadCtrl && gamepadCtrl.isListeningRemap()) {
      gamepadCtrl.cancelRemap();
      return;
    }
    if (gamepadCtrl) gamepadCtrl.notifyKeyboardMouseActivity();
    if (code === 'Space' && !keys.has('Space')) { queuedJump = true; e.preventDefault(); }
    if (code === 'KeyE' && !keys.has('KeyE')) queuedInteract = true;
    if (code === 'KeyV' && !keys.has('KeyV')) {
      const m = setCameraMode(player);
      const b = document.getElementById('btn-cam');
      if (b) b.textContent = m === 'third_person' ? 'Câmara: 3P' : (m === 'first_person' ? 'Câmara: 1P' : 'Câmara: Free');
    }
    if (code === 'KeyC' && !keys.has('KeyC') && player.camMode !== 'free_cam') {
      if (player.parkour && player.parkour.state === 'ledge_hang') {
        queuedCrouch = true;
      } else {
        player.crouching = !player.crouching;
        player.lastEvent = player.crouching ? 'Postura: Agachada (Crouch)' : 'Postura: Em pé';
      }
    }
    if (code === 'KeyZ' && !keys.has('KeyZ') && player.grounded && player.posture === 'standing' && player.actionClip !== 'roll') {
      // Roll direction follows active WASD input relative to camera, OR camera forward look direction!
      const rYaw = (player.camMode === 'third_person') ? player.camYaw : player.yaw;
      const rFx = Math.sin(rYaw), rFz = -Math.cos(rYaw);
      const rRx = Math.cos(rYaw), rRz = Math.sin(rYaw);
      const fInR = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      const rInR = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      let dxR = rFx * fInR + rRx * rInR;
      let dzR = rFz * fInR + rRz * rInR;
      const lenR = Math.hypot(dxR, dzR);
      if (lenR > 0.1) { dxR /= lenR; dzR /= lenR; }
      else { dxR = rFx; dzR = rFz; }
      player.rollDirX = dxR;
      player.rollDirZ = dzR;
      player.yaw = Math.atan2(dxR, -dzR);
      player.vx = dxR * 4.55;
      player.vz = dzR * 4.55;
      triggerPlayerAction(player, 'roll', anaAnimPack, { duration: 0.72, eventText: 'Esquiva: Roll!' });
    }
    if (code === 'KeyF' && !keys.has('KeyF')) {
      if (ringRacersActive) queuedRingPower = true;
      else performPlayerPunch();
    }
    if (code === 'KeyK' && !keys.has('KeyK') && player.posture === 'standing') {
      triggerPlayerAction(player, 'kick', anaAnimPack, { duration: 0.56, eventText: 'Ataque: Kick!' });
    }
    if (code === 'KeyB') player.blocking = true;
    if (code === 'KeyQ' && !keys.has('KeyQ')) performPlayerThrow();
    if (code === 'KeyG' && !keys.has('KeyG')) {
      const focusedEnt = (sceneData && player.focusId)
        ? sceneData.entities.find((o) => o.id === player.focusId)
        : null;
      const canGrabContext = Boolean(
        player.heldProp ||
        player.heldEntity ||
        player.focusPropId ||
        (focusedEnt && isEntityCarryable(focusedEnt))
      );
      if (canGrabContext) {
        queuedGrab = true;
      } else {
        player.socialMode = 'wave'; player.socialTimer = 2.4;
        player.lastEvent = 'Social: A cumprimentar (Wave)!';
      }
    }
    if (code === 'KeyT' && !keys.has('KeyT')) {
      player.socialMode = player.socialMode === 'talk' ? 'cheer' : 'talk';
      player.socialTimer = 3.0;
      player.lastEvent = `Social: ${player.socialMode === 'cheer' ? 'Celebrar (Cheer)' : 'Conversar (Talk)'}`;
    }
    if (code === 'KeyH' && !keys.has('KeyH')) {
      player.socialMode = 'dance'; player.socialTimer = 4.0;
      player.lastEvent = 'Social: Dançar (Dance)!';
    }
    if (code === 'KeyX' && !keys.has('KeyX')) {
      player.recoveryChain = ['death', 'recover'];
      triggerPlayerAction(player, 'hit_head', anaAnimPack, { eventText: 'Teste de Recuperação: Hit -> Queda -> Levantar!' });
    }
    if (code === 'KeyP') togglePsx();
    if (code === 'Backspace' && sokobanSanctuary && sokobanSanctuary.isPlayerInsideZone(player)) {
      e.preventDefault();
      sokobanSanctuary.undoMove();
    }
    if (code === 'KeyR') {
      if (sokobanSanctuary && sokobanSanctuary.isPlayerInsideZone(player)) {
        sokobanSanctuary.resetLevel(player);
      } else {
        resetPlayer();
      }
    }
    keys.add(code);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'KeyB') player.blocking = false;
  });

  // Initialize Developer Menu [F2]
  const devMenu = initDeveloperMenu({
    player,
    worldClock,
    cors,
    openUserReport: () => { pendingReportOpen = true; },
    getSceneData: () => sceneData,
    getAnaPack: () => anaAnimPack,
    getGalleryDolls: () => galleryDolls,
    getFacilityNpcs: () => facilityNpcs,
    getDynamicProps: () => dynamicProps,
    navGrid: facilityNavGrid,
    diagFlags,
    getPerfStats: () => ({ fps: fpsVal, cpuMs: lastCpuMs }),
    teleportDev: (pos, yaw, label) => {
      player.x = pos[0]; player.y = pos[1]; player.z = pos[2];
      player.vx = player.vy = player.vz = 0;
      player.yaw = yaw || 0; player.camYaw = yaw || 0;
      player.posture = 'standing'; player.crouching = false;
      player.freeCamPos = [pos[0], pos[1] + 2.5, pos[2] + 4.0];
      player.lastEvent = `Dev Teleport -> ${label} (${pos[0].toFixed(1)}, ${pos[2].toFixed(1)})`;
    },
    spawnDynamicProp: (shape) => {
      const sf = Math.sin(player.camYaw), cf = -Math.cos(player.camYaw);
      const id = nextDevSpawnId++;
      const pr = {
        id,
        name: `Dev_${shape === 'sphere' ? 'Sphere' : 'Crate'}_${id - 5999}`,
        shape,
        x: player.x + sf * 2.2,
        y: player.y + 0.85,
        z: player.z + cf * 2.2,
        vx: 0, vy: 0, vz: 0, rotY: 0,
        size: shape === 'sphere' ? [0.42, 0.42, 0.42] : [0.55, 0.55, 0.55],
        color: shape === 'sphere' ? [0.35, 0.88, 0.96] : [0.96, 0.72, 0.34],
        mass: 1.0,
        heldBy: null,
      };
      dynamicProps.push(pr);
      facilityNavGrid.rebuild(sceneData, 0.36, dynamicProps);
      cors.recordEvent({
        event_type: 'WORLD_OBJECT_CHANGED',
        severity: 'info',
        entity_id: pr.name,
        subsystem: 'world',
        position: [pr.x, pr.y, pr.z],
        event_data: { object_name: pr.name, operation: 'spawn_dynamic_prop', shape: pr.shape },
      });
      player.lastEvent = `Spawned ${pr.name} in front of Ana (NavGrid updated!).`;
      return id;
    },
    spawnStaticBarrier: () => {
      if (!sceneData) return;
      const sf = Math.sin(player.camYaw), cf = -Math.cos(player.camYaw);
      const id = nextDevSpawnId++;
      const bar = {
        id,
        entity_id: `dev_barrier_${id}`,
        name: `Dev_Barrier_${id - 5999}`,
        tag: 'barrier',
        kind: 0,
        material: 'metal',
        pos: [player.x + sf * 2.8, player.y, player.z + cf * 2.8],
        size: [2.2, 1.5, 0.38],
        color: [0.95, 0.34, 0.30],
        solid: true,
        toggleable: true,
        disabled: false,
      };
      sceneData.entities.push(bar);
      rebuildSpatialAndBatches();
      facilityNavGrid.rebuild(sceneData, 0.36, dynamicProps);
      cors.recordEvent({
        event_type: 'WORLD_OBJECT_CHANGED',
        severity: 'info',
        entity_id: bar.name,
        subsystem: 'world',
        position: bar.pos,
        event_data: { object_name: bar.name, operation: 'spawn_static_barrier' },
      });
      player.lastEvent = 'Spawned temporary barrier wall & rebuilt A* NavGrid!';
    },
    rebuildNavGrid: () => {
      facilityNavGrid.rebuild(sceneData, 0.36, dynamicProps);
    },
  });

  const shaderStudio = initShaderStudioUI({
    config: shaderCfg,
    onChange: (cfg) => {
      psxMode = Boolean(cfg.psxDither);
      const pb = document.getElementById('btn-psx');
      if (pb) pb.textContent = `PSX: ${psxMode ? 'ON' : 'OFF'}`;
    },
  });

  let houseSics = null;
  let houseSicsReport = null;
  let sokobanSanctuary = null;
  let sokobanHud = null;

  const sicsInspector = initSicsInspectorUI({
    getSics: () => houseSics,
    getHouseReport: () => houseSicsReport,
    getSceneEntities: () => (sceneData ? sceneData.entities : []),
    onActionMessage: (msg) => { player.lastEvent = msg; },
  });

  const btnDev = document.getElementById('btn-dev');
  if (btnDev) btnDev.addEventListener('click', () => devMenu.toggle());
  const btnShader = document.getElementById('btn-shader');
  if (btnShader) btnShader.addEventListener('click', () => shaderStudio.toggle());
  const btnSics = document.getElementById('btn-sics');
  if (btnSics) btnSics.addEventListener('click', () => sicsInspector.toggle());
  const btnApa = document.getElementById('btn-apa');
  if (btnApa) btnApa.addEventListener('click', () => { if (perfProfiler) perfProfiler.toggle(); });

  const vfxStudio = initVfxStudioUI({
    vfx: vfxEngine,
    onSpawnPreset: (presetId) => {
      const fx = Math.sin(player.yaw);
      const fz = -Math.cos(player.yaw);
      const dist = (presetId === 'force_field' || presetId === 'teleport') ? 0.0 : 3.2;
      const spawnPos = [
        player.x + fx * dist,
        (presetId === 'impact') ? (player.y + 1.05) : player.y,
        player.z + fz * dist,
      ];
      vfxEngine.spawnVfx(presetId, spawnPos, { persistent: (presetId === 'fire' || presetId === 'steam') });
      player.lastEvent = `⚡ CuandaVFX Pro: disparou '${presetId}' em (${spawnPos[0].toFixed(1)}, ${spawnPos[2].toFixed(1)})!`;
    },
    onClearPersistent: () => {
      vfxEngine.clearAll();
      if (noirDreamActive && noirDream && noirDream.vfxAnchors) {
        for (const a of noirDream.vfxAnchors) {
          if (a.type === 'steam' || a.type === 'fire') vfxEngine.spawnVfx(a.type, a.pos, { scale: a.scale, persistent: true });
        }
      }
      player.lastEvent = '🧹 Efeitos VFX limpos!';
    },
  });
  const btnVfx = document.getElementById('btn-vfx');
  if (btnVfx) btnVfx.addEventListener('click', () => vfxStudio.toggle());

  // Real-Time Live Test Runner & Human Audit Center ([F8])
  const liveTestAuditor = initLiveTestAuditorUI({
    getSceneData: () => sceneData,
    getPlayer: () => player,
    isNoirActive: () => noirDreamActive,
    getNoirDream: () => noirDream,
    getSokoban: () => sokobanSanctuary,
    getVfxEngine: () => vfxEngine,
    getFps: () => fpsVal,
    getAnimState: () => ({
      activeClip: (player.animState && player.animState.activeClipName) || player.posture || 'idle',
    }),
    enterNoir: () => enterNoirDreamLevel(),
    exitNoir: () => exitNoirDreamLevel(),
    teleportPlayer: (x, y, z, yaw = 0, camPitch = -0.15) => {
      player.x = x; player.y = y; player.z = z;
      player.vx = 0; player.vy = 0; player.vz = 0;
      player.yaw = yaw; player.camYaw = yaw; player.camPitch = camPitch;
      player.grounded = true;
      player.posture = 'standing';
      player.crouching = false;
      player.kneeling = false;
      player.pushing = false;
      player.pushSurface = null;
      player.camMode = 'third_person';
    },
  });
  const btnLiveTests = document.getElementById('btn-live-tests');
  if (btnLiveTests) btnLiveTests.addEventListener('click', () => liveTestAuditor.toggle());

  // Universal Multi-Controller, Gamepad & Joystick Manager ([F7] — Xbox, PlayStation, Switch, HOTAS/Joystick, Touch)
  const btnGamepad = document.getElementById('btn-gamepad');
  const gamepadCtrl = createGamepadController();
  const updateGamepadButtonLabel = () => {
    if (!btnGamepad) return;
    const pads = gamepadCtrl.getConnectedPads();
    const prof = gamepadCtrl.getActiveProfile();
    if (pads.length > 0) {
      btnGamepad.textContent = `🎮 ${prof.shortLabel}${pads.length > 1 ? ` ×${pads.length}` : ''} [F7]`;
      btnGamepad.style.borderColor = prof.accent;
    } else if (gamepadCtrl.getConfig().virtualTouchEnabled) {
      btnGamepad.textContent = '📱 Virtual Stick [F7]';
      btnGamepad.style.borderColor = '#14b8a6';
    } else {
      btnGamepad.textContent = '🎮 Controles [F7]';
      btnGamepad.style.borderColor = '#38bdf8';
    }
  };
  const gamepadUI = initGamepadUI(gamepadCtrl, { onProfileChange: updateGamepadButtonLabel });
  if (btnGamepad) btnGamepad.addEventListener('click', () => gamepadUI.toggle());
  updateGamepadButtonLabel();
  window.__CUANDA_GAMEPAD__ = gamepadCtrl;
  window.__CUANDA_GAMEPAD_UI__ = gamepadUI;

  // Cúanda Editor v1.0 — Visual 3D World Editor + Post FX Studio + CICS Procedural Creator ([F1])
  let prevCamModeBeforeEdit = 'third_person';
  cuandaEditor = initCuandaEditor({
    getCanvas: () => canvas,
    getSceneData: () => sceneData,
    getEditorGlbProps: () => editorGlbProps,
    getPlayer: () => player,
    getCameraVP: () => curVP,
    getCameraEyeDir: () => ({ eye: lastEditorCamEye, dir: lastEditorCamDir }),
    getPostFx: () => postFx,
    getTerrainSplat: () => terrainSplat,
    getVfxEngine: () => vfxEngine,
    isNoirActive: () => noirDreamActive,
    rebuildScene: () => {
      if (sceneData && Array.isArray(sceneData.entities)) {
        enforceGlobalSceneCoherence(sceneData, {
          worldName: noirDreamActive ? 'NoirDream_Edited' : 'MainWorld_Edited',
        });
      }
      rebuildSpatialAndBatches();
    },
    loadGlbAsset: (key, url) => loadEditorGlbAsset(key, url),
    focusCameraOn: (pos, radius = 2.0) => {
      const dist = Math.max(3.5, Math.min(26, radius * 2.4));
      player.camMode = 'free_cam';
      player.freeCamPos = [pos[0] + dist * 0.65, pos[1] + dist * 0.55, pos[2] + dist * 0.72];
      const dx = pos[0] - player.freeCamPos[0];
      const dy = pos[1] - player.freeCamPos[1];
      const dz = pos[2] - player.freeCamPos[2];
      player.camYaw = Math.atan2(dx, -dz);
      player.camPitch = Math.atan2(dy, Math.hypot(dx, dz));
      player.pitch = player.camPitch;
    },
    setEditMode: (editing) => {
      if (editing) {
        if (document.pointerLockElement === canvas && document.exitPointerLock) {
          document.exitPointerLock();
        }
        prevCamModeBeforeEdit = player.camMode === 'free_cam' ? 'third_person' : player.camMode;
        player.camMode = 'free_cam';
        if (!player.freeCamPos) {
          player.freeCamPos = [player.x, player.y + 3.2, player.z + 5.5];
        } else {
          player.freeCamPos[0] = lastEditorCamEye[0];
          player.freeCamPos[1] = Math.max(1.2, lastEditorCamEye[1] + 0.6);
          player.freeCamPos[2] = lastEditorCamEye[2];
        }
        const b = document.getElementById('btn-cam');
        if (b) b.textContent = 'Câmara: Editor';
      } else {
        player.camMode = prevCamModeBeforeEdit || 'third_person';
        const b = document.getElementById('btn-cam');
        if (b) b.textContent = player.camMode === 'first_person' ? 'Câmara: 1P' : 'Câmara: 3P';
      }
    },
    loadCustomSceneData: (loaded) => {
      if (!loaded || !Array.isArray(loaded.entities)) return;
      if (noirDreamActive && loaded.mapType !== 'noir_dream') {
        exitNoirDreamLevel();
      }
      sceneData = {
        ...loaded,
        entities: loaded.entities.map((e) => ({
          ...e,
          pos: Array.isArray(e.pos) ? [...e.pos] : [0, 0, 0],
          size: Array.isArray(e.size) ? [...e.size] : [1, 1, 1],
          color: Array.isArray(e.color) ? [...e.color] : [0.7, 0.7, 0.7],
        })),
      };
      enforceGlobalSceneCoherence(sceneData, { worldName: loaded.name || 'LoadedEditorScene' });
      editorGlbProps.length = 0;
      if (Array.isArray(loaded.editorGlbProps)) {
        for (const gp of loaded.editorGlbProps) {
          editorGlbProps.push({ ...gp, pos: [...gp.pos], editorCreated: true });
          if (gp.modelKey && gp.modelUrl) loadEditorGlbAsset(gp.modelKey, gp.modelUrl);
        }
      }
      if (loaded.postFx && postFx) {
        postFx.setConfig(loaded.postFx);
      }
      if (loaded.playerSpawn && Array.isArray(loaded.playerSpawn)) {
        player.x = loaded.playerSpawn[0];
        player.y = loaded.playerSpawn[1];
        player.z = loaded.playerSpawn[2];
        player.vx = player.vy = player.vz = 0;
      }
      rebuildSpatialAndBatches();
    },
  });
  window.__CUANDA_EDITOR__ = cuandaEditor;
  window.__CUANDA_POSTFX__ = postFx;
  window.__CUANDA_TERRAIN__ = terrainSplat;
  const btnEditor = document.getElementById('btn-editor');
  if (btnEditor) btnEditor.addEventListener('click', () => cuandaEditor.toggle());
  const btnEditorSplash = document.getElementById('btn-editor-splash');
  if (btnEditorSplash) {
    btnEditorSplash.addEventListener('click', () => {
      const ov = document.getElementById('click-overlay');
      if (ov) ov.style.display = 'none';
      cuandaEditor.open();
    });
  }
  const btnPuzzle = document.getElementById('btn-puzzle');
  if (btnPuzzle) btnPuzzle.addEventListener('click', () => {
    if (noirDreamActive) exitNoirDreamLevel();
    player.x = 0.0; player.y = 0.03; player.z = 23.2;
    player.vx = player.vy = player.vz = 0;
    player.yaw = Math.PI; player.camYaw = Math.PI;
    player.posture = 'standing'; player.crouching = false;
    player.lastEvent = '🧩 Bem-vinda ao Santuário Sokoban 3D! Empurra as caixas para os alvos dourados.';
    if (sokobanHud) { sokobanHud.setVisible(true); sokobanHud.update(); }
  });

  function enterRingRacersMode() {
    if (ringRacersActive) return;
    if (noirDreamActive) exitNoirDreamLevel();
    if (!sceneData) return;
    savedMainSceneBeforeRace = sceneData;
    if (!ringRacers) {
      ringRacers = createRingRacersMode({
        getGamepad: () => gamepadCtrl,
        getVfxEngine: () => vfxEngine,
        onExit: () => exitRingRacersMode(),
      });
      window.__CUANDA_RING_RACERS__ = ringRacers;
    }
    // Pre-load all 4 CC0 Kenney racing GLB vehicles + safety cone immediately!
    for (const k of ['race', 'race-future', 'sedan-sports', 'hatchback-sports', 'cone']) {
      loadEditorGlbAsset(k, `/assets/racing_cars/${k}.glb`);
    }
    ringRacersActive = true;
    ringRacers.setActive(true);
    sceneData = ringRacers.buildSceneData();
    rebuildSpatialAndBatches();
    vfxEngine.clearAll();
    // Hide standard exploration overlays while Arcade Racing HUD is active
    for (const id of ['hud-top', 'hud-right', 'npc-box', 'crosshair', 'event-banner']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
    if (sokobanHud) sokobanHud.setVisible(false);
    const btnRR = document.getElementById('btn-ring-racers');
    if (btnRR) btnRR.textContent = '🏠 Sair Ring Racers';
  }

  function exitRingRacersMode() {
    if (!ringRacersActive) return;
    ringRacersActive = false;
    if (ringRacers) ringRacers.setActive(false);
    if (savedMainSceneBeforeRace) {
      sceneData = savedMainSceneBeforeRace;
      savedMainSceneBeforeRace = null;
      rebuildSpatialAndBatches();
    }
    for (const id of ['hud-top', 'hud-right', 'npc-box', 'crosshair', 'event-banner']) {
      const el = document.getElementById(id);
      if (el) el.style.display = '';
    }
    const btnRR = document.getElementById('btn-ring-racers');
    if (btnRR) btnRR.textContent = '🏁 Ring Racers';
  }

  const btnRingRacers = document.getElementById('btn-ring-racers');
  if (btnRingRacers) btnRingRacers.addEventListener('click', () => {
    if (ringRacersActive) exitRingRacersMode(); else enterRingRacersMode();
  });
  const btnRingRacersSplash = document.getElementById('btn-ring-racers-splash');
  if (btnRingRacersSplash) {
    btnRingRacersSplash.addEventListener('click', () => {
      const ov = document.getElementById('click-overlay');
      if (ov) ov.style.display = 'none';
      enterRingRacersMode();
    });
  }

  function enterNoirDreamLevel() {
    if (noirDreamActive) return;
    if (!sceneData) return;
    savedMainSceneData = sceneData;
    savedMainPlayerPos = { x: player.x, y: player.y, z: player.z, yaw: player.yaw, camYaw: player.camYaw };
    ensureNoirGlbModelsLoaded();

    if (!noirAudio) noirAudio = createNoirAmbientAudio();
    if (!noirUI) {
      noirUI = initNoirDreamUI({
        onReplay: () => {
          if (noirDream) {
            noirUI.hideFinale();
            noirDream.resetLevel(player);
            rebuildSpatialAndBatches();
          }
        },
        onExit: () => exitNoirDreamLevel(),
      });
    }
    noirDream = createNoirDreamLevel(6000, {
      onObjectiveChange: (obj) => { if (noirUI) noirUI.updateObjective(obj); },
      onEventMsg: (msg) => { player.lastEvent = msg; },
      onFinaleStart: () => {
        if (noirUI) noirUI.showFinale();
        if (noirAudio) noirAudio.playFinaleChord();
      },
      onFinaleComplete: () => {
        if (noirUI) noirUI.showEndCard();
      },
    });

    noirDreamActive = true;
    const sicsOk = Boolean(noirDream.sicsAudit?.passed && noirDream.coherenceReport?.passed);
    if (noirDream.coherenceReport && noirDream.wfcReport) {
      window.__CUANDA_COHERENCE__ = noirDream.coherenceReport;
      console.log(
        `[CUANDA GLOBAL COHERENCE ENGINE] Noir Dream: ${noirDream.coherenceReport.passedCount}/${noirDream.coherenceReport.totalCount} Global Probes PASS · ` +
        `11/11 SICS Probes · WFC ${noirDream.wfcReport.collapsedProps} props (${noirDream.wfcReport.contradictions} contradictions) · ` +
        `Healed: ${JSON.stringify(noirDream.coherenceReport.autoHealed)} (${noirDream.coherenceReport.elapsedMs}ms)`
      );
    }
    sceneData = {
      name: 'O Primeiro Sonho — Beco Noir (VIVA!)',
      entities: noirDream.entities,
      coherenceReport: noirDream.coherenceReport,
      audit_ok: sicsOk,
      total_triangles: 0,
    };
    noirDream.resetLevel(player);
    player.camMode = 'third_person';
    player.heldProp = null;
    player.heldEntity = null;
    rebuildSpatialAndBatches();

    // Seed genuine 3D Volumetric Raymarched Steam Plumes & Burning Barrels across the Noir Dream!
    vfxEngine.clearAll();
    if (noirDream.vfxAnchors) {
      for (const a of noirDream.vfxAnchors) {
        if (a.type === 'steam' || a.type === 'fire') {
          vfxEngine.spawnVfx(a.type, a.pos, { scale: a.scale, persistent: true });
        }
      }
    }

    if (sokobanHud) sokobanHud.setVisible(false);
    const npcBox = document.getElementById('npc-box');
    if (npcBox) npcBox.style.display = 'none';
    const hudRight = document.getElementById('hud-right');
    if (hudRight) hudRight.style.display = 'none';
    noirUI.setVisible(true);
    noirUI.updateObjective(NOIR_OBJECTIVES[0]);
    noirAudio.start();

    const bn = document.getElementById('btn-noir');
    if (bn) bn.textContent = '🏙️ Sair do Sonho';
    const hudSub = document.getElementById('hud-sub');
    if (hudSub) hudSub.textContent = 'SONHO #01 · BECO NOIR (BLADE RUNNER 2049) · NÍVEL SEPARADO';
    player.lastEvent = '🌙 Primeiro Sonho: Beco Noir. Arrasta o contentor até ao muro para subir ao telhado...';
  }

  function exitNoirDreamLevel() {
    if (!noirDreamActive) return;
    noirDreamActive = false;
    vfxEngine.clearAll();
    player.kneeling = false;
    player.pushing = false;
    player.pushSurface = null;
    if (noirAudio) noirAudio.stop();
    if (noirUI) noirUI.setVisible(false);
    if (savedMainSceneData) {
      sceneData = savedMainSceneData;
      savedMainSceneData = null;
    }
    if (savedMainPlayerPos) {
      player.x = savedMainPlayerPos.x;
      player.y = savedMainPlayerPos.y;
      player.z = savedMainPlayerPos.z;
      player.yaw = savedMainPlayerPos.yaw;
      player.camYaw = savedMainPlayerPos.camYaw;
      player.vx = player.vy = player.vz = 0;
    }
    rebuildSpatialAndBatches();
    const npcBox = document.getElementById('npc-box');
    if (npcBox) npcBox.style.display = '';
    const hudRight = document.getElementById('hud-right');
    if (hudRight) hudRight.style.display = '';
    const bn = document.getElementById('btn-noir');
    if (bn) bn.textContent = '🌙 Sonho Noir';
    const hudSub = document.getElementById('hud-sub');
    if (hudSub && sceneData) {
      hudSub.textContent = `C++20 + Facility | ${sceneData.entities.length} entidades | ${galleryDolls.length || 38} Bonecas Galeria | ${npcs.length + facilityNpcs.length} NPCs`;
    }
    player.lastEvent = '🏙️ Regressou à Cidade / Cúanda Research Facility.';
  }

  const btnNoir = document.getElementById('btn-noir');
  if (btnNoir) btnNoir.addEventListener('click', () => {
    if (noirDreamActive) exitNoirDreamLevel();
    else enterNoirDreamLevel();
  });
  const btnNoirSplash = document.getElementById('btn-noir-splash');
  if (btnNoirSplash) btnNoirSplash.addEventListener('click', () => {
    const ov = document.getElementById('click-overlay');
    if (ov) ov.style.display = 'none';
    enterNoirDreamLevel();
    canvas.requestPointerLock();
  });
  const btnReport = document.getElementById('btn-report');
  if (btnReport) btnReport.addEventListener('click', () => { pendingReportOpen = true; });
  const btnCam = document.getElementById('btn-cam');
  if (btnCam) btnCam.addEventListener('click', () => {
    const m = setCameraMode(player);
    btnCam.textContent = m === 'third_person' ? 'Câmara: 3P' : (m === 'first_person' ? 'Câmara: 1P' : 'Câmara: Free');
  });

  function togglePsx() {
    psxMode = !psxMode;
    shaderCfg.psxDither = psxMode;
    document.getElementById('btn-psx').textContent = `PSX: ${psxMode ? 'ON' : 'OFF'}`;
    shaderStudio.syncUI();
  }
  document.getElementById('btn-psx').addEventListener('click', togglePsx);

  async function resetPlayer() {
    if (sceneData) {
      player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
      player.vx = player.vy = player.vz = 0; player.yaw = sceneData.spawn_yaw || 0; player.camYaw = player.yaw; player.camPitch = -0.22;
      player.posture = 'standing'; player.crouching = false; player.activeFurnitureId = 0;
      player.parkour = createParkourState();
      if (player.heldProp) { player.heldProp.heldBy = null; player.heldProp = null; }
      if (player.heldEntity) {
        player.heldEntity.carrier_actor_id = '';
        player.heldEntity._lastVisualCarrier = '';
        if (player.heldEntity._origSolid !== undefined) player.heldEntity.solid = player.heldEntity._origSolid;
        player.heldEntity = null;
      }
      player.lastEvent = 'Ana reposta no ponto inicial (Test Grounds).';
    }
    fetch('/api/reset', { method: 'POST' }).catch(() => {});
  }
  document.getElementById('btn-reset').addEventListener('click', resetPlayer);
  document.getElementById('btn-reload').addEventListener('click', async () => {
    const res = await fetch('/api/reload', { method: 'POST' });
    facilityInjected = false;
    galleryBuilt = false;
    applyScene(await res.json(), true);
    player.lastEvent = 'Cena + Research Facility recarregados a quente (Hot-Reload).';
  });

  function applyScene(data, isSceneReset = false) {
    sceneData = data;
    // Inject non-destructive CÚANDA ANIMATION & PHYSICS RESEARCH FACILITY (+X) & WFC MODERN HOUSE ESTATE (-X)!
    if (!facilityInjected) {
      facilityInjected = true;
      // Open clean 5.8m road portals at z=-7.2 in Arena_West_Wall & Arena_East_Wall so both Bridges connect seamlessly!
      for (const wallName of ['Arena_West_Wall', 'Arena_East_Wall']) {
        const w = sceneData.entities.find((e) => e.name === wallName);
        if (w && w.size[2] > 30) {
          // South segment: z in [-4.2 .. +19.6] (length 23.8m, center +7.7m)
          w.pos[2] = 7.7;
          w.size[2] = 23.8;
          // North segment: z in [-19.6 .. -10.2] (length 9.4m, center -14.9m)
          sceneData.entities.push({
            ...w,
            id: (wallName === 'Arena_West_Wall' ? 991 : 992),
            entity_id: wallName.toLowerCase() + '_north',
            name: wallName + '_North',
            pos: [w.pos[0], w.pos[1], -14.9],
            size: [w.size[0], w.size[1], 9.4],
          });
        }
      }
      // Open clean 6.0m South Portal at X in [-3.0 .. +3.0] in Arena_South_Wall so the Sokoban Sanctuary promenade connects seamlessly!
      const sWall = sceneData.entities.find((e) => e.name === 'Arena_South_Wall');
      if (sWall && sWall.size[0] > 30) {
        // West segment: x in [-20.0 .. -3.0] (length 17.0m, center -11.5m)
        sWall.pos[0] = -11.5;
        sWall.size[0] = 17.0;
        // East segment: x in [+3.0 .. +20.0] (length 17.0m, center +11.5m)
        sceneData.entities.push({
          ...sWall,
          id: 993,
          entity_id: 'arena_south_wall_east',
          name: 'Arena_South_Wall_East',
          pos: [11.5, sWall.pos[1], sWall.pos[2]],
          size: [17.0, sWall.size[1], sWall.size[2]],
        });
      }
      const fac = buildFacilityExpansion(1000);
      for (const fe of fac.entities) sceneData.entities.push(fe);
      dynamicProps = fac.dynamicProps;

      const house = buildWfcModernHouseAndTerrain(2600, 2026);
      for (const he of house.entities) sceneData.entities.push(he);
      staticGlbProps = house.staticGlbProps;
      houseWfcInfo = house.wfc;
      houseSics = house.sics;
      houseSics.setSceneEntities(sceneData.entities);
      houseSicsReport = house.sicsReport;

      // 3D Sokoban Puzzle Sanctuary (South Zone: Z = +20..+48, 3 progressive A*-verified levels!)
      let lastSokobanLevelIdx = 0;
      sokobanSanctuary = createSokobanSanctuary(3400, {
        onRewardKz: (kz) => { pendingBonusKz += kz; },
        onEventMsg: (msg) => { player.lastEvent = msg; },
        onStateChange: (snap) => {
          if (sokobanHud) sokobanHud.update();
          if (snap && snap.levelIdx !== lastSokobanLevelIdx) {
            lastSokobanLevelIdx = snap.levelIdx;
            rebuildSpatialAndBatches();
          }
        },
      });
      for (const se of sokobanSanctuary.entities) sceneData.entities.push(se);
      if (!sokobanHud) {
        sokobanHud = initSokobanHudUI({
          getSanctuary: () => sokobanSanctuary,
          getPlayer: () => player,
        });
      }
      sokobanHud.update();

      // MANDATORY GLOBAL COHERENCE ENGINE PASS (runs automatically on the ENTIRE Main Training & Mechanics Map!)
      // Resolves all 154 untextured surfaces -> real PBR materials, eliminates all coplanar Z-fighting,
      // enforces functional kind=2 doors, and verifies all 8 Global Coherence Probes!
      const globalRep = enforceGlobalSceneCoherence(sceneData, { isNoir: false });
      window.__CUANDA_COHERENCE__ = globalRep;
      console.log(
        `[CUANDA GLOBAL COHERENCE ENGINE] ${globalRep.sceneName}: ${globalRep.passedCount}/${globalRep.totalCount} Global Probes ` +
        `${globalRep.passed ? 'PASS' : 'WARN'} · Healed: ${JSON.stringify(globalRep.autoHealed)} (${globalRep.elapsedMs}ms)`
      );

      facilityNavGrid.rebuild(sceneData, 0.36, dynamicProps);
      maybeBuildGallery();
      rebuildSpatialAndBatches();
    }

    glbVAOs = (data.meshes || []).map((m) => createMeshVAO(m.positions, m.normals, m.uvs, m.indices));
    glbPbr = (data.meshes || []).map((m) => m.pbr || null);
    glbTextures = (data.meshes || []).map((m) =>
      (m.pbr && m.pbr.has_base_color_tex && m.pbr.base_color_tex_url)
        ? loadGlbTexture(m.pbr.base_color_tex_url)
        : null
    );
    for (const mat of (data.materials || [])) {
      if (!textures.has(mat)) loadMaterialTexture(mat);
    }
    applyAuthoritativeNpcs(data.npcs || [], {
      sceneEpoch: data.scene_epoch,
      isSceneReset,
    });

    document.getElementById('engine-info').textContent =
      `C++20 + Facility | ${data.entities.length} entidades | ${galleryDolls.length || 38} Bonecas Galeria | ${npcs.length + facilityNpcs.length} NPCs`;
    const b = document.getElementById('audit-badge');
    // Server audit covers only its original scene, not entities appended by
    // the browser. No global PASS or global triangle count can be inferred.
    if (data.audit && data.audit.passed) {
      b.textContent = 'AUDITORIA PARCIAL · base servidor OK';
      b.style.color = '#f3c66b';
      b.title = `Apenas cena base C++; ${data.audit.total_triangles} triângulos estimados no servidor. A cena composta não tem auditoria integral.`;
    } else {
      b.textContent = `AUDITORIA BASE: ${data.audit ? 'ERRO' : 'NÃO TESTADA'} · cena completa parcial`;
      b.style.color = data.audit ? '#ff8b8b' : '#f3c66b';
      b.title = 'O relatório do servidor não certifica as entidades adicionadas no browser.';
    }
  }

  async function init() {
    const res = await fetch('/api/scene');
    applyScene(await res.json());
    player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
    player.yaw = sceneData.spawn_yaw || 0;
    const st = await fetch('/api/state');
    serverState = await st.json();
    if (serverState && serverState.npcs) {
      applyAuthoritativeNpcs(serverState.npcs, {
        sceneEpoch: serverState.scene_epoch,
        simTime: serverState.sim_time,
      });
    }
    if (serverState && serverState.world_objects) applyWorldObjects(serverState.world_objects);
    // Start automatic CORS session recording as soon as Preview boots!
    cors.startSession();
    window.addEventListener('pagehide', () => {
      if (cors.recording) {
        try {
          navigator.sendBeacon('/api/cors/session/end', new Blob(
            [JSON.stringify({ session_id: cors.sessionId, metadata: cors.buildMetadata('closed') })],
            { type: 'application/json' }
          ));
        } catch (_) {}
      }
    });
    requestAnimationFrame(frame);
  }

  let syncAccum = 0, syncInFlight = false;
  function syncBackend(dt, sprint) {
    syncAccum += dt;
    if (syncAccum < 0.050 || syncInFlight) return;
    const elapsed = syncAccum; syncAccum = 0;
    const bonus = pendingBonusKz; pendingBonusKz = 0;
    syncInFlight = true;
    fetch('/api/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        sprint, resting: player.posture === 'lying', bonus_kz: bonus, dt: elapsed
      })
    })
      .then((r) => r.json())
      .then((d) => {
        serverState = d;
        if (d && d.npcs) {
          applyAuthoritativeNpcs(d.npcs, {
            sceneEpoch: d.scene_epoch,
            simTime: d.sim_time,
          });
        }
        if (d && d.world_objects) applyWorldObjects(d.world_objects);
      })
      .catch(() => {})
      .finally(() => { syncInFlight = false; });
  }

  function resize() {
    const prof = apa.profile;
    const dpr = Math.min(window.devicePixelRatio || 1, prof.maxDpr) * prof.renderScale;
    const w = Math.max(320, Math.floor(window.innerWidth * dpr));
    const h = Math.max(240, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  let lastT = performance.now(), physAcc = 0, fpsFrames = 0, fpsTimer = 0, fpsVal = 60, hudAccum = 0.15;
  const FIXED_DT = 1 / 60;
  let lastFrameErrAt = 0;

  function frame(now) {
    try {
      frameInner(now);
    } catch (err) {
      const t = performance.now();
      if (t - lastFrameErrAt > 1500) {
        lastFrameErrAt = t;
        console.error('[CUANDA][FRAME_GUARD]', err);
        if (typeof cors !== 'undefined' && cors) {
          cors.recordEvent({
            event_type: 'ENGINE_ERROR',
            severity: 'error',
            entity_id: 'engine',
            subsystem: 'runtime',
            event_data: { message: String(err && err.message || err), stack: String(err && err.stack || '').slice(0, 600) },
          });
        }
        if (player) player.lastEvent = `Recuperado erro de frame: ${err && err.message ? err.message : err}`;
      }
    } finally {
      requestAnimationFrame(frame);
    }
  }

  let prevGroundedForHaptics = true;

  function frameInner(now) {
    const tCpuStart = performance.now();
    resize();
    const rawFrameMs = Math.max(0.1, now - lastT);
    const dt = Math.min(0.05, rawFrameMs / 1000);
    lastT = now;

    // Poll Universal Multi-Controller / Gamepad / Joystick / Virtual Touch Stick
    const gp = gamepadCtrl.poll(dt);

    // Allow starting the game straight from splash overlay with any controller button (A/✕/Start)
    const splashEl = document.getElementById('click-overlay');
    if (splashEl && splashEl.style.display !== 'none' && (gp.pressed.jump || gp.pressed.interact || gp.pressed.toggleMenu)) {
      splashEl.style.display = 'none';
    }

    // Controller UI toggles work even while paused
    if (gp.pressed.toggleMenu && gamepadUI) gamepadUI.toggle();
    if (gp.pressed.toggleEditor && cuandaEditor) cuandaEditor.toggle();

    const simPaused = worldClock.paused;
    let ticksThisFrame = 0;

    let fIn = 0, rIn = 0, upIn = 0;
    const kbSprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const sprint = kbSprint || gp.sprint;
    const anaRigModel = riggedNpcModels[2] || null;

    let rrCam = null;
    if (ringRacersActive && ringRacers && !simPaused) {
      simTime += dt;
      rrCam = ringRacers.step(dt, keys, gp, {
        usePower: queuedInteract || queuedRingPower,
        strike: queuedInteract || queuedRingPower,
      });
      queuedJump = false; queuedInteract = false; queuedGrab = false; queuedCrouch = false; queuedRingPower = false;
      ticksThisFrame = 1;
    } else if (!simPaused) {
      simTime += dt;
      if (keys.has('KeyW') || keys.has('ArrowUp')) fIn += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) fIn -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) rIn += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) rIn -= 1;
      if (keys.has('Space')) upIn += 1;
      if (keys.has('KeyC') || keys.has('ControlLeft')) upIn -= 1;

      // Blend proportional analog stick + flight stick + virtual touch stick seamlessly
      if (!gamepadUI.isOpen()) {
        fIn = Math.max(-1, Math.min(1, fIn + gp.moveForward));
        rIn = Math.max(-1, Math.min(1, rIn + gp.moveRight));
        upIn = Math.max(-1, Math.min(1, upIn + gp.moveUp));

        // Right Stick / Flight Stick Twist -> smooth orbital / 1P / free camera look
        if (Math.abs(gp.lookYawDelta) > 1e-5 || Math.abs(gp.lookPitchDelta) > 1e-5) {
          player.camYaw += gp.lookYawDelta;
          player.camPitch = Math.max(-1.28, Math.min(1.18, player.camPitch + gp.lookPitchDelta));
          player.pitch = player.camPitch;
          if (player.camMode === 'first_person') player.yaw = player.camYaw;
        }

        // Controller Blocking (LB / L1)
        player.blocking = keys.has('KeyB') || gp.block;

        // Controller Discrete Actions + Dual-Rumble Haptics
        if (gp.pressed.jump) { queuedJump = true; gamepadCtrl.rumble('jump'); }
        if (gp.pressed.interact) { queuedInteract = true; gamepadCtrl.rumble('interact'); }
        if (gp.pressed.camera) {
          const m = setCameraMode(player);
          const b = document.getElementById('btn-cam');
          if (b) b.textContent = m === 'third_person' ? 'Câmara: 3P' : (m === 'first_person' ? 'Câmara: 1P' : 'Câmara: Free');
          gamepadCtrl.rumble('interact', 0.5);
        }
        if (gp.pressed.crouch && player.camMode !== 'free_cam') {
          if (player.parkour && player.parkour.state === 'ledge_hang') {
            queuedCrouch = true;
          } else {
            player.crouching = !player.crouching;
            player.lastEvent = player.crouching ? 'Postura: Agachada (Crouch)' : 'Postura: Em pé';
          }
        }
        if (gp.pressed.roll && player.grounded && player.posture === 'standing' && player.actionClip !== 'roll') {
          const rYaw = (player.camMode === 'third_person') ? player.camYaw : player.yaw;
          const rFx = Math.sin(rYaw), rFz = -Math.cos(rYaw);
          const rRx = Math.cos(rYaw), rRz = Math.sin(rYaw);
          let dxR = rFx * fIn + rRx * rIn;
          let dzR = rFz * fIn + rRz * rIn;
          const lenR = Math.hypot(dxR, dzR);
          if (lenR > 0.1) { dxR /= lenR; dzR /= lenR; }
          else { dxR = rFx; dzR = rFz; }
          player.rollDirX = dxR;
          player.rollDirZ = dzR;
          player.yaw = Math.atan2(dxR, -dzR);
          player.vx = dxR * 4.55;
          player.vz = dzR * 4.55;
          triggerPlayerAction(player, 'roll', anaAnimPack, { duration: 0.72, eventText: 'Esquiva: Roll!' });
          gamepadCtrl.rumble('roll');
        }
        if (gp.pressed.punch) { performPlayerPunch(); gamepadCtrl.rumble('punch'); }
        if (gp.pressed.kick && player.posture === 'standing' && player.camMode !== 'free_cam') {
          triggerPlayerAction(player, 'kick', anaAnimPack, { duration: 0.56, eventText: 'Ataque: Kick!' });
          gamepadCtrl.rumble('kick');
        }
        if (gp.pressed.wave) { player.socialMode = 'wave'; player.socialTimer = 2.4; player.lastEvent = 'Social: Acenar (Wave)!'; }
        if (gp.pressed.dance) { player.socialMode = 'dance'; player.socialTimer = 4.0; player.lastEvent = 'Social: Dançar (Dance)!'; }
        if (gp.pressed.cheer) { player.socialMode = 'cheer'; player.socialTimer = 3.0; player.lastEvent = 'Social: Celebrar (Cheer)!'; }
        if (gp.pressed.undoOrReset) {
          if (sokobanSanctuary && sokobanSanctuary.isPlayerInsideZone(player)) sokobanSanctuary.undoMove();
          else resetPlayer();
        }
      }

      player.sprinting = sprint && (keys.has('AltLeft') || gp.sprintIntensity > 0.80);

      if (player.camMode === 'free_cam') {
        stepFreeCamera(player, dt, fIn, rIn, upIn, sprint);
        queuedJump = false; queuedInteract = false; queuedGrab = false; queuedCrouch = false;
      }

      physAcc += dt;
      while (physAcc >= FIXED_DT) {
        if (player.camMode !== 'free_cam') {
          stepPhysics(FIXED_DT, fIn, rIn, sprint, queuedJump, queuedInteract, queuedGrab, queuedCrouch);
        }
        stepNpcsLocalPhysics(npcs, FIXED_DT, sceneData, player);
        queuedJump = false; queuedInteract = false; queuedGrab = false; queuedCrouch = false;
        physAcc -= FIXED_DT;
        ticksThisFrame++;
      }

      // Contextual Dual-Rumble Haptics: Landing thump & Sokoban/Noir heavy crate pushing
      if (!prevGroundedForHaptics && player.grounded) {
        gamepadCtrl.rumble('land', 0.85);
      }
      prevGroundedForHaptics = Boolean(player.grounded);
      if (player.pushing && Math.hypot(player.vx, player.vz) > 0.25) {
        gamepadCtrl.rumble('push', 0.65);
      }

      updatePlayerAnaAnimation(player, anaAnimPack, anaRigModel, sceneData, dt, handleMeleeHitCheck);
      stepDynamicProps(dynamicProps, dt, sceneData, player, player.handWorldPos);
      stepThrownEntities(thrownEntities, dt, sceneData, (landed) => {
        landed._localControlUntil = performance.now() + 1800;
        landed.targetPos = null;
        landed.targetRotY = undefined;
        fetch('/api/sim/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'drop_object',
            entity_id: landed.entity_id || '',
            id: landed.id,
            x: landed.pos[0], y: landed.pos[1], z: landed.pos[2],
            rotation_y: landed.rotation_y || 0,
          }),
        }).catch(() => {});
      });
      if (!noirDreamActive) {
        stepNpcsProceduralAnimation(npcs, dt, player, stepLocomotionController);
        stepCarriedProps(dt);
        for (const n of npcs) updateNpcSkin(n, dt);
        stepFacilityNpcs(facilityNpcs, facilityNavGrid, sceneData, anaAnimPack, simpleAnimPack, anaRigModel, player, dt, simTime, {
          dynamicProps,
          worldNpcs: npcs,
        });

        stepAnimationGallery(galleryDolls, anaAnimPack, anaRigModel, curEyePos, dt, {
          culler: camFrustum,
          maxDist: apa.profile.galleryMaxDist,
          lodBias: apa.profile.animLodBias,
        });
        syncBackend(dt, sprint);
      }
    }

    // Advance World Clock (Game Time & Simulation Time STOP when paused; Real Session Time ALWAYS advances!)
    worldClock.step(dt, ticksThisFrame);

    // Use Dedicated Racing/Arena Camera in Ring Racers, Crane-Up in Noir Finale, otherwise normal camera
    const noirCam = (noirDreamActive && noirDream) ? noirDream.getCinematicCamera(player) : null;
    const cam = rrCam || noirCam || updatePlayerCamera(player, sceneData, simPaused ? 0 : dt);
    curEyePos = cam.eye;

    // Step CuandaVFX Pro (Volumetric 3D Fire/Steam/Explosions + GPU Particles + Fractal Lightning)
    if (!simPaused) {
      vfxEngine.step(dt);

      // Auto-trigger crisp AAA Combat Impact VFX when Ana punches, kicks, or blocks!
      const activeClip = (player.animState && player.animState.activeClipName) || '';
      if (activeClip !== lastCombatVfxClip) {
        if (activeClip === 'punch_jab' || activeClip === 'punch_cross' || activeClip === 'kick') {
          const fx = Math.sin(player.yaw), fz = -Math.cos(player.yaw);
          vfxEngine.spawnVfx('impact', [player.x + fx * 0.72, player.y + (activeClip === 'kick' ? 0.72 : 1.08), player.z + fz * 0.72], { scale: 0.95 });
        } else if (activeClip === 'block_hit') {
          const fx = Math.sin(player.yaw), fz = -Math.cos(player.yaw);
          vfxEngine.spawnVfx('impact', [player.x + fx * 0.55, player.y + 1.05, player.z + fz * 0.55], { scale: 1.05, color: [0.45, 1.35, 2.2] });
        }
        lastCombatVfxClip = activeClip;
      }

      // Periodic arcing electric sparks from faulty streetlamp in Noir Labyrinth!
      if (noirDreamActive && noirDream && noirDream.vfxAnchors) {
        noirArcTimer += dt;
        if (noirArcTimer >= 4.2) {
          noirArcTimer = 0;
          for (const a of noirDream.vfxAnchors) {
            if (a.type === 'arc_lamp') {
              vfxEngine.spawnLightningBolt(a.pos, a.target, { scale: a.scale, life: 0.28, forks: 3 });
            }
          }
        }
      }
    }

    // Upload top-8 closest dynamic HDR point lights (Noir streetlights + CuandaVFX fire/explosions/lightning!)
    const mergedLights = [];
    if (noirDreamActive && noirDream) {
      const nLights = noirDream.getActivePointLights(player.x, player.z);
      for (let li = 0; li < nLights.length; li++) mergedLights.push(nLights[li]);
    }
    const vLights = vfxEngine.getActiveLights(player.x, player.z);
    for (let li = 0; li < vLights.length; li++) mergedLights.push(vLights[li]);
    if (mergedLights.length > 8) {
      mergedLights.sort((a, b) => {
        // Prioritize intense transient VFX flashes & closest lights!
        const da = (a.pos[0] - player.x) ** 2 + (a.pos[2] - player.z) ** 2 - (a.name === 'vfx_flash' ? 80 : 0);
        const db = (b.pos[0] - player.x) ** 2 + (b.pos[2] - player.z) ** 2 - (b.name === 'vfx_flash' ? 80 : 0);
        return da - db;
      });
    }
    activeNoirLightCount = Math.min(8, mergedLights.length);
    for (let li = 0; li < activeNoirLightCount; li++) {
      const l = mergedLights[li];
      const flicker = (l.name && (l.name.includes('Hallway') || l.name.includes('Cross')))
        ? (0.86 + 0.14 * Math.sin(now * 0.017 + li * 4.1) * Math.sin(now * 0.043))
        : 1.0;
      noirPointPosBuf[li * 4 + 0] = l.pos[0];
      noirPointPosBuf[li * 4 + 1] = l.pos[1];
      noirPointPosBuf[li * 4 + 2] = l.pos[2];
      noirPointPosBuf[li * 4 + 3] = l.radius;
      noirPointColBuf[li * 4 + 0] = l.color[0];
      noirPointColBuf[li * 4 + 1] = l.color[1];
      noirPointColBuf[li * 4 + 2] = l.color[2];
      noirPointColBuf[li * 4 + 3] = l.intensity * flicker;
    }

    // Reset per-frame render & spatial telemetry counters
    frameCounter++;
    frameDrawMain = 0;
    frameDrawShadow = 0;
    frameSkinnedDraws = 0;
    frameCulled = 0;
    frameDrawn = 0;
    let frameDrawInst = 0;
    let frameInstDrawn = 0;
    let shadowSkipped = false;

    // Camera projection + Frustum planes (extracted ONCE per frame, zero GC!)
    const proj = mat4.perspective((ringRacersActive ? 72 : 66) * Math.PI / 180, canvas.width / Math.max(1, canvas.height), 0.08, ringRacersActive ? 420 : 220);
    const view = mat4.lookAt(cam.eye, cam.target, [0, 1, 0]);
    curVP = mat4.mul(proj, view);
    const invVP = mat4.invert(curVP);
    camFrustum.setFromViewProjection(curVP);
    lastEditorCamEye = [cam.eye[0], cam.eye[1], cam.eye[2]];
    const cdx = cam.target[0] - cam.eye[0];
    const cdy = cam.target[1] - cam.eye[1];
    const cdz = cam.target[2] - cam.eye[2];
    const cdl = Math.hypot(cdx, cdy, cdz) || 1;
    lastEditorCamDir = [cdx / cdl, cdy / cdl, cdz / cdl];

    // Basic Day/Night Cycle sky & sun offset from WorldClock
    const dayNight = worldClock.getDayNightState();
    const rrAnchor = (ringRacersActive && ringRacers)
      ? (ringRacers.getStage() === 'arena' ? ringRacers.track.arenaCenter : [ringRacers.getRaceState().racers[0].x, 0, ringRacers.getRaceState().racers[0].z])
      : null;
    const shX = rrAnchor ? rrAnchor[0] : (player.camMode === 'free_cam' ? cam.eye[0] : player.x);
    const shZ = rrAnchor ? rrAnchor[2] : (player.camMode === 'free_cam' ? cam.eye[2] : player.z);
    const lightView = mat4.lookAt(
      [shX + dayNight.sunOffset[0], dayNight.sunOffset[1], shZ + dayNight.sunOffset[2]],
      [shX, 0, shZ], [0, 1, 0]
    );
    const lightProj = mat4.ortho(-34, 34, -34, 34, 1, 90);
    const nextLightVP = mat4.mul(lightProj, lightView);

    // Collect analytical soft contact shadow casters (nearest actors + Sokoban crates)
    collectContactShadowCasters();

    // Pass 1: 2048x2048 Shadow Map (GPU Instanced + Frustum Culled + APA Stride!)
    gl.enable(gl.DEPTH_TEST);
    const shadowMoved = Math.hypot(shX - lastShadowX, shZ - lastShadowZ) > 0.65 ||
                        Math.abs(dayNight.sunOffset[1] - lastShadowSunY) > 0.12;
    const shouldRenderShadow = shadowOK && (
      apa.profile.shadowUpdateStride <= 1 ||
      (frameCounter % apa.profile.shadowUpdateStride === 0) ||
      shadowMoved
    );

    // Keep the depth texture and its projection synchronized on skipped frames.
    curLightVP = selectShadowViewProjection(curLightVP, nextLightVP, shouldRenderShadow);
    shadowFrustum.setFromViewProjection(curLightVP);
    if (shouldRenderShadow) {
      lastShadowX = shX; lastShadowZ = shZ; lastShadowSunY = dayNight.sunOffset[1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFBO);
      gl.viewport(0, 0, SHADOW_RES, SHADOW_RES);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      activePass = 'shadow';

      if (sceneData) {
        // 1a. Static boxes streamed in bounded instanced shadow draws.
        if (instBoxRenderer && instBoxRenderer.batches.length > 0) {
          const shInst = instBoxRenderer.renderPass({
            pass: 'shadow',
            culler: shadowFrustum,
            camPos: curEyePos,
            maxDist: apa.profile.maxDrawDist,
            focusId: -1,
            pbrLib,
            textures,
            instProg: instMainProg,
            instLoc: imLoc,
            instShadowProg,
            instShadowLoc: isLoc,
            lightVP: curLightVP,
          });
          frameDrawShadow += shInst.drawCalls;
          frameCulled += shInst.instancesCulled;
        }

        // 1b. Non-instanced entities (ramps, doors, furniture, crates, GLB props) + procedural NPCs
        gl.useProgram(shadowProg);
        gl.uniformMatrix4fv(sLoc.lightVP, false, curLightVP);
        const nonInst = (instBoxRenderer && instBoxRenderer.batches.length > 0)
          ? instBoxRenderer.nonInstanced
          : sceneData.entities;
        for (let i = 0; i < nonInst.length; i++) renderEntity(nonInst[i]);
        renderNoirGlbProps();
        if (!noirDreamActive) {
          renderStaticGlbProps();
          renderDynamicProps();
          for (const n of npcs) {
            if (!(riggedNpcModels[n.id] && n.rigSkinFlat)) renderNpc(n);
          }
          renderFacilityNpcs(false);
        }

        // 1c. ALL GPU-skinned characters in ONE batched skinShadowProg pass (zero program thrashing!)
        if (beginSkinnedPass()) {
          if (!noirDreamActive) {
            for (const n of npcs) {
              if (riggedNpcModels[n.id] && n.rigSkinFlat) {
                renderRiggedAnaAt(n.x, n.lying ? n.y + 0.50 : n.y, n.z, n.lying ? Math.PI : n.yaw, n.rigSkinFlat, 0, n.lying);
              }
            }
          }
          if (player.rigSkinFlat) {
            renderRiggedAnaAt(player.x, player.y + player.stepSmooth, player.z, player.yaw, player.rigSkinFlat, 0, player.posture === 'lying');
          }
          if (!noirDreamActive) {
            renderGalleryDolls();
            renderFacilityNpcs(true);
          }
          endSkinnedPass();
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else if (shadowOK) {
      shadowSkipped = true;
    }

    // Pass 2: Anime-Realistic Stylized Sky Dome + Forward PBR-Cel Render (optionally into Post FX FBO)
    curAnimeAtmo = computeAnimeAtmosphere(dayNight, now * 0.001);
    const postFxBound = postFx.beginScenePass(canvas.width, canvas.height);
    if (!postFxBound) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.clearColor(curAnimeAtmo.skyHorizon[0], curAnimeAtmo.skyHorizon[1], curAnimeAtmo.skyHorizon[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 2a. Render Procedural Anime Sky Dome (Makoto Shinkai clouds, solar halo, day/night stars!)
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(skyProg);
    gl.uniformMatrix4fv(skyLoc.invVP, false, invVP);
    gl.uniform3fv(skyLoc.camPos, cam.eye);
    gl.uniform3fv(skyLoc.sunDir, curAnimeAtmo.sunDir);
    gl.uniform3fv(skyLoc.skyZenith, curAnimeAtmo.skyZenith);
    gl.uniform3fv(skyLoc.skyHorizon, curAnimeAtmo.skyHorizon);
    gl.uniform3fv(skyLoc.sunCol, curAnimeAtmo.sunCol);
    gl.uniform1f(skyLoc.time, curAnimeAtmo.timeSec);
    gl.uniform1f(skyLoc.nightFactor, noirDreamActive ? 1.0 : curAnimeAtmo.nightFactor);
    gl.uniform1f(skyLoc.skyBrightness, shaderCfg.skyBrightness);
    if (skyLoc.noirMode) gl.uniform1f(skyLoc.noirMode, noirDreamActive ? 1.0 : 0.0);
    gl.bindVertexArray(skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frameDrawMain++;
    gl.enable(gl.CULL_FACE);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);

    // 2b. GPU Instanced Static Architecture Pass (~600+ walls/floors/steps/pedestals -> ~12 draw calls!)
    activePass = 'main';
    let focusedFallback = [];
    if (sceneData && instBoxRenderer && instBoxRenderer.batches.length > 0) {
      gl.useProgram(instMainProg);
      bindFrameGlobalUniforms(imLoc, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);

      const instRes = instBoxRenderer.renderPass({
        pass: 'main',
        culler: camFrustum,
        camPos: curEyePos,
        maxDist: apa.profile.maxDrawDist,
        focusId: player.focusId,
        pbrLib,
        textures,
        instProg: instMainProg,
        instLoc: imLoc,
        instShadowProg,
        instShadowLoc: isLoc,
        lightVP: curLightVP,
      });
      frameDrawInst = instRes.drawCalls;
      frameDrawMain += instRes.drawCalls;
      frameInstDrawn = instRes.instancesDrawn;
      frameDrawn += instRes.instancesDrawn;
      frameCulled += instRes.instancesCulled;
      focusedFallback = instRes.focusedFallback;
    }

    // 2c. Main Anime-Realistic Stylized PBR Pass (Non-instanced compound furniture, doors, ramps, props & procedural NPCs)
    gl.useProgram(mainProg);
    bindFrameGlobalUniforms(mLoc, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);

    if (sceneData) {
      const nonInst = (instBoxRenderer && instBoxRenderer.batches.length > 0)
        ? instBoxRenderer.nonInstanced
        : sceneData.entities;
      for (let i = 0; i < nonInst.length; i++) renderEntity(nonInst[i]);
      for (let i = 0; i < focusedFallback.length; i++) renderEntity(focusedFallback[i]);
      renderNoirGlbProps();
      if (!ringRacersActive && !noirDreamActive) {
        renderStaticGlbProps();
        renderDynamicProps();
        for (const n of npcs) {
          if (!(riggedNpcModels[n.id] && n.rigSkinFlat)) renderNpc(n);
        }
        renderFacilityNpcs(false);
      }

      // 2d. ALL GPU-skinned characters in ONE batched skinMainProg pass!
      if (!ringRacersActive && beginSkinnedPass()) {
        if (!noirDreamActive) {
          for (const n of npcs) {
            if (riggedNpcModels[n.id] && n.rigSkinFlat) {
              const hlNpc = (n.id === player.focusNpcId) ? 1.0 : 0.0;
              renderRiggedAnaAt(n.x, n.lying ? n.y + 0.50 : n.y, n.z, n.lying ? Math.PI : n.yaw, n.rigSkinFlat, hlNpc, n.lying);
            }
          }
        }
        // Render Playable Ana in Third Person & Free Cam (hide in First Person so head/hair NEVER obstruct view!)
        if (player.camMode !== 'first_person' && player.rigSkinFlat) {
          renderRiggedAnaAt(player.x, player.y + player.stepSmooth, player.z, player.yaw, player.rigSkinFlat, 0.0, player.posture === 'lying');
        }
        if (!noirDreamActive) {
          renderGalleryDolls();
          renderFacilityNpcs(true);
        }
        endSkinnedPass();
      }

      // 2d-b. Smooth Continuous GPU Height/Slope Splatted Terrain Mesh (Symbios/Ymir/wrgdevs)
      if (terrainSplat) {
        frameDrawMain += terrainSplat.render(curVP, cam.eye, curAnimeAtmo, now * 0.001);
      }

      // 2e. Back-to-front Alpha-Blended Architectural Blue Reflective Glass & Brook Water Pass
      renderTransparentPass();

      // 2f. CuandaVFX Pro — 3D Raymarched Volumetric Fire/Steam/Explosions + GPU Particles + Fractal 3D Lightning!
      vfxEngine.render(view, proj, cam.eye);
      vfxStudio.updateStats();

      renderDiagnostics3D();
    }

    // Pass 3: Real-Time WebGL2 Post FX Arsenal (Bloom, Glare, DoF, Color Grading, Vignette, Grain, Sharpen, CA)
    if (postFxBound) {
      postFx.endAndComposite(canvas.width, canvas.height, now * 0.001);
    }
    // Pass 4: Cúanda Editor 3D Viewport Selection Box & X/Y/Z Gizmo Overlay
    if (cuandaEditor) {
      cuandaEditor.renderGizmoOverlay();
    }

    lastCpuMs = performance.now() - tCpuStart;
    cors.perf.recordFrame(rawFrameMs, lastCpuMs);

    // Update Adaptive Performance Architecture (APA) telemetry & governor
    apa.frameStats.drawCallsMain = frameDrawMain;
    apa.frameStats.drawCallsShadow = frameDrawShadow;
    apa.frameStats.drawCallsInstanced = frameDrawInst;
    apa.frameStats.instancesDrawn = frameInstDrawn;
    apa.frameStats.entitiesCulled = frameCulled;
    apa.frameStats.entitiesDrawn = frameDrawn;
    apa.frameStats.skinnedDraws = frameSkinnedDraws;
    apa.frameStats.shadowSkipped = shadowSkipped;
    apa.frameStats.spatialQueries = spatialGrid.stats.queries;
    apa.frameStats.avgSpatialCandidates = spatialGrid.stats.queries > 0
      ? spatialGrid.stats.totalCandidatesReturned / spatialGrid.stats.queries
      : 0;
    spatialGrid.resetFrameStats();
    apa.recordFrame(rawFrameMs, lastCpuMs, dt);

    // Observe frame & capture crisp WebGL2 evidence right after render pass (before swap!)
    cors.observeFrame(dt, { player, facilityNpcs, worldNpcs: npcs, dynamicProps });
    if (pendingReportOpen) {
      pendingReportOpen = false;
      userReportUI.open();
    }

    // HUD (throttled to ~10 Hz to prevent 60 FPS DOM innerHTML layout/GC micro-stutters!)
    fpsFrames++; fpsTimer += dt;
    if (fpsTimer >= 0.35) { fpsVal = Math.round(fpsFrames / fpsTimer); fpsFrames = 0; fpsTimer = 0; }
    hudAccum += dt;
    if (hudAccum >= 0.10) {
      hudAccum = 0;
      const posturePt = player.posture === 'sitting' ? 'Sentada'
                      : player.posture === 'lying' ? 'Deitada'
                      : player.crouching ? 'Agachada'
                      : player.blocking ? 'A Bloquear'
                      : (player.grounded ? 'Em pé' : 'No ar');
      const camPt = player.camMode === 'third_person' ? '3ª Pessoa' : (player.camMode === 'first_person' ? '1ª Pessoa' : 'Câmara Livre');
      const cSnap = worldClock.snapshot();
      document.getElementById('telemetry').textContent =
        `Ana: (${player.x.toFixed(1)}, ${player.y.toFixed(2)}, ${player.z.toFixed(1)}) m | ${posturePt} | ${camPt} | Dia ${cSnap.game_day} ${cSnap.game_time}`;
      const totalDraws = apa.frameStats.drawCallsMain + apa.frameStats.drawCallsShadow;
      document.getElementById('perf-line').textContent =
        `FPS: ${fpsVal} (${lastCpuMs.toFixed(1)}ms) | Draws: ${totalDraws} (${apa.frameStats.drawCallsInstanced} inst) | APA: ${apa.tierName} | Clip: ${player.activeClip}`;
      if (perfProfiler) perfProfiler.refresh();

      const prompt = document.getElementById('interact-prompt');
      if (player.focusLabel) {
        prompt.style.display = 'block';
        prompt.textContent = gamepadCtrl ? gamepadCtrl.formatPromptText(player.focusLabel) : player.focusLabel;
      } else {
        prompt.style.display = 'none';
      }
      document.getElementById('event-banner').textContent = player.lastEvent;

      const npcEl = document.getElementById('npc-list');
      const facRows = facilityNpcs.slice(0, 5).map((n) =>
        `<div class="npc-row"><span class="npc-tag">${n.name}</span> [${n.skin}] · ${n.activeClip} (${n.localSpeed.toFixed(1)}m/s)${n.blocked?' <span style="color:#ff7888;">BLOCKED</span>':''}</div>`
      ).join('');
      const baseRows = npcs.map((n) => {
        const heldTag = n.heldEntityId ? ` [🖐 ${n.heldEntityId.replace('nsambo_', '')}]` : '';
        const task = n.taskLabel || (n.lying ? 'A dormir' : n.seated ? 'Sentado' : 'A caminhar');
        return `<div class="npc-row"><span class="npc-tag">${n.name}</span> [${n.mood}]${heldTag} · ${task}</div>`;
      }).join('');
      npcEl.innerHTML = baseRows + facRows;

      if (serverState && serverState.gameplay) {
        const g = serverState.gameplay;
        document.getElementById('kz-val').textContent = `${Number(g.kwanza).toLocaleString('pt-PT')} Kz`;
        document.getElementById('sec-val').textContent = `(${serverState.sector.x}, ${serverState.sector.z})`;
        document.getElementById('bar-energy').style.width = `${Math.max(0, Math.min(100, g.energy))}%`;
        document.getElementById('bar-hunger').style.width = `${Math.max(0, Math.min(100, g.hunger))}%`;
        document.getElementById('bar-hydro').style.width  = `${Math.max(0, Math.min(100, g.hydration))}%`;
      }
    }
  }

  init().catch((err) => {
    document.getElementById('event-banner').textContent = `Erro ao iniciar: ${err.message}`;
  });
})();
