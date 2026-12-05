// Minimal DOM helpers — no framework; keeps the bundle tiny and load instant.
type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs,
  children?: (Node | string | null | undefined)[] | string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === false) continue;
      if (k === "class") node.className = String(v);
      else if (k === "style") node.setAttribute("style", String(v));
      else if (k === "html") node.innerHTML = String(v);
      else if (k.startsWith("on") && typeof v === "function") {
        node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (typeof v === "boolean") {
        if (v) node.setAttribute(k, "");
      } else node.setAttribute(k, String(v));
    }
  }
  if (typeof children === "string") node.textContent = children;
  else if (children) {
    for (const c of children) {
      if (c == null) continue;
      node.append(typeof c === "string" ? document.createTextNode(c) : c);
    }
  }
  // Every scroll area (class "scroll-y") says when more of it is hidden below.
  if (node.classList.contains("scroll-y")) moreFade(node);
  return node;
}

/** Fade the lower edge of a scroll area while some of it is hidden below (class
 *  "more"), so a card or a line cut by the edge reads as "scroll on", not as a broken
 *  layout. Kept up to date on scroll, on resize and when its content changes. */
export function moreFade(node: HTMLElement): void {
  const upd = (): void => { node.classList.toggle("more", node.scrollTop + node.clientHeight < node.scrollHeight - 4); };
  node.addEventListener("scroll", upd, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(upd).observe(node);
  if (typeof MutationObserver !== "undefined") new MutationObserver(upd).observe(node, { childList: true, subtree: true, characterData: true });
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function svgHotspotRing(): string {
  return `<span class="r"><i></i></span>`;
}

/** Leaving the game flow (main menu, loading a save, a new chapter) aborts whatever
 *  an action chain is waiting on: every open dialogue, vision, close-up and puzzle
 *  listens for this and resolves, so no chain is left hanging with `running` above 0. */
export const ABORT_EVENT = "hn:abort";
export function onAbort(fn: () => void): () => void {
  window.addEventListener(ABORT_EVENT, fn);
  return () => window.removeEventListener(ABORT_EVENT, fn);
}
