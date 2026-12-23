#!/bin/sh
# Copy the Herdr + Ranch setup between this repo and this computer.
#   ./sync.sh export    this computer -> repo (then commit and push)
#   ./sync.sh install   repo -> this computer (then restart Herdr)
#   ./sync.sh update    git pull, then install: the usual way to take changes made on the other computer
#   ./sync.sh prompt    print next steps and a prompt that starts an orchestrator
# Each step says what it will change and asks first. Add --yes (or -y) to answer yes to all of them.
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

YES=0
for a in "$@"; do case "$a" in -y|--yes) YES=1 ;; esac; done

say() { printf '%s\n' "$*"; }
# Show what a step will do, then ask. Returns 0 for yes. Asks on the terminal even when output is piped.
ask() {
  say ""
  say "== $1"
  shift
  for line in "$@"; do say "   $line"; done
  if [ "$YES" = 1 ]; then say "   (--yes: going ahead)"; return 0; fi
  if ! ( : </dev/tty ) 2>/dev/null; then say "   No terminal to ask on; rerun with --yes to go ahead." >&2; exit 1; fi
  printf '   Go ahead? [y/N] '
  read -r reply </dev/tty || reply=""
  case "$reply" in y|Y|yes|YES) return 0 ;; *) say "   Skipped."; return 1 ;; esac
}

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
    if ask "Export: this computer -> repo ($REPO)" \
      "Copies Herdr config ($HERDR_ITEMS) from $HERDR into herdr-app/." \
      "Copies the Ranch CLI ($RANCH_ITEMS) from $RANCH into ranch/." \
      "Copies $CLAUDE_DIR/ORCHESTRATION.md and the skills ($CLAUDE_SKILLS) into claude/." \
      "Files removed on this computer are removed in the repo too. Nothing is committed or pushed."; then
      mkdir -p "$REPO/herdr-app" "$REPO/ranch" "$REPO/claude/skills"
      for i in $HERDR_ITEMS; do
        if [ -d "$HERDR/$i" ]; then rsync -a --delete $EXCLUDES "$HERDR/$i/" "$REPO/herdr-app/$i/"
        elif [ -f "$HERDR/$i" ]; then cp "$HERDR/$i" "$REPO/herdr-app/$i"; fi
      done
      for i in $RANCH_ITEMS; do
        if [ -d "$RANCH/$i" ]; then rsync -a --delete $EXCLUDES "$RANCH/$i/" "$REPO/ranch/$i/"
        else cp "$RANCH/$i" "$REPO/ranch/$i"; fi
      done
      cp "$CLAUDE_DIR/ORCHESTRATION.md" "$REPO/claude/ORCHESTRATION.md"
      for k in $CLAUDE_SKILLS; do rsync -a --delete $EXCLUDES "$CLAUDE_DIR/skills/$k/" "$REPO/claude/skills/$k/"; done
      say "   Exported. Review with: git -C \"$REPO\" status, then commit and push."
    fi
    ;;
  install)
    command -v rsync >/dev/null || { echo "rsync is needed" >&2; exit 1; }
    stamp="$(date +%Y%m%d-%H%M%S)"
    say "Install: repo -> this computer. Three steps; each asks first and can be skipped."

    if ask "1/3 Herdr config -> $HERDR" \
      "Copies $HERDR_ITEMS from the repo over yours." \
      "Your current copies are kept first in $HERDR/.backup-$stamp/." \
      "Files you have that the repo doesn't are left alone."; then
      mkdir -p "$HERDR"
      for i in $HERDR_ITEMS; do
        [ -e "$HERDR/$i" ] && { mkdir -p "$HERDR/.backup-$stamp"; cp -R "$HERDR/$i" "$HERDR/.backup-$stamp/"; }
      done
      for i in $HERDR_ITEMS; do
        if [ -d "$REPO/herdr-app/$i" ]; then rsync -a "$REPO/herdr-app/$i/" "$HERDR/$i/"
        elif [ -f "$REPO/herdr-app/$i" ]; then cp "$REPO/herdr-app/$i" "$HERDR/$i"; fi
      done
      say "   Done."
    fi

    if ask "2/3 Ranch CLI -> $RANCH, plus its Claude hooks" \
      "Copies $RANCH_ITEMS from the repo over yours (task stores, logs and backups are not touched)." \
      "Then runs 'ranch-tasks install', which adds Ranch's hooks to ~/.claude/settings.json" \
      "and writes ~/.claude/RANCH.md, the rule that makes agents report their tasks."; then
      mkdir -p "$RANCH"
      for i in $RANCH_ITEMS; do
        if [ -d "$REPO/ranch/$i" ]; then rsync -a "$REPO/ranch/$i/" "$RANCH/$i/"
        else cp "$REPO/ranch/$i" "$RANCH/$i"; fi
      done
      chmod +x "$RANCH/bin/ranch-tasks"
      # Already confirmed above; it still lists each file it changed and the backups it kept.
      "$RANCH/bin/ranch-tasks" install --yes
      say "   Done."
    fi

    if ask "3/3 Orchestration rules and the /orchestrate skill -> $CLAUDE_DIR" \
      "Writes $CLAUDE_DIR/ORCHESTRATION.md and $CLAUDE_DIR/skills/{$CLAUDE_SKILLS}." \
      "Adds '@ORCHESTRATION.md' to $CLAUDE_DIR/CLAUDE.md, and the rules to ~/.codex/AGENTS.md if Codex is set up," \
      "each between orchestration markers; the rest of those files stays as it is." \
      "Both files are kept first as *.backup-$stamp."; then
      mkdir -p "$CLAUDE_DIR/skills"
      for f in "$CLAUDE_DIR/CLAUDE.md" "$HOME/.codex/AGENTS.md"; do [ -f "$f" ] && cp "$f" "$f.backup-$stamp"; done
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
      say "   Done."
    fi

    say ""
    say "Install finished."
    show_prompt
    ;;
  update)
    if ask "Update: get the latest setup from GitHub" \
      "Runs 'git pull --ff-only' in $REPO (no merges; stops if your copy has diverged)." \
      "Then runs install, which asks again before each change."; then
      git -C "$REPO" pull --ff-only
      if [ "$YES" = 1 ]; then exec "$0" install --yes; else exec "$0" install; fi
    fi
    ;;
  prompt)
    show_prompt
    ;;
  *)
    echo "usage: $0 export|install|update|prompt [--yes]" >&2; exit 2 ;;
esac
