// Threads (layout prop `threads`): workers nest under the agent that started them, as a tree under its card.
// A worker is a live agent whose parent (Herdr's `parent`, or the coordinator its herdr.coordinator label names)
// leads, through any shells in between, to another agent. Workers that the inbox would list get no card of their own;
// their lead's card carries them. More than FOLD workers: the tree starts folded.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { focused, panes, run } from "herdr";
import { focusAgent, focusPane } from "./zoom.js";
import { ago } from "./row-model.js";
import { openWorkerPeek, workerLook, chip } from "./worker-peek.js";
import { openRenameWorker } from "./rename-worker.js";

export const FOLD = 4;

const isAgent = (k) => k.status != null || Boolean(k.program?.agent);
const split = (id) => (id?.includes("/") ? [id.split("/")[0], id.split("/").slice(1).join("/")] : ["", id]);
const isCoordinator = (k) => k.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");

// One index per terminals() list: each agent's lead, and each lead's tree of workers.
const cache = new WeakMap();
export function threadIndex(all) {
  let ix = cache.get(all);
  if (ix) return ix;
  const at = new Map(all.map((k) => [k.address, k]));
  const coordinators = new Map();
  for (const k of all) if (isCoordinator(k) && k.labels?.["herdr.tab"]) coordinators.set(`${split(k.address)[0]}/${k.labels["herdr.tab"]}`, k.address);
  const up = (k) => {
    const tab = k.labels?.["herdr.coordinator"];
    if (tab) {
      const c = coordinators.get(`${split(k.address)[0]}/${tab}`);
      if (c && c !== k.address) return c;
    }
    return k.parent ?? null;
  };
  // The nearest agent above, skipping shells.
  const leadOf = (addr) => {
    const seen = new Set([addr]);
    let p = at.get(addr) ? up(at.get(addr)) : null;
    while (p && !seen.has(p)) {
      const pk = at.get(p);
      if (!pk || pk.state !== "live") return null;
      if (isAgent(pk)) return p;
      seen.add(p);
      p = up(pk);
    }
    return null;
  };
  const kids = new Map();
  for (const k of all) {
    if (k.state !== "live" || !isAgent(k)) continue;
    const lead = leadOf(k.address);
    if (!lead) continue;
    if (!kids.has(lead)) kids.set(lead, []);
    kids.get(lead).push(k);
  }
  // Depth first, each with its depth (0: right under the lead).
  const tree = (addr, depth = 0, seen = new Set([addr])) =>
    (kids.get(addr) ?? []).filter((k) => !seen.has(k.address)).flatMap((k) => (seen.add(k.address), [{ k, depth }, ...tree(k.address, depth + 1, seen)]));
  // Whether one of its leads, all the way up, is in `listed`.
  const under = (addr, listed) => {
    const seen = new Set([addr]);
    for (let p = leadOf(addr); p && !seen.has(p); p = leadOf(p)) {
      if (listed.has(p)) return true;
      seen.add(p);
    }
    return false;
  };
  ix = { leadOf, tree, under };
  cache.set(all, ix);
  return ix;
}

// The workers under a lead's card: a header that folds them, then one row per worker with its state.
// `named`: the inbox's row for a worker, when it has one (its title, pane), by address.
export function threadBlock(view, t, lead, rows, named, title, now) {
  const key = `threads.open.${lead.address}`;
  const saved = view.threadOpen?.[lead.address] ?? localStorage.getItem(key);
  const open = saved == null ? rows.length <= FOLD : saved === true || saved === "true";
  const word = (k) => workerLook(k, t).word;
  const asks = rows.filter((r) => word(r.k) === "needs you").length, busy = rows.filter((r) => word(r.k) === "working").length;
  const stuck = rows.filter((r) => word(r.k) === "blocked").length;
  const f = focused();
  const hereAddr = f?.terminal ?? f?.agent ?? null;
  const summary = [busy && `${busy} working`, asks && `${asks} need${asks > 1 ? "" : "s"} you`, stuck && `${stuck} blocked`].filter(Boolean).join(" · ");
  const id = `threads-${lead.address}`;
  const head = h_flex().id(`${id}-head`).h(24).ml(22).mr(4).px(6).gap(6).flex_none().items_center().rounded(5).cursor_pointer()
    .text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover))
    .role("button").accessibility_label(`${open ? "Hide" : "Show"} ${rows.length} workers`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      view.threadOpen = { ...(view.threadOpen ?? {}), [lead.address]: !open };
      localStorage.setItem(key, String(!open));
      cx.notify();
    })
    .child(svg(`mods/focus-inbox/icons/chevron-${open ? "down" : "right"}.svg`).size(10).flex_none().text_color(t.dim))
    .child(div().font_medium().child(`${rows.length} worker${rows.length === 1 ? "" : "s"}`))
    .when(Boolean(summary), (el) => el.child(div().text_color(asks ? t.inputColor ?? t.muted : t.dim).child(summary)));
  const block = v_flex().id(id).flex_none().pb(4).child(head);
  if (!open) return block;
  const list = v_flex().ml(28).mr(4).pl(6).border_l_1().border_color(t.border);
  for (const { k, depth } of rows) {
    const look = workerLook(k, t), w = look.word, row = named.get(k.address), here = hereAddr === k.address;
    const name = k.labels?.["worker.title"] || (row && title(row)) || k.name || row?.title || k.program?.name || "Worker";
    list.child(h_flex().id(`${id}-${k.address}`).h(26).pl(4 + depth * 12).pr(6).gap(7).flex_none().items_center().rounded(5).cursor_pointer()
      .when(here, (el) => el.bg(t.selected)).when(!here, (el) => el.hover((s) => s.bg(t.hover)))
      .role("button").accessibility_label(`Open worker ${name}`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      // Right-click: rename it (a display name; its hc name stays).
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openRenameWorker(k.address); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        // A worker with a pane of its own opens there; a background one (hc run --bg) has none: peek at it over the tab.
        if (row?.mod) focusPane(row.pane);
        else if (panes().some((p) => p.terminal === k.address)) focusAgent(k.address);
        else openWorkerPeek(k.address);
        cx.notify();
      })
      .child(div().size(7).flex_none().rounded_full().bg(look.color))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(w === "idle" ? t.muted : t.foreground).when(here, (el) => el.font_medium()).child(name))
      .when(w === "working" && Boolean(k.status_ms), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(k.status_ms, now))))
      .child(chip(look)));
  }
  return block.child(list);
}
