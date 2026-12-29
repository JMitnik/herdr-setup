# The Chief's conversation for the dashboard's Chat tab, from the agent's own session log, as JSON items:
#   {"kind": "user",  "text", "at"}                     a message to the agent
#   {"kind": "text",  "text", "at"}                     the agent's reply (Markdown)
#   {"kind": "tool",  "name", "summary", "result", "error", "at"}   one tool call and how it went
# Claude Code: ~/.claude/projects/*/<session>.jsonl. Codex: ~/.codex/sessions/**/rollout-*<session>.jsonl.
# Thinking and system lines are left out. Reads the file's tail only (logs grow to tens of MB).
# Usage: chat-tail.py <session> [limit] [app]
import glob, json, os, sys

session = sys.argv[1]
limit = int(sys.argv[2]) if len(sys.argv) > 2 else 80
app = sys.argv[3] if len(sys.argv) > 3 else ""

def find():
    if app != "codex":
        f = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{session}.jsonl"))
        if f: return f[0], "claude"
    f = glob.glob(os.path.expanduser(f"~/.codex/sessions/**/*{session}.jsonl"), recursive=True)
    return (f[0], "codex") if f else (None, None)

def tail(path):
    with open(path, "rb") as fh:
        fh.seek(0, 2); size = fh.tell(); fh.seek(max(0, size - 4_000_000))
        lines = fh.read().decode("utf-8", "replace").splitlines()
    return lines[1:] if size > 4_000_000 else lines

def short(x, n=140):
    x = " ".join(str(x or "").split())
    return x if len(x) <= n else x[: n - 1] + "…"

def summary(name, args):
    if not isinstance(args, dict): return short(args)
    for k in ("command", "cmd", "file_path", "path", "pattern", "url", "query", "description", "prompt", "skill"):
        v = args.get(k)
        if v:
            if isinstance(v, list): v = " ".join(map(str, v))
            if k in ("file_path", "path"): v = os.path.basename(str(v)) or v
            return short(v)
    for v in args.values():
        if isinstance(v, str) and v.strip(): return short(v)
    return ""

def result_text(c):
    if isinstance(c, list): c = " ".join(x.get("text", "") for x in c if isinstance(x, dict))
    return short(c, 160)

SKIP = ("<command-", "<local-command", "<system-reminder", "Caveat:", "<task-notification", "<environment_context", "<user_instructions")

def claude(lines):
    out, calls = [], {}
    for line in lines:
        try: d = json.loads(line)
        except Exception: continue
        if d.get("type") not in ("user", "assistant") or d.get("isMeta") or d.get("isSidechain"): continue
        at, c = d.get("timestamp"), (d.get("message") or {}).get("content")
        if d["type"] == "user":
            if isinstance(c, str):
                if c.strip() and not c.lstrip().startswith(SKIP): out.append({"kind": "user", "text": c.strip(), "at": at})
                continue
            for x in c or []:
                if x.get("type") == "tool_result" and x.get("tool_use_id") in calls:
                    item = calls[x["tool_use_id"]]; item["result"] = result_text(x.get("content")); item["error"] = bool(x.get("is_error"))
                elif x.get("type") == "text" and x.get("text", "").strip() and not x["text"].lstrip().startswith(SKIP):
                    out.append({"kind": "user", "text": x["text"].strip(), "at": at})
        else:
            for x in c or []:
                if x.get("type") == "text" and x.get("text", "").strip(): out.append({"kind": "text", "text": x["text"].strip(), "at": at})
                elif x.get("type") == "tool_use":
                    item = {"kind": "tool", "name": x.get("name", "tool"), "summary": summary(x.get("name"), x.get("input")), "at": at}
                    calls[x.get("id")] = item; out.append(item)
    return out

def codex(lines):
    out, calls = [], {}
    for line in lines:
        try: d = json.loads(line)
        except Exception: continue
        if d.get("type") != "response_item": continue
        p, at = d.get("payload") or {}, d.get("timestamp")
        t = p.get("type")
        if t == "message" and p.get("role") in ("user", "assistant"):
            text = "\n".join(x.get("text", "") for x in p.get("content") or [] if x.get("type") in ("input_text", "output_text")).strip()
            if not text or text.lstrip().startswith(SKIP): continue
            out.append({"kind": "user" if p["role"] == "user" else "text", "text": text, "at": at})
        elif t in ("function_call", "custom_tool_call", "local_shell_call"):
            args = p.get("arguments") or p.get("input") or p.get("action") or {}
            if isinstance(args, str):
                try: args = json.loads(args)
                except Exception: args = {"command": args}
            name = p.get("name") or "shell"
            item = {"kind": "tool", "name": name, "summary": "Edited files" if name == "apply_patch" else summary(name, args), "at": at}
            calls[p.get("call_id")] = item; out.append(item)
        elif t in ("function_call_output", "custom_tool_call_output") and p.get("call_id") in calls:
            o = p.get("output")
            if isinstance(o, str):
                try: o = json.loads(o).get("output", o)
                except Exception: pass
            calls[p["call_id"]]["result"] = result_text(o)
    return out

path, kind = find()
if not path:
    print("[]"); sys.exit(0)
items = (codex if kind == "codex" else claude)(tail(path))
print(json.dumps(items[-limit:]))
