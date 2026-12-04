// Search: sweep a flashlight over a dark picture and mark what matters.
import type { SearchPuzzle } from "../types";
import { t } from "../i18n";
import { el } from "../dom";
import { shell, motionOK, setStatus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { judgeSearch } from "./check";

// ---- search (sweep a flashlight over the dark) ----
export function search(host: HTMLElement, def: SearchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    // Clicking a spot looks at it (its line in the feedback) and marks or unmarks it;
    // the answer is the set of marked spots, confirmed with the button. Decoys cost
    // nothing to look at, but a wrong set is a wrong attempt.
    const marked = new Set<string>();
    const scared = new Set<string>();
    const targets = def.spots.filter((p) => p.target);
    const beamR = def.beam ?? 11;
    let beam: [number, number] | null = null; // % of the picture; null = switched off
    const box = el("div", { class: "srch" });
    const img = deps.asset?.(def.img);
    if (img) box.style.backgroundImage = `url('${img}')`;
    if (def.prints?.length) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 100 56.25");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("class", "srch-prints");
      svg.setAttribute("aria-hidden", "true");
      for (const [x, y, a] of def.prints) {
        const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.setAttribute("transform", `translate(${x} ${y * 0.5625}) rotate(${a})`);
        g.innerHTML = '<ellipse cx="0" cy="0" rx=".55" ry="1.15"/><ellipse cx="0" cy="-1.55" rx=".42" ry=".5"/>';
        svg.append(g);
      }
      box.append(svg);
    }
    const dark = el("canvas", { class: "srch-dark", "aria-hidden": "true" }) as HTMLCanvasElement;
    box.append(dark);
    let ctx: CanvasRenderingContext2D | null = null;
    const count = el("span", { class: "lbl srch-count", "aria-live": "polite" });
    let shown = "";
    const setCount = () => {
      const text = t(def.countKey, { n: marked.size, of: targets.length });
      if (text !== shown) { shown = text; count.textContent = text; } // announce changes only
    };
    // One paint per frame however many pointer moves arrive.
    let queued = 0;
    const paint = () => {
      queued = 0;
      const w = box.clientWidth, h = box.clientHeight;
      if (!w || !h) return;
      if (dark.width !== w || dark.height !== h) { dark.width = w; dark.height = h; ctx = null; }
      const c = ctx ?? (ctx = dark.getContext("2d"));
      if (!c) return;
      c.globalCompositeOperation = "source-over";
      c.clearRect(0, 0, w, h);
      c.fillStyle = "rgba(2,1,1,.97)";
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = "destination-out";
      const hole = (x: number, y: number, r: number, soft: number) => {
        const cx = (x / 100) * w, cy = (y / 100) * h, R = (r / 100) * w;
        const g = c.createRadialGradient(cx, cy, R * soft, cx, cy, R);
        g.addColorStop(0, "rgba(0,0,0,1)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
      };
      for (const p of def.spots) if (marked.has(p.id)) hole(p.x, p.y, p.r * 1.6, 0.35);
      if (beam) hole(beam[0], beam[1], beamR, 0.45);
    };
    const schedule = () => { if (!queued) queued = requestAnimationFrame(paint); };
    const aim = (x: number, y: number) => { beam = [x, y]; schedule(); };
    box.addEventListener("pointermove", (e) => {
      const b = box.getBoundingClientRect();
      aim(((e.clientX - b.left) / b.width) * 100, ((e.clientY - b.top) / b.height) * 100);
    });
    box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { beam = null; schedule(); } });
    def.spots.forEach((p) => {
      const b = el("button", { class: "srch-spot", type: "button", "aria-label": t(p.labelKey), "aria-pressed": "false",
        style: `left:${p.x}%;top:${p.y}%;width:${p.r * 2}%;height:${((p.r * 2) / 56.25) * 100}%`,
        onfocus: () => aim(p.x, p.y),
        onclick: () => {
          aim(p.x, p.y);
          const on = !marked.has(p.id);
          if (on) marked.add(p.id); else marked.delete(p.id);
          b.classList.toggle("marked", on);
          b.setAttribute("aria-pressed", String(on));
          setCount();
          schedule();
          // A spot can hide a scare the first time the light falls on it.
          if (p.scareKey && !scared.has(p.id) && !deps.reduceScare) {
            scared.add(p.id);
            deps.sound?.("sting");
            if (motionOK()) s.panel.animate([{ transform: "translate(0,0)" }, { transform: "translate(-6px,3px)" }, { transform: "translate(6px,-3px)" }, { transform: "translate(0,0)" }], { duration: 300 });
            setStatus(s.feedback, t(p.scareKey), "var(--danger)");
            return;
          }
          if (on) deps.sound?.("rustle");
          setStatus(s.feedback, t(p.foundKey), "var(--cream-2)");
        } }) as HTMLButtonElement;
      box.append(b);
    });
    // The picture keeps 16:9 and fits the room left in the panel, so the body never
    // scrolls and the lower edge of the dark (where spots sit) is never cut off.
    s.panel.classList.add("pz-search");
    s.body.classList.add("srch-fit");
    s.body.style.overflow = "hidden"; // the inline overflow:auto would beat the stylesheet
    s.body.append(box);
    s.footer.insertBefore(count, s.footer.firstChild);
    s.footer.append(el("button", { class: "btn", type: "button", onclick: () => {
      const v = judgeSearch(def, marked);
      if ("need" in v) { setStatus(s.feedback, t("puzzle.search.need", { of: v.need }), "var(--muted)"); return; }
      if (!v.decoys) { solvedFlash(s, deps); return; }
      wrong(s, deps, def.wrongKey, t("puzzle.search.left", { n: v.decoys }));
    } }, t("puzzle.confirm")));
    setCount();
    new ResizeObserver(schedule).observe(box);
    schedule();
  });
}
