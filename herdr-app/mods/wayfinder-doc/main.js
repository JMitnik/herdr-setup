// Wayfinder document: a read-only Markdown viewer for one map or ticket file.
// Opened as its own tab by the Session panel's Wayfinder tab: props { path, title }.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { props, readTextFile, theme } from "herdr";

/** Frontmatter as a short "label: value" line list, so the body reads first. */
function split(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: [], body: text };
  const meta = m[1].split(/\r?\n/).map((l) => /^([A-Za-z_]+):\s*(.*)$/.exec(l)).filter(Boolean).map((k) => [k[1], k[2].replace(/^["']|["']$/g, "")]).filter(([, v]) => v !== "" && v !== "[]");
  return { meta, body: text.slice(m[0].length) };
}

export default class WayfinderDoc extends View {
  init(_p, cx) {
    this.path = props()?.path ?? null;
    this.text = null;
    this.error = null;
    this.load(cx);
    cx.timer.every(3000, (cx2) => this.load(cx2));
  }

  async load(cx) {
    if (!this.path) return;
    try {
      const text = await readTextFile(this.path);
      if (text == null) { this.error = "File not found"; } else if (text !== this.text) { this.text = text; this.error = null; cx.notify(); return; }
      cx.notify();
    } catch (e) {
      this.error = String(e?.message ?? e);
      cx.notify();
    }
  }

  render(cx) {
    const t = theme();
    const root = v_flex().id("wf-doc").size_full().bg(t.surface).text_color(t.foreground).text_size(13).overflow_y_scrollbar().px(24).py(18).gap(10);
    if (!this.path) return root.child(div().text_color(t.dim).child("No file given"));
    if (this.error) return root.child(div().text_color(t.dim).child(`${this.error}: ${this.path}`));
    if (this.text == null) return root.child(div().text_color(t.dim).child("Loading…"));
    const { meta, body } = split(this.text);
    if (meta.length) {
      root.child(h_flex().gap(10).flex_wrap().children(meta.map(([k, v], i) =>
        div().id(`wf-meta-${i}`).h(18).px(6).rounded(4).bg(t.hover).flex().items_center().text_size(11).text_color(t.muted).child(`${k}: ${v}`))));
    }
    root.child(div().max_w(760).child(TextView.markdown("wf-doc-body", body).selectable(true)));
    root.child(div().text_size(10.5).text_color(t.dim).child(this.path));
    return root;
  }
}
