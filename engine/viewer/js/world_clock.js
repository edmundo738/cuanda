/**
 * engine/viewer/js/world_clock.js
 * World Clock & Basic Day/Night Cycle for Cúanda Engine (CORS Time Authority).
 *
 * Strictly distinguishes THREE separate time references:
 *   1. Game Time       — in-world Day, HH:MM:SS, configurable timeScale, Day/Night cycle. STOPS when paused!
 *   2. Simulation Time — effective simulation seconds, fixed tick counter, frame_id. STOPS when paused!
 *   3. Real Session Time — wall-clock real time elapsed since session start. ALWAYS CONTINUES even while paused!
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pad2 = (n) => String(Math.floor(Math.max(0, n))).padStart(2, '0');
const pad3 = (n) => String(Math.floor(Math.max(0, n))).padStart(3, '0');

function lerp3(a, b, t) {
  const k = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

export class WorldClock {
  constructor(opts = {}) {
    this.timeScale = opts.timeScale != null ? opts.timeScale : 60.0; // 1 real sec = 60 game sec (1 real min = 1 game hour)
    this.day = opts.startDay != null ? opts.startDay : 1;
    const startHour = opts.startHour != null ? opts.startHour : 10;
    const startMinute = opts.startMinute != null ? opts.startMinute : 0;
    const startSecond = opts.startSecond != null ? opts.startSecond : 0;
    this.secondsOfDay = startHour * 3600 + startMinute * 60 + startSecond;
    this.totalGameSeconds = (this.day - 1) * 86400 + this.secondsOfDay;

    // Simulation clock (pauses with simulation)
    this.simSeconds = 0.0;
    this.simulationTick = 0;
    this.frameId = 0;

    // Real session clock (NEVER pauses!)
    this._nowFn = opts.nowFn || (() => Date.now());
    this.startedAtMs = this._nowFn();
    this.startedAtIso = new Date(this.startedAtMs).toISOString();
    this.realSessionSeconds = 0.0;

    this.paused = false;
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  setTimeScale(scale) {
    this.timeScale = clamp(Number(scale) || 0, 0, 3600);
  }

  setGameTime(day, hour, minute = 0, second = 0) {
    this.day = Math.max(1, Math.floor(day));
    this.secondsOfDay = clamp(hour * 3600 + minute * 60 + second, 0, 86399.999);
    this.totalGameSeconds = (this.day - 1) * 86400 + this.secondsOfDay;
  }

  /**
   * Advances clocks for one frame.
   * @param {number} realDtSeconds — actual real-world delta time (clamped externally or here)
   * @param {number} simTicksThisFrame — number of fixed physics ticks executed this frame (0 when paused!)
   */
  step(realDtSeconds, simTicksThisFrame = 0) {
    const dt = clamp(Number(realDtSeconds) || 0, 0, 0.25);

    // 3. Real Session Time ALWAYS advances, even when paused!
    this.realSessionSeconds += dt;

    if (!this.paused) {
      // 2. Simulation Time advances ONLY while unpaused
      this.simSeconds += dt;
      this.simulationTick += Math.max(0, Math.floor(simTicksThisFrame));
      this.frameId += 1;

      // 1. Game Time advances at configurable timeScale ONLY while unpaused
      const gameDelta = dt * this.timeScale;
      this.secondsOfDay += gameDelta;
      this.totalGameSeconds += gameDelta;
      while (this.secondsOfDay >= 86400) {
        this.secondsOfDay -= 86400;
        this.day += 1;
      }
    }
  }

  getGameTimeParts() {
    const sDay = this.secondsOfDay;
    const hour = Math.floor(sDay / 3600) % 24;
    const minute = Math.floor((sDay % 3600) / 60);
    const second = Math.floor(sDay % 60);
    const millis = Math.floor((sDay - Math.floor(sDay)) * 1000);
    return {
      day: this.day,
      hour,
      minute,
      second,
      millis,
      formatted: `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`,
      formattedMs: `${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${pad3(millis)}`,
    };
  }

  /**
   * Basic Day/Night Cycle lighting parameters (no complex weather).
   * Smoothly blends Dawn (05:30-07:30), Day (07:30-17:30), Dusk (17:30-19:30), Night (19:30-05:30).
   */
  getDayNightState() {
    const h = this.secondsOfDay / 3600.0;
    const SKY_DAY   = [0.68, 0.79, 0.91]; // Matches original Cúanda clearColor!
    const SKY_DAWN  = [0.88, 0.62, 0.48];
    const SKY_DUSK  = [0.84, 0.49, 0.38];
    const SKY_NIGHT = [0.11, 0.15, 0.25]; // Readable dark-blue night sky (never pitch black!)

    let phase = 'day';
    let skyColor = SKY_DAY;
    let sunIntensity = 1.0;

    if (h >= 5.5 && h < 7.5) {
      phase = 'dawn';
      const t = (h - 5.5) / 2.0;
      skyColor = t < 0.5 ? lerp3(SKY_NIGHT, SKY_DAWN, t * 2) : lerp3(SKY_DAWN, SKY_DAY, (t - 0.5) * 2);
      sunIntensity = 0.35 + 0.65 * t;
    } else if (h >= 7.5 && h < 17.5) {
      phase = 'day';
      skyColor = SKY_DAY;
      sunIntensity = 1.0;
    } else if (h >= 17.5 && h < 19.5) {
      phase = 'dusk';
      const t = (h - 17.5) / 2.0;
      skyColor = t < 0.5 ? lerp3(SKY_DAY, SKY_DUSK, t * 2) : lerp3(SKY_DUSK, SKY_NIGHT, (t - 0.5) * 2);
      sunIntensity = 1.0 - 0.65 * t;
    } else {
      phase = 'night';
      skyColor = SKY_NIGHT;
      sunIntensity = 0.35;
    }

    // Sun angle across the sky (peaks at 12:00)
    const sunRad = ((h - 6.0) / 12.0) * Math.PI;
    const sunElev = clamp(Math.sin(sunRad), 0.18, 1.0);
    const sunOffset = [Math.cos(sunRad) * 26.0, 14.0 + sunElev * 24.0, 16.0];

    return { phase, skyColor, sunIntensity, sunOffset, hourFloat: h };
  }

  /**
   * Produces a consistent snapshot of all 3 time references for every CORS event or UI display.
   */
  snapshot() {
    const g = this.getGameTimeParts();
    const dn = this.getDayNightState();
    const wallMs = this.startedAtMs + Math.round(this.realSessionSeconds * 1000);
    return {
      paused: this.paused,
      game_day: g.day,
      game_time: g.formatted,
      game_time_ms: g.formattedMs,
      day_phase: dn.phase,
      time_scale: this.timeScale,
      timestamp_simulation: Number(this.simSeconds.toFixed(4)),
      simulation_tick: this.simulationTick,
      frame_id: this.frameId,
      timestamp_real: new Date(wallMs).toISOString(),
      real_session_seconds: Number(this.realSessionSeconds.toFixed(3)),
    };
  }
}
