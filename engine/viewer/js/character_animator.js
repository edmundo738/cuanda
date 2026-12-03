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
export function evaluateNaturalTargetPose(ctx) {
  const {
    t = 0,
    phase = 0,
    speed = 0,          // m/s (0 = idle, ~1.2 = walk, ~2.4 = jog)
    posture = 'standing', // 'standing' | 'sitting' | 'lying'
    greeting = false,
    carrying = false,
    interacting = false,
    lookYaw = 0,        // desired head look-at yaw relative to body (-0.85..+0.85)
    lookPitch = 0,      // desired head pitch (-0.35..+0.35)
    seed = 0,
  } = ctx;

  const p = createZeroPose();
  const breath = Math.sin(t * 1.9 + seed);
  const slowSway = Math.sin(t * 0.72 + seed * 1.7);
  const micro = Math.sin(t * 1.25 + seed * 2.3);

  // Base relaxed arms-down angle from horizontal T-pose (~71 deg down, slight natural forward angle!)
  const baseDrop = 1.24; // ~71 deg down from horizontal -> natural relaxed A-pose beside shorts!
  p.lClavZ = 0.08;
  p.rClavZ = 0.08;
  p.lArmDrop = baseDrop;
  p.rArmDrop = baseDrop;
  p.lArmFwd = 0.05;
  p.rArmFwd = 0.05;
  p.lElbowBend = 0.18; // slight relaxed physiological elbow curl!
  p.rElbowBend = 0.18;

  if (posture === 'sitting') {
    // Natural seated pose on Chair_01 (90-deg hips & knees, relaxed forearms resting forward)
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
    // Relaxed arms resting over lap
    p.lArmDrop = 1.08;
    p.rArmDrop = 1.08;
    p.lArmFwd = 0.42;
    p.rArmFwd = 0.42;
    p.lElbowBend = 0.85;
    p.rElbowBend = 0.85;
    p.lArmTwist = 0.25;
    p.rArmTwist = 0.25;
    // Subtle attentive head movement while seated
    p.headYaw = Math.max(-0.75, Math.min(0.75, lookYaw + Math.sin(t * 0.55 + seed) * 0.14));
    p.headPitch = Math.max(-0.30, Math.min(0.30, lookPitch + Math.sin(t * 0.9) * 0.04));
    return p;
  }

  if (posture === 'lying') {
    // Relaxed sleeping pose with slow calm breathing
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

  // Locomotion blend factor (0 = pure idle, 1 = full natural walk)
  const walkAmt = Math.max(0, Math.min(1, speed / 1.15));
  const runBoost = Math.max(0, Math.min(0.45, (speed - 1.35) / 1.4));

  if (walkAmt > 0.01) {
    // === BIOMECHANICAL NATURAL HUMAN WALK / JOG CYCLE ===
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    const s2 = Math.sin(phase * 2.0);
    const c2 = Math.cos(phase * 2.0);

    const strideAmp = (0.50 + runBoost * 0.35) * walkAmt;

    // 1. Pelvis translation & 3-axis gait oscillation (vertical bob + lateral weight shift!)
    p.hipDY = (-Math.abs(s) * 0.028 + 0.014) * walkAmt;
    p.hipDX = c * 0.022 * walkAmt;
    p.pelvisYaw = s * 0.13 * walkAmt;        // pelvis rotates forward with advancing leg
    p.pelvisRoll = -c * 0.055 * walkAmt;     // Trendelenburg hip drop on swing side
    p.pelvisPitch = (-0.04 - runBoost * 0.08) * walkAmt;

    // 2. Spine & Chest counter-rotation (natural human torque balance!)
    p.spineYaw = -s * 0.09 * walkAmt;
    p.chestYaw = -s * 0.14 * walkAmt;
    p.spineRoll = c * 0.035 * walkAmt;
    p.chestRoll = c * 0.03 * walkAmt;
    p.spinePitch = (-0.03 - runBoost * 0.05) * walkAmt + breath * 0.015;
    p.chestPitch = -0.02 * walkAmt + breath * 0.02;

    // 3. Asymmetric biomechanical legs (straighter stance leg, smooth high knee clearance on swing!)
    const lSwing = s;
    const rSwing = -s;
    p.lThighX = (lSwing * strideAmp + 0.06 * walkAmt);
    p.rThighX = (rSwing * strideAmp + 0.06 * walkAmt);

    // Knee bends strongly during swing phase (when cos(phase) < 0 for L, > 0 for R) + gentle cushion on heel-strike!
    const lSwingLift = Math.max(0, -c);
    const rSwingLift = Math.max(0,  c);
    const lHeelCush  = Math.max(0,  s) * 0.14;
    const rHeelCush  = Math.max(0, -s) * 0.14;
    p.lKneeX = -(lSwingLift * (0.78 + runBoost * 0.45) + lHeelCush + 0.06) * walkAmt;
    p.rKneeX = -(rSwingLift * (0.78 + runBoost * 0.45) + rHeelCush + 0.06) * walkAmt;

    // Ankle dorsiflexion on heel-strike & plantarflexion on toe-off!
    p.lAnkleX = (s * 0.16 - lSwingLift * 0.14) * walkAmt;
    p.rAnkleX = (-s * 0.16 - rSwingLift * 0.14) * walkAmt;

    // 4. Opposing natural arm swing with phase-delayed elbow flex!
    const armAmp = (0.44 + runBoost * 0.25) * walkAmt;
    p.lArmFwd = 0.06 - s * armAmp;
    p.rArmFwd = 0.06 + s * armAmp;
    p.lArmDrop = baseDrop - 0.04 * walkAmt;
    p.rArmDrop = baseDrop - 0.04 * walkAmt;
    // Elbow bends more when swinging forward, relaxes slightly on backswing!
    p.lElbowBend = 0.20 + (0.28 + Math.max(0, -s) * 0.36 + runBoost * 0.35) * walkAmt;
    p.rElbowBend = 0.20 + (0.28 + Math.max(0,  s) * 0.36 + runBoost * 0.35) * walkAmt;
    p.lWristBend = -s * 0.08 * walkAmt;
    p.rWristBend =  s * 0.08 * walkAmt;
  }

  // === ALIVE BREATHING & WEIGHT-SHIFT IDLE (Blends out smoothly as walkAmt -> 1) ===
  const idleAmt = 1.0 - walkAmt;
  if (idleAmt > 0.01) {
    p.hipDX += slowSway * 0.018 * idleAmt;
    p.pelvisRoll += slowSway * 0.032 * idleAmt;
    p.spineRoll -= slowSway * 0.026 * idleAmt;
    p.chestPitch += breath * 0.026 * idleAmt;
    p.lClavZ += (0.02 - breath * 0.022) * idleAmt;
    p.rClavZ += (0.02 - breath * 0.022) * idleAmt;
    p.lArmDrop += (breath * 0.025 + micro * 0.018) * idleAmt;
    p.rArmDrop += (breath * 0.025 - micro * 0.018) * idleAmt;
    p.lElbowBend += (0.05 + micro * 0.04) * idleAmt;
    p.rElbowBend += (0.05 - micro * 0.04) * idleAmt;
    // Slight relaxed stance knee softness
    p.lKneeX -= Math.max(0, -slowSway) * 0.05 * idleAmt;
    p.rKneeX -= Math.max(0,  slowSway) * 0.05 * idleAmt;
  }

  // === EXPRESSIVE OVERLAYS (Carry, Greeting Wave, Interact Reach) ===
  if (carrying) {
    // Natural right-hand carrying hold in front of waist/hip!
    p.rClavZ = 0.04;
    p.rArmDrop = 0.96;
    p.rArmFwd = 0.44;
    p.rArmTwist = 0.25;
    p.rElbowBend = 1.05;
    p.rWristBend = 0.12;
  } else if (greeting) {
    // Friendly expressive wave at player (upper arm lifted + rotated outward so forearm waves UPWARD, palm facing player!)
    const wave = Math.sin(t * 7.2);
    p.rClavZ = -0.18;           // shoulder elevates naturally!
    p.rArmDrop = -0.22;         // lifts upper arm slightly above horizontal
    p.rArmFwd = 0.22;           // slightly forward toward player
    p.rArmTwist = 1.38;         // rotates elbow hinge plane from -Z to +Y so forearm points UP!
    p.rElbowBend = 1.32 + wave * 0.28;
    p.rWristBend = wave * 0.22;
    p.chestRoll += -0.05;
    p.headRoll += 0.08;
    p.headPitch += 0.05 + Math.sin(t * 2.8) * 0.04;
  } else if (interacting) {
    // Smooth forward reach toward table / radio / chest
    const reach = 0.5 + 0.5 * Math.sin(t * 3.2);
    p.spinePitch -= 0.10;
    p.chestPitch -= 0.08;
    p.rClavZ = -0.05;
    p.rArmDrop = 0.65 - reach * 0.18;
    p.rArmFwd = 0.72 + reach * 0.20;
    p.rElbowBend = 0.45 + reach * 0.22;
  }

  // Natural head counter-stabilization + smooth gaze look-at
  const glance = Math.sin(t * 0.62 + seed) * 0.12 * idleAmt;
  p.headYaw = Math.max(-0.82, Math.min(0.82, lookYaw + glance - (p.chestYaw * 0.55)));
  p.headPitch = Math.max(-0.34, Math.min(0.34, lookPitch + breath * 0.015));

  return p;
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
