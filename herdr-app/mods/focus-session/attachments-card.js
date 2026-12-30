// The Session panel's Attachments card: links to files and pages (a SOW, a Google Doc) that go into the chat's message
// box with a click, not sent, so you add your question. Storage and paste rules: lib/attachments.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { exec, home, readTextFile, writeTextFile, pickFiles, notify, run } from "herdr";
import { STORE, IMAGE, parseStore, visibleItems, makeFile, makeLink, linkName, looksLikeUrl, addItems, removeItem, toggleSaved, pasteText } from "./lib/attachments.js";

const icon = (name, size, color) => svg(`mods/focus-session/att-${name}.svg`).size(size).flex_none().text_color(color);
const READ_EVERY = 5000;

/** Per view state: the file's last text (writeTextFile checks it), the parsed store, when it was read. */
export function attachState() { return { text: null, store: parseStore(null), at: 0, busy: false, pasting: false, form: null }; }

const storePath = () => home() + STORE;

/** Rereads the store every few seconds while the panel shows, so a folder's items added in another chat appear. */
export function attachEnsure(view, cx) {
  const a = view.att;
  if (a.busy || Date.now() - a.at < READ_EVERY) return;
  a.busy = true;
  cx.spawn(async (cx) => {
    try {
      const text = await readTextFile(storePath());
      if (text !== a.text) { a.text = text; a.store = parseStore(text); cx.notify(); }
    } catch {} finally { a.at = Date.now(); a.busy = false; }
  });
}

/** Reads, changes and writes the store; retried once when another chat wrote in between. Runs in its own task, so the
 *  click's context (gone by the time the file is written) is never used after a wait. */
function change(view, mutate, cx) {
  const a = view.att;
  cx.spawn(async (cx) => {
    for (let i = 0; i < 3; i++) {
      const text = await readTextFile(storePath());
      const store = mutate(parseStore(text));
      const next = JSON.stringify(store, null, 2) + "\n";
      let written = false;
      try { await writeTextFile(storePath(), next, text); written = true; } catch { /* stale: read again */ }
      if (written) {
        a.text = next; a.store = store; a.at = Date.now();
        cx.notify();
        return;
      }
    }
    notify({ title: "Couldn't save the attachment", body: "Another window changed the list at the same moment. Try again.", level: "warning" });
  });
}

/** Puts each item into the chat's message box, one paste each (an image path must be a paste of its own), not sent. */
function paste(view, s, items, opts, cx) {
  const a = view.att, target = s.chosen?.address;
  if (!target || a.pasting) return;
  a.pasting = true;
  cx.spawn(async (cx) => {
    const wait = (ms) => new Promise((r) => cx.timer.after(ms, () => r()));
    const before = cx.read_from_clipboard();
    const notes = [];
    try {
      for (const item of items) {
        const { text, note } = await pasteText(item, exec, opts);
        if (note) notes.push(note);
        if (!text) continue;
        cx.write_to_clipboard(text);
        run("pane.focus", { terminal: target });
        run("terminal.paste");
        await wait(250);
      }
    } finally {
      // Your clipboard as it was, once the last paste has landed.
      await wait(300);
      if (before !== undefined) cx.write_to_clipboard(before);
      a.pasting = false;
      cx.notify();
    }
    if (notes.length) notify({ title: "Attachments", body: notes.join(" "), level: "info" });
  });
}

// A click copies: a link's URL, a file's path. A toast says so.
function copy(it, cx) {
  const text = it.kind === "link" ? it.url : it.path;
  cx.write_to_clipboard(text);
  notify({ title: it.kind === "link" ? "Link copied" : "Path copied", body: it.name, level: "info" });
}

// How many attachments this chat shows (its own and its folder's pinned ones): the panel only offers the tab when there are any.
export function attachCount(view, s, cx) {
  attachEnsure(view, cx);
  return visibleItems(view.att.store, s.cwd, view.mainTasks(s)?.parsed?.store?.session?.id ?? null).length;
}

export function attachmentsCard(view, t, s, cx) {
  attachEnsure(view, cx);
  const a = view.att;
  const chat = view.mainTasks(s)?.parsed?.store?.session?.id ?? null;
  const cwd = s.cwd;
  const items = visibleItems(a.store, cwd, chat);
  const key = "att-" + (s.chosen?.address ?? "");
  const open = view.foldState.get(key) ?? true;
  const local = s.machine == null;

  const button = (id, label, glyph, act, hint) => h_flex().id(id).h(24).px(7).gap(5).flex_none().items_center().rounded(6).cursor_pointer()
    .text_size(12).text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground))
    .role("button").accessibility_label(hint ?? label)
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); cx.notify(); })
    .when(Boolean(glyph), (el) => el.child(icon(glyph, 13, t.muted))).when(Boolean(label), (el) => el.child(label));
  const tiny = (id, glyph, label, act, on = false) => h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
    .hover((h) => h.bg(t.hover)).role("button").accessibility_label(label)
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); cx.notify(); })
    .child(icon(glyph, 13, on ? t.foreground : t.dim));

  // New items are this chat's; the pin saves one for the folder. Without a session id yet, they go to the folder.
  const addTo = (list, cx) => change(view, (st) => chat ? addItems(st, "chat", chat, list) : addItems(st, "folder", cwd, list), cx);
  const addFiles = (cx) => cx.spawn(async (cx) => {
    let paths = null;
    try { paths = await pickFiles({ prompt: "Attach", multiple: true }); } catch {}
    if (paths?.length) addTo(paths.map(makeFile), cx);
  });
  // Link: a small inline form, Title and URL, the URL taken from the clipboard when it holds one. Enter saves, Esc closes.
  const closeForm = (cx) => { a.form = null; cx.notify(); };
  const saveLink = (cx) => {
    const f = a.form;
    if (!f) return;
    const url = String(f.url.value() ?? "").trim();
    if (!looksLikeUrl(url)) { f.error = "Enter a link that starts with https://"; cx.notify(); return; }
    addTo([makeLink(url, f.title.value())], cx);
    closeForm(cx);
  };
  const addLink = (cx) => {
    if (a.form) { closeForm(cx); return; }
    const clip = String(cx.read_from_clipboard() ?? "").trim();
    const url = looksLikeUrl(clip) ? clip : "";
    const title = InputState.new({ placeholder: url ? linkName(url) : "Title, e.g. Acme SOW", value: "" });
    const link = InputState.new({ placeholder: "https://docs.google.com/…", value: url });
    for (const input of [title, link]) {
      input.on("submit", (_e, cx) => saveLink(cx));
      input.on("change", (_e, cx) => { if (a.form) a.form.error = null; cx.notify(); });
    }
    a.form = { title, url: link, error: null };
    cx.timer.after(16, () => (url ? title : link).focus());
  };

  const head = h_flex().min_w(0).items_center().gap(4)
    .child(h_flex().id(key).flex_1().min_w(0).items_center().gap(8).rounded(5).py(2).cursor_pointer().hover((h) => h.bg(t.hover))
      .role("button").accessibility_label((open ? "Collapse" : "Expand") + " Attachments")
      .on_click((_e, cx) => { view.foldState.set(key, !open); cx.notify(); })
      .child(icon("paperclip", 16, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_family("Helvetica Neue").font_weight(600).child("Attachments"))
      .when(items.length > 0, (el) => el.child(div().flex_none().text_size(12).text_color(t.muted).child(String(items.length))))
      .child(svg(`mods/focus-session/chevron-${open ? "down" : "right"}.svg`).size(14).flex_none().text_color(t.muted)));
  const card = view.cardShell(t).id("attachments-card")
    .on_drop((e, cx) => { if (e.paths?.length) addTo(e.paths.map(makeFile), cx); })
    .child(head);
  if (!open) return card;
  if (!local) return card.child(div().text_size(12).text_color(t.dim).child("Attachments work for chats on this computer."));

  const row = (it) => {
    const glyph = it.kind === "link" ? (/(docs|drive)\.google\.com/.test(it.url) ? "google-drive-logo" : "link") : IMAGE.test(it.path) ? "image" : "file-text";
    const where = it.kind === "link" ? (it.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)) : it.path.replace(home(), "~");
    const saved = it.scope === "folder";
    const from = it.inherited ? ` · from ${it.folder.split("/").pop()}` : "";
    const id = `att-${it.id}`;
    return h_flex().id(id).min_w(0).gap(8).items_center().px(6).py(5).rounded(6).cursor_pointer().hover((h) => h.bg(t.hover))
      .role("button").accessibility_label(`Copy ${it.kind === "link" ? "the link" : "the path"} of ${it.name}`)
      .on_click((_e, cx) => { copy(it, cx); })
      .child(icon(glyph, 16, saved ? t.foreground : t.muted))
      .child(v_flex().flex_1().min_w(0)
        .child(div().min_w(0).truncate().text_size(13).text_color(t.foreground).child(it.name))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(where + from)))
      .child(tiny(`${id}-in`, "insert", `Insert ${it.name} into the chat`, (cx) => paste(view, s, [it], {}, cx)))
      .when(it.kind === "file" && !IMAGE.test(it.path), (el) => el.child(tiny(`${id}-at`, "at", `Paste ${it.name} as a file mention`, (cx) => paste(view, s, [it], { mention: true }, cx))))
      .when(Boolean(chat), (el) => el.child(tiny(`${id}-pin`, saved ? "push-pin" : "push-pin-slash",
        saved ? "Keep for this chat only" : "Save for this folder", (cx) => change(view, (st) => toggleSaved(st, it, chat, cwd), cx), saved)))
      .child(tiny(`${id}-x`, "x", saved ? `Remove ${it.name} from the folder` : `Remove ${it.name}`, (cx) => change(view, (st) => removeItem(st, it, chat), cx)));
  };

  const mine = items.filter((it) => it.scope === "chat"), kept = items.filter((it) => it.scope === "folder");
  const group = (label, list) => v_flex().gap(1)
    .child(div().px(6).pt(4).pb(2).text_size(11).font_medium().text_color(t.dim).child(label))
    .children(list.map(row));
  const body = v_flex().gap(4);
  if (!items.length) body.child(div().px(6).text_size(12).text_color(t.dim).line_height("18px")
    .child("Attach a SOW, notes or a Google Doc link. A click copies it; Insert puts it in the chat's message box. Pin it to keep it for every chat in this folder. You can also drop files here."));
  if (mine.length) body.child(group("This chat", mine));
  if (kept.length) body.child(group(`Saved for ${String(cwd ?? "").split("/").pop() || "this folder"}`, kept));
  if (a.form) {
    const f = a.form;
    const field = (label, input) => v_flex().gap(3)
      .child(div().text_size(11).font_medium().text_color(t.dim).child(label))
      .child(Input.new(input).h(28).rounded(6).border(1).border_color(t.border).bg(t.input ?? t.background).text_size(12.5).text_color(t.foreground));
    body.child(v_flex().id("att-link-form").gap(8).p(10).mt(2).rounded(8).border(1).border_color(t.border)
      .on_key_down((e, cx) => { if (e.keystroke === "escape") { cx.stop_propagation(); closeForm(cx); } })
      .child(field("Title", f.title))
      .child(field("URL", f.url))
      .when(Boolean(f.error), (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? "#ff7e93").child(f.error)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child(chat ? "Adds it to this chat" : "Saves it for this folder"))
        .child(button("att-link-cancel", "Cancel", null, closeForm))
        .child(h_flex().id("att-link-save").h(24).px(10).flex_none().items_center().rounded(6).cursor_pointer()
          .bg(t.foreground).text_color(t.background).text_size(12).font_medium()
          .role("button").accessibility_label("Add link")
          .on_click((_e, cx) => { cx.stop_propagation(); saveLink(cx); })
          .child("Add"))));
  }
  body.child(h_flex().gap(2).pt(2).items_center()
    .child(button("att-add-file", "File", "plus", addFiles, "Attach files"))
    .child(button("att-add-link", "Link", "link", addLink, "Attach a link"))
    .child(div().flex_1())
    .when(items.length > 1, (el) => el.child(button("att-paste-all", a.pasting ? "Inserting…" : "Insert all", "insert", (cx) => paste(view, s, items, {}, cx), "Insert every attachment into the chat"))));
  return card.child(body);
}
