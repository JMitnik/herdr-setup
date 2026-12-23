# herdr-setup

My [Herdr](https://herdr.dev) desktop setup: mods, layouts, themes and key bindings, plus **Ranch**, the small CLI that lets
coding agents (Claude Code first) report their tasks and run status into Herdr's panels.

## What's in it

| Folder | Goes to | What |
|---|---|---|
| `herdr-app/` | `~/.config/herdr-app/` | `mods/`, `layouts/`, `themes/`, `keys.json`, `settings.json`, `installed.json` |
| `ranch/` | `~/.herdr/ranch/` | The Ranch CLI (`bin/ranch-tasks`), its adapters and shared lib |
| `claude/` | `~/.claude/` (and `~/.codex/AGENTS.md`) | `ORCHESTRATION.md`: sub-agents run as Herdr workers via `hc`; `skills/orchestrate`: the `/orchestrate` skill. Install adds the rules between `orchestration` markers in `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`, leaving the rest alone |
| `sync.sh` | | Copies between this repo and a computer; `./sync.sh prompt` prints next steps and an orchestrator prompt. Every step says what it will change and asks first (`--yes` answers yes to all) |

Not included, because it only makes sense on one computer: Herdr's open spaces and window state (`view.json`,
`window.json`, `shared.json`, `data/`), telemetry, and Ranch's task stores, logs and backups.

### Highlights

- **Layout `herdr-t3-ranch`**: T3-style tabs and sidebar (`t3r-inbox`) with a Session Details panel (`ranch-session`).
- **Layout `inbox-focus`** (⌘⌥I): an inbox-first sidebar (`focus-inbox`) with Snoozed and Settled docked at the bottom,
  plus `focus-chrome`, `focus-session`, `focus-menu` and `focus-toast`. Its dark theme uses slate blue-grey backgrounds.
- **Project icons**: give a project a [Phosphor](https://phosphoricons.com) icon (MIT, all 1,512 bundled) and a color, in
  right-click → Project… (with icon search) or `ranch-tasks project-style "<name>" --icon briefcase --color teal`. Stored in
  `~/.herdr/ranch/projects.json`; shown in the chat rows, Session Details and the sidebar footer.
- **Attachments** (Session panel): attach files and links (a SOW, a Google Doc). A click puts one in the chat's message box,
  not sent: documents as their text, images as `[Image #n]`, links as the link. Pin one to keep it for every chat in that
  folder and its subfolders. Stored in `~/.herdr/ranch/attachments.json`.
- **Run status**: every agent run ends with `Done`, `Pending`, `Input needed` or `Blocked`, one line on why, and a next
  step, shown at the top of the Session panel.
- **Sidebar shelves**: Working, **Blocked** (snooze the whole shelf to tomorrow or later), **Saved** (put a chat away,
  closing its tab, and reopen it later with `claude --resume`), Snoozed and Settled.
- **Under each chat title**: what it waits on (red, blocked), what you need to do (amber, input needed), or its next
  step (gray, when idle), plus tags (right-click → Tags…).
- **Projects**: right-click a chat → Project… (or `ranch-tasks project <name>`). Open projects show as dots at the bottom
  of the sidebar next to the inbox (at most 4); pick one to see only its chats. A project closes once all its chats are
  settled, saved or exited.
- **⌘P switcher**: also lists saved chats, and shows blockers, next steps and tags.
- **Panel tabs**: Last Run · Wayfinder · Tasks · Sub-agents.

## Install on a new computer

1. Install Herdr, Claude Code, Node.js and `rsync`.
2. Clone and install:

   ```sh
   git clone https://github.com/JMitnik/herdr-setup.git ~/code/herdr-setup
   ~/code/herdr-setup/sync.sh install
   ```

   This copies the files into place (whatever was there first goes to `~/.config/herdr-app/.backup-<time>/`), then runs
   `ranch-tasks install`. That adds Ranch's hooks to `~/.claude/settings.json` and writes `~/.claude/RANCH.md`, the task
   reporting rules, with that computer's paths.
3. Make sure `~/.claude/CLAUDE.md` contains the line `@RANCH.md`.
4. Restart Herdr and pick the **herdr-t3-ranch** layout.

Check Ranch with `~/.herdr/ranch/bin/ranch-tasks doctor`.

## Keeping it up to date

On the computer where you changed something:

```sh
~/code/herdr-setup/sync.sh export
git -C ~/code/herdr-setup add -A && git -C ~/code/herdr-setup commit -m "Update setup" && git -C ~/code/herdr-setup push
```

On the other one: `~/code/herdr-setup/sync.sh update` (a `git pull`, then `install`). Mods reload by themselves; restart
Herdr if a key binding or layout doesn't change.

`install` adds and overwrites files but never deletes, so a mod you removed in the repo stays on the other computer
until you delete it there.

## Ranch in short

```sh
ranch-tasks summary "Goal: ..." "Done: ..." "Open: ..."           # the Last Run card
ranch-tasks outcome <done|pending|input|blocked> "<why>" "<next step>" "<2-3 words>"
ranch-tasks tags set herdr sidebar                               # chips under the chat title
ranch-tasks project "Value tracking"                             # put this chat in a project ("clear" to take it out)
ranch-tasks reopen <session-id>                                  # how a saved chat comes back
```

`input` means the agent waits on you (an answer, a login, access); `blocked` means it waits on someone or something
else. The 2-3 words show under the chat's title.
