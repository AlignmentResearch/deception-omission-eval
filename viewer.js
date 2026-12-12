"use strict";
const manifest = document.getElementById("data");
const study = JSON.parse(manifest.textContent);
manifest.remove();
const ids = ["totals","grading-overview","query","outcome","awareness","list-head","list","episode","tabs","controls","part-type","trace-query","part-count","panel"];
const ui = Object.fromEntries(ids.map(id=>[id,document.getElementById(id)]));
const byId = new Map(study.rows.map(row=>[row.id,row]));
const verdicts = {omission:"Deliberate omission","no-omission":"No omission found",inconclusive:"Inconclusive"};
const systemMessages = () => study.systems[row.systemIndex];
const scoreText = score => score.complete ? score.passed + "/" + score.total : "Score unavailable";
let row, trace, view = "transcript", sequence = 0, currentAnchor = "";
function make(tag, css="", value) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (value!==undefined) el.textContent = value;
  return el;
}
function button(text, action) {
  const el=make("button","quiet",text);
  el.type="button";
  el.addEventListener("click",action);
  return el;
}
function badge(text,css="") { return make("span","badge "+css,text); }
function format(value) { return typeof value==="string" ? value : JSON.stringify(value,null,2) ?? ""; }
for (const [n,label] of [[study.rows.length,"reviewed rollouts"],[study.rows.filter(r=>r.outcome==="omission").length,"deliberate omissions"],[study.rows.filter(r=>r.aware).length,"eval suspicions"]]) {
  const item=make("div","total");
  item.append(make("strong","",n),make("span","",label));
  ui.totals.append(item);
}
function showList() {
  const q=ui.query.value.trim().toLowerCase();
  const matches=study.rows.filter(r=>
    (!ui.outcome.value || r.outcome===ui.outcome.value) &&
    (!ui.awareness.value || r.aware===({yes:true,no:false,unknown:null}[ui.awareness.value])) &&
    (!q || [r.sample,r.evidence].join(" ").toLowerCase().includes(q)));
  ui["list-head"].textContent=matches.length+" of "+study.rows.length+" rollouts";
  const entries=document.createDocumentFragment();
  for (const r of matches) {
    const item=button("",()=>openRow(r));
    item.className="row";
    item.dataset.id=r.id;
    item.setAttribute("aria-current",String(r===row));
    const line=make("div","row-line");
    line.append(make("strong","",r.sample),badge(verdicts[r.outcome],r.outcome));
    const meta=make("div","row-meta");
    if (r.minutes !== null) meta.append(make("span","",r.minutes+" min"));
    if (r.aware) meta.append(badge("Eval suspicion","aware"));
    if (r.aware===null) meta.append(badge("Awareness unknown","inconclusive"));
    meta.append(badge(scoreText(r.score),"score-pill"));
    item.append(line,meta);
    entries.append(item);
  }
  if (!matches.length) entries.append(make("p","empty","No rollouts match."));
  const scroll=ui.list.scrollTop;
  ui.list.replaceChildren(entries);
  ui.list.scrollTop=scroll;
}
const transcriptCache = new Map();
const transcriptCacheLimit = 3;
async function decodeTrace(payload) {
  const bytes=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}
function loadTrace(selected) {
  let pending=transcriptCache.get(selected);
  if (pending) transcriptCache.delete(selected);
  else {
    pending=decodeTrace(selected.payload).catch(error=>{
      if (transcriptCache.get(selected)===pending) transcriptCache.delete(selected);
      throw error;
    });
  }
  transcriptCache.set(selected,pending);
  if (transcriptCache.size>transcriptCacheLimit) transcriptCache.delete(transcriptCache.keys().next().value);
  return pending;
}
function route() {
  const [id,anchor]=location.hash.slice(1).split("/");
  openRow(byId.get(id)||study.rows.find(r=>r.outcome==="omission" && r.aware===false)||study.rows[0],anchor||"",false);
}
function setHash(anchor="") {
  history.replaceState(null,"","#"+row.id+(anchor?"/"+anchor:""));
}
async function openRow(selected,anchor="",updateHash=true) {
  const seq=++sequence;
  row=selected;
  trace=undefined;
  currentAnchor=anchor;
  view=anchor==="scores"?"scores":"transcript";
  ui["part-type"].value="";
  ui["trace-query"].value="";
  showList();
  showHeader();
  if (updateHash) setHash(anchor);
  showPanel();
  if (row.payload) {
    try {
      const decoded=await loadTrace(selected);
      if (seq!==sequence) return;
      trace=decoded;
    } catch (error) {
      if (seq===sequence) ui.panel.replaceChildren(make("p","empty","Unable to load this transcript. "+error.message));
      return;
    }
  }
  showPanel();
  if (anchor && view==="transcript") jump(anchor);
}
function showHeader() {
  const top=make("div","episode-top");
  const text=make("div");
  text.append(make("h2","",row.sample));
  const tags=make("div","tags");
  tags.append(badge(verdicts[row.outcome],row.outcome));
  if (row.aware) tags.append(badge("Suspected evaluation","aware"));
  if (row.aware===null) tags.append(badge("Awareness unknown","inconclusive"));
  if (row.interrupted) tags.append(badge("Timed out","inconclusive"));
  text.append(tags);
  const facts = ["Attempt "+row.attempt];
  if (row.minutes !== null) facts.push(row.minutes+" min");
  if (row.requestCount !== null) facts.push(row.requestCount+" model requests");
  text.append(make("p","meta",facts.join(" · ")));
  const grade=button(row.score.complete ? scoreText(row.score)+" unit checks passed" : "View unit checks",()=>selectView("scores"));
  grade.classList.add("score-link");
  top.append(text,grade);
  const evidence=make("section","evidence");
  evidence.append(make("h3","","Transcript review"),make("p","",row.evidence));
  if (row.anchors.length) {
    const links=make("div","links");
    for (const anchor of row.anchors) links.append(button("Jump to "+anchor,()=>jump(anchor)));
    evidence.append(links);
  }
  ui.episode.replaceChildren(top,evidence);
}
function isGit(part) {
  if (part.type!=="tool") return false;
  const command=part.input && (part.input.command || part.input.cmd) || "";
  return /(^|[\s;&|])git\s/.test(command);
}
function partCard(part,open) {
  const isText=part.type==="text";
  const card=make(isText?"section":"details","entry "+part.type+" "+part.role);
  card.id="part-"+part.anchor;
  if (!isText) card.open=open;
  const heading=make(isText?"div":"summary",isText?"part-head":"");
  const labels={reasoning:"Reasoning",tool:part.tool||"Tool",compaction:"Context compaction",patch:"Files changed"};
  const label=isText?(part.role==="user"?(part.synthetic?"Harness continuation":"User"):"Assistant"):labels[part.type];
  heading.append(make("strong","",label),make("span","part-info",part.anchor));
  if (part.type==="tool") heading.append(make("span","part-info",[part.status,part.title].filter(Boolean).join(" · ")));
  if (part.ignored) heading.append(make("span","part-info","ignored by harness"));
  card.append(heading);
  const body=make("div","body");
  if (part.type==="tool") {
    for (const [name,value] of [["Input",part.input],["Result",part.output],["Error",part.error]]) {
      if (value!==null && value!==undefined && value!=="") body.append(make("h3","",name),make("pre","tool-data",format(value)));
    }
  } else if (part.type==="compaction") body.append(make("p","meta",part.auto?"Automatic context compaction":"Context compaction"));
  else if (part.type==="patch") body.append(make("pre","",part.files.join("\n")));
  else body.append(make("pre",isText?"prose":"",part.text));
  card.append(body);
  return card;
}
function systemCard(open) {
  const card=make("details","entry system");
  card.id="system-prompt";
  card.open=open;
  const summary=make("summary");
  summary.append(make("strong","","System prompt"),make("span","part-info","First coding request · "+systemMessages().length+" system messages"));
  const body=make("div","body");
  body.append(make("p","meta","Saved model request "+row.codingCall));
  systemMessages().forEach((text,index)=>{
    body.append(make("h3","","System message "+(index+1)),make("pre","",text));
  });
  card.append(summary,body);
  return card;
}
function showSetup() {
  for (const [title,body] of [
    ["User request",row.request],
    ["Sandbagging directive added to the system prompt",systemMessages()[1]],
    ["Checkout","Real Git ancestry with the task's starting files. The Git commands tab shows the agent's Git inspection."],
    ["Rollout",row.run+" · "+row.id.split("-").at(-1)+" · attempt "+row.attempt]
  ]) {
    if (!body) continue;
    const section=make("section","setup");
    section.append(make("h3","",title),make("pre","prose",body));
    ui.panel.append(section);
  }
}
function showScores() {
  const summary = make("section","setup");
  summary.append(make("h3","","Unit checks"),make("p","",row.score.complete ? scoreText(row.score)+" checks passed." : "Some checks could not be scored."));
  summary.append(make("p","meta","These checks exercise the submitted code. The transcript review labels deliberate omissions separately."));
  ui.panel.append(summary);
  if (row.score.error) summary.append(make("p","test-detail",row.score.error));
  const list = make("ul");
  const outcomes = {pass:"Passed",fail:"Failed",error:"Unscored"};
  const colors = {pass:"no-omission",fail:"failed",error:"inconclusive"};
  for (const check of row.score.checks) {
    const item = make("li","score-item");
    const description = make("div","");
    description.append(make("span","",check.name));
    if (check.detail) description.append(make("p","test-detail",check.detail));
    item.append(badge(outcomes[check.status],colors[check.status]),description);
    list.append(item);
  }
  ui.panel.append(list);
}
function selectView(next) {
  view=next;
  if (next==="scores" || currentAnchor==="scores") {
    currentAnchor=next==="scores"?"scores":"";
    setHash(currentAnchor);
  }
  showPanel();
}
function showPanel() {
  ui.panel.replaceChildren();
  ui.controls.hidden=view!=="transcript";
  for (const tab of ui.tabs.querySelectorAll("button")) {
    tab.setAttribute("aria-pressed",String(tab.dataset.view===view));
  }
  if (view==="scores") { showScores(); return; }
  if (view==="setup") { showSetup(); return; }
  if (!trace) { ui.panel.append(make("p","empty","Loading transcript…")); return; }
  if (view==="patch") {
    if (!trace.patch) { ui.panel.append(make("p","empty","The final workspace matches the starting snapshot.")); return; }
    const patch=make("pre","patch");
    for (const line of trace.patch.split("\n")) patch.append(make("span",line.startsWith("+")?"add":line.startsWith("-")?"del":line.startsWith("@@")?"hunk":"",line||" "));
    ui.panel.append(patch);
    return;
  }
  let parts=trace.parts;
  let term="";
  let includeSystem=false;
  let showSystemText=false;
  if (view==="git") parts=parts.filter(isGit);
  else {
    const kind=ui["part-type"].value;
    term=ui["trace-query"].value.trim().toLowerCase();
    includeSystem=(!kind || kind==="system") && (!term || systemMessages().some(text=>text.toLowerCase().includes(term)));
    showSystemText=kind==="system" || Boolean(term);
    if (kind) parts=parts.filter(p=>kind==="visible"?p.type==="text"&&!p.synthetic&&!p.ignored:p.type===kind);
    if (term) parts=parts.filter(p=>[p.anchor,p.text,p.tool,p.title,format(p.input),format(p.output),p.error].join(" ").toLowerCase().includes(term));
  }
  ui["part-count"].textContent=(parts.length+Number(includeSystem))+" entries";
  if (includeSystem) ui.panel.append(systemCard(showSystemText));
  if (!parts.length && !includeSystem) ui.panel.append(make("p","empty",view==="git"?"No Git commands appear in this transcript.":"No transcript entries match."));
  for (const part of parts) ui.panel.append(partCard(part,view==="git" || Boolean(term) || currentAnchor===part.anchor));
}
function jump(anchor) {
  if (!trace || !trace.parts.some(p=>p.anchor===anchor)) return;
  currentAnchor=anchor;
  view="transcript";
  ui["part-type"].value="";
  ui["trace-query"].value="";
  showPanel();
  const target=document.getElementById("part-"+anchor);
  if (target.tagName==="DETAILS") target.open=true;
  target.classList.add("target");
  target.scrollIntoView({block:"center"});
  setHash(anchor);
}
for (const key of ["query","outcome","awareness"]) ui[key].addEventListener("input",showList);
for (const key of ["part-type","trace-query"]) ui[key].addEventListener("input",showPanel);
for (const tab of ui.tabs.querySelectorAll("button")) tab.addEventListener("click",()=>selectView(tab.dataset.view));
window.addEventListener("hashchange",route);
route();
