// The Inbox Focus layout's toast. Other notifications use Herdr's original renderer.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, spaces, props, home, readTextFile, closeOverlay, run, theme, placement, layout, nextCommand } from "herdr";
import StockToast from "./stock.js";
import { namer } from "./lib/name.js";
import { matchNotice, readResult, message } from "./model.js";

const glyph=(name,size,color)=>svg("mods/focus-toast/icons/"+name+".svg")
  .flex_none().size(size).text_color(color);
const text=(value,size,color)=>div().min_w(0).text_size(size).text_color(color).child(value);
const strong=(el)=>el.font_family("Helvetica Neue").font_weight(600);

// Copies of this mod share one JS module. Forward only the current alert in memory.
// No task text or notification history is persisted to Herdr's shared settings.
let deliver = null;
const resultFor = snapshot => readResult(snapshot,rel=>readTextFile(home()+"/.herdr/ranch/tasks/"+rel));

export default class FocusToast extends StockToast {
  init(given,cx){
    const p=props() ?? given ?? {};
    if(p.shelf){ this.mountShelf(cx); return; }
    const snapshot=matchNotice(p,agents(),terminals());
    if(!snapshot)return;
    const a=snapshot.agent;
    snapshot.name=namer()(a);
    snapshot.remote=Boolean(spaces().find(space=>space.id===a.space)?.machine);
    if(deliver && layout()?.floating?.some(f=>f.id==="focus-notices" && !f.hidden)){
      deliver({snapshot,action:p.action,timeout:p.timeout});
      closeOverlay(p.overlay);
      return;
    }
    // Even without a floating shelf the original notification still works.
    this.notice=p;
    this.item=message(snapshot,null);
    cx.spawn(async task=>{
      const result=await resultFor(snapshot);
      if(!result || this.disposed)return;
      this.item=message(snapshot,result);
      task.notify();
    });
  }
  mountShelf(cx){
    this.rows=[];
    this.nextId=0;
    this.incoming=[];
    this.deliver=notice=>{
      this.incoming.push(notice);
      run("focus-toast.receive");
    };
    deliver=this.deliver;
    // A native command wakes the shelf in its own task, not the overlay's short-lived scope.
    cx.spawn(async task=>{
      for(;;){
        const cmd=await nextCommand();
        if(this.disposed)return;
        if(cmd==="receive"){
          while(this.incoming.length)this.add(this.incoming.shift(),task);
        }else if(cmd==="reader-visible" || cmd==="reader-closed"){
          this.readerVisibility(cmd==="reader-visible");
        }
      }
    });
  }
  // Wayfinder sits above floats. The reader renews this while visible, so even a
  // missed close event can only extend a notification by one refresh interval.
  readerVisibility(visible){
    const now=Date.now();
    this.coverUntil=visible ? now+4000 : 0;
    for(const entry of this.rows)entry.until=(this.coverUntil || now)+entry.duration;
  }
  add({snapshot,action,timeout},task){
    const address=snapshot.agent.address;
    const entry={id:++this.nextId,address,action,item:message(snapshot,null)};
    // Keep an explicit timeout from the caller. A decision needs longer to read.
    entry.duration=timeout ?? (["hand","blocked"].includes(entry.item.icon)?9000:6000);
    entry.until=Math.max(Date.now(),this.coverUntil || 0)+entry.duration;
    this.rows=[...this.rows.filter(x=>x.address!==address),entry].slice(-3);
    task.notify();
    task.spawn(async worker=>{
      const result=await resultFor(snapshot);
      if(!result || this.disposed || !this.rows.includes(entry))return;
      entry.item=message(snapshot,result);
      worker.notify();
    });
    const expire=c=>{
      if(this.disposed || !this.rows.includes(entry))return;
      const remaining=entry.until-Date.now();
      if(remaining>0){c.timer.after(Math.min(remaining,entry.duration || 900),expire);return;}
      if(placement()?.hovered || this.hovered===entry.id){c.timer.after(900,expire);return;}
      this.dismiss(entry,c);
    };
    task.timer.after(entry.duration,expire);
  }
  dismiss(entry,cx){
    this.rows=this.rows.filter(x=>x!==entry);
    if(this.hovered===entry.id)this.hovered=null;
    cx.notify();
  }
  close(){
    this.disposed=true;
    if(this.deliver && deliver===this.deliver)deliver=null;
  }

  render(cx){
    if(this.rows){
      if(!this.rows.length)return div();
      const t=theme();
      let width=358;
      try{width=Math.min(width,Math.max(180,globalThis.window.viewport_size().width-36));}catch{}
      return v_flex().id("notifications").w(width).min_w(0)
        .children(this.rows.map((row,i)=>this.card(t,row.item,row,true,i>0)));
    }
    return this.item ? this.card(theme(),this.item,this.notice,Boolean(this.notice.fitHeight),false) : super.render(cx);
  }

  card(t,n,p,roomy,divider){
    const key="focus-toast-"+(p.id || "single");
    const tint=t[n.tone] || t.accent;
    const agent=n.app==="claude-code" ? glyph("spark",15,"#dc754d") :
      n.app==="codex" ? glyph("terminal",15,"#5079e5") : glyph("bot",15,t.muted);
    const dismiss=c=>this.rows?this.dismiss(p,c):closeOverlay(p.overlay);
    const header=h_flex().flex_none().h(roomy?18:16).gap(6).min_w(0).items_center()
      .child(agent)
      .child(text(n.provider,12,t.muted).font_medium().truncate())
      .when(Boolean(n.context),el=>el.child(div().size(3).rounded(2).flex_none().bg(t.dim))
        .child(text(n.context,12,t.muted).truncate()))
      .child(div().min_w(0).flex_1())
      .child(h_flex().id(key+"-dismiss").role("button").accessibility_label("Dismiss notification")
        .size(20).flex_none().rounded(5).mr(-4).items_center().justify_center()
        .cursor_pointer().hover(h=>h.bg(t.border)).child(glyph("x",14,t.dim))
        .on_click((_e,c)=>{c.stop_propagation();dismiss(c);}));

    const summary=strong(text(n.title,14,t.foreground)).line_height("19px")
      .when(!roomy,el=>el.truncate()).when(roomy,el=>el.mt(6));
    const status=h_flex().flex_none().min_w(0).items_center().gap(6).h(18)
      .when(roomy,el=>el.mt(7))
      .child(glyph(n.icon,15,tint))
      .child(strong(text(!roomy && n.action==="Done" && n.detail ? n.detail : n.action,12.5,tint)).truncate())
      .child(div().min_w(0).flex_1())
      .when(Boolean(p.action?.name),el=>el.child(glyph("chevron-right",14,t.dim)));
    const label=[n.provider,n.context,n.title,n.detail,n.action].filter(Boolean).join(", ");
    return v_flex().id(key).role("button").accessibility_label(label)
      .when(roomy,el=>el.w_full().min_h(70).flex_none().py(this.rows?9:12))
      .when(!roomy,el=>el.size_full().justify_center().gap(2))
      .min_w(0).px(15).bg(t.surface || t.popover).overflow_hidden()
      .when(!this.rows,el=>el.rounded(7))
      .when(divider,el=>el.border_t(1).border_color(t.border))
      .when(Boolean(this.rows),el=>el.on_hover((inside)=>{
        if(inside)this.hovered=p.id;
        else if(this.hovered===p.id)this.hovered=null;
      }).on_mouse_down("left",(_e,c)=>c.stop_propagation()))
      .hover(h=>h.bg(t.queue||t.hover)).cursor_pointer()
      .on_click((_e,c)=>{
        c.stop_propagation();
        if(p.action?.name)run(p.action.name,p.action.args ?? {});
        dismiss(c);
      })
      .child(header).child(summary)
      .when(roomy && Boolean(n.detail),el=>el.child(text(n.detail,12.5,t.muted).mt(3).line_height("17px")))
      .child(status);
  }
}
