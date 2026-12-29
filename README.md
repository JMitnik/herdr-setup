# herdr-setup

My [Herdr](https://herdr.dev) desktop setup: mods, layouts, themes and key bindings, plus **Ranch**, the small CLI that lets
coding agents (Claude Code first) report their tasks and run status into Herdr's panels.

## What's in it

| Folder | Goes to | What |
|---|---|---|
| `herdr-app/` | `~/.config/herdr-app/` | `mods/`, `layouts/`, `themes/`, `keys.json`, `settings.json`, `installed.json` |
| `ranch/` | `~/.herdr/ranch/` | The Ranch CLI (`bin/ranch-tasks`), its adapters and shared lib |
| `claude/` | `~/.claude/` (and `~/.codex/AGENTS.md`) | `ORCHESTRATION.md`: sub-agents run as Herdr workers via `hc`; `skills/orchestrate`: the `/orchestrate` skill. Install adds the rules between `orchestration` markers in `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`, leaving the rest alone |
| `chief-of-staff/` | `~/chief-of-staff/` (by hand, see below) | The Chief of Staff agent's rules (`CLAUDE.md`), with example names. Its `state.json` is personal and never in the repo |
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
- **Layout `inbox-projects`**: `inbox-threads` with a Slack-style project rail on the left instead of the status icons:
  All on top, then every project (chat labels and Chief tasks). A click or Ctrl+1…0 filters the inbox and the Chief's
  tasks; drag to reorder; right-click for Project setup (rename, icon, color, merge, archive). ⌘` opens the Chief.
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

## Chief of Staff

A Claude Code agent that does a round now and then (mail, calendar, Drive, transcripts, your Herdr chats, Things) and
turns what it finds into tasks for you to approve, in a dashboard tab in Herdr. It never sends mail or does project work
itself: it proposes, drafts and checks; you decide.

**What you get**
- **Inbox strip**: a "Chief" strip at the top of the Threads sidebar with the next deadline and how many tasks wait on
  you. A click opens the dashboard (also: palette → "Open Chief of Staff").
- **Overview**: a summary, what waits on you, projects, and a right sidebar with deadlines and the agents working on tasks.
- **Tasks**, laid out as an inbox: Proposed, Approved, Check, Snoozed and Closed, each a folding header.
  - **Approve ▾**: start a new agent on it (in the project's folder, and it claims the task), give it to an agent that
    runs already, or send it to the Chief. Mail is only ever drafted in Gmail.
  - **Snooze ▾** (the Inbox's snooze times) and **Reject** are written to `state.json` at once, without the agent. The
    Chief respects them.
  - **Claimed by**: which running agent works on a task. Its actions then go to that agent. Claim from the ··· menu any
    time.
  - **Edit** opens an agent that asks what to change and rewrites the task.
  - **··· → Meta feedback**: a note about how the Chief works, to the Chief (it keeps lessons in its `CLAUDE.md`) or to
    the chat that builds this setup.
  - **Things**: a task can carry a suggestion for Things 3 (a to-do in a project, a new project in an area, or a project
    link), only for things you really have to do yourself. Tick it to add it when you submit the task, **Edit** it with
    a comment, or **Send now to the Chief**. Leaving it alone is fine.
- **History**: a card per round, with what it checked and small cards for the tasks it created or changed. Rounds
  without changes fold into one line.
- **Rounds**: on its own every hour on workdays, 8 AM to 5 PM, while the agent is idle; **Refresh** runs one any time.

**Set it up**
1. Install the Herdr part: `./sync.sh install` (step 1 copies the mods, including `chief-of-staff` and `focus-inbox`).
   Use the `inbox-threads` or `inbox-projects` layout for the strip. The dashboard's tasks follow Linear's issue view
   (properties column, Activity, one prompt box); its Chat tab renders the Chief's conversation (Claude or Codex),
   with Terminal for the raw TUI.
2. Make the agent's folder from the template, without overwriting one you have:
   ```sh
   mkdir -p ~/chief-of-staff/projects
   cp -n chief-of-staff/CLAUDE.md ~/chief-of-staff/CLAUDE.md
   ```
   Then edit `~/chief-of-staff/CLAUDE.md`: replace the example names (Acme, Sam, Alex) with your own projects and people,
   and keep per-project contacts in `~/chief-of-staff/projects/<project>/people.md`.
3. Give Claude Code the tools the Chief uses. Gmail, Google Calendar and Google Drive come from your Claude connectors
   (claude.ai → Settings → Connectors); check them with `claude mcp list`. For Things 3 (3.26 or later), add Cultured
   Code's own local server; don't use third-party Things servers that write to its database:
   ```sh
   claude mcp add --scope user things -- /Applications/Things3.app/Contents/MacOS/thingscli mcp
   ```
4. Start it: open the dashboard (click the Chief strip) and press **Start agent**. That runs
   `hc run --bg --name chief-of-staff --cwd ~/chief-of-staff claude "…"`; the agent does a first round and writes
   `~/chief-of-staff/state.json`. It shows under Running in the sidebar; **Chat** in the dashboard opens it.
5. Optional: new agents for approved tasks start in `~/<root>/<project>` when such a folder exists. The roots are
   `PROJECT_ROOTS` at the top of `herdr-app/mods/chief-of-staff/main.js`.

After you change the Chief's `CLAUDE.md` or add an MCP server, restart the agent (`hc kill chief-of-staff`, then Start
agent) so it picks them up.

