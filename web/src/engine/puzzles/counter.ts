// Counter: wind a tape to a position and press play.
import type { CounterPuzzle, TapeLine } from "../types";
import { t } from "../i18n";
import { el, clear, onAbort } from "../dom";
import { hintPill, isTop, shell, setStatus, solvedFlash, type PuzzleDeps } from "./shell";
import { blankStepMs, counterAt, counterShows, plainLine, segmentAt, splitSpeaker, tapeSegments, tapeWords, windTape, zoneAt } from "./check";
import { tapeSound } from "../tapesound";

// ---- counter (tape counter: wind to a position, press play) ----
export function counter(host: HTMLElement, def: CounterPuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.deck) return deckPlayer(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const max = 10 ** def.digits;
    let pos = 0;
    const display = el("div", { class: "sr", style: "font-size:56px;letter-spacing:.2em;color:#1c1208;background:linear-gradient(180deg,#8a6a2a,#ecd08c 50%,#8a6a2a);padding:6px 22px;border-radius:6px;min-width:200px;text-align:center" });
    // What plays is a log: each line is read as it appears.
    const transcript = el("div", { class: "panel", role: "log", "aria-live": "polite", style: "padding:14px 18px;min-height:96px;display:flex;flex-direction:column;gap:6px" });
    const live = el("p", { class: "vh", "aria-live": "polite" });
    let annT = 0;
    const show = () => { display.textContent = String(pos).padStart(def.digits, "0"); };
    // The buttons keep focus, so the counter is read out, once a burst of presses stops.
    const step = (d: number) => {
      pos = (pos + d + max) % max; show();
      clearTimeout(annT); annT = window.setTimeout(() => setStatus(live, display.textContent ?? "", ""), 250);
    };
    const btn = (label: string, d: number, aria: string) =>
      el("button", { class: "btn2", type: "button", style: "height:44px;padding:0 14px", "aria-label": aria, onclick: () => step(d) }, label);
    show();
    s.body.append(
      def.coverKey ? el("p", { class: "bd", style: "text-align:center;font-family:var(--hand);font-size:calc(20px * var(--ui-scale));margin-bottom:12px" }, t(def.coverKey)) : el("div"),
      el("div", { style: "display:flex;align-items:center;justify-content:center;gap:8px" }, [
        btn("◀◀", -100, t("puzzle.counter.back100")), btn("◀", -10, t("puzzle.counter.back10")), btn("‹", -1, t("puzzle.counter.back1")),
        display,
        btn("›", 1, t("puzzle.counter.fwd1")), btn("▶", 10, t("puzzle.counter.fwd10")), btn("▶▶", 100, t("puzzle.counter.fwd100")),
      ]),
      el("div", { style: "height:14px" }), transcript, live,
    );
    transcript.append(el("p", { class: "bd mut" }, t("puzzle.counter.idle")));
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      clear(transcript);
      if (counterAt(def, pos)) { solvedFlash(s, deps); return; }
      const stop = def.stops.find((x) => x.value === pos);
      if (stop) {
        deps.sound?.("tape");
        stop.lineKeys.forEach((k) => transcript.append(el("p", { class: "bd", style: "font-family:var(--serif);font-size:calc(19px * var(--ui-scale));font-style:italic" }, plainLine(t(k)))));
        s.feedback.textContent = "";
      } else {
        transcript.append(el("p", { class: "bd mut", style: "font-style:italic" }, t(def.wrongKey ?? "puzzle.counter.static")));
        deps.sound?.("static");
      }
    } }, t("puzzle.counter.play")), s.footer.firstChild);
  });
}

// ---- the tape deck: the radio fills the stage ----

type Mode = "stop" | "play" | "ff" | "rew";
type KeyId = "rec" | "play" | "rew" | "ff" | "stop" | "eject";
const KEYS: { id: KeyId; icon: string }[] = [
  { id: "rec", icon: '<circle cx="6.5" cy="4" r="3.2" fill="#b8473a"/>' },
  { id: "play", icon: '<path d="M4 0.5 L10 4 L4 7.5 Z" fill="currentColor"/>' },
  { id: "rew", icon: '<path d="M6.5 0.5 L1 4 L6.5 7.5 Z M12.5 0.5 L7 4 L12.5 7.5 Z" fill="currentColor"/>' },
  { id: "ff", icon: '<path d="M0.5 0.5 L6 4 L0.5 7.5 Z M6.5 0.5 L12 4 L6.5 7.5 Z" fill="currentColor"/>' },
  { id: "stop", icon: '<rect x="3.5" y="0.5" width="6" height="7" fill="currentColor"/>' },
  { id: "eject", icon: '<path d="M6.5 0 L11 5 H2 Z M2 6.3 H11 V8 H2 Z" fill="currentColor"/>' },
];
const REEL = '<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><g stroke="#e9e2d2" stroke-width="2.2" stroke-linecap="round"><path d="M14 3 V7 M14 21 V25 M3 14 H7 M21 14 H25 M6.2 6.2 L9 9 M19 19 L21.8 21.8 M21.8 6.2 L19 9 M9 19 L6.2 21.8"/></g></svg>';
const SPEAKER_ON = '<path d="M12 5 Q14 8 12 11 M14.5 3 Q18 8 14.5 13" stroke-linecap="round"/>';
/** How far a cone swells at full sound (an effect, not a rule). Winding past a voice
 *  shakes them harder, so the place shows without sound too (never as words). */
const CONE_SWELL = 0.022;
const WIND_VOICE_AMP = 1.4;

/** The tape deck drawn as the radio. PLAY plays, STOP stops, REWIND and FAST-FORWARD
 *  wind while held, and the painted keys go down under the finger. The tape is not
 *  at its head when the deck opens and the counter reads 000 there, so Grandma's
 *  numbers only line up once the tape is rewound to its head and the counter reset.
 *  What the tape holds plays word by word in the game's dialogue box; the puzzle is
 *  solved when the stretch at the solution has played to its end. */
function deckPlayer(host: HTMLElement, def: CounterPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const d = def.deck!;
    const segs = tapeSegments(def);
    const scares = !deps.reduceScare;
    let muted = false;
    const snd = tapeSound(() => (muted ? 0 : deps.volume?.() ?? 1));
    const scrim = el("div", { class: "scrim fade deckstage", role: "dialog", "aria-modal": "true", "aria-labelledby": `pz-${def.id}` });
    const art = deps.asset?.(d.art);
    if (art) scrim.style.backgroundImage = `url('${art}')`;
    const slice = (x: number, y: number) => (art ? `background-image:url('${art}');background-position:${-x}px ${-y}px;` : "");

    // The painted cones themselves swell with the sound.
    const cones = d.cones.map((p) => el("div", { class: "dk-cone", "aria-hidden": "true", style: `left:${p.x}px;top:${p.y}px;width:${p.d}px;height:${p.d}px` },
      [el("div", { style: `width:1280px;height:720px;${slice(p.x, p.y)}` })]));
    // The oil lamp's glow, the vignette, and the dip when something is wrong.
    const lamp = el("div", { class: "dk-lamp", "aria-hidden": "true" });
    const dim = el("div", { class: "dk-dim", "aria-hidden": "true" });

    // Grandma's pencil on the cassette label, faint like the painting.
    const label = el("div", { class: "dk-label", "aria-hidden": "true", style: `left:${d.label.x}px;top:${d.label.y}px;width:${d.label.w}px` }, [
      el("span", { class: "dk-for" }, t(d.labelKey)),
      el("span", { class: "dk-marks" }, t(d.marksKey)),
    ]);
    const reels = d.reels.map((p) => el("div", { class: "dk-reel", "aria-hidden": "true", style: `left:${p.x}px;top:${p.y}px`, html: REEL }));

    // The mechanical counter: one drum per digit, turned by translating its strip.
    const strips: HTMLElement[] = [];
    const count = el("div", { class: "dk-count", "aria-hidden": "true", style: `left:${d.counter.x}px;top:${d.counter.y}px` },
      Array.from({ length: def.digits }, () => {
        const strip = el("div", { class: "dk-strip" }, Array.from({ length: 10 }, (_, n) => el("div", {}, String(n))));
        strips.push(strip);
        return el("div", { class: "dk-drum" }, [strip, el("div", { class: "dk-shade" })]);
      }));
    const resetBtn = el("button", { class: "dk-reset", type: "button", "aria-label": t("puzzle.deck.reset"),
      style: `left:${d.reset.x}px;top:${d.reset.y}px;width:${d.reset.w}px;height:${d.reset.h}px`, onclick: () => resetCounter() }) as HTMLButtonElement;

    // The six keys: slices of the painted keycaps, which go down when pressed.
    const keyEls = new Map<KeyId, HTMLButtonElement>();
    let kx = d.keys.x;
    KEYS.forEach((k, i) => {
      if (i > 0) kx += d.keyGap[i - 1];
      const b = el("button", { class: "dk-key", type: "button", "data-key": k.id, "aria-label": t(`puzzle.deck.${k.id}`), style: `left:${kx}px;top:${d.keys.y}px` }, [
        el("span", { class: "dk-gap" }),
        el("span", { class: "dk-cap", style: slice(kx, d.keys.y) }, [el("span", { class: "dk-sym", html: `<svg viewBox="0 0 13 8" aria-hidden="true">${k.icon}</svg>` })]),
        el("span", { class: "dk-tt", "aria-hidden": "true" }, t(`puzzle.deck.tip.${k.id}`)),
      ]) as HTMLButtonElement;
      if (k.id === "play" || k.id === "rew" || k.id === "ff") b.setAttribute("aria-pressed", "false");
      wireKey(b, k.id);
      keyEls.set(k.id, b);
    });

    const soundIcon = el("span", { "aria-hidden": "true" });
    const soundText = el("span", {});
    const soundBtn = el("button", { class: "rb dk-sound", type: "button", "aria-label": t("puzzle.deck.sound"), onclick: () => toggleSound() }, [soundIcon, soundText]) as HTMLButtonElement;
    const paintSound = () => {
      soundIcon.innerHTML = `<svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="#e6c47c" stroke-width="1.6" stroke-linejoin="round"><path d="M2 5.5 H5 L9 2 V14 L5 10.5 H2 Z"/>${muted ? "" : SPEAKER_ON}</svg>`;
      soundText.textContent = t(muted ? "puzzle.deck.sound_off" : "puzzle.deck.sound_on");
      soundBtn.setAttribute("aria-pressed", String(!muted));
    };
    paintSound();
    const top = el("div", { class: "dk-top" }, [
      el("div", { class: "center-col", style: "gap:4px" }, [
        el("span", { class: "lbl" }, d.placeKey ? `${t("puzzle.label")} · ${t(d.placeKey)}` : t("puzzle.label")),
        el("h2", { class: "ttl", id: `pz-${def.id}` }, t(def.titleKey)),
      ]),
      el("div", { style: "display:flex;gap:10px" }, [
        hintPill(def, deps),
        soundBtn,
        el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
          [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
      ]),
    ]);
    const slips = el("div", { class: "dk-slips" });

    // The game's own dialogue box: who speaks on the plate, the words one by one.
    const who = el("span", { class: "np" });
    const words = el("p", { class: "say dk-line" });
    const box = el("div", { class: "panel dk-box" }, [who, words]);
    // Screen readers hear each line once it is whole, and the counter when the tape stops.
    const live = el("p", { class: "vh", "aria-live": "polite" });
    const announce = (text: string) => setStatus(live, text, "");

    scrim.append(...cones, lamp, label, ...reels, count, resetBtn, ...keyEls.values(), dim, top, slips, box, live);

    // ---- state ----
    let mode: Mode = "stop";
    let pos = d.start, offset = d.start;
    let seg = -1, line = 0, shown = 0, lastSeg = -1;
    /** Where PLAY is winding back to: the start of the stretch it was pressed inside. */
    let seekTo = -1;
    let done = false, noted = false, hinted = false;
    let say: { text: string; at: number; shown: number } | null = null;
    let tStep = 0, tWord = 0, tLineDone = 0, tSayWord = 0, tChirp = 0, scaredAt = 0;
    let shownLine = ""; // which line the word spans belong to

    const reading = () => counterShows(pos, offset, def.digits);
    const pad = (n: number) => String(n).padStart(def.digits, "0");
    const lineOf = (l: TapeLine) => {
      const raw = t(l.text);
      const sp = l.speaker ? { who: t(l.speaker), body: raw } : splitSpeaker(raw);
      const minh = sp.who === t("sp.minh");
      return { who: sp.who, minh, words: tapeWords(sp.body), plain: plainLine(sp.body) };
    };
    function sayLine(key?: string, vars?: Record<string, string>): void {
      if (!key) return;
      const text = t(key, vars);
      say = { text, at: performance.now(), shown: 0 };
      tSayWord = 0;
      announce(`${t("sp.minh")}: ${text}`);
    }

    // ---- the keys ----
    function setMode(m: Mode): void {
      if (mode === m && m !== "stop") return;
      // Nothing to wind past the head or the tail: the key only clunks.
      if ((m === "rew" && pos === 0) || (m === "ff" && pos === d.end)) m = "stop";
      snd.clunk(m === "stop");
      mode = m;
      lastSeg = -1;
      if (m === "play") say = null;
      seekTo = -1;
      if (m !== "play") { seg = -1; line = 0; shown = 0; snd.dread(false); }
      if (m === "stop") announce(t("puzzle.deck.at", { n: pad(reading()) }));
      snd.bed(m);
      // Winding moves one count at once, so a tap nudges the tape.
      if (m === "ff" || m === "rew") { tStep = performance.now(); wind(m === "ff" ? 1 : -1); }
      else tStep = performance.now();
    }
    function down(id: KeyId): void {
      if (closed) return;
      if (id === "rec") { snd.clunk(false); return sayLine(d.recKey); }
      if (id === "eject") { snd.clunk(false); return sayLine(done ? d.ejectDoneKey : d.ejectKey); }
      if (done) return;
      setMode(id);
      paint(performance.now());
    }
    function up(id: KeyId): void {
      if ((id === "ff" || id === "rew") && mode === id) { setMode("stop"); paint(performance.now()); }
    }
    /** Pointer: press on down, wind while held. Keyboard: the same with Enter or
     *  Space held. A bare click (a screen reader's) toggles winding instead. */
    function wireKey(b: HTMLButtonElement, id: KeyId): void {
      // A press already handled on pointer-down: the click that follows the release is not another.
      let pressed = false;
      const winding = id === "ff" || id === "rew";
      b.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; pressed = true; down(id); });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => up(id));
      b.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        if (!e.repeat) down(id);
      });
      b.addEventListener("keyup", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); up(id); } });
      b.addEventListener("contextmenu", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        if (pressed) { pressed = false; return; }
        if (winding && mode === id) up(id);
        else down(id);
      });
    }
    function resetCounter(): void {
      snd.clunk(false);
      offset = pos;
      sayLine(d.resetKey);
      paint(performance.now());
    }
    function toggleSound(): void {
      muted = !muted;
      paintSound();
      if (muted) snd.close(); else snd.bed(mode);
    }

    // ---- the tape ----
    function wind(by: number): void {
      const np = windTape(pos, by, d.end);
      if (np === pos) return;
      pos = np;
      if (pos === 0) {
        snd.clunk(true); mode = "stop"; snd.bed("stop");
        const hint = offset !== 0 && !hinted;
        hinted ||= hint;
        sayLine(hint ? d.headHintKey ?? d.headKey : d.headKey);
      } else if (pos === d.end) {
        snd.clunk(true); mode = "stop"; snd.bed("stop");
        sayLine(d.tailKey);
      }
    }
    function startSeg(n: number, now: number): void {
      seg = n; line = 0; shown = 0; tWord = now;
    }
    function finishLine(now: number): void {
      const s = segs[seg];
      const l = s.lines[line];
      const ln = lineOf(l);
      if (l.noteKey && !noted) { noted = true; pin(t(l.noteKey)); snd.clunk(false); }
      announce(ln.who ? `${ln.who}: ${ln.plain}` : ln.plain);
      if (line + 1 < s.lines.length) { line++; shown = 0; tWord = now; return; }
      lastSeg = seg;
      seg = -1; line = 0; shown = 0;
      if (s.solve) return solve();
      // Grandma's voice at a number she did not write: the counter is off.
      if (offset !== 0 && s.start > 0) sayLine(d.mismatchKey, { n: pad(counterShows(s.start, offset, def.digits)), at: pad(s.start) });
    }
    function pin(text: string): void {
      slips.append(el("div", { class: "dk-slip", style: `top:${100 + slips.children.length * 92}px` }, [
        el("span", { class: "dk-slip-h" }, t("puzzle.deck.notebook")), el("span", { class: "dk-slip-b" }, text),
      ]));
    }
    function solve(): void {
      done = true; solved = true; mode = "stop";
      snd.clunk(true); snd.bed("stop"); snd.dread(false); scaredAt = 0;
      announce(t("puzzle.solved"));
      deps.sound?.("chime");
      setTimeout(() => close(true), deps.tuning.ui.puzzleCloseMs);
    }

    // ---- the clock: one tick moves the tape and the words on ----
    function tick(): void {
      const now = performance.now();
      let amp = 0;
      if (mode === "ff" || mode === "rew") {
        // As many counts as the time since the last one allows: the ticks are coarser
        // than a count, and the tape must wind at the pace the data sets.
        const n = Math.floor((now - tStep) / d.scanMs);
        if (n > 0) { tStep += n * d.scanMs; for (let i = 0; i < n && (mode === "ff" || mode === "rew"); i++) wind(mode === "ff" ? 1 : -1); }
        const z = zoneAt(segs, pos, d.zoneBefore, d.zoneAfter);
        if (z >= 0 && now - tChirp > 55) { tChirp = now; snd.chirp(); }
        amp = z >= 0 ? WIND_VOICE_AMP + Math.random() * WIND_VOICE_AMP : Math.random() * 0.12;
      } else if (mode === "play" && seekTo >= 0) {
        // Pressed inside a stretch: wind back to its start at winding pace, then play it.
        const n = Math.floor((now - tStep) / d.scanMs);
        if (n > 0) { tStep += n * d.scanMs; pos = Math.max(seekTo, pos - n); }
        if (pos === seekTo) {
          const s = segmentAt(segs, pos, 0);
          seekTo = -1; tStep = now; snd.bed("play");
          if (s >= 0) startSeg(s, now);
        }
        amp = Math.random() * 0.12;
      } else if (mode === "play") {
        const step = seg >= 0 ? d.playMs : blankStepMs(segs, pos, d.leadIn, d.playMs, d.blankMs);
        if (now - tStep >= step) {
          tStep = now; pos = windTape(pos, 1, d.end);
          if (pos === d.end && seg < 0) { snd.clunk(true); mode = "stop"; snd.bed("stop"); }
        }
        if (seg < 0) {
          const n = segmentAt(segs, pos, d.catchWithin);
          if (n >= 0 && n !== lastSeg && mode === "play") {
            if (pos === segs[n].start) startSeg(n, now);
            else { seekTo = segs[n].start; tStep = now; snd.bed("rew"); }
          }
          amp = Math.random() * 0.1;
        }
        if (seg >= 0) {
          const l = segs[seg].lines[line];
          const ln = lineOf(l);
          if (shown < ln.words.length) {
            if (now - tWord > (l.scary ? d.scaryWordMs : d.wordMs)) {
              tWord = now; shown++;
              if (ln.who) snd.blip(ln.minh ? "minh" : "ba", !!l.scary && scares);
              if (shown === ln.words.length) tLineDone = now;
            }
            if (l.scary && scares && !scaredAt) { scaredAt = now; snd.dread(true); }
          } else if (now - tLineDone > d.linePauseMs) finishLine(now);
          amp = ln.who && shown < ln.words.length ? 0.2 + Math.random() * 0.7 : Math.random() * 0.1;
        }
      }
      // Minh's own lines type in with a softer blip, then go.
      if (say) {
        const n = tapeWords(say.text).length;
        if (say.shown < n && now - tSayWord > d.sayWordMs) { tSayWord = now; say.shown++; snd.blip("minh", false); }
        if (now - say.at > d.sayMs) say = null;
      }
      paint(now, amp);
    }

    function paint(now: number, amp = 0): void {
      const shows = pad(reading());
      strips.forEach((s, i) => { s.style.transform = `translateY(${-Number(shows[i]) * 21}px)`; });
      scrim.dataset.counter = String(reading());
      scrim.dataset.pos = String(pos);
      scrim.dataset.mode = mode;
      scrim.dataset.seek = String(seekTo);
      const scan = mode === "ff" || mode === "rew" || seekTo >= 0;
      reels.forEach((r) => {
        r.classList.toggle("on", scan || mode === "play");
        r.classList.toggle("fast", scan);
        r.classList.toggle("rev", mode === "rew" || seekTo >= 0);
      });
      for (const [id, b] of keyEls) {
        const on = mode === id && id !== "stop"; // STOP springs back up, as on the canvas
        b.classList.toggle("down", on);
        if (b.hasAttribute("aria-pressed")) b.setAttribute("aria-pressed", String(on));
      }
      resetBtn.classList.toggle("glow", pos === 0 && offset !== 0);
      const swell = (1 + amp * CONE_SWELL).toFixed(4);
      cones.forEach((c) => { c.style.transform = `scale(${swell})`; });
      const scared = scaredAt > 0 && now - scaredAt < d.scareMs;
      lamp.classList.toggle("low", scared);
      dim.classList.toggle("on", scared);

      // The box: the tape's current line, else a line of Minh's.
      let key = "", whoText = "", tag = "minh", list: { text: string; stress: boolean }[] = [], scary = false;
      if (mode === "play" && seg >= 0) {
        const l = segs[seg].lines[line];
        const ln = lineOf(l);
        key = `${seg}:${line}`;
        whoText = ln.minh ? ln.who : ln.who ? t("puzzle.deck.on_tape", { who: ln.who }) : t("puzzle.deck.tape");
        tag = ln.minh ? "minh" : ln.who ? "voice" : "tape";
        list = ln.words.slice(0, shown); scary = !!l.scary && scares;
      } else if (say) {
        key = `say:${say.at}`; whoText = t("sp.minh"); list = tapeWords(say.text).slice(0, say.shown);
      }
      box.hidden = !key;
      if (key !== shownLine) { shownLine = key; clear(words); }
      who.textContent = whoText;
      box.dataset.tag = tag;
      words.classList.toggle("scary", scary);
      while (words.children.length < list.length) {
        const i = words.children.length;
        const w = list[i];
        if (i > 0) words.append(" "); // read as words, not one run of letters
        words.append(el("span", { class: `dk-w${w.stress ? " key" : ""}` }, [el("span", { style: `animation-delay:${(-(i * 0.21) % 1.6).toFixed(2)}s` }, w.text)]));
      }
    }

    // ---- open and close ----
    let closed = false, solved = false;
    const under = [...host.querySelectorAll<HTMLElement>(":scope > .scrim")].filter((x) => !x.inert);
    under.forEach((x) => { x.inert = true; });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
    window.addEventListener("keydown", onKey);
    const offAbort = onAbort(() => { solved = false; close(false); });
    const timer = window.setInterval(tick, 40);
    function close(ok: boolean): void {
      if (closed || (solved && !ok)) return;
      closed = true;
      clearInterval(timer);
      snd.close();
      offAbort();
      under.forEach((x) => { x.inert = false; });
      window.removeEventListener("keydown", onKey);
      scrim.remove();
      resolve(ok);
    }
    host.append(scrim);
    sayLine(d.introKey);
    paint(performance.now());
    keyEls.get("play")!.focus({ preventScroll: true });
  });
}
