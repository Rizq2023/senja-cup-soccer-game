// All sound is synthesized with WebAudio — no audio files, no network.
// The context is created on the first user gesture (browsers block audio
// before that) and every call is guarded, so a headless run never throws.
export function createAudio() {
  let ctx = null;
  let master = null;
  let crowdGain = null;
  let crowdNodes = null;

  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      return true;
    } catch {
      return false;
    }
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (!ensure()) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
      gain.gain.setValueAtTime(vol || 0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start();
      osc.stop(ctx.currentTime + dur + 0.02);
    } catch { /* sound is decoration; a failure never stops the game */ }
  }

  function noise(dur, vol, lowFreq) {
    if (!ensure()) return;
    try {
      const len = Math.floor(ctx.sampleRate * dur);
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowFreq || 1200;
      const gain = ctx.createGain();
      gain.gain.value = vol || 0.3;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start();
    } catch { /* see above */ }
  }

  return {
    /** Call from any user gesture so later sounds are allowed to play. */
    unlock() { ensure(); },
    click() { tone(660, 0.06, 'square', 0.08); },
    kick(power) { noise(0.09, 0.25 + power * 0.25, 900); tone(140, 0.1, 'sine', 0.3, 60); },
    pass() { noise(0.06, 0.16, 1400); },
    bounce() { tone(220, 0.05, 'sine', 0.1, 140); },
    whistle(times) {
      const n = times || 1;
      for (let i = 0; i < n; i += 1) {
        setTimeout(() => tone(2350, 0.22, 'square', 0.12), i * 300);
      }
    },
    cheer() {
      noise(1.6, 0.5, 2600);
      noise(1.1, 0.3, 1800);
      tone(523, 0.5, 'triangle', 0.06, 784);
    },
    groan() { noise(0.9, 0.22, 700); },
    /** A low crowd murmur that swells with the excitement level 0..1. */
    crowd(excitement) {
      if (!ensure()) return;
      try {
        if (!crowdNodes) {
          const len = ctx.sampleRate;
          const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 500;
          filter.Q.value = 0.6;
          crowdGain = ctx.createGain();
          crowdGain.gain.value = 0.02;
          src.connect(filter);
          filter.connect(crowdGain);
          crowdGain.connect(master);
          src.start();
          crowdNodes = src;
        }
        crowdGain.gain.setTargetAtTime(0.02 + excitement * 0.09, ctx.currentTime, 0.4);
      } catch { /* decoration only */ }
    },
  };
}
