// Layout belongs to this copy of Focus Inbox, independent of filters or the right panel.
import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { stop } from "./focus.js";
import { tip } from "./tip.js";

const KEY = "inbox.density";
export const isCompact = () => localStorage.getItem(KEY) === "compact";

export function setDensity(view, compact, cx) {
  if (view.compact === compact) return;
  view.compact = compact;
  localStorage.setItem(KEY, compact ? "compact" : "stacked");
  // The list uses measured heights for animation, dragging and revealing a selected row.
  view.rowH = {};
  view.cardH = null;
  view.densityChanged = true;
  if (!view.inline.query) view.requestReveal(view.inView, cx);
  cx.notify();
}

export function densitySwitch(view, t) {
  const button = (mode, compact) => {
    const id = "density-" + mode.toLowerCase(), active = view.compact === compact;
    const label = mode + " view";
    const toggle = h_flex().id(id).w(30).h(24).items_center().justify_center().rounded(6)
      .cursor_pointer().role("button").accessibility_label(label).aria_selected(active)
      .when(active, el => el.bg(t.surface).border_1().border_color(t.border))
      .when(!active, el => el.hover(h => h.bg(t.selected)))
      .on_click((_e,cx) => { cx.stop_propagation(); setDensity(view, compact, cx); })
      .child(svg("mods/focus-inbox/icons/" + mode.toLowerCase() + ".svg").size(16)
        .text_color(active ? t.foreground : t.muted));
    return tip(view, t, id, label, stop(view, t, id, toggle, 6), { below: true, delay: 300 });
  };
  return h_flex().items_center().flex_none().p(2).gap(1).rounded(8).bg(t.hover)
    .child(button("Stacked", false)).child(button("Compact", true));
}
