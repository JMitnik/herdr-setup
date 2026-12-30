// Timeline tab: a high-level view of the work, day by day, newest first. Each task is one row on a vertical line:
// when it started (or the range until it closed) on the left, a dot in its project's color, the title and the
// project after it. Work still open shows as a hollow ring with "onwards". The legend on top filters by project.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

const PALETTE = ["#2563eb", "#0d9488", "#ea7a14", "#9333ea", "#db2777", "#65a30d", "#0891b2", "#b45309"];
// No Intl in Herdr's engine: day labels by hand, as "Mon 28 Dec".
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d) => `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`;
const hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const valid = (s) => { const d = s ? new Date(s) : null; return d && !isNaN(d) ? d : null; };

// When a task started: the earliest moment anything about it was recorded.
function startOf(x) {
  const ts = [x.created_at, ...(x.notes ?? []).map((n) => n.at), ...(x.thread ?? []).map((m) => m.at),
    ...(x.status_updates ?? []).map((u) => u.at), x.refresh_asked_at, x.refreshed_at, x.proposed_change?.at,
    x.closed_at, x.rejected_at].map(valid).filter(Boolean);
  return ts.length ? new Date(Math.min(...ts)) : null;
}

export function timelineView(view, t, tasks, ui) {
  const projects = [...new Set(tasks.map((x) => x.project).filter(Boolean))].sort((a, b) =>
    tasks.filter((x) => x.project === b).length - tasks.filter((x) => x.project === a).length);
  const colorOf = (p) => PALETTE[Math.max(0, projects.indexOf(p)) % PALETTE.length];
  view.timelineOff ??= new Set(JSON.parse(localStorage.getItem("timelineOff") ?? "[]"));
  const off = view.timelineOff;

  const items = tasks.map((x) => {
    const start = startOf(x); if (!start) return null;
    const end = valid(x.closed_at) ?? valid(x.rejected_at);
    return { x, start, end, open: !end, rejected: Boolean(x.rejected_at) && !x.closed_at };
  }).filter((it) => it && !off.has(it.x.project)).sort((a, b) => b.start - a.start);

  // Per day, newest first (days and the rows in them): a day heading, then its rows on one continuous line.
  const days = [];
  for (const it of items) {
    const key = it.start.toDateString();
    if (days[days.length - 1]?.key !== key) days.push({ key, label: dayLabel(it.start), rows: [] });
    days[days.length - 1].rows.push(it);
  }

  const when = (it) => {
    if (it.open) return `${hm(it.start)} onwards`;
    if (Math.abs(it.end - it.start) < 60 * 1000) return hm(it.start);
    const sameDay = it.end.toDateString() === it.start.toDateString();
    return `${hm(it.start)}–${sameDay ? "" : WD[it.end.getDay()] + " "}${hm(it.end)}`;
  };
  const dot = (it) => {
    const c = colorOf(it.x.project);
    return it.open
      ? div().size(12).flex_none().rounded(6).border(2).border_color(c).bg(t.surface ?? t.background)
      : div().size(12).flex_none().rounded(6).bg(c).when(it.rejected, (el) => el.opacity(0.45));
  };
  const row = (it) => h_flex().id(`tl-${it.x.id}`).h(36).gap(0).items_center().cursor_pointer().rounded(6).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { view.taskSel = it.x.id; view.tab = "tasks"; localStorage.setItem("tab", "tasks"); cx.notify(); })
    .child(div().w(150).flex_none().pr(14).text_right().text_size(14).text_color(t.muted).child(when(it)))
    // The line runs through the dot column; the dot sits on it.
    .child(div().relative().w(16).h_full().flex_none().flex().items_center().justify_center()
      .child(div().absolute().top(0).bottom(0).left(7).w(2).bg(t.border))
      .child(dot(it)))
    .child(h_flex().pl(14).min_w(0).gap(8).items_baseline()
      .child(div().min_w(0).truncate().text_size(15).text_color(it.rejected ? t.muted : t.foreground).when(it.rejected, (el) => el.line_through()).child(it.x.title ?? it.x.id))
      .child(div().flex_none().text_size(13).text_color(t.muted).child(it.rejected ? `${it.x.project ?? ""} · rejected` : it.x.project ?? "")));

  const legend = h_flex().flex_wrap().gap(18).items_center().pb(8)
    .children(projects.map((p) => h_flex().id(`tl-legend-${p}`).gap(8).items_center().cursor_pointer()
      .when(off.has(p), (el) => el.opacity(0.4))
      .on_click((_e, cx) => { if (off.has(p)) off.delete(p); else off.add(p); localStorage.setItem("timelineOff", JSON.stringify([...off])); cx.notify(); })
      .child(div().size(12).rounded(6).bg(colorOf(p)))
      .child(div().text_size(14).text_color(t.foreground).child(p))))
    .child(h_flex().gap(8).items_center()
      .child(div().size(12).rounded(6).border(2).border_color(t.muted))
      .child(div().text_size(14).text_color(t.muted).child("Still open")));

  const body = v_flex().px(24).py(20).gap(22).max_w(920)
    .child(legend)
    .when(!days.length, (el) => el.child(div().text_color(t.muted).child("Nothing to show yet.")))
    .children(days.map((d) => v_flex().gap(4)
      .child(div().pb(6).text_size(15).font_weight(600).text_color(t.foreground).child(d.label))
      .children(d.rows.map(row))));
  return div().id("timeline-scroll").flex_1().h_full().overflow_y_scroll().child(body);
}
