// Markdown stays in the native TextView. Lift only headings that are outside fenced code.
import { absPath, ticketNo } from "./wayfinder.js";

export function readerSpec(data, file, cwd) {
  const overview = absPath(cwd, data.dir + "/map.md");
  const entries = [
    { path:overview, name:data.map.title, state:"map", no:"Map", id:"map" },
    ...data.tickets.map(t => ({
      path:absPath(cwd,t.file), id:t.id, no:ticketNo(t.id), name:t.title,
      state:t.state, type:t.type, assignee:t.assignee, waitsOn:t.waitsOn || [], blockedBy:t.blockedBy || [],
    })),
  ];
  return { entries, index:findPage(entries,absPath(cwd,file)) };
}

function unescapeLink(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}
export function findPage(entries,path) {
  const cleaned = unescapeLink(path.split(/[?#]/)[0]);
  return entries.findIndex(entry => entry.path === cleaned || entry.path === path);
}
export function localLink(entries,current,url) {
  const target = url.split(/[?#]/)[0];
  if (!target) return current;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) && !/^file:\/\//.test(target)) return -1;
  const dir = entries[current].path.replace(/\/[^/]+$/, "");
  return findPage(entries,absPath(dir,unescapeLink(target.replace(/^file:\/\//,""))));
}

export function asText(s) {
  return String(s || "").replace(/\[([^\]]+)\]\([^)]*\)/g,"$1").replace(/[*_`~]+/g,"").trim();
}
export function slug(s) {
  return asText(s).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu,"").trim().replace(/\s+/gu,"-");
}
export function documentParts(text,fallback) {
  const source = String(text).replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trimStart();
  const front = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(source);
  const titleField = front?.[1].match(/^title:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g,"");
  let title = titleField || fallback || "Wayfinder";
  let body = source.slice(front?.[0].length || 0).trim();
  const h1 = /^#\s+([^\n]+)(?:\n|$)/.exec(body);
  if (h1 && (!titleField || slug(titleField) === slug(h1[1]))) {
    title = asText(h1[1]);
    body = body.slice(h1[0].length).trimStart();
  }
  const sections=[];
  let heading="",depth=0,lines=[],fence=null;
  function flush() {
    const md=lines.join("\n").trim();
    if (md || heading) sections.push({heading,depth,md,anchor:slug(heading)});
    lines=[];
  }
  for(const line of body.split("\n")){
    const code = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(code){
      if(!fence)fence=code[1];
      else if(fence[0]===code[1][0] && code[1].length>=fence.length && !code[2].trim())fence=null;
      lines.push(line);
      continue;
    }
    const match = !fence && /^ {0,3}(#{1,3})[ \t]+(.+?)\s*#*\s*$/.exec(line);
    if(!match){lines.push(line);continue;}
    flush();
    heading=asText(match[2]);depth=match[1].length;
  }
  flush();
  return {title,sections};
}
