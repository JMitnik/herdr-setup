// Saved chats (Ranch): a Claude chat put away out of the sidebar, its tab closed, to be reopened later.
// Kept in localStorage ("saved.chats"): { sid, name, folder, space, spaceName, outcome, at }, newest first.
// Save asks `ranch-tasks session-of <terminal>` which chat runs there; reopening opens a tab that runs
// `eval "$(ranch-tasks reopen <sid>)"`: `claude attach <job>` while its background job lives, else `claude --resume`.
import { exec, run, notify, shared, setShared } from "herdr";

const KEY = "saved.chats";
// Mirrored into shared state so the ⌘P picker (t3-picker) can list and reopen saved chats; a change there lands here too.
export const SHARED_KEY = "ranch.saved";
let seeded = false;
const MAX = 100;
let home = null;

function local() {
  try {
    const xs = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(xs) ? xs.filter((x) => x && typeof x.sid === "string") : [];
  } catch {
    return [];
  }
}

export function savedList() {
  const s = shared(SHARED_KEY);
  if (!seeded || !Array.isArray(s)) {
    seeded = true;
    const xs = local();
    try { setShared(SHARED_KEY, xs); } catch {}
    return xs;
  }
  // The picker may have reopened or forgotten one: keep localStorage in step.
  const xs = s.filter((x) => x && typeof x.sid === "string");
  try { const j = JSON.stringify(xs); if (localStorage.getItem(KEY) !== j) localStorage.setItem(KEY, j); } catch {}
  return xs;
}

function store(xs) {
  const list = xs.slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
  try { setShared(SHARED_KEY, list); } catch {}
}

async function ranchBin() {
  if (!home) {
    const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { timeout: 3000 });
    home = r.code === 0 ? r.stdout.trim() : null;
  }
  return home ? `${home}/.herdr/ranch/bin/ranch-tasks` : null;
}

/** Saves the chat in agent row `a` and closes its pane. `close` closes the pane; `done(cx)` redraws. */
export function saveChat(a, { name, folder, close }, cx) {
  cx.spawn(async (cx) => {
    const bin = await ranchBin();
    let info = null;
    try {
      const r = bin ? await exec(bin, ["session-of", a.address], { timeout: 5000 }) : null;
      if (r?.code === 0) info = JSON.parse(r.stdout.trim());
    } catch {}
    if (!info?.session) {
      notify({ title: "Couldn't save the chat", body: "No Claude session is known for this tab yet.", level: "warning" });
      return;
    }
    const entry = {
      sid: info.session, name: info.title || name || "Saved chat", folder: folder ?? null,
      space: a.space ?? null, spaceName: a.space_name ?? null, outcome: info.outcome?.state ?? null, blocker: info.outcome?.blocker ?? "", cue: info.outcome?.cue ?? "", tags: Array.isArray(info.tags) ? info.tags : [], at: Date.now(),
    };
    store([entry, ...savedList().filter((x) => x.sid !== entry.sid)]);
    close();
    cx.notify();
  });
}

/** Reopens a saved chat in a new tab (in its space when that still exists) and drops it from the list. */
export function reopenChat(entry, spaces, cx) {
  cx.spawn(async (cx) => {
    const bin = await ranchBin();
    if (!bin || !/^[0-9a-f-]{8,}$/i.test(entry.sid)) return;
    const args = { name: entry.name, argv: ["/bin/zsh", "-lc", `eval "$('${bin}' reopen ${entry.sid})"`] };
    if (entry.folder) args.folder = entry.folder;
    if (entry.space && spaces.some((s) => s.id === entry.space)) args.space = entry.space;
    run("tab.new", args);
    removeSaved(entry.sid);
    cx.notify();
  });
}

export function removeSaved(sid) {
  store(savedList().filter((x) => x.sid !== sid));
}
