// Herdr's agents() plus the agents shown as a chat (mods/chat): their terminal is parked behind a
// chat pane, and Herdr lists an agent through its own pane, so they drop out of agents(). Added
// back shaped like agents()'s entries, with the chat pane as their pane (as mods/chat/parked.js),
// so the keys (next/prev, settle, snooze) and the tab bar still find them.
import { agents as herdrAgents, terminals, panes, spaces, focused } from "herdr";

export function agents() {
  const listed = herdrAgents(), ps = panes();
  const chats = new Map(ps.filter((p) => p.mod === "chat").map((p) => [p.pane, p]));
  if (!chats.size) return listed;
  const own = new Set(ps.map((p) => p.terminal).filter(Boolean)), f = focused();
  const where = new Map(spaces().flatMap((s) => s.tabs.map((t) => [t.id, { s, t }])));
  const out = [...listed];
  for (const k of terminals()) {
    const pane = k.labels?.["herdr.chat"], p = pane && chats.get(pane);
    if (!p || k.state !== "live" || own.has(k.address) || listed.some((a) => a.address === k.address)) continue;
    const w = where.get(p.tab);
    out.push({
      address: k.address, pane, space: w?.s.id ?? null, space_name: w?.s.name ?? "", tab: p.tab,
      tab_index: w?.t.index ?? 0, tab_name: w?.t.name ?? "", status: ["working", "blocked", "done", "idle"].includes(k.status) ? k.status : "idle",
      app: k.report?.app ?? null, program: k.program, title: k.title ?? "", seq: k.turn ?? 0, focused: f?.pane === pane,
    });
  }
  return out;
}
