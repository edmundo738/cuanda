/**
 * CÚANDA RING RACERS — Complete Standalone Arcade Racing + Championship Arena Mode
 * =================================================================================
 * Connects:
 *   • Track & Arena (`ring_racers_track.js`)
 *   • Vehicle Physics, 10 Power-Ups & Competitive AI (`ring_racers_physics.js`)
 *   • Mandatory Top-2 Championship Ring Duel (`ring_racers_arena.js`)
 *   • Dedicated Smooth Racing Camera & Cinematic Arena Camera
 *   • Zero-dependency Web Audio Synthesizer (engine RPM, drift, nitro, countdown, impacts, KO!)
 *   • Full Arcade HUD (Speedometer, Drift Charge Bar, Power-Up Slot, Rank/Lap, Live Minimap,
 *     Vehicle Picker, Championship Ring Overlay with HP/Stamina/Timing Bar & Victory Trophy!)
 */

import { buildRingRacersTrack } from './ring_racers_track.js?v=9.0';
import {
  VEHICLE_CATALOG,
  POWERUP_DEFS,
  createRaceSession,
  stepRaceSession,
} from './ring_racers_physics.js?v=9.0';
import { createArenaDuel, stepArenaDuel } from './ring_racers_arena.js?v=9.0';

/** Zero-dependency Web Audio API Racing & Arena Synthesizer. */
function createRacingAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineGain = null;
  let muted = false;

  function ensure() {
    if (muted || typeof window === 'undefined') return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function startEngine() {
    const c = ensure();
    if (!c || engineOsc) return;
    engineOsc = c.createOscillator();
    engineGain = c.createGain();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 65;
    engineGain.gain.value = 0.0;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    engineOsc.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(c.destination);
    engineOsc.start();
  }

  function updateEngine(speed, boosting, active) {
    if (!engineOsc || !engineGain || !ctx) return;
    const now = ctx.currentTime;
    if (!active || muted) {
      engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const rpmHz = 58 + Math.min(48, Math.abs(speed)) * 3.6 + (boosting ? 42 : 0);
    engineOsc.frequency.setTargetAtTime(rpmHz, now, 0.05);
    engineGain.gain.setTargetAtTime(0.032 + (boosting ? 0.018 : 0), now, 0.06);
  }

  function beep(freq = 520, dur = 0.14, type = 'triangle', vol = 0.09) {
    const c = ensure();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g); g.connect(c.destination);
    osc.start(now); osc.stop(now + dur + 0.02);
  }

  function stopAll() {
    if (engineGain && ctx) engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  }

  return { startEngine, updateEngine, beep, stopAll, setMuted: (m) => { muted = Boolean(m); } };
}

/**
 * Pure Racing Camera Solver (exported for automated testing!).
 * Smooth third-person chase camera with speed-dependent pullback, look-ahead cornering,
 * subtle drift banking & zero input lag.
 */
export function computeRacingCamera(camState, car, dt) {
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const speedRatio = Math.min(1.0, Math.abs(car.speed) / 42.0);
  const boostExtra = car.boostTimer > 0 ? 1.5 : 0;

  // Dynamic distance & height scale smoothly with speed + boost
  const dist = 7.8 + speedRatio * 2.4 + boostExtra;
  const height = 3.25 + speedRatio * 0.45 + (car.grounded ? 0 : 0.7);

  // Subtle corner anticipation lateral offset
  const cornerLead = -car.steerAngle * (1.2 + speedRatio * 1.4);
  const rx = -fz, rz = fx;

  const targetEyeX = car.x - fx * dist + rx * cornerLead * 0.45;
  const targetEyeY = car.y + height;
  const targetEyeZ = car.z - fz * dist + rz * cornerLead * 0.45;

  const targetLookX = car.x + fx * (8.0 + speedRatio * 5.0) + rx * cornerLead;
  const targetLookY = car.y + 1.35;
  const targetLookZ = car.z + fz * (8.0 + speedRatio * 5.0) + rz * cornerLead;

  if (!camState.initialized) {
    camState.eye = [targetEyeX, targetEyeY, targetEyeZ];
    camState.target = [targetLookX, targetLookY, targetLookZ];
    camState.shake = 0;
    camState.initialized = true;
  } else {
    const posAlpha = Math.min(1.0, dt * 8.5);
    const lookAlpha = Math.min(1.0, dt * 11.5);
    camState.eye[0] += (targetEyeX - camState.eye[0]) * posAlpha;
    camState.eye[1] += (targetEyeY - camState.eye[1]) * posAlpha;
    camState.eye[2] += (targetEyeZ - camState.eye[2]) * posAlpha;
    camState.target[0] += (targetLookX - camState.target[0]) * lookAlpha;
    camState.target[1] += (targetLookY - camState.target[1]) * lookAlpha;
    camState.target[2] += (targetLookZ - camState.target[2]) * lookAlpha;
  }

  if (camState.shake > 0) camState.shake = Math.max(0, camState.shake - dt * 4.0);
  const sh = camState.shake * 0.16;
  const sx = sh > 0.001 ? Math.sin(Date.now() * 0.06) * sh : 0;
  const sy = sh > 0.001 ? Math.cos(Date.now() * 0.07) * sh * 0.7 : 0;

  return {
    eye: [camState.eye[0] + sx, camState.eye[1] + sy, camState.eye[2]],
    target: [camState.target[0], camState.target[1], camState.target[2]],
  };
}

/** Cinematic Championship Arena Camera framing both Top-2 finalists across the strength table! */
export function computeArenaCamera(duel, timeSec) {
  const [ax, ay, az] = duel.arenaCenter;
  const orbit = Math.sin(timeSec * 0.45) * 0.32;
  const zoomTension = 1.0 - Math.abs(duel.gripBalance) * 0.14;
  const dist = 6.6 * zoomTension;
  const sh = duel.impactShake * 0.14;
  const sx = sh > 0.001 ? Math.sin(timeSec * 55) * sh : 0;
  return {
    eye: [ax + Math.sin(orbit) * dist + sx, ay + 2.85, az + Math.cos(orbit) * dist],
    target: [ax + duel.gripBalance * 0.35, ay + 1.65, az],
  };
}

/**
 * Create the full interactive Ring Racers Mode controller (for WebGL2 renderer + HUD).
 */
export function createRingRacersMode(ctx = {}) {
  const track = buildRingRacersTrack();
  const audio = createRacingAudio();
  let selectedVehicleId = 'apex_gt';
  let selectedLaps = 2;
  let stage = 'race'; // 'race' | 'transition' | 'arena'
  let transitionTimer = 0;
  let race = createRaceSession(track, { laps: selectedLaps, playerVehicleId: selectedVehicleId });
  let arena = null;
  let active = false;
  let bannerMsg = '';
  let bannerTimer = 0;
  let raceTimeAcc = 0;
  const camState = { initialized: false, eye: [0, 4, 10], target: [0, 1, 0], shake: 0 };

  // Dynamic visual entities (item boxes, coins, rockets, mines, shields, drift sparks, arena fighters)
  const dynamicEntities = [];
  const dynamicGlbProps = [];
  let hudEl = null;

  function showBanner(msg, dur = 2.4) {
    bannerMsg = msg;
    bannerTimer = dur;
  }

  function handleRaceEvent(ev, data) {
    const gp = ctx.getGamepad?.();
    const vfx = ctx.getVfxEngine?.();
    if (ev === 'countdown') {
      audio.beep(data.count === 1 ? 660 : 440, 0.18, 'triangle', 0.10);
      showBanner(`🚦 ${data.count}...`, 0.95);
    } else if (ev === 'race_start') {
      audio.beep(880, 0.32, 'sawtooth', 0.12);
      showBanner('🏁 VAI! ACELERA — TOP 2 VÃO PARA O RINGUE!', 2.2);
      gp?.rumble('jump', 0.9);
    } else if (ev === 'boost_pad' && data.car?.isPlayer) {
      audio.beep(760, 0.22, 'sawtooth', 0.09);
      showBanner('⚡ BOOST PAD!', 1.2);
      gp?.rumble('roll', 0.8);
    } else if (ev === 'drift_boost' && data.car?.isPlayer) {
      audio.beep(580 + data.tier * 140, 0.24, 'sawtooth', 0.10);
      showBanner(`🔥 DRIFT TURBO NÍVEL ${data.tier}!`, 1.4);
      gp?.rumble('punch', 0.65);
    } else if (ev === 'item_pickup' && data.car?.isPlayer) {
      audio.beep(680, 0.14, 'sine', 0.09);
      showBanner(`${data.power.icon} Poder: ${data.power.name}!`, 1.8);
      gp?.rumble('interact', 0.7);
    } else if (ev === 'power_used' && data.car?.isPlayer) {
      audio.beep(520, 0.20, 'square', 0.08);
      gp?.rumble('roll', 0.75);
      if (vfx && data.power.id === 'emp') vfx.spawnPreset?.('lightning', [data.car.x, data.car.y + 1.2, data.car.z]);
    } else if ((ev === 'rocket_hit' || ev === 'mine_hit')) {
      audio.beep(130, 0.32, 'sawtooth', 0.13);
      if (vfx && data.x !== undefined) vfx.spawnPreset?.('explosion', [data.x, data.y + 0.5, data.z]);
      if (data.victim?.isPlayer) {
        camState.shake = 1.0;
        gp?.rumble('kick', 1.0);
        showBanner('💥 ATINGIDO!', 1.6);
      }
    } else if (ev === 'shield_block' && data.blocker?.isPlayer) {
      audio.beep(920, 0.16, 'sine', 0.09);
      showBanner('🛡️ ESCUDO BLOQUEOU O ATAQUE!', 1.6);
      gp?.rumble('interact', 0.8);
    } else if (ev === 'wall_hit' && data.car?.isPlayer) {
      camState.shake = Math.max(camState.shake, 0.45);
      gp?.rumble('land', 0.55);
    } else if (ev === 'land' && data.car?.isPlayer) {
      gp?.rumble('land', 0.75);
    } else if (ev === 'lap_complete' && data.car?.isPlayer && data.lap <= race.totalLaps) {
      audio.beep(780, 0.25, 'triangle', 0.11);
      showBanner(`🏁 VOLTA ${data.lap} / ${race.totalLaps}!`, 2.0);
    } else if (ev === 'race_finished') {
      audio.beep(980, 0.45, 'triangle', 0.12);
      stage = 'transition';
      transitionTimer = 2.6;
      const [p1, p2] = data.topTwo;
      showBanner(`🏁 CORRIDA TERMINADA! TOP 2 NO RINGUE: ${p1.driverName} vs ${p2.driverName}!`, 2.8);
    }
  }

  function handleArenaEvent(ev, data) {
    const gp = ctx.getGamepad?.();
    if (ev === 'arena_start') {
      audio.beep(880, 0.25, 'triangle', 0.12);
      gp?.rumble('punch', 0.8);
    } else if (ev === 'power_crush') {
      audio.beep(data.blocked ? 320 : 180, 0.22, 'sawtooth', 0.13);
      gp?.rumble('kick', data.blocked ? 0.5 : 1.0);
    } else if (ev === 'timing_miss') {
      audio.beep(150, 0.15, 'square', 0.07);
    } else if (ev === 'arena_ko') {
      audio.beep(1040, 0.55, 'triangle', 0.14);
      gp?.rumble('test', 1.0);
    }
  }

  function startNewRace(opts = {}) {
    if (opts.vehicleId) selectedVehicleId = opts.vehicleId;
    if (opts.laps) selectedLaps = opts.laps;
    stage = 'race';
    arena = null;
    camState.initialized = false;
    race = createRaceSession(track, { laps: selectedLaps, playerVehicleId: selectedVehicleId, skipCountdown: opts.skipCountdown });
    audio.startEngine();
    showBanner(`🏎️ ${track.name} — ${selectedLaps} Voltas! Top 2 decidem o título no Ringue!`, 2.6);
  }

  function enterArenaNow() {
    const topTwo = race.topTwo && race.topTwo.length === 2
      ? race.topTwo
      : [race.racers[0], race.racers[1]];
    arena = createArenaDuel(topTwo[0], topTwo[1], track.arenaCenter);
    stage = 'arena';
    audio.stopAll();
    showBanner(`🥊 FINAL NO RINGUE: ${topTwo[0].driverName} (1.º) VS ${topTwo[1].driverName} (2.º)!`, 2.5);
  }

  function buildSceneData() {
    return {
      name: `Ring Racers — ${track.name}`,
      spawn: [0, 0, 0],
      spawn_yaw: 0,
      entities: [...track.entities, ...dynamicEntities],
      lights: [
        { pos: [0, 12, 0], color: [1.0, 0.90, 0.72], radius: 42 },
        { pos: [-72, 8, 78], color: [0.18, 0.85, 1.0], radius: 38 },
        { pos: [112, 12, 58], color: [1.0, 0.76, 0.42], radius: 44 },
        { pos: [0, 9, -240], color: [1.0, 0.84, 0.46], radius: 34 },
      ],
    };
  }

  function syncVisualEntities(timeSec) {
    dynamicEntities.length = 0;
    dynamicGlbProps.length = 0;
    for (const p of track.glbProps) dynamicGlbProps.push(p);
    let dynId = 55000;

    // 4 Real CC0 GLB Vehicles!
    for (const car of race.racers) {
      const visualYaw = car.yaw + (car.drifting ? -car.driftDir * 0.24 : 0);
      const ghostFade = car.ghostTimer > 0 ? [0.65, 0.82, 1.0] : car.tint;
      dynamicGlbProps.push({
        modelKey: car.modelKey,
        modelUrl: car.modelUrl,
        pos: [car.x, car.y + car.suspOffset, car.z],
        rotY: visualYaw,
        rotX: car.pitch,
        rotZ: car.roll,
        scale: car.scale,
        tint: ghostFade,
      });

      // Shield bubble visual
      if (car.shieldTimer > 0) {
        dynamicEntities.push({
          id: dynId++, name: `Shield_${car.id}`, tag: 'vfx', kind: 0,
          pos: [car.x, car.y + 0.2, car.z], size: [3.2, 2.2, 4.4], rotation_y: visualYaw,
          color: [0.20, 0.82, 1.0], pbrMat: 'pbr_glass', isGlass: true, alpha: 0.38, emissive: 1.4, solid: false,
        });
      }
      // Nitro / Drift Tier Flame Trail
      if (car.boostTimer > 0 || car.driftTier >= 1) {
        const fx = Math.sin(visualYaw), fz = Math.cos(visualYaw);
        const col = car.boostTimer > 0
          ? [1.0, 0.55, 0.12]
          : (car.driftTier === 3 ? [0.78, 0.22, 1.0] : (car.driftTier === 2 ? [1.0, 0.52, 0.10] : [0.22, 0.78, 1.0]));
        dynamicEntities.push({
          id: dynId++, name: `Flame_${car.id}`, tag: 'vfx', kind: 0,
          pos: [car.x - fx * 2.1, car.y + 0.45, car.z - fz * 2.1],
          size: [0.85, 0.45, car.boostTimer > 0 ? 1.8 : 0.9], rotation_y: visualYaw,
          color: col, pbrMat: 'pbr_plaster', emissive: 3.2, alpha: 0.9, solid: false,
        });
      }
    }

    // Power-Up Item Boxes (glowing spinning golden cubes!)
    for (const b of track.itemBoxes) {
      if (!b.active) continue;
      dynamicEntities.push({
        id: dynId++, name: `ItemBox_${b.id}`, tag: 'item_box', kind: 0,
        pos: [b.x, b.y + Math.sin(timeSec * 3.0 + b.id) * 0.22, b.z],
        size: [1.15, 1.15, 1.15], rotation_y: b.spin,
        color: [1.0, 0.80, 0.12], pbrMat: 'pbr_metal_painted', emissive: 1.6, solid: false,
      });
    }

    // Golden Boost Coins
    for (const c of track.coins) {
      if (!c.active) continue;
      dynamicEntities.push({
        id: dynId++, name: `Coin_${c.id}`, tag: 'coin', kind: 0,
        pos: [c.x, c.y + Math.sin(timeSec * 4.0 + c.id) * 0.12, c.z],
        size: [0.55, 0.55, 0.16], rotation_y: timeSec * 3.2 + c.id,
        color: [1.0, 0.86, 0.18], pbrMat: 'pbr_metal_painted', emissive: 1.4, solid: false,
      });
    }

    // Homing Rockets & Track Mines
    for (const pr of race.projectiles) {
      dynamicEntities.push({
        id: dynId++, name: pr.id, tag: 'rocket', kind: 0,
        pos: [pr.x, pr.y, pr.z], size: [0.55, 0.55, 1.65], rotation_y: pr.yaw,
        color: [1.0, 0.18, 0.14], pbrMat: 'pbr_metal_painted', emissive: 2.8, solid: false,
      });
    }
    for (const hz of race.hazards) {
      dynamicEntities.push({
        id: dynId++, name: hz.id, tag: 'mine', kind: 0,
        pos: [hz.x, hz.y, hz.z], size: [1.1, 0.45, 1.1], rotation_y: timeSec * 2.5,
        color: [1.0, 0.78, 0.08], pbrMat: 'pbr_metal_dark', emissive: 2.0, solid: false,
      });
    }

    // Championship Arena 3D Fighters + Clenched Hands Visual Representation!
    if (arena) {
      const [ax, ay, az] = arena.arenaCenter;
      const pushShift = arena.gripBalance * 0.45;
      for (const f of arena.fighters) {
        const fx = ax + f.side * 1.35 + pushShift * 0.35;
        const fy = ay + 0.46;
        const bodyCol = f.hitFlashTimer > 0 ? [1.0, 0.95, 0.95] : f.color;
        const crouchDip = f.defending ? -0.18 : 0;
        // Legs + Torso + Head + Extended Forearm gripping opponent's hand at the table center!
        dynamicEntities.push(
          { id: dynId++, name: `FighterTorso_${f.id}`, tag: 'arena_fighter', kind: 0, pos: [fx, fy + 0.65 + crouchDip, az], size: [0.62, 0.92, 0.42], color: bodyCol, pbrMat: 'pbr_plaster', emissive: f.pressuring ? 0.6 : 0.1, solid: false },
          { id: dynId++, name: `FighterLegs_${f.id}`,  tag: 'arena_fighter', kind: 0, pos: [fx, fy, az], size: [0.54, 0.66 + crouchDip, 0.38], color: [0.16, 0.18, 0.24], pbrMat: 'pbr_concrete_dark', solid: false },
          { id: dynId++, name: `FighterHead_${f.id}`,  tag: 'arena_fighter', kind: 0, pos: [fx - f.side * f.poseLean * 0.35, fy + 1.58 + crouchDip, az], size: [0.40, 0.42, 0.40], color: [0.82, 0.60, 0.44], pbrMat: 'pbr_plaster', solid: false },
          { id: dynId++, name: `FighterArm_${f.id}`,   tag: 'arena_fighter', kind: 0, pos: [(fx + ax + pushShift) * 0.5, fy + 1.18 + crouchDip, az], size: [Math.max(0.4, Math.abs(fx - (ax + pushShift))), 0.18, 0.18], color: [0.84, 0.62, 0.46], pbrMat: 'pbr_plaster', solid: false }
        );
      }
      // Clenched Hands Energy Clasp right above the table!
      const inGold = Math.abs(arena.timingCursor) <= arena.timingWindowHalf;
      dynamicEntities.push({
        id: dynId++, name: 'Arena_Hand_Clasp', tag: 'arena_clasp', kind: 0,
        pos: [ax + pushShift, ay + 1.62, az], size: [0.38, 0.38, 0.38], rotation_y: timeSec * 4.0,
        color: inGold ? [1.0, 0.85, 0.15] : [0.95, 0.45, 0.25], pbrMat: 'pbr_plaster', emissive: inGold ? 3.2 : 1.4, solid: false,
      });
    }
  }

  // =========================================================================
  // ARCADE RACING + ARENA HUD OVERLAY
  // =========================================================================
  function ensureHud() {
    if (hudEl || typeof document === 'undefined') return;
    hudEl = document.createElement('div');
    hudEl.id = 'ring-racers-hud';
    hudEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:45;display:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;';
    hudEl.innerHTML = `
      <div id="rr-top-bar" style="position:fixed;top:12px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:flex-start;pointer-events:none;">
        <div style="background:rgba(10,16,26,0.88);border:1px solid #f59e0b;border-radius:10px;padding:10px 14px;color:#fff;backdrop-filter:blur(6px);">
          <div style="font-size:13px;font-weight:900;color:#fbbf24;letter-spacing:0.5px;">🏁 RING RACERS — CIRCUITO MARGINAL</div>
          <div style="display:flex;gap:14px;margin-top:4px;font-size:12px;">
            <span>POS: <strong id="rr-pos" style="font-size:18px;color:#38bdf8;">1.º/4</strong></span>
            <span>VOLTA: <strong id="rr-lap" style="font-size:18px;color:#4ade80;">1/2</strong></span>
            <span>TEMPO: <strong id="rr-time">00:00.0</strong></span>
            <span>🪙 <strong id="rr-coins" style="color:#facc15;">0</strong></span>
          </div>
          <div id="rr-standings" style="font-size:10.5px;color:#cbd5e1;margin-top:4px;"></div>
        </div>

        <div style="display:flex;gap:6px;pointer-events:auto;flex-wrap:wrap;justify-content:flex-end;">
          <select id="rr-car-sel" style="background:#0f172a;color:#f8fafc;border:1px solid #38bdf8;border-radius:6px;padding:5px 8px;font-family:inherit;font-size:11px;">
            ${VEHICLE_CATALOG.map((v) => `<option value="${v.id}">🏎️ ${v.name}</option>`).join('')}
          </select>
          <button id="rr-btn-restart" style="background:#15803d;color:#fff;border:1px solid #4ade80;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:11px;">🔄 Nova Corrida</button>
          <button id="rr-btn-arena" style="background:#9a3412;color:#ffedd5;border:1px solid #fb923c;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:11px;">🥊 Ir ao Ringue</button>
          <button id="rr-btn-exit" style="background:#1e293b;color:#f8fafc;border:1px solid #64748b;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:11px;">✕ Sair</button>
        </div>
      </div>

      <div id="rr-banner" style="position:fixed;top:92px;left:50%;transform:translateX(-50%);background:rgba(12,18,28,0.92);border:2px solid #fbbf24;color:#fef3c7;padding:8px 18px;border-radius:999px;font-size:14px;font-weight:900;display:none;box-shadow:0 12px 30px rgba(0,0,0,0.5);"></div>

      <!-- Bottom-Right Speedometer + Drift Charge + Power-Up Slot -->
      <div id="rr-race-dash" style="position:fixed;bottom:56px;right:16px;display:flex;gap:10px;align-items:flex-end;">
        <div style="background:rgba(10,16,26,0.90);border:2px solid #38bdf8;border-radius:12px;padding:10px 14px;text-align:center;min-width:130px;color:#fff;">
          <div style="font-size:10px;color:#94a3b8;">PODER ATUAL (<span id="rr-pwr-key">E / X</span>)</div>
          <div id="rr-pwr-icon" style="font-size:28px;margin:2px 0;">—</div>
          <div id="rr-pwr-name" style="font-size:11px;font-weight:800;color:#7dd3fc;">Passe nas caixas!</div>
        </div>
        <div style="background:rgba(10,16,26,0.90);border:2px solid #f59e0b;border-radius:12px;padding:10px 16px;text-align:right;min-width:155px;color:#fff;">
          <div><span id="rr-speed" style="font-size:34px;font-weight:900;color:#fef08a;">0</span> <span style="font-size:11px;color:#94a3b8;">KM/H</span></div>
          <div style="font-size:10px;color:#94a3b8;margin-top:2px;">DRIFT TURBO (<span id="rr-drift-lvl">OFF</span>)</div>
          <div style="height:8px;background:#1e293b;border-radius:4px;overflow:hidden;margin-top:3px;"><div id="rr-drift-bar" style="height:100%;width:0%;background:#38bdf8;transition:width 0.05s;"></div></div>
          <div style="font-size:9.5px;color:#94a3b8;margin-top:4px;">W/RT Acel · Espaço/A Drift · E/X Poder</div>
        </div>
      </div>

      <!-- Bottom-Left Live Track Minimap -->
      <div id="rr-map-wrap" style="position:fixed;bottom:56px;left:16px;background:rgba(10,16,26,0.88);border:1px solid #334155;border-radius:10px;padding:6px;">
        <canvas id="rr-minimap" width="150" height="150"></canvas>
      </div>

      <!-- PHASE B: CHAMPIONSHIP RING DUEL OVERLAY -->
      <div id="rr-arena-hud" style="display:none;position:fixed;inset:0;pointer-events:none;">
        <div style="position:fixed;top:82px;left:50%;transform:translateX(-50%);width:min(700px,94vw);background:rgba(10,14,22,0.92);border:2px solid #f59e0b;border-radius:12px;padding:12px 16px;color:#fff;">
          <div style="text-align:center;font-weight:900;color:#fbbf24;font-size:13px;margin-bottom:8px;">🥊 FINAL DO CAMPEONATO NO RINGUE — 1.º LUGAR ≠ VITÓRIA GARANTIDA!</div>
          <div style="display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:center;">
            <div>
              <div style="display:flex;justify-content:space-between;font-weight:800;"><span id="ar-l-name" style="color:#38bdf8;">1.º Ana</span><span id="ar-l-hp-txt">100 HP</span></div>
              <div style="height:12px;background:#1e293b;border-radius:6px;overflow:hidden;margin:3px 0;"><div id="ar-l-hp" style="height:100%;width:100%;background:#38bdf8;"></div></div>
              <div style="height:6px;background:#1e293b;border-radius:4px;overflow:hidden;"><div id="ar-l-st" style="height:100%;width:100%;background:#4ade80;"></div></div>
            </div>
            <div style="font-size:20px;font-weight:900;color:#f97316;">VS</div>
            <div>
              <div style="display:flex;justify-content:space-between;font-weight:800;"><span id="ar-r-hp-txt">100 HP</span><span id="ar-r-name" style="color:#f87171;">2.º Mateus</span></div>
              <div style="height:12px;background:#1e293b;border-radius:6px;overflow:hidden;margin:3px 0;"><div id="ar-r-hp" style="height:100%;width:100%;background:#ef4444;margin-left:auto;"></div></div>
              <div style="height:6px;background:#1e293b;border-radius:4px;overflow:hidden;"><div id="ar-r-st" style="height:100%;width:100%;background:#4ade80;margin-left:auto;"></div></div>
            </div>
          </div>
          <!-- Shared Hand-Clasp Grip Pressure Meter -->
          <div style="margin-top:10px;font-size:10.5px;text-align:center;color:#cbd5e1;">PRESSÃO DAS MÃOS (Empurre o adversário!)</div>
          <div style="position:relative;height:12px;background:linear-gradient(90deg,#0284c7,#1e293b 50%,#dc2626);border-radius:6px;margin-top:3px;border:1px solid #475569;">
            <div id="ar-grip-pin" style="position:absolute;top:-3px;left:50%;width:10px;height:18px;margin-left:-5px;background:#fde047;border-radius:3px;box-shadow:0 0 8px #facc15;"></div>
          </div>
          <!-- Golden Timing Opportunity Window -->
          <div style="margin-top:10px;font-size:10.5px;text-align:center;color:#fde047;font-weight:800;">⚡ JANELA DE OPORTUNIDADE — Aperte [E / F / X / □] na ZONA DOURADA para GOLPE DE FORÇA!</div>
          <div style="position:relative;height:16px;background:#0f172a;border-radius:8px;margin-top:3px;border:1px solid #334155;overflow:hidden;">
            <div style="position:absolute;left:41.5%;width:17%;top:0;bottom:0;background:rgba(250,204,21,0.45);border-left:2px solid #facc15;border-right:2px solid #facc15;"></div>
            <div id="ar-timing-pin" style="position:absolute;top:0;bottom:0;left:50%;width:8px;margin-left:-4px;background:#ffffff;box-shadow:0 0 10px #fff;"></div>
          </div>
          <div id="ar-event" style="text-align:center;margin-top:8px;font-size:12px;color:#86efac;font-weight:700;"></div>
          <div style="text-align:center;margin-top:6px;font-size:10.5px;color:#94a3b8;">
            <strong>[Segurar W / Espaço / RT / A]</strong> Pressão Contínua · <strong>[Toque E / F / X / □]</strong> Golpe na Zona Dourada · <strong>[Segurar Shift / B / LB / L1]</strong> Defender &amp; Recuperar Stamina
          </div>
        </div>
        <div id="ar-victory-box" style="display:none;position:fixed;bottom:84px;left:50%;transform:translateX(-50%);background:rgba(12,18,28,0.96);border:2px solid #facc15;border-radius:14px;padding:18px 26px;text-align:center;color:#fff;pointer-events:auto;box-shadow:0 20px 50px rgba(0,0,0,0.7);">
          <div style="font-size:24px;font-weight:900;color:#facc15;" id="ar-win-title">🏆 CAMPEÃO ABSOLUTO!</div>
          <div style="font-size:13px;color:#e2e8f0;margin:6px 0 12px;" id="ar-win-sub"></div>
          <button id="ar-btn-rematch" style="background:#15803d;color:#fff;border:1px solid #4ade80;border-radius:8px;padding:8px 18px;font-weight:800;cursor:pointer;font-family:inherit;font-size:13px;">🏁 CORRER NOVAMENTE!</button>
        </div>
      </div>
    `;
    document.body.appendChild(hudEl);

    hudEl.querySelector('#rr-car-sel').onchange = (ev) => startNewRace({ vehicleId: ev.target.value });
    hudEl.querySelector('#rr-btn-restart').onclick = () => startNewRace();
    hudEl.querySelector('#rr-btn-arena').onclick = () => enterArenaNow();
    hudEl.querySelector('#rr-btn-exit').onclick = () => ctx.onExit?.();
    hudEl.querySelector('#ar-btn-rematch').onclick = () => startNewRace();
  }

  function updateHud() {
    if (!hudEl || !active) return;
    const pCar = race.racers[0];
    const fmtTime = (t) => {
      const m = Math.floor(t / 60);
      const s = (t % 60).toFixed(1).padStart(4, '0');
      return `${String(m).padStart(2, '0')}:${s}`;
    };
    hudEl.querySelector('#rr-pos').textContent = `${pCar.rank}.º/${race.racers.length}`;
    hudEl.querySelector('#rr-lap').textContent = `${Math.min(race.totalLaps, pCar.lap)}/${race.totalLaps}`;
    hudEl.querySelector('#rr-time').textContent = fmtTime(race.raceTime);
    hudEl.querySelector('#rr-coins').textContent = String(pCar.coins);
    hudEl.querySelector('#rr-standings').textContent = [...race.racers]
      .sort((a, b) => a.rank - b.rank)
      .map((r) => `${r.rank}.º ${r.driverName}${r.isPlayer ? '★' : ''}`)
      .join('  ·  ');

    const bEl = hudEl.querySelector('#rr-banner');
    if (bannerTimer > 0 && bannerMsg) { bEl.style.display = 'block'; bEl.textContent = bannerMsg; }
    else bEl.style.display = 'none';

    const inArena = stage === 'arena' && arena;
    hudEl.querySelector('#rr-race-dash').style.display = inArena ? 'none' : 'flex';
    hudEl.querySelector('#rr-map-wrap').style.display = inArena ? 'none' : 'block';
    hudEl.querySelector('#rr-arena-hud').style.display = inArena ? 'block' : 'none';

    if (!inArena) {
      const kmh = Math.round(Math.abs(pCar.speed) * 4.4);
      hudEl.querySelector('#rr-speed').textContent = String(kmh);
      const pwr = pCar.heldPowerUp ? POWERUP_DEFS[pCar.heldPowerUp] : null;
      hudEl.querySelector('#rr-pwr-icon').textContent = pwr ? pwr.icon : '—';
      hudEl.querySelector('#rr-pwr-name').textContent = pwr ? pwr.name : 'Passe nas caixas!';
      const driftPct = Math.min(100, (pCar.driftCharge / 2.0) * 100);
      const driftCol = pCar.driftTier === 3 ? '#c084fc' : (pCar.driftTier === 2 ? '#fb923c' : '#38bdf8');
      hudEl.querySelector('#rr-drift-bar').style.width = `${driftPct.toFixed(0)}%`;
      hudEl.querySelector('#rr-drift-bar').style.background = driftCol;
      hudEl.querySelector('#rr-drift-lvl').textContent = pCar.driftTier > 0 ? `NV.${pCar.driftTier}!` : (pCar.drifting ? 'CARREGANDO' : 'OFF');

      // Draw Live Minimap
      const cv = hudEl.querySelector('#rr-minimap');
      if (cv) {
        const g = cv.getContext('2d');
        g.clearRect(0, 0, cv.width, cv.height);
        const mapPt = (x, z) => [75 + x * 0.56, 72 + z * 0.56];
        // Main track spline
        g.strokeStyle = '#64748b'; g.lineWidth = 5; g.beginPath();
        track.samples.forEach((p, idx) => {
          const [mx, mz] = mapPt(p.x, p.z);
          if (idx === 0) g.moveTo(mx, mz); else g.lineTo(mx, mz);
        });
        g.closePath(); g.stroke();
        // Shortcut spline
        g.strokeStyle = '#d97706'; g.lineWidth = 3; g.beginPath();
        track.shortcutSamples.forEach((p, idx) => {
          const [mx, mz] = mapPt(p.x, p.z);
          if (idx === 0) g.moveTo(mx, mz); else g.lineTo(mx, mz);
        });
        g.stroke();
        // Racers dots
        for (const r of race.racers) {
          const [mx, mz] = mapPt(r.x, r.z);
          g.fillStyle = r.isPlayer ? '#38bdf8' : '#f97316';
          g.beginPath(); g.arc(mx, mz, r.isPlayer ? 4.5 : 3.2, 0, Math.PI * 2); g.fill();
        }
      }
    } else {
      // Update Championship Ring Duel Overlay!
      hudEl.querySelector('#ar-l-name').textContent = `${arena.left.racePlace}.º ${arena.left.name}${arena.left.isPlayer ? ' (VOCÊ)' : ''}`;
      hudEl.querySelector('#ar-r-name').textContent = `${arena.right.racePlace}.º ${arena.right.name}${arena.right.isPlayer ? ' (VOCÊ)' : ''}`;
      hudEl.querySelector('#ar-l-hp-txt').textContent = `${Math.ceil(arena.left.hp)} HP`;
      hudEl.querySelector('#ar-r-hp-txt').textContent = `${Math.ceil(arena.right.hp)} HP`;
      hudEl.querySelector('#ar-l-hp').style.width = `${arena.left.hp}%`;
      hudEl.querySelector('#ar-r-hp').style.width = `${arena.right.hp}%`;
      hudEl.querySelector('#ar-l-st').style.width = `${arena.left.stamina}%`;
      hudEl.querySelector('#ar-r-st').style.width = `${arena.right.stamina}%`;
      hudEl.querySelector('#ar-grip-pin').style.left = `${(50 + arena.gripBalance * 48).toFixed(1)}%`;
      hudEl.querySelector('#ar-timing-pin').style.left = `${(50 + arena.timingCursor * 48).toFixed(1)}%`;
      hudEl.querySelector('#ar-event').textContent = arena.lastEventText;
      const vBox = hudEl.querySelector('#ar-victory-box');
      if (arena.phase === 'ko' && arena.winner) {
        vBox.style.display = 'block';
        hudEl.querySelector('#ar-win-title').textContent = `🏆 ${arena.winner.name.toUpperCase()} — CAMPEÃO ABSOLUTO!`;
        hudEl.querySelector('#ar-win-sub').textContent = arena.upsetVictory
          ? `VIRADA NO RINGUE! Chegou em 2.º na corrida mas derrotou ${arena.loser.name} na luta de mãos!`
          : `Dominou a pista e derrotou ${arena.loser.name} no Ringue do Campeonato!`;
      } else {
        vBox.style.display = 'none';
      }
    }
  }

  function setActive(on) {
    active = Boolean(on);
    ensureHud();
    if (hudEl) hudEl.style.display = active ? 'block' : 'none';
    if (active) {
      startNewRace();
    } else {
      audio.stopAll();
    }
  }

  /** Step Racing OR Championship Arena each frame using both Keyboard + Universal Gamepad! */
  function step(dt, keys, gp, discrete = {}) {
    if (!active) return null;
    raceTimeAcc += dt;
    if (bannerTimer > 0) bannerTimer = Math.max(0, bannerTimer - dt);

    if (stage === 'race') {
      const kbThrottle = (keys.has('KeyW') || keys.has('ArrowUp')) ? 1 : 0;
      const kbBrake = (keys.has('KeyS') || keys.has('ArrowDown')) ? 1 : 0;
      const kbSteer = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const kbDrift = keys.has('Space') || keys.has('ShiftLeft') || keys.has('ShiftRight');

      const gpThrottle = gp ? Math.max(gp.telemetry.rt || 0, Math.max(0, gp.moveForward || 0)) : 0;
      const gpBrake = gp ? Math.max(gp.telemetry.lt || 0, Math.max(0, -(gp.moveForward || 0))) : 0;
      const gpSteer = gp ? (gp.moveRight || 0) : 0;
      const gpDrift = Boolean(gp && (gp.held.jump || gp.held.roll));
      const usePower = Boolean(discrete.usePower || (gp && (gp.pressed.interact || gp.pressed.punch)));

      const pIn = {
        throttle: Math.min(1, kbThrottle + gpThrottle),
        brake: Math.min(1, kbBrake + gpBrake),
        steer: Math.max(-1, Math.min(1, kbSteer + gpSteer)),
        drift: kbDrift || gpDrift,
        usePower,
      };

      stepRaceSession(race, pIn, dt, handleRaceEvent);
      const pCar = race.racers[0];
      audio.updateEngine(pCar.speed, pCar.boostTimer > 0, race.phase === 'racing');
      syncVisualEntities(raceTimeAcc);
      updateHud();
      return computeRacingCamera(camState, pCar, dt);
    }

    if (stage === 'transition') {
      transitionTimer -= dt;
      audio.updateEngine(0, false, false);
      syncVisualEntities(raceTimeAcc);
      updateHud();
      if (transitionTimer <= 0) enterArenaNow();
      return computeRacingCamera(camState, race.racers[0], dt);
    }

    if (stage === 'arena' && arena) {
      const pressure = keys.has('KeyW') || keys.has('Space') || Boolean(gp && (gp.held.jump || gp.sprint));
      const defend = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyB') || Boolean(gp && gp.block);
      const strikePressed = Boolean(discrete.usePower || discrete.strike || (gp && (gp.pressed.interact || gp.pressed.punch)));
      stepArenaDuel(arena, { pressure, defend, strikePressed }, dt, handleArenaEvent);
      syncVisualEntities(raceTimeAcc);
      updateHud();
      return computeArenaCamera(arena, raceTimeAcc);
    }

    return null;
  }

  return {
    track,
    setActive,
    isActive: () => active,
    startNewRace,
    enterArenaNow,
    buildSceneData,
    getDynamicEntities: () => dynamicEntities,
    getDynamicGlbProps: () => dynamicGlbProps,
    getRaceState: () => race,
    getArenaState: () => arena,
    getStage: () => stage,
    step,
  };
}
