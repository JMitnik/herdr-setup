// "Show as chat / terminal" (palette: focus-inbox.chat-swap): the focused agent pane switches
// between its terminal and Herdr's chat mod (mods/chat), the same steps as the pane-chat
// header's Chat / Terminal switch, so it works in layouts without that header.
// To chat: the chat opens beside the agent's pane, the agent knows its chat (label herdr.chat),
// then the terminal is parked (it keeps running, without a pane), so the chat takes its spot.
// Back: the terminal gets a pane beside the chat again, then the chat closes.

import { panes, terminals, run, exec, hc, notify } from "herdr";

const CHAT = "chat", LABEL = "herdr.chat";
let busy = false;

// Chat reads Claude Code's and Codex's own session logs; other agents have no chat.
const chatty = (p) => Boolean(p?.terminal) && (["claude-code", "codex"].includes(p.app) || ["claude", "codex"].includes(p.program?.key));

// One app command, waited for (the steps must go in order).
async function app(name, args) {
  const r = await exec("herdr-app", ["do", name, ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)])]);
  let out = {};
  try { out = JSON.parse(r.stdout || "{}"); } catch {}
  if (r.code !== 0 || out.error) throw new Error(out.error || r.stderr.trim() || `${name} failed`);
  return out;
}

const agentOf = (chat) => terminals().find((x) => x.labels?.[LABEL] === chat && x.state === "live")?.address ?? null;
const chatOf = (terminal) => {
  const c = terminals().find((x) => x.address === terminal)?.labels?.[LABEL];
  return c && panes().some((p) => p.pane === c && p.mod === CHAT) ? c : null;
};

export async function chatSwap() {
  const p = panes().find((x) => x.focused);
  if (!p || busy) return;
  busy = true;
  try {
    if (p.mod === CHAT) await toTerminal(p);
    else if (chatty(p)) await toChat(p);
    else notify({ title: "No chat view for this pane", body: "Only Claude Code and Codex panes can show as a chat.", level: "info" });
  } catch (e) {
    notify({ title: p.mod === CHAT ? "Terminal didn't come back" : "Chat didn't open", body: String(e?.message ?? e), level: "error" });
  }
  busy = false;
}

async function toChat(p) {
  const terminal = p.terminal, open = chatOf(terminal);
  if (open) { run("pane.focus", { pane: open }); return; }
  const out = await app("pane.split", { direction: "right", pane: p.pane, mod: CHAT, props: { terminal } });
  if (!out.pane) throw new Error("Herdr didn't open the chat");
  await hc(["label", terminal, `${LABEL}=${out.pane}`]);
  run("pane.focus", { pane: out.pane });
  await app("terminal.park", { terminal });
}

async function toTerminal(chat) {
  const terminal = agentOf(chat.pane);
  const own = terminal && panes().find((x) => x.terminal === terminal);
  // Not running, or still in a pane of its own: just close the chat.
  if (!terminal || own) {
    run("pane.close", { pane: chat.pane });
    if (terminal) await hc(["label", terminal, `${LABEL}=`]);
    if (own) run("pane.focus", { pane: own.pane });
    return;
  }
  await app("pane.focus", { pane: chat.pane });
  const out = await app("terminal.keep", { terminal, place: "right" });
  await hc(["label", terminal, `${LABEL}=`]);
  if (out.pane) run("pane.focus", { pane: out.pane });
  await app("pane.close", { pane: chat.pane });
}

// Agents parked behind a chat pane drop out of agents() (Herdr lists an agent through its pane).
// The inbox adds them back, shaped like agents()'s entries, with the chat pane as their pane
// (the same rule as mods/chat/parked.js chatAgents). Takes the lists the render already read.
export function parkedAgents(all, ps, sp, f) {
  const chats = new Map(ps.filter((p) => p.mod === CHAT).map((p) => [p.pane, p]));
  const own = new Set(ps.map((p) => p.terminal).filter(Boolean));
  const where = new Map(sp.flatMap((s) => s.tabs.map((t) => [t.id, { s, t }])));
  const out = [];
  for (const k of all) {
    const pane = k.labels?.[LABEL], p = pane && chats.get(pane);
    if (!p || k.state !== "live" || own.has(k.address)) continue;
    const w = where.get(p.tab);
    out.push({
      address: k.address, pane, space: w?.s.id ?? null, space_name: w?.s.name ?? "", tab: p.tab,
      tab_index: w?.t.index ?? 0, tab_name: w?.t.name ?? "", status: ["working", "blocked", "done", "idle"].includes(k.status) ? k.status : "idle",
      app: k.report?.app ?? null, program: k.program, title: k.title ?? "", seq: k.turn ?? 0, focused: f?.pane === pane,
    });
  }
  return out;
}
