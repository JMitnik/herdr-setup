// The Tasks tab, laid out as an inbox: a narrow list on the left, the open task on the right. A task is what the Chief
// of Staff proposes to do (from meetings, mail and agreements) before anyone approves it, what it is carrying out, and
// what it checked afterwards. Later (snooze) and Reject are metadata the dashboard writes to state.json itself; the
// other buttons send the agent a message (approve-task, edit-task, done-task, repropose-task, close-task).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Popover, Textarea } from "gpui-base";
import { presets } from "./snooze-presets.js";
import { shared } from "herdr";

const GROUPS = [["proposed", "Todo"], ["approved", "In Progress"], ["check", "To Review"], ["snoozed", "Snoozed"], ["closed", "Closed"]];
// The Inbox's icons: waiting on you (hand), in progress (running), to check (check), snoozed (alarm clock), done (circle check).
const ICON = {
  proposed: ["hand", (t, ui) => ui.color(t, "warn")], approved: ["running", (t) => t.working], check: ["check", (t) => t.accent],
  snoozed: ["alarm-clock", (t) => t.muted], closed: ["circle-check", (t) => t.done],
};
// Last activity, as the Inbox shows it (4m, 3h, 2d): the last status change the dashboard saw (main.js activeAt).
let active = () => 0;
function ago(ms) {
  if (!ms) return "";
  const m = Math.floor((Date.now() - ms) / 60000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
// Newest first, and workers right under their lead (indented), as the Threads tree: a lead sorts by its newest worker.
function byActivity(list) {
  const here = new Set(list.map((k) => k.address));
  const kids = new Map();
  for (const k of list) if (k.parent && here.has(k.parent)) kids.set(k.parent, [...(kids.get(k.parent) ?? []), k]);
  const newest = (k) => Math.max(active(k), ...(kids.get(k.address) ?? []).map(newest));
  const out = [];
  const add = (k, depth) => { out.push({ ...k, depth }); for (const c of (kids.get(k.address) ?? []).sort((x, y) => newest(y) - newest(x))) add(c, depth + 1); };
  for (const k of list.filter((k) => !(k.parent && here.has(k.parent))).sort((x, y) => newest(y) - newest(x))) add(k, 0);
  return out;
}

export const snoozedNow = (x) => Boolean(x.snoozed_until && new Date(x.snoozed_until) > new Date());
const groupOf = (t) => {
  const g = { proposed: "proposed", approved: "approved", done: "check", attention: "check", checked: "closed", rejected: "closed" }[t.phase] ?? "proposed";
  return g !== "closed" && snoozedNow(t) ? "snoozed" : g;
};
const KIND = { mail: "✉", todo: "✓", check: "?", things: "★" };

// Things suggestions never wait on you: leaving them be is fine.
const asks = (t) => (t.phase === "proposed" || t.phase === "attention") && !snoozedNow(t) && t.kind !== "things";
export const waitingTasks = (tasks) => (tasks ?? []).filter(asks).length;

// The buttons a task gets when state.json names none.
// Close on a Todo: it's already finished. Goes straight to Closed (as Mark as done); the Chief is told.
const CLOSE = (id) => ({ label: "Close", do: "send", text: `done-task ${id}`, hint: "Already done" });
function defaultActions(t) {
  const id = t.id;
  if (t.phase === "proposed") return [
    { label: t.kind === "mail" ? "Approve: draft in Gmail" : "Approve", do: "send", text: `approve-task ${id}` },
    { label: "Edit", do: "edit", text: `edit-task ${id}` },
    { label: "Snooze", do: "later" },
    CLOSE(id),
    { label: "Reject", do: "reject" },
  ];
  if (t.phase === "approved") return [{ label: "Mark as done", do: "send", text: `done-task ${id}` }, { label: "Snooze", do: "later" }];
  if (t.phase === "attention") return [{ label: "Propose again", do: "send", text: `repropose-task ${id}` }, { label: "Snooze", do: "later" }, { label: "Not needed", do: "send", text: `close-task ${id}` }];
  if (t.phase === "done") return [{ label: "Close", do: "send", text: `close-task ${id}` }];
  return [];
}

export function tasksView(view, t, tasks, ui) {
  view.ui = ui;
  active = ui.activeAt ?? active;
  const list = tasks ?? [];
  const live = list.filter((x) => !["snoozed", "closed"].includes(groupOf(x)));
  const sel = list.find((x) => x.id === view.taskSel) ?? live.find((x) => x.phase === "proposed") ?? live[0] ?? list[0];

  // As Linear's list: one line per task, a small status ring, the title, and on the right only what helps choosing:
  // a proposed change, who works on it, the due date, and a dot when it waits on you.
  const row = (task) => {
    const g = groupOf(task), on = sel?.id === task.id;
    const due = task.due && !isNaN(new Date(task.due)) ? new Date(task.due) : null;
    const late = due && due < new Date() && !["closed"].includes(g);
    return h_flex().id(`t-${task.id}`).h(34).mx(6).px(10).gap(10).items_center().rounded(6).cursor_pointer()
      .when(on, (el) => el.bg(t.selected ?? t.hover))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { view.taskSel = task.id; view.snoozing = null; cx.notify(); })
      .child(statusRing(t, task))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_weight(on ? 600 : 500)
        .text_color(g === "closed" ? t.muted : t.foreground).child(task.title ?? ""))
      .when(Boolean(task.proposed_change), (el) => el.child(div().flex_none().text_size(12).font_weight(700).text_color(t.accent).child("↻")))
      .when(Boolean(task.claimed_by), (el) => el.child(claimDot(t, ui, task)))
      // Snoozed shows when it comes back; else the due date, red when past.
      .when(g === "snoozed" && Boolean(task.snoozed_until), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim)
        .child(`${MONTHS[new Date(task.snoozed_until).getMonth()]} ${new Date(task.snoozed_until).getDate()}`)))
      .when(Boolean(due) && g !== "closed" && g !== "snoozed", (el) => el.child(div().flex_none().text_size(12).text_color(late ? t.blocked : t.dim)
        .child(`${MONTHS[due.getMonth()]} ${due.getDate()}`)))
      .when(asks(task), (el) => el.child(div().w(6).h(6).rounded(99).flex_none().bg(ui.color(t, "warn"))));
  };

  // A header folds its group, as the Inbox's sections; remembered. Closed starts folded.
  if (!view.folded) { try { view.folded = new Set(JSON.parse(localStorage.getItem("taskFold") ?? '["closed"]')); } catch { view.folded = new Set(["closed"]); } }
  const groups = GROUPS.map(([g, title]) => {
    const rows = list.filter((x) => groupOf(x) === g).sort((x, y) => recent(y, list) - recent(x, list));
    if (!rows.length) return null;
    const open = !view.folded.has(g), hot = `grp-${g}`;
    // As Linear's group header: a quiet band with the group's ring, its name and count; a click folds it.
    return v_flex().gap(1).pb(open ? 6 : 0)
      .child(h_flex().id(hot).h(34).px(16).gap(9).items_center().cursor_pointer().bg(t.chrome ?? t.hover)
        .text_size(13).font_weight(600).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (open) view.folded.add(g); else view.folded.delete(g);
          localStorage.setItem("taskFold", JSON.stringify([...view.folded]));
          cx.notify();
        })
        .child(groupRing(t, g))
        .child(div().child(title))
        .child(div().font_normal().text_color(t.dim).child(String(rows.length)))
        .child(div().flex_1())
        .child(svg(`mods/focus-inbox/icons/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)))
      .when(open, (el) => el.child(div().h(4)).children(rows.map(row)));
  }).filter(Boolean);

  const left = div().id("tasks-list").w(340).flex_none().h_full().overflow_y_scroll().border_r(1).border_color(t.border)
    .child(v_flex().pb(16)
      .when(!list.length, (el) => el.child(div().pt(16).px(4).text_color(t.muted).child("No tasks yet. The Chief proposes them after a round: from meetings, mail and agreements.")))
      .children(groups));

  return h_flex().flex_1().h_full().items_start().child(left).child(detail(view, t, sel, ui));
}

function detail(view, t, task, ui) {
  if (!task) return div().flex_1();
  // As Linear's issue view: the task on the left, its properties in a column on the right.
  const box = div().id("task-detail").flex_1().min_w(0).h_full().overflow_y_scroll();
  return h_flex().flex_1().min_w(0).h_full().items_start()
    .child(detailMain(view, t, task, ui, box))
    .child(propsPanel(view, t, task, ui));
}

function detailMain(view, t, task, ui, box) {
  const g = groupOf(task);
  const note = task.phase === "rejected" ? "Rejected" : g === "snoozed" ? `Snoozed until ${ui.until(task.snoozed_until)}` : task.phase === "attention" ? "Didn't happen" : null;
  const mail = task.mail;
  const field = (k, v) => h_flex().gap(8).text_size(12.5).child(div().w(70).flex_none().text_color(t.dim).child(k)).child(div().flex_1().text_color(t.foreground).child(v ?? ""));
  let acts = g === "snoozed" ? [] : (task.actions?.length ? task.actions : defaultActions(task));
  // The Chief's own buttons on a Todo get Close too.
  if (task.phase === "proposed" && task.actions?.length && !acts.some((a) => /^(done|close)-task /.test(a.text ?? ""))) acts = [...acts, CLOSE(task.id)];
  // Fewer buttons: Approve reads Start; no Reject (Close covers it) and no Edit (the prompt box below takes edits).
  acts = acts.filter((a) => a.do !== "edit" && a.do !== "reject" && !/^(reject|edit)-task /.test(a.text ?? "") && !/^(reject|edit)$/i.test(a.label ?? ""))
    .map((a) => (/^approve-task /.test(a.text ?? "") ? { ...a, label: String(a.label ?? "Approve").replace(/^approve/i, "Start") } : a));
  const menu = ui.snoozeMenu(task);
  const claimer = ui.findAgent(task.claimed_by), busy = claimer?.state === "live" && claimer.status === "working";
  // As Linear's issue view: a quiet bar with the status, id and title; then the title big, the description, the
  // task's own blocks, and Activity (what happened, the conversation, one box to write in).
  const st = STATUS.find(([p]) => p === task.phase) ?? STATUS[0];
  const bar = h_flex().h(44).flex_none().px(20).gap(10).items_center().border_b(1).border_color(t.border)
    .child(div().size(10).flex_none().rounded(5).border(2).border_color(st[2]))
    .child(div().flex_none().text_size(12.5).text_color(t.dim).child(task.id ?? ""))
    .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_weight(600).text_color(t.foreground).child(task.title ?? ""))
    .child(refreshBtn(t, task, ui))
    .child(moreMenu(view, t, task));
  return v_flex().flex_1().min_w(0).h_full().child(bar).child(box.child(v_flex().relative().px(48).pt(32).pb(40).gap(16).max_w(task.changes?.length || Array.isArray(task.proposed_change?.after) ? 1200 : 820)
    .when(Boolean(note), (el) => el.child(div().text_size(12).font_weight(600).text_color(task.phase === "attention" ? t.blocked : t.muted).child(note)))
    .child(div().text_size(24).font_weight(700).text_color(t.foreground).child(task.title ?? ""))
    .when(view.metaFor === task.id, (el) => el.child(metaBox(view, t, task, ui)))
    .when(Boolean(task.why), (el) => el.child(div().mt(-6).text_size(15).line_height("24px").text_color(t.muted).child(task.why)))
    .when(Boolean(task.proposed_change), (el) => el.child(proposedBox(t, task, ui)))
    .when(Boolean(task.changes?.length), (el) => el.child(changesBox(t, task, task.changes, task.proposed_change ? "Current changes" : null)))
    .when(task.phase !== "proposed" || Boolean(task.claimed_by), (el) => el.child(claimBlock(view, t, task, ui)))
    .when(Boolean(mail), (el) => el.child(v_flex().rounded(10).border(1).border_color(t.border)
      .child(v_flex().gap(4).px(12).py(9).bg(t.chrome ?? t.hover).border_b(1).border_color(t.border)
        .child(field("To", mail.to)).when(Boolean(mail.cc), (el) => el.child(field("Cc", mail.cc))).child(field("Subject", mail.subject)))
      .child(div().p(12).text_size(13).line_height("20px").text_color(t.foreground).child(mail.body ?? ""))))
    .when(Boolean(task.things), (el) => el.child(thingsBox(view, t, task, ui)))
    .when(g === "snoozed", (el) => el.child(h_flex().gap(6).child(ui.button(t, `wake-${task.id}`, "Wake now", true, (_e, cx) => ui.wake(task, cx)))))
    // While the claiming agent works, its buttons wait (greyed, not clickable); Snooze stays, it's only metadata.
    .when(acts.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
      .children(acts.map((a, i) => a.do === "later" ? snoozeDrop(view, t, task, ui)
        : busy ? offButton(t, a.label ?? a.do, i === 0)
        : /^approve-task /.test(a.text ?? "") && claimer?.state !== "live" ? approveMenu(view, t, task, a, ui)
        : a.do === "edit" ? editDrop(view, t, task, ui)
        : ui.button(t, `ta-${task.id}-${i}`, a.label ?? a.do, i === 0, (_e, cx) => ui.act(task, a, cx))))
      .when(claimer?.state === "live", (el) => el.child(div().pl(4).text_size(12).text_color(t.dim)
        .child(busy ? `${ui.agentName(claimer)} is working on it; actions open when it's done` : `Goes to ${ui.agentName(claimer)}`)))))
    .when(Boolean(menu), (el) => el.child(menu))
    .child(activity(t, task, ui))
    ));
}

// How a claiming agent is doing, as the Threads tree says it.
function look(t, ui, k) {
  if (!k) return ["gone", t.dim];
  if (k.status === "working") return ["working", t.working];
  if (k.status === "blocked" || k.labels?.["ranch.outcome"] === "input") return ["needs you", ui.color(t, "warn")];
  if (k.status === "done" || k.labels?.["ranch.outcome"] === "done") return ["done", t.done];
  return ["idle", t.muted];
}

function claimChip(t, ui, task, small) {
  const k = ui.findAgent(task.claimed_by), [word, c] = look(t, ui, k);
  return h_flex().flex_none().gap(5).items_center().max_w(small ? 110 : 320)
    .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
    .child(div().text_size(small ? 11.5 : 13).text_color(small ? t.dim : t.foreground).truncate().child(ui.agentName(k) ?? task.claimed_name ?? task.claimed_by))
    .when(!small, (el) => el.child(ui.pill(word, c)));
}

// Claimed by: a combobox. Empty is fine ("No agent"); click to pick a running agent; × unlinks.
function claimBlock(view, t, task, ui) {
  const k = ui.findAgent(task.claimed_by), linked = Boolean(task.claimed_by);
  const box = floating(view, `claim-${task.id}`, "top_left",
    (open) => h_flex().id(`claim-${task.id}`).w_full().h(26).px(8).gap(8).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
      .child(linked ? h_flex().flex_1().min_w(0).child(claimChip(t, ui, task, false)) : div().flex_1().text_size(13).text_color(t.dim).child("No agent"))
      .child(div().flex_none().text_size(10).text_color(t.dim).child("▾")),
    () => {
      const list = byActivity(ui.agents());
      const rows = v_flex().id(`claim-list-${task.id}`).p(4).max_h(300).overflow_y_scroll()
        .when(!list.length, (el) => el.child(div().p(8).text_size(12.5).text_color(t.muted).child("No agents running.")))
        .children(list.map((a) => {
          const [word, c] = look(t, ui, a);
          return item(t, `pick-${task.id}-${a.address}`, (_e, cx) => { view.popFor = null; ui.link(task, a, cx); })
            .child(h_flex().gap(8).items_center().pl((a.depth ?? 0) * 14)
              .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
              .child(div().flex_1().min_w(0).text_size(13).text_color(a.address === task.claimed_by ? t.accent : t.foreground).truncate().child(ui.agentName(a)))
              .child(div().flex_none().text_size(11.5).text_color(t.dim).child(word))
              .child(div().flex_none().w(26).text_size(11.5).text_color(t.dim).text_right().child(ago(active(a)))));
        }));
      return v_flex().w(300).mt(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg().overflow_hidden()
        .child(rows);
    });
  // The field: the combobox on top, and right under it (always visible) a footer that opens the claiming agent.
  const open = view.popFor === `claim-${task.id}`;
  const field = v_flex().w(300).rounded(7).border(1).border_color(open ? t.muted : t.border).overflow_hidden()
    .child(box)
    .when(Boolean(k), (el) => el.child(h_flex().id(`claim-open-${task.id}`).h(24).px(8).gap(6).items_center().cursor_pointer()
      .border_t(1).border_color(t.border).bg(t.chrome ?? t.hover).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { ui.openAgent(task.claimed_by); cx.notify(); })
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).truncate().child(`Open ${ui.agentName(k)}`))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child("↗"))));
  return h_flex().gap(8).items_start().text_size(12.5)
    .child(div().w(70).flex_none().pt(5).text_color(t.dim).child("Claimed by"))
    .child(field)
    .when(linked, (el) => el
      .child(div().id(`unlink-${task.id}`).mt(1).w(24).h(24).rounded(6).flex().items_center().justify_center().cursor_pointer().text_size(14).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => ui.link(task, null, cx)).child("×"))
    );
}

// A floating menu: Popover draws its content above everything, anchored to the trigger, so nothing shifts.
function floating(view, key, anchor, trigger, content, onOpen) {
  const open = view.popFor === key;
  return Popover.new(`pop-${key}`).anchor(anchor).open(open).track_focus(view.popKeys)
    .on_open_change((on, cx) => { if (on) { view.popFor = key; onOpen?.(); } else if (view.popFor === key) view.popFor = null; cx.notify(); })
    .trigger(trigger(open))
    .when(open, (el) => el.content(content()));
}

const panel = (t, w) => v_flex().w(w).mt(4).p(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg();
const item = (t, id, onClick) => v_flex().id(id).px(10).py(7).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick);

// Talk to the task: its thread (you, the Chief, the claiming agent) and a message box. The answer comes back into
// the thread; "waiting" shows until it does.
function talkBox(t, task, ui) {
  const to = ui.talkTarget(task), k = ui.findAgent(task.claimed_by), live = k?.state === "live";
  const thread = task.thread ?? [];
  const last = thread[thread.length - 1], waiting = last?.from === "You" && !last.failed && Date.now() - new Date(last.at) < 15 * 60 * 1000;
  const chip = (id, label, on, click) => div().id(id).px(8).py(2).rounded(99).cursor_pointer().text_size(11.5).font_weight(600)
    .border(1).border_color(on ? t.accent : t.border).text_color(on ? t.accent : t.muted).on_click(click).child(label);
  const bubble = (m) => {
    const me = m.from === "You";
    return h_flex().when(me, (el) => el.justify_end())
      .child(v_flex().max_w(560).gap(2).px(10).py(7).rounded(10).bg(me ? (t.selected ?? t.hover) : (t.chrome ?? t.hover))
        .child(div().text_size(11).text_color(m.failed ? t.blocked : t.dim).child(`${me ? `You → ${m.to ?? ""}` : m.from ?? ""} · ${ui.until(m.at)}${m.failed ? " · not delivered" : ""}`))
        .child(div().text_size(13).line_height("19px").text_color(t.foreground).child(m.text ?? "")));
  };
  return v_flex().gap(8).pt(10).border_t(1).border_color(t.border)
    .child(div().text_size(12).font_weight(600).text_color(t.dim).child("Talk about this task"))
    .when(thread.length > 0, (el) => el.child(v_flex().gap(6).children(thread.slice(-12).map(bubble))))
    .when(waiting, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`Waiting for ${last.to ?? "an answer"}…`)))
    .child(v_flex().rounded(10).border(1).border_color(t.border).overflow_hidden()
      .child(div().px(8).py(6).child(Textarea.new(ui.talkBox).w_full().text_size(13).text_color(t.foreground)))
      .child(h_flex().gap(6).px(8).py(6).items_center().bg(t.chrome ?? t.hover).border_t(1).border_color(t.border)
        .child(div().text_size(11.5).text_color(t.dim).child("To"))
        .child(chip(`talk-chief-${task.id}`, "Chief", to.kind === "chief", (_e, cx) => ui.setTalkTo(task, "chief", cx)))
        .when(live, (el) => el.child(chip(`talk-agent-${task.id}`, ui.agentName(k), to.kind === "agent", (_e, cx) => ui.setTalkTo(task, "agent", cx))))
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child("Enter sends · Shift+Enter new line"))
        .child(ui.button(t, `talk-send-${task.id}`, "Send", true, (_e, cx) => ui.talk(task, cx)))));
}

// A button that waits: same look, greyed, no click.
function offButton(t, label, primary) {
  return h_flex().h(28).px(10).rounded(7).items_center().text_size(12.5).font_weight(600).opacity(0.4)
    .when(primary, (el) => el.bg(t.solid ?? t.foreground).text_color(t.solid_foreground ?? t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground))
    .child(label);
}

// Refresh: ask the Chief (and through it the claiming agent) whether this task is still up to date.
const checking = (task) => task.refresh_asked_at && (!task.refreshed_at || task.refreshed_at < task.refresh_asked_at)
  && Date.now() - new Date(task.refresh_asked_at) < 10 * 60 * 1000;
function checkedLine(task, ui) {
  if (checking(task)) return "Checking with the Chief…";
  return task.refreshed_at ? `Checked ${ui.until(task.refreshed_at)}${task.refresh_note ? ` · ${task.refresh_note}` : ""}` : "";
}
function refreshBtn(t, task, ui) {
  const busy = checking(task);
  return h_flex().id(`refresh-${task.id}`).flex_none().h(28).px(9).gap(5).rounded(7).items_center().cursor_pointer()
    .text_size(12.5).font_weight(600).border(1).border_color(t.border).text_color(busy ? t.dim : t.muted).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { if (!busy) ui.refreshTask(task, cx); })
    .child(div().text_size(14).child("↻")).child(busy ? "Checking" : "Refresh");
}

// The ··· button and its menu. One entry for now: Meta feedback.
function moreMenu(view, t, task) {
  return floating(view, `more-${task.id}`, "top_right",
    (open) => div().id(`more-${task.id}`).flex_none().w(30).h(28).rounded(7).flex().items_center().justify_center().cursor_pointer()
      .text_size(15).font_weight(700).text_color(t.muted).border(1).border_color(open ? t.accent : t.border).hover((s) => s.bg(t.hover)).child("···"),
    () => panel(t, 260).max_h(420).id(`more-list-${task.id}`).overflow_y_scroll()
      .child(item(t, `meta-${task.id}`, (_e, cx) => { view.popFor = null; view.metaFor = task.id; cx.timer.after(16, () => view.metaInput.focus()); cx.notify(); })
        .child(div().text_size(13).font_weight(600).text_color(t.foreground).child("Meta feedback"))
        .child(div().text_size(11.5).text_color(t.dim).child("Tweak how the Chief works")))
      .child(div().mx(6).my(4).h(1).bg(t.border))
      .child(div().px(10).pt(2).pb(4).text_size(11.5).font_weight(600).text_color(t.dim).child(task.claimed_by ? "Claimed by" : "Claim for an agent"))
      .when(Boolean(task.claimed_by), (el) => el.child(item(t, `unclaim-${task.id}`, (_e, cx) => { view.popFor = null; view.ui.link(task, null, cx); })
        .child(div().text_size(13).text_color(t.foreground).child(`Unclaim ${view.ui.agentName(view.ui.findAgent(task.claimed_by)) ?? task.claimed_name ?? ""}`))))
      .children(byActivity(view.ui.agents().filter((a) => a.address !== task.claimed_by)).map((a) => {
        const [word, c] = look(t, view.ui, a);
        return item(t, `mclaim-${task.id}-${a.address}`, (_e, cx) => { view.popFor = null; view.ui.link(task, a, cx); })
          .child(h_flex().gap(8).items_center().pl((a.depth ?? 0) * 14)
            .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
            .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).truncate().child(view.ui.agentName(a)))
            .child(div().flex_none().text_size(11.5).text_color(t.dim).child(word))
            .child(div().flex_none().w(26).text_size(11.5).text_color(t.dim).text_right().child(ago(active(a)))));
      })));
}

// Meta feedback: a box that sends a note about this task to the setup chat or to the Chief.
function metaBox(view, t, task, ui) {
  const choice = (id, label) => div().id(`meta-to-${id}`).px(10).py(4).rounded(99).cursor_pointer().text_size(12.5).font_weight(600)
    .border(1).border_color(view.metaTo === id ? t.accent : t.border).text_color(view.metaTo === id ? t.accent : t.muted)
    .on_click((_e, cx) => { ui.setMetaTo(id); cx.notify(); }).child(label);
  return v_flex().gap(8).p(12).rounded(10).border(1).border_color(t.accent).bg(t.background)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(13).font_weight(650).text_color(t.foreground).child("Meta feedback"))
      .child(div().text_size(12).text_color(t.dim).child("Send to"))
      .child(choice("setup", "Herdr Customization chat"))
      .child(choice("chief", "Chief agent")))
    .child(Input.new(view.metaInput).h(34).rounded(8).border(1).border_color(t.border).bg(t.input ?? t.background).text_size(13).text_color(t.foreground))
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(11.5).text_color(t.dim).child(view.metaTo === "chief"
        ? "The Chief adjusts this task and keeps general lessons in its CLAUDE.md."
        : "Goes to the chat that builds this dashboard, with the task attached."))
      .child(div().id(`meta-cancel-${task.id}`).px(8).cursor_pointer().text_size(12.5).text_color(t.muted)
        .on_click((_e, cx) => { view.metaFor = null; cx.notify(); }).child("Cancel"))
      .child(ui.button(t, `meta-send-${task.id}`, "Send", true, (_e, cx) => ui.sendMeta(cx))));
}

// Approve: a floating menu. Start a new agent on it, give it to an agent that runs already, or to the Chief.
function approveMenu(view, t, task, a, ui) {
  const close = (cx) => { view.popFor = null; cx.notify(); };
  const head = (x) => div().px(10).pt(6).pb(4).text_size(11.5).font_weight(600).text_color(t.dim).child(x);
  const entry = (id, title, sub, onClick) => item(t, id, onClick)
    .child(div().text_size(13).font_weight(600).text_color(t.foreground).child(title))
    .child(div().text_size(11.5).text_color(t.dim).child(sub));
  return floating(view, `approve-${task.id}`, "top_left",
    (open) => h_flex().id(`approve-${task.id}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer().text_size(12.5).font_weight(600)
      .bg(t.solid ?? t.foreground).text_color(t.solid_foreground ?? t.background)
      .child(a.label ?? "Approve").child(div().text_size(10).opacity(0.7).child(open ? "▴" : "▾")),
    () => {
      const list = byActivity(ui.agents());
      return v_flex().w(300).mt(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg().overflow_hidden()
        .child(v_flex().p(4)
          .child(entry(`ap-new-${task.id}`, "Start new agent", task.project ? `A Claude chat in ${task.project}, which claims the task` : "A Claude chat, which claims the task",
            (_e, cx) => { close(cx); ui.approveNew(task, cx); }))
          .child(entry(`ap-chief-${task.id}`, "Send to Chief", ui.chiefRunning() ? (task.kind === "mail" ? "It drafts the mail in Gmail" : "It carries it out") : "Not running",
            (_e, cx) => { close(cx); ui.approveChief(task, cx); })))
        .child(div().h(1).bg(t.border))
        .child(v_flex().id(`ap-list-${task.id}`).p(4).max_h(260).overflow_y_scroll()
          .child(head("Send to existing agent"))
          .when(!list.length, (el) => el.child(div().px(10).py(6).text_size(12.5).text_color(t.muted).child("No agents running.")))
          .children(list.map((k) => {
            const [word, c] = look(t, ui, k);
            return item(t, `ap-to-${task.id}-${k.address}`, (_e, cx) => { close(cx); ui.approveTo(task, k, cx); })
              .child(h_flex().gap(8).items_center().pl((k.depth ?? 0) * 14)
                .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
                .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).truncate().child(ui.agentName(k)))
                .child(div().flex_none().text_size(11.5).text_color(t.dim).child(k.address === task.claimed_by ? "claimed" : word))
                .child(div().flex_none().w(26).text_size(11.5).text_color(t.dim).text_right().child(ago(active(k)))));
          })));
    });
}

// A change the Chief proposes on this task (news since it was written). Accept: the Chief applies it. Dismiss: dropped.
function proposedBox(t, task, ui) {
  const c = task.proposed_change;
  const side = (label, v) => v ? h_flex().gap(8).text_size(12.5).child(div().w(50).flex_none().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).text_color(t.foreground).child(String(v))) : null;
  return v_flex().gap(8).p(12).rounded(10).border(1).border_color(t.accent)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(12).font_weight(650).text_color(t.accent).child("Proposed change"))
      .child(div().text_size(11.5).text_color(t.dim).child(c.at ? ui.until(c.at) : "")))
    .when(Boolean(c.note), (el) => el.child(div().text_size(13).text_color(t.foreground).child(c.note)))
    // A list of document changes (where, before → after) replaces the task's changes: show the new list only, and mark
    // the rows that are new or differ from what the task has now.
    .when(Array.isArray(c.after), (el) => el.child(changesBox(t, task, c.after, "New changes")))
    .when(!Array.isArray(c.after) && c.before != null && typeof c.before !== "object", (el) => el.child(side("Before", c.before)))
    .when(!Array.isArray(c.after) && c.after != null && typeof c.after !== "object", (el) => el.child(side("After", c.after)))
    .child(h_flex().gap(6)
      .child(ui.button(t, `pc-ok-${task.id}`, "Accept change", true, (_e, cx) => ui.acceptChange(task, cx)))
      .child(ui.button(t, `pc-no-${task.id}`, "Dismiss", false, (_e, cx) => ui.dismissChange(task, cx))));
}

// The exact document changes a task makes: where, before → after.
// The document changes as a table: Row | Column | Before | After, text wrapped so long paths and links read in full.
// "Deliverables tab, row 3 (Value Tracking Scorecard), column E (Explanation)" splits into row and column; the row
// shows once for consecutive changes to it. Rows new compared to the task's current list get a "new" mark.
function splitWhere(w) {
  const m = /^(.*?),?\s*(row \d+(?:\s*\([^)]*\))?)\s*,\s*(column .+)$/i.exec(String(w ?? ""));
  return m ? { sheet: m[1].trim(), row: m[2].replace(/^row /i, "Row "), col: m[3].replace(/^column /i, "") } : { sheet: "", row: String(w ?? ""), col: "" };
}
function changesBox(t, task, list, label) {
  const now = new Set((task.changes ?? []).map((c) => JSON.stringify([c.where, c.before, c.after])));
  const fresh = (c) => list !== task.changes && !now.has(JSON.stringify([c.where, c.before, c.after]));
  const parts = list.map((c) => splitWhere(c.where));
  const sheets = [...new Set(parts.map((p) => p.sheet).filter(Boolean))];
  const cell = (w, el) => div().w(w).flex_none().px(10).py(7).child(el);
  const grow = (el) => div().flex_1().min_w(0).px(10).py(7).child(el);
  const head = h_flex().bg(t.chrome ?? t.hover).border_b(1).border_color(t.border).text_size(11.5).font_weight(600).text_color(t.dim)
    .child(cell(170, "Row")).child(cell(130, "Column")).child(grow("Before")).child(div().w(1).bg(t.border)).child(grow("After"));
  return v_flex().rounded(10).border(1).border_color(t.border).overflow_hidden()
    .child(h_flex().gap(6).px(12).py(7).border_b(1).border_color(t.border).text_size(12).font_weight(600).text_color(t.dim)
      .child(div().flex_1().child(`${label ? label + " · " : ""}${list.length} change${list.length > 1 ? "s" : ""}`))
      .when(sheets.length === 1, (el) => el.child(div().font_weight(400).child(sheets[0]))))
    .child(head)
    .children(list.map((c, i) => {
      const p = parts[i], same = i > 0 && parts[i - 1].row === p.row;
      return h_flex().items_start().text_size(12.5).line_height("18px")
        .when(i > 0, (el) => el.border_t(1).border_color(same ? t.chrome ?? t.border : t.border))
        .when(fresh(c), (el) => el.bg(t.accent_bg ?? t.hover))
        .child(cell(170, same ? "" : v_flex().child(div().font_weight(600).text_color(t.foreground).child(p.row.replace(/\s*\(.*$/, "")))
          .child(div().text_size(11.5).text_color(t.dim).child((/\((.*)\)/.exec(p.row) ?? [])[1] ?? ""))))
        .child(cell(130, h_flex().gap(4).items_center().flex_wrap()
          .child(div().text_color(t.muted).child(p.col))
          .when(fresh(c), (el) => el.child(div().text_size(10.5).font_weight(600).text_color(t.accent).child("new")))))
        .child(grow(div().text_color(t.muted).child(c.before ? String(c.before) : "(empty)")))
        .child(div().w(1).self_stretch().bg(t.border))
        .child(grow(div().text_color(t.foreground).font_weight(500).child(String(c.after ?? ""))));
    }));
}

// Short notes the Chief adds when news touches this task. No action needed.
function notesBox(t, task, ui) {
  return v_flex().gap(4)
    .children(task.notes.slice(-3).map((n) => h_flex().gap(8).text_size(12.5)
      .child(div().w(70).flex_none().text_color(t.dim).child(n.at ? ui.until(n.at) : "Note"))
      .child(div().flex_1().min_w(0).text_color(t.foreground).child(n.text ?? ""))));
}

// Edit: a text area in a floating panel. The edit goes to the Chief, or to the claiming agent when it runs.
function editDrop(view, t, task, ui) {
  const claimer = ui.findAgent(task.claimed_by), to = claimer?.state === "live" ? ui.agentName(claimer) : "the Chief";
  return floating(view, `edit-${task.id}`, "top_left",
    (open) => h_flex().id(`edit-${task.id}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer().text_size(12.5).font_weight(600)
      .border(1).border_color(open ? t.muted : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .child("Edit").child(div().text_size(10).text_color(t.dim).child(open ? "▴" : "▾")),
    () => v_flex().w(380).mt(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg().overflow_hidden()
      .child(v_flex().gap(8).p(10)
        .child(div().text_size(12).font_weight(600).text_color(t.dim).child("Edit this task"))
        .child(Textarea.new(ui.editBox).w_full().px(8).py(6).rounded(8).border(1).border_color(t.border).bg(t.input ?? t.background)
          .text_size(13).text_color(t.foreground)))
      .child(h_flex().gap(6).px(10).py(8).items_center().bg(t.chrome ?? t.hover).border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child(`Goes to ${to} · Enter sends, Shift+Enter new line`))
        .child(ui.button(t, `edit-send-${task.id}`, "Send", true, (_e, cx) => ui.sendEdit(task, cx)))),
    () => ui.editBox.focus());
}

// Snooze: a floating menu with the same times as the agents' Snooze menu in the Inbox. Written to state.json at once.
function snoozeDrop(view, t, task, ui) {
  return floating(view, `snooze-${task.id}`, "top_left",
    (open) => h_flex().id(`snooze-${task.id}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer().text_size(12.5).font_weight(600)
      .border(1).border_color(open ? t.muted : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .child(svg("mods/focus-inbox/icons/ph/alarm.svg").size(14).text_color(t.muted))
      .child("Snooze").child(div().text_size(10).text_color(t.dim).child(open ? "▴" : "▾")),
    () => v_flex().min_w(200).mt(4).p(4).rounded(8).bg(t.popover ?? t.background).border(1).border_color(t.border).shadow_lg().text_size(13)
      .children(presets(Date.now()).map((p, i) => h_flex().id(`sz-${task.id}-${i}`).gap(16).px(8).py(6).rounded(6).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { view.popFor = null; ui.snooze(task, p.at, cx); })
        .child(div().flex_1().text_color(t.foreground).child(p.label))
        .child(div().flex_none().text_size(12).text_color(t.dim).child(p.when ?? "")))));
}

// The Things suggestion inside a task: what the Chief would put in Things 3. Opt-in: tick the box and the Chief adds
// it; or send a comment and the Chief rewrites the suggestion. Leaving it alone is fine.
const OP = { "add-todo": "New to-do", "add-project": "New project", "link-project": "Link project" };
function thingsBox(view, t, task, ui) {
  const x = task.things ?? {}, st = x.status ?? "suggested", on = Boolean(x.opt_in) || st === "added";
  const where = [x.area, x.project].filter(Boolean).join(" › ");
  const meta = [x.when && `When: ${x.when}`, x.deadline && `Deadline: ${x.deadline}`, (x.tags ?? []).length && `Tags: ${x.tags.join(", ")}`].filter(Boolean).join(" · ");
  const status = st === "added" ? (x.added_as ? `Added: ${x.added_as}` : "Added to Things") : st === "sending" ? "Adding to Things…" : x.opt_in ? "Added to Things when you submit the task"
    : st === "editing" ? "The Chief is updating the suggestion…" : st === "failed" ? (x.error || "Couldn't add it") : null;
  const editing = view.thingsEdit === task.id;
  return v_flex().rounded(10).border(1).border_color(on ? t.accent : t.border)
    .child(h_flex().id(`things-${task.id}`).gap(10).px(12).py(9).items_start()
      .when(st !== "added", (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => ui.thingsOptIn(task, cx)))
      .child(div().mt(1).w(16).h(16).rounded(4).flex_none().flex().items_center().justify_center().border(1)
        .border_color(on ? t.accent : t.muted).bg(on ? t.accent : "#00000000").text_size(11).font_weight(800).text_color(t.background).child(on ? "✓" : ""))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(11.5).font_weight(650).text_color(t.dim).child(`Things · ${OP[x.op] ?? "New to-do"}`))
          .when(Boolean(where), (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(`in ${where}`))))
        .child(div().text_size(13.5).font_weight(600).text_color(t.foreground).child(x.title ?? task.title ?? ""))
        .when(Boolean(meta), (el) => el.child(div().text_size(12).text_color(t.muted).child(meta)))
        .when(Boolean(x.notes), (el) => el.child(div().text_size(12).line_height("18px").text_color(t.muted).child(x.notes)))
        .when((x.checklist ?? []).length > 0, (el) => el.child(v_flex().gap(1).children(x.checklist.map((c) => div().text_size(12).text_color(t.muted).child(`☐ ${c}`)))))
        .when((x.todos ?? []).length > 0, (el) => el.child(v_flex().gap(1).children(x.todos.map((c) => div().text_size(12).text_color(t.muted).child(`○ ${c}`)))))
        .when(Boolean(status), (el) => el.child(div().pt(2).text_size(12).font_weight(600).text_color(st === "failed" ? t.blocked : st === "added" ? t.done : t.accent).child(status))))
      .when(st !== "added", (el) => el.child(div().id(`things-edit-${task.id}`).flex_none().px(6).cursor_pointer().text_size(12).text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { view.thingsEdit = editing ? null : task.id; if (!editing) cx.timer.after(16, () => view.thingsInput.focus()); cx.notify(); })
        .child(editing ? "Cancel" : "Edit"))))
    // Footer: send the Things part now, without waiting for the task's submission.
    .when(st !== "added" && st !== "sending" && !editing, (el) => el.child(h_flex().id(`things-now-${task.id}`).px(12).py(7).gap(6).items_center().cursor_pointer()
      .rounded_b(10).border_t(1).border_color(t.border).bg(t.chrome ?? t.hover).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => ui.thingsNow(task, cx))
      .child(div().flex_1().text_size(12).text_color(t.muted).child("Send now to the Chief"))
      .child(div().flex_none().text_size(12).text_color(t.dim).child("↗"))))
    .when(editing, (el) => el.child(h_flex().gap(6).px(12).py(8).items_center().border_t(1).border_color(t.border).bg(t.chrome ?? t.hover)
      .child(div().flex_1().child(Input.new(view.thingsInput).h(30).rounded(7).border(1).border_color(t.border).bg(t.input ?? t.background).text_size(12.5).text_color(t.foreground)))
      .child(ui.button(t, `things-send-${task.id}`, "Send", true, (_e, cx) => ui.thingsEdit(task, cx)))));
}


// ── Properties column (Linear-style) ──────────────────────────────────────────────────────────────────────────────
const STATUS = [["proposed", "Todo", "#9ca3af"], ["approved", "In Progress", "#d97706"], ["done", "To Review", "#2563eb"],
  ["checked", "Closed", "#16a34a"], ["rejected", "Rejected", "#dc2626"]];
const PRIORITY = [[null, "No priority", "—"], ["urgent", "Urgent", "!"], ["high", "High", "▮▮▮"], ["medium", "Medium", "▮▮"], ["low", "Low", "▮"]];
const KINDS = { mail: "Mail to send", todo: "To-do", check: "Check", things: "Things to-do" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");
function when(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return String(iso ?? "");
  return `${DAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getHours()}:${pad(d.getMinutes())}`;
}
// Local time with its offset, as the Chief writes due dates (2026-12-29T09:30:00+01:00).
function stamp(d) {
  const o = -d.getTimezoneOffset(), sign = o >= 0 ? "+" : "-", a = Math.abs(o);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
function dueChoices() {
  const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const today = new Date().getDay(), toFri = (5 - today + 7) % 7 || 7, toMon = (1 - today + 7) % 7 || 7;
  return [["Today", at(0, 17)], ["Tomorrow", at(1, 17)], ["Friday", at(toFri, 17)], ["Next Monday", at(toMon, 9)], ["In two weeks", at(14, 17)]];
}

function propsPanel(view, t, task, ui) {
  const all = ui.allTasks();
  const st = STATUS.find(([p]) => p === task.phase) ?? STATUS[0];
  const pr = PRIORITY.find(([p]) => p === (task.priority ?? null)) ?? PRIORITY[0];
  const projects = [...new Set([...(shared("ranch.rail.names") ?? []), ...all.map((x) => String(x.project ?? "").trim())].filter(Boolean))];
  const owners = [...new Set([...all.map((x) => String(x.owner ?? "").trim())].filter(Boolean))];
  const k = ui.findAgent(task.claimed_by);
  const set = (field, value) => (_e, cx) => { view.popFor = null; ui.setProp(task, field, value, cx); };
  const dot = (c) => div().size(9).flex_none().rounded(5).bg(c);
  const mark = (txt, c) => div().w(16).flex_none().text_size(11).font_weight(700).text_color(c ?? t.muted).child(txt);
  // One property: a label, and its value as a quiet button that opens a menu of choices.
  const row = (label, key, value, choices) => h_flex().min_h(32).items_center().gap(8)
    .child(div().w(76).flex_none().text_size(12.5).text_color(t.dim).child(label))
    .child(choices ? floating(view, `prop-${key}-${task.id}`, "top_left",
      (open) => h_flex().id(`prop-${key}-${task.id}`).flex_1().min_w(0).h(28).px(8).gap(7).rounded(6).items_center().cursor_pointer()
        .text_size(13).text_color(t.foreground).when(open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover)).child(value),
      () => panel(t, 220).max_h(320).overflow_y_scroll().children(choices))
      : h_flex().flex_1().min_w(0).px(8).gap(7).items_center().text_size(13).text_color(t.foreground).child(value));
  const choice = (id, left, label, on, click) => item(t, id, click).child(h_flex().gap(8).items_center()
    .child(left).child(div().flex_1().text_size(13).text_color(t.foreground).child(label))
    .when(on, (el) => el.child(div().text_size(12).text_color(t.muted).child("✓"))));
  const text = (v, dim) => div().min_w(0).truncate().text_color(dim ? t.dim : t.foreground).child(v);

  return v_flex().id(`props-${task.id}`).w(280).flex_none().h_full().overflow_y_scroll().border_l(1).border_color(t.border).px(16).py(18).gap(2)
    .child(div().pb(8).text_size(12).font_weight(650).text_color(t.dim).child("Properties"))
    .child(row("Status", "status", h_flex().gap(7).items_center().child(dot(st[2])).child(text(st[1])),
      STATUS.map(([p, label, c]) => choice(`st-${task.id}-${p}`, dot(c), label, p === task.phase, set("phase", p)))))
    .child(row("Priority", "priority", h_flex().gap(7).items_center().child(mark(pr[2], pr[0] === "urgent" ? "#dc2626" : null)).child(text(pr[1], !pr[0])),
      PRIORITY.map(([p, label, m]) => choice(`pr-${task.id}-${p}`, mark(m, p === "urgent" ? "#dc2626" : null), label, p === (task.priority ?? null), set("priority", p)))))
    .child(row("Project", "project", text(task.project || "No project", !task.project),
      [...projects.map((p, i) => choice(`pj-${task.id}-${i}`, mark("▣"), p, p === task.project, set("project", p))),
        choice(`pj-${task.id}-none`, mark("—"), "No project", !task.project, set("project", null))]))
    .child(row("Owner", "owner", text(task.owner || "No owner", !task.owner),
      owners.map((o, i) => choice(`ow-${task.id}-${i}`, mark("●"), o, o === task.owner, set("owner", o)))))
    .child(row("Due", "due", text(task.due ? when(task.due) : "No due date", !task.due),
      [...dueChoices().map(([label, d], i) => item(t, `du-${task.id}-${i}`, set("due", stamp(d))).child(h_flex().gap(12)
        .child(div().flex_1().text_size(13).text_color(t.foreground).child(label)).child(div().text_size(12).text_color(t.dim).child(when(d))))),
        choice(`du-${task.id}-none`, mark("—"), "No due date", !task.due, set("due", null))]))
    .child(row("Snoozed", "snooze", text(snoozedNow(task) ? `Until ${when(task.snoozed_until)}` : "Not snoozed", !snoozedNow(task)),
      [...presets(Date.now()).map((p, i) => item(t, `sp-${task.id}-${i}`, (_e, cx) => { view.popFor = null; ui.snooze(task, p.at, cx); })
        .child(h_flex().gap(12).child(div().flex_1().text_size(13).text_color(t.foreground).child(p.label)).child(div().text_size(12).text_color(t.dim).child(p.when ?? "")))),
        ...(snoozedNow(task) ? [item(t, `sp-${task.id}-wake`, (_e, cx) => { view.popFor = null; ui.wake(task, cx); }).child(div().text_size(13).text_color(t.foreground).child("Wake now"))] : [])]))
    .child(row("Claimed by", "claimed", k || task.claimed_by
      ? h_flex().id(`pc-${task.id}`).gap(6).items_center().cursor_pointer().on_click(() => ui.openAgent(task.claimed_by))
        .child(text(k ? ui.agentName(k) : (task.claimed_name ?? "Gone"))).child(div().text_size(11).text_color(t.dim).child("↗"))
      : text("Nobody", true), null))
    .child(row("Kind", "kind", text(KINDS[task.kind] ?? task.kind ?? "—"), null))
    .when(Boolean(task.source), (el) => el.child(v_flex().pt(10).gap(4)
      .child(div().text_size(12.5).text_color(t.dim).child("Source"))
      .child(div().text_size(12).line_height("18px").text_color(t.muted).child(task.source))))
    .when(Boolean(task.related?.length), (el) => el.child(v_flex().pt(10).gap(4)
      .child(div().text_size(12.5).text_color(t.dim).child("Related"))
      .children(task.related.map((id) => {
        const r = all.find((x) => x.id === id);
        return div().text_size(12).text_color(t.muted).truncate().child(r?.title ?? id);
      }))));
}


// ── Activity (Linear-style) ───────────────────────────────────────────────────────────────────────────────────────
// What happened to the task as quiet lines (notes, checks, proposed changes, status), the conversation as cards
// (consecutive messages in one card), and at the end one box to write in, with who it goes to and Send inside it.
const since = (at) => { const ms = new Date(at).getTime(); if (isNaN(ms)) return ""; const a = ago(ms); return a === "now" ? "just now" : `${a} ago`; };
function activity(t, task, ui) {
  const ev = [];
  for (const n of task.notes ?? []) ev.push({ at: n.at, line: ["Chief", "added a note"], icon: "✎", body: n.text });
  if (task.proposed_change?.at) ev.push({ at: task.proposed_change.at, line: ["Chief", "proposed a change"], icon: "↻", body: task.proposed_change.note });
  if (task.refresh_asked_at) ev.push({ at: task.refresh_asked_at, line: ["You", "asked the Chief to check if this is up to date"], icon: "↻" });
  if (task.refreshed_at) ev.push({ at: task.refreshed_at, line: ["Chief", "checked the task"], icon: "✓", body: task.refresh_note });
  if (task.closed_at) ev.push({ at: task.closed_at, line: ["", "Moved to Closed"], icon: "●", color: "#16a34a" });
  if (task.rejected_at) ev.push({ at: task.rejected_at, line: ["", "Moved to Rejected"], icon: "●", color: "#dc2626" });
  for (const m of task.thread ?? []) ev.push({ at: m.at, msg: m });
  ev.sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  // Consecutive messages share one card.
  const blocks = [];
  for (const e of ev) {
    const last = blocks[blocks.length - 1];
    if (e.msg && last?.msgs) last.msgs.push(e.msg); else blocks.push(e.msg ? { msgs: [e.msg] } : e);
  }
  const line = (e) => v_flex().gap(4)
    .child(h_flex().gap(10).items_center().text_size(13)
      .child(div().w(16).flex_none().text_size(12).text_color(e.color ?? t.dim).child(e.icon ?? "·"))
      .when(Boolean(e.line[0]), (el) => el.child(div().flex_none().font_weight(600).text_color(t.muted).child(e.line[0])))
      .child(div().min_w(0).truncate().text_color(t.dim).child(e.line[1]))
      .when(Boolean(e.at), (el) => el.child(div().flex_none().text_color(t.dim).child(`· ${since(e.at)}`))))
    .when(Boolean(e.body), (el) => el.child(div().pl(26).text_size(12.5).line_height("19px").text_color(t.muted).child(e.body)));
  const card = (msgs) => v_flex().rounded(10).border(1).border_color(t.border).bg(t.background)
    .children(msgs.map((m, i) => v_flex().gap(6).px(16).py(12).when(i > 0, (el) => el.border_t(1).border_color(t.border))
      .child(h_flex().gap(6).items_center().text_size(13)
        .child(div().font_weight(650).text_color(t.foreground).child(m.from === "You" ? "You" : m.from ?? "Chief"))
        .when(m.from === "You" && Boolean(m.to), (el) => el.child(div().text_color(t.dim).child(`to ${m.to}`)))
        .when(Boolean(m.at), (el) => el.child(div().text_color(t.dim).child(`· ${since(m.at)}`)))
        .when(Boolean(m.failed), (el) => el.child(div().text_color(t.blocked).child("· not delivered"))))
      .child(div().text_size(13.5).line_height("21px").text_color(t.foreground).child(m.text ?? ""))));
  const thread = task.thread ?? [], last = thread[thread.length - 1];
  const waiting = last?.from === "You" && !last.failed && Date.now() - new Date(last.at) < 15 * 60 * 1000;
  return v_flex().gap(12).pt(16)
    .child(composer(t, task, ui))
    .child(div().pt(8).text_size(16).font_weight(700).text_color(t.foreground).child("Activity"))
    .when(blocks.length === 0, (el) => el.child(div().text_size(13).text_color(t.dim).child("Nothing yet.")))
    .children(blocks.map((b) => (b.msgs ? card(b.msgs) : line(b))))
    .when(waiting, (el) => el.child(div().pl(26).text_size(12.5).text_color(t.dim).child(`Waiting for ${last.to ?? "an answer"}…`)));
}

// One box: type in it; who it goes to, the hint and Send sit inside, under the text.
function composer(t, task, ui) {
  const to = ui.talkTarget(task), k = ui.findAgent(task.claimed_by), live = k?.state === "live";
  const chip = (id, label, on, click) => div().id(id).px(8).py(2).rounded(99).cursor_pointer().text_size(11.5).font_weight(600)
    .border(1).border_color(on ? t.accent : t.border).text_color(on ? t.accent : t.muted).hover((s) => s.bg(t.hover)).on_click(click).child(label);
  return v_flex().rounded(12).border(1).border_color(t.border).bg(t.background).px(14).pt(12).pb(10).gap(8)
    .child(Textarea.new(ui.talkBox).w_full().min_h(96).text_size(14).text_color(t.foreground))
    .child(h_flex().gap(6).items_center()
      .child(div().text_size(11.5).text_color(t.dim).child("To"))
      .child(chip(`talk-chief-${task.id}`, "Chief", to.kind === "chief", (_e, cx) => ui.setTalkTo(task, "chief", cx)))
      .when(live, (el) => el.child(chip(`talk-agent-${task.id}`, ui.agentName(k), to.kind === "agent", (_e, cx) => ui.setTalkTo(task, "agent", cx))))
      .child(div().flex_1())
      .child(div().text_size(11.5).text_color(t.dim).child("Enter sends"))
      .child(ui.button(t, `talk-send-${task.id}`, "Send", true, (_e, cx) => ui.talk(task, cx))));
}


// ── Status rings (Linear-style) ───────────────────────────────────────────────────────────────────────────────────
// Todo: an empty ring; In Progress: a ring with a dot; To Review: a ring in blue with a dot; Snoozed: a dashed-looking
// dim ring; Closed: filled green; Rejected: dim filled; "didn't happen": red ring.
const RING = {
  proposed: (t) => [t.muted, "ring"], approved: () => ["#d97706", "dot"], check: (t) => [t.accent ?? "#3b82f6", "dot"],
  snoozed: (t) => [t.dim, "ring"], closed: () => ["#16a34a", "fill"],
};
function ring(color, kind, size = 13) {
  const r = div().size(size).flex_none().rounded(size).border(1.5).border_color(color).flex().items_center().justify_center();
  if (kind === "dot") return r.child(div().size(size - 8).rounded(size).bg(color));
  if (kind === "fill") return r.bg(color).child(div().text_size(size - 5).font_weight(800).text_color("#ffffff").child("✓"));
  return r;
}
function groupRing(t, g) { const [c, k] = RING[g](t); return ring(c, k); }
function statusRing(t, task) {
  if (task.phase === "attention") return ring(t.blocked ?? "#dc2626", "dot");
  if (task.phase === "rejected") return ring(t.dim, "fill");
  if (task.phase === "done") return ring(t.accent ?? "#3b82f6", "dot");
  return groupRing(t, groupOf(task));
}
// Who works on it: a small dot in the agent's state color, its name on hover.
function claimDot(t, ui, task) {
  const k = ui.findAgent(task.claimed_by), [, c] = look(t, ui, k);
  return div().id(`cd-${task.id}`).size(7).flex_none().rounded(99).bg(c).tooltip(k ? ui.agentName(k) : (task.claimed_name ?? "Gone"));
}

// Recent first: newest added on top (the Chief appends to state.json, so a later task is a newer one); Closed by when
// it closed, most recent first.
function recent(task, list) {
  const closed = new Date(task.closed_at ?? task.rejected_at ?? "").getTime();
  return groupOf(task) === "closed" && !isNaN(closed) ? closed : list.indexOf(task);
}
