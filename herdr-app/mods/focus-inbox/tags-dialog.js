// The Tags dialog (Ranch): edit a chat's tags, comma-separated. Opened from the card's right-click menu (focus-menu
// "Tags…") as an overlay with props { editTags: <terminal> }. Saving runs `ranch-tasks tags set` for that terminal,
// which keeps them with the chat's session and mirrors them to its ranch.tags label for the sidebar.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, props, terminals, closeOverlay } from "herdr";

export function initTags(view, cx) {
  const address = props().editTags;
  const now = String(terminals().find((k) => k.address === address)?.labels?.["ranch.tags"] ?? "");
  view.tagAddress = address;
  view.tagBusy = false;
  view.tagInput = InputState.new({ placeholder: "e.g. client, waiting, urgent", value: now.split(",").filter(Boolean).join(", ") });
  view.tagInput.on("submit", (_e, cx) => saveTags(view, cx));
  cx.timer.after(16, () => view.tagInput.focus());
}

function saveTags(view, cx) {
  if (view.tagBusy) return;
  view.tagBusy = true;
  const tags = view.tagInput.value().split(",").map((x) => x.trim()).filter(Boolean);
  cx.spawn(async (cx) => {
    const r = await exec("sh", ["-c", 'T="$1"; shift; B="$HOME/.herdr/ranch/bin/ranch-tasks"; if [ "$#" -eq 0 ]; then HC_TERMINAL_ID="$T" exec "$B" tags clear; else HC_TERMINAL_ID="$T" exec "$B" tags set "$@"; fi', "sh", view.tagAddress, ...tags], { timeout: 8000 });
    view.tagBusy = false;
    if (r.code !== 0) {
      notify({ title: "Couldn't save the tags", body: (r.stderr || "No Claude session is known for this tab yet.").trim().slice(0, 160), level: "warning" });
      cx.notify();
      return;
    }
    closeOverlay(props().overlay);
  });
}

export function tagsView(view, t) {
  const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(primary, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  return v_flex().id("tags-dialog").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Tags"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().line_height("20px").text_color(t.muted).child("Comma-separated, up to 6. They show under the chat's title and stay with it when you reopen it.")))
    .child(v_flex().px(24).pt(4).pb(24)
      .child(Input.new(view.tagInput).h(32).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .child(h_flex().px(24).py(16).gap(8).items_center().justify_end().border_t(1).border_color(t.border)
      .child(button("tags-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
      .child(button("tags-save", view.tagBusy ? "Saving…" : "Save", true, (_e, cx) => saveTags(view, cx))));
}
