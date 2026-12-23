import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings, layout } from "herdr";
import { glow, tip } from "./tip.js";
import { MOTION, planMotion, flying } from "./motion.js";
import { focusStop, onStop, stop } from "./focus.js";
import { inboxTop } from "./filter.js";
import { MORE, ago } from "./row-model.js";
import { canClearSettled, requestClear } from "./clear-settled.js";
import { snoozeButton } from "./snooze.js";
import { alpha } from "./color.js";
import { reopenChat, removeSaved } from "./saved.js";
import { presets } from "./snooze-presets.js";
import { projectMark } from "./project.js";

// T3's slim rows and Show more (h-9) and its shelves' headers (h-8), logical px.
export const SLIM = 36, SHELF = 32;
// T3's list: 1px between its items (gap-px), a card's item adding 2 above and below (py-0.5); 8 in, and a card's 2 more at the top.
export const STACK = 1, CARD_GAP = 5, LIST_TOP = 8;

export function searchList(view, t, model, results) {
  const { sp, ps, inView, since, now } = model;
  const spaces = new Map(sp.map((s) => [s.id, s])), indices = new Map();
  const list = v_flex().id("inbox-search-results").role("list_box").accessibility_label("Inbox search results")
    .flex_1().min_h(0).px(8).pt(LIST_TOP).pb(8).gap(STACK).overflow_y_scroll()
    .when(Boolean(view.searchScroll), (el) => el.track_scroll(view.searchScroll))
    .on_scroll_wheel(() => view.cancelReveal());
  for (const [i, { a, title }] of results.entries()) {
    indices.set(a.address, i);
    const active = a.address === view.inline.at, current = a.address === inView;
    const space = spaces.get(a.space) ?? { name: a.space_name ?? "" }, time = a.saved ? a.saved.at : since(a);
    list.child(h_flex().id(`search-result-${a.address}`).h(SLIM).px(8).gap(10).flex_none().items_center().rounded(6)
      .role("list_box_option").accessibility_label(title).aria_selected(active).cursor_pointer()
      .when(active || current, (el) => el.bg(t.selected)).text_color(t.foreground)
      .on_mouse_move((_e, cx) => view.highlightInline(a.address, cx))
      .on_click((_e, cx) => view.submitInline(cx, a.address))
      .child(projectMark("mods/focus-inbox", space, 16, t, ps))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(title))
      .when(Boolean(a.saved), (el) => el.child(h_flex().flex_none().gap(4).items_center().text_size(11).text_color(t.dim)
        .child(svg("mods/focus-inbox/icons/bookmark.svg").size(11).flex_none()).child("Saved")))
      .when(time > 0, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(ago(time, now)))));
  }
  if (!results.length) list.child(div().px(8).py(24).text_center().text_size(12).text_color(t.dim).child("No matching cards."));
  view.ticking = false;
  view.revealDrawn(inView, indices, view.inline.query);
  return { top: inboxTop(view, t, model), list };
}

export function inboxList(view, t, model, drag, draw, cx) {
  const { list, every, sp, scope, kids, working, pinned, out, work, stuck = [], nap, put, busyRows, stuckRows = [], napRows, busy } = model;
  const { d, dragging, lifted, plan, cardH, rows, hot, aim, gap, others, placeholder, boundary, pinTo } = drag;
  const { card, slim } = draw;
  const canClear = canClearSettled(view, model);
  const showMore = view.open && put.length > view.limit;
  const zoom = Number(settings()?.zoom) || 1;
  const lit = (id, color) => view.hot === id ? t.foreground : color;
  const scoped = sp.filter((s) => scope.includes(s.id));
  const lane = (section, xs, draw, spacing) => drag.lane(section, xs, draw, spacing, fly);
  // A shelf's header, folding it: label, then count and chevron at the far edge; the chevron is an indicator, lit with its row.
  // As T3's: 2px in from the rows' edges, the count in normal weight.
  const shelf = (id, label, count, open, toggle, extra) => {
    const [icon,color] = ({"working-header":["running",t.working],"blocked-header":["pause",t.blocked],"settled-header":["circle-check",t.done]})[id] || ["alarm-clock",t.muted];
    const header = h_flex().id(id).h(SHELF).px(10).gap(7).flex_none().items_center()
      .text_size(13).font_family("Helvetica Neue").font_weight(600).text_color(t.foreground)
      .child(svg("mods/focus-inbox/icons/"+icon+".svg").size(16).text_color(color))
      .child(div().child(label)).child(div().font_normal().text_color(t.muted).child(String(count)))
      .child(div().flex_1()).when(Boolean(extra),el=>el.child(extra));
    return stop(view, t, id, header.role("button").accessibility_label(`${open ? "Hide" : "Show"} ${label.toLowerCase()} agents`)
      .on_hover((on, cx) => {
        if (on) view.overShelf = id;
        else if (view.overShelf === id) view.overShelf = null;
        cx.notify();
      })
      .on_click((_e, cx) => { toggle(); cx.notify(); })
      // 12px, as T3's section chevron; -2: its middle under the top row's last button, 22px from the sidebar's edge.
      .child(svg(`mods/focus-inbox/icons/chevron-${open ? "down" : "right"}.svg`).size(12).mr(-2).flex_none().text_color(view.overShelf === id ? t.foreground : t.dim)));
  };

  // The list's motion, as T3's (Sidebar.motion.ts): when the rows' order or sections change, a row that moved slides from
  // where it was, one that's new fades in from 40px above, one that left fades out where it was; 150ms ease-out. Not
  // while dragging (the lanes' gaps move then), and a change of more than 40 rows just shows. Herdr eases only later
  // changes to an element: a row that moves gets a new id, first drawn where it was, then let go to its place.
  const heightOf = (kind, key) => view.rowH[`${kind}:${key}`] ?? (kind === "slim" ? SLIM + STACK : kind === "marker" ? SHELF + STACK : (view.cardH ?? 78) + CARD_GAP);
  // Where each row sits in the list (logical px from its top, padding included): Pinned and Active from the top, the
  // shelves from the bottom once there's room, below the rest when there isn't. While dragging, with the labels,
  // the gap and the lifted row as the lanes draw them, so a drop goes on from there. The shelves' headers, Show more
  // and Active's empty line move with them (`m:` keys), as T3's list markers do, so nothing slides over them.
  const compact = view.compact;
  // Settled has a fixed header and its own scroll area, except in its dedicated rail view.
  const docked = view.lens !== 4 && (put.length > 0 || (dragging && !busy(lifted)));
  const input = a => model.term.get(a.address)?.labels?.["ranch.outcome"]==="input" || model.state(a)==="blocked";
  const place = () => {
    const at = new Map(), gapH = plan?.section === "settled" ? SLIM + STACK : cardH + CARD_GAP;
    const put1 = (a, kind, y) => { const h = dragging && plan && a.address === d.from ? 0 : heightOf(kind, a.address); at.set(a.address, { y, h, kind, a }); return h; };
    const mark = (key, y, h = heightOf("marker", key)) => { at.set(key, { y, h, kind: "marker" }); return h; };
    let y = LIST_TOP + (dragging ? 24 : 0);
    for (const a of pinned) { if (dragging && plan?.gap === a.address) y += gapH; y += put1(a, "card", y); }
    if (dragging) y += (plan?.gap === "end-pinned" || plan?.gap === "head-pinned" ? gapH : 0) + 24;
    if(!dragging && !compact)y+=43*new Set(out.map(input)).size;
    for (const a of out) { if (dragging && plan?.gap === a.address) y += gapH; y += put1(a, "card", y); }
    if (!out.length && dragging) y += 36 + CARD_GAP;
    if (!list.length) y += mark("m:empty", y);
    const shelf = [];
    let b = 0;
    if (stuck.length && !compact) { shelf.push(["m:blocked", "marker", b]); b += SHELF + STACK; }
    for (const a of stuckRows) { shelf.push([a, "work", b]); b += heightOf("work", a.address); }
    // Running sits outside the scrolling list (bottom of the sidebar), so it has no place here.
    const savedN = model.saved?.length ?? 0;
    if (savedN) { shelf.push(["m:saved", "marker", b]); b += SHELF + STACK; if (view.savedOpen) for (const x of model.saved) { shelf.push([`m:saved-${x.sid}`, "marker", b]); b += SLIM + STACK; } }
    if (nap.length && !docked) { shelf.push(["m:snoozed", "marker", b]); b += SHELF + STACK; for (const a of napRows) { shelf.push([a, "slim", b]); b += a.address === d?.from && dragging && plan ? 0 : SLIM + STACK; } }
    if (!docked && (put.length || dragging)) {
      shelf.push(["m:settled", "marker", b]); b += SHELF + STACK;
      for (const a of rows) { if (dragging && plan?.gap === a.address) b += gapH; shelf.push([a, "slim", b]); b += a.address === d?.from && dragging && plan ? 0 : SLIM + STACK; }
      if (showMore) { shelf.push(["m:more", "marker", b]); b += SLIM; }
    }
    const base = y + (compact ? CARD_GAP : 10);
    for (const [a, kind, off] of shelf) kind === "marker" ? mark(a, base + off) : put1(a, kind, base + off);
    return at;
  };
  {
    planMotion(view, [...place()].map(([key, v]) => ({ key, ...v })), cx, { freeze: view.densityChanged || dragging || view.sweep?.moved, from: view.landed });
    view.densityChanged = false;
    view.landed = null;
  }
  // A row in its wrapper, which flies: drawn first where it was (or 40px up and clear, coming in), then let go.
  const fly = (key, kind, child) => {
    return flying(view, key, child).on_size_change((size) => { view.rowH[`${kind}:${key}`] = size.height / zoom + (kind === "card" || kind === "work" ? CARD_GAP : STACK); });
  };
  // A row that left, drawn inert where it was and fading out, riding as T3's clones do.
  const leaving = (x) => {
    if (x.kind === "marker") return null;
    let drawn;
    if (!kids.has(x.key)) kids.set(x.key, []); // Gone: drawn as it was, with no sub-agents.
    try { drawn = x.kind === "slim" ? slim(x.a, true) : card(x.a, true); } catch { return null; } // Gone with too much of its state.
    const away = view.motion.leaving;
    return div().id(`leaving-${x.key}-${view.motion.step}`).absolute().left(8).right(8).top(x.y + (away ? x.travel ?? 0 : 0))
      .opacity(away ? 0 : 1).transition("top", MOTION).transition("opacity", MOTION).child(drawn);
  };
  view.ticking = busyRows.length > 0 || pinned.some(working);
  // T3 shows the undo notice in the sidebar footer's row, so it covers nothing: the layout's footer (t3-chrome) draws it
  // from shared(KEY.notice). Docked alone, with no footer, it goes over the first shelf's header.
  const n = view.notice;
  const footer = (x) => !x?.hidden && ((x?.content?.mod === "t3-chrome" && Boolean(x.content.props?.footer)) || (x?.children ?? []).some(footer));
  const notice = n && !footer(layout()) && h_flex().id(`undo-notice-${n.gen}`).absolute().left(0).right(0).top(-24).h(24).px(10).gap(4).items_center()
    .bg(t.chrome).text_size(11).text_color(t.dim).opacity(n.shown ? 1 : 0).transition("opacity", { duration: 200, easing: "ease-out" })
    .child(div().min_w(0).truncate().child(`${n.action} ${n.count} agent${n.count === 1 ? "" : "s"},`))
    // As T3's InlineButton: medium, foreground, underlined on hover.
    .when(n.live, (el) => el.child(div().id("undo-notice-undo").flex_none().font_medium().text_color(t.foreground).hover((s) => s.underline())
      .role("button").accessibility_label("Undo")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        view.undo(cx);
      })
      .child("Undo")));
  // With nothing to clear the button goes, and a gone element hears no pointer-leave: drop its hover.
  if (!canClear && view.hot === "settled-clear") view.hot = null;
  const clearButton = canClear && tip(view, t, "settled-clear", "Clear settled agents", stop(view, t, "settled-clear", h_flex().id("settled-clear").h(20).px(6).flex_none().items_center().rounded(4).text_size(11)
    .text_color(lit("settled-clear", t.dim)).on_hover(glow(view, "settled-clear"))
    .role("button").accessibility_label("Clear settled agents")
    .on_click((_e, cx) => {
      cx.stop_propagation();
      requestClear(view, cx);
      cx.notify();
    })
    .child("Clear"), 4));
  const top = inboxTop(view, t, model);
  const body = v_flex().id("inbox-list").relative().flex_1().min_h(0).px(8).pt(LIST_TOP).pb(8).overflow_y_scroll()
    .when(Boolean(view.listScroll), (el) => el.track_scroll(view.listScroll))
    .on_scroll_wheel(() => view.cancelReveal())
    .on_size_change((size) => { view.listH = size.height / zoom; });
  // Count actual direct layout children, not just agent rows. Keep the exit layer one child even as ghosts change.
  const indices = new Map();
  let index = 0;
  const add = (el, address = null) => {
    if (address !== null) indices.set(address, index);
    body.child(el);
    index++;
  };
  const addLane = (section, agents, drawRow, gap, append) =>
    lane(section, agents, drawRow, gap).forEach((el, i) => append(el, agents[i].address));
  add(div().absolute().left(0).right(0).top(0).children(view.motion.exits.map(leaving).filter(Boolean)));
  add(boundary("pinned", "Pinned", "pinned", pinTo(others(pinned)[0]?.address)));
  add(gap("head-pinned"));
  addLane("pinned", pinned, card, CARD_GAP, add);
  add(boundary("active", "Active", "active", { section: "active" }));
  if (dragging && others(out).length === 0 && !(out.length > 0 && !plan)) {
    add(plan?.gap === "head-active" ? gap("head-active") : placeholder("active", "Active"));
  }
  lane("active",out,card,CARD_GAP).forEach((el,i)=>{
    const a=out[i], needs=input(a);
    if(!compact && !dragging && (!i || needs!==input(out[i-1]))) {
      add(h_flex().h(36).mt(7).px(10).gap(7).flex_none().items_center()
        .child(svg("mods/focus-inbox/icons/"+(needs?"hand":"inbox")+".svg").size(16).text_color(needs?t.inputColor:t.accent))
        .child(div().text_size(13).font_family("Helvetica Neue").font_weight(600).text_color(t.foreground).child(needs?"Needs you":"Recent"))
        .child(div().text_size(12).text_color(t.muted).child(String(out.filter(x=>input(x)===needs).length))));
    }
    add(el,a.address);
  });
  // Only a list with nothing in it says so; Active alone being empty stays blank.
  if (list.length === 0) {
    const filtered = scoped.length > 0 && every.length > 0;
    const all = "show-all-spaces";
    add(fly("m:empty", "marker", v_flex().px(8).py(24).gap(4).items_center().text_center().text_size(12).line_height("16px").text_color(t.dim)
      .child(div().child(!every.length ? "Nothing here yet. Agents and panes that report a status show up here."
        : !filtered ? "No matching cards." : scoped.length > 1 ? "Nothing in these spaces yet" : `Nothing in ${scoped[0].name} yet`))
      .when(filtered, (el) => el.child(stop(view, t, all, div().id(all).px(4).rounded(4).font_medium().text_color(t.foreground)
        .hover((s) => s.underline()).role("button").accessibility_label("Show all spaces")
        .on_click((_e, cx) => {
          const keyboard = onStop(view) === all;
          view.pick({ id: null }, false, cx);
          if (keyboard) focusStop(view, "inbox-scope");
        }).child("Show all spaces"), 4)))));
  }
  // One native viewport: free space pushes the shelves down, but each shelf row is a direct scroll target.
  add(div().id("active-rest").h(compact ? CARD_GAP : 10).flex_none().on_mouse_move((_e, cx) => aim({ section: "active" }, cx)));
  add(div().id("inbox-shelf-start").relative().flex_none().h(0).when(Boolean(notice), (el) => el.child(notice)));
  let firstShelf = true;
  const addShelf = (el, address = null, before = STACK, after = 0) => {
    add(v_flex().flex_none().mt(firstShelf ? 0 : before).mb(after).child(el), address);
    firstShelf = false;
  };
  // Compact keeps the original lane order and addresses, without category headings.
  if (compact) {
    for (const a of stuckRows)
      addShelf(fly(a.address, "work", card(a)), a.address, CARD_GAP);
  }
  if (!compact && stuck.length) {
    // Snooze the whole shelf: "Tomorrow" at once, the clock for the other times (the cards' own menu).
    const acts = model.blockedActions;
    const tomorrow = presets(Date.now()).find((p) => p.label === "Tomorrow");
    const napAll = acts && h_flex().id("blocked-snooze").gap(2).flex_none().items_center()
      .on_click((_e, cx) => cx.stop_propagation())
      .when(Boolean(tomorrow), (el) => el.child(tip(view, t, "blocked-tomorrow", `Snooze all blocked until tomorrow ${tomorrow.when}`,
        h_flex().id("blocked-tomorrow").h(20).px(6).flex_none().items_center().rounded(4).text_size(11).font_normal()
          .text_color(lit("blocked-tomorrow", t.dim)).on_hover(glow(view, "blocked-tomorrow"))
          .role("button").accessibility_label("Snooze all blocked until tomorrow")
          .on_click((_e, cx) => { cx.stop_propagation(); acts.snoozeBlocked(tomorrow.at, cx); cx.notify(); })
          .child("Tomorrow"))))
      .child(snoozeButton(view, t, { address: "blocked-shelf" }, { now: Date.now(), offer: true, delay: 150 }, (_a, p, cx) => acts.pickBlocked(p, cx)));
    // The whole Blocked section reads as parked: one box, a subtle gray border and a slightly grayer fill.
    const section = v_flex().id("blocked-section").flex_none().pb(2)
      .child(fly("m:blocked", "marker", shelf("blocked-header", "Blocked", stuck.length, view.stuckOpen, () => {
        view.stuckOpen = !view.stuckOpen;
        localStorage.setItem("blocked.open", String(view.stuckOpen));
      }, napAll || undefined).on_mouse_move((_e, cx) => aim(null, cx))));
    stuckRows.forEach((a, i) => section.child(div().flex_none().mt(i === 0 ? STACK : CARD_GAP).mx(2).child(fly(a.address, "work", card(a)))));
    addShelf(section);
    // Its cards share the box's place in the list, for scrolling one into view.
    for (const a of stuckRows) indices.set(a.address, index - 1);
  }
  // Running: fixed at the bottom of the sidebar, under the scrolling list and above Snoozed/Settled's border.
  const runBox = work.length || busyRows.length ? v_flex().id("inbox-running").flex_none().min_w(0).px(8).pt(6).pb(6) : null;
  if (runBox && work.length) {
    runBox.child(shelf("working-header", "Running", work.length, view.workOpen, () => {
      view.workOpen = !view.workOpen;
      localStorage.setItem("working.open", String(view.workOpen));
    }).on_mouse_move((_e, cx) => aim(null, cx)));
  }
  if (runBox && busyRows.length) {
    runBox.child(v_flex().id("inbox-running-list").min_h(0).max_h(Math.max(cardH, Math.floor((view.height ?? 640) * 0.35))).overflow_y_scroll()
      .children(busyRows.map((a, i) => div().flex_none().px(2).mt(i === 0 ? STACK + 2 : CARD_GAP).child(card(a)))));
  }
  // Saved (Ranch): chats put away with their tab closed; a click reopens one in a new tab, x forgets it.
  const saved = model.saved ?? [];
  if (saved.length) {
    addShelf(fly("m:saved", "marker", shelf("saved-header", "Saved", saved.length, view.savedOpen, () => {
      view.savedOpen = !view.savedOpen;
      localStorage.setItem("saved.open", String(view.savedOpen));
    }).on_mouse_move((_e, cx) => aim(null, cx))));
    if (view.savedOpen) for (const x of saved) {
      const rid = `saved-${x.sid}`, xid = `saved-x-${x.sid}`;
      const dot = { done: t.done, pending: t.working, blocked: t.blocked }[x.outcome] ?? null;
      addShelf(fly(`m:${rid}`, "marker", h_flex().id(rid).h(SLIM).px(8).gap(8).flex_none().items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)).on_hover(glow(view, rid))
        .role("button").accessibility_label(`Reopen ${x.name}`)
        .on_click((_e, cx) => { reopenChat(x, sp, cx); cx.notify(); })
        .child(svg("mods/focus-inbox/icons/bookmark.svg").size(12).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(view.hot === rid ? t.foreground : t.muted).child(x.name))
        .when(Boolean(dot), (el) => el.child(div().flex_none().size(6).rounded(3).bg(dot)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(x.at, Date.now())))
        .child(tip(view, t, xid, "Forget saved chat", h_flex().id(xid).h(18).w(18).flex_none().items_center().justify_center().rounded(4)
          .on_hover(glow(view, xid)).role("button").accessibility_label("Forget saved chat")
          .on_click((_e, cx) => { cx.stop_propagation(); removeSaved(x.sid); cx.notify(); })
          .child(svg("mods/focus-inbox/icons/x.svg").size(12).flex_none().text_color(view.hot === xid ? t.foreground : t.dim))))), null, STACK);
    }
  }
  const settledIndices = new Map();
  const dock = v_flex().flex_none().min_w(0).px(8).pt(6).pb(7)
    .child(div().h(1).mx(10).mb(6).bg(t.border).flex_none());
  // Snoozed sits right above Settled.
  if (nap.length) {
    // Docked: Snoozed joins the bottom dock, right above Settled.
    const napAdd = docked ? (el) => dock.child(v_flex().flex_none().mb(STACK).child(el)) : addShelf;
    napAdd(fly("m:snoozed", "marker", shelf("snoozed-header", "Snoozed", nap.length, view.napOpen, () => {
      view.napOpen = !view.napOpen;
      localStorage.setItem("snoozed.open", String(view.napOpen));
    }).on_mouse_move((_e, cx) => aim(null, cx))));
    addLane("snoozed", napRows, slim, 0, napAdd);
  }
  const settledList = v_flex().id("inbox-settled-list").min_h(0)
    .max_h(Math.max(SLIM, Math.floor((view.height ?? 640) * 0.4) - SHELF))
    .overflow_y_scroll().track_scroll(view.settledScroll).on_scroll_wheel(() => view.cancelReveal());
  let settledIndex = 0;
  const addSettled = (el, address = null) => {
    if (!docked) return addShelf(el,address);
    if (address !== null) settledIndices.set(address,settledIndex);
    settledList.child(el);
    settledIndex++;
  };
  // Keep the drop target available even with no settled sessions.

  if (put.length > 0 || (dragging && !busy(lifted))) {
    const header = shelf("settled-header","Settled",put.length,view.open,() => view.toggleSettled(),clearButton)
      .on_mouse_move((_e,cx) => aim({ section:"settled" },cx))
      .when(dragging, el => el.text_color(hot("settled") ? t.accent : t.foreground));
    if (docked) dock.child(header);
    else addShelf(fly("m:settled","marker",header));
    if (dragging && others(rows).length === 0 && !(rows.length > 0 && !plan)) {
      addSettled(plan?.gap === "head-settled" ? gap("head-settled") : placeholder("settled", "Settled"));
    }
    addLane("settled", rows, slim, 0, addSettled);
    if (showMore) addSettled(fly("m:more", "marker", stop(view, t, "settled-more", h_flex().id("settled-more").h(SLIM).px(8).gap(10).flex_none().items_center().rounded(6)
      .text_color(lit("settled-more", t.dim)).hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)).on_hover(glow(view, "settled-more"))
      .role("button").accessibility_label("Show more settled agents")
      .on_click((_e, cx) => {
        view.hot = null; // It may go, before the pointer can report leaving it.
        view.limit += MORE;
        cx.notify();
      })
      .child(svg("mods/focus-inbox/icons/chevron-down.svg").size(16).flex_none())
      .child(`Show ${Math.min(MORE, put.length - view.limit)} more`))));
  }
  if (docked && settledIndices.has(model.inView))
    view.revealDrawn(model.inView,settledIndices,"",view.settledScroll);
  else view.revealDrawn(model.inView,indices);
  if (!docked && !runBox) return { top, list: body };
  const column = v_flex().flex_1().min_h(0).child(body);
  if (runBox) column.child(runBox);
  if (!docked) return { top, list: column };
  if (settledIndex) dock.child(settledList);
  return { top, list:column.child(dock) };
}
