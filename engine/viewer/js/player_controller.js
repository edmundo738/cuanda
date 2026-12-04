/**
 * engine/viewer/js/player_controller.js
 * Main Playable Character Controller for Ana (assets/studio_models/ana_rigged.glb)
 *
 * Features:
 *  - 3 Camera Modes: Third Person (default, orbital + zoom + wall collision), First Person, Free Camera (fly)
 *  - Full Action & Posture State Machine mapped 1:1 to real retargeted CC0 clips:
 *      Idle/Walk/Jog/Run/Sprint, Crouch, Sit, Lie, Jump/Fall/Land, Roll,
 *      Interact/PickUp/Carry/Drop/Throw/Push, Wave/Talk/Cheer/Dance,
 *      Punch (Jab/Cross combo), Kick, Block, Hit/Death/Recover
 *  - Real Right-Hand Bone Socket (rigWorldMats[12]) for carried props
 *  - Real Ground Probing + Two-Bone Leg IK + Pelvis Compensation on player Ana
 */

import {
  createCharacterAnimState,
  stepRetargetedAnimation,
  computeGroundedRigSkinMatrices,
} from './animation_runtime.js';
import {
  createParkourState,
  evaluateParkourAnimSample,
  computeParkourHandIKTargets,
} from './parkour_system.js';
import {
  detectForwardSurfaceContact,
  enforceUniversalBodyClearance,
  computeUniversalSurfaceHandIK,
} from './surface_contact_system.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createPlayerControllerState(spawn = [0, 0, 8.8], spawnYaw = 0) {
  return {
    // Physical body
    x: spawn[0],
    y: spawn[1],
    z: spawn[2],
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawnYaw,       // Body facing yaw (local -Z faces [sin(yaw), 0, -cos(yaw)])
    grounded: true,
    wasGrounded: true,
    stepSmooth: 0,
    posture: 'standing', // 'standing' | 'sitting' | 'lying' | 'crouching'
    crouching: false,
    blocking: false,
    pushing: false,
    sprinting: false,
    sprintHoldTime: 0,
    rollDirX: 0,
    rollDirZ: -1,
    activeFurnitureId: 0,
    savedStandPos: null,
    heldProp: null,      // Reference to dynamicProp currently held in right hand
    heldEntity: null,    // Reference to world entity (Nsambo prop, Radio, furniture, etc.) held by Ana
    parkour: createParkourState(), // Parkour & Wall-Climbing state machine

    // One-shot / timed action overlay
    actionClip: null,
    actionTimer: 0,
    actionDuration: 0,
    actionHitTriggered: false,
    punchToggle: 0,      // alternates jab / cross
    socialMode: null,    // 'wave' | 'talk' | 'cheer' | 'dance' | null
    socialTimer: 0,
    recoveryChain: [],   // e.g. ['hit', 'death', 'recover']

    // Camera system (Third Person default!)
    camMode: 'third_person', // 'third_person' | 'first_person' | 'free_cam'
    camYaw: spawnYaw,
    camPitch: -0.22,
    camDist: 3.6,
    camHeight: 1.48,
    freeCamPos: [spawn[0], spawn[1] + 2.4, spawn[2] + 3.8],
    freeCamSpeed: 10.0,
    freeCamFly: true,
    camWorldPos: [spawn[0], spawn[1] + 1.8, spawn[2] + 3.6],
    camLookAt: [spawn[0], spawn[1] + 1.2, spawn[2]],

    // Dev Menu animation override (optional)
    devAnimOverride: {
      enabled: false,
      clip: 'idle',
      paused: false,
      loop: true,
      speed: 1.0,
      phase: 0,
    },

    // Rig & Animation Runtime State
    animState: createCharacterAnimState(),
    rigSkinFlat: null,
    rigWorldMats: null,
    handWorldPos: [spawn[0], spawn[1] + 0.95, spawn[2]],
    activeClip: 'idle',
    horizSpeed: 0,
    lastEvent: 'Ana ativa em Terceira Pessoa · Atravesse a ponte a Este (+X) para o Research Facility!',
  };
}

/**
 * Triggers a timed one-shot player action bound to a real CC0 clip.
 */
export function triggerPlayerAction(p, clipKey, pack, opts = {}) {
  if (!pack || !pack.clips || !pack.clips[clipKey]) return false;
  const clip = pack.clips[clipKey];
  p.actionClip = clipKey;
  p.actionTimer = 0;
  p.actionDuration = opts.duration || clip.duration;
  p.actionHitTriggered = false;
  p.socialMode = null;
  if (opts.eventText) p.lastEvent = opts.eventText;
  return true;
}

/**
 * Cycles or sets the camera mode cleanly.
 */
export function setCameraMode(p, mode) {
  const valid = ['third_person', 'first_person', 'free_cam'];
  const next = mode && valid.includes(mode)
    ? mode
    : valid[(valid.indexOf(p.camMode) + 1) % valid.length];
  if (next === 'free_cam' && p.camMode !== 'free_cam') {
    p.freeCamPos = [p.camWorldPos[0], Math.max(1.2, p.camWorldPos[1]), p.camWorldPos[2]];
  }
  p.camMode = next;
  const labels = {
    third_person: 'Câmara: Third Person (Orbital + Zoom + Anti-Colisão)',
    first_person: 'Câmara: First Person (Olhos de Ana, 0 obstrução)',
    free_cam:     'Câmara: Free Camera (Voo Livre 6-DOF · WASD + Space/C)',
  };
  p.lastEvent = labels[next];
  return next;
}

/**
 * Steps Free Camera 6-DOF flight movement.
 */
export function stepFreeCamera(p, dt, fIn, rIn, upIn, fast) {
  const spd = p.freeCamSpeed * (fast ? 2.4 : 1.0);
  const sinY = Math.sin(p.camYaw), cosY = Math.cos(p.camYaw);
  const cosP = Math.cos(p.camPitch), sinP = Math.sin(p.camPitch);
  const fwdX = sinY * cosP, fwdY = p.freeCamFly ? sinP : 0, fwdZ = -cosY * cosP;
  const rgtX = cosY, rgtZ = sinY;
  let mx = fwdX * fIn + rgtX * rIn;
  let my = fwdY * fIn + (p.freeCamFly ? upIn : 0);
  let mz = fwdZ * fIn + rgtZ * rIn;
  const l = Math.hypot(mx, my, mz);
  if (l > 1e-4) {
    mx /= l; my /= l; mz /= l;
    p.freeCamPos[0] += mx * spd * dt;
    p.freeCamPos[1] = Math.max(0.4, p.freeCamPos[1] + my * spd * dt);
    p.freeCamPos[2] += mz * spd * dt;
  }
  p.camWorldPos = [p.freeCamPos[0], p.freeCamPos[1], p.freeCamPos[2]];
  p.camLookAt = [
    p.freeCamPos[0] + fwdX * 6.0,
    p.freeCamPos[1] + sinP * 6.0,
    p.freeCamPos[2] + fwdZ * 6.0,
  ];
}

/**
 * Ray-vs-AABB camera anti-clipping solver so Third Person camera never clips inside walls!
 */
function resolveCameraCollision(origin, desired, sceneData) {
  if (!sceneData || !sceneData.entities) return desired;
  const dx = desired[0] - origin[0];
  const dy = desired[1] - origin[1];
  const dz = desired[2] - origin[2];
  let bestT = 1.0;

  for (const e of sceneData.entities) {
    if (!e.solid || e.disabled || e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk') continue;
    const minX = e.pos[0] - e.size[0] * 0.5 - 0.14;
    const maxX = e.pos[0] + e.size[0] * 0.5 + 0.14;
    const minY = e.pos[1] - 0.08;
    const maxY = e.pos[1] + e.size[1] + 0.14;
    const minZ = e.pos[2] - e.size[2] * 0.5 - 0.14;
    const maxZ = e.pos[2] + e.size[2] * 0.5 + 0.14;

    let tmin = 0.0, tmax = bestT;
    const axes = [
      [origin[0], dx, minX, maxX],
      [origin[1], dy, minY, maxY],
      [origin[2], dz, minZ, maxZ],
    ];
    let hit = true;
    for (const [o, d, mn, mx] of axes) {
      if (Math.abs(d) < 1e-6) {
        if (o < mn || o > mx) { hit = false; break; }
      } else {
        let t1 = (mn - o) / d;
        let t2 = (mx - o) / d;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) { hit = false; break; }
      }
    }
    if (hit && tmin > 0.08 && tmin < bestT) {
      bestT = Math.max(0.22, tmin - 0.04);
    }
  }
  return [
    origin[0] + dx * bestT,
    Math.max(0.25, origin[1] + dy * bestT),
    origin[2] + dz * bestT,
  ];
}

/**
 * Computes view eye & lookAt for the active camera mode (Third Person / First Person / Free Cam).
 */
export function updatePlayerCamera(p, sceneData, dt) {
  if (p.camMode === 'free_cam') {
    return { eye: p.camWorldPos, target: p.camLookAt };
  }

  const eyeHeight = p.posture === 'sitting' ? 1.10
    : (p.posture === 'lying' ? 0.62 : (p.crouching ? 1.05 : 1.44));
  const pivot = [p.x, p.y + p.stepSmooth + eyeHeight, p.z];

  const sinY = Math.sin(p.camYaw), cosY = Math.cos(p.camYaw);
  const cosP = Math.cos(p.camPitch), sinP = Math.sin(p.camPitch);

  if (p.camMode === 'first_person') {
    // Align Ana's facing yaw with camera yaw in First Person
    p.yaw = p.camYaw;
    const fwd = [sinY * cosP, sinP, -cosY * cosP];
    const eye = [pivot[0] + fwd[0] * 0.14, pivot[1], pivot[2] + fwd[2] * 0.14];
    const target = [eye[0] + fwd[0] * 4.0, eye[1] + fwd[1] * 4.0, eye[2] + fwd[2] * 4.0];
    p.camWorldPos = eye;
    p.camLookAt = target;
    return { eye, target };
  }

  // Third Person: smooth over-the-shoulder orbital camera with wall anti-clip!
  const shoulderOff = 0.24;
  const focus = [
    pivot[0] + cosY * shoulderOff,
    pivot[1] + (p.camHeight - 1.44),
    pivot[2] + sinY * shoulderOff,
  ];
  const dist = clamp(p.camDist, 1.6, 8.5);
  const desired = [
    focus[0] - sinY * cosP * dist,
    focus[1] - sinP * dist + 0.28,
    focus[2] + cosY * cosP * dist,
  ];
  const safeEye = resolveCameraCollision(focus, desired, sceneData);
  const smooth = 1 - Math.exp(-18.0 * clamp(dt || 0.016, 0.001, 0.05));
  p.camWorldPos = [
    p.camWorldPos[0] + (safeEye[0] - p.camWorldPos[0]) * smooth,
    p.camWorldPos[1] + (safeEye[1] - p.camWorldPos[1]) * smooth,
    p.camWorldPos[2] + (safeEye[2] - p.camWorldPos[2]) * smooth,
  ];
  p.camLookAt = [
    focus[0] + sinY * cosP * 2.5,
    focus[1] + sinP * 2.5,
    focus[2] - cosY * cosP * 2.5,
  ];
  return { eye: p.camWorldPos, target: p.camLookAt };
}

/**
 * Evaluates Ana's 19-bone skinning matrices with real CC0 clips + Ground Probing + Two-Bone Leg IK,
 * and updates her world-space Right Hand socket (`p.handWorldPos`).
 */
export function updatePlayerAnaAnimation(p, anaAnimPack, rigModel, sceneData, dt, onActionHit = null) {
  if (!anaAnimPack || !rigModel) return;

  // Handle chained recovery sequence (e.g. hit -> death -> recover)
  if (p.actionClip) {
    p.actionTimer += dt;
    const phase = clamp(p.actionTimer / Math.max(0.15, p.actionDuration), 0, 1);
    // Fire combat melee hit window right at peak punch/kick extension (~38% of clip)
    if (!p.actionHitTriggered && phase >= 0.36 &&
        (p.actionClip === 'punch_jab' || p.actionClip === 'punch_cross' || p.actionClip === 'kick')) {
      p.actionHitTriggered = true;
      if (onActionHit) onActionHit(p.actionClip);
    }
    if (p.actionTimer >= p.actionDuration) {
      p.actionClip = null;
      p.actionTimer = 0;
      if (p.recoveryChain.length > 0) {
        const nextClip = p.recoveryChain.shift();
        triggerPlayerAction(p, nextClip, anaAnimPack);
      }
    }
  }

  // Trigger landing clip cleanly when touching down from a jump!
  if (p.grounded && !p.wasGrounded && !p.actionClip && p.posture === 'standing') {
    triggerPlayerAction(p, 'jump_land', anaAnimPack, { duration: 0.34 });
  }
  p.wasGrounded = p.grounded;
  if (!p.grounded) {
    p.animState.airTime = (p.animState.airTime || 0) + dt;
  } else {
    p.animState.airTime = 0;
  }

  // Social emote decay
  if (p.socialTimer > 0) {
    p.socialTimer -= dt;
    if (p.socialTimer <= 0) p.socialMode = null;
  }

  // Optional Dev Menu manual clip override
  let overrideClip = null, overridePhase = null;
  if (p.devAnimOverride.enabled && anaAnimPack.clips[p.devAnimOverride.clip]) {
    const clip = anaAnimPack.clips[p.devAnimOverride.clip];
    overrideClip = p.devAnimOverride.clip;
    if (!p.devAnimOverride.paused) {
      p.devAnimOverride.phase += (dt * p.devAnimOverride.speed) / Math.max(0.15, clip.duration);
      if (p.devAnimOverride.loop) p.devAnimOverride.phase = ((p.devAnimOverride.phase % 1) + 1) % 1;
      else p.devAnimOverride.phase = Math.min(1, p.devAnimOverride.phase);
    }
    overridePhase = p.devAnimOverride.phase;
  }

  const sitting = p.posture === 'sitting';
  const lying = p.posture === 'lying';
  const actionPhase = p.actionClip ? clamp(p.actionTimer / Math.max(0.15, p.actionDuration), 0, 1) : 0;

  const parkourActive = Boolean(p.parkour && p.parkour.state && p.parkour.state !== 'none');
  const parkourSample = parkourActive ? evaluateParkourAnimSample(p.parkour, anaAnimPack) : null;

  const sample = parkourSample || stepRetargetedAnimation(p.animState, anaAnimPack, {
    speed: p.horizSpeed,
    sitting,
    lying,
    kneeling: Boolean(p.kneeling),
    crouching: p.crouching && p.posture === 'standing',
    blocking: p.blocking && !p.heldProp && !p.heldEntity && p.posture === 'standing',
    pushing: p.pushing && p.posture === 'standing',
    pushDir: p.pushDir || 0,
    sprinting: p.sprinting,
    airborne: !p.grounded && !sitting && !lying && !p.kneeling,
    vy: p.vy,
    carrying: Boolean(p.heldProp || p.heldEntity),
    greeting: p.socialMode === 'wave',
    talking: p.socialMode === 'talk',
    cheering: p.socialMode === 'cheer',
    dancing: p.socialMode === 'dance',
    actionClip: p.actionClip,
    actionPhase,
    overrideClip,
    overridePhase,
    lookYaw: p.camMode === 'third_person' ? clamp(wrapAngle(p.camYaw - p.yaw), -0.6, 0.6) * 0.45 : 0,
    lookPitch: clamp(p.camPitch, -0.35, 0.35) * 0.5,
  }, dt);

  // Universal Non-Penetration Body-Clearance Guard: prevents head/torso/arms from EVER entering
  // any solid crate, block, or wall — especially when leaning forward during `clips.push`!
  if (!parkourActive && !sitting && !lying && !p.kneeling && p.grounded && sceneData) {
    const activeSurf = p.pushSurface || (p.pushing ? detectForwardSurfaceContact(p, sceneData, { maxDist: 0.96 }) : null);
    if (activeSurf) {
      enforceUniversalBodyClearance(p, activeSurf, { pushing: Boolean(p.pushing) });
    }
  }

  const ikEnabled = !parkourActive && !sitting && !lying && !p.kneeling && p.grounded &&
    !['roll', 'kick', 'death', 'recover'].includes(p.actionClip) &&
    !(overrideClip && ['sit_enter', 'sit_idle', 'sit_exit', 'lie_down', 'lie_idle', 'lie_exit', 'roll', 'kick', 'death', 'recover', 'jump_start', 'jump_loop'].includes(overrideClip));

  // Universal Hand-IK: Parkour Ledge/Climb first, else Universal Surface-Face Contact (Crates, Props & Walls!)
  let rawHandIK = null;
  if (!sitting && !lying && !p.kneeling && !overrideClip) {
    rawHandIK = computeParkourHandIKTargets(p, p.parkour, sceneData);
    if (!rawHandIK && !p.heldProp && !p.heldEntity && !p.actionClip) {
      rawHandIK = computeUniversalSurfaceHandIK(p, sceneData);
    }
  }
  if (!p._handIkSmooth) {
    p._handIkSmooth = { lW: 0, rW: 0, lPos: null, rPos: null, lNrm: [0, 1, 0], rNrm: [0, 1, 0], mode: '' };
  }
  const sm = p._handIkSmooth;
  const blendPos = 1 - Math.exp(-26.0 * dt);
  const blendWIn = 1 - Math.exp(-20.0 * dt);
  const blendWOut = 1 - Math.exp(-16.0 * dt);
  if (rawHandIK) {
    sm.mode = rawHandIK.mode || 'parkour';
    const updSide = (src, posKey, wKey, nrmKey) => {
      if (src && src.pos && src.weight > 0.01) {
        if (!sm[posKey] || sm[wKey] < 0.05) sm[posKey] = [...src.pos];
        else {
          sm[posKey][0] += (src.pos[0] - sm[posKey][0]) * blendPos;
          sm[posKey][1] += (src.pos[1] - sm[posKey][1]) * blendPos;
          sm[posKey][2] += (src.pos[2] - sm[posKey][2]) * blendPos;
        }
        sm[wKey] += (src.weight - sm[wKey]) * blendWIn;
        if (src.normal) sm[nrmKey] = src.normal;
      } else {
        sm[wKey] += (0 - sm[wKey]) * blendWOut;
      }
    };
    updSide(rawHandIK.left,  'lPos', 'lW', 'lNrm');
    updSide(rawHandIK.right, 'rPos', 'rW', 'rNrm');
  } else {
    sm.lW *= Math.exp(-16.0 * dt);
    sm.rW *= Math.exp(-16.0 * dt);
    if (sm.lW < 0.01) sm.lW = 0;
    if (sm.rW < 0.01) sm.rW = 0;
  }
  const activeHandIK = (sm.lW > 0.01 || sm.rW > 0.01) ? {
    mode: sm.mode,
    left:  sm.lPos && sm.lW > 0.01 ? { pos: sm.lPos, weight: sm.lW, normal: sm.lNrm } : null,
    right: sm.rPos && sm.rW > 0.01 ? { pos: sm.rPos, weight: sm.rW, normal: sm.rNrm } : null,
  } : null;

  const res = computeGroundedRigSkinMatrices(rigModel.joints, rigModel.parents, sample, p.animState, {
    x: p.x, y: p.y + p.stepSmooth, z: p.z, yaw: p.yaw,
    speed: p.horizSpeed,
    allowFootLock: !parkourActive && !p.actionClip && !overrideClip && !p.crouching && !p.pushing && !p.blocking && p.horizSpeed >= 0.25 && p.horizSpeed <= 3.20,
    dt, sceneData, sitting, lying, airborne: parkourActive || !p.grounded,
    enableIK: ikEnabled,
    handIK: activeHandIK,
  });

  p.rigSkinFlat = res.skinFlat;
  p.rigWorldMats = res.world;
  p.lastHandIkDiag = res.diag;
  p.activeClip = parkourActive ? `parkour_${p.parkour.state}` : (p.animState.activeClipName || 'idle');

  // Compute exact world-space position of Ana's Right Hand bone (bone 12 = rHand)!
  if (res.world && res.world[12]) {
    const hm = res.world[12];
    const cosY = Math.cos(p.yaw), sinY = Math.sin(p.yaw);
    p.handWorldPos = [
      p.x + hm[12] * cosY - hm[14] * sinY,
      p.y + p.stepSmooth + hm[13],
      p.z + hm[12] * sinY + hm[14] * cosY,
    ];
  }
}
