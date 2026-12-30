// Panel toggle: a small button that shows or hides the right-hand session panel.
// It also watches the Cmd key: held 0.5s, it sets shared "cmd-hold" so the Inbox cards show the number cmd+N jumps to.
import { View, div, svg } from "gpui-kit";
import { theme, run, exec, setShared, shared, window, appHome, nextCommand, layout } from "herdr";

// Layout `node`'s descendant (or itself) with `id`, else null.
const nodeOf = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, c) => hit ?? nodeOf(c, id), null);

export default class PanelToggle extends View {
  init(_p, cx) {
    this.bin = `${appHome()}/mods/panel-toggle/bin/cmdwatch`;
    this.alive = true;
    if (shared("pane-left") == null) setShared("pane-left", false);
    if (shared("pane-right") === undefined || shared("pane-right") === null) setShared("pane-right", false);
    setShared("cmd-hold", false);
    setShared("cmd-hold-on", false);
    this.watch(cx);
    // The spawned task's own cx: init's cx is gone once init returns, and slide() needs a live one for its timers.
    cx.spawn(async (cx) => {
      while (this.alive) {
        const command = await nextCommand();
        if (command === "focus") this.focus();
        else if (command === "left") this.slide(cx, "sidebar", 366, "pane-left");
        else if (command === "right") this.slide(cx, "session-panel", 340, "pane-right");
      }
    });
  }

  // Slides a pane open or shut by stepping its width (ease-out, ~220 ms), then hides or shows it for real.
  async slide(cx, id, full, key) {
    if (this.busy?.[id]) return;
    (this.busy ||= {})[id] = true;
    // What shows, read from the layout: cmd+shift+d (layout.toggle) and a layout switch change it without this flag.
    const node = nodeOf(layout(), id), open = node ? !node.hidden && (node.size?.px ?? full) > 1 : shared(key) !== false;
    const ms = 220, step = 16;
    const wait = (n) => new Promise((res) => cx.timer.after(n, () => res(undefined)));
    const ease = (x) => 1 - Math.pow(1 - x, 3);
    if (!open) { run("layout.resize", { id, px: 1 }); run("layout.show", { id }); }
    for (let t = step; t < ms; t += step) {
      const k = ease(t / ms);
      run("layout.resize", { id, px: Math.max(1, Math.round(full * (open ? 1 - k : k))) });
      await wait(step);
    }
    if (open) { run("layout.hide", { id }); run("layout.resize", { id, px: full }); }
    else run("layout.resize", { id, px: full });
    setShared(key, !open);
    this.busy[id] = false;
  }

  // Focus mode: switch to the focus layout (one flat surface, terminal centred); the same world shows in both. Leaving switches back.
  focus() {
    const back = shared("focus-mode");
    if (back) { setShared("focus-mode", null); run("layout.switch", { name: back }); return; }
    setShared("focus-mode", "herdr-t3-ranch");
    run("layout.switch", { name: "herdr-t3-ranch-focus" });
  }

  // Alternates two waits: for Cmd to be held 0.5s ("down"), then for it to be let go ("up"). Each ends on its own at 20s ("idle").
  async watch(cx) {
    let held = false;
    while (this.alive) {
      try {
        const r = await exec(this.bin, [held ? "up" : "down"], { timeout: 25000 });
        const out = String(r?.stdout ?? "").trim();
        if (out === "down" && window()?.active !== false) { held = true; this.show(cx, true); }
        else if (out === "up") { held = false; this.show(cx, false); }
        else if (!r || (out !== "idle" && out !== "down" && out !== "up")) await new Promise((res) => cx.timer.after(2000, () => res(undefined)));
      } catch (_e) {
        await new Promise((res) => cx.timer.after(2000, () => res(undefined)));
      }
      if (held && shared("cmd-hold") && window()?.active === false) { held = false; this.show(cx, false); }
    }
  }

  // Two steps so the badges can animate: "cmd-hold" mounts them faded out, a moment later "cmd-hold-on" fades them in; on release the reverse.
  show(cx, on) {
    if (on) {
      setShared("cmd-hold", true);
      cx.timer.after(30, () => setShared("cmd-hold-on", true));
    } else {
      setShared("cmd-hold-on", false);
      cx.timer.after(200, () => { if (!shared("cmd-hold-on")) setShared("cmd-hold", false); });
    }
  }

  render(cx) {
    const t = theme();
    // The bar folds at Home and while the Chief of Staff shows (t3-tabs' fitRow): too low to draw in.
    if (nodeOf(layout(), "tabs-row")?.size?.px < 28) return div();
    return div().id("panel-toggle").size_full().flex().items_center().justify_center().child(
      div().id("panel-toggle-btn").size(24).rounded(6).flex().items_center().justify_center().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.slide(cx, "session-panel", 340, "pane-right"))
        .child(svg("mods/panel-toggle/info.svg").size(15).text_color(t.muted)));
  }
}
