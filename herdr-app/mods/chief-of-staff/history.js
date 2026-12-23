// The History tab: one card per round of the Chief of Staff, newest first, from state.json "rounds". A card says when
// and why it ran, what it checked (a source and a short note each), and small cards for the tasks it created or changed;
// a click on one opens that task in Tasks.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

const ACTION = { created: ["created", "accent"], updated: ["updated", "muted"], done: ["done", "done"], closed: ["closed", "muted"],
  checked: ["checked", "done"], claimed: ["claimed", "working"], attention: ["attention", "blocked"], rejected: ["rejected", "muted"] };
const TRIGGER = { scheduled: "Scheduled round", manual: "Refresh", start: "First round", message: "After a message" };

export function historyView(view, t, rounds, tasks, ui) {
  const list = [...(rounds ?? [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const body = v_flex().px(20).py(16).gap(12).max_w(860)
    .when(!list.length, (el) => el.child(div().text_color(t.muted).child("No rounds logged yet. The Chief adds one here after each round: what it checked and which tasks it created or changed.")))
    .children(groups(list).map((g) => g.quiet ? quietRun(view, t, g, tasks, ui) : roundCard(view, t, g.rounds[0], tasks, ui, g.i)));
  return div().id("history-scroll").flex_1().h_full().overflow_y_scroll().child(body);
}

function roundCard(view, t, r, tasks, ui, i) {
  const checked = r.checked ?? [], changes = r.changes ?? [];
  return v_flex().id(`round-${i}`).gap(10).p(14).rounded(12).border(1).border_color(t.border).bg(t.background)
    .child(h_flex().gap(8).items_center()
      .child(div().text_size(13.5).font_weight(650).text_color(t.foreground).child(ui.until(r.at) || r.at || ""))
      .child(div().text_size(12).text_color(t.dim).child(TRIGGER[r.trigger] ?? r.trigger ?? ""))
      .child(div().flex_1())
      .when(changes.length > 0, (el) => el.child(div().text_size(12).text_color(t.dim).child(`${changes.length} task change${changes.length === 1 ? "" : "s"}`))))
    .when(Boolean(r.summary), (el) => el.child(div().text_size(13).line_height("19px").text_color(t.muted).child(r.summary)))
    .when(checked.length > 0, (el) => el.child(v_flex().gap(4)
      .child(div().text_size(11.5).font_weight(650).text_color(t.dim).child("Checked"))
      .children(checked.map((c) => h_flex().gap(10).items_start().text_size(12.5)
        .child(div().w(110).flex_none().text_color(t.foreground).truncate().child(c.source ?? ""))
        .child(div().flex_1().text_color(t.muted).child(c.note ?? ""))))))
    .when(changes.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap()
      .children(changes.map((c, j) => {
        const [word, k] = ACTION[c.action] ?? [c.action ?? "", "muted"], col = ui.color(t, k);
        const task = (tasks ?? []).find((x) => x.id === c.task);
        return h_flex().id(`rc-${i}-${j}`).gap(6).items_center().max_w(300).px(8).py(4).rounded(7).border(1).border_color(t.border)
          .when(Boolean(task), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { view.tab = "tasks"; view.taskSel = c.task; localStorage.setItem("tab", "tasks"); cx.notify(); }))
          .child(div().flex_none().text_size(10.5).font_weight(650).text_color(col).child(word))
          .child(div().min_w(0).text_size(12).text_color(task ? t.foreground : t.muted).truncate().child(task?.title ?? c.title ?? c.task ?? ""));
      }))));
}

// Rounds that changed no task are quiet: back-to-back quiet rounds fold into one line, open on a click.
const quiet = (r) => !(r.changes ?? []).length;
function groups(list) {
  const out = [];
  list.forEach((r, i) => {
    const last = out[out.length - 1];
    if (quiet(r) && last?.quiet) last.rounds.push(r);
    else out.push({ quiet: quiet(r), rounds: [r], i });
  });
  return out;
}

function quietRun(view, t, g, tasks, ui) {
  view.histOpen ??= {};
  const key = String(g.rounds[0].at ?? g.i), open = Boolean(view.histOpen[key]), n = g.rounds.length;
  const newest = ui.until(g.rounds[0].at), oldest = ui.until(g.rounds[n - 1].at);
  return v_flex().gap(8)
    .child(h_flex().id(`quiet-${g.i}`).gap(8).items_center().px(12).py(7).rounded(10).cursor_pointer().border(1).border_color(t.border)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.histOpen[key] = !open; cx.notify(); })
      .child(div().text_size(11).text_color(t.dim).child(open ? "▾" : "▸"))
      .child(div().text_size(12.5).text_color(t.muted).child(n === 1 ? "Quiet round, no task changes" : `${n} quiet rounds, no task changes`))
      .child(div().flex_1())
      .child(div().text_size(12).text_color(t.dim).child(n === 1 ? newest : `${oldest} to ${newest}`)))
    .when(open, (el) => el.children(g.rounds.map((r, j) => roundCard(view, t, r, tasks, ui, `${g.i}-${j}`))));
}
