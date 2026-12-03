// Dialogue box: typewriter reveal, click/space to advance or skip, branching
// choices. Resolves when the whole line list is exhausted.
import type { Action, Cond, DialogueLine, Tuning } from "./types";
import type { GameState } from "./state";
import { t } from "./i18n";
import { el, clear, onAbort } from "./dom";
import { evalCond } from "./script";

export interface DialogueDeps {
  state: GameState;
  runChoice: (actions: Action[]) => Promise<void>;
  reduceMotion: () => boolean;
  onFx?: (k: "shake" | "flicker") => void;
  /** True while a menu (pause, hint, journal…) is open over the dialogue: a timed
   *  choice's fuse stops burning until it closes. */
  paused?: () => boolean;
  /** The tunable settings: typing speed (ui.typewriterMsPerChar). */
  tuning: Tuning;
}

export function playDialogue(
  host: HTMLElement,
  lines: DialogueLine[],
  deps: DialogueDeps
): Promise<void> {
  return new Promise((resolve) => {
    const box = el("div", { class: "panel dlg fade", role: "dialog", "aria-label": t("dlg.label"), tabindex: "-1" });
    const name = el("span", { class: "np hidden" });
    const say = el("p", { class: "say", "aria-hidden": "true" });
    // Screen readers get each whole line once here, never the typewriter's partial text.
    const live = el("p", { class: "vh", "aria-live": "polite" });
    const adv = el("span", { class: "adv", "aria-hidden": "true" });
    const choicesWrap = el("div", { class: "choices" });
    box.append(name, say, live, choicesWrap, adv);
    // Full-stage transparent layer: a click anywhere advances the line, and nothing
    // underneath (hotspots, HUD) can be clicked while the dialogue is open.
    // Above an open puzzle (a line played by a wrong attempt), otherwise under it.
    const overPuzzle = !!host.querySelector(":scope > .scrim");
    const layer = el("div", { class: "dlg-layer", style: `position:absolute;inset:0;z-index:${overPuzzle ? 44 : 30};cursor:pointer` });
    layer.append(box);
    host.append(layer);
    // The scene behind is inert now; a keyboard player's focus would fall to the page.
    if (!document.activeElement || document.activeElement === document.body || document.activeElement.closest("[inert]")) {
      box.focus({ preventScroll: true });
    }

    let i = -1;
    let typing = false;
    let typeTimer = 0;
    let fullText = "";

    const offAbort = onAbort(() => { cleanup(); resolve(); });
    const cleanup = () => {
      offAbort();
      window.removeEventListener("keydown", onKey);
      layer.removeEventListener("click", onClick);
      layer.remove();
    };

    const type = (text: string) => {
      fullText = text;
      const spoken = (name.classList.contains("hidden") ? "" : `${name.textContent}: `) + text;
      // A frame later: a live region filled in the same tick it joins the page is not
      // read (the first line of every dialogue was silent).
      live.textContent = "";
      requestAnimationFrame(() => { live.textContent = spoken; });
      if (deps.reduceMotion()) {
        say.textContent = text;
        typing = false;
        adv.classList.remove("hidden");
        return;
      }
      say.textContent = "";
      typing = true;
      adv.classList.add("hidden");
      let n = 0;
      const step = () => {
        if (n <= text.length) {
          say.textContent = text.slice(0, n);
          n++;
          typeTimer = window.setTimeout(step, deps.tuning.ui.typewriterMsPerChar);
        } else {
          typing = false;
          adv.classList.remove("hidden");
        }
      };
      step();
    };

    const finishTyping = () => {
      window.clearTimeout(typeTimer);
      say.textContent = fullText;
      typing = false;
      adv.classList.remove("hidden");
    };

    const showChoices = (line: DialogueLine) => {
      clear(choicesWrap);
      adv.classList.add("hidden");
      const avail = (line.choices ?? []).filter((c) => evalCond(c.requires as Cond | undefined, deps.state));
      let timer = 0; // the fuse's interval, cleared by any choice
      for (const c of avail) {
        const btn = el("button", {
          class: "opt",
          type: "button",
          onclick: async () => {
            window.clearInterval(timer);
            cleanup();
            await deps.runChoice(c.actions);
            resolve();
          },
        }, [el("span", { class: "n", "aria-hidden": "true" }, [el("span", {}, "›")]), t(c.text)]);
        choicesWrap.append(btn);
      }
      // A timed choice: a fuse burns down; too slow and the timeout actions happen.
      if (line.timeoutMs && avail.length) {
        const fuse = el("div", { class: "fuse", role: "timer", "aria-label": t("dlg.timed") }, [el("i")]);
        choicesWrap.append(fuse);
        const burn = (fuse.firstChild as HTMLElement).animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: line.timeoutMs, fill: "forwards" });
        // Burns only while nothing is open over it: Pause really pauses the choice.
        let left = line.timeoutMs;
        const TICK = 100;
        timer = window.setInterval(async () => {
          // Torn down from outside (scene change): still release the awaiting chain.
          if (!layer.isConnected) { window.clearInterval(timer); cleanup(); resolve(); return; }
          if (deps.paused?.()) { burn.pause(); return; }
          if (burn.playState === "paused") burn.play();
          left -= TICK;
          if (left > 0) return;
          window.clearInterval(timer);
          cleanup();
          await deps.runChoice(line.timeoutActions ?? []);
          resolve();
        }, TICK);
      }
      (choicesWrap.querySelector("button") as HTMLElement | null)?.focus({ preventScroll: true });
    };

    const next = () => {
      clear(choicesWrap);
      i++;
      if (i >= lines.length) {
        cleanup();
        resolve();
        return;
      }
      const line = lines[i];
      if (line.speaker) {
        name.textContent = t(line.speaker);
        name.classList.remove("hidden");
      } else {
        name.classList.add("hidden");
      }
      if (line.fx && deps.onFx) deps.onFx(line.fx);
      type(t(line.text));
      if (line.choices && line.choices.length) {
        // reveal choices after the text is shown
        const waitForText = () => {
          if (typing) {
            window.setTimeout(waitForText, 60);
          } else {
            showChoices(line);
          }
        };
        waitForText();
      }
    };

    const advance = () => {
      if (typing) {
        finishTyping();
        return;
      }
      const line = lines[i];
      if (line?.choices && line.choices.length) return; // must pick
      next();
    };

    const onClick = () => advance();
    const onKey = (e: KeyboardEvent) => {
      // If the view was torn down under us, release the listener and the caller.
      if (!layer.isConnected) { cleanup(); resolve(); return; }
      // A focused choice (or any button in the box) takes Enter/Space itself.
      if ((e.target as HTMLElement | null)?.closest?.(".choices")) return;
      // Nor does a HUD button (pause, journal, ask grandmother) focused outside the box.
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest?.("button, [role=button], input, select") && !layer.contains(tgt)) return;
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        advance();
      }
    };
    layer.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey);
    next();
  });
}
