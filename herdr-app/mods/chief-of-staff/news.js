// "What's new" on the Overview: what the Chief (and project Chiefs) changed that the person hasn't seen yet. It comes
// from the `changes` in the rounds and from new or moved deadlines. An item is seen once its task is opened, or when
// it is ticked off; looking at the Overview doesn't count. Kept in this mod's localStorage under "news":
//   events: { taskId: [{ at, a, note, s }] }  s is the source { type, name }; kept here, because state.json drops old rounds
//   dates:  { "project|title": { when, at, moved } }  every deadline known, and when it was first seen or moved
//   seen:   { key: { to, at } }  key is the task id or "d:<deadline>"; news up to `to` was seen, at `at`
// Read again before every change: after a hot reload an older copy of the view can still tick.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

const DAY = 864e5, KEEP = 30 * DAY;
export const LABEL = { new: "New task", attention: "Needs attention", date: "New deadline", moved: "Deadline moved", done: "Ready to review", change: "Change to approve", closed: "Closed by the Chief", note: "Update" };
const ORDER = Object.keys(LABEL);
const ms = (x) => { const n = new Date(x ?? NaN).getTime(); return isNaN(n) ? 0 : n; };
const midnight = () => new Date().setHours(0, 0, 0, 0);
const dateKey = (d) => `${d.project ?? ""}|${String(d.title ?? "").replace(/\s*\([^)]*\)/g, "").trim().toLowerCase()}`;
const whenOf = (d) => `${d.date ?? ""} ${d.time ?? ""}`.trim();

// What a change is based on: type -> [word, what it is, icon]. The Chief writes it as `source` in a round's change
// (rules in ~/chief-of-staff/CLAUDE.md). Colored icons are drawn as they are, src-* ones in the text color.
const SOURCES = {
  doc: ["Doc", "Google Doc", "gdoc"], sheet: ["Sheet", "Google Sheet", "gsheet"], slides: ["Slides", "Google Slides", "gslides"], drive: ["Drive", "Google Drive", "gdrive"],
  mail: ["Mail", "Mail", "gmail"], chat: ["Chat", "Google Chat", "gchat"], calendar: ["Calendar", "Calendar", "gcal"], meeting: ["Meeting", "Meeting", "src-meeting"],
  github: ["GitHub", "GitHub", "src-github"], sharepoint: ["SharePoint", "SharePoint", "src-folder"], cloud: ["Cloud", "Google Cloud", "src-cloud"], things: ["Things", "Things", "src-things"],
  agent: ["Agent", "An agent's chat in Herdr", "src-agent"], you: ["Your", "Your message", "src-you"], other: ["Other", "Other source", "src-other"],
};
function sourceOf(s) {
  const type = String((typeof s === "string" ? s : s?.type) ?? "").trim().toLowerCase();
  if (!type) return null;
  const name = String(s?.name ?? "").trim();
  return SOURCES[type] ? { type, name } : { type: "other", name: name || type };
}
// Older changes have no source: read it from what was written about them, only where the text names one.
const HINTS = [["doc", /docs\.google\.com\/document|\b(?:Doc|document|outline|Charter|Target Operating Model)\b/], ["sheet", /docs\.google\.com\/spreadsheets|\bSheet\b/],
  ["slides", /docs\.google\.com\/presentation/], ["mail", /mail\.google\.com|\bGmail\b/], ["chat", /chat\.google\.com|\bGoogle Chat\b/], ["drive", /drive\.google\.com|\bDrive\b/],
  ["github", /github\.com|\bpull requests? \d|\bGitHub\b/i], ["sharepoint", /SharePoint/], ["cloud", /\bbucket\b|\bGoogle Cloud\b/], ["meeting", /\btranscript\b/i]];
function guessSource(...texts) {
  for (const x of texts) {
    const hits = HINTS.map(([type, re]) => [type, re.exec(String(x ?? ""))?.index ?? -1]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
    if (hits.length) return { type: hits[0][0], name: "" };
  }
  return null;
}

export function readNews() {
  let n = null;
  try { n = JSON.parse(localStorage.getItem("news") ?? "null"); } catch { /* start over */ }
  return n && typeof n === "object" && n.events && n.dates && n.seen ? n : null;
}
const write = (n) => localStorage.setItem("news", JSON.stringify(n));

// Takes in what the rounds and deadlines say now. The first time, today's changes count as new and every deadline as
// known. `now` is for tests.
export function takeNews(state, projectRounds, now = Date.now()) {
  if (!state) return;
  const old = readNews(), n = old ?? { since: midnight(), events: {}, dates: {}, seen: {} }, before = JSON.stringify(old);
  const from = Math.max(n.since ?? 0, now - KEEP);
  const byId = new Map((state.tasks ?? []).map((x) => [x.id, x]));
  for (const r of [...(state.rounds ?? []), ...Object.values(projectRounds ?? {}).flat()]) {
    const at = ms(r?.at);
    if (at < from) continue;
    for (const c of r.changes ?? []) {
      if (!c?.task) continue;
      // Closed after a message is the person's own doing, so not news.
      if (r.trigger === "message" && ["closed", "checked", "rejected"].includes(c.action)) continue;
      const l = (n.events[c.task] ??= []);
      const a = c.action ?? "", note = c.note ?? "", x = byId.get(c.task);
      let e = l.find((o) => o.at === at && o.a === a && o.note === note);
      if (!e) l.push(e = { at, a, note });
      // The Chief can fill in a source later, so take it again each time.
      const src = sourceOf(c.source) ?? e.s ?? guessSource(note, ...(Array.isArray(x?.notes) ? x.notes : []).filter((o) => ms(o?.at) === at).map((o) => o.text),
        ms(x?.proposed_change?.at) === at ? x.proposed_change.note : "", a === "created" ? x?.source : "");
      if (src) e.s = src;
    }
  }
  for (const id of Object.keys(n.events)) {
    n.events[id] = n.events[id].filter((e) => e.at >= from).sort((a, b) => b.at - a.at);
    if (!n.events[id].length) delete n.events[id];
  }
  if (Array.isArray(state.deadlines)) {
    const next = {};
    for (const d of state.deadlines) {
      const k = dateKey(d), was = n.dates[k], when = whenOf(d);
      // Two deadlines can share a name (a weekly meeting): the first one counts.
      if (next[k]) continue;
      next[k] = !was ? { when, at: old ? now : 0 } : was.when === when ? was : { when, at: now, moved: true };
    }
    n.dates = next;
  }
  for (const [k, s] of Object.entries(n.seen)) if (s.at < now - KEEP) delete n.seen[k];
  if (JSON.stringify(n) !== before) write(n);
}

// One item per task or deadline: { key, kind, title, note, source, project, at, task?, deadline? }, unseen only.
export function newsItems(state, today) {
  const n = readNews();
  if (!n || !state) return [];
  const out = [];
  const add = (key, at, make) => {
    const s = n.seen[key], seen = Boolean(s && at <= s.to);
    if (!seen) out.push({ key, at, ...make(s?.to ?? 0) });
  };
  for (const x of state.tasks ?? []) {
    const l = n.events[x.id];
    if (!l?.length) continue;
    const closed = ["checked", "rejected"].includes(x.phase);
    if (closed && !l.some((e) => ["closed", "checked"].includes(e.a))) continue;
    add(x.id, l[0].at, (to) => {
      const fresh = l.filter((e) => e.at > to), has = (...a) => fresh.find((e) => a.includes(e.a));
      const pick = closed ? ["closed", has("closed", "checked")]
        : has("created") ? ["new", has("created")]
        : x.phase === "attention" && has("attention") ? ["attention", has("attention")]
        : x.phase === "done" && has("done") ? ["done", has("done")]
        : x.proposed_change && has("proposed change") ? ["change", has("proposed change")]
        : ["note", fresh[0]];
      const e = pick[1] ?? fresh[0];
      return { kind: pick[0], title: x.title ?? x.id, note: e.note, source: e.s ?? null, project: x.project ?? "", task: x };
    });
  }
  const used = new Set();
  for (const d of state.deadlines ?? []) {
    const k = dateKey(d), e = n.dates[k];
    if (!e?.at || used.has(k) || String(d.date ?? "") < today) continue;
    used.add(k);
    add(`d:${k}`, e.at, () => ({ kind: e.moved ? "moved" : "date", title: d.title ?? "", source: sourceOf(d.source), project: d.project ?? "", deadline: d }));
  }
  // Small updates to a snoozed task wait until it wakes.
  return out.filter((i) => !(i.kind === "note" && i.task?.snoozed_until && ms(i.task.snoozed_until) > Date.now()))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.at - a.at);
}

// Marks items as seen; gives back what undoNews needs.
export function markSeen(items) {
  const n = readNews(), undo = {};
  for (const i of items) if (n) { undo[i.key] = n.seen[i.key] ?? null; n.seen[i.key] = { to: i.at, at: Date.now() }; }
  if (Object.keys(undo).length) write(n);
  return undo;
}
export function undoSeen(undo) {
  const n = readNews();
  if (!n) return;
  for (const [k, v] of Object.entries(undo ?? {})) if (v) n.seen[k] = v; else delete n.seen[k];
  write(n);
}

// Called on every draw: a task that was just opened, in Tasks or Projects, counts as seen. Only the moment it opens,
// so news that comes in while a task stays open on screen is still shown.
export function seeOpened(view) {
  const id = view.tab === "tasks" ? view.taskSel : view.tab === "projects" ? view.projTask : null;
  const now = id ? `${view.tab}:${id}` : null;
  if (now === view.newsOpen) return;
  view.newsOpen = now;
  const l = id && readNews()?.events[id];
  if (l?.length) markSeen([{ key: id, at: l[0].at }]);
}

export function newsBlock(view, t, items, ui) {
  const fresh = items, all = view.newsAll, shown = all ? fresh : fresh.slice(0, 5);
  const clock = (at) => { const d = new Date(at); return at >= midnight() ? ui.hhmm(d) : at >= midnight() - DAY ? `Yesterday ${ui.hhmm(d)}` : ui.until(d); };
  const link = (id, label, on) => div().id(id).flex_none().cursor_pointer().text_size(13).text_color(t.muted)
    .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { on(cx); cx.notify(); }).child(label);
  const row = (i) => {
    const note = i.deadline ? [ui.day(i.deadline.date), i.deadline.time].filter(Boolean).join(", ") : i.note;
    // "Doc update" for an update; anything else keeps its label, with the source after it. Its icon comes first.
    const src = i.source && SOURCES[i.source.type], tone = t.foreground;
    const word = src && (i.source.type === "you" ? "Your message" : i.source.type === "other" ? i.source.name || src[0] : src[0]);
    const label = i.kind === "note" && src && i.source.type !== "other" ? `${src[0]} update` : LABEL[i.kind];
    const extra = src && label === LABEL[i.kind] ? word : null;
    const bit = (text) => [div().flex_none().text_color(t.dim).child("·"), div().flex_none().max_w(180).truncate().text_color(tone).child(text)];
    return h_flex().id(`news-${i.key}`).mx(-8).px(8).py(7).gap(12).items_start().rounded(8).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.newsUndo = null; markSeen([i]); ui.open(i, cx); cx.notify(); })
      .child(div().size(7).flex_none().mt(7).rounded(4).bg(t.accent))
      .child(v_flex().flex_1().min_w(0)
        .child(div().w_full().truncate().text_size(14.5).line_height("21px").font_weight(500).text_color(t.foreground).child(i.title))
        .child(h_flex().w_full().min_w(0).gap(5).text_size(13).line_height("19px")
          .when(Boolean(src), (el) => el.child(div().id(`news-src-${i.key}`).flex_none().h(19).pr(2).flex().items_center().tooltip([i.source.name, src[1]].filter(Boolean).join(", "))
            .child(src[2].startsWith("src-") ? svg(`mods/chief-of-staff/icons/${src[2]}.svg`).size(13).text_color(t.muted) : image(`mods/chief-of-staff/icons/${src[2]}.svg`).w(13).h(13))))
          .child(div().flex_none().font_weight(500).text_color(tone).child(label))
          .when(Boolean(extra), (el) => el.children(bit(extra)))
          .when(Boolean(note), (el) => el.child(div().flex_none().text_color(t.dim).child("·")).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(note)))))
      .child(div().flex_none().text_size(12.5).line_height("21px").text_color(t.dim).child([i.project, clock(i.at)].filter(Boolean).join(", ")))
      .child(div().id(`news-ok-${i.key}`).size(22).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer()
        .hover((s) => s.bg(t.border)).tooltip("Mark as seen")
        .on_click((_e, cx) => { cx.stop_propagation(); view.newsUndo = markSeen([i]); cx.notify(); })
        .child(svg("mods/chief-of-staff/check.svg").size(14).text_color(t.dim)));
  };
  return v_flex().pt(22).mt(22).border_t(1).border_color(t.border)
    .child(h_flex().pb(6).gap(12).items_center()
      .child(div().text_size(13).font_weight(500).text_color(t.foreground).child("What's new"))
      .when(fresh.length > 0, (el) => el.child(div().text_size(13).text_color(t.muted).child(String(fresh.length))))
      .child(div().flex_1())
      .when(Boolean(view.newsUndo), (el) => el.child(link("news-undo", "Undo", () => { undoSeen(view.newsUndo); view.newsUndo = null; })))
      .when(fresh.length > 0, (el) => el.child(link("news-all", "Mark all as seen", () => { view.newsUndo = markSeen(fresh); view.newsAll = false; }))))
    .when(!fresh.length, (el) => el.child(h_flex().h(28).gap(8).items_center()
      .child(svg("mods/chief-of-staff/check.svg").size(14).text_color(t.done)).child(div().text_size(13.5).text_color(t.muted).child("You're up to date"))))
    .children(shown.map(row))
    .when(fresh.length > 5, (el) => el.child(h_flex().h(28).items_center()
      .child(link("news-more", all ? "Show less" : `${fresh.length - 5} more`, () => { view.newsAll = !all; }))));
}
