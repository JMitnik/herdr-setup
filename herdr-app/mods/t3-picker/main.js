// Go to a pane, drawn as T3's command palette and the New menu (t3-new-menu): a row a pane, agents and programs
// alike, named and marked as its pane header is, so lazygit beside an agent is found as itself. From the shipped
// picker (mod.clone). The panes you were in lately lead, as T3's recent threads, so ⌘P, Enter goes back and forth.
// ↑/↓ and Enter to go, ctrl+d to close a pane (asking first while a program runs), Esc to leave.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, spaces, panes, agents, terminals, focused, run, closeOverlay, props, window, shared, setShared } from "herdr";
import { modStatus, namer, programOf } from "./name.js";
import { focusPane } from "./zoom.js";
import { notNews, ownStatus, subAgents, treeStatus } from "./tree.js";
import { statusMark } from "./status-mark.js";
import { projectMark } from "./project.js";
import { programIcon } from "./program.js";
import { step, scrollList } from "./list.js";
import { stopsInit, stop, focusRoot } from "./focus.js";
import { KEY, closedKey } from "./store.js";
import { footAction, paletteFooter } from "./palette.js";

// As T3's command item: 6 + a 20px title + a 16px line + 6.
const ROW = 48;
// The sidebar's saved chats (t3r-inbox saved.js SHARED_KEY).
const SAVED = "ranch.saved";
// The list's share of T3's 420 once its border, search, top and bottom insets and footer are in; the popup hugs its content.
const LIST_MAX = 420 - 2 - 48 - 8 - 8 - 41;

// Ranch's per-chat facts, as the sidebar shows them: what a blocked chat waits on, an idle chat's next step, its tags.
function ranchOf(labels) {
  const state = labels?.["ranch.outcome"], waits = state === "blocked" || state === "input";
  const what = String(labels?.["ranch.blocker"] ?? "").trim();
  return {
    blocker: state === "blocked" ? what : "",
    input: state === "input" ? what : "",
    cue: waits ? "" : String(labels?.["ranch.cue"] ?? "").trim(),
    tags: String(labels?.["ranch.tags"] ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 3),
  };
}

const tagChips = (t, key, tags) => h_flex().flex_none().gap(4).items_center()
  .children(tags.map((tag, i) => div().id(`${key}-tag-${i}`).h(16).px(5).flex_none().rounded(4).flex().items_center()
    .bg("#0000000f").text_size(10.5).font_medium().text_color(t.muted).child(tag)));

// Blocker in red with a clock, else what the person must do in amber with a hand, else the next step in gray with an arrow.
const ranchLine = (t, blocker, cue, input = "") => blocker
  ? h_flex().min_w(0).gap(4).items_center().text_color(t.blocked)
    .child(svg("mods/t3-picker/icons/clock.svg").size(11).flex_none()).child(div().min_w(0).truncate().child(blocker))
  : input
    ? h_flex().min_w(0).gap(4).items_center().text_color("#b7791f")
      .child(svg("mods/t3-picker/icons/hand.svg").size(12).flex_none()).child(div().min_w(0).truncate().child(input))
  : cue
    ? h_flex().min_w(0).gap(4).items_center().text_color(t.dim)
      .child(svg("mods/t3-picker/icons/arrow-right.svg").size(12).flex_none()).child(div().min_w(0).truncate().child(cue))
    : null;

export default class Picker extends View {
  init(_props, cx) {
    stopsInit(this, cx, "modal");
    this.selection = null;
    this.filter = "";
    this.input = InputState.new({ placeholder: "Search terminals…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); this.selection = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.choose(this.selection, this.selection?.pane, cx));
    this.input.focus();
  }

  // For the buttons that open this: see justClosed in focus.js.
  close() { setShared(closedKey("t3-picker"), Date.now()); }

  // Every pane: the ones you were in lately first, newest first (the tab bar keeps them, t3-tabs.recent); then the current
  // space's, then its machine's, as New orders spaces, each space's in tab order; the pane you're in last. Typing, a name that
  // matches goes before a folder or space that does.
  items() {
    const q = this.filter.toLowerCase(), ps = panes(), all = terminals(), name = namer(), kids = subAgents(agents(), all);
    const mine = spaces().find((s) => s.active)?.machine ?? null;
    const rank = (s) => (s.active ? 0 : (s.machine ?? null) === mine ? 1 : 2);
    const rows = [...spaces()].sort((a, b) => rank(a) - rank(b) || (a.machine ?? "").localeCompare(b.machine ?? "")).flatMap((s) => s.tabs.flatMap((c) =>
      // Home has its own key and nothing to find.
      ps.filter((p) => p.tab === c.id && s.id !== shared(KEY.home)).map((p0) => {
        // A chat pane (mods/chat) stands for the agent parked behind it: shown and found by that agent's name and program.
        const parked = p0.mod === "chat" ? all.find((k) => k.labels?.["herdr.chat"] === p0.pane && k.state === "live") : null;
        const p = parked ? { ...p0, mod: null, terminal: parked.address, program: parked.program, app: parked.report?.app ?? null,
          status: parked.status, title: parked.title ?? p0.title, cwd: parked.foreground?.cwd ?? parked.cwd ?? p0.cwd } : p0;
        const under = p.terminal ? kids(p.terminal) : [];
        const ranch = ranchOf(all.find((k) => k.address === p.terminal)?.labels);
        return {
          key: `pane:${p.pane}`, p, s, ranch, label: name(p), program: programOf(p), team: under.length, under, here: s.active && c.active && p.focused,
          status: p.mod ? modStatus(p) : treeStatus(ownStatus(p.status, p.terminal, all), under),
          // A tab's own name only if someone gave it: else it's its position ("4") or what it was first, not what runs in it.
          words: [s.name, s.machine ?? "", c.named ? c.name : "", name(p), programOf(p)?.name ?? "", p.program?.key ?? "", (p.cwd ?? "").split(/[\\/]/).pop(), ...ranch.tags, ranch.blocker, ranch.input],
        };
      })));
    // Not by `focused`: each tab has its own. The pane you're in is the recent list's first.
    const here = focused()?.pane, recent = (shared(KEY.recent) ?? []).filter((p) => p !== here);
    const place = (r) => r.p.pane === here ? Infinity : recent.includes(r.p.pane) ? recent.indexOf(r.p.pane) - recent.length : 0;
    const named = (r) => !q || r.label.toLowerCase().includes(q) ? 0 : 1;
    const live = rows.filter((r) => !q || r.words.join(" ").toLowerCase().includes(q))
      .map((r, i) => ({ r, i })).sort((a, b) => named(a.r) - named(b.r) || place(a.r) - place(b.r) || a.i - b.i).map(({ r }) => r);
    // Saved chats (Ranch, kept by the sidebar t3r-inbox): after the open panes; picking one reopens it in a new tab.
    const saved = (shared(SAVED) ?? []).filter((x) => x && typeof x.sid === "string").map((x) => ({
      key: `saved:${x.sid}`, p: { pane: `saved:${x.sid}` }, saved: x, label: x.name || "Saved chat",
      words: [x.name ?? "", x.spaceName ?? "", (x.folder ?? "").split(/[\\/]/).pop(), ...(x.tags ?? []), x.blocker ?? "", "saved"],
    })).filter((r) => !q || r.words.join(" ").toLowerCase().includes(q));
    return [...live, ...saved];
  }

  // Opens a saved chat in a new tab, in its space when that's still there, and drops it from the saved list.
  reopen(x) {
    if (!/^[0-9a-f-]{8,}$/i.test(x.sid)) return;
    const args = { name: x.name || "Saved chat", argv: ["/bin/zsh", "-lc", `eval "$("$HOME/.herdr/ranch/bin/ranch-tasks" reopen ${x.sid})"`] };
    if (x.folder) args.folder = x.folder;
    if (x.space && spaces().some((s) => s.id === x.space)) args.space = x.space;
    run("tab.new", args);
    this.forget(x.sid);
  }

  forget(sid) { setShared(SAVED, (shared(SAVED) ?? []).filter((x) => x?.sid !== sid)); }

  choose(selection, pane, cx, closing = false) {
    if (!pane || this.selection !== selection) return;
    if (!this.items().some(item => item.p.pane === pane)) {
      if (selection.pane === pane) selection.pane = null;
      cx.notify();
      return;
    }
    const item = this.items().find((it) => it.p.pane === pane);
    if (item?.saved) {
      // ctrl+d forgets a saved chat; Enter reopens it.
      if (closing) { this.forget(item.saved.sid); selection.pane = undefined; cx.notify(); return; }
      closeOverlay(props().overlay);
      this.reopen(item.saved);
      return;
    }
    closeOverlay(props().overlay);
    // The tab bar asks first while a program runs; a tab's last pane closes the tab.
    if (closing) run(`t3-tabs.close-pane:${pane}`);
    else focusPane(pane);
  }

  savedRow(item, selection) {
    const pane = item.p.pane, t = theme(), on = selection.pane === pane, x = item.saved;
    const dot = { done: t.done, pending: t.working, input: "#b7791f", blocked: t.blocked }[x.outcome];
    const line = ranchLine(t, x.outcome === "blocked" ? x.blocker ?? "" : "", x.outcome === "blocked" || x.outcome === "input" ? "" : x.cue ?? "", x.outcome === "input" ? x.blocker ?? "" : "");
    return h_flex().id(item.key).w_full().h(ROW).px(8).py(6).gap(8).rounded(4).items_center().flex_none()
      .role("button").accessibility_label(`${item.label} (saved)`)
      .when(on, (el) => el.bg(t.selected))
      .on_hover((over, cx) => { if (over && this.selection === selection && selection.pane !== pane) { selection.pane = pane; cx.notify(); } })
      .on_click((_e, cx) => this.choose(selection, pane, cx))
      .child(h_flex().w(16).h(20).pt(2).self_start().flex_none().items_center().justify_center()
        .child(svg("mods/t3-picker/icons/bookmark.svg").size(14).text_color(t.muted)))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().min_w(0).gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(item.label))
          .when((x.tags ?? []).length > 0, (el) => el.child(tagChips(t, item.key, x.tags.slice(0, 3)))))
        .child(h_flex().min_w(0).gap(4).items_center().text_size(12).line_height("16px").text_color(t.dim)
          .child(div().flex_none().text_color(t.muted).child("Saved"))
          .when(Boolean(x.spaceName), (el) => el.child(div().flex_none().child("·")).child(div().flex_none().child(x.spaceName)))
          .when(Boolean(line), (el) => el.child(div().flex_none().child("·")).child(line))))
      .when(Boolean(dot), (el) => el.child(div().size(8).rounded(4).flex_none().bg(dot)));
  }

  row(item, selection, ps) {
    if (item.saved) return this.savedRow(item, selection);
    const pane = item.p.pane, t = theme(), on = selection.pane === pane, s = item.s, st = item.status;
    const rc = item.ranch ?? {}, line = ranchLine(t, rc.blocker, st === "working" ? "" : rc.cue, rc.input);
    const mark = st === "done" && notNews(terminals().find(k => k.address === item.p.terminal), item.p.status, item.under) ? null : statusMark(t, st, 14);
    return h_flex().id(item.key).w_full().h(ROW).px(8).py(6).gap(8).rounded(4).items_center().flex_none()
      .role("button").accessibility_label(item.label)
      .when(on, (el) => el.bg(t.selected))
      .on_hover((over, cx) => { if (over && this.selection === selection && selection.pane !== pane) { selection.pane = pane; cx.notify(); } })
      .on_click((_e, cx) => this.choose(selection, pane, cx))
      // As T3's CommandPaletteTitleIcon: level with the title, not the row.
      .child(h_flex().w(16).h(20).pt(2).self_start().flex_none().items_center().justify_center().child(projectMark("mods/t3-picker", s, 16, t, ps, true)))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().min_w(0).gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).when(Boolean(item.here), (d) => d.font_medium()).child(item.label))
          .when((rc.tags ?? []).length > 0, (el) => el.child(tagChips(t, item.key, rc.tags))))
        .child(h_flex().min_w(0).gap(4).items_center().text_size(12).line_height("16px").text_color(t.dim)
          .child(programIcon(item.program, 12, t.muted) ?? svg("mods/t3-picker/icons/terminal.svg").size(12).flex_none().text_color(t.muted))
          .child(div().flex_none().text_color(t.muted).child(item.program?.name ?? "Terminal"))
          .child(div().flex_none().child("·"))
          // As T3 marks a remote thread: a server icon, then the name.
          .when(Boolean(s.machine), (el) => el
            .child(svg("mods/t3-picker/icons/server.svg").size(12).flex_none().text_color(t.muted))
            .child(div().flex_none().text_color(t.muted).child(`${s.machine} ·`)))
          .child(div().when(Boolean(line), (d) => d.flex_none()).when(!line, (d) => d.min_w(0).truncate()).child(s.name + (item.team ? ` · +${item.team}` : "")))
          .when(Boolean(line), (el) => el.child(div().flex_none().child("·")).child(line))))
      .when(Boolean(mark), (el) => el.child(mark));
  }

  render() {
    const t = theme(), ps = panes(), items = this.items();
    // Opens on the first row: the pane you were in before, or another; never the one you're in, where Enter would go nowhere.
    // Editing the query replaces this token. A missing pane clears the highlight instead of choosing the new first row.
    const selection = this.selection ??= { pane: undefined };
    if (selection.pane === undefined) selection.pane = items[0]?.p.pane;
    const index = () => items.findIndex(item => item.p.pane === selection.pane);
    const at = index();
    if (at < 0 && selection.pane !== undefined) selection.pane = null;
    return focusRoot(this, v_flex().id("picker").size_full().min_h(0).rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_2xl().text_size(14).line_height("20px")
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        if (this.selection !== selection) return;
        const to = step(e, index(), items.length);
        if (to >= 0) selection.pane = items[to].p.pane;
        else if (e.key === "d" && e.modifiers.control) this.choose(selection, selection.pane, cx, true);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(36).my(6).flex_none().pl(18).pr(20).gap(7).items_center()
        .child(svg("mods/t3-picker/icons/search.svg").size(16).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(14).text_color(t.foreground)))
      // No heading: there is one kind of row, and the room goes to the list.
      .child(div().flex_none().mt(8).mb(8).px(8)
        .when(items.length > 0, (el) => el.child(scrollList(this, "picker-rows", { count: items.length, row: ROW, at, height: Math.min(items.length * ROW, LIST_MAX),
          draw: (i) => this.row(items[i], selection, ps), wheeled: (keep) => { if (this.selection === selection) selection.pane = items[keep]?.p.pane ?? null; } })))
        .when(items.length === 0, (el) => el.child(div().py(40).text_center().text_color(t.dim).child("No matching terminals."))))
      // New work goes through New, which picks the space (and for a new space, the machine).
      .child(paletteFooter(t, [["↑ ↓", "Navigate"], ["Enter", "Go"], [window()?.platform === "macos" ? "⌃D" : "Ctrl+D", "Close pane"], ["Esc", "Close"]],
        stop(this, t, "picker-new", footAction(t, "picker-new", "New tab")
          .on_click(() => { closeOverlay(props().overlay); run("mod.open", { name: "t3-new-menu" }); })
          .child(svg("mods/t3-picker/icons/square-pen.svg").size(14).text_color(t.muted))
          .child("New tab"), 8))));
  }
}
