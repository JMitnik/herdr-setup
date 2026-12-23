# Prints a Claude Code transcript's timeline events as one JSON array (worker-peek.js): the lead's messages
# (<hc from=...>), your messages, stops, tasks completed, `hc send` targets and turn ends, each with its time.
# Usage: python3 transcript-events.py <session id>   (finds ~/.claude/projects/*/<id>.jsonl)
import glob, json, os, re, sys

paths = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sys.argv[1]}.jsonl"))
out, subjects = [], []
for raw in open(paths[0], encoding="utf-8", errors="replace") if paths else []:
    try:
        d = json.loads(raw)
    except Exception:
        continue
    ts, t, c = d.get("timestamp"), d.get("type"), (d.get("message") or {}).get("content")
    if t == "user":
        texts = [c] if isinstance(c, str) else [x.get("text", "") for x in c or [] if isinstance(x, dict) and x.get("type") == "text"]
        for tx in texts:
            m = re.search(r'<hc from="([^"]+)">([\s\S]*)', tx)
            if m: out.append({"ts": ts, "kind": "lead", "from": m.group(1), "text": m.group(2)[:400]})
            elif tx.strip().startswith("[Request interrupted"): out.append({"ts": ts, "kind": "stop"})
            elif tx.strip() and not re.match(r"\s*<(system-reminder|command-|local-command)", tx): out.append({"ts": ts, "kind": "you", "text": tx[:400]})
    elif t == "assistant" and isinstance(c, list):
        for x in c:
            if not isinstance(x, dict) or x.get("type") != "tool_use": continue
            inp = x.get("input") or {}
            if x.get("name") == "TaskCreate": subjects.append(inp.get("subject", ""))
            elif x.get("name") == "TaskUpdate" and inp.get("status") == "completed":
                try: title = subjects[int(inp.get("taskId")) - 1]
                except Exception: title = subjects[-1] if subjects else ""
                if title: out.append({"ts": ts, "kind": "task", "text": title})
            elif x.get("name") == "Bash":
                cmd = inp.get("command", "")
                m = None if "--help" in cmd else re.search(r"(?:^|[;&|]\s*)hc send\s+(?:--\S+\s+)*([A-Za-z][\w/-]*)", cmd)
                if m: out.append({"ts": ts, "kind": "sent", "to": m.group(1)})
    elif t == "system" and d.get("subtype") == "turn_duration" and d.get("durationMs"):
        out.append({"ts": ts, "kind": "turn", "secs": round(d["durationMs"] / 1000)})
print(json.dumps(out[-40:]))
