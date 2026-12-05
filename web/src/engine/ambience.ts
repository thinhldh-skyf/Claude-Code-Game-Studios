// The ambient bed: one looping track per kind of place, chosen by the scene
// (scene.ambient). Walking between two scenes with the same bed keeps it playing;
// a different bed cross-fades in. How a track is actually played (WebAudio, or a
// plain <audio> element) is the backend's business, so this logic tests without
// a browser.

/** One playing loop. It starts silent; the player ramps it up. */
export interface AmbientVoice {
  /** Ramp the loop's gain to `volume` (0..1) over `rampS` seconds. */
  setVolume(volume: number, rampS: number): void;
  /** Stop the loop `afterS` seconds from now and release it. */
  stop(afterS: number): void;
}

export interface AmbientBackend {
  /** Start `track` looping at zero volume. null when it can't be played (no file yet,
   *  decode failed): the game stays silent rather than failing. */
  start(track: string): Promise<AmbientVoice | null>;
}

export class AmbientPlayer {
  private track: string | null = null;
  private voice: AmbientVoice | null = null;
  /** Bumped on every change, so a slow load that has been superseded is dropped. */
  private gen = 0;
  private backend: AmbientBackend;
  private fadeS: number;
  private volume: number;

  /** @param fadeS cross-fade length in seconds. @param volume starting volume 0..1. */
  constructor(backend: AmbientBackend, fadeS: number, volume: number) {
    this.backend = backend;
    this.fadeS = fadeS;
    this.volume = volume;
  }

  /** The bed asked for last (it may still be loading), or null for silence. */
  get current(): string | null {
    return this.track;
  }

  /** Switch the bed. The same track again is a no-op, so it never restarts. */
  async play(track: string | null): Promise<void> {
    if (track === this.track) return;
    this.track = track;
    const gen = ++this.gen;
    const old = this.voice;
    this.voice = null;
    if (old) {
      old.setVolume(0, this.fadeS);
      old.stop(this.fadeS);
    }
    if (!track) return;
    const v = await this.backend.start(track);
    if (!v) return;
    if (gen !== this.gen) {
      v.stop(0); // the player moved on while this one loaded
      return;
    }
    this.voice = v;
    v.setVolume(this.volume, this.fadeS);
  }

  /** New volume (the player's settings changed): applied quickly, not cross-faded. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.voice?.setVolume(volume, 0.05);
  }
}
