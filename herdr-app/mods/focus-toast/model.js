// From the notification's own destination. The currently focused tab can belong to a different project.
import { storeCandidates, listVisible, parseStore, withPointerIdentity } from "./lib/tasks.js";

const compact = x => typeof x === "string" ? x.replace(/\s+/g," ").trim() : "";
const useful = x => /^(none|n\/a|nothing|no next step)[.!]?$/i.test(compact(x)) ? "" : compact(x);
const same = (a,b) => compact(a).toLowerCase() === compact(b).toLowerCase();
const shorter = (s,max) => {
  const words = compact(s);
  if (words.length <= max) return words;
  const cut = words.lastIndexOf(" ",max);
  return words.slice(0,cut > max*0.68 ? cut : max-1).replace(/[\s,.;:–—-]+$/,"")+"…";
};

// Keep the system notification for ordinary app alerts, including errors and machine login prompts.
export function matchNotice(p,agents,terminals) {
  const title=compact(p.title);
  if (p.level === "error" || /needs login; run hc machine login/.test(p.body || "")) return null;
  const finished=/\b(finished|completed|is done|has finished)[.!]?$/i.test(title);
  const needs=/\b(needs (?:you|input|your (?:input|attention|approval)|permission|approval)|waiting for (?:you|input|approval)|requires (?:input|approval|permission))[.!]?$/i.test(title);
  if(!finished && !needs) return null;
  const args=p.action?.args || {};
  const address=args.terminal || args.address || args.agent;
  const byAddress=new Map(terminals.map(k=>[k.address,k]));
  const candidates=agents.filter(a=>{
    if(address) return a.address===address;
    if(args.pane) return a.pane===args.pane;
    if(args.tab) return a.tab===args.tab;
    const k=byAddress.get(a.address);
    const location=compact(p.body);
    return location && (same(k?.labels?.where,location) || same(a.space_name+" / "+a.tab_index,location));
  }).filter(a=>{
    // Two panes may share a tab name. Never substitute a different program in that tab.
    const name=a.program?.name;
    return !name || title.toLowerCase().startsWith(name.toLowerCase()+" ") ||
      (a.app==="claude-code" && /^Claude /i.test(title)) ||
      (p.action?.name==="agent.focus" && Boolean(address));
  });
  if(candidates.length!==1) return null;
  const agent=candidates[0], k=byAddress.get(agent.address);
  return {agent,terminal:k,needs};
}

// Same pointer resolution and terminal identity check as the Stacked details panel.
// No terminal transcripts, prompts or raw tool output are used for notifications.
export async function readResult(snapshot,read) {
  const {agent:a,terminal:k}=snapshot;
  if (!k || !a.address || a.address.includes("/") || snapshot.remote) return null;
  const [file,legacy]=storeCandidates(a.address);
  if(!file) return null;
  try {
    let source=await read(file);
    if(source==null)source=await read(legacy);
    if(source==null)return null;
    const [sessionFile]=storeCandidates(a.address,source,a.title);
    const parsed=sessionFile ? withPointerIdentity(parseStore(await read(sessionFile)),source) : parseStore(source);
    if(!listVisible(parsed,{state:k.state,startedAt:k.created_ms,app:a.app}))return null;
    const data=parsed.store.session;
    if(!data)return null;
    const outcome=data.outcome;
    // Status changes are timestamped by the same machine as its local Ranch store.
    const at=a.since || k.status_ms || data.activity?.at;
    const stale=outcome && at && outcome.at && Math.abs(outcome.at-at)>180000;
    return {title:data.title,project:data.project,outcome:stale ? null : outcome,stale};
  }catch{return null;}
}

export function message(snapshot,store) {
  const {agent:a,terminal:k,name,needs}=snapshot;
  const labels=k?.labels || {};
  const program=a.program?.name || a.app || "Agent";
  const provider=a.app==="claude-code"?"Claude":program;
  const project=compact(labels["ranch.project"] || store?.project);
  const location=(project && !/^general$/i.test(project) ? project : compact(a.space_name)) || project;
  const fullTitle=(name && !same(name,program) && name!==a.address && name!=="shell" ? name : "") ||
    compact(store?.title) || compact(a.pane_name) || compact(a.tab_name) || location || program;
  const suffix=" | "+location;
  const title=location && fullTitle.endsWith(suffix) ? fullTitle.slice(0,-suffix.length) : fullTitle;
  const context=location && !same(location,title) && !same(location,provider) ? location : "";
  const live=k?.report?.state===k?.status ? k?.report : null;
  const reported=store?.outcome;
  // Once Ranch reports an outcome, never fill its missing fields from an older turn.
  const useLabels=!reported && !store?.stale;
  const outcome=reported?.state || (useLabels && labels["ranch.outcome"]);
  const blocker=useful(reported?.blocker || (useLabels && labels["ranch.blocker"]));
  const cue=useful(reported?.cue || (useLabels && labels["ranch.cue"]));
  const question=needs || k?.status==="blocked";
  const intent=question?"input":outcome || "done";
  let detail=compact(reported?.text), action,icon,tone;
  if(intent==="input"){
    icon="hand";tone="inputColor";
    const hint=(outcome==="input" && blocker) || (live?.kind==="permission" ? "Approval requested" :
      live?.kind==="question" ? "Question to answer":"");
    action=hint&&!/^needs you$/i.test(hint)?"Needs you · "+hint:"Needs you";
    if(outcome!=="input")detail="";
  }else if(intent==="blocked"){
    icon="blocked";tone="blocked";
    action=!blocker?"Blocked":/^(blocked|waiting|awaiting)\b/i.test(blocker)?blocker:"Blocked by "+blocker;
  }else if(intent==="pending"){
    icon="clock";tone="working";
    action=cue?"Next · "+cue:"More to do";
  }else{
    icon="circle-check";tone="done";
    action=cue?"Done · "+cue:"Done";
  }
  if(same(detail,title)||same(detail,action)||same(detail,cue)||same(detail,blocker))detail="";
  return {provider,context,app:a.app,title:shorter(title,80),detail:shorter(detail,122),action,icon,tone};
}
