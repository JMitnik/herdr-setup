// Project Chiefs: an extra Chief agent for one project, off until the person turns it on in the Projects tab.
// ~/chief-of-staff/project-chiefs.json lists the ones that are on: { "<project>": { slug, enabled_at } }. Turning one on
// writes its instructions (PROJECT-CHIEF.md filled in) to projects/<slug>/CLAUDE.md and starts Claude there as terminal
// "chief-<slug>". That folder is inside ~/chief-of-staff, so it reads the main Chief's CLAUDE.md too.
// It runs a round when it starts, on request, and twice each workday. Messages about its project's tasks go to it
// (main.js send), and its own rounds are in projects/<slug>/rounds.json.
import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { readTextFile, writeTextFile, home, exec, terminals, notify, shared } from "herdr";

const DIR = () => `${home()}/chief-of-staff`, FILE = () => `${DIR()}/project-chiefs.json`;
const AVATAR = "mods/chief-of-staff/icons/chief-avatar.svg", MARK = "<!-- project-chief";
const real = (name) => { const raw = String(name ?? "").trim(); return (shared("ranch.project.aliases") ?? {})[raw] ?? raw; };
// hc names are 1-32 of a-z 0-9 - _; "chief-" takes six.
const slugOf = (name) => String(name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 26).replace(/-+$/, "");
const live = (slug) => terminals().find((k) => k.name === `chief-${slug}` && k.state !== "dead" && k.state !== "exited") ?? null;
const parse = (text) => { try { const v = JSON.parse(text ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; } };

// The project's own Chief: null when off; k is its terminal, null when that isn't running.
export function projectChief(view, project) {
  const e = (view.pchiefs ?? {})[real(project)];
  return e ? { slug: e.slug, k: live(e.slug) } : null;
}
export const isProjectChief = (view, k) => Object.values(view.pchiefs ?? {}).some((e) => k.name === `chief-${e.slug}`);

// The project Chief a dashboard message belongs to ("approve-task <id>", "task-message <id>"…), when it runs.
export function chiefFor(view, text) {
  const id = /^[a-z]+(?:-[a-z]+)* (\S+)/.exec(text ?? "")?.[1];
  const task = id && (view.state?.tasks ?? []).find((x) => x.id === id);
  return task ? projectChief(view, task.project)?.k ?? null : null;
}

// Read with state.json, every 3 seconds: which are on, and their rounds (for "Latest from the Chief").
export function loadProjectChiefs(view, cx) {
  cx.spawn(async (cx) => {
    const text = await readTextFile(FILE()), on = text == null ? {} : parse(text);
    if (!on) return; // half-written or broken: keep what we had
    const rounds = {};
    for (const [name, e] of Object.entries(on)) {
      if (!e?.slug || !/^[a-z0-9-]+$/.test(e.slug)) { delete on[name]; continue; }
      try { const r = JSON.parse((await readTextFile(`${DIR()}/projects/${e.slug}/rounds.json`)) ?? "[]"); if (Array.isArray(r)) rounds[name] = r; } catch { rounds[name] = view.pcRounds?.[name] ?? []; }
    }
    const said = JSON.stringify([on, rounds]);
    if (said === view.pcSaid) return;
    view.pcSaid = said; view.pchiefs = on; view.pcRounds = rounds;
    cx.notify();
  });
}

async function register(change) {
  const before = await readTextFile(FILE()), all = before == null ? {} : parse(before);
  if (!all) throw new Error("project-chiefs.json isn't valid JSON");
  change(all);
  await writeTextFile(FILE(), JSON.stringify(all, null, 2) + "\n", before);
  return all;
}
// The main Chief reads the list each round; this makes a change count at once. Not running, or busy with a question: the next round will do.
const tellMain = async (text) => { const k = terminals().find((x) => x.name === "chief-of-staff" && x.state === "live" && x.status != null); if (k) await exec("hc", ["send", k.address, text]); };

// Work days, once in the morning (from 8 AM) and once in the afternoon (from 1 PM, until 5 PM).
const slot = (d = new Date()) => ([0, 6].includes(d.getDay()) || d.getHours() < 8 || d.getHours() >= 17 ? null : `${d.toDateString()} ${d.getHours() < 13 ? "am" : "pm"}`);
const ran = (slug) => { const s = slot(); if (s) localStorage.setItem(`pcSlot.${slug}`, s); };
export function projectChiefRounds(view) {
  const s = slot(); if (!s) return;
  for (const e of Object.values(view.pchiefs ?? {})) {
    const k = live(e.slug);
    if (!k || k.status === "working" || k.status === "blocked" || localStorage.getItem(`pcSlot.${e.slug}`) === s) continue;
    ran(e.slug);
    exec("hc", ["send", k.address, "Run a round."]);
  }
}

// Turns it on, or starts it again when it's on but its terminal is gone.
export function startProjectChief(view, name, cx) {
  if (view.pcBusy) return;
  view.pcBusy = name; cx.notify();
  cx.spawn(async (cx) => {
    try {
      const known = (view.pchiefs ?? {})[name], slug = known?.slug ?? slugOf(name);
      if (!slug) throw new Error("This project's name has no letters or digits to name the agent with");
      if (!known && Object.values(view.pchiefs ?? {}).some((e) => e.slug === slug)) throw new Error(`Another project already uses the name chief-${slug}`);
      const folder = `${DIR()}/projects/${slug}`, file = `${folder}/CLAUDE.md`;
      const template = await readTextFile(`${DIR()}/PROJECT-CHIEF.md`);
      if (!template) throw new Error("PROJECT-CHIEF.md is missing in ~/chief-of-staff");
      if ((await exec("mkdir", ["-p", folder])).code !== 0) throw new Error(`Couldn't make ${folder}`);
      const old = await readTextFile(file);
      if (old != null && !old.startsWith(MARK)) throw new Error(`${file} has other instructions; move that file first`);
      const text = template.replaceAll("{{PROJECT}}", () => name).replaceAll("{{DIR}}", () => DIR()).replaceAll("{{FOLDER}}", () => folder);
      if (text !== old) await writeTextFile(file, text, old);
      if (!live(slug)) {
        const r = await exec("hc", ["run", "--bg", "--name", `chief-${slug}`, "--cwd", folder, "--label", `ranch.project=${name}`, "claude",
          `You are the project Chief of ${JSON.stringify(name)}, not the main Chief of Staff (see CLAUDE.md in this folder). Run a first round for this project now.`]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc run failed").trim().slice(0, 160));
        ran(slug);
      }
      // Only on once the agent runs, so a failed start leaves the project with the main Chief.
      if (!known) {
        view.pchiefs = await register((all) => { all[name] = { slug, enabled_at: new Date().toISOString() }; });
        await tellMain(`The person turned on a project Chief for ${JSON.stringify(name)} (terminal chief-${slug}). Read "Project Chiefs" in your CLAUDE.md again and follow it from now on. No round needed.`);
      }
      notify({ title: `The ${name} Chief is running its first round`, level: "info" });
    } catch (e) { notify({ title: `Couldn't start the ${name} Chief`, body: String(e?.message ?? e).slice(0, 200), level: "warning" }); }
    view.pcBusy = null; cx.notify();
  });
}

export function stopProjectChief(view, name, cx) {
  const c = projectChief(view, name);
  if (view.pcBusy || !c) return;
  view.pcBusy = name; cx.notify();
  cx.spawn(async (cx) => {
    try {
      if (c.k) { const r = await exec("hc", ["kill", c.k.address]); if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc kill failed").trim().slice(0, 160)); }
      view.pchiefs = await register((all) => { delete all[name]; });
      await tellMain(`The person turned off the project Chief for ${JSON.stringify(name)}. Look after that project yourself again from your next round.`);
      notify({ title: `The ${name} Chief is off`, body: "The main Chief follows this project again.", level: "info" });
    } catch (e) { notify({ title: `Couldn't turn off the ${name} Chief`, body: String(e?.message ?? e).slice(0, 200), level: "warning" }); }
    view.pcBusy = null; cx.notify();
  });
}

// Beside a project's name in the overview: the Chief's mark when it has its own.
export function chiefMark(view, name) {
  return projectChief(view, name) ? div().id(`pcm-${name}`).flex_none().tooltip("Has its own Chief").child(image(AVATAR).w(16).h(16)) : null;
}

// On the project's page: the switch, how the agent is doing, and what you can do with it.
export function projectChiefBox(view, t, name, ui) {
  const c = projectChief(view, name), k = c?.k, busy = view.pcBusy === name;
  const btn = (id, label, on) => h_flex().id(id).h(26).px(10).rounded(13).items_center().border(1).border_color(t.border).text_size(12.5).font_weight(500)
    .text_color(busy ? t.dim : t.foreground).when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(on)).child(label);
  const text = (x) => div().text_size(13.5).line_height("20px").text_color(t.muted).child(x);
  if (!c) return v_flex().gap(10)
    .child(text(`Off. The main Chief follows this project. Turn it on for a separate agent that only looks after ${name}, with two rounds each workday.`))
    .child(h_flex().child(btn("pc-on", busy ? "Starting…" : "Turn on", (_e, cx) => startProjectChief(view, name, cx))));
  const [word, tone] = !k ? ["Not running", "blocked"] : k.status === "working" ? ["Working…", "working"]
    : k.status === "blocked" || k.labels?.["ranch.outcome"] === "input" ? ["Needs you", "warn"] : ["Ready", "done"];
  return v_flex().gap(10)
    .child(h_flex().gap(8).items_center().text_size(13.5).child(image(AVATAR).w(18).h(18).flex_none())
      .child(div().min_w(0).truncate().font_weight(500).text_color(t.foreground).child(`${name} Chief`))
      .child(div().size(7).flex_none().rounded(4).bg(ui.color(t, tone))).child(div().flex_none().text_color(t.muted).child(busy ? "One moment…" : word)))
    .child(h_flex().gap(6).flex_wrap()
      .when(Boolean(k), (el) => el.child(btn("pc-open", "Open chat", () => ui.openAgent(k.address)))
        .when(k?.status !== "working", (el) => el.child(btn("pc-round", "Run a round", (_e, cx) => { ran(c.slug); cx.spawn(async () => { await ui.send("Run a round.", k); }); }))))
      .when(!k, (el) => el.child(btn("pc-start", "Start again", (_e, cx) => startProjectChief(view, name, cx))))
      .child(btn("pc-off", "Turn off", (_e, cx) => stopProjectChief(view, name, cx))));
}
