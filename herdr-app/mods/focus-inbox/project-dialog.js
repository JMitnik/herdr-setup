// The Project dialog (Ranch): put a chat in a project, or take it out. Opened from the card's right-click menu (focus-menu
// "Project…") as an overlay with props { editProject: <terminal> }. Saving runs `ranch-tasks project <name>|clear` for
// that terminal, which keeps it with the chat's session and mirrors it to the ranch.project label the sidebar groups by.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, props, terminals, shared, setShared, closeOverlay } from "herdr";
import { COLORS, FAVORITES, ICON_DIR, rawStyles, isDark } from "./project-style.js";
import { PHOSPHOR } from "./phosphor-index.js";

export function initProject(view, cx) {
  const address = props().editProject;
  const now = String(terminals().find((k) => k.address === address)?.labels?.["ranch.project"] ?? "");
  view.projectAddress = address;
  view.projectNow = now;
  view.projectBusy = false;
  // The project's icon and color as saved (projects.json), changed by the pickers below; sent with Save.
  const style = rawStyles()[now] ?? {};
  view.projectIcon = style.icon ?? null;
  view.projectColor = style.color ?? null;
  view.projectInput = InputState.new({ placeholder: "e.g. Website relaunch", value: now });
  view.projectInput.on("submit", (_e, cx) => saveProject(view, view.projectInput.value(), cx));
  // Icon search over every Phosphor icon; Enter picks the first match.
  view.iconSearch = InputState.new({ placeholder: "Search 1,500 icons, e.g. money, travel, code", value: "" });
  view.iconSearch.on("change", (_e, cx) => cx.notify());
  view.iconSearch.on("submit", (_e, cx) => { const first = iconMatches(view.iconSearch.value())[0]; if (first) view.projectIcon = first; cx.notify(); });
  cx.timer.after(16, () => view.projectInput.focus());
}

const ICON_LIMIT = 45;
// Icons for a search: names that start with it, then names that contain it, then Phosphor's tags and categories.
// Every word must match. Empty: the favorites.
export function iconMatches(query) {
  const words = String(query ?? "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return FAVORITES;
  const scored = [];
  for (const [name, tags] of Object.entries(PHOSPHOR)) {
    let score = 0;
    for (const w of words) {
      const s = name.startsWith(w) || name.includes("-" + w) ? 3 : name.includes(w) ? 2 : (" " + tags).includes(" " + w) ? 1 : 0;
      if (!s) { score = 0; break; }
      score += s;
    }
    if (score) scored.push([score, name]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length || a[1].localeCompare(b[1])).map(([, n]) => n);
}

// Known projects: the open ones first, then ones seen before (most recent first), at most 8.
function known() {
  const open = (shared("ranch.projects") ?? []).map((p) => p.name);
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem("projects.order") ?? "[]"); } catch {}
  // Projects layout: every project in the rail, in its order, so each tile there is a pick here too.
  const rail = shared("ranch.rail.names") ?? [];
  return [...new Set([...rail, ...open, ...seen.reverse()])].filter(Boolean).slice(0, Math.max(8, rail.length));
}

// `styled`: send the pickers' icon and color; a known project picked from the chips keeps its own.
function saveProject(view, name, cx, styled = true) {
  if (view.projectBusy) return;
  view.projectBusy = true;
  const value = String(name ?? "").trim();
  cx.spawn(async (cx) => {
    // The icon and color go with a named project only ("none" clears one that was set).
    const flags = value && styled ? ["--icon", view.projectIcon || "none", "--color", view.projectColor || "none"] : [];
    const r = await exec("sh", ["-c", 'T="$1"; N="$2"; shift 2; B="$HOME/.herdr/ranch/bin/ranch-tasks"; if [ -z "$N" ]; then HC_TERMINAL_ID="$T" exec "$B" project clear; else HC_TERMINAL_ID="$T" exec "$B" project "$N" "$@"; fi', "sh", view.projectAddress, value, ...flags], { timeout: 8000 });
    view.projectBusy = false;
    if (r.code !== 0) {
      notify({ title: "Couldn't save the project", body: (r.stderr || "No Claude session is known for this tab yet.").trim().slice(0, 160), level: "warning" });
      cx.notify();
      return;
    }
    if (value) setShared("ranch.project.archived", (shared("ranch.project.archived") ?? []).filter((n) => n !== value));
    closeOverlay(props().overlay);
  });
}

export function projectView(view, t) {
  const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(primary, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  const picks = known();
  const dark = isDark(t), tone = view.projectColor ? COLORS[view.projectColor][dark ? 0 : 1] : t.foreground;
  // Icon picks: a grid of Phosphor favorites, the chosen one on a wash of its color; a second click unsets it.
  const query = view.iconSearch?.value() ?? "", found = iconMatches(query);
  // The chosen icon leads the favorites when it isn't one of them, so it shows.
  const shown = !query.trim() && view.projectIcon && !found.includes(view.projectIcon) ? [view.projectIcon, ...found.slice(0, ICON_LIMIT - 1)] : found.slice(0, ICON_LIMIT);
  const iconSearch = v_flex().px(24).pb(8)
    .child(Input.new(view.iconSearch).h(30).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(13).text_color(t.foreground));
  const iconNote = query.trim() ? div().px(24).pb(12).text_size(12).text_color(t.dim)
    .child(found.length === 0 ? "No icons match." : found.length > ICON_LIMIT ? `Showing ${ICON_LIMIT} of ${found.length}. Type more to narrow it down.` : `${found.length} match${found.length === 1 ? "" : "es"}`) : null;
  const iconGrid = h_flex().px(24).pb(query.trim() ? 4 : 12).gap(4).flex_wrap()
    .children(shown.map((name) => {
      const on = view.projectIcon === name;
      return h_flex().id(`project-icon-${name}`).size(30).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
        .border(1).border_color(on ? tone : "#00000000").when(on, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .role("button").accessibility_label(`Icon ${name.replace(/-/g, " ")}`)
        .on_click((_e, cx) => { view.projectIcon = on ? null : name; cx.notify(); })
        .child(svg(`${ICON_DIR}/${name}.svg`).size(17).text_color(on ? tone : t.muted));
    }));
  const colorRow = h_flex().px(24).pb(16).gap(6).flex_wrap()
    .children(Object.entries(COLORS).map(([name, c]) => {
      const on = view.projectColor === name;
      return div().id(`project-color-${name}`).size(20).flex_none().rounded_full().cursor_pointer().bg(c[dark ? 0 : 1])
        .border(2).border_color(on ? t.foreground : "#00000000")
        .role("button").accessibility_label(`Color ${name}`)
        .on_click((_e, cx) => { view.projectColor = on ? null : name; cx.notify(); });
    }));
  const label = (text) => div().px(24).pb(8).text_size(12).font_medium().text_color(t.dim).child(text);
  return v_flex().id("project-dialog").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Project"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().line_height("20px").text_color(t.muted).child("One per chat. Open projects show at the bottom of the sidebar with their icon; pick one there to see only its chats.")))
    .child(v_flex().px(24).pt(4).pb(picks.length ? 12 : 24)
      .child(Input.new(view.projectInput).h(32).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .when(picks.length > 0, (el) => el.child(h_flex().px(24).pb(24).gap(6).flex_wrap()
      .children(picks.map((name, i) => h_flex().id(`project-pick-${i}`).h(24).px(8).rounded(6).items_center().cursor_pointer().text_size(12.5)
        .border(1).border_color(name === view.projectNow ? t.foreground : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => saveProject(view, name, cx, false)).child(name)))))
    .child(label(view.projectIcon ? `Icon · ${view.projectIcon.replace(/-/g, " ")}` : "Icon")).child(iconSearch).child(iconGrid)
    .when(Boolean(iconNote), (el) => el.child(iconNote))
    .child(label("Color")).child(colorRow)
    .child(h_flex().px(24).py(16).gap(8).items_center().border_t(1).border_color(t.border)
      .when(Boolean(view.projectNow), (el) => el.child(button("project-clear", "No project", false, (_e, cx) => saveProject(view, "", cx))))
      .child(div().flex_1())
      .child(button("project-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
      .child(button("project-save", view.projectBusy ? "Saving…" : "Save", true, (_e, cx) => saveProject(view, view.projectInput.value(), cx))));
}
