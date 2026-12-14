// Ranch's session facts on a card: what changed (+add −del), ahead/behind, the PR, open tasks.
// Git summaries come from Ranch's own lib (lib/git.js), read per repo on a slow timer and filed in the same
// shared key the Session panel uses (lib/share.js), so each repo is read once. PRs and task counts are only read
// here (the Session panel looks them up for the tab you're on); a card without one shows nothing for it.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, panes, spaces, shared, setShared, window as appWindow, checking } from "herdr";
import { repoSummary } from "./lib/git.js";
import { GIT_SHARE_KEY, PR_SHARE_KEY, withGitSummary, sharedGitSummary, sharedPr, prBranchKey } from "./lib/share.js";

const EVERY_MS = 20000, MAX_REPOS = 12;

export class RanchInfo {
  start(cx) {
    if (checking()) return;
    this.read(cx);
    cx.timer.every(EVERY_MS, (cx) => this.read(cx));
  }

  // Distinct (machine, folder) of the panes shown, newest panes first, capped.
  targets() {
    const machineOf = new Map(spaces().map((s) => [s.id, s.machine ?? null]));
    const seen = new Map();
    for (const p of panes()) {
      if (!p.cwd || !p.branch) continue;
      const machine = machineOf.get(p.space) ?? null, key = `${machine ?? ""}|${p.cwd}`;
      if (!seen.has(key)) seen.set(key, { machine, cwd: p.cwd });
    }
    return [...seen.values()].slice(0, MAX_REPOS);
  }

  read(cx) {
    if (this.busy || appWindow()?.visible === false) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        for (const { machine, cwd } of this.targets()) {
          const at = Date.now();
          const git = (args) => exec("git", args, { cwd, on: machine, timeout: 10000 });
          try {
            const summary = await repoSummary(git, { commits: 0, now: at });
            if (summary?.top) setShared(GIT_SHARE_KEY, withGitSummary(shared(GIT_SHARE_KEY), machine, cwd, summary, at, Date.now()));
          } catch { /* a repo that can't be read just shows no chips */ }
        }
      } finally { this.busy = false; }
    });
  }

  // What's known for a card, or null.
  infoFor(machine, cwd, branch, tab) {
    if (!cwd) return null;
    const hit = sharedGitSummary(shared(GIT_SHARE_KEY), machine, cwd, 0);
    const s = hit?.summary;
    const pr = s && branch ? sharedPr(shared(PR_SHARE_KEY), prBranchKey(machine, s.top, branch), 0)?.parsed ?? null : null;
    const tasks = Number(shared("ranch.taskCount")?.[tab]) || 0;
    if (!s && !tasks) return null;
    return { add: s?.stat?.add ?? 0, del: s?.stat?.del ?? 0, files: s?.stat?.files ?? 0, ahead: s?.ahead ?? 0, behind: s?.behind ?? 0, pr, tasks };
  }
}

const PR_COLOR = { open: "ansi2", draft: "dim", merged: "ansi5", closed: "ansi1" };

// The chips, 12px mono-ish text on the card's third line; null when there's nothing to say.
export function ranchChips(t, i) {
  if (!i) return null;
  const chips = [];
  if (i.add || i.del) chips.push(h_flex().gap(4).flex_none().child(div().text_color(t.ansi2).child(`+${i.add}`)).child(div().text_color(t.ansi1).child(`−${i.del}`)));
  if (i.ahead || i.behind) chips.push(div().flex_none().text_color(t.dim).child(`${i.ahead ? `↑${i.ahead}` : ""}${i.behind ? `↓${i.behind}` : ""}`));
  if (i.pr?.number) chips.push(div().flex_none().text_color(t[PR_COLOR[i.pr.state] ?? "dim"]).child(`#${i.pr.number}`));
  if (i.tasks) chips.push(div().flex_none().text_color(t.working).child(`${i.tasks} open`));
  return chips.length ? h_flex().gap(8).flex_none().items_center().children(chips) : null;
}
