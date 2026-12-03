// Loads and caches data-driven content from /content.
import type { ChapterData, ChapterInfo, GameConfig, Scene, Tuning } from "./types";

class Content {
  config!: GameConfig;
  tuning!: Tuning;
  private chapters = new Map<string, ChapterData>();

  async loadConfig(): Promise<GameConfig> {
    const res = await fetch("/content/game.json");
    if (!res.ok) throw new Error("failed to load game.json");
    this.config = (await res.json()) as GameConfig;
    return this.config;
  }

  /** The tunable settings (config/game.yaml + admin overrides), from the server. */
  async loadTuning(): Promise<Tuning> {
    const res = await fetch("/api/config", { cache: "no-store" });
    if (!res.ok) throw new Error("failed to load /api/config");
    this.tuning = (await res.json()) as Tuning;
    return this.tuning;
  }

  chapterInfo(id: string): ChapterInfo | undefined {
    return this.config.chapters.find((c) => c.id === id);
  }

  async chapter(id: string): Promise<ChapterData> {
    const cached = this.chapters.get(id);
    if (cached) return cached;
    const info = this.chapterInfo(id);
    if (!info) throw new Error(`unknown chapter ${id}`);
    const res = await fetch(`/content/${info.file}`);
    if (!res.ok) throw new Error(`failed to load chapter ${id}`);
    const data = (await res.json()) as ChapterData;
    this.chapters.set(id, data);
    return data;
  }

  async scene(chapterId: string, sceneId: string): Promise<Scene | undefined> {
    const ch = await this.chapter(chapterId);
    return ch.scenes[sceneId];
  }

  /** Resolve an asset reference to a URL. Bare names map under /content/assets. */
  asset(ref?: string): string | undefined {
    if (!ref) return undefined;
    if (ref.startsWith("http") || ref.startsWith("/") || ref.startsWith("data:")) return ref;
    return `/content/assets/${ref}`;
  }
}

export const content = new Content();
