/* Launch list (Jan 1, 2027): messages from PlateBy, disputes, the sales file, blocking a number, and where the driver finished. */
"use strict";
const EX={note:null,disputes:null,at:0,busy:false};
const exNice=iso=>new Date(iso).toLocaleDateString("en-CA",{month:"short",day:"numeric"});
async function extrasLoad(){
  if(EX.busy||!S.role||S.role==="staff"||Date.now()-EX.at<300000)return;
  EX.busy=true;
  try{const[n,d]=await Promise.all([CD.notice(),S.role==="owner"?CD.disputes():[]]);const was=JSON.stringify([EX.note,EX.disputes]);
    EX.note=n;EX.disputes=d||[];EX.at=Date.now();
    if(JSON.stringify([n,EX.disputes])!==was&&S.screen==="app"&&!document.querySelector("#sheet .sheet")&&!document.querySelector(".takeover"))render();}
  catch(e){EX.at=Date.now()-240000;}
  EX.busy=false;
}
setInterval(extrasLoad,20000);
const openDisputes=()=>(EX.disputes||[]).filter(d=>/needs_response|under_review/.test(d.status||""));
const needAnswer=()=>openDisputes().filter(d=>/needs_response/.test(d.status));
/* A message from PlateBy goes away on this device once the owner closes it. A new message shows again. */
const NOTES_SHUT="cd-v2-closed-notes",noteClosed=t=>{try{return JSON.parse(localStorage.getItem(NOTES_SHUT)||"[]").includes(t);}catch(e){return false;}};
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-close-note]");if(!b)return;
  try{localStorage.setItem(NOTES_SHUT,JSON.stringify(JSON.parse(localStorage.getItem(NOTES_SHUT)||"[]").concat(b.dataset.closeNote).slice(-20)));}catch(x){}b.closest(".banner").remove();});
function extraBanners(){
  const n=EX.note||{},bar=(c,t,b)=>`<div class="banner banner-${c}" role="status"><span>${t}</span>${b||""}</div>`,a=needAnswer();
  return (n.why?bar("red",`<b>PlateBy stopped your page.</b> ${esc(n.why)}`):"")
    +(n.asked?bar("amber","<b>Not open yet.</b> PlateBy is checking your page. You get a message when customers can order."):"")
    +(S.role==="owner"&&S.nav==="settings"&&S.setPage!=="plan"&&(rest()||{}).status==="live"&&plan.d&&["none","ended"].includes(plan.d.state)?bar("amber","Choose your PlateBy plan.",`<button class="quiet" data-set-page="plan" type="button">Choose</button>`):"")
    +[n.note,n.notice].map(t=>S.role==="owner"&&t&&!noteClosed(t)?bar("amber",`<b>PlateBy:</b> ${esc(t)}`,`<button class="note-x" data-close-note="${esc(t)}" type="button" aria-label="Close this message">${icon("x")}</button>`):"").join("")
    +(S.role==="owner"&&a.length&&S.nav!=="money"?bar("red",a.length===1?`The bank is asking about order ${esc(a[0].order||"")}.`:`The bank is asking about ${a.length} orders.`,`<button class="quiet" data-nav="money" type="button">Look</button>`):"")
    +(S.role==="owner"&&S.nav==="settings"&&(rest()||{}).status==="live"&&!taxNumberKnown()&&S.setPage!=="details"?bar("amber","Add your GST/HST number, or say you are not registered.",`<button class="quiet" data-set-page="details" type="button">Add</button>`):"");
}
function taxNumberKnown(){const sh=cfg().shelf||{};return !!sh.gst_hst||sh.no_gst===true||sh.no_gst==="true";}
/* ---------- Money: disputes and the sales file ---------- */
const DISPUTE={needs_response:["Answer needed","red"],warning_needs_response:["Answer needed","red"],under_review:["Bank is deciding","amber"],warning_under_review:["Bank is deciding","amber"],won:["You keep the money","green"],warning_closed:["Closed","green"],lost:["Money went back","red"]};
function disputesCard(){const l=EX.disputes||[];if(S.role!=="owner"||!l.length)return"";
  return `<section class="disputes"><h2>Disputed payments</h2>${l.slice(0,10).map(d=>{const s=DISPUTE[d.status]||[d.status,"amber"];
    return `<div class="kv"><span><b>${esc(d.order||"Order")}</b>, ${money(d.amount_cents)}<br><span class="s">${esc(exNice(d.at))}${/needs_response/.test(d.status)&&d.deadline?`. Answer by ${esc(exNice(d.deadline))}`:""}</span></span><span class="badge ${s[1]}">${esc(s[0])}</span></div>`;}).join("")}
    <p class="hint">A customer told their bank they do not agree with a card payment. Gather the receipt, your messages and the delivery photo. The answer goes to the bank through your Stripe account.</p></section>`;}
const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
function salesSheet(){
  const now=new Date(),y=now.getFullYear(),m=now.getMonth(),sets=[["This month",new Date(y,m,1),now],["Last month",new Date(y,m-1,1),new Date(y,m,0)],["Last 3 months",new Date(y,m-3,1),new Date(y,m,0)],["Last year",new Date(y-1,0,1),new Date(y-1,11,31)]];
  openSheet(`<h2>Sales file</h2><p class="sub">Every finished order with its tax, for your accountant. It opens in Excel or Google Sheets.</p>
    <div class="chips">${sets.map(([l],i)=>`<button class="chip" data-range="${i}" type="button">${l}</button>`).join("")}</div>
    <div class="grid2"><div class="field"><label for="salesFrom">First day</label><input id="salesFrom" type="date" value="${ymd(sets[1][1])}"></div>
    <div class="field"><label for="salesTo">Last day</label><input id="salesTo" type="date" value="${ymd(sets[1][2])}"></div></div>
    <div id="sheetError"></div><button class="btn btn-p btn-block" id="salesGo" type="button">Download</button><button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"small");
  $("sheetClose").onclick=closeSheet;
  document.querySelectorAll("[data-range]").forEach(b=>b.onclick=()=>{const s=sets[+b.dataset.range];$("salesFrom").value=ymd(s[1]);$("salesTo").value=ymd(s[2]);});
  $("salesGo").onclick=async()=>{const b=$("salesGo"),f=$("salesFrom").value,t=$("salesTo").value;b.disabled=true;
    try{const rows=await CD.sales(f,t);if(!rows.length)throw new Error("No finished orders in these days.");
      saveFile(`sales-${f}-to-${t}.csv`,salesCsv(rows));closeSheet();toast(`${rows.length} ${rows.length===1?"order":"orders"} saved to your downloads.`);}
    catch(e){b.disabled=false;$("sheetError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
}
function salesCsv(rows){
  const d=c=>((c||0)/100).toFixed(2),sum=new Array(6).fill(0),cell=v=>{v=String(v==null?"":v);if(/^[=+\-@\t]/.test(v)&&!/^-?\d+(\.\d+)?$/.test(v))v="'"+v;return /[",\n]/.test(v)?`"${v.replace(/"/g,'""')}"`:v;};
  const word=(how,st)=>st==="delivered"||st==="handed_over"?(how==="pickup"?"Picked up":"Delivered"):"Cancelled";
  const body=rows.map(r=>{for(let i=0;i<6;i++)sum[i]+=r[4+i]||0;return[r[0],r[1],r[2],r[3]==="delivery"?"Delivery":"Pickup",...r.slice(4,10).map(d),word(r[3],r[10])];});
  return "\ufeff"+[["Date","Time","Order","Type","Food","Tax","Delivery fee","Tip","Total paid","Sent back","Status"],...body,["Total","","","",...sum.map(d),""]].map(r=>r.map(cell).join(",")).join("\r\n");
}
function saveFile(name,text){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/csv;charset=utf-8"}));a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);}
/* ---------- copy ----------
   Some browsers refuse the normal way and say nothing useful, so the old clipboard stayed and people pasted the wrong thing (Noor, Jan 1). */
async function copyText(text,said){
  let ok=false;try{await navigator.clipboard.writeText(text);ok=true;}catch(e){}
  if(!ok){const t=document.createElement("textarea"),was=document.activeElement;t.value=text;t.setAttribute("readonly","");t.style.cssText="position:fixed;top:0;left:0;opacity:0";document.body.appendChild(t);t.select();t.setSelectionRange(0,text.length);
    try{ok=document.execCommand("copy");}catch(e){}t.remove();if(was&&was.focus)was.focus({preventScroll:true});}
  if(ok)return toast(said);
  openSheet(`<h2>Not copied yet</h2><p>This browser does not let us copy. Press and hold the text, then tap Copy.</p><textarea class="code" readonly rows="4">${esc(text)}</textarea><button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"small");
  $("sheetClose").onclick=closeSheet;const a=document.querySelector("#sheet textarea");a.focus();a.select();
}
/* ---------- choose a plan before opening ---------- */
async function openOrPlan(){
  const m=membership(),b=$("openPageBtn")||$("planOpen");if(b){b.disabled=true;b.textContent="One moment…";}
  let d=null;try{d=await CD.plan(m.slug,"state");plan.d=d;}catch(e){/* the plan desk does not answer: opening still works */}
  if(b){b.disabled=false;b.textContent="Open for customers";}
  if(!d||!["none","ended"].includes(d.state))return openPageSheet();
  openSheet(`<h2>Choose your plan</h2><p class="sub">The last step before customers can order.</p>
    <p class="plan-price"><b>${oMoney(d.cents)}</b> a month</p>${d.trial_days&&d.state==="none"?`<p>First ${d.trial_days} days free. Cancel any time.</p>`:"<p>Cancel any time.</p>"}
    <ul class="plan-has">${PLAN_HAS.map(t=>`<li>${oIcon("tick")}<span>${t}</span></li>`).join("")}</ul>${d.live?"":`<p class="hint">Practice mode. No real money moves.</p>`}<div id="sheetError"></div>
    <button class="btn btn-p btn-block" id="planPick" type="button">${d.trial_days&&d.state==="none"?"Start my free month":"Start my plan"}</button><button class="btn btn-s btn-block" id="sheetClose" type="button">Not now</button>`,"small");
  $("sheetClose").onclick=closeSheet;
  $("planPick").onclick=async()=>{const p=$("planPick");p.disabled=true;p.textContent="Opening Stripe…";
    try{const r=await CD.plan(m.slug,"start");if(!r.url||!/^https:\/\/[a-z.]*stripe\.com\//.test(r.url))throw new Error("Stripe did not answer. Try again.");location.href=r.url;}
    catch(e){p.disabled=false;p.textContent="Try again";$("sheetError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
}
/* ---------- the logo from the restaurant's own website ---------- */
const LG={list:null,at:0,busy:false,url:"",said:""};
async function logoFind(url,quiet){
  url=String(url||"").trim();if(!url||LG.busy)return;LG.url=/^https?:/i.test(url)?url:"https://"+url;LG.busy=true;LG.said="";if(!quiet)render();
  try{LG.list=await CD.findLogos(LG.url);LG.at=0;if(!LG.list.length)LG.said="No logo found there. Add it yourself below.";}
  catch(e){LG.list=[];LG.said=e.message;}
  LG.busy=false;if(quiet)LG.said="";render();
}
/* Any shape is fitted whole into a square. A light logo made for a dark background gets a dark one. */
async function fitLogo(blob){
  const url=URL.createObjectURL(blob);
  try{const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error("That picture could not be read."));i.src=url;});
    const w=img.naturalWidth||600,h=img.naturalHeight||600,k=Math.min(1,900/Math.max(w,h))*(Math.max(w,h)<400?400/Math.max(w,h):1),a=document.createElement("canvas");a.width=Math.round(w*k);a.height=Math.round(h*k);
    const x=a.getContext("2d");x.drawImage(img,0,0,a.width,a.height);const p=x.getImageData(0,0,a.width,a.height).data;
    let l=a.width,t=a.height,r=-1,b=-1,sum=0,n=0,clear=0;
    for(let i=0;i<p.length;i+=4){const q=i/4,cx=q%a.width,cy=(q/a.width)|0;if(p[i+3]<40){clear++;continue;}if(cx<l)l=cx;if(cx>r)r=cx;if(cy<t)t=cy;if(cy>b)b=cy;sum+=.3*p[i]+.59*p[i+1]+.11*p[i+2];n++;}
    if(!n)throw new Error("That picture is empty.");
    const seeThrough=clear>p.length/4*.03,light=seeThrough&&sum/n>190,cw=r-l+1,ch=b-t+1,c=document.createElement("canvas");c.width=c.height=512;const y=c.getContext("2d");
    /* A full picture keeps its own edge colour around it. */
    y.fillStyle=seeThrough?(light?"#1c1510":"#ffffff"):`rgb(${p[0]},${p[1]},${p[2]})`;y.fillRect(0,0,512,512);
    const room=seeThrough?440:512,s=Math.min(room/cw,room/ch);y.imageSmoothingQuality="high";y.drawImage(a,l,t,cw,ch,(512-cw*s)/2,(512-ch*s)/2,cw*s,ch*s);
    return await new Promise(ok=>c.toBlob(ok,"image/png"));
  }finally{URL.revokeObjectURL(url);}
}
function logoAsk(){
  const u=LG.list&&LG.list[LG.at];if(!u||cfg().logo_url||S.role&&S.role!=="owner")return"";
  return `<div class="card logo-ask"><div class="row"><span class="logo-try"><img src="${esc(u)}" alt="Logo from your website" referrerpolicy="no-referrer"></span><span class="grow"><b>Is this your logo?</b><br><span class="hint">From your website.</span></span></div>
    <div class="btn-row"><button class="btn btn-s" id="logoNo" type="button" ${LG.busy?"disabled":""}>${LG.at<LG.list.length-1?"Show another":"No"}</button><button class="btn btn-p" id="logoYes" type="button" ${LG.busy?"disabled":""}>${LG.busy?"Saving…":"Use it"}</button></div></div>`;
}
function wireLogo(){
  if($("logoNo"))$("logoNo").onclick=()=>{if(LG.at<LG.list.length-1)LG.at++;else LG.list=null;render();};
  if($("logoYes"))$("logoYes").onclick=async()=>{const u=LG.list[LG.at];LG.busy=true;$("logoYes").disabled=true;$("logoYes").textContent="Saving…";
    try{const at=await CD.uploadImage(await fitLogo(await CD.copyLogo(u,LG.url)),"logo");await CD.updateRestaurantContent({logo_url:at});if(pageDraft)pageDraft.logo=at;LG.list=null;toast("Your logo is on your page.");}
    catch(e){toast(plain(e));}LG.busy=false;render();};
  if($("logoSite"))$("logoSite").onclick=()=>logoFind(knownSite());
  document.querySelectorAll(".logo-try img").forEach(i=>i.onerror=()=>{if(LG.at<LG.list.length-1)LG.at++;else LG.list=null;render();});
}
/* ---------- what the restaurant owes each delivery company ---------- */
let owedBusy=false;
function owedRows(from){const key=S.moneyRange+":"+from,o=EX.owed;
  if(!o||o.key!==key||Date.now()-o.at>120000){if(!owedBusy){owedBusy=true;CD.owed(new Date(from).toISOString()).then(l=>{EX.owed={key,at:Date.now(),l:l||[]};},()=>{EX.owed={key,at:Date.now(),l:[]};}).finally(()=>{owedBusy=false;if(S.screen==="app"&&S.nav==="money"&&!document.querySelector("#sheet .sheet"))render();});}
    if(!o||o.key!==key)return"";}
  return o.l.map(x=>`<div class="kv"><span>You owe <b>${esc(x.company)}</b><br><span class="s">${x.n} ${x.n===1?"delivery":"deliveries"}, ${money(x.fees)}${x.tips?` and ${money(x.tips)} in tips`:""}</span></span><span>${money(x.fees+x.tips)}</span></div>`).join("")+(o.l.length?`<p class="hint">You pay them directly. This is for the days picked above.</p>`:"");}
/* ---------- menu sections: shorter names and small ones that belong together ---------- */
const shareWord=(a,b)=>{const w=s=>String(s).toLowerCase().split(/[^a-z]+/).filter(x=>x.length>3);const y=new Set(w(b));return w(a).some(x=>y.has(x));};
function sectionTips(){
  const n=id=>menuItems().filter(i=>i.group_id===id).length,gs=menuGroups().filter(g=>n(g.id));let hide=[];try{hide=JSON.parse(localStorage.getItem("cd-v2-section-tips")||"[]");}catch(e){}
  for(let i=0;i<gs.length;i++)for(let j=i+1;j<gs.length;j++){const a=gs[i],b=gs[j],k="join:"+a.id+b.id;if(n(a.id)<=3&&n(b.id)<=3&&shareWord(a.name,b.name)&&!hide.includes(k)){const keep=a.name.length>=b.name.length?a:b,gone=keep===a?b:a;return{k,keep,gone,text:`<b>${esc(a.name)}</b> and <b>${esc(b.name)}</b> are both small. Put them together as ${esc(keep.name)}?`,yes:"Put together"};}}
  const long=gs.filter(g=>/ - |: /.test(g.name)&&g.name.length>18&&!hide.includes("short:"+g.id));
  if(long.length){const g=long[0],short=g.name.split(/ - |: /).slice(1).join(" ").trim();if(short.length>2&&!gs.some(x=>x.name.toLowerCase()===short.toLowerCase()))return{k:"short:"+g.id,g,short,text:`<b>${esc(g.name)}</b> is too long for the menu bar. Call it ${esc(short)}?`,yes:"Shorten"};}
  return null;
}
function sectionTip(){const t=S.role==="owner"?sectionTips():null;return t?`<div class="banner banner-amber sec-tip"><span>${t.text}</span><span class="tip-acts"><button class="quiet" id="secYes" type="button">${t.yes}</button><button class="quiet" id="secNo" type="button">No</button></span></div>`:"";}
function wireSectionTip(){const t=$("secYes")&&sectionTips();if(!t)return;
  $("secNo").onclick=()=>{try{const h=JSON.parse(localStorage.getItem("cd-v2-section-tips")||"[]");localStorage.setItem("cd-v2-section-tips",JSON.stringify(h.concat(t.k).slice(-60)));}catch(e){}render();};
  $("secYes").onclick=async()=>{const b=$("secYes");b.disabled=true;
    try{if(t.g)await CD.upsertMenuGroup({id:t.g.id,name:t.short,sort_order:t.g.sort_order,layout:t.g.layout});
      else for(const i of menuItems().filter(i=>i.group_id===t.gone.id))await CD.upsertMenuItem({id:i.id,client_key:i.client_key,group_id:t.keep.id,name:i.name,description:i.description||"",price_cents:i.price_cents,photo_url:i.photo_url||"",is_offer:!!i.is_offer,offer:i.offer||{},tags:i.tags||[],allergen_tags:i.allergen_tags||[],in_stock:!!i.in_stock,sort_order:i.sort_order||0});
      toast(t.g?"Section renamed.":"Sections are together now.");}
    catch(e){toast(plain(e));}render();};
}
/* ---------- what customers think ---------- */
const stars=n=>`<span class="stars" role="img" aria-label="${n} of 5">${[1,2,3,4,5].map(i=>`<i class="${i<=Math.round(n)?"on":""}"></i>`).join("")}</span>`;
function ratingsCard(){
  if(S.role==="staff")return"";const r=EX.rate;
  if(!r||Date.now()-r.at>300000){if(!EX.rateBusy){EX.rateBusy=true;CD.ratings().then(d=>{EX.rate=Object.assign({at:Date.now()},d);},()=>{EX.rate={at:Date.now()-240000,n:0};}).finally(()=>{EX.rateBusy=false;if(S.screen==="app"&&S.nav==="history"&&document.activeElement.id!=="historySearch"&&!document.querySelector("#sheet .sheet"))render();});}
    if(!r)return"";}
  return r.n?`<button class="rate-card" id="rateOpen" type="button"><b class="rate-big">${Number(r.avg).toFixed(1)}</b><span class="grow">${stars(r.avg)}<span class="s">${r.n} ${r.n===1?"rating":"ratings"} from customers</span></span>${icon("chev")}</button>`:`<p class="hint">No ratings yet. Customers can rate an order once they have it.</p>`;
}
function ratingsSheet(){const r=EX.rate;if(!r)return;const most=Math.max(1,...(r.each||[])),owner=S.role==="owner",hid=String((cfg().shelf||{}).hide_rating)==="true";
  openSheet(`<h2>${Number(r.avg).toFixed(1)} of 5</h2><p class="sub">${r.n} ${r.n===1?"rating":"ratings"}</p>
    ${(r.each||[]).map((n,i)=>`<div class="rate-row"><span>${5-i}</span><i><b style="width:${Math.round(n/most*100)}%"></b></i><span>${n}</span></div>`).join("")}
    ${owner?switchRow("rateShow","Show it on my ordering page",r.n<5?"Customers see it once you have 5 ratings.":"Only the stars and the number. Never what people wrote.",!hid):""}
    <h3>Latest</h3>${r.last.map(x=>`<button class="rate-one" data-rate="${esc(x.order)}" type="button"><span class="grow">${stars(x.stars)}<b>${esc(x.who||"Customer")}</b>${x.text?`<span>${esc(x.text)}</span>`:""}<span class="s">${esc(x.order)}, ${esc(exNice(x.at))}</span></span></button>`).join("")}
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"side");
  $("sheetClose").onclick=closeSheet;
  document.querySelectorAll("[data-rate]").forEach(b=>b.onclick=()=>{closeSheet();S.historySearch=b.dataset.rate;S.historyFilter="all";render();});
  const sw=$("rateShow");if(sw)sw.onclick=async()=>{const on=!sw.classList.contains("on");sw.classList.toggle("on",on);sw.setAttribute("aria-checked",on);
    try{await CD.updateRestaurantContent({shelf:{hide_rating:!on}});toast(on?"Customers can see your rating.":"Your rating is hidden.");}catch(e){sw.classList.toggle("on",!on);sw.setAttribute("aria-checked",!on);toast(plain(e));}};
}
/* ---------- block a phone number ---------- */
async function blockSheet(o){
  openSheet(`<h2>Online orders from ${esc(firstName(o))}</h2><p class="sub" role="status">Checking…</p>`,"small");
  let now;try{now=await CD.block(o.uuid,null);}catch(e){closeSheet();return toast(plain(e));}
  const on=now.blocked;
  openSheet(`<h2>${on?"Take":"Stop"} online orders from ${esc(firstName(o))}${on?" again":""}?</h2>
    <p class="sub">${on?`${esc(niceNumber(o.phone))} is blocked now.`:`${esc(niceNumber(o.phone))} cannot order online from you after this. They are asked to call you. This order does not change.`}</p><div id="sheetError"></div>
    <button class="btn ${on?"btn-p":"btn-danger"} btn-block" id="blockYes" type="button">${on?"Let them order again":"Block this number"}</button>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Go back</button>`,"small");
  $("sheetClose").onclick=()=>moreSheet(CD.getOrder(o.id)||o);
  $("blockYes").onclick=async()=>{const b=$("blockYes");b.disabled=true;
    try{await CD.block(o.uuid,!on);closeSheet();toast(on?"They can order online again.":"This number is blocked.");}
    catch(e){b.disabled=false;$("sheetError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
}
/* ---------- where the driver finished ---------- */
function proofPlace(d){const p=d.proof;if(!p||p.lat==null)return"";
  const m=p.distance_m!=null?+p.distance_m:d.dropoff&&d.dropoff.lat!=null?metres([+p.lng,+p.lat],[+d.dropoff.lng,+d.dropoff.lat]):null;
  return `${m==null?"":`<p class="s ${m>400?"is-far":""}">${m<50?"Finished at the address":`Finished ${esc(farText(m))} from the address`}</p>`}<button class="btn btn-s btn-block" id="proofMapBtn" type="button">See it on the map</button>`;}
function proofMapSheet(d){const p=d.proof,to=d.dropoff&&d.dropoff.lat!=null?[+d.dropoff.lng,+d.dropoff.lat]:null,at=[+p.lng,+p.lat];
  openSheet(`<h2>Where the driver finished</h2><div class="proof-map" id="proofMap"><p class="map-off">Loading the map…</p></div>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"small");$("sheetClose").onclick=closeSheet;
  loadMapKit().then(()=>{const el=$("proofMap");if(!el)return;el.innerHTML="";
    const map=new maplibregl.Map({container:el,style:"https://tiles.openfreemap.org/styles/positron",center:at,zoom:15,attributionControl:{compact:false},dragRotate:false,pitchWithRotate:false});
    const pin=(c,w,t)=>{const e=document.createElement("div");e.className="mk is-"+c;e.textContent=t;new maplibregl.Marker({element:e}).setLngLat(w).addTo(map);};
    if(to)pin("home",to,"Customer");pin("driver",at,"Driver");
    if(to)map.fitBounds([[Math.min(to[0],at[0]),Math.min(to[1],at[1])],[Math.max(to[0],at[0]),Math.max(to[1],at[1])]],{padding:50,maxZoom:16.5,animate:false});
  }).catch(()=>{const el=$("proofMap");if(el)el.innerHTML=`<p class="map-off">The map did not load.</p>`;});}
/* ---------- allergens on a dish ---------- */
const ALLERGENS=["Peanuts","Tree nuts","Milk","Egg","Wheat","Soy","Sesame","Fish","Shellfish","Mustard","Sulphites"];
const allergenField=on=>`<div class="field"><span class="label">Contains <span class="hint">optional. Customers see it on the dish</span></span><div class="chips">${ALLERGENS.map(a=>
  `<button class="chip ${on.includes(a)?"on":""}" data-allergen="${a}" type="button" aria-pressed="${on.includes(a)}">${a}</button>`).join("")}</div></div>`;
const allergensOn=()=>[...document.querySelectorAll("[data-allergen].on")].map(b=>b.dataset.allergen);
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-allergen]");if(!b)return;const on=b.classList.toggle("on");b.setAttribute("aria-pressed",String(on));});
/* A file button says what was picked. */
document.addEventListener("change",e=>{const f=e.target;if(f.type!=="file"||!f.classList.contains("file-hide"))return;const t=document.querySelector(`label.file-btn[for="${f.id}"] span`);if(t&&f.files[0])t.textContent="Photo chosen. Tap to change";});
/* ---------- search in More ---------- */
document.addEventListener("input",e=>{if(e.target.id!=="moreFind")return;const q=e.target.value.trim().toLowerCase(),list=e.target.closest(".set-list");
  list.querySelectorAll(".set-row").forEach(r=>{r.hidden=!!q&&!(r.textContent+" "+(MORE_WORDS[r.dataset.setPage]||"")).toLowerCase().includes(q);});
  list.querySelectorAll(".o-group").forEach(h=>{let n=h.nextElementSibling,any=false;while(n&&n.classList.contains("set-row")){any=any||!n.hidden;n=n.nextElementSibling;}h.hidden=!any;});
  const none=document.getElementById("moreNone");if(none)none.hidden=!!list.querySelector(".set-row:not([hidden])");});
const MORE_WORDS={tax:"gst hst pst vat",payments:"stripe payout money card",plan:"subscription price bill",details:"address phone name gst number",pins:"password passcode staff",device:"sound ring alert notification dark printer",hours:"open close",daysoff:"vacation christmas closed",delivery:"driver dispatch",fee:"km distance charge",offers:"free delivery promo discount",account:"email sign out delete close",cook:"prep time ready",places:"second location branch",cancel:"refund"};
