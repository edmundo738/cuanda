// Cúanda Engine — Biomechanical Humanoid Rig & Natural Animation System (19-Bone Skeleton)
// Works seamlessly with T-pose rigged GLB characters (arms extended horizontally along ±X, facing -Z).
// Features smooth exponential state blending, natural gait physics, clavicle auto-compensation,
// breathing/weight-shift idle, carrying hand-socket tracking, sitting, waving & head gaze look-at.

import { mat4 } from './math.js?v=3.8';

export const RIG_BONE = {
  PELVIS: 0,
  SPINE: 1,
  CHEST: 2,
  NECK: 3,
  HEAD: 4,
  L_CLAVICLE: 5,
  L_UPPER_ARM: 6,
  L_FOREARM: 7,
  L_HAND: 8,
  R_CLAVICLE: 9,
  R_UPPER_ARM: 10,
  R_FOREARM: 11,
  R_HAND: 12,
  L_THIGH: 13,
  L_SHIN: 14,
  L_FOOT: 15,
  R_THIGH: 16,
  R_SHIN: 17,
  R_FOOT: 18,
};

export const RIG_BONE_NAMES = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'lClavicle', 'lUpperArm', 'lForearm', 'lHand',
  'rClavicle', 'rUpperArm', 'rForearm', 'rHand',
  'lThigh', 'lShin', 'lFoot',
  'rThigh', 'rShin', 'rFoot',
];

export const RIG_BONE_PARENTS = [
  -1, 0, 1, 2, 3,
   2, 5, 6, 7,
   2, 9, 10, 11,
   0, 13, 14,
   0, 16, 17,
];

// Default neutral pose keys (all angles in radians relative to T-pose rest!)
// Convention in Cúanda Right-Handed Space (Character faces -Z, +X = Right, +Y = Up):
// - Arms start horizontal in T-pose:
//     Right arm (+X): rotateZ(-angle) lowers arm DOWN; rotateY(+angle) swings arm FORWARD (-Z)!
//     Left  arm (-X): rotateZ(+angle) lowers arm DOWN; rotateY(-angle) swings arm FORWARD (-Z)!
// - Legs start vertical (-Y):
//     rotateX(+angle) swings leg FORWARD (-Z); rotateX(-angle) bends knee BACKWARD (+Z)!
const POSE_KEYS = [
  'hipDX', 'hipDY', 'hipDZ',
  'pelvisPitch', 'pelvisYaw', 'pelvisRoll',
  'spinePitch', 'spineYaw', 'spineRoll',
  'chestPitch', 'chestYaw', 'chestRoll',
  'headPitch', 'headYaw', 'headRoll',
  'lClavZ', 'lArmDrop', 'lArmFwd', 'lArmTwist', 'lElbowBend', 'lWristBend',
  'rClavZ', 'rArmDrop', 'rArmFwd', 'rArmTwist', 'rElbowBend', 'rWristBend',
  'lThighX', 'lThighZ', 'lKneeX', 'lAnkleX',
  'rThighX', 'rThighZ', 'rKneeX', 'rAnkleX',
];

export function createZeroPose() {
  const p = {};
  for (const k of POSE_KEYS) p[k] = 0;
  return p;
}

/**
 * Generates target biomechanical pose for a given NPC state, time, locomotion speed, & context.
 * All angles tuned for natural, relaxed, lifelike human motion starting from a horizontal T-pose.
 */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Persistent AAA Locomotion & Procedural Adaptation Controller (1 per character).
 * Maintains continuous stride-calibrated phase, foot-settling when stopping, and
 * critically-smoothed kinematic signals (speed, angularVel, accelFwd, groundSlope).
 */
export function createLocomotionController(seed = 0) {
  return {
    seed,
    time: seed * 1.7,
    walkPhase: 0,
    smoothSpeed: 0,
    smoothAngVel: 0,
    smoothAccel: 0,
    smoothSlope: 0,
    gaitWeight: 0,
    turnLean: 0,
    pitchLean: 0,
    lookYaw: 0,
    lookPitch: 0,
  };
}

/**
 * Steps the locomotion controller at full render framerate (60–144 FPS) so gait never stutters or freezes.
 */
export function stepLocomotionController(loco, input, dt) {
  const safeDt = clamp(dt || 0.016, 0.001, 0.05);
  loco.time += safeDt;

  const sitting = Boolean(input.sitting);
  const lying = Boolean(input.lying);
  const rawSpeed = (sitting || lying) ? 0 : Math.max(0, input.speed || 0);
  const rawAng   = (sitting || lying) ? 0 : clamp(input.angularVel || 0, -5.0, 5.0);
  const rawAccel = (sitting || lying) ? 0 : clamp(input.accelFwd || 0, -4.0, 4.0);
  const rawSlope = (sitting || lying) ? 0 : clamp(input.groundSlope || 0, -0.5, 0.5);

  // Smooth kinematic signals (faster ramp-up on start, gentle inertial settle on stop!)
  const spdRate = (rawSpeed > loco.smoothSpeed) ? 9.5 : 6.8;
  loco.smoothSpeed  += (rawSpeed - loco.smoothSpeed)  * (1 - Math.exp(-spdRate * safeDt));
  loco.smoothAngVel += (rawAng   - loco.smoothAngVel) * (1 - Math.exp(-8.5 * safeDt));
  loco.smoothAccel  += (rawAccel - loco.smoothAccel)  * (1 - Math.exp(-7.5 * safeDt));
  loco.smoothSlope  += (rawSlope - loco.smoothSlope)  * (1 - Math.exp(-6.5 * safeDt));

  // Smooth gait blend weight (0 = idle, 1 = full natural walk)
  const targetGait = smoothstep(0.06, 0.58, loco.smoothSpeed);
  const gaitRate = (targetGait > loco.gaitWeight) ? 8.5 : 5.8;
  loco.gaitWeight += (targetGait - loco.gaitWeight) * (1 - Math.exp(-gaitRate * safeDt));

  // Procedural GTA-style turn banking & acceleration pitch lean
  const spdNorm = clamp(loco.smoothSpeed / 1.65, 0, 1.35);
  const targetBank = clamp(loco.smoothAngVel * spdNorm * 0.065, -0.17, 0.17);
  loco.turnLean += (targetBank - loco.turnLean) * (1 - Math.exp(-7.0 * safeDt));

  const targetPitchLean = clamp(
    -loco.smoothAccel * 0.028 - Math.max(0, loco.smoothSlope) * 0.24 - Math.max(0, spdNorm - 0.8) * 0.07,
    -0.20, 0.12
  );
  loco.pitchLean += (targetPitchLean - loco.pitchLean) * (1 - Math.exp(-6.5 * safeDt));

  // Stride-calibrated phase integration (ZERO foot-sliding!) + Foot-Settling on stop!
  if (sitting || lying) {
    loco.walkPhase = 0;
  } else if (loco.smoothSpeed > 0.08) {
    const strideLen = 0.64 + 0.24 * clamp(loco.smoothSpeed / 2.2, 0, 1);
    const omega = (Math.PI * loco.smoothSpeed) / strideLen;
    loco.walkPhase = (loco.walkPhase + omega * safeDt) % (Math.PI * 2);
  } else if (loco.gaitWeight > 0.005) {
    // Foot-Settling: gently finish the step to nearest double-support neutral phase (0 or PI)
    const twoPi = Math.PI * 2;
    const ph = ((loco.walkPhase % twoPi) + twoPi) % twoPi;
    const nearest = (Math.abs(ph - Math.PI) < Math.min(ph, twoPi - ph)) ? Math.PI : (ph > Math.PI ? twoPi : 0);
    loco.walkPhase = (ph + (nearest - ph) * (1 - Math.exp(-6.5 * safeDt))) % twoPi;
  }

  // Smooth gaze target tracking
  const gRate = 1 - Math.exp(-7.5 * safeDt);
  loco.lookYaw   += ((input.lookYaw   || 0) - loco.lookYaw)   * gRate;
  loco.lookPitch += ((input.lookPitch || 0) - loco.lookPitch) * gRate;
  return loco;
}

/**
 * Asymmetric 60% Stance / 40% Swing human leg biomechanics evaluator!
 * u in [0, 1): 0.00 = Heel-Strike, 0.30 = Mid-Stance, 0.60 = Toe-Off, 0.80 = Mid-Swing Peak.
 */
function evalBiomechanicalLeg(u, strideAmp, runBoost, slopeLift) {
  const f = ((u % 1) + 1) % 1;
  let thighX = 0;
  let kneeX = 0;
  let ankleX = 0;

  if (f < 0.60) {
    // === STANCE PHASE (60% of gait cycle — foot planted on ground!) ===
    const t = f / 0.60;
    thighX = strideAmp * (1.0 - 1.92 * t) + 0.04;
    const cushion = Math.sin(clamp(t / 0.45, 0, 1) * Math.PI) * (0.16 + runBoost * 0.08);
    const preSwing = smoothstep(0.72, 1.0, t) * 0.34;
    kneeX = -(0.05 + cushion + preSwing);
    if (t < 0.22) {
      ankleX = 0.18 * (1.0 - t / 0.22);
    } else if (t < 0.72) {
      ankleX = -0.04 * ((t - 0.22) / 0.50);
    } else {
      ankleX = -0.04 - 0.26 * ((t - 0.72) / 0.28);
    }
  } else {
    // === SWING PHASE (40% of gait cycle — graceful low pavement clearance for walk, higher lift for jog/stairs!) ===
    const t = (f - 0.60) / 0.40;
    const ease = t * t * (3 - 2 * t);
    thighX = strideAmp * (-0.92 + 1.92 * ease) + 0.04 + Math.sin(t * Math.PI) * slopeLift * 0.35;
    // Everyday walk peaks gently at ~0.62 rad (~35 deg); jog/stairs adds runBoost + slopeLift!
    const peakKnee = 0.58 + runBoost * 0.52 + slopeLift * 0.55;
    const swingBell = Math.sin(Math.pow(t, 0.85) * Math.PI);
    kneeX = -(0.04 + swingBell * peakKnee + (1 - t) * 0.14);
    ankleX = -0.24 * (1 - smoothstep(0.0, 0.45, t)) + 0.16 * smoothstep(0.55, 1.0, t);
  }
  return { thighX, kneeX, ankleX };
}

export function evaluateNaturalTargetPose(ctx = {}) {
  const loco = ctx.loco || null;
  const t         = loco ? loco.time : (ctx.t ?? ctx.time ?? 0);
  const phase     = loco ? loco.walkPhase : (ctx.phase ?? ctx.walkPhase ?? 0);
  const speed     = loco ? loco.smoothSpeed : (ctx.speed ?? 0);
  const posture   = ctx.posture ?? (ctx.lying ? 'lying' : (ctx.sitting ? 'sitting' : 'standing'));
  const greeting  = Boolean(ctx.greeting);
  const carrying  = Boolean(ctx.carrying);
  const interacting = Boolean(ctx.interacting);
  const lookYaw   = loco ? loco.lookYaw : (ctx.lookYaw ?? 0);
  const lookPitch = loco ? loco.lookPitch : (ctx.lookPitch ?? 0);
  const seed      = loco ? loco.seed : (ctx.seed ?? 0);
  const turnLean  = loco ? loco.turnLean : 0;
  const pitchLean = loco ? loco.pitchLean : 0;
  const slope     = loco ? loco.smoothSlope : 0;
  const angVel    = loco ? loco.smoothAngVel : 0;

  const p = createZeroPose();
  // Multi-frequency organic breathing & micro-life (never mechanical loop!)
  const breath   = Math.sin(t * 1.65 + seed) * 0.72 + Math.sin(t * 0.78 + seed * 1.9) * 0.28;
  const slowSway = Math.sin(t * 0.48 + seed * 2.3) * 0.70 + Math.sin(t * 0.23 + seed) * 0.30;
  const micro    = Math.sin(t * 1.12 + seed * 0.7);

  // Base relaxed arms-down angle from horizontal T-pose (~71 deg down, slight natural forward angle!)
  const baseDrop = 1.24;
  p.lClavZ = 0.08;
  p.rClavZ = 0.08;
  p.lArmDrop = baseDrop;
  p.rArmDrop = baseDrop;
  p.lArmFwd = 0.05;
  p.rArmFwd = 0.05;
  p.lElbowBend = 0.18;
  p.rElbowBend = 0.18;

  if (posture === 'sitting') {
    p.hipDY = -0.18;
    p.hipDZ = -0.02;
    p.pelvisPitch = 0.05;
    p.spinePitch = -0.04 + breath * 0.018;
    p.chestPitch = -0.03 + breath * 0.022;
    p.lThighX = 1.48;
    p.rThighX = 1.48;
    p.lThighZ = 0.06;
    p.rThighZ = 0.06;
    p.lKneeX = -1.42;
    p.rKneeX = -1.42;
    p.lAnkleX = -0.06;
    p.rAnkleX = -0.06;
    p.lArmDrop = 1.08;
    p.rArmDrop = 1.08;
    p.lArmFwd = 0.42;
    p.rArmFwd = 0.42;
    p.lElbowBend = 0.85;
    p.rElbowBend = 0.85;
    p.lArmTwist = 0.25;
    p.rArmTwist = 0.25;
    p.headYaw = clamp(lookYaw + Math.sin(t * 0.55 + seed) * 0.14, -0.75, 0.75);
    p.headPitch = clamp(lookPitch + Math.sin(t * 0.9) * 0.04, -0.30, 0.30);
    return p;
  }

  if (posture === 'lying') {
    const sleepBreath = Math.sin(t * 1.15 + seed);
    p.chestPitch = sleepBreath * 0.035;
    p.lArmDrop = 1.24;
    p.rArmDrop = 1.24;
    p.lElbowBend = 0.28;
    p.rElbowBend = 0.28;
    p.lThighZ = 0.04;
    p.rThighZ = 0.04;
    p.lKneeX = -0.08;
    p.rKneeX = -0.12;
    p.headYaw = 0.14;
    return p;
  }

  // Smooth locomotion blend factor (0 = pure idle, 1 = full natural walk)
  const walkAmt   = loco ? loco.gaitWeight : clamp(speed / 1.15, 0, 1);
  const runBoost  = clamp((speed - 1.45) / 1.35, 0, 0.48);
  const slopeLift = Math.max(0, slope);

  if (walkAmt > 0.005) {
    // === LAYER 1: AAA ASYMMETRIC BIOMECHANICAL HUMAN GAIT (60% Stance / 40% Swing) ===
    const twoPi = Math.PI * 2;
    const uL = (((phase / twoPi) % 1) + 1) % 1;
    const uR = (uL + 0.5) % 1;
    const s = Math.sin(phase);

    const strideAmp = (0.48 + runBoost * 0.34) * walkAmt;
    const leftLeg  = evalBiomechanicalLeg(uL, strideAmp, runBoost, slopeLift);
    const rightLeg = evalBiomechanicalLeg(uR, strideAmp, runBoost, slopeLift);

    // 1. Pelvis Center-of-Mass: double-frequency vertical bounce + lateral weight shift + pelvic list!
    p.hipDY = (Math.cos(phase * 2.0 - 0.35) * 0.022 - 0.012 - runBoost * 0.014) * walkAmt;
    p.hipDX = Math.cos(phase - 0.25) * 0.024 * walkAmt;
    p.pelvisYaw   = Math.cos(phase) * 0.12 * walkAmt;
    p.pelvisRoll  = Math.sin(phase) * 0.052 * walkAmt;
    p.pelvisPitch = (-0.035 - runBoost * 0.07) * walkAmt;

    // 2. Spine & Chest counter-rotation (cancels pelvic torque smoothly!)
    p.spineYaw   = -Math.cos(phase) * 0.085 * walkAmt;
    p.chestYaw   = -Math.cos(phase) * 0.135 * walkAmt;
    p.spineRoll  = -Math.sin(phase) * 0.034 * walkAmt;
    p.chestRoll  = -Math.sin(phase) * 0.028 * walkAmt;
    p.spinePitch = (-0.028 - runBoost * 0.045) * walkAmt + breath * 0.014;
    p.chestPitch = -0.018 * walkAmt + breath * 0.018;

    // 3. Asymmetric legs (zero foot-sliding, crisp knee lift, realistic ankle roll!)
    p.lThighX = leftLeg.thighX  * walkAmt;
    p.rThighX = rightLeg.thighX * walkAmt;
    p.lKneeX  = leftLeg.kneeX   * walkAmt;
    p.rKneeX  = rightLeg.kneeX  * walkAmt;
    p.lAnkleX = leftLeg.ankleX  * walkAmt;
    p.rAnkleX = rightLeg.ankleX * walkAmt;
    p.lThighZ = 0.02 * walkAmt;
    p.rThighZ = 0.02 * walkAmt;

    // 4. Opposing pendular arm swing with relaxed everyday elbow curve & physiological phase lag!
    const armPhase = phase - 0.22;
    const aC = Math.cos(armPhase);
    const armAmp = (0.34 + runBoost * 0.28) * walkAmt;
    p.lArmFwd = -0.02 - aC * armAmp;
    p.rArmFwd = -0.02 + aC * armAmp;
    p.lArmDrop = baseDrop - 0.03 * walkAmt;
    p.rArmDrop = baseDrop - 0.03 * walkAmt;
    p.lElbowBend = 0.14 + (0.09 + Math.max(0, -aC) * 0.24 + runBoost * 0.42) * walkAmt;
    p.rElbowBend = 0.14 + (0.09 + Math.max(0,  aC) * 0.24 + runBoost * 0.42) * walkAmt;
    p.lWristBend = -aC * 0.08 * walkAmt;
    p.rWristBend =  aC * 0.08 * walkAmt;
    p.lClavZ += -s * 0.022 * walkAmt;
    p.rClavZ +=  s * 0.022 * walkAmt;
  }

  // === LAYER 2: ALIVE BREATHING & WEIGHT-SHIFT IDLE ===
  const idleAmt = 1.0 - walkAmt;
  if (idleAmt > 0.005) {
    p.hipDX += slowSway * 0.020 * idleAmt;
    p.pelvisRoll += slowSway * 0.036 * idleAmt;
    p.spineRoll -= slowSway * 0.030 * idleAmt;
    p.chestPitch += breath * 0.028 * idleAmt;
    p.lClavZ += (0.02 - breath * 0.022) * idleAmt;
    p.rClavZ += (0.02 - breath * 0.022) * idleAmt;
    p.lArmDrop += (breath * 0.024 + micro * 0.016) * idleAmt;
    p.rArmDrop += (breath * 0.024 - micro * 0.016) * idleAmt;
    p.lElbowBend += (0.05 + micro * 0.04) * idleAmt;
    p.rElbowBend += (0.05 - micro * 0.04) * idleAmt;
    p.lKneeX -= Math.max(0, -slowSway) * 0.06 * idleAmt;
    p.rKneeX -= Math.max(0,  slowSway) * 0.06 * idleAmt;
  }

  // === LAYER 3: GTA-STYLE PROCEDURAL ADAPTATION (Turn Banking, Inertia Pitch, Slope) ===
  p.pelvisRoll += turnLean * 0.45;
  p.spineRoll  += turnLean * 0.55;
  p.chestRoll  += turnLean * 0.45;
  p.spinePitch += pitchLean * 0.55;
  p.chestPitch += pitchLean * 0.45;
  p.chestYaw   += clamp(lookYaw, -0.7, 0.7) * 0.16;

  // === LAYER 4: INDEPENDENT UPPER-BODY EXPRESSIVE OVERLAYS (Works seamlessly WHILE walking!) ===
  if (carrying) {
    const carryBob = Math.cos(phase * 2.0) * 0.04 * walkAmt;
    p.rClavZ = 0.04;
    p.rArmDrop = 0.96 + carryBob;
    p.rArmFwd = 0.46;
    p.rArmTwist = 0.25;
    p.rElbowBend = 1.05 + carryBob;
    p.rWristBend = 0.12;
  } else if (greeting) {
    const wave = Math.sin(t * 7.2);
    p.rClavZ = -0.18;
    p.rArmDrop = -0.22;
    p.rArmFwd = 0.22;
    p.rArmTwist = 1.38;
    p.rElbowBend = 1.32 + wave * 0.28;
    p.rWristBend = wave * 0.22;
    p.chestRoll += -0.04;
    p.headRoll += 0.07;
    p.headPitch += 0.04 + Math.sin(t * 2.8) * 0.03;
  } else if (interacting) {
    const reach = 0.5 + 0.5 * Math.sin(t * 3.2);
    p.spinePitch -= 0.09;
    p.chestPitch -= 0.07;
    p.rClavZ = -0.05;
    p.rArmDrop = 0.65 - reach * 0.18;
    p.rArmFwd = 0.72 + reach * 0.20;
    p.rElbowBend = 0.45 + reach * 0.22;
  }

  // === LAYER 5: HEAD STABILIZATION + LOOK-INTO-TURN + GAZE LOOK-AT ===
  const lookIntoTurn = clamp(-angVel * 0.14 * walkAmt, -0.35, 0.35);
  const idleGlance = (Math.sin(t * 0.58 + seed) * 0.12 + Math.sin(t * 0.21 + seed * 3.1) * 0.09) * idleAmt;
  p.headYaw = clamp(lookYaw + lookIntoTurn + idleGlance - (p.chestYaw * 0.55), -0.82, 0.82);
  p.headPitch = clamp(lookPitch + breath * 0.015 - pitchLean * 0.35, -0.34, 0.34);

  return p;
}

/**
 * Evaluates the same AAA asymmetric biomechanical walk + turn-lean + upper-body layering
 * for the secondary procedural single-mesh NPCs (Mateus & Kito in character_mesh.js)!
 */
export function evaluateSimpleRigPose(loco, opts = {}) {
  const sitting = Boolean(opts.sitting);
  const lying = Boolean(opts.lying);
  const holding = Boolean(opts.carrying);
  const reaching = Boolean(opts.interacting);
  const talking = Boolean(opts.greeting);
  const t = loco.time;
  const breath = Math.sin(t * 1.65 + loco.seed);

  const pose = {
    hipDY: 0, hipDZ: 0,
    pelvisYaw: 0, pelvisPitch: 0,
    spinePitch: breath * 0.016, spineYaw: 0,
    chestPitch: 0, chestYaw: 0,
    headPitch: clamp(loco.lookPitch, -0.30, 0.30),
    headYaw: clamp(loco.lookYaw, -0.72, 0.72),
    lUpperX: 0, lElbowX: 0.16, lSplayZ: 0,
    rUpperX: 0, rElbowX: 0.16, rSplayZ: 0,
    lThighX: 0, lKneeX: 0,
    rThighX: 0, rKneeX: 0,
  };

  if (sitting) {
    pose.hipDY = -0.35;
    pose.hipDZ = 0.06;
    pose.lThighX = 1.50; pose.lKneeX = -1.46;
    pose.rThighX = 1.50; pose.rKneeX = -1.46;
    pose.lUpperX = 0.42; pose.lElbowX = 0.74;
    pose.rUpperX = holding ? 0.62 : 0.42;
    pose.rElbowX = holding ? 0.86 : 0.74;
    return pose;
  }
  if (lying) {
    pose.lThighX = 0.04; pose.lKneeX = -0.06;
    pose.rThighX = 0.02; pose.rKneeX = -0.04;
    pose.lUpperX = 0.05; pose.lElbowX = 0.14;
    pose.rUpperX = 0.05; pose.rElbowX = 0.14;
    return pose;
  }

  const walkAmt = loco.gaitWeight;
  const runBoost = clamp((loco.smoothSpeed - 1.45) / 1.35, 0, 0.45);
  const slopeLift = Math.max(0, loco.smoothSlope);

  if (walkAmt > 0.005) {
    const twoPi = Math.PI * 2;
    const uL = (((loco.walkPhase / twoPi) % 1) + 1) % 1;
    const uR = (uL + 0.5) % 1;
    const strideAmp = (0.48 + runBoost * 0.30) * walkAmt;
    const L = evalBiomechanicalLeg(uL, strideAmp, runBoost, slopeLift);
    const R = evalBiomechanicalLeg(uR, strideAmp, runBoost, slopeLift);

    pose.hipDY = (Math.cos(loco.walkPhase * 2.0 - 0.35) * 0.022 + 0.012) * walkAmt;
    pose.pelvisYaw = Math.cos(loco.walkPhase) * 0.10 * walkAmt;
    pose.chestYaw  = -Math.cos(loco.walkPhase) * 0.14 * walkAmt;
    pose.spinePitch += loco.pitchLean * 0.6;

    pose.lThighX = L.thighX * walkAmt;
    pose.rThighX = R.thighX * walkAmt;
    pose.lKneeX  = L.kneeX  * walkAmt;
    pose.rKneeX  = R.kneeX  * walkAmt;

    const aC = Math.cos(loco.walkPhase - 0.22);
    pose.lUpperX = -0.02 - aC * 0.34 * walkAmt;
    pose.rUpperX = -0.02 + aC * 0.34 * walkAmt;
    pose.lElbowX = 0.14 + (0.09 + Math.max(0, -aC) * 0.24 + runBoost * 0.38) * walkAmt;
    pose.rElbowX = 0.14 + (0.09 + Math.max(0,  aC) * 0.24 + runBoost * 0.38) * walkAmt;
  }

  if (holding || reaching) {
    pose.rUpperX = 0.58;
    pose.rElbowX = 0.78;
  } else if (talking) {
    const wave = Math.sin(t * 6.4);
    pose.rUpperX = 0.82 + wave * 0.18;
    pose.rElbowX = 1.05 + wave * 0.22;
    pose.rSplayZ = 0.28;
  }
  pose.headYaw = clamp(loco.lookYaw - loco.smoothAngVel * 0.14 * walkAmt - pose.chestYaw * 0.5, -0.75, 0.75);
  return pose;
}

/**
 * Exponentially blends current smoothed pose toward target pose (framerate-independent!).
 */
export function blendPose(cur, target, dt, speed = 9.5) {
  const k = 1.0 - Math.exp(-Math.max(0.001, dt) * speed);
  for (const key of POSE_KEYS) {
    cur[key] = (cur[key] || 0) + ((target[key] || 0) - (cur[key] || 0)) * k;
  }
  return cur;
}

/**
 * Computes the 19-bone world matrices AND skinning matrices (world * invBind) for a T-pose rigged character!
 * Returns { world: Float32Array[19], skin: Float32Array(19*16) } ready for GPU uBoneMats uniform upload!
 */
export function computeRigSkinMatrices(joints, p) {
  const world = new Array(19);
  const skinFlat = new Float32Array(19 * 16);

  function child(pIdx, cIdx, rx = 0, ry = 0, rz = 0) {
    const pp = joints[pIdx], cp = joints[cIdx];
    let m = mat4.translate(cp[0] - pp[0], cp[1] - pp[1], cp[2] - pp[2]);
    if (ry) m = mat4.mul(m, mat4.rotateY(ry));
    if (rz) m = mat4.mul(m, mat4.rotateZ(rz));
    if (rx) m = mat4.mul(m, mat4.rotateX(rx));
    return mat4.mul(world[pIdx], m);
  }

  // 0: PELVIS
  let pelv = mat4.translate(
    joints[0][0] + (p.hipDX || 0),
    joints[0][1] + (p.hipDY || 0),
    joints[0][2] + (p.hipDZ || 0)
  );
  if (p.pelvisYaw)   pelv = mat4.mul(pelv, mat4.rotateY(p.pelvisYaw));
  if (p.pelvisRoll)  pelv = mat4.mul(pelv, mat4.rotateZ(p.pelvisRoll));
  if (p.pelvisPitch) pelv = mat4.mul(pelv, mat4.rotateX(p.pelvisPitch));
  world[0] = pelv;

  // 1..4: SPINE -> CHEST -> NECK -> HEAD
  world[1] = child(0, 1, p.spinePitch || 0, p.spineYaw || 0, p.spineRoll || 0);
  world[2] = child(1, 2, p.chestPitch || 0, p.chestYaw || 0, p.chestRoll || 0);
  world[3] = child(2, 3, (p.headPitch || 0) * 0.38, (p.headYaw || 0) * 0.38, (p.headRoll || 0) * 0.35);
  world[4] = child(3, 4, (p.headPitch || 0) * 0.62, (p.headYaw || 0) * 0.62, (p.headRoll || 0) * 0.65);

  // Shoulder helper for T-pose horizontal arms:
  // Local twist around bone axis (±X) -> drop/raise in frontal plane (Rz) -> swing forward/back in sagittal plane (Rx)!
  function shoulder(pIdx, cIdx, fwdX, dropZ, twistX) {
    const pp = joints[pIdx], cp = joints[cIdx];
    let m = mat4.translate(cp[0] - pp[0], cp[1] - pp[1], cp[2] - pp[2]);
    if (fwdX)   m = mat4.mul(m, mat4.rotateX(fwdX));
    if (dropZ)  m = mat4.mul(m, mat4.rotateZ(dropZ));
    if (twistX) m = mat4.mul(m, mat4.rotateX(twistX));
    return mat4.mul(world[pIdx], m);
  }

  // 5..8: LEFT ARM (extends along -X in T-pose!)
  //   +Z lowers -X arm downward; outer +X swings lowered arm forward (-Z); elbow -Y bends forearm forward (-Z)!
  world[5] = child(2, 5, (p.lArmFwd || 0) * 0.12, 0,  (p.lClavZ || 0));
  world[6] = shoulder(5, 6, (p.lArmFwd || 0),  (p.lArmDrop || 0), (p.lArmTwist || 0));
  world[7] = child(6, 7, 0, -(p.lElbowBend || 0), 0);
  world[8] = child(7, 8, 0, -(p.lWristBend || 0), 0);

  // 9..12: RIGHT ARM (extends along +X in T-pose!)
  //   -Z lowers +X arm downward; outer +X swings lowered arm forward (-Z); elbow +Y bends forearm forward (-Z)!
  world[9]  = child(2, 9,  (p.rArmFwd || 0) * 0.12, 0, -(p.rClavZ || 0));
  world[10] = shoulder(9, 10, (p.rArmFwd || 0), -(p.rArmDrop || 0), (p.rArmTwist || 0));
  world[11] = child(10, 11, 0, (p.rElbowBend || 0), 0);
  world[12] = child(11, 12, 0, (p.rWristBend || 0), 0);

  // 13..15: LEFT LEG
  world[13] = child(0, 13, p.lThighX || 0, 0, -(p.lThighZ || 0));
  world[14] = child(13, 14, p.lKneeX || 0, 0, 0);
  world[15] = child(14, 15, p.lAnkleX || 0, 0, 0);

  // 16..18: RIGHT LEG
  world[16] = child(0, 16, p.rThighX || 0, 0,  (p.rThighZ || 0));
  world[17] = child(16, 17, p.rKneeX || 0, 0, 0);
  world[18] = child(17, 18, p.rAnkleX || 0, 0, 0);

  for (let b = 0; b < 19; b++) {
    const sk = mat4.mul(world[b], mat4.translate(-joints[b][0], -joints[b][1], -joints[b][2]));
    skinFlat.set(sk, b * 16);
  }
  return { world, skinFlat };
}
