/**
 * CÚANDA ENGINE — Universal Multi-Controller, Gamepad & Joystick Test Suite
 * =========================================================================
 * Verifies Xbox, PlayStation (DualSense/DualShock), Nintendo Switch, Flight Stick / HOTAS /
 * Joystick, Generic HID, Virtual Touch Twin-Stick, Dual-Rumble Haptics, Live Remapping,
 * Scaled Radial Deadzone, Dynamic HUD Glyphs, and Live HTTP 200 serving.
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import {
  CONTROLLER_PROFILES,
  detectControllerProfile,
  applyRadialDeadzone,
  createGamepadController,
} from '../../engine/viewer/js/gamepad_controller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
function check(id, cond, msg) {
  if (cond) { pass++; console.log(`  [PASS] ${id}: ${msg}`); }
  else { fail++; console.error(`  [FAIL] ${id}: ${msg}`); }
}

function makeMockPad({ id, index = 0, mapping = 'standard', axes = [0, 0, 0, 0], pressed = {}, values = {}, rumbleLog = null }) {
  const buttons = [];
  for (let i = 0; i < 17; i++) {
    const v = values[i] !== undefined ? values[i] : (pressed[i] ? 1.0 : 0.0);
    buttons.push({ pressed: v > 0.5, touched: v > 0.1, value: v });
  }
  const pad = { id, index, connected: true, mapping, axes, buttons };
  if (rumbleLog) {
    pad.vibrationActuator = {
      type: 'dual-rumble',
      playEffect: (type, params) => {
        rumbleLog.push({ type, ...params });
        return Promise.resolve('complete');
      },
    };
  }
  return pad;
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: 8080, path: urlPath, timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

console.log('\n=== CÚANDA UNIVERSAL MULTI-CONTROLLER & JOYSTICK TEST SUITE ===');

// GP-01: Hardware Profile Auto-Detection across all 6 controller families
{
  const pXbox = detectControllerProfile({ id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b12)', mapping: 'standard' });
  const pPS5  = detectControllerProfile({ id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', mapping: 'standard' });
  const pPS4  = detectControllerProfile({ id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', mapping: 'standard' });
  const pNin  = detectControllerProfile({ id: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', mapping: 'standard' });
  const pJoy  = detectControllerProfile({ id: 'Logitech Extreme 3D Pro (Vendor: 046d Product: c215)', mapping: '', axes: [0,0,0,0], buttons: new Array(12) });
  const pHot  = detectControllerProfile({ id: 'Thrustmaster T.16000M Flight Stick (Vendor: 044f Product: b10a)', mapping: '', axes: [0,0,0,0], buttons: new Array(16) });
  const pGen  = detectControllerProfile({ id: '8BitDo Ultimate Wireless (STANDARD GAMEPAD Vendor: 2dc8 Product: 3106)', mapping: 'standard' });

  check(
    'GP-01',
    pXbox.id === 'xbox' && pPS5.id === 'playstation' && pPS4.id === 'playstation' &&
    pNin.id === 'nintendo' && pJoy.id === 'joystick' && pHot.id === 'joystick' && pGen.id === 'generic',
    `Auto-detected 7 real controller IDs: Xbox(${pXbox.id}), DualSense(${pPS5.id}), DS4(${pPS4.id}), Switch(${pNin.id}), Extreme3D(${pJoy.id}), HOTAS(${pHot.id}), 8BitDo(${pGen.id})`
  );
}

// GP-02: Scaled Radial Deadzone + Exponential Look Curve (zero stick drift!)
{
  const drift = applyRadialDeadzone(0.09, -0.07, 0.14, 1.65);
  const full  = applyRadialDeadzone(1.0, 0.0, 0.14, 1.65);
  const mid1  = applyRadialDeadzone(0.40, 0.0, 0.14, 1.65);
  const mid2  = applyRadialDeadzone(0.75, 0.0, 0.14, 1.65);

  check(
    'GP-02',
    drift.x === 0 && drift.y === 0 && Math.abs(full.x - 1.0) < 1e-5 &&
    mid1.x > 0 && mid2.x > mid1.x && mid2.x < 1.0,
    `Scaled radial deadzone eliminates drift (0.09,-0.07)->(0,0), smooth curve: 0.40->${mid1.x.toFixed(3)}, 0.75->${mid2.x.toFixed(3)}, 1.00->${full.x.toFixed(3)}`
  );
}

// GP-03: Xbox Series X full gameplay input + rising-edge buttons + dynamic Xbox glyphs
{
  let curPads = [makeMockPad({ id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b12)', axes: [0, -0.95, 0.85, 0], pressed: { 0: true }, values: { 7: 0.92 } })];
  const ctrl = createGamepadController({ getGamepads: () => curPads });
  const f1 = ctrl.poll(1 / 60);
  const f2 = ctrl.poll(1 / 60); // still held -> pressed.jump must be false on frame 2!
  const promptXbox = ctrl.formatPromptText('[E] Abrir Porta · [Espaço] Saltar · [Z] Rolar');

  check(
    'GP-03',
    f1.activeMode === 'xbox' && f1.moveForward > 0.88 && f1.lookYawDelta > 0.01 &&
    f1.sprint === true && f1.pressed.jump === true && f2.pressed.jump === false && f2.held.jump === true &&
    promptXbox === '[X] Abrir Porta · [A] Saltar · [B] Rolar',
    `Xbox Series X: fwd=${f1.moveForward.toFixed(2)}, lookYaw=+${f1.lookYawDelta.toFixed(4)}, sprint=ON, edge-trigger OK, HUD="${promptXbox}"`
  );
}

// GP-04: PlayStation DualSense PS5 (standard + raw Linux HID fallback) + PlayStation glyphs
{
  const psStandard = makeMockPad({ id: 'DualSense Wireless Controller (054c:0ce6)', mapping: 'standard', pressed: { 2: true, 4: true } });
  const ctrlStd = createGamepadController({ getGamepads: () => [psStandard] });
  const fs = ctrlStd.poll(1 / 60);
  const promptPS = ctrlStd.formatPromptText('[E] Interagir · [Espaço] Saltar · [Z] Rolar · [V] Câmara');

  // Raw Linux HID mapping (Square=btn0, Cross=btn1, Circle=btn2, Triangle=btn3)
  const psRaw = makeMockPad({ id: 'Sony DualSense Controller (054c:0ce6)', mapping: '', axes: [0, -0.8, 0.6, -1, -1, 0], pressed: { 1: true } });
  const ctrlRaw = createGamepadController({ getGamepads: () => [psRaw] });
  const fr = ctrlRaw.poll(1 / 60);

  check(
    'GP-04',
    fs.activeMode === 'playstation' && fs.pressed.interact === true && fs.block === true &&
    promptPS === '[□] Interagir · [✕] Saltar · [○] Rolar · [△] Câmara' &&
    fr.activeMode === 'playstation' && fr.pressed.jump === true && fr.moveForward > 0.65,
    `PlayStation DualSense (standard + raw HID): interact+block OK, raw Cross->jump OK, HUD="${promptPS}"`
  );
}

// GP-05: Nintendo Switch Pro Auto-Swap + Flight Stick / Joystick HOTAS (Twist + Throttle + Trigger)
{
  // Switch physical btn 1 (bottom B) -> mapped to south Jump; physical btn 3 (left Y) -> Interact
  const swPad = makeMockPad({ id: 'Nintendo Switch Pro Controller (057e:2009)', mapping: 'standard', pressed: { 1: true, 3: true } });
  const ctrlSw = createGamepadController({ getGamepads: () => [swPad] });
  const fSw = ctrlSw.poll(1 / 60);
  const promptSw = ctrlSw.formatPromptText('[E] Interagir · [Espaço] Saltar');

  // Flight Stick: axes[0,1]=stick, axes[2]=twist yaw, axes[3]=-1.0 (full throttle -> sprint!), btn 0=Trigger -> punch!
  const joyPad = makeMockPad({ id: 'Logitech Extreme 3D Pro Joystick (046d:c215)', mapping: '', axes: [0.65, -0.9, 0.8, -1.0], pressed: { 0: true, 1: true } });
  const ctrlJoy = createGamepadController({ getGamepads: () => [joyPad] });
  const fJoy = ctrlJoy.poll(1 / 60);

  check(
    'GP-05',
    fSw.activeMode === 'nintendo' && fSw.pressed.jump === true && fSw.pressed.interact === true &&
    promptSw === '[Y] Interagir · [B] Saltar' &&
    fJoy.activeMode === 'joystick' && fJoy.pressed.punch === true && fJoy.pressed.jump === true &&
    fJoy.sprint === true && fJoy.lookYawDelta > 0.01 && fJoy.moveForward > 0.6,
    `Nintendo Switch auto-swap ("${promptSw}") + Flight Stick HOTAS (Trigger->punch, Twist->lookYaw, Throttle->sprint)`
  );
}

// GP-06: Multi-Controller Merge + Live Button Remapping + Virtual Touch Twin-Stick
{
  let pads = [
    makeMockPad({ id: 'Xbox Wireless Controller (045e)', index: 0, axes: [0, -0.9, 0, 0] }),
    makeMockPad({ id: 'DualSense Wireless Controller (054c)', index: 1, pressed: { 5: true } }),
  ];
  const ctrl = createGamepadController({ getGamepads: () => pads });
  const merged = ctrl.poll(1 / 60);

  // Live Remap: remap 'jump' -> button 4 (LB)
  let remappedBtn = -1;
  ctrl.startRemap('jump', (_act, b) => { remappedBtn = b; });
  pads = [makeMockPad({ id: 'Xbox Wireless Controller (045e)', index: 0, pressed: { 4: true } })];
  ctrl.poll(1 / 60); // captures remap!
  pads = [makeMockPad({ id: 'Xbox Wireless Controller (045e)', index: 0, pressed: {} })];
  ctrl.poll(1 / 60); // release
  pads = [makeMockPad({ id: 'Xbox Wireless Controller (045e)', index: 0, pressed: { 4: true } })];
  const afterRemap = ctrl.poll(1 / 60); // now btn 4 triggers jump!

  // Virtual Touch Twin-Stick
  pads = [];
  ctrl.updateConfig({ virtualTouchEnabled: true });
  ctrl.setVirtualStick('left', 0, -1.0);
  ctrl.setVirtualButton(2, true); // interact
  const vFrame = ctrl.poll(1 / 60);

  check(
    'GP-06',
    merged.connectedCount === 2 && merged.moveForward > 0.8 && merged.pressed.punch === true &&
    remappedBtn === 4 && afterRemap.pressed.jump === true &&
    vFrame.moveForward > 0.9 && vFrame.pressed.interact === true,
    `Multi-pad merge (2 pads), Live Remap (jump->Btn ${remappedBtn} works!), Virtual Twin-Stick (fwd=${vFrame.moveForward.toFixed(2)}, interact=OK)`
  );
}

// GP-07: Dual-Actuator Haptic Rumble Presets
{
  const rumbleLog = [];
  const pad = makeMockPad({ id: 'DualSense Wireless Controller (054c:0ce6)', rumbleLog });
  const ctrl = createGamepadController({ getGamepads: () => [pad] });
  const ok1 = ctrl.rumble('punch', 1.0);
  const ok2 = ctrl.rumble('land', 0.8);
  const ok3 = ctrl.rumble('test', 1.0);

  check(
    'GP-07',
    ok1 && ok2 && ok3 && rumbleLog.length === 3 &&
    rumbleLog[0].type === 'dual-rumble' && rumbleLog[0].strongMagnitude > 0.5 && rumbleLog[2].duration === 280,
    `Dual-Rumble Haptics fired ${rumbleLog.length}/3 presets (punch strong=${rumbleLog[0].strongMagnitude.toFixed(2)}, test ${rumbleLog[2].duration}ms)`
  );
}

// GP-08: Live HTTP 200 & Full Wiring in renderer.js + index.html
try {
  const rend = fs.readFileSync(path.join(ROOT, 'engine/viewer/renderer.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'engine/viewer/index.html'), 'utf8');
  const wired = rend.includes('createGamepadController') &&
                rend.includes('initGamepadUI') &&
                rend.includes('gamepadCtrl.poll') &&
                rend.includes('gamepadCtrl.rumble') &&
                rend.includes('gamepadCtrl.formatPromptText') &&
                rend.includes("code === 'F7'") &&
                html.includes('id="btn-gamepad"');
  const r1 = await httpGet('/js/gamepad_controller.js?v=9.0');
  const r2 = await httpGet('/js/gamepad_ui.js?v=9.0');
  check(
    'GP-08',
    wired && r1.status === 200 && r2.status === 200,
    `renderer.js + index.html fully wired ([F7], rumble, dynamic glyphs) & live HTTP 200 (gamepad_controller.js:${r1.status}, gamepad_ui.js:${r2.status})`
  );
} catch (err) {
  check('GP-08', false, `Live HTTP error: ${err.message}`);
}

console.log(`\n=== GAMEPAD SUITE SUMMARY: ${pass} PASS, ${fail} FAIL ===\n`);
if (fail > 0) process.exit(1);
