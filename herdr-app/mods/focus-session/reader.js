// A dialog over the current workspace. Only files already in this Wayfinder map are navigable.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, TextView } from "gpui-base";
import { readTextFile, run, settings, closeOverlay, theme, notify, layout } from "herdr";
import { documentParts, localLink, slug } from "./lib/reader-model.js";
import { alpha } from "./lib/color.js";

const icon = (name,size,color) => svg("mods/focus-session/" + name + ".svg").size(size).flex_none().text_color(color);
const weight = (el,w=600) => el.font_family("Helvetica Neue").font_weight(w);
const letter = (text,size=13) => div().min_w(0).text_size(size).child(text);
const button = (el,id,label,act) => el.id("reader-"+id).role("button").accessibility_label(label)
  .cursor_pointer().on_click((_e,cx) => {cx.stop_propagation();act(cx);});
const word = { map:"Map overview", frontier:"Ready", blocked:"Blocked", claimed:"Claimed", closed:"Decided" };
const sign = { map:"map-index", frontier:"frontier", blocked:"blocked", claimed:"claimed", closed:"circle-check" };
const violet = "#8664cc";
// GPUI owns both transitions. The document and navigation keep their position on a ticket change.
const lift = { duration:250, easing:"ease-out" };
const fade = { duration:150, easing:"ease-out" };
const tone = (t,state) => ({map:violet,frontier:t.muted,closed:t.done,blocked:t.blocked,claimed:t.working})[state] || t.muted;
const caps = s => s ? s.slice(0,1).toUpperCase()+s.slice(1) : "";
const spacer = () => div().flex_1().min_w(0);
const dot = t => div().size(3).flex_none().rounded(2).bg(alpha(t.dim,"90"));

// Keep any completion cards long enough to read after this dialog closes.
// Send only visibility to Inbox Focus, never the ticket or its contents.
function tellNotices(visible){
  if(layout()?.floating?.some(f=>f.id==="focus-notices" && !f.hidden)){
    run(visible ? "focus-toast.reader-visible" : "focus-toast.reader-closed");
  }
}

export class TicketReader {
  constructor(spec,overlay,cx) {
    this.shown=Boolean(spec.reduceMotion);
    this.entries=spec.entries;
    this.overlay=overlay;
    this.width=1200;
    this.epoch=0;
    this.pages=new Map();
    this.keys=cx.focus_handle();
    this.nav=ScrollHandle.new();
    this.body=ScrollHandle.new();
    this.pick(spec.index,cx);
    // Give the dialog a first frame, then hand the final position and opacity to GPUI.
    cx.timer.after(16,c=>{
      this.keys.focus();
      this.nav.scroll_to_item(this.index);
      if(!this.shown){this.shown=true;c.notify();}
    });
    tellNotices(true);
    cx.timer.every(3000,c=>{tellNotices(true);this.load(c);});
  }
  dispose(){
    this.epoch++;
    this.keys.release();
    this.nav.release();
    this.body.release();
    tellNotices(false);
  }
  pick(index,cx,anchor="") {
    if(!this.entries[index])return;
    if(index===this.index){
      this.jump(anchor,cx);
      this.menu=false;
      cx.notify();
      return;
    }
    this.index=index;
    this.menu=false;
    this.epoch++;
    const cached=this.pages.get(index);
    this.data=cached?.data || null;
    this.source=cached?.text ?? null;
    this.error=null;
    this.anchor=anchor;
    this.nav.scroll_to_item(index);
    this.body.scroll_to_item(0);
    this.load(cx);
    cx.notify();
  }
  load(cx) {
    // A click/key context expires when the handler returns. Only an AsyncContext
    // can redraw the dialog after readTextFile resolves.
    const id=this.epoch, index=this.index, page=this.entries[index];
    if(!page || this.busy===id) return;
    this.busy=id;
    cx.spawn(async task=>{
      let text=null;
      for(let attempt=0; attempt<2; attempt++) {
        if(id!==this.epoch) return;
        try { text=await readTextFile(page.path); } catch { text=null; }
        if(id!==this.epoch) return;
        if(text!=null) break;
        // A writer may be replacing the file. Retry once before showing an error.
        if(!attempt) await task.sleep(120);
      }
      if(id!==this.epoch) return;
      this.busy=null;
      if(text==null) {
        this.error="This document could not be read. It may have moved.";
        this.pages.delete(index);
        this.data=null;
        this.source=null;
        task.notify();
        return;
      }
      if(text!==this.source || !this.data) {
        this.data=documentParts(text,page.name);
        this.source=text;
        this.pages.set(index,{text,data:this.data});
        if(this.pages.size>8) this.pages.delete(this.pages.keys().next().value);
        this.error=null;
        task.notify();
      }
      if(this.anchor) {
        const anchor=this.anchor;
        this.anchor="";
        task.timer.after(16,c=>{if(id===this.epoch)this.jump(anchor,c);});
      }
    });
  }
  jump(anchor,cx) {
    const i=anchor ? this.data?.sections.findIndex(s=>s.anchor===slug(anchor)) : -1;
    this.body.scroll_to_item(i>=0?i+1:0);
    cx.notify();
  }
  link(url,cx) {
    if(/^https?:\/\//i.test(url)){cx.open_url(url);return;}
    const target=localLink(this.entries,this.index,url);
    if(target>=0){
      const hash=url.split("#")[1]||"";
      let anchor=hash;
      try{anchor=decodeURIComponent(hash);}catch{}
      this.pick(target,cx,anchor);
    }else notify({ title:"Wayfinder",body:"This link is outside the current map.",level:"info" });
  }
  toolbar(t) {
    const narrow=this.width<900, small=this.width<640, here=this.entries[this.index];
    const tool = (id,name,label,act,active=true) => {
      const el=h_flex().size(30).rounded(6).flex_none().items_center().justify_center()
        .child(icon(name,17,active?t.muted:alpha(t.muted,"60")));
      return active?button(el.hover(h=>h.bg(t.hover)),id,label,act):el;
    };
    const bar=h_flex().h(56).flex_none().min_w(0).items_center().gap(9).px(small?12:21)
      .border_b(1).border_color(t.border).bg(t.surface);
    if(narrow)bar.child(tool("menu","panel-right","Browse tickets",cx=>{this.menu=!this.menu;cx.notify();}));
    bar.child(icon("wayfinder",19,violet));
    if(!small)bar.child(weight(letter("Wayfinder",14)).flex_none()).child(icon("chevron-right",14,t.dim));
    bar.child(letter(this.entries[0].name,14).truncate().text_color(t.muted));
    if(!small&&here.no&&this.index>0)
      bar.child(icon("chevron-right",14,t.dim)).child(letter(here.no,13).flex_none().font_family("Menlo").text_color(t.muted));
    bar.child(spacer());
    bar.child(tool("prev","chevron-left","Previous document",cx=>this.pick(this.index-1,cx),this.index>0))
      .child(tool("next","chevron-right","Next ticket",cx=>this.pick(this.index+1,cx),this.index+1<this.entries.length));
    if(!small)bar.child(button(h_flex().flex_none().rounded(6).px(9).h(30).gap(6).items_center().hover(h=>h.bg(t.hover))
      .child(icon("open",15,t.muted)).child(letter("Open as tab",13).text_color(t.muted)), "tab","Open as a separate tab",()=>{
        closeOverlay(this.overlay);
        run("tab.new",{name:here.name,mod:"wayfinder-doc",props:{path:here.path,title:here.name}});
      }));
    return bar.child(div().flex_none().h(17).w(1).bg(t.border).mx(3))
      .child(tool("close","x","Close Wayfinder (Esc)",()=>closeOverlay(this.overlay)));
  }
  navigation(t) {
    const n=this.entries.length-1,done=this.entries.filter(e=>e.state==="closed").length;
    const nav=v_flex().min_h(0).bg(t.queue||t.chrome).border_r(1).border_color(t.border)
      .when(this.width>=900,el=>el.w(Math.min(354,Math.max(252,Math.round(this.width*.214)))).flex_none())
      .when(this.width<900,el=>el.flex_1());
    const list=v_flex().id("wf-reader-nav").track_scroll(this.nav).overflow_y_scrollbar().flex_1().min_h(0).px(12).py(16).gap(3);
    this.entries.forEach((entry,i)=>{
      const selected=i===this.index;
      const item=v_flex().flex_none().min_w(0).rounded(8).px(12).py(i?10:12).gap(5)
        .when(selected,el=>el.bg(t.selected)).when(!selected,el=>el.hover(h=>h.bg(t.hover)));
      const meta=h_flex().gap(8).items_center().min_w(0)
        .child(icon(sign[entry.state],16,tone(t,entry.state)));
      if(i){
        meta.child(letter(entry.no||"Ticket",12).text_color(selected?t.accent:t.muted).font_family("Menlo"));
        if(entry.state==="blocked")meta.child(letter("Blocked",12).text_color(t.blocked));
        item.child(meta).child(weight(letter(entry.name,13.5).ml(24).line_height("20px").text_color(selected?t.accent:t.foreground),selected?600:500));
      }else item.child(meta.child(weight(letter("Map overview",14)).text_color(selected?t.accent:t.foreground)));
      const wrap=v_flex().flex_none();
      if(i===1)wrap.child(h_flex().items_center().gap(8).mt(19).mb(8).px(12)
        .child(weight(letter("Tickets",13))).child(letter(String(n),12).text_color(t.muted))
        .child(spacer()).child(letter(done+"/"+n+" decided",12).text_color(t.muted)));
      list.child(wrap.child(button(item,"open-"+i,word[entry.state]+" · "+entry.name,cx=>this.pick(i,cx)).aria_selected(selected)));
    });
    return nav.child(list);
  }
  heading(t,entry) {
    const row=h_flex().items_center().gap(9).flex_wrap().min_w(0);
    row.child(icon(sign[entry.state],17,tone(t,entry.state)))
      .child(weight(letter(word[entry.state],13.5)).text_color(tone(t,entry.state)));
    if(entry.no&&this.index>0)row.child(dot(t)).child(letter(entry.no,13).text_color(t.muted).font_family("Menlo"));
    if(entry.type)row.child(dot(t)).child(letter(caps(entry.type),13).text_color(t.muted));
    if(entry.assignee)row.child(dot(t)).child(letter(entry.assignee,13).text_color(t.muted));
    const big=this.width>=1200;
    return v_flex().gap(14).flex_none().min_w(0).child(row)
      .child(weight(letter(this.data?.title || entry.name,big?30:24).line_height(big?"39px":"32px"),700));
  }
  related(t,entry) {
    if(!this.index)return null;
    const groups=[
      ["Waiting for",e=>entry.waitsOn?.includes(e.id)],
      ["Unlocks",e=>e.waitsOn?.includes(entry.id)],
    ];
    const links=v_flex().flex_none().min_w(0).gap(12);
    let count=0;
    for(const [name,test] of groups){
      const linked=this.entries.filter(test);
      if(!linked.length)continue;
      links.child(weight(letter(name,13)));
      for(const row of linked){
        const index=this.entries.indexOf(row);
        links.child(button(h_flex().items_start().min_w(0).gap(7).rounded(6).hover(h=>h.bg(t.hover))
          .child(div().mt(2).flex_none().child(icon(sign[row.state],14,tone(t,row.state))))
          .child(letter((row.no?row.no+"  ":"")+row.name,13).flex_1().line_height("19px").text_color(t.muted)),
          "related-"+count++,row.name,cx=>this.pick(index,cx)));
      }
    }
    return count?links:null;
  }
  outline(t,entry) {
    const links=this.related(t,entry);
    const headings=this.data.sections.filter(s=>s.heading);
    if(!links&&headings.length<2)return null;
    const side=v_flex().id("wf-reader-outline").w(244).flex_none().min_h(0).px(12).py(53).gap(16).overflow_y_scrollbar();
    if(headings.length>1){
      side.child(weight(letter("On this page",13)));
      const list=v_flex().border_l(1).border_color(t.border).gap(3);
      this.data.sections.forEach((s,i)=>{
        if(!s.heading)return;
        list.child(button(letter(s.heading,13).pl(s.depth>2?25:14).pr(3).py(5).line_height("19px").text_color(t.muted)
          .hover(h=>h.text_color(t.accent)), "heading-"+i, "Jump to "+s.heading,
          cx=>{this.body.scroll_to_item(i+1);cx.notify();}));
      });
      side.child(list);
      if(links)side.child(div().h(1).bg(t.border).my(7));
    }
    if(links)side.child(links);
    return side;
  }
  article(t) {
    const entry=this.entries[this.index];
    const wide=this.width>=1520;
    const pad=this.width<730?22:this.width<1150?36:50;
    const col=v_flex().id("reader-content-"+this.index).flex_1().min_h(0).min_w(0)
      .max_w(990).px(pad).pt(this.width<950?29:49).pb(70).gap(28)
      .track_scroll(this.body).overflow_y_scrollbar();
    const group=h_flex().flex_1().min_w(0).min_h(0).justify_center().items_stretch().gap(wide?38:0);
    if(this.error){
      col.child(weight(letter("Can’t open this document",20))).child(letter(this.error,15).text_color(t.muted));
      col.child(button(letter("Try again",14).text_color(t.accent),"retry","Try again",cx=>this.load(cx)));
      return group.child(col);
    }
    const head=this.heading(t,entry);
    if(!wide){
      const related=this.related(t,entry);
      if(related)head.child(related);
    }
    col.child(head);
    if(!this.data){
      // Keep the title in place while the body arrives, even on a cold read.
      group.child(col);
      if(wide)group.child(div().w(244).flex_none());
      return group;
    }
    if(!this.data.sections.length)col.child(letter("This document has no body yet.",14).text_color(t.dim));
    this.data.sections.forEach((section,i)=>{
      const part=v_flex().min_w(0).flex_none().gap(10);
      if(section.heading){
        const secondary=section.depth===3;
        part.child(weight(letter(section.heading,secondary?17:20).line_height(secondary?"24px":"28px"),650));
      }
      if(section.md){
        part.child(div().min_w(0).text_size(16).line_height("26px").text_color(t.foreground)
          .child(TextView.markdown("wf-md-"+this.index+"-"+i,section.md)
            .scrollable(false).selectable(true).raw_html(false).text_size(16).line_height("26px")
            .on_link_click((url,cx)=>this.link(url,cx))));
      }
      col.child(part);
    });
    group.child(col);
    if(wide){
      const outline=this.outline(t,entry);
      if(outline)group.child(outline);
    }
    return group;
  }
  render(){
    const t=theme();
    const columns=h_flex().flex_1().min_h(0).min_w(0).items_stretch();
    if(this.width>=900||this.menu)columns.child(this.navigation(t));
    if(this.width>=900||!this.menu)columns.child(this.article(t));
    // Bring in the surface ahead of the labels so terminal text never shines through the document.
    const content=v_flex().id("reader-pages").size_full().min_h(0)
      .opacity(this.shown?1:0).transition("opacity",fade)
      .child(this.toolbar(t)).child(columns);
    const card=v_flex().id("wayfinder-reader").absolute().left(0).size_full().rounded(16).overflow_hidden()
      .top(this.shown?0:8).opacity(this.shown?1:0.88)
      .transition("top",lift).transition("opacity",fade)
      .shadow_lg().border(1).border_color(t.border).bg(t.surface).text_color(t.foreground)
      .on_size_change((box,cx)=>{
        const w=Math.round(box.width/(settings()?.zoom || 1));
        if(this.width!==w){this.width=w;cx.notify();}
      })
      .track_focus(this.keys)
      .on_key_down((e,cx)=>{
        if(e.keystroke==="escape")closeOverlay(this.overlay);
        else if(e.keystroke==="left")this.pick(this.index-1,cx);
        else if(e.keystroke==="right")this.pick(this.index+1,cx);
        else return;
        cx.stop_propagation();
      })
      .child(content);
    return div().relative().size_full().child(card);
  }
}
