# The Chief's conversation for the dashboard's Chat tab, from the agent's own session log, as JSON items:
#   {"kind": "user",  "text", "at", "images"?, "files"?, "pasted"?}   a message to the agent, with its attachments:
#       images [{rel, w, h, name, path}] (rel: a copy in the app's data folder, for image()),
#       files [{path, name}] (lines that are just an existing file's path), pasted [{text, lines}]
#   {"kind": "text",  "text", "at"}                     the agent's reply (Markdown)
#   {"kind": "tool",  "name", "summary", "result", "error", "at"}   one tool call and how it went
# Claude Code: ~/.claude/projects/*/<session>.jsonl. Codex: ~/.codex/sessions/**/rollout-*<session>.jsonl.
# Thinking and system lines are left out. Reads the file's tail only (logs grow to tens of MB).
# Usage: chat-tail.py <session> [limit] [app]
#        chat-tail.py --view <path>...   the images among these paths, made viewable: {path: {rel, w, h, name, path}}
# Reads only files that exist and are under 25 MB; writes only into the app's data/cos-chat folder, under hashed names.
import base64, glob, hashlib, json, os, re, shutil, struct, sys

APP = os.path.expanduser("~/.config/herdr-app")
VIEW = os.path.join(APP, "data", "cos-chat")
MAX = 25_000_000
IMAGE = re.compile(r"\.(png|jpe?g|gif|webp|bmp|tiff?|heic)$", re.I)

def dims(path):
    """An image's pixel size from its header (PNG, GIF, JPEG, WebP), else (0, 0)."""
    try:
        with open(path, "rb") as fh: b = fh.read(262144)
    except OSError: return 0, 0
    try:
        if b[:8] == b"\x89PNG\r\n\x1a\n": return struct.unpack(">II", b[16:24])
        if b[:6] in (b"GIF87a", b"GIF89a"): return struct.unpack("<HH", b[6:10])
        if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
            if b[12:16] == b"VP8X": return 1 + int.from_bytes(b[24:27], "little"), 1 + int.from_bytes(b[27:30], "little")
            if b[12:16] == b"VP8 ": w, h = struct.unpack("<HH", b[26:30]); return w & 0x3FFF, h & 0x3FFF
            if b[12:16] == b"VP8L": v = int.from_bytes(b[21:25], "little"); return (v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1
        if b[:2] == b"\xff\xd8":
            i = 2
            while i + 9 < len(b):
                if b[i] != 0xFF: i += 1; continue
                m = b[i + 1]
                if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    h, w = struct.unpack(">HH", b[i + 5:i + 9]); return w, h
                i += 2 + struct.unpack(">H", b[i + 2:i + 4])[0]
    except Exception: pass
    return 0, 0

def viewable(path, name=None):
    """A copy of an image file in VIEW (once, by content hash of its path and size) with its size; None if not shown."""
    try:
        st = os.stat(path)
        if not os.path.isfile(path) or st.st_size > MAX: return None
    except OSError: return None
    ext = os.path.splitext(path)[1].lower() or ".img"
    n = hashlib.sha1(f"{path}:{st.st_size}:{int(st.st_mtime)}".encode()).hexdigest()[:20] + ext
    dst = os.path.join(VIEW, n)
    if not os.path.exists(dst):
        os.makedirs(VIEW, exist_ok=True)
        try: shutil.copyfile(path, dst)
        except OSError: return None
    w, h = dims(dst)
    if not (w and h): return None
    return {"rel": f"data/cos-chat/{n}", "w": w, "h": h, "name": name or os.path.basename(path), "path": path}

def inline_image(data, media="image/png"):
    """An image sent inside the message (base64), written once to VIEW."""
    if not data or len(data) > MAX * 4 // 3: return None
    ext = {"image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}.get(media, ".png")
    n = hashlib.sha1(data[:65536].encode() + str(len(data)).encode()).hexdigest()[:20] + ext
    dst = os.path.join(VIEW, n)
    if not os.path.exists(dst):
        os.makedirs(VIEW, exist_ok=True)
        try:
            with open(dst, "wb") as fh: fh.write(base64.b64decode(data))
        except Exception: return None
    w, h = dims(dst)
    return {"rel": f"data/cos-chat/{n}", "w": w, "h": h, "name": "Image", "path": dst} if w and h else None

PASTED = re.compile(r"<pasted_content[^>]*>\n?(.*?)\n?</pasted_content[^>]*>", re.S)
SOURCE = re.compile(r"\[Image: source: ([^\]]+)\]")
PLACEHOLDER = re.compile(r"\[Image #\d+\]")
COMMAND = re.compile(r"^(approve|done|close|repropose|edit|refresh|reject)-task |^(accept-change|task-message|things-edit|things-opt-in) ")

def user_item(text, at, images=()):
    """A message to the agent, its attachments taken out of the words."""
    images, files, pasted = [x for x in images if x], [], []
    inner = PASTED.findall(text)
    # A dashboard command arrives pasted: keep it as words (shown as one line).
    if len(inner) == 1 and COMMAND.match(inner[0].strip()) and not PASTED.sub("", text).strip():
        return {"kind": "user", "text": inner[0].strip(), "at": at}
    for body in inner:
        body = body.strip("\n")
        pasted.append({"text": body, "lines": body.count("\n") + 1})
    text = PASTED.sub("", text)
    for m in SOURCE.findall(text):
        v = viewable(m.strip())
        if v and not any(x["path"] == v["path"] for x in images): images.append(v)
    text = SOURCE.sub("", text)
    if images: text = PLACEHOLDER.sub("", text)
    keep = []
    for line in text.split("\n"):
        p = line.strip().strip("'\"")
        if p.startswith(("/", "~/")) and len(p) < 600 and os.path.isfile(os.path.expanduser(p)):
            p = os.path.expanduser(p)
            v = viewable(p) if IMAGE.search(p) else None
            if v: images.append(v)
            else: files.append({"path": p, "name": os.path.basename(p)})
        else: keep.append(line)
    item = {"kind": "user", "text": "\n".join(keep).strip(), "at": at}
    if images: item["images"] = images
    if files: item["files"] = files
    if pasted: item["pasted"] = pasted
    return item if item["text"] or images or files or pasted else None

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
                if c.strip() and not c.lstrip().startswith(SKIP):
                    item = user_item(c.strip(), at)
                    if item: out.append(item)
                continue
            words, images = [], []
            for x in c or []:
                if x.get("type") == "tool_result" and x.get("tool_use_id") in calls:
                    item = calls[x["tool_use_id"]]; item["result"] = result_text(x.get("content")); item["error"] = bool(x.get("is_error"))
                elif x.get("type") == "text" and x.get("text", "").strip() and not x["text"].lstrip().startswith(SKIP):
                    words.append(x["text"].strip())
                elif x.get("type") == "image" and (x.get("source") or {}).get("type") == "base64":
                    images.append(inline_image(x["source"].get("data"), x["source"].get("media_type", "image/png")))
            if words or any(images):
                item = user_item("\n\n".join(words), at, images)
                if item: out.append(item)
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
            content = p.get("content") or []
            text = "\n".join(x.get("text", "") for x in content if x.get("type") in ("input_text", "output_text")).strip()
            images = []
            for x in content:
                u = x.get("image_url") if x.get("type") == "input_image" else None
                m = re.match(r"data:(image/[\w.+-]+);base64,(.*)", u or "", re.S)
                if m: images.append(inline_image(m.group(2), m.group(1)))
            if text.lstrip().startswith(SKIP) or (not text and not any(images)): continue
            if p["role"] == "user":
                item = user_item(text, at, images)
                if item: out.append(item)
            else: out.append({"kind": "text", "text": text, "at": at})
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

if session == "--view":
    print(json.dumps({p: v for p in sys.argv[2:] for v in [viewable(p)] if v})); sys.exit(0)
path, kind = find()
if not path:
    print("[]"); sys.exit(0)
items = (codex if kind == "codex" else claude)(tail(path))
print(json.dumps(items[-limit:]))
