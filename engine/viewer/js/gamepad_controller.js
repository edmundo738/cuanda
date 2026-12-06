/**
 * CÚANDA ENGINE — Universal Multi-Controller, Gamepad & Joystick Input System
 * ============================================================================
 * Supports out-of-the-box:
 *   • Xbox (Series X|S, Xbox One, Xbox 360, Elite, XInput)        -> A / B / X / Y / LB / RB / LT / RT
 *   • PlayStation (DualSense PS5, Edge, DualShock 4, DualShock 3) -> ✕ / ○ / □ / △ / L1 / R1 / L2 / R2
 *   • Nintendo (Switch Pro, Joy-Con L+R, GameCube USB)            -> B / A / Y / X (auto face swap!)
 *   • Flight Sticks / Joysticks / HOTAS / Arcade Sticks           -> Twist Yaw, Throttle, POV Hat, Trigger
 *   • 8BitDo, Steam Deck, Backbone, Razer Kishi & Generic HID     -> Smart standard + raw fallback
 *   • On-Screen Virtual Twin-Stick Touch Controller               -> Mobile / Tablet / Mouse-Test mode
 *
 * Features:
 *   • Multi-controller (up to 4 pads simultaneously; active pad auto-detection or merged input)
 *   • Scaled Radial Deadzone + Exponential Look Response Curve (zero stick drift!)
 *   • Dual-Actuator Haptic Rumble presets (jump, land, punch, kick, roll, interact, push)
 *   • Dynamic Context Glyph Switching (HUD prompts adapt instantly to Xbox / PS / Switch / Joystick / KB)
 *   • Full Custom Button Remapping persisted in localStorage
 */

const STORAGE_KEY = 'cuanda_gamepad_config_v1';

export const CONTROLLER_PROFILES = {
  xbox: {
    id: 'xbox',
    label: 'Xbox (Series / One / 360)',
    shortLabel: 'Xbox',
    accent: '#22c55e',
    swapNintendoFace: false,
    isFlightStick: false,
    glyphs: {
      south: 'A', east: 'B', west: 'X', north: 'Y',
      lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT',
      select: 'View', start: 'Menu', l3: 'LS', r3: 'RS',
      dpadUp: 'D-Up', dpadDown: 'D-Down', dpadLeft: 'D-Left', dpadRight: 'D-Right',
      leftStick: 'LS', rightStick: 'RS',
    },
  },
  playstation: {
    id: 'playstation',
    label: 'PlayStation (DualSense / DualShock)',
    shortLabel: 'PlayStation',
    accent: '#38bdf8',
    swapNintendoFace: false,
    isFlightStick: false,
    glyphs: {
      south: '✕', east: '○', west: '□', north: '△',
      lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2',
      select: 'Share', start: 'Options', l3: 'L3', r3: 'R3',
      dpadUp: '↑', dpadDown: '↓', dpadLeft: '←', dpadRight: '→',
      leftStick: 'L-Stick', rightStick: 'R-Stick',
    },
  },
  nintendo: {
    id: 'nintendo',
    label: 'Nintendo (Switch Pro / Joy-Con)',
    shortLabel: 'Nintendo',
    accent: '#ef4444',
    swapNintendoFace: true,
    isFlightStick: false,
    glyphs: {
      south: 'B', east: 'A', west: 'Y', north: 'X',
      lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR',
      select: '−', start: '+', l3: 'L-Click', r3: 'R-Click',
      dpadUp: '↑', dpadDown: '↓', dpadLeft: '←', dpadRight: '→',
      leftStick: 'LS', rightStick: 'RS',
    },
  },
  joystick: {
    id: 'joystick',
    label: 'Joystick / Flight Stick / HOTAS / Arcade',
    shortLabel: 'Joystick',
    accent: '#f59e0b',
    swapNintendoFace: false,
    isFlightStick: true,
    glyphs: {
      south: 'Btn 2', east: 'Btn 3', west: 'Btn 4', north: 'Btn 5',
      lb: 'Btn 6', rb: 'Trigger', lt: 'Btn 7', rt: 'Throttle',
      select: 'Btn 9', start: 'Btn 10', l3: 'Btn 11', r3: 'Btn 12',
      dpadUp: 'Hat ↑', dpadDown: 'Hat ↓', dpadLeft: 'Hat ←', dpadRight: 'Hat →',
      leftStick: 'Stick XY', rightStick: 'Twist/Hat',
    },
  },
  generic: {
    id: 'generic',
    label: 'Generic Gamepad / 8BitDo / Steam / HID',
    shortLabel: 'Gamepad',
    accent: '#a855f7',
    swapNintendoFace: false,
    isFlightStick: false,
    glyphs: {
      south: 'B0', east: 'B1', west: 'B2', north: 'B3',
      lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2',
      select: 'Sel', start: 'Start', l3: 'L3', r3: 'R3',
      dpadUp: '↑', dpadDown: '↓', dpadLeft: '←', dpadRight: '→',
      leftStick: 'LS', rightStick: 'RS',
    },
  },
  touch: {
    id: 'touch',
    label: 'Joystick Virtual (Touch / Ecrã)',
    shortLabel: 'Virtual Stick',
    accent: '#14b8a6',
    swapNintendoFace: false,
    isFlightStick: false,
    glyphs: {
      south: 'Saltar', east: 'Rolar', west: 'Usar', north: 'Câmara',
      lb: 'Bloq', rb: 'Soco', lt: 'Chute', rt: 'Correr',
      select: 'Editor', start: 'Menu', l3: 'Sprint', r3: 'Agach',
      dpadUp: 'Acenar', dpadDown: 'Dançar', dpadLeft: 'Undo', dpadRight: 'Cheer',
      leftStick: 'V-LS', rightStick: 'V-RS',
    },
  },
  keyboard: {
    id: 'keyboard',
    label: 'Teclado + Rato',
    shortLabel: 'KB+Mouse',
    accent: '#94a3b8',
    swapNintendoFace: false,
    isFlightStick: false,
    glyphs: {
      south: 'Espaço', east: 'Z', west: 'E', north: 'V',
      lb: 'B', rb: 'F', lt: 'K', rt: 'Shift',
      select: 'F1', start: 'F7', l3: 'Shift', r3: 'C',
      dpadUp: 'G', dpadDown: 'H', dpadLeft: 'R', dpadRight: 'T',
      leftStick: 'WASD', rightStick: 'Mouse',
    },
  },
};

/** Default logical action -> standard gamepad button index (W3C Standard Gamepad layout). */
export const DEFAULT_BINDINGS = {
  jump:         0,  // A / ✕ / B(Switch)
  roll:         1,  // B / ○ / A(Switch)
  interact:     2,  // X / □ / Y(Switch)
  camera:       3,  // Y / △ / X(Switch)
  block:        4,  // LB / L1
  punch:        5,  // RB / R1
  kick:         6,  // LT / L2
  sprint:       7,  // RT / R2
  toggleEditor: 8,  // View / Share / Select
  toggleMenu:   9,  // Menu / Options / Start
  sprintToggle: 10, // L3
  crouch:       11, // R3
  wave:         12, // D-Pad Up
  dance:        13, // D-Pad Down
  undoOrReset:  14, // D-Pad Left
  cheer:        15, // D-Pad Right
};

export const ACTION_LABELS = {
  jump:         'Saltar / Subir',
  roll:         'Rolar / Esquivar',
  interact:     'Interagir / Pegar / Empurrar',
  camera:       'Trocar Câmara (3P/1P/Free)',
  block:        'Bloquear (Segurar)',
  punch:        'Socar (Punch)',
  kick:         'Chutar / Descer (FreeCam)',
  sprint:       'Correr / Subir (FreeCam)',
  toggleEditor: 'Abrir Editor 3D [F1]',
  toggleMenu:   'Central de Controles [F7]',
  sprintToggle: 'Alternar Corrida (L3)',
  crouch:       'Agachar (Crouch)',
  wave:         'Acenar (Wave)',
  dance:        'Dançar (Dance)',
  undoOrReset:  'Desfazer Sokoban / Repor',
  cheer:        'Celebrar (Cheer)',
};

const BUTTON_SLOT_BY_INDEX = [
  'south', 'east', 'west', 'north',
  'lb', 'rb', 'lt', 'rt',
  'select', 'start', 'l3', 'r3',
  'dpadUp', 'dpadDown', 'dpadLeft', 'dpadRight',
];

/**
 * Auto-detect controller hardware profile from Gamepad `id`, `mapping`, axis count & button count.
 * Recognizes USB VID/PID strings from Chrome, Firefox, Edge & Safari!
 */
export function detectControllerProfile(pad) {
  if (!pad) return CONTROLLER_PROFILES.generic;
  const raw = String(pad.id || '').toLowerCase();

  // Xbox FIRST (because "Xbox Wireless Controller" also contains the words "wireless controller"!):
  // Microsoft VID 045e, PDP 0e6f, PowerA 24c6, XInput, Xbox 360 / One / Series
  if (
    raw.includes('045e') ||
    raw.includes('0e6f') ||
    raw.includes('24c6') ||
    raw.includes('xbox') ||
    raw.includes('xinput') ||
    raw.includes('microsoft')
  ) {
    return CONTROLLER_PROFILES.xbox;
  }

  // PlayStation: Sony VID 054c, DualSense, DualShock 3/4/5, Sony "Wireless Controller"
  if (
    raw.includes('054c') ||
    raw.includes('dualsense') ||
    raw.includes('dualshock') ||
    raw.includes('playstation') ||
    raw.includes('ps5') ||
    raw.includes('ps4') ||
    raw.includes('ps3') ||
    raw.includes('wireless controller')
  ) {
    return CONTROLLER_PROFILES.playstation;
  }

  // Nintendo: VID 057e, Switch Pro, Joy-Con, GameCube
  if (
    raw.includes('057e') ||
    raw.includes('nintendo') ||
    raw.includes('pro controller') ||
    raw.includes('joy-con') ||
    raw.includes('joycon') ||
    raw.includes('gamecube')
  ) {
    return CONTROLLER_PROFILES.nintendo;
  }

  // Joysticks / Flight Sticks / HOTAS / Arcade Sticks
  if (
    raw.includes('hotas') ||
    raw.includes('flight') ||
    raw.includes('joystick') ||
    raw.includes('extreme 3d') ||
    raw.includes('thrustmaster') ||
    raw.includes('t.16000') ||
    raw.includes('warthog') ||
    raw.includes('saitek') ||
    raw.includes('vkb') ||
    raw.includes('virpil') ||
    raw.includes('arcade') ||
    raw.includes('fightstick') ||
    raw.includes('044f') ||
    (pad.mapping !== 'standard' && (pad.axes?.length || 0) >= 3 && (pad.buttons?.length || 0) <= 14)
  ) {
    return CONTROLLER_PROFILES.joystick;
  }

  return CONTROLLER_PROFILES.generic;
}

/**
 * Scaled Radial Deadzone + Optional Exponential Curve.
 * Guarantees 0.0 inside deadzone (eliminates stick drift) and smooth 0->1 ramp outside.
 */
export function applyRadialDeadzone(x, y, deadzone = 0.14, curve = 1.0) {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone || !Number.isFinite(mag)) return { x: 0, y: 0, mag: 0 };
  const clamped = Math.min(1.0, mag);
  const normalized = (clamped - deadzone) / Math.max(1e-4, 1.0 - deadzone);
  const curved = curve === 1.0 ? normalized : Math.pow(normalized, curve);
  const scale = curved / mag;
  return { x: x * scale, y: y * scale, mag: curved };
}

/** Normalize a raw browser Gamepad into standard buttons[0..16] + axes[lx, ly, rx, ry, lt, rt]. */
export function normalizeGamepadState(pad, profile) {
  const btns = pad.buttons || [];
  const axes = pad.axes || [];
  const btnVal = (i) => {
    const b = btns[i];
    if (!b) return 0;
    if (typeof b === 'number') return b;
    return b.pressed ? Math.max(1, b.value || 1) : (b.value || 0);
  };

  const outButtons = new Float32Array(17);
  let lx = 0, ly = 0, rx = 0, ry = 0, lt = 0, rt = 0;

  if (profile.isFlightStick) {
    // Flight Stick / Joystick / HOTAS mapping:
    // Axis 0/1 = main stick X/Y; Axis 2 or 5 = twist yaw (camera X); Axis 3 or 2 = throttle (sprint)
    lx = axes[0] || 0;
    ly = axes[1] || 0;
    const hasThrottle = axes.length >= 4;
    rx = hasThrottle ? (axes[2] || 0) : (axes[2] || 0);
    ry = axes.length >= 5 ? (axes[4] || 0) : 0;

    // POV Hat Switch (common axis 9 on DirectInput flight sticks, -1..+1)
    if (axes.length >= 10 && Math.abs(axes[9]) <= 1.05) {
      const hat = axes[9];
      if (hat > -1.05 && hat < 1.05) {
        const ang = (hat + 1) * Math.PI; // rough 8-way sector
        if (Math.abs(hat - (-1.0)) < 0.15) outButtons[12] = 1; // Up
        else if (Math.abs(hat - 0.14) < 0.18) outButtons[13] = 1; // Down
        else if (Math.abs(hat - (-0.43)) < 0.18) outButtons[15] = 1; // Right
        else if (Math.abs(hat - 0.71) < 0.18) outButtons[14] = 1; // Left
        else if (Math.abs(ang) > 0) { /* diagonal hat */ }
      }
    }

    // Throttle axis (usually +1 idle -> -1 full forward on Logitech/Thrustmaster)
    if (hasThrottle) {
      rt = Math.max(0, Math.min(1, (1.0 - (axes[3] || 0)) * 0.5));
    }

    // Map joystick buttons cleanly to standard Cúanda actions:
    // Btn 0 (Trigger) -> Punch (5), Btn 1 (Thumb) -> Jump (0), Btn 2 -> Roll (1), Btn 3 -> Interact (2), Btn 4 -> Camera (3)
    outButtons[5] = btnVal(0); // Trigger -> Punch
    outButtons[0] = btnVal(1); // Thumb -> Jump
    outButtons[1] = btnVal(2); // Roll
    outButtons[2] = btnVal(3); // Interact
    outButtons[3] = btnVal(4); // Camera
    outButtons[4] = btnVal(5); // Block
    outButtons[6] = btnVal(6); // Kick
    outButtons[7] = Math.max(rt, btnVal(7)); // Sprint
    outButtons[8] = btnVal(8);
    outButtons[9] = btnVal(9);
    outButtons[10] = btnVal(10);
    outButtons[11] = btnVal(11);
    lt = outButtons[6];
    rt = outButtons[7];
  } else if (pad.mapping !== 'standard' && profile.id === 'playstation' && btns.length >= 14) {
    // Raw Linux/macOS DualShock 4 / DualSense HID fallback when browser doesn't report 'standard'
    lx = axes[0] || 0;
    ly = axes[1] || 0;
    rx = axes[2] || 0;
    ry = axes[5] ?? axes[3] ?? 0;
    lt = axes[3] !== undefined && axes.length >= 6 ? (axes[3] + 1) * 0.5 : btnVal(6);
    rt = axes[4] !== undefined && axes.length >= 6 ? (axes[4] + 1) * 0.5 : btnVal(7);
    outButtons[0] = btnVal(1); // Cross
    outButtons[1] = btnVal(2); // Circle
    outButtons[2] = btnVal(0); // Square
    outButtons[3] = btnVal(3); // Triangle
    outButtons[4] = btnVal(4); // L1
    outButtons[5] = btnVal(5); // R1
    outButtons[6] = Math.max(lt, btnVal(6));
    outButtons[7] = Math.max(rt, btnVal(7));
    outButtons[8] = btnVal(8);
    outButtons[9] = btnVal(9);
    outButtons[10] = btnVal(10);
    outButtons[11] = btnVal(11);
    outButtons[16] = btnVal(13); // Touchpad click
  } else {
    // Standard W3C Gamepad layout (Xbox, DualSense/DS4 standard, Switch Pro standard, 8BitDo, Steam, etc.)
    lx = axes[0] || 0;
    ly = axes[1] || 0;
    rx = axes[2] || 0;
    ry = axes[3] || 0;
    for (let i = 0; i < Math.min(17, btns.length); i++) outButtons[i] = btnVal(i);

    // Nintendo Switch physical layout swap so bottom button = Jump, right = Roll, left = Interact, top = Camera
    if (profile.swapNintendoFace) {
      const b0 = outButtons[0], b1 = outButtons[1], b2 = outButtons[2], b3 = outButtons[3];
      outButtons[0] = b1; // Physical B (bottom) -> south
      outButtons[1] = b0; // Physical A (right)  -> east
      outButtons[2] = b3; // Physical Y (left)   -> west
      outButtons[3] = b2; // Physical X (top)    -> north
    }

    lt = outButtons[6];
    rt = outButtons[7];
  }

  return { buttons: outButtons, lx, ly, rx, ry, lt, rt };
}

/** Haptic rumble presets (dual-actuator: weakMagnitude = high freq, strongMagnitude = low freq). */
export const HAPTIC_PRESETS = {
  jump:     { duration: 65,  weak: 0.25, strong: 0.10 },
  land:     { duration: 95,  weak: 0.20, strong: 0.45 },
  punch:    { duration: 120, weak: 0.70, strong: 0.85 },
  kick:     { duration: 140, weak: 0.65, strong: 0.95 },
  roll:     { duration: 85,  weak: 0.35, strong: 0.25 },
  interact: { duration: 45,  weak: 0.30, strong: 0.05 },
  push:     { duration: 60,  weak: 0.14, strong: 0.22 },
  test:     { duration: 280, weak: 0.75, strong: 0.85 },
};

/**
 * Create the Cúanda Universal Controller / Gamepad / Joystick Manager.
 */
export function createGamepadController(opts = {}) {
  const defaultCfg = {
    enabled: true,
    deadzoneLeft: 0.14,
    deadzoneRight: 0.15,
    lookSensX: 2.65,
    lookSensY: 1.95,
    lookCurve: 1.65,
    invertY: false,
    invertX: false,
    vibrationEnabled: true,
    vibrationStrength: 0.85,
    profileOverride: 'auto', // 'auto' | 'xbox' | 'playstation' | 'nintendo' | 'joystick' | 'generic'
    mergeAllPads: true,      // Combine input from up to 4 connected pads or lock to preferredPadIndex
    preferredPadIndex: 0,
    nintendoAutoSwap: true,
    virtualTouchEnabled: false,
    bindings: { ...DEFAULT_BINDINGS },
  };

  let config = { ...defaultCfg, bindings: { ...DEFAULT_BINDINGS } };
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        config = {
          ...defaultCfg,
          ...parsed,
          bindings: { ...DEFAULT_BINDINGS, ...(parsed.bindings || {}) },
        };
      }
    }
  } catch (_) {}

  function saveConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      }
    } catch (_) {}
  }

  // Runtime state
  let connectedPads = []; // [{ index, id, mapping, profile, axesCount, buttonsCount, hasRumble }]
  let activeInputMode = 'keyboard'; // 'keyboard' | 'xbox' | 'playstation' | 'nintendo' | 'joystick' | 'generic' | 'touch'
  let activePadIndex = -1;
  let sprintToggled = false;
  let lastRumbleAt = 0;

  // Previous frame button states for rising/falling edge detection (per logical action)
  const prevActionDown = {};
  const actionDown = {};
  const actionPressed = {};
  const actionReleased = {};

  // Remapping capture state
  let listeningAction = null;
  let onRemapComplete = null;
  let prevRawButtonsForRemap = new Float32Array(17);

  // Virtual Touch / On-Screen Joystick state (fed by Touch UI or tests)
  const virtualState = {
    lx: 0, ly: 0, rx: 0, ry: 0,
    buttons: new Float32Array(17),
  };

  // Live telemetry snapshot for [F7] diagnostics UI
  const telemetry = {
    lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0,
    rawLx: 0, rawLy: 0, rawRx: 0, rawRy: 0,
    buttons: new Float32Array(17),
    moveForward: 0,
    moveRight: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
  };

  const listeners = new Set();
  function emitChange(eventType, detail = {}) {
    for (const fn of listeners) {
      try { fn(eventType, detail); } catch (_) {}
    }
  }

  // Browser connect / disconnect events
  const onConnect = (ev) => {
    const gp = ev.gamepad;
    const prof = detectControllerProfile(gp);
    activeInputMode = config.profileOverride !== 'auto' ? config.profileOverride : prof.id;
    activePadIndex = gp.index;
    refreshConnectedList();
    emitChange('connected', { index: gp.index, id: gp.id, profile: prof });
  };
  const onDisconnect = (ev) => {
    const gp = ev.gamepad;
    refreshConnectedList();
    if (connectedPads.length === 0 && !config.virtualTouchEnabled) {
      activeInputMode = 'keyboard';
      activePadIndex = -1;
    }
    emitChange('disconnected', { index: gp.index, id: gp.id });
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);
  }

  function getBrowserGamepads() {
    if (typeof opts.getGamepads === 'function') return opts.getGamepads() || [];
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      return Array.from(navigator.getGamepads() || []);
    }
    return [];
  }

  function resolveProfile(pad) {
    const detected = detectControllerProfile(pad);
    const prof = config.profileOverride !== 'auto' && CONTROLLER_PROFILES[config.profileOverride]
      ? CONTROLLER_PROFILES[config.profileOverride]
      : detected;
    if (prof.id === 'nintendo' && !config.nintendoAutoSwap) {
      return { ...prof, swapNintendoFace: false };
    }
    return prof;
  }

  function refreshConnectedList(rawPads = null) {
    const list = rawPads || getBrowserGamepads();
    connectedPads = [];
    for (let i = 0; i < Math.min(4, list.length); i++) {
      const p = list[i];
      if (!p || p.connected === false) continue;
      const profile = resolveProfile(p);
      connectedPads.push({
        index: p.index ?? i,
        id: p.id || `Controller #${i + 1}`,
        mapping: p.mapping || 'raw',
        profile,
        axesCount: p.axes?.length || 0,
        buttonsCount: p.buttons?.length || 0,
        hasRumble: Boolean(p.vibrationActuator || (p.hapticActuators && p.hapticActuators.length > 0)),
      });
    }
    return connectedPads;
  }

  /** Trigger dual-actuator haptic vibration on the active controller(s). */
  function rumble(presetOrOpts = 'interact', intensityScale = 1.0) {
    if (!config.enabled || !config.vibrationEnabled) return false;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastRumbleAt < 35 && presetOrOpts === 'push') return false;
    lastRumbleAt = now;

    const p = typeof presetOrOpts === 'string'
      ? (HAPTIC_PRESETS[presetOrOpts] || HAPTIC_PRESETS.interact)
      : presetOrOpts;
    const gain = Math.max(0, Math.min(1, config.vibrationStrength * intensityScale));
    if (gain <= 0.01) return false;

    const duration = Math.max(20, Math.min(1200, p.duration || 80));
    const weakMagnitude = Math.min(1, (p.weak ?? 0.3) * gain);
    const strongMagnitude = Math.min(1, (p.strong ?? 0.3) * gain);

    const pads = getBrowserGamepads();
    let fired = false;
    for (const gp of pads) {
      if (!gp || gp.connected === false) continue;
      if (!config.mergeAllPads && gp.index !== config.preferredPadIndex) continue;
      try {
        if (gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function') {
          gp.vibrationActuator.playEffect(gp.vibrationActuator.type || 'dual-rumble', {
            startDelay: 0,
            duration,
            weakMagnitude,
            strongMagnitude,
          }).catch?.(() => {});
          fired = true;
        } else if (gp.hapticActuators && gp.hapticActuators[0] && typeof gp.hapticActuators[0].pulse === 'function') {
          gp.hapticActuators[0].pulse(Math.max(weakMagnitude, strongMagnitude), duration);
          fired = true;
        }
      } catch (_) {}
    }
    return fired;
  }

  /** Notify manager that keyboard/mouse was used so HUD prompts switch back seamlessly. */
  function notifyKeyboardMouseActivity() {
    if (activeInputMode !== 'keyboard' && !config.virtualTouchEnabled) {
      activeInputMode = 'keyboard';
      emitChange('mode', { mode: activeInputMode });
    }
  }

  /** Get the active controller profile for rendering dynamic HUD glyphs. */
  function getActiveProfile() {
    if (config.profileOverride !== 'auto' && CONTROLLER_PROFILES[config.profileOverride]) {
      return CONTROLLER_PROFILES[config.profileOverride];
    }
    return CONTROLLER_PROFILES[activeInputMode] || CONTROLLER_PROFILES.keyboard;
  }

  /** Return human-friendly glyph label for a logical action (e.g. 'interact' -> '□' on PS, 'X' on Xbox, 'E' on KB). */
  function getActionGlyph(action) {
    const prof = getActiveProfile();
    if (prof.id === 'keyboard') {
      const idx = DEFAULT_BINDINGS[action];
      const slot = BUTTON_SLOT_BY_INDEX[idx];
      return prof.glyphs[slot] || '?';
    }
    const idx = config.bindings[action] ?? DEFAULT_BINDINGS[action] ?? 0;
    const slot = BUTTON_SLOT_BY_INDEX[idx];
    return (slot && prof.glyphs[slot]) ? prof.glyphs[slot] : `Btn ${idx}`;
  }

  /** Rewrite keyboard prompts like "[E] Abrir Porta" into active controller glyphs "[□] Abrir Porta" / "[X] Abrir Porta". */
  function formatPromptText(text) {
    if (!text) return '';
    const prof = getActiveProfile();
    if (prof.id === 'keyboard') return text;
    const tokenMap = {
      e: 'interact',
      'espaço': 'jump',
      space: 'jump',
      z: 'roll',
      c: 'crouch',
      f: 'punch',
      b: 'block',
      v: 'camera',
      g: 'wave',
      backspace: 'undoOrReset',
      r: 'undoOrReset',
    };
    return String(text).replace(/\[(E|Espaço|Space|Z|C|F|B|V|G|Backspace|R)\]/gi, (match, key) => {
      const act = tokenMap[String(key).toLowerCase()];
      return act ? `[${getActionGlyph(act)}]` : match;
    });
  }

  /** Start interactive button remapping for a logical action. */
  function startRemap(action, callback) {
    if (!(action in DEFAULT_BINDINGS)) return false;
    listeningAction = action;
    onRemapComplete = callback || null;
    prevRawButtonsForRemap.set(telemetry.buttons);
    emitChange('remap_start', { action });
    return true;
  }

  function cancelRemap() {
    listeningAction = null;
    onRemapComplete = null;
    emitChange('remap_cancel', {});
  }

  function resetBindings() {
    config.bindings = { ...DEFAULT_BINDINGS };
    saveConfig();
    emitChange('config', { config });
  }

  function updateConfig(patch) {
    if (!patch) return;
    if (patch.bindings) {
      config.bindings = { ...config.bindings, ...patch.bindings };
      const { bindings: _b, ...rest } = patch;
      Object.assign(config, rest);
    } else {
      Object.assign(config, patch);
    }
    saveConfig();
    emitChange('config', { config });
  }

  /** Feed Virtual On-Screen Twin-Stick Touch state. */
  function setVirtualStick(side, x, y) {
    const cx = Math.max(-1, Math.min(1, Number(x) || 0));
    const cy = Math.max(-1, Math.min(1, Number(y) || 0));
    if (side === 'left') { virtualState.lx = cx; virtualState.ly = cy; }
    else { virtualState.rx = cx; virtualState.ry = cy; }
    if (Math.hypot(cx, cy) > 0.08) activeInputMode = 'touch';
  }

  function setVirtualButton(btnIndex, pressed) {
    if (btnIndex >= 0 && btnIndex < virtualState.buttons.length) {
      virtualState.buttons[btnIndex] = pressed ? 1 : 0;
      if (pressed) activeInputMode = 'touch';
    }
  }

  /**
   * Poll all connected controllers + virtual touch stick for the current frame.
   * Returns an engine-ready frame input packet:
   *   { connectedCount, activeMode, moveForward, moveRight, moveUp, lookYawDelta, lookPitchDelta,
   *     sprint, sprintIntensity, block, pressed:{...}, held:{...}, released:{...}, telemetry }
   */
  function poll(dt = 1 / 60, overridePads = null) {
    const rawPads = overridePads || getBrowserGamepads();
    refreshConnectedList(rawPads);

    const combinedBtns = new Float32Array(17);
    let bestLx = 0, bestLy = 0, bestRx = 0, bestRy = 0, bestLt = 0, bestRt = 0;

    if (config.enabled) {
      for (let i = 0; i < Math.min(4, rawPads.length); i++) {
        const gp = rawPads[i];
        if (!gp || gp.connected === false) continue;
        if (!config.mergeAllPads && (gp.index ?? i) !== config.preferredPadIndex) continue;

        const prof = resolveProfile(gp);
        const norm = normalizeGamepadState(gp, prof);

        // Detect live activity on this pad to auto-switch HUD glyphs!
        let activeOnThisPad = Math.hypot(norm.lx, norm.ly) > config.deadzoneLeft + 0.08 ||
                              Math.hypot(norm.rx, norm.ry) > config.deadzoneRight + 0.08;
        for (let b = 0; b < 17; b++) {
          if (norm.buttons[b] > 0.35) activeOnThisPad = true;
          if (norm.buttons[b] > combinedBtns[b]) combinedBtns[b] = norm.buttons[b];
        }
        if (Math.hypot(norm.lx, norm.ly) > Math.hypot(bestLx, bestLy)) { bestLx = norm.lx; bestLy = norm.ly; }
        if (Math.hypot(norm.rx, norm.ry) > Math.hypot(bestRx, bestRy)) { bestRx = norm.rx; bestRy = norm.ry; }
        if (norm.lt > bestLt) bestLt = norm.lt;
        if (norm.rt > bestRt) bestRt = norm.rt;

        if (activeOnThisPad) {
          const nextMode = config.profileOverride !== 'auto' ? config.profileOverride : prof.id;
          if (activeInputMode !== nextMode) {
            activeInputMode = nextMode;
            emitChange('mode', { mode: activeInputMode });
          }
          activePadIndex = gp.index ?? i;
        }
      }
    }

    // Merge On-Screen Virtual Twin-Stick Controller
    if (config.virtualTouchEnabled) {
      if (Math.hypot(virtualState.lx, virtualState.ly) > Math.hypot(bestLx, bestLy)) {
        bestLx = virtualState.lx; bestLy = virtualState.ly;
      }
      if (Math.hypot(virtualState.rx, virtualState.ry) > Math.hypot(bestRx, bestRy)) {
        bestRx = virtualState.rx; bestRy = virtualState.ry;
      }
      for (let b = 0; b < 17; b++) {
        if (virtualState.buttons[b] > combinedBtns[b]) combinedBtns[b] = virtualState.buttons[b];
      }
      if (virtualState.buttons[6] > bestLt) bestLt = virtualState.buttons[6];
      if (virtualState.buttons[7] > bestRt) bestRt = virtualState.buttons[7];
    }

    // Interactive Remapping capture mode
    if (listeningAction) {
      for (let b = 0; b < 16; b++) {
        if (combinedBtns[b] > 0.65 && prevRawButtonsForRemap[b] <= 0.65) {
          config.bindings[listeningAction] = b;
          const doneAct = listeningAction;
          listeningAction = null;
          saveConfig();
          emitChange('remap_done', { action: doneAct, buttonIndex: b });
          if (onRemapComplete) {
            const cb = onRemapComplete;
            onRemapComplete = null;
            cb(doneAct, b);
          }
          break;
        }
      }
      prevRawButtonsForRemap.set(combinedBtns);
    }

    // Apply Scaled Radial Deadzones & Look Response Curve
    const ls = applyRadialDeadzone(bestLx, bestLy, config.deadzoneLeft, 1.15);
    const rs = applyRadialDeadzone(bestRx, bestRy, config.deadzoneRight, config.lookCurve);

    // Evaluate all logical actions (pressed / held / released)
    for (const act of Object.keys(DEFAULT_BINDINGS)) {
      const idx = config.bindings[act] ?? DEFAULT_BINDINGS[act];
      const down = (combinedBtns[idx] || 0) > 0.42;
      actionPressed[act] = down && !prevActionDown[act];
      actionReleased[act] = !down && Boolean(prevActionDown[act]);
      actionDown[act] = down;
      prevActionDown[act] = down;
    }

    if (actionPressed.sprintToggle) sprintToggled = !sprintToggled;
    if (ls.mag < 0.08) sprintToggled = false;

    const moveRight = ls.x;
    const moveForward = -ls.y; // Stick Up (-Y) = Move Forward (+1)
    const lookYawDelta = rs.x * config.lookSensX * dt * (config.invertX ? -1 : 1);
    const lookPitchDelta = -rs.y * config.lookSensY * dt * (config.invertY ? -1 : 1);
    const moveUp = (bestRt > 0.15 ? bestRt : 0) - (bestLt > 0.15 ? bestLt : 0);
    const sprint = Boolean(actionDown.sprint || sprintToggled || bestRt > 0.35);

    // Save telemetry for live diagnostics panel
    telemetry.rawLx = bestLx; telemetry.rawLy = bestLy;
    telemetry.rawRx = bestRx; telemetry.rawRy = bestRy;
    telemetry.lx = ls.x; telemetry.ly = ls.y;
    telemetry.rx = rs.x; telemetry.ry = rs.y;
    telemetry.lt = bestLt; telemetry.rt = bestRt;
    telemetry.buttons.set(combinedBtns);
    telemetry.moveForward = moveForward;
    telemetry.moveRight = moveRight;
    telemetry.lookDeltaX = lookYawDelta;
    telemetry.lookDeltaY = lookPitchDelta;

    return {
      connectedCount: connectedPads.length,
      activeMode: activeInputMode,
      activePadIndex,
      moveForward,
      moveRight,
      moveUp,
      lookYawDelta,
      lookPitchDelta,
      sprint,
      sprintIntensity: Math.max(bestRt, sprintToggled ? 1.0 : 0),
      block: Boolean(actionDown.block),
      pressed: { ...actionPressed },
      held: { ...actionDown },
      released: { ...actionReleased },
      telemetry,
    };
  }

  function destroy() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
    }
  }

  return {
    poll,
    rumble,
    notifyKeyboardMouseActivity,
    getActiveProfile,
    getActionGlyph,
    formatPromptText,
    getConnectedPads: () => connectedPads.slice(),
    getConfig: () => ({ ...config, bindings: { ...config.bindings } }),
    updateConfig,
    startRemap,
    cancelRemap,
    resetBindings,
    isListeningRemap: () => listeningAction,
    setVirtualStick,
    setVirtualButton,
    getTelemetry: () => telemetry,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    destroy,
  };
}
