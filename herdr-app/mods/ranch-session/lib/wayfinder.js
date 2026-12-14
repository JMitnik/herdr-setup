// Wayfinder map reader: pure parsing of the local-markdown tracker
// (wayfinder/map.md + wayfinder/tickets/*.md). No imports, no globals.

/** Shell script run in the pane's cwd: prints every wayfinder map near it (absolute paths) with its tickets. */
export const WAYFINDER_SCRIPT = [
  'for base in . .. ../..; do',
  '  find "$base" -maxdepth 5 -type f -path "*/wayfinder/map.md" -not -path "*/node_modules/*" -not -path "*/.git/*" 2>/dev/null',
  'done | awk \'!s[$0]++\' | head -16 | while IFS= read -r m; do',
  '  D=$(cd "$(dirname "$m")" && pwd -P)',
  '  echo "@@MAP $D"; cat "$D/map.md"',
  '  for f in "$D"/tickets/*.md; do [ -f "$f" ] && { T=$(stat -f %m "$f" 2>/dev/null || stat -c %Y "$f" 2>/dev/null); echo "@@TICKET ${T:-0} $f"; head -n 14 "$f"; }; done',
  'done',
].join("\n");

const unq = (v) => String(v ?? "").trim().replace(/^["']|["']$/g, "").trim();

function frontmatter(text) {
  text = String(text).trimStart();
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (k) out[k[1]] = k[2];
  }
  return out;
}

function sections(body) {
  const out = {};
  let cur = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) { cur = h[1].trim().toLowerCase(); out[cur] = []; } else if (cur) out[cur].push(line);
  }
  return out;
}

const bullets = (lines) => (lines ?? []).filter((l) => /^\s*-\s+/.test(l)).map((l) => l.replace(/^\s*-\s+/, "").replace(/<!--.*?-->/g, "").trim()).filter(Boolean);
const stripMd = (s) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "");

/** map.md text -> { title, destination, decisions[], fog[], out[] }. */
export function parseMap(text) {
  const fm = frontmatter(text);
  const body = String(text).trimStart().replace(/^---[\s\S]*?\r?\n---\r?\n/, "");
  const sec = sections(body);
  const dest = (sec.destination ?? []).map((l) => l.trim()).filter(Boolean).join(" ");
  const title = unq(fm.title) || (/^#\s+(.*)$/m.exec(body)?.[1] ?? "Map");
  return {
    title,
    created: unq(fm.created),
    destination: stripMd(dest),
    decisions: bullets(sec["decisions so far"]).map((l) => ({ text: stripMd(l), link: /\]\(([^)]+)\)/.exec(l)?.[1] ?? null })),
    fog: bullets(sec["not yet specified"]).map(stripMd),
    out: bullets(sec["out of scope"]).map(stripMd),
  };
}

/** One ticket file -> { id, title, type, status, assignee, blockedBy[] }. */
export function parseTicket(text, file) {
  const fm = frontmatter(text);
  const id = String(file).replace(/^.*\//, "").replace(/\.md$/, "");
  const by = (/^\[(.*)\]$/.exec(String(fm.blockedBy ?? "").trim())?.[1] ?? "").split(",").map(unq).filter(Boolean);
  return {
    id,
    file: String(file).trim(),
    title: unq(fm.title) || id,
    type: unq(fm.label).replace(/^wayfinder:/, "") || "grilling",
    status: unq(fm.status) || "open",
    assignee: unq(fm.assignee),
    blockedBy: by,
  };
}

/** Classify: closed | claimed | frontier | blocked (blocked: a blocker is still open). */
export function classify(tickets) {
  const closed = new Set(tickets.filter((t) => t.status === "closed").map((t) => t.id));
  return tickets.map((t) => {
    let state;
    if (t.status === "closed") state = "closed";
    else if (t.blockedBy.some((b) => !closed.has(b))) state = "blocked";
    else if (t.assignee) state = "claimed";
    else state = "frontier";
    return { ...t, state, waitsOn: t.blockedBy.filter((b) => !closed.has(b)) };
  });
}

/** The script output -> [{ dir, map, tickets }] (one per distinct map folder); [] when none was found. */
export function parseOutput(stdout) {
  const parts = String(stdout ?? "").split(/^@@(MAP|TICKET) (.*)$/m);
  // split with a capture group: [pre, kind, arg, body, kind, arg, body, ...]
  const maps = [];
  let cur = null;
  for (let i = 1; i < parts.length; i += 3) {
    const kind = parts[i], arg = parts[i + 1], body = parts[i + 2] ?? "";
    if (kind === "MAP") {
      cur = { dir: arg.trim(), map: parseMap(body), raw: [] };
      if (!maps.some((m) => m.dir === cur.dir)) maps.push(cur); else cur = { raw: [] };
    } else if (cur) {
      const sp = arg.trim().indexOf(" ");
      const t = parseTicket(body, arg.trim().slice(sp + 1));
      t.mtime = Number(arg.trim().slice(0, sp)) * 1000 || 0;
      cur.raw.push(t);
    }
  }
  for (const m of maps) {
    m.tickets = classify(m.raw);
    const titleOf = new Map(m.tickets.map((t) => [t.id, t.title]));
    for (const t of m.tickets) t.waitsOnTitles = t.waitsOn.map((id) => titleOf.get(id) ?? id);
    delete m.raw;
  }
  return maps;
}

/** The map a pane most likely means: the one whose parent folder is the pane's folder or its nearest ancestor; else the first. */
export function nearestMap(maps, cwd) {
  let best = null, bestLen = -1;
  for (const m of maps) {
    const parent = m.dir.replace(/\/wayfinder$/, "");
    const inside = cwd === parent || String(cwd).startsWith(`${parent}/`);
    if (inside && parent.length > bestLen) { best = m; bestLen = parent.length; }
  }
  return best ?? maps[0] ?? null;
}

/** `rel` (as the script printed it, relative to `cwd`) -> an absolute, normalised path. */
export function absPath(cwd, rel) {
  const parts = String(rel).startsWith("/") ? [] : String(cwd).split("/");
  for (const seg of String(rel).split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return parts.join("/").replace(/^(?!\/)/, "/");
}

/** Decisions with a time, newest first: a decision that links a closed ticket takes the ticket file's time; charting decisions take the map's created date. */
export function decisionTimeline(map, tickets) {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const created = Date.parse(map.created);
  const items = map.decisions.map((d, i) => {
    const id = d.link ? d.link.replace(/^.*\//, "").replace(/\.md$/, "") : null;
    const tk = id ? byId.get(id) : null;
    const at = tk?.mtime || (Number.isFinite(created) ? created : 0);
    return { ...d, i, at, timed: Boolean(tk?.mtime), file: tk ? tk.file : null, no: tk ? ticketNo(tk.id) : null };
  });
  return items.sort((a, b) => b.at - a.at || b.i - a.i);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2 Dec 11:11", or "2 Dec" when only the day is known. */
export function stampLabel(at, timed) {
  if (!at) return "";
  const d = new Date(at);
  const day = `${d.getDate()} ${MON[d.getMonth()]}`;
  return timed ? `${day} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : day;
}

/** "09-drie-agents-uitleggen" -> "T-09"; null when the id has no leading number. */
export function ticketNo(id) {
  const m = /^(\d+)/.exec(String(id ?? ""));
  return m ? `T-${m[1].padStart(2, "0")}` : null;
}

/** The map a chat means when nobody picked one, or null when that isn't clear. Only open maps count (a ticket not yet
 *  closed), except that a map in the chat's own folder or an ancestor's wins, finished or not; else the only open one; else the only one touched in
 *  the last two days; else none, so a fresh chat among several maps starts without one. */
export function defaultMap(maps, cwd, now = Date.now()) {
  const open = maps.filter((m) => m.tickets.some((x) => x.state !== "closed"));
  const home = nearestMap(maps, cwd);
  const parent = home ? home.dir.replace(/\/wayfinder$/, "") : null;
  if (home && (cwd === parent || String(cwd).startsWith(`${parent}/`))) return home;
  if (open.length === 1) return open[0];
  const recent = open.filter((m) => m.tickets.some((x) => now - (x.mtime || 0) < 2 * 86400000));
  return recent.length === 1 ? recent[0] : null;
}
