// Full-stage overlays that pause an action chain until dismissed: a "vision" (an
// image with a caption — used for the scares), a document (letter, book page) and
// the keepsake inspect card. All copy comes from i18n keys.
import type { DocumentDef, ItemDef, TextKey } from "./types";
import { t } from "./i18n";
import { el, onAbort } from "./dom";

// Above the dialogue layer (30) and puzzle scrim (40), below menus (50+).
const Z = 45;

function dismissable(layer: HTMLElement, resolve: () => void, keys = ["Enter", " ", "Escape"]): (e?: Event) => void {
  let done = false;
  const onKey = (e: KeyboardEvent) => {
    if (keys.includes(e.key)) { e.preventDefault(); finish(); }
  };
  const offAbort = onAbort(() => finish());
  function finish() {
    if (done) return;
    done = true;
    offAbort();
    window.removeEventListener("keydown", onKey);
    layer.remove();
    resolve();
  }
  // Defer so the click that opened the overlay doesn't close it.
  // (Closed within that tick, e.g. by an abort: never add it, or it would outlive the layer.)
  setTimeout(() => { if (!done) window.addEventListener("keydown", onKey); }, 0);
  return finish;
}

export function showVision(
  host: HTMLElement, img: string | undefined, text: TextKey | undefined, speaker: TextKey | undefined,
  opts: { soft: boolean; reduceMotion: boolean; ghost?: "face"; calm?: boolean; veil?: boolean }
): Promise<void> {
  return new Promise((resolve) => {
    const layer = el("div", {
      class: opts.reduceMotion ? "" : "fade",
      style: `position:absolute;inset:0;z-index:${Z};background:#000;cursor:pointer`,
      role: "dialog", "aria-modal": "true", tabindex: "-1",
      // The caption is the dialog's name, so a screen reader reads it when focus lands.
      "aria-label": [speaker ? t(speaker) : "", text ? t(text) : ""].filter(Boolean).join(": ") || t("common.continue"),
    });
    if (img) {
      layer.append(el("div", {
        style: `position:absolute;inset:0;background:url('${img}') center/cover;` +
          (opts.soft ? (opts.veil ? "filter:brightness(.3) blur(10px) saturate(.6)" : "filter:brightness(.45) blur(2px)") : "filter:brightness(.85) contrast(1.1)"),
      }));
    }
    if (opts.ghost === "face") {
      // A pale face with wet hair rises into the glass, just behind Minh's shoulder.
      // Softened (reduce-scare): fainter, further back, no sudden rise.
      const face = el("div", { class: "vis-face" + (opts.soft ? " soft" : ""), "aria-hidden": "true" }, [el("i"), el("b"), el("span"), el("span")]);
      layer.append(face);
      if (!opts.reduceMotion) face.animate(
        opts.soft ? [{ opacity: 0 }, { opacity: 0.35 }] : [{ opacity: 0, transform: "translateY(40px) scale(.9)" }, { opacity: 0.95, transform: "translateY(0) scale(1)" }],
        { duration: opts.soft ? 1800 : 380, easing: "ease-out", fill: "forwards" });
    }
    if (!opts.soft && !opts.calm && !opts.reduceMotion) {
      const flash = el("div", { style: "position:absolute;inset:0;background:#fff;pointer-events:none" });
      layer.append(flash);
      flash.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 280, fill: "forwards" });
    }
    layer.append(el("div", { style: "position:absolute;left:0;right:0;bottom:0;height:300px;background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.92))" }));
    if (text) {
      layer.append(el("div", { class: "panel dlg" }, [
        speaker ? el("span", { class: "np" }, t(speaker)) : null,
        el("p", { class: "say", style: speaker ? "" : "font-style:italic;color:#e9c9b4" }, t(text)),
        el("span", { class: "adv", "aria-hidden": "true" }),
      ]));
    } else {
      // A picture with no caption still has to say how to go on.
      layer.append(el("p", { class: "vision-cue" }, t("vision.continue")));
    }
    host.append(layer);
    layer.focus({ preventScroll: true });
    const finish = dismissable(layer, resolve);
    layer.addEventListener("click", () => finish());
  });
}

export function showDocument(host: HTMLElement, doc: DocumentDef): Promise<void> {
  return new Promise((resolve) => {
    const layer = el("div", {
      class: "fade",
      style: `position:absolute;inset:0;z-index:${Z};background:rgba(5,4,3,.84);display:flex;align-items:center;justify-content:center;padding:40px`,
      role: "dialog", "aria-modal": "true", "aria-label": doc.titleKey ? t(doc.titleKey) : t("doc.label"),
    });
    const style = doc.style ?? "book";
    const paper =
      style === "letter"
        ? "background:repeating-linear-gradient(180deg,rgba(0,0,0,0) 0 34px,rgba(60,90,140,.2) 34px 35px),linear-gradient(180deg,#f2ead7,#e3d6ba);background-position:0 42px,0 0;color:#2b211a;font-family:var(--hand);transform:rotate(-.6deg)"
        : style === "page"
          ? "background:linear-gradient(180deg,#e9dcbc,#d7c49b);color:#2b1d10;font-family:var(--serif)"
          : "background:linear-gradient(180deg,#e6d7b2,#cdb88a);color:#2b1d10;font-family:var(--serif);border-left:10px solid #6a150d";
    const fs = style === "letter" ? 23 : 21;
    const accent = new Set(doc.accentKeys ?? []);
    const finish = dismissable(layer, resolve, ["Escape", "Enter"]);
    const card = el("article", {
      tabindex: "0", // scrolls with the arrow keys when the letter is long
      class: "scroll-y on-paper",
      style: `width:640px;max-height:560px;padding:44px 52px;box-shadow:0 40px 80px rgba(0,0,0,.7);display:flex;flex-direction:column;gap:10px;${paper}`,
    }, [
      doc.titleKey ? el("h2", { style: `margin:0 0 8px;font:700 calc(${fs + 7}px * var(--ui-scale)) var(--serif);` }, t(doc.titleKey)) : null,
      ...doc.bodyKeys.map((k) => el("p", {
        style: `margin:0;font-size:calc(${fs}px * var(--ui-scale));line-height:1.5;white-space:pre-line;${accent.has(k) ? "color:#8f2318" : ""}`,
      }, t(k))),
      doc.signatureKey ? el("p", { style: `margin:12px 0 0;text-align:right;font-size:calc(${fs}px * var(--ui-scale))` }, t(doc.signatureKey)) : null,
    ]);
    const close = el("button", { class: "btn2", type: "button", onclick: () => finish() }, t("common.close"));
    layer.append(el("div", { style: "display:flex;flex-direction:column;align-items:center;gap:18px" }, [card, close]));
    layer.addEventListener("click", (e) => { if (e.target === layer) finish(); });
    host.append(layer);
    card.focus({ preventScroll: true });
  });
}

export function showKeepsake(host: HTMLElement, def: ItemDef | undefined, img: string | undefined): Promise<void> {
  return new Promise((resolve) => {
    const layer = el("div", {
      class: "fade",
      style: `position:absolute;inset:0;z-index:${Z};background:radial-gradient(ellipse at 40% 50%,rgba(60,25,12,.92),rgba(5,4,3,.96));display:flex;align-items:center;justify-content:center;gap:60px;padding:60px`,
      role: "dialog", "aria-modal": "true", "aria-label": t(def?.nameKey),
    });
    const finish = dismissable(layer, resolve, ["Escape", "Enter"]);
    if (img) layer.append(el("img", { src: img, alt: "", style: "width:420px;height:420px;object-fit:contain;filter:drop-shadow(0 30px 50px rgba(0,0,0,.7))" }));
    layer.append(
      el("div", { class: "panel", style: "width:440px;padding:30px 34px;display:flex;flex-direction:column;gap:14px" }, [
        el("span", { class: "lbl" }, def?.keepsake ? t("keepsake.label", { n: def.keepsake }) : t("keepsake.labelPlain")),
        el("h2", { class: "ttl", style: "font-size:34px" }, t(def?.nameKey)),
        el("div", { class: "orn" }, [el("i"), el("b"), el("i")]),
        el("p", { class: "bd" }, t(def?.descKey)),
        el("button", { class: "btn", type: "button", style: "align-self:flex-start;margin-top:8px", onclick: () => finish() }, t("keepsake.stow")),
      ]),
    );
    host.append(layer);
    layer.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  });
}
