// The Tasks tab, laid out as an inbox: a narrow list on the left, the open task on the right. A task is what the Chief
// of Staff proposes to do (from meetings, mail and agreements) before anyone approves it, what it is carrying out, and
// what it checked afterwards. Later (snooze) and Reject are metadata the dashboard writes to state.json itself; the
// other buttons send the agent a message (approve-task, edit-task, done-task, repropose-task, close-task).
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, Popover, Popup, Textarea, TextView, HoverCard } from "gpui-base";
import { presets } from "./snooze-presets.js";

// A task's source as Markdown: each URL becomes a short link named for what it is (a Google Doc, a Gmail thread),
// which opens in the browser. The rest stays plain text.
const LINK_NAMES = [[/docs\.google\.com\/document/, "Google Doc"], [/docs\.google\.com\/spreadsheets/, "Google Sheet"],
  [/docs\.google\.com\/presentation/, "Google Slides"], [/drive\.google\.com/, "Drive file"], [/mail\.google\.com/, "Gmail thread"],
  [/chat\.google\.com/, "Google Chat"], [/calendar\.google\.com/, "Calendar event"], [/sharepoint\.com/, "SharePoint"]];
const linkName = (url) => LINK_NAMES.find(([re]) => re.test(url))?.[1] ?? (url.match(/^https?:\/\/(?:www\.)?([^/]+)/)?.[1] ?? "Link");
const plainMd = (x) => x.replace(/([\\`*_[\]<>#])/g, "\\$1");
// The service's icon for a link (mods/chief-of-staff/icons, colored, so drawn with image()).
const LINK_ICONS = [[/docs\.google\.com\/document/, "gdoc"], [/docs\.google\.com\/spreadsheets/, "gsheet"],
  [/docs\.google\.com\/presentation/, "gslides"], [/drive\.google\.com/, "gdrive"], [/mail\.google\.com/, "gmail"],
  [/chat\.google\.com/, "gchat"], [/calendar\.google\.com/, "gcal"]];
export const linkIcon = (url) => `mods/chief-of-staff/icons/${LINK_ICONS.find(([re]) => re.test(url))?.[1] ?? "link"}.svg`;
const URL_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s<>()"]+/g;
const trimUrl = (u) => { while (/[.,;:!?'\]]$/.test(u)) u = u.slice(0, -1); return u; };
// The links in a text, once each: [{ url, label }] (a Markdown link keeps its words; a bare URL gets its service's name).
export function linksIn(text) {
  const seen = new Map();
  for (const m of String(text ?? "").matchAll(URL_RE)) {
    const url = m[2] ?? trimUrl(m[0]);
    if (!seen.has(url)) seen.set(url, { url, label: m[1] ?? linkName(url) });
  }
  return [...seen.values()];
}
// One link as a small chip: its service's icon and name; a click opens it in the browser.
export function linkChip(t, l, id) {
  return h_flex().id(id).h(22).px(6).gap(5).flex_none().items_center().rounded(6).cursor_pointer()
    .bg(t.hover).hover((s) => s.bg(t.border)).on_click(() => exec("open", [l.url]))
    .child(image(linkIcon(l.url)).w(13).h(13).flex_none())
    .child(div().max_w(240).truncate().text_size(12).text_color(t.foreground).child(l.label));
}
// A row of chips for the links in a text (none: null).
export function linkChips(t, text, id) {
  const list = linksIn(text);
  return list.length ? h_flex().flex_wrap().gap(6).children(list.map((l, i) => linkChip(t, l, `${id}-${i}`))) : null;
}
// A text with its links shown inline as chips, the words around them kept: a wrapping row of words and chips.
export function linkedRow(t, text, id) {
  const parts = [];
  let last = 0, n = 0;
  const words = (x) => x.split(/\s+/).filter(Boolean).forEach((w) => parts.push(div().flex_none().child(w)));
  for (const m of String(text ?? "").matchAll(URL_RE)) {
    const url = m[2] ?? trimUrl(m[0]);
    words(String(text).slice(last, m.index));
    parts.push(linkChip(t, { url, label: m[1] ?? linkName(url) }, `${id}-${n++}`));
    last = m.index + (m[2] ? m[0].length : url.length);
  }
  words(String(text ?? "").slice(last));
  return h_flex().w_full().min_w(0).flex_wrap().items_center().gap_x(4).gap_y(4).children(parts);
}
export function linked(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(/https?:\/\/[^\s<>()"]+/g)) {
    let url = m[0];
    while (/[.,;:!?'\]]$/.test(url)) url = url.slice(0, -1);
    out.push(plainMd(String(text).slice(last, m.index)), `[${linkName(url)}](${url})`);
    last = m.index + url.length;
  }
  out.push(plainMd(String(text).slice(last)));
  return out.join("");
}

import { shared, exec } from "herdr";

// Snooze everywhere uses the alarm clock (the menus' own icon); waking, the alarm clock struck through.
const ALARM = "mods/focus-menu/icons/alarm-clock.svg", ALARM_OFF = "mods/focus-menu/icons/alarm-clock-off.svg";
export const GROUPS = [["proposed", "Todo"], ["approved", "In Progress"], ["check", "To Review"], ["snoozed", "Snoozed"], ["closed", "Closed"]];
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
export const groupOf = (t) => {
  const g = { proposed: "proposed", approved: "approved", done: "check", attention: "check", checked: "closed", rejected: "closed" }[t.phase] ?? "proposed";
  return g !== "closed" && snoozedNow(t) ? "snoozed" : g;
};
const KIND = { mail: "✉", todo: "✓", check: "?", things: "★" };

// Things suggestions never wait on you: leaving them be is fine.
export const asks = (t) => (t.phase === "proposed" || t.phase === "attention") && !snoozedNow(t) && t.kind !== "things";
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
    return h_flex().id(`t-${task.id}`).relative().h(34).mx(6).px(10).gap(10).items_center().rounded(6).cursor_pointer()
      // Selected: only the faint hover tint (about 4% black), not a solid gray block.
      .when(on || view.ctx?.id === task.id, (el) => el.bg(t.hover))
      // Right-click: Linear's row menu (Status, Claim, Snooze, Close), opened where the press was.
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); view.ctx = { id: task.id, x: Math.max(0, Math.round(e.local_position?.x ?? 40)) }; view.ctxSub = null; cx.notify(); })
      .when(view.ctx?.id === task.id, (el) => el.child(Popup.new(`ctx-${task.id}`, div()).absolute().top(28).left(view.ctx.x).size(1)
        .content(ctxMenu(view, t, task, ui))))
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
      // Linear's group header (measured): a band inset 6px from the list's edges, 36 high, 8px corners, the frame tone
      // (#efeff0 on the #f9f9fa page), 13px medium.
      // Made quiet on request: no band at all, just a muted label; a faint tint only on hover.
      .child(h_flex().id(hot).h(30).mx(6).mt(8).px(10).gap(8).items_center().rounded(6).cursor_pointer()
        .text_size(12.5).font_weight(500).text_color(t.muted).hover((s) => s.bg(t.hover))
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

  // Narrow windows: the list and the properties give way (down to their min widths) before anything is cut off.
  const left = div().id("tasks-list").w(340).min_w(240).flex_shrink(1).h_full().overflow_y_scroll().border_r(1).border_color(t.border)
    .child(v_flex().pb(16)
      .when(!list.length, (el) => el.child(div().pt(16).px(4).text_color(t.muted).child("No tasks yet. The Chief proposes them after a round: from meetings, mail and agreements.")))
      .children(groups));

  // Inter, as Linear (installed with Homebrew: font-inter); the system font where it isn't there.
  return h_flex().flex_1().min_w(0).w_full().h_full().items_start().overflow_hidden().font_family("Inter").child(left).child(detail(view, t, sel, ui));
}

// The open task on its own, for the Projects tab (projects.js).
export function taskDetail(view, t, task, ui) {
  view.ui = ui;
  active = ui.activeAt ?? active;
  return detail(view, t, task, ui);
}

function detail(view, t, task, ui) {
  if (!task) return div().flex_1();
  // As Linear's issue view: the task on the left, its properties in a column on the right.
  const box = div().id("task-detail").flex_1().min_w(0).h_full().overflow_y_scroll();
  return h_flex().flex_1().min_w(0).h_full().items_start().overflow_hidden()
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
  return v_flex().flex_1().min_w(0).h_full().child(box.child(v_flex().relative().px(64).pt(44).pb(48).gap(20).max_w(task.changes?.length || Array.isArray(task.proposed_change?.after) ? 1200 : 860)
    .when(Boolean(note), (el) => el.child(div().text_size(12).font_weight(600).text_color(task.phase === "attention" ? t.blocked : t.muted).child(note)))
    // The title renames in place: click it, type, Enter or click away saves; Escape keeps the old one.
    .child(view.titleEdit === task.id
      ? div().on_key_down((e, cx) => { if (e.keystroke === "escape") { view.titleEdit = null; cx.notify(); } })
        .child(Input.new(view.titleInput).w_full().text_size(22).font_weight(600).text_color(t.foreground).rounded(8).border(1).border_color(t.accent).bg(t.background))
      : div().id(`title-${task.id}`).ml(-8).px(8).py(2).rounded(8).cursor_text().hover((s) => s.bg(t.hover)).tooltip("Click to rename")
        .text_size(24).line_height("32px").font_weight(600).text_color(t.foreground)
        .on_click((_e, cx) => { view.titleEdit = task.id; view.titleInput.set_value(task.title ?? ""); cx.timer.after(16, () => view.titleInput.focus()); cx.notify(); })
        .child(task.title ?? ""))
    .when(view.metaFor === task.id, (el) => el.child(metaBox(view, t, task, ui)))
    .when(Boolean(task.why), (el) => el.child(div().text_size(15).line_height("24px").text_color(t.foreground).child(task.why)))
    .when(Boolean(task.proposed_change), (el) => el.child(proposedBox(t, task, ui)))
    .when(Boolean(task.changes?.length), (el) => el.child(changesBox(t, task, task.changes, task.proposed_change ? "Current changes" : null)))
    .when(task.phase !== "proposed" || Boolean(task.claimed_by), (el) => el.child(claimBlock(view, t, task, ui)))
    .when(Boolean(mail), (el) => el.child(v_flex().rounded(10).border(1).border_color(t.border)
      .child(v_flex().gap(4).px(12).py(9).bg(t.chrome ?? t.hover).border_b(1).border_color(t.border)
        .child(field("To", mail.to)).when(Boolean(mail.cc), (el) => el.child(field("Cc", mail.cc))).child(field("Subject", mail.subject)))
      .child(div().p(12).text_size(13).line_height("20px").text_color(t.foreground).child(mail.body ?? ""))))
    .when(Boolean(actionRow(view, t, task, ui)), (el) => el.child(div().pt(4).child(actionRow(view, t, task, ui))))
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
// The task list's right-click menu, as Linear's: Status, Claim and Snooze open a list beside the menu on hover;
// Close closes at once. A press outside closes the menu.
function ctxMenu(view, t, task, ui) {
  const done = (cx) => { view.ctx = null; view.ctxSub = null; cx.notify(); };
  const row = (id, left, label, right, onClick) => h_flex().id(id).h(30).px(8).gap(10).rounded(6).items_center().cursor_pointer()
    .text_size(13).text_color(t.foreground).hover((s) => s.bg(t.hover))
    .child(h_flex().w(16).flex_none().justify_center().child(left)).child(div().flex_1().min_w(0).truncate().child(label))
    .when(right != null, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(right)))
    .on_click((_e, cx) => onClick?.(cx));
  const sub = (key, glyph, label) => row(`ctx-${key}-${task.id}`, typeof glyph === "string" ? div().text_size(12).text_color(t.muted).child(glyph) : glyph, label, "▸", null)
    .when(view.ctxSub === key, (el) => el.bg(t.hover))
    .on_hover((h, cx) => { if (h && view.ctxSub !== key) { view.ctxSub = key; cx.notify(); } });
  const box = (w) => v_flex().w(w).p(4).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg();
  const check = (on) => on ? "✓" : "";
  let side = null;
  if (view.ctxSub === "status") side = box(200).children(STATUS.map(([p, label, c]) =>
    row(`ctx-st-${task.id}-${p}`, div().size(9).rounded(5).bg(c), label, check(p === task.phase), (cx) => { done(cx); ui.setProp(task, "phase", p, cx); })));
  if (view.ctxSub === "claim") {
    const list = byActivity(ui.agents());
    side = box(260).id(`ctx-claim-list-${task.id}`).max_h(320).overflow_y_scroll()
      .when(Boolean(task.claimed_by), (el) => el.child(row(`ctx-unclaim-${task.id}`, div().text_size(12).text_color(t.muted).child("×"),
        `Unclaim ${ui.agentName(ui.findAgent(task.claimed_by)) ?? task.claimed_name ?? ""}`, null, (cx) => { done(cx); ui.link(task, null, cx); })))
      .when(!list.length, (el) => el.child(div().px(8).py(6).text_size(12.5).text_color(t.muted).child("No agents running.")))
      .children(list.map((a) => { const [, c] = look(t, ui, a);
        return row(`ctx-cl-${task.id}-${a.address}`, div().size(7).rounded(4).bg(c), ui.agentName(a), check(a.address === task.claimed_by),
          (cx) => { done(cx); ui.link(task, a, cx); }); }));
  }
  if (view.ctxSub === "snooze") side = box(220).children([
    ...presets(Date.now()).map((p, i) => row(`ctx-sz-${task.id}-${i}`, div(), p.label, p.when ?? "", (cx) => { done(cx); ui.snooze(task, p.at, cx); })),
    ...(snoozedNow(task) ? [row(`ctx-wake-${task.id}`, svg(ALARM_OFF).size(14).text_color(t.muted), "Wake now", null, (cx) => { done(cx); ui.wake(task, cx); })] : [])]);
  return h_flex().items_start().gap(4).on_mouse_down_out((_e, cx) => done(cx))
    .child(box(210)
      .child(sub("status", "◐", "Status"))
      .child(sub("claim", "⌁", "Claim for an agent"))
      .child(sub("snooze", svg(ALARM).size(14).text_color(t.muted), "Snooze"))
      .child(div().mx(4).my(4).h(1).bg(t.border))
      .child(row(`ctx-close-${task.id}`, div().text_size(12).text_color(t.muted).child("✓"), "Close", null,
        (cx) => { done(cx); ui.setProp(task, "phase", "checked", cx); })))
    .when(Boolean(side), (el) => el.child(side));
}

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
  return div().id(`refresh-${task.id}`).flex_none().size(24).rounded(6).flex().items_center().justify_center().cursor_pointer()
    .text_size(14).text_color(busy ? t.dim : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(busy ? "Checking if it's up to date…" : "Ask the Chief to check if this is up to date")
    .on_click((_e, cx) => { if (!busy) ui.refreshTask(task, cx); }).child(busy ? "…" : "↻");
}

// The ··· button and its menu. One entry for now: Meta feedback.
function moreMenu(view, t, task) {
  return floating(view, `more-${task.id}`, "top_right",
    (open) => div().id(`more-${task.id}`).flex_none().size(24).rounded(6).flex().items_center().justify_center().cursor_pointer()
      .text_size(13).font_weight(700).text_color(t.muted).when(open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover).text_color(t.foreground)).child("···"),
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
    (open) => h_flex().id(`approve-${task.id}`).h(PILL_H).pl(10).rounded(PILL_H / 2).items_center().cursor_pointer().border(1).border_color(open ? t.muted : t.border)
      .text_size(12.5).font_weight(500).text_color(t.foreground).hover((s) => s.bg(t.hover)).when(open, (el) => el.bg(t.hover))
      .child(h_flex().gap(6).items_center().pr(8).child(div().text_size(11.5).text_color(t.muted).child("▷")).child(a.label ?? "Approve"))
      .child(div().w(1).h(PILL_H - 12).bg(t.border))
      .child(div().px(7).text_size(10).text_color(t.muted).child(open ? "▴" : "▾")),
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
    (open) => h_flex().id(`snooze-${task.id}`).h(PILL_H).px(10).gap(6).rounded(PILL_H / 2).items_center().cursor_pointer().text_size(12.5).font_weight(500)
      .border(1).border_color(open ? t.muted : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)).when(open, (el) => el.bg(t.hover))
      .child(svg(ALARM).size(13).text_color(t.muted))
      .child("Snooze").child(div().text_size(10).text_color(t.muted).child(open ? "▴" : "▾")),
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
  // One quiet row, like a property: a box (green ticked once it's in Things), the to-do's title, and Create beside
  // it. Resting on the row shows the details in a hover card. No suggestion yet: a row that asks the Chief for one.
  const x = task.things ?? {}, st = x.status ?? "suggested", added = st === "added";
  const editing = view.thingsEdit === task.id;
  if (!task.things) return h_flex().id(`things-ask-${task.id}`).h(32).ml(-8).px(8).gap(10).rounded(6).items_center().cursor_pointer()
    .text_size(14).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => ui.thingsRequest(task, cx))
    .child(h_flex().w(18).flex_none().justify_center().text_size(13).child("☐")).child("Suggest a Things to-do");
  if (st === "editing" && !x.title) return div().h(32).flex().items_center().text_size(13).text_color(t.muted).child("The Chief is writing a suggestion…");
  const where = [x.area, x.project].filter(Boolean).join(" › ");
  const meta = [x.when && `When ${x.when}`, x.deadline && `Due ${x.deadline}`, (x.tags ?? []).length && x.tags.join(", ")].filter(Boolean).join(" · ");
  const status = added ? (x.completed || task.phase === "closed" || task.phase === "done" ? "Done in Things" : x.canceled || x.cancelled || task.phase === "rejected" ? "Cancelled" : x.added_as ? `In Things: ${x.added_as}` : "In Things") : st === "sending" ? "Adding to Things…"
    : st === "editing" ? "The Chief is updating the suggestion…" : st === "failed" ? (x.error || "Couldn't add it") : "Suggested, not in Things yet";
  // The box says where the to-do stands: open in Things (empty box), finished (green tick), cancelled (dim box, the
  // title struck through), or not in Things yet, a request still open (a question mark).
  const done = added && (x.completed || task.phase === "closed" || task.phase === "done");
  const cancelled = added && !done && (x.canceled || x.cancelled || task.phase === "rejected");
  const asking = !added;
  const box = div().size(14).flex_none().rounded(4).border(1.5)
    .border_color(done ? t.done : cancelled ? t.dim : asking ? t.accent : t.muted).bg(done ? t.done : "#00000000")
    .flex().items_center().justify_center().text_size(asking ? 10 : 9).font_weight(800)
    .text_color(done ? t.background : t.accent).child(done ? "✓" : asking ? "?" : "");
  const card = v_flex().w(300).p(14).gap(6).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.background).shadow_lg()
    .child(div().text_size(11.5).text_color(t.dim).child(`Things · ${OP[x.op] ?? "New to-do"}${where ? ` in ${where}` : ""}`))
    .child(div().text_size(13.5).font_weight(600).text_color(t.foreground).child(x.title ?? task.title ?? ""))
    .when(Boolean(meta), (el) => el.child(div().text_size(12).text_color(t.muted).child(meta)))
    .when(Boolean(x.notes), (el) => el.child(div().text_size(12).line_height("18px").text_color(t.muted).child(String(x.notes).slice(0, 280))))
    .when((x.checklist ?? []).length > 0, (el) => el.child(v_flex().gap(1).children(x.checklist.slice(0, 6).map((c) => div().text_size(12).text_color(t.muted).child(`☐ ${c}`)))))
    .when((x.todos ?? []).length > 0, (el) => el.child(v_flex().gap(1).children(x.todos.slice(0, 6).map((c) => div().text_size(12).text_color(t.muted).child(`○ ${c}`)))))
    .child(div().pt(2).text_size(12).text_color(st === "failed" ? t.blocked : added ? t.done : t.dim).child(status))
    .when(!added && st !== "sending", (el) => el.child(div().id(`things-edit-${task.id}`).pt(2).text_size(12).text_color(t.muted).cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { view.thingsEdit = editing ? null : task.id; if (!editing) cx.timer.after(16, () => view.thingsInput.focus()); cx.notify(); })
      .child(editing ? "Cancel change" : "Ask the Chief to change it…")));
  const row = h_flex().id(`things-row-${task.id}`).h(32).ml(-8).px(8).gap(10).rounded(6).items_center().text_size(14).hover((s) => s.bg(t.hover))
    .child(h_flex().w(18).flex_none().justify_center().child(box))
    .child(div().flex_1().min_w(0).truncate().text_color(cancelled ? t.dim : added ? t.foreground : t.muted).when(cancelled, (el) => el.line_through())
      .child(x.title ?? task.title ?? ""))
    .when(!added && st !== "sending", (el) => el.child(div().id(`things-now-${task.id}`).flex_none().h(22).px(9).rounded(11).border(1).border_color(t.border)
      .flex().items_center().cursor_pointer().text_size(12).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .tooltip("Create it in Things now").on_click((_e, cx) => { cx.stop_propagation(); ui.thingsNow(task, cx); }).child("Create")))
    .when(st === "sending", (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Adding…")));
  return v_flex().gap(6)
    .child(HoverCard.new(`things-hc-${task.id}`).open_delay(350).close_delay(150).trigger(row).content(card))
    .when(editing, (el) => el.child(h_flex().gap(6).items_center()
      .child(div().flex_1().child(Input.new(view.thingsInput).h(28).rounded(7).border(1).border_color(t.border).bg(t.input ?? t.background).text_size(12.5).text_color(t.foreground)))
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

// The task's actions as Linear's top-of-sidebar buttons: round outlined pills, the main one (Start) with its menu
// behind a divided chevron, Snooze beside it. While the claiming agent works, its buttons wait (greyed).
const PILL_H = 28;
function pillBtn(t, id, label, onClick, opts = {}) {
  return h_flex().id(id).h(PILL_H).px(10).gap(6).rounded(PILL_H / 2).items_center().border(1).border_color(t.border)
    .text_size(12.5).font_weight(500).text_color(opts.off ? t.dim : t.foreground)
    .when(!opts.off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
    .when(Boolean(opts.svg), (el) => el.child(svg(opts.svg).size(13).flex_none().text_color(t.muted)))
    .when(Boolean(opts.icon), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(opts.icon))).child(label);
}
function actionRow(view, t, task, ui) {
  const g = groupOf(task);
  if (g === "snoozed") return h_flex().gap(8).flex_wrap().child(pillBtn(t, `wake-${task.id}`, "Wake now", (_e, cx) => ui.wake(task, cx), { svg: ALARM_OFF }));
  let acts = task.actions?.length ? task.actions : defaultActions(task);
  if (task.phase === "proposed" && task.actions?.length && !acts.some((a) => /^(done|close)-task /.test(a.text ?? ""))) acts = [...acts, CLOSE(task.id)];
  acts = acts.filter((a) => a.do !== "edit" && a.do !== "reject" && !/^(reject|edit)-task /.test(a.text ?? "") && !/^(reject|edit)$/i.test(a.label ?? ""))
    .map((a) => (/^approve-task /.test(a.text ?? "") ? { ...a, label: String(a.label ?? "Approve").replace(/^approve/i, "Start") } : a));
  if (!acts.length) return null;
  const claimer = ui.findAgent(task.claimed_by), busy = claimer?.state === "live" && claimer.status === "working";
  // Start first, Snooze right after it, the rest behind.
  const main = acts.filter((a) => /^approve-task /.test(a.text ?? "")), later = acts.filter((a) => a.do === "later");
  const rest = acts.filter((a) => !main.includes(a) && !later.includes(a));
  const btn = (a, i) => busy ? pillBtn(t, `ta-${task.id}-${i}`, a.label ?? a.do, null, { off: true })
    : /^approve-task /.test(a.text ?? "") && claimer?.state !== "live" ? approveMenu(view, t, task, a, ui)
    : pillBtn(t, `ta-${task.id}-${i}`, a.label ?? a.do, (_e, cx) => ui.act(task, a, cx), { icon: /^approve-task /.test(a.text ?? "") ? "▷" : null });
  return v_flex().gap(8)
    .child(h_flex().gap(8).flex_wrap().items_center()
      .children(main.map((a) => btn(a, acts.indexOf(a))))
      .child(snoozeDrop(view, t, task, ui))
      .children(rest.map((a) => btn(a, acts.indexOf(a)))))
    .when(claimer?.state === "live", (el) => el.child(div().text_size(12.5).text_color(t.dim)
      .child(busy ? `${ui.agentName(claimer)} is working on it; actions open when it's done` : `Goes to ${ui.agentName(claimer)}`)));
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
  // Laid out as Linear's issue sidebar: no label column; each property is an icon and its value in one quiet row
  // (an empty one reads "Set priority" in gray), grouped under small gray section titles with air between them,
  // no lines. A row with choices is a button that opens its menu.
  const icon = (child) => h_flex().w(18).h(18).flex_none().items_center().justify_center().child(child);
  const glyph = (txt, c, size) => div().text_size(size ?? 13).text_color(c ?? t.muted).child(txt);
  const ring = (c) => div().size(13).rounded(7).border(2).border_color(c);
  const initial = (name) => div().size(17).rounded(9).bg(t.selected).flex().items_center().justify_center()
    .text_size(9.5).font_weight(600).text_color(t.foreground).child(String(name).trim().charAt(0).toUpperCase());
  const val = (v, empty) => div().min_w(0).truncate().text_color(empty ? t.muted : t.foreground).child(v);
  const row = (key, ic, value, choices) => {
    const body = (open) => h_flex().id(`prop-${key}-${task.id}`).w_full().min_w(0).h(32).ml(-8).px(8).gap(10).rounded(6).items_center()
      .text_size(14).when(Boolean(choices), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .when(Boolean(open), (el) => el.bg(t.hover)).child(icon(ic)).child(value);
    return choices ? floating(view, `prop-${key}-${task.id}`, "top_left", body, () => panel(t, 220).max_h(320).overflow_y_scroll().children(choices)) : body(false);
  };
  const title = (txt) => div().pb(10).text_size(13).font_weight(500).text_color(t.muted).child(txt);
  const section = (txt) => v_flex().mt(36).gap(2).child(title(txt));
  const choice = (id, left, label, on, click) => item(t, id, click).child(h_flex().gap(8).items_center()
    .child(left).child(div().flex_1().text_size(13).text_color(t.foreground).child(label))
    .when(on, (el) => el.child(div().text_size(12).text_color(t.muted).child("✓"))));
  const chip = (label, c) => h_flex().h(28).px(10).gap(7).rounded(14).border(1).border_color(t.border).items_center()
    .text_size(13.5).text_color(t.foreground).child(dot(c)).child(label);
  const urgent = pr[0] === "urgent" ? "#eb5757" : null;
  const snoozed = snoozedNow(task);

  return v_flex().id(`props-${task.id}`).w(340).min_w(240).flex_shrink(1).h_full().overflow_y_scroll().px(28).pt(32).pb(28)
    .child(h_flex().pb(10).gap(2).items_center()
      .child(div().flex_1().text_size(13).font_weight(500).text_color(t.muted).child("Properties"))
      .child(refreshBtn(t, task, ui)).child(moreMenu(view, t, task)))
    .child(row("status", ring(st[2]), val(st[1]),
      STATUS.map(([p, label, c]) => choice(`st-${task.id}-${p}`, dot(c), label, p === task.phase, set("phase", p)))))
    .child(row("priority", glyph(pr[0] ? pr[2] : "---", urgent ?? (pr[0] ? t.foreground : t.muted), 12), val(pr[0] ? pr[1] : "Set priority", !pr[0]),
      PRIORITY.map(([p, label, m]) => choice(`pr-${task.id}-${p}`, mark(m, p === "urgent" ? "#eb5757" : null), label, p === (task.priority ?? null), set("priority", p)))))
    .child(row("owner", task.owner ? initial(task.owner) : glyph("◌", t.muted, 15), val(task.owner || "Set owner", !task.owner),
      owners.map((o, i) => choice(`ow-${task.id}-${i}`, mark("●"), o, o === task.owner, set("owner", o)))))
    .child(row("due", glyph("◷", task.due ? t.foreground : t.muted, 14), val(task.due ? when(task.due) : "Set due date", !task.due),
      [...dueChoices().map(([label, d], i) => item(t, `du-${task.id}-${i}`, set("due", stamp(d))).child(h_flex().gap(12)
        .child(div().flex_1().text_size(13).text_color(t.foreground).child(label)).child(div().text_size(12).text_color(t.dim).child(when(d))))),
        choice(`du-${task.id}-none`, mark("—"), "No due date", !task.due, set("due", null))]))
    .child(row("snooze", svg(ALARM).size(15).text_color(snoozed ? t.foreground : t.muted), val(snoozed ? `Snoozed until ${when(task.snoozed_until)}` : "Snooze", !snoozed),
      [...presets(Date.now()).map((p, i) => item(t, `sp-${task.id}-${i}`, (_e, cx) => { view.popFor = null; ui.snooze(task, p.at, cx); })
        .child(h_flex().gap(12).child(div().flex_1().text_size(13).text_color(t.foreground).child(p.label)).child(div().text_size(12).text_color(t.dim).child(p.when ?? "")))),
        ...(snoozed ? [item(t, `sp-${task.id}-wake`, (_e, cx) => { view.popFor = null; ui.wake(task, cx); }).child(div().text_size(13).text_color(t.foreground).child("Wake now"))] : [])]))
    .child(k || task.claimed_by
      ? div().id(`pc-${task.id}`).cursor_pointer().on_click(() => ui.openAgent(task.claimed_by))
        .child(row("claimed", glyph("⌁", t.working, 14), h_flex().min_w(0).gap(6).items_center()
          .child(val(k ? ui.agentName(k) : (task.claimed_name ?? "Gone"))).child(div().text_size(12).text_color(t.dim).child("↗")), null))
      : row("claimed", glyph("⌁", t.muted, 14), val("Not claimed", true), null))
    .child(section("Project").child(row("project", glyph("◈", task.project ? "#eb5757" : t.muted, 14), val(task.project || "Add to project", !task.project),
      [...projects.map((p, i) => choice(`pj-${task.id}-${i}`, mark("▣"), p, p === task.project, set("project", p))),
        choice(`pj-${task.id}-none`, mark("—"), "No project", !task.project, set("project", null))])))
    .child(section("Things").child(thingsBox(view, t, task, ui)))
    .when(Boolean(task.source), (el) => el.child(section("Source")
      .child(div().text_size(14).line_height("22px").text_color(t.foreground).child(linkedRow(t, task.source, `src-${task.id}`)))))
    .when(Boolean(task.related?.length), (el) => el.child(section("Related")
      .children(task.related.map((id) => {
        const r = all.find((x) => x.id === id);
        const st2 = STATUS.find(([p]) => p === r?.phase) ?? STATUS[0];
        return h_flex().h(32).gap(10).items_center().text_size(14)
          .child(icon(ring(r ? st2[2] : t.dim)))
          .child(div().min_w(0).truncate().text_color(r ? t.foreground : t.dim).child(r?.title ?? id));
      }))));
}


// ── Activity (Linear-style) ───────────────────────────────────────────────────────────────────────────────────────
// What happened to the task as quiet lines (notes, checks, proposed changes, status), the conversation as cards
// (consecutive messages in one card), and at the end one box to write in, with who it goes to and Send inside it.
const since = (at) => { const ms = new Date(at).getTime(); if (isNaN(ms)) return ""; const a = ago(ms); return a === "now" ? "just now" : `${a} ago`; };
// New Activity items fade and slide in: each item's key is remembered with when it was first drawn. A task's items
// on its first showing count as old (no animation); anything that turns up later animates for 350ms.
const SEEN = new Map(), SEEN_TASKS = new Set();
function bornAt(task, key, ui) {
  if (!SEEN.has(key)) { SEEN.set(key, SEEN_TASKS.has(task.id) ? Date.now() : 0); if (SEEN_TASKS.has(task.id)) ui.animate?.(); }
  return SEEN.get(key);
}
function appear(el, born) {
  const p = born ? Math.min(1, (Date.now() - born) / 350) : 1;
  if (p >= 1) return el;
  const e = 1 - Math.pow(1 - p, 3);  // ease-out
  return el.relative().top(Math.round(10 * (1 - e))).opacity(e);
}
function activity(t, task, ui) {
  const el = activityItems(t, task, ui);
  SEEN_TASKS.add(task.id);  // after the first drawing: from now on new items animate
  return el;
}
function activityItems(t, task, ui) {
  const ev = [];
  for (const n of task.notes ?? []) ev.push({ at: n.at, line: ["Chief", "added a note"], icon: "✎", body: n.text });
  if (task.proposed_change?.at) ev.push({ at: task.proposed_change.at, line: ["Chief", "proposed a change"], icon: "↻", body: task.proposed_change.note });
  if (task.refresh_asked_at) ev.push({ at: task.refresh_asked_at, line: ["You", "asked the Chief to check if this is up to date"], icon: "↻" });
  if (task.refreshed_at) ev.push({ at: task.refreshed_at, line: ["Chief", "checked the task"], icon: "✓", body: task.refresh_note });
  if (task.closed_at) ev.push({ at: task.closed_at, line: ["", "Moved to Closed"], icon: "●", color: "#16a34a" });
  if (task.rejected_at) ev.push({ at: task.rejected_at, line: ["", "Moved to Rejected"], icon: "●", color: "#dc2626" });
  for (const m of task.thread ?? []) ev.push({ at: m.at, msg: m });
  for (const u of task.status_updates ?? []) ev.push({ at: u.at, update: u });
  for (const j of task.scheduled ?? []) if (j.status !== "cancelled") ev.push({ at: j.status === "done" ? j.done_at ?? j.at : j.at, job: j });
  // Newest first, also inside a card of consecutive messages.
  ev.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  // Consecutive messages share one card.
  const blocks = [];
  for (const e of ev) {
    const last = blocks[blocks.length - 1];
    if (e.msg && last?.msgs) last.msgs.push(e.msg); else blocks.push(e.msg ? { msgs: [e.msg] } : e);
  }
  // Activity lines as Linear's: 12px, muted, a 14px mark, "who did what · when".
  const line = (e) => v_flex().gap(4).pl(14)
    .child(h_flex().gap(8).items_center().text_size(12).line_height("17px")
      .child(h_flex().w(14).flex_none().justify_center().text_size(11).text_color(e.color ?? t.muted).child(e.icon ?? "·"))
      .when(Boolean(e.line[0]), (el) => el.child(div().flex_none().font_weight(500).text_color(t.muted).child(e.line[0])))
      .child(div().min_w(0).truncate().text_color(t.muted).child(e.line[1]))
      .when(Boolean(e.at), (el) => el.child(div().flex_none().text_color(t.muted).child(`· ${since(e.at)}`))))
    .when(Boolean(e.body), (el) => el.child(div().pl(22).text_size(13).line_height("20px").text_color(t.muted).child(e.body)));
  // Cards as Linear's: a lifted white block, 10px corners, a faint border and a soft shadow.
  // Linear's card on Linear's page: white (#fff) on the off-white page (#f9f9fa), a near-invisible ring, a 1px shadow.
  const shell = () => v_flex().rounded(10).bg(t.surface ?? t.background).border(1).border_color(t.border).shadow_2xs().overflow_hidden();
  // Comments as Linear's thread card: a softly raised block, no border; per message an initial, the name and when in
  // one line, and the words under the name.
  const card = (msgs) => {
    // Each message: an 18px avatar, the name (13, medium) and when (13, muted) in one line; the words (15/24) under
    // the name. Messages in one card are split by a hairline, as Linear's thread.
    return shell().children(msgs.map((m, i) => {
      const who = m.from === "You" ? "You" : m.from ?? "Chief";
      return v_flex().px(14).pt(12).pb(14).gap(6).when(i > 0, (el) => el.border_t(1).border_color(t.border))
        .child(h_flex().gap(8).items_center().text_size(13)
          .child(/(^| )Chief$/.test(who) ? image("mods/chief-of-staff/icons/chief-avatar.svg").w(18).h(18).flex_none()
            : div().size(18).flex_none().rounded(9).bg(who === "You" ? t.selected : t.accent).flex().items_center().justify_center()
              .text_size(9.5).font_weight(600).text_color(who === "You" ? t.foreground : "#ffffff").child(who.charAt(0).toUpperCase()))
          .child(div().font_weight(500).text_color(t.foreground).child(who))
          .when(m.from === "You" && Boolean(m.to), (el) => el.child(div().text_color(t.muted).child(`to ${m.to}`)))
          .when(Boolean(m.at), (el) => el.child(div().text_color(t.muted).child(since(m.at))))
          .when(Boolean(m.failed), (el) => el.child(div().text_color(t.blocked).child("· not delivered"))))
        .child(div().pl(26).text_size(15).line_height("24px").text_color(t.foreground).child(m.text ?? ""));
    }));
  };
  // A status update from the agent working on it (the Chief asks each round): Linear's project update card, its
  // health in color (On track, At risk, Off track), who and when, then the words.
  const HEALTH = { "on-track": ["On track", t.done], "at-risk": ["At risk", "#f2994a"], "off-track": ["Off track", t.blocked], blocked: ["Blocked", t.blocked] };
  const updateCard = (u) => {
    const [word, c] = HEALTH[u.health] ?? HEALTH["on-track"];
    return shell().px(14).pt(12).pb(14).gap(8)
      .child(h_flex().gap(8).items_center().text_size(13)
        .child(div().size(22).flex_none().rounded(11).bg(/^#[0-9a-f]{6}$/i.test(c) ? c + "1f" : t.selected).flex().items_center().justify_center().text_size(12).font_weight(700).text_color(c).child("∿"))
        .child(div().font_weight(500).text_color(c).child(word))
        .child(div().text_color(t.muted).child("by"))
        .child(div().min_w(0).truncate().text_color(t.foreground).child(u.from ?? "Agent"))
        .when(Boolean(u.at), (el) => el.child(div().flex_none().text_color(t.muted).child(since(u.at)))))
      .child(div().pl(30).text_size(15).line_height("24px").text_color(t.foreground).child(u.text ?? ""))
      .when(Boolean(u.next), (el) => el.child(div().pl(30).text_size(13).line_height("20px").text_color(t.muted).child(`Next: ${u.next}`)));
  };
  // A one-off check-in asked for in the box: when it runs, what for, and once done what it found.
  const jobCard = (j) => {
    const due = new Date(j.at), mins = Math.round((due - Date.now()) / 60000);
    const hhmm = `${String(due.getHours()).padStart(2, "0")}:${String(due.getMinutes()).padStart(2, "0")}`;
    const head = j.status === "done" ? `Checked in at ${hhmm}` : j.status === "running" ? "Checking in now…" : j.status === "missed" ? `Check-in at ${hhmm} didn't run`
      : `Check-in at ${hhmm}${mins > 0 ? ` · in ${mins < 60 ? `${mins} min` : `${Math.round(mins / 6) / 10} h`}` : " · due"}`;
    const c = j.status === "done" ? t.done : j.status === "missed" ? t.blocked : t.accent;
    const link = (id, label, on) => div().id(id).text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(on).child(label);
    return shell().px(14).pt(12).pb(14).gap(6)
      .child(h_flex().gap(8).items_center().text_size(13)
        .child(svg(ALARM).size(15).flex_none().text_color(c))
        .child(div().flex_1().min_w(0).truncate().font_weight(500).text_color(t.foreground).child(head))
        .when(Boolean(j.to?.name), (el) => el.child(div().flex_none().text_size(12.5).text_color(t.muted).child(j.to.name)))
        .when(j.status === "pending", (el) => el.child(link(`job-x-${j.id}`, "Cancel", (_e, cx) => ui.cancelJob(task, j.id, cx))))
        .when(j.status === "missed", (el) => el.child(link(`job-r-${j.id}`, "Retry", (_e, cx) => ui.retryJob(task, j.id, cx)))))
      .child(div().pl(23).text_size(13).line_height("20px").text_color(t.muted).child(`“${j.what}”`))
      .when(Boolean(j.result), (el) => el.child(div().pl(23).text_size(13.5).line_height("21px").text_color(t.foreground).child(j.result)));
  };
  const thread = task.thread ?? [], last = thread[thread.length - 1];
  const waiting = last?.from === "You" && !last.failed && Date.now() - new Date(last.at) < 15 * 60 * 1000;
  return v_flex().gap(14).mt(12).pt(28).border_t(1).border_color(t.border)
    .child(div().pb(4).text_size(15).line_height("23px").font_weight(600).text_color(t.foreground).child("Activity"))
    .child(div().pb(6).child(composer(t, task, ui)))
    .when(waiting, (el) => el.child(div().pl(26).text_size(12.5).text_color(t.dim).child(`Waiting for ${last.to ?? "an answer"}…`)))
    .when(blocks.length === 0, (el) => el.child(div().text_size(13).text_color(t.dim).child("Nothing yet.")))
    .children(blocks.map((b) => {
      const key = `${task.id}|${b.msgs ? `m${b.msgs[0]?.at}${b.msgs.length}` : b.update ? `u${b.update.at}` : b.job ? `j${b.job.id}` : `l${b.at}${b.line?.[1]}`}`;
      return appear(b.msgs ? card(b.msgs) : b.update ? updateCard(b.update) : b.job ? jobCard(b.job) : line(b), bornAt(task, key, ui));
    }));
}

// One box: type in it; who it goes to, the hint and Send sit inside, under the text.
function composer(t, task, ui) {
  const to = ui.talkTarget(task), k = ui.findAgent(task.claimed_by), live = k?.state === "live";
  const toAgent = to.kind === "agent";
  // Styled as the Activity cards (Linear's): white, 10px corners, faint border, soft shadow. On the left the avatar of
  // the empty box says what sending does: the Chief or the claiming agent acts on it.
  const hint = toAgent ? `Message ${to.name}: it works on this task and answers here… (@ to reference a task)` : "Ask the Chief to act on this task, or check in later… (@ to reference a task)";
  const empty = !ui.talkBox.value();
  const pick = (id, label, on, click) => div().id(id).h(22).px(8).rounded(11).flex().items_center().cursor_pointer().text_size(12)
    .border(1).border_color(on ? t.accent : t.border).text_color(on ? t.accent : t.muted).hover((s) => s.bg(t.hover)).on_click(click).child(label);
  // The @ picker: under the text, inside the card; ↑/↓ move, Enter or a click picks, Escape closes.
  const mention = ui.mention(), hits = mention ? ui.mentionMatches() : [], idx = Math.min(ui.mentionIdx(), Math.max(0, hits.length - 1));
  const picker = v_flex().w(360).p(4).rounded(8).border(1).border_color(t.border).bg(t.surface ?? t.background).shadow_md()
    .child(div().px(8).pt(4).pb(6).text_size(11.5).font_weight(500).text_color(t.muted).child(hits.length ? "Reference a task" : "No tasks match"))
    .children(hits.map((x, i) => h_flex().id(`mention-${x.id}`).h(30).px(8).gap(10).rounded(6).items_center().cursor_pointer()
      .when(i === idx, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => ui.pickMention(x, cx))
      .child(statusRing(t, x))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(x.title ?? x.id))
      .when(Boolean(x.project), (el) => el.child(div().flex_none().text_size(12).text_color(t.muted).child(x.project)))));
  return v_flex().relative().rounded(10).bg(t.surface ?? t.background).border(1).border_color(t.border).shadow_2xs()
    .on_key_down((e, cx) => {
      if (!mention) return;
      if (e.keystroke === "down") { ui.moveMention(1, cx); cx.stop_propagation(); }
      else if (e.keystroke === "up") { ui.moveMention(-1, cx); cx.stop_propagation(); }
      else if (e.keystroke === "escape") { ui.closeMention(cx); cx.stop_propagation(); }
    })
    .child(h_flex().w_full().px(14).pt(12).pb(10).gap(10).items_start()
      .child(div().relative().flex_1().min_w(0)
        .child(Textarea.new(ui.talkBox).w_full().text_size(15).text_color(t.foreground))
        .when(empty, (el) => el.child(div().absolute().top(1).left(0).text_size(15).line_height("22px").text_color(t.dim).child(hint))))
      .child(div().id(`talk-send-${task.id}`).size(28).flex_none().rounded(14).cursor_pointer().flex().items_center().justify_center()
        .bg(empty ? t.hover : t.accent).text_color(empty ? t.muted : "#ffffff").text_size(14).hover((s) => s.opacity(0.85))
        .tooltip(`Send to ${to.name ?? "the Chief"}`).on_click((_e, cx) => ui.talk(task, cx)).child("↑")))
    // Floats over Activity: a 1px anchor at the box's bottom-left, the picker drops down from it.
    .when(Boolean(mention), (el) => el.child(Popup.new(`mention-pop-${task.id}`, div()).absolute().bottom(0).left(14).size(1).content(picker)))
    // Who it goes to, when the claiming agent can take it too.
    .when(live, (el) => el.child(h_flex().px(14).pb(10).gap(6).items_center()
      .child(div().text_size(12).text_color(t.muted).child("Send to"))
      .child(pick(`talk-chief-${task.id}`, toAgent ? "Chief" : to.name, !toAgent, (_e, cx) => ui.setTalkTo(task, "chief", cx)))
      .child(pick(`talk-agent-${task.id}`, ui.agentName(k), toAgent, (_e, cx) => ui.setTalkTo(task, "agent", cx)))));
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
export function groupRing(t, g) { if (g === "snoozed") return svg(ALARM).size(14).flex_none().text_color(t.dim); const [c, k] = RING[g](t); return ring(c, k); }
export function statusRing(t, task) {
  if (task.phase === "attention") return ring(t.blocked ?? "#dc2626", "dot");
  if (task.phase === "rejected") return ring(t.dim, "fill");
  if (task.phase === "done") return ring(t.accent ?? "#3b82f6", "dot");
  return groupRing(t, groupOf(task));
}
// Who works on it: a small dot in the agent's state color, its name on hover.
export function claimDot(t, ui, task) {
  const k = ui.findAgent(task.claimed_by), [, c] = look(t, ui, k);
  return div().id(`cd-${task.id}`).size(7).flex_none().rounded(99).bg(c).tooltip(k ? ui.agentName(k) : (task.claimed_name ?? "Gone"));
}

// Recent first: newest added on top (the Chief appends to state.json, so a later task is a newer one); Closed by when
// it closed, most recent first.
function recent(task, list) {
  const closed = new Date(task.closed_at ?? task.rejected_at ?? "").getTime();
  return groupOf(task) === "closed" && !isNaN(closed) ? closed : list.indexOf(task);
}
