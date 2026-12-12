// The orchestrator. Boots content, owns the view stack and routing, implements the
// Runtime the scripting layer calls, and drives scene flow, saves, hints, progress.
import type {
  Action, AnyPuzzle, ChapterData, ChapterInfo, DialogueLine, DocumentDef, GameConfig, Hotspot, ItemDef, Locale, Scene, TextKey, Transition, Tuning,
} from "./types";
import type { Runtime } from "./script";
import { evalCond, runActions, sceneBg, sceneLayers } from "./script";
import { content } from "./content";
import { i18n, t } from "./i18n";
import { api } from "./api";
import {
  GameState, SettingsManager, SaveManager, Unlocks, newPlayerSettings, type SaveState,
} from "./state";
import { Atmosphere } from "./atmosphere";
import { Audio } from "./audio";
import { paintIncense, renderScene, type SceneDeps } from "./scene";
import { playDialogue } from "./dialogue";
import { openPuzzle } from "./puzzles/index";
import { el, clear, ABORT_EVENT } from "./dom";
import * as screens from "./screens";
import { showDocument, showKeepsake, showVision } from "./overlays";
import { showCloseup } from "./closeup";
import { timerStep } from "./timers";
import { resolveScene } from "./saves";
import { hintFor } from "./hints";
import { Telemetry, uuid4, type EventType, type TelemetryEvent } from "./telemetry";

/** How long the black takes to lift after a fade / slow-fade goto. */
const CURTAIN_MS: Record<Transition, number> = { cut: 0, fade: 700, slow: 1600 };

interface SaveSummary { slot: number; label: string; chapter: string; savedAt: string; }

/** What a closing menu gives back: the elements it made inert, and where focus was. */
interface ViewRestore { focus?: FocusKey; inert: HTMLElement[] }
interface FocusKey { el: HTMLElement; hs?: string; label?: string; text?: string }

function focusKey(a: Element | null): FocusKey | undefined {
  if (!(a instanceof HTMLElement) || a === document.body) return undefined;
  return { el: a, hs: a.dataset.hs, label: a.getAttribute("aria-label") ?? undefined, text: a.textContent ?? undefined };
}
/** Focus the element again, or — when a re-render replaced it — its twin: the same
 *  hotspot id, else the same label and text. */
export function restoreFocus(root: HTMLElement, k: FocusKey): void {
  const usable = (e: HTMLElement | null | undefined): e is HTMLElement => !!e && e.isConnected && !e.closest("[inert]");
  let target: HTMLElement | null | undefined = k.el;
  if (!usable(target) && k.hs) target = root.querySelector<HTMLElement>(`.scene-root .hs[data-hs="${CSS.escape(k.hs)}"]`);
  if (!usable(target)) {
    target = Array.from(root.querySelectorAll<HTMLElement>(k.el.tagName)).find((e) =>
      usable(e) && (e.getAttribute("aria-label") ?? undefined) === k.label && (e.textContent ?? undefined) === k.text);
  }
  if (usable(target)) target.focus({ preventScroll: true });
}

export class Game implements Runtime {
  ui: HTMLElement;
  private stage: HTMLElement;
  private atmo: Atmosphere;
  audio!: Audio;
  config!: GameConfig;
  state = new GameState();
  settings = new SettingsManager();
  saves!: SaveManager; // made at boot, with the configured slot count
  /** The tunable settings: config/game.yaml + admin overrides, from /api/config. */
  tuning!: Tuning;
  /** Play data for the admin, and the play clock behind the save's playtimeMs. */
  tel!: Telemetry;
  unlocks = new Unlocks();

  // Views (menus/overlays) stacked over the root. viewOpeners runs parallel to
  // viewStack: the function that opened each overlay, or null for a root view, so
  // a language change can rebuild the exact stack in place.
  private viewStack: HTMLElement[] = [];
  private viewOpeners: ((() => void) | null)[] = [];
  private viewRestore: ViewRestore[] = [];
  private pendingOpener?: () => void;
  private rootRender?: () => void;
  // >0 while a scene's onEnter or a hotspot's action chain is running; hotspot
  // clicks are ignored meanwhile so chains never interleave.
  private running = 0;
  private currentScene?: Scene;
  private chapterData?: ChapterData;
  private timers: number[] = [];
  private gen = 0; // scene generation; bumps on every enterScene
  private epochN = 0; // game-flow generation; bumps when the flow is aborted (menu, load, new chapter)
  /** The state as it stood when the last chain finished: what a save taken in the
   *  middle of a chain writes, so a save never holds half of a chain's effects
   *  (the sixth grave lit but its ghost not yet seen; a solve without its reward). */
  private stable?: SaveState;
  private unlockedChapters = new Set<string>();
  private saveSummaries: SaveSummary[] = [];
  currentPuzzleId = "";
  paused = false;
  private keyboard = false; // last input was the keyboard (restore focus after layers)

  constructor() {
    this.ui = document.getElementById("ui-layer")!;
    this.stage = document.getElementById("stage")!;
    this.atmo = new Atmosphere(document.getElementById("fx-layer") as HTMLCanvasElement);
    // No dust or fog animation behind a puzzle or close-up: nothing to see, all cost.
    new MutationObserver(() => this.atmo.setCovered(!!this.ui.querySelector(":scope > .scrim, :scope > .closeup")))
      .observe(this.ui, { childList: true });
  }

  // ---- boot ----
  async boot(): Promise<void> {
    await Promise.all([content.loadConfig(), content.loadTuning()]);
    this.config = content.config;
    this.tuning = content.tuning;
    this.state.incenseCap = this.tuning.hints.cap;
    this.state.incenseStart = this.tuning.hints.incenseStart;
    this.saves = new SaveManager(this.tuning.saves.slots);
    this.startTelemetry();
    // The session cookie first: settings, saves and progress are per player, and
    // asked for before it exists they come back 401 on a first visit. The string
    // tables don't need it, so they load alongside; the per-player requests then go
    // out together instead of one after another.
    await Promise.all([i18n.load(this.config.locales, this.config.defaultLocale), api.session(i18n.current)]);
    await Promise.all([this.settings.load(newPlayerSettings(this.config.defaultLocale, this.tuning.playerDefaults)), this.unlocks.load(), this.loadProgress(), this.refreshSaves()]);
    i18n.setLocale(this.settings.value.locale);
    this.settings.apply();
    this.atmo.setMotion(!this.settings.value.reduceMotion);
    this.audio = new Audio(this.settings.value, this.tuning);
    this.fitStage();
    window.addEventListener("resize", () => this.fitStage());
    i18n.onChange(() => this.rerenderTop());
    // Stuck with no incense: after hints.pityAfterMs of play without progress, a stick.
    window.setInterval(() => this.pityTick(), this.tuning.hints.pityCheckMs);
    window.addEventListener("keydown", (e) => { if (e.key === "Tab" || e.key === "Enter" || e.key === " ") this.keyboard = true; }, true);
    window.addEventListener("pointerdown", () => { this.keyboard = false; }, true);
    this.track("session_start");
    // Esc closes the menu on top (journal, hint, settings, save; pause resumes).
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!this.viewStack.length) { this.escapeInScene(e); return; }
      const i = this.viewStack.length - 1;
      if (!this.viewOpeners[i]) return; // a root screen, not a menu
      e.preventDefault();
      e.stopImmediatePropagation(); // the puzzle or close-up underneath keeps its Esc
      if (this.paused && this.viewStack[i].dataset.pause) this.resume(); else this.popView();
    });
    this.setRoot(() => screens.splash(this));
  }

  private fitStage(): void {
    const scale = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    this.stage.style.setProperty("--fit", String(scale));
    // Shrunk to a phone: hotspots, HUD and inventory grow so they stay ~44px to a finger.
    this.stage.classList.toggle("small", scale < 0.75);
  }

  // ---- view stack ----
  resetView(): void {
    clear(this.ui);
    this.viewStack = [];
    this.viewOpeners = [];
    this.viewRestore = [];
  }
  pushView(dim: boolean): HTMLElement {
    // z-index 50+ keeps every menu/overlay above the dialogue layer (30) and the
    // puzzle modal (40) — e.g. the hint panel opened from inside a puzzle.
    const overlayView = !!this.pendingOpener; // menus over the game (not a root screen)
    const o = el("div", {
      class: "fade view", style: `position:absolute;inset:0;z-index:${50 + this.viewStack.length};${dim ? "background:rgba(5,4,3,.82);" : ""}`,
      ...(overlayView ? { role: "dialog", "aria-modal": "true" } : {}),
    });
    // A menu over the game is modal: what is under it (scene, puzzle, dialogue, older
    // menus) can't be tabbed or clicked into, and focus comes back where it was.
    const restore: ViewRestore = { focus: overlayView ? focusKey(document.activeElement) : undefined, inert: [] };
    if (overlayView) {
      for (const c of Array.from(this.ui.children) as HTMLElement[]) {
        if (!c.inert && !c.classList.contains("tip")) { c.inert = true; restore.inert.push(c); }
      }
    }
    this.ui.append(o);
    this.viewStack.push(o);
    this.viewOpeners.push(this.pendingOpener ?? null);
    this.viewRestore.push(restore);
    // Keyboard and screen-reader users land inside the menu that just opened.
    setTimeout(() => {
      if (!o.isConnected || o.contains(document.activeElement)) return;
      o.querySelector<HTMLElement>("button:not([disabled]), [href], input, select, [tabindex]:not([tabindex='-1'])")?.focus({ preventScroll: true });
    }, 0);
    return o;
  }
  popView(): void {
    const o = this.viewStack.pop();
    o?.remove();
    const wasMenu = !!this.viewOpeners.pop();
    const r = this.viewRestore.pop();
    r?.inert.forEach((c) => { c.inert = false; });
    // The last menu over a scene closed: redraw it (a hint bought may show the refill,
    // a menu may have changed settings), then put focus back on what opened the menu.
    if (wasMenu && !this.viewStack.length && this.currentScene) this.renderCurrentScene();
    if (r?.focus) restoreFocus(this.ui, r.focus);
  }
  closeOverlay(): void { this.popView(); }
  back(): void { this.popView(); }

  /** Render a root view (scene or front-of-house screen) and remember how. */
  private setRoot(render: () => void): void {
    this.rootRender = render;
    render();
  }
  /** Open an overlay and remember its opener so it can be rebuilt. */
  private openOverlay(open: () => void): void {
    this.pendingOpener = open;
    try { open(); } finally { this.pendingOpener = undefined; }
  }
  /** Locale changed: rebuild the root, then re-open the same overlays on top. */
  private rerenderTop(): void {
    const openers = this.viewOpeners.filter((o): o is () => void => !!o);
    // The scene root no longer clears the whole UI, so take the overlays down
    // here before they are re-opened in the new language.
    while (this.viewStack.length) this.popView();
    this.rootRender?.();
    for (const o of openers) this.openOverlay(o);
  }

  // ---- routing (front of house) ----
  /** Leave the current game flow: every chain waiting on a dialogue, close-up, vision
   *  or puzzle is released and stops at its next step, and its re-render is skipped. */
  private abortFlow(): void {
    this.epochN++;
    this.gen++;
    this.stable = undefined;
    window.dispatchEvent(new Event(ABORT_EVENT));
  }
  epoch(): number { return this.epochN; }
  /** A chain ended: when none is left, remember this state as the consistent one. */
  private release(): void {
    this.running = Math.max(0, this.running - 1);
    if (this.running === 0 && this.currentScene) this.stable = this.state.toSave();
  }

  showMainMenu(): void {
    this.abortFlow();
    this.clearTimers();
    this.paused = false; this.currentScene = undefined; this.audio.stopAll(); this.atmo.set(undefined);
    this.clockSample();
    this.setRoot(() => screens.mainMenu(this));
  }
  showChapters(): void {
    this.abortFlow();
    this.clearTimers();
    this.paused = false; this.currentScene = undefined; this.audio.stopAll(); this.atmo.set(undefined);
    this.clockSample();
    this.setRoot(() => screens.chapters(this));
  }
  showCollection(): void { this.setRoot(() => screens.collection(this)); }
  showEndings(): void { this.setRoot(() => screens.endings(this)); }
  showSettings(): void { this.openOverlay(() => screens.settings(this)); }
  showSaveLoad(mode: "save" | "load"): void { this.openOverlay(() => screens.saveLoad(this, mode)); }
  showHint(): void { this.openOverlay(() => screens.hint(this)); }
  showJournal(): void { this.openOverlay(() => screens.journal(this)); }
  /** Esc in play: put down a held item, else open the pause menu — unless a puzzle,
   *  close-up or overlay is open (each closes itself on Esc). */
  private escapeInScene(e: KeyboardEvent): void {
    if (!this.currentScene || this.paused) return;
    if (this.ui.querySelector(":scope > .scrim, :scope > .closeup, :scope > [role=dialog]:not(.view)")) return;
    e.preventDefault();
    if (this.state.held) { this.state.held = null; this.renderCurrentScene(); return; }
    this.showPause();
  }
  showPause(): void {
    this.paused = true;
    this.clockSample();
    this.openOverlay(() => screens.pause(this));
    const top = this.viewStack[this.viewStack.length - 1];
    if (top) top.dataset.pause = "1";
  }
  resume(): void { this.paused = false; this.clockSample(); this.popView(); }

  // ---- chapters / new game / continue ----
  chapters(): ChapterInfo[] { return [...this.config.chapters].sort((a, b) => a.order - b.order); }
  isChapterUnlocked(id: string): boolean {
    const ch = content.chapterInfo(id);
    return !!ch && (ch.unlockedByDefault || this.unlockedChapters.has(id));
  }
  version(): string { return this.config.version; }

  async newGame(): Promise<void> {
    const first = this.chapters()[0];
    await this.startChapter(first.id);
  }
  async startChapter(id: string): Promise<void> {
    const ch = content.chapterInfo(id);
    if (!ch) return;
    this.abortFlow();
    this.state.reset();
    this.state.chapter = id;
    this.state.incense = this.tuning.hints.incenseStart;
    this.track("chapter_start", { chapter: id, scene: undefined });
    this.resetView();
    await this.enterScene(ch.startScene);
  }

  /** The end of a chapter: straight into the next one by order when the player has it
   *  unlocked and it is playable, else back to chapter select. */
  async nextChapter(): Promise<void> {
    const list = this.chapters();
    const next = list[list.findIndex((c) => c.id === this.state.chapter) + 1];
    if (next && next.playable && this.isChapterUnlocked(next.id)) await this.startChapter(next.id);
    else this.showChapters();
  }

  hasAnySave(): boolean { return this.saveSummaries.some((s) => s.savedAt); }
  continueLabel(): string {
    const latest = this.latestSave();
    if (!latest) return "";
    const ch = content.chapterInfo(latest.chapter);
    return ch ? `${t(ch.titleKey)}` : "";
  }
  private latestSave(): SaveSummary | undefined {
    return this.saveSummaries.filter((s) => s.savedAt).sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))[0];
  }
  async continueGame(): Promise<void> {
    const latest = this.latestSave();
    if (latest) await this.loadSlot(latest.slot);
    else await this.newGame();
  }

  // ---- play data ----
  private startTelemetry(): void {
    const tm = this.tuning.telemetry;
    this.tel = new Telemetry({
      post: (body) => api.events(body),
      beacon: (body) => navigator.sendBeacon?.("/api/events", new Blob([body], { type: "application/json" })) ?? false,
      now: () => Date.now(),
      sessionId: uuid4(crypto.getRandomValues(new Uint8Array(16))),
      meta: () => ({ locale: i18n.current, viewportW: window.innerWidth, viewportH: window.innerHeight, version: this.config.version }),
      tuning: this.tuning,
    });
    window.setInterval(() => void this.tel.flush(), tm.flushMs);
    window.setInterval(() => { this.clockSample(); if (this.playing()) this.track("heartbeat"); }, tm.heartbeatMs);
    document.addEventListener("visibilitychange", () => {
      this.clockSample();
      if (document.visibilityState === "hidden") void this.tel.flush();
    });
    window.addEventListener("pagehide", () => { this.clockSample(); this.tel.end(); });
    window.addEventListener("error", (e) => this.tel.error(String(e.message), `${e.filename?.split("/").pop() ?? ""}:${e.lineno ?? 0}`, this.where()));
    window.addEventListener("unhandledrejection", (e) => this.tel.error(String((e.reason as Error)?.message ?? e.reason), "promise", this.where()));
    api.onFailure((method, path, status) => this.tel.error(`${method} ${path.replace(/\/\d+$/, "/:n")} → ${status || "network"}`, "api", this.where()));
  }
  /** Playing = in a scene, not paused, tab in view: the time that counts as play. */
  private playing(): boolean { return !!this.currentScene && !this.paused && document.visibilityState === "visible"; }
  /** Bank the play time since the last sample into the save, then note what comes next. */
  private clockSample(): void { if (this.tel) this.state.playtimeMs += this.tel.clock.sample(Date.now(), this.playing()); }
  private where(): Pick<TelemetryEvent, "chapter" | "scene"> {
    return { chapter: this.state.chapter || undefined, scene: this.state.scene || undefined };
  }
  track(type: EventType, f: Omit<TelemetryEvent, "type" | "at"> = {}): void { this.tel?.track(type, { ...this.where(), ...f }); }

  // ---- saves ----
  private async refreshSaves(): Promise<void> { this.saveSummaries = await this.saves.list(); }
  async saveToSlot(slot: number): Promise<void> {
    const ch = content.chapterInfo(this.state.chapter);
    const label = `${ch ? t(ch.titleKey) : ""}${this.currentScene?.titleKey ? " · " + t(this.currentScene.titleKey) : ""}`;
    this.clockSample();
    // Mid-chain, the last consistent state; between chains, the state as it is.
    const snap = this.running > 0 && this.stable ? this.stable : this.state.toSave();
    await this.saves.write(slot, snap, label);
    await this.refreshSaves();
    if (slot !== 0) this.popView(); // close save screen
  }
  async loadSlot(slot: number): Promise<void> {
    this.clockSample();
    const r = await this.saves.read(slot);
    if (!r) return;
    if ("error" in r) { this.toast(t(r.error === "newer" ? "error.saveNewer" : "error.saveBroken")); return; }
    const info = content.chapterInfo(r.save.chapter);
    const data = info && await content.chapter(info.id).catch(() => undefined);
    if (!info || !data) { this.toast(t("error.saveBroken")); return; }
    // Content may have changed since the save: a renamed scene follows its alias, a
    // removed one opens at the chapter's start.
    const scene = resolveScene(r.save.scene, { ...data, startScene: info.startScene });
    this.abortFlow();
    this.state.load({ ...r.save, scene });
    this.paused = false;
    this.resetView();
    await this.enterScene(this.state.scene, true);
  }

  // ---- progress ----
  private async loadProgress(): Promise<void> {
    try {
      const local = JSON.parse(localStorage.getItem("hn.progress") || "{}") as { chapters?: string[] };
      (local.chapters ?? []).forEach((c) => this.unlockedChapters.add(c));
    } catch { /* ignore */ }
    const remote = (await api.getProgress()) as { chapters?: string[] } | null;
    remote?.chapters?.forEach((c) => this.unlockedChapters.add(c));
  }
  private async saveProgress(): Promise<void> {
    const data = { chapters: [...this.unlockedChapters] };
    try { localStorage.setItem("hn.progress", JSON.stringify(data)); } catch { /* ignore */ }
    await api.putProgress(data);
  }

  // ---- scene flow ----
  /** Warm the browser cache with the backgrounds of the scenes one step away, so the
   *  next scene change doesn't wait on a 200 KB picture. Runs after the current
   *  scene's own picture has had a head start. */
  private preloadNeighbours(scene: Scene): void {
    const ids = new Set<string>();
    const walk = (acts?: Action[]): void => {
      for (const a of acts ?? []) {
        if (a.op === "goto") ids.add(a.scene);
        else if (a.op === "if") { walk(a.then); walk(a.else); }
      }
    };
    walk(scene.onEnter);
    for (const h of scene.hotspots ?? []) { walk(h.actions); for (const u of Object.values(h.use ?? {})) walk(u); }
    if (scene.continueScene && !scene.continueScene.startsWith("@")) ids.add(scene.continueScene);
    ids.delete(scene.id);
    const ch = this.state.chapter;
    window.setTimeout(() => {
      for (const id of ids) void content.scene(ch, id).then((s) => {
        if (!s) return;
        // What the scene would show on arrival: its current background and layers.
        for (const ref of [sceneBg(s, this.state), ...sceneLayers(s, this.state)]) {
          const src = content.asset(ref);
          if (src) new Image().src = src;
        }
      });
    }, this.tuning.ui.preloadDelayMs);
  }

  /** `restoring`: entered from a save. onEnter still runs (music, intros guarded by
   *  flags) but can tell, via {env:"restoring"}, not to count the visit again. */
  private async enterScene(sceneId: string, restoring = false, transition?: Transition): Promise<void> {
    // Counted from the start so the old scene can't be clicked while the new one loads.
    this.running++;
    try {
      const scene = await content.scene(this.state.chapter, sceneId);
      if (!scene) {
        this.toast(t("error.missingScene", { id: sceneId }));
        return;
      }
      this.chapterData = await content.chapter(this.state.chapter);
      this.gen++;
      this.clearTimers();
      this.syncEnv();
      this.currentScene = scene;
      this.state.scene = sceneId;
      this.state.seen.add(`scene:${sceneId}`);
      this.atmo.setMotion(!this.settings.value.reduceMotion);
      this.atmo.set(scene.ambientFx);
      if (scene.ambient !== undefined) this.audio.playAmbient(scene.ambient);
      this.resetView(); // a new scene starts clean: no pause menu or stale layers on top
      this.paused = false;
      this.clockSample();
      this.track("scene_enter", restoring ? { data: { restored: true } } : {});
      this.setRoot(() => this.renderCurrentScene());
      this.curtain(transition);
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) this.ui.querySelector<HTMLElement>(".chhdr .st")?.focus({ preventScroll: true });
      const live = document.getElementById("sr-live");
      if (live && scene.titleKey) live.textContent = t(scene.titleKey);
      this.armTimers(scene);
      this.preloadNeighbours(scene);
      this.state.env.restoring = restoring;
      try { await runActions(scene.onEnter, this); } finally { this.state.env.restoring = false; }
      if (this.currentScene?.id === sceneId && scene.hotspots?.some((h) => !h.nav && !h.subtle)) this.tip("hotspots");
      // Saved after onEnter, so a save holds what entering already did (a visit counted).
      if (this.currentScene?.id === sceneId) this.autosave();
    } finally {
      this.release();
    }
    // onEnter may have changed flags/inventory: redraw if we're still here and idle.
    if (this.currentScene?.id === sceneId && this.viewStack.length === 0 && this.running === 0) this.renderCurrentScene();
  }

  /** Mirror settings that content can branch on (e.g. softer scares). */
  private syncEnv(): void {
    this.state.env.reduceScare = this.settings.value.reduceScare;
  }

  private clearTimers(): void {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers = [];
  }
  /** Scene timers fire once, after the player has spent `afterMs` idle in the scene
   *  with `requires` holding. Time spent paused, in a puzzle or dialogue, or before
   *  the condition became true does not count, so a timer gated on an item starts
   *  when the item is picked up and a pause never drops it. */
  private armTimers(scene: Scene): void {
    const TICK = 1000;
    for (const tm of scene.timers ?? []) {
      const g0 = this.gen;
      // Time already spent here on earlier visits counts (kept in the save), so
      // "3 minutes after the comb" doesn't restart every time the room is re-entered.
      const key = `tm:${scene.id}:${tm.id}`;
      const saved = this.state.getFlag(key);
      if (this.state.getFlag(`${key}:done`)) continue; // fires once per playthrough
      let elapsed = typeof saved === "number" ? saved : 0;
      const tick = (): void => {
        if (this.gen !== g0) return; // left the scene
        const busy = this.paused || this.running > 0 || this.viewStack.length > 0 || !!this.ui.querySelector(".scrim,.dlg-layer");
        const r = timerStep({ elapsed, busy, requiresOk: evalCond(tm.requires, this.state), afterMs: tm.afterMs, tick: TICK, done: false });
        if (r.elapsed !== elapsed) { elapsed = r.elapsed; this.state.setFlag(key, elapsed); }
        if (r.fire) { this.state.setFlag(`${key}:done`, true); void this.runChain(tm.actions); return; }
        this.timers.push(window.setTimeout(tick, TICK));
      };
      this.timers.push(window.setTimeout(tick, TICK));
    }
  }
  private async runChain(actions: Action[]): Promise<void> {
    const g0 = this.gen;
    this.syncEnv();
    this.running++;
    try { await runActions(actions, this); } finally { this.release(); }
    this.autosave();
    if (this.gen === g0 && this.viewStack.length === 0) this.renderCurrentScene();
  }

  /** Rebuild only the scene layer. A dialogue, puzzle or vision that a running
   *  action chain is awaiting sits beside it in the UI layer; wiping it (as a full
   *  reset did on drop / right-click / locale change) left the chain waiting
   *  forever, `running` stuck above 0, and every hotspot dead. */
  private renderCurrentScene(): void {
    if (!this.currentScene) return;
    let layer = this.ui.querySelector<HTMLElement>(":scope > .scene-root");
    if (!layer) {
      this.resetView();
      layer = el("div", { class: "scene-root" });
      this.ui.append(layer);
    }
    const deps: SceneDeps = {
      state: this.state,
      asset: (r) => content.asset(r),
      itemDef: (id) => this.config.items[id] as ItemDef | undefined,
      onHotspot: (hs) => void this.onHotspot(hs),
      goto: (s) => this.goto(s),
      openHint: () => { this.currentPuzzleId = this.scenePuzzleForHint(); this.showHint(); },
      openJournal: () => this.showJournal(),
      openPause: () => this.showPause(),
      reduceMotion: () => this.settings.value.reduceMotion,
      incenseCap: () => this.tuning.hints.cap,
      onItem: (id) => {
        if (this.running > 0) return;
        const f = focusKey(document.activeElement);
        this.state.held = this.state.held === id ? null : id;
        this.renderCurrentScene();
        if (f) restoreFocus(this.ui, { ...f, label: f.label, text: f.text }); // same slot, now pressed
      },
      onInspect: (id) => void this.inspectItem(id),
      onDrop: () => { this.state.held = null; this.renderCurrentScene(); },
    };
    renderScene(layer, this.currentScene, deps);
  }

  private async onHotspot(hs: Hotspot): Promise<void> {
    if (this.running > 0) return; // a dialogue/action chain is already in progress
    const g0 = this.gen;
    const sid = this.currentScene?.id; // before the chain: a goto would change it
    const held = hs.nav ? null : this.state.held;
    // Holding something: use it here if this hotspot accepts it, otherwise say so.
    const actions: Action[] = held
      ? hs.use?.[held] ?? [{ op: "say", text: "common.cantUse" }]
      : hs.actions;
    if (held) { this.state.held = null; this.renderCurrentScene(); } // used (or refused) once per click
    this.syncEnv();
    this.running++;
    try {
      await runActions(actions, this);
    } finally {
      this.release();
    }
    if (hs.once && !held) this.state.seen.add(`hs:${sid}:${hs.id}`);
    // Looked at: the ring dims. A changed state counts as looked at once clicked —
    // but not when the click was only a refused item ("can't use that here").
    const refused = !!held && !hs.use?.[held];
    if (!refused) {
      this.state.seen.add(`v:${sid}:${hs.id}`);
      if (hs.changedWhen && evalCond(hs.changedWhen, this.state)) this.state.seen.add(`chg:${sid}:${hs.id}`);
      // A look or an item use can set flags without a pickup, solve or scene change:
      // save it, or a reload rolls it back and a one-time scare plays again.
      this.autosave();
    }
    if (this.gen === g0 && this.viewStack.length === 0) {
      this.renderCurrentScene();
      // A keyboard player lands back on the spot they opened, not at the top of the page.
      // A hotspot that went away (an item taken) hands focus to the next one along.
      if (this.keyboard) {
        const hsEls = Array.from(this.ui.querySelectorAll<HTMLElement>(".scene-root .hs[data-hs]"));
        (hsEls.find((e) => e.dataset.hs === hs.id) ?? hsEls[0])?.focus({ preventScroll: true });
      }
    }
  }

  /** "Xem" on an inventory item: the chapter's itemActions, else its description. */
  private async inspectItem(id: string): Promise<void> {
    if (this.running > 0) return;
    this.state.held = null;
    this.renderCurrentScene();
    const acts = this.chapterData?.itemActions?.[id];
    const def = this.config.items[id] as ItemDef | undefined;
    await this.runChain(acts ?? [{ op: "say", text: def?.descKey ?? "common.nothing" }]);
  }

  /** The puzzle the HUD hint should talk about: the first unsolved puzzle behind a
   *  currently visible hotspot, else the scene-wide "_scene" hint, else none. */
  private scenePuzzleForHint(): string {
    const sc = this.currentScene;
    if (!sc) return "";
    return hintFor(sc, this.chapterData, (c) => evalCond(c, this.state), (id) => this.state.solved.has(id));
  }

  // ---- Runtime impl ----
  goto(scene: string, transition?: Transition): void {
    this.gen++; // supersede any in-flight action chain re-render
    this.state.held = null;
    // An ending's Continue leaving the chapter: the chapter is finished.
    if (scene.startsWith("@") && this.currentScene?.continueScene === scene) this.track("chapter_end");
    if (scene === "@menu") { this.showMainMenu(); return; }
    if (scene === "@chapters") { this.showChapters(); return; }
    if (scene === "@next") { void this.nextChapter(); return; }
    void this.enterScene(scene, false, transition);
  }
  /** A fade (or slow fade) brings the new scene up out of black. It never blocks input
   *  and is skipped under reduce-motion; a cut, or no transition, shows it at once. */
  private curtain(transition?: Transition): void {
    this.ui.querySelector(":scope > .curtain")?.remove();
    const ms = transition ? CURTAIN_MS[transition] : 0;
    if (!ms || this.settings.value.reduceMotion) return;
    const c = el("div", { class: "curtain", "aria-hidden": "true", style: `animation-duration:${ms}ms` });
    c.addEventListener("animationend", () => c.remove());
    this.ui.append(c);
  }
  dialogue(lines: DialogueLine[]): Promise<void> {
    // Modal like a close-up: Tab can't wander onto the hotspots behind the box.
    return this.modal(() => playDialogue(this.ui, lines, {
      state: this.state,
      runChoice: (actions) => runActions(actions, this),
      reduceMotion: () => this.settings.value.reduceMotion,
      // Reduce-scare drops the shakes and flickers written on dialogue lines too.
      onFx: (k) => { if (!this.settings.value.reduceScare) this.fx2(k); },
      paused: () => this.paused || this.viewStack.length > 0,
      tuning: this.tuning,
    }));
  }
  /** While a puzzle or close-up is open the scene behind it can't be tabbed into. */
  private async modal<T>(open: () => Promise<T>): Promise<T> {
    const root = this.ui.querySelector<HTMLElement>(":scope > .scene-root");
    const was = root?.inert ?? false;
    const opener = focusKey(document.activeElement);
    if (root) root.inert = true;
    try { return await open(); } finally {
      if (root) root.inert = was;
      // Closed with the mouse or by a timer, focus would fall to the page: put it back
      // on whatever opened the puzzle or close-up.
      if (opener && (!document.activeElement || document.activeElement === document.body)) restoreFocus(this.ui, opener);
    }
  }
  puzzle(def: AnyPuzzle): Promise<boolean> {
    this.ui.querySelector(":scope > .tip")?.remove(); // a tip must not sit over the puzzle
    return this.modal(() => openPuzzle(this.ui, def, {
      onHint: () => { this.currentPuzzleId = def.id; this.showHint(); },
      incense: () => [this.state.incense, this.tuning.hints.cap],
      reduceScare: this.settings.value.reduceScare,
      volume: () => this.settings.value.volMaster * this.settings.value.volSfx,
      tuning: this.tuning,
      sound: (s) => this.sound(s),
      asset: (r) => content.asset(r),
      // Wrong-attempt consequences (lamp flicker, a flag) run alongside the open puzzle.
      onWrong: () => { this.track("puzzle_wrong", { puzzle: def.id }); this.tip("hint"); if (def.onWrong) void runActions(def.onWrong, this); },
      // The hint tip can't show over a puzzle, so the first wrong answer of the game
      // says it in the puzzle's own feedback line instead.
      wrongNote: () => {
        if (this.state.getFlag("tip:hint")) return undefined;
        this.state.setFlag("tip:hint", true);
        return t("tip.hintInline");
      },
      // A lock that needs a date looked up can open the almanac on top of itself.
      openAlmanac: (def.kind === "codelock" || def.almanac) && this.state.inventory.has("calendar") && this.chapterData?.puzzles?.almanac
        ? () => { const prev = this.currentPuzzleId; void this.puzzleById("almanac").then(() => { this.currentPuzzleId = prev; }); }
        : undefined,
    }));
  }
  async puzzleById(id: string): Promise<boolean> {
    const def = this.currentScene?.puzzles?.[id] ?? this.chapterData?.puzzles?.[id];
    if (!def) { this.toast(t("error.missingPuzzle", { id })); return false; }
    this.currentPuzzleId = id;
    this.track("puzzle_open", { puzzle: id });
    const solved = await this.puzzle(def);
    if (solved) {
      const first = !this.state.solved.has(id);
      this.track("puzzle_solve", { puzzle: id, data: { first } });
      this.state.solved.add(id);
      // Each puzzle solved for the first time earns incense back, up to the cap.
      const h = this.tuning.hints;
      if (first && h.perSolve && def.kind !== "almanac" && this.state.incense < h.cap) {
        this.setIncense(Math.min(h.cap, this.state.incense + h.perSolve));
        this.toast(t("hint.earned", { n: h.perSolve }));
      }
      await runActions(def.onSolve, this);
      if (first) this.autosave();
    } else {
      this.track("puzzle_close", { puzzle: id });
      if (def.kind !== "almanac") this.tip("hint");
      await runActions(def.onFail, this);
    }
    return solved;
  }
  sound(id: string): void { this.audio.playSfx(id); }
  refresh(): void { if (this.viewStack.length === 0) this.renderCurrentScene(); }
  music(track: string | null): void { this.audio.playMusic(track); }
  ambient(track: string | null): void { this.audio.playAmbient(track); }
  // Reduce-scare drops scripted shakes and lamp flickers as well as the ones on lines.
  fx(kind: "shake" | "flicker"): void { if (!this.settings.value.reduceScare) this.fx2(kind); }
  private fx2(kind: "shake" | "flicker"): void {
    if (this.settings.value.reduceMotion) return;
    if (kind === "flicker") this.atmo.flicker();
    // Animate the individual `translate` property so it composes with the stage's
    // `transform: scale(--fit)` instead of replacing it (which made the frame jump).
    else this.stage.animate(
      [{ translate: "0 0" }, { translate: "-6px 4px" }, { translate: "5px -3px" }, { translate: "0 0" }],
      { duration: 320 }
    );
  }
  note(key: TextKey): void { this.state.setFlag(`note:${key}`, true); }
  give(item: string): void {
    this.state.inventory.set(item, (this.state.inventory.get(item) ?? 0) + 1);
    if (this.state.inventory.size >= 2) this.tip("items");
    this.autosave();
  }
  /** Progress is saved on entering a scene, on each first solve and on each pickup,
   *  so closing the tab loses little. Coalesced: one write per burst of changes. */
  private autosaveTimer = 0;
  private autosave(): void {
    if (this.running === 0 && this.currentScene) this.stable = this.state.toSave();
    if (!this.settings.value.autosave || !this.currentScene) return;
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => { if (this.currentScene) void this.saveToSlot(0); }, this.tuning.saves.autosaveDebounceMs);
  }
  take(item: string): void { // consumes the whole stack
    this.state.inventory.delete(item);
    if (this.state.held === item) this.state.held = null;
  }
  vision(img: string | undefined, text: TextKey | undefined, speaker: TextKey | undefined, soft: boolean, ghost?: "face", calm = false, veil = false): Promise<void> {
    const reduce = this.settings.value.reduceScare;
    this.ui.querySelector(":scope > .tip")?.remove();
    return this.modal(() => showVision(this.ui, content.asset(img), text, speaker, { soft: soft || reduce, reduceMotion: this.settings.value.reduceMotion, ghost, calm, veil }));
  }
  document(doc: DocumentDef): Promise<void> { return this.modal(() => showDocument(this.ui, doc)); }
  inspect(item: string): Promise<void> {
    const def = this.config.items[item] as ItemDef | undefined;
    return this.modal(() => showKeepsake(this.ui, def, content.asset(def?.icon)));
  }
  setIncense(n: number): void {
    // Never more than the HUD's cap: the altar refill tops up, it doesn't overflow.
    const cap = this.tuning.hints.cap;
    if (n > this.state.incense) n = Math.min(n, Math.max(cap, this.state.incense));
    this.state.incense = n;
    this.ui.querySelectorAll<HTMLElement>(".hintpill").forEach((b) => paintIncense(b, n, this.tuning.hints.cap));
  }
  drop(): void { this.state.held = null; }
  async closeup(id: string): Promise<void> {
    const def = this.chapterData?.closeups?.[id];
    if (!def) { this.toast(t("error.missingCloseup", { id })); return; }
    // The first look writes its fact to the journal; the entry remembers the
    // close-up so the journal can open it again.
    // A take close-up logs only once the thing is actually taken (else the journal
    // would claim the almanac was picked up while it is still in the tree).
    const logOnTake = def.kind === "take" && !!def.action;
    const fresh = !!def.logKey && !this.state.getFlag(`note:${def.logKey}`);
    let logged: TextKey | undefined;
    if (fresh && !logOnTake) {
      this.state.setFlag(`note:${def.logKey}`, `cc:${id}`);
      logged = def.logLabelKey ?? def.logKey;
    }
    this.ui.querySelector(":scope > .tip")?.remove();
    const r = await this.modal(() => showCloseup(this.ui, def, {
      asset: (ref) => content.asset(ref),
      bg: content.asset(def.bg ?? this.currentBg()),
      allowAction: !!def.action && evalCond(def.action.requires, this.state),
      logged,
      reduceMotion: this.settings.value.reduceMotion,
      sound: (s) => this.sound(s),
    }));
    // The journal tip comes once the close-up is closed (never over it), only when
    // something was actually written, and after any dialogue the action starts.
    const wrote = fresh && (!logOnTake || r === "action");
    if (r === "action" && def.action) {
      if (fresh && logOnTake && def.logKey) {
        this.state.setFlag(`note:${def.logKey}`, `cc:${id}`);
        this.toast(`${t("cc.logged")} · ${t(def.logLabelKey ?? def.logKey)}`);
      }
      await runActions(def.action.actions, this);
    }
    if (wrote) this.firstNote();
  }
  private firstNote(): void {
    if (this.state.getFlag("tip:journal")) return;
    this.tip("journal");
    // Point at the journal button once.
    this.ui.querySelectorAll<HTMLElement>(".hud .rb")[0]?.classList.add("pulse");
  }
  /** Re-open a logged close-up from the journal: look only, no buttons that act. */
  async reopenCloseup(id: string): Promise<void> {
    const def = this.chapterData?.closeups?.[id];
    if (!def || this.running > 0) return;
    this.running++;
    try {
      await this.modal(() => showCloseup(this.ui, def, {
        asset: (ref) => content.asset(ref), bg: content.asset(def.bg ?? this.currentBg()),
        allowAction: false, reduceMotion: this.settings.value.reduceMotion, sound: (s) => this.sound(s),
      }));
    } finally { this.release(); }
  }
  closeupThumb(id: string): string | undefined {
    const def = this.chapterData?.closeups?.[id];
    const img = def?.faces.find((f) => f.visuals?.length)?.visuals?.[0].img;
    return content.asset(img ?? def?.bg ?? this.currentBg());
  }
  async unlockCollectible(id: string): Promise<void> { await this.unlocks.unlockCollectible(id); }
  unlockChapter(id: string): void { this.unlockedChapters.add(id); void this.saveProgress(); }
  async unlockEnding(id: string): Promise<void> { await this.unlocks.unlockEnding(id); }
  ending(id: string): void {
    this.clearTimers();
    void this.unlocks.unlockEnding(id);
    this.currentScene = undefined;
    this.setRoot(() => this.renderEnding(id));
  }
  private renderEnding(id: string): void {
    const def = this.config.endings.find((e) => e.id === id);
    this.resetView();
    const o = this.pushView(true);
    o.append(el("div", { style: "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;text-align:center;padding:80px" }, [
      el("span", { class: "lbl" }, t("ending.reached")),
      el("h1", { class: "sr", style: "font-size:56px;color:var(--cream);margin:0" }, def ? t(def.nameKey) : id),
      el("p", { class: "bd", style: "max-width:600px;font-size:calc(20px * var(--ui-scale));font-family:var(--serif)" }, def ? t(def.bodyKey) : ""),
      el("button", { class: "btn", type: "button", onclick: () => this.showMainMenu() }, t("common.toMenu")),
    ]));
  }
  async save(): Promise<void> { await this.saveToSlot(0); }

  // ---- helpers used by screens ----
  /** The current scene's background as it looks now (a close-up blurs it behind itself). */
  private currentBg(): string | undefined {
    return this.currentScene ? sceneBg(this.currentScene, this.state) : undefined;
  }
  menuBg(): string { return content.asset("bg/menu.jpg")!; }
  journalFamily(): { titleKey: TextKey; bodyKeys: TextKey[] } | undefined {
    const f = this.chapterData?.journal?.family;
    return f && evalCond(f.requires, this.state) ? f : undefined;
  }
  hasAlmanac(): boolean { return this.state.inventory.has("calendar"); }
  keepsakesHeld(): string[] {
    return [...this.state.inventory.keys()].filter((id) => (this.config.items[id] as ItemDef | undefined)?.keepsake);
  }
  journalNotes(): TextKey[] {
    return Object.keys(this.state.flags).filter((k) => k.startsWith("note:")).map((k) => k.slice(5));
  }
  /** The close-up a journal note came from, if any (its thumbnail re-opens it). */
  noteCloseup(key: TextKey): string | undefined {
    const v = this.state.getFlag(`note:${key}`);
    return typeof v === "string" && v.startsWith("cc:") ? v.slice(3) : undefined;
  }
  hintLevels(puzzleId: string): TextKey[] {
    const h = this.currentScene?.hints?.[puzzleId] ?? this.chapterData?.hints?.[puzzleId];
    return h?.levels ?? [];
  }
  /** Hint levels already bought live in the save (as flags), so loading a game
   *  doesn't make the player pay for them again. */
  /** Signposts (where to go next) are free; only puzzle hints burn incense. */
  hintFree(puzzleId: string): boolean {
    return !!(this.currentScene?.hints?.[puzzleId] ?? this.chapterData?.hints?.[puzzleId])?.free;
  }
  hintShown(puzzleId: string): number {
    const v = this.state.getFlag(`hintlv:${puzzleId}`);
    return typeof v === "number" ? v : 0;
  }
  burnIncense(puzzleId: string): boolean {
    const levels = this.hintLevels(puzzleId);
    const shown = this.hintShown(puzzleId);
    if (shown >= levels.length) return false;
    const free = this.hintFree(puzzleId);
    if (!free) {
      if (this.state.incense <= 0) return false;
      this.state.incense--;
    }
    this.state.setFlag(`hintlv:${puzzleId}`, shown + 1);
    this.track("hint", { puzzle: puzzleId, data: { level: shown + 1, free } });
    // The HUD under the overlay still shows the old count; update it in place.
    this.ui.querySelectorAll<HTMLElement>(".hintpill").forEach((b) => paintIncense(b, this.state.incense, this.tuning.hints.cap));
    return true;
  }
  setLocale(loc: Locale): void {
    this.settings.value.locale = loc;
    i18n.setLocale(loc);
    void this.settings.save();
  }
  audioUpdate(): void { this.audio.updateSettings(this.settings.value); }
  private stuckMs = 0;
  private progressSig = "";
  private pityTick(): void {
    if (!this.currentScene || this.paused) return;
    const sig = `${this.state.solved.size}:${Object.keys(this.state.flags).length}:${this.state.inventory.size}`;
    if (sig !== this.progressSig) { this.progressSig = sig; this.stuckMs = 0; return; }
    const h = this.tuning.hints;
    this.stuckMs += h.pityCheckMs;
    if (h.pityGrant > 0 && this.state.incense <= 0 && this.stuckMs >= h.pityAfterMs) {
      this.stuckMs = 0;
      this.setIncense(h.pityGrant);
      this.toast(t("hint.pity"));
    }
  }
  /** A one-time tip (once per playthrough), shown at the moment it is useful. */
  tip(id: string): void {
    if (this.state.getFlag(`tip:${id}`)) return;
    // Never over a puzzle or close-up (it would cover what the player is reading);
    // the tip waits for the next moment it applies.
    if (this.ui.querySelector(":scope > .scrim, :scope > .closeup")) return;
    this.state.setFlag(`tip:${id}`, true);
    this.ui.querySelector(":scope > .tip")?.remove();
    const node = el("div", { class: "panel tip fade", role: "status" }, [
      el("span", { class: "lbl" }, t("tip.label")),
      el("p", { class: "bd", style: "margin:0" }, t(`tip.${id}`)),
      el("button", { class: "tip-x", type: "button", "aria-label": t("common.close"), onclick: () => node.remove() }, "✕"),
    ]);
    this.ui.append(node);
    // Stays while the pointer or focus is on it, so it can be read at any speed.
    let left = this.tuning.ui.tipMs;
    let since = Date.now();
    let timer = window.setTimeout(() => node.remove(), left);
    const hold = (): void => { clearTimeout(timer); left -= Date.now() - since; };
    const go = (): void => { since = Date.now(); timer = window.setTimeout(() => node.remove(), Math.max(left, this.tuning.ui.tipMinMs)); };
    node.addEventListener("pointerenter", hold); node.addEventListener("pointerleave", go);
    node.addEventListener("focusin", hold); node.addEventListener("focusout", go);
  }
  toast(msg: string): void {
    const node = el("div", { class: "panel fade", role: "status", style: "position:absolute;left:50%;top:40px;transform:translateX(-50%);padding:12px 20px;z-index:100" }, [el("span", { class: "bd" }, msg)]);
    this.ui.append(node);
    setTimeout(() => node.remove(), this.tuning.ui.toastMs);
  }
}
