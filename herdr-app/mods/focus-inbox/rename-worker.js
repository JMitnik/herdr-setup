// Rename a worker (right-click on its row in the Threads tree). Herdr can't rename a terminal, and its hc name stays
// what the lead gave it (hc send and hc wait use it), so this keeps a display name in the worker.title label, which
// the tree and the worker window show instead. An empty name goes back to the hc name.
// Opened as an overlay with props { renameWorker: <terminal> }.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, props, terminals, closeOverlay, openOverlay } from "herdr";

export const workerTitle = (k) => k?.labels?.["worker.title"] || k?.name || null;

export function openRenameWorker(address) {
  openOverlay({ mod: "focus-inbox", kind: "dialog", frame: "none", width: 384, props: { renameWorker: address } });
}

export function initRenameWorker(view, cx) {
  const k = terminals().find((x) => x.address === props().renameWorker);
  view.renameBusy = false;
  view.renameInput = InputState.new({ placeholder: k?.name || "Worker name", value: workerTitle(k) ?? "" });
  view.renameInput.on("submit", (_e, cx) => saveName(view, cx));
  cx.timer.after(16, () => view.renameInput.focus());
}

function saveName(view, cx) {
  if (view.renameBusy) return;
  view.renameBusy = true;
  const address = props().renameWorker, k = terminals().find((x) => x.address === address);
  const name = view.renameInput.value().trim();
  // The hc name itself, or nothing: drop the label.
  const label = !name || name === k?.name ? "worker.title=" : `worker.title=${name}`;
  cx.spawn(async (cx) => {
    const r = await exec("hc", ["label", address, label]);
    view.renameBusy = false;
    if (r.code !== 0) {
      notify({ title: "Couldn't rename the worker", body: (r.stderr || "hc label failed").trim().slice(0, 160), level: "warning" });
      cx.notify();
      return;
    }
    closeOverlay(props().overlay);
  });
}

export function renameWorkerView(view, t) {
  const k = terminals().find((x) => x.address === props()?.renameWorker);
  const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(12).rounded(8).items_center().cursor_pointer().text_size(14).font_medium()
    .when(primary, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_click(onClick).child(label);
  return v_flex().id("rename-worker").w_full().rounded(16).border(1).border_color(t.border).bg(t.popover).shadow_xl().text_size(14)
    .child(v_flex().p(24).pb(12).gap(8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().text_color(t.foreground).child("Rename worker"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(div().line_height("20px").text_color(t.muted)
        .child(`Shown in the sidebar and the worker window. Its hc name stays ${k?.name || k?.address || ""}, so the lead can still reach it.`)))
    .child(v_flex().px(24).pt(4).pb(24)
      .child(Input.new(view.renameInput).h(32).rounded(8).border(1).border_color(t.border).bg(t.input).text_size(14).text_color(t.foreground)))
    .child(h_flex().px(24).py(16).gap(8).items_center().justify_end().border_t(1).border_color(t.border)
      .child(button("rename-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
      .child(button("rename-save", view.renameBusy ? "Saving…" : "Save", true, (_e, cx) => saveName(view, cx))));
}
