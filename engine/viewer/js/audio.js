// Cúanda Engine Viewer — Spatial Lo-Fi Semba/Kizomba Radio Synth (Extracted verbatim from v0.3)

export function createRadioController() {
  let audioCtx = null, radioGain = null, radioInterval = null, radioPlaying = false;

  function setPlaying(on) {
    radioPlaying = on;
    if (!on) {
      if (radioInterval) { clearInterval(radioInterval); radioInterval = null; }
      if (radioGain && audioCtx) radioGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.12);
      return;
    }
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        radioGain = audioCtx.createGain();
        radioGain.gain.value = 0.0001;
        const filter = audioCtx.createBiquadFilter();
        filter.type = 'bandpass'; filter.frequency.value = 1050; filter.Q.value = 1.1;
        radioGain.connect(filter); filter.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const chords = [
        [220.0, 261.63, 329.63], // Am
        [174.61, 220.0, 261.63], // F
        [196.0, 246.94, 293.66], // G
        [164.81, 196.0, 246.94], // Em
      ];
      let step = 0;
      if (radioInterval) clearInterval(radioInterval);
      const playBeat = () => {
        if (!radioPlaying || !audioCtx) return;
        const now = audioCtx.currentTime;
        const ch = chords[Math.floor(step / 4) % chords.length];
        const beat = step % 4;
        if (beat === 0 || beat === 2) {
          ch.forEach((freq) => {
            const osc = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now);
            g.gain.setValueAtTime(0.05, now);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
            osc.connect(g); g.connect(radioGain);
            osc.start(now); osc.stop(now + 0.58);
          });
        }
        const bOsc = audioCtx.createOscillator();
        const bG = audioCtx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(ch[0] * 0.5, now);
        bG.gain.setValueAtTime(beat === 0 ? 0.11 : 0.06, now);
        bG.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        bOsc.connect(bG); bG.connect(radioGain);
        bOsc.start(now); bOsc.stop(now + 0.38);
        step++;
      };
      playBeat();
      radioInterval = setInterval(playBeat, 440);
    } catch (_) {}
  }

  function updateSpatialVolume(px, pz, radX, radZ) {
    if (!radioPlaying || !radioGain || !audioCtx) return;
    const d = Math.hypot(px - radX, pz - radZ);
    const vol = Math.max(0.015, Math.min(0.45, 1.35 / (1.0 + d * d * 0.18)));
    radioGain.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.12);
  }

  return {
    setPlaying,
    updateSpatialVolume,
    isPlaying: () => radioPlaying,
  };
}
