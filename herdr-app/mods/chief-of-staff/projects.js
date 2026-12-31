// Projects tab, the "Briefing" (mockup: ~/.herdr/ranch/mockups/chief-projects-variants.html, variant B). Three levels:
// every project with the Chief's summary, its first tasks and next dates; one project with all its tasks, what's coming
// up and the latest from the rounds; one task, drawn by the Tasks tab's own detail (tasks.js taskDetail).
// view.projSel is the open project, view.projTask the open task. Always reads the whole state, not the rail's filter:
// a pick in the inbox's rail opens that project here instead.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared } from "herdr";
import { projectChiefBox, chiefMark } from "./project-chiefs.js";
import { statusRing, groupRing, groupOf, GROUPS, asks, claimDot, taskDetail } from "./tasks.js";

const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STATE = { "needs-you": ["Needs you", "warn"], working: ["Working", "working"], quiet: ["Quiet", "muted"], done: ["Done", "done"] };
const ORDER = GROUPS.map(([g]) => g);
const valid = (x) => { const d = x ? new Date(x) : null; return d && !isNaN(d) ? d : null; };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const nameOf = (x) => { const raw = String(x?.project ?? "").trim(); return (shared("ranch.project.aliases") ?? {})[raw] ?? raw; };

// The project's icon and color as the inbox's rail draws them (a copy of focus-inbox projectStyle and projectTone).
function isDark(t) {
  const m = /^#([0-9a-f]{6})/i.exec(t.background ?? ""); if (!m) return true;
  const n = parseInt(m[1], 16);
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}
function tile(t, name, size = 28) {
  const s = (shared("ranch.projectStyles") ?? {})[name];
  let hash = 0; for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const c = (s && (isDark(t) ? s.dark : s.light)) ?? ["#8960d4", "#169583", "#5479b5", "#9d6cb0", "#3187a8"][hash % 5];
  return h_flex().size(size).flex_none().rounded(size / 4).bg(`${c}26`).items_center().justify_center()
    .child(s?.icon ? svg(s.icon).size(Math.round(size * 0.57)).text_color(c)
      : div().text_size(size * 0.46).font_weight(700).text_color(c).child((name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()));
}

// Everything the tab shows about one project.
function collect(state, name, rounds) {
  const all = (state?.tasks ?? []).filter((x) => nameOf(x) === name);
  const live = all.filter((x) => groupOf(x) !== "closed").sort((a, b) => ORDER.indexOf(groupOf(a)) - ORDER.indexOf(groupOf(b))
    || (valid(a.due)?.getTime() ?? Infinity) - (valid(b.due)?.getTime() ?? Infinity) || 0);
  const at = (x) => valid(x.closed_at ?? x.rejected_at)?.getTime() ?? 0;
  const ids = new Set(all.map((x) => x.id));
  return {
    name, entry: (state?.projects ?? []).find((p) => nameOf({ project: p.name }) === name), live,
    closed: all.filter((x) => groupOf(x) === "closed").sort((a, b) => at(b) - at(a)),
    asks: live.filter(asks), open: live.filter((x) => x.phase !== "done").length, review: live.filter((x) => x.phase === "done").length,
    latest: [...(rounds ?? []), ...(state?.rounds ?? [])].flatMap((r) => (r.changes ?? []).filter((c) => c.note && ids.has(c.task)).map((c) => ({ ...c, at: r.at })))
      .sort((a, b) => (valid(b.at)?.getTime() ?? 0) - (valid(a.at)?.getTime() ?? 0)),
  };
}

export function projectNames(state) {
  const names = [...(state?.projects ?? []).map((p) => nameOf({ project: p.name })), ...(state?.tasks ?? []).map(nameOf), ...(state?.deadlines ?? []).map(nameOf)];
  // In the order of the inbox's rail (dragging a tile there moves it here too); projects the rail doesn't have come last.
  const all = [...new Set(names.filter(Boolean))], rail = shared("ranch.rail.names") ?? [];
  return [...rail.filter((n) => all.includes(n)), ...all.filter((n) => !rail.includes(n))];
}
export function openProject(view, name) { view.projSel = name; view.projTask = null; view.tab = "projects"; localStorage.setItem("tab", "projects"); }

export function projectsView(view, t, state, ui) {
  const names = projectNames(state);
  // A new pick in the inbox's rail opens that project ("All" goes back to every project).
  const pick = shared("ranch.project.active") ?? null;
  if (view.projRail !== pick) {
    const first = view.projRail === undefined; view.projRail = pick;
    if (pick || !first) { view.projSel = names.find((n) => n === pick) ?? null; view.projTask = null; }
  }
  view.projMore ??= new Set();
  const task = view.projTask ? (state?.tasks ?? []).find((x) => x.id === view.projTask) : null;
  const sel = task ? nameOf(task) : names.includes(view.projSel) ? view.projSel : null;

  const openTask = (id, cx) => { view.projTask = id; view.taskSel = id; view.snoozing = null; view.popFor = null; cx.notify(); };
  const goProject = (name, cx) => { view.projSel = name; view.projTask = null; view.popFor = null; cx.notify(); };
  const textBtn = (id, label, on) => div().id(id).flex_none().h(28).flex().items_center().cursor_pointer().text_size(13).text_color(t.muted)
    .hover((s) => s.text_color(t.foreground)).on_click(on).child(label);
  const listOf = (key, rows, cap, draw) => {
    const all = view.projMore.has(key);
    return v_flex().children((all ? rows : rows.slice(0, cap)).map(draw))
      .when(rows.length > cap, (el) => el.child(textBtn(`more-${key}`, all ? "Show less" : `${rows.length - cap} more`,
        (_e, cx) => { if (all) view.projMore.delete(key); else view.projMore.add(key); cx.notify(); })));
  };
  const short = (d) => `${MO[d.getMonth()]} ${d.getDate()}`;

  const row = (x) => {
    const g = groupOf(x), due = valid(x.due), closed = valid(x.closed_at ?? x.rejected_at), back = valid(x.snoozed_until);
    const right = g === "closed" ? (closed && short(closed)) : g === "snoozed" ? (back && `until ${short(back)}`) : due && short(due);
    return h_flex().id(`pt-${x.id}`).h(36).mx(-8).px(8).gap(10).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => openTask(x.id, cx))
      .child(statusRing(t, x))
      .child(div().flex_1().min_w(0).truncate().text_size(14.5).text_color(g === "closed" ? t.muted : t.foreground).child(x.title ?? ""))
      .when(Boolean(x.claimed_by) && g !== "closed", (el) => el.child(claimDot(t, ui, x)))
      .when(Boolean(right), (el) => el.child(div().flex_none().text_size(12.5)
        .text_color(due && due < new Date() && !["closed", "snoozed"].includes(g) ? t.blocked : t.dim).child(right)))
      .when(asks(x), (el) => el.child(div().size(6).flex_none().rounded(3).bg(ui.color(t, "warn"))));
  };
  // Coming up: the Chief's deadlines and the open tasks with a due date, by day. Each line says what it is: a task
  // that's due (with its status ring), a deadline (a date without a time), or something at a set time. On a project's page
  // grouped by day; `brief` (beside each project in the overview) is one short list, with the overdue tasks as a count.
  const coming = (only, brief) => {
    const now = new Date(), today = ymd(now), tomorrow = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)), week = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
    const items = [
      ...(state?.deadlines ?? []).filter((d) => (d.date ?? "") >= today).map((d) => ({ date: d.date, at: d.time ? ui.t24(d.time) : "", time: d.time, title: d.title, project: nameOf(d) })),
      ...(state?.tasks ?? []).filter((x) => valid(x.due) && ["proposed", "approved", "attention"].includes(x.phase) && groupOf(x) !== "snoozed").map((x) => {
        const d = valid(x.due); return { date: ymd(d), at: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, time: ui.hhmm(x.due), title: x.title, project: nameOf(x), task: x };
      }),
    ].filter((d) => d.project === only).sort((a, b) => `${a.date} ${a.at || "99"}`.localeCompare(`${b.date} ${b.at || "99"}`));
    const groups = [
      ["Overdue", items.filter((d) => d.date < today), 3], ["Today", items.filter((d) => d.date === today), 99], ["Tomorrow", items.filter((d) => d.date === tomorrow), 99],
      ["Next 7 days", items.filter((d) => d.date > tomorrow && d.date <= week), 6], ["Later", items.filter((d) => d.date > week), 3],
    ].filter(([, rows]) => rows.length);
    const line = (key, dated) => (d, i) => {
      const late = d.date < today, on = dated ? ui.day(d.date).replace(/^To/, d.task || !d.time ? "to" : "To") : "";
      const what = d.task ? on ? `Task due ${on}` : `Task due, ${d.time}` : d.time ? [on, d.time].filter(Boolean).join(", ") : `Deadline${on ? ` ${on}` : ""}`;
      const open = d.task ? (_e, cx) => openTask(d.task.id, cx) : null;
      return h_flex().id(`cu-${key}-${i}`).mx(-8).px(8).py(6).gap(10).items_start().rounded(6)
        .when(Boolean(open), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(open))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(13.5).line_height("19px").text_color(t.foreground).child(d.title ?? ""))
          .child(h_flex().gap(6).items_center().text_size(12.5).line_height("18px").text_color(t.muted)
            .when(Boolean(d.task), (el) => el.child(statusRing(t, d.task)))
            .child(div().min_w(0).truncate().text_color(late ? t.blocked : t.muted).child(what))));
    };
    if (brief) {
      const ahead = items.filter((d) => d.date >= today), late = items.length - ahead.length;
      return v_flex()
        .when(late > 0, (el) => el.child(h_flex().child(div().id(`late-${only}`).ml(-8).px(8).py(4).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .text_size(13).font_weight(500).text_color(t.blocked).on_click((_e, cx) => goProject(only, cx)).child(`${late} overdue ${late === 1 ? "task" : "tasks"}`))))
        .when(!ahead.length, (el) => el.child(div().pt(3).text_size(13.5).text_color(t.muted).child("Nothing planned.")))
        .child(listOf(`cb-${only}`, ahead, 3, line(`b-${only}`, true)));
    }
    return v_flex().gap(16)
      .when(!groups.length, (el) => el.child(div().text_size(13.5).text_color(t.muted).child("Nothing planned.")))
      .children(groups.map(([label, rows, cap]) => v_flex()
        .child(h_flex().pb(2).gap(6).text_size(12.5).child(div().font_weight(600).text_color(label === "Overdue" ? t.blocked : t.foreground).child(label))
          .child(div().text_color(t.dim).child(String(rows.length))))
        .child(listOf(`cu-${only}-${label}`, rows, cap, line(`${only}-${label}`, !["Today", "Tomorrow"].includes(label))))));
  };
  const status = (p) => {
    const [word, c] = STATE[p.entry?.state] ?? ["No status", "muted"];
    return h_flex().gap(7).items_center().child(div().size(8).flex_none().rounded(4).bg(ui.color(t, c))).child(word);
  };
  const meta = () => h_flex().gap(16).flex_wrap().items_center().text_size(13).text_color(t.muted);

  // ── Every project ──
  if (!sel) {
    const block = (name) => {
      const p = collect(state, name, view.pcRounds?.[name]), top = [...p.asks, ...p.live.filter((x) => !asks(x))].slice(0, 3);
      const main = v_flex().flex_1().min_w(0)
        .child(h_flex().gap(12).items_center()
          .child(h_flex().id(`pj-${name}`).min_w(0).ml(-6).pl(6).pr(10).py(4).gap(10).items_center().rounded(8).cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => goProject(name, cx))
            .child(tile(t, name)).child(div().min_w(0).truncate().text_size(17).font_weight(600).text_color(t.foreground).child(name))
            .children([chiefMark(view, name)].filter(Boolean)))
          .child(div().flex_1())
          .child(meta().flex_none().child(status(p)).child(div().child(p.open ? `${p.open} open` : "No open tasks"))))
        .child(div().pt(6).pb(10).text_size(14).line_height("22px").text_color(t.muted).child(p.entry?.note || "No summary yet."))
        .children(top.map(row))
        .when(p.live.length > 3, (el) => el.child(h_flex().child(textBtn(`all-${name}`, `All ${p.live.length} tasks`, (_e, cx) => goProject(name, cx)))));
      return h_flex().items_start().gap(48).py(24).border_t(1).border_color(t.border).child(main)
        .child(v_flex().w(290).min_w(180).flex_shrink(1).pt(8)
          .child(div().pb(4).text_size(13).font_weight(500).text_color(t.muted).child("Coming up")).child(coming(name, true)));
    };
    return div().id("projects-all").font_family("Inter").flex_1().min_w(0).h_full().overflow_y_scroll().child(h_flex().w_full().justify_center()
      .child(v_flex().w_full().max_w(1120).px(36).pt(36).pb(56)
        .child(div().pb(14).text_size(24).line_height("32px").font_weight(600).text_color(t.foreground).child("Projects"))
        .when(!names.length, (el) => el.child(div().text_color(t.muted).child("No projects yet. The Chief adds them after a round.")))
        .children(names.map(block))));
  }

  // ── The bar above a project or a task: where you are, and the previous and next task ──
  const p = collect(state, sel, view.pcRounds?.[sel]);
  const crumb = (id, label, on) => div().id(id).flex_none().px(6).py(3).rounded(6).cursor_pointer().text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(on).child(label);
  const slash = () => div().flex_none().text_color(t.dim).child("/");
  const here = (label) => div().min_w(0).truncate().px(6).font_weight(500).text_color(t.foreground).child(label);
  let bar = h_flex().flex_none().h(44).pl(18).pr(12).gap(2).items_center().text_size(13).border_b(1).border_color(t.border)
    .child(crumb("pb-all", "Projects", (_e, cx) => goProject(null, cx))).child(slash());
  if (task) {
    const seq = groupOf(task) === "closed" ? p.closed : p.live, i = seq.findIndex((x) => x.id === task.id);
    const arrow = (id, icon, to, tip) => div().id(id).size(26).flex_none().rounded(6).flex().items_center().justify_center()
      .when(Boolean(to), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tip).on_click((_e, cx) => openTask(to.id, cx)))
      .child(svg(`mods/focus-inbox/icons/chevron-${icon}.svg`).size(13).text_color(to ? t.muted : t.border));
    bar = bar.child(crumb("pb-project", sel, (_e, cx) => goProject(sel, cx))).child(slash()).child(h_flex().flex_1().min_w(0).child(here(task.title ?? "")))
      .child(div().flex_none().pr(6).text_color(t.dim).child(`${i + 1} of ${seq.length}`))
      .child(arrow("pb-prev", "left", seq[i - 1], "Previous task")).child(arrow("pb-next", "right", seq[i + 1], "Next task"));
    return v_flex().font_family("Inter").flex_1().min_w(0).h_full().child(bar).child(h_flex().flex_1().min_h(0).min_w(0).w_full().overflow_hidden().child(taskDetail(view, t, task, ui)));
  }
  bar = bar.child(here(sel));

  // ── One project ──
  // Its own folds, apart from the Tasks tab's: Closed starts folded.
  view.projFold ??= new Set(["closed"]);
  const groups = GROUPS.map(([g, title]) => {
    const rows = g === "closed" ? p.closed : p.live.filter((x) => groupOf(x) === g);
    if (!rows.length) return null;
    const open = !view.projFold.has(g);
    return v_flex().pb(open ? 6 : 0)
      .child(h_flex().id(`pg-${g}`).h(30).mx(-8).px(8).mt(4).gap(8).items_center().rounded(6).cursor_pointer().text_size(12.5).font_weight(500).text_color(t.muted)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { if (open) view.projFold.add(g); else view.projFold.delete(g); cx.notify(); })
        .child(groupRing(t, g)).child(div().child(title)).child(div().font_normal().text_color(t.dim).child(String(rows.length))).child(div().flex_1())
        .child(svg(`mods/focus-inbox/icons/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)))
      .when(open, (el) => el.children(rows.map(row)));
  }).filter(Boolean);
  const side = (title, content) => v_flex().pb(28).child(div().pb(6).text_size(13).font_weight(500).text_color(t.muted).child(title)).child(content);
  const news = (l, i) => {
    const at = valid(l.at), of = (state?.tasks ?? []).find((x) => x.id === l.task);
    return v_flex().id(`pn-${i}`).mx(-8).px(8).py(7).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => openTask(l.task, cx))
      .child(div().text_size(13.5).line_height("19px").text_color(t.foreground).child(l.note))
      .child(div().text_size(12.5).line_height("18px").text_color(t.dim).child(`${at ? `${ui.until(l.at)}, ` : ""}${of?.title ?? ""}`));
  };
  return v_flex().font_family("Inter").flex_1().min_w(0).h_full().child(bar).child(h_flex().flex_1().min_h(0).min_w(0).w_full().items_start().overflow_hidden()
    .child(div().id(`project-${sel}`).flex_1().min_w(0).h_full().overflow_y_scroll().child(h_flex().w_full().justify_center()
      .child(v_flex().w_full().max_w(760).px(36).pt(40).pb(56)
        .child(tile(t, sel))
        .child(div().pt(14).text_size(24).line_height("32px").font_weight(600).text_color(t.foreground).child(sel))
        .child(div().pt(8).text_size(15).line_height("24px").text_color(p.entry?.note ? t.foreground : t.muted)
          .child(p.entry?.note || "The Chief hasn't written a summary for this project yet."))
        .child(meta().pt(12).child(status(p))
          .when(p.asks.length > 0, (el) => el.child(div().child(`${p.asks.length} waiting on you`)))
          .child(div().child(p.open ? `${p.open} open` : "No open tasks"))
          .when(p.review > 0, (el) => el.child(div().child(`${p.review} to review`))))
        .child(v_flex().mt(22).pt(22).border_t(1).border_color(t.border)
          .child(h_flex().pb(4).gap(6).text_size(13).child(div().font_weight(500).text_color(t.foreground).child("Tasks"))
            .child(div().text_color(t.muted).child(String(p.live.length))))
          .when(!groups.length, (el) => el.child(div().pt(4).text_size(13.5).text_color(t.muted).child("No tasks yet.")))
          .children(groups)))))
    .child(v_flex().id(`project-side-${sel}`).w(320).min_w(220).flex_shrink(1).h_full().overflow_y_scroll().px(28).pt(40).pb(28)
      .child(side("Project Chief", projectChiefBox(view, t, sel, ui)))
      .child(side("Coming up", coming(sel)))
      .when(p.latest.length > 0, (el) => el.child(side("Latest from the Chief", listOf(`l-${sel}`, p.latest, 4, news))))));
}
