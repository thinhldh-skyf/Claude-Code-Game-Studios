// Audio manager. Track ids resolve to files under /content/assets/audio. Missing
// files fail silently so the game runs before the sound pass is done.
import type { Settings } from "./state";
import type { Tuning } from "./types";

export class Audio {
  private music?: HTMLAudioElement;
  private ambient?: HTMLAudioElement;
  private cache = new Map<string, HTMLAudioElement>();
  private settings: Settings;

  constructor(settings: Settings, private tuning: Tuning) {
    this.settings = settings;
  }

  updateSettings(s: Settings): void {
    this.settings = s;
    if (this.music) this.music.volume = s.volMaster * s.volMusic;
    if (this.ambient) this.ambient.volume = s.volMaster * s.volSfx * this.tuning.audio.ambientFactor;
  }

  private url(id: string, kind: string): string {
    return `/content/assets/audio/${kind}/${id}.mp3`;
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
    const a = this.make(this.url(track, "music"));
    a.loop = true;
    a.volume = this.settings.volMaster * this.settings.volMusic;
    void a.play().catch(() => {});
    this.music = a;
  }

  playAmbient(track: string | null): void {
    if (this.ambient) {
      this.ambient.pause();
      this.ambient = undefined;
    }
    if (!track) return;
    const a = this.make(this.url(track, "ambient"));
    a.loop = true;
    a.volume = this.settings.volMaster * this.settings.volSfx * this.tuning.audio.ambientFactor;
    void a.play().catch(() => {});
    this.ambient = a;
  }

  playSfx(id: string): void {
    let a = this.cache.get(id);
    if (!a) {
      a = this.make(this.url(id, "sfx"));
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
