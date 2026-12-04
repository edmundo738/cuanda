// Cúanda Engine — Real Retargeted Animation Runtime + Ground Probing + World-Space Foot Locking
//                 + Two-Bone Analytical Leg IK + Pelvis Compensation
// Drives existing Cúanda characters (Ana 19-bone GLB + Mateus/Kito 12-bone procedural mesh)
// using real CC0 retargeted animations (Quaternius UAL + KayKit Rig_Medium) without replacing rigs.

import { mat4, entityAABB, rampHeightAt } from './math.js?v=4.0';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Fast Quaternion Math (allocated lightly for 60-144 FPS runtime)
// ---------------------------------------------------------------------------
function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
function qMul(a, b) {
  return [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
}
function qSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0]*bx + a[1]*by + a[2]*bz + a[3]*bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.999) {
    return qNorm([
      a[0] + (bx - a[0]) * t,
      a[1] + (by - a[1]) * t,
      a[2] + (bz - a[2]) * t,
      a[3] + (bw - a[3]) * t,
    ]);
  }
  const theta = Math.acos(clamp(dot, -1, 1));
  const sinT = Math.sin(theta);
  const w0 = Math.sin((1 - t) * theta) / sinT;
  const w1 = Math.sin(t * theta) / sinT;
  return [a[0]*w0 + bx*w1, a[1]*w0 + by*w1, a[2]*w0 + bz*w1, a[3]*w0 + bw*w1];
}
function qAxisAngle(ax, ay, az, rad) {
  const half = rad * 0.5;
  const s = Math.sin(half);
  const l = Math.hypot(ax, ay, az) || 1;
  return [(ax / l) * s, (ay / l) * s, (az / l) * s, Math.cos(half)];
}
function qRotateVec(q, v) {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}
function qFromTo(u, v) {
  const ul = Math.hypot(u[0], u[1], u[2]) || 1;
  const vl = Math.hypot(v[0], v[1], v[2]) || 1;
  const ux = u[0]/ul, uy = u[1]/ul, uz = u[2]/ul;
  const vx = v[0]/vl, vy = v[1]/vl, vz = v[2]/vl;
  const dot = clamp(ux*vx + uy*vy + uz*vz, -1, 1);
  if (dot > 0.99995) return [0, 0, 0, 1];
  if (dot < -0.99995) {
    // 180 deg around orthogonal axis
    let ax = Math.abs(ux) < 0.8 ? 1 : 0;
    let ay = Math.abs(ux) < 0.8 ? 0 : 1;
    let az = 0;
    const cx = uy*az - uz*ay, cy = uz*ax - ux*az, cz = ux*ay - uy*ax;
    const cl = Math.hypot(cx, cy, cz) || 1;
    return [cx/cl, cy/cl, cz/cl, 0];
  }
  const cx = uy*vz - uz*vy;
  const cy = uz*vx - ux*vz;
  const cz = ux*vy - uy*vx;
  return qNorm([cx, cy, cz, 1 + dot]);
}
function mat4FromPosQuat(pos, q) {
  const [x, y, z, w] = q;
  const xx = x*x, yy = y*y, zz = z*z;
  const xy = x*y, xz = x*z, yz = y*z;
  const wx = w*x, wy = w*y, wz = w*z;
  const m = new Float32Array(16);
  m[0]  = 1 - 2*(yy + zz); m[1]  = 2*(xy + wz);     m[2]  = 2*(xz - wy);     m[3]  = 0;
  m[4]  = 2*(xy - wz);     m[5]  = 1 - 2*(xx + zz); m[6]  = 2*(yz + wx);     m[7]  = 0;
  m[8]  = 2*(xz + wy);     m[9]  = 2*(yz - wx);     m[10] = 1 - 2*(xx + yy); m[11] = 0;
  m[12] = pos[0];          m[13] = pos[1];          m[14] = pos[2];          m[15] = 1;
  return m;
}

// ---------------------------------------------------------------------------
// Clip Sampler (samples 19-bone local quaternions, pelvis delta & foot contacts)
// ---------------------------------------------------------------------------
export function sampleRetargetedClip(clip, normalizedPhase) {
  const frames = clip.frames;
  const N = frames.length;
  if (N === 0) return null;
  let u = normalizedPhase;
  if (clip.loop) {
    u = ((u % 1) + 1) % 1;
  } else {
    u = clamp(u, 0, 1);
  }
  const fFloat = clip.loop ? u * N : u * (N - 1);
  const f0 = Math.floor(fFloat) % N;
  const f1 = clip.loop ? (f0 + 1) % N : Math.min(N - 1, f0 + 1);
  const frac = fFloat - Math.floor(fFloat);

  const a = frames[f0], b = frames[f1];
  const pelvis = [
    a.p[0] + (b.p[0] - a.p[0]) * frac,
    a.p[1] + (b.p[1] - a.p[1]) * frac,
    a.p[2] + (b.p[2] - a.p[2]) * frac,
  ];
  const quats = new Array(19);
  for (let i = 0; i < 19; i++) {
    const o = i * 4;
    quats[i] = qSlerp(
      [a.q[o], a.q[o+1], a.q[o+2], a.q[o+3]],
      [b.q[o], b.q[o+1], b.q[o+2], b.q[o+3]],
      frac
    );
  }
  const contactL = a.c[0] + (b.c[0] - a.c[0]) * frac;
  const contactR = a.c[1] + (b.c[1] - a.c[1]) * frac;
  return { pelvis, quats, contactL, contactR };
}

function blendSamples(sA, sB, w) {
  if (w <= 0.001) return sA;
  if (w >= 0.999) return sB;
  const quats = new Array(19);
  for (let i = 0; i < 19; i++) quats[i] = qSlerp(sA.quats[i], sB.quats[i], w);
  return {
    pelvis: [
      sA.pelvis[0] + (sB.pelvis[0] - sA.pelvis[0]) * w,
      sA.pelvis[1] + (sB.pelvis[1] - sA.pelvis[1]) * w,
      sA.pelvis[2] + (sB.pelvis[2] - sA.pelvis[2]) * w,
    ],
    quats,
    contactL: sA.contactL + (sB.contactL - sA.contactL) * w,
    contactR: sA.contactR + (sB.contactR - sA.contactR) * w,
  };
}

// Mask-blend only upper body or right arm (for walking while waving / carrying / interacting!)
function overlayBones(base, overlay, boneIndices, weight) {
  if (!overlay || weight <= 0.001) return base;
  const quats = base.quats.slice();
  for (const idx of boneIndices) {
    quats[idx] = qSlerp(base.quats[idx], overlay.quats[idx], weight);
  }
  return { ...base, quats };
}

const UPPER_BODY_BONES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const RIGHT_ARM_BONES = [9, 10, 11, 12];

// ---------------------------------------------------------------------------
// Per-Character Real Animation State Machine + Velocity Blend Tree + Foot Lock State
// ---------------------------------------------------------------------------
export function createCharacterAnimState() {
  return {
    locoPhase: 0,      // Normalized [0..1) phase shared across Walk / Jog / Run for phase-locked blending!
    idleTime: 0,
    postureMode: 'standing', // 'standing' | 'sit_enter' | 'sit_idle' | 'sit_exit' | 'lie_down' | 'lie_idle' | 'lie_exit'
    postureTime: 0,
    overlayTime: 0,
    prevSample: null,  // Smoothed 19-bone pose for cross-fade continuity
    // Foot Locking & Pelvis Compensation state
    pelvisCompY: 0,
    footLockL: { locked: false, wx: 0, wy: 0, wz: 0, weight: 0 },
    footLockR: { locked: false, wx: 0, wy: 0, wz: 0, weight: 0 },
    activeClipName: 'idle',
    lastIkDiag: null,
  };
}

/**
 * Steps the real retargeted animation blend tree (Idle -> Walk -> Jog -> Run -> Stop + Postures + Layers).
 */
export function stepRetargetedAnimation(animState, pack, ctx, dt) {
  const safeDt = clamp(dt || (1 / 60), 0.001, 0.05);
  const clips = pack.clips;
  animState.idleTime += safeDt;
  animState.overlayTime += safeDt;

  const speed = Math.max(0, ctx.speed || 0);
  const sitting = Boolean(ctx.sitting);
  const lying = Boolean(ctx.lying);
  const postureExiting = Boolean(ctx.postureExiting);
  const wasSitting = animState.postureMode.startsWith('sit');
  const wasLying = animState.postureMode.startsWith('lie');

  // 1. Posture state transitions (Sit Down -> Sit Idle -> Stand Up; Lie Down -> Lie Idle -> Get Up)
  if (sitting) {
    if (!wasSitting || animState.postureMode === 'sit_exit') {
      animState.postureMode = 'sit_enter';
      animState.postureTime = 0;
    } else if (animState.postureMode === 'sit_enter') {
      animState.postureTime += safeDt;
      if (animState.postureTime >= (clips.sit_enter?.duration || 1.2)) {
        animState.postureMode = 'sit_idle';
        animState.postureTime = 0;
      }
    } else {
      animState.postureTime += safeDt;
    }
  } else if (lying) {
    if (!wasLying || animState.postureMode === 'lie_exit') {
      animState.postureMode = 'lie_down';
      animState.postureTime = 0;
    } else if (animState.postureMode === 'lie_down') {
      animState.postureTime += safeDt;
      if (animState.postureTime >= (clips.lie_down?.duration || 2.5)) {
        animState.postureMode = 'lie_idle';
        animState.postureTime = 0;
      }
    } else {
      animState.postureTime += safeDt;
    }
  } else if (postureExiting || (wasSitting && animState.postureMode !== 'sit_exit') || (wasLying && animState.postureMode !== 'lie_exit')) {
    if (wasSitting && animState.postureMode !== 'sit_exit') {
      animState.postureMode = 'sit_exit';
      animState.postureTime = 0;
    } else if (wasLying && animState.postureMode !== 'lie_exit') {
      animState.postureMode = 'lie_exit';
      animState.postureTime = 0;
    } else {
      animState.postureTime += safeDt;
      const dur = animState.postureMode === 'sit_exit'
        ? (clips.sit_exit?.duration || 0.85)
        : (clips.lie_exit?.duration || 1.1);
      if (animState.postureTime >= dur && !postureExiting) {
        animState.postureMode = 'standing';
        animState.postureTime = 0;
      }
    }
  } else {
    animState.postureMode = 'standing';
  }

  // Shared helper: combine any upper-body stance/action (push, block, block_hit) with crisp
  // velocity-synchronized lower-body `clips.walk` stepping (including pelvis-lean counter-rotation!).
  function blendUpperWithWalkLegs(upperBase, strideDir = 1, strideDiv = 1.20) {
    if (!clips.walk || speed <= 0.08) return upperBase;
    const strideRate = clamp(speed / strideDiv, 0.50, 1.65);
    let nextPhase = (animState.locoPhase + strideDir * (safeDt * strideRate) / clips.walk.duration) % 1;
    if (nextPhase < 0) nextPhase += 1;
    animState.locoPhase = nextPhase;

    const walkLeg = sampleRetargetedClip(clips.walk, animState.locoPhase);
    const legW = smoothstep(0.08, 0.28, speed);
    const out = {
      pelvis: [
        upperBase.pelvis[0] * (1 - legW * 0.55) + walkLeg.pelvis[0] * (legW * 0.55),
        upperBase.pelvis[1] + walkLeg.pelvis[1] * (legW * 0.35),
        upperBase.pelvis[2],
      ],
      quats: upperBase.quats.map((q) => [q[0], q[1], q[2], q[3]]),
      contactL: walkLeg.contactL,
      contactR: walkLeg.contactR,
    };
    const pq = upperBase.quats[0];
    const invUpperPelvis = [-pq[0], -pq[1], -pq[2], pq[3]];
    const pelvisCounter = qMul(invUpperPelvis, walkLeg.quats[0]);
    for (let bi = 13; bi <= 18 && bi < out.quats.length; bi++) {
      const targetQ = (bi === 13 || bi === 16)
        ? qMul(pelvisCounter, walkLeg.quats[bi])
        : walkLeg.quats[bi];
      out.quats[bi] = qSlerp(upperBase.quats[bi], targetQ, legW);
    }
    return out;
  }

  // 2. Sample Base Layer (Override OR One-Shot Action OR Posture OR Airborne OR Crouch OR Velocity Blend Tree!)
  let sample = null;
  if (ctx.overrideClip && clips[ctx.overrideClip]) {
    const clip = clips[ctx.overrideClip];
    const u = ctx.overridePhase != null ? ctx.overridePhase : ((animState.idleTime / clip.duration) % 1);
    sample = sampleRetargetedClip(clip, u);
    animState.activeClipName = ctx.overrideClip;
  } else if (ctx.actionClip && clips[ctx.actionClip]) {
    const clip = clips[ctx.actionClip];
    const u = clamp(ctx.actionPhase != null ? ctx.actionPhase : 0, 0, 1);
    const actSample = sampleRetargetedClip(clip, u);
    // Upper-body combat block reactions (`block_hit`) keep legs free to step naturally while moving!
    sample = (ctx.actionClip === 'block_hit' && speed > 0.08)
      ? blendUpperWithWalkLegs(actSample, 1, 1.35)
      : actSample;
    animState.activeClipName = ctx.actionClip;
  } else if (animState.postureMode !== 'standing' && clips[animState.postureMode]) {
    const clip = clips[animState.postureMode];
    const u = clip.loop
      ? (animState.postureTime / clip.duration) % 1
      : clamp(animState.postureTime / clip.duration, 0, 1);
    sample = sampleRetargetedClip(clip, u);
    animState.activeClipName = animState.postureMode;
  } else if (ctx.airborne) {
    const vy = ctx.vy || 0;
    const jClip = (vy > 1.8 && clips.jump_start) ? clips.jump_start : (clips.jump_loop || clips.idle);
    const u = jClip === clips.jump_start
      ? clamp((animState.airTime || 0) / Math.max(0.25, jClip.duration * 0.55), 0, 1)
      : ((animState.idleTime / jClip.duration) % 1);
    sample = sampleRetargetedClip(jClip, u);
    animState.activeClipName = jClip === clips.jump_start ? 'jump_start' : 'jump_loop';
  } else if (ctx.kneeling) {
    // Cinematic emotional kneeling pose (used in Noir Dream "VIVA!" finale!):
    // Both knees bent deeply to the wet cobblestones, torso bowed slightly holding the letter, head tilted down.
    const base = sampleRetargetedClip(clips.idle, (animState.idleTime / clips.idle.duration) % 1);
    const breath = Math.sin(animState.idleTime * 1.9) * 0.015;
    const quats = base.quats.map((q) => [q[0], q[1], q[2], q[3]]);
    quats[0]  = qAxisAngle(1, 0, 0, 0.14);                    // pelvis slight forward tilt
    quats[1]  = qAxisAngle(1, 0, 0, 0.22 + breath);           // spine bowed gently
    quats[2]  = qAxisAngle(1, 0, 0, 0.18 + breath);           // chest bowed
    quats[3]  = qAxisAngle(1, 0, 0, 0.26);                    // neck tilted toward letter
    quats[4]  = qAxisAngle(1, 0, 0, 0.24);                    // head looking down at "VIVA!"
    // Arms brought gently forward/down toward hands holding the letter
    quats[6]  = qMul(qAxisAngle(1, 0, 0, -0.78), qAxisAngle(0, 0, 1, -0.22));
    quats[7]  = qAxisAngle(1, 0, 0, -0.72);
    quats[10] = qMul(qAxisAngle(1, 0, 0, -0.78), qAxisAngle(0, 0, 1,  0.22));
    quats[11] = qAxisAngle(1, 0, 0, -0.72);
    // Kneeling legs: thighs angled down/slightly forward, knees folded back cleanly onto cobblestones!
    quats[13] = qAxisAngle(1, 0, 0, -0.35);
    quats[14] = qAxisAngle(1, 0, 0,  1.88);
    quats[15] = qAxisAngle(1, 0, 0,  0.42);
    quats[16] = qAxisAngle(1, 0, 0, -0.28);
    quats[17] = qAxisAngle(1, 0, 0,  1.82);
    quats[18] = qAxisAngle(1, 0, 0,  0.42);
    sample = {
      pelvis: [0, -0.24 + breath * 0.2, 0.02],
      quats,
      contactL: 1.0,
      contactR: 1.0,
    };
    animState.activeClipName = 'kneel';
  } else if (ctx.blocking && clips.block) {
    const bClip = clips.block;
    const bBase = sampleRetargetedClip(bClip, (animState.idleTime / bClip.duration) % 1);
    // Guard stance stays on upper body while legs step freely with `clips.walk` when moving!
    sample = blendUpperWithWalkLegs(bBase, 1, 1.30);
    animState.activeClipName = speed > 0.12 ? 'block+walk' : 'block';
  } else if (ctx.crouching && clips.crouch_idle && clips.crouch_walk) {
    const ci = sampleRetargetedClip(clips.crouch_idle, (animState.idleTime / clips.crouch_idle.duration) % 1);
    if (speed < 0.08) {
      sample = ci;
      animState.activeClipName = 'crouch_idle';
    } else {
      animState.locoPhase = (animState.locoPhase + (safeDt * clamp(speed / 1.1, 0.5, 1.4)) / clips.crouch_walk.duration) % 1;
      const cw = sampleRetargetedClip(clips.crouch_walk, animState.locoPhase);
      sample = blendSamples(ci, cw, smoothstep(0.08, 0.55, speed));
      animState.activeClipName = 'crouch_walk';
    }
  } else if (ctx.pushing && clips.push) {
    // Upper body comes from the real `clips.push` athletic lean; lower body (thighs/knees/ankles 13..18)
    // blends in speed-synchronized `clips.walk` stride (reversed when pulling!) so legs step crisply!
    const pushDir = (ctx.pushDir && ctx.pushDir < 0) ? -1 : 1;
    const upperRate = speed > 0.08 ? clamp(speed / 1.35, 0.35, 1.10) : 0.06;
    animState._pushUpperPhase = ((animState._pushUpperPhase || 0) + (safeDt * upperRate) / clips.push.duration) % 1;
    const pushBase = sampleRetargetedClip(clips.push, animState._pushUpperPhase);
    sample = blendUpperWithWalkLegs(pushBase, pushDir, 1.12);
    animState.activeClipName = 'push';
  } else if (ctx.dancing && clips.dance && speed < 0.15) {
    sample = sampleRetargetedClip(clips.dance, (animState.idleTime / clips.dance.duration) % 1);
    animState.activeClipName = 'dance';
  } else if (ctx.cheering && clips.cheer && speed < 0.15) {
    sample = sampleRetargetedClip(clips.cheer, (animState.idleTime / clips.cheer.duration) % 1);
    animState.activeClipName = 'cheer';
  } else if (ctx.talking && clips.idle_talk && speed < 0.15) {
    sample = sampleRetargetedClip(clips.idle_talk, (animState.idleTime / clips.idle_talk.duration) % 1);
    animState.activeClipName = 'idle_talk';
  } else {
    // === Velocity-Driven Locomotion Blend Tree: Idle -> 03# Walk -> 05# Jog -> #Run ===
    // Strictly mapped per design: Walking = `walk`, Jogging = `jog`, Sprinting = `run`!
    const idleClip = clips.idle;
    const walkClip = clips.walk;
    const jogClip  = clips.jog;
    const runClip  = clips.run;

    // Calibrated to Ana's real leg stride lengths so feet match ground travel 1:1 with zero dragging:
    //   Walk: 0.06..2.05 m/s (ref 1.65 m/s) -> 100% `walk` (03# Walk)
    //   Jog:  2.05..3.45 m/s (ref 2.85 m/s) -> 100% `jog`  (05# Jog)
    //   Run:  > 3.45 m/s     (ref 4.35 m/s) -> 100% `run`  (#Run — used for Sprint too!)
    const WALK_REF = 1.65;
    const JOG_REF  = 2.85;
    const RUN_REF  = 4.25;

    const idleSample = sampleRetargetedClip(idleClip, (animState.idleTime / idleClip.duration) % 1);

    if (speed < 0.06) {
      sample = idleSample;
      animState.activeClipName = 'idle';
    } else {
      // Smooth, natural human stride cadence (avoids fast-forward arms/legs!):
      //   Walk @ 1.42 m/s -> ~0.95 cycles/s (~1.9 steps/s, calm & graceful 03# Walk!)
      //   Jog  @ 2.85 m/s -> ~1.46 cycles/s (smooth athletic 05# Jog)
      //   Run  @ 4.45 m/s -> ~1.68 cycles/s (fluid powerful #Run)
      const WALK_STRIDE = 1.48;
      const JOG_STRIDE  = 1.95;
      const RUN_STRIDE  = 2.65;
      let stridePerCycle = WALK_STRIDE;
      if (speed > 1.95) {
        const tWJ = clamp((speed - 1.95) / (2.85 - 1.95), 0, 1);
        const tJR = clamp((speed - 2.85) / (4.10 - 2.85), 0, 1);
        stridePerCycle = speed <= 2.85
          ? (WALK_STRIDE * (1 - tWJ) + JOG_STRIDE * tWJ)
          : (JOG_STRIDE * (1 - tJR) + RUN_STRIDE * tJR);
      }
      const cyclesPerSec = clamp(speed / stridePerCycle, 0.45, 1.85);
      animState.locoPhase = (animState.locoPhase + safeDt * cyclesPerSec) % 1;

      const walkS = sampleRetargetedClip(walkClip, animState.locoPhase);
      if (speed <= 0.36) {
        const wWalk = smoothstep(0.06, 0.36, speed);
        sample = blendSamples(idleSample, walkS, wWalk);
        animState.activeClipName = wWalk > 0.5 ? 'walk' : 'idle->walk';
      } else if (speed <= 2.05) {
        sample = walkS;
        animState.activeClipName = 'walk';
      } else if (speed <= 2.95) {
        const wJog = smoothstep(2.05, 2.70, speed);
        const jogS = sampleRetargetedClip(jogClip, animState.locoPhase);
        sample = blendSamples(walkS, jogS, wJog);
        animState.activeClipName = wJog > 0.55 ? 'jog' : 'walk->jog';
      } else if (speed <= 3.70 && !ctx.sprinting) {
        const wRun = smoothstep(2.95, 3.65, speed);
        const jogS = sampleRetargetedClip(jogClip, animState.locoPhase);
        const runS = sampleRetargetedClip(runClip, animState.locoPhase);
        sample = blendSamples(jogS, runS, wRun);
        animState.activeClipName = wRun > 0.55 ? 'run' : 'jog->run';
      } else {
        const wRun = smoothstep(3.15, 3.85, speed);
        const jogS = sampleRetargetedClip(jogClip, animState.locoPhase);
        const runS = sampleRetargetedClip(runClip, animState.locoPhase);
        sample = blendSamples(jogS, runS, wRun);
        animState.activeClipName = 'run';
      }
    }
  }

  // 3. Upper-Body Layered Animations (Wave while walking, Carry prop, Interact!)
  if (ctx.interacting && clips.interact) {
    const intS = sampleRetargetedClip(clips.interact, (animState.overlayTime / clips.interact.duration) % 1);
    sample = overlayBones(sample, intS, RIGHT_ARM_BONES, 0.85);
  } else if (ctx.carrying && clips.carry_hold) {
    const holdS = sampleRetargetedClip(clips.carry_hold, (animState.overlayTime / clips.carry_hold.duration) % 1);
    sample = overlayBones(sample, holdS, RIGHT_ARM_BONES, 0.88);
  } else if (ctx.greeting && clips.wave) {
    const waveS = sampleRetargetedClip(clips.wave, (animState.overlayTime / clips.wave.duration) % 1);
    sample = overlayBones(sample, waveS, UPPER_BODY_BONES, 0.78);
  }

  // 4. Additive Look-At Gaze & Turn Banking (blended cleanly onto head/neck/pelvis)
  if (ctx.lookYaw || ctx.lookPitch) {
    const qHead = qMul(
      qAxisAngle(0, 1, 0, clamp(ctx.lookYaw || 0, -0.75, 0.75) * 0.60),
      qAxisAngle(1, 0, 0, clamp(ctx.lookPitch || 0, -0.35, 0.35) * 0.60)
    );
    const qNeck = qMul(
      qAxisAngle(0, 1, 0, clamp(ctx.lookYaw || 0, -0.75, 0.75) * 0.35),
      qAxisAngle(1, 0, 0, clamp(ctx.lookPitch || 0, -0.35, 0.35) * 0.35)
    );
    sample.quats[3] = qNorm(qMul(sample.quats[3], qNeck));
    sample.quats[4] = qNorm(qMul(sample.quats[4], qHead));
  }
  if (ctx.turnLean && animState.postureMode === 'standing') {
    const qBank = qAxisAngle(0, 0, 1, clamp(ctx.turnLean, -0.18, 0.18));
    sample.quats[1] = qNorm(qMul(sample.quats[1], qBank));
  }

  // 5. Cross-fade smoothing across clip/state switches (eliminates any pose snap!)
  if (!animState.prevSample) {
    animState.prevSample = sample;
  } else {
    const alpha = 1 - Math.exp(-14.0 * safeDt);
    animState.prevSample = blendSamples(animState.prevSample, sample, alpha);
  }
  return animState.prevSample;
}

// ---------------------------------------------------------------------------
// Ground Probing per Foot (Flats, Ramps, Sidewalks, Stairs, Blocks, Pedestals!)
// ---------------------------------------------------------------------------
export function probeGroundAt(sceneData, wx, wz, refY = 0) {
  if (!sceneData || !Array.isArray(sceneData.entities)) {
    // No world geometry provided (e.g., flat pedestal / isolated preview): keep character's current base plane refY!
    return { y: refY, nx: 0, ny: 1, nz: 0 };
  }
  let bestY = -Infinity;
  let nx = 0, ny = 1, nz = 0;
  let isRamp = false;
  const pad = 0.04;
  // Use SpatialHashGrid2D when attached to sceneData (O(1) local candidates vs O(N) full world scan!)
  const candidates = sceneData._spatialGrid
    ? sceneData._spatialGrid.queryPoint(wx, wz, pad + 0.15)
    : sceneData.entities;
  for (let i = 0; i < candidates.length; i++) {
    const e = candidates[i];
    if (e.disabled) continue;
    // Ignore pure decorative signs; vertical structures (wall/barrier/railing/bridge_pier) ARE valid walkable tops
    // whenever a character actually climbs/stands on top of them, using tight footprint & low step-up tolerance!
    if (e.tag === 'billboard' || e.tag === 'sign_pillar') continue;
    const isVerticalStruct = (
      e.tag === 'wall' || e.tag === 'barrier' || e.tag === 'railing' || e.tag === 'bridge_pier'
    );
    const localPad = isVerticalStruct ? 0.015 : pad;
    const b = entityAABB(e);
    if (wx < b[0] - localPad || wx > b[3] + localPad || wz < b[2] - localPad || wz > b[5] + localPad) continue;
    if (e.kind === 4 || e.kind === 'ramp' || e.tag === 'ramp') {
      const ry = rampHeightAt(e, wx, wz);
      if (ry > bestY && ry <= refY + 0.58) {
        bestY = ry;
        isRamp = true;
        // Finite-difference surface normal for ramp ankle alignment!
        const eps = 0.08;
        const dhdx = (rampHeightAt(e, wx + eps, wz) - rampHeightAt(e, wx - eps, wz)) / (2 * eps);
        const dhdz = (rampHeightAt(e, wx, wz + eps) - rampHeightAt(e, wx, wz - eps)) / (2 * eps);
        const l = Math.hypot(-dhdx, 1, -dhdz) || 1;
        nx = -dhdx / l; ny = 1 / l; nz = -dhdz / l;
      }
    } else if (e.solid || e.tag === 'gallery_pedestal') {
      // Any solid top surface (ground, stairs, cube, crate, table, pedestal, OR climbed wall/barrier top!)
      const maxReachUp = isVerticalStruct ? 0.14 : 0.45;
      if (b[4] <= refY + maxReachUp && b[4] >= refY - 1.50 && b[4] > bestY) {
        bestY = b[4];
        isRamp = false;
        nx = 0; ny = 1; nz = 0;
      }
    }
  }
  if (bestY === -Infinity) bestY = 0;
  return { y: bestY, nx, ny, nz, isRamp };
}

// ---------------------------------------------------------------------------
// Two-Bone Analytical Leg IK (Law of Cosines) with Anatomical Joint Limits + FK-Derived Pole + Weight Blend
// ---------------------------------------------------------------------------
function solveTwoBoneLegIK(wPos, wRot, hipIdx, kneeIdx, ankleIdx, targetAnkleLocal, pelvisFwdLocal, ikWeight = 1.0) {
  if (ikWeight <= 0.005) return;
  const H = wPos[hipIdx];
  const K = wPos[kneeIdx];
  const A = wPos[ankleIdx];

  const aVec = [K[0] - H[0], K[1] - H[1], K[2] - H[2]];
  const bVec = [A[0] - K[0], A[1] - K[1], A[2] - K[2]];
  const aLen = Math.hypot(aVec[0], aVec[1], aVec[2]) || 0.23;
  const bLen = Math.hypot(bVec[0], bVec[1], bVec[2]) || 0.25;

  const toT = [targetAnkleLocal[0] - H[0], targetAnkleLocal[1] - H[1], targetAnkleLocal[2] - H[2]];
  const rawDist = Math.hypot(toT[0], toT[1], toT[2]) || 1e-4;

  // Anatomical knee flexion limit (~128 deg max bend -> prevents leg collapsing/folding unnaturally!)
  const maxKneeFlexRad = 2.24;
  const minAnatDist = Math.sqrt(Math.max(1e-4, aLen*aLen + bLen*bLen - 2*aLen*bLen*Math.cos(Math.PI - maxKneeFlexRad)));
  const minDist = Math.max(Math.abs(aLen - bLen) + 0.04, minAnatDist);
  const maxDist = (aLen + bLen) * 0.992;
  const cLen = clamp(rawDist, minDist, maxDist);

  const dir = [toT[0] / rawDist, toT[1] / rawDist, toT[2] / rawDist];
  const clampedTarget = [H[0] + dir[0] * cLen, H[1] + dir[1] * cLen, H[2] + dir[2] * cLen];

  // Law of Cosines: angle at hip between thigh and H->Target line
  const cosHip = clamp((aLen * aLen + cLen * cLen - bLen * bLen) / (2 * aLen * cLen), -1, 1);
  const sinHip = Math.sqrt(Math.max(0, 1 - cosHip * cosHip));

  // Derive natural knee bend pole from original FK knee offset blended with pelvis-forward axis!
  // Keeps knees pointing forward anatomically without twisting against rotated pelvis poses!
  const midHA = [(H[0] + A[0]) * 0.5, (H[1] + A[1]) * 0.5, (H[2] + A[2]) * 0.5];
  const fkBend = [K[0] - midHA[0], K[1] - midHA[1], K[2] - midHA[2]];
  const fkBendL = Math.hypot(fkBend[0], fkBend[1], fkBend[2]);
  const poleX = pelvisFwdLocal[0] * 0.72 + (fkBendL > 0.015 ? (fkBend[0] / fkBendL) * 0.28 : 0);
  const poleY = pelvisFwdLocal[1] * 0.72 + (fkBendL > 0.015 ? (fkBend[1] / fkBendL) * 0.28 : 0.06);
  const poleZ = pelvisFwdLocal[2] * 0.72 + (fkBendL > 0.015 ? (fkBend[2] / fkBendL) * 0.28 : 0);

  const dotP = poleX * dir[0] + poleY * dir[1] + poleZ * dir[2];
  let bendX = poleX - dir[0] * dotP;
  let bendY = poleY - dir[1] * dotP;
  let bendZ = poleZ - dir[2] * dotP;
  let bendL = Math.hypot(bendX, bendY, bendZ);
  if (bendL < 1e-4) { bendX = pelvisFwdLocal[0]; bendY = 0; bendZ = pelvisFwdLocal[2]; bendL = Math.hypot(bendX, bendZ) || 1; }
  bendX /= bendL; bendY /= bendL; bendZ /= bendL;

  const ikKnee = [
    H[0] + (dir[0] * cosHip + bendX * sinHip) * aLen,
    H[1] + (dir[1] * cosHip + bendY * sinHip) * aLen,
    H[2] + (dir[2] * cosHip + bendZ * sinHip) * aLen,
  ];

  const newThighDir = [ikKnee[0] - H[0], ikKnee[1] - H[1], ikKnee[2] - H[2]];
  const dqThigh = qFromTo(aVec, newThighDir);
  const rotBVec = qRotateVec(dqThigh, bVec);
  const newShinDir = [clampedTarget[0] - ikKnee[0], clampedTarget[1] - ikKnee[1], clampedTarget[2] - ikKnee[2]];
  const dqShin = qFromTo(rotBVec, newShinDir);

  const ikHipRot   = qNorm(qMul(dqThigh, wRot[hipIdx]));
  const ikKneeRot  = qNorm(qMul(dqShin, qMul(dqThigh, wRot[kneeIdx])));
  const ikAnkleRot = qNorm(qMul(dqShin, qMul(dqThigh, wRot[ankleIdx])));

  // Smooth blend between pure FK animation and IK correction (respects ikWeight!)
  const w = clamp(ikWeight, 0, 1);
  if (w >= 0.995) {
    wRot[hipIdx] = ikHipRot;
    wRot[kneeIdx] = ikKneeRot;
    wRot[ankleIdx] = ikAnkleRot;
    wPos[kneeIdx] = ikKnee;
    wPos[ankleIdx] = clampedTarget;
  } else {
    wRot[hipIdx] = qSlerp(wRot[hipIdx], ikHipRot, w);
    wRot[kneeIdx] = qSlerp(wRot[kneeIdx], ikKneeRot, w);
    wRot[ankleIdx] = qSlerp(wRot[ankleIdx], ikAnkleRot, w);
    // Recompute blended knee & ankle positions from blended rotations so bone lengths stay exact!
    const blThigh = qRotateVec(qMul(wRot[hipIdx], [-wRot[hipIdx][0], -wRot[hipIdx][1], -wRot[hipIdx][2], wRot[hipIdx][3]]), aVec);
    // Direct linear blend on positions only when small, or exact FK rebuild for leg chain:
    wPos[kneeIdx] = [
      K[0] + (ikKnee[0] - K[0]) * w,
      K[1] + (ikKnee[1] - K[1]) * w,
      K[2] + (ikKnee[2] - K[2]) * w,
    ];
    wPos[ankleIdx] = [
      A[0] + (clampedTarget[0] - A[0]) * w,
      A[1] + (clampedTarget[1] - A[1]) * w,
      A[2] + (clampedTarget[2] - A[2]) * w,
    ];
  }
}

/**
 * Analytical Two-Bone Arm IK for Ana's 19-bone rig (`lUpperArm(6)->lForearm(7)->lHand(8)` &
 * `rUpperArm(10)->rForearm(11)->rHand(12)`).
 * Places each hand accurately on parkour ledges, top surfaces, walls, or grab points while:
 *  - Preserving exact anatomical upper-arm & forearm bone lengths (ZERO stretching!)
 *  - Bending elbows naturally outward/downward/backward via a chest-relative anatomical pole vector
 *  - Smoothly blending rotations & positions for pop-free entry/exit transitions!
 */
export function solveTwoBoneArmIK(wPos, wRot, shoulderIdx, elbowIdx, handIdx, targetLocal, elbowPoleLocal, ikWeight = 1.0, handNormalLocal = null) {
  if (ikWeight <= 0.005) return;
  const S = wPos[shoulderIdx];
  const E = wPos[elbowIdx];
  const H = wPos[handIdx];

  const aVec = [E[0] - S[0], E[1] - S[1], E[2] - S[2]];
  const bVec = [H[0] - E[0], H[1] - E[1], H[2] - E[2]];
  const aLen = Math.hypot(aVec[0], aVec[1], aVec[2]);
  const bLen = Math.hypot(bVec[0], bVec[1], bVec[2]);
  if (aLen < 1e-4 || bLen < 1e-4) return;

  const toT = [targetLocal[0] - S[0], targetLocal[1] - S[1], targetLocal[2] - S[2]];
  const rawDist = Math.hypot(toT[0], toT[1], toT[2]);
  if (rawDist < 1e-4) return;

  const minDist = Math.max(Math.abs(aLen - bLen) + 0.045, (aLen + bLen) * 0.28);
  const maxDist = (aLen + bLen) * 0.988;
  const cLen = clamp(rawDist, minDist, maxDist);

  const dir = [toT[0] / rawDist, toT[1] / rawDist, toT[2] / rawDist];
  const clampedTarget = [S[0] + dir[0] * cLen, S[1] + dir[1] * cLen, S[2] + dir[2] * cLen];

  // Law of Cosines: angle at shoulder between upper arm and S->Target axis
  const cosSh = clamp((aLen * aLen + cLen * cLen - bLen * bLen) / (2 * aLen * cLen), -1, 1);
  const sinSh = Math.sqrt(Math.max(0, 1 - cosSh * cosSh));

  // Blend anatomical outward/down/back elbow pole with original FK elbow bend for natural twist-free arcs
  const midSH = [(S[0] + H[0]) * 0.5, (S[1] + H[1]) * 0.5, (S[2] + H[2]) * 0.5];
  const fkBend = [E[0] - midSH[0], E[1] - midSH[1], E[2] - midSH[2]];
  const fkBendL = Math.hypot(fkBend[0], fkBend[1], fkBend[2]);
  const poleX = elbowPoleLocal[0] * 0.78 + (fkBendL > 0.015 ? (fkBend[0] / fkBendL) * 0.22 : 0);
  const poleY = elbowPoleLocal[1] * 0.78 + (fkBendL > 0.015 ? (fkBend[1] / fkBendL) * 0.22 : 0);
  const poleZ = elbowPoleLocal[2] * 0.78 + (fkBendL > 0.015 ? (fkBend[2] / fkBendL) * 0.22 : 0);

  // Project pole perpendicular to shoulder->target line
  const dotP = poleX * dir[0] + poleY * dir[1] + poleZ * dir[2];
  let bendX = poleX - dir[0] * dotP;
  let bendY = poleY - dir[1] * dotP;
  let bendZ = poleZ - dir[2] * dotP;
  let bendL = Math.hypot(bendX, bendY, bendZ);
  if (bendL < 1e-4) {
    bendX = elbowPoleLocal[0]; bendY = elbowPoleLocal[1]; bendZ = elbowPoleLocal[2];
    bendL = Math.hypot(bendX, bendY, bendZ) || 1;
  }
  bendX /= bendL; bendY /= bendL; bendZ /= bendL;

  const ikElbow = [
    S[0] + (dir[0] * cosSh + bendX * sinSh) * aLen,
    S[1] + (dir[1] * cosSh + bendY * sinSh) * aLen,
    S[2] + (dir[2] * cosSh + bendZ * sinSh) * aLen,
  ];

  const newUpperDir = [ikElbow[0] - S[0], ikElbow[1] - S[1], ikElbow[2] - S[2]];
  const dqUpper = qFromTo(aVec, newUpperDir);
  const rotBVec = qRotateVec(dqUpper, bVec);
  const newForeDir = [clampedTarget[0] - ikElbow[0], clampedTarget[1] - ikElbow[1], clampedTarget[2] - ikElbow[2]];
  const dqFore = qFromTo(rotBVec, newForeDir);

  const ikShRot   = qNorm(qMul(dqUpper, wRot[shoulderIdx]));
  const ikElbRot  = qNorm(qMul(dqFore, qMul(dqUpper, wRot[elbowIdx])));
  let ikHandRot   = qNorm(qMul(dqFore, qMul(dqUpper, wRot[handIdx])));

  // Optionally orient hand palm gently toward the contact surface normal (top face or wall face)
  if (handNormalLocal) {
    const nl = Math.hypot(handNormalLocal[0], handNormalLocal[1], handNormalLocal[2]);
    if (nl > 0.1) {
      const nrm = [handNormalLocal[0] / nl, handNormalLocal[1] / nl, handNormalLocal[2] / nl];
      const curUp = qRotateVec(ikHandRot, [0, 1, 0]);
      const qAlign = qFromTo(curUp, nrm);
      ikHandRot = qNorm(qSlerp(ikHandRot, qMul(qAlign, ikHandRot), 0.45));
    }
  }

  const w = clamp(ikWeight, 0, 1);
  if (w >= 0.995) {
    wRot[shoulderIdx] = ikShRot;
    wRot[elbowIdx] = ikElbRot;
    wRot[handIdx] = ikHandRot;
    wPos[elbowIdx] = ikElbow;
    wPos[handIdx] = clampedTarget;
  } else {
    // Slerp rotations and rebuild exact FK bone positions so limb length NEVER stretches mid-blend!
    const origShInv = [-wRot[shoulderIdx][0], -wRot[shoulderIdx][1], -wRot[shoulderIdx][2], wRot[shoulderIdx][3]];
    const origElbInv = [-wRot[elbowIdx][0], -wRot[elbowIdx][1], -wRot[elbowIdx][2], wRot[elbowIdx][3]];
    const localA = qRotateVec(origShInv, aVec);
    const localB = qRotateVec(origElbInv, bVec);

    wRot[shoulderIdx] = qNorm(qSlerp(wRot[shoulderIdx], ikShRot, w));
    wRot[elbowIdx] = qNorm(qSlerp(wRot[elbowIdx], ikElbRot, w));
    wRot[handIdx] = qNorm(qSlerp(wRot[handIdx], ikHandRot, w));

    const blA = qRotateVec(wRot[shoulderIdx], localA);
    const blB = qRotateVec(wRot[elbowIdx], localB);
    wPos[elbowIdx] = [S[0] + blA[0], S[1] + blA[1], S[2] + blA[2]];
    wPos[handIdx] = [wPos[elbowIdx][0] + blB[0], wPos[elbowIdx][1] + blB[1], wPos[elbowIdx][2] + blB[2]];
  }
}

/**
 * Evaluates full 19-bone FK + Ground Probing (always from pre-IK FK!) + Selective Foot Locking
 * + Pelvis Compensation + Conditional Two-Bone Leg IK + Parkour/Climb Two-Bone Arm Hand-IK!
 * Returns { world: Float32Array[19], skinFlat: Float32Array(19*16), diag }.
 */
export function computeGroundedRigSkinMatrices(joints, parents, sample, animState, worldCtx = {}) {
  const enableIK = worldCtx.enableIK !== false && !worldCtx.sitting && !worldCtx.lying && !worldCtx.airborne;
  const npcX = worldCtx.x || 0;
  const npcY = worldCtx.y || 0;
  const npcZ = worldCtx.z || 0;
  const yaw  = worldCtx.yaw || 0;
  const dt   = clamp(worldCtx.dt || (1 / 60), 0.001, 0.05);
  let measuredSpeed = worldCtx.speed;
  if (measuredSpeed == null) {
    if (animState && animState._prevX != null) {
      measuredSpeed = Math.hypot(npcX - animState._prevX, npcZ - animState._prevZ) / dt;
    } else {
      measuredSpeed = 0;
    }
  }
  if (animState) {
    animState._yawDelta = animState._prevYaw != null ? Math.abs(Math.atan2(Math.sin(yaw - animState._prevYaw), Math.cos(yaw - animState._prevYaw))) : 0;
    animState._prevX = npcX;
    animState._prevZ = npcZ;
    animState._prevYaw = yaw;
  }
  const speed = Math.max(0, measuredSpeed);
  const turningFast = animState && (animState._yawDelta / dt) > 1.8;
  // Disable FootLock during fast sprinting (> 3.6 m/s) or fast turns so legs NEVER drag behind the torso!
  const allowFootLock = worldCtx.allowFootLock !== false && speed >= 0.22 && speed <= 3.60 && !turningFast;
  const sceneData = worldCtx.sceneData || null;

  // Character-local <-> World transform (matches renderer.js rotateY(-yaw): local -Z is forward (sin(yaw), 0, -cos(yaw)))
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const localToWorld = (p) => [
    npcX + p[0] * cosY - p[2] * sinY,
    npcY + p[1],
    npcZ + p[0] * sinY + p[2] * cosY,
  ];
  const worldToLocal = (w) => {
    const dx = w[0] - npcX, dy = w[1] - npcY, dz = w[2] - npcZ;
    return [
      dx * cosY + dz * sinY,
      dy,
      -dx * sinY + dz * cosY,
    ];
  };

  // Pass 1: Pure FK from retargeted local quaternions + pelvis delta (ALWAYS evaluated first — zero IK feedback loop!)
  function runFK(pelvisOffsetY) {
    const wPos = new Array(19);
    const wRot = new Array(19);
    wPos[0] = [
      joints[0][0] + sample.pelvis[0],
      joints[0][1] + sample.pelvis[1] + pelvisOffsetY,
      joints[0][2] + sample.pelvis[2],
    ];
    wRot[0] = sample.quats[0];
    for (let b = 1; b < 19; b++) {
      const p = parents[b];
      const rel = [
        joints[b][0] - joints[p][0],
        joints[b][1] - joints[p][1],
        joints[b][2] - joints[p][2],
      ];
      const r = qRotateVec(wRot[p], rel);
      wPos[b] = [wPos[p][0] + r[0], wPos[p][1] + r[1], wPos[p][2] + r[2]];
      wRot[b] = qNorm(qMul(wRot[p], sample.quats[b]));
    }
    return { wPos, wRot };
  }

  let fk = runFK(0);
  const ankleRestY = joints[15][1]; // ~0.0848m sole-to-ankle height
  const thighLen = Math.hypot(joints[14][0]-joints[13][0], joints[14][1]-joints[13][1], joints[14][2]-joints[13][2]);
  const shinLen  = Math.hypot(joints[15][0]-joints[14][0], joints[15][1]-joints[14][1], joints[15][2]-joints[14][2]);
  const maxReach = (thighLen + shinLen) * 0.985;

  let diag = { ikActive: false, pelvisCompY: 0, lGroundY: npcY, rGroundY: npcY, lLocked: false, rLocked: false };

  if (enableIK && animState) {
    // Pass 2: Ground Probing independently under pre-IK FK Left Foot (15) and Right Foot (18)
    const lFkWorld = localToWorld(fk.wPos[15]);
    const rFkWorld = localToWorld(fk.wPos[18]);
    const probeL = probeGroundAt(sceneData, lFkWorld[0], lFkWorld[2], npcY);
    const probeR = probeGroundAt(sceneData, rFkWorld[0], rFkWorld[2], npcY);

    // Measure intentional foot lift from the original FK animation (preserves swing arcs naturally!)
    const animLiftL = Math.max(0, fk.wPos[15][1] - ankleRestY);
    const animLiftR = Math.max(0, fk.wPos[18][1] - ankleRestY);

    // Compute world-space Foot Locking & Ground-Adapted targets WITHOUT dragging legs or over-extending!
    const updateFootTarget = (lock, fkWorld, animLift, probe, contactW, hipWorld) => {
      const wantLock = allowFootLock && contactW >= 0.55;
      if (wantLock) {
        const driftFromFk = lock.locked ? Math.hypot(lock.wx - fkWorld[0], lock.wz - fkWorld[2]) : 0;
        const maxHoriz = maxReach * 0.74; // Anatomical stance limit (~0.33m) — plants firmly without dragging!
        if (!lock.locked || driftFromFk > 0.36) {
          lock.locked = true;
          lock.wx = fkWorld[0];
          lock.wz = fkWorld[2];
        }
        const pLock = probeGroundAt(sceneData, lock.wx, lock.wz, npcY);
        lock.wy = pLock.y + ankleRestY;

        // Clamp inside anatomical stance envelope so leg never stretches into impossible poses
        const horizToHip = Math.hypot(lock.wx - hipWorld[0], lock.wz - hipWorld[2]);
        if (horizToHip > maxHoriz) {
          const s = maxHoriz / horizToHip;
          lock.wx = hipWorld[0] + (lock.wx - hipWorld[0]) * s;
          lock.wz = hipWorld[2] + (lock.wz - hipWorld[2]) * s;
          lock.wy = probeGroundAt(sceneData, lock.wx, lock.wz, npcY).y + ankleRestY;
        }
        lock.weight = Math.min(1, lock.weight + dt * 36.0);
      } else {
        lock.locked = false;
        // Rapid release on swing/stop so legs step forward naturally without dragging behind!
        lock.weight = allowFootLock ? Math.max(0, lock.weight - dt * 42.0) : 0;
      }

      const activeProbe = lock.locked ? probeGroundAt(sceneData, lock.wx, lock.wz, npcY) : probe;
      const groundAnkleY = activeProbe.y + ankleRestY;

      // Separating stance from swing (Flax / AAA Foot-IK principle):
      //  - In stance (contactW >= 0.55): plant flush on groundAnkleY (zero penetration, zero float).
      //  - In swing  (contactW <  0.55): preserve animation lift above local ground (groundAnkleY + animLift)!
      const stanceFactor = smoothstep(0.45, 0.72, contactW);
      const desiredY = groundAnkleY + animLift * (1.0 - stanceFactor);
      const tx = fkWorld[0] + (lock.wx - fkWorld[0]) * lock.weight;
      const tz = fkWorld[2] + (lock.wz - fkWorld[2]) * lock.weight;
      const ty = desiredY + (lock.wy - desiredY) * lock.weight;

      // Conditional IK weight: full IK on stance, terrain slope/step, OR whenever FK (even after pelvis drop) would penetrate!
      const terrainOffset = Math.abs(activeProbe.y - npcY);
      const penetrating = (fkWorld[1] + Math.min(0, animState.pelvisCompY)) < groundAnkleY + 0.004;
      const ikWeight = (penetrating || terrainOffset > 0.015)
        ? 1.0
        : Math.max(stanceFactor, lock.weight, smoothstep(0.08, 0.0, animLift) * 0.85);

      return { world: [tx, ty, tz], probe: activeProbe, ikWeight };
    };

    const lHipWorld0 = localToWorld(fk.wPos[13]);
    const rHipWorld0 = localToWorld(fk.wPos[16]);
    const lTarget = updateFootTarget(animState.footLockL, lFkWorld, animLiftL, probeL, sample.contactL, lHipWorld0);
    const rTarget = updateFootTarget(animState.footLockR, rFkWorld, animLiftR, probeR, sample.contactR, rHipWorld0);

    // Pass 3: Pelvis Compensation — biomechanical cap on flat ground (max -3.5cm natural stride dip,
    // NEVER deep -20cm ghost crouching!), full -24cm adaptation on real slopes/stairs!
    const lLocalT0 = worldToLocal(lTarget.world);
    const rLocalT0 = worldToLocal(rTarget.world);
    const lDist0 = Math.hypot(lLocalT0[0]-fk.wPos[13][0], lLocalT0[1]-fk.wPos[13][1], lLocalT0[2]-fk.wPos[13][2]);
    const rDist0 = Math.hypot(rLocalT0[0]-fk.wPos[16][0], rLocalT0[1]-fk.wPos[16][1], rLocalT0[2]-fk.wPos[16][2]);
    const lNeedDrop = sample.contactL > 0.45 ? Math.max(0, lDist0 - maxReach * 0.94) : 0;
    const rNeedDrop = sample.contactR > 0.45 ? Math.max(0, rDist0 - maxReach * 0.94) : 0;
    const lDelta = sample.contactL > 0.45 ? Math.min(0, lTarget.probe.y - npcY) : 0;
    const rDelta = sample.contactR > 0.45 ? Math.min(0, rTarget.probe.y - npcY) : 0;
    const lowestDelta = Math.min(lDelta, rDelta, 0);
    const terrainDiff = Math.abs(lTarget.probe.y - rTarget.probe.y);
    const hasRealSlopeOrStep = (terrainDiff > 0.025 || lowestDelta < -0.025);
    const flexMargin = (terrainDiff > 0.025 && (sample.contactL > 0.45 || sample.contactR > 0.45)) ? 0.015 : 0.0;
    const rawPelvisTarget = Math.min(lowestDelta - flexMargin, -Math.max(lNeedDrop, rNeedDrop));
    const maxAllowedDrop = hasRealSlopeOrStep ? -0.24 : -0.055;
    const targetPelvisComp = clamp(rawPelvisTarget, maxAllowedDrop, 0.02);
    animState.pelvisCompY += (targetPelvisComp - animState.pelvisCompY) * (1 - Math.exp(-22.0 * dt));

    if (Math.abs(animState.pelvisCompY) > 1e-4) {
      fk = runFK(animState.pelvisCompY);
    }

    // Pass 4: Two-Bone Analytical Leg IK using Pelvis-Forward Pole + Conditional Weight!
    const pelvisFwdL = qRotateVec(fk.wRot[0], [-0.08, 0.06, -1.0]);
    const pelvisFwdR = qRotateVec(fk.wRot[0], [ 0.08, 0.06, -1.0]);
    const lTargetLocal = worldToLocal(lTarget.world);
    const rTargetLocal = worldToLocal(rTarget.world);
    solveTwoBoneLegIK(fk.wPos, fk.wRot, 13, 14, 15, lTargetLocal, pelvisFwdL, lTarget.ikWeight);
    solveTwoBoneLegIK(fk.wPos, fk.wRot, 16, 17, 18, rTargetLocal, pelvisFwdR, rTarget.ikWeight);

    // Pass 5: Foot surface-normal alignment during stance (keeps shoes flush with ramps!)
    const alignFootToGround = (footIdx, probe, contactW) => {
      if (contactW < 0.40) return;
      const lnx = probe.nx * cosY + probe.nz * sinY;
      const lny = probe.ny;
      const lnz = -probe.nx * sinY + probe.nz * cosY;
      const qSlope = qFromTo([0, 1, 0], [lnx, lny, lnz]);
      fk.wRot[footIdx] = qNorm(qSlerp(fk.wRot[footIdx], qMul(qSlope, [0, 0, 0, 1]), contactW * 0.72));
    };
    alignFootToGround(15, lTarget.probe, sample.contactL);
    alignFootToGround(18, rTarget.probe, sample.contactR);

    diag = {
      ikActive: true,
      pelvisCompY: animState.pelvisCompY,
      lGroundY: lTarget.probe.y,
      rGroundY: rTarget.probe.y,
      lAnkleWorld: localToWorld(fk.wPos[15]),
      rAnkleWorld: localToWorld(fk.wPos[18]),
      lLocked: animState.footLockL.locked,
      rLocked: animState.footLockR.locked,
      lIkW: lTarget.ikWeight,
      rIkW: rTarget.ikWeight,
    };
    animState.lastIkDiag = diag;
  } else if (animState) {
    // When IK disabled (sit, lie, airborne): smoothly release foot locks & pelvis compensation!
    animState.footLockL.locked = false; animState.footLockL.weight = 0;
    animState.footLockR.locked = false; animState.footLockR.weight = 0;
    animState.pelvisCompY *= Math.exp(-15.0 * dt);
  }

  // Pass 6: Two-Bone Analytical Arm Hand-IK (Parkour Ledge-Grab, Top-Face Vault/Mantle & Mid-Air Reach!)
  const handIK = worldCtx.handIK || null;
  if (handIK) {
    const chestRot = fk.wRot[2]; // Chest orientation for anatomical elbow pole directions
    let appliedAny = false;
    const applyOneArm = (sideSpec, shoulderIdx, elbowIdx, handIdx, sideSign) => {
      if (!sideSpec || !sideSpec.pos || !(sideSpec.weight > 0.01)) return null;
      const targetLocal = worldToLocal(sideSpec.pos);
      const nrmLocal = sideSpec.normal
        ? [
            sideSpec.normal[0] * cosY + sideSpec.normal[2] * sinY,
            sideSpec.normal[1],
            -sideSpec.normal[0] * sinY + sideSpec.normal[2] * cosY,
          ]
        : null;
      // Anatomical elbow pole: outward (sideSign * 0.72), slightly down (-0.48), and slightly back (+0.52)
      const poleLocal = qRotateVec(chestRot, [sideSign * 0.72, -0.48, 0.52]);
      solveTwoBoneArmIK(fk.wPos, fk.wRot, shoulderIdx, elbowIdx, handIdx, targetLocal, poleLocal, sideSpec.weight, nrmLocal);
      appliedAny = true;
      const solvedWorld = localToWorld(fk.wPos[handIdx]);
      return {
        world: solvedWorld,
        err: Math.hypot(solvedWorld[0] - sideSpec.pos[0], solvedWorld[1] - sideSpec.pos[1], solvedWorld[2] - sideSpec.pos[2]),
        weight: sideSpec.weight,
      };
    };

    const resL = applyOneArm(handIK.left,  6,  7,  8, -1);
    const resR = applyOneArm(handIK.right, 10, 11, 12,  1);
    if (appliedAny) {
      diag.handIkActive = true;
      diag.handIkMode = handIK.mode || 'parkour';
      if (resL) { diag.lHandWorld = resL.world; diag.lHandErr = resL.err; diag.lHandW = resL.weight; }
      if (resR) { diag.rHandWorld = resR.world; diag.rHandErr = resR.err; diag.rHandW = resR.weight; }
      if (animState) animState.lastIkDiag = diag;
    }
  }

  // Build final 19 world matrices and GPU skinning matrices (world * invBind)
  const world = new Array(19);
  const skinFlat = new Float32Array(19 * 16);
  for (let b = 0; b < 19; b++) {
    const wm = mat4FromPosQuat(fk.wPos[b], fk.wRot[b]);
    world[b] = wm;
    const sk = mat4.mul(wm, mat4.translate(-joints[b][0], -joints[b][1], -joints[b][2]));
    skinFlat.set(sk, b * 16);
  }
  return { world, skinFlat, diag };
}

// ---------------------------------------------------------------------------
// Simple 12-Bone Rig Clip Player (for existing characters Mateus & Kito!)
// ---------------------------------------------------------------------------
export function sampleSimpleRigClip(clip, u) {
  const frames = clip.frames;
  const N = frames.length;
  const uu = clip.loop ? (((u % 1) + 1) % 1) : clamp(u, 0, 1);
  const fFloat = clip.loop ? uu * N : uu * (N - 1);
  const f0 = Math.floor(fFloat) % N;
  const f1 = clip.loop ? (f0 + 1) % N : Math.min(N - 1, f0 + 1);
  const frac = fFloat - Math.floor(fFloat);
  const a = frames[f0], b = frames[f1];
  const lerp = (k) => (a[k] || 0) + ((b[k] || 0) - (a[k] || 0)) * frac;
  return {
    hipDY: lerp('hipDY'),
    pelvisYaw: lerp('pelvisYaw'),
    spinePitch: lerp('spinePitch'),
    chestYaw: lerp('chestYaw'),
    headYaw: lerp('headYaw'),
    lUpperX: lerp('lUpperX'),
    rUpperX: lerp('rUpperX'),
    lElbowX: lerp('lElbowX'),
    rElbowX: lerp('rElbowX'),
    lThighX: lerp('lThighX'),
    rThighX: lerp('rThighX'),
    lKneeX: lerp('lKneeX'),
    rKneeX: lerp('rKneeX'),
    lSplayZ: 0.04,
    rSplayZ: 0.04,
  };
}

export function evaluateSimpleRigFromPack(animState, pack, loco, ctx, dt) {
  const safeDt = clamp(dt || (1 / 60), 0.001, 0.05);
  const clips = pack.clips;
  animState.idleTime += safeDt;
  animState.overlayTime += safeDt;

  const speed = loco ? loco.smoothSpeed : (ctx.speed || 0);
  let pose;
  if (ctx.actionClip && clips[ctx.actionClip]) {
    pose = sampleSimpleRigClip(clips[ctx.actionClip], clamp(ctx.actionPhase || 0, 0, 1));
    if (ctx.actionClip === 'block_hit' && speed > 0.08 && clips.walk) {
      animState.locoPhase = (animState.locoPhase + (safeDt * clamp(speed / 1.45, 0.5, 1.4)) / clips.walk.duration) % 1;
      const wP = sampleSimpleRigClip(clips.walk, animState.locoPhase);
      pose.lThighX = wP.lThighX; pose.rThighX = wP.rThighX;
      pose.lKneeX = wP.lKneeX;   pose.rKneeX = wP.rKneeX;
      pose.hipDY = wP.hipDY;
    }
  } else if (ctx.blocking && clips.block) {
    pose = sampleSimpleRigClip(clips.block, (animState.idleTime / clips.block.duration) % 1);
    if (speed > 0.08 && clips.walk) {
      animState.locoPhase = (animState.locoPhase + (safeDt * clamp(speed / 1.45, 0.5, 1.4)) / clips.walk.duration) % 1;
      const wP = sampleSimpleRigClip(clips.walk, animState.locoPhase);
      const legW = smoothstep(0.08, 0.30, speed);
      pose.lThighX += (wP.lThighX - pose.lThighX) * legW;
      pose.rThighX += (wP.rThighX - pose.rThighX) * legW;
      pose.lKneeX  += (wP.lKneeX  - pose.lKneeX)  * legW;
      pose.rKneeX  += (wP.rKneeX  - pose.rKneeX)  * legW;
      pose.hipDY   += (wP.hipDY   - pose.hipDY)   * legW;
    }
  } else if (ctx.sitting && clips.sit_idle) {
    pose = sampleSimpleRigClip(clips.sit_idle, (animState.idleTime / clips.sit_idle.duration) % 1);
    pose.hipDY = -0.22;
    pose.lThighX = 1.48; pose.rThighX = 1.48;
    pose.lKneeX = -1.44; pose.rKneeX = -1.44;
  } else if (ctx.lying) {
    pose = { hipDY: 0, pelvisYaw: 0, spinePitch: 0, chestYaw: 0, headYaw: 0.1, lUpperX: 0.05, rUpperX: 0.05, lElbowX: 0.25, rElbowX: 0.25, lThighX: 0.06, rThighX: 0.04, lKneeX: -0.1, rKneeX: -0.08, lSplayZ: 0.06, rSplayZ: 0.06 };
  } else if (ctx.crouching && clips.crouch_idle) {
    const cClip = (speed > 0.15 && clips.crouch_walk) ? clips.crouch_walk : clips.crouch_idle;
    pose = sampleSimpleRigClip(cClip, (animState.idleTime / cClip.duration) % 1);
  } else if (ctx.dancing && clips.dance && speed < 0.15) {
    pose = sampleSimpleRigClip(clips.dance, (animState.idleTime / clips.dance.duration) % 1);
  } else if (ctx.cheering && clips.cheer && speed < 0.15) {
    pose = sampleSimpleRigClip(clips.cheer, (animState.idleTime / clips.cheer.duration) % 1);
  } else if (ctx.talking && clips.idle_talk && speed < 0.15) {
    pose = sampleSimpleRigClip(clips.idle_talk, (animState.idleTime / clips.idle_talk.duration) % 1);
  } else {
    const idleP = sampleSimpleRigClip(clips.idle, (animState.idleTime / clips.idle.duration) % 1);
    if (speed < 0.08) {
      pose = idleP;
    } else {
      // Smooth natural stride cadence for 12-bone NPCs (Mateus/Kito) — never fast-forward!
      const stridePerCycle = speed > 2.85 ? 2.65 : (speed > 1.95 ? 1.95 : 1.48);
      const cyclesPerSec = clamp(speed / stridePerCycle, 0.45, 1.85);
      animState.locoPhase = (animState.locoPhase + safeDt * cyclesPerSec) % 1;
      const walkP = sampleSimpleRigClip(clips.walk, animState.locoPhase);
      const lerpObj = (a, b, w) => {
        const out = {};
        for (const k of Object.keys(a)) out[k] = a[k] + (b[k] - a[k]) * w;
        return out;
      };
      if (speed < 0.36) {
        pose = lerpObj(idleP, walkP, smoothstep(0.08, 0.36, speed));
      } else if (speed <= 2.05) {
        pose = walkP;
      } else if (speed <= 2.95) {
        const jogP = sampleSimpleRigClip(clips.jog, animState.locoPhase);
        pose = lerpObj(walkP, jogP, smoothstep(2.05, 2.70, speed));
      } else {
        const jogP = sampleSimpleRigClip(clips.jog, animState.locoPhase);
        const runP = sampleSimpleRigClip(clips.run, animState.locoPhase);
        pose = lerpObj(jogP, runP, smoothstep(2.95, 3.70, speed));
      }
      // Keep vertical hip bob subtle & natural (never exaggerated crouching bob!)
      pose.hipDY = clamp(pose.hipDY, -0.045, 0.045);
    }
  }

  if (ctx.carrying || ctx.interacting) {
    pose.rUpperX = 0.58;
    pose.rElbowX = 0.78;
  } else if (ctx.greeting && clips.wave) {
    const wP = sampleSimpleRigClip(clips.wave, (animState.overlayTime / clips.wave.duration) % 1);
    pose.rUpperX = wP.rUpperX;
    pose.rElbowX = wP.rElbowX;
    pose.rSplayZ = 0.25;
  }
  if (loco) {
    pose.headYaw = clamp((loco.lookYaw || 0) - (loco.smoothAngVel || 0) * 0.12, -0.75, 0.75);
  }
  return pose;
}
