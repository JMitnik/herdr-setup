// Shared visual language for the Details strip, next action, map and task sections.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, run } from "herdr";
import { sessionInfo, projectTone } from "./lib/presentation.js";
import { projectStyle } from "./project-style.js";
import { alpha } from "./lib/color.js";
import { ticketNo, decisionTimeline } from "./lib/wayfinder.js";
import { ageLabel } from "./gitctx.js";

const font = el => el.font_family("Helvetica Neue").font_weight(600);
const icon = (name, size, color) => svg("mods/focus-session/" + name + ".svg").size(size).flex_none().text_color(color);
const chevron = (t, open) => icon(open ? "chevron-down" : "chevron-right", 14, t.muted);
const control = (el, id, label, action) => el.id(id).role("button").accessibility_label(label)
  .cursor_pointer().on_click((_e,cx) => { cx.stop_propagation(); action(cx); cx.notify(); });
const agentIcon = (view, t, s, size) => s.chosen?.app === "claude-code" ? icon("spark",size,"#dc754d") :
  s.chosen?.app === "codex" ? icon("terminal",size,"#5079e5") :
  s.chosen && view.programIcon(s.chosen.program,size,t.foreground) || icon("terminal",size,t.muted);

export function sectionHead(t, id, name, glyph, hint, open, onToggle, tint = t.muted) {
  const title = h_flex().min_w(0).items_center().gap(8).rounded(5).py(2).hover(h => h.bg(t.hover))
    .child(icon(glyph,16,tint))
    .child(font(div().flex_1().min_w(0).truncate().text_size(14)).child(name))
    .when(Boolean(hint), el => el.child(div().flex_none().text_size(12).text_color(t.muted).child(hint)))
    .child(chevron(t,open));
  return control(title, id, (open ? "Collapse " : "Expand ") + name, onToggle);
}

export function header(view,t,s) {
  return h_flex().px(19).h(58).flex_none().items_center().gap(9).min_w(0).border_b(1).border_color(t.border)
    .child(agentIcon(view,t,s,20))
    .child(font(div().flex_1().min_w(0).truncate().text_size(15)).child(view.chatTitle(s)))
    .when(Boolean(s.chosen), el => el.child(div().flex_none().text_size(12).text_color(t.muted).child(s.chosen.address)))
    .child(control(h_flex().size(26).flex_none().rounded(6).items_center().justify_center().hover(h => h.bg(t.hover))
      .child(icon("panel-right",16,t.muted)), "session-close", "Hide Session Details", () => run("layout.hide",{id:"session-panel"})));
}

export function details(view,t,s) {
  const labels = view.labelsOf(s);
  const info = sessionInfo(labels,s.status);
  const block = v_flex().flex_none().mx(20).pt(17).pb(14).gap(7)
    .child(div().mb(5).child(view.cardTitle(t,"Details")));
  const row = (label, glyph, content, act) => {
    const field = h_flex().min_w(0).flex_1().items_center().min_h(24).gap(6).rounded(5);
    content(field);
    block.child(h_flex().min_w(0).gap(8).items_start().text_size(13)
      .child(h_flex().w(80).h(24).flex_none().gap(6).text_color(t.muted).items_center()
        .child(icon(glyph,14,t.muted)).child(label))
      .child(act ? control(field.hover(h => h.bg(t.hover)), "det-" + glyph, "Edit " + label, act) : field));
  };
  row("Project","layers", el => {
    if(info.project) {
      const st = projectStyle(info.project, t), tone = st?.color ?? projectTone(info.project);
      el.child(st?.icon ? svg(st.icon).size(16).flex_none().text_color(tone) : icon("layers",16,tone));
    }
    el.child(div().min_w(0).truncate().text_color(info.project ? t.foreground : t.muted).child(info.project || "Set project…"));
  }, () => view.editProject(s));
  row("Tags","tag", el => {
    el.flex_wrap().gap(5);
    if (!info.tags.length) el.child(div().text_color(t.muted).child("Add tags…"));
    for (const tag of info.tags) el.child(div().min_w(0).truncate().text_size(12).text_color(t.muted).px(7).py(2).rounded(5).bg(t.hover).child(tag));
  }, () => openOverlay({mod:"focus-inbox",kind:"dialog",frame:"none",width:384,props:{editTags:s.chosen.address}}));
  if (s.cwd) row("Folder","folder",el => el.child(div().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis_middle()
    .child(s.cwd.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "~"))));
  const branch = s.branch || view.ctx.gitEntry()?.summary?.branch;
  if (branch) row("Branch","git-branch",el => el.child(div().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis_middle()
    .font_family("Menlo").text_size(12).text_color(t.muted).child(branch)));
  row("Agent","bot",el => el.child(agentIcon(view,t,s,15))
    .child(div().min_w(0).truncate().child(s.chosen.program?.name || s.chosen.app || "Terminal")));
  return block;
}

export function status(view,t,s) {
  const running = s.status === "working";
  const o = running ? null : view.outcomeOf(s);
  const fields = o ? { "ranch.outcome":o.state, "ranch.blocker":o.blocker, "ranch.cue":o.cue } : view.labelsOf(s);
  const info = sessionInfo(fields, s.status);
  const color = t[info.tone] || t.muted;
  const key = "status-" + s.chosen.address;
  const now = running ? view.mainTasks(s)?.parsed?.store?.tasks?.find(task => task.status === "in_progress") : null;
  const text = running ? now?.active_form || now?.title : o?.text?.split("\n")[0];
  const next = o?.next && !/^none\.?$/i.test(o.next.trim()) && o.next !== text ? o.next : "";
  const age = o?.at != null ? ageLabel(Math.max(0,Date.now()-o.at)) : null;
  const open = view.foldState.get(key) ?? false;
  const detail = v_flex().flex_1().min_w(0).gap(4).text_size(13)
    .child(font(div().text_size(14).text_color(color)).child(info.text));
  if (text && text !== info.text) detail.child(div().min_w(0).text_color(t.foreground).child(text));
  if (open && next) detail.child(div().mt(2).min_w(0).child(next));
  if (open && age) detail.child(div().mt(1).text_size(11.5).text_color(t.dim).child(age + " · Ranch"));
  const note = h_flex().items_start().min_w(0).flex_none().mx(20).mb(16).p(13).gap(9).rounded(9).bg(alpha(color,"14"))
    .child(div().mt(1).flex_none().child(icon(info.icon === "pause" ? "blocked" : info.icon,17,color)))
    .child(detail);
  if (!next && !age) return note;
  return control(note.child(icon(open ? "chevron-down" : "chevron-right",15,color))
    .hover(h => h.bg(alpha(color,"1c"))), key, (open ? "Hide" : "Show") + " status details", () => view.foldState.set(key,!open));
}

function progressBar(t, tickets) {
  const tones = {closed:t.done, claimed:t.working, frontier:alpha(t.muted,"39"), blocked:alpha(t.blocked,"af")};
  const bar = h_flex().h(5).flex_none().w_full().gap(tickets.length <= 20 ? 4 : 2).my(6);
  for(const kind of ["closed","claimed","frontier","blocked"]){
    const count = tickets.filter(ticket => ticket.state === kind).length;
    if (!count) continue;
    // Large maps group equal states so the gaps never crowd out the segments.
    const pieces = tickets.length <= 20 ? count : 1;
    for(let i=0;i<pieces;i++) bar.child(div().flex_basis(0).min_w(0).flex_grow(count/pieces).h(5).rounded(3).bg(tones[kind]));
  }
  return bar;
}

function ticket(view, t, d, it) {
  const tone = it.state === "claimed" ? t.working : it.state === "blocked" ? t.blocked : t.muted;
  const no = ticketNo(it.id);
  const content = v_flex().flex_1().min_w(0).gap(2).child(div().text_size(13).child(it.title));
  if(it.state === "blocked" && it.waitsOnTitles?.length)
    content.child(div().min_w(0).text_size(12).text_color(t.muted).child("Waiting for " + it.waitsOnTitles.join(" · ")));
  const row = h_flex().min_w(0).rounded(5).gap(6).px(2).py(6).items_start().hover(h => h.bg(t.hover))
    .child(div().mt(2).flex_none().child(icon(it.state,15,tone)))
    .when(Boolean(no),el => el.child(div().flex_none().mt(1).font_family("Menlo").text_size(12).text_color(t.muted).child(no)))
    .child(content).child(div().mt(2).flex_none().child(icon("chevron-right",13,t.dim)));
  const label = [no,it.title,it.type,it.assignee].filter(Boolean).join(" · ");
  return control(row,"wf-ticket-"+it.id,label,() => view.openWayfinderDoc(d,it.file));
}

export function wayfinder(view,t,s,d,off) {
  const scope = "wf-" + s.tab.id + "-" + (d.dir || "none");
  const mapPickerKey = "wf-picker-" + s.tab.id;
  const picking = view.foldState.get(mapPickerKey) ?? false;
  const choose = () => view.foldState.set(mapPickerKey,!picking);
  const card = view.cardShell(t).gap(8);
  const active = !off && !d.none;
  const mapColor = "#8664c6";
  if (!active) {
    const n = d.all.length;
    const label = n || !d.archived.length ? "Choose map" : "Archived " + d.archived.length;
    card.child(sectionHead(t,"wf-picker","Wayfinder","wayfinder",label,picking,choose,mapColor));
    if(picking)card.child(view.mapPicker(t,s,d,off));
    return card;
  }
  const inState = val => d.tickets.filter(it => it.state === val);
  const ready = [...inState("claimed"),...inState("frontier")];
  const blocked = inState("blocked");
  const open = view.foldState.get(scope) ?? true;
  const count = inState("closed").length + "/" + d.tickets.length + " decided";
  card.child(sectionHead(t,"wf-fold","Wayfinder","wayfinder",count,open,() => view.foldState.set(scope,!open),mapColor));
  if (!open) return card;
  const title = d.map.title || "Project map";
  const mapTitle = h_flex().min_w(0).flex_1().gap(6).items_center().hover(h => h.text_color(t.accent))
    .child(font(div().min_w(0).truncate().text_size(14)).child(title))
    .child(icon("open",14,t.muted));
  const select = h_flex().size(24).flex_none().rounded(5).items_center().justify_center().hover(h => h.bg(t.hover))
    .child(icon("switch-map",16,picking ? t.accent : t.muted));
  card.child(h_flex().min_w(0).items_center().gap(5).mt(2)
    .child(control(mapTitle,"wf-open", "Open " + title, () => view.openWayfinderDoc(d,d.dir+"/map.md")))
    .child(control(select,"wf-picker","Choose a Wayfinder map",choose)));
  if(picking)card.child(view.mapPicker(t,s,d,off));
  const goal = d.map.destination;
  if(goal)card.child(div().text_size(12.5).text_color(t.muted).min_w(0).child(goal.length > 155 ? goal.slice(0,152).trimEnd() + "…" : goal));
  card.child(progressBar(t,d.tickets));
  const showAll = view.foldState.get(scope+"-all") ?? false;
  if(ready.length) {
    const rows = v_flex().min_w(0).gap(1);
    for(const it of showAll ? ready : ready.slice(0,3)) rows.child(ticket(view,t,d,it));
    if(ready.length>3)rows.child(control(div().text_size(12).text_color(t.accent).py(4)
      .child(showAll ? "Show fewer" : "Show "+ (ready.length-3) +" more"),"wf-more","Toggle more tickets",
      () => view.foldState.set(scope+"-all",!showAll)));
    card.child(rows);
  }
  const timeline = d.map.decisions.length ? decisionTimeline(d.map,d.tickets) : [];
  const visible = view.foldState.get(scope+"-blocked") ?? false;
  const controls = h_flex().gap(6).flex_wrap().mt(3).items_center();
  const button = (id,name,n,onClick,tone=t.muted,on=false) => {
    if(!n)return;
    const el=h_flex().h(29).px(8).rounded(6).items_center().text_color(tone).text_size(12).font_medium()
      .border(1).border_color(on ? alpha(tone,"80") : t.border).bg(on ? alpha(tone,"12") : t.background)
      .hover(h => h.bg(t.hover)).child(name+" "+n);
    controls.child(control(el,"wf-"+id,name+" "+n,onClick));
  };
  button("blocked","Blocked",blocked.length,() => view.foldState.set(scope+"-blocked",!visible),t.blocked,visible);
  button("questions","Questions",d.map.fog.length,() => view.openActivityCard({
    heading:"Open questions",title,cwd:view.wf.cwd,items:d.map.fog.map(f=>{
      const k=f.indexOf(":");
      return {stamp:"",status:"pending",title:(k>0?f.slice(0,k):f).trim(),gist:k>0?f.slice(k+1).trim():"",file:d.dir+"/map.md"};
    }),
  }, d));
  button("activity","Activity",timeline.length,()=>view.openActivity(d,timeline,title));
  if(blocked.length || d.map.fog.length || timeline.length)card.child(controls);
  if(visible && blocked.length)card.child(v_flex().gap(3).children(blocked.map(it=>ticket(view,t,d,it))));
  return card;
}
