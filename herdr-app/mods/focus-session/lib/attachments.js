// Attachments (Ranch): links to files and web pages a chat can be given. Kept in ~/.herdr/ranch/attachments.json as
//   { "version": 1, "folders": { "<absolute folder>": [item] }, "chats": { "<session id>": [item] } }
// with item = { id, kind: "file" | "link", path | url, name, added }. A folder's items show in every chat started in it
// or in a folder inside it ("Saved for this folder"); a chat's show only there ("This chat").
// Items are links: a file is read when it's pasted, so an updated SOW is what the agent gets.

export const STORE = "/.herdr/ranch/attachments.json";
export const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const TEXTUTIL = /\.(docx?|rtfd?|odt|html?|webarchive|wordml)$/i;
const PLAIN = /\.(md|markdown|txt|text|csv|tsv|json|ya?ml|toml|xml|log|py|js|mjs|ts|tsx|jsx|sh|sql|rs|go|java|kt|rb|css|scss)$/i;
/** Past this many characters a document goes in as an @mention instead of its text. */
export const TEXT_LIMIT = 150000;

export function emptyStore() { return { version: 1, folders: {}, chats: {} }; }

export function parseStore(text) {
  try {
    const raw = JSON.parse(text ?? "");
    if (!raw || typeof raw !== "object") return emptyStore();
    return { version: 1, folders: raw.folders && typeof raw.folders === "object" ? raw.folders : {},
      chats: raw.chats && typeof raw.chats === "object" ? raw.chats : {} };
  } catch { return emptyStore(); }
}

const trimSlash = (p) => String(p ?? "").replace(/\/+$/, "") || "/";

/** What a chat sees: its own items, then the saved items of its folder and every folder above it (nearest first). */
export function visibleItems(store, cwd, chat) {
  const out = [];
  for (const it of (chat && store.chats[chat]) || []) out.push({ ...it, scope: "chat" });
  const here = trimSlash(cwd);
  const folders = Object.keys(store.folders).filter((f) => here === trimSlash(f) || here.startsWith(trimSlash(f) + "/"))
    .sort((a, b) => b.length - a.length);
  const seen = new Set(out.map((it) => it.path ?? it.url));
  for (const f of folders) for (const it of store.folders[f] ?? []) {
    const key = it.path ?? it.url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...it, scope: "folder", folder: f, inherited: trimSlash(f) !== here });
  }
  return out;
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** A link's name: Google's file kinds by name, else the site and the last part of the path. */
export function linkName(url) {
  try {
    const u = new URL(url);
    if (/docs\.google\.com$/.test(u.hostname)) {
      const kind = { document: "Google Doc", spreadsheets: "Google Sheet", presentation: "Google Slides", forms: "Google Form" }[u.pathname.split("/")[1]];
      if (kind) return kind;
    }
    if (/drive\.google\.com$/.test(u.hostname)) return "Google Drive file";
    const tail = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    return tail ? `${u.hostname.replace(/^www\./, "")} · ${tail}` : u.hostname.replace(/^www\./, "");
  } catch { return url; }
}

export function looksLikeUrl(text) { return /^https?:\/\/\S+$/i.test(String(text ?? "").trim()); }

export function makeFile(path) { return { id: newId(), kind: "file", path, name: path.split("/").pop(), added: Date.now() }; }
export function makeLink(url, title) { const u = url.trim(); return { id: newId(), kind: "link", url: u, name: String(title ?? "").trim() || linkName(u), added: Date.now() }; }

/** Adds items to a chat (scope "chat", key = session id) or a folder (scope "folder", key = absolute folder). */
export function addItems(store, scope, key, items) {
  const bag = scope === "chat" ? store.chats : store.folders;
  const list = bag[key] ?? [];
  const have = new Set(list.map((it) => it.path ?? it.url));
  bag[key] = [...list, ...items.filter((it) => !have.has(it.path ?? it.url))];
  return store;
}

export function removeItem(store, item, chat) {
  const bag = item.scope === "chat" ? store.chats : store.folders, key = item.scope === "chat" ? chat : item.folder;
  if (!bag[key]) return store;
  bag[key] = bag[key].filter((it) => it.id !== item.id);
  if (!bag[key].length) delete bag[key];
  return store;
}

/** Moves an item between "This chat" and "Saved for this folder" (the chat's own folder). */
export function toggleSaved(store, item, chat, cwd) {
  const { scope, folder, inherited, ...bare } = item;
  removeItem(store, item, chat);
  return item.scope === "chat" ? addItems(store, "folder", trimSlash(cwd), [bare]) : addItems(store, "chat", chat, [bare]);
}

const quoteMention = (path) => /\s/.test(path) ? `@"${path}"` : `@${path}`;
export function mentionOf(item) { return item.kind === "file" ? quoteMention(item.path) : item.url; }

// A PDF's text with macOS's own PDFKit, through JavaScript for Automation: nothing to install.
const PDF_SCRIPT = 'ObjC.import("PDFKit"); function run(a) { const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])); return d.isNil() ? "" : ObjC.unwrap(d.string); }';

/**
 * What a paste puts in the message box for an item: a link as itself, an image as its path (Claude Code attaches a pasted
 * image path as [Image #n]), a document as its text under a one-line header (Claude Code folds a long paste into
 * [Pasted text #n]). `exec` is herdr's. Returns { text, note? }; note says why a document went in as an @mention.
 */
export async function pasteText(item, exec, { mention = false } = {}) {
  if (item.kind === "link") {
    const google = /(docs|drive)\.google\.com/.test(item.url);
    return { text: google ? `${item.name}: ${item.url} ` : `${item.url} ` };
  }
  const path = item.path;
  if (mention) return { text: quoteMention(path) + " " };
  if (IMAGE.test(path)) return { text: path + " " };
  let r = null;
  try {
    if (/\.pdf$/i.test(path)) r = await exec("osascript", ["-l", "JavaScript", "-e", PDF_SCRIPT, path], { timeout: 20000 });
    else if (TEXTUTIL.test(path)) r = await exec("textutil", ["-convert", "txt", "-stdout", path], { timeout: 20000 });
    else if (PLAIN.test(path)) r = await exec("cat", [path], { timeout: 10000 });
  } catch { r = null; }
  if (r && r.code !== 0 && /No such file|does not exist|doesn't exist/i.test(r.stderr ?? "")) return { text: "", note: `${item.name} isn't there any more.` };
  const body = String(r?.code === 0 ? r.stdout ?? "" : "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!r) return { text: quoteMention(path) + " ", note: `Claude reads ${item.name} itself: no text copy for this kind of file.` };
  if (!body) return { text: quoteMention(path) + " ", note: `No text found in ${item.name}, so it went in as a file for Claude to read.` };
  if (body.length > TEXT_LIMIT) return { text: quoteMention(path) + " ", note: `${item.name} is long, so it went in as a file for Claude to read.` };
  return { text: `Attachment: ${item.name} (${path})\n\n${body}\n` };
}
