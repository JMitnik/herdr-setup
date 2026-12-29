// Projects layout (inbox-projects): a Slack-like rail in place of the status lenses. On top "All", under it one tile
// per Ranch project (label ranch.project, as the rows and the Project dialog show it), from view.railProjects (main.js).
// Picking one sets shared ranch.project.active, the filter the footer's project dots already use: it narrows the
// inbox, and the Chief of Staff dashboard reads it to narrow its tasks.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, settings, openOverlay } from "herdr";
import { projectStyle } from "./project-style.js";
import { projectTone } from "./presentation.js";
import { alpha } from "./color.js";
import { FIRST } from "./row-model.js";
import { tip } from "./tip.js";
import { stop } from "./focus.js";

const MOD = "mods/focus-inbox";

function monogram(name) {
  return [...(name.normalize("NFKC").match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()][0];
}

// The project's icon and color from the Project dialog; without them its first letter in the row's tone.
function mark(name, t) {
  const st = projectStyle(name, t), tone = st?.color ?? projectTone(name);
  if (st?.icon) return h_flex().size(28).rounded(7).bg(alpha(tone, "22")).items_center().justify_center()
    .child(svg(st.icon).size(16).text_color(tone));
  return h_flex().size(28).rounded(7).bg(alpha(tone, "22")).items_center().justify_center()
    .font_family(settings().font_family ?? "JetBrains Mono").font_bold().text_size(13).text_color(tone).child(monogram(name));
}

function choose(view, name, cx) {
  setShared("ranch.project.active", name);
  view.limit = FIRST;
  view.lens = 0;
  if (view.searchOpen) view.closeSearch(cx);
  cx.notify();
}

// Dragging a project (view.railDrag): press a tile and move 6px to lift it; the tile under the pointer shows a line
// where it lands; letting go stores the new order (localStorage rail.order), which Ctrl+number follows too.
function finish(view, cx) {
  const d = view.railDrag;
  view.railDrag = null;
  if (!d?.moved || !d.over || d.over === d.from) return cx.notify();
  view.railDropped = Date.now();
  const names = (view.railProjects ?? []).map((p) => p.name);
  const from = names.indexOf(d.from), to = names.indexOf(d.over);
  if (from < 0 || to < 0) return cx.notify();
  names.splice(from, 1);
  names.splice(to, 0, d.from);
  localStorage.setItem("rail.order", JSON.stringify(names));
  view.railProjects = names.map((n) => view.railProjects.find((p) => p.name === n));
  cx.notify();
}

function tile(view, t, id, label, on, dot, child, onClick, drag) {
  const d = view.railDrag, lifted = drag && d?.moved && d.from === drag.name, target = drag && d?.moved && d.over === drag.name && d.from !== drag.name;
  const names = (view.railProjects ?? []).map((p) => p.name);
  const below = target && names.indexOf(d.from) < names.indexOf(drag.name);
  const body = h_flex().id(id).relative().w(42).h(42).rounded(10).items_center().justify_center().cursor_pointer()
    .role("button").accessibility_label(label)
    .when(on, (el) => el.bg(t.selected)).hover((el) => el.bg(on ? t.selected : t.hover))
    .when(Boolean(lifted), (el) => el.opacity(0.4))
    .when(Boolean(drag), (el) => el
      .on_mouse_down("right", () => openOverlay({ mod: "focus-inbox", kind: "dialog", frame: "none", width: 440, props: { manageProject: drag.name } }))
      .on_mouse_down("left", (e) => { view.railDrag = { from: drag.name, y: e.position.y, moved: false, over: drag.name }; })
      .on_mouse_move((e, cx) => {
        const r = view.railDrag;
        if (!r) return;
        if (e.pressed_button !== "left") return finish(view, cx);
        const moved = r.moved || Math.abs(e.position.y - r.y) > 6;
        if (moved !== r.moved || r.over !== drag.name) { r.moved = moved; r.over = drag.name; cx.notify(); }
      }))
    .on_click((_e, cx) => { if (!view.railDrag?.moved && Date.now() - (view.railDropped ?? 0) > 300) onClick(cx); })
    .child(child)
    .when(dot, (el) => el.child(div().absolute().top(4).right(4).w(9).h(9).rounded(5).bg("#f97316").border(2).border_color(t.chrome)));
  // The picked one gets a bar at the rail's edge, as Slack's.
  return h_flex().w_full().items_center().relative()
    .child(div().absolute().left(0).w(4).h(on ? 24 : 0).rounded_r(3).bg(t.foreground))
    .when(Boolean(target), (el) => el.child(div().absolute().left(14).right(14).h(2).rounded(1).bg(t.accent ?? "#3b82f6")
      .when(below, (x) => x.bottom(-4)).when(!below, (x) => x.top(-4))))
    .child(h_flex().flex_1().justify_center().child(tip(view, t, id, label, stop(view, t, id, body, 10), 8)));
}

export function projectRail(view, t) {
  const list = view.railProjects ?? [], active = shared("ranch.project.active") ?? null;
  const rail = v_flex().id("project-rail").w(64).border_r(1).border_color(t.border).h_full().flex_none().items_center().pt(22).pb(12).gap(6).bg(t.chrome);
  rail.child(tile(view, t, "proj-all", "All projects", !active, false,
    svg(`${MOD}/icons/inbox.svg`).size(18).text_color(t.foreground), (cx) => choose(view, null, cx)));
  if (list.length) rail.child(div().w(26).h(1).bg(t.border).my(4));
  list.forEach((p, i) => rail.child(tile(view, t, "proj-" + i, p.name, active === p.name, p.needs,
    mark(p.name, t), (cx) => choose(view, p.name, cx), { name: p.name })));
  // Let go anywhere on the rail drops; leaving it with the button up (a release elsewhere) drops on the next move.
  return rail.on_mouse_up("left", (_e, cx) => finish(view, cx))
    .on_mouse_move((e, cx) => { if (view.railDrag && e.pressed_button !== "left") finish(view, cx); });
}
