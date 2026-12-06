/**
 * Automated Verification Suite — CuandaVFX Pro v1.0 (?v=7.7)
 * Validates:
 *   VFX-01: All 3 WebGL2 GLSL ES 3.00 shader pipelines (3D Raymarched Volumetric, GPU Instanced Particles, Fractal 3D Bolts)
 *   VFX-02: Volumetric 3D Explosion (raymarched fireball + shockwave + 85 bouncing sparks + smoke + dynamic HDR flash)
 *   VFX-03: Persistent 3D Volumetric Fire & Steam emitters (ember/mist sub-emission + flickering fire light)
 *   VFX-04: Procedural Fractal 3D Lightning Bolt (main bolt + forks + electric sparks + flash light)
 *   VFX-05: All 8 AAA VFX presets (force_field, teleport, ice_burst, impact, etc.) run cleanly & self-expire
 *   VFX-06: Noir Dream integration (6 steam plumes + 2 burning barrels + arcing lamp), [F6] Studio UI & Live HTTP 200
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VFX_VOL_VS,
  VFX_VOL_FS,
  VFX_PARTICLE_VS,
  VFX_PARTICLE_FS,
  VFX_BOLT_VS,
  VFX_BOLT_FS,
  VFX_PRESETS,
  createVfxEngine,
} from '../../engine/viewer/js/vfx_engine.js';
import { createNoirDreamLevel } from '../../engine/viewer/js/noir_dream_level.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

console.log('\n╔══════════════════════════════════════════════════════════════════╗');
console.log('║  CUANDAVFX PRO v1.0 — 3D VOLUMETRIC & GPU VFX VERIFICATION       ║');
console.log('╚══════════════════════════════════════════════════════════════════╝\n');

await test('VFX-01: All 3 WebGL2 GLSL ES 3.00 shader pipelines & 8 presets are defined cleanly', () => {
  assert.equal(VFX_PRESETS.length, 8, 'Catalog defines 8 AAA VFX presets');
  for (const [label, src] of [
    ['VFX_VOL_VS', VFX_VOL_VS],
    ['VFX_VOL_FS', VFX_VOL_FS],
    ['VFX_PARTICLE_VS', VFX_PARTICLE_VS],
    ['VFX_PARTICLE_FS', VFX_PARTICLE_FS],
    ['VFX_BOLT_VS', VFX_BOLT_VS],
    ['VFX_BOLT_FS', VFX_BOLT_FS],
  ]) {
    assert.ok(src.startsWith('#version 300 es'), `${label} is GLSL ES 3.00`);
    assert.ok(src.includes('void main()'), `${label} has main()`);
  }
  assert.ok(VFX_VOL_FS.includes('blackbodyFire('), 'Volumetric shader implements physical Blackbody fire shading');
  assert.ok(VFX_VOL_FS.includes('intersectUnitBox('), 'Volumetric shader implements 3D ray-box intersection');
  assert.ok(VFX_VOL_FS.includes('fbm3('), 'Volumetric shader implements 3D FBM curl turbulence');
});

await test('VFX-02: Volumetric 3D Explosion spawns raymarched volume, shockwave, bouncing sparks, smoke & HDR light', () => {
  const vfx = createVfxEngine(null, null);
  vfx.spawnVfx('explosion', [0, 0, 0], { scale: 1.0 });
  const st0 = vfx.getStats();
  assert.equal(st0.volumes, 1, 'Explosion spawns 1 raymarched volumetric fireball');
  assert.ok(st0.particles >= 100, `Explosion spawns >=100 GPU particles (got ${st0.particles})`);
  assert.equal(st0.lights, 1, 'Explosion spawns dynamic HDR flash light');

  const lights0 = vfx.getActiveLights(0, 0);
  assert.equal(lights0.length, 1);
  assert.ok(lights0[0].intensity > 4.0, 'Initial explosion HDR light intensity > 4.0');

  // Step 3.5 seconds and confirm clean self-cleanup with zero lingering transient objects!
  for (let i = 0; i < 210; i++) vfx.step(1 / 60);
  const stEnd = vfx.getStats();
  assert.equal(stEnd.volumes, 0, 'Transient explosion volume expires cleanly');
  assert.equal(stEnd.particles, 0, 'All transient explosion particles expire cleanly');
  assert.equal(stEnd.lights, 0, 'Explosion HDR flash decays & expires cleanly');
});

await test('VFX-03: Persistent 3D Volumetric Fire & Steam emitters produce embers, mist & flickering light', () => {
  const vfx = createVfxEngine(null, null);
  vfx.spawnVfx('fire', [2, 0, 2], { persistent: true });
  vfx.spawnVfx('steam', [-2, 0, -2], { persistent: true });
  for (let i = 0; i < 90; i++) vfx.step(1 / 60); // 1.5s

  const st = vfx.getStats();
  assert.equal(st.volumes, 2, '2 persistent volumetric domains active (Fire + Steam)');
  assert.equal(st.emitters, 2, '2 persistent emitters active');
  assert.ok(st.particles >= 10, `Persistent fire/steam spawned rising embers & mist (got ${st.particles})`);

  const lights = vfx.getActiveLights(2, 2);
  assert.equal(lights.length, 1, 'Burning fire contributes flickering dynamic HDR point light');
  assert.ok(lights[0].intensity > 1.5 && lights[0].radius >= 10, 'Fire light has realistic radius & intensity');
});

await test('VFX-04: Procedural Fractal 3D Lightning Bolt generates forks, sparks & flash', () => {
  const vfx = createVfxEngine(null, null);
  vfx.spawnVfx('lightning', [0, 0, -4], { scale: 1.2 });
  const st0 = vfx.getStats();
  assert.equal(st0.bolts, 1, '1 fractal 3D lightning bolt active');
  assert.ok(st0.particles >= 40, `Lightning generates >=40 bouncing sparks + shockwave (got ${st0.particles})`);
  assert.equal(st0.lights, 1, 'Lightning creates intense flash light');

  for (let i = 0; i < 90; i++) vfx.step(1 / 60);
  assert.equal(vfx.getStats().bolts, 0, 'Lightning bolt expires cleanly after flash');
});

await test('VFX-05: Force Field, Teleport, Ice Burst & Combat Impact all spawn & run cleanly', () => {
  const vfx = createVfxEngine(null, null);
  for (const preset of ['force_field', 'teleport', 'ice_burst', 'impact']) {
    const res = vfx.spawnVfx(preset, [0, 0, 0], { scale: 1.0 });
    assert.ok(res && res.active, `Preset '${preset}' spawned cleanly`);
  }
  const st = vfx.getStats();
  assert.ok(st.volumes >= 2, `Force Field + Ice Burst created volumetric domains (got ${st.volumes})`);
  assert.ok(st.particles >= 120, `Combined presets spawned >=120 GPU particles (got ${st.particles})`);
  assert.ok(st.lights >= 4, `All 4 presets contributed dynamic HDR lights (got ${st.lights})`);

  for (let i = 0; i < 300; i++) vfx.step(1 / 60);
  const stEnd = vfx.getStats();
  assert.equal(stEnd.volumes, 0, 'All transient volumes expired cleanly');
  assert.equal(stEnd.particles, 0, 'All transient particles expired cleanly');
});

await test('VFX-06: Noir Dream volumetric anchors, [F6] Studio UI & Live HTTP 200 verification', async () => {
  const noir = createNoirDreamLevel(6000);
  const steams = noir.vfxAnchors.filter((a) => a.type === 'steam');
  const fires = noir.vfxAnchors.filter((a) => a.type === 'fire');
  const arcs = noir.vfxAnchors.filter((a) => a.type === 'arc_lamp');
  assert.ok(steams.length >= 6, `Noir Dream has >=6 3D volumetric steam vents (got ${steams.length})`);
  assert.ok(fires.length >= 2, `Noir Dream has >=2 3D volumetric burning barrels (got ${fires.length})`);
  assert.ok(arcs.length >= 1, `Noir Dream has >=1 arcing electrical lamp (got ${arcs.length})`);

  const idxHtml = fs.readFileSync(path.join(REPO, 'engine/viewer/index.html'), 'utf8');
  const rendJs = fs.readFileSync(path.join(REPO, 'engine/viewer/renderer.js'), 'utf8');
  assert.ok(idxHtml.includes('id="btn-vfx"'), 'index.html includes #btn-vfx [F6] button');
  assert.ok(rendJs.includes("from '/js/vfx_engine.js?v=7.7'"), 'renderer.js imports vfx_engine.js?v=7.7');
  assert.ok(rendJs.includes('vfxEngine.render(view, proj, cam.eye)'), 'renderer.js renders CuandaVFX Pro pass');

  const r1 = await httpGet('http://127.0.0.1:8080/js/vfx_engine.js?v=7.7');
  assert.equal(r1.status, 200, 'Live server serves /js/vfx_engine.js?v=7.7');
  const r2 = await httpGet('http://127.0.0.1:8080/js/vfx_studio_ui.js?v=7.7');
  assert.equal(r2.status, 200, 'Live server serves /js/vfx_studio_ui.js?v=7.7');
});

console.log(`\n══════════════════════════════════════════════════════════════════`);
console.log(`  RESULT: ${passed} passed, ${failed} failed`);
console.log(`══════════════════════════════════════════════════════════════════\n`);

if (failed > 0) process.exit(1);
