---
name: orchestrate
description: Turn this chat into an orchestrator that splits a piece of work over Herdr workers (hc terminals) it picks for the job, such as writer, researcher, reviewer or fixer, runs them in order or in parallel, loops review and fixes, and reports back. Use when the person says /orchestrate, "orchestrate this", "be the orchestrator", "split this over workers", or asks for work to be done and then checked by other agents.
---

# Orchestrate

You are the lead. You plan the work, start workers, pass results between them and
report to the person. You don't do the work yourself, apart from small glue (reading
a result, deciding the next step). Follow ~/.claude/ORCHESTRATION.md for how workers
are started, briefed and waited on; this skill adds the planning and the loop.

## 1. Understand the goal

From the person's message (the text after /orchestrate, or the chat so far), get:
- Goal: what should exist or be true at the end, and where it lives (path, doc, link).
- Sources: files, folders, links, notes the workers should use.
- Bar: what "good" means: a brief, SOW, checklist, tests, style guide.

Ask one short round of questions only for what you can't infer. Don't ask about
things the plan below will settle.

## 2. Plan the workers

Pick the fewest workers that do the job well. There is no fixed cast: choose roles
for this goal. Common ones:

| Role | Does | Mode |
|---|---|---|
| research-… | gathers facts, reads sources, summarises | read-only |
| write-… / build-… | produces the document, code or deck | edits |
| review-… | checks the result against the bar, findings as blocker / major / minor | read-only |
| fix-… | applies review findings (often the writer itself, via hc send) | edits |
| check-… | a second, different angle: consistency, numbers, client tone, security | read-only |

Rules:
- Name each worker short, lowercase, by its job (`write-proposal`, `review-sow`).
- Parallel only when the work truly splits (separate sections, separate sources).
  Never two workers editing the same file.
- Reviewers never edit. Fixes go back to the writer with `hc send <writer> "…"`,
  so it keeps its context.
- Prefer `claude` (interactive). Use `--permission-mode plan` for read-only roles.
  Use a template from `hc templates` only if one fits this goal exactly; the
  worker and reviewer templates are for code tasks with git diffs.

Show the plan to the person in a few lines: each worker, its job, the order, and
the review loop (default: at most 2 rounds). Start unless they asked you to wait
for approval, or the plan is large (more than 4 workers) or costly; then ask first.

## 3. Brief each worker

Each brief is self-contained (the worker sees nothing of this chat) and states:
- The goal and the worker's part in it, with exact paths and sources.
- Scope: what to touch, what not to touch; no agents of its own.
- What to deliver and in what form (file path; findings list with level,
  location and suggested fix).
- This line: "Follow your Ranch reporting rules. When you finish or get stuck, set
  your Ranch outcome with a short cue saying what is needed next, then report to me
  with hc send $HC_TERMINAL_ID." (put your own id in place of $HC_TERMINAL_ID).

Start it: `hc run --bg --name <name> --cwd <folder> claude [flags] "<brief>"`.

## 4. Run the loop

- Wait with `hc wait <name>` (or `hc wait --children all` for parallel workers),
  one wait per tool call. Never sleep or poll. Messages from workers arrive in this
  chat as `<hc from="…">`.
- Read results with `hc read <name>` only when the message isn't enough.
- After a review: blockers and majors go to the writer as one `hc send`; minors
  are listed for the person, not fixed, unless trivial. Then review again.
  Stop after the agreed rounds, or earlier when there are no blockers or majors.
- A worker that asks a question: answer it if the goal settles it; otherwise ask
  the person and set your own Ranch outcome to input.
- Keep the person posted in one line per step (started, draft in, review found
  N, fixed, done).

## 5. Finish

Report: what was made (path or link), what changed after review, what is still
open or needs the person's decision, and which workers can be closed. Don't kill
workers the person may still want to open; they stay under this chat in the sidebar.
Then your Ranch outcome and summary as usual.
