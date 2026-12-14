// A live run or a prompt supersedes the last turn's saved cue.
const value = x => String(x ?? "").replace(/\s+/g," ").trim().replace(/^none$/i, "");
export function sessionInfo(labels, state, attention, failed, fallback) {
  const outcome = labels["ranch.outcome"];
  const project = value(labels["ranch.project"]);
  const tags = [...new Set(String(labels["ranch.tags"] ?? "").split(",").map(s => s.trim().replace(/^#+/, "")).filter(Boolean))];
  const cue = value(labels["ranch.cue"]), waits = value(labels["ranch.blocker"]);
  function status(icon, tone, text) {
    return {project, space: fallback || "No project", tags, icon, tone, text};
  }
  if (state === "working") return status("running","working","Running");
  if (failed || state === "error") return status("pause","blocked","Failed");
  if (outcome === "blocked") {
    const reason = !waits ? "Blocked" : /^(blocked|wait|pending|await|needs?\b)/i.test(waits) ? waits : "Blocked by " + waits;
    return status("pause","blocked",reason);
  }
  if (state === "blocked" || outcome === "input")
    return status("hand","inputColor",outcome === "input" && waits || attention || "Needs you");
  if (outcome === "pending") return status("clock","working",cue || "Pending");
  if (outcome === "done" || state === "done") return status("circle-check","done",cue || "Done");
  return status("clock","muted",cue || "Idle");
}
export function projectTone(name) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return ["#8960d4", "#169583", "#5479b5", "#9d6cb0", "#3187a8"][hash % 5];
}
