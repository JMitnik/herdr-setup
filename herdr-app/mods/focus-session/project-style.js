// A copy of focus-inbox/project-style.js's reader: a project's { icon, color } from shared ranch.projectStyles,
// which focus-inbox publishes from ~/.herdr/ranch/projects.json. Null for a project with no style.
import { shared } from "herdr";

function isDark(t) {
  const hex = /^#([0-9a-f]{6})/i.exec(t?.background ?? "");
  if (!hex) return true;
  const n = parseInt(hex[1], 16);
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}

export function projectStyle(name, t) {
  const s = name && (shared("ranch.projectStyles") ?? {})[name];
  if (!s) return null;
  return { icon: s.icon ?? null, color: (isDark(t) ? s.dark : s.light) ?? null };
}
