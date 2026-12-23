// Chief of Staff: a dashboard tab. It shows what the Chief of Staff agent (a Claude Code terminal named
// "chief-of-staff", working in ~/chief-of-staff) wrote to ~/chief-of-staff/state.json: updates, tasks, projects and
// deadlines. Two kinds of clicks:
// - Metadata, written to state.json here and now, as the Inbox snoozes and settles agents: Later (snooze until a
//   time), Reject, Wake. The agent reads it on its next round and respects it (see ~/chief-of-staff/CLAUDE.md).
// - Work, sent to the agent with hc send: approve, edit, refresh. The agent does it.
// The Inbox draws the Chief as its own strip (focus-inbox/chief-strip.js) from shared "chief-of-staff.summary".
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { readTextFile, writeTextFile, home, exec, terminals, panes, theme, run, shared, setShared, notify, focused, layout } from "herdr";
import { tasksView, waitingTasks, snoozedNow } from "./tasks.js";
import { presets } from "./snooze-presets.js";
import { historyView } from "./history.js";

const NAME = "chief-of-staff";
const DIR = () => `${home()}/chief-of-staff`;
const ROUND_EVERY = 60 * 60 * 1000;
// Where a new agent for a task starts: the first of these folders that has a subfolder named after the task's project.
const PROJECT_ROOTS = () => [`${home()}/ML6/projects`, `${home()}/projects`, `${home()}/code`];
const KIND = { meeting: ["Meeting", "accent"], "needs-you": ["Needs you", "warn"], deadline: ["Deadline", "blocked"], info: ["Info", "muted"] };
const PROJECT = { "needs-you": ["needs you", "warn"], working: ["working", "working"], quiet: ["quiet", "muted"], done: ["done", "done"] };

const tint = (c, a = "1f") => (/^#[0-9a-f]{6}$/i.test(c) ? c + a : c);
const color = (t, k) => ({ warn: t.inputColor ?? "#b85d00", accent: t.accent, blocked: t.blocked, working: t.working, done: t.done, muted: t.muted }[k] ?? t.muted);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hhmm = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`; };
const dayOf = (d) => {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const at = new Date(d); at.setHours(12, 0, 0, 0);
  const diff = Math.round((at - today) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
const day = (s) => { const d = new Date(`${s}T12:00:00`); return isNaN(d) ? s : dayOf(d); };
export const until = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : `${dayOf(d)} ${hhmm(iso)}`; };
const agent = () => terminals().find((k) => k.name === NAME && k.state !== "dead" && k.state !== "exited");
const myPane = () => panes().find((p) => p.mod === NAME);
const findNode = (n, id) => n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? findNode(c, id), null);
// "3:00 PM" -> "15:00", so deadlines on one day sort by time.
const t24 = (x) => { const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(x ?? ""); if (!m) return "00:00"; let h = Number(m[1]) % 12; if (!m[3] || /pm/i.test(m[3])) h += m[3] ? 12 : Number(m[1]) - h; return `${String(h).padStart(2, "0")}:${m[2]}`; };
const waits = (u) => u.kind === "meeting" || u.kind === "needs-you";
// Agents a task can be claimed by: live agent terminals other than the Chief itself, named as the sidebar names them.
export function agentName(k) {
  if (!k) return null;
  const pane = panes().find((p) => p.terminal === k.address);
  return k.labels?.["worker.title"] || pane?.name || k.name || pane?.title || k.address;
}
const runningAgents = () => terminals().filter((k) => k.name !== NAME && k.state === "live" && (k.status != null || k.program?.agent));
const findAgent = (ref) => terminals().find((k) => k.address === ref || k.name === ref);

export default class ChiefOfStaff extends View {
  init(_props, cx) {
    this.state = null;
    this.raw = null;
    this.error = null;
    this.busy = null;
    this.open = {};
    this.tab = ["tasks", "history"].includes(localStorage.getItem("tab")) ? localStorage.getItem("tab") : "overview";
    this.taskSel = null;
    this.showClosed = false;
    this.showSnoozed = false;
    this.snoozing = null; // { kind: "tasks" | "updates", id }: the Later menu is open for it
    this.popFor = null;   // which floating menu is open (··· or Claimed by), as "more-<id>" / "claim-<id>"
    this.popKeys = cx.focus_handle();
    this.metaFor = null;  // task id whose Meta feedback box is open
    this.metaTo = localStorage.getItem("metaTo") === "chief" ? "chief" : "setup";
    this.metaInput = InputState.new({ placeholder: "What should change about this task, its wording, or how the Chief handles tasks like it?" });
    this.metaInput.on("submit", (_e, cx) => this.sendMeta(cx));
    this.thingsInput = InputState.new({ placeholder: "e.g. put it under AI-gateways, deadline Friday, call it …" });
    this.thingsEdit = null; // task id whose Things Edit box is open (the method that sends is sendThingsEdit)
    this.thingsInput.on("submit", (_e, cx) => { const task = (this.state?.tasks ?? []).find((x) => x.id === this.thingsEdit); if (task) this.sendThingsEdit(task, cx); });
    try { this.hidden = new Set(JSON.parse(localStorage.getItem("hidden") ?? "[]")); } catch { this.hidden = new Set(); }
    this.load(cx);
    cx.timer.every(3000, (cx) => this.load(cx));
    cx.timer.every(250, () => this.panel());
    // A snooze ends by itself: redraw each minute so woken items come back.
    cx.timer.every(60 * 1000, (cx) => {
      this.report();
      cx.notify();
      const last = Number(localStorage.getItem("lastRound") ?? 0), k = agent();
      // Scheduled rounds only on workdays (Monday to Friday) between 8 AM and 5 PM; Refresh still works any time.
      const now = new Date(), workday = ![0, 6].includes(now.getDay()) && now.getHours() >= 8 && now.getHours() < 17;
      if (workday && k && k.status !== "working" && Date.now() - last > ROUND_EVERY) this.round(cx, true);
    });
  }

  // The right panel (layout node "session-panel") keeps its own state in this tab: hiding it here leaves agent tabs as
  // they were, and the other way round.
  panel() {
    const p = myPane(), f = focused();
    if (!p) return;
    const here = f?.tab === p.tab, node = findNode(layout(), "session-panel");
    if (!node) return;
    const open = !node.hidden && (node.size?.px ?? 340) > 1;
    const set = (want) => { if (want !== open) { run(want ? "layout.show" : "layout.hide", { id: "session-panel" }); setShared("pane-right", want); } };
    if (here && !this.inTab) { localStorage.setItem("panelAgents", String(open)); set(localStorage.getItem("panelChief") === "true"); }
    else if (!here && this.inTab) { localStorage.setItem("panelChief", String(open)); set(localStorage.getItem("panelAgents") !== "false"); }
    else if (here) localStorage.setItem("panelChief", String(open));
    this.inTab = here;
  }

  load(cx) {
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${DIR()}/state.json`);
      if (text === this.raw) return this.report();
      this.raw = text;
      if (text == null) { this.state = null; this.error = "missing"; }
      else try { this.state = JSON.parse(text); this.error = null; } catch { this.error = "unreadable"; }
      this.report();
      cx.notify();
    });
  }

  // What the Inbox strip shows: counts of what waits, and one line (the next deadline, else the summary).
  report() {
    const p = myPane();
    if (p) {
      const pins = shared("t3.pins") ?? [], me = `pane:${p.pane}`;
      if (pins.includes(me)) setShared("t3.pins", pins.filter((x) => x !== me));
    }
    const updates = this.visible().filter(waits).length;
    const soon = [...(this.state?.deadlines ?? [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .find((x) => new Date(`${x.date}T23:59:00`) >= new Date());
    const line = soon ? `${day(soon.date)}${soon.time ? " " + soon.time : ""}: ${soon.title}` : (this.state?.summary ?? "").split(". ")[0];
    const summary = { updates, tasks: waitingTasks(this.state?.tasks), line, agent: Boolean(agent()) };
    if (JSON.stringify(summary) !== JSON.stringify(shared(`${NAME}.summary`))) setShared(`${NAME}.summary`, summary);
  }

  visible() {
    return (this.state?.updates ?? []).filter((u) => !this.hidden.has(u.id) && !snoozedNow(u));
  }

  hide(id) {
    this.hidden.add(id);
    localStorage.setItem("hidden", JSON.stringify([...this.hidden].slice(-200)));
  }

  // Changes one task or update in state.json now. Refused (and said) if the agent wrote the file meanwhile.
  patch(kind, id, change, cx) {
    cx.spawn(async (cx) => {
      const path = `${DIR()}/state.json`, before = await readTextFile(path);
      let data;
      try { data = JSON.parse(before ?? ""); } catch { return notify({ title: "Couldn't read state.json", level: "warning" }); }
      const it = (data[kind] ?? []).find((x) => x.id === id);
      if (!it) return;
      change(it);
      try { await writeTextFile(path, JSON.stringify(data, null, 2) + "\n", before); }
      catch { return notify({ title: "Not saved", body: "The Chief just wrote state.json. Try again.", level: "warning" }); }
      this.load(cx);
    });
  }

  snooze(kind, id, at, cx) {
    this.snoozing = null;
    this.patch(kind, id, (it) => { it.snoozed_until = new Date(at).toISOString(); }, cx);
    cx.notify();
  }

  wake(kind, id, cx) {
    this.patch(kind, id, (it) => { delete it.snoozed_until; }, cx);
  }

  reject(task, cx) {
    this.patch("tasks", task.id, (it) => { it.phase = "rejected"; it.rejected_at = new Date().toISOString(); delete it.snoozed_until; }, cx);
  }

  // Claimed by: which running agent works on this task. Metadata, written here; the Chief may set it too.
  link(task, k, cx) {
    this.popFor = null;
    this.patch("tasks", task.id, (it) => { if (k) { it.claimed_by = k.address; it.claimed_name = agentName(k); } else { delete it.claimed_by; delete it.claimed_name; } }, cx);
    cx.notify();
  }

  openAgent(ref) {
    const k = findAgent(ref);
    if (!k) return notify({ title: "That agent is gone", level: "warning" });
    if (panes().some((p) => p.terminal === k.address)) run("agent.focus", { terminal: k.address });
    else run(`focus-inbox.peek-worker:${k.address}`);
  }

  // Edit: a new agent in its own tab, given the task, that asks what to change and writes it into state.json.
  edit(task, cx) {
    const claimed = findAgent(task.claimed_by);
    const brief = [
      `You are editing one task of the Chief of Staff, nothing else. Don't run rounds and don't send any mail or message to people.`,
      `The task, id "${task.id}", in ${DIR()}/state.json (field tasks):`,
      JSON.stringify(task, null, 2),
      `First ask me what to change. Then apply it to this task only: re-read state.json right before you write it, change only this task, keep every other task and field as it is (snoozed_until, rejected, claimed_by included), and keep the file valid JSON. Show me the result in a few lines.`,
      claimed ? `This task is claimed by the agent "${agentName(claimed)}" (${claimed.address}). If a change matters for its work, offer to tell it with hc send ${claimed.address} "...".` : ``,
    ].filter(Boolean).join("\n\n");
    this.spawnClaiming(task, `Edit: ${String(task.title ?? task.id).slice(0, 40)}`, DIR(), brief, cx);
  }

  // Starts an agent in its own tab and claims the task for it. tab.new doesn't say which terminal it made: watch for the
  // new one in that folder (up to 10 s), then write claimed_by. extra(it) may change more of the task in the same write.
  spawnClaiming(task, name, folder, brief, cx, extra = null) {
    const before = new Set(terminals().map((k) => k.address)), started = Date.now();
    run("tab.new", { name, folder, argv: ["claude"], task: brief });
    cx.spawn(async (cx) => {
      const wait = (ms) => new Promise((res) => cx.timer.after(ms, () => res(undefined)));
      while (Date.now() - started < 10000) {
        await wait(300);
        const k = terminals().find((x) => !before.has(x.address) && x.name !== NAME && ((x.cwd ?? "").replace(/\/$/, "") === folder || (x.argv?.[0] === "claude" && (x.created_ms ?? 0) >= started - 1000)));
        if (k) return this.patch("tasks", task.id, (it) => { it.claimed_by = k.address; it.claimed_name = name; extra?.(it); }, cx);
      }
      notify({ title: "Agent started", body: "Couldn't find it to claim the task; link it by hand.", level: "warning" });
    });
  }

  // Approve, three ways. A new agent: in the project's folder when there is one, told to carry the task out.
  approveNew(task, cx) {
    const file = `${DIR()}/state.json`;
    const brief = [
      `The person approved this task from the Chief of Staff dashboard. Carry it out.`,
      task.kind === "mail" ? `It is a mail: create a Gmail draft only, never send it. Tell me when the draft is there.` : ``,
      `The task (id "${task.id}"):`, JSON.stringify({ title: task.title, why: task.why, owner: task.owner, project: task.project, source: task.source, due: task.due, mail: task.mail }, null, 2),
      this.thingsText(task),
      `When it is done, set this task's phase to "done" in ${file}: re-read the file right before writing, change only this task, keep every other task and field. If you get stuck or need a decision, ask me.`,
    ].filter(Boolean).join("\n\n");
    const name = String(task.title ?? task.id).slice(0, 40);
    cx.spawn(async (cx) => {
      let folder = DIR();
      for (const root of task.project ? PROJECT_ROOTS() : []) {
        if ((await exec("test", ["-d", `${root}/${task.project}`])).code === 0) { folder = `${root}/${task.project}`; break; }
      }
      this.spawnClaiming(task, name, folder, brief, cx, (it) => { it.phase = "approved"; delete it.snoozed_until; });
    });
  }

  // An agent that runs already: it claims the task and gets the approval.
  approveTo(task, k, cx) {
    this.patch("tasks", task.id, (it) => { it.claimed_by = k.address; it.claimed_name = agentName(k); }, cx);
    this.toClaimer(task, { do: "send", text: `approve-task ${task.id}`, label: "Approve" }, k, cx);
  }

  // Things, opt-in: the box is a flag on the task (metadata, written here). Nothing is sent when you tick it: on
  // submission (Approve, any route, or Mark as done) the agent's message carries thingsText, saying what to do in Things.
  thingsOptIn(task, cx) {
    this.patch("tasks", task.id, (it) => { if (it.things) it.things.opt_in = !it.things.opt_in; }, cx);
    cx.notify();
  }

  thingsText(task, now = false) {
    const x = task.things;
    if (!(x?.opt_in || now) || x.status === "added") return "";
    const file = `${DIR()}/state.json`;
    const how = {
      "add-project": `create a new Things project "${x.title}" in the area "${x.area ?? ""}"${(x.todos ?? []).length ? `, with these to-dos: ${x.todos.join("; ")}` : ""}.`,
      "link-project": `don't create anything in Things: in ${file}, set "things_project": "${x.project ?? ""}" on the entry "${x.chief_project ?? task.project ?? ""}" in projects.`,
    }[x.op] ?? `create a Things to-do "${x.title ?? task.title}" in ${x.project ? `the project "${x.project}"` : `the area "${x.area ?? ""}"`}.`;
    const extra = [x.notes && `Notes: ${x.notes}`, x.when && `When: ${x.when}`, x.deadline && `Deadline: ${x.deadline}`,
      (x.tags ?? []).length && `Tags: ${x.tags.join(", ")}`, (x.checklist ?? []).length && `Checklist: ${x.checklist.join("; ")}`].filter(Boolean).join("\n");
    return [`Things (the person opted in): with the things MCP tools, ${how}`, extra,
      `Check first that it isn't in Things already; don't add it twice. Then in ${file} (re-read it right before writing; change only this task) set things.status to "added" and things.added_as to "<project or area> › <title>"; if it fails, status "failed" and things.error to one short line.`]
      .filter(Boolean).join("\n");
  }

  // Send now: the Things part goes to the Chief at once, without waiting for the task's submission; the task itself
  // stays as it is.
  thingsNow(task, cx) {
    const text = `[Things, send now, task "${task.id}": ${task.title ?? ""}] Only the Things part; don't act on the task itself.\n\n${this.thingsText(task, true)}`;
    this.patch("tasks", task.id, (it) => { if (it.things) { it.things.opt_in = true; it.things.status = "sending"; } }, cx);
    cx.spawn(async () => { if (await this.send(text)) notify({ title: "Sent to the Chief: add to Things", level: "info" }); });
    cx.notify();
  }

  // A comment on the suggestion: the Chief rewrites it (place, name, date) and sets it back to suggested.
  sendThingsEdit(task, cx) {
    const note = this.thingsInput.value().trim();
    if (!note) return;
    this.thingsEdit = null;
    this.thingsInput.set_value("");
    this.patch("tasks", task.id, (it) => { if (it.things) it.things.status = "editing"; }, cx);
    cx.spawn(async () => { if (await this.send(`things-edit ${task.id}\nComment from the person: ${note}`)) notify({ title: "Sent to the Chief: Things edit", level: "info" }); });
    cx.notify();
  }

  // The Chief: as before, it carries it out (mail drafts, checks) and writes the phase itself.
  approveChief(task, cx) {
    const things = this.thingsText(task);
    cx.spawn(async () => { if (await this.send(`approve-task ${task.id}${things ? `\n\n${things}` : ""}`)) notify({ title: "Sent to the Chief: Approve", level: "info" }); });
  }

  // What a claimed task's button does: the claiming agent gets the action with the task, and the phase is written here.
  toClaimer(task, a, k, cx) {
    const verb = (a.text ?? "").split(" ")[0];
    const phase = { "approve-task": "approved", "done-task": "done", "close-task": "checked", "repropose-task": "proposed" }[verb];
    const file = `${DIR()}/state.json`;
    const what = a.do === "edit"
      ? `The person wants to edit this task. Ask them what to change, then apply it to this task only in ${file} (re-read it right before writing; keep every other task and field).`
      : verb === "approve-task" ? `The person approved it: carry it out.${task.kind === "mail" ? " For mail: create a Gmail draft only, never send it yourself." : ""} When it is done, set its phase to "done" in ${file}.`
      : verb === "done-task" ? `The person marked it done. Nothing to do unless something is left; then say so.`
      : verb === "close-task" ? `The person closed it. Stop working on it.`
      : verb === "repropose-task" ? `The person wants a fresh proposal: rework it and update the task in ${file}.`
      : `Action: ${a.label ?? verb}.`;
    const text = [`[Chief of Staff task "${task.id}": ${a.label ?? verb}] ${task.title ?? ""}`, what,
      ["approve-task", "done-task"].includes(verb) ? this.thingsText(task) : "",
      `The task: ${JSON.stringify({ title: task.title, why: task.why, owner: task.owner, project: task.project, mail: task.mail }).slice(0, 3000)}`].join("\n\n");
    if (phase) this.patch("tasks", task.id, (it) => { it.phase = phase; delete it.snoozed_until; }, cx);
    if (a.do === "edit") this.openAgent(k.address);
    cx.spawn(async () => { if (await this.send(text, k)) notify({ title: `Sent to ${agentName(k)}: ${a.label ?? verb}`, level: "info" }); });
  }

  // Meta feedback: about the Chief itself (its dashboard, rules or judgment), not the task's work. Goes to the chat that
  // builds this setup ("Herdr Customization") or to the Chief agent.
  setupChat() {
    const pane = panes().find((p) => p.name === "Herdr Customization");
    return terminals().find((k) => k.address === pane?.terminal) ?? terminals().find((k) => k.address === "t7g" && k.state === "live");
  }

  sendMeta(cx) {
    const task = (this.state?.tasks ?? []).find((x) => x.id === this.metaFor), note = this.metaInput.value().trim();
    if (!task || !note) return;
    const to = this.metaTo === "chief" ? agent() : this.setupChat();
    if (!to) return notify({ title: this.metaTo === "chief" ? "The Chief of Staff isn't running" : "The Herdr Customization chat isn't open", level: "warning" });
    const text = this.metaTo === "chief"
      ? `[Meta feedback on task "${task.id}"] ${note}\n\nThis is about how you work, not a task action. Adjust this task if it applies, and if it is a general lesson, add it to your CLAUDE.md under a "Lessons" section (re-read the file first). Say in one line what you changed.\n\nTask: ${JSON.stringify(task).slice(0, 3000)}`
      : `[Meta feedback from the Chief of Staff dashboard, task "${task.id}"] ${note}\n\nTask: ${JSON.stringify(task).slice(0, 3000)}\n\nFiles: ${DIR()}/state.json, ${DIR()}/CLAUDE.md, ~/.config/herdr-app/mods/chief-of-staff/`;
    cx.spawn(async (cx) => {
      if (!(await this.send(text, to))) return;
      notify({ title: `Feedback sent to ${this.metaTo === "chief" ? "the Chief" : "Herdr Customization"}`, level: "info" });
      this.metaFor = null;
      this.metaInput.set_value("");
      cx.notify();
    });
  }

  async send(text, to = null) {
    const k = to ?? agent();
    if (!k) { notify({ title: "The Chief of Staff isn't running", body: "Start the agent first.", level: "warning" }); return false; }
    const r = await exec("hc", ["send", k.address, text]);
    if (r.code !== 0) notify({ title: "Couldn't send the message", body: (r.stderr || "hc send failed").trim().slice(0, 160), level: "warning" });
    return r.code === 0;
  }

  start(cx) {
    if (this.busy) return;
    this.busy = "start";
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("hc", ["run", "--bg", "--name", NAME, "--cwd", DIR(), "claude",
        "You are the Chief of Staff (see CLAUDE.md in this folder). Run a first round now and write state.json."]);
      this.busy = null;
      if (r.code !== 0) notify({ title: "Couldn't start the Chief of Staff", body: (r.stderr || r.stdout || "").trim().slice(0, 160), level: "warning" });
      else localStorage.setItem("lastRound", String(Date.now()));
      cx.notify();
    });
  }

  round(cx, quiet = false) {
    localStorage.setItem("lastRound", String(Date.now()));
    cx.spawn(async (cx) => {
      const ok = await this.send("Run a round.");
      if (ok && !quiet) notify({ title: "The Chief of Staff is running a round", level: "info" });
      cx.notify();
    });
  }

  // u is an update or a task; kind says which list it lives in.
  act(u, a, cx, kind = "updates") {
    const later = a.do === "later" || (a.do === "send" && /^later(-task)? /.test(a.text ?? ""));
    if (later) {
      const on = this.snoozing?.id === u.id;
      this.snoozing = on ? null : { kind, id: u.id };
      return cx.notify();
    }
    if (a.do === "reject") { this.reject(u, cx); return cx.notify(); }
    // A task claimed by a live agent: its actions go to that agent, not the Chief.
    const claimer = kind === "tasks" && u.claimed_by ? findAgent(u.claimed_by) : null;
    if (claimer?.state === "live" && (a.do === "edit" || (a.do === "send" && a.text))) { this.toClaimer(u, a, claimer, cx); return cx.notify(); }
    if (a.do === "edit") { this.edit(u, cx); return cx.notify(); }
    if (a.do === "dismiss") {
      this.hide(u.id);
      cx.spawn(async () => { if (agent()) await this.send(`done ${u.id}`); });
    } else if (a.do === "url") {
      if (/^https?:\/\//i.test(a.target ?? "")) cx.open_url(a.target);
    } else if (a.do === "open") {
      const k = terminals().find((x) => x.address === a.target || x.name === a.target);
      if (!k) notify({ title: "That chat is gone", level: "warning" });
      else if (panes().some((p) => p.terminal === k.address)) run("agent.focus", { terminal: k.address });
      else run(`focus-inbox.peek-worker:${k.address}`);
    } else if (a.do === "send" && a.text) {
      const things = kind === "tasks" && /^(approve|done)-task /.test(a.text) ? this.thingsText(u) : "";
      if (things) a = { ...a, text: `${a.text}\n\n${things}` };
      cx.spawn(async () => { if (await this.send(a.text)) notify({ title: `Sent: ${a.label}`, level: "info" }); });
    }
    cx.notify();
  }

  button(t, id, label, primary, onClick) {
    return h_flex().id(id).h(28).px(10).rounded(7).items_center().cursor_pointer().text_size(12.5).font_weight(600)
      .when(primary, (el) => el.bg(t.solid ?? t.foreground).text_color(t.solid_foreground ?? t.background))
      .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_click(onClick).child(label);
  }

  pill(text, c) {
    return div().flex_none().px(7).py(1).rounded(99).text_size(11).font_weight(600).bg(tint(c)).text_color(c).child(text);
  }

  // The Later menu, as the Inbox's Snooze: the same times.
  snoozeMenu(t, kind, item) {
    if (this.snoozing?.id !== item.id) return null;
    return h_flex().gap(6).flex_wrap().items_center()
      .child(div().text_size(12).text_color(t.dim).child("Snooze until"))
      .children(presets(Date.now()).map((p, i) => h_flex().id(`sz-${item.id}-${i}`).h(28).px(10).gap(6).rounded(7).items_center().cursor_pointer()
        .border(1).border_color(t.border).text_size(12.5).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.snooze(kind, item.id, p.at, cx))
        .child(div().font_weight(600).text_color(t.foreground).child(p.label))
        .child(div().text_color(t.dim).child(p.when ?? ""))))
      .child(div().id(`sz-x-${item.id}`).px(8).cursor_pointer().text_size(12.5).text_color(t.muted)
        .on_click((_e, cx) => { this.snoozing = null; cx.notify(); }).child("Cancel"));
  }

  card(t, u) {
    const [word, k] = KIND[u.kind] ?? KIND.info, c = color(t, k), open = this.open[u.id] ?? u.kind === "meeting";
    const items = u.items ?? [], menu = this.snoozeMenu(t, "updates", u);
    return v_flex().id(`u-${u.id}`).gap(6).p(12).rounded(10).border(1).border_color(waits(u) ? tint(c, "55") : t.border).bg(t.background)
      .child(h_flex().gap(8).items_center()
        .child(div().w(8).h(8).rounded(99).flex_none().bg(c))
        .child(div().flex_1().text_size(14).font_weight(600).text_color(t.foreground).truncate().child(u.title ?? ""))
        .child(this.pill(word, c))
        .child(div().flex_none().text_size(12).text_color(t.dim).child([u.project, hhmm(u.at)].filter(Boolean).join(" · "))))
      .when(Boolean(u.detail), (el) => el.child(div().pl(16).text_size(13).text_color(t.muted).child(u.detail)))
      .when(items.length > 0, (el) => el.child(v_flex().pl(16).gap(4)
        .child(div().id(`fold-${u.id}`).cursor_pointer().text_size(12).font_weight(600).text_color(t.dim)
          .on_click((_e, cx) => { this.open[u.id] = !open; cx.notify(); })
          .child(`${open ? "▾" : "▸"} ${items.length} action items`))
        .when(open, (el) => el.children(items.map((it, i) => h_flex().gap(8).items_start().text_size(13)
          .child(div().flex_none().w(64).text_color(t.dim).truncate().child(it.owner ?? ""))
          .child(div().flex_1().text_color(t.foreground).child(it.text ?? ""))
          .child(div().flex_none().text_color(t.dim).child(it.to ? `→ ${it.to}` : ""))
          .child(div().id(`ok-${u.id}-${i}`).flex_none().px(6).rounded(5).cursor_pointer().text_size(12).text_color(t.accent).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.act(u, { do: "send", text: `approve ${u.id} ${i}`, label: "approved" }, cx)).child("OK")))))))
      .when((u.actions ?? []).length > 0, (el) => el.child(h_flex().pl(16).pt(2).gap(6).flex_wrap()
        .children(u.actions.map((a, i) => this.button(t, `a-${u.id}-${i}`, a.label ?? a.do, i === 0 && a.do !== "dismiss", (_e, cx) => this.act(u, a, cx))))))
      .when(Boolean(menu), (el) => el.child(div().pl(16).child(menu)));
  }

  render(cx) {
    const t = theme(), s = this.state, k = agent(), list = this.visible();
    const snoozed = (s?.updates ?? []).filter((u) => !this.hidden.has(u.id) && snoozedNow(u));
    const waiting = list.filter(waits).length;
    const head = h_flex().px(20).py(14).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().w(26).h(26).rounded(7).bg(t.solid ?? t.foreground).text_color(t.solid_foreground ?? t.background).flex().items_center().justify_center().text_size(12).font_weight(700).child("CS"))
      .child(v_flex().flex_1()
        .child(div().text_size(17).font_weight(700).text_color(t.foreground).child("Chief of Staff"))
        .child(div().text_size(12).text_color(t.dim).child(
          !k ? "The agent isn't running" : k.status === "working" ? "Running a round…" : `Last update ${hhmm(s?.updated)}`)))
      .when(Boolean(k), (el) => el.child(this.button(t, "chat", "Chat", false, () => run(`focus-inbox.peek-worker:${k.address}`))))
      .child(k ? this.button(t, "round", "Refresh", true, (_e, cx) => this.round(cx))
        : this.button(t, "start", this.busy === "start" ? "Starting…" : "Start agent", true, (_e, cx) => this.start(cx)));

    const section = (title, extra) => h_flex().pt(16).pb(6).gap(8).items_center()
      .child(div().text_size(12).font_weight(650).text_color(t.dim).child(title))
      .when(extra != null, (el) => el.child(div().text_size(12).text_color(t.dim).child(extra)));

    const waitList = (s?.tasks ?? []).filter((x) => (x.phase === "proposed" || x.phase === "attention") && !snoozedNow(x));
    const body = v_flex().px(20).pb(24)
      .when(this.error === "missing", (el) => el.child(div().pt(16).text_color(t.muted).child(`No ${DIR()}/state.json yet. Start the agent: it writes one after its first round.`)))
      .when(this.error === "unreadable", (el) => el.child(div().pt(16).text_color(t.blocked).child("state.json isn't valid JSON; the agent rewrites it on its next round.")))
      .when(Boolean(s?.summary), (el) => el.child(div().pt(14).text_size(14).line_height("21px").text_color(t.foreground).child(s.summary)))
      // For now everything to act on lives in Tasks; updates only show if the agent still writes any.
      .when(list.length > 0, (el) => el.child(section("Updates")).child(v_flex().gap(8).children(list.map((u) => this.card(t, u)))))
      .when(snoozed.length > 0, (el) => el
        .child(div().id("snoozed-updates").pt(10).cursor_pointer().text_size(12).font_weight(600).text_color(t.dim)
          .on_click((_e, cx) => { this.showSnoozed = !this.showSnoozed; cx.notify(); })
          .child(`${this.showSnoozed ? "▾" : "▸"} Snoozed ${snoozed.length}`))
        .when(this.showSnoozed, (el) => el.child(v_flex().pt(4).gap(4).children(snoozed.map((u) => h_flex().gap(10).items_center().px(10).py(6).rounded(8).border(1).border_color(t.border)
          .child(div().flex_1().text_size(13).text_color(t.foreground).truncate().child(u.title ?? ""))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(until(u.snoozed_until)))
          .child(this.button(t, `wake-${u.id}`, "Wake", false, (_e, cx) => this.wake("updates", u.id, cx))))))))
      .when((s?.projects ?? []).length > 0, (el) => el.child(section("Projects"))
        .child(h_flex().gap(8).flex_wrap().children(s.projects.map((p, i) => {
          const [w, c] = PROJECT[p.state] ?? PROJECT.quiet;
          return v_flex().id(`p-${i}`).w(240).gap(4).p(10).rounded(10).border(1).border_color(t.border).bg(t.background)
            .child(h_flex().gap(8).items_center().child(div().flex_1().text_size(13.5).font_weight(600).text_color(t.foreground).child(p.name ?? "")).child(this.pill(w, color(t, c))))
            .child(div().text_size(12.5).text_color(t.muted).child(p.note ?? ""));
        }))))
      .when(waitList.length > 0, (el) => el.child(section("Waiting on you", String(waitList.length)))
        .child(v_flex().gap(2).children(waitList.slice(0, 8).map((x) => h_flex().id(`w-${x.id}`).gap(10).items_center().px(10).py(7).rounded(8).cursor_pointer()
          .hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.tab = "tasks"; this.taskSel = x.id; localStorage.setItem("tab", "tasks"); cx.notify(); })
          .child(div().w(7).h(7).rounded(99).flex_none().bg(color(t, "warn")))
          .child(div().flex_1().min_w(0).text_size(13.5).text_color(t.foreground).truncate().child(x.title ?? ""))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(x.project ?? ""))))));

    // The right sidebar: what's coming (deadlines) and who's on it (agents that claimed a task).
    const claimed = (s?.tasks ?? []).filter((x) => x.claimed_by && !["checked", "rejected"].includes(x.phase));
    const side = div().id("cos-side").w(340).flex_none().h_full().overflow_y_scroll().border_l(1).border_color(t.border)
      .child(v_flex().px(16).pb(20)
        .child(section("Deadlines", (s?.deadlines ?? []).length ? null : "none"))
        .child(v_flex().gap(10).children([...(s?.deadlines ?? [])].sort((a, b) => `${a.date} ${t24(a.time)}`.localeCompare(`${b.date} ${t24(b.time)}`)).map((d) => v_flex().gap(1)
          .child(h_flex().gap(8).text_size(12).text_color(t.muted)
            .child(div().flex_1().child(`${day(d.date)}${d.time ? " " + d.time : ""}`))
            .child(div().flex_none().text_color(t.dim).child(d.project ?? "")))
          .child(div().text_size(13).text_color(t.foreground).child(d.title ?? "")))))
        .child(section("Agents on tasks", claimed.length ? null : "none"))
        .child(v_flex().gap(2).children(claimed.map((x) => {
          const k = terminals().find((a) => a.address === x.claimed_by);
          const c = !k ? t.dim : k.status === "working" ? t.working : k.status === "blocked" ? color(t, "warn") : t.muted;
          return v_flex().id(`ag-${x.id}`).gap(1).px(8).py(6).rounded(8).cursor_pointer().hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { this.tab = "tasks"; this.taskSel = x.id; localStorage.setItem("tab", "tasks"); cx.notify(); })
            .child(h_flex().gap(6).items_center()
              .child(div().w(6).h(6).rounded(99).flex_none().bg(c))
              .child(div().flex_1().min_w(0).text_size(13).font_weight(600).text_color(t.foreground).truncate().child(k ? agentName(k) : x.claimed_name ?? x.claimed_by))
              .child(div().flex_none().text_size(11.5).text_color(t.dim).child(!k ? "gone" : k.status ?? "")))
            .child(div().pl(12).text_size(12).text_color(t.muted).truncate().child(x.title ?? ""));
        }))));

    const tasks = s?.tasks ?? [], waitingT = waitingTasks(tasks);
    const tab = (id, label, count) => h_flex().id(`tab-${id}`).gap(6).items_center().px(10).h(32).cursor_pointer().text_size(13.5).font_weight(600)
      .border_b(2).border_color(this.tab === id ? t.foreground : t.background ?? "#00000000")
      .text_color(this.tab === id ? t.foreground : t.muted).hover((el) => el.text_color(t.foreground))
      .on_click((_e, cx) => { this.tab = id; localStorage.setItem("tab", id); cx.notify(); })
      .child(label)
      .when(count > 0, (el) => el.child(this.pill(String(count), color(t, "warn"))));
    const tabs = h_flex().px(14).gap(4).border_b(1).border_color(t.border)
      .child(tab("overview", "Overview", waiting))
      .child(tab("tasks", "Tasks", waitingT))
      .child(tab("history", "History", 0));
    const ui = {
      tint, color, until,
      pill: (x, c) => this.pill(x, c), button: (...a) => this.button(...a),
      act: (task, a, cx) => this.act(task, a, cx, "tasks"),
      snoozeMenu: (task) => this.snoozeMenu(t, "tasks", task),
      agents: runningAgents, agentName, findAgent,
      link: (task, k, cx) => this.link(task, k, cx),
      openAgent: (ref) => this.openAgent(ref),
      wake: (task, cx) => this.wake("tasks", task.id, cx),
      snooze: (task, at, cx) => this.snooze("tasks", task.id, at, cx),
      sendMeta: (cx) => this.sendMeta(cx),
      approveNew: (task, cx) => this.approveNew(task, cx),
      approveTo: (task, k, cx) => this.approveTo(task, k, cx),
      approveChief: (task, cx) => this.approveChief(task, cx),
      thingsOptIn: (task, cx) => this.thingsOptIn(task, cx),
      thingsEdit: (task, cx) => this.sendThingsEdit(task, cx),
      thingsNow: (task, cx) => this.thingsNow(task, cx),
      chiefRunning: () => Boolean(agent()),
      setMetaTo: (to) => { this.metaTo = to; localStorage.setItem("metaTo", to); },
    };
    return v_flex().id("cos").size_full().bg(t.surface ?? t.background).text_color(t.foreground)
      .child(head)
      .child(tabs)
      .child(this.tab === "tasks"
        ? h_flex().flex_1().min_h(0).child(tasksView(this, t, tasks, ui))
        : this.tab === "history" ? h_flex().flex_1().min_h(0).child(historyView(this, t, s?.rounds, tasks, ui))
        : h_flex().flex_1().min_h(0).items_start()
          .child(div().id("cos-scroll").flex_1().min_w(0).h_full().overflow_y_scroll().child(body))
          .child(side));
  }
}
