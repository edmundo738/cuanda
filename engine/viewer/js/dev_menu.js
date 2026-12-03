/**
 * engine/viewer/js/dev_menu.js
 * Live Developer Menu for Cúanda Engine — Animation & Physics Research Facility.
 * Toggle with [F2] or HUD button. Does NOT pause or block the live simulation!
 */

import { FACILITY_ZONES } from './facility_world.js';
import { setCameraMode, triggerPlayerAction } from './player_controller.js';
import { createFacilityNpc, setFacilityNpcSkin } from './facility_npcs.js';

export function initDeveloperMenu(api) {
  // api exposes live references & callbacks from renderer.js:
  // { player, getSceneData, getAnaPack, getGalleryDolls, getFacilityNpcs, getDynamicProps,
  //   navGrid, diagFlags, getPerfStats, teleportDev, spawnDynamicProp, spawnStaticBarrier,
  //   removeEntityById, rebuildNavGrid }

  const root = document.createElement('div');
  root.id = 'cuanda-dev-menu';
  root.style.cssText = `
    position: fixed; top: 56px; left: 12px; width: 356px; max-height: calc(100vh - 118px);
    background: rgba(13, 18, 26, 0.94); border: 1px solid rgba(94, 196, 255, 0.55);
    border-radius: 10px; color: #e4edf6; font-family: ui-monospace, Menlo, Consolas, monospace;
    font-size: 11px; z-index: 40; display: none; flex-direction: column; overflow: hidden;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65); backdrop-filter: blur(8px);
  `;

  root.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#162232;border-bottom:1px solid rgba(94,196,255,0.3);">
      <strong style="color:#5ec4ff;font-size:12px;">🛠 CÚANDA DEVELOPER MENU [F2]</strong>
      <button id="dev-close" style="background:#2b3c4f;color:#fff;border:1px solid #597490;border-radius:4px;padding:2px 7px;cursor:pointer;">✕</button>
    </div>
    <div id="dev-tabs" style="display:flex;flex-wrap:wrap;gap:3px;padding:6px;background:#101722;border-bottom:1px solid rgba(255,255,255,0.08);">
      <button data-tab="cam" class="dev-tab active">Camera</button>
      <button data-tab="player" class="dev-tab">Player</button>
      <button data-tab="gallery" class="dev-tab">Gallery</button>
      <button data-tab="world" class="dev-tab">World</button>
      <button data-tab="npcs" class="dev-tab">NPCs</button>
      <button data-tab="diag" class="dev-tab">Diag</button>
      <button data-tab="cors" class="dev-tab">CORS</button>
    </div>
    <div id="dev-body" style="padding:10px;overflow-y:auto;flex:1;line-height:1.5;"></div>
  `;

  const style = document.createElement('style');
  style.textContent = `
    #cuanda-dev-menu .dev-tab {
      background: #1c2838; color: #a7bfd6; border: 1px solid #32465e;
      border-radius: 4px; padding: 3px 7px; cursor: pointer; font-family: inherit; font-size: 10px;
    }
    #cuanda-dev-menu .dev-tab.active { background: #2c5b82; color: #fff; border-color: #6bc6ff; font-weight: 700; }
    #cuanda-dev-menu .dev-btn {
      background: #233447; color: #eef5fc; border: 1px solid #486482; border-radius: 4px;
      padding: 4px 8px; cursor: pointer; font-family: inherit; font-size: 10.5px; margin: 2px;
    }
    #cuanda-dev-menu .dev-btn:hover { background: #314b68; }
    #cuanda-dev-menu .dev-btn.accent { background: #2d5c48; border-color: #6ce0a8; color: #dcffef; }
    #cuanda-dev-menu .dev-btn.danger { background: #5a262c; border-color: #e06c75; color: #ffe3e6; }
    #cuanda-dev-menu .dev-sec {
      margin-bottom: 9px; padding-bottom: 8px; border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    #cuanda-dev-menu .dev-sec-title { color: #f3b35c; font-weight: 700; margin-bottom: 4px; font-size: 11px; }
    #cuanda-dev-menu select, #cuanda-dev-menu input[type="range"] {
      width: 100%; background: #192432; color: #fff; border: 1px solid #3c536d; border-radius: 4px; padding: 3px;
    }
    #cuanda-dev-menu .kv { display: flex; justify-content: space-between; font-size: 10.5px; margin: 1px 0; }
    #cuanda-dev-menu .kv span:first-child { color: #9ab4cc; }
    #cuanda-dev-menu .kv span:last-child { color: #e9f3ff; font-weight: 600; }
  `;
  document.head.appendChild(style);
  document.body.appendChild(root);

  let isOpen = false;
  let activeTab = 'cam';
  let selectedNpcId = 201;
  let selectedWorldPropId = null;

  function setOpen(open) {
    isOpen = open;
    root.style.display = isOpen ? 'flex' : 'none';
    if (isOpen) {
      if (document.pointerLockElement) document.exitPointerLock();
      renderTab();
    }
  }

  root.querySelector('#dev-close').addEventListener('click', () => setOpen(false));
  root.querySelectorAll('.dev-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      root.querySelectorAll('.dev-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderTab();
    });
  });

  const body = root.querySelector('#dev-body');

  function renderTab() {
    if (!isOpen) return;
    const p = api.player;
    const pack = api.getAnaPack();
    const dolls = api.getGalleryDolls();
    const facNpcs = api.getFacilityNpcs();
    const props = api.getDynamicProps();
    const scene = api.getSceneData();

    if (activeTab === 'cam') {
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Camera Mode [V]</div>
          <button class="dev-btn ${p.camMode==='third_person'?'accent':''}" id="dm-cam-3p">Third Person</button>
          <button class="dev-btn ${p.camMode==='first_person'?'accent':''}" id="dm-cam-1p">First Person</button>
          <button class="dev-btn ${p.camMode==='free_cam'?'accent':''}" id="dm-cam-free">Free Camera</button>
          <div style="margin-top:6px;">
            <label>FreeCam Speed: <strong id="dm-fc-spd-v">${p.freeCamSpeed.toFixed(1)} m/s</strong></label>
            <input type="range" id="dm-fc-spd" min="2" max="28" step="0.5" value="${p.freeCamSpeed}" />
            <label style="display:block;margin-top:4px;"><input type="checkbox" id="dm-fc-fly" ${p.freeCamFly?'checked':''}/> FreeCam Fly Mode (6-DOF)</label>
          </div>
          <div style="margin-top:6px;">
            <label>3P Distance: <strong id="dm-3p-dist-v">${p.camDist.toFixed(1)} m</strong></label>
            <input type="range" id="dm-3p-dist" min="1.6" max="8.0" step="0.2" value="${p.camDist}" />
            <label>3P Height: <strong id="dm-3p-h-v">${p.camHeight.toFixed(2)} m</strong></label>
            <input type="range" id="dm-3p-h" min="1.0" max="2.4" step="0.05" value="${p.camHeight}" />
          </div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Dev Explicit Teleport (Zones)</div>
          <div style="font-size:10px;color:#8faac2;margin-bottom:4px;">Explicit developer shortcut — walking via bridge & roads is always open!</div>
          <div id="dm-zone-btns"></div>
        </div>
      `;
      body.querySelector('#dm-cam-3p').onclick = () => { setCameraMode(p, 'third_person'); renderTab(); };
      body.querySelector('#dm-cam-1p').onclick = () => { setCameraMode(p, 'first_person'); renderTab(); };
      body.querySelector('#dm-cam-free').onclick = () => { setCameraMode(p, 'free_cam'); renderTab(); };
      body.querySelector('#dm-fc-spd').oninput = (e) => { p.freeCamSpeed = parseFloat(e.target.value); body.querySelector('#dm-fc-spd-v').textContent = `${p.freeCamSpeed.toFixed(1)} m/s`; };
      body.querySelector('#dm-fc-fly').onchange = (e) => { p.freeCamFly = e.target.checked; };
      body.querySelector('#dm-3p-dist').oninput = (e) => { p.camDist = parseFloat(e.target.value); body.querySelector('#dm-3p-dist-v').textContent = `${p.camDist.toFixed(1)} m`; };
      body.querySelector('#dm-3p-h').oninput = (e) => { p.camHeight = parseFloat(e.target.value); body.querySelector('#dm-3p-h-v').textContent = `${p.camHeight.toFixed(2)} m`; };
      const zb = body.querySelector('#dm-zone-btns');
      for (const z of FACILITY_ZONES) {
        const b = document.createElement('button');
        b.className = 'dev-btn';
        b.textContent = z.name;
        b.onclick = () => api.teleportDev(z.pos, z.yaw, z.name);
        zb.appendChild(b);
      }
    } else if (activeTab === 'player') {
      const clipKeys = pack ? Object.keys(pack.clips) : [];
      const ov = p.devAnimOverride;
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Ana Animation Override (${clipKeys.length} Real CC0 Clips)</div>
          <label style="display:block;margin-bottom:5px;"><input type="checkbox" id="dm-ov-en" ${ov.enabled?'checked':''}/> Enable Manual Clip Playback on Ana</label>
          <select id="dm-ov-clip">${clipKeys.map((k) => `<option value="${k}" ${ov.clip===k?'selected':''}>${k} (${pack.clips[k].category || ''})</option>`).join('')}</select>
          <div style="margin-top:5px;">
            <button class="dev-btn accent" id="dm-ov-play">${ov.paused ? '▶ Play' : '⏸ Pause'}</button>
            <button class="dev-btn" id="dm-ov-rst">↺ Restart</button>
            <label style="margin-left:6px;"><input type="checkbox" id="dm-ov-loop" ${ov.loop?'checked':''}/> Loop</label>
          </div>
          <div style="margin-top:5px;">
            <label>Playback Speed: <strong id="dm-ov-spd-v">${ov.speed.toFixed(2)}x</strong></label>
            <input type="range" id="dm-ov-spd" min="0.1" max="2.0" step="0.05" value="${ov.speed}" />
          </div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Trigger Player Actions</div>
          <button class="dev-btn" data-act="punch_jab">Punch Jab [F]</button>
          <button class="dev-btn" data-act="punch_cross">Punch Cross</button>
          <button class="dev-btn" data-act="kick">Kick [K]</button>
          <button class="dev-btn" data-act="roll">Roll [Z]</button>
          <button class="dev-btn" data-act="throw">Throw [Q]</button>
          <button class="dev-btn" data-act="wave">Wave [G]</button>
          <button class="dev-btn" data-act="cheer">Cheer</button>
          <button class="dev-btn" data-act="dance">Dance [H]</button>
          <button class="dev-btn danger" id="dm-hit-seq">Test Hit → Fall → Recover [X]</button>
        </div>
      `;
      body.querySelector('#dm-ov-en').onchange = (e) => { ov.enabled = e.target.checked; };
      body.querySelector('#dm-ov-clip').onchange = (e) => { ov.clip = e.target.value; ov.phase = 0; ov.enabled = true; body.querySelector('#dm-ov-en').checked = true; };
      body.querySelector('#dm-ov-play').onclick = () => { ov.paused = !ov.paused; renderTab(); };
      body.querySelector('#dm-ov-rst').onclick = () => { ov.phase = 0; };
      body.querySelector('#dm-ov-loop').onchange = (e) => { ov.loop = e.target.checked; };
      body.querySelector('#dm-ov-spd').oninput = (e) => { ov.speed = parseFloat(e.target.value); body.querySelector('#dm-ov-spd-v').textContent = `${ov.speed.toFixed(2)}x`; };
      body.querySelectorAll('[data-act]').forEach((b) => {
        b.onclick = () => { ov.enabled = false; triggerPlayerAction(p, b.dataset.act, pack, { eventText: `Action: ${b.dataset.act}` }); };
      });
      body.querySelector('#dm-hit-seq').onclick = () => {
        ov.enabled = false;
        p.recoveryChain = ['death', 'recover'];
        triggerPlayerAction(p, 'hit_head', pack, { eventText: 'Testing Hit -> Fall Down -> Recover sequence!' });
      };
    } else if (activeTab === 'gallery') {
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Zone A · Animation Showcase (${dolls.length} Auto-Synced Dolls)</div>
          <button class="dev-btn accent" id="dm-gal-playall">▶ Play All</button>
          <button class="dev-btn" id="dm-gal-pauseall">⏸ Pause All</button>
          <button class="dev-btn" id="dm-gal-goto">📍 Go to Gallery</button>
        </div>
        <div style="max-height:360px;overflow-y:auto;">
          ${dolls.map((d) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:3px 2px;border-bottom:1px solid rgba(255,255,255,0.06);">
              <span style="color:#d6e5f5;">#${String(d.index+1).padStart(2,'0')} <strong>${d.clipKey}</strong> <em style="color:#89a5be;font-size:9.5px;">(${d.category})</em></span>
              <span>
                <button class="dev-btn" data-doll-toggle="${d.index}">${d.paused ? '▶' : '⏸'}</button>
                <button class="dev-btn" data-doll-tp="${d.index}">👁</button>
              </span>
            </div>
          `).join('')}
        </div>
      `;
      body.querySelector('#dm-gal-playall').onclick = () => { dolls.forEach((d) => { d.paused = false; }); renderTab(); };
      body.querySelector('#dm-gal-pauseall').onclick = () => { dolls.forEach((d) => { d.paused = true; }); renderTab(); };
      body.querySelector('#dm-gal-goto').onclick = () => api.teleportDev([52.0, 0.03, -13.5], 0, 'Zone A Gallery');
      body.querySelectorAll('[data-doll-toggle]').forEach((b) => {
        b.onclick = () => { const d = dolls[+b.dataset.dollToggle]; if (d) d.paused = !d.paused; renderTab(); };
      });
      body.querySelectorAll('[data-doll-tp]').forEach((b) => {
        b.onclick = () => { const d = dolls[+b.dataset.dollTp]; if (d) api.teleportDev([d.x, 0.06, d.z + 1.9], 0, `Doll #${d.index+1} (${d.clipKey})`); };
      });
    } else if (activeTab === 'world') {
      const barriers = (scene && scene.entities) ? scene.entities.filter((e) => e.toggleable) : [];
      if (!selectedWorldPropId && props.length) selectedWorldPropId = props[0].id;
      const selProp = props.find((pr) => pr.id === selectedWorldPropId);
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Zone C Temporary Navigation Barriers (Live A* Test)</div>
          ${barriers.map((b) => `
            <div style="display:flex;justify-content:space-between;align-items:center;margin:3px 0;">
              <span>${b.name}: <strong style="color:${b.disabled?'#7ae9b1':'#ff7888'}">${b.disabled?'OPEN':'BLOCKED'}</strong></span>
              <button class="dev-btn ${b.disabled?'':'danger'}" data-bar="${b.id}">${b.disabled?'Enable Barrier':'Disable Barrier'}</button>
            </div>
          `).join('')}
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Spawn World Objects (In Front of Player)</div>
          <button class="dev-btn accent" id="dm-sp-crate">+ Crate</button>
          <button class="dev-btn accent" id="dm-sp-sphere">+ Sphere</button>
          <button class="dev-btn" id="dm-sp-wall">+ Temp Wall (Rebuilds A*)</button>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Transform Dynamic Prop (${props.length} active)</div>
          <select id="dm-prop-sel">${props.map((pr) => `<option value="${pr.id}" ${pr.id===selectedWorldPropId?'selected':''}>${pr.name} (${pr.shape})</option>`).join('')}</select>
          ${selProp ? `
            <div style="margin-top:5px;">
              <button class="dev-btn" id="dm-px-">-X</button><button class="dev-btn" id="dm-px+">+X</button>
              <button class="dev-btn" id="dm-py+">+Y</button>
              <button class="dev-btn" id="dm-pz-">-Z</button><button class="dev-btn" id="dm-pz+">+Z</button>
              <button class="dev-btn" id="dm-prot">Rot +30°</button>
              <button class="dev-btn" id="dm-pscl+">Scale +</button>
              <button class="dev-btn" id="dm-pscl-">Scale -</button>
              <button class="dev-btn danger" id="dm-pdel">Delete</button>
            </div>
          ` : ''}
        </div>
      `;
      body.querySelectorAll('[data-bar]').forEach((btn) => {
        btn.onclick = () => {
          const ent = scene.entities.find((e) => e.id === +btn.dataset.bar);
          if (ent) {
            ent.disabled = !ent.disabled;
            api.rebuildNavGrid();
            p.lastEvent = `${ent.name} -> ${ent.disabled ? 'OPEN (passable)' : 'BLOCKED (NPCs re-routing via A*!)'}`;
            renderTab();
          }
        };
      });
      body.querySelector('#dm-sp-crate').onclick = () => { selectedWorldPropId = api.spawnDynamicProp('box'); api.rebuildNavGrid(); renderTab(); };
      body.querySelector('#dm-sp-sphere').onclick = () => { selectedWorldPropId = api.spawnDynamicProp('sphere'); api.rebuildNavGrid(); renderTab(); };
      body.querySelector('#dm-sp-wall').onclick = () => { api.spawnStaticBarrier(); renderTab(); };
      const selEl = body.querySelector('#dm-prop-sel');
      if (selEl) selEl.onchange = (e) => { selectedWorldPropId = +e.target.value; renderTab(); };
      if (selProp) {
        body.querySelector('#dm-px-').onclick = () => { selProp.x -= 0.5; api.rebuildNavGrid(); };
        body.querySelector('#dm-px+').onclick = () => { selProp.x += 0.5; api.rebuildNavGrid(); };
        body.querySelector('#dm-py+').onclick = () => { selProp.y += 0.5; selProp.vy = 0; api.rebuildNavGrid(); };
        body.querySelector('#dm-pz-').onclick = () => { selProp.z -= 0.5; api.rebuildNavGrid(); };
        body.querySelector('#dm-pz+').onclick = () => { selProp.z += 0.5; api.rebuildNavGrid(); };
        body.querySelector('#dm-prot').onclick = () => { selProp.rotY += Math.PI / 6; api.rebuildNavGrid(); };
        body.querySelector('#dm-pscl+').onclick = () => { selProp.size = selProp.size.map((s) => Math.min(2.2, s * 1.2)); api.rebuildNavGrid(); };
        body.querySelector('#dm-pscl-').onclick = () => { selProp.size = selProp.size.map((s) => Math.max(0.16, s * 0.85)); api.rebuildNavGrid(); };
        body.querySelector('#dm-pdel').onclick = () => {
          const idx = props.indexOf(selProp);
          if (idx >= 0) props.splice(idx, 1);
          selectedWorldPropId = props[0] ? props[0].id : null;
          api.rebuildNavGrid();
          renderTab();
        };
      }
    } else if (activeTab === 'npcs') {
      const selNpc = facNpcs.find((n) => n.id === selectedNpcId) || facNpcs[0];
      if (selNpc) selectedNpcId = selNpc.id;
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Facility Autonomous NPCs (${facNpcs.length})</div>
          <select id="dm-npc-sel">${facNpcs.map((n) => `<option value="${n.id}" ${n.id===selectedNpcId?'selected':''}>${n.name} [${n.skin}] (${n.state})</option>`).join('')}</select>
          <div style="margin-top:5px;">
            <button class="dev-btn accent" id="dm-npc-spawn">+ Spawn Test NPC Here</button>
            ${selNpc ? `<button class="dev-btn" id="dm-npc-tp">👁 Go To NPC</button>` : ''}
            ${selNpc && selNpc.id >= 208 ? `<button class="dev-btn danger" id="dm-npc-del">Remove</button>` : ''}
          </div>
        </div>
        ${selNpc ? `
          <div class="dev-sec">
            <div class="dev-sec-title">Selected: ${selNpc.name}</div>
            <div class="kv"><span>Objective:</span><span>${selNpc.objectiveLabel}</span></div>
            <div class="kv"><span>Nav State:</span><span>${selNpc.blocked ? 'BLOCKED' : selNpc.state} (replans: ${selNpc.replanCount})</span></div>
            <div class="kv"><span>Clip / Speed:</span><span>${selNpc.activeClip} · ${selNpc.localSpeed.toFixed(2)} m/s</span></div>
            <div style="margin-top:6px;">
              <button class="dev-btn" id="dm-npc-pause">${selNpc.paused ? '▶ Resume' : '⏸ Pause'}</button>
              <button class="dev-btn" id="dm-npc-replan">↻ Force New Route</button>
              <button class="dev-btn accent" id="dm-npc-send">📍 Set Goal = Player Pos</button>
            </div>
          </div>
          <div class="dev-sec">
            <div class="dev-sec-title">Switch NPC Skin (Preserves Task & State!)</div>
            ${['ana', 'mateus', 'kito', 'dummy'].map((sk) => `
              <button class="dev-btn ${selNpc.skin===sk?'accent':''}" data-skin="${sk}">${sk.toUpperCase()}</button>
            `).join('')}
          </div>
        ` : ''}
      `;
      body.querySelector('#dm-npc-sel').onchange = (e) => { selectedNpcId = +e.target.value; renderTab(); };
      body.querySelector('#dm-npc-spawn').onclick = () => {
        const sinY = Math.sin(p.yaw), cosY = Math.cos(p.yaw);
        const sx = p.x + sinY * 2.2, sz = p.z - cosY * 2.2;
        const n = createFacilityNpc({
          name: `Test_NPC_${facNpcs.length + 1}`,
          role: 'custom',
          skin: 'ana',
          pos: [sx, p.y, sz],
          speed: 1.8,
          objectiveLabel: 'Custom Nav Agent',
          patrolPoints: [[sx + 6, sz], [sx, sz + 6], [sx, sz]],
        });
        facNpcs.push(n);
        selectedNpcId = n.id;
        renderTab();
      };
      if (selNpc) {
        body.querySelector('#dm-npc-tp').onclick = () => api.teleportDev([selNpc.x, selNpc.y, selNpc.z + 2.4], 0, selNpc.name);
        const delBtn = body.querySelector('#dm-npc-del');
        if (delBtn) delBtn.onclick = () => {
          const i = facNpcs.indexOf(selNpc);
          if (i >= 0) facNpcs.splice(i, 1);
          selectedNpcId = facNpcs[0] ? facNpcs[0].id : 0;
          renderTab();
        };
        body.querySelector('#dm-npc-pause').onclick = () => { selNpc.paused = !selNpc.paused; renderTab(); };
        body.querySelector('#dm-npc-replan').onclick = () => { selNpc.navVersionSeen = -1; selNpc.route = []; p.lastEvent = `Forced A* replan for ${selNpc.name}`; };
        body.querySelector('#dm-npc-send').onclick = () => {
          selNpc.patrolPoints = [[p.x, p.z], [selNpc.x, selNpc.z]];
          selNpc.patrolIndex = 0;
          selNpc.useAStar = true;
          selNpc.navVersionSeen = -1;
          selNpc.objectiveLabel = `Navigate to (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`;
          renderTab();
        };
        body.querySelectorAll('[data-skin]').forEach((b) => {
          b.onclick = () => {
            setFacilityNpcSkin(selNpc, b.dataset.skin);
            p.lastEvent = `Switched ${selNpc.name} skin -> ${b.dataset.skin.toUpperCase()} (task preserved!)`;
            renderTab();
          };
        });
      }
    } else if (activeTab === 'diag') {
      const perf = api.getPerfStats();
      const ik = p.animState.lastIkDiag || {};
      const t1 = facNpcs.find((n) => n.role === 'track_bridge');
      const t2 = facNpcs.find((n) => n.role === 'track_flat');
      const t3 = facNpcs.find((n) => n.role === 'track_uneven');
      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">3D Diagnostic Overlays</div>
          <label style="display:block;"><input type="checkbox" id="dm-d-routes" ${api.diagFlags.showRoutes?'checked':''}/> Show NPC A* Routes & Goals</label>
          <label style="display:block;"><input type="checkbox" id="dm-d-feet" ${api.diagFlags.showFootContacts?'checked':''}/> Show Foot Contact Points (IK)</label>
          <label style="display:block;"><input type="checkbox" id="dm-d-cols" ${api.diagFlags.showColliders?'checked':''}/> Highlight Blocking Colliders</label>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Live Telemetry (Player Ana + Engine)</div>
          <div class="kv"><span>FPS / CPU Frame:</span><span>${perf.fps} FPS · ${perf.cpuMs.toFixed(2)} ms</span></div>
          <div class="kv"><span>Camera Mode:</span><span>${p.camMode}</span></div>
          <div class="kv"><span>Player Speed / Posture:</span><span>${p.horizSpeed.toFixed(2)} m/s · ${p.crouching?'crouch':p.posture}</span></div>
          <div class="kv"><span>Active Clip:</span><span>${p.activeClip}</span></div>
          <div class="kv"><span>Rig / Bones:</span><span>Ana GLB (19 bones, GPU skinned)</span></div>
          <div class="kv"><span>Foot Ground L / R:</span><span>${(ik.lGroundY||0).toFixed(2)}m / ${(ik.rGroundY||0).toFixed(2)}m</span></div>
          <div class="kv"><span>Foot Lock L / R:</span><span>${ik.lLocked?'LOCK':'SWING'} / ${ik.rLocked?'LOCK':'SWING'}</span></div>
          <div class="kv"><span>Pelvis Comp Y:</span><span>${((ik.pelvisCompY||0)*100).toFixed(1)} cm</span></div>
          <div class="kv"><span>Gallery / Facility NPCs:</span><span>${dolls.length} dolls / ${facNpcs.length} active</span></div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Zone B · Parallel Tracks Comparison</div>
          <div class="kv"><span>Track 1 (Bridge):</span><span>Y=${t1?t1.y.toFixed(2):'0'}m · ${t1?t1.localSpeed.toFixed(2):'0'}m/s · Lap ${t1&&t1.lastLapTime?t1.lastLapTime.toFixed(1)+'s':'run'}</span></div>
          <div class="kv"><span>Track 2 (Flat):</span><span>Y=${t2?t2.y.toFixed(2):'0'}m · ${t2?t2.localSpeed.toFixed(2):'0'}m/s · Lap ${t2&&t2.lastLapTime?t2.lastLapTime.toFixed(1)+'s':'run'}</span></div>
          <div class="kv"><span>Track 3 (Uneven):</span><span>Y=${t3?t3.y.toFixed(2):'0'}m · ${t3?t3.localSpeed.toFixed(2):'0'}m/s · Replans ${t3?t3.replanCount:0}</span></div>
        </div>
      `;
      body.querySelector('#dm-d-routes').onchange = (e) => { api.diagFlags.showRoutes = e.target.checked; };
      body.querySelector('#dm-d-feet').onchange = (e) => { api.diagFlags.showFootContacts = e.target.checked; };
      body.querySelector('#dm-d-cols').onchange = (e) => { api.diagFlags.showColliders = e.target.checked; };
    } else if (activeTab === 'cors') {
      const cors = api.cors;
      const clk = api.worldClock;
      const cSnap = clk ? clk.snapshot() : null;
      const pSum = cors ? cors.perf.getSummary() : null;
      const recBadge = cors && cors.recording
        ? (cors.storageStatus === 'degraded' ? '<span style="color:#ff9d5c;">DEGRADED</span>' : '<span style="color:#7ae9b1;">● REC ACTIVE</span>')
        : '<span style="color:#ff8b8b;">STOPPED</span>';

      body.innerHTML = `
        <div class="dev-sec">
          <div class="dev-sec-title">Observability / Session Inspector (CORS)</div>
          <div class="kv"><span>Recording State:</span><span>${recBadge}</span></div>
          <div class="kv"><span>Session ID:</span><span style="font-size:10px;">${cors ? cors.sessionId : 'UNKNOWN'}</span></div>
          <div class="kv"><span>Storage State:</span><span>${cors ? cors.storageStatus : 'UNKNOWN'} ${cors && cors.storageErrorCount ? `(err:${cors.storageErrorCount})` : ''}</span></div>
          <div class="kv"><span>Workspace Path:</span><span style="font-size:9.5px;">${cors && cors.workspaceDir ? cors.workspaceDir : 'sessions/' + (cors ? cors.sessionId : '')}</span></div>
          <div style="margin-top:5px;">
            <label>Level:
              <select id="dm-cors-lvl" style="width:auto;display:inline-block;margin-left:4px;">
                ${['off','events','telemetry','full'].map((lv) => `<option value="${lv}" ${cors&&cors.level===lv?'selected':''}>${lv}</option>`).join('')}
              </select>
            </label>
            <button class="dev-btn accent" id="dm-cors-rep">📝 Report [0]</button>
          </div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">World Clock &amp; Day/Night (3 Time References)</div>
          <div class="kv"><span>Game Time:</span><span>Day ${cSnap?cSnap.game_day:'?'} · ${cSnap?cSnap.game_time:'?'} (${cSnap?cSnap.day_phase:'?'})</span></div>
          <div class="kv"><span>Simulation Time:</span><span>${cSnap?cSnap.timestamp_simulation.toFixed(2):'0'}s · tick #${cSnap?cSnap.simulation_tick:0}</span></div>
          <div class="kv"><span>Real Session Time:</span><span>${cSnap?cSnap.real_session_seconds.toFixed(1):'0'}s ${cSnap&&cSnap.paused?'(SIM PAUSED)':''}</span></div>
          <div style="margin-top:4px;">
            <label>Time Scale: <strong id="dm-ts-v">${clk ? clk.timeScale.toFixed(0) : 60}x</strong></label>
            <input type="range" id="dm-ts-rng" min="0" max="600" step="10" value="${clk ? clk.timeScale : 60}" />
          </div>
          <div style="margin-top:4px;">
            <button class="dev-btn" id="dm-t-dawn">🌅 06:15</button>
            <button class="dev-btn" id="dm-t-day">☀ 12:00</button>
            <button class="dev-btn" id="dm-t-dusk">🌇 18:15</button>
            <button class="dev-btn" id="dm-t-night">🌙 22:30</button>
          </div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Session Counters &amp; Performance</div>
          <div class="kv"><span>Events / Ring Buffer:</span><span>${cors?cors.totalEvents:0} total (${cors?cors.ringEvents.length:0} buffered)</span></div>
          <div class="kv"><span>Incidents / Reports / Captures:</span><span>${cors?cors.totalIncidents:0} / ${cors?cors.totalReports:0} / ${cors?cors.totalCaptures:0}</span></div>
          <div class="kv"><span>FPS · Frame (P95 / P99):</span><span>${pSum?pSum.fps:0} · ${pSum?pSum.frameMs.toFixed(2):0}ms (${pSum?pSum.p95Ms.toFixed(1):0}/${pSum?pSum.p99Ms.toFixed(1):0})</span></div>
          <div class="kv"><span>CORS Cost (col/ser/cap):</span><span>${pSum?`${pSum.collectMs.toFixed(3)}/${pSum.serializeMs.toFixed(3)}/${pSum.captureMs.toFixed(3)}ms`:'UNKNOWN'}</span></div>
          <div class="kv"><span>Rate · Size · Mem:</span><span>${pSum?pSum.eventsPerSec:0} ev/s · ${pSum?(pSum.bytesPerMin/1024).toFixed(1):0} KB/m · ${pSum&&pSum.memMb!=null?pSum.memMb+'MB':'UNKNOWN'}</span></div>
        </div>
        <div class="dev-sec">
          <div class="dev-sec-title">Export &amp; Recorded Sessions</div>
          <button class="dev-btn accent" id="dm-cors-exp-json">⬇ Export Session JSON</button>
          <button class="dev-btn" id="dm-cors-exp-log">⬇ Export Narration .log</button>
          <button class="dev-btn" id="dm-cors-list">↻ List Past Sessions</button>
          <div id="dm-cors-sessions-box" style="margin-top:6px;max-height:110px;overflow-y:auto;font-size:10px;color:#b8cfe5;"></div>
        </div>
      `;

      body.querySelector('#dm-cors-lvl').onchange = (e) => { if (cors) cors.setLevel(e.target.value); };
      body.querySelector('#dm-cors-rep').onclick = () => { if (api.openUserReport) api.openUserReport(); };
      body.querySelector('#dm-ts-rng').oninput = (e) => {
        if (clk) clk.setTimeScale(+e.target.value);
        body.querySelector('#dm-ts-v').textContent = `${(+e.target.value).toFixed(0)}x`;
      };
      body.querySelector('#dm-t-dawn').onclick = () => { if (clk) clk.setGameTime(clk.day, 6, 15, 0); renderTab(); };
      body.querySelector('#dm-t-day').onclick = () => { if (clk) clk.setGameTime(clk.day, 12, 0, 0); renderTab(); };
      body.querySelector('#dm-t-dusk').onclick = () => { if (clk) clk.setGameTime(clk.day, 18, 15, 0); renderTab(); };
      body.querySelector('#dm-t-night').onclick = () => { if (clk) clk.setGameTime(clk.day, 22, 30, 0); renderTab(); };

      const triggerDownload = (filename, text, mime) => {
        const blob = new Blob([text], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };

      body.querySelector('#dm-cors-exp-json').onclick = async () => {
        if (!cors) return;
        await cors.flush();
        const data = await cors.exportSession(cors.sessionId);
        if (data) triggerDownload(`${cors.sessionId}.json`, JSON.stringify(data, null, 2), 'application/json');
      };
      body.querySelector('#dm-cors-exp-log').onclick = async () => {
        if (!cors) return;
        await cors.flush();
        const r = await fetch(`/api/cors/session/${encodeURIComponent(cors.sessionId)}/file/narration.log`);
        if (r.ok) triggerDownload(`${cors.sessionId}_narration.log`, await r.text(), 'text/plain');
      };
      body.querySelector('#dm-cors-list').onclick = async () => {
        const box = body.querySelector('#dm-cors-sessions-box');
        if (!cors || !box) return;
        box.textContent = 'A consultar sessões persistidas...';
        const res = await cors.listSessions();
        if (!res || !res.sessions) { box.textContent = 'Falha ao consultar sessões.'; return; }
        box.innerHTML = res.sessions.slice(0, 10).map((s) =>
          `<div style="padding:2px 0;border-bottom:1px solid rgba(255,255,255,0.07);">` +
          `<strong>${s.session_id}</strong> · ${(s.bytes/1024).toFixed(1)} KB · inc:${s.incident_count} · ${s.metadata&&s.metadata.status?s.metadata.status:'?'}` +
          `</div>`
        ).join('') || 'Nenhuma sessão encontrada.';
      };
    }
  }

  // Refresh Diag & CORS tab telemetry cleanly at 2-4Hz while open (no DOM thrashing)
  setInterval(() => {
    if (isOpen && (activeTab === 'diag' || activeTab === 'cors')) renderTab();
  }, 500);

  return {
    toggle: () => setOpen(!isOpen),
    setOpen,
    isOpen: () => isOpen,
    refresh: renderTab,
  };
}
