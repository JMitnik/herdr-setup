// Ranch Session Details (requirements.md §6): the right panel for the focused
// tab — Git, Pull request, Sub-agents and one Tasks card per agent.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  exec,
  home,
  readTextFile,
  watchFolder,
  spaces,
  agents,
  panes,
  terminals,
  focused,
  theme,
  run,
  shared,
  setShared,
  layout,
  openOverlay,
  closeOverlay,
  settings,
  props,
  window as appWindow,
} from "herdr";
import { isViewerTab } from "./lib/file-viewer.js";
import { WAYFINDER_SCRIPT, parseOutput, absPath, nearestMap, defaultMap, decisionTimeline, stampLabel, ticketNo } from "./lib/wayfinder.js";
import {
  STATUS_LABEL,
  relativeTime,
  truncateMiddle,
  agentStatus,
} from "./lib/format.js";
import {
  repoSnapshot,
  repoDetails,
  links,
  parsePr,
  runGh,
  createTtlCache,
  createLimiter,
  PR_JSON_FIELDS,
} from "./lib/git.js";
import { GitContexts, ageLabel } from "./gitctx.js";
import {
  GIT_SHARE_KEY, PR_SHARE_KEY, withGitSummary, sharedGitSummary, withPr, sharedPr, prBranchKey, prUrlKey,
} from "./lib/share.js";
import { createWatchLoops, WATCHED_REREAD_MS } from "./lib/watch.js";
import { TASKS_DIR, SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { PRS_FILE, parsePrRegistry, prsFor, registryPrBelongs, repoOfWebBase } from "./lib/prs.js";
import {
  listLifecycle,
  listVisible,
  normalizeTitle,
  parseStore,
  orderTasks,
  progress,
  storeCandidates,
  storeAddress,
  withPointerIdentity,
} from "./lib/tasks.js";
import { tasksCommand, looksWindows } from "./lib/tasks-command.js";
import { pushBridge, bridgeMissing } from "./lib/remote-bridge.js";
import {
  pickAgent,
  checksSummary,
  checksGlyph,
  reviewPill,
  stateWord,
  subtitle,
  totalsOf,
  unfinishedCount,
  defaultBranchLine,
  taskEmptyState,
  TASK_LIST_ROW_HEIGHT,
  TASK_LIST_ROW_GAP,
  taskListHeight,
  adapterKey,
  remoteText,
  fileRow,
  herdrSubStatus,
  activityStatus,
  nativeActivity,
  activityLine,
  nativeFor,
  prStateToken,
  prStateLabel,
  prRepoText,
} from "./model.js";
import { homeCache } from "./lib/home.js";
import { EdgeGrip } from "./lib/edge-grip.js";
import { blockShown, PanelVisibility } from "./lib/panels.js";

const MAX_FILES = 20;

// Windows can't exec the POSIX sh launcher: locally Herdr's platform tells the
// OS; on a remote machine, the home dir we probed does.
const tasksCmd = (dir, args, machine) =>
  tasksCommand(dir, args, machine ? looksWindows(dir) : appWindow()?.platform === "windows");

// This computer is Windows (fixes doc F14: "This PC").
const isWin = () => appWindow()?.platform === "windows";

// Store files gc'd once per app start per machine (fixes F5): the mod runs
// `ranch-tasks gc` in the background; install also gc's. Module-level so
// re-instantiating the view mid-session does not repeat the sweep.
const gcDone = new Set(); // machine key ("", machine name)

// The Session panel's share of the 4-gh budget (requirements §Performance:
// sidebar 3 + session 1); module-level so every copy of this view shares it.
const ghLimit = createLimiter(1);

// Repo metadata (default branch, compare ref, web host) rarely changes.
const GIT_META_TTL_MS = 600000;

/** How long a task-store read may run before a new one replaces it. */
const TASKS_READ_STALL_MS = 5000;
/** Last good store kept per agent terminal, so switching back is instant. */
const TASKS_CACHE_MAX = 32;

export default class RanchSession extends View {
  init(_props, cx) {
    // Opened as the Activity card beside the panel: draw only that, no watching or polling.
    const given = props() ?? _props;
    if (given?.activity) { this.activity = { ...given.activity, overlay: given.overlay }; return; }
    this.remembered = new Map(); // tabId -> chosen agent address
    // Home dir per machine: home() locally, else asked once (sh, then cmd.exe)
    // with failures retried after 30 s, not on every tick (lib/home.js).
    this.homeFor = homeCache(exec, home);
    this.tasks = { key: null, parsed: null, read: false, startedAt: null };
    // "addr@machine" -> last parsed store read for that agent: shown while a
    // fresh read for it is in flight, so the card never drops to just the
    // native % line on a tab switch, a superseded read or a stalled one.
    this.taskCache = new Map();
    this.tasksBusy = false;
    this.wf = { cwd: null, at: 0, busy: false, data: [] }; // wayfinder maps near the pane cwd
    this.tasksPending = false;
    this.tasksWatchGen = 0;
    this.terminals = new Map(); // "addr@machine" -> { state, startedAt, at, busy }
    this.subTasks = new Map(); // sub address -> { parsed, read, at, busy, due }
    this.ctx = new GitContexts(); // per machine|cwd|branch Git/PR cache
    this.gitMeta = createTtlCache(GIT_META_TTL_MS, { max: 50 }); // repo metadata
    this.recordedPrCache = createTtlCache(60000, { max: 100 }); // url -> parsePr() of a recorded PR
    this.recordedPrTtl = 60000; // recreated when refresh.prSec changes
    this.recordedPrBusy = new Set(); // URLs with a lookup in flight
    this.prRegistry = { key: null, parsed: null, at: 0, busy: false, dirty: true };
    this.agentKey = null; // `${address}@${machine}` of the last seen chosen agent (I2)
    this.sessionKey = null;
    this.titleKey = null; // last live title seen for the chosen agent
    this.commitsOpen = localStorage.getItem("commitsOpen") === "1";
    this.filesOpen = false;
    this.ciOpen = null; // null: follow the default (open when checks failed)
    this.tasksOpen = new Map(); // agent address -> collapsed?
    this.settingUp = false;
    this.setupResult = null; // string output, "missing", or null
    this.size = null;
    // Local repo watches: at most one loop per root, no matter how often the
    // folder changes (there is no way to cancel a pending watchFolder).
    this.gitWatch = createWatchLoops({
      watch: (root) => watchFolder(root),
      onChange: (root) => {
        const e = this.ctx.gitEntry();
        if (this.ctx.current.machine == null && e?.top === root) this.ctx.markGitDirty(Date.now());
      },
      sleep: (ms) => cx.sleep(ms),
    });
    // Closed (or another panel on top): task stores still load (the top bar's
    // task count comes from here), but git, gh and adapter checks wait until
    // the panel is shown again (lib/panels.js).
    this.vis = new PanelVisibility(() => blockShown(layout(), { id: "session", mod: "ranch-session" }));
    cx.timer.every(1000, (cx) => this.pump(cx));
    // Keep sub-agent activity statuses (store-based) fresh on screen.
    cx.timer.every(3000, (cx) => {
      if (!this.vis.shown) return;
      const s = this.session();
      if (s.chosen && this.subTerminals(s).some((k) => this.subAgentStatus(k) === "working")) cx.notify();
    });
    this.watchTasks(cx);
    this.pump(cx);
    // Sweep stale store files once per app start (fixes F5).
    this.gcTasks(null, cx);
  }

  // ---- session ----------------------------------------------------------

  /** The focused tab, its agents and the agent this copy shows. */
  session() {
    const focus = focused();
    const space = spaces().find((sp) => sp.id === focus?.space) ?? null;
    // The file viewer tab has no session: keep showing the terminal tab it was opened from.
    this.lastTab ??= new Map();
    const focusedTab = space?.tabs.find((tb) => tb.id === focus?.tab) ?? null;
    const viewing = focusedTab && isViewerTab(focusedTab, panes());
    if (focusedTab && !viewing) this.lastTab.set(space.id, focusedTab.id);
    const tabId = viewing ? this.lastTab.get(space.id) ?? null : focus?.tab ?? null;
    const tab = space?.tabs.find((tb) => tb.id === tabId) ?? null;
    let inTab = tabId ? agents().filter((a) => a.tab === tabId) : [];
    // A Claude/Codex/OpenCode pane whose status report was cleared (Herdr shows
    // status null) is still that agent's session: use it so tasks still show.
    if (!inTab.length && tabId) {
      inTab = panes()
        .filter((p) => p.tab === tabId && p.terminal && (p.app || p.program?.agent))
        .map((p) => ({ address: p.terminal, pane: p.pane, tab: tabId, app: p.app, program: p.program, status: p.status ?? null }));
    }
    const chosen = pickAgent(inTab, tabId ? this.remembered.get(tabId) ?? null : null);
    const inPane = tabId ? panes().filter((p) => p.tab === tabId) : [];
    // The chosen agent's pane cwd, else the tab's first pane cwd.
    const pane = (chosen ? inPane.find((p) => p.pane === chosen.pane) ?? inPane[0] : inPane[0]) ?? null;
    return {
      tab,
      space,
      machine: space?.machine ?? null,
      machineLabel: space?.machine ?? (isWin() ? "This PC" : "This Mac"),
      inTab,
      chosen,
      status: chosen ? agentStatus(chosen.status, (shared("ranch.activity") ?? {})[tabId], Date.now()) : null,
      cwd: pane?.cwd ?? null,
    };
  }

  choose(agent, cx) {
    const tabId = focused()?.tab;
    if (!tabId || this.remembered.get(tabId) === agent.address) return;
    this.remembered.set(tabId, agent.address);
    this.filesOpen = false;
    this.loadTasks(cx);
    this.ctx.markGitDirty(); // the branch may change with the agent
    cx.notify();
  }

  // ---- tasks ------------------------------------------------------------

  /** Watches the local tasks dir (it may not exist yet: 3 s fallback). */
  watchTasks(cx) {
    const gen = ++this.tasksWatchGen;
    const dir = `${home()}/${TASKS_DIR}`;
    cx.spawn(async (cx) => {
      while (this.tasksWatchGen === gen) {
        try {
          await watchFolder(dir);
        } catch {
          await cx.sleep(3000);
          continue;
        }
        if (this.tasksWatchGen !== gen) return;
        // Debounce: adapters write pointer + session file back to back.
        await cx.sleep(150);
        if (this.tasksWatchGen !== gen) return;
        this.prRegistry.dirty = true; // a hook may have shared a PR too
        this.loadTasks(cx);
      }
    });
  }

  /**
   * Reads one agent's store file through the schema-2 layout (fixes 3.3):
   * terminals/<address>.json (possibly a pointer) → sessions/<session>.json,
   * falling back to the legacy flat <address>.json. Returns { parsed, text }.
   */
  async readStoreText(machine, homeDir, address, liveTitle = null) {
    const r = await this.readStoreTextRaw(machine, homeDir, address, liveTitle);
    this.applyAgentExit(r.parsed, machine);
    return r;
  }

  async readStoreTextRaw(machine, homeDir, appAddress, liveTitle = null) {
    // A remote agent's store is named by its machine-local terminal id.
    const address = storeAddress(appAddress, machine);
    const [terminal, legacy] = storeCandidates(address);
    if (!homeDir || !terminal) return { parsed: { ok: false, reason: "missing" }, text: null };
    try {
      const text = await readTextFile(`${homeDir}/${TASKS_DIR}/${terminal}`, { on: machine });
      if (text != null) {
        const [session] = storeCandidates(address, text, liveTitle);
        if (session) {
          try {
            const sessionText = await readTextFile(`${homeDir}/${TASKS_DIR}/${session}`, { on: machine });
            if (sessionText != null) return { parsed: withPointerIdentity(parseStore(sessionText), text), text: sessionText };
          } catch {}
          return { parsed: { ok: false, reason: "missing" }, text: null };
        }
        return { parsed: parseStore(text), text };
      }
      // No terminal file: try the legacy flat store.
      const legacyText = await readTextFile(`${homeDir}/${TASKS_DIR}/${legacy}`, { on: machine });
      return { parsed: parseStore(legacyText), text: legacyText };
    } catch {
      return { parsed: { ok: false, reason: "missing" }, text: null };
    }
  }

  /** Reads the chosen agent's store file (one read in flight). */
  async loadTasks(cx) {
    // A read that never settles (seen across a mod reload) must not leave
    // tasksBusy set forever: after TASKS_READ_STALL_MS a new read takes over
    // and the stalled one's result is ignored by its generation.
    if (this.tasksBusy && Date.now() - (this.tasksBusyAt ?? 0) < TASKS_READ_STALL_MS) {
      this.tasksPending = true;
      return;
    }
    const gen = (this.tasksGen = (this.tasksGen ?? 0) + 1);
    this.tasksBusy = true;
    this.tasksBusyAt = Date.now();
    try {
      const s = this.session();
      const agent = s.chosen;
      if (!agent) {
        this.tasks = { key: null, parsed: null, read: true };
        cx.notify();
        return;
      }
      const key = `${agent.address}@${s.machine ?? ""}`;
      const liveTitle = agent.title ?? panes().find((p) => p.terminal === agent.address)?.title ?? null;
      const homeDir = await this.homeFor(s.machine);
      const { parsed } = await this.readStoreText(s.machine, homeDir, agent.address, liveTitle);
      if (gen !== this.tasksGen) return; // superseded after a stall
      // Stale read (I2): the focused agent changed while the file was read.
      const now = this.session();
      // Still worth keeping for when that agent is shown again.
      this.rememberTasks(key, parsed);
      if (now.chosen?.address !== agent.address || (now.machine ?? null) !== (s.machine ?? null)) {
        this.tasksPending = true; // read the agent now focused right away
        return;
      }
      if (this.tasks.key !== key) this.filesOpen = false;
      this.tasks = { key, parsed, read: true };
      // The terminal's own start time, for the identity check (fixes F4).
      this.terminalInfo(key, agent.address, s.machine, cx);
      cx.notify();
      this.publishTaskCount(s);
      this.loadSubTasks(s, cx);
      return;
    } finally {
      // A newer read (after a stall) owns the flags.
      if (gen === this.tasksGen) {
        this.tasksBusy = false;
        if (this.tasksPending) {
          this.tasksPending = false;
          this.loadTasks(cx);
        }
      }
    }
  }

  /** Keeps the last parsed store per agent key (bounded, most recent last). */
  rememberTasks(key, parsed) {
    if (!key || !parsed) return;
    this.taskCache.delete(key);
    this.taskCache.set(key, parsed);
    while (this.taskCache.size > TASKS_CACHE_MAX) this.taskCache.delete(this.taskCache.keys().next().value);
  }

  /**
   * The main agent's store for display: the fresh read when it is for the
   * agent shown now, else the last one read for that agent (fresh false, the
   * header shows "Refreshing…"), else nothing yet (read false).
   * @returns {{parsed: object|null, read: boolean, fresh: boolean}}
   */
  mainTasks(s) {
    if (this.tasksReady(s)) return { parsed: this.tasks.parsed, read: true, fresh: true };
    const key = s?.chosen ? `${s.chosen.address}@${s.machine ?? ""}` : null;
    const cached = key ? this.taskCache.get(key) : null;
    return cached ? { parsed: cached, read: true, fresh: false } : { parsed: null, read: false, fresh: false };
  }

  /**
   * Terminal identity info (fixes F4): state and start time from
   * `hc get --json`, cached for a minute per address@machine; seeded from the
   * terminals() snapshot so the first render already knows liveness.
   */
  terminalInfo(key, addr, machine, cx) {
    if (!this.terminals) this.terminals = new Map();
    let info = this.terminals.get(key);
    if (!info) {
      info = { state: terminals().find((k) => k.address === addr)?.state ?? null, startedAt: null, at: 0, busy: false };
      this.terminals.set(key, info);
    }
    if (info.busy || Date.now() - info.at < 60000) return info;
    info.busy = true;
    cx?.spawn(async (cx) => {
      let state = info.state;
      let startedAt = info.startedAt;
      try {
        // Ask this computer's hc: it knows remote terminals by their full
        // "<machine>/t12" address, and the remote may have no hc on PATH.
        const r = await exec("hc", ["get", "--json", addr], { timeout: 5000 });
        if (r.code === 0) {
          const raw = JSON.parse(r.stdout);
          state = typeof raw?.state === "string" ? raw.state : state;
          if (typeof raw?.created_ms === "number" && raw.created_ms > 0) startedAt = raw.created_ms;
        }
      } catch {}
      info.state = state;
      info.startedAt = startedAt;
      info.at = Date.now();
      info.busy = false;
      cx.notify();
    });
    return info;
  }

  /** The F4 identity triple for one agent's terminal: { state, app, startedAt }. */
  liveFor(agent, machine) {
    if (!agent) return null;
    const key = `${agent.address}@${machine ?? ""}`;
    const info = this.terminals?.get(key)
      ?? { state: terminals().find((k) => k.address === agent.address)?.state ?? null, startedAt: null };
    return { state: info.state, app: adapterKey(agent.app), startedAt: info.startedAt };
  }

  // ---- OpenCode process exit ---------------------------------------------
  // OpenCode never tells the plugin it is quitting (no session.deleted on
  // /exit or Ctrl+C), so its store keeps state "running". On macOS/Linux
  // Herdr stops reporting the pane as an agent and the list goes away; on
  // Windows Herdr keeps the pane's agent, so the old list stayed. The plugin
  // records its own process id (agent.pid, the per-TUI process): once that
  // process is gone the session has ended, whatever Herdr still says.

  /** The OpenCode plugin process id a parsed store names, else null. */
  agentPid(parsed) {
    const agent = parsed?.ok ? parsed.store?.agent : null;
    if (!agent || adapterKey(agent.app) !== "opencode") return null;
    return Number.isInteger(agent.pid) && agent.pid > 0 ? agent.pid : null;
  }

  /** Marks a parsed store's session ended when its OpenCode process is known gone. */
  applyAgentExit(parsed, machine) {
    const pid = this.agentPid(parsed);
    if (pid == null || this.pidAlive?.get(`${pid}@${machine ?? ""}`)?.alive !== false) return false;
    if (parsed.store.session?.state === "ended") return false;
    parsed.store.session = { ...(parsed.store.session ?? {}), state: "ended" };
    return true;
  }

  /**
   * Checks (at most every 3 s per pid, 15 s while the panel is hidden) whether
   * the OpenCode processes behind the shown stores are still running; a gone
   * one ends its session on screen. probePid() asks `ps`, or Node's
   * `process.kill(pid, 0)`. A failed check leaves the store as it is.
   */
  checkAgentExits(s, cx) {
    if (!s.chosen) return;
    this.pidAlive ??= new Map();
    const machine = s.machine ?? null;
    const shown = [this.mainTasks(s).parsed, ...this.subTerminals(s).map((k) => this.subTasks.get(k.address)?.parsed)];
    for (const parsed of shown) {
      const pid = this.agentPid(parsed);
      if (pid == null || parsed.store.session?.state === "ended") continue;
      const key = `${pid}@${machine ?? ""}`;
      const info = this.pidAlive.get(key) ?? { alive: null, at: 0, busy: false };
      this.pidAlive.set(key, info);
      // Every 3 s on screen; every 15 s while the panel is hidden (the top
      // bar's task count still follows an ended session).
      const every = this.vis?.shown === false ? 15000 : 3000;
      if (info.alive === false || info.busy || Date.now() - info.at < every) continue;
      info.busy = true;
      cx.spawn(async (cx) => {
        let alive = null;
        try {
          alive = await this.probePid(pid, machine);
        } catch {}
        info.alive = alive;
        info.at = Date.now();
        info.busy = false;
        if (alive !== false) return;
        let changed = false;
        const all = [this.tasks?.parsed, ...this.taskCache.values(), ...[...this.subTasks.values()].map((e) => e.parsed)];
        for (const p of all) if (this.applyAgentExit(p, machine)) changed = true;
        if (changed) {
          cx.notify();
          this.publishTaskCount(this.session());
        }
      });
    }
    // Bounded: forget old entries.
    while (this.pidAlive.size > 64) this.pidAlive.delete(this.pidAlive.keys().next().value);
  }

  /** Sweep stale store files on this machine (or a remote one), once per start. */
  gcTasks(machine, cx) {
    const key = machine ?? "";
    if (gcDone.has(key)) return;
    gcDone.add(key);
    cx.spawn(async (cx) => {
      try {
        const dir = await this.homeFor(machine);
        if (dir) await exec(...tasksCmd(dir, ["gc"], machine), { on: machine, timeout: 30000 });
      } catch {
        gcDone.delete(key); // binary may not be installed yet; retry later
      }
    });
  }

  /** Terminals the chosen agent started (its Herdr sub-agents). */
  subTerminals(s) {
    return s.chosen ? terminals().filter((k) => k.parent === s.chosen.address) : [];
  }

  /**
   * A sub-agent's status for display: Herdr's own when it has one, else the
   * activity its adapter recorded in the store (headless agents such as
   * `opencode run` report no Herdr status), mapped with effectiveStatus()'s
   * staleness rule; null when nothing is known.
   */
  subAgentStatus(k) {
    const st = herdrSubStatus(k);
    if (st) return st;
    const activity = this.subTasks.get(k.address)?.parsed?.store?.session?.activity;
    return activityStatus(activity, Date.now());
  }

  /**
   * Reads each Herdr sub-agent's store file the same way as the main one,
   * at most every 3 s per address with a trailing-edge read so the last
   * change in a burst is not dropped; feeds its Tasks card and the totals.
   */
  async loadSubTasks(s, cx) {
    const subs = this.subTerminals(s);
    const live = new Set(subs.map((k) => k.address));
    for (const addr of this.subTasks.keys()) if (!live.has(addr)) this.subTasks.delete(addr);
    const homeDir = await this.homeFor(s.machine);
    const now = Date.now();
    for (const k of subs) {
      const entry = this.subTasks.get(k.address) ?? { parsed: null, read: false, at: 0, busy: false, due: false };
      this.subTasks.set(k.address, entry);
      if (entry.busy || now - entry.at < 3000) {
        // Trailing edge: schedule one more read after the throttle window.
        if (!entry.due) {
          entry.due = true;
          cx.timer.after(3000 - (now - entry.at) + 50, (cx) => {
            const e = this.subTasks.get(k.address);
            if (e) e.due = false;
            this.loadSubTasks(this.session(), cx);
          });
        }
        continue;
      }
      entry.busy = true;
      entry.due = false;
      entry.at = now;
      cx.spawn(async (cx) => {
        const { parsed } = await this.readStoreText(s.machine, homeDir, k.address, k.title ?? null);
        const e = this.subTasks.get(k.address);
        if (e) {
          e.parsed = parsed;
          e.read = true;
          e.busy = false;
          e.at = Date.now();
        }
        this.publishTaskCount(s);
        cx.notify();
      });
    }
  }

  /** The main agent's and each sub-agent's task list (only visible stores). */
  taskLists(s) {
    const lists = [];
    const main = this.mainTasks(s).parsed;
    if (main?.ok && main.store.session?.state !== "ended" && listVisible(main, this.liveFor(s.chosen, s.machine))) {
      lists.push(main.store.tasks);
    }
    for (const k of this.subTerminals(s)) {
      const entry = this.subTasks.get(k.address);
      if (entry?.parsed?.ok && entry.parsed.store.session?.state !== "ended" && listVisible(entry.parsed, this.liveFor(k, s.machine))) {
        lists.push(entry.parsed.store.tasks);
      }
    }
    return lists;
  }

  /** Cancelled tasks are struck through, not counted in "x of y" (F7). */
  liveTasks(tasks) {
    return tasks.filter((t) => t.status !== "cancelled");
  }

  /** Publishes the focused tab's unfinished-task count for the sidebar badge. */
  publishTaskCount(s) {
    if (!s?.tab) return;
    const count = this.taskLists(s).reduce((n, tasks) => n + unfinishedCount(tasks), 0);
    const map = shared("ranch.taskCount") ?? {};
    if (map[s.tab.id] === count) return;
    setShared("ranch.taskCount", { ...map, [s.tab.id]: count });
  }

  /**
   * Installed adapters on the session's machine, from `ranch-tasks status --json`,
   * checked at most once a minute per machine. undefined while unknown; an
   * unreachable or missing binary counts as nothing installed ({}).
   */
  adapterState(s) {
    return this.adapterStatus?.get(s.machine ?? "")?.agents;
  }

  /**
   * Is process `pid` running on `machine`? true / false, or null when unknown.
   * `ps -p` on macOS/Linux (a tiny process); Node's process.kill(pid, 0) on
   * Windows, on a machine whose platform is unknown, or where ps can't answer.
   */
  async probePid(pid, machine) {
    this.psBroken ??= new Set();
    const mk = machine ?? "";
    let posix = false;
    if (!this.psBroken.has(mk)) {
      if (machine == null) posix = !isWin();
      else {
        const dir = await this.homeFor(machine).catch(() => null);
        posix = Boolean(dir) && !looksWindows(dir);
      }
    }
    if (posix) {
      try {
        const r = await exec("ps", ["-p", String(pid), "-o", "pid="], { on: machine, timeout: 5000 });
        const out = (r.stdout ?? "").trim();
        if (r.code === 0 && out === String(pid)) return true;
        if (r.code === 1 && out === "") return false;
      } catch {}
      this.psBroken.add(mk); // odd answer: don't guess, use Node from now on
    }
    const r = await exec("node", ["-e",
      "try{process.kill(Number(process.argv[1]),0)}catch(e){process.exit(e.code==='EPERM'?0:3)}",
      String(pid)], { on: machine, timeout: 5000 });
    return r.code === 0 ? true : r.code === 3 ? false : null;
  }

  /** Called from pump(): refreshes adapterState for the session's machine. */
  maybeCheckAdapters(machine, cx) {
    if (!this.adapterStatus) this.adapterStatus = new Map();
    const key = machine ?? "";
    const prev = this.adapterStatus.get(key);
    if (prev && (prev.busy || Date.now() - prev.at < 60000)) return;
    this.adapterStatus.set(key, { agents: prev?.agents, at: Date.now(), busy: true });
    cx.spawn(async (cx) => {
      let agents = {};
      try {
        const dir = await this.homeFor(machine);
        const r = dir ? await exec(...tasksCmd(dir, ["status", "--json"], machine), { on: machine, timeout: 10000 }) : null;
        if (r && r.code === 0) agents = JSON.parse(r.stdout).agents ?? {};
      } catch {}
      this.adapterStatus.set(key, { agents, at: Date.now(), busy: false });
      cx.notify();
    });
  }

  /** The Set up button: runs ranch-tasks install on the session's machine. */
  async setUpTasks(cx) {
    if (this.settingUp) return;
    this.settingUp = true;
    this.setupResult = null;
    cx.notify();
    const s = this.session();
    const homeDir = await this.homeFor(s.machine);
    let result = "missing";
    if (homeDir) {
      let r = null;
      try {
        r = await exec(...tasksCmd(homeDir, ["install", "--yes"], s.machine), { on: s.machine });
      } catch {}
      if (!bridgeMissing(r)) {
        const out = `${r.stdout.trim()}\n${r.stderr.trim()}`.trim();
        result = out || (r.code === 0 ? "Done." : "Failed.");
      }
    }
    // A remote machine that never had task reporting: copy this computer's
    // bridge there and install it (lib/remote-bridge.js).
    if (result === "missing" && s.machine) {
      const pushed = await pushBridge({
        exec, machine: s.machine, localHome: home(), readLocal: (p) => readTextFile(p),
        localWindows: isWin(), remoteHome: homeDir,
      });
      result = pushed.text;
      this.adapterStatus?.delete(s.machine);
    }
    this.settingUp = false;
    this.setupResult = result;
    cx.notify();
    if (result !== "missing") this.loadTasks(cx);
  }

  // ---- git --------------------------------------------------------------

  async refreshGit(cx) {
    const op = this.ctx.beginGit();
    if (!op) return;
    const git = (args) => exec("git", args, { cwd: op.cwd, on: op.machine, timeout: 10000 });
    const startedAt = Date.now();
    let result;
    let at = null;
    try {
      // The sidebar reads the same repo: a summary it (or this panel) shared
      // within half the refresh interval, and after the last repo change,
      // leaves only the files and commits to read (lib/share.js).
      const everyMs = this.gitEveryMs({ machine: op.machine }, resolveSettings(shared(SETTINGS_KEY)));
      const hit = sharedGitSummary(shared(GIT_SHARE_KEY), op.machine, op.cwd,
        Math.max(startedAt - everyMs / 2, this.ctx.changedAt));
      if (hit) {
        const details = await repoDetails(git, hit.summary.base ?? null, { commits: 5 });
        result = { status: "ok", summary: hit.summary, details };
        at = hit.at; // the summary's age, for "as of" and the next refresh
      } else {
        result = await repoSnapshot(git, {
          commits: 5,
          meta: this.gitMeta,
          metaKey: op.machine ?? "",
          now: startedAt,
        });
        if (result?.status === "ok" && result.summary) {
          setShared(GIT_SHARE_KEY, withGitSummary(shared(GIT_SHARE_KEY), op.machine, op.cwd, result.summary, startedAt, Date.now()));
        }
      }
    } catch {
      result = { status: "failed", summary: null, details: null };
    }
    // Filed under the context that started the read, even if the user moved on.
    if (this.ctx.finishGit(op, result, at ?? Date.now())) this.syncGitWatch();
    cx.notify();
  }

  /** Keeps exactly the current local repo's top watched. */
  syncGitWatch() {
    const e = this.ctx.gitEntry();
    this.gitWatch.setWanted(this.ctx.current.machine == null && e?.top ? [e.top] : []);
  }

  async refreshPr(cx) {
    const op = this.ctx.beginPr();
    if (!op) return;
    // First stderr line, for the quiet error note (I6).
    const stderrLine = (r) => (r.stderr ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? null;
    const gh = (cmd, args) => exec(cmd, args, { cwd: op.cwd, on: op.machine, timeout: 15000 });
    // The sidebar looks up the same branch's PR: use its answer when it is
    // new enough for this panel's cadence and the last repo change.
    const top = this.ctx.git.get(op.key)?.summary?.top ?? null;
    const shareKey = top ? prBranchKey(op.machine, top, op.branch) : null;
    const startedAt = Date.now();
    const hit = shareKey
      ? sharedPr(shared(PR_SHARE_KEY), shareKey,
        Math.max(startedAt - this.prEveryMs(resolveSettings(shared(SETTINGS_KEY))) / 2, this.ctx.changedAt))
      : undefined;
    if (hit) {
      if (this.ctx.finishPr(op, { parsed: hit.parsed, failed: false, error: null }, hit.at)) cx.notify();
      return;
    }
    let res;
    try {
      const r = await ghLimit.run(() => runGh(gh, ["pr", "view", op.branch, "--json", PR_JSON_FIELDS]), { front: true });
      if (r.missing) {
        // gh's finishPr coerces failed to Boolean, so the missing note rides
        // on `error` instead of a "missing" failed value.
        res = { parsed: null, failed: true, error: "GitHub CLI not found" };
      } else if (r.code === 0) {
        try {
          res = { parsed: parsePr(JSON.parse(r.stdout)), failed: false, error: null };
        } catch {
          res = { parsed: null, failed: true, error: stderrLine(r) ?? "gh pr view failed" };
        }
      } else if (/no pull request/i.test(r.stderr ?? "")) {
        res = { parsed: null, failed: false, error: null }; // no PR for this branch
      } else {
        res = { parsed: null, failed: true, error: stderrLine(r) ?? "gh pr view failed" };
      }
    } catch {
      res = { parsed: null, failed: true, error: null };
    }
    if (shareKey && !res.failed) setShared(PR_SHARE_KEY, withPr(shared(PR_SHARE_KEY), shareKey, res.parsed, startedAt, Date.now()));
    if (this.ctx.finishPr(op, res, Date.now())) cx.notify();
  }

  /** The 1 s heartbeat: session changes, task re-reads and refresh cadence. */
  pump(cx) {
    const now = Date.now();
    const set = resolveSettings(shared(SETTINGS_KEY));
    const s = this.session();
    const key = `${s.machine ?? ""}|${s.cwd ?? ""}`;
    if (key !== this.sessionKey) {
      this.sessionKey = key;
      this.filesOpen = false;
      this.ciOpen = null;
      const tkey = s.chosen ? `${s.chosen.address}@${s.machine ?? ""}` : null;
      if (tkey !== this.tasks.key) this.loadTasks(cx);
      else this.loadSubTasks(s, cx);
    }
    // The focused agent can change without the folder changing (I2): reload
    // its store and drop everything bound to the previous agent.
    const akey = s.chosen ? `${s.chosen.address}@${s.machine ?? ""}` : null;
    if (akey !== this.agentKey) {
      this.agentKey = akey;
      this.subTasks.clear();
      this.filesOpen = false;
      this.ciOpen = null;
    }
    // A TUI session switch changes the terminal title with no event: re-read
    // the pointer so the list follows the session now on screen.
    const tk = s.chosen
      ? `${s.chosen.address}@${s.machine ?? ""}|${normalizeTitle(s.chosen.title ?? panes().find((p) => p.terminal === s.chosen.address)?.title ?? null) ?? ""}`
      : null;
    if (tk !== this.titleKey) {
      this.titleKey = tk;
      this.loadTasks(cx);
    }
    // loadTasks guards itself (and takes over from a stalled read).
    if (akey !== this.tasks.key) this.loadTasks(cx);
    const shown = this.vis.check();
    // Only needed while the store is missing (to offer Set up), once a minute.
    if (shown && s.chosen && this.tasks.parsed && !this.tasks.parsed.ok && this.tasks.parsed.reason === "missing") {
      this.maybeCheckAdapters(s.machine, cx);
    }
    // Keep the terminal's identity info (fixes F4) fresh, and gc remote
    // machines' stale store files once per app start (fixes F5).
    if (s.chosen) {
      this.terminalInfo(`${s.chosen.address}@${s.machine ?? ""}`, s.chosen.address, s.machine, cx);
      this.checkAgentExits(s, cx);
      if (s.machine) this.gcTasks(s.machine, cx);
    }
    // The tasks folder is only watched locally; poll a remote machine's store.
    if (s.machine != null && s.chosen && now - (this.tasksReadAt ?? 0) >= 5000) {
      this.tasksReadAt = now;
      this.loadTasks(cx);
    }
    // Everything below only feeds what the panel draws: skip it while hidden.
    // On show, the first tick finds git/PR due (or marked dirty by the watch).
    if (!shown) return;
    // The context may have changed since the last pump (render can switch it
    // earlier): make the schedule below act on the session being drawn.
    if (this.ctx.select(s.machine, s.cwd)) this.syncGitWatch();
    // Git: immediately on change, then gitEveryMs (a safety net locally, where
    // watchFolder sees changes; refresh.remoteGitSec on another machine).
    if (this.ctx.shouldRefreshGit(now, this.gitEveryMs(s, set))) this.refreshGit(cx);
    // PR: every refresh.prSec, 20 s while CI checks are pending (I5). The
    // read always queries the current context's branch, so a branch change
    // re-reads it (I7).
    if (this.ctx.shouldRefreshPr(now, this.prEveryMs(set))) this.refreshPr(cx);
    // Recorded PRs ("Opened by this agent"): fetch each URL's real state and
    // title at the branch PR's cadence, one lookup per URL at a time.
    const recordedTtl = Math.max(5, set.refresh.prSec) * 1000; // not the 20 s CI-pending cadence
    if (recordedTtl !== this.recordedPrTtl) {
      this.recordedPrTtl = recordedTtl;
      this.recordedPrCache = createTtlCache(recordedTtl, { max: 100 });
    }
    this.recordedPrCache.prune(now);
    if (s.cwd) {
      for (const p of this.recordedPrs(s, this.ctx.prEntry()?.parsed ?? null)) {
        if (!this.recordedPrBusy.has(p.url) && this.recordedPrCache.get(p.url, now) === undefined) {
          this.lookupRecordedPr(cx, s, p.url);
        }
      }
    }
    // The shared PR registry (~/.herdr/ranch/prs.json): what any terminal's
    // agent opened on this repo + branch. One small file read, at most every
    // few seconds (the tasks watcher also flags it) — recordedPrs() merges it.
    // Another machine's file is a remote call each time: refresh.remoteGitSec.
    const regKey = `${s.machine ?? ""}`;
    const regEvery = s.machine != null ? Math.max(3000, set.refresh.remoteGitSec * 1000) : 3000;
    if (this.prRegistry.key !== regKey || this.prRegistry.dirty || now - this.prRegistry.at >= regEvery) {
      this.loadPrRegistry(cx);
    }
  }

  /**
   * Git re-read cadence: refresh.remoteGitSec on another machine; locally 30 s,
   * or 2 min while the repo's folder watch is healthy (it re-reads on change).
   */
  gitEveryMs(s, set) {
    if (s.machine != null) return Math.max(1, set.refresh.remoteGitSec) * 1000;
    const top = this.ctx.gitEntry()?.top;
    return top && this.gitWatch.healthy(top) ? WATCHED_REREAD_MS : 30000;
  }

  /** PR re-read cadence: 20 s while CI checks are pending (I5), else refresh.prSec. */
  prEveryMs(set) {
    const pending = (this.ctx.prEntry()?.parsed?.checks?.pending ?? 0) > 0;
    return pending ? 20000 : Math.max(5, set.refresh.prSec) * 1000;
  }

  /** One registry read (chosen machine's home), gated by loadPrRegistry. */
  async loadPrRegistry(cx) {
    if (this.prRegistry.busy) {
      this.prRegistry.dirty = true;
      return;
    }
    const s = this.session();
    const key = `${s.machine ?? ""}`;
    this.prRegistry.busy = true;
    try {
      const homeDir = await this.homeFor(s.machine);
      let parsed = null;
      if (homeDir) {
        try {
          const text = await readTextFile(`${homeDir}/${PRS_FILE}`, { on: s.machine });
          parsed = parsePrRegistry(text);
        } catch {}
      }
      if (key !== `${this.session().machine ?? ""}`) return; // stale read
      this.prRegistry = { key, parsed, at: Date.now(), busy: false, dirty: false };
      cx.notify();
    } finally {
      if (this.prRegistry.busy) this.prRegistry.busy = false;
    }
  }

  /** One recorded PR's state/title, parsed like the branch PR's. */
  async lookupRecordedPr(cx, s, url) {
    this.recordedPrBusy.add(url);
    try {
      // Another mod (the sidebar) may have looked this URL up just now.
      const hit = sharedPr(shared(PR_SHARE_KEY), prUrlKey(url), Date.now() - this.recordedPrTtl / 2);
      if (hit) {
        this.recordedPrCache.set(url, hit.parsed, hit.at);
      } else {
        const startedAt = Date.now();
        const gh = (cmd, args) => exec(cmd, args, { cwd: s.cwd, on: s.machine, timeout: 15000 });
        // Normal priority: the branch PR's lookup queues ahead of this (front).
        const r = await ghLimit.run(() => runGh(gh, ["pr", "view", url, "--json", PR_JSON_FIELDS]));
        let parsed = null;
        if (r.code === 0) {
          try {
            parsed = parsePr(JSON.parse(r.stdout));
            setShared(PR_SHARE_KEY, withPr(shared(PR_SHARE_KEY), prUrlKey(url), parsed, startedAt, Date.now()));
          } catch {
            parsed = null;
          }
        }
        this.recordedPrCache.set(url, parsed, Date.now());
      }
    } catch {
      this.recordedPrCache.set(url, null, Date.now()); // retried after the TTL
    }
    this.recordedPrBusy.delete(url);
    cx.notify();
  }

  // ---- ui ---------------------------------------------------------------

  render(cx) {
    if (this.activity) return this.activityView();
    // Left-edge drag strip on the panel column with a hover cue (lib/edge-grip.js).
    this.grip ??= new EdgeGrip({
      id: "panel", side: "left", min: 280, max: 640, div, theme, run,
      width: () => this.grip.measured ?? 360,
    });
    return this.grip.wrap(this.renderBody(cx), theme().surface);
  }

  renderBody(cx) {
    const t = theme();
    const set = resolveSettings(shared(SETTINGS_KEY));
    const s = this.session();
    // render can run right after a tab switch, before the 1 s pump: make sure
    // everything below reads the context being drawn.
    this.ctx.select(s.machine, s.cwd);
    try { this.vw = globalThis.window.viewport_size().width; } catch {}
    // One page, like a record view: the chat's title and chips on top, then sections split by thin lines, all scrolling.
    const frame = v_flex()
      .id("ranch-session-root")
      .size_full()
      .bg(t.background)
      .text_size(12.5)
      .text_color(t.foreground)
      .on_size_change((size, cx) => {
        this.size = size;
        cx.notify();
      });
    frame.child(this.header(t, s));
    const body = v_flex().id("ranch-session-body").flex_1().min_h(0).overflow_y_scrollbar().pb(16);
    if (!s.tab) return frame.child(body.child(this.emptySection(t, "Session", "No tab focused.")));
    if (s.inTab.length > 1) body.child(div().px(14).pt(12).child(this.picker(t, s)));
    const wfData = this.wfEnsure(s, cx);
    const wfOff = Boolean(this.wfPref(s.tab?.id).off);
    if (s.chosen) {
      body.child(this.detailsSection(t, s, wfData, wfOff));
      body.child(this.statusSection(t, s) ?? this.emptySection(t, "Status", "Nothing reported yet."));
    } else body.child(this.emptySection(t, "Agent", "No agent in this tab."));
    if (wfData && !wfData.none && !wfOff) body.child(this.wayfinderCard(t, s, cx));
    if (s.chosen && set.session.tasks) body.child(this.tasksCard(t, s, null));
    if (s.chosen) {
      const subs = this.subsCard(t, s);
      if (subs) body.child(subs);
      for (const card of this.subTaskCards(t, s)) body.child(card);
    }
    if (set.session.git) {
      const git = this.gitCard(t, s, set);
      if (git) body.child(git);
      for (const node of this.prExtras(t, s, set)) body.child(node);
    }
    return frame.child(body);
  }

  /** The chat's name, as the inbox gives it: a tab someone named, else a telling terminal title, else the program. */
  chatTitle(s) {
    if (!s.chosen) return s.tab?.name || "Session";
    const k = terminals().find((x) => x.address === s.chosen.address);
    const own = String(k?.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
    return (s.tab?.named && s.tab.name) || (own && own !== s.chosen.address && !/^[~/]/.test(own) ? own : "") || s.chosen.program?.name || s.tab?.name || "Session";
  }

  /** The Ranch outcome the agent last reported, or null. */
  outcomeOf(s) {
    const parsed = s.chosen ? this.mainTasks(s)?.parsed : null;
    const o = parsed?.ok ? parsed.store.session?.outcome : null;
    return o?.state ? o : null;
  }

  outcomeLook(t, o) {
    return {
      label: { done: "Done", pending: "Pending", input: "Input needed", blocked: "Blocked" }[o.state] ?? o.state,
      color: { done: t.done, pending: t.working, input: "#b7791f", blocked: t.blocked }[o.state] ?? t.muted,
    };
  }

  /** A rounded outline chip under the title: an icon or a dot, then a word. */
  chip(t, id, text, { icon, dot, color, onClick } = {}) {
    return h_flex().id(`chip-${id}`).flex_none().h(24).px(9).gap(6).items_center().rounded(12)
      .border(1).border_color(t.border).bg(t.background).text_size(12).text_color(color ?? t.foreground)
      .when(Boolean(dot), (el) => el.child(div().flex_none().size(8).rounded(4).bg(dot)))
      .when(Boolean(icon), (el) => el.child(svg(icon).size(12).flex_none().text_color(t.dim)))
      .child(div().truncate().child(text))
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((h) => h.bg(t.hover)).on_click(onClick));
  }

  editProject(s) {
    openOverlay({ mod: "t3r-inbox", kind: "dialog", frame: "none", width: 384, props: { editProject: s.chosen.address } });
  }

  labelsOf(s) {
    return terminals().find((k) => k.address === s.chosen?.address)?.labels ?? {};
  }

  /** Status, project, task progress and age, as chips. */
  chipRow(t, s) {
    const o = this.outcomeOf(s);
    const project = String(this.labelsOf(s)["ranch.project"] ?? "").trim();
    const tot = this.totals(s);
    const row = h_flex().gap(6).flex_wrap().items_center().min_w(0);
    if (o) {
      const { label, color } = this.outcomeLook(t, o);
      row.child(this.chip(t, "outcome", label, { dot: color }));
    }
    if (s.status === "working") row.child(this.chip(t, "status", stateWord(s.status), { icon: "mods/ranch-session/spinner.svg" }));
    row.child(this.chip(t, "project", project || "No project", {
      icon: "mods/ranch-session/folder-kanban.svg", color: project ? t.foreground : t.dim, onClick: () => this.editProject(s),
    }));
    if (tot?.total) row.child(this.chip(t, "tasks", `${tot.done}/${tot.total}`, { icon: "mods/ranch-session/check.svg" }));
    return row;
  }

  /** Key-value rows: project, what it waits on, tags, folder, agent. */
  detailsSection(t, s, wf = null, wfOff = false) {
    const labels = this.labelsOf(s);
    const project = String(labels["ranch.project"] ?? "").trim();
    const tags = String(labels["ranch.tags"] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const o = this.outcomeOf(s);
    const sec = this.cardShell(t).gap(2).child(div().mb(6).child(this.cardTitle(t, "Details")));
    const row = (id, label, value, { icon, iconColor, valueColor, extra, onClick } = {}) =>
      h_flex().id(`det-${id}`).gap(8).items_center().min_w(0).h(28).text_size(13)
        .child(div().flex_none().w(84).text_color(t.dim).child(label))
        .child(h_flex().id(`det-v-${id}`).flex_1().min_w(0).gap(7).items_center().px(5).h(26).rounded(5)
          .when(Boolean(onClick), (el) => el.cursor_pointer().hover((h) => h.bg(t.hover)).on_click(onClick))
          .when(Boolean(icon), (el) => el.child(svg(icon).size(14).flex_none().text_color(iconColor ?? t.dim)))
          .child(div().flex_shrink(1).min_w(0).truncate().text_color(valueColor ?? t.foreground).child(value))
          .when(Boolean(extra), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().text_color(t.dim).child(extra))));
    sec.child(row("project", "Project", project || "Set project…", {
      icon: "mods/ranch-session/folder-kanban.svg", valueColor: project ? t.foreground : t.dim,
      extra: s.space?.name ? `in ${s.space.name}` : "", onClick: () => this.editProject(s),
    }));
    if (o?.blocker) {
      const input = o.state === "input";
      sec.child(row("waits", input ? "You do" : "Waits on", o.blocker, {
        icon: input ? "mods/ranch-session/hand.svg" : "mods/ranch-session/clock.svg",
        iconColor: input ? "#b7791f" : t.blocked,
      }));
    }
    if (tags.length) sec.child(row("tags", "Tags", tags.join(", "), { icon: "mods/ranch-session/tag.svg" }));
    if (s.cwd) {
      const parts = s.cwd.split(/[\\/]/).filter(Boolean);
      const home = /^\/(Users|home)\/[^/]+/;
      const parent = s.cwd.replace(home, "~").split(/[\\/]/).slice(0, -1).join("/");
      sec.child(row("folder", "Folder", parts[parts.length - 1] ?? s.cwd, { icon: "mods/ranch-session/folder.svg", extra: parent }));
    }
    if (wf) {
      const name = (m) => m.map.title.replace(/\s*[\u2013-].*$/, "").slice(0, 26);
      const decided = (m) => `${m.tickets.filter((x) => x.state === "closed").length}/${m.tickets.length} decided`;
      const pickOpen = this.wfMapOpen ?? false;
      const none = wfOff || wf.none;
      sec.child(row("wayfinder", "Wayfinder", none ? "None" : name(wf), {
        icon: pickOpen ? "mods/ranch-session/chevron-down.svg" : "mods/ranch-session/chevron-right.svg",
        valueColor: none ? t.dim : t.foreground, extra: none ? (wf.all.length ? `${wf.all.length} map${wf.all.length === 1 ? "" : "s"}` : "") : decided(wf),
        onClick: (_e, cx2) => { this.wfMapOpen = !pickOpen; cx2.notify(); },
      }));
      if (pickOpen) {
        // A row's text button (Archive, Restore) acts on its map without picking it.
        const act = (id, label, fn) => div().id(`wf-act-${id}`).flex_none().px(5).h(18).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((h) => h.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx2) => { cx2.stop_propagation(); fn(); cx2.notify(); }).child(label);
        const pick = (id, label, on, extra, patch, action = null) => h_flex().id(`wf-pick-${id}`).gap(7).items_center().h(26).px(6).rounded(5).cursor_pointer()
          .hover((h) => h.bg(t.hover))
          .on_click((_e, cx2) => { if (patch) { this.wfSetPref(s.tab?.id, patch); this.wfMapOpen = false; } cx2.notify(); })
          .child(div().flex_none().size(6).rounded(3).bg(on ? t.done : "#00000000"))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(on ? t.foreground : t.muted).child(label))
          .when(Boolean(extra), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(extra)))
          .when(Boolean(action), (el) => el.child(action));
        const shelf = this.wfShelfOpen ?? false;
        sec.child(v_flex().ml(92).mb(4).gap(1).p(3).rounded(6).bg(t.raised).border(1).border_color(t.border)
          .children([
            ...wf.all.map((m) => pick(m.dir, name(m), !none && m.dir === wf.dir, decided(m), { map: m.dir, off: false },
              act(`archive-${m.dir}`, "Archive", () => this.wfArchive(m.dir, true)))),
            pick("off", "None", none, "", { off: true }),
            ...(wf.archived.length ? [
              h_flex().id("wf-shelf").gap(6).items_center().h(24).px(6).mt(2).rounded(5).cursor_pointer().hover((h) => h.bg(t.hover))
                .on_click((_e, cx2) => { this.wfShelfOpen = !shelf; cx2.notify(); })
                .child(div().flex_1().text_size(11.5).text_color(t.dim).child(`Archived ${wf.archived.length}`))
                .child(svg(shelf ? "mods/ranch-session/chevron-down.svg" : "mods/ranch-session/chevron-right.svg").size(11).text_color(t.dim)),
              ...(shelf ? wf.archived.map((m) => pick(`arch-${m.dir}`, name(m), false, decided(m), null,
                act(`restore-${m.dir}`, "Restore", () => this.wfArchive(m.dir, false)))) : []),
            ] : []),
          ]));
      }
    }
    const pic = this.programIcon(s.chosen.program, 14, t.foreground);
    sec.child(h_flex().id("det-agent").gap(8).items_center().min_w(0).h(28).text_size(13)
      .child(div().flex_none().w(84).text_color(t.dim).child("Agent"))
      .child(h_flex().flex_1().min_w(0).gap(7).items_center().px(5)
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().flex_none().child(s.chosen.program?.name ?? "agent"))
        .child(div().min_w(0).truncate().text_color(t.dim).child(`${s.chosen.address}${s.status ? ` · ${stateWord(s.status)}` : ""}`))));
    return sec;
  }

  /** The outcome as prose: why it has this status, the next step, and when it was said. */
  statusSection(t, s) {
    const o = this.outcomeOf(s);
    if (!o) return null;
    const { label, color } = this.outcomeLook(t, o);
    const age = o.at != null ? ageLabel(Math.max(0, Date.now() - o.at))?.replace(/^as of /, "") : null;
    return this.cardShell(t).gap(10)
      .child(h_flex().gap(8).items_center().min_w(0)
        .child(this.cardTitle(t, "Status"))
        .child(div().flex_1())
        .child(h_flex().flex_none().gap(5).items_center().text_size(12).text_color(color)
          .child(div().size(7).rounded(4).bg(color)).child(label)))
      .when(Boolean(o.text), (el) => el.child(div().id("status-text").text_size(13).text_color(t.foreground).min_w(0).child(o.text.split("\n")[0])))
      .when(Boolean(o.next), (el) => el.child(h_flex().id("status-next").gap(5).items_start().text_size(13).text_color(t.foreground).min_w(0)
        .child(div().flex_none().text_size(13).font_family("Helvetica Neue").font_weight(700).text_color(t.foreground).child("Next:"))
        .child(div().flex_1().min_w(0).child(o.next))))
      .when(Boolean(age), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`${age} ago via Ranch`)));
  }

  /** A section with nothing in it yet: its title and a quiet line on one row. */
  emptySection(t, title, note) {
    return this.cardShell(t).child(h_flex().gap(10).items_center().min_w(0)
      .child(this.cardTitle(t, title))
      .child(div().min_w(0).truncate().text_size(13).text_color(t.dim).child(note)));
  }

  /** The chosen tab's content, into the panel's scrolling middle. */
  fillTab(root, t, s, set, tab, cx) {
    if (tab === "wayfinder") {
      const card = this.wayfinderCard(t, s, cx);
      if (card) root.child(card);
      return root;
    }
    if (tab === "lastrun") {
      const last = s.chosen ? this.summaryCard(t, s) : null;
      root.child(last ?? div().text_size(12).text_color(t.dim).px(12).py(10).child(s.chosen ? "No run summary yet." : "No agent in this tab"));
      return root;
    }
    if (!s.tab) {
      root.child(div().text_size(12.5).text_color(t.dim).px(12).py(10).child("No tab focused"));
      return root;
    }
    if (s.inTab.length > 1) root.child(this.picker(t, s));
    if (!s.chosen) {
      // No agent: no tasks or sub-agents, but the tab's git state still applies.
      root.child(div().text_size(12).text_color(t.dim).px(12).py(10).child("No agent in this tab"));
      if (set.session.git) {
        const git = this.gitCard(t, s, set);
        if (git) root.child(git);
        for (const node of this.prExtras(t, s, set)) root.child(node);
      }
      return root;
    }
    // Tasks first (R-SD-1): the main agent's card, then each sub-agent's.
    if (tab === "subagents") {
      // Sub-agents: the list, then each sub-agent's own task card.
      const subs = this.subsCard(t, s);
      if (subs) root.child(subs);
      const cards = this.subTaskCards(t, s);
      for (const card of cards) root.child(card);
      if (!subs && !cards.length) root.child(div().text_size(12).text_color(t.dim).px(12).py(10).child("No sub-agents in this run."));
      return root;
    }
    if (set.session.tasks) root.child(this.tasksCard(t, s, null));
    if (set.session.git) {
      const git = this.gitCard(t, s, set);
      if (git) root.child(git);
      for (const node of this.prExtras(t, s, set)) root.child(node);
    }
    return root;
  }

  /** The PR card plus the quiet failure notes under it (I3, I6). */
  prExtras(t, s, set) {
    const nodes = [];
    const pr = this.prCard(t, s, set);
    if (pr) nodes.push(pr);
    const pe = this.ctx.prReady() ? this.ctx.prEntry() : null;
    if (pe?.failed) {
      // Only the first stderr line; the full output stays out of the panel.
      nodes.push(div().text_size(12).text_color(t.dim).px(12).py(10).child(pe.error ?? "gh pr view failed"));
    }
    return nodes;
  }

  /** The chat's title and address, the close button, and the chips under them. */
  header(t, s) {
    const pic = s.chosen ? this.programIcon(s.chosen.program, 15, t.foreground) : null;
    const top = h_flex().gap(8).items_center().min_w(0)
      .when(Boolean(pic), (el) => el.child(div().flex_none().size(26).rounded(7).bg(t.raised).border(1).border_color(t.border)
        .flex().items_center().justify_center().child(pic)))
      .child(div().flex_shrink(1).min_w(0).truncate().text_size(15).font_semibold().child(this.chatTitle(s)))
      .when(Boolean(s.chosen?.address), (el) => el.child(div().flex_none().text_size(13).text_color(t.dim).child(s.chosen.address)))
      .child(div().flex_1().min_w(0))
      .child(
        div()
          .id("session-close")
          .size(22)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .hover((h) => h.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("layout.hide", { id: "panel" }))
          .child(svg("mods/ranch-session/x.svg").size(12))
      );
    const block = v_flex().flex_none().mx(14).pt(14).pb(12).gap(10).border_b(1).border_color(t.border).child(top);
    if (s.chosen) block.child(this.chipRow(t, s));
    return block;
  }

  /** The chosen chat's project (Ranch, label ranch.project), with a click to set or change it (t3r-inbox's Project dialog). */
  projectRow(t, s) {
    const address = s.chosen?.address;
    if (!address || (s.chosen.app && s.chosen.app !== "claude-code")) return null;
    const name = String(terminals().find((k) => k.address === address)?.labels?.["ranch.project"] ?? "").trim();
    const edit = () => openOverlay({ mod: "t3r-inbox", kind: "dialog", frame: "none", width: 384, props: { editProject: address } });
    return h_flex().h(32).flex_none().px(12).gap(6).items_center().min_w(0).border_b(1).border_color(t.border).text_size(12)
      .child(div().flex_none().text_color(t.dim).child(s.space?.name ? `${s.space.name} /` : "Project"))
      .child(div().id("session-project").min_w(0).px(6).h(22).flex().items_center().rounded(5).cursor_pointer().truncate()
        .when(Boolean(name), (el) => el.font_medium().text_color(t.foreground))
        .when(!name, (el) => el.text_color(t.dim))
        .hover((h) => h.bg(t.hover).text_color(t.foreground))
        .on_click(edit)
        .child(name || "Set project…"));
  }

  /** Completed/total across the chosen agent's tasks and its sub-agents'. */
  totals(s) {
    return totalsOf(this.taskLists(s).map((tasks) => this.liveTasks(tasks)));
  }

  picker(t, s) {
    return h_flex().gap(6).flex_wrap().children(
      s.inTab.map((a) => {
        const on = a.address === s.chosen.address;
        const pic = this.programIcon(a.program, 13, t.foreground);
        return h_flex()
          .id(`pick-${a.address}`)
          .h(22)
          .px(8)
          .rounded(8)
          .gap(6)
          .items_center()
          .bg(on ? t.selected : t.raised)
          .cursor_pointer()
          .hover((h) => h.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => this.choose(a, cx))
          .when(pic, (el) => el.child(pic))
          .child(
            div()
              .text_size(10.5)
              .font_semibold()
              .text_color(t[a.status] ?? t.foreground)
              .child(STATUS_LABEL[a.status] ?? a.program?.name ?? "agent")
          );
      })
    );
  }

  // ---- card building blocks ---------------------------------------------

  /** A panel card: thin border, rounded, slightly darker than the panel. */
  cardShell(t) {
    return v_flex().flex_none().border_b(1).border_color(t.border).mx(14).py(14).gap(6);
  }

  /** A section label: small caps-style, quieter than the content under it. */
  cardTitle(t, text) {
    return div().text_size(13.5).font_semibold().text_color(t.foreground).min_w(0).truncate().child(String(text));
  }

  /** A count beside a section label ("7/9"), in the content colour. */
  countChip(t, text) {
    return div().flex_none().h(18).min_w(18).px(5).rounded(9).border(1).border_color(t.border).flex().items_center().justify_center()
      .text_size(10.5).text_color(t.dim).child(text);
  }

  /** A small tinted pill: "Open", "Approved", an agent's status word, … */
  pill(t, text, token) {
    const el = div()
      .flex_none()
      .h(16)
      .px(5)
      .rounded(4)
      .text_size(10.5)
      .font_medium()
      .flex()
      .items_center()
      .child(text);
    // Draft (token "dim") gets the quiet raised look; the rest a ~18% tint.
    if (token === "dim") return el.bg(t.raised).text_color(t.dim);
    return el.bg(`${t[token]}2e`).text_color(t[token]);
  }

  /** The status dot + lowercase word a sub-agent row shows at its right. */
  subStatus(t, st) {
    const word = st ? stateWord(st) : "·";
    const color = st ? t[st] : t.dim;
    return [
      div().flex_none().size(6).rounded(3).bg(color),
      div().flex_none().text_size(10.5).text_color(color).child(word),
    ];
  }

  /** Tiny dim action label (Peek, Keep as tab) at a row's right. */
  smallDim(t, id, label, act) {
    return div()
      .id(id)
      .h(18)
      .px(5)
      .flex_none()
      .rounded(4)
      .text_size(10)
      .text_color(t.dim)
      .flex()
      .items_center()
      .cursor_pointer()
      .hover((h) => h.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => act(cx))
      .child(label);
  }

  /** Text that opens a URL: underline on hover and a pointer cursor. */
  linkEl(t, id, text, url, color) {
    return div()
      .id(id)
      .min_w(0)
      .truncate()
      .text_size(12)
      .text_color(color ?? t.foreground)
      // Dashed bottom border on hover (gpui has no dotted underline); kept in the
      // surface colour otherwise so hovering never shifts the layout.
      .when(Boolean(url), (el) => el.cursor_pointer().border_b(1).border_dashed().border_color(t.background)
        .hover((h) => h.border_color(t.dim)).on_click(() => this.openUrl(url)))
      .child(text);
  }

  openUrl(url) {
    const platform = appWindow()?.platform;
    if (platform === "windows") exec("cmd", ["/c", "start", "", url]).catch(() => {});
    else if (platform === "linux") exec("xdg-open", [url]).catch(() => {});
    else exec("open", [url]).catch(() => {});
  }

  programIcon(program, size, color) {
    if (!program?.icon) return null;
    return program.tint
      ? svg(program.icon).size(size).flex_none().text_color(color)
      : image(program.icon).w(size).h(size).flex_none();
  }

  // ---- git card ----------------------------------------------------------

  /**
   * True once git has been read for this tab's folder. The per-context cache
   * (gitctx) answers for the context the tab is showing: a tab change keeps
   * the previous folder's cached data on screen (refreshed silently), an
   * unseen one shows "Refreshing…" instead of another repo's branch.
   */
  gitReady(s) {
    this.ctx.select(s.machine, s.cwd);
    return this.ctx.gitReady();
  }

  /** True once the PR lookup has finished for this tab's folder+branch. */
  prReady(s) {
    this.ctx.select(s.machine, s.cwd);
    return this.ctx.prReady();
  }

  /** True once the chosen agent's own store has been read (not the previous tab's). */
  tasksReady(s) {
    const key = s.chosen ? `${s.chosen.address}@${s.machine ?? ""}` : null;
    return this.tasks.read && this.tasks.key === key;
  }

  /** The "Refreshing…" badge a card header shows while its data loads. */
  refreshing(t) {
    return h_flex().gap(5).items_center().flex_none().text_size(11).text_color(t.dim)
      .child(svg("mods/ranch-session/spinner.svg").size(11).flex_none().text_color(t.working).spin(900))
      .child("Refreshing\u2026");
  }

  /** Dim "as of 12s" badge: the data on screen is that old. */
  asOf(t, label) {
    return div().flex_none().text_size(11).text_color(t.dim).child(label);
  }

  gitCard(t, s, set) {
    const card = this.cardShell(t);
    const ready = this.gitReady(s);
    // Header badge: "Refreshing…" with nothing cached, "as of …" once the
    // data is older than the cadence. Background refreshes stay silent.
    const age = this.ctx.gitAge(Date.now());
    const badge = !s.cwd
      ? null
      : !ready
        ? this.refreshing(t)
        : age != null && age > this.gitEveryMs(s, set)
          ? this.asOf(t, ageLabel(age))
          : null;
    card.child(
      h_flex().gap(6).items_center().min_w(0)
        .child(this.cardTitle(t, "Git"))
        .child(div().flex_1().min_w(0))
        .when(Boolean(badge), (el) => el.child(badge))
    );
    if (!s.cwd) {
      card.child(div().text_size(12).text_color(t.dim).child("—"));
      return card;
    }
    // Another folder's data would mislead: wait for this tab's read.
    if (!ready) return card;
    const e = this.ctx.gitEntry();
    const sum = e?.summary ?? null;
    // Not a repo: nothing to show, so no card. A failed read still says so.
    if (!sum && !e?.failed) return null;
    if (!sum) {
      card.child(div().text_size(12).text_color(t.dim).child("Git unavailable"));
      return card;
    }
    const lk = sum.host ? links(sum.host) : null;

    // Branch (R-SD-5) and the ref it compares against.
    const ref = sum.vsDefault?.ref ?? sum.default ?? null;
    const branchRow = h_flex().gap(5).items_center().min_w(0);
    branchRow.child(svg("mods/ranch-session/git-branch.svg").size(12).flex_none().text_color(t.muted));
    if (sum.detached) {
      branchRow.child(div().min_w(0).truncate().text_size(12).child(`detached @${sum.head ?? "?"}`));
    } else {
      branchRow.child(
        this.linkEl(t, "branch-link", sum.branch ?? "—", sum.branch && lk ? lk.branch(sum.branch) : null)
      );
    }
    if (ref) {
      branchRow.child(
        div().flex_none().max_w(140).truncate().text_size(11.5).text_color(t.dim).child(`→ ${ref}`)
      );
    }
    card.child(branchRow);

    // Ahead/behind against the branch's own upstream (R-SD-5).
    const remote = remoteText(sum.ahead, sum.behind);
    if (remote) {
      card.child(div().text_size(11.5).text_color(t.dim).child(`${remote} vs remote`));
    }

    // Commits vs the default branch (R-SD-5a); nothing to show at 0/0.
    const dbl = defaultBranchLine(sum);
    if (dbl && dbl.kind === "on-default") {
      card.child(div().text_size(12).text_color(t.muted).child(`On ${dbl.default}`));
    } else if (dbl && dbl.kind === "diverged" && (dbl.ahead || dbl.behind)) {
      const row = h_flex().gap(6).items_center().min_w(0);
      row.child(
        this.linkEl(
          t,
          "compare-link",
          `${dbl.ahead} ahead`,
          lk && dbl.default && sum.branch ? lk.compare(dbl.default, sum.branch) : null
        )
      );
      row.child(div().flex_none().text_size(12).text_color(t.dim).child("·"));
      row.child(
        div()
          .flex_none()
          .text_size(12)
          .text_color(dbl.behind > 0 ? t.blocked : t.muted)
          .child(`${dbl.behind} behind`)
      );
      row.child(div().flex_none().text_size(12).text_color(t.dim).child(dbl.default));
      card.child(row);
    }

    // Changes vs the default branch (R-SD-6); the count toggles the file list.
    const stat = sum.stat;
    const hasStat = stat && (stat.files || stat.add || stat.del);
    const changes = h_flex().gap(6).items_center().min_w(0);
    if (hasStat) {
      changes.child(
        div()
          .id("files-toggle")
          .text_size(12)
          .cursor_pointer()
          .hover((h) => h.underline())
          .on_click((_e, cx) => {
            this.filesOpen = !this.filesOpen;
            cx.notify();
          })
          .child(`${stat.files} ${stat.files === 1 ? "file" : "files"}`)
      );
      changes.child(div().flex_none().text_size(12).text_color(t.done).child(`+${stat.add}`));
      changes.child(div().flex_none().text_size(12).text_color(t.blocked).child(`\u2212${stat.del}`));
    } else {
      changes.child(div().text_size(12).text_color(t.dim).child("No changes vs last commit"));
    }
    if (ref) changes.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`vs ${ref}`));
    card.child(changes);

    if (this.filesOpen) {
      const files = e.details?.files ?? [];
      const shown = files.slice(0, MAX_FILES);
      for (const [i, f] of shown.entries()) {
        const fr = fileRow(f);
        card.child(
          h_flex()
            .id(`file-${i}`)
            .pl(12)
            .h(22)
            .rounded(6)
            .gap(8)
            .items_center()
            .min_w(0)
            .cursor_pointer()
            .hover((h) => h.bg(t.hover))
            .on_click(() => run("layout.select", { stack: "panel-body", child: "changes" }))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(11.5)
                .text_color(t.muted)
                .child(truncateMiddle(fr.path, 44))
            )
            .child(div().flex_none().text_size(11).text_color(t.done).child(fr.add))
            .when(fr.del, (el) =>
              el.child(div().flex_none().text_size(11).text_color(t.blocked).child(fr.del))
            )
        );
      }
      if (files.length > shown.length) {
        card.child(
          div()
            .pl(12)
            .text_size(11)
            .text_color(t.dim)
            .child(`${files.length - shown.length} more files`)
        );
      }
    }

    // Recent commits (R-SD-8), collapsed by default.
    if (set.session.commits) {
      const commits = e.details?.commits ?? [];
      card.child(
        h_flex()
          .id("commits-toggle")
          .gap(4)
          .items_center()
          .cursor_pointer()
          .on_click((_e, cx) => this.toggleCommits(cx))
          .child(
            svg(this.commitsOpen ? "mods/ranch-session/chevron-down.svg" : "mods/ranch-session/chevron-right.svg")
              .size(11)
              .flex_none()
              .text_color(t.dim)
          )
          .child(div().text_size(11.5).text_color(t.dim).child(`Recent commits ${commits.length}`))
      );
      if (this.commitsOpen) {
        const now = Date.now();
        for (const [i, c] of commits.entries()) {
          card.child(
            h_flex()
              .id(`commit-${i}`)
              .gap(6)
              .items_center()
              .min_w(0)
              .child(this.linkEl(t, `commit-sha-${i}`, c.short, lk ? lk.commit(c.sha) : null))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(c.subject))
              .child(
                div()
                  .flex_none()
                  .text_size(10.5)
                  .text_color(t.dim)
                  .truncate()
                  .child(relativeTime(now - c.time))
              )
          );
        }
      }
    }
    return card;
  }

  toggleCommits(cx) {
    this.commitsOpen = !this.commitsOpen;
    localStorage.setItem("commitsOpen", this.commitsOpen ? "1" : "0");
    cx.notify();
  }

  // ---- pull request card -------------------------------------------------

  prCard(t, s, set) {
    const ready = this.prReady(s);
    if (s.cwd && !ready) {
      return this.cardShell(t).child(
        h_flex().gap(6).items_center().min_w(0)
          .child(this.cardTitle(t, "Pull request"))
          .child(div().flex_1().min_w(0))
          .child(this.refreshing(t))
      );
    }
    const pe = ready ? this.ctx.prEntry() : null;
    const pr = pe?.parsed ?? null;
    const extra = this.recordedPrs(s, pr);
    if (!pr && !extra.length) return null;
    const sum = this.ctx.gitEntry()?.summary ?? null;
    const lk = sum?.host ? links(sum.host) : null;
    const url = pr ? (pr.url || (lk && pr.number ? lk.pr(pr.number) : null)) : null;
    const card = this.cardShell(t);

    const head = h_flex().gap(6).items_center().min_w(0);
    head.child(this.cardTitle(t, "Pull request"));
    head.child(div().flex_1().min_w(0));
    // Same badge rule as the git card, on the PR's own cadence.
    const now = Date.now();
    const badge = pe && this.ctx.prs.has(this.ctx.prKey()) && now - pe.at > this.prEveryMs(set) // a real lookup, not the no-PR placeholder
      ? this.asOf(t, ageLabel(now - pe.at))
      : null;
    if (badge) head.child(badge);
    if (pr) {
      // The PR's own state as the label (the token is only its colour), in
      // GitHub's colours: open green, draft grey, merged purple, closed red.
      const stateToken = { open: "ansi2", draft: "dim", merged: "ansi5", closed: "blocked" }[pr.state];
      const stateLabel = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" }[pr.state];
      if (stateToken) {
        head.child(this.pill(t, stateLabel, stateToken));
      }
      card.child(head);

      // "#1285 <title>", wrapping, opens the PR.
      const title = h_flex().id("pr-title").gap(6).items_start().min_w(0);
      title
        .when(Boolean(url), (el) => el.cursor_pointer().on_click(() => this.openUrl(url)))
        // Icon centred in a box one text line tall (12px type ≈ 18px line), so
        // it sits on the title's first line however the title wraps. Coloured
        // by the PR's state, like the pill.
        .child(
          h_flex().h(18).flex_none().items_center().child(
            svg("mods/ranch-session/git-pull-request.svg").size(13).text_color(stateToken ? t[stateToken] : t.dim)
          )
        )
        .child(
          div().flex_1().min_w(0).text_size(12).line_height(1.5).text_color(t.foreground).child(`#${pr.number} ${pr.title ?? ""}`)
        );
      card.child(title);

      const byline = [];
      if (pr.author) byline.push(`by ${pr.author}`);
      if (pr.base) byline.push(`into ${pr.base}`);
      if (pr.updatedAt) byline.push(`updated ${relativeTime(now - pr.updatedAt)}`);
      if (byline.length) {
        // Wraps like the title rather than cutting "updated 14m ago" off.
        card.child(div().text_size(11).text_color(t.dim).child(byline.join(" · ")));
      }

      const pills = [];
      const review = reviewPill(pr.review);
      if (review) pills.push(this.pill(t, review.text, review.token));
      if (pr.behind) pills.push(this.pill(t, "Behind base", "blocked"));
      if (pills.length) card.child(h_flex().gap(4).flex_wrap().children(pills));

      if (pr.approvedBy?.length) {
        card.child(div().text_size(11).text_color(t.done).child(`Approved by ${pr.approvedBy.join(", ")}`));
      }
      if (pr.reviewers?.length) {
        card.child(div().text_size(11).text_color(t.dim).child(`Waiting on ${pr.reviewers.join(", ")}`));
      }

      // CI checks, expanded by default while something failed.
      const summary = checksSummary(pr.checks);
      if (summary) {
        const open = this.ciOpen ?? pr.checks.fail > 0;
        card.child(
          h_flex()
            .id("ci-toggle")
            .gap(6)
            .items_center()
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.ciOpen = !open;
              cx.notify();
            })
            .child(this.ciGlyph(t, checksGlyph(pr.checks)))
            .child(div().text_size(11.5).text_color(t.muted).child(`CI checks ${summary}`))
        );
        if (open) {
          for (const [i, c] of pr.checkList.entries()) {
            card.child(
              h_flex()
                .id(`ci-${i}`)
                .gap(6)
                .items_center()
                .min_w(0)
                .when(Boolean(c.url), (el) =>
                  el.cursor_pointer().hover((h) => h.bg(t.hover)).on_click(() => this.openUrl(c.url))
                )
                .child(this.ciGlyph(t, c.state))
                .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().child(c.name))
                .when(Boolean(c.workflow), (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .max_w(Math.round((this.size?.width ?? 300) * 0.45))
                      .truncate()
                      .text_size(10.5)
                      .text_color(t.dim)
                      .child(c.workflow)
                  )
                )
            );
          }
        }
      }
    }

    // PRs the agent created (`gh pr create`, recorded by the adapters, I4),
    // shown in addition to the branch PR. State/title come from the recorded
    // PR lookups (pump); until they arrive, show `#n owner/repo`.
    if (extra.length) {
      card.child(div().text_size(11).text_color(t.dim).child("Opened by agents on this branch:"));
      const now = Date.now();
      for (const p of extra) {
        const parsed = this.recordedPrCache.get(p.url, now) ?? null;
        const token = parsed ? prStateToken(parsed.state) : null;
        const label = parsed ? prStateLabel(parsed.state) : null;
        const repo = prRepoText(p.url) ?? p.url;
        card.child(
          h_flex()
            .id(`agent-pr-${p.url}`)
            .gap(6)
            .items_center()
            .min_w(0)
            .cursor_pointer()
            .hover((h) => h.bg(t.hover))
            .on_click(() => this.openUrl(p.url))
            .child(h_flex().h(18).flex_none().items_center().child(
              svg("mods/ranch-session/git-pull-request.svg").size(12).text_color(token ? t[token] : t.dim)
            ))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12)
                .text_color(t.foreground)
                .child(parsed?.title ? `#${p.number} ${parsed.title}` : `#${p.number} ${repo}`)
            )
            .when(Boolean(label), (el) => el.child(this.pill(t, label, token)))
        );
      }
    }
    return card;
  }

  /**
   * PR URLs the adapters recorded in the store (`gh pr create`, I4), from the
   * main agent's and each sub-agent's store, deduped against the branch PR.
   */
  recordedPrs(s, pr) {
    const branchUrl = this.branchPrUrl(pr);
    const seenUrls = new Set(branchUrl ? [branchUrl] : []);
    const out = [];
    const stores = [];
    const main = this.mainTasks(s).parsed;
    if (main?.ok) stores.push(main.store);
    for (const k of this.subTerminals(s)) {
      const entry = this.subTasks.get(k.address);
      if (entry?.parsed?.ok) stores.push(entry.parsed.store);
    }
    for (const store of stores) {
      for (const p of store.prs ?? []) {
        if (!p?.url || seenUrls.has(p.url)) continue;
        seenUrls.add(p.url);
        out.push(p);
      }
    }
    // The shared registry (…): PRs any terminal's agent opened on this repo
    // top + branch (the per-context git entry caches the top), merged with
    // the store records above, deduped, branch PR excluded. Registry records
    // for another repository (PR url vs this checkout's web host) are skipped.
    const e = this.ctx.gitReady() ? this.ctx.gitEntry() : null;
    const top = e?.top ?? e?.summary?.top ?? null;
    const branch = e?.summary?.branch ?? null;
    if (top && branch) {
      const checkoutRepo = repoOfWebBase(e?.summary?.host?.base);
      for (const p of prsFor(this.prRegistry.parsed, top, branch)) {
        if (!p?.url || !registryPrBelongs(p.url, checkoutRepo) || seenUrls.has(p.url)) continue;
        seenUrls.add(p.url);
        out.push(p);
      }
    }
    return out;
  }

  /** The branch PR's URL (gh's, else built from the host and number). */
  branchPrUrl(pr) {
    const host = this.ctx.gitEntry()?.summary?.host;
    return pr?.url || (host && pr?.number ? links(host).pr(pr.number) : null);
  }

  /** The CI glyph: ✕ failed, ○ ring running, ✓ passed, – skipped. */
  ciGlyph(t, kind) {
    if (kind === "fail") {
      return div().flex_none().text_size(10.5).text_color(t.blocked).child("\u2715");
    }
    if (kind === "pending") {
      return div().flex_none().size(9).rounded(5).border(1.5).border_color(t.working);
    }
    if (kind === "skipped") {
      return div().flex_none().text_size(10.5).text_color(t.dim).child("\u2013");
    }
    return svg("mods/ranch-session/check.svg").size(11).flex_none().text_color(t.done);
  }

  // ---- sub-agents card ---------------------------------------------------

  subsCard(t, s) {
    const herdrSubs = terminals().filter((k) => k.parent === s.chosen.address && k.state === "live");
    // Nesting (fixes 3.6): a store sub-agent that belongs to one of the
    // Herdr sub terminals shows in that terminal's card, not twice here.
    const nested = new Set(herdrSubs.map((k) => k.address));
    const main = this.mainTasks(s).parsed;
    const storeSubs = (main?.ok ? main.store.subagents : [])
      .filter((sub) => !sub.parent_terminal || !nested.has(sub.parent_terminal));
    if (!herdrSubs.length && !storeSubs.length) return null;
    const card = this.cardShell(t);
    // Header counts from the display status (subStatus), not the raw word.
    let running = 0;
    let done = 0;
    for (const k of herdrSubs) {
      const st = this.subAgentStatus(k);
      if (st === "working") running++;
      else if (st === "done") done++;
    }
    for (const sub of storeSubs) {
      if (sub.status === "running") running++;
      else done++;
    }
    card.child(
      this.cardTitle(
        t,
        running || done
          ? `Sub-agents \u00b7 ${running} running${done ? ` \u00b7 ${done} done` : ""}`
          : `Sub-agents \u00b7 ${herdrSubs.length + storeSubs.length}`
      )
    );
    for (const k of herdrSubs) {
      const st = this.subAgentStatus(k);
      const pic = this.programIcon(k.program, 14, t.foreground);
      const row = h_flex()
        .id(`sub-${k.address}`)
        .gap(6)
        .items_center()
        .min_w(0)
        .when(pic, (el) => el.child(pic))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .child(k.name || k.template || k.program?.name || k.address)
        );
      for (const el of this.subStatus(t, st)) row.child(el);
      row.child(
        this.smallDim(t, `peek-${k.address}`, "Peek", () => run("terminal.peek", { terminal: k.address }))
      );
      row.child(
        this.smallDim(t, `keep-${k.address}`, "Keep as tab", () => run("terminal.keep", { terminal: k.address }))
      );
      card.child(row);
    }
    for (const sub of storeSubs) {
      const tok = sub.status === "running" ? "working" : sub.status === "failed" ? "blocked" : "done";
      const word = sub.status === "running" ? "working" : sub.status === "failed" ? "failed" : "done";
      const color = t[tok];
      card.child(
        h_flex()
          .id(`store-sub-${sub.id}`)
          .gap(6)
          .items_center()
          .min_w(0)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().child(sub.name))
          .child(div().flex_none().size(6).rounded(3).bg(color))
          .child(div().flex_none().text_size(10.5).text_color(color).child(word))
      );
    }
    return card;
  }

  // ---- tasks cards -------------------------------------------------------

  /**
   * One Tasks card: the main agent (always, empty states included) or a Herdr
   * sub-agent that has tasks.
   */
  /** Status of the agent's last run (session.outcome, from `ranch-tasks outcome`): Done / Pending / Blocked and one line on why. */
  outcomeCard(t, s) {
    if (!s.chosen) return null;
    const parsed = this.mainTasks(s)?.parsed;
    const o = parsed?.ok ? parsed.store.session?.outcome : null;
    if (!o?.state) return null;
    const label = { done: "Done", pending: "Pending", input: "Input needed", blocked: "Blocked" }[o.state];
    const color = { done: t.done, pending: t.working, input: "#b7791f", blocked: t.blocked }[o.state] ?? t.muted;
    return this.cardShell(t)
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(div().flex_none().size(8).rounded(4).bg(color))
        .child(div().flex_none().text_size(13).font_semibold().text_color(color).child(label))
        .when(!!o.blocker, (el) => el.child(div().flex_shrink(1).min_w(0).truncate().text_size(12.5).text_color(color).child(`\u00b7 ${o.blocker}`)))
        .child(div().flex_1().min_w(0))
        .when(o.at != null, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ageLabel(Math.max(0, Date.now() - o.at))))))
      .when(!!o.text, (el) => el.child(v_flex().gap(2).children(o.text.split("\n").slice(0, 1).map((line, i) =>
        div().id(`outcome-${i}`).text_size(12).text_color(t.muted).min_w(0).child(line)))))
      // Next: the same shape as the status block, a heading in the foreground colour (black) and the step under it.
      .when(!!o.next, (el) => el.child(v_flex().id("outcome-next").gap(2).mt(6)
        .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Next"))
        .child(div().text_size(12).text_color(t.muted).min_w(0).child(o.next))));
  }

  /** "Last run": a few words on how the agent's last run ended (session.summary, written by the Stop hook). */
  summaryCard(t, s) {
    const parsed = this.mainTasks(s)?.parsed;
    const sum = parsed?.ok ? parsed.store.session?.summary : null;
    if (!sum?.text) return null;
    return this.cardShell(t)
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(this.cardTitle(t, "Last run"))
        .child(div().flex_1().min_w(0))
        .when(sum.at != null, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ageLabel(Math.max(0, Date.now() - sum.at))))))
      .child(v_flex().gap(3).children(sum.text.split("\n").map((line, i) => {
        // "Goal: ..." reads as a dim label and its text.
        const m = /^([A-Za-z][A-Za-z ]{0,11}):\s+(.*)$/.exec(line);
        const row = h_flex().id(`last-run-${i}`).gap(6).items_start().text_size(12);
        return m
          ? row.child(div().flex_none().w(40).text_color(t.dim).font_medium().child(m[1])).child(div().flex_1().min_w(0).text_color(t.muted).child(m[2]))
          : row.child(div().flex_1().min_w(0).text_color(t.muted).child(line));
      })));
  }

  /** Wayfinder map (local-markdown tracker): decisions, frontier, blocked tickets and fog, read from the pane's cwd. */
  /** Keeps the wayfinder map for the pane cwd fresh (local machine only); returns it or null. */
  wfEnsure(s, cx) {
    if (s.machine != null || !s.cwd) return null;
    const w = this.wf;
    if (w.cwd !== s.cwd) { w.cwd = s.cwd; w.at = 0; w.data = []; }
    if (this.vis.shown && !w.busy && Date.now() - w.at > 8000) {
      w.busy = true;
      const cwd = w.cwd;
      exec("sh", ["-c", WAYFINDER_SCRIPT], { cwd, timeout: 8000 })
        .then((r) => { if (w.cwd === cwd) w.data = r.code === 0 ? parseOutput(r.stdout) : []; })
        .catch(() => { if (w.cwd === cwd) w.data = []; })
        .finally(() => { w.at = Date.now(); w.busy = false; cx.notify(); });
    }
    const found = (w.data ?? []).filter((m) => m.tickets.length);
    if (!found.length) return null;
    // Archived maps stay out of the picker and are never chosen; Details lists them to restore.
    const gone = new Set(this.wfArchived()), all = found.filter((m) => !gone.has(m.dir)), archived = found.filter((m) => gone.has(m.dir));
    const pref = this.wfPref(s.tab?.id);
    const picked = all.find((m) => m.dir === pref.map) ?? (pref.map && !gone.has(pref.map) ? null : defaultMap(all, s.cwd));
    return picked ? { ...picked, all, archived } : { none: true, all, archived };
  }

  /** Maps put away from the panel (their absolute folders), kept across restarts. */
  wfArchived() {
    if (!this.wfGone) { try { this.wfGone = JSON.parse(localStorage.getItem("wayfinderArchived") ?? "[]") || []; } catch { this.wfGone = []; } }
    return this.wfGone;
  }

  wfArchive(dir, on) {
    this.wfGone = [...this.wfArchived().filter((d) => d !== dir), ...(on ? [dir] : [])];
    try { localStorage.setItem("wayfinderArchived", JSON.stringify(this.wfGone)); } catch {}
  }

  /** Opens a map or ticket file in a read-only viewer tab (wayfinder-doc). */
  openWayfinderDoc(rel, title) {
    const path = absPath(this.wf.cwd, rel);
    run("tab.new", { name: title, mod: "wayfinder-doc", props: { path, title } });
  }

  /** Per-chat panel choices (General or Wayfinder, which map), kept across restarts in localStorage. */
  wfPref(tabId) {
    if (!this.wfPrefs) {
      try { this.wfPrefs = JSON.parse(localStorage.getItem("wayfinderPrefs") ?? "{}") || {}; } catch { this.wfPrefs = {}; }
    }
    return (tabId && this.wfPrefs[tabId]) || {};
  }

  wfSetPref(tabId, patch) {
    if (!tabId) return;
    this.wfPref(tabId);
    const next = { ...(this.wfPrefs[tabId] ?? {}), ...patch };
    delete this.wfPrefs[tabId]; // re-insert last, so the oldest entries drop first
    this.wfPrefs[tabId] = next;
    const keys = Object.keys(this.wfPrefs);
    for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete this.wfPrefs[k];
    try { localStorage.setItem("wayfinderPrefs", JSON.stringify(this.wfPrefs)); } catch {}
  }

  /** A small muted ticket number ("T-09") in a mono face, so it reads as an identifier, not as text. */
  idChip(t, no) {
    return div().flex_none().h(15).px(4).rounded(3).bg(t.hover).flex().items_center()
      .font_family("ui-monospace, Menlo, monospace").text_size(9.5).font_medium().text_color(t.dim).child(no);
  }

  /** The Last Run | Wayfinder | Tasks | Sub-agents switch. */
  /** The chosen agent's sub-agents: how many run and how many are done (as subsCard counts them). */
  subCounts(s) {
    if (!s.chosen) return { running: 0, done: 0 };
    const herdrSubs = terminals().filter((k) => k.parent === s.chosen.address && k.state === "live");
    const nested = new Set(herdrSubs.map((k) => k.address));
    const main = this.mainTasks(s).parsed;
    const storeSubs = (main?.ok ? main.store.subagents : []).filter((sub) => !sub.parent_terminal || !nested.has(sub.parent_terminal));
    let running = 0, done = 0;
    for (const k of herdrSubs) { const st = this.subAgentStatus(k); if (st === "working") running++; else if (st === "done") done++; }
    for (const sub of storeSubs) { if (sub.status === "running") running++; else done++; }
    return { running, done };
  }

  panelTabs(t, s, current, withWayfinder, subs = { running: 0, done: 0 }) {
    const tab = (id, label, count = "") => {
      const on = current === id;
      return div().id(`ptab-${id}`).px(10).h(26).flex().items_center().cursor_pointer().text_size(12)
        .font_medium()
        .text_color(on ? t.foreground : t.dim)
        .border_b(2).border_color(on ? t.foreground : "#00000000")
        .on_click((_e, cx2) => { this.wfSetPref(s.tab?.id, { tab: id }); cx2.notify(); })
        .child(label)
        .when(Boolean(count), (el) => el.child(div().ml(5).text_size(11).font_normal().text_color(t.dim).child(count)));
    };
    return h_flex().flex_none().px(6).border_t(1).border_b(1).border_color(t.border).bg(t.background)
      .when(withWayfinder, (el) => el.child(tab("wayfinder", "Wayfinder")))
      .child(tab("tasks", "Tasks"))
      .when(subs.running > 0, (el) => el.child(tab("subagents", "Sub-agents", `${subs.running} running${subs.done ? ` · ${subs.done} done` : ""}`)));
  }

  wayfinderCard(t, s, cx) {
    const d = this.wfEnsure(s, cx);
    if (!d || d.none) return null;
    const open = true;
    const n = (k) => d.tickets.filter((x) => x.state === k);
    const closed = n("closed"), claimed = n("claimed"), front = n("frontier"), blocked = n("blocked");
    const total = d.tickets.length;
    const typeWord = { grilling: "grilling", research: "research", prototype: "prototype", task: "task" };
    const shortName = (m) => m.map.title.replace(/\s*[\u2013-].*$/, "").slice(0, 26);
    const head = h_flex().gap(8).items_center().justify_between().min_w(0)
      .child(this.cardTitle(t, "Wayfinder"))
      .child(this.countChip(t, `${closed.length}/${total} decided`));
    const card = this.cardShell(t).child(head);
    if (!open) return card;
    // Progress bar: closed | claimed | frontier | blocked.
    card.child(h_flex().gap(2).h(5)
      .children([[closed.length, t.done], [claimed.length + front.length, t.working], [blocked.length, t.hover]]
        .filter(([c]) => c > 0)
        .map(([c, color]) => div().h(5).rounded(2).bg(color).w(`${Math.max(4, Math.round((c / total) * 100))}%`).flex_none())));
    if (d.map.destination) card.child(div().text_size(11.5).text_color(t.dim).min_w(0).child(d.map.destination.length > 110 ? `${d.map.destination.slice(0, 107).trimEnd()}\u2026` : d.map.destination));
    const group = (label, items, dot, note) => {
      if (!items.length) return;
      card.child(h_flex().mt(4).gap(6).child(div().flex_1().text_size(10).font_semibold().text_color(t.dim).child(label.toUpperCase())).child(div().flex_none().text_size(10).text_color(t.dim).child(String(items.length))));
      items.forEach((it, i) => {
        card.child(v_flex().id(`wf-${it.id}`).gap(1).min_w(0).cursor_pointer().hover((h) => h.bg(t.hover)).rounded(4)
          .on_click(() => this.openWayfinderDoc(it.file, it.title))
          .child(h_flex().gap(6).items_start().min_w(0)
            .child(div().flex_none().mt(4).size(7).rounded(4).bg(dot))
            .when(Boolean(ticketNo(it.id)), (el) => el.child(div().flex_none().mt(1).child(this.idChip(t, ticketNo(it.id)))))
            .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(it.title))
            .child(div().flex_none().text_size(10).text_color(t.dim).child(typeWord[it.type] ?? it.type)))
          .child(note(it) ? div().ml(13).text_size(10.5).text_color(t.dim).min_w(0).child(note(it)) : div()));
      });
    };
    // Frontier in full, like task rows: a dot, the ticket tag and the title, its type under it.
    const frontier = [...claimed, ...front];
    if (frontier.length) card.child(v_flex().mt(4).gap(4).children(frontier.map((it) => v_flex().id(`wf-${it.id}`).gap(3).px(2).py(3).rounded(5).min_w(0)
      .cursor_pointer().hover((h) => h.bg(t.hover)).on_click(() => this.openWayfinderDoc(it.file, it.title))
      .child(h_flex().gap(8).items_start().min_w(0)
        .child(div().flex_none().mt(4).size(11).rounded(6).border(1.5).border_color(t.dim))
        .when(Boolean(ticketNo(it.id)), (el) => el.child(div().flex_none().mt(2).child(this.idChip(t, ticketNo(it.id)))))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(div().text_size(13).text_color(t.foreground).child(it.title))
          .when(Boolean(it.type), (el) => el.child(h_flex()
            .child(div().flex_none().h(18).px(7).rounded(9).border(1).border_color(t.border).flex().items_center()
              .text_size(11).text_color(t.muted).child(typeWord[it.type] ?? it.type)))))))));
    const tl = d.map.decisions.length ? decisionTimeline(d.map, d.tickets) : [];
    const bOpen = blocked.length > 0 && (this.wfBlockedOpen ?? false);
    const fOpen = false; // Not yet specified opens as a card beside the panel
    const btn = (id, label, count, on, _icon, onClick) => h_flex().id(`wf-btn-${id}`).flex_none().h(24).px(9).gap(6).items_center().rounded(12)
      .border(1).border_color(on ? t.muted : t.border).bg(on ? t.hover : t.background).text_size(12).text_color(t.foreground)
      .cursor_pointer().hover((h) => h.bg(t.hover)).on_click(onClick)
      .child(label).child(div().text_color(t.dim).child(String(count)));
    const chev = (on) => (on ? "mods/ranch-session/chevron-down.svg" : "mods/ranch-session/chevron-right.svg");
    const buttons = h_flex().mt(8).gap(6).flex_wrap().items_center();
    if (blocked.length) buttons.child(btn("blocked", "Blocked", blocked.length, bOpen, chev(bOpen), (_e, cx2) => { this.wfBlockedOpen = !bOpen; cx2.notify(); }));
    if (d.map.fog.length) buttons.child(btn("fog", "Questions", d.map.fog.length, false, "mods/ranch-session/panel-right.svg", () => this.openActivityCard({
      heading: "Open questions", title: shortName(d), cwd: this.wf.cwd,
      items: d.map.fog.map((f) => { const k = f.indexOf(":"); return { stamp: "", status: "pending", title: (k > 0 ? f.slice(0, k) : f).trim(), gist: k > 0 ? f.slice(k + 1).trim() : "", file: `${d.dir}/map.md` }; }),
    })));
    if (tl.length) buttons.child(btn("activity", "Activity", tl.length, false, "mods/ranch-session/panel-right.svg", () => this.openActivity(d, tl, shortName(d))));
    if (blocked.length || d.map.fog.length || tl.length) card.child(buttons);
    if (bOpen) group("Blocked", blocked, t.dim, (it) => (it.waitsOnTitles.length ? `waits on ${it.waitsOnTitles[0]}${it.waitsOnTitles.length > 1 ? ` +${it.waitsOnTitles.length - 1}` : ""}` : ""));
    if (fOpen) {
      card.child(h_flex().mt(4).gap(6).child(div().flex_1().text_size(10).font_semibold().text_color(t.dim).child("NOT YET SPECIFIED")).child(div().flex_none().text_size(10).text_color(t.dim).child(String(d.map.fog.length))));
      d.map.fog.forEach((f, i) => card.child(div().id(`wf-fog-${i}`).cursor_pointer().hover((h) => h.bg(t.hover)).rounded(4).on_click(() => this.openWayfinderDoc(`${d.dir}/map.md`, "Map")).text_size(12).text_color(t.muted).min_w(0).child(`· ${f.split(":")[0].slice(0, 90)}`)));
    }
    return card;
  }

  /** Opens the map's decisions as a timeline card just left of the panel. */
  openActivity(d, tl, title) {
    const z = Number(settings()?.zoom) || 1;
    const W = 400;
    const panelW = this.size?.width ?? 360 * z;
    const vw = this.vw ?? 1400 * z;
    const x = Math.max(8, vw - panelW - (W + 14) * z);
    const items = tl.map((dec) => {
      const k = dec.text.indexOf(": ");
      const name = k > 0 ? dec.text.slice(0, k) : dec.text;
      const file = dec.link && !/^[a-z]+:/i.test(dec.link) ? `${d.dir}/${dec.link}` : `${d.dir}/map.md`;
      return { no: dec.no ?? null, stamp: stampLabel(dec.at, dec.timed), title: name, gist: k > 0 ? dec.text.slice(k + 2) : "", file };
    });
    this.openActivityCard({ title, cwd: this.wf.cwd, items });
  }

  /** Opens a task list as an Activity card beside the panel, newest first. */
  openTaskActivity(tasks, title) {
    const word = { completed: "Done", in_progress: "Working", pending: "Open", cancelled: "Cancelled" };
    const items = [...tasks].reverse().map((x) => ({ no: `#${x.id}`, stamp: "", status: x.status, when: word[x.status] ?? x.status, title: x.title, gist: "" }));
    this.openActivityCard({ title, items, heading: "Task activity" });
  }

  openActivityCard(activity) {
    const z = Number(settings()?.zoom) || 1;
    const W = 400;
    const x = Math.max(8, (this.vw ?? 1400 * z) - (this.size?.width ?? 360 * z) - (W + 14) * z);
    openOverlay({ mod: "ranch-session", kind: "popup", width: W, height: 0.8, at: { x, y: 52 * z }, props: { activity } });
  }

  /** The Activity card: decisions as a timeline, grouped by day, newest first. */
  activityView() {
    const t = theme();
    const a = this.activity;
    const close = () => closeOverlay(a.overlay);
    const list = v_flex().id("act-list").flex_1().min_h(0).overflow_y_scrollbar().px(18).pt(6).pb(18);
    let day = null;
    a.items.forEach((it, i) => {
      const m = /^(.*?)\s(\d{1,2}:\d{2})$/.exec(it.stamp);
      const thisDay = m ? m[1] : it.stamp;
      if (it.stamp && thisDay !== day) {
        day = thisDay;
        list.child(div().mt(i ? 14 : 8).mb(6).text_size(11.5).font_semibold().text_color(t.dim).child(day || "Undated"));
      }
      const next = a.items[i + 1];
      const nextDay = next ? (/^(.*?)\s\d{1,2}:\d{2}$/.exec(next.stamp)?.[1] ?? next.stamp) : null;
      const last = !next || (it.stamp ? nextDay !== day : false);
      const dotColor = it.status === "in_progress" ? t.working : it.status === "pending" || it.status === "cancelled" ? null : t.done;
      list.child(div().id(`act-${i}`).relative().ml(5).pl(16).pb(last ? 0 : 14).min_w(0)
        .when(!last, (el) => el.border_l(1).border_color(t.dim))
        .child(div().absolute().left(last ? -4.5 : -5.5).top(4).size(9).rounded(5)
          .when(Boolean(dotColor), (el) => el.bg(dotColor))
          .when(!dotColor, (el) => el.bg(t.background).border(1.5).border_color(t.dim)))
        .child(v_flex().id(`act-body-${i}`).gap(3).min_w(0).px(6).py(4).rounded(6)
          .when(Boolean(it.file), (el) => el.cursor_pointer().hover((h) => h.bg(t.hover)).on_click(() => {
            run("tab.new", { name: it.title, mod: "wayfinder-doc", props: { path: absPath(a.cwd, it.file), title: it.title } });
            close();
          }))
          .child(h_flex().gap(6).items_center()
            .when(Boolean(it.no), (el) => el.child(this.idChip(t, it.no)))
            .when(Boolean(m), (el) => el.child(div().text_size(11).text_color(t.dim).child(m[2])))
            .when(Boolean(it.when), (el) => el.child(div().text_size(11).text_color(it.status === "in_progress" ? t.working : t.dim).child(it.when))))
          .child(div().text_size(13).font_medium().text_color(t.foreground).child(it.title))
          .when(Boolean(it.gist), (el) => el.child(div().text_size(12).text_color(t.muted).min_w(0).child(it.gist)))));
    });
    return v_flex().id("activity-card").size_full().bg(t.background).text_color(t.foreground)
      .child(h_flex().flex_none().mx(18).pt(16).pb(12).gap(8).items_center().min_w(0).border_b(1).border_color(t.border)
        .child(div().flex_none().text_size(15).font_family("Helvetica Neue").font_weight(700).child(a.heading ?? "Activity"))
        .child(this.countChip(t, String(a.items.length)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(a.title ?? ""))
        .child(div().id("activity-close").size(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim)
          .hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click(close)
          .child(svg("mods/ranch-session/x.svg").size(12))))
      .child(list);
  }

  tasksCard(t, s, sub) {
    const isMain = !sub;
    const addr = isMain ? s.chosen.address : sub.address;
    const main = isMain ? this.mainTasks(s) : null;
    const entry = isMain ? main : this.subTasks.get(addr) ?? null;
    const parsed = entry?.parsed ?? null;
    const read = isMain ? main.read : Boolean(entry?.read);
    // Shown with the cached list while a fresh read is in flight.
    const refreshingNow = isMain ? !main.fresh : !read;
    const card = this.cardShell(t);
    const open = this.tasksOpen.get(addr) ?? true;

    const head = h_flex().gap(6).items_center().min_w(0);
    // The main agent's status, like a sub-agent's: Herdr's own or the tab's
    // hook activity, else the activity its adapter recorded in the store (an
    // agent Herdr does not recognise, e.g. a version-named claude, has no
    // status, and must not read as "stopped" while it is working).
    const status = isMain
      ? s.status ?? activityStatus(parsed?.ok ? parsed.store.session?.activity : null, Date.now())
      : this.subAgentStatus(sub);
    // Lifecycle input: an unknown main status (no Herdr status, no hook
    // activity) still counts as idle, as before, so stale done lists fade out.
    const lifeStatus = isMain ? status ?? "idle" : status;
    // A stale done list is hidden ("No recent activity"), so no count either.
    const stale = parsed?.ok && listLifecycle(parsed.store, lifeStatus, Date.now()).hide;
    // Only a list the card will actually show counts (no ended session, no
    // other terminal's list): the header count and the percent line use it.
    const shown = read && parsed?.ok && !stale && listVisible(parsed, this.liveFor(isMain ? s.chosen : sub, s.machine));
    const prog = shown ? progress(this.liveTasks(parsed.store.tasks)) : { done: 0, total: 0 };
    const label = isMain
      ? "Tasks"
      : `Tasks \u00b7 ${sub.name || sub.template || sub.program?.name || sub.address}`;
    head.child(this.cardTitle(t, label));
    if (prog.total) head.child(this.countChip(t, `${prog.done}/${prog.total}`));
    head.child(div().flex_1().min_w(0));
    if (refreshingNow) head.child(this.refreshing(t));
    if (status) head.child(this.pill(t, stateWord(status), status));
    // "no task updates" badge (fixes F13): the agent kept working but the
    // list stopped changing.
    if (read && parsed?.ok && parsed.store.missed_turns > 0) {
      head.child(this.pill(t, "no task updates", "blocked"));
    }
    head.child(
      h_flex()
        .id(`tasks-fold-${addr}`)
        .p(2)
        .cursor_pointer()
        .on_click((_e, cx) => {
          this.tasksOpen.set(addr, !open);
          cx.notify();
        })
        .child(
          svg(open ? "mods/ranch-session/chevron-down.svg" : "mods/ranch-session/chevron-right.svg")
            .size(11)
            .flex_none()
            .text_color(t.dim)
        )
    );
    card.child(head);
    if (!open) return card;

    // Herdr's native activity (OSC 7501 message / %), matched by exact
    // terminal address: shown with or without a checklist, never stored.
    // With a visible list the percent is the task list's own (TODO 8): the
    // terminal's report does not match the checklist.
    const native = nativeActivity(nativeFor(terminals(), addr));
    const line = activityLine(native, prog);
    if (line) card.child(div().text_size(11.5).text_color(t.muted).min_w(0).truncate().child(line));

    if (!read) {
      // First read for this agent still in flight: say so, never leave the
      // card at just the native % line.
      if (isMain) card.child(div().text_size(12).text_color(t.muted).child("Loading tasks\u2026"));
      return card;
    }

    // A finished agent's session (TODO 1): its run is over, so say that
    // instead of showing the leftover list.
    if (parsed?.ok && parsed.store.session?.state === "ended") {
      if (!isMain) return null;
      card.child(div().text_size(12).text_color(t.muted).child("Agent exited \u00b7 no active session."));
      return card;
    }

    // Identity check (fixes F4): show the list only when the terminal is
    // still live and its start time matches the store's.
    if (parsed?.ok && !listVisible(parsed, this.liveFor(isMain ? s.chosen : sub, s.machine))) {
      if (isMain) card.child(div().text_size(12).text_color(t.muted).child("No tasks for this terminal."));
      return isMain ? card : null;
    }

    if (isMain) {
      // Empty and setup states live in the main agent's card.
      const adapters = this.adapterState(s);
      const empty = taskEmptyState(parsed, s.chosen?.app, adapters?.[adapterKey(s.chosen?.app)] ?? (adapters ? "missing" : undefined));
      if (empty) {
        card.child(div().text_size(12).text_color(t.muted).child(empty.text));
        if (empty.setup) card.child(this.setUpRow(t));
        if (this.setupResult) card.child(this.setupResultRow(t));
        return card;
      }
    } else if (!parsed?.ok) {
      return null; // no parsed store yet: no card
    } else if (!parsed.store.tasks.length) {
      // A sub-agent with a parsed store but no plan still gets its card.
      card.child(div().text_size(12).text_color(t.muted).child("No plan yet."));
      return card;
    }

    // Lifecycle (fixes 3.5): fade out stale done lists, flag idle-with-work.
    const lc = listLifecycle(parsed.store, lifeStatus, Date.now());
    const paused = lc.flag;
    if (lc.hide) {
      if (!isMain) return null;
      card.child(div().text_size(12).text_color(t.muted).child("No recent activity."));
      return card;
    }

    // Progress bar: proportional flex so it always fills the card exactly;
    // working-coloured while something runs, done (grey) when paused.
    const tasks = parsed.store.tasks;
    const fill = !paused && tasks.some((x) => x.status === "in_progress") ? t.working : t.done;
    card.child(
      h_flex()
        .w_full()
        .h(3)
        .flex_none()
        .rounded(2)
        .bg(t.border)
        .when(prog.done > 0, (el) =>
          el.child(div().h(3).rounded(2).bg(fill).flex_basis(0).min_w(0).flex_grow(prog.done))
        )
        .when(prog.total - prog.done > 0, (el) =>
          el.child(div().h(3).flex_basis(0).min_w(0).flex_grow(prog.total - prog.done))
        )
    );
    // Freshness (fixes 3.6): "updated N ago", greyed out when stale.
    const age = Date.now() - Date.parse(parsed.store.updated_at);
    if (lc.flag) {
      card.child(div().text_size(10.5).text_color(t.muted).child("Paused \u00b7 picks up when the agent continues"));
    }
    // Only what is still open; with nothing open, the last task finished. The whole list is in Activity.
    // Top 3: what runs, then what is open, then the latest finished; the rest behind "See all", as a timeline.
    const rank = { in_progress: 0, pending: 1 };
    const openTasks = tasks.filter((x) => x.status in rank).sort((a, b) => rank[a.status] - rank[b.status]);
    const doneLatest = [...tasks].reverse().filter((x) => x.status === "completed");
    const visible = [...openTasks, ...doneLatest].slice(0, 3);
    if (visible.length) card.child(v_flex().w_full().gap(2).children(visible.map((task) => this.taskRow(t, task, addr, paused))));
    const foot = h_flex().gap(10).items_center().min_w(0).mt(2);
    if (tasks.length > visible.length) {
      foot.child(div().id(`tasks-more-${addr}`).flex_none().text_size(12.5).text_color(t.muted).cursor_pointer()
        .hover((h) => h.text_color(t.foreground)).on_click(() => this.openTaskActivity(tasks, label))
        .child(`See all ${tasks.length}`));
    }
    foot.child(div().flex_1());
    if (Number.isFinite(age) && age >= 0) foot.child(div().flex_none().text_size(11.5).text_color(lc.fresh ? t.muted : t.dim).child(`Updated ${relativeTime(age)}`));
    card.child(foot);
    return card;
  }

  /** All tasks in one per-agent viewport; long lists scroll instead of growing the panel. */
  taskList(t, tasks, addr, paused) {
    // Cancelled tasks render struck through, after the live ones.
    const cancelled = tasks.filter((x) => x.status === "cancelled");
    const ordered = [...orderTasks(this.liveTasks(tasks)), ...cancelled];
    const height = taskListHeight(ordered.length);
    const rows = v_flex()
      .id(`tasks-list-${addr}`)
      .w_full()
      .gap(TASK_LIST_ROW_GAP)
      .when(height != null, (el) => el.h(height).flex_none().overflow_y_scrollbar())
      .children(ordered.map((task) => this.taskRow(t, task, addr, paused)));
    if (height == null) return rows;

    // Layered surface-color strips provide a quiet fade without adding a control.
    const fade = v_flex()
      .id(`tasks-fade-${addr}`)
      .absolute()
      .left(0)
      .right(0)
      .bottom(0)
      .h(24)
      .children(
        Array.from({ length: 6 }, (_, index) =>
          div().w_full().h(4).bg(t.background).opacity((index + 1) / 6)
        )
      );
    return v_flex()
      .relative()
      .w_full()
      .h(height)
      .flex_none()
      .child(rows)
      .child(fade);
  }

  taskRow(t, task, addr, paused) {
    const row = h_flex().id(`task-${addr}-${task.id}`).h(28).px(2).gap(10).items_center().min_w(0);
    if (task.status === "in_progress") {
      if (paused) {
        // The agent stopped mid-task: quiet pause icon instead of a spinner.
        return row
          .child(svg("mods/ranch-session/pause.svg").size(13).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(task.title))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child("Paused"));
      }
      return row
        .child(svg("mods/ranch-session/spinner.svg").size(13).flex_none().text_color(t.working).spin(900))
        .child(
          div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground)
            .child(task.active_form || task.title)
        );
    }
    if (task.status === "pending") {
      return row
        .child(div().size(11).flex_none().rounded(6).border(1.5).border_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(task.title));
    }
    if (task.status === "cancelled") {
      return row
        .child(div().flex_none().text_size(11).text_color(t.dim).child("\u2013"))
        .child(
          div().flex_1().min_w(0).truncate().text_size(13).text_color(t.dim).line_through()
            .child(task.title)
        );
    }
    return row
      .child(svg("mods/ranch-session/check.svg").size(13).flex_none().text_color(t.done))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(task.title));
  }

  /**
   * Tasks cards for the Herdr sub-agents that have a parsed store; a store
   * with no tasks shows its "No plan yet." empty state.
   */
  subTaskCards(t, s) {
    const cards = [];
    for (const k of this.subTerminals(s)) {
      const entry = this.subTasks.get(k.address);
      if (!entry?.parsed?.ok) continue;
      const card = this.tasksCard(t, s, k);
      if (card) cards.push(card);
    }
    return cards;
  }

  setUpRow(t) {
    return div()
      .id("tasks-setup")
      .h(24)
      .px(10)
      .rounded(7)
      .bg(t.solid)
      .text_color(t.solid_foreground)
      .text_size(11.5)
      .font_semibold()
      .flex()
      .items_center()
      .cursor_pointer()
      .hover((h) => h.opacity(0.88))
      .on_click((_e, cx) => this.setUpTasks(cx))
      .child(this.settingUp ? "Setting up\u2026" : "Set up");
  }

  setupResultRow(t) {
    return div()
      .text_size(11.5)
      .text_color(t.dim)
      .child(
        this.setupResult === "missing"
          ? "Install Ranch's task reporting: see Ranch settings."
          : this.setupResult
      );
  }
}
