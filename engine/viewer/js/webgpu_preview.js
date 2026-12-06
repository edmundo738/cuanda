import * as THREE from './three-webgpu.js';
import { composePreviewScene, createThreeScene } from './webgpu_scene.js';
import { createThreeMaterials, loadHouseProps } from './webgpu_assets.js';
import { loadAnaVisual, applyAnaSnapshot, stepAnaVisual } from './webgpu_ana.js';

const canvas = document.getElementById('glcanvas');
const ui = document.createElement('div'); ui.id = 'webgpu-ui';
ui.style.cssText = 'position:fixed;top:12px;left:12px;z-index:100;background:rgba(10,22,32,.93);color:#e9f7ff;border:1px solid #67b7bc;border-radius:9px;padding:14px;max-width:min(540px,calc(100vw - 24px));font:13px/1.5 system-ui;box-shadow:0 6px 25px #0007';
ui.innerHTML = `<strong style="color:#87f4db;font-size:16px">Cúanda · WebGPU experimental</strong><br>
<span id="gpu-status">A iniciar…</span><br><span id="gpu-count"></span><br><span id="gpu-ana">Ana: a carregar…</span><br>
<span style="color:#ffd792">Prévia de migração, não é o jogo completo: sem física, interações, editor, restante NPCs, efeitos e paridade visual; texturas são preliminares. A cena não é gravada.</span><br>
<span>Câmara livre: WASD/Setas · Q/E altura · Shift acelera · arraste para olhar · H casa · T zona central.</span><br>
<a href="/" style="color:#8de3ff">← Voltar ao jogo WebGL2 completo</a> · <a href="/?renderer=webgpu&amp;forceWebGL=1" style="color:#8de3ff">Testar prévia em WebGL2</a>`;
document.body.appendChild(ui);
const status = ui.querySelector('#gpu-status');
const counts = ui.querySelector('#gpu-count');
const anaStatus = ui.querySelector('#gpu-ana');
let renderer;
try {
  const response = await fetch('/api/scene');
  if (!response.ok) throw new Error(`API de cena respondeu HTTP ${response.status}`);
  const {scene: world, staticGlbProps, missingDynamicProps} = composePreviewScene(await response.json());
  const materials = createThreeMaterials();
  const built = createThreeScene(world, {materialFactory: materials.factory});
  let props = {placed: 0, omitted: staticGlbProps.length};
  const forceWebGL = new URLSearchParams(location.search).get('forceWebGL') === '1';
  renderer = new THREE.WebGPURenderer({canvas, antialias:true, forceWebGL});
  await renderer.init();
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU inicializado (renderização por verificar)' : renderer.backend.isWebGLBackend ? 'WebGL2 fallback — WebGPU indisponível ou forçado' : 'Backend desconhecido';
  status.textContent = `${backend} · Three.js r${THREE.REVISION}`;
  function showCounts() {
    counts.textContent = `${built.report.boxes} caixas / ${built.report.batches} lotes · ${built.report.ramps} rampas · ${built.report.doors} portas e ${built.report.furniture} móveis estáticos · ${built.report.meshes} malhas base · ${built.report.omitted} entidades não portadas · ${props.placed} GLBs carregados / ${props.omitted} pendentes ou em falta · ${missingDynamicProps} props dinâmicos ausentes · texturas: ${materials.progress.loaded} carregadas / ${materials.progress.failed} falhas`;
  }
  showCounts();
  const textureStatusTimer = window.setInterval(() => {
    showCounts();
    if (materials.progress.pending === 0) clearInterval(textureStatusTimer);
  }, 1000);
  loadHouseProps(built.root, staticGlbProps).then(result => {
    props = result; showCounts();
    if (result.errors.length) console.warn('[CUANDA][GLB]', result.errors);
  }).catch(err => console.error('[CUANDA][GLB]', err));
  let ana = null, anaPack = null, mirrorStopped = false;
  window.addEventListener('pagehide', () => { mirrorStopped = true; }, { once:true });
  loadAnaVisual().then(({visual, pack}) => {
    if (mirrorStopped) return;
    ana = visual; anaPack = pack; built.root.add(visual.mesh);
    const poll = async () => {
      if (mirrorStopped) return;
      try {
        const res = await fetch('/api/state', {cache:'no-store'});
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const state = await res.json();
        if (applyAnaSnapshot(ana, state)) anaStatus.textContent = `Ana: pose animada, posição do servidor (tick ${state.tick}); sem IK/interações`;
      } catch (err) { anaStatus.textContent = 'Ana: sincronização indisponível; última posição mantida'; }
      if (!mirrorStopped) window.setTimeout(poll, 500);
    };
    poll();
  }).catch(err => { anaStatus.textContent = 'Ana não carregada: ' + String(err.message || err); console.warn('[CUANDA][ANA]', err); });

  let deviceLost = false;
  if (renderer.backend.isWebGPUBackend && renderer.backend.device?.lost) {
    renderer.backend.device.lost.then(info => {
      deviceLost = true;
      status.textContent = 'Dispositivo WebGPU perdido: ' + (info.message || info.reason || 'erro') + '. Use a prévia WebGL2 ou volte ao jogo.';
      renderer.setAnimationLoop(null);
    });
  }
  const camera = new THREE.PerspectiveCamera(65, 1, 0.08, 500);
  let yaw = 0, pitch = -0.15;
  function setView(x,y,z, targetX,targetY,targetZ) {
    camera.position.set(x,y,z); camera.lookAt(targetX,targetY,targetZ);
    camera.rotation.order = 'YXZ'; yaw = camera.rotation.y; pitch = camera.rotation.x;
  }
  setView(-39, 9, 20, -53, 2, -5);
  function resize() {
    const width = Math.max(1, window.innerWidth), height = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
  }
  resize(); window.addEventListener('resize', resize);
  const pressed = new Set();
  window.addEventListener('keydown', e => {
    if (['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
    pressed.add(e.code);
    if (e.code === 'KeyH') setView(-39,9,20,-53,2,-5);
    if (e.code === 'KeyT') setView(0,8,28,0,1,0);
  });
  window.addEventListener('keyup', e => pressed.delete(e.code));
  window.addEventListener('blur', () => pressed.clear());
  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', e => {dragging = true; lastX=e.clientX; lastY=e.clientY; canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove', e => { if (!dragging) return; yaw -= (e.clientX-lastX)*0.004; pitch = Math.max(-1.5,Math.min(1.5,pitch-(e.clientY-lastY)*0.004)); lastX=e.clientX; lastY=e.clientY; });
  canvas.addEventListener('pointerup', () => dragging=false);
  canvas.addEventListener('pointercancel', () => dragging=false);
  let last = performance.now();
  await renderer.setAnimationLoop(now => {
    if (deviceLost) return;
    const dt = Math.min((now-last)/1000, 0.05); last=now;
    if (ana && anaPack && ana.snapshot) stepAnaVisual(ana, anaPack, dt);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    const speed = (pressed.has('ShiftLeft') || pressed.has('ShiftRight') ? 18 : 7) * dt;
    const forward = Number(pressed.has('KeyW') || pressed.has('ArrowUp')) - Number(pressed.has('KeyS') || pressed.has('ArrowDown'));
    const strafe = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) - Number(pressed.has('KeyA') || pressed.has('ArrowLeft'));
    camera.translateX(strafe * speed); camera.translateZ(-forward * speed);
    camera.position.y += (Number(pressed.has('KeyE')) - Number(pressed.has('KeyQ'))) * speed;
    renderer.render(built.scene, camera);
  });
} catch (error) {
  console.error('[CUANDA][WEBGPU PREVIEW]', error);
  status.textContent = 'Falha ao iniciar: ' + String(error?.message || error);
  if (renderer) renderer.dispose();
}
