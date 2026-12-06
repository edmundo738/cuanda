/**
 * engine/viewer/js/sics_inspector_ui.js
 * Cúanda Engine — Live SICS & Smart WFC Architecture Inspector ([F4])
 *
 * Shows real-time Independent Validator status, 11-room NavSim accessibility,
 * per-room spatial inspection (area, openings, solved door swing side, furniture),
 * adaptive staircase planner preview (Straight / L / U), and one-click interactive
 * controls for all windows, doors, and appliances in the modern house!
 */

export function initSicsInspectorUI({ getSics, getHouseReport, getSceneEntities, onActionMessage }) {
  if (typeof document === 'undefined') {
    return { toggle: () => {}, isOpen: () => false, refresh: () => {} };
  }

  let open = false;
  const panel = document.createElement('div');
  panel.id = 'sics-inspector-panel';
  panel.style.cssText = [
    'position:fixed', 'top:60px', 'left:14px', 'width:370px', 'max-height:80vh',
    'overflow-y:auto', 'background:rgba(12,18,26,0.94)',
    'border:1px solid rgba(94,214,152,0.55)', 'border-radius:10px',
    'padding:12px 14px', 'color:#e6f2fa', 'font-family:ui-monospace,monospace',
    'font-size:11px', 'z-index:45', 'display:none',
    'box-shadow:0 16px 48px rgba(0,0,0,0.65)', 'backdrop-filter:blur(8px)',
  ].join(';');

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;border-bottom:1px solid rgba(255,255,255,0.12);padding-bottom:6px;">
      <div>
        <div style="color:#7ae9b1;font-weight:700;font-size:13px;">🏗️ SICS v2.0 + WFC Inteligente</div>
        <div style="color:#9fc0d8;font-size:10px;">Validador Independente · Navegação · Portas &amp; Vidros</div>
      </div>
      <button id="sics-close-btn" style="background:#263646;color:#fff;border:1px solid #4e6980;border-radius:5px;padding:2px 8px;cursor:pointer;">✕</button>
    </div>

    <div id="sics-summary-box" style="background:rgba(255,255,255,0.04);border:1px solid rgba(122,233,177,0.3);border-radius:7px;padding:8px;margin-bottom:9px;line-height:1.5;"></div>

    <details style="margin-bottom:8px;">
      <summary style="cursor:pointer;color:#f3b35c">Detalhes das junções e falhas</summary>
      <pre id="sics-geometry-issues" style="white-space:pre-wrap;max-height:180px;overflow:auto;font-size:10px;color:#d8e6f2"></pre>
    </details>
    <details style="margin-bottom:8px;">
      <summary style="cursor:pointer;color:#d4b3ff">Rastreio da escada construída</summary>
      <pre id="sics-construction-trace" style="white-space:pre-wrap;max-height:180px;overflow:auto;font-size:10px;color:#d8e6f2"></pre>
    </details>
    <div style="margin-bottom:8px;">
      <div style="color:#f3b35c;font-weight:700;margin-bottom:4px;">🎛️ Interação Rápida na Casa</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
        <button id="sics-btn-win"   style="background:#1c4260;color:#dff3ff;border:1px solid #5ec4ff;border-radius:5px;padding:5px 6px;cursor:pointer;font-size:10px;font-weight:700;">🪟 Abrir/Fechar Janelas</button>
        <button id="sics-btn-door"  style="background:#46321b;color:#ffe6c2;border:1px solid #f3b35c;border-radius:5px;padding:5px 6px;cursor:pointer;font-size:10px;font-weight:700;">🚪 Abrir/Fechar Portas</button>
        <button id="sics-btn-app"   style="background:#3a2055;color:#f1dfff;border:1px solid #c084fc;border-radius:5px;padding:5px 6px;cursor:pointer;font-size:10px;font-weight:700;">💡 Luzes &amp; TV</button>
        <button id="sics-btn-reval" style="background:#184735;color:#c9ffe3;border:1px solid #5ed698;border-radius:5px;padding:5px 6px;cursor:pointer;font-size:10px;font-weight:700;">🔍 Revalidar SICS</button>
      </div>
    </div>

    <div style="margin-bottom:8px;">
      <div style="color:#8ad6f0;font-weight:700;margin-bottom:4px;">🏠 Inspecionar Divisão (inspect_space)</div>
      <select id="sics-room-select" style="width:100%;background:#182433;color:#fff;border:1px solid #496682;border-radius:5px;padding:4px 6px;font-family:inherit;font-size:11px;margin-bottom:6px;"></select>
      <div id="sics-room-detail" style="background:rgba(255,255,255,0.03);border:1px solid rgba(138,214,240,0.25);border-radius:6px;padding:7px;line-height:1.45;font-size:10.5px;"></div>
    </div>

    <div>
      <div style="color:#d4b3ff;font-weight:700;margin-bottom:4px;">📐 Teste Escada Adaptativa (Reta → L → U)</div>
      <div style="display:flex;gap:4px;margin-bottom:5px;">
        <button data-stair="5.2,1.8" class="sics-stair-btn" style="flex:1;background:#263646;color:#e4f0fa;border:1px solid #506c86;border-radius:4px;padding:3px;cursor:pointer;font-size:10px;">5.2×1.8m</button>
        <button data-stair="4.0,3.5" class="sics-stair-btn" style="flex:1;background:#263646;color:#e4f0fa;border:1px solid #506c86;border-radius:4px;padding:3px;cursor:pointer;font-size:10px;">4.0×3.5m</button>
        <button data-stair="3.6,2.4" class="sics-stair-btn" style="flex:1;background:#263646;color:#e4f0fa;border:1px solid #506c86;border-radius:4px;padding:3px;cursor:pointer;font-size:10px;">3.6×2.4m</button>
        <button data-stair="2.0,1.2" class="sics-stair-btn" style="flex:1;background:#3d2026;color:#ffd0d6;border:1px solid #b55868;border-radius:4px;padding:3px;cursor:pointer;font-size:10px;">2.0×1.2m</button>
      </div>
      <div id="sics-stair-out" style="background:rgba(255,255,255,0.03);border:1px solid rgba(212,179,255,0.25);border-radius:6px;padding:6px;font-size:10px;color:#d8e6f2;">Clica num vão acima para testar a adaptação automática de escada.</div>
    </div>
  `;
  document.body.appendChild(panel);

  const summaryBox = panel.querySelector('#sics-summary-box');
  const roomSelect = panel.querySelector('#sics-room-select');
  const roomDetail = panel.querySelector('#sics-room-detail');
  const stairOut = panel.querySelector('#sics-stair-out');

  let allWinOpen = false;
  let allDoorOpen = false;
  let allAppOn = true;

  function renderRoomInfo() {
    const sics = getSics();
    if (!sics || !roomSelect.value) {
      roomDetail.textContent = 'A aguardar carga da casa SICS...';
      return;
    }
    const info = sics.inspectSpace(roomSelect.value);
    if (!info.ok) {
      roomDetail.textContent = info.error;
      return;
    }
    const doorLines = info.openings.map((o) => {
      if (o.kind === 'door') {
        return `• Porta <b>${o.id}</b> → abre p/ <span style="color:#7ae9b1">${o.opensIntoRoom || 'interior'}</span> (dobradiça=${o.hingeSide > 0 ? 'D' : 'E'})`;
      }
      return `• ${o.kind === 'panorama' ? 'Panorâmica' : (o.kind === 'garage_door' ? 'Portão' : 'Janela')} <b>${o.id}</b>`;
    }).join('<br>') || '• Espaço aberto (open-plan)';
    const objLines = info.objects.map((o) => `${o.id} (${o.type})`).join(', ') || 'nenhum registado';
    roomDetail.innerHTML = `
      <div><b>${info.room.label}</b> · Piso ${info.room.floorIndex + 1}</div>
      <div>Dimensões: <b>${info.metrics.width}m × ${info.metrics.depth}m</b> (${info.metrics.areaTotal}m²) · Livre: <b style="color:#7ae9b1">${Math.round(info.metrics.freeRatio * 100)}%</b></div>
      <div style="margin-top:4px;color:#b8d7eb;">${doorLines}</div>
      <div style="margin-top:4px;color:#c9d6e2;">Móveis SICS: ${objLines}</div>
    `;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function refresh() {
    const sics = getSics();
    if (sics && getSceneEntities) sics.setSceneEntities(getSceneEntities() || []);
    const rep = (sics ? sics.validate({ runNavSim: true }) : getHouseReport());
    if (!rep) {
      summaryBox.textContent = 'Casa SICS ainda a carregar...';
      return;
    }
    const pass = rep.status === 'PASS';
    const nav = rep.navigation || { status: 'NOT_TESTED', reachableRooms: [], unreachableRooms: [] };
    const stairAudit = rep.geometryAudits?.house_stair;
    const wallAudit = rep.geometryAudits?.house_wall_joints;
    const wallStatus = wallAudit ? (wallAudit.valid ? `PASS (${wallAudit.checkedPieces} peças; união AABB)` : `FALHA: ${wallAudit.issues.length} lacunas/sobreposições`) : 'NÃO TESTADA';
    const slabAudit = rep.geometryAudits?.house_slab_joints;
    const slabStatus = slabAudit ? (slabAudit.valid ? 'PASS (cobertura e junções AABB)' : `FALHA: ${slabAudit.issues.length} (área em falta ${slabAudit.uncoveredArea.toFixed(4)} m²)`) : 'NÃO TESTADA';
    const details = [wallAudit, slabAudit].filter(Boolean).flatMap(a => a.issues || []);
    panel.querySelector('#sics-geometry-issues').textContent = details.length ? details.map(i => JSON.stringify(i)).join('\n') : 'Sem falhas detetadas nas verificações de junção; cobertura limitada a AABB.';
    const trace = sics?.constructionTrace?.house_stair || [];
    panel.querySelector('#sics-construction-trace').textContent = trace.length ? trace.map(e => `${e.seq} ${e.type} ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'seq' && k !== 'type')))}`).join('\n') : 'Sem rastreio.';
    const stairStatus = stairAudit ? (stairAudit.valid ? `PASS (${stairAudit.checkedSteps} degraus; vão e altura livre AABB)` : `FALHA: ${stairAudit.issues.map(i => i.code + (i.obstacle ? ' — ' + i.obstacle : '')).join(', ')}`) : 'NÃO TESTADA';
    summaryBox.innerHTML = `
      <div>SICS (regras verificadas; cobertura parcial): <b style="color:${pass ? '#7ae9b1' : '#ff7b89'}">${rep.status}</b> (Hard: ${rep.hardViolations} · Func: ${rep.functionalViolations})</div>
      <div>Escada construída: <b>${escapeHtml(stairStatus)}</b> · sem teste de avatar/estrutura</div>
      <div>Junções de paredes: <b>${escapeHtml(wallStatus)}</b></div>
      <div>Junções da laje: <b>${escapeHtml(slabStatus)}</b> · apenas corte horizontal</div>
      <div>Estrutura: <b>${rep.counts.walls}</b> paredes · <b>${rep.counts.openings}</b> aberturas · <b>${rep.counts.transitions || 0}</b> transições</div>
      <div>Semântica: <b>${rep.counts.rooms}</b> divisões · <b>${rep.counts.relations}</b> relações espaciais</div>
      <div>Navegação em grelha (portais; não percurso físico): <b style="color:${nav.status === 'PASS' ? '#7ae9b1' : '#ff7b89'}">${nav.status}</b> (${nav.reachableRooms.length}/${rep.counts.rooms} divisões · ${nav.visitedCells || 0} cél.)</div>
    `;
    if (sics && roomSelect.options.length === 0) {
      for (const r of sics.rooms.values()) {
        const opt = document.createElement('option');
        opt.value = r.id;
        opt.textContent = `[Piso ${r.floorIndex + 1}] ${r.label} (${r.id})`;
        roomSelect.appendChild(opt);
      }
    }
    renderRoomInfo();
  }

  roomSelect.addEventListener('change', renderRoomInfo);
  panel.querySelector('#sics-close-btn').addEventListener('click', () => {
    open = false;
    panel.style.display = 'none';
  });

  panel.querySelector('#sics-btn-win').addEventListener('click', () => {
    allWinOpen = !allWinOpen;
    const ents = getSceneEntities() || [];
    let count = 0;
    for (const e of ents) {
      if (e.kind === 11) { e.state_open = allWinOpen; count++; }
    }
    if (onActionMessage) onActionMessage(`${count} janelas da casa ${allWinOpen ? 'ABERTAS' : 'FECHADAS'}!`);
  });

  panel.querySelector('#sics-btn-door').addEventListener('click', () => {
    allDoorOpen = !allDoorOpen;
    const ents = getSceneEntities() || [];
    let count = 0;
    for (const e of ents) {
      if (e.kind === 2 && e.houseZone) { e.state_open = allDoorOpen; count++; }
    }
    if (onActionMessage) onActionMessage(`${count} portas da casa ${allDoorOpen ? 'ABERTAS' : 'FECHADAS'} (lado SICS verificado)!`);
  });

  panel.querySelector('#sics-btn-app').addEventListener('click', () => {
    allAppOn = !allAppOn;
    const ents = getSceneEntities() || [];
    let count = 0;
    for (const e of ents) {
      if (e.kind === 12) {
        e.state_open = allAppOn;
        if (e.applianceKind === 'lamp' || e.applianceKind === 'tv') {
          e.emissive = allAppOn ? (e.applianceKind === 'tv' ? 0.85 : 0.75) : 0.0;
        }
        count++;
      }
    }
    if (onActionMessage) onActionMessage(`${count} aparelhos/luzes da casa ${allAppOn ? 'ATIVADOS' : 'DESATIVADOS'}!`);
  });

  panel.querySelector('#sics-btn-reval').addEventListener('click', () => {
    refresh();
    if (onActionMessage) onActionMessage('Validador Independente SICS v2.0 + Simulação de Navegação reexecutados!');
  });

  panel.querySelectorAll('.sics-stair-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sics = getSics();
      if (!sics) return;
      const [len, wid] = btn.dataset.stair.split(',').map(Number);
      const p = sics.planStaircase({ yBottom: 0.20, yTop: 3.40, availLength: len, availWidth: wid });
      stairOut.innerHTML = p.feasible
        ? `<b style="color:#7ae9b1">✓ ${p.layout.toUpperCase()}</b> · ${p.stepCount} degraus (${p.stepRise.toFixed(2)}m × ${p.stepRun.toFixed(2)}m) · Patamares: ${p.landingCount || 0}`
        : `<b style="color:#ff8492">✕ REJECTED (${p.reason})</b><br>${p.proposal || ''}`;
    });
  });

  return {
    toggle() {
      open = !open;
      panel.style.display = open ? 'block' : 'none';
      if (open) {
        if (document.pointerLockElement) document.exitPointerLock();
        refresh();
      }
    },
    isOpen: () => open,
    refresh,
  };
}
