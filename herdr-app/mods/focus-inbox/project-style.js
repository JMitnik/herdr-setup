// Project styles (Ranch): a Phosphor icon and a color per project, kept in ~/.herdr/ranch/projects.json
// (`ranch-tasks project-style`, or the Project dialog). This mod reads the file and publishes it as shared
// `ranch.projectStyles`: { "<project>": { icon: "<svg path>"|null, dark: "#…"|null, light: "#…"|null } }.
// Other mods draw from that with `projectStyle` (a copy of it lives in focus-chrome and focus-session).
import { exec, readTextFile, appHome, shared, setShared } from "herdr";

export const ICON_DIR = "mods/focus-inbox/icons/ph";

// Tailwind 400 (dark themes) and 600 (light), as the space marks' palette.
export const COLORS = {
  gray: ["#9ca3af", "#4b5563"], red: ["#f87171", "#dc2626"], orange: ["#fb923c", "#ea580c"], amber: ["#fbbf24", "#d97706"],
  yellow: ["#facc15", "#ca8a04"], lime: ["#a3e635", "#65a30d"], green: ["#4ade80", "#16a34a"], emerald: ["#34d399", "#059669"],
  teal: ["#2dd4bf", "#0d9488"], cyan: ["#22d3ee", "#0891b2"], sky: ["#38bdf8", "#0284c7"], blue: ["#60a5fa", "#2563eb"],
  indigo: ["#818cf8", "#4f46e5"], violet: ["#a78bfa", "#7c3aed"], purple: ["#c084fc", "#9333ea"], fuchsia: ["#e879f9", "#c026d3"],
  pink: ["#f472b6", "#db2777"], rose: ["#fb7185", "#e11d48"],
};

// The Project dialog's picks; any other Phosphor name works from the command line.
export const FAVORITES = ["briefcase", "building-office", "handshake", "users", "presentation-chart", "chart-line-up", "target", "flag",
  "rocket", "lightbulb", "code", "terminal-window", "database", "cloud", "robot", "brain", "flask", "bug",
  "file-text", "notebook", "book-open", "graduation-cap", "palette", "paint-brush", "camera", "music-notes",
  "house", "heart", "barbell", "coffee", "leaf", "airplane-tilt", "suitcase", "map-trifold", "globe", "calendar",
  "money", "shopping-cart", "storefront", "gift", "star", "game-controller"];

export function isDark(t) {
  const hex = /^#([0-9a-f]{6})/i.exec(t?.background ?? "");
  if (!hex) return true;
  const n = parseInt(hex[1], 16);
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}

/** A project's { icon, color } for this theme, or null for an unstyled project. */
export function projectStyle(name, t) {
  const s = name && (shared("ranch.projectStyles") ?? {})[name];
  if (!s) return null;
  return { icon: s.icon ?? null, color: (isDark(t) ? s.dark : s.light) ?? null };
}

/** The raw file's entries: { name: { icon, color } } with names as written. */
export function rawStyles() { return shared("ranch.projectStylesRaw") ?? {}; }

let home = null, said = null, reading = false;
/** Reads projects.json and republishes it when it changed. Cheap; call it from a timer. */
export function loadStyles(cx) {
  if (reading) return;
  reading = true;
  cx.spawn(async () => {
    try {
      if (!home) home = (await exec("sh", ["-c", 'printf %s "$HOME"'], { timeout: 2000 })).stdout?.trim() || null;
      const text = home ? await readTextFile(`${home}/.herdr/ranch/projects.json`) : null;
      if (text === said) return;
      said = text;
      let raw = {};
      try { raw = JSON.parse(text ?? "{}") ?? {}; } catch {}
      const out = {};
      for (const [name, v] of Object.entries(raw)) {
        if (!v || typeof v !== "object") continue;
        let icon = null;
        if (typeof v.icon === "string" && /^[a-z0-9-]+$/.test(v.icon)) {
          // An unknown name draws the default icon instead of a blank.
          if ((await readTextFile(`${appHome()}/${ICON_DIR}/${v.icon}.svg`)) != null) icon = `${ICON_DIR}/${v.icon}.svg`;
        }
        const c = COLORS[v.color];
        out[name] = { icon, dark: c?.[0] ?? null, light: c?.[1] ?? null };
      }
      setShared("ranch.projectStylesRaw", raw);
      setShared("ranch.projectStyles", out);
    } finally { reading = false; }
  });
}
export function reloadStyles(cx) { said = null; loadStyles(cx); }
