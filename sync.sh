#!/bin/sh
# Copy the Herdr + Ranch setup between this repo and this computer.
#   ./sync.sh export    this computer -> repo (then commit and push)
#   ./sync.sh install   repo -> this computer (then restart Herdr)
#   ./sync.sh update    git pull, then install: the usual way to take changes made on the other computer
#   ./sync.sh prompt    print next steps and a prompt that starts an orchestrator
set -eu
REPO="$(cd "$(dirname "$0")" && pwd)"
HERDR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
RANCH="$HOME/.herdr/ranch"

# Herdr: config and mods only. Machine state (open spaces, window, sockets, data, telemetry) stays put.
HERDR_ITEMS="mods layouts themes keys.json settings.json installed.json"
EXCLUDES="--exclude=*.bak* --exclude=*before* --exclude=*.png.tmp --exclude=herdr-shot.png --exclude=.DS_Store --exclude=node_modules --exclude=.state"
# Ranch: the code. Task stores, logs, backups and install state are per computer.
RANCH_ITEMS="adapters bin lib package.json"
# Claude Code / Codex: the orchestration rules and the /orchestrate skill (Herdr workers via hc).
CLAUDE_DIR="$HOME/.claude"
CLAUDE_SKILLS="orchestrate"

# What to do next, and a prompt that starts an orchestrator in a new Claude Code chat.
show_prompt() {
  cat <<'TXT'

Next steps
  1. Restart Herdr and pick the inbox-threads layout (workers nest under their lead).
  2. In a new Claude Code chat, run /orchestrate with your goal, or paste the prompt below.
  3. Click a worker to open its window; right-click it to rename it.

Prompt (fill in the brackets):
------------------------------------------------------------------------------------
/orchestrate Goal: [what should exist at the end, and where, e.g. docs/proposal.md].
Sources: [files, folders, links to use]. Bar: [brief, SOW or checklist it must meet].
Pick the workers this needs (for example write, then review), show me the plan in a
few lines, then start. Reviewers stay read-only; their blockers and majors go back to
the writer, at most 2 rounds. Finish with what was made, what changed after review,
and what I still need to decide.
------------------------------------------------------------------------------------
TXT
}

case "${1:-}" in
  export)
    mkdir -p "$REPO/herdr-app" "$REPO/ranch"
    for i in $HERDR_ITEMS; do
      if [ -d "$HERDR/$i" ]; then rsync -a --delete $EXCLUDES "$HERDR/$i/" "$REPO/herdr-app/$i/"
      elif [ -f "$HERDR/$i" ]; then cp "$HERDR/$i" "$REPO/herdr-app/$i"; fi
    done
    for i in $RANCH_ITEMS; do
      if [ -d "$RANCH/$i" ]; then rsync -a --delete $EXCLUDES "$RANCH/$i/" "$REPO/ranch/$i/"
      else cp "$RANCH/$i" "$REPO/ranch/$i"; fi
    done
    mkdir -p "$REPO/claude/skills"
    cp "$CLAUDE_DIR/ORCHESTRATION.md" "$REPO/claude/ORCHESTRATION.md"
    for k in $CLAUDE_SKILLS; do rsync -a --delete $EXCLUDES "$CLAUDE_DIR/skills/$k/" "$REPO/claude/skills/$k/"; done
    echo "Exported. Review with: git -C \"$REPO\" status"
    ;;
  install)
    command -v rsync >/dev/null || { echo "rsync is needed" >&2; exit 1; }
    mkdir -p "$HERDR" "$RANCH"
    stamp="$(date +%Y%m%d-%H%M%S)"
    # Keep what was there, once per install, so nothing is lost.
    for i in $HERDR_ITEMS; do
      [ -e "$HERDR/$i" ] && { mkdir -p "$HERDR/.backup-$stamp"; cp -R "$HERDR/$i" "$HERDR/.backup-$stamp/"; }
    done
    for i in $HERDR_ITEMS; do
      if [ -d "$REPO/herdr-app/$i" ]; then rsync -a "$REPO/herdr-app/$i/" "$HERDR/$i/"
      elif [ -f "$REPO/herdr-app/$i" ]; then cp "$REPO/herdr-app/$i" "$HERDR/$i"; fi
    done
    for i in $RANCH_ITEMS; do
      if [ -d "$REPO/ranch/$i" ]; then rsync -a "$REPO/ranch/$i/" "$RANCH/$i/"
      else cp "$REPO/ranch/$i" "$RANCH/$i"; fi
    done
    chmod +x "$RANCH/bin/ranch-tasks"
    # Hooks in ~/.claude/settings.json and ~/.claude/RANCH.md, written with this computer's paths.
    "$RANCH/bin/ranch-tasks" install
    # Orchestration rules: ~/.claude/ORCHESTRATION.md, imported from ~/.claude/CLAUDE.md, and the same text
    # in ~/.codex/AGENTS.md, each between orchestration markers so the rest of those files is left alone.
    mkdir -p "$CLAUDE_DIR/skills"
    cp "$REPO/claude/ORCHESTRATION.md" "$CLAUDE_DIR/ORCHESTRATION.md"
    for k in $CLAUDE_SKILLS; do rsync -a "$REPO/claude/skills/$k/" "$CLAUDE_DIR/skills/$k/"; done
    python3 -I - "$CLAUDE_DIR/CLAUDE.md" "$HOME/.codex/AGENTS.md" "$REPO/claude/ORCHESTRATION.md" <<'PY'
import os, re, sys
claude, codex, rules = sys.argv[1:]
B, E = "<!-- orchestration:begin -->", "<!-- orchestration:end -->"
def put(path, body):
    old = open(path).read() if os.path.exists(path) else ""
    block = f"{B}\n{body.strip()}\n{E}"
    new = re.sub(re.escape(B) + ".*?" + re.escape(E), lambda m: block, old, flags=re.S) if B in old \
        else (old.rstrip() + "\n\n" if old.strip() else "") + block + "\n"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").write(new)
put(claude, "@ORCHESTRATION.md")
if os.path.isdir(os.path.dirname(codex)):
    put(codex, open(rules).read())
PY
    echo "Installed."
    show_prompt
    ;;
  update)
    git -C "$REPO" pull --ff-only
    exec "$0" install
    ;;
  prompt)
    show_prompt
    ;;
  *)
    echo "usage: $0 export|install|update|prompt" >&2; exit 2 ;;
esac
