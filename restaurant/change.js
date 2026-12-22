"use strict";
/* Changing an order: sold out, fewer, another dish, another price (Noor, Dec 22).
   Loaded before app.js and uses its helpers. The server works the money out again and refuses if it
   does not match what is shown here (delivery-platform/counterdoor-side/13-order-changes.sql). */
let chg={id:"",ops:{},out:{}},chgEdit=null;
function draftFor(o){if(chg.id!==o.id){chg={id:o.id,ops:{},out:{}};chgEdit=null;}return chg;}
function dropDraft(){chg={id:"",ops:{},out:{}};chgEdit=null;}
function asking(o){return !!(o&&o.change&&["pending","paying"].includes(o.change.state)&&["new","scheduled","preparing"].includes(o.status));}
function canChange(o){return ["new","scheduled","preparing"].includes(o.status)&&!fullyRefunded(o)&&!asking(o)&&(o.items||[]).length>0&&(o.items||[]).every(i=>i.lineId);}
function firstName(o){return String(o.customer||"the customer").trim().split(/\s+/)[0];}
function nowOf(o){return o.now||{food:(o.foodCents||0)-(o.discountCents||0),fee:o.feeCents||0,tip:o.tipCents||0,tax:o.taxCents||0,total:o.totalCents||0};}
function changeTotals(o,food){
  const base=(o.foodCents||0)-(o.discountCents||0)+(o.feeCents||0),bp=cfg().tax_rate_bp,f=food+(o.feeCents||0);
  const tax=bp!=null&&Math.round(base*bp/10000)===o.taxCents?Math.round(f*bp/10000):base>0?Math.round(o.taxCents*f/base):0;
  return{food,fee:o.feeCents||0,tip:o.tipCents||0,tax,total:f+(o.tipCents||0)+tax};
}
/* What the draft comes to. back > 0: money returns. back < 0: the customer owes it. */
function draftSum(o){
  const d=draftFor(o);let food=0,left=0,easy=true;
  (o.items||[]).forEach(i=>{const c=d.ops[i.lineId];if(c&&c.op==="off")return;left++;
    if(c&&c.op!=="qty")easy=false;
    food+=(c&&c.price_cents!=null?c.price_cents:i.priceCents)*(c&&c.op==="qty"?c.qty:i.qty);});
  const next=changeTotals(o,food);
  return{n:Object.keys(d.ops).length,left,easy,next,back:nowOf(o).total-next.total};
}
function opText(c,i){return c.op==="off"?"Sold out, taken off":c.op==="qty"?`${c.qty} instead of ${i.qty}`
  :c.op==="price"?`New price ${money(c.price_cents)}`:`${esc(c.to_name)} instead${c.opt?", "+esc(c.opt):""}, ${money(c.price_cents)}`;}
function changeLines(o,edit){
  const d=draftFor(o);
  return `<ul class="lines ${edit?"is-edit":""}">${(o.items||[]).map(i=>{const c=edit&&d.ops[i.lineId],gone=c&&(c.op==="off"||c.op==="swap");
    return `<li class="${c?"is-changed":""}"><b>${i.qty}</b><span>${gone?`<s>${esc(i.name)}</s>`:esc(i.name)}${i.opt?`<small>${esc(i.opt)}</small>`:""}${c?`<em>${opText(c,i)}</em>`:""}</span><span>${money(i.priceCents*i.qty)}</span>
    ${edit?`<button class="btn btn-s line-change" data-change-line="${esc(i.lineId)}" type="button" aria-label="Change ${esc(i.name)}">Change</button>`:""}</li>`;}).join("")}</ul>`;
}
function moneyRows(o){
  const n=nowOf(o);
  return `<div class="kv"><span>Food</span><span>${money(n.food)}</span></div>
  ${n.fee?`<div class="kv"><span>Delivery fee</span><span>${money(n.fee)}</span></div>`:""}
  ${n.tip?`<div class="kv"><span>Tip</span><span>${money(n.tip)}</span></div>`:""}
  <div class="kv"><span>Tax</span><span>${money(n.tax)}</span></div>
  <div class="kv kv-total"><span>${o.now?"Total now":"Total"}</span><span>${money(n.total)}</span></div>
  ${o.now?`<div class="kv"><span>First paid</span><span>${money(o.totalCents)}</span></div>
    ${o.extraCents?`<div class="kv"><span>Paid later for the change</span><span>${money(o.extraCents)}</span></div>`:""}
    ${(o.changeLog||[]).map(l=>`<p class="hint">Changed ${esc(clock(new Date(l.at).getTime()))}: ${esc(l.text)}</p>`).join("")}`:""}`;
}
/* The summary and its buttons, at the foot of the new order or the change sheet. */
function changeFoot(o,accept){
  const s=draftSum(o),who=esc(firstName(o));
  /* Sending money back needs the manager PIN, like every refund. Staff ask the customer instead. */
  const staff=S.role==="staff"&&s.back>0,direct=s.easy&&!staff;
  if(!s.left)return `<p class="change-sum">Nothing would be left in this order. ${accept?"Reject":"Cancel"} it instead, and ${who} gets everything back.</p><div id="chgError"></div>
    <div class="take-btns is-one"><button class="btn btn-s" id="chgClear" type="button">Undo the changes</button></div>`;
  const line=s.back>0?`<b>${money(s.back)} goes back</b> to ${who}'s card`:s.back<0?`<b>${who} pays ${money(-s.back)} more</b> if they agree`:"<b>Same total</b>";
  return `<p class="change-sum"><span class="change-line">${line}</span><span>New total ${money(s.next.total)}, tax included</span>${s.easy&&staff?`<span>With the manager PIN you can do this without asking.</span>`:""}</p><div id="chgError"></div>
    <div class="take-btns ${direct?"":"is-wide"}">${direct?`<button class="btn btn-s" id="chgAsk" type="button">Ask first</button>
      <button class="btn btn-p" id="chgApply" type="button">${accept?`Accept, ${money(s.back)} back`:`Change it, ${money(s.back)} back`}</button>`
      :`<button class="btn btn-s" id="chgClear" type="button">Undo</button><button class="btn btn-p" id="chgAsk" type="button">Ask ${who}</button>`}</div>`;
}
/* One dish: what is wrong with it. Draws into root, calls done() to go back. */
function changeEditor(o,lineId,root,done){
  const d=draftFor(o),i=(o.items||[]).find(x=>x.lineId===lineId);if(!i){done();return;}
  const was=d.ops[lineId],e=chgEdit={op:"",qty:Math.max(1,i.qty-1),to:"",price:"",opts:{},out:d.out[lineId]!==false,...(was?{...was,price:was.op==="price"?(was.price_cents/100).toFixed(2):"",keep:was.op!=="swap"||was.price_cents===i.priceCents}:{keep:true})};
  const dishes=menuItems().filter(m=>m.in_stock!==false&&!m.archived_at&&m.client_key&&m.client_key!==i.itemId);
  const groupsOf=m=>itemOptions(m).filter(g=>g.required&&g.choices.length);
  const menuPrice=m=>m.price_cents+groupsOf(m).reduce((s,g)=>{const c=g.choices.find(x=>x.name===e.opts[g.name]);return s+(c?c.price_cents:0);},0);
  const setDish=key=>{e.to=key;const m=dishes.find(x=>x.client_key===key),old=String(i.opt||"").split(", ");e.opts={};
    if(m)groupsOf(m).forEach(g=>{e.opts[g.name]=(g.choices.find(c=>old.includes(c.name))||g.choices[0]).name;});};
  if(was&&was.op==="swap"){setDish(was.to);Object.assign(e.opts,was.opts||{});}
  const draw=()=>{
    const m=dishes.find(x=>x.client_key===e.to),pick=(id,t)=>`<button class="change-pick ${e.op===id?"on":""}" data-op="${id}" type="button" aria-pressed="${e.op===id}">${t}</button>`;
    const price=e.op==="swap"&&m?(e.keep?i.priceCents:menuPrice(m)):null;
    const byGroup=menuGroups().map(g=>[g.name,dishes.filter(x=>x.group_id===g.id)]).filter(([,l])=>l.length);
    root.innerHTML=`<div class="change-edit"><h2>${esc(i.name)}</h2><p class="sub">${i.qty} ordered, ${money(i.priceCents)} each${i.opt?". "+esc(i.opt):""}</p>
    ${pick("off","Sold out, take it off")}
    ${i.qty>1?pick("qty","Fewer"):""}
    ${e.op==="qty"?`<div class="prep-step" role="group" aria-label="How many"><button id="qtyLess" type="button" aria-label="One less" ${e.qty<=1?"disabled":""}>${icon("minus")}</button><p aria-live="polite"><b>${e.qty}</b> of ${i.qty}</p><button id="qtyMore" type="button" aria-label="One more" ${e.qty>=i.qty-1?"disabled":""}>${icon("plus")}</button></div>`:""}
    ${pick("swap","Offer another dish")}
    ${e.op==="swap"?`<div class="field"><label for="swapTo">Dish</label><select id="swapTo"><option value="">Choose a dish</option>${byGroup.map(([g,l])=>`<optgroup label="${esc(g)}">${l.map(x=>`<option value="${esc(x.client_key)}" ${x.client_key===e.to?"selected":""}>${esc(x.name)}, ${money(x.price_cents)}</option>`).join("")}</optgroup>`).join("")}</select></div>
      ${m?groupsOf(m).map((g,k)=>`<div class="field"><label for="swapOpt${k}">${esc(g.name)}</label><select id="swapOpt${k}" data-swap-opt="${esc(g.name)}">${g.choices.map(c=>`<option ${c.name===e.opts[g.name]?"selected":""} value="${esc(c.name)}">${esc(c.name)}${c.price_cents?", +"+money(c.price_cents):""}</option>`).join("")}</select></div>`).join("")
        +(menuPrice(m)!==i.priceCents?`<div class="change-two"><button class="change-pick ${e.keep?"on":""}" data-keep="1" type="button" aria-pressed="${e.keep}">Same price<small>${money(i.priceCents)}</small></button><button class="change-pick ${e.keep?"":"on"}" data-keep="" type="button" aria-pressed="${!e.keep}">Menu price<small>${money(menuPrice(m))}</small></button></div>`:""):""}
      ${o.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(o.allergy)}. Check the new dish.</span></p>`:""}`:""}
    ${pick("price","Change the price")}
    ${e.op==="price"?`<div class="field"><label for="chgPrice">New price for one ($)</label><input id="chgPrice" type="text" inputmode="decimal" value="${esc(e.price)}" placeholder="${(i.priceCents/100).toFixed(2)}"></div>`:""}
    ${(e.op==="off"||e.op==="swap")&&i.itemId?`<label class="tick"><input type="checkbox" id="chgOut" ${e.out?"checked":""}> Sold out on the menu too</label>`:""}
    <div id="editError"></div>
    <div class="take-btns"><button class="btn btn-s" id="editNo" type="button">No change</button><button class="btn btn-p" id="editYes" type="button" ${!e.op||(e.op==="swap"&&!m)?"disabled":""}>Done</button></div></div>`;
    root.querySelectorAll("[data-op]").forEach(b=>b.onclick=()=>{e.op=b.dataset.op;draw();});
    root.querySelectorAll("[data-keep]").forEach(b=>b.onclick=()=>{e.keep=!!b.dataset.keep;draw();});
    root.querySelectorAll("[data-swap-opt]").forEach(b=>b.onchange=()=>{e.opts[b.dataset.swapOpt]=b.value;draw();});
    const h=(id,f)=>{const b=$(id);if(b)b.onclick=f;};
    h("qtyLess",()=>{e.qty--;draw();});h("qtyMore",()=>{e.qty++;draw();});
    if($("swapTo"))$("swapTo").onchange=()=>{setDish($("swapTo").value);draw();};
    if($("chgPrice"))$("chgPrice").oninput=()=>{e.price=$("chgPrice").value;};
    if($("chgOut"))$("chgOut").onchange=()=>{e.out=$("chgOut").checked;};
    h("editNo",()=>{delete d.ops[lineId];delete d.out[lineId];chgEdit=null;done();});
    h("editYes",()=>{
      let op={line:lineId,op:e.op};
      if(e.op==="qty")op.qty=e.qty;
      if(e.op==="price"){const p=strictMoneyCents(e.price);
        if(p==null||p>100000||p===i.priceCents){$("editError").innerHTML=`<div class="note note-err">Type a different price, like 12.50.</div>`;return;}op.price_cents=p;}
      if(e.op==="swap")op={...op,to:m.client_key,to_name:m.name,price_cents:price,opts:{...e.opts},opt:groupsOf(m).map(g=>e.opts[g.name]).join(", ")};
      d.ops[lineId]=op;d.out[lineId]=(e.op==="off"||e.op==="swap")&&e.out;chgEdit=null;done();});
  };
  draw();
}
/* Sends the draft. mode "apply" changes it now, "ask" asks the customer. */
async function sendDraft(o,mode){
  const d=draftFor(o),s=draftSum(o),out=(o.items||[]).filter(i=>i.itemId&&d.out[i.lineId]&&d.ops[i.lineId]).map(i=>i.itemId);
  const r=await CD.changeOrder(o.id,Object.values(d.ops).map(({opts,to_name,...x})=>x),mode,s.next.total);
  dropDraft();
  let stockOk=true;try{out.forEach(k=>CD.setStock(k,false));if(out.length)await CD.whenSettled();}catch(e){stockOk=false;}
  return{...r,back:s.back,note:(r.refundSent?"":" The refund is recorded and is sent by itself in a few minutes.")+(stockOk?"":" The menu could not be updated, so mark it sold out there.")};
}
function wireChangeFoot(o,redraw,after,accept){
  const lock=on=>document.querySelectorAll(".takeover button,#sheet button").forEach(b=>{b.disabled=on;});
  const go=mode=>async()=>{lock(true);if(accept)alertBusy=true;
    try{const r=await sendDraft(o,mode);if(accept)alertBusy=false;await after(mode,r);}
    catch(e){alertBusy=accept?false:alertBusy;lock(false);const el=$("chgError");if(el)el.innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
  const h=(id,f)=>{const b=$(id);if(b)b.onclick=f;};
  h("chgAsk",go("ask"));h("chgApply",go("apply"));h("chgClear",()=>{dropDraft();redraw();});
}
/* After accepting: the same editor, from the order's own sheet. */
function changeSheet(o){
  const draw=()=>{const fresh=CD.getOrder(o.id)||o,s=draftSum(fresh);
    openSheet(`<div id="chgRoot"><h2>Change the order</h2><p class="sub">${esc(fresh.customer||"Customer")}, ${esc(fresh.id)}</p>
      ${fresh.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(fresh.allergy)}</span></p>`:""}
      ${changeLines(fresh,true)}${s.n?changeFoot(fresh,false):`<p class="hint">Tap Change next to a dish.</p>`}
      <button class="quiet btn-block" id="sheetClose" type="button">Go back</button></div>`);
    $("sheetClose").onclick=()=>{dropDraft();orderSheet(CD.getOrder(o.id)||fresh);};
    document.querySelectorAll("#sheet [data-change-line]").forEach(b=>b.onclick=()=>changeEditor(fresh,b.dataset.changeLine,$("chgRoot"),draw));
    wireChangeFoot(fresh,draw,(mode,r)=>{closeSheet();render();
      toast((mode==="ask"?firstName(fresh)+" has been asked.":money(r.back)+" goes back to "+firstName(fresh)+".")+r.note);},false);};
  draw();
}
/* The open question, on the order's sheet. */
function askedBox(o){
  if(!asking(o))return"";
  const c=o.change,mins=Math.floor((Date.now()-new Date(c.asked_at).getTime())/60000),who=esc(firstName(o)),paying=c.state==="paying";
  const what=(c.ops||[]).map(x=>`<li>${x.op==="off"?`Take off ${esc(x.name)}`:x.op==="qty"?`${x.qty} ${esc(x.name)} instead of ${x.was_qty}`:x.op==="price"?`${esc(x.name)} at ${money(x.price_cents)}`:`${esc(x.to_name)} instead of ${esc(x.name)}, ${money(x.price_cents)}`}</li>`).join("");
  return `<section class="asked"><h3>${paying?`${who} said yes and is paying ${money(-c.back)}`:`Waiting for ${who}`}</h3>
    <ul>${what}</ul>
    <p>${o.acceptedAt?"Keep cooking the rest.":"Do not cook yet."} ${mins>=5?`No answer for ${mins} minutes. Call them.`:"If there is no answer in 5 minutes, call them."}</p>
    <div id="askedError"></div>
    ${!paying&&(c.back===0||(c.back>0&&S.role!=="staff"))?`<button class="btn btn-p btn-block" id="askedYes" type="button">They said yes by phone</button>`:""}
    <button class="btn btn-s btn-block" id="askedBack" type="button">Take the question back</button></section>`;
}
function wireAsked(o){
  const run=(id,call,done)=>{const b=$(id);if(b)b.onclick=async()=>{
    document.querySelectorAll("#order .asked button").forEach(x=>x.disabled=true);
    try{const r=await call();const f=r.order;seenOrders.add(alertKey(f));saveSet(seenKey,seenOrders);
      closeSheet();render();toast(done+(r.refundSent?"":" The refund is recorded and is sent by itself in a few minutes."));
      if(unaccepted(f))orderAct("accept",f.id);}
    catch(e){document.querySelectorAll("#order .asked button").forEach(x=>x.disabled=false);$("askedError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};};
  run("askedYes",()=>CD.changeOrder(o.id,null,"agreed",o.change.next.total),"The order is changed.");
  run("askedBack",()=>CD.withdrawChange(o.id),"The question was taken back.");
}
/* A new order rings once. It rings again when the customer has answered. */
function alertKey(o){return o.change&&["yes","off"].includes(o.change.state)?o.id+":"+o.change.id:o.id;}
/* Answers to a question asked after accepting, and cancellations: the kitchen must hear about them. */
function checkAnswers(){
  for(const o of orders()){const c=o.change;if(!c||!["yes","off","cancelled"].includes(c.state))continue;
    if(c.state!=="cancelled"&&unaccepted(o))continue; /* comes back as a new order instead */
    const key="answer:"+c.id;if(seenOrders.has(key))continue;seenOrders.add(key);saveSet(seenKey,seenOrders);
    if(Date.now()-new Date(c.answered_at||o.updatedAt).getTime()>15*60000)continue;
    armAudio();ring();
    toast(c.state==="cancelled"?`${firstName(o)} cancelled ${o.id}. Do not cook it.`:c.state==="yes"?`${firstName(o)} agreed to the change on ${o.id}.`:`${firstName(o)} wants it taken off. ${o.id} is changed.`,{label:"Open",fn:()=>orderSheet(CD.getOrder(o.id)||o)});}
}
