// A worker opened from the Threads tree: its terminal in a dialog, with Peek's bar on top and a sidebar on the
// right (this mod again, props.workerPanel = the worker's address). The sidebar shows the worker's status label,
// its Ranch outcome card (what it needs from you), and what its lead knows: the session summary and tasks.
// Data: the terminal's labels (ranch.outcome, ranch.cue) and the worker's Ranch store
// (~/.herdr/ranch/tasks/terminals/<address>.json, pointing at sessions/<id>.json).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { openOverlay, readTextFile, home, appHome, exec, terminals, panes, theme, props } from "herdr";
import { alpha } from "./color.js";
import { ago } from "./row-model.js";

// A worker's status label: what it's doing or what it needs, for its row and its peek.
export function workerLook(k, t) {
  const st = k?.status === "error" ? "blocked" : k?.status;
  const out = k?.labels?.["ranch.outcome"];
  if (st === "working") return { word: "working", color: t.working, icon: "running" };
  if (st === "blocked" || out === "input") return { word: "needs you", color: t.inputColor ?? t.blocked, icon: "hand" };
  if (out === "blocked") return { word: "blocked", color: t.blocked, icon: "pause" };
  if (out === "pending") return { word: "waiting", color: t.accent ?? t.working, icon: "alarm-clock" };
  if (out === "done" || st === "done") return { word: "done", color: t.done, icon: "circle-check" };
  return { word: "idle", color: t.dim ?? t.muted, icon: "clock" };
}

export function chip(look, size = 10.5) {
  return div().flex_none().px(6).py(1).rounded(99).text_size(size).font_weight(600)
    .bg(alpha(look.color, "1f")).text_color(look.color).child(look.word);
}

export function openWorkerPeek(address) {
  // A share of the window: most of it, with the inbox still in view at the edges.
  openOverlay({ kind: "dialog", width: 0.86, height: 0.86, layout: {
    type: "column", divider: { width: 1, color: "border" }, children: [
      { type: "block", size: { px: 36 }, content: { mod: "peek", props: { terminal: address } } },
      { type: "row", divider: { width: 1, color: "border" }, children: [
        { type: "block", content: { terminal: address } },
        { type: "block", size: { px: 320 }, content: { mod: "focus-inbox", props: { workerPanel: address } } },
      ] },
    ] } });
}

async function readStore(address) {
  const dir = `${home()}/.herdr/ranch/tasks`;
  const pointer = JSON.parse(await readTextFile(`${dir}/terminals/${address}.json`));
  if (!pointer?.session) return pointer;
  try { return JSON.parse(await readTextFile(`${dir}/sessions/${pointer.session}.json`)); } catch { return pointer; }
}

// h:mm AM/PM, as the agents write their times.
function clock(ms) {
  const d = new Date(ms), h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
const seconds = (s) => (/(\d+)h/.exec(s)?.[1] ?? 0) * 3600 + (/(\d+)m/.exec(s)?.[1] ?? 0) * 60 + Number(/(\d+)s/.exec(s)?.[1] ?? 0);
const span = (n) => (n >= 3600 ? `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m` : n >= 60 ? `${Math.floor(n / 60)}m ${n % 60}s` : `${n}s`);
const plain = (s) => String(s ?? "").replace(/<\/?pasted_content[^>]*>/g, " ").replace(/<\/?hc[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// The worker's story from its own screen history (`hc read`): the lead's messages, stops, what it sent, and each
// turn's end ("✻ Baked for 3m 17s · done 2:12 PM").
async function readEvents(address) {
  const r = await exec("hc", ["read", address, "--lines", "3000"]);
  const text = typeof r === "string" ? r : r?.stdout ?? "";
  const events = [];
  const push = (e) => { const last = events[events.length - 1]; if (!(last && last.kind === e.kind && last.title === e.title && last.sub === e.sub)) events.push(e); };
  for (const line of text.split("\n")) {
    let m;
    if ((m = /^\s*[❯>›]\s*<hc from="([^"]+)">\s*(.*)$/.exec(line))) push({ kind: "lead", title: "Message from the lead", sub: cut(plain(m[2]), 90) });
    else if (/^\s*[∷⎿]\s*Interrupted/.test(line)) push({ kind: "stop", title: "Stopped" });
    else if ((m = /\bhc send\s+(?:--\S+\s+)*([\w/-]+)/.exec(line)) && /Bash\(|[⏺●]/.test(line)) push({ kind: "sent", title: `Sent a message to ${m[1]}` });
    else if ((m = /\bfor ((?:\d+h )?(?:\d+m )?\d+s) · done (\d{1,2}:\d{2}(?: [AP]M)?)/.exec(line))) push({ kind: "turn", title: "Finished a turn", time: m[2], dur: m[1] });
  }
  return events.slice(-14);
}

// A Claude Code worker's own transcript (~/.claude/projects/*/<session>.jsonl), read by transcript-events.py (files
// pass 1 MiB, the mod's read limit): every message and tool call with its time, so the timeline survives the screen
// being cleared or reflowed.
async function readTranscript(session, names) {
  const r = await exec("python3", ["-I", `${appHome()}/mods/focus-inbox/transcript-events.py`, session], { timeout: 15000 });
  if (r?.code !== 0) return null;
  const who = (a) => names[a] ?? a;
  return JSON.parse(r.stdout || "[]").map((e) => {
    const ms = Date.parse(e.ts ?? "") || null;
    if (e.kind === "lead") return { ms, kind: "lead", title: `Message from ${who(e.from)}`, sub: cut(plain(e.text), 90) };
    if (e.kind === "you") return { ms, kind: "you", title: "Message from you", sub: cut(plain(e.text), 90) };
    if (e.kind === "stop") return { ms, kind: "stop", title: "Stopped" };
    if (e.kind === "task") return { ms, kind: "task", title: "Completed a task", sub: cut(e.text, 90) };
    if (e.kind === "sent") return { ms, kind: "sent", title: `Sent a message to ${who(e.to)}` };
    if (e.kind === "turn") return { ms, kind: "turn", title: "Finished a turn", dur: span(e.secs), secs: e.secs };
    return null;
  }).filter(Boolean).slice(-20);
}

export function initWorkerPanel(view, cx) {
  view.worker = { store: null, at: 0, events: [] };
  const load = (cx) => cx.spawn(async (cx) => {
    const address = props().workerPanel;
    let events = view.worker.events, store = view.worker.store;
    try { store = await readStore(address); } catch {}
    try {
      const k = terminals().find((x) => x.address === address), session = store?.agent?.session ?? store?.session;
      const names = {};
      for (const x of terminals()) { const p = panes().find((q) => q.terminal === x.address); names[x.address] = x.name || p?.name || p?.title || x.address; }
      events = (session && /claude/.test(store?.agent?.app ?? "") ? await readTranscript(session, names) : null) ?? await readEvents(address);
    } catch {}
    view.worker = { store, at: Date.now(), events };
    cx.notify();
  });
  load(cx);
  cx.timer.every(3000, load);
}

export function workerPanelView(view) {
  const t = theme(), addr = props()?.workerPanel, now = Date.now();
  const all = terminals(), k = all.find((x) => x.address === addr);
  const look = workerLook(k, t), store = view.worker?.store, session = store?.session ?? {};
  const o = session.outcome?.state ? session.outcome : null;
  const icon = (path, size, color) => svg(path.includes("/") ? path : `mods/focus-inbox/icons/${path}.svg`).size(size).flex_none().text_color(color);
  const heading = (s) => div().text_size(14.5).font_family("Helvetica Neue").font_weight(600).text_color(t.foreground).child(s);
  const section = (iconPath, title, right) => h_flex().gap(10).items_center().min_w(0)
    .child(icon(iconPath, 15, t.foreground)).child(heading(title)).child(div().flex_1())
    .when(Boolean(right), (el) => el.child(div().flex_none().text_size(13).text_color(t.muted).child(right)));
  const divider = () => div().h(1).flex_none().bg(t.border).my(16);
  const events = view.worker?.events ?? [];

  // Header, as the Session panel's: icon, name, status label, address.
  const header = h_flex().flex_none().gap(10).items_center().px(18).py(14).border_b_1().border_color(t.border)
    .child(div().flex_none().text_size(18).text_color("#d97757").child("✳"))
    .child(div().flex_1().min_w(0).truncate().text_size(16).font_family("Helvetica Neue").font_weight(600).child(k?.labels?.["worker.title"] || k?.name || session.title || addr || "Worker"))
    .child(chip(look, 11))
    .child(div().flex_none().text_size(12.5).text_color(t.muted).child(addr ?? ""));

  const body = v_flex().px(20).pt(16).pb(24).min_w(0);
  // Details: who started it, what it runs as, when it ran.
  const lead = k?.parent ? all.find((x) => x.address === k.parent) : null;
  const leadPane = lead ? panes().find((p) => p.terminal === lead.address) : null;
  const leadName = lead ? lead.name || leadPane?.name || leadPane?.title || lead.address : null;
  const argv = (k?.argv ?? []).join(" ");
  const model = /--model[ =](\S+)/.exec(argv)?.[1];
  const readOnly = /--permission-mode[ =]plan\b/.test(argv);
  const agent = [k?.program?.name || k?.template || "Agent", model, readOnly && "read-only"].filter(Boolean).join(" · ");
  const worked = events.filter((e) => e.dur).reduce((n, e) => n + (e.secs ?? seconds(e.dur)), 0);
  const lastMs = Math.max(0, o?.at ?? 0, ...events.map((e) => e.ms ?? 0));
  const startMs = k?.created_ms, endMs = k?.finished_ms ?? (look.word === "working" ? null : lastMs || k?.status_ms);
  const from = startMs ? clock(startMs) : "", to = endMs ? clock(endMs) : "now";
  const sameHalf = endMs && from.slice(-2) === to.slice(-2);
  const ran = startMs ? `${sameHalf ? from.slice(0, -3) : from}–${to}${worked ? ` · ${span(worked)} work` : ""}` : null;
  const row = (iconPath, key, value) => h_flex().gap(6).py(4).items_center().min_w(0).text_size(13.5)
    .child(icon(iconPath, 15, t.muted)).child(div().w(64).flex_none().text_color(t.muted).child(key))
    .child(div().flex_1().min_w(0).truncate().child(value));
  if (leadName) body.child(row("corner-down-right", "Lead", leadName));
  body.child(row("mods/focus-session/bot.svg", "Agent", agent));
  if (ran) body.child(row("mods/focus-session/history.svg", "Ran", ran));

  // The actionable card, right under Ran: what it's on, or what it needs.
  const tasks = Array.isArray(store?.tasks) ? store.tasks : [];
  const current = tasks.find((x) => x.status === "in_progress");
  const card = (color, iconName, title, text, next, foot) => h_flex().mt(16).items_start().gap(9).p(13).rounded(9).bg(alpha(color, "14"))
    .child(div().mt(1).child(icon(iconName, 17, color)))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().text_size(14.5).font_family("Helvetica Neue").font_weight(600).text_color(color).child(title))
      .when(Boolean(text), (el) => el.child(div().text_size(13.5).text_color(t.foreground).child(text)))
      .when(Boolean(next), (el) => el.child(div().mt(2).text_size(12.5).text_color(t.muted).child(next)))
      .when(Boolean(foot), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(foot))));
  if (look.word === "working") body.child(card(t.working, "running", "Working", current?.active_form || current?.title || "On its task", null, null));
  else if (o) {
    const oc = workerLook({ status: "idle", labels: { "ranch.outcome": o.state } }, t);
    const next = o.next && !/^none\.?$/i.test(o.next.trim()) ? "Next: " + o.next : null;
    body.child(card(oc.color, oc.icon, o.cue || oc.word, o.text, next, o.at != null ? `${ago(o.at, now)} ago · Ranch` : null));
  } else body.child(div().mt(16).p(13).rounded(9).bg(t.hover).text_size(13).text_color(t.muted).child(view.worker?.at ? "No outcome reported yet." : "Reading its status…"));

  // Timeline: started (with the brief), then what its screen shows, then its report.
  body.child(divider()).child(section("spark", "Timeline", null));
  const brief = cut(plain(session.first_prompt), 110);
  // The brief is the lead's first message: shown once, on the start.
  const rest = events[0]?.kind === "lead" && brief && brief.startsWith(String(events[0].sub ?? "").replace(/…$/, "").slice(0, 40)) ? events.slice(1) : events;
  let items = [{ kind: "start", ms: startMs, title: leadName ? `Started by ${leadName}` : "Started", sub: brief ? `Brief: ${brief}` : null }, ...rest];
  if (o?.at && look.word !== "working") items.push({ kind: "outcome", ms: o.at, title: `Reported: ${o.cue || o.state}` });
  if (k?.finished_ms) items.push({ kind: "end", ms: k.finished_ms, title: "Ended" });
  // With a time on each (the transcript), in time order; screen-read events keep their own order.
  if (items.every((e) => e.ms)) items = items.map((e, i) => ({ ...e, i })).sort((a, b) => a.ms - b.ms || a.i - b.i);
  items = items.map((e) => ({ ...e, time: e.time ?? (e.ms ? clock(e.ms) : null) }));
  const tone = { start: t.working, lead: t.working, you: t.accent ?? t.working, task: t.done, sent: t.done, turn: t.done, outcome: t.done, stop: t.inputColor, end: t.dim };
  const line = v_flex().mt(10).ml(4).pl(16).border_l_1().border_color(t.border);
  for (const e of items) {
    const sub = e.kind === "turn" ? `${e.dur} of work` : e.sub;
    line.child(v_flex().relative().pb(10).min_w(0)
      .child(div().absolute().left(-21).top(4).size(9).rounded_full().border_2().border_color(tone[e.kind] ?? t.dim).bg(t.background))
      .child(h_flex().gap(8).items_start().min_w(0)
        .child(div().flex_1().min_w(0).text_size(13).child(e.title))
        .when(Boolean(e.time), (el) => el.child(div().flex_none().mt(1).text_size(11.5).text_color(t.dim).child(e.time))))
      .when(Boolean(sub), (el) => el.child(div().mt(1).text_size(12.5).text_color(t.muted).child(sub))));
  }
  body.child(line);

  // Tasks, as the Session panel's.
  if (tasks.length) {
    const done = tasks.filter((x) => x.status === "completed").length;
    body.child(divider()).child(section("mods/focus-session/tasks.svg", "Tasks", `${done}/${tasks.length} complete`))
      .child(h_flex().mt(10).mb(6).h(3).rounded(2).bg(t.border).child(div().h(3).rounded(2).bg(done === tasks.length ? t.done : t.working).w(`${Math.round((done / tasks.length) * 100)}%`)));
    for (const x of tasks.slice(-6)) {
      const st = x.status === "completed" ? ["check", t.done] : x.status === "in_progress" ? ["running", t.working] : ["clock", t.dim];
      body.child(h_flex().gap(9).items_start().py(4).min_w(0)
        .child(div().mt(2).child(icon(st[0], 13, st[1])))
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(x.status === "completed" ? t.foreground : t.foreground).child(x.title || x.subject || "")));
    }
  }
  return v_flex().id("worker-panel").size_full().min_h(0).bg(t.background).text_color(t.foreground)
    .child(header).child(div().id("worker-panel-body").flex_1().min_h(0).overflow_y_scroll().child(body));
}
