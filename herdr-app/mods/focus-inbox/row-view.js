import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Popup } from "gpui-base";
import { settings, props, shared, openOverlay } from "herdr";
import { namer } from "./name.js";
import { projectMark } from "./project.js";
import { glow, tip, tipMark, keyOf } from "./tip.js";
import { MOTION } from "./motion.js";
import { detailsLive, detailsFor, detailsLine, detailsCard } from "./details.js";
import { programIcon } from "./program.js";
import { statusMark } from "./status-mark.js";
import { alpha } from "./color.js";
import { sessionInfo, projectTone } from "./presentation.js";
import { projectStyle } from "./project-style.js";
import { stop, within } from "./focus.js";
import { snoozeButton } from "./snooze.js";
import { SLIM } from "./list-view.js";
import { ago } from "./row-model.js";
import { openMenu } from "./menu.js";
import { button, radiusOf } from "./button.js";
import { worktreeLabel } from "./worktree.js";
import { ranchChips } from "./ranch-info.js";
import { KEY } from "./store.js";

// The settle key: the layout's tab bar holds it; a standalone Inbox, its own command.
const settleKey = () => keyOf("t3-tabs.settle") ? "t3-tabs.settle" : "focus-inbox.settle";

// Time left on a snooze, rounded up as T3's: 10m, 3h, 2d.
function left(ms, now) {
  const m = Math.max(1, Math.ceil((ms - now) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.ceil(m / 60)}h` : `${Math.ceil(m / 1440)}d`;
}

export function inboxRowView(view, t, model, actions, drag) {
  const { now, ps, sp, facts, ranch, state, viewing, running, woke, busy, pins, since, wake, hidden, napUntil, settledAt } = model;
  const { settle, unsettle, away, pick, unpinRow, save } = actions;
  const { dragging, plan, verb, badge, swept, row, open, sweepFrom, justDropped } = drag;
  const zoom = Number(settings()?.zoom) || 1;
  const title = namer();
  const compact = view.compact;
  const icon = (name, size, color) => svg("mods/focus-inbox/icons/" + name + ".svg").size(size).flex_none().text_color(color);
  // Project and tag edits stay local to the row. Full tags are always available from the badge.
  const editable = (el, a, ghost, kind, label) => {
    if (ghost || a.mod) return el;
    const field = kind === "project" ? "editProject" : "editTags";
    return el.id(kind + "-" + a.address).role("button").accessibility_label(label).cursor_pointer()
      .hover(h => h.text_color(t.accent))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e,cx) => {
        cx.stop_propagation();
        if (!justDropped()) openOverlay({ mod:"focus-inbox", kind:"dialog", frame:"none", width:384, props:{ [field]:a.address } });
      });
  };
  const meta = (a, info, ghost) => {
    const { project, tags, space } = info;
    const limit = !tags.length || compact ? 0 : (view.width || 390) < 280 ? 1 : 2;
    const more = tags.length - limit;
    const projectEl = h_flex().min_w(0).items_center().gap(5).flex_shrink(1)
      .child((() => {
        const st = projectStyle(project, t), tone = st?.color ?? (project ? projectTone(project) : t.muted);
        return st?.icon ? svg(st.icon).size(14).flex_none().text_color(tone) : icon(project ? "layers" : "folder", 14, tone);
      })())
      .child(div().min_w(0).truncate().child(project || space));
    const line = h_flex().min_w(0).items_center().gap(7).text_size(12).text_color(t.muted)
      .child(editable(projectEl, a, ghost, "project", project ? "Edit project " + project : "Set project"));
    if (!tags.length) return line;
    if (!compact) line.child(div().flex_none().size(3).rounded(2).bg(t.dim));
    const tagEl = h_flex().gap(5).items_center().min_w(0).flex_shrink(compact ? 0 : 1);
    if (limit) tagEl.child(div().min_w(0).truncate().child(tags.slice(0,limit).map(x => "#" + x).join("  ")));
    if (more) tagEl.child(h_flex().items_center().gap(4).px(5).h(19).flex_none().rounded(5).bg(alpha(t.muted,"14"))
      .when(compact, el => el.child(icon("tag",12,t.muted)))
      .child((compact ? "" : "+") + String(more)));
    line.child(editable(tagEl, a, ghost, "tags", "Edit tags " + tags.join(", ")));
    return line;
  };
  const checkouts = view.worktrees.frame();
  const hover = (a) => (on, cx) => {
    if (on) { view.hovered = a.address; detailsFor(view, a.address, cx); }
    else if (view.hovered === a.address) { view.hovered = null; detailsFor(view, null, cx); }
    cx.notify();
  };
  // A button's icon and text brighten together: a hover style reaches the text but not the svg, so it's state.
  const lit = (id, color) => (view.hot === id ? t.foreground : color);
  // A space's mark, as t3-spaces draws it.
  const avatar = (id, name, size) => projectMark("mods/focus-inbox", sp.find((s) => s.id === id) ?? { name: name ?? "" }, size, t, ps);
  // A control's label in a row belongs to the same group as the row's card, so it too opens at once.
  const delay = detailsLive(view) ? 0 : 150;
  const pin = (a, ghost) => {
    if (ghost) return h_flex().size(16).flex_none().items_center().justify_center()
      .child(svg("mods/focus-inbox/icons/pin.svg").size(12).text_color(t.dim));
    const id = `unpin-${a.address}`, label = "Unpin agent", hot = view.hot === id || within(view, [id]);
    const el = button(t, id, { size: "tiny", surface: "row", label, hot,
      icon: hot ? "mods/focus-inbox/icons/pin-off.svg" : "mods/focus-inbox/icons/pin.svg" })
      .on_hover(glow(view, id)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (justDropped()) return;
        view.hot = null;
        away(a, cx);
        unpinRow(a.address, cx);
        cx.notify();
      });
    return tip(view, t, id, label, stop(view, t, id, el, radiusOf("tiny")), { delay });
  };
  // A right-click: the agent's menu, as an Agents row's and the tab bar title's; a page's card (Review) is its pane's. The
  // layout names the menu (props.menu); the Inbox on its own has none.
  const menuMod = props()?.menu;
  const context = (a) => (el) => el.on_mouse_down("right", (_e, cx) => {
    detailsFor(view, null, cx);
    openMenu(view, a.mod ? "pane" : "agent", a.mod ? { pane: a.pane } : { address: a.address }, cx, menuMod);
  });
  const gitMark = () => svg("mods/focus-inbox/icons/git-branch.svg").size(12).flex_none().text_color(t.muted);
  // A row's details, as T3's thread card: on the row's right from its top. A 1px anchor just outside its top right corner, as
  // a Popup hangs from its trigger's bottom left; clamped at the window's bottom the card slides up and still clears the row.
  // A control lit in the row speaks for itself instead, as T3's group lets one tooltip up at a time: the card fades, up clear until the pointer goes.
  // The whole corner holds it, so the gap between two controls doesn't flash it.
  const details = (a) => {
    const { machine, branch, hasError } = facts(a), pic = programIcon(a.program, 12, t.muted);
    const up = view.details === a.address || view.detailsOut === a.address;
    return Popup.new(`details-${a.address}`, div()).absolute().top(-1).right(-1).size(1)
      .when(up && !view.napMenu && !dragging && !view.sweep?.moved, (pop) => pop.content(detailsCard(view, t, a.address, title(a), [
        a.space_name && detailsLine(t, avatar(a.space, a.space_name, 12), a.space_name),
        machine && detailsLine(t, svg("mods/focus-inbox/icons/server.svg").size(12).flex_none().text_color(t.muted), machine),
        branch && detailsLine(t, gitMark(), branch),
        pic && detailsLine(t, div().flex_none().child(pic), a.program.name),
        hasError && h_flex().gap(8).items_center().text_color(t.ansi1).child(statusMark(t, "error")).child("Error occurred"),
      ], { hide: Boolean(view.hot) || view.detailsHold === a.address }).ml(4)));
  };
  const worktreeMark = (a, root, branch, ghost) => {
    const icon = svg("mods/focus-inbox/icons/folder-git-2.svg").size(14).flex_none().text_color(t.muted);
    if (ghost) return icon;
    const label = worktreeLabel(root, branch);
    return tipMark(view, t, `worktree-${a.address}`, label, div().role("image").accessibility_label(label).child(icon), { delay });
  };

  // Holding cmd for a moment (the panel-toggle mod sets it) shows the number cmd+N jumps to: the card's place in this list.
  const holdOrder = shared("cmd-hold") ? (shared(KEY.inboxRows)?.order ?? []) : null;
  const numberChip = (a) => {
    const n = holdOrder ? holdOrder.indexOf(a.address) : -1;
    if (n < 0 || n > 8) return null;
    const on = Boolean(shared("cmd-hold-on"));
    return div().flex_none().relative().top(on ? 0 : 3).h(18).min_w(18).px(5).rounded(5).flex().items_center().justify_center()
      .bg(t.selected).border_1().border_color(t.border).shadow_sm().text_color(t.foreground)
      .text_size(11).font_medium().opacity(on ? 1 : 0)
      .transition("opacity", { duration: 160, easing: "ease-out" }).transition("top", { duration: 160, easing: "ease-out" })
      .child(String(n + 1));
  };

  // `ghost`: the copy that follows the pointer, drawn without handlers or ids the list already uses.
  const card = (a, ghost) => {
    const st = state(a), on = viewing(a);
    const fact = facts(a), { machine, branch, attention, failed } = fact;
    const linked = checkouts.get(fact, !ghost);
    const chips = ghost || !ranch ? null : ranchChips(t, ranch.infoFor(machine, fact.cwd, branch, a.tab));
    const pic = programIcon(a.program, 14, t.muted);
    // Snooze is offered for anything not needing the person, working too, as T3's. A failed turn counts as needing them
    // here, and a mod pane has no terminal to hold the label.
    const canNap = !ghost && !a.mod && st !== "blocked", menu = canNap && view.napMenu === a.address;
    // The pointer or keys going into its menu leave the card, but it stays as it was: the menu hangs from the clock, and
    // Settle going would pull the clock, and the menu with it, out from under the pointer.
    const over = !dragging && !view.sweep?.moved && (menu || view.hovered === a.address || within(view, [`card-${a.address}`, `unpin-${a.address}`, `settle-${a.address}`, `snooze-${a.address}`, `save-${a.address}`, `woke-${a.address}`]));
    const marks = machine || pic ? h_flex().gap(4).flex_none().items_center()
      .when(Boolean(machine), (el) => el.child(div().when(!ghost, (m) => m.id(`machine-${a.address}`).accessibility_label(`On ${machine}`))
        .flex_none().child(svg("mods/focus-inbox/icons/server.svg").size(14).text_color(t.dim))))
      .when(Boolean(pic), (el) => el.child(div().flex_none().child(pic))) : null;
    // Hovered, the corner offers Settle, but only for what's finished: a working or stuck tree stays in sight.
    const offer = over && !busy(a);
    const id = `settle-${a.address}`;
    const napOffer = canNap && over;
    // It wakes where it was, so this carries the weight, as T3's; a click dismisses it, and it stays on hover.
    const wokeMark = woke(a) && tip(view, t, `woke-${a.address}`, "Dismiss Woke notification", stop(view, t, `woke-${a.address}`, h_flex().id(`woke-${a.address}`).h(20).gap(4).flex_none().items_center().font_medium().text_color("#da4d61")
      .hover((s) => s.underline()).on_hover(glow(view, `woke-${a.address}`)).role("button").accessibility_label("Dismiss Woke notification")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        view.hot = null; // It goes, before the pointer can report leaving it.
        wake(a, cx);
        cx.notify();
      })
      .child(svg("mods/focus-inbox/icons/alarm-clock.svg").size(16).flex_none().text_color("#da4d61")).child("Woke"), 4), { delay });
    const acting = offer || napOffer, quiet = acting && (menu || !woke(a));
    const status = wokeMark || div().flex_none().text_color(t.muted).child(since(a) > 0 ? ago(since(a), now) : "");
    // T3's align="end" with its flip: right edges together if the menu fits to the clock's left, else from the clock's left edge and out over the sidebar's. Popover only clamps, so the flip is here; no press (the keyboard), the flip.
    const clock = canNap && snoozeButton(view, t, a, { now, offer: napOffer, delay }, pick);
    // Save (Ranch): a Claude chat goes to the Saved shelf, its tab closed, to reopen later.
    const saveId = `save-${a.address}`;
    const saveBtn = canNap && a.app === "claude-code" && tip(view, t, saveId, "Save chat and close", h_flex().id(saveId).h(20).px(6).flex_none().items_center().justify_center().rounded(6)
      .opacity(napOffer ? 1 : 0).transition("opacity", MOTION).on_hover(glow(view, saveId))
      .role("button").accessibility_label("Save chat")
      .when(napOffer, (el) => el.on_click((_e, cx) => { cx.stop_propagation(); save(a, fact.cwd, cx); cx.notify(); }))
      .child(svg("mods/focus-inbox/icons/bookmark.svg").size(12).flex_none().text_color(view.hot === saveId ? t.foreground : t.muted)), { delay });
    const corner = ghost ? (verb ? badge(verb) : div())
      : swept(a) ? badge("settle")
      // As T3's corner: hovered, the controls take the slot and the state fades out from under them, but for Woke.
      : h_flex().id(`corner-${a.address}`).text_size(11).text_color(t.muted).relative().h(20).min_w(32).gap(4).flex_none().items_center().justify_end()
        .when(acting, (el) => el.on_hover((on, cx) => { view.detailsHold = on ? a.address : null; cx.notify(); }))
        .child(div().flex_none().when(quiet, (el) => el.absolute().top(0).right(0)).opacity(quiet ? 0 : 1).transition("opacity", MOTION).child(status))
        .child(h_flex().id(`controls-${a.address}`).h(20).flex_none().items_center().when(!acting, (el) => el.absolute().top(0).right(0))
        .when(Boolean(saveBtn), (el) => el.child(saveBtn))
        .when(Boolean(clock), (el) => el.child(clock))
        .child(div().when(!offer, (el) => el.absolute().top(0).right(0)).child(tip(view, t, id, a.mod ? "Settle and close" : "Settle agent", h_flex().id(id).h(20).px(6).mr(-4).gap(4).flex_none().items_center().rounded(6)
        .text_size(12).text_color(lit(id, t.muted)).opacity(offer ? 1 : 0).transition("opacity", MOTION)
        // Faded out it's no button: a click there is the card's. As T3's row controls, hover only lights it: no ground.
        .when(offer, (el) => el.on_hover(glow(view, id)).role("button").accessibility_label(a.mod ? "Settle and close" : "Settle").when(!a.mod, (b) => b.on_mouse_down("left", sweepFrom("settle", a))).on_click((_e, cx) => {
          cx.stop_propagation();
          if (justDropped()) return;
          // A click is no sweep. Its release stops here, so the sidebar's mouse-up won't end the one the press began.
          view.sweep = null;
          settle([a], cx);
          cx.notify();
        }))
        .child(svg("mods/focus-inbox/icons/check.svg").size(14).flex_none().text_color(lit(id, t.muted)))
        .child("Settle")
        .when(offer, (el) => stop(view, t, id, el, 6)), { action: on ? settleKey() : undefined, delay }))));
    const info = sessionInfo(model.term.get(a.address)?.labels ?? {}, st, attention, failed, a.space_name);
    const tone = t[info.tone] || t.muted;
    const size = compact ? 16 : 19;
    const logo = a.app === "claude-code" ? icon("spark",size,"#dc754d") : a.app === "codex" ? icon("terminal",size,"#5079e5")
      : programIcon(a.program,size,t.foreground) || avatar(a.space,a.space_name,size);
    const heading = h_flex().h(22).items_center().gap(compact ? 7 : 9)
      .child(div().w(compact ? 18 : 20).flex_none().child(compact ? icon(info.icon,17,tone) : logo))
      .child(div().min_w(0).truncate().text_size(compact ? 13 : 14).font_family("Helvetica Neue").font_weight(600)
        .text_color(on ? t.accent : t.foreground).child(title(a)))
      .when(compact, el => el.child(div().flex_none().child(logo)))
      .child(div().flex_1().min_w(0))
      .when(pins.includes(a.address),el => el.child(pin(a,ghost)))
      .when(!ghost && Boolean(shared("cmd-hold-on") && numberChip(a)),el => el.child(numberChip(a)))
      .child(corner);
    const statusLine = div().min_w(0).truncate().text_size(compact ? 12 : 13)
      .font_family("Helvetica Neue").font_weight(500).text_color(tone).child(info.text);
    const base = v_flex().id((ghost ? "ghost-" : "") + "card-" + a.address).px(compact ? 9 : 11).py(compact ? 8 : 10).flex_none().rounded(10);
    return (ghost ? base : row(base, a, details).role("button").accessibility_label([title(a), info.text, info.project || info.space, ...info.tags].join(", ")).on_hover(hover(a)).when(Boolean(menuMod), context(a))
      .on_click(open(a)).on_size_change((size) => { view.cardH = size.height / zoom; }))
      .when(on, (el) => el.bg(t.selected))
      .when(!on && !ghost && !dragging && !view.sweep?.moved, (el) => el.when(menu, (m) => m.bg(t.hover)).hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
      .child(heading)
      .when(compact, el => el.child(h_flex().ml(25).mt(3).h(20).items_center().min_w(0).gap(8)
        .child(statusLine).child(meta(a, info, ghost))))
      .when(!compact, el => el
        .child(h_flex().ml(29).mt(3).h(19).items_center().child(statusLine))
        .child(meta(a, info, ghost).ml(29).mt(4).h(19)))
      .when(!compact && Boolean(branch), (el) => el.child(h_flex().ml(29).h(16).mt(2).gap(6).items_center().text_size(12).text_color(t.dim)
        .when(Boolean(linked), (m) => m.child(worktreeMark(a, linked, branch, ghost)))
        // T3's MiddleTruncate: a branch's start and end tell it apart.
        .child(div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis_middle().child(branch))
        .when(Boolean(chips), (m) => m.child(chips))
        .when(Boolean(marks), (m) => m.child(marks))))
      .when(!ghost, (el) => stop(view, t, `card-${a.address}`, el));
  };

  // A settled or snoozed row: one dim line; viewing it leaves it so. Hovered it brightens and its time becomes a
  // bare undo arrow, or for a snoozed one, which shows when it comes back, Wake's crossed-out alarm clock, as in T3.
  const slim = (a, ghost) => {
    const on = viewing(a), over = !dragging && !view.sweep?.moved && (view.hovered === a.address || within(view, [`slim-${a.address}`, `wake-${a.address}`, `unsettle-${a.address}`])), bright = on || over || ghost || swept(a);
    const napping = hidden(a), undoId = `${napping ? "wake" : "unsettle"}-${a.address}`, undoLabel = napping ? "Wake agent" : "Un-settle";
    // As T3's settled rows: its project's mark, not its program's.
    const mark = avatar(a.space, a.space_name, 16);
    const undo = h_flex().id(undoId).h(24).px(6).flex_none().items_center().justify_center().rounded(6)
      .opacity(over ? 1 : 0).transition("opacity", MOTION)
      // Faded out it's no button: a click there is the row's.
      .when(over, (el) => el.on_hover(glow(view, undoId)).role("button").accessibility_label(undoLabel)
        .on_mouse_down("left", sweepFrom(napping ? "unsnooze" : "unsettle", a)).on_click((_e, cx) => {
        cx.stop_propagation();
        if (justDropped()) return;
        view.sweep = null;
        away(a, cx);
        if (napping) wake(a, cx); else unsettle(a, cx);
        cx.notify();
      }))
      .child(svg(`mods/focus-inbox/icons/${napping ? "alarm-clock-off" : "undo"}.svg`).size(napping ? 12 : 14).mb(1).flex_none().text_color(lit(undoId, t.muted)))
      .when(over, (el) => stop(view, t, undoId, el, 6));
    const time = napping
      ? h_flex().gap(4).items_center().text_color(t.accent).child(svg("mods/focus-inbox/icons/alarm-clock.svg").size(12).flex_none().text_color(t.accent)).child(left(napUntil(a), now))
      : !ghost && ago(settledAt(a)[0], now);
    const base = h_flex().id(`${ghost ? "ghost-" : ""}slim-${a.address}`).h(SLIM).px(8).gap(10).flex_none().items_center().rounded(6);
    return (ghost ? base : row(base, a, details).role("button").accessibility_label(title(a)).on_hover(hover(a)).when(Boolean(menuMod), context(a)).on_click(open(a)))
      .when(on, (el) => el.bg(t.selected))
      .when(!on && !ghost && !dragging && !view.sweep?.moved, (el) => el.hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
      .child(h_flex().id(`slim-mark-${a.address}`).size(16).flex_none().items_center().justify_center().opacity(bright ? 1 : 0.4).transition("opacity", MOTION).child(ghost ? mark : tipMark(view, t, `slim-space-${a.address}`, a.space_name, mark, { delay })))
      .child(div().flex_1().min_w(0).truncate().when(on, (el) => el.font_medium()).text_color(bright ? t.foreground : t.muted).child(title(a)))
      .child(ghost ? (verb ? badge(verb) : div()) : swept(a) ? badge(view.sweep.action === "unsnooze" ? "wake" : "unsettle")
        // T3's corner: the time fades out on hover as the undo arrow fades in over it.
        : h_flex().id(`slim-corner-${a.address}`).relative().h(24).min_w(32).flex_none().items_center().justify_end()
          .child(div().flex_none().text_size(12).text_color(t.dim).opacity(over ? 0 : 1).transition("opacity", MOTION).child(time))
          .child(div().absolute().top(0).right(-4).child(tip(view, t, undoId, undoLabel, undo, { action: on && !napping ? settleKey() : undefined, delay }))))
      .when(!ghost, (el) => stop(view, t, `slim-${a.address}`, el));
  };


  return { card, slim, flushCheckouts: checkouts.flush };
}
