// Project setup (projects layout): right-click a project in the rail (project-rail.js) to rename it, set its icon and
// color, merge it into another project, or archive it. Opened as an overlay with props { manageProject: <name> }.
// A project lives in its chats' ranch.project labels (kept with each chat's session by `ranch-tasks project`), and
// its icon and color in ~/.herdr/ranch/projects.json. So:
// - rename / merge: every chat in it is moved to the new name; the old name is kept as an alias (shared
//   ranch.project.aliases), so the Chief of Staff's tasks written with the old name follow;
// - archive: every chat loses its project but keeps running; the name goes on shared ranch.project.archived, so the
//   rail stops showing it (also when only Chief tasks still name it).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, props, terminals, shared, setShared, closeOverlay } from "herdr";
import { COLORS, ICON_DIR, rawStyles, isDark } from "./project-style.js";
import { iconMatches } from "./project-dialog.js";

const BIN = "$HOME/.herdr/ranch/bin/ranch-tasks";
const ICON_LIMIT = 36;

export function initManage(view, cx) {
  const name = props().manageProject;
  view.pmName = name;
  view.pmBusy = false;
  view.pmMerge = null;
  view.pmConfirm = false;
  const style = rawStyles()[name] ?? {};
  view.pmIcon = style.icon ?? null;
  view.pmColor = style.color ?? null;
  view.pmInput = InputState.new({ placeholder: "Project name", value: name });
  view.pmInput.on("submit", (_e, cx) => save(view, cx));
  view.pmSearch = InputState.new({ placeholder: "Search icons, e.g. money, travel, code", value: "" });
  view.pmSearch.on("change", (_e, cx) => cx.notify());
  cx.timer.after(16, () => view.pmInput.focus());
}

const chatsIn = (name) => terminals().filter((k) => String(k.labels?.["ranch.project"] ?? "").trim() === name);

// Move one chat to `to` ("" = no project): through ranch-tasks so its session keeps it; else the label alone.
function relabel(address, to) {
  return exec("sh", ["-c", `T="$1"; N="$2"; if [ -z "$N" ]; then HC_TERMINAL_ID="$T" "${BIN}" project clear || hc label "$T" ranch.project=; `
    + `else HC_TERMINAL_ID="$T" "${BIN}" project "$N" || hc label "$T" "ranch.project=$N"; fi`, "sh", address, to], { timeout: 8000 });
}

const style = (name, args) => exec("sh", ["-c", `"${BIN}" project-style "$@"`, "sh", name, ...args], { timeout: 8000 });

function renameOrder(from, to) {
  let order = [];
  try { order = JSON.parse(localStorage.getItem("rail.order") ?? "[]"); } catch {}
  const next = [...new Set(order.map((n) => (n === from ? to : n)).filter(Boolean))];
  localStorage.setItem("rail.order", JSON.stringify(next));
}

function finishWith(view, cx, ok, what) {
  view.pmBusy = false;
  if (!ok) { notify({ title: `Couldn't ${what} the project`, body: "Some chats kept their old project.", level: "warning" }); cx.notify(); return; }
  closeOverlay(props().overlay);
}

function save(view, cx) {
  if (view.pmBusy) return;
  const from = view.pmName, to = (view.pmMerge ?? view.pmInput.value()).trim();
  if (!to) return;
  view.pmBusy = true;
  cx.notify();
  cx.spawn(async (cx) => {
    let ok = true;
    if (to !== from) {
      for (const k of chatsIn(from)) ok = (await relabel(k.address, to)).code === 0 && ok;
      // The old name points to the new one; one that pointed to the old name now points on.
      const aliases = { ...(shared("ranch.project.aliases") ?? {}) };
      for (const [a, b] of Object.entries(aliases)) if (b === from) aliases[a] = to;
      aliases[from] = to;
      delete aliases[to];
      setShared("ranch.project.aliases", aliases);
      setShared("ranch.project.archived", (shared("ranch.project.archived") ?? []).filter((n) => n !== to));
      if ((shared("ranch.project.active") ?? null) === from) setShared("ranch.project.active", to);
      renameOrder(from, to);
      await style(from, ["clear"]);
    }
    // A merge keeps the target's own look; a rename or a plain save sets the picks.
    if (!view.pmMerge) await style(to, ["--icon", view.pmIcon || "none", "--color", view.pmColor || "none"]);
    finishWith(view, cx, ok, view.pmMerge ? "merge" : "save");
  });
}

function archive(view, cx) {
  if (view.pmBusy) return;
  const name = view.pmName;
  view.pmBusy = true;
  cx.notify();
  cx.spawn(async (cx) => {
    let ok = true;
    for (const k of chatsIn(name)) ok = (await relabel(k.address, "")).code === 0 && ok;
    setShared("ranch.project.archived", [...new Set([...(shared("ranch.project.archived") ?? []), name])]);
    if ((shared("ranch.project.active") ?? null) === name) setShared("ranch.project.active", null);
    await style(name, ["clear"]);
    finishWith(view, cx, ok, "archive");
  });
}

export function manageView(view, t) {
  const name = view.pmName, chats = chatsIn(name).length;
  const others = (shared("ranch.rail.names") ?? []).filter((n) => n !== name);
  const dark = isDark(t), tone = view.pmColor ? COLORS[view.pmColor][dark ? 0 : 1] : t.foreground;
  const button = (id, label, kind, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(kind === "primary", (el) => el.bg(t.foreground).text_color(t.background))
    .when(kind === "danger", (el) => el.border(1).border_color(t.border).text_color("#dc2626").hover((s) => s.bg(t.hover)))
    .when(!kind, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  const label = (text) => div().px(24).pb(8).text_size(12).font_medium().text_color(t.dim).child(text);
  const query = view.pmSearch.value(), found = iconMatches(query);
  const shown = !query.trim() && view.pmIcon && !found.includes(view.pmIcon) ? [view.pmIcon, ...found.slice(0, ICON_LIMIT - 1)] : found.slice(0, ICON_LIMIT);
  const merging = Boolean(view.pmMerge);
  return v_flex().id("project-manage").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(6)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Project setup"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().text_color(t.muted).child(`${chats} chat${chats === 1 ? "" : "s"} in ${name}.`)))
    .child(label("Name"))
    .child(v_flex().px(24).pb(16).child(Input.new(view.pmInput).h(32).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .when(!merging, (el) => el
      .child(label(view.pmIcon ? `Icon · ${view.pmIcon.replace(/-/g, " ")}` : "Icon"))
      .child(v_flex().px(24).pb(8).child(Input.new(view.pmSearch).h(30).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(13).text_color(t.foreground)))
      .child(h_flex().px(24).pb(12).gap(4).flex_wrap().children(shown.map((icon) => {
        const on = view.pmIcon === icon;
        return h_flex().id(`pm-icon-${icon}`).size(30).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
          .border(1).border_color(on ? tone : "#00000000").when(on, (x) => x.bg(t.hover)).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { view.pmIcon = on ? null : icon; cx.notify(); })
          .child(svg(`${ICON_DIR}/${icon}.svg`).size(17).text_color(on ? tone : t.muted));
      })))
      .child(label("Color"))
      .child(h_flex().px(24).pb(16).gap(6).flex_wrap().children(Object.entries(COLORS).map(([c, v]) => {
        const on = view.pmColor === c;
        return div().id(`pm-color-${c}`).size(20).flex_none().rounded_full().cursor_pointer().bg(v[dark ? 0 : 1])
          .border(2).border_color(on ? t.foreground : "#00000000").on_click((_e, cx) => { view.pmColor = on ? null : c; cx.notify(); });
      }))))
    .when(others.length > 0, (el) => el
      .child(label(merging ? `Merge into ${view.pmMerge}: its chats and tasks move there` : "Merge into another project"))
      .child(h_flex().px(24).pb(20).gap(6).flex_wrap().children(others.map((n, i) => {
        const on = view.pmMerge === n;
        return h_flex().id(`pm-merge-${i}`).h(24).px(8).rounded(6).items_center().cursor_pointer().text_size(12.5)
          .border(1).border_color(on ? t.foreground : t.border).when(on, (x) => x.bg(t.hover)).text_color(t.foreground).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { view.pmMerge = on ? null : n; cx.notify(); }).child(n);
      }))))
    .child(h_flex().px(24).py(16).gap(8).items_center().border_t(1).border_color(t.border)
      .child(view.pmConfirm
        ? button("pm-archive-yes", "Yes, archive", "danger", (_e, cx) => archive(view, cx))
        : button("pm-archive", "Archive", "danger", (_e, cx) => { view.pmConfirm = true; cx.notify(); }))
      .when(view.pmConfirm, (el) => el.child(div().text_size(12).text_color(t.dim).child("Chats keep running, without a project.")))
      .child(div().flex_1())
      .child(button("pm-cancel", "Cancel", null, () => closeOverlay(props().overlay)))
      .child(button("pm-save", view.pmBusy ? "Saving…" : merging ? "Merge" : "Save", "primary", (_e, cx) => save(view, cx))));
}
