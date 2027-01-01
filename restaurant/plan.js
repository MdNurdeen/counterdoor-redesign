/* What the restaurant pays PlateBy each month. Owner only. The card is typed on Stripe's pages, never here. */
const plan={d:null,err:"",busy:"",asked:0};
const planDay=()=>plan.d&&plan.d.until?new Date(plan.d.until).toLocaleDateString("en-CA",{month:"long",day:"numeric",year:"numeric"}):"";
const PLAN_WORDS={ /* row, badge colour, title, words */
  none:["Not started","","",()=>""],
  trial:["Free trial","green","You are on the free trial",()=>`Free until ${planDay()}. Then ${oMoney(plan.d.paying)} a month.`],
  on:["Active","green","Your plan is active",()=>`Next payment of ${oMoney(plan.d.paying)} on ${planDay()}.`],
  ending:["Ending","amber","Your plan is ending",()=>`It stays on until ${planDay()}. You can keep it before then.`],
  late:["Payment did not go through","amber","The last payment did not go through",()=>"Check your card to keep the plan."],
  ended:["Ended","amber","Your plan has ended",()=>"You can start again any time."]};
let planReturning=(()=>{const q=new URLSearchParams(location.search),v=q.get("plan");
  if(v){q.delete("plan");history.replaceState(null,"",location.pathname+(String(q)?"?"+q:"")+location.hash);}return !!v;})();
async function planAsk(action){
  const m=membership();if(!m||plan.busy||S.role!=="owner")return null;
  plan.busy=action;plan.asked=Date.now();
  try{const r=await CD.plan(m.slug,action);plan.d=r;plan.err="";return r;}
  catch(e){plan.err=e.status&&e.status!==404&&e.status<504?e.message:plain(e);return null;}
  finally{plan.busy="";if(S.screen==="app"&&S.role==="owner"&&!document.querySelector("#sheet .sheet")&&(S.setPage==="plan"||(!S.setPage&&S.nav==="settings")))render();}
}
function planLoad(){if(!plan.busy&&S.role==="owner"&&(!plan.asked||(plan.err&&Date.now()-plan.asked>60000)))setTimeout(()=>planAsk("state"),0);}
function planRow(){planLoad();const w=plan.d&&PLAN_WORDS[plan.d.state];return["plan","card","Your PlateBy plan",w?w[0]:plan.err?"Not open yet":"Checking…",plan.d&&["late","none","ended"].includes(plan.d.state)?"todo":""];}
const PLAN_HAS=["Your own ordering page","The kitchen app on every device you own","Menu setup from your website or a photo","Pickup, delivery and orders for later","No commission on orders"];
function planPage(){
  planLoad();const d=plan.d,w=d&&PLAN_WORDS[d.state],offer=d&&(d.state==="none"||d.state==="ended"),go=plan.busy==="start"||plan.busy==="manage";
  return `<h2>Your PlateBy plan</h2>
    ${d&&!d.live?`<div class="note note-info">Practice mode. No real money moves.</div>`:""}
    ${plan.err?`<div class="note note-err" role="alert">${esc(plan.err)}</div>`:""}
    ${w&&w[2]?`<div class="card"><h3>${w[2]}</h3><p>${esc(w[3]())}</p>${offer?"":`<button class="btn ${d.state==="late"?"btn-p":"btn-s"} btn-block" id="planManage" type="button" ${go?"disabled":""}>${go?"Opening Stripe…":d.state==="late"?"Check my card":"Card, receipts and cancel"}</button>`}</div>`:""}
    ${offer?`<div class="card"><p class="plan-price"><b>${oMoney(d.cents)}</b> a month</p>${d.trial_days&&d.state==="none"?`<p>First ${d.trial_days} days free.</p>`:""}
      <ul class="plan-has">${PLAN_HAS.map(t=>`<li>${oIcon("tick")}<span>${t}</span></li>`).join("")}</ul>
      <button class="btn btn-p btn-block" id="planStart" type="button" ${go?"disabled":""}>${go?"Opening Stripe…":d.state==="ended"?"Start again":"Start my plan"}</button></div>
      <p class="hint">Cancel any time. The plan then stays on until the end of the month you paid for. Stripe still takes its card fee from each order.</p>`:""}
    ${d&&!offer&&(rest()||{}).status==="setup"&&!(EX.note||{}).asked?`<button class="btn btn-p btn-block" id="planOpen" type="button">Open for customers</button>`:""}
    ${!d?plan.err?`<button class="btn btn-s btn-block" id="planRetry" type="button">Try again</button>`:`<p>Checking…</p>`:""}`;
}
function bindPlan(){
  const out=a=>async()=>{if(plan.busy)return;const ask=planAsk(a);render();const r=await ask;if(r&&r.url&&/^https:\/\/[a-z.]*stripe\.com\//.test(r.url))location.href=r.url;};
  if($("planStart"))$("planStart").onclick=out("start");
  if($("planOpen"))$("planOpen").onclick=openOrPlan;
  if($("planManage"))$("planManage").onclick=out("manage");
  if($("planRetry"))$("planRetry").onclick=()=>{const p=planAsk("state");render();return p;};
}
/* Back from Stripe: open this page again, after the PIN if the app locked meanwhile. */
function planReturn(){if(!planReturning||S.role!=="owner"||!membership())return;planReturning=false;S.nav="settings";S.setPage="plan";setTimeout(()=>planAsk("state"),0);}
