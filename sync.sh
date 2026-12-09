#!/bin/sh
# Copy the Herdr + Ranch setup between this repo and this computer.
#   ./sync.sh export    this computer -> repo (then commit and push)
#   ./sync.sh install   repo -> this computer (then restart Herdr)
#   ./sync.sh update    git pull, then install: the usual way to take changes made on the other computer
set -eu
REPO="$(cd "$(dirname "$0")" && pwd)"
HERDR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
RANCH="$HOME/.herdr/ranch"

# Herdr: config and mods only. Machine state (open spaces, window, sockets, data, telemetry) stays put.
HERDR_ITEMS="mods layouts themes keys.json settings.json installed.json"
EXCLUDES="--exclude=*.bak* --exclude=*before* --exclude=*.png.tmp --exclude=herdr-shot.png --exclude=.DS_Store --exclude=node_modules --exclude=.state"
# Ranch: the code. Task stores, logs, backups and install state are per computer.
RANCH_ITEMS="adapters bin lib package.json"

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
    echo "Installed. Restart Herdr and pick the herdr-t3-ranch layout."
    ;;
  update)
    git -C "$REPO" pull --ff-only
    exec "$0" install
    ;;
  *)
    echo "usage: $0 export|install|update" >&2; exit 2 ;;
esac
