// Project styles (Ranch): an icon and a color per project name, in ~/.herdr/ranch/projects.json, as
// { "<project>": { "icon": "<phosphor name>", "color": "<color name>" } }. The Herdr sidebar draws them.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Color names the sidebar knows (Tailwind's hues; it picks the 400 shade in dark mode, 600 in light). */
export const PROJECT_COLORS = ["gray", "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan",
  "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose"];

export const stylesPath = (home) => join(home, ".herdr", "ranch", "projects.json");

export function readStyles(home) {
  try {
    const raw = JSON.parse(readFileSync(stylesPath(home), "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

export function writeStyles(home, styles) {
  const path = stylesPath(home), tmp = `${path}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(tmp, JSON.stringify(styles, null, 2) + "\n");
  renameSync(tmp, path);
}

/** An icon name as Phosphor spells it (kebab case), or "" when it isn't one. */
export function normalizeIcon(v) {
  const s = String(v ?? "").trim().toLowerCase().replace(/\.svg$/, "").replace(/[\s_]+/g, "-");
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) ? s : "";
}

export function normalizeColor(v) {
  const s = String(v ?? "").trim().toLowerCase();
  return PROJECT_COLORS.includes(s) ? s : "";
}

/** Sets (or with clear, removes) a project's style; icon/color left undefined keep what was there. */
export function setStyle(home, name, { icon, color, clear } = {}) {
  const styles = readStyles(home);
  if (clear) delete styles[name];
  else {
    const next = { ...(styles[name] ?? {}) };
    if (icon !== undefined) { if (icon) next.icon = icon; else delete next.icon; }
    if (color !== undefined) { if (color) next.color = color; else delete next.color; }
    if (Object.keys(next).length) styles[name] = next; else delete styles[name];
  }
  writeStyles(home, styles);
  return styles[name] ?? null;
}
