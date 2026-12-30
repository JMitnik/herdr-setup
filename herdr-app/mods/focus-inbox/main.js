// The inbox: no spaces, only the agents still asking for attention, as cards, latest news first.
// Below, as in T3: Working (busy agents, folded) and Settled (put away by hand until new work brings them back).
// Settled lives on the agent's own terminal as `settled=<ms>:<turn>`: it ends with the terminal, every mod
// sees it, and a turn ended since says there was new work even while no window watched. Looking doesn't count.
// A mod pane has a card too if its mod asks (`inbox: true` in
// shared("<mod>.program")): it goes by what its mod reports as an agent does. It's a view whose state lives elsewhere, so
// Settle closes it: no Settled, no Undo, no pin and no drag.
// Snoozed, as T3's: `snoozed=<wake ms>` hides an agent, working or not, on a shelf of its own until then, and it wakes
// where it was, marked Woke until looked at. It shows meanwhile while it needs the person; a failure, a new turn in
// view, Wake, a pin or Settle ends it.

import { forkChat, newChatHere } from "./fork.js";
import { chatSwap, parkedAgents } from "./chat-swap.js";
import { openHandoff, initHandoff, handoffView } from "./handoff.js";
import { tip } from "./tip.js";
import { densitySwitch, isCompact, setDensity } from "./density.js";
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, ScrollHandle } from "gpui-base";
import { agents, terminals, panes, spaces, focused, run, theme, shared, setShared, setAgentOrder, props, nextCommand, settings, layout, window } from "herdr";
import { modStatus, programOf, namer } from "./name.js";
import { threadIndex, threadBlock } from "./threads.js";
import { focusPane } from "./zoom.js";
import { chiefStrip, openChief } from "./chief-strip.js";
import { openWorkerPeek, initWorkerPanel, workerPanelView } from "./worker-peek.js";
import { initRenameWorker, renameWorkerView } from "./rename-worker.js";
import { descendants, ownStatus, stillSettled } from "./tree.js";
import { inboxFacts } from "./facts.js";
import { RanchInfo } from "./ranch-info.js";
import { inboxWorktrees } from "./worktree.js";
import { stopsInit, stopsEnd, focusRoot, enter, stop } from "./focus.js";
import { FIRST, trackInboxRows, inboxInView, inboxFields, inboxSections } from "./row-model.js";
import { DAY, initCustom, customView } from "./snooze.js";
import { projectRail } from "./project-rail.js";
import { SEARCH_KEYS, inboxMatches, inboxSearchResults, pickInboxSpace } from "./filter.js";
import { step } from "./list.js";
import { inboxActions } from "./actions.js";
import { savedList, reopenChat } from "./saved.js";
import { initTags, tagsView } from "./tags-dialog.js";
import { initProject, projectView } from "./project-dialog.js";
import { initManage, manageView } from "./project-manage.js";
import { loadStyles } from "./project-style.js";
import { confirmClear } from "./clear-settled.js";
import { inboxDrag } from "./drag.js";
import { inboxRowView } from "./row-view.js";
import { inboxList, searchList } from "./list-view.js";
import { sidebarParts } from "./sidebar.js";
import { KEY } from "./store.js";
import { pinList } from "./pins.js";
import { writeLabel } from "./labels.js";

// A label write render keeps asking for waits this long (ms) after failing.
const RETRY = 60000;

function revealVisible({ rail, stack } = sidebarParts(layout())) {
  return window()?.active && !rail?.hidden && !stack?.hidden && (!stack || stack.active === "inbox");
}

export default class Inbox extends View {
  async close() {
    this.worktrees?.close();
    this.cancelReveal();
    this.settledScroll?.release();
    this.listScroll?.release();
    this.searchScroll?.release();
    this.settledScroll = null;
    this.listScroll = null;
    this.searchScroll = null;
    stopsEnd(this);
  }

  init(_props, cx) {
    if (props()?.customSnooze) return initCustom(this, cx);
    if (props()?.editTags) return initTags(this, cx);
    if (props()?.editProject) return initProject(this, cx);
    if (props()?.manageProject) return initManage(this, cx);
    if (props()?.handoff) return initHandoff(this, cx);
    if (props()?.workerPanel) return initWorkerPanel(this, cx);
    if (props()?.renameWorker) return initRenameWorker(this, cx);
    stopsInit(this, cx);
    this.worktrees = inboxWorktrees();
    this.ranch = new RanchInfo();
    this.ranch.start(cx);
    this.listScroll = ScrollHandle.new();
    this.settledScroll = ScrollHandle.new();
    this.searchScroll = ScrollHandle.new();
    // A menu of its own holds the keyboard off every stop for as long as it's open, and gives it back to the one it opened from.
    // Only while the keyboard's really in it: one left open as the Inbox hid would hold the mode with the keyboard back in the terminal.
    /** @type {any} */ (this).fs.hold = () => (this.napMenu && this.napKeys.is_focused()) || (this.scopeOpen && this.searching) || this.inlineFocused;
    // Each agent's last state, when we saw it set going or come back (ms; 0: before we were watching), the turns
    // it had ended then, and for one that just stopped, when its run started.
    this.changed = JSON.parse(localStorage.getItem("changes") ?? "{}");
    this.compact = isCompact();
    this.open = localStorage.getItem("settled.open") === "true";
    this.workOpen = localStorage.getItem("working.open") !== "false";
    this.stuckOpen = localStorage.getItem("blocked.open") !== "false";
    this.savedOpen = localStorage.getItem("saved.open") !== "false";
    this.napOpen = localStorage.getItem("snoozed.open") === "true";
    // The card whose snooze menu is open, and the row its keys are on.
    this.napMenu = null;
    this.undoRequest = shared(KEY.undo);
    this.napAt = -1;
    this.napKeys = cx.focus_handle();
    this.limit = FIRST;
    // Labels written but not back from the core yet: label → address → value ("" = removed).
    this.pending = { settled: {}, snoozed: {} };
    this.unsettledBefore = { ...(shared(KEY.unsettled) ?? {}) };
    // Labels with writes under way, by `key address`: how many, and whether the label can't yet be taken at its word.
    this.writing = {};
    // Writes that failed, and when.
    this.refused = {};
    this.hovered = null;
    // Each row's drawn height (logical px, by `kind:address`), for where rows sit when the list moves.
    this.rowH = {};
    // The spaces shown, as T3 scopes threads to projects; none: all of them.
    this.scope = JSON.parse(localStorage.getItem("scope") ?? "[]");
    this.scopeOpen = false;
    this.scopeAt = 0;
    this.search = InputState.new({ placeholder: "Search spaces…" });
    this.search.on("change", (_e, cx) => { this.scopeAt = 0; cx.notify(); });
    this.search.on("submit", (_e, cx) => this.pick(this.matches()[this.scopeAt], false, cx));
    // An input can't be asked whether it has the keyboard.
    this.search.on("focus", () => { this.searching = true; });
    this.search.on("blur", () => { this.searching = false; });
    this.inline = { query: "", at: null };
    this.searchOpen = false;
    this.inlineFocused = false;
    this.inlineInput = InputState.new({ placeholder: "Search sessions" });
    this.inlineInput.on("focus", (_e, cx) => { this.inlineFocused = true; cx.notify(); });
    this.inlineInput.on("blur", (_e, cx) => {
      this.inlineFocused = false;
      // Let a click on the filter, a result or the clear button finish first.
      cx.timer.after(120, (cx) => {
        if (this.searchOpen && !this.inlineFocused && !this.scopeOpen && !this.searching)
          this.closeSearch(cx);
      });
      cx.notify();
    });
    this.inlineInput.on("change", (_e, cx) => this.changeInline(cx));
    this.inlineInput.on("submit", (_e, cx) => this.submitInline(cx));
    cx.bind_keys(SEARCH_KEYS);
    // Takes the keyboard while a row is lifted, so Esc can put it back.
    this.keys = cx.focus_handle();
    // "Working 9s" counts up only while such a card shows.
    // Render says so again each time, so a list hidden meanwhile draws nothing.
    // Project icons and colors (~/.herdr/ranch/projects.json), for every mod that draws a project.
    loadStyles(cx);
    cx.timer.every(3000, (cx) => loadStyles(cx));
    cx.timer.every(1000, (cx) => {
      if (props()?.home) this.compute(cx);
      if (this.ticking) { this.ticking = false; cx.notify(); }
    });
    // The cards' times (5m, 2h) move on by the minute, as T3's do.
    cx.timer.every(60000, (cx) => cx.notify());
    // `focus-inbox.clear:<targets>`: Clear's confirm dialog. `focus-inbox.settle`: the settle key standalone (keys.json); the layout binds `t3-tabs.settle`, which the tab bar handles even when hidden.
    // `focus-inbox.custom-snooze:<address>:<wake ms>`: the Custom dialog, a copy of this mod with no loop of its own.
    // `focus-inbox.undo`: the undo notice's Undo, when the sidebar footer (t3-chrome) shows it.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "settle") this.settleKey(cx);
        else if (command.startsWith("clear:")) this.clearSettled(command.slice("clear:".length), cx);
        else if (command.startsWith("custom-snooze:")) this.customSnooze(command.slice("custom-snooze:".length), cx);
        else if (command === "toggle-settled") { this.toggleSettled(); cx.notify(); }
        else if (command === "toggle-density") setDensity(this, !this.compact, cx);
        else if (command === "undo") this.undo(cx);
        // Fork this chat / New chat here (palette, and the right-click menu with the chat's terminal): see fork.js.
        else if (command === "fork" || command.startsWith("fork:")) forkChat(command.slice("fork:".length) || null);
        else if (command === "new-chat" || command.startsWith("new-chat:")) newChatHere(command.slice("new-chat:".length) || null);
        else if (command === "handoff") openHandoff();
        // `focus-inbox.chat-swap` (palette): the focused agent pane as a chat, or back to its terminal (chat-swap.js).
        else if (command === "chat-swap") chatSwap();
        // `focus-inbox.peek-worker:<address>`: a worker in the peek dialog with its status sidebar (worker-peek.js).
        else if (command.startsWith("peek-worker:")) openWorkerPeek(command.slice("peek-worker:".length));
        // `focus-inbox.chief-of-staff`: show the Chief of Staff tab (mods/chief-of-staff), opening it the first time.
        else if (command === "chief-of-staff") openChief();
        // `focus-inbox.project:<n>` (ctrl+1..5): 1 is every chat, 2.. the open projects in the footer's order.
        else if (command.startsWith("project:")) {
          const n = Number(command.slice("project:".length)), list = (props()?.projects ? this.railProjects : shared("ranch.projects")) ?? [];
          const name = n <= 1 ? null : list[n - 2]?.name;
          if (n <= 1 || name) { setShared("ranch.project.active", name ?? null); this.limit = FIRST; cx.notify(); }
        }
        else if (command === "search") {
          if (this.searchOpen && this.inlineFocused) this.closeSearch(cx, true);
          else this.showSearch(cx);
        }
        // Moving between panes must not bring up a hidden toolbar.
        else if (command === "focus") {
          if (this.searchOpen) this.inlineInput.focus();
          else enter(this, cx, "lens-" + (this.lens || 0));
        }
        cx.notify();
      }
    });
  }

  matches() { return inboxMatches(this); }

  cancelReveal() {
    this.revealTimer?.cancel();
    this.revealTimer = null;
    this.reveal = null;
  }

  // A route reveal follows the viewed row. A search reveal follows one result for that exact query.
  requestReveal(address, cx, query = "") {
    this.cancelReveal();
    if (!address || !(query ? this.searchScroll : this.listScroll)) return;
    const request = this.reveal = { address, query, ready: false };
    // The next draw resolves the latest destination against its actual children.
    this.revealTimer = cx.timer.after(0, (cx) => {
      if (this.reveal !== request) return;
      this.revealTimer = null;
      if (!revealVisible()) { this.cancelReveal(); return; }
      request.ready = true;
      cx.notify();
    });
  }

  toggleSettled() {
    this.open = !this.open;
    this.limit = FIRST;
    localStorage.setItem("settled.open", String(this.open));
  }

  revealDrawn(inView, indices, searchQuery = "", scroll = this.listScroll) {
    const request = this.reveal;
    if (!request) return;
    const { address, query, ready } = request;
    if (query ? query !== searchQuery : searchQuery || address !== inView || this.hovered === address) { this.cancelReveal(); return; }
    if (!ready) return;
    const index = indices.get(address);
    this.cancelReveal();
    // This only queues the index; Herdr consumes it with the layout we just described.
    if (index !== undefined) (query ? this.searchScroll : scroll).scroll_to_item(index);
  }

  pick(s, shift, cx) { pickInboxSpace(this, s, shift, cx); }

  showSearch(cx) {
    const { rail, stack } = sidebarParts(layout());
    if (rail?.hidden) run("layout.show", { id: rail.id });
    if (stack && stack.active !== "inbox") run("layout.select", { stack: stack.id, child: "inbox" });
    this.napMenu = null;
    this.scopeOpen = false;
    this.searchOpen = true;
    cx.notify();
    this.inlineInput.focus();
  }

  closeSearch(cx, returnFocus = false) {
    this.searchOpen = false;
    this.scopeOpen = false;
    this.clearInline(cx);
    this.inlineInput.blur();
    if (this.fs.last?.startsWith("inbox-search")) this.fs.last = null;
    if (returnFocus) {
      const current = focused();
      if (current?.pane) run("pane.focus", { pane: current.pane });
      else if (current?.terminal) run("pane.focus", { terminal: current.terminal });
    }
    cx.notify();
  }

  clearInline(cx, restore = false) {
    this.inline = { query: "", at: null };
    this.inlineInput.set_value("");
    if (this.hot === "inbox-search-clear") this.hot = null;
    if (this.reveal?.query) this.cancelReveal();
    if (restore) this.inlineInput.focus();
    cx.notify();
  }

  changeInline(cx) {
    const query = this.inlineInput.value().trim();
    if (query === this.inline.query) return;
    this.inline = { query, at: null };
    this.napMenu = null;
    if (query && this.reveal && !this.reveal.query) this.searchRoute = this.reveal.address;
    this.cancelReveal();
    cx.notify();
  }

  inlineIndex(results) { return Math.max(0, results.findIndex(({ a }) => a.address === this.inline.at)); }

  inlineStep(key, cx) {
    const { query } = this.inline;
    if (!query) return;
    const results = inboxSearchResults(this.compute(cx, false), query);
    const to = step({ key }, this.inlineIndex(results), results.length);
    if (to < 0) return;
    this.highlightInline(results[to].a.address, cx, true);
  }

  highlightInline(address, cx, reveal = false) {
    if (!this.inline.query || (!reveal && this.inline.at === address)) return;
    this.inline.at = address;
    if (reveal && revealVisible()) this.requestReveal(address, cx, this.inline.query);
    else if (this.reveal?.query) this.cancelReveal();
    cx.notify();
  }

  submitInline(cx, address = null) {
    const { query } = this.inline;
    if (!query) return;
    const base = this.compute(cx, false), results = inboxSearchResults(base, query);
    const result = address ? results.find(({ a }) => a.address === address) : results[this.inlineIndex(results)];
    if (!result) return;
    this.searchRoute = null;
    this.closeSearch(cx);
    if (result.a.saved) { reopenChat(result.a.saved, base.sp, cx); return; }
    inboxActions(this, base).go(result.a);
  }

  clearSettled(answer, cx) { confirmClear(this, answer, cx); }

  settleKey(cx) {
    inboxActions(this, this.compute(cx)).settleInView(cx);
  }

  customSnooze(answer, cx) {
    inboxActions(this, this.compute(cx)).customSnooze(answer, cx);
  }

  track(list, all, now, cx) {
    const { changes, waits, dirty } = trackInboxRows(this.changed, list, all, now);
    for (const ms of waits) cx.timer.after(ms, (cx) => cx.notify());
    if (!dirty) return;
    // The row fields and handlers read this object live.
    for (const key of Object.keys(this.changed)) if (!(key in changes)) delete this.changed[key];
    Object.assign(this.changed, changes);
    localStorage.setItem("changes", JSON.stringify(this.changed));
  }

  // Shown at once; the label comes back from the core a moment later.
  setLabel(key, addr, value, cx, failed = null) {
    this.pending[key][addr] = value;
    const slot = `${key} ${addr}`, w = this.writing[slot] ?? (this.writing[slot] = { out: 0, unsure: false });
    // Overlapping writes can land either way round: keep the last intent until all have answered, then say it again.
    w.unsure = w.unsure || w.out > 0;
    w.out++;
    cx.spawn(async (cx) => {
      const written = await writeLabel(addr, key, value);
      if (--w.out === 0) delete this.writing[slot];
      if (!written) {
        if (this.pending[key][addr] === value) delete this.pending[key][addr];
        failed?.();
        this.refused[`${key} ${addr} ${value}`] = Date.now();
        // A Settle or Snooze that didn't happen: the notice says one fewer, or goes. Its Undo would only rewrite what's there.
        if (value && this.notice?.live) { if (--this.notice.count > 0) this.publishNotice(); else this.forget(cx); }
      }
      if (w.out === 0 && w.unsure && this.pending[key][addr] !== undefined) this.setLabel(key, addr, this.pending[key][addr], cx);
      cx.notify();
    });
  }

  // For what render asks for on every draw until the label changes: unchecked, a failing write would be retried and
  // reported on every draw.
  setLabelDue(key, addr, value, cx) {
    const write = `${key} ${addr} ${value}`;
    if (Date.now() - (this.refused[write] ?? -Infinity) < RETRY) return;
    delete this.refused[write];
    this.setLabel(key, addr, value, cx);
  }

  // T3's undo notice (showThreadUndoNotice): the latest run of one action, "Settled 2 agents", undone together for
  // 5s, then gone. A new notice fades in (a frame clear first: Herdr eases only later changes); it fades out going.
  remember(action, count, undo, cx) {
    const live = this.notice?.live && shared(KEY.notice)?.owner !== "tabs" && this.notice.action === action ? this.notice : null;
    const n = live ?? { action, count: 0, undos: [], gen: (this.notice?.gen ?? 0) + 1, shown: false };
    n.count += count; n.undos.push(undo); n.live = true; n.at = Date.now();
    this.notice = n;
    this.publishNotice(true);
    const ran = n.undos.length;
    if (!live) cx.timer.after(16, (cx) => { if (this.notice === n && n.live) { n.shown = true; this.publishNotice(); cx.notify(); } });
    cx.timer.after(5000, (cx) => {
      if (this.notice === n && n.undos.length === ran) { this.consumeUndo(cx); this.forget(cx); }
    });
  }

  forget(cx) {
    const n = this.notice;
    if (!n?.live) return;
    n.live = false; n.shown = false;
    this.publishNotice();
    cx.timer.after(250, (cx) => { if (this.notice === n) { this.notice = null; this.publishNotice(); cx.notify(); } });
    cx.notify();
  }

  // Latest first: each puts back what it found, as the runs happened.
  undo(cx) {
    if (!this.notice?.live) return;
    for (const undo of [...this.notice.undos].reverse()) undo(cx);
    this.forget(cx);
  }

  consumeUndo(cx) {
    const undo = shared(KEY.undo);
    if (JSON.stringify(undo) === JSON.stringify(this.undoRequest)) return;
    this.undoRequest = undo;
    if (undo && undo.gen === this.notice?.gen && undo.at === this.notice?.at && undo.requestedAt < undo.at + 5000) this.undo(cx);
  }

  publishNotice(fresh = false) {
    const n = this.notice;
    const said = n ? { action: n.action, count: n.count, gen: n.gen, shown: n.shown, live: n.live, at: n.at } : null;
    const before = this.said;
    this.said = JSON.stringify(said);
    if (this.said !== before && (fresh || JSON.stringify(shared(KEY.notice) ?? null) === before)) setShared(KEY.notice, said);
  }

  compute(cx, publish = true) {
    // An Undo asks for a redraw, which a draw can't: one seen while drawing runs just after it, not a second later.
    if (publish) this.consumeUndo(cx);
    else if (JSON.stringify(shared(KEY.undo)) !== JSON.stringify(this.undoRequest)) cx.timer.after(0, (cx) => { this.consumeUndo(cx); cx.notify(); });
    const now = Date.now();
    const all = terminals(), ps = panes(), sp = spaces(), f = focused();
    // Agents shown as a chat (their terminal parked) are still agents here (chat-swap.js).
    const listedRuns = agents(), runs = [...listedRuns, ...parkedAgents(all, ps, sp, f).filter((x) => !listedRuns.some((a) => a.address === x.address))];
    // `pane:<id>` is a mod card's address, in t3-inbox.rows too. Docked alone, keep the original one-card-per-agentless-tab rule.
    // Home's mod is no one's work, whatever it reports (docs/adr/0005).
    let every = [...runs, ...sp.filter((s) => s.id !== shared(KEY.home)).flatMap((s) => s.tabs.flatMap((c) => {
      const cards = ps.filter(x => x.tab === c.id && x.mod && programOf(x)?.inbox);
      return (props()?.home ? cards : runs.some(a => a.tab === c.id) ? [] : cards.slice(0, 1)).map(p => ({ ...p,
        address: `pane:${p.pane}`, status: modStatus(p) ?? "idle", focused: p.pane === f?.pane,
        space: s.id, space_name: s.name, program: { name: p.title, ...programOf(p) } }));
    }))];
    // Threads layout: workers ride under their lead's card (threads.js), so they get no card of their own.
    if (props()?.threads) {
      const ix = threadIndex(all), listed = new Set(every.map((a) => a.address));
      this.threadState = { ix, named: new Map(every.map((a) => [a.address, a])) };
      every = every.filter((a) => a.mod || !ix.under(a.address, listed));
      // The Chief of Staff agent is shown by its dashboard tab (mods/chief-of-staff), so it gets no card of its own.
      // It has its own strip on top (chief-strip.js), so neither its tab nor its agent gets a card.
      every = every.filter((a) => a.mod !== "chief-of-staff" && (a.mod || all.find((k) => k.address === a.address)?.name !== "chief-of-staff"));
    } else this.threadState = null;
    const inView = inboxInView(every, all, f);
    // As T3's route reveal: an agent brought into view from elsewhere (a key, the picker, its pane) that the space
    // filter hides widens the filter to every space, kept. Not on the first draw, and a filter you pick isn't undone.
    // Only while the Inbox is the mode (or docked alone): moving about in Lists isn't bringing a card into view.
    const sidebar = sidebarParts(layout()), { stack } = sidebar;
    const routeChanged = this.inView !== undefined && inView !== this.inView;
    const searching = Boolean(this.inline.query), visible = revealVisible(sidebar);
    // As in T3, a route reached while search replaces the list waits until the normal rows return.
    if (searching && routeChanged) this.searchRoute = visible ? inView : null;
    const normalRoute = !searching && (routeChanged || (this.searchRoute && this.searchRoute === inView));
    if (!searching || !visible) this.searchRoute = null;
    if ((!stack || stack.active === "inbox") && normalRoute && inView && this.scope.length) {
      const a = every.find((x) => x.address === inView);
      if (a && !this.scope.includes(a.space)) { this.scope = []; localStorage.setItem("scope", "[]"); this.limit = FIRST; }
    }
    if (!visible) this.cancelReveal();
    else if (normalRoute) this.requestReveal(inView === this.hovered ? null : inView, cx);
    this.inView = inView;
    // A space that's gone reads as all; its id stays stored, so the scope returns with it.
    const scope = this.scope.filter((id) => sp.some((s) => s.id === id));
    const term = new Map(all.map((k) => [k.address, k]));
    // The key reports an explicit return; a label cleared by Undo, even in another window, keeps its place.
    const unsettled = shared(KEY.unsettled) ?? {};
    const returned = new Set(all.filter((k) => unsettled[k.address] !== undefined && unsettled[k.address] !== this.unsettledBefore[k.address]
      && !k.labels?.settled && this.pending.settled[k.address] === undefined).map((k) => k.address));
    for (const addr of returned) this.unsettledBefore[addr] = unsettled[addr];
    for (const [key, of] of Object.entries(this.pending)) {
      for (const [k, v] of Object.entries(of)) if (!term.has(k) || (!this.writing[`${key} ${k}`]?.unsure && (term.get(k).labels?.[key] ?? "") === v)) delete of[k];
    }
    const facts = inboxFacts(term, ps, sp);
    const fields = inboxFields({ every, all, term, pending: this.pending, changed: this.changed, now, inView });
    const { viewing, settledAt, kids, state, running, napUntil, hidden, since, working, begun } = fields;
    // New work brings a settled agent back (tree.js). Hidden ones too.
    for (const a of every) {
      const label = this.pending.settled[a.address] ?? term.get(a.address)?.labels?.settled;
      if (label && !stillSettled({ labels: { settled: label }, turn: term.get(a.address)?.turn }, ownStatus(a.status, a.address, all), kids.get(a.address))) this.setLabelDue("settled", a.address, "", cx);
    }
    // Pins are the agents list's (t3-agents), one set for both: pinned agents stay up top in pin order, whatever their state.
    const pins = pinList();
    const wake = (a, cx) => this.setLabel("snoozed", a.address, "", cx);
    // A snooze ends on a failure in its tree (a program's error doesn't stay said), a new turn in view (the person gave
    // it work), or being looked at once it has woken. A pin ends it too, as the pinning writes the label.
    const failed = (a) => term.get(a.address)?.status === "error" || descendants(all, a.address).some((k) => k.status === "error");
    for (const a of every) {
      const until = napUntil(a);
      if (!until) continue;
      const turned = window().active && viewing(a) && running(a) && ["idle", "done"].includes(this.changed[a.address]?.s);
      if (failed(a) || turned || (window().active && viewing(a) && until <= now)) this.setLabelDue("snoozed", a.address, "", cx);
    }
    const tabs = new Map(sp.flatMap((s) => s.tabs.map((c) => [c.id, c])));
    this.track(every.map((a) => ({
      address: a.address, s: state(a) === "blocked" ? "blocked" : running(a) ? "working"
        : state(a) === "done" && kids.get(a.address).includes("working") ? "done" : "idle",
      turn: term.get(a.address)?.turn ?? 0, excluded: pins.includes(a.address) || Boolean(settledAt(a)) || hidden(a), returned: returned.has(a.address),
      // A mod pane first seen is one just opened.
      first: /** @type {any} */ (a).mod ? now : 0,
      // Its own word's change: with a sub-agent speaking for it, the tab's time needn't be about that.
      // shortcut: a tab's time is its latest agent's, so two agents changing in one hidden tab both read the later; fine until agents() gives each its own.
      changed: state(a) === ownStatus(a.status, a.address, all) ? tabs.get(a.tab)?.changed_at : null,
    })), all, now, cx);
    // Projects (Ranch, label ranch.project): one is open while any of its chats is, not settled (saved or exited chats are gone
    // from `every`). Shown as dots in the sidebar footer (t3-chrome), at most 4, in the order first seen; picking one there
    // (shared ranch.project.active) narrows this list to its chats. A project that closes drops the filter.
    const projectOf = (a) => String(term.get(a.address)?.labels?.["ranch.project"] ?? "").trim();
    const openChats = every.filter((a) => projectOf(a) && !settledAt(a) && !hidden(a)); // snoozed-only projects hide
    const seen = JSON.parse(localStorage.getItem("projects.order") ?? "[]");
    const names = [...new Set(openChats.map(projectOf))];
    const order = [...seen.filter((n) => names.includes(n)), ...names.filter((n) => !seen.includes(n))];
    if (JSON.stringify(order) !== JSON.stringify(seen)) localStorage.setItem("projects.order", JSON.stringify(order));
    const projects = order.slice(-4).map((name) => {
      const mine = openChats.filter((a) => projectOf(a) === name), outcome = (a) => term.get(a.address)?.labels?.["ranch.outcome"];
      // news: a chat in it finished while you weren't looking (Herdr "done") or waits on you (Herdr "blocked"), snoozed ones aside.
      const news = mine.filter((a) => !hidden(a) && (state(a) === "done" || state(a) === "blocked")).length;
      // needs: a chat in it waits on the person, by Ranch (outcome input) or Herdr (blocked on a prompt), snoozed ones aside.
      const needs = mine.filter((a) => !hidden(a) && (outcome(a) === "input" || state(a) === "blocked")).length;
      return { name, count: mine.length, news, needs, working: mine.some((a) => working(a)), blocked: mine.some((a) => outcome(a) === "blocked"), input: mine.some((a) => outcome(a) === "input") };
    });
    const said = JSON.stringify(projects);
    if (said !== this.projectsSaid) { this.projectsSaid = said; setShared("ranch.projects", projects); }
    // Projects layout (project-rail.js): every project a chat is labelled with, settled ones too, in the order first
    // seen, each with whether a chat in it waits on the person. The rail picks ranch.project.active from these.
    if (props()?.projects) {
      this.lens = 0;
      const known = JSON.parse(localStorage.getItem("rail.order") ?? "[]");
      // Chats' projects, then the Chief of Staff's open tasks' (shared cos.projects, renamed ones by their new name),
      // one tile per name either way; archived names left out (project-manage.js).
      const aliases = shared("ranch.project.aliases") ?? {}, archived = shared("ranch.project.archived") ?? [];
      const labelled = [...new Set([...every.map(projectOf), ...(shared("cos.projects") ?? []).map((n) => aliases[n] ?? n)]
        .filter((n) => n && !archived.includes(n)))];
      const order = [...known.filter((n) => labelled.includes(n)), ...labelled.filter((n) => !known.includes(n))];
      if (JSON.stringify(order) !== JSON.stringify(known)) localStorage.setItem("rail.order", JSON.stringify(order));
      if (JSON.stringify(shared("ranch.rail.names") ?? []) !== JSON.stringify(order)) setShared("ranch.rail.names", order);
      const outcome = (a) => term.get(a.address)?.labels?.["ranch.outcome"];
      this.railProjects = order.map((name) => ({ name, needs: every.some((a) => projectOf(a) === name && !settledAt(a) && !hidden(a)
        && (outcome(a) === "input" || state(a) === "blocked")) }));
    }
    const pickable = props()?.projects ? this.railProjects : projects;
    let active = shared("ranch.project.active") ?? null;
    if (active && !pickable.some((p) => p.name === active)) { active = null; setShared("ranch.project.active", null); }
    const include = (a) => {
      if (active && projectOf(a) !== active) return false;
      const outcome = term.get(a.address)?.labels?.["ranch.outcome"];
      if (!this.lens) return true;
      if (this.lens === 4) return !!settledAt(a);
      if (settledAt(a) || hidden(a)) return false;
      if (this.lens === 3) return working(a);
      if (working(a)) return false;
      if (this.lens === 2) return outcome === "blocked";
      return outcome === "input" || (state(a) === "blocked" && outcome !== "blocked");
    };
    const sections = inboxSections(every.filter(include).map((a) => ({ a, address: a.address, settledAt: settledAt(a), hidden: hidden(a),
      working: working(a), viewing: viewing(a), since: since(a), begun: begun(a), napUntil: napUntil(a), blocked: state(a) === "blocked",
      outcome: term.get(a.address)?.labels?.["ranch.outcome"] ?? null })),
      { scope, pins, workOpen: this.workOpen, napOpen: this.napOpen, stuckOpen: this.compact || this.stuckOpen, open: this.open, limit: this.limit });
    const { pinned, out, work, stuck, nap, put, busyRows, stuckRows, napRows, rows, next } = sections;
    // A menu whose card went (snoozed, gone) or now needs the person closes, as T3's.
    if (this.napMenu && this.napMenu !== "blocked-shelf" && ![...pinned, ...out, ...busyRows, ...stuckRows].some((a) => a.address === this.napMenu && state(a) !== "blocked")) this.napMenu = null;
    if (this.napMenu === "blocked-shelf" && !stuck.length) this.napMenu = null;
    // Back on time: the next wake redraws (the minute tick would be up to a minute late).
    if (next !== this.nextWake) {
      this.wakeTimer?.cancel();
      this.nextWake = next;
      this.wakeTimer = next < Infinity ? cx.timer.after(Math.min(next - now, DAY), (cx) => { this.nextWake = null; cx.notify(); }) : null;
    }
    if (publish) this.publishRows([...pinned, ...out, ...busyRows, ...stuckRows], [...napRows, ...rows], inView,
      [...pinned, ...out, ...work, ...stuck, ...nap, ...put]);
    return { now, all, ps, sp, f, every, inView, scope, term, pins, wake, facts, ranch: this.ranch, ...fields, ...sections, saved: savedList(), project: active };
  }

  // `cards` lead the rows, and say how many: the tab bar's Settle goes on to the next of them (t3.settings).
  publishRows(cards, rest, view, ordered) {
    const { stack: mode } = sidebarParts(layout());
    if (mode && mode.active !== "inbox") { this.agentOrder = null; return; }
    const drawn = { order: [...cards, ...rest].map((a) => a.address), view, cards: cards.length };
    if (JSON.stringify(drawn) !== JSON.stringify(shared(KEY.inboxRows) ?? null)) setShared(KEY.inboxRows, drawn);
    const order = ordered.filter((a) => !a.mod).map((a) => a.address);
    if (JSON.stringify(order) !== this.agentOrder || shared(KEY.agentOrder) !== "inbox") {
      this.agentOrder = JSON.stringify(order);
      setAgentOrder(order);
      if (shared(KEY.agentOrder) !== "inbox") setShared(KEY.agentOrder, "inbox");
    }
  }

  render(cx) {
    if (props()?.customSnooze) return customView(this);
    if (props()?.editTags) return tagsView(this, theme());
    if (props()?.editProject) return projectView(this, theme());
    if (props()?.manageProject) return manageView(this, theme());
    if (props()?.handoff) return handoffView(this, theme());
    if (props()?.workerPanel) return workerPanelView(this);
    if (props()?.renameWorker) return renameWorkerView(this, theme());
    const t = {...theme(), queue:theme().queue || theme().chrome}, zoom = Number(settings()?.zoom) || 1;
    const model = this.compute(cx, false), { pinned, out, busyRows, stuckRows, napRows, inView, work, stuck, nap, put } = model;
    const tree = v_flex().id("t3-inbox-root").relative().size_full().min_h(0).bg(t.queue).text_size(14)
      .on_size_change((size) => { this.height = size.height / zoom; this.width = size.width / zoom; });
    const cards = [...pinned, ...out, ...busyRows, ...stuckRows], ordered = [...pinned, ...out, ...work, ...stuck, ...nap, ...put];
    let drawn = new Set();
    const { query } = this.inline;
    if (query) {
      // No cards request checkout data while the compact results are drawn.
      this.worktrees.frame().flush(cx);
      this.publishRows(cards, [...napRows, ...model.rows], inView, ordered);
      const results = inboxSearchResults(model, query);
      const at = results[this.inlineIndex(results)]?.a.address ?? null;
      if (at !== this.inline.at) {
        this.inline.at = at;
        if (revealVisible()) this.requestReveal(at, cx, query);
      }
      const { top, list } = searchList(this, t, model, results);
      tree.child(top).child(list);
    } else {
      const actions = inboxActions(this, model), drag = inboxDrag(this, t, model, actions);
      model.blockedActions = actions; // the Blocked shelf's snooze (list-view.js)
      this.publishRows(cards, [...napRows, ...drag.rows], inView, ordered);
      drawn = new Set([...cards, ...napRows, ...drag.rows].map((a) => a.address));
      const rows = inboxRowView(this, t, model, actions, drag);
      if (this.threadState) {
        const { ix, named } = this.threadState, base = rows.card, title = namer(), now = Date.now();
        rows.card = (a, ghost) => {
          const el = base(a, ghost), tree = ghost || a.mod ? [] : ix.tree(a.address);
          return tree.length ? v_flex().flex_none().child(el).child(threadBlock(this, t, a, tree, named, title, now)) : el;
        };
      }
      const { top, list } = inboxList(this, t, model, drag, rows, cx);
      drag.root(tree).child(top).child(list);
      const ghost = drag.ghost(rows);
      if (ghost) tree.child(ghost);
      rows.flushCheckouts(cx);
    }
    // A row that left the list under the pointer (to the folded Working shelf, or filtered out) never reports the pointer
    // leaving it: forget it, or its card and Settle come back with it.
    const gone = this.hovered;
    if (gone && !drawn.has(gone)) {
      this.hovered = null;
      /** @type {any} */ (this).detailsWait?.cancel();
      if (this.details === gone) this.details = null;
      if (this.detailsOut === gone) this.detailsOut = null;
    }
    const rail = props()?.projects ? projectRail(this, t) : v_flex().w(76).border_r(1).border_color(t.border).h_full().flex_none().items_center().pt(22).gap(6).bg(t.chrome);
    const filters = [
      ["Inbox","inbox","#2297ed"], ["Needs you","hand","#d28b19"],
      ["Blocked","pause","#de5065"], ["Running","running","#497ae1"],
      ["Settled","circle-check","#28a376"]
    ];
    if (!props()?.projects) filters.forEach(([label, icon, color], i) => {
      const id = "lens-"+i;
      rail.child(tip(this,t,id,label,stop(this,t,id,h_flex().id(id).w(50).h(38).rounded(8).items_center().justify_center()
        .role("button").accessibility_label(label).cursor_pointer()
        .when((this.lens || 0) === i, el => el.bg(t.selected))
        .hover(el => el.bg(t.hover)).on_click((_e,c) => {
          if (this.searchOpen) this.closeSearch(c);
          this.lens = this.lens === i ? 0 : i;
          if(i===2) this.stuckOpen=true;
          if(i===3) this.workOpen=true;
          if(i===4) this.open=true;
          c.notify();
        }).child(svg("mods/focus-inbox/icons/"+icon+".svg").size(18).text_color(color)),8)));
    });
    const body = v_flex().flex_1().min_w(0).h_full().bg(t.queue)
      .child(h_flex().pl(20).pr(16).pt(6).pb(this.searchOpen ? 16 : 4).items_center().justify_between().gap(8).flex_none()
        .child(h_flex().flex_1().min_w(0).items_center().gap(9)
          .child(div().min_w(0).truncate().text_size(25).font_family("Helvetica Neue").font_weight(700).text_color(t.foreground).child(props()?.projects ? (shared("ranch.project.active") ?? "Inbox") : filters[this.lens || 0][0]))
          .child(div().flex_none().text_size(14).text_color(t.muted).child(String(this.lens === 4 ? put.length : ordered.length - nap.length - put.length))))
        .child(densitySwitch(this, t)))
      .when(Boolean(props()?.threads) && !this.searchOpen, (el) => el.child(chiefStrip(this, t)))
      .child(tree.flex_1().min_w(0));
    return h_flex().size_full().border_r(1).border_color(t.border).child(rail).child(focusRoot(this,body));
  }
}
