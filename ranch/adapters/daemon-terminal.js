// Real Herdr terminal for a Claude Code session hosted by Claude's background
// daemon (`claude daemon`, bg-pty-host / bg-spare processes).
//
// Why: the daemon keeps a pool of pre-started agent processes. They inherit
// the environment of whichever terminal first started the daemon, so every
// daemon-hosted chat sees that terminal's HC_TERMINAL_ID, and Ranch filed all
// of them under it. The tab only runs a thin `claude` client attached to the
// job, and nothing links that client to the job except the terminal title,
// which Claude sets to the session name.
//
// How: if the session is a live background job in ~/.claude/sessions
// (kind "bg"), find the live Herdr terminal whose title is that job's name.
// Exactly one match wins; none or a tie keeps the env terminal (the old
// behaviour). Results are
// cached briefly so hooks stay cheap.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HIT_TTL_MS = 60_000;
const MISS_TTL_MS = 30_000;

function home() {
  return process.env.RANCH_HOME || homedir();
}

function cachePath() {
  return join(home(), ".herdr", "ranch", "tasks", ".daemon-terminals.json");
}

function readCache() {
  try {
    const c = JSON.parse(readFileSync(cachePath(), "utf8"));
    return c && typeof c === "object" && !Array.isArray(c) ? c : {};
  } catch {
    return {};
  }
}

function writeCache(cache) {
  try {
    const now = Date.now();
    const kept = {};
    for (const [k, v] of Object.entries(cache)) if (v && now - v.at < 10 * 60_000) kept[k] = v;
    const p = cachePath();
    mkdirSync(join(p, ".."), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(kept));
    renameSync(tmp, p);
  } catch {
    // cache is best effort
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/** The live background job for a session id ({ pid, name }), or null. */
export function backgroundJob(sessionId, dir = join(homedir(), ".claude", "sessions")) {
  let names;
  try {
    names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n));
  } catch {
    return null;
  }
  for (const n of names) {
    let j;
    try {
      j = JSON.parse(readFileSync(join(dir, n), "utf8"));
    } catch {
      continue;
    }
    if (j?.sessionId !== sessionId || j.kind !== "bg") continue;
    if (!Number.isInteger(j.pid) || !alive(j.pid)) continue;
    return { pid: j.pid, name: typeof j.name === "string" ? j.name.trim() : "" };
  }
  return null;
}

function hcJson(args) {
  const out = execFileSync("hc", args, { timeout: 2000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(out);
}

/** Live claude-code terminals whose title is `name`. */
export function terminalsTitled(name) {
  const listed = hcJson(["ls", "--json"]);
  const all = Array.isArray(listed) ? listed : listed?.terminals ?? [];
  const found = [];
  for (const t of all) {
    if (t?.state !== "live" || t.agent !== "claude-code" || typeof t.address !== "string") continue;
    try {
      const full = hcJson(["get", "--json", t.address]);
      if (typeof full?.title === "string" && full.title.trim() === name) found.push(t.address);
    } catch {
      // one unreadable terminal does not spoil the rest
    }
  }
  return found;
}

/** Picks the terminal: exactly one title match wins; none or a tie keeps envTerminal. */
export function pickTerminal(matches, envTerminal) {
  if (matches.length === 1) return matches[0];
  return envTerminal ?? null;
}

/**
 * The terminal a Claude session's reports belong to: the daemon job's own tab
 * when the session is a background job, else `envTerminal` unchanged.
 */
export function resolveTerminal(sessionId, envTerminal = process.env.HC_TERMINAL_ID || null) {
  if (typeof sessionId !== "string" || !/^[0-9a-f-]{8,}$/i.test(sessionId)) return envTerminal;
  if (process.env.RANCH_DAEMON_RESOLVE === "0") return envTerminal;
  const cache = readCache();
  const hit = cache[sessionId];
  const now = Date.now();
  if (hit && now - hit.at < (hit.terminal ? HIT_TTL_MS : MISS_TTL_MS)) return hit.terminal ?? envTerminal;
  let terminal = null;
  try {
    const job = backgroundJob(sessionId);
    if (job?.name) terminal = pickTerminal(terminalsTitled(job.name), envTerminal);
  } catch {
    terminal = null;
  }
  cache[sessionId] = { terminal, at: now };
  writeCache(cache);
  return terminal ?? envTerminal;
}
