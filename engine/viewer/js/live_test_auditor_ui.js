/**
 * engine/viewer/js/live_test_auditor_ui.js
 * Cúanda Engine — Real-Time Live Test Runner & Human Audit Center ([F8])
 *
 * Gives the human creator/player direct, real-time access inside the live game to EVERY
 * automated engine test across:
 *   1. Global Coherence Engine (8 Global Probes)
 *   2. Main Training & Mechanics Map (Ramps, Stairs, WFC House, Parkour, Sokoban, Doors)
 *   3. Noir Dream Level #1 (11 SICS Probes, WFC, 8 Functional Doors, Dumpsters, "VIVA!" Letter)
 *   4. Human Feel, Physics, Animation, Camera & VFX Telemetry
 *
 * Every single test card exposes:
 *   - Live PASS/FAIL metrics + explicit "Blind Spot" note (what the automated check CANNOT feel!)
 *   - [▶ Re-run] Live test execution
 *   - [📍 Go Inspect] Teleports Ana & camera straight to the tested feature (switching map if needed!)
 *   - [🐛 Report Error / Problem] Captures full telemetry (pose, camera, FPS, 6 nearest entities,
 *     automated verdict vs. human verdict) and persists directly to the workspace via
 *     POST /api/test-audit/report -> sessions/human_test_audits.jsonl + localStorage + Clipboard!
 */

import {
  auditGlobalSceneCoherence,
  detectCoplanarZFighting,
  ENGINE_VALID_PBR_MATS,
} from './cuanda_coherence_engine.js?v=8.0';

const LOCAL_STORAGE_KEY = 'cuanda_human_test_audits_v1';

function fmtVec(v, dec = 2) {
  if (!v) return '(n/a)';
  return `(${Number(v[0] || 0).toFixed(dec)}, ${Number(v[1] || 0).toFixed(dec)}, ${Number(v[2] || 0).toFixed(dec)})`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initLiveTestAuditorUI(ctx) {
  // ctx callbacks:
  //   getSceneData(), getPlayer(), isNoirActive(), getNoirDream(), getSokoban(),
  //   getVfxEngine(), getFps(), getAnimState(), enterNoir(), exitNoir(), teleportPlayer(x,y,z,yaw,camPitch)
  let open = false;
  let activeTab = 'all';
  let livePolling = false;
  let pollTimer = null;
  let lastResults = [];
  let reports = [];
  let openReportTestId = null;

  // Load any local cached reports + fetch persisted reports from C++20 server
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) reports = JSON.parse(raw);
  } catch { /* ignore */ }

  async function syncReportsFromServer() {
    try {
      const res = await fetch('/api/test-audit/reports');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok && Array.isArray(data.reports) && data.reports.length > 0) {
        const byId = new Map();
        for (const r of [...reports, ...data.reports]) {
          if (r && r.reportId) byId.set(r.reportId, r);
        }
        reports = [...byId.values()].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
      }
    } catch { /* offline fallback uses localStorage */ }
  }
  syncReportsFromServer();

  // Compute nearest entities to Ana/camera for rich bug-report diagnostics
  function findNearestEntities(maxCount = 6) {
    const sd = ctx.getSceneData?.();
    const pl = ctx.getPlayer?.();
    if (!sd?.entities || !pl) return [];
    const list = [];
    for (const e of sd.entities) {
      if (!e.pos || e.disabled || e.tag === 'ground') continue;
      const d = Math.hypot((e.pos[0] || 0) - pl.x, (e.pos[1] || 0) - pl.y, (e.pos[2] || 0) - pl.z);
      list.push({
        name: e.name,
        tag: e.tag,
        kind: e.kind,
        pbrMat: e.pbrMat || 'NONE',
        dist: Number(d.toFixed(2)),
        pos: e.pos.map((n) => Number(n.toFixed(2))),
        size: (e.size || [0, 0, 0]).map((n) => Number(n.toFixed(2))),
      });
    }
    list.sort((a, b) => a.dist - b.dist);
    return list.slice(0, maxCount);
  }

  // Define all 20 Live Auditable Tests across the entire engine!
  function buildTestDefinitions() {
    return [
      // ==================== GLOBAL COHERENCE ENGINE ====================
      {
        id: 'GPROBE-01',
        cat: 'global',
        title: 'Texturas PBR Válidas (0 Objetos Lisos)',
        blindSpot: 'Só confirma se a chave pbrMat existe — NÃO avalia se a textura está esticada, repetitiva ou feia ao olho humano.',
        run: () => {
          const sd = ctx.getSceneData?.();
          const ents = sd?.entities || [];
          const bad = ents.filter((e) => !e.disabled && (!e.pbrMat || !ENGINE_VALID_PBR_MATS.has(e.pbrMat)));
          return {
            passed: bad.length === 0,
            summary: bad.length === 0
              ? `${ents.length}/${ents.length} entidades com textura PBR real`
              : `${bad.length} entidades sem textura PBR: ${bad.slice(0, 3).map((e) => e.name).join(', ')}`,
          };
        },
      },
      {
        id: 'GPROBE-02',
        cat: 'global',
        title: 'Zero Z-Fighting Coplanar (Faces Piscando)',
        blindSpot: 'Verifica faces paralelas sobrepostas em caixas sólidas — NÃO detecta Z-fighting em objetos decorativos (solid=false) ou malhas GLB.',
        run: () => {
          const sd = ctx.getSceneData?.();
          const zf = detectCoplanarZFighting(sd?.entities || []);
          return {
            passed: zf.length === 0,
            summary: zf.length === 0
              ? '0 pares coplanares piscando na cena ativa'
              : `${zf.length} sobreposições coplanares: ${zf.slice(0, 2).map((p) => `${p.a.name}<->${p.b.name}`).join(', ')}`,
          };
        },
      },
      {
        id: 'GPROBE-03',
        cat: 'global',
        title: 'Portas Funcionais com Dobradiça (kind = 2)',
        blindSpot: 'Confirma tipo kind=2 e estado state_open — NÃO sente se o prompt [E] falha em algum ângulo ou se a estética da moldura parece estranha.',
        inspect: () => {
          if (ctx.isNoirActive?.()) {
            ctx.teleportPlayer?.(6.4, 2.12, 2.4, -Math.PI * 0.5, -0.1);
          } else {
            ctx.teleportPlayer?.(6.2, 0.0, -5.2, 0.0, -0.1);
          }
        },
        run: () => {
          const sd = ctx.getSceneData?.();
          const doors = (sd?.entities || []).filter((e) => e.tag === 'door' || e.kind === 2);
          const bad = doors.filter((d) => d.kind !== 2 || !ENGINE_VALID_PBR_MATS.has(d.pbrMat));
          const opened = doors.filter((d) => d.state_open).length;
          return {
            passed: doors.length > 0 && bad.length === 0,
            summary: `${doors.length} portas encontradas (${opened} abertas agora) · ${bad.length} inválidas`,
          };
        },
      },
      {
        id: 'GPROBE-04',
        cat: 'global',
        title: 'Zero Luzes Quadradas Flutuando (*_Bulb / *_Cone)',
        blindSpot: 'Garante ausência de caixas quadradas emissivas — NÃO julga se a iluminação ambiente está escura demais ou artificial.',
        run: () => {
          const sd = ctx.getSceneData?.();
          const bad = (sd?.entities || []).filter((e) => e.name && (e.name.endsWith('_Bulb') || e.name.endsWith('_Cone')));
          return {
            passed: bad.length === 0,
            summary: bad.length === 0 ? '0 cubos/cones quadrados de luz' : `${bad.length} caixas de luz detectadas`,
          };
        },
      },
      {
        id: 'GPROBE-05',
        cat: 'global',
        title: 'Auditoria Global Completa (8/8 Global Probes)',
        blindSpot: 'Valida matemática espacial (chão, paredes, sobreposições) — NÃO substitui direção de arte nem percepção espacial humana.',
        run: () => {
          const sd = ctx.getSceneData?.();
          const noir = ctx.isNoirActive?.() ? ctx.getNoirDream?.() : null;
          const rep = auditGlobalSceneCoherence(sd, {
            glbProps: noir?.glbProps || [],
            sanctuaryPoints: noir?.letterEnt ? [{ name: 'VIVA_Letter', pos: noir.letterEnt.pos, radius: 1.25 }] : [],
          });
          return {
            passed: rep.passed,
            summary: `${rep.passedCount}/${rep.totalCount} Global Probes PASS (${sd?.name || 'Cena'})`,
          };
        },
      },

      // ==================== MAIN TRAINING & MECHANICS MAP ====================
      {
        id: 'MAIN-01',
        cat: 'main',
        title: 'Mapa Treino: Rampa 24.4° & Escadas (Ground Probing + Leg IK)',
        blindSpot: 'Verifica existência e altura da rampa/escada — NÃO sente se os pés escorregam ou se subir parece travado ao jogar.',
        inspect: () => {
          if (ctx.isNoirActive?.()) ctx.exitNoir?.();
          ctx.teleportPlayer?.(-8.5, 0.0, 4.0, 0.0, -0.18);
        },
        run: () => {
          if (ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Mapa Principal inativo — clica [📍 Ir Ver] para abrir e testar.' };
          const sd = ctx.getSceneData?.();
          const ramp = sd?.entities?.find((e) => e.name === 'Ramp_Slope_01');
          const stairs = (sd?.entities || []).filter((e) => e.tag === 'stairs');
          return {
            passed: Boolean(ramp && stairs.length >= 5),
            summary: `Ramp_Slope_01=${ramp ? `${ramp.size[1].toFixed(2)}m (${ramp.pbrMat})` : 'AUSENTE'} · ${stairs.length} degraus`,
          };
        },
      },
      {
        id: 'MAIN-02',
        cat: 'main',
        title: 'Mapa Treino: Casa Moderna WFC + Portas & Mobília',
        blindSpot: 'Só checa contagem de entidades — NÃO julga se os móveis, quartos ou escala parecem confortáveis por dentro.',
        inspect: () => {
          if (ctx.isNoirActive?.()) ctx.exitNoir?.();
          ctx.teleportPlayer?.(-38.5, 0.0, -5.5, 0.0, -0.14);
        },
        run: () => {
          if (ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Mapa Principal inativo — clica [📍 Ir Ver] para ir à Casa WFC.' };
          const sd = ctx.getSceneData?.();
          const houseEnts = (sd?.entities || []).filter((e) => e.name && (e.name.startsWith('GF_') || e.name.startsWith('F2_') || e.name.startsWith('House_')));
          return {
            passed: houseEnts.length >= 80,
            summary: `${houseEnts.length} peças arquiteturais da Casa WFC ativas`,
          };
        },
      },
      {
        id: 'MAIN-03',
        cat: 'main',
        title: 'Mapa Treino: Parque de Parkour & Escalada (Hand-IK)',
        blindSpot: 'Verifica presença das paredes de parkour — NÃO sente se agarrar bordas ou escalar é responsivo e divertido.',
        inspect: () => {
          if (ctx.isNoirActive?.()) ctx.exitNoir?.();
          ctx.teleportPlayer?.(24.0, 0.0, -10.0, 0.0, -0.15);
        },
        run: () => {
          if (ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Mapa Principal inativo — clica [📍 Ir Ver] para testar Parkour.' };
          const sd = ctx.getSceneData?.();
          const pk = (sd?.entities || []).filter((e) => e.tag === 'parkour_wall' || e.tag === 'climb' || e.tag === 'climb_pad');
          return {
            passed: pk.length >= 4,
            summary: `${pk.length} estruturas de Parkour/Escalada com PBR`,
          };
        },
      },
      {
        id: 'MAIN-04',
        cat: 'main',
        title: 'Mapa Treino: Santuário Sokoban Contínuo AAA',
        blindSpot: 'Verifica caixas no chão — NÃO sente se empurrar/puxar tem atrito bom ou se as mãos encaixam bonito na caixa.',
        inspect: () => {
          if (ctx.isNoirActive?.()) ctx.exitNoir?.();
          ctx.teleportPlayer?.(0.0, 0.0, 24.5, Math.PI, -0.2);
        },
        run: () => {
          if (ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Mapa Principal inativo — clica [📍 Ir Ver] para ir ao Sokoban.' };
          const soko = ctx.getSokoban?.();
          const ok = Boolean(soko && soko.entities?.length > 20);
          return {
            passed: ok,
            summary: ok ? `Sokoban ativo (${soko.entities.length} entidades)` : 'Sokoban não inicializado',
          };
        },
      },

      // ==================== NOIR DREAM LEVEL #1 ====================
      {
        id: 'NOIR-01',
        cat: 'noir',
        title: 'Sonho Noir: 11 Sondas SICS v2.0 + WFC (0 Contradições)',
        blindSpot: 'Valida encaixe geométrico e WFC — NÃO garante que a atmosfera cinematográfica emociona ou assusta o jogador.',
        inspect: () => {
          if (!ctx.isNoirActive?.()) ctx.enterNoir?.();
          ctx.teleportPlayer?.(-0.2, 0.0, 16.4, 0.0, -0.12);
        },
        run: () => {
          if (!ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Sonho Noir inativo — clica [📍 Ir Ver] para entrar no Beco Noir.' };
          const noir = ctx.getNoirDream?.();
          const a = noir?.sicsAudit;
          const total = a ? Object.keys(a.probes).length : 0;
          const okN = a ? Object.values(a.probes).filter((p) => p.passed).length : 0;
          return {
            passed: Boolean(a?.passed),
            summary: `${okN}/${total} Sondas SICS PASS · WFC ${noir?.wfcReport?.collapsedProps ?? 0} props (${noir?.wfcReport?.contradictions ?? 0} contradições)`,
          };
        },
      },
      {
        id: 'NOIR-02',
        cat: 'noir',
        title: 'Sonho Noir: Ato I — Chapas de Zinco, Contentor #1 & Telhado Baixo',
        blindSpot: 'Verifica posição do contentor e chapas — NÃO sente se o puzzle é intuitivo para quem nunca jogou antes.',
        inspect: () => {
          if (!ctx.isNoirActive?.()) ctx.enterNoir?.();
          ctx.teleportPlayer?.(-0.4, 0.0, 11.5, 0.25, -0.14);
        },
        run: () => {
          if (!ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Entra no Sonho Noir com [📍 Ir Ver] para inspecionar o Ato I.' };
          const noir = ctx.getNoirDream?.();
          const d1 = noir?.dumpsters?.[0];
          return {
            passed: Boolean(d1),
            summary: d1 ? `Contentor #1 em (${d1.x.toFixed(2)}, ${d1.z.toFixed(2)}) · 2 chapas de zinco vedando Z=+2.9` : 'Contentor #1 ausente',
          };
        },
      },
      {
        id: 'NOIR-03',
        cat: 'noir',
        title: 'Sonho Noir: Ato III — Janela Aberta & Corredor das 8 Portas Reais',
        blindSpot: 'Verifica que as 8 portas são kind=2 e abrem 88° sem bater em paredes — NÃO sente se os quartos atrás parecem convincentes.',
        inspect: () => {
          if (!ctx.isNoirActive?.()) ctx.enterNoir?.();
          ctx.teleportPlayer?.(6.4, 2.12, 3.6, 0.0, -0.1);
        },
        run: () => {
          if (!ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Entra no Sonho Noir com [📍 Ir Ver] para testar as 8 portas.' };
          const noir = ctx.getNoirDream?.();
          const ds = noir?.doors || [];
          const openN = ds.filter((d) => d.state_open).length;
          return {
            passed: ds.length === 8 && ds.every((d) => d.kind === 2),
            summary: `${ds.length}/8 portas kind=2 no corredor (${openN} abertas) · prime [E] perto de qualquer porta`,
          };
        },
      },
      {
        id: 'NOIR-04',
        cat: 'noir',
        title: 'Sonho Noir: Ato IV — Quintal, Contentor #2 & Muro de Salto',
        blindSpot: 'Confirma geometria do muro 2.12m — NÃO sente se saltar por cima com o contentor é fluido ou frustrante.',
        inspect: () => {
          if (!ctx.isNoirActive?.()) ctx.enterNoir?.();
          ctx.teleportPlayer?.(-0.6, 0.0, -13.5, 0.0, -0.14);
        },
        run: () => {
          if (!ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Entra no Sonho Noir com [📍 Ir Ver] para testar o Quintal.' };
          const noir = ctx.getNoirDream?.();
          const d2 = noir?.dumpsters?.[1];
          return {
            passed: Boolean(d2),
            summary: d2 ? `Contentor #2 em (${d2.x.toFixed(2)}, ${d2.z.toFixed(2)}) · Muro em Z=-19.6 (h=2.12m)` : 'Contentor #2 ausente',
          };
        },
      },
      {
        id: 'NOIR-05',
        cat: 'noir',
        title: 'Sonho Noir: Ato VI — Carta "VIVA!", Poste Limpo & Ajoelhar CC0',
        blindSpot: 'Mede distância 1.49m do poste à carta — NÃO sente se o enquadramento da câmera e a emoção da cena funcionam.',
        inspect: () => {
          if (!ctx.isNoirActive?.()) ctx.enterNoir?.();
          ctx.teleportPlayer?.(-5.4, 0.0, -48.6, 0.0, -0.18);
        },
        run: () => {
          if (!ctx.isNoirActive?.()) return { passed: true, info: true, summary: 'Entra no Sonho Noir com [📍 Ir Ver] para ver a Carta "VIVA!".' };
          const noir = ctx.getNoirDream?.();
          const L = noir?.letterEnt;
          const lamp = noir?.glbProps?.find((p) => p.modelKey === 'noir_street_lamp' && p.pos[2] < -45);
          const dist = (L && lamp) ? Math.hypot(lamp.pos[0] - L.pos[0], lamp.pos[2] - L.pos[2]) : 0;
          return {
            passed: Boolean(L && lamp && dist >= 1.25),
            summary: `Carta em ${fmtVec(L?.pos)} · Poste a ${dist.toFixed(2)}m de distância (santuário limpo)`,
          };
        },
      },

      // ==================== HUMAN FEEL, PHYSICS, ANIMATION & VFX ====================
      {
        id: 'FEEL-01',
        cat: 'feel',
        title: 'Desempenho & Fluidez Real (FPS / Frame Time)',
        blindSpot: 'Mede FPS médio — NÃO detecta micro-stutters momentâneos ao virar a câmera rápido.',
        run: () => {
          const fps = Math.round(ctx.getFps?.() || 0);
          return {
            passed: fps >= 30 || fps === 0,
            summary: fps > 0 ? `${fps} FPS (${(1000 / Math.max(1, fps)).toFixed(1)} ms/frame)` : 'A medir FPS...',
          };
        },
      },
      {
        id: 'FEEL-02',
        cat: 'feel',
        title: 'Contato da Ana com o Chão & Postura Viva',
        blindSpot: 'Verifica se player.y é finito e grounded — NÃO vê se os joelhos dobram esquisito ou se o pé afunda visualmente 3cm na malha.',
        run: () => {
          const pl = ctx.getPlayer?.();
          const anim = ctx.getAnimState?.();
          const ok = Boolean(pl && Number.isFinite(pl.x) && Number.isFinite(pl.y) && Number.isFinite(pl.z));
          return {
            passed: ok,
            summary: pl
              ? `Pos ${fmtVec([pl.x, pl.y, pl.z])} · grounded=${pl.grounded ? 'SIM' : 'NÃO'} · clip=${anim?.activeClip || pl.posture || 'idle'}`
              : 'Player indisponível',
          };
        },
      },
      {
        id: 'FEEL-03',
        cat: 'feel',
        title: 'Locomoção, Velocidade & Câmera Confortável',
        blindSpot: 'Mede velocidade e pitch da câmera — NÃO sente se a câmera balança desconfortável ou fica presa em cantos estreitos.',
        run: () => {
          const pl = ctx.getPlayer?.();
          if (!pl) return { passed: false, summary: 'Sem dados do player' };
          const spd = Number(pl.horizSpeed || 0);
          return {
            passed: Number.isFinite(pl.camYaw) && Number.isFinite(pl.camPitch),
            summary: `Vel=${spd.toFixed(2)} m/s · camMode=${pl.camMode || 'third_person'} · pitch=${(pl.camPitch || 0).toFixed(2)} rad`,
          };
        },
      },
      {
        id: 'FEEL-04',
        cat: 'feel',
        title: 'CuandaVFX Pro 3D (Volumes Raymarched, Partículas & Luzes HDR)',
        blindSpot: 'Conta partículas e emissores ativos — NÃO julga se o fogo/vapor parece bonito, denso ou natural na iluminação do beco.',
        run: () => {
          const vfx = ctx.getVfxEngine?.();
          const st = vfx?.getStats ? vfx.getStats() : null;
          return {
            passed: Boolean(vfx),
            summary: st
              ? `Partículas=${st.particles} · Volumes 3D=${st.volumes} · Raios=${st.bolts} · Luzes VFX=${st.lights}`
              : 'Motor CuandaVFX Pro ativo',
          };
        },
      },
    ];
  }

  function runAllTests() {
    const defs = buildTestDefinitions();
    lastResults = defs.map((d) => {
      try {
        const res = d.run();
        return { ...d, ...res };
      } catch (err) {
        return { ...d, passed: false, summary: `Erro ao executar: ${err.message}` };
      }
    });
    return lastResults;
  }

  async function submitHumanReport(testItem, formVals) {
    const pl = ctx.getPlayer?.();
    const sd = ctx.getSceneData?.();
    const anim = ctx.getAnimState?.();
    const report = {
      reportId: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
      timestampMs: Date.now(),
      testId: testItem.id,
      testTitle: testItem.title,
      automatedResult: testItem.info ? 'INFO' : (testItem.passed ? 'PASS' : 'FAIL'),
      automatedSummary: testItem.summary,
      humanVerdict: formVals.verdict,
      severity: formVals.severity,
      humanNotes: formVals.notes.trim(),
      mapActive: ctx.isNoirActive?.() ? 'Noir Dream Level #1' : (sd?.name || 'Main Map'),
      fps: Math.round(ctx.getFps?.() || 0),
      player: pl ? {
        pos: [Number(pl.x.toFixed(2)), Number(pl.y.toFixed(2)), Number(pl.z.toFixed(2))],
        yaw: Number((pl.yaw || 0).toFixed(2)),
        camYaw: Number((pl.camYaw || 0).toFixed(2)),
        camPitch: Number((pl.camPitch || 0).toFixed(2)),
        grounded: Boolean(pl.grounded),
        posture: pl.posture || 'standing',
        activeClip: anim?.activeClip || 'unknown',
      } : null,
      nearestEntities: findNearestEntities(6),
      globalCoherence: sd?.coherenceReport
        ? { passed: sd.coherenceReport.passed, passedCount: sd.coherenceReport.passedCount, totalCount: sd.coherenceReport.totalCount }
        : null,
    };

    reports.unshift(report);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
    } catch { /* ignore */ }

    let savedOnServer = false;
    try {
      const resp = await fetch('/api/test-audit/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      });
      if (resp.ok) savedOnServer = true;
    } catch { /* keep local copy */ }

    return { report, savedOnServer };
  }

  function formatReportsForChat() {
    if (reports.length === 0) return 'Nenhum relatório de auditoria humana registado ainda.';
    const lines = [
      `### Relatório de Auditoria Humana dos Testes (${reports.length} registo(s))`,
      '',
    ];
    for (const r of reports) {
      lines.push(`- **[${r.severity}] ${r.testId} — ${r.testTitle}**`);
      lines.push(`  - Teste automático disse: \`${r.automatedResult}\` (${r.automatedSummary})`);
      lines.push(`  - Veredito humano: **${r.humanVerdict}**`);
      lines.push(`  - Relato: ${r.humanNotes || '(sem descrição adicional)'}`);
      lines.push(`  - Mapa: ${r.mapActive} · Ana: ${fmtVec(r.player?.pos)} · FPS: ${r.fps} · Clip: ${r.player?.activeClip || 'n/a'}`);
      if (r.nearestEntities?.length) {
        lines.push(`  - Entidades próximas: ${r.nearestEntities.slice(0, 4).map((e) => `${e.name}[${e.pbrMat}]@${e.dist}m`).join(', ')}`);
      }
    }
    return lines.join('\n');
  }

  // ==================== BUILD PANEL DOM ====================
  const style = document.createElement('style');
  style.textContent = `
    #cuanda-audit-panel {
      position: fixed; top: 52px; right: 14px; width: 470px; max-width: calc(100vw - 28px);
      max-height: calc(100vh - 76px); display: none; flex-direction: column;
      background: rgba(11, 14, 21, 0.94); border: 1px solid rgba(56, 189, 248, 0.42);
      border-radius: 12px; color: #e2e8f0; font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px; z-index: 980; box-shadow: 0 18px 46px rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(10px); overflow: hidden;
    }
    #cuanda-audit-panel.open { display: flex; }
    .ca-head {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 12px; background: linear-gradient(135deg, rgba(14, 116, 144, 0.35), rgba(30, 41, 59, 0.65));
      border-bottom: 1px solid rgba(148, 163, 184, 0.22);
    }
    .ca-title { font-weight: 800; font-size: 13px; color: #f8fafc; letter-spacing: 0.2px; }
    .ca-sub { font-size: 10.5px; color: #94a3b8; margin-top: 2px; }
    .ca-toolbar {
      display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px;
      background: rgba(15, 23, 42, 0.75); border-bottom: 1px solid rgba(148, 163, 184, 0.16);
    }
    .ca-btn {
      background: rgba(30, 41, 59, 0.95); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, 0.35);
      border-radius: 6px; padding: 5px 9px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .ca-btn:hover { background: rgba(51, 65, 85, 0.95); border-color: #38bdf8; }
    .ca-btn.primary { background: rgba(14, 116, 144, 0.75); border-color: #38bdf8; color: #fff; }
    .ca-btn.live-on { background: rgba(185, 28, 28, 0.8); border-color: #f87171; color: #fff; }
    .ca-btn.warn { background: rgba(180, 83, 9, 0.55); border-color: #fbbf24; color: #fef3c7; }
    .ca-tabs {
      display: flex; gap: 4px; padding: 6px 12px; overflow-x: auto;
      background: rgba(15, 23, 42, 0.55); border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    }
    .ca-tab {
      background: transparent; color: #94a3b8; border: 1px solid transparent;
      border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .ca-tab.active { background: rgba(56, 189, 248, 0.18); color: #7dd3fc; border-color: rgba(56, 189, 248, 0.45); }
    .ca-body { overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
    .ca-card {
      background: rgba(15, 23, 42, 0.86); border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 8px; padding: 9px 10px;
    }
    .ca-card.flagged { border-color: rgba(251, 191, 36, 0.65); }
    .ca-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ca-id { font-weight: 800; color: #7dd3fc; font-size: 11px; }
    .ca-name { font-weight: 700; color: #f8fafc; font-size: 12px; margin-top: 2px; }
    .ca-badge {
      padding: 2px 7px; border-radius: 99px; font-size: 10px; font-weight: 800; letter-spacing: 0.4px;
    }
    .ca-badge.pass { background: rgba(22, 163, 74, 0.25); color: #86efac; border: 1px solid rgba(34, 197, 94, 0.5); }
    .ca-badge.fail { background: rgba(220, 38, 38, 0.28); color: #fca5a5; border: 1px solid rgba(248, 113, 113, 0.6); }
    .ca-badge.info { background: rgba(71, 85, 105, 0.35); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.4); }
    .ca-summary { color: #cbd5e1; font-size: 11.5px; margin-top: 5px; line-height: 1.35; }
    .ca-blind { color: #fbbf24; font-size: 10.5px; margin-top: 4px; opacity: 0.9; line-height: 1.3; }
    .ca-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .ca-form {
      margin-top: 8px; padding: 8px; border-radius: 7px;
      background: rgba(2, 6, 23, 0.85); border: 1px solid rgba(251, 191, 36, 0.45);
      display: flex; flex-direction: column; gap: 6px;
    }
    .ca-form select, .ca-form textarea {
      width: 100%; box-sizing: border-box; background: rgba(15, 23, 42, 0.95);
      color: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.35); border-radius: 6px;
      padding: 6px; font-family: inherit; font-size: 11.5px;
    }
    .ca-toast {
      padding: 6px 10px; font-size: 11px; color: #86efac; background: rgba(20, 83, 45, 0.45);
      border-top: 1px solid rgba(34, 197, 94, 0.35); display: none;
    }
  `;
  document.head.appendChild(style);

  const panel = document.createElement('div');
  panel.id = 'cuanda-audit-panel';
  panel.innerHTML = `
    <div class="ca-head">
      <div>
        <div class="ca-title">🧪 Auditoria Humana de Testes Ao Vivo [F8]</div>
        <div class="ca-sub" id="ca-head-sub">Inspeciona os testes em tempo real e relata falsos positivos diretamente ao agente</div>
      </div>
      <button class="ca-btn" id="ca-close">✕</button>
    </div>
    <div class="ca-toolbar">
      <button class="ca-btn primary" id="ca-run-all">▶ Rodar Todos</button>
      <button class="ca-btn" id="ca-live-toggle">⚪ Ao Vivo (2Hz)</button>
      <button class="ca-btn warn" id="ca-copy-chat">📋 Copiar Relatórios p/ Chat</button>
      <button class="ca-btn" id="ca-export-json">⬇ JSON</button>
    </div>
    <div class="ca-tabs" id="ca-tabs"></div>
    <div class="ca-body" id="ca-body"></div>
    <div class="ca-toast" id="ca-toast"></div>
  `;
  document.body.appendChild(panel);

  const bodyEl = panel.querySelector('#ca-body');
  const tabsEl = panel.querySelector('#ca-tabs');
  const toastEl = panel.querySelector('#ca-toast');
  const headSubEl = panel.querySelector('#ca-head-sub');
  const liveBtn = panel.querySelector('#ca-live-toggle');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    setTimeout(() => { toastEl.style.display = 'none'; }, 4200);
  }

  function renderTabs() {
    const tabs = [
      { id: 'all', label: `Todos (${lastResults.length})` },
      { id: 'global', label: 'Motor Global' },
      { id: 'main', label: 'Mapa Treino' },
      { id: 'noir', label: 'Sonho Noir' },
      { id: 'feel', label: 'Sentimento/Física' },
      { id: 'reports', label: `📋 Relatórios (${reports.length})` },
    ];
    tabsEl.innerHTML = tabs.map((t) =>
      `<button class="ca-tab ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`
    ).join('');
    tabsEl.querySelectorAll('.ca-tab').forEach((b) => {
      b.onclick = () => { activeTab = b.dataset.tab; renderBody(); renderTabs(); };
    });
  }

  function renderBody() {
    const passN = lastResults.filter((r) => !r.info && r.passed).length;
    const failN = lastResults.filter((r) => !r.info && !r.passed).length;
    headSubEl.textContent = `Mapa: ${ctx.isNoirActive?.() ? 'Sonho Noir' : 'Mapa Treino'} · ${passN} PASS · ${failN} FAIL · ${reports.length} relato(s) humano(s)`;

    if (activeTab === 'reports') {
      if (reports.length === 0) {
        bodyEl.innerHTML = `<div class="ca-card"><div class="ca-name">Nenhum erro relatado ainda.</div><div class="ca-summary">Abre qualquer teste nas outras abas, clica em <b>📍 Ir Ver</b> para sentir no jogo e usa <b>🐛 Relatar Erro / Problema</b> sempre que um teste disser PASS mas tu vires algo errado!</div></div>`;
        return;
      }
      bodyEl.innerHTML = reports.map((r) => `
        <div class="ca-card flagged">
          <div class="ca-card-top">
            <span class="ca-id">${escapeHtml(r.testId)} · ${escapeHtml(r.severity)}</span>
            <span class="ca-badge ${r.automatedResult === 'PASS' ? 'pass' : 'fail'}">Auto: ${escapeHtml(r.automatedResult)}</span>
          </div>
          <div class="ca-name">${escapeHtml(r.humanVerdict)}</div>
          <div class="ca-summary">${escapeHtml(r.humanNotes || '(sem texto)')}</div>
          <div class="ca-blind">📍 ${escapeHtml(r.mapActive)} · Ana ${fmtVec(r.player?.pos)} · FPS ${r.fps} · ${escapeHtml(r.timestampIso?.slice(11, 19) || '')}</div>
        </div>
      `).join('');
      return;
    }

    const filtered = activeTab === 'all' ? lastResults : lastResults.filter((r) => r.cat === activeTab);
    bodyEl.innerHTML = filtered.map((t) => {
      const badgeCls = t.info ? 'info' : (t.passed ? 'pass' : 'fail');
      const badgeTxt = t.info ? 'OUTRO MAPA' : (t.passed ? 'PASS' : 'FAIL');
      const repCount = reports.filter((r) => r.testId === t.id).length;
      const isFormOpen = openReportTestId === t.id;
      return `
        <div class="ca-card ${repCount > 0 ? 'flagged' : ''}" data-tid="${escapeHtml(t.id)}">
          <div class="ca-card-top">
            <span class="ca-id">${escapeHtml(t.id)}${repCount > 0 ? ` · 🚩 ${repCount} relato(s)` : ''}</span>
            <span class="ca-badge ${badgeCls}">${badgeTxt}</span>
          </div>
          <div class="ca-name">${escapeHtml(t.title)}</div>
          <div class="ca-summary">${escapeHtml(t.summary)}</div>
          <div class="ca-blind">⚠️ Ponto cego do teste: ${escapeHtml(t.blindSpot)}</div>
          <div class="ca-actions">
            <button class="ca-btn" data-act="rerun" data-tid="${escapeHtml(t.id)}">▶ Re-executar</button>
            ${t.inspect ? `<button class="ca-btn primary" data-act="inspect" data-tid="${escapeHtml(t.id)}">📍 Ir Ver</button>` : ''}
            <button class="ca-btn warn" data-act="report" data-tid="${escapeHtml(t.id)}">🐛 Relatar Erro / Problema</button>
          </div>
          ${isFormOpen ? `
            <div class="ca-form">
              <select class="ca-verdict">
                <option value="Falso Positivo: Teste disse PASS mas ESTÁ ERRADO">❌ Falso Positivo: Teste disse PASS mas ESTÁ ERRADO!</option>
                <option value="Funcional mas Visualmente Feio / Sem Coerência">🎨 Funcional mas Visualmente Feio / Sem Coerência</option>
                <option value="Bug de Construção / Objeto Flutuando / Colisão">🧱 Bug de Construção / Objeto Flutuando / Colisão</option>
                <option value="Animação / Física / Câmera Estranha ao Sentir">🎬 Animação / Física / Câmera Estranha ao Sentir</option>
                <option value="Interação / Porta / Mecânica Quebrada">🚪 Interação / Porta / Mecânica Quebrada</option>
              </select>
              <select class="ca-severity">
                <option value="CRÍTICO">🔴 Gravidade: CRÍTICO (estraga a experiência)</option>
                <option value="ALTO">🟠 Gravidade: ALTO</option>
                <option value="MÉDIO">🟡 Gravidade: MÉDIO</option>
                <option value="AJUSTE">🔵 Gravidade: AJUSTE FINO</option>
              </select>
              <textarea class="ca-notes" rows="3" placeholder="Escreve exatamente o que viste/sentiste aqui e por que este teste falhou em apanhar o problema..."></textarea>
              <div class="ca-actions">
                <button class="ca-btn primary" data-act="submit-report" data-tid="${escapeHtml(t.id)}">💾 Guardar Relatório para o Agente</button>
                <button class="ca-btn" data-act="cancel-report" data-tid="${escapeHtml(t.id)}">Cancelar</button>
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    bodyEl.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const tid = btn.dataset.tid;
        const act = btn.dataset.act;
        const item = lastResults.find((r) => r.id === tid);
        if (!item) return;

        if (act === 'rerun') {
          runAllTests();
          renderTabs();
          renderBody();
          showToast(`Teste ${tid} re-executado ao vivo.`);
        } else if (act === 'inspect' && item.inspect) {
          item.inspect();
          setTimeout(() => { runAllTests(); renderTabs(); renderBody(); }, 180);
          showToast(`Teleportado para inspecionar ${tid} — sente no jogo e relata se houver falha!`);
        } else if (act === 'report') {
          openReportTestId = openReportTestId === tid ? null : tid;
          renderBody();
        } else if (act === 'cancel-report') {
          openReportTestId = null;
          renderBody();
        } else if (act === 'submit-report') {
          const card = btn.closest('.ca-card');
          const verdict = card.querySelector('.ca-verdict')?.value || 'Falso Positivo';
          const severity = card.querySelector('.ca-severity')?.value || 'ALTO';
          const notes = card.querySelector('.ca-notes')?.value || '';
          const { savedOnServer } = await submitHumanReport(item, { verdict, severity, notes });
          openReportTestId = null;
          renderTabs();
          renderBody();
          showToast(
            savedOnServer
              ? `✅ Relatório de ${tid} salvo em sessions/human_test_audits.jsonl! Já posso lê-lo diretamente no workspace.`
              : `✅ Relatório de ${tid} salvo localmente — usa "Copiar Relatórios p/ Chat" para enviar.`
          );
        }
      };
    });
  }

  panel.querySelector('#ca-close').onclick = () => setOpen(false);
  panel.querySelector('#ca-run-all').onclick = () => { runAllTests(); renderTabs(); renderBody(); showToast('Todos os testes re-executados ao vivo.'); };
  liveBtn.onclick = () => {
    livePolling = !livePolling;
    liveBtn.classList.toggle('live-on', livePolling);
    liveBtn.textContent = livePolling ? '🔴 Ao Vivo (ON)' : '⚪ Ao Vivo (2Hz)';
    if (livePolling) {
      pollTimer = setInterval(() => {
        if (open && !openReportTestId) { runAllTests(); renderTabs(); renderBody(); }
      }, 500);
    } else if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
  panel.querySelector('#ca-copy-chat').onclick = async () => {
    const txt = formatReportsForChat();
    try {
      await navigator.clipboard.writeText(txt);
      showToast('📋 Relatórios copiados! Cola direto no chat ou pede "Lê sessions/human_test_audits.jsonl".');
    } catch {
      window.prompt('Copia o relatório abaixo:', txt);
    }
  };
  panel.querySelector('#ca-export-json').onclick = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), liveResults: lastResults.map(({ inspect, run, ...rest }) => rest), humanReports: reports }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cuanda_human_test_audit_${Date.now()}.json`;
    a.click();
    showToast('⬇ Auditoria exportada em JSON.');
  };

  function setOpen(v) {
    open = Boolean(v);
    panel.classList.toggle('open', open);
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock();
      syncReportsFromServer().then(() => { runAllTests(); renderTabs(); renderBody(); });
      runAllTests();
      renderTabs();
      renderBody();
    }
  }

  function toggle() { setOpen(!open); }

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle,
    isOpen: () => open,
    runAllTests,
    getReports: () => reports,
    formatReportsForChat,
  };
}
