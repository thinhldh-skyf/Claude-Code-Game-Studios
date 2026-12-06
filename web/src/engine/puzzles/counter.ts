// Counter: wind a tape to a position and press play.
import type { CounterPuzzle, TapeLine } from "../types";
import { t } from "../i18n";
import { el, clear, onAbort } from "../dom";
import { hintPill, isTop, motionOK, shell, setStatus, solvedFlash, type PuzzleDeps } from "./shell";
import { counterAt, garbleAt, plainLine, segmentAt, splitSpeaker, tapeSegments, tapeWords, windTape } from "./check";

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
const KEYS: { id: "rec" | "play" | "rew" | "ff" | "stop" | "eject"; icon: string }[] = [
  { id: "rec", icon: '<circle cx="8" cy="5" r="4" fill="#c0392b"/>' },
  { id: "play", icon: '<path d="M5 1 L12 5 L5 9 Z" fill="#1a1612"/>' },
  { id: "rew", icon: '<path d="M8 1 L2 5 L8 9 Z M15 1 L9 5 L15 9 Z" fill="#1a1612"/>' },
  { id: "ff", icon: '<path d="M1 1 L7 5 L1 9 Z M8 1 L14 5 L8 9 Z" fill="#1a1612"/>' },
  { id: "stop", icon: '<rect x="4" y="1" width="8" height="8" fill="#1a1612"/>' },
  { id: "eject", icon: '<path d="M8 0 L14 6 H2 Z M2 8 H14 V10 H2 Z" fill="#1a1612"/>' },
];
const REEL = '<svg viewBox="0 0 30 30" width="30" height="30" aria-hidden="true"><g stroke="#f4efe4" stroke-width="2.4" stroke-linecap="round"><path d="M15 3 V8 M15 22 V27 M3 15 H8 M22 15 H27 M6.5 6.5 L10 10 M20 20 L23.5 23.5 M23.5 6.5 L20 10 M10 20 L6.5 23.5"/></g></svg>';
const GLYPHS = "▓▒░#%&@¤§";
const scramble = (s: string, amount: number): string =>
  [...s].map((c) => (c !== " " && Math.random() < amount ? GLYPHS[Math.floor(Math.random() * GLYPHS.length)] : c)).join("");
/** How long the lamp stays dipped after a scary line, ms (an effect, not a rule). */
const SCARE_MS = 3500;

/** The tape deck drawn as the radio: PLAY, REWIND, FAST-FORWARD and STOP move the
 *  tape, the mechanical counter turns with it, and what the tape holds plays as
 *  subtitles word by word. Winding past a recorded stretch leaks garbled words. The
 *  puzzle is solved when the stretch at the solution has played to its end. */
function deckPlayer(host: HTMLElement, def: CounterPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const d = def.deck!;
    const segs = tapeSegments(def);
    const motion = motionOK();
    const scares = !deps.reduceScare;
    const scrim = el("div", { class: "scrim fade deckstage", role: "dialog", "aria-modal": "true", "aria-labelledby": `pz-${def.id}` });
    const art = deps.asset?.(d.art);
    if (art) scrim.style.backgroundImage = `url('${art}')`;

    // The room: the oil lamp's glow, the vignette, and the dip when something is wrong.
    const lamp = el("div", { class: "dk-lamp", "aria-hidden": "true" });
    const dim = el("div", { class: "dk-dim", "aria-hidden": "true" });
    const speakers = d.speakers.map((p) => el("div", { class: "dk-spk", "aria-hidden": "true", style: `left:${p.x}px;top:${p.y}px;width:${p.d}px;height:${p.d}px` }));

    // Grandma's handwriting on the cassette label; the heard number is pencilled in.
    const found = el("span", { class: "dk-found" }, ` ${String(def.solution).padStart(def.digits, "0")}`);
    found.hidden = true;
    const label = el("div", { class: "dk-label", style: `left:${d.label.x}px;top:${d.label.y}px;width:${d.label.w}px` }, [
      el("span", { class: "dk-for" }, t(d.labelKey)),
      el("span", { class: "dk-marks" }, [t(d.marksKey), found]),
    ]);

    const reels = d.reels.map((p) => el("div", { class: "dk-reel", "aria-hidden": "true", style: `left:${p.x}px;top:${p.y}px`, html: REEL }));

    // The mechanical counter: one drum per digit, turned by translating its strip.
    const strips: HTMLElement[] = [];
    const count = el("div", { class: "dk-count", "aria-hidden": "true", style: `left:${d.counter.x}px;top:${d.counter.y}px` },
      Array.from({ length: def.digits }, () => {
        const strip = el("div", { class: "dk-strip" }, Array.from({ length: 10 }, (_, n) => el("div", {}, String(n))));
        strips.push(strip);
        return el("div", { class: "dk-drum" }, [strip]);
      }));

    // The six piano keys, over the painted ones.
    const keyEls = new Map<string, HTMLButtonElement>();
    let kx = d.keys.x;
    KEYS.forEach((k, i) => {
      if (i > 0) kx += d.keyGap[i - 1];
      const b = el("button", {
        class: "dk-key", type: "button", "data-key": k.id, "aria-label": t(`puzzle.deck.${k.id}`),
        style: `left:${kx}px;top:${d.keys.y}px`, onclick: () => press(k.id),
        html: `<svg viewBox="0 0 16 10" aria-hidden="true">${k.icon}</svg>`,
      }) as HTMLButtonElement;
      if (k.id !== "rec" && k.id !== "eject") b.setAttribute("aria-pressed", "false");
      keyEls.set(k.id, b);
    });

    const top = el("div", { class: "dk-top" }, [
      el("div", { class: "center-col", style: "gap:4px" }, [
        el("span", { class: "lbl" }, d.placeKey ? `${t("puzzle.label")} · ${t(d.placeKey)}` : t("puzzle.label")),
        el("h2", { class: "ttl", id: `pz-${def.id}` }, t(def.titleKey)),
      ]),
      el("div", { style: "display:flex;gap:10px" }, [
        hintPill(def, deps),
        el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
          [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
      ]),
    ]);
    const slips = el("div", { class: "dk-slips" });

    // Subtitles over the dark table edge: the last line faded, the current one word by word.
    const prev = el("p", { class: "dk-prev" });
    const who = el("span", { class: "dk-who" });
    const words = el("p", { class: "dk-line" });
    const cur = el("div", { class: "dk-cur" }, [who, words]);
    const hiss = el("p", { class: "dk-hiss" }, d.hissKey ? t(d.hissKey) : "");
    const subs = el("div", { class: "dk-subs" }, [prev, cur, hiss]);
    // Screen readers hear each line once it is whole, and the counter when the tape stops.
    const live = el("p", { class: "vh", "aria-live": "polite" });
    const announce = (text: string) => setStatus(live, text, "");

    scrim.append(lamp, ...speakers, label, ...reels, count, ...keyEls.values(), dim, top, slips, subs, live);

    // ---- state ----
    let mode: Mode = "stop";
    let pos = 0;
    let seg = -1, line = 0, shown = 0, lastSeg = -1;
    let done = false, noted = false;
    let say: { who: string; text: string; at: number } | null = null;
    let tStep = 0, tGarble = 0, tWord = 0, tLineDone = 0, tGlitch = 0, scaredAt = 0;
    let shownLine = ""; // which line the word spans belong to

    const lineOf = (l: TapeLine) => {
      const raw = t(l.text);
      const sp = l.speaker ? { who: t(l.speaker), body: raw } : splitSpeaker(raw);
      return { who: sp.who, minh: sp.who === t("sp.minh"), words: tapeWords(sp.body), plain: plainLine(sp.body) };
    };
    const sayLine = (key?: string) => {
      if (!key) return;
      say = { who: t("sp.minh"), text: t(key), at: performance.now() };
      announce(`${say.who}: ${say.text}`);
    };

    function setMode(m: Mode): void {
      if (mode === m) m = "stop";
      mode = m;
      tStep = performance.now();
      lastSeg = -1;
      say = null;
      if (m !== "play") { seg = -1; line = 0; shown = 0; }
      if (m === "stop") announce(t("puzzle.deck.at", { n: String(pos).padStart(def.digits, "0") }));
      if (m === "play" && segmentAt(segs, pos, d.catchWithin) < 0) deps.sound?.("static");
      if (m === "ff" || m === "rew") deps.sound?.("click");
    }
    function press(id: string): void {
      if (done) { if (id === "eject") sayLine(d.ejectDoneKey); return; }
      if (id === "rec") return sayLine(d.recKey);
      if (id === "eject") return sayLine(d.ejectKey);
      setMode(id as Mode);
      paint(performance.now());
    }
    function startSeg(n: number, now: number): void {
      seg = n; line = 0; shown = 0; tWord = now;
      prev.textContent = "";
      deps.sound?.("tape");
    }
    function finishLine(now: number): void {
      const l = segs[seg].lines[line];
      const ln = lineOf(l);
      if (l.noteKey && !noted) { noted = true; pin(t(l.noteKey)); }
      if (l.scary) scaredAt = now;
      prev.textContent = ln.who ? `${ln.who}: ${ln.plain}` : ln.plain;
      announce(prev.textContent);
      if (line + 1 < segs[seg].lines.length) { line++; shown = 0; tWord = now; return; }
      lastSeg = seg;
      const solved = segs[seg].solve;
      seg = -1; line = 0; shown = 0;
      if (solved) solve();
    }
    function pin(text: string): void {
      found.hidden = false;
      slips.append(el("div", { class: "dk-slip", style: `top:${110 + slips.children.length * 96}px` }, [
        el("span", { class: "dk-slip-h" }, t("puzzle.deck.notebook")), el("span", { class: "dk-slip-b" }, text),
      ]));
    }
    function solve(): void {
      done = true; mode = "stop"; solved = true;
      announce(t("puzzle.solved"));
      deps.sound?.("chime");
      setTimeout(() => close(true), deps.tuning.ui.puzzleCloseMs);
    }
    let garbleEl: HTMLElement | null = null;
    function garble(z: number): void {
      garbleEl?.remove();
      const L = segs[z].lines;
      const src = lineOf(L[Math.floor(Math.random() * L.length)]).plain.split(" ");
      const k = Math.floor(Math.random() * Math.max(1, src.length - 2));
      const left = Math.random() < 0.5;
      garbleEl = el("span", { class: "dk-garble", "aria-hidden": "true",
        style: `left:${(left ? 250 : 810) + Math.random() * 60}px;top:${250 + Math.random() * 110}px` }, scramble(src.slice(k, k + 2).join(" "), 0.3));
      scrim.append(garbleEl);
    }

    // ---- the clock: one tick moves the tape and the words on ----
    function tick(): void {
      const now = performance.now();
      let amp = 0;
      if (mode === "ff" || mode === "rew") {
        // As many counts as the time since the last one allows: the ticks are coarser
        // than a count, and the tape must wind at the pace the data sets.
        const n = Math.floor((now - tStep) / d.scanMs);
        if (n > 0) {
          tStep += n * d.scanMs;
          const np = windTape(pos, (mode === "ff" ? 1 : -1) * n, d.end);
          if (np === pos) setMode("stop");
          pos = np;
        }
        const z = garbleAt(segs, pos, d.garbleBefore, d.garbleAfter);
        if (z >= 0 && now - tGarble > 320) { tGarble = now; garble(z); }
        amp = z >= 0 ? 0.12 + Math.random() * 0.2 : Math.random() * 0.05;
      } else if (mode === "play") {
        if (now - tStep >= d.playMs) { tStep = now; pos = windTape(pos, 1, d.end); }
        if (seg < 0) {
          const n = segmentAt(segs, pos, d.catchWithin);
          if (n >= 0 && n !== lastSeg) startSeg(n, now);
          else if (pos === d.end) setMode("stop");
          amp = Math.random() * 0.06;
        } else {
          const l = segs[seg].lines[line];
          const n = lineOf(l).words.length;
          if (shown < n) { if (now - tWord > d.wordMs) { tWord = now; shown++; if (shown === n) tLineDone = now; } }
          else if (now - tLineDone > d.linePauseMs) finishLine(now);
          if (seg >= 0) {
            const sp = segs[seg].lines[line];
            const talking = shown < lineOf(sp).words.length;
            amp = talking && !lineOf(sp).minh && lineOf(sp).who ? 0.1 + Math.random() * 0.22 : Math.random() * 0.06;
            if (sp.scary && talking) scaredAt = now;
          }
        }
      }
      if (mode !== "ff" && mode !== "rew" && garbleEl) { garbleEl.remove(); garbleEl = null; }
      if (say && now - say.at > d.sayMs) say = null;
      paint(now, amp);
    }

    function paint(now: number, amp = 0): void {
      const digitsNow = String(pos).padStart(def.digits, "0");
      strips.forEach((s, i) => { s.style.transform = `translateY(${-Number(digitsNow[i]) * 21}px)`; });
      scrim.dataset.counter = String(pos);
      scrim.dataset.mode = mode;
      const scan = mode === "ff" || mode === "rew";
      reels.forEach((r) => {
        r.classList.toggle("on", scan || mode === "play");
        r.classList.toggle("fast", scan);
        r.classList.toggle("rev", mode === "rew");
      });
      for (const [id, b] of keyEls) {
        if (b.hasAttribute("aria-pressed")) {
          const on = mode === id;
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", String(on));
        }
        b.classList.toggle("idle", mode === "stop" && !done && (id === "play" || id === "ff"));
      }
      speakers.forEach((s) => { s.style.setProperty("--amp", amp.toFixed(2)); });
      const scared = scares && scaredAt > 0 && now - scaredAt < SCARE_MS;
      lamp.classList.toggle("low", scared);
      dim.classList.toggle("on", scared);

      // The subtitle line: the tape's current line, else a line of Minh's.
      let key = "", whoText = "", minh = false, list: { text: string; stress: boolean }[] = [], scary = false, narration = false;
      if (mode === "play" && seg >= 0) {
        const l = segs[seg].lines[line];
        const ln = lineOf(l);
        key = `${seg}:${line}`; whoText = ln.who; minh = ln.minh; list = ln.words.slice(0, shown); scary = !!l.scary && scares; narration = !ln.who;
      } else if (say) {
        key = `say:${say.at}`; whoText = say.who; minh = true; list = tapeWords(say.text);
      }
      cur.hidden = !key;
      if (key !== shownLine) { shownLine = key; clear(words); }
      who.textContent = whoText;
      who.classList.toggle("minh", minh);
      words.classList.toggle("scary", scary && motion);
      words.classList.toggle("nar", narration);
      while (words.children.length < list.length) {
        const i = words.children.length;
        const w = list[i];
        if (i > 0) words.append(" "); // read as words, not one run of letters
        words.append(el("span", { class: `dk-w${w.stress ? " key" : ""}` }, [el("span", { style: `animation-delay:${(-(i * 0.23) % 1.7).toFixed(2)}s` }, w.text)]));
      }
      // Now and then a word glitches into noise for a moment, as old tape does.
      if (motion && mode === "play" && seg >= 0 && now - tGlitch > 1300) {
        tGlitch = now;
        const plain = [...words.children].filter((c) => !c.classList.contains("key")) as HTMLElement[];
        if (plain.length && Math.random() < 0.45) {
          const w = plain[Math.floor(Math.random() * plain.length)];
          const inner = w.firstElementChild as HTMLElement;
          const text = inner.textContent ?? "";
          inner.textContent = scramble(text, 0.7); w.classList.add("gl");
          setTimeout(() => { inner.textContent = text; w.classList.remove("gl"); }, 260);
        }
      }
      prev.hidden = !(mode === "play" && prev.textContent);
      hiss.hidden = !(mode === "play" && seg < 0 && !!d.hissKey);
    }

    // ---- open and close ----
    let closed = false, solved = false;
    const under = [...host.querySelectorAll<HTMLElement>(":scope > .scrim")].filter((x) => !x.inert);
    under.forEach((x) => { x.inert = true; });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
    window.addEventListener("keydown", onKey);
    const offAbort = onAbort(() => { solved = false; close(false); });
    const timer = window.setInterval(tick, 45);
    function close(ok: boolean): void {
      if (closed || (solved && !ok)) return;
      closed = true;
      clearInterval(timer);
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
