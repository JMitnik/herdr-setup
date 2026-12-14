// Fork a Claude or Codex chat, or start a new one beside it: each in a new tab, in the chat's space and folder.
// Fork = the same conversation under a new session id (`ranch-tasks fork`: claude --resume <id> --fork-session, or codex fork <id>),
// which also takes over the chat's project and tags. Reached from the right-click menu and the command palette.
import { run, agents, terminals, spaces, focused } from "herdr";
import { namer } from "./name.js";

const BIN = '"$HOME/.herdr/ranch/bin/ranch-tasks"';

// The chat to act on: the given terminal, else the focused one, else the first agent in the focused tab.
function chatOf(address) {
  const all = agents();
  if (address) return all.find((a) => a.address === address) ?? null;
  const f = focused();
  return all.find((a) => a.address === f?.terminal) ?? all.find((a) => a.tab === f?.tab && (a.app === "claude-code" || a.app === "codex")) ?? all.find((a) => a.tab === f?.tab) ?? null;
}

function placeOf(a) {
  const args = {};
  const cwd = terminals().find((k) => k.address === a.address)?.cwd ?? focused()?.cwd;
  if (cwd) args.folder = cwd;
  const space = spaces().find((s) => s.tabs.some((t) => t.id === a.tab));
  if (space) args.space = space.id;
  return args;
}

export function forkChat(address) {
  const a = chatOf(address);
  if (!a || !/^[A-Za-z0-9_-]+$/.test(a.address)) return;
  const title = String(namer()(a) ?? "").trim();
  run("tab.new", { ...placeOf(a), name: title ? `${title.slice(0, 40)} (fork)` : "Fork",
    argv: ["/bin/zsh", "-lc", `eval "$(${BIN} fork ${a.address})"`] });
}

export function newChatHere(address) {
  const a = chatOf(address);
  const args = a ? placeOf(a) : (focused()?.cwd ? { folder: focused().cwd } : {});
  run("tab.new", { ...args, argv: ["/bin/zsh", "-lc", a?.app === "codex" ? "exec codex" : "exec claude"] });
}
