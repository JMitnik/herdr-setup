// The Chief of Staff's own strip on top of the Threads inbox, instead of a card among the chats: an avatar, "Chief",
// one line from it, and counts of what waits (updates, tasks). A click shows its dashboard tab (mods/chief-of-staff),
// opening it the first time. The dashboard publishes the counts in shared "chief-of-staff.summary".
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { panes, focused, run, shared } from "herdr";
import { focusPane } from "./zoom.js";

export function openChief() {
  const p = panes().find((x) => x.mod === "chief-of-staff");
  if (p) focusPane(p.pane);
  else run("tab.new", { mod: "chief-of-staff", name: "Chief of Staff" });
}

export function chiefStrip(view, t) {
  const sum = shared("chief-of-staff.summary") ?? {}, p = panes().find((x) => x.mod === "chief-of-staff");
  // The picked project's count (project rail), read now so a switch shows at once; else the dashboard's own.
  const pick = shared("ranch.project.active") ?? null;
  const waiting = sum.tasksBy ? (pick ? sum.tasksBy[pick] ?? 0 : sum.tasksAll ?? 0) : sum.tasks ?? 0;
  const on = Boolean(p && focused()?.pane === p.pane);
  const count = (n, c) => div().flex_none().min_w(20).h(20).px(6).rounded(99).flex().items_center().justify_center()
    .text_size(11.5).font_weight(700).bg(c + "26").text_color(c).child(String(n));
  const warn = t.inputColor ?? "#b85d00";
  const line = !p ? "Click to open" : sum.line || (sum.agent ? "Ready for a round" : "The agent isn't running");
  return h_flex().id("chief-strip").mx(12).mt(2).mb(8).p(10).gap(10).items_center().flex_none().rounded(12).cursor_pointer()
    .border(1).border_color(on ? t.accent : t.border).bg(on ? t.selected ?? t.background : t.background)
    .hover((s) => s.border_color(t.accent))
    .role("button").accessibility_label("Open the Chief of Staff")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { openChief(); cx.notify(); })
    .child(div().w(34).h(34).rounded(9).flex_none().flex().items_center().justify_center()
      .bg(t.foreground).text_color(t.background).text_size(12.5).font_weight(800).child("CS"))
    .child(v_flex().flex_1().min_w(0)
      .child(div().text_size(14).font_weight(700).text_color(t.foreground).child("Chief"))
      .child(div().text_size(12).text_color(t.muted).truncate().child(line)))
    .when((sum.updates ?? 0) > 0, (el) => el.child(count(sum.updates, warn)))
    .when(waiting > 0, (el) => el.child(count(waiting, t.accent)));
}
