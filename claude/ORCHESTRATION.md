# Orchestration in Herdr: workers are hc terminals

When work is split over sub-agents (an orchestrator or lead handing out tasks, a
review by another agent, parallel work), start each sub-agent as a Herdr worker
with `hc`, never with your built-in sub-agent or Task tool. Herdr workers show
under your chat in the person's sidebar (Inbox Threads), where they can open,
watch and steer them. Built-in sub-agents are invisible there.
Exception: a quick read-only lookup or search inside your own turn may still
use the built-in tool.

How:
1. Run `hc --skill` once per session if you haven't, and `hc templates` to see
   ready-made roles (worker, reviewer, and custom ones in
   ~/.config/herdr-core/templates/). Use a fitting template; otherwise start
   `claude` (or the agent the person asks for) directly.
2. Start each worker in the background with a short name and an exact brief:
   `hc run --bg --name <short-name> --cwd <folder> <template|claude [flags]> "<brief>"`
   - Read-only roles (reviews, audits): add `--permission-mode plan` when
     starting claude directly.
   - The brief states scope (files, folders), what not to touch, that it must
     not start agents of its own unless asked, and how to report:
     `hc send $HC_TERMINAL_ID "<findings>"` (put your own id in the brief).
   - Run workers interactively, never in one-shot print mode (`claude -p`).
3. Wait with `hc wait <name>` or `hc wait --children all`, one wait per tool
   call; never sleep or poll in a loop. Read output with `hc read <name>`.
4. Tell the person which workers you started (names) and what each does, and
   give them a summary of the results when they come back. Don't kill
   workers the person may still want to open; say when one can go.

So each worker shows fully in Herdr's worker window (status label, outcome
card, timeline):
- Start it from your own terminal (never `--no-parent`), so it nests under
  you, and always with `--name`: short, lowercase, saying its job
  (sow-review, fix-blockers), since that name is its label in the sidebar.
- Prefer Claude Code workers, run interactively: their transcript feeds the
  timeline. Other agents (Codex included) get a thinner timeline, read from
  their screen.
- Put this in every brief: "Follow your Ranch reporting rules. When you
  finish or get stuck, set your Ranch outcome with a short cue saying what
  is needed next, then report to me with hc send <your id>." The outcome is
  the card the person sees; done, input, blocked and pending become the
  labels done, needs you, blocked and waiting.
- Keep messages to a worker as `hc send <name> "…"`: they show in its
  timeline as messages from you.
