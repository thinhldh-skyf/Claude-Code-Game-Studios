// Game settings: one form field per setting in config/game.yaml, built from the file's
// own definitions (type, range, options, unit, description). The default comes from
// the YAML; a saved change is an override in the database, and "Reset" deletes the
// override so the YAML default applies again. Viewers see the values read-only.
import { api } from "../api";
import type { Ctx } from "../ctx";
import { h, icon, notice, toast } from "../dom";
import { fmtAgo, fmtWhen, humanize } from "../format";
import { parseSettingInput, settingText } from "../settings-form";
import type { Setting, SettingValue } from "../types";

const SCOPE: Record<Setting["scope"], string> = {
  client: "game",
  server: "server",
  both: "game + server",
};

function field(ctx: Ctx, s: Setting, onSaved: () => void): HTMLElement {
  const id = `set-${s.full.replace(/\W/g, "-")}`;
  const ro = !ctx.isAdmin;
  const err = h("p", { class: "field-error", id: `${id}-err`, role: "alert" });
  let input: HTMLInputElement | HTMLSelectElement;
  if (s.type === "bool") {
    input = h("input", { type: "checkbox", id, role: "switch", class: "switch", checked: s.value === true, disabled: ro });
  } else if (s.type === "enum") {
    input = h("select", { id, disabled: ro }, ...(s.options ?? []).map((o) => h("option", { value: o, selected: o === s.value }, o)));
  } else {
    input = h("input", {
      id, type: "number", inputmode: s.type === "int" ? "numeric" : "decimal", value: String(s.value), disabled: ro,
      min: s.min, max: s.max, step: s.step ?? (s.type === "int" ? 1 : "any"), "aria-describedby": `${id}-help ${id}-err`,
    });
  }
  const raw = (): string | boolean => (input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value);
  const save = h("button", { type: "submit", class: "btn sm primary", disabled: true }, "Save");
  const reset = h("button", { type: "button", class: "btn sm ghost", disabled: !s.override || ro, title: `Back to the YAML default (${settingText(s.default)})` }, icon("reset"), "Reset");

  const check = () => {
    const p = parseSettingInput(s, raw());
    err.textContent = p.ok ? "" : p.error;
    input.setAttribute("aria-invalid", String(!p.ok));
    save.disabled = ro || !p.ok || p.value === s.value;
    row.classList.toggle("dirty", p.ok ? p.value !== s.value : true);
    return p;
  };
  input.addEventListener("input", check);
  input.addEventListener("change", check);

  const range = s.type === "int" || s.type === "number"
    ? [s.min !== undefined ? `min ${s.min}` : "", s.max !== undefined ? `max ${s.max}` : ""].filter(Boolean).join(", ")
    : "";
  const meta = h("p", { class: "setting-meta small" },
    h("span", { class: "mono" }, s.full),
    h("span", null, `default ${settingText(s.default)}${s.unit ? " " + s.unit : ""}`),
    range ? h("span", null, range) : null,
    h("span", { class: "chip tiny", title: "Who reads this value" }, SCOPE[s.scope]),
    s.override ? h("span", { class: "chip tiny changed", title: fmtWhen(s.override.updatedAt, ctx.tz, true) }, icon("edit"), `changed by ${s.override.updatedBy} ${fmtAgo(s.override.updatedAt, new Date())}`) : null,
  );

  const form = h("form", { class: "setting", "data-key": s.full },
    h("div", { class: "setting-text" },
      h("label", { for: id }, humanize(s.key)),
      h("p", { class: "muted small", id: `${id}-help` }, s.description),
      meta,
    ),
    h("div", { class: "setting-input" },
      h("div", { class: "row gap-s" }, input, s.unit && s.type !== "bool" ? h("span", { class: "unit" }, s.unit) : null),
      err,
      ro ? null : h("div", { class: "row gap-s" }, reset, save),
    ),
  );
  const row = form;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const p = check();
    if (!p.ok || ro) return;
    save.disabled = true;
    try {
      const r = await api.setConfig(s.full, p.value);
      toast(`${s.full} = ${settingText(r.value)}`);
      onSaved();
    } catch (x) {
      err.textContent = (x as Error).message;
      save.disabled = false;
    }
  });
  reset.addEventListener("click", async () => {
    reset.disabled = true;
    try {
      const r = await api.resetConfig(s.full);
      toast(`${s.full} is back to its default, ${settingText(r.value as SettingValue)}.`);
      onSaved();
    } catch (x) {
      err.textContent = (x as Error).message;
      reset.disabled = false;
    }
  });
  return form;
}

export async function settings(ctx: Ctx): Promise<void> {
  const cfg = await api.config();
  const reload = () => ctx.setParams({ r: String(Date.now()) });
  const q = (ctx.params.get("q") ?? "").toLowerCase();
  const only = ctx.params.get("only") === "changed";

  const search = h("input", { type: "search", placeholder: "Find a setting", value: q, "aria-label": "Find a setting" });
  search.addEventListener("input", () => filter());
  const changedOnly = h("input", { type: "checkbox", id: "only-changed", checked: only });
  changedOnly.addEventListener("change", () => filter());
  ctx.actions.append(search, h("label", { class: "check", for: "only-changed" }, changedOnly, "Changed only"));

  const overrides = cfg.groups.flatMap((g) => g.settings).filter((s) => s.override).length;
  const groups = cfg.groups.map((g) =>
    h("section", { class: "card setting-group", id: `g-${g.id}`, "data-group": g.id },
      h("header", { class: "card-head" }, h("h3", null, g.label), h("span", { class: "muted small mono" }, g.id)),
      ...g.settings.map((s) => field(ctx, s, reload)),
    ),
  );
  const empty = h("p", { class: "muted", hidden: true }, "No setting matches.");
  function filter() {
    const text = search.value.trim().toLowerCase();
    let any = false;
    for (const g of groups) {
      let groupAny = false;
      g.querySelectorAll<HTMLElement>(".setting").forEach((f) => {
        const s = cfg.groups.flatMap((x) => x.settings).find((x) => x.full === f.dataset.key)!;
        const hit = (!text || `${s.full} ${s.description} ${humanize(s.key)}`.toLowerCase().includes(text)) && (!changedOnly.checked || !!s.override);
        f.hidden = !hit;
        groupAny ||= hit;
      });
      g.hidden = !groupAny;
      any ||= groupAny;
    }
    empty.hidden = any;
  }

  const toc = h("nav", { class: "toc", "aria-label": "Setting groups" },
    ...cfg.groups.map((g) => h("a", { href: `#g-${g.id}`, onclick: (e: Event) => { e.preventDefault(); document.getElementById(`g-${g.id}`)?.scrollIntoView({ behavior: "smooth" }); } }, g.label)),
  );

  ctx.root.replaceChildren(
    notice("info",
      h("strong", null, "Two places, one truth. "),
      "Defaults and limits live in config/game.yaml. A saved change is stored in the database and wins over the YAML; Reset removes it. ",
      `${overrides} setting${overrides === 1 ? " is" : "s are"} changed now. The game picks changes up the next time a player opens it.`,
      ctx.isAdmin ? "" : h("strong", null, " Your role can only view."),
    ),
    ...cfg.ignored.map((m) => notice("warn", "A stored change is being ignored: ", m)),
    toc,
    ...groups,
    empty,
    h("section", { class: "card" },
      h("header", { class: "card-head" }, h("h3", null, "Rules between settings"), h("p", { class: "muted small" }, "A change that breaks one is refused.")),
      h("ul", { class: "rules mono" }, ...cfg.rules.map((r) => h("li", null, r))),
    ),
  );
  filter();
}
