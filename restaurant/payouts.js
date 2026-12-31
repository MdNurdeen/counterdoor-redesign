/* Bank and payouts. The owner connects their own Stripe account on Stripe's pages; this app only ever learns how far it is.
   Bank numbers, ID and passwords never touch CounterDoor. */
const pay={state:"",live:false,err:"",busy:"",asked:0};
const PAY_WORDS={
  none:["Bank not connected","amber","Connect your bank","Your bank is not connected","Set it up with Stripe, the card payment company. Have your bank details and ID ready."],
  started:["Bank setup not finished","amber","Continue","Setup is not finished","Pick up where you left off."],
  needs:["Stripe needs something from you","amber","Open Stripe","Stripe needs something from you","Answer it soon, so your payments do not stop."],
  checking:["Stripe is checking your details","amber","","Stripe is checking your details","Nothing to do now. This changes by itself."],
  bank_waiting:["Cards work, bank being checked","amber","","Cards work. Your bank is being checked","Nothing to do now. Money waits in your Stripe account until then."],
  on:["Connected","green","","Your bank is connected","Card payments go straight to your Stripe account, then to your bank."]};
const PAY_BACK=(()=>{const q=new URLSearchParams(location.search),v=q.get("payouts");
  if(v){q.delete("payouts");history.replaceState(null,"",location.pathname+(String(q)?"?"+q:"")+location.hash);}return v;})();
let payReturning=!!PAY_BACK;
async function payAsk(action){
  const m=membership();if(!m||pay.busy||S.role!=="owner")return null;
  pay.busy=action;pay.asked=Date.now();
  try{const r=await CD.payouts(m.slug,action);pay.state=PAY_WORDS[r.state]?r.state:"none";pay.live=!!r.live;pay.err="";return r;}
  catch(e){/* Our own server's words are already plain; the general translator took "open" for opening hours. */
    pay.err=e.status&&e.status!==404&&e.status<504?e.message:plain(e);return null;}
  finally{pay.busy="";if(S.screen==="app"&&S.role==="owner"&&!document.querySelector("#sheet .sheet")&&(S.setPage==="payments"||(!S.setPage&&S.nav==="settings")||S.nav==="money"))render();}
}
/* Asked once per opening, and again after a minute when something is still open. */
function payLoad(){
  if(pay.busy||S.role!=="owner")return;
  const old=Date.now()-pay.asked;
  if(!pay.asked||(pay.err?old>30000:pay.state!=="on"&&pay.state!=="none"&&old>60000))setTimeout(()=>payAsk(pay.state&&pay.state!=="none"?"check":"state"),0);
}
function payRow(){payLoad();const w=PAY_WORDS[pay.state];return["payments","bank","Payments and bank",w?w[0]:pay.err?"Could not check":"Checking…",w&&pay.state!=="on"?"todo":""];}
function payBadge(){payLoad();const w=PAY_WORDS[pay.state];return w?`<span class="badge ${w[1]}">${w[0]}</span>`:`<span class="badge">${pay.err?"Could not check":"Checking…"}</span>`;}
function payoutsPage(){
  payLoad();const w=PAY_WORDS[pay.state],going=pay.busy==="start";
  return `<h2>Payments and bank</h2>
    ${w&&!pay.live?`<div class="note note-info">Practice mode. No real money moves.</div>`:""}
    ${pay.err?`<div class="note note-err" role="alert">${esc(pay.err)}</div>`:""}
    <div class="card">${w?`<h3>${w[3]}</h3><p>${w[4]}</p>
      ${w[2]?`<button class="btn btn-p btn-block" id="payStart" type="button" ${going?"disabled":""}>${going?"Opening Stripe…":w[2]}</button>`:""}
      ${pay.state==="on"||pay.state==="bank_waiting"?`<a class="btn btn-s btn-block" href="https://dashboard.stripe.com/" target="_blank" rel="noopener">See payouts in Stripe</a>`:""}`
      :pay.err?`<button class="btn btn-s btn-block" id="payRetry" type="button">Try again</button>`:`<p>Checking…</p>`}</div>
    <p class="hint">Stripe takes its card fee from each payment. Refunds come out of your Stripe account.</p>`;
}
function bindPayouts(){
  const b=$("payStart"),t=$("payRetry");
  if(b)b.onclick=async()=>{if(pay.busy)return;const ask=payAsk("start");render();const r=await ask;if(r&&r.url&&/^https:\/\/[a-z.]*stripe\.com\//.test(r.url))location.href=r.url;};
  if(t)t.onclick=()=>{const p=payAsk("state");render();return p;};
}
/* Back from Stripe: open this page again, after the PIN if the app locked meanwhile. */
function payReturn(){
  if(!payReturning||S.role!=="owner"||!membership())return;
  payReturning=false;S.nav="settings";S.setPage="payments";setTimeout(()=>payAsk("check"),0);
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&S.role==="owner"&&S.setPage==="payments"&&pay.state&&pay.state!=="none"&&pay.state!=="on")payAsk("check");});
