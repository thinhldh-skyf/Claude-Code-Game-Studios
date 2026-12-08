// The tape deck's sounds, synthesised on the spot (no files): the tape's hiss and the
// motor's hum while it runs, the whine of winding, the clunk of a key, the chirps of
// a voice wound past at speed, a blip per word spoken, and a low drone under the line
// that should not be on the tape. Starts on the first key press (browsers keep audio
// shut until then) and follows the game's master × effects volume.

export interface TapeSound {
  bed(mode: "stop" | "play" | "ff" | "rew"): void;
  clunk(hard: boolean): void;
  chirp(): void;
  blip(who: "ba" | "minh", scary: boolean): void;
  dread(on: boolean): void;
  close(): void;
}

const SILENT: TapeSound = { bed() {}, clunk() {}, chirp() {}, blip() {}, dread() {}, close() {} };

export function tapeSound(volume: () => number): TapeSound {
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return SILENT;
  let ctx: AudioContext | null = null;
  let parts: {
    out: GainNode; buf: AudioBuffer; hiss: GainNode; hum: GainNode; whine: OscillatorNode; whineG: GainNode; drone: GainNode;
  } | null = null;
  let mode: "stop" | "play" | "ff" | "rew" = "stop";

  function open() {
    if (parts && ctx) { if (ctx.state === "suspended") void ctx.resume().catch(() => {}); parts.out.gain.value = 0.9 * volume(); return parts; }
    ctx = new C!();
    const out = ctx.createGain(); out.gain.value = 0.9 * volume(); out.connect(ctx.destination);
    // Two seconds of pink-ish noise, looped for the hiss and cut short for the clunks.
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
    }
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const band = ctx.createBiquadFilter(); band.type = "bandpass"; band.frequency.value = 4200; band.Q.value = 0.5;
    const hiss = ctx.createGain(); hiss.gain.value = 0; noise.connect(band); band.connect(hiss); hiss.connect(out); noise.start();
    const humO = ctx.createOscillator(); humO.frequency.value = 50; const hum = ctx.createGain(); hum.gain.value = 0; humO.connect(hum); hum.connect(out); humO.start();
    const whine = ctx.createOscillator(); whine.type = "sawtooth"; whine.frequency.value = 900;
    const wl = ctx.createBiquadFilter(); wl.type = "lowpass"; wl.frequency.value = 1600;
    const whineG = ctx.createGain(); whineG.gain.value = 0; whine.connect(wl); wl.connect(whineG); whineG.connect(out); whine.start();
    const d1 = ctx.createOscillator(); d1.frequency.value = 41; const d2 = ctx.createOscillator(); d2.frequency.value = 43.2;
    const drone = ctx.createGain(); drone.gain.value = 0; d1.connect(drone); d2.connect(drone); drone.connect(out); d1.start(); d2.start();
    parts = { out, buf, hiss, hum, whine, whineG, drone };
    return parts;
  }

  return {
    bed(m) {
      mode = m;
      const p = open(); const t = ctx!.currentTime;
      const winding = m === "ff" || m === "rew";
      p.hiss.gain.setTargetAtTime(m === "play" ? 0.05 : winding ? 0.075 : 0, t, 0.05);
      p.hum.gain.setTargetAtTime(m === "stop" ? 0 : 0.012, t, 0.05);
      p.whineG.gain.setTargetAtTime(winding ? 0.018 : 0, t, 0.04);
      p.whine.frequency.setTargetAtTime(m === "ff" ? 1150 : 820, t, 0.2);
    },
    clunk(hard) {
      const p = open(); const c = ctx!, t = c.currentTime;
      const n = c.createBufferSource(); n.buffer = p.buf;
      const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = hard ? 2600 : 1800;
      const g = c.createGain(); g.gain.setValueAtTime(hard ? 0.9 : 0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      n.connect(f); f.connect(g); g.connect(p.out); n.start(t, Math.random()); n.stop(t + 0.08);
      const o = c.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.08);
      const og = c.createGain(); og.gain.setValueAtTime(0.35, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(og); og.connect(p.out); o.start(t); o.stop(t + 0.11);
    },
    chirp() {
      if (!parts) return;
      const c = ctx!, t = c.currentTime;
      const o = c.createOscillator(); o.type = "triangle";
      const f0 = 900 + Math.random() * 1500;
      o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * (0.7 + Math.random() * 0.8), t + 0.05);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.06, t + 0.008); g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      o.connect(g); g.connect(parts.out); o.start(t); o.stop(t + 0.06);
    },
    blip(who, scary) {
      if (!parts) return;
      const c = ctx!, t = c.currentTime;
      const base = scary ? 120 : who === "ba" ? 205 : 150;
      const o = c.createOscillator(); o.type = "sawtooth";
      const f0 = base * (0.85 + Math.random() * 0.35);
      o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * (0.9 + Math.random() * 0.25), t + 0.11);
      const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = (who === "ba" ? 900 : 700) * (0.8 + Math.random() * 0.5); bp.Q.value = 3;
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = who === "minh" ? 2600 : 1900;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(scary ? 0.2 : 0.14, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      o.connect(bp); bp.connect(lp); lp.connect(g); g.connect(parts.out); o.start(t); o.stop(t + 0.15);
    },
    dread(on) {
      if (!parts) return;
      const t = ctx!.currentTime;
      parts.drone.gain.setTargetAtTime(on ? 0.09 : 0, t, on ? 0.4 : 1.2);
      parts.hiss.gain.setTargetAtTime(on ? 0 : mode === "play" ? 0.05 : 0, t, 0.1);
    },
    close() {
      try { void ctx?.close(); } catch { /* already closed */ }
      ctx = null; parts = null;
    },
  };
}
