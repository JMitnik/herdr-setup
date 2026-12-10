// Handoff: end the agent in a terminal and start a new Claude in that same terminal, with an optional starting prompt
// as its first message. Opened from the command palette (t3r-inbox.handoff) as a dialog with props { handoff: <terminal> }.
// The new chat takes over the old one's project and tags (RANCH_FORK_OF, as a fork does), not its conversation.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { exec, notify, props, closeOverlay, openOverlay, focused, terminals } from "herdr";

// Herdr runs a tab's program under a login shell that stays when it exits, so after /exit the terminal is a shell
// again. Claude is ended with ctrl+c (a pasted /exit would arrive as a message); the script waits for it to go,
// then types the new command (HC_TERMINAL_ID unset, so hc doesn't wrap it as a message from another terminal).
const SCRIPT = [
  "T=\"$1\"; SID=\"$2\"; P=\"$3\"; unset HC_TERMINAL_ID",
  "PID=$(hc get \"$T\" 2>/dev/null | sed -n 's/.*\"pid\":\\([0-9]*\\).*/\\1/p')",
  "running() { [ -n \"$PID\" ] || return 1; for c in $(pgrep -P \"$PID\" 2>/dev/null); do ps -o command= -p \"$c\" | grep -q claude && return 0; done; return 1; }",
  "if running; then",
  "  hc keys \"$T\" esc >/dev/null 2>&1; sleep 0.3",
  "  n=0; while running && [ $n -lt 3 ]; do hc keys \"$T\" ctrl+c >/dev/null 2>&1; sleep 0.3; hc keys \"$T\" ctrl+c >/dev/null 2>&1; i=0; while running && [ $i -lt 8 ]; do sleep 0.25; i=$((i+1)); done; n=$((n+1)); done",
  "  i=0; while running && [ $i -lt 40 ]; do sleep 0.25; i=$((i+1)); done",
  "  if running; then echo \"The agent in $T did not exit.\" >&2; exit 1; fi",
  "  sleep 0.6",
  "fi",
  "ENVP=\"\"; case \"$SID\" in ????????*) ENVP=\"RANCH_FORK_OF=$SID \" ;; esac",
  "if [ -n \"$P\" ]; then",
  "  F=$(mktemp \"${TMPDIR:-/tmp}/handoff.XXXXXX\") || exit 1",
  "  printf '%s' \"$P\" > \"$F\"",
  "  hc send \"$T\" \"${ENVP}claude \\\"\\$(cat '$F'; rm -f '$F')\\\"\" >/dev/null",
  "else",
  "  hc send \"$T\" \"${ENVP}claude\" >/dev/null",
  "fi",
].join("\n");

/** Palette: opens the dialog for the focused terminal. */
export function openHandoff() {
  const t = focused()?.terminal;
  if (!t) { notify({ title: "Handoff", body: "Focus a terminal first.", level: "warning" }); return; }
  openOverlay({ mod: "t3r-inbox", kind: "dialog", frame: "none", width: 520, props: { handoff: t } });
}

export function initHandoff(view, cx) {
  view.handoffAddress = props().handoff;
  view.handoffBusy = false;
  view.handoffInput = TextareaState.new({ placeholder: "Starting prompt (optional): what the new agent should pick up", rows: 7 });
  view.handoffInput.on("submit", (_e, cx) => runHandoff(view, cx));
  cx.timer.after(16, () => view.handoffInput.focus());
}

function runHandoff(view, cx) {
  if (view.handoffBusy) return;
  view.handoffBusy = true;
  cx.notify();
  const t = view.handoffAddress;
  const prompt = String(view.handoffInput.value() ?? "").trim();
  cx.spawn(async (cx) => {
    let sid = "";
    try {
      const r = await exec("sh", ["-c", 'exec "$HOME/.herdr/ranch/bin/ranch-tasks" session-of "$1"', "sh", t], { timeout: 5000 });
      if (r.code === 0) sid = JSON.parse(r.stdout)?.session ?? "";
    } catch {}
    closeOverlay(props().overlay);
    const r = await exec("sh", ["-c", SCRIPT, "sh", t, sid, prompt], { timeout: 30000 });
    if (r.code !== 0) notify({ title: "Handoff didn't run", body: (r.stderr || "The terminal didn't take the new agent.").trim().slice(0, 160), level: "warning" });
  });
}

export function handoffView(view, t) {
  const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(primary, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  const k = terminals().find((x) => x.address === view.handoffAddress);
  const where = k?.title ? `${k.title} (${view.handoffAddress})` : view.handoffAddress;
  return v_flex().id("handoff-dialog").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Handoff"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().line_height("20px").text_color(t.muted).child(`Ends the agent in ${where} and starts a new Claude in the same terminal. The prompt goes in as its first message; project and tags carry over.`)))
    .child(v_flex().px(24).pt(4).pb(20)
      .child(Textarea.new(view.handoffInput).w_full().rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .child(h_flex().px(24).py(16).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1())
      .child(button("handoff-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
      .child(button("handoff-go", view.handoffBusy ? "Handing off…" : "Hand off", true, (_e, cx) => runHandoff(view, cx))));
}
