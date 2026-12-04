// Admin accounts (admins only): add one, change a role, disable, set a new password.
// Nobody changes their own account here, so there is always an admin left who can.
// Every admin can change their own password from the side menu.
import { api } from "../api";
import type { Ctx } from "../ctx";
import { confirmAction, dialog, h, icon, table, toast, type Col } from "../dom";
import { fmtAgo, fmtWhen } from "../format";
import type { AdminAccount } from "../types";

function passwordField(id: string, label: string, autocomplete: string): [HTMLLabelElement, HTMLInputElement] {
  return [h("label", { for: id }, label), h("input", { id, type: "password", autocomplete, required: true })];
}

async function setPassword(a: AdminAccount, after: () => void): Promise<void> {
  const [l, p] = passwordField("np", `New password for ${a.username}`, "new-password");
  const v = await dialog("Set a password", [h("div", { class: "form" }, l, p), h("p", { class: "muted small" }, "Tell them the new password in person or another private way. Their open sessions stay signed in until they sign out or the session expires.")],
    [{ label: "Cancel", value: "" }, { label: "Set password", value: "ok", kind: "primary" }]);
  if (v !== "ok") return;
  try {
    await api.updateAdmin(a.id, { password: p.value });
    toast(`Password set for ${a.username}.`);
    after();
  } catch (e) {
    toast((e as Error).message, "error");
  }
}

export async function accounts(ctx: Ctx): Promise<void> {
  const list = await api.admins();
  const reload = () => ctx.setParams({ r: String(Date.now()) });
  const now = new Date();
  const cols: Col<AdminAccount>[] = [
    { key: "user", label: "Username", cell: (a) => h("span", null, h("strong", null, a.username), a.username === ctx.me.username ? h("span", { class: "chip tiny" }, "you") : null), sort: (a) => a.username },
    {
      key: "role", label: "Role", sort: (a) => a.role, cell: (a) => {
        if (a.username === ctx.me.username) return a.role;
        const sel = h("select", { "aria-label": `Role of ${a.username}` }, ...["viewer", "admin"].map((r) => h("option", { value: r, selected: r === a.role }, r)));
        sel.addEventListener("change", async () => {
          try {
            await api.updateAdmin(a.id, { role: sel.value });
            toast(`${a.username} is now ${sel.value}.`);
            reload();
          } catch (e) {
            toast((e as Error).message, "error");
            sel.value = a.role;
          }
        });
        return sel;
      },
    },
    { key: "state", label: "State", cell: (a) => (a.disabled ? h("span", { class: "chip critical" }, icon("lock"), "disabled") : h("span", { class: "chip good" }, icon("check"), "active")), sort: (a) => String(a.disabled) },
    { key: "last", label: "Last sign-in", cell: (a) => (a.lastLoginAt ? h("span", { title: fmtWhen(a.lastLoginAt, ctx.tz, true) }, fmtAgo(a.lastLoginAt, now)) : h("span", { class: "muted" }, "never")), sort: (a) => a.lastLoginAt ?? "" },
    { key: "created", label: "Added", cell: (a) => fmtWhen(a.createdAt, ctx.tz), sort: (a) => a.createdAt },
    {
      key: "act", label: "", cell: (a) => a.username === ctx.me.username ? h("span", { class: "muted small" }, "use Password in the menu") : h("span", { class: "row gap-s end" },
        h("button", { type: "button", class: "btn sm ghost", onclick: () => void setPassword(a, reload) }, icon("key"), "Password"),
        h("button", {
          type: "button", class: `btn sm ghost ${a.disabled ? "" : "danger"}`,
          onclick: async () => {
            if (!a.disabled && !(await confirmAction("Disable an account", [`Disable ${a.username}? They are signed out at once and can't sign in until enabled again.`], "Disable"))) return;
            try {
              await api.updateAdmin(a.id, { disabled: !a.disabled });
              toast(`${a.username} ${a.disabled ? "enabled" : "disabled"}.`);
              reload();
            } catch (e) {
              toast((e as Error).message, "error");
            }
          },
        }, icon(a.disabled ? "unlock" : "lock"), a.disabled ? "Enable" : "Disable"),
      ),
    },
  ];

  const user = h("input", { id: "na-user", required: true, autocomplete: "off", autocapitalize: "off", spellcheck: "false", maxlength: 64 });
  const role = h("select", { id: "na-role" }, h("option", { value: "viewer" }, "viewer: sees reports, players and settings"), h("option", { value: "admin" }, "admin: can also change things"));
  const [pl, pass] = passwordField("na-pass", "Password", "new-password");
  const err = h("p", { class: "field-error", role: "alert" });
  const add = h("form", { class: "form inline-form" },
    h("label", { for: "na-user" }, "Username"), user,
    h("label", { for: "na-role" }, "Role"), role,
    pl, pass,
    err,
    h("div", null, h("button", { type: "submit", class: "btn primary" }, icon("plus"), "Add admin")),
  );
  add.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    try {
      await api.createAdmin(user.value.trim(), role.value, pass.value);
      toast(`Added ${user.value.trim()}.`);
      reload();
    } catch (x) {
      err.textContent = (x as Error).message;
    }
  });

  ctx.root.replaceChildren(
    h("section", { class: "card" }, table(cols, list, { sortBy: { key: "user", dir: "asc" } })),
    h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, "Add an admin")), add),
  );
}

/** The signed-in admin changes their own password (any role). */
export async function changeOwnPassword(): Promise<void> {
  const [l1, cur] = passwordField("cp-cur", "Current password", "current-password");
  const [l2, next] = passwordField("cp-new", "New password", "new-password");
  const v = await dialog("Change your password", [h("div", { class: "form" }, l1, cur, l2, next)], [
    { label: "Cancel", value: "" },
    { label: "Change password", value: "ok", kind: "primary" },
  ]);
  if (v !== "ok") return;
  try {
    await api.changePassword(cur.value, next.value);
    toast("Password changed.");
  } catch (e) {
    toast((e as Error).message, "error");
  }
}
