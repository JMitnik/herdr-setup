// The Project dialog (Ranch): put a chat in a project, or take it out. Opened from the card's right-click menu (focus-menu
// "Project…") as an overlay with props { editProject: <terminal> }. Saving runs `ranch-tasks project <name>|clear` for
// that terminal, which keeps it with the chat's session and mirrors it to the ranch.project label the sidebar groups by.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, props, terminals, shared, closeOverlay } from "herdr";

export function initProject(view, cx) {
  const address = props().editProject;
  const now = String(terminals().find((k) => k.address === address)?.labels?.["ranch.project"] ?? "");
  view.projectAddress = address;
  view.projectNow = now;
  view.projectBusy = false;
  view.projectInput = InputState.new({ placeholder: "e.g. Website relaunch", value: now });
  view.projectInput.on("submit", (_e, cx) => saveProject(view, view.projectInput.value(), cx));
  cx.timer.after(16, () => view.projectInput.focus());
}

// Known projects: the open ones first, then ones seen before (most recent first), at most 8.
function known() {
  const open = (shared("ranch.projects") ?? []).map((p) => p.name);
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem("projects.order") ?? "[]"); } catch {}
  return [...new Set([...open, ...seen.reverse()])].filter(Boolean).slice(0, 8);
}

function saveProject(view, name, cx) {
  if (view.projectBusy) return;
  view.projectBusy = true;
  const value = String(name ?? "").trim();
  cx.spawn(async (cx) => {
    const r = await exec("sh", ["-c", 'T="$1"; B="$HOME/.herdr/ranch/bin/ranch-tasks"; if [ -z "$2" ]; then HC_TERMINAL_ID="$T" exec "$B" project clear; else HC_TERMINAL_ID="$T" exec "$B" project "$2"; fi', "sh", view.projectAddress, value], { timeout: 8000 });
    view.projectBusy = false;
    if (r.code !== 0) {
      notify({ title: "Couldn't save the project", body: (r.stderr || "No Claude session is known for this tab yet.").trim().slice(0, 160), level: "warning" });
      cx.notify();
      return;
    }
    closeOverlay(props().overlay);
  });
}

export function projectView(view, t) {
  const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(primary, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  const picks = known();
  return v_flex().id("project-dialog").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Project"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().line_height("20px").text_color(t.muted).child("One per chat. Open projects show as dots at the bottom of the sidebar; pick one there to see only its chats.")))
    .child(v_flex().px(24).pt(4).pb(picks.length ? 12 : 24)
      .child(Input.new(view.projectInput).h(32).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .when(picks.length > 0, (el) => el.child(h_flex().px(24).pb(24).gap(6).flex_wrap()
      .children(picks.map((name, i) => h_flex().id(`project-pick-${i}`).h(24).px(8).rounded(6).items_center().cursor_pointer().text_size(12.5)
        .border(1).border_color(name === view.projectNow ? t.foreground : t.border).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => saveProject(view, name, cx)).child(name)))))
    .child(h_flex().px(24).py(16).gap(8).items_center().border_t(1).border_color(t.border)
      .when(Boolean(view.projectNow), (el) => el.child(button("project-clear", "No project", false, (_e, cx) => saveProject(view, "", cx))))
      .child(div().flex_1())
      .child(button("project-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
      .child(button("project-save", view.projectBusy ? "Saving…" : "Save", true, (_e, cx) => saveProject(view, view.projectInput.value(), cx))));
}
