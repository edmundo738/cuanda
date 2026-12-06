/**
 * CÚANDA RING RACERS — Arcade Vehicle Physics, 10 Modular Power-Ups & Competitive AI
 * ===================================================================================
 * Implements all non-negotiable racing physics & power-up systems:
 *   • 4 distinct CC0 vehicles (Kenney Car Kit GLB): Apex Formula GT, Kwanza Hyper-X, Luanda Turbo GT, Namibe Rally RS
 *   • Progressive acceleration, speed-dependent steering, braking, reverse, surface friction
 *   • Real controllable Drifting with 3-tier Mini-Turbo charge (Blue / Orange / Purple) & boost release
 *   • Spring-damper Suspension (pitch/roll/heave), Ramp Jumping, Air Control & Landing compression
 *   • Car-vs-Car & Guard-Rail collision impulse + smooth automatic recovery
 *   • All 10 Modular Power-Ups with counterplay, cooldowns & deterministic spawning
 *   • Competitive Spline Look-Ahead AI with drifting, shortcut choice & power-up tactics
 */

export const VEHICLE_CATALOG = [
  {
    id: 'apex_gt',
    modelKey: 'race',
    modelUrl: '/assets/racing_cars/race.glb',
    name: 'Apex Formula GT',
    driverName: 'Ana',
    tint: [1.0, 0.95, 0.95],
    scale: 1.42,
    stats: { topSpeed: 39.5, accel: 25.0, brake: 34.0, steerRate: 2.35, driftGrip: 0.92, offroadGrip: 0.68, boostPower: 14.0, mass: 1.00 },
  },
  {
    id: 'kwanza_hyper',
    modelKey: 'race-future',
    modelUrl: '/assets/racing_cars/race-future.glb',
    name: 'Kwanza Hyper-X',
    driverName: 'Mateus',
    tint: [0.85, 0.96, 1.0],
    scale: 1.42,
    stats: { topSpeed: 38.5, accel: 27.5, brake: 35.0, steerRate: 2.45, driftGrip: 0.90, offroadGrip: 0.70, boostPower: 15.5, mass: 0.95 },
  },
  {
    id: 'luanda_turbo',
    modelKey: 'sedan-sports',
    modelUrl: '/assets/racing_cars/sedan-sports.glb',
    name: 'Luanda Turbo GT',
    driverName: 'Kito',
    tint: [1.0, 0.92, 0.78],
    scale: 1.40,
    stats: { topSpeed: 37.8, accel: 24.5, brake: 36.0, steerRate: 2.30, driftGrip: 0.95, offroadGrip: 0.74, boostPower: 13.5, mass: 1.12 },
  },
  {
    id: 'namibe_rally',
    modelKey: 'hatchback-sports',
    modelUrl: '/assets/racing_cars/hatchback-sports.glb',
    name: 'Namibe Rally RS',
    driverName: 'Nzinga',
    tint: [0.82, 1.0, 0.86],
    scale: 1.38,
    stats: { topSpeed: 37.2, accel: 26.0, brake: 37.0, steerRate: 2.55, driftGrip: 0.94, offroadGrip: 0.90, boostPower: 13.8, mass: 1.04 },
  },
];

/** All 10 Modular Power-Ups with clear activation, duration, counterplay & icon metadata. */
export const POWERUP_DEFS = {
  nitro:     { id: 'nitro',     name: 'Nitro Boost',     icon: '🔥', color: '#f97316', duration: 2.4, cooldown: 0.6, desc: 'Aceleração explosiva temporária' },
  shield:    { id: 'shield',    name: 'Escudo Aegis',    icon: '🛡️', color: '#38bdf8', duration: 5.5, cooldown: 0.6, desc: 'Bloqueia Foguete, Mina, EMP e Troca' },
  rocket:    { id: 'rocket',    name: 'Foguete Teleg.',  icon: '🚀', color: '#ef4444', duration: 4.5, cooldown: 0.8, desc: 'Persegue o adversário à frente (anulado por Escudo/Fantasma)' },
  mine:      { id: 'mine',      name: 'Mina de Pista',   icon: '💣', color: '#eab308', duration: 18.0, cooldown: 0.5, desc: 'Solta armadilha atrás do veículo' },
  emp:       { id: 'emp',       name: 'Pulso EMP',       icon: '⚡', color: '#a855f7', duration: 2.6, cooldown: 0.8, desc: 'Desacelera adversários próximos (bloqueado por Escudo)' },
  air_boost: { id: 'air_boost', name: 'Turbo Aéreo',     icon: '🪽', color: '#06b6d4', duration: 2.0, cooldown: 0.6, desc: 'Salto controlado + impulso aéreo poderoso' },
  magnet:    { id: 'magnet',    name: 'Íman de Fluxo',   icon: '🧲', color: '#ec4899', duration: 6.0, cooldown: 0.5, desc: 'Atrai moedas e caixas de poder próximas' },
  ghost:     { id: 'ghost',     name: 'Modo Fantasma',   icon: '👻', color: '#cbd5e1', duration: 4.0, cooldown: 0.7, desc: 'Atravessa carros, minas e foguetes ileso' },
  repair:    { id: 'repair',    name: 'Reparação Nano',  icon: '🔧', color: '#22c55e', duration: 1.4, cooldown: 0.5, desc: 'Restaura durabilidade + estabilidade instantânea' },
  swap:      { id: 'swap',      name: 'Troca Posição',   icon: '🔀', color: '#facc15', duration: 1.2, cooldown: 1.2, desc: 'Raro: troca de posição após aviso (contrajogo com Escudo/Fantasma)' },
};

const SURFACE_PHYSICS = {
  asphalt:       { grip: 1.00, drag: 0.014, speedCapMult: 1.00 },
  boost_pad:     { grip: 1.05, drag: 0.008, speedCapMult: 1.32 },
  shortcut_dirt: { grip: 0.84, drag: 0.022, speedCapMult: 0.94 },
  offroad_sand:  { grip: 0.62, drag: 0.055, speedCapMult: 0.72 },
};

/** Create a racer entity positioned on the starting grid. */
export function createRacer(catalogEntry, gridIndex, track, isPlayer = false) {
  const sBack = track.totalLength - 4.0 - Math.floor(gridIndex / 2) * 5.8;
  const p = track.samplePointAtS(sBack);
  const lat = (gridIndex % 2 === 0 ? -2.9 : 2.9);
  return {
    id: `racer_${gridIndex}`,
    gridIndex,
    isPlayer,
    driverName: catalogEntry.driverName,
    vehicleName: catalogEntry.name,
    vehicleId: catalogEntry.id,
    modelKey: catalogEntry.modelKey,
    modelUrl: catalogEntry.modelUrl,
    tint: catalogEntry.tint,
    scale: catalogEntry.scale,
    stats: { ...catalogEntry.stats },

    // Spatial & Dynamic state (vehicle forward = +Z rotated by yaw -> [sin(yaw), cos(yaw)])
    x: p.x + p.rx * lat,
    y: p.y,
    z: p.z + p.rz * lat,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: p.yaw,
    speed: 0,           // signed forward speed (m/s)
    steerAngle: 0,
    grounded: true,

    // Drift & Boost mechanics
    drifting: false,
    driftDir: 0,        // -1 left, +1 right
    driftCharge: 0,     // seconds charged
    driftTier: 0,       // 0 none, 1 blue, 2 orange, 3 purple
    boostTimer: 0,
    boostStrength: 0,
    boostPadCooldown: 0,

    // Spring-Damper Suspension visual/feel state
    suspOffset: 0,
    suspVel: 0,
    pitch: 0,
    roll: 0,
    wheelSpin: 0,

    // Integrity & Power-Up state
    integrity: 100,
    coins: 0,
    heldPowerUp: null,
    powerCooldown: 0,
    shieldTimer: 0,
    ghostTimer: 0,
    magnetTimer: 0,
    empSlowTimer: 0,
    spinoutTimer: 0,
    swapWarningTimer: 0,
    swapSourceId: null,

    // Race Progression & Ranking
    lap: 1,
    nextCheckpoint: 1,
    checkpointsPassed: 0,
    progressS: 0,
    totalProgress: 0,
    rank: gridIndex + 1,
    finished: false,
    finishTime: 0,
    lastSafePos: [p.x + p.rx * lat, p.y, p.z + p.rz * lat, p.yaw],

    // AI personality traits
    aiLaneOffset: (gridIndex - 1.5) * 1.9,
    aiSkill: isPlayer ? 1.0 : (0.91 + (gridIndex % 3) * 0.035),
    aiUseShortcut: gridIndex === 3, // Namibe Rally loves the dirt shortcut!
    aiPowerTimer: 1.2 + gridIndex * 0.6,
    aiSwitchLaneTimer: 2.0 + gridIndex,
  };
}

/**
 * Deterministic balanced Power-Up picker (never gives unbeatable rubberband handouts!).
 */
export function rollBalancedPowerUp(rank, totalRacers, seedNum) {
  const poolFirst  = ['shield', 'mine', 'nitro', 'repair', 'air_boost', 'magnet'];
  const poolMid    = ['nitro', 'rocket', 'shield', 'mine', 'emp', 'air_boost', 'magnet', 'ghost'];
  const poolBack   = ['nitro', 'rocket', 'emp', 'ghost', 'air_boost', 'shield', 'repair', 'swap'];
  const pool = rank === 1 ? poolFirst : (rank >= totalRacers ? poolBack : poolMid);
  const idx = Math.abs(Math.floor(seedNum)) % pool.length;
  return pool[idx];
}

/**
 * Activate a racer's held Power-Up with full effects, projectiles/hazards & counterplay!
 */
export function activatePowerUp(car, raceState, onEvent = null) {
  if (!car.heldPowerUp || car.powerCooldown > 0) return null;
  const pId = car.heldPowerUp;
  const def = POWERUP_DEFS[pId];
  if (!def) return null;

  car.heldPowerUp = null;
  car.powerCooldown = def.cooldown;

  if (pId === 'nitro') {
    car.boostTimer = Math.max(car.boostTimer, def.duration);
    car.boostStrength = Math.max(car.boostStrength, car.stats.boostPower * 1.15);
  } else if (pId === 'shield') {
    car.shieldTimer = def.duration;
  } else if (pId === 'ghost') {
    car.ghostTimer = def.duration;
  } else if (pId === 'magnet') {
    car.magnetTimer = def.duration;
  } else if (pId === 'repair') {
    car.integrity = Math.min(100, car.integrity + 40);
    car.empSlowTimer = 0;
    car.spinoutTimer = 0;
    car.boostTimer = Math.max(car.boostTimer, 0.9);
    car.boostStrength = Math.max(car.boostStrength, 6.5);
  } else if (pId === 'air_boost') {
    if (car.grounded) {
      car.vy = 7.4;
      car.grounded = false;
    }
    car.boostTimer = Math.max(car.boostTimer, def.duration);
    car.boostStrength = Math.max(car.boostStrength, car.stats.boostPower * 1.05);
  } else if (pId === 'mine') {
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    raceState.hazards.push({
      id: `mine_${raceState.nextHazardId++}`,
      type: 'mine',
      ownerId: car.id,
      x: car.x - fx * 3.2,
      y: car.y + 0.35,
      z: car.z - fz * 3.2,
      radius: 1.9,
      ttl: def.duration,
    });
  } else if (pId === 'rocket') {
    // Target the closest racer ranked ahead (or #1 if we are not #1)
    const target = raceState.racers
      .filter((r) => r.id !== car.id && !r.finished && r.rank < car.rank)
      .sort((a, b) => b.rank - a.rank)[0]
      || raceState.racers.find((r) => r.id !== car.id && !r.finished);
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    raceState.projectiles.push({
      id: `rocket_${raceState.nextHazardId++}`,
      type: 'rocket',
      ownerId: car.id,
      targetId: target ? target.id : null,
      x: car.x + fx * 3.0,
      y: car.y + 0.85,
      z: car.z + fz * 3.0,
      yaw: car.yaw,
      speed: Math.max(54, car.speed + 24),
      ttl: def.duration,
    });
  } else if (pId === 'emp') {
    // Disrupt nearby opponents within 22m (blocked by Shield or Ghost!)
    for (const other of raceState.racers) {
      if (other.id === car.id) continue;
      const dist = Math.hypot(other.x - car.x, other.z - car.z);
      if (dist <= 22.0) {
        if (other.shieldTimer > 0) {
          other.shieldTimer = 0;
          onEvent?.('shield_block', { blocker: other, power: 'emp' });
        } else if (other.ghostTimer <= 0) {
          other.empSlowTimer = def.duration;
          other.speed *= 0.62;
          other.integrity = Math.max(10, other.integrity - 10);
          onEvent?.('emp_hit', { victim: other, attacker: car });
        }
      }
    }
  } else if (pId === 'swap') {
    // Balanced rare swap: warns the target ahead for 1.2s so they can counter with Shield or Ghost!
    const ahead = raceState.racers.find((r) => r.id !== car.id && r.rank === Math.max(1, car.rank - 1));
    if (ahead) {
      ahead.swapWarningTimer = def.duration;
      ahead.swapSourceId = car.id;
    } else {
      // Already 1st -> converts into clean mini nitro!
      car.boostTimer = Math.max(car.boostTimer, 1.5);
      car.boostStrength = Math.max(car.boostStrength, 10.0);
    }
  }

  onEvent?.('power_used', { car, power: def });
  return def;
}

/**
 * Step arcade vehicle physics for ONE car over `dt` seconds.
 * `input`: { throttle: 0..1, brake: 0..1, steer: -1..1, drift: bool }
 */
export function stepVehiclePhysics(car, input, track, dt, onEvent = null) {
  const surf = track.sampleTrackSurface(car.x, car.z);
  const sp = SURFACE_PHYSICS[surf.surface] || SURFACE_PHYSICS.asphalt;
  const st = car.stats;

  // Timers decay
  if (car.boostTimer > 0) car.boostTimer = Math.max(0, car.boostTimer - dt);
  if (car.boostPadCooldown > 0) car.boostPadCooldown = Math.max(0, car.boostPadCooldown - dt);
  if (car.powerCooldown > 0) car.powerCooldown = Math.max(0, car.powerCooldown - dt);
  if (car.shieldTimer > 0) car.shieldTimer = Math.max(0, car.shieldTimer - dt);
  if (car.ghostTimer > 0) car.ghostTimer = Math.max(0, car.ghostTimer - dt);
  if (car.magnetTimer > 0) car.magnetTimer = Math.max(0, car.magnetTimer - dt);
  if (car.empSlowTimer > 0) car.empSlowTimer = Math.max(0, car.empSlowTimer - dt);
  if (car.spinoutTimer > 0) car.spinoutTimer = Math.max(0, car.spinoutTimer - dt);

  // Boost Pad instant trigger!
  if (surf.onBoostPad && car.boostPadCooldown <= 0 && car.grounded) {
    car.boostTimer = Math.max(car.boostTimer, 1.35);
    car.boostStrength = Math.max(car.boostStrength, 13.5);
    car.boostPadCooldown = 1.1;
    onEvent?.('boost_pad', { car });
  }

  // Coin speed bonus (up to +10% top speed with 10 coins — Mario Kart feel!)
  const coinBonus = 1.0 + Math.min(10, car.coins) * 0.01;
  const offroadAdjust = surf.surface === 'asphalt' || surf.surface === 'boost_pad' ? 1.0 : Math.max(sp.speedCapMult, st.offroadGrip);
  const empMult = car.empSlowTimer > 0 ? 0.62 : 1.0;
  const spinMult = car.spinoutTimer > 0 ? 0.38 : 1.0;
  const activeBoost = car.boostTimer > 0 ? car.boostStrength : 0;
  const maxSpeed = (st.topSpeed * coinBonus * offroadAdjust + activeBoost) * empMult * spinMult;

  const throttle = Math.max(0, Math.min(1, input.throttle || 0));
  const brake = Math.max(0, Math.min(1, input.brake || 0));
  const steerIn = Math.max(-1, Math.min(1, input.steer || 0));
  const wantDrift = Boolean(input.drift) && car.grounded && car.speed > 12.5 && car.spinoutTimer <= 0;

  // Progressive Acceleration, Braking & Reverse
  if (car.grounded) {
    if (throttle > 0.02) {
      const accelCurve = 1.0 - 0.35 * Math.min(1, Math.max(0, car.speed / Math.max(1, maxSpeed)));
      car.speed += throttle * st.accel * (car.boostTimer > 0 ? 1.45 : 1.0) * accelCurve * dt;
    }
    if (brake > 0.02) {
      if (car.speed > 0.8) {
        car.speed = Math.max(0, car.speed - brake * st.brake * dt);
      } else {
        // Smooth Reverse gear up to -11 m/s
        car.speed = Math.max(-11.0, car.speed - brake * 16.0 * dt);
      }
    }
    // Natural rolling & aerodynamic drag
    const drag = sp.drag + (throttle < 0.05 && brake < 0.05 ? 0.025 : 0);
    car.speed *= Math.max(0, 1.0 - drag * dt * 60 * 0.16);
    if (car.speed > maxSpeed) {
      car.speed += (maxSpeed - car.speed) * Math.min(1, dt * 4.5);
    }
  } else {
    // Gentle air drag while airborne
    car.speed *= (1.0 - 0.08 * dt);
  }

  // Real Controllable Drifting + 3-Tier Mini-Turbo Charge!
  if (wantDrift) {
    if (!car.drifting && Math.abs(steerIn) > 0.14) {
      car.drifting = true;
      car.driftDir = steerIn > 0 ? 1 : -1;
      car.driftCharge = 0;
      car.driftTier = 0;
    }
    if (car.drifting) {
      // Charge increases faster when leaning into the turn!
      const intoTurn = (steerIn * car.driftDir) > 0 ? 1.35 : 0.72;
      car.driftCharge += dt * intoTurn;
      const prevTier = car.driftTier;
      car.driftTier = car.driftCharge >= 2.0 ? 3 : (car.driftCharge >= 1.15 ? 2 : (car.driftCharge >= 0.50 ? 1 : 0));
      if (car.driftTier > prevTier) onEvent?.('drift_tier', { car, tier: car.driftTier });
    }
  } else if (car.drifting) {
    // Release Drift -> Mini-Turbo Boost Reward!
    if (car.driftTier >= 1) {
      const tierDur = car.driftTier === 3 ? 2.1 : (car.driftTier === 2 ? 1.35 : 0.75);
      const tierPow = car.driftTier === 3 ? st.boostPower * 1.15 : (car.driftTier === 2 ? st.boostPower * 0.85 : st.boostPower * 0.55);
      car.boostTimer = Math.max(car.boostTimer, tierDur);
      car.boostStrength = Math.max(car.boostStrength, tierPow);
      onEvent?.('drift_boost', { car, tier: car.driftTier });
    }
    car.drifting = false;
    car.driftDir = 0;
    car.driftCharge = 0;
    car.driftTier = 0;
  }

  // Speed-Dependent Steering + Air Control!
  const absSpd = Math.abs(car.speed);
  const speedSteerScale = Math.min(1.0, absSpd / 7.0) * (1.0 - 0.34 * Math.min(1, absSpd / 45.0));
  const airControlMult = car.grounded ? 1.0 : 0.42;
  const reverseSign = car.speed >= -0.1 ? 1 : -1;

  let effectiveSteer = steerIn;
  if (car.drifting) {
    // Arcade Kart Drift steering: committed turn arc + fine counter-steer control!
    effectiveSteer = car.driftDir * 0.78 + steerIn * 0.62;
  }
  car.steerAngle += (effectiveSteer - car.steerAngle) * Math.min(1, dt * 12.0);
  // In +Z forward right-handed coords: steering RIGHT (+1) turns yaw clockwise (-Y)
  car.yaw -= car.steerAngle * st.steerRate * speedSteerScale * airControlMult * reverseSign * dt;
  if (car.spinoutTimer > 0) car.yaw += dt * 7.5;

  // Forward velocity vector + lateral grip blending (drifting slips cleanly!)
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const targetVx = fx * car.speed;
  const targetVz = fz * car.speed;
  const gripFactor = car.grounded
    ? (car.drifting ? (4.6 * st.driftGrip) : (10.5 * sp.grip))
    : 1.6;
  const blend = Math.min(1.0, dt * gripFactor);
  car.vx += (targetVx - car.vx) * blend;
  car.vz += (targetVz - car.vz) * blend;

  // Integrate XZ
  car.x += car.vx * dt;
  car.z += car.vz * dt;
  car.wheelSpin += car.speed * dt * 2.2;

  // Vertical Physics: Ramp Takeoff, Gravity, Air Control & Suspension Landing!
  const nextSurf = track.sampleTrackSurface(car.x, car.z);
  const groundY = nextSurf.height;

  if (car.grounded) {
    // Launch into the air when flying off the jump ramp crest at speed!
    if (surf.isRamp && !nextSurf.isRamp && car.speed > 18.0) {
      car.vy = Math.min(11.5, 4.8 + car.speed * 0.16);
      car.grounded = false;
      onEvent?.('ramp_jump', { car });
    } else {
      const dyGround = groundY - car.y;
      car.suspVel += (dyGround * 32.0 - car.suspVel * 8.5) * dt;
      car.y = groundY;
      car.vy = 0;
    }
  } else {
    car.vy -= 21.5 * dt; // Arcade gravity
    car.y += car.vy * dt;
    if (car.y <= groundY) {
      const impact = Math.abs(car.vy);
      car.y = groundY;
      car.vy = 0;
      car.grounded = true;
      car.suspOffset = -Math.min(0.22, impact * 0.018);
      if (impact > 4.5) onEvent?.('land', { car, impact });
    }
  }

  // Spring-damper suspension visual offset, pitch & roll
  car.suspVel += (-car.suspOffset * 48.0 - car.suspVel * 9.0) * dt;
  car.suspOffset += car.suspVel * dt;
  const targetPitch = car.grounded
    ? (-nextSurf.slopePitch + (car.boostTimer > 0 ? -0.06 : 0) + (brake > 0.2 && car.speed > 5 ? 0.05 : 0))
    : Math.max(-0.32, Math.min(0.32, -car.vy * 0.03));
  const targetRoll = (car.drifting ? car.driftDir * 0.14 : 0) + car.steerAngle * Math.min(1, absSpd / 32) * 0.085;
  car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 10.0);
  car.roll += (targetRoll - car.roll) * Math.min(1, dt * 10.0);

  // Track Guard-Rail Boundary Enforcement & Safe Recovery (never falls out of world!)
  if (!nextSurf.onShortcut && Math.abs(nextSurf.lateral) > nextSurf.maxAllowedLateral) {
    const sign = nextSurf.lateral > 0 ? 1 : -1;
    const clampedLat = sign * nextSurf.maxAllowedLateral;
    car.x = nextSurf.centerX + nextSurf.rx * clampedLat;
    car.z = nextSurf.centerZ + nextSurf.rz * clampedLat;
    // Deflect velocity smoothly along the wall tangent so small mistakes don't destroy the race!
    const vAlong = car.vx * nextSurf.tx + car.vz * nextSurf.tz;
    car.vx = nextSurf.tx * vAlong * 0.84 - nextSurf.rx * sign * 2.5;
    car.vz = nextSurf.tz * vAlong * 0.84 - nextSurf.rz * sign * 2.5;
    car.speed *= 0.84;
    car.integrity = Math.max(15, car.integrity - 3);
    onEvent?.('wall_hit', { car });
  } else if (nextSurf.onMainRoad && car.grounded) {
    car.lastSafePos = [nextSurf.centerX, nextSurf.height, nextSurf.centerZ, nextSurf.yaw];
  }

  // Checkpoint & Lap Progression (Anti-cheat ordered checkpoints!)
  const cp = track.checkpoints[car.nextCheckpoint];
  if (cp) {
    const dCp = Math.hypot(car.x - cp.x, car.z - cp.z);
    if (dCp <= cp.radius) {
      car.checkpointsPassed++;
      if (car.nextCheckpoint === 0 && car.checkpointsPassed >= track.checkpoints.length) {
        car.lap++;
        onEvent?.('lap_complete', { car, lap: car.lap });
      }
      car.nextCheckpoint = (car.nextCheckpoint + 1) % track.checkpoints.length;
    }
  }

  // Continuous Progress metric for exact 1st/2nd/3rd/4th live ranking!
  const lapIndex = Math.floor(car.checkpointsPassed / track.checkpoints.length);
  car.progressS = nextSurf.s;
  // Combine discrete checkpoints passed + fine sub-segment distance toward next checkpoint
  const prevCp = track.checkpoints[(car.nextCheckpoint - 1 + track.checkpoints.length) % track.checkpoints.length];
  const distToNext = cp ? Math.hypot(car.x - cp.x, car.z - cp.z) : 0;
  const cpSpan = cp && prevCp ? Math.max(10, Math.hypot(cp.x - prevCp.x, cp.z - prevCp.z)) : 60;
  const fineFrac = Math.max(0, Math.min(0.99, 1.0 - distToNext / (cpSpan * 1.4)));
  car.totalProgress = car.checkpointsPassed + fineFrac + lapIndex * 0.001;
}

/**
 * Competitive Spline Look-Ahead AI Driver (drifts hairpins, avoids mines, uses power-ups smartly!).
 */
export function computeAiInput(car, track, raceState, dt) {
  const surf = track.sampleTrackSurface(car.x, car.z);
  car.aiSwitchLaneTimer -= dt;
  if (car.aiSwitchLaneTimer <= 0) {
    car.aiSwitchLaneTimer = 2.5 + (car.gridIndex * 0.7);
    car.aiLaneOffset = Math.sin(raceState.raceTime * 0.6 + car.gridIndex * 2.1) * 4.2;
  }

  // Aim at a look-ahead point 18m down the spline (or along shortcut if this AI favors it!)
  const lookAheadS = surf.s + 18.0 + Math.min(10.0, car.speed * 0.25);
  let targetPt = track.samplePointAtS(lookAheadS);
  let tx = targetPt.x + targetPt.rx * car.aiLaneOffset;
  let tz = targetPt.z + targetPt.rz * car.aiLaneOffset;

  // Namibe Rally AI occasionally dives into the Risk/Reward Shortcut!
  if (car.aiUseShortcut && surf.u > 0.74 && surf.u < 0.90) {
    const scIdx = Math.min(track.shortcutSamples.length - 1, Math.floor(((surf.u - 0.74) / 0.16) * track.shortcutSamples.length) + 2);
    const sc = track.shortcutSamples[Math.max(0, scIdx)];
    if (sc) { tx = sc.x; tz = sc.z; }
  }

  // Steer away from nearby mines on the track!
  for (const h of raceState.hazards) {
    if (h.ownerId === car.id) continue;
    const dm = Math.hypot(h.x - car.x, h.z - car.z);
    if (dm < 14.0) {
      tx += surf.rx * (surf.lateral > 0 ? -4.5 : 4.5);
      tz += surf.rz * (surf.lateral > 0 ? -4.5 : 4.5);
    }
  }

  const desiredYaw = Math.atan2(tx - car.x, tz - car.z);
  let diff = desiredYaw - car.yaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  // Positive steer turns clockwise (-yaw), negative turns counter-clockwise (+yaw)
  const steer = Math.max(-1, Math.min(1, -diff * 2.1));
  const sharpTurn = Math.abs(diff) > 0.44;
  const drift = sharpTurn && car.speed > 20.0;
  const throttle = Math.abs(diff) > 1.15 ? 0.45 : (0.86 * car.aiSkill + 0.14);
  const brake = Math.abs(diff) > 1.45 && car.speed > 18 ? 0.65 : 0;

  // Smart AI Power-Up activation
  if (car.heldPowerUp) {
    car.aiPowerTimer -= dt;
    if (car.aiPowerTimer <= 0) {
      activatePowerUp(car, raceState);
      car.aiPowerTimer = 1.6 + (car.gridIndex * 0.45);
    }
  }

  return { throttle, brake, steer, drift };
}

/**
 * Create a full Race Session (Phase A) with 4 racers, deterministic boxes/coins, projectiles & hazards.
 */
export function createRaceSession(track, opts = {}) {
  const totalLaps = Math.max(1, Math.min(5, Number(opts.laps) || 3));
  const playerVehicleId = opts.playerVehicleId || 'apex_gt';

  // Arrange catalog so player gets chosen vehicle and AI opponents get the other 3 distinct CC0 cars!
  const chosen = VEHICLE_CATALOG.find((v) => v.id === playerVehicleId) || VEHICLE_CATALOG[0];
  const others = VEHICLE_CATALOG.filter((v) => v.id !== chosen.id);
  const roster = [chosen, ...others];

  const racers = roster.map((veh, idx) => createRacer(veh, idx, track, idx === 0));
  // Ensure player starts with Ana's name cleanly
  racers[0].driverName = 'Ana';

  return {
    track,
    totalLaps,
    phase: opts.skipCountdown ? 'racing' : 'countdown', // 'countdown' -> 'racing' -> 'finished'
    countdownTimer: opts.skipCountdown ? 0 : 3.2,
    lastCountdownBeep: 4,
    raceTime: 0,
    racers,
    projectiles: [],
    hazards: [],
    nextHazardId: 1,
    finishOrder: [],
    itemSeed: 1337,
  };
}

/**
 * Step the entire Race Simulation (Countdown, 4 Vehicles, Car-vs-Car Collisions, Power-Up Boxes,
 * Coins, Homing Rockets, Mines, Position Swap counterplay, Ranking & Finish detection).
 */
export function stepRaceSession(state, playerInput, dt, onEvent = null) {
  const track = state.track;

  // Countdown phase: 3... 2... 1... GO!
  if (state.phase === 'countdown') {
    state.countdownTimer -= dt;
    const sec = Math.ceil(state.countdownTimer);
    if (sec < state.lastCountdownBeep && sec >= 1) {
      state.lastCountdownBeep = sec;
      onEvent?.('countdown', { count: sec });
    }
    if (state.countdownTimer <= 0) {
      state.phase = 'racing';
      onEvent?.('race_start', {});
    }
    return state;
  }

  if (state.phase !== 'racing') return state;
  state.raceTime += dt;

  // Respawn item boxes & coins
  for (const b of track.itemBoxes) {
    b.spin += dt * 2.2;
    if (!b.active) {
      b.respawnTimer -= dt;
      if (b.respawnTimer <= 0) b.active = true;
    }
  }
  for (const c of track.coins) {
    if (!c.active) {
      c.respawnTimer -= dt;
      if (c.respawnTimer <= 0) c.active = true;
    }
  }

  // Step all 4 vehicles
  for (const car of state.racers) {
    const inp = (car.isPlayer && !car.finished)
      ? playerInput
      : computeAiInput(car, track, state, dt);

    stepVehiclePhysics(car, inp, track, dt, (ev, data) => {
      if (ev === 'lap_complete' && car.lap > state.totalLaps && !car.finished) {
        car.finished = true;
        car.lap = state.totalLaps;
        car.finishTime = state.raceTime;
        state.finishOrder.push(car);
        onEvent?.('racer_finished', { car, place: state.finishOrder.length });
      } else {
        onEvent?.(ev, data);
      }
    });

    // Player Power-Up trigger
    if (car.isPlayer && !car.finished && playerInput.usePower) {
      activatePowerUp(car, state, onEvent);
    }

    // Position Swap delayed execution (allows 1.2s counterplay with Shield or Ghost!)
    if (car.swapWarningTimer > 0) {
      car.swapWarningTimer -= dt;
      if (car.swapWarningTimer <= 0) {
        const src = state.racers.find((r) => r.id === car.swapSourceId);
        car.swapSourceId = null;
        if (car.shieldTimer > 0 || car.ghostTimer > 0) {
          if (car.shieldTimer > 0) car.shieldTimer = 0;
          onEvent?.('shield_block', { blocker: car, power: 'swap' });
        } else if (src && !src.finished && !car.finished) {
          // Swap spatial positions + progress cleanly!
          const tmp = { x: car.x, y: car.y, z: car.z, yaw: car.yaw, cp: car.nextCheckpoint, cpp: car.checkpointsPassed, lap: car.lap };
          car.x = src.x; car.y = src.y; car.z = src.z; car.yaw = src.yaw;
          car.nextCheckpoint = src.nextCheckpoint; car.checkpointsPassed = src.checkpointsPassed; car.lap = src.lap;
          src.x = tmp.x; src.y = tmp.y; src.z = tmp.z; src.yaw = tmp.yaw;
          src.nextCheckpoint = tmp.cp; src.checkpointsPassed = tmp.cpp; src.lap = tmp.lap;
          onEvent?.('position_swapped', { from: src, to: car });
        }
      }
    }

    // Item Box collection (Magnet expands pickup radius!)
    const pickupRad = car.magnetTimer > 0 ? 7.5 : 2.8;
    for (const b of track.itemBoxes) {
      if (!b.active) continue;
      const dist = Math.hypot(car.x - b.x, car.z - b.z);
      if (dist <= pickupRad) {
        b.active = false;
        b.respawnTimer = 4.5;
        if (!car.heldPowerUp) {
          state.itemSeed = (state.itemSeed * 1664525 + 1013904223) >>> 0;
          car.heldPowerUp = rollBalancedPowerUp(car.rank, state.racers.length, state.itemSeed + car.gridIndex);
          onEvent?.('item_pickup', { car, power: POWERUP_DEFS[car.heldPowerUp] });
        }
      }
    }

    // Coin collection (Magnet pulls coins in!)
    const coinRad = car.magnetTimer > 0 ? 9.0 : 2.6;
    for (const c of track.coins) {
      if (!c.active) continue;
      if (Math.hypot(car.x - c.x, car.z - c.z) <= coinRad) {
        c.active = false;
        c.respawnTimer = 10.0;
        car.coins = Math.min(10, car.coins + 1);
        onEvent?.('coin_pickup', { car });
      }
    }
  }

  // Car-vs-Car Elastic Collisions (skipped if either car is Ghost!)
  for (let i = 0; i < state.racers.length; i++) {
    for (let j = i + 1; j < state.racers.length; j++) {
      const a = state.racers[i], b = state.racers[j];
      if (a.ghostTimer > 0 || b.ghostTimer > 0) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      const minDist = 2.65;
      if (dist > 0.001 && dist < minDist) {
        const nx = dx / dist, nz = dz / dist;
        const overlap = (minDist - dist) * 0.52;
        a.x -= nx * overlap; a.z -= nz * overlap;
        b.x += nx * overlap; b.z += nz * overlap;
        const push = 4.2;
        a.vx -= nx * push; a.vz -= nz * push;
        b.vx += nx * push; b.vz += nz * push;
        onEvent?.('car_collision', { a, b });
      }
    }
  }

  // Step Homing Rockets
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const pr = state.projectiles[i];
    pr.ttl -= dt;
    if (pr.ttl <= 0) { state.projectiles.splice(i, 1); continue; }
    const target = state.racers.find((r) => r.id === pr.targetId);
    if (target) {
      const desiredYaw = Math.atan2(target.x - pr.x, target.z - pr.z);
      let d = desiredYaw - pr.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      pr.yaw += Math.max(-dt * 4.5, Math.min(dt * 4.5, d));
      pr.y += (target.y + 0.85 - pr.y) * Math.min(1, dt * 6);
    }
    pr.x += Math.sin(pr.yaw) * pr.speed * dt;
    pr.z += Math.cos(pr.yaw) * pr.speed * dt;

    // Hit check
    let hit = false;
    for (const r of state.racers) {
      if (r.id === pr.ownerId || r.ghostTimer > 0) continue;
      if (Math.hypot(r.x - pr.x, r.z - pr.z) <= 2.4) {
        hit = true;
        if (r.shieldTimer > 0) {
          r.shieldTimer = 0;
          onEvent?.('shield_block', { blocker: r, power: 'rocket' });
        } else {
          r.speed *= 0.42;
          r.spinoutTimer = 1.1;
          r.integrity = Math.max(10, r.integrity - 18);
          onEvent?.('rocket_hit', { victim: r, x: pr.x, y: pr.y, z: pr.z });
        }
        break;
      }
    }
    if (hit) state.projectiles.splice(i, 1);
  }

  // Step Mines
  for (let i = state.hazards.length - 1; i >= 0; i--) {
    const hz = state.hazards[i];
    hz.ttl -= dt;
    if (hz.ttl <= 0) { state.hazards.splice(i, 1); continue; }
    for (const r of state.racers) {
      if (r.id === hz.ownerId && hz.ttl > 17.0) continue;
      if (r.ghostTimer > 0) continue;
      if (Math.hypot(r.x - hz.x, r.z - hz.z) <= hz.radius + 1.1) {
        if (r.shieldTimer > 0) {
          r.shieldTimer = 0;
          onEvent?.('shield_block', { blocker: r, power: 'mine' });
        } else {
          r.speed *= 0.40;
          r.spinoutTimer = 1.15;
          r.integrity = Math.max(10, r.integrity - 16);
          onEvent?.('mine_hit', { victim: r, x: hz.x, y: hz.y, z: hz.z });
        }
        state.hazards.splice(i, 1);
        break;
      }
    }
  }

  // Update Live Ranking (1..4): finished racers keep finishOrder, active racers sorted by totalProgress!
  const sorted = [...state.racers].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
  sorted.forEach((r, idx) => { r.rank = idx + 1; });

  // Finish the race as soon as the player finishes (or top 2 finish if AI-only test)!
  const playerCar = state.racers.find((r) => r.isPlayer);
  if ((playerCar && playerCar.finished) || state.finishOrder.length >= 2) {
    // Lock final Top-2 standings cleanly for the mandatory Championship Arena Duel!
    state.finalRanking = sorted.slice();
    state.topTwo = [sorted[0], sorted[1]];
    state.phase = 'finished';
    onEvent?.('race_finished', { ranking: state.finalRanking, topTwo: state.topTwo });
  }

  return state;
}
