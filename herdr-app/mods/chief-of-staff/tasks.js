// The Tasks tab, laid out as an inbox: a narrow list on the left, the open task on the right. A task is what the Chief
// of Staff proposes to do (from meetings, mail and agreements) before anyone approves it, what it is carrying out, and
// what it checked afterwards. Later (snooze) and Reject are metadata the dashboard writes to state.json itself; the
// other buttons send the agent a message (approve-task, edit-task, done-task, repropose-task, close-task).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Popover } from "gpui-base";
import { presets } from "./snooze-presets.js";

const GROUPS = [["proposed", "Proposed"], ["approved", "Approved"], ["check", "Check"], ["snoozed", "Snoozed"], ["closed", "Closed"]];
// The Inbox's icons: waiting on you (hand), in progress (running), to check (check), snoozed (alarm clock), done (circle check).
const ICON = {
  proposed: ["hand", (t, ui) => ui.color(t, "warn")], approved: ["running", (t) => t.working], check: ["check", (t) => t.accent],
  snoozed: ["alarm-clock", (t) => t.muted], closed: ["circle-check", (t) => t.done],
};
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
function defaultActions(t) {
  const id = t.id;
  if (t.phase === "proposed") return [
    { label: t.kind === "mail" ? "Approve: draft in Gmail" : "Approve", do: "send", text: `approve-task ${id}` },
    { label: "Edit", do: "edit", text: `edit-task ${id}` },
    { label: "Snooze", do: "later" },
    { label: "Reject", do: "reject" },
  ];
  if (t.phase === "approved") return [{ label: "Mark as done", do: "send", text: `done-task ${id}` }, { label: "Snooze", do: "later" }];
  if (t.phase === "attention") return [{ label: "Propose again", do: "send", text: `repropose-task ${id}` }, { label: "Snooze", do: "later" }, { label: "Not needed", do: "send", text: `close-task ${id}` }];
  if (t.phase === "done") return [{ label: "Close", do: "send", text: `close-task ${id}` }];
  return [];
}

export function tasksView(view, t, tasks, ui) {
  view.ui = ui;
  const list = tasks ?? [];
  const live = list.filter((x) => !["snoozed", "closed"].includes(groupOf(x)));
  const sel = list.find((x) => x.id === view.taskSel) ?? live.find((x) => x.phase === "proposed") ?? live[0] ?? list[0];

  const icon = (task) => {
    const c = task.phase === "attention" ? t.blocked : task.phase === "checked" || task.phase === "done" ? t.done : task.phase === "rejected" ? t.dim : task.kind === "mail" ? t.accent : t.muted;
    return div().w(22).h(22).rounded(6).flex_none().flex().items_center().justify_center().text_size(12).font_weight(700)
      .bg(ui.tint(c)).text_color(c).child(task.phase === "attention" ? "!" : task.phase === "rejected" ? "×" : KIND[task.kind] ?? "✓");
  };

  const row = (task) => {
    const g = groupOf(task);
    return h_flex().id(`t-${task.id}`).gap(10).items_center().px(10).py(8).rounded(10).cursor_pointer()
      .when(sel?.id === task.id, (el) => el.bg(t.selected ?? t.hover))
      .when(sel?.id !== task.id, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { view.taskSel = task.id; view.snoozing = null; cx.notify(); })
      .child(icon(task))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(13.5).font_weight(600).text_color(g === "closed" ? t.muted : t.foreground).truncate().child(task.title ?? ""))
        .child(div().text_size(12).text_color(task.phase === "attention" ? t.blocked : t.muted).truncate()
          .child(g === "snoozed" ? `Until ${ui.until(task.snoozed_until)}` : task.source ?? "")))
      .when(Boolean(task.things) && task.things.status !== "added", (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("★")))
      .when(Boolean(task.claimed_by), (el) => el.child(claimChip(t, ui, task, true)))
      .when(asks(task), (el) => el.child(div().w(7).h(7).rounded(99).flex_none().bg(ui.color(t, "warn"))));
  };

  // A header folds its group, as the Inbox's sections; remembered. Closed starts folded.
  if (!view.folded) { try { view.folded = new Set(JSON.parse(localStorage.getItem("taskFold") ?? '["closed"]')); } catch { view.folded = new Set(["closed"]); } }
  const groups = GROUPS.map(([g, title]) => {
    const rows = list.filter((x) => groupOf(x) === g);
    if (!rows.length) return null;
    const open = !view.folded.has(g), hot = `grp-${g}`;
    return v_flex().gap(2)
      // As the Inbox's section headers: its icon in the section's color, the label, the count in normal weight, a chevron.
      .child(h_flex().id(hot).h(30).mt(6).px(6).gap(7).items_center().rounded(8).cursor_pointer()
        .text_size(13).font_family("Helvetica Neue").font_weight(600).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (open) view.folded.add(g); else view.folded.delete(g);
          localStorage.setItem("taskFold", JSON.stringify([...view.folded]));
          cx.notify();
        })
        .child(svg(`mods/focus-inbox/icons/${ICON[g][0]}.svg`).size(16).flex_none().text_color(ICON[g][1](t, ui)))
        .child(div().child(title))
        .child(div().font_normal().text_color(t.muted).child(String(rows.length)))
        .child(div().flex_1())
        .child(svg(`mods/focus-inbox/icons/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)))
      .when(open, (el) => el.children(rows.map(row)));
  }).filter(Boolean);

  const left = div().id("tasks-list").w(340).flex_none().h_full().overflow_y_scroll().border_r(1).border_color(t.border)
    .child(v_flex().px(10).pb(16)
      .when(!list.length, (el) => el.child(div().pt(16).px(4).text_color(t.muted).child("No tasks yet. The Chief proposes them after a round: from meetings, mail and agreements.")))
      .children(groups));

  return h_flex().flex_1().h_full().items_start().child(left).child(detail(view, t, sel, ui));
}

function detail(view, t, task, ui) {
  const box = div().id("task-detail").flex_1().min_w(0).h_full().overflow_y_scroll();
  if (!task) return box;
  const g = groupOf(task);
  const note = task.phase === "rejected" ? "Rejected" : g === "snoozed" ? `Snoozed until ${ui.until(task.snoozed_until)}` : task.phase === "attention" ? "Didn't happen" : null;
  const mail = task.mail;
  const field = (k, v) => h_flex().gap(8).text_size(12.5).child(div().w(70).flex_none().text_color(t.dim).child(k)).child(div().flex_1().text_color(t.foreground).child(v ?? ""));
  const acts = g === "snoozed" ? [] : (task.actions?.length ? task.actions : defaultActions(task));
  const menu = ui.snoozeMenu(task);
  return box.child(v_flex().relative().px(28).py(20).gap(14).max_w(760)
    .when(Boolean(note), (el) => el.child(div().text_size(12).font_weight(600).text_color(task.phase === "attention" ? t.blocked : t.muted).child(note)))
    .child(h_flex().gap(10).items_start()
      .child(div().flex_1().text_size(19).font_weight(700).text_color(t.foreground).child(task.title ?? ""))
      .child(moreMenu(view, t, task)))
    .when(view.metaFor === task.id, (el) => el.child(metaBox(view, t, task, ui)))
    .when(Boolean(task.why), (el) => el.child(div().pl(10).border_l(3).border_color(t.border).text_size(12.5).line_height("19px").text_color(t.muted).child(task.why)))
    .when(Boolean(task.owner || task.source || task.project), (el) => el.child(v_flex().gap(4)
      .when(Boolean(task.owner), (el) => el.child(field("Owner", task.owner)))
      .when(Boolean(task.project), (el) => el.child(field("Project", task.project)))
      .when(Boolean(task.source), (el) => el.child(field("Source", task.source)))))
    .when(task.phase !== "proposed" || Boolean(task.claimed_by), (el) => el.child(claimBlock(view, t, task, ui)))
    .when(Boolean(mail), (el) => el.child(v_flex().rounded(10).border(1).border_color(t.border)
      .child(v_flex().gap(4).px(12).py(9).bg(t.chrome ?? t.hover).border_b(1).border_color(t.border)
        .child(field("To", mail.to)).when(Boolean(mail.cc), (el) => el.child(field("Cc", mail.cc))).child(field("Subject", mail.subject)))
      .child(div().p(12).text_size(13).line_height("20px").text_color(t.foreground).child(mail.body ?? ""))))
    .when(Boolean(task.things), (el) => el.child(thingsBox(view, t, task, ui)))
    .when(g === "snoozed", (el) => el.child(h_flex().gap(6).child(ui.button(t, `wake-${task.id}`, "Wake now", true, (_e, cx) => ui.wake(task, cx)))))
    .when(acts.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
      .children(acts.map((a, i) => /^approve-task /.test(a.text ?? "") ? approveMenu(view, t, task, a, ui)
        : a.do === "later" ? snoozeDrop(view, t, task, ui)
        : ui.button(t, `ta-${task.id}-${i}`, a.label ?? a.do, i === 0, (_e, cx) => ui.act(task, a, cx))))
      .when(ui.findAgent(task.claimed_by)?.state === "live", (el) => el.child(div().pl(4).text_size(12).text_color(t.dim)
        .child(`Goes to ${ui.agentName(ui.findAgent(task.claimed_by))}`)))))
    .when(Boolean(menu), (el) => el.child(menu))
    );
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
    (open) => h_flex().id(`claim-${task.id}`).max_w(300).h(26).px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .border(1).border_color(open ? t.muted : t.border).hover((s) => s.border_color(t.muted))
      .child(linked ? h_flex().flex_1().min_w(0).child(claimChip(t, ui, task, false)) : div().flex_1().text_size(13).text_color(t.dim).child("No agent"))
      .child(div().flex_none().text_size(10).text_color(t.dim).child("▾")),
    () => {
      const list = ui.agents();
      const rows = v_flex().id(`claim-list-${task.id}`).p(4).max_h(300).overflow_y_scroll()
        .when(!list.length, (el) => el.child(div().p(8).text_size(12.5).text_color(t.muted).child("No agents running.")))
        .children(list.map((a) => {
          const [word, c] = look(t, ui, a);
          return item(t, `pick-${task.id}-${a.address}`, (_e, cx) => { view.popFor = null; ui.link(task, a, cx); })
            .child(h_flex().gap(8).items_center()
              .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
              .child(div().flex_1().min_w(0).text_size(13).text_color(a.address === task.claimed_by ? t.accent : t.foreground).truncate().child(ui.agentName(a)))
              .child(div().flex_none().text_size(11.5).text_color(t.dim).child(word)));
        }));
      // The footer: open the claiming agent.
      return v_flex().w(300).mt(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg().overflow_hidden()
        .child(rows)
        .when(Boolean(k), (el) => el.child(h_flex().id(`claim-open-${task.id}`).px(12).py(8).gap(6).items_center().cursor_pointer()
          .border_t(1).border_color(t.border).bg(t.chrome ?? t.hover).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { view.popFor = null; ui.openAgent(task.claimed_by); cx.notify(); })
          .child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).truncate().child(`Open ${ui.agentName(k)}`))
          .child(div().flex_none().text_size(12).text_color(t.dim).child("↗"))));
    });
  return h_flex().gap(8).items_center().text_size(12.5)
    .child(div().w(70).flex_none().text_color(t.dim).child("Claimed by"))
    .child(box)
    .when(linked, (el) => el
      .child(div().id(`unlink-${task.id}`).w(24).h(24).rounded(6).flex().items_center().justify_center().cursor_pointer().text_size(14).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => ui.link(task, null, cx)).child("×"))
    );
}

// A floating menu: Popover draws its content above everything, anchored to the trigger, so nothing shifts.
function floating(view, key, anchor, trigger, content) {
  const open = view.popFor === key;
  return Popover.new(`pop-${key}`).anchor(anchor).open(open).track_focus(view.popKeys)
    .on_open_change((on, cx) => { if (on) view.popFor = key; else if (view.popFor === key) view.popFor = null; cx.notify(); })
    .trigger(trigger(open))
    .when(open, (el) => el.content(content()));
}

const panel = (t, w) => v_flex().w(w).mt(4).p(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg();
const item = (t, id, onClick) => v_flex().id(id).px(10).py(7).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick);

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
      .children(view.ui.agents().filter((a) => a.address !== task.claimed_by).map((a) => {
        const [word, c] = look(t, view.ui, a);
        return item(t, `mclaim-${task.id}-${a.address}`, (_e, cx) => { view.popFor = null; view.ui.link(task, a, cx); })
          .child(h_flex().gap(8).items_center()
            .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
            .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).truncate().child(view.ui.agentName(a)))
            .child(div().flex_none().text_size(11.5).text_color(t.dim).child(word)));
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
      const list = ui.agents().sort((x, y) => (y.address === task.claimed_by) - (x.address === task.claimed_by));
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
              .child(h_flex().gap(8).items_center()
                .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
                .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).truncate().child(ui.agentName(k)))
                .child(div().flex_none().text_size(11.5).text_color(t.dim).child(k.address === task.claimed_by ? "claimed" : word)));
          })));
    });
}

// Snooze: a floating menu with the same times as the agents' Snooze menu in the Inbox. Written to state.json at once.
function snoozeDrop(view, t, task, ui) {
  return floating(view, `snooze-${task.id}`, "top_left",
    (open) => h_flex().id(`snooze-${task.id}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer().text_size(12.5).font_weight(600)
      .border(1).border_color(open ? t.muted : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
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
