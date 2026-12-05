// Audio manager. Track ids resolve to files under /content/assets/audio (made by
// tools/audio/make_sounds.py). Missing files fail silently so the game still runs
// when a sound has not been produced.
import { AmbientPlayer, type AmbientBackend, type AmbientVoice } from "./ambience";
import type { Settings } from "./state";
import type { Tuning } from "./types";

const url = (id: string, kind: string): string => `/content/assets/audio/${kind}/${id}.mp3`;

/** Ambient loops through WebAudio: a decoded buffer loops sample-exact, where an
 *  <audio loop> element leaves a gap at the seam. Falls back to <audio> when the
 *  browser has no AudioContext. */
class WebAudioBackend implements AmbientBackend {
  private ctx?: AudioContext;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();

  private context(): AudioContext | undefined {
    if (!this.ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return undefined;
      this.ctx = new C();
    }
    // Created before the first click it starts suspended; every scene change retries.
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private buffer(ctx: AudioContext, track: string): Promise<AudioBuffer | null> {
    let b = this.buffers.get(track);
    if (!b) {
      b = fetch(url(track, "ambient"))
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((data) => (data ? ctx.decodeAudioData(data) : null))
        .catch(() => null);
      this.buffers.set(track, b);
    }
    return b;
  }

  async start(track: string): Promise<AmbientVoice | null> {
    const ctx = this.context();
    if (!ctx) return htmlVoice(track);
    const buf = await this.buffer(ctx, track);
    if (!buf) return null;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    src.start();
    src.onended = () => gain.disconnect();
    return {
      setVolume(volume, rampS) {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(volume, now + Math.max(rampS, 0.01));
      },
      stop(afterS) {
        try {
          src.stop(ctx.currentTime + afterS + 0.05);
        } catch {
          /* already stopped */
        }
      },
    };
  }
}

/** A looping <audio> element: no fades, but it plays. */
function htmlVoice(track: string): AmbientVoice {
  const a = new window.Audio(url(track, "ambient"));
  a.loop = true;
  a.volume = 0;
  a.addEventListener("error", () => {});
  void a.play().catch(() => {});
  return {
    setVolume(volume) {
      a.volume = Math.max(0, Math.min(1, volume));
    },
    stop(afterS) {
      window.setTimeout(() => a.pause(), afterS * 1000);
    },
  };
}

export class Audio {
  private music?: HTMLAudioElement;
  private cache = new Map<string, HTMLAudioElement>();
  private settings: Settings;
  private ambience: AmbientPlayer;

  constructor(settings: Settings, private tuning: Tuning, backend: AmbientBackend = new WebAudioBackend()) {
    this.settings = settings;
    // A server older than the setting sends no fade: cut rather than ramp to NaN.
    const fadeMs = Number.isFinite(tuning.audio.ambientFadeMs) ? tuning.audio.ambientFadeMs : 0;
    this.ambience = new AmbientPlayer(backend, fadeMs / 1000, this.ambientVolume());
  }

  private ambientVolume(): number {
    const s = this.settings;
    return s.volMaster * s.volSfx * this.tuning.audio.ambientFactor;
  }

  updateSettings(s: Settings): void {
    this.settings = s;
    if (this.music) this.music.volume = s.volMaster * s.volMusic;
    this.ambience.setVolume(this.ambientVolume());
  }

  private make(src: string): HTMLAudioElement {
    const a = new window.Audio(src);
    a.addEventListener("error", () => {
      /* silent: asset not produced yet */
    });
    return a;
  }

  playMusic(track: string | null): void {
    if (this.music) {
      this.music.pause();
      this.music = undefined;
    }
    if (!track) return;
    const a = this.make(url(track, "music"));
    a.loop = true;
    a.volume = this.settings.volMaster * this.settings.volMusic;
    void a.play().catch(() => {});
    this.music = a;
  }

  /** The place's bed; the same track again keeps playing, a new one cross-fades. */
  playAmbient(track: string | null): void {
    void this.ambience.play(track);
  }

  /** The bed playing (or loading) now; for tests and the debug hook. */
  get ambientTrack(): string | null {
    return this.ambience.current;
  }

  playSfx(id: string): void {
    let a = this.cache.get(id);
    if (!a) {
      a = this.make(url(id, "sfx"));
      this.cache.set(id, a);
    }
    a.volume = this.settings.volMaster * this.settings.volSfx;
    a.currentTime = 0;
    void a.play().catch(() => {});
  }

  stopAll(): void {
    this.playMusic(null);
    this.playAmbient(null);
  }
}
