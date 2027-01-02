"use strict";
/* The orders screen, the open order and the live driver map (Noor, Dec 22).
   Loaded before app.js and uses its helpers. The open order lives in #order, outside #root:
   the lists can redraw every few seconds without the map or the scroll position starting over. */
let tick={html:"",id:""},dlv={uuid:"",el:null,map:null,marks:{},hands:false,fit:""},dlvNow={},mapKit=null,drawBusy=false;
const isPhone=()=>!boardWide.matches;
const LANES=[["live","Live"],["ready","Ready"],["delivery","In delivery"]];
function laneOf(o){return isGone(o)?"":["new","preparing","scheduled"].includes(o.status)?"live":["ready","delivery"].includes(o.status)?o.status:"";}
const howText=o=>o.fulfilment==="delivery"?"Delivery":"Pickup";
/* "8:20 p.m." is too wide for the small box: "8:20" */
const shortClock=t=>String(t).replace(/\s*[ap]\.?\s?m\.?$/i,"");
function minBox(o,wide){
  const f=timeFace(o),late=/late/.test(f.small),unit=f.small.split(" ")[0],word=wide?f.small.replace("on the road","on road")
    :f.tone==="done"?f.small:f.small==="start cooking"?"cook":late?(unit==="min"?"late":unit==="hours"?"h late":"d late"):isSched(o)&&unaccepted(o)?new Date(o.scheduledFor).toLocaleDateString([],{weekday:"short"}):unit;
  return `<span class="min is-${f.tone}"><strong>${esc(wide?f.big:shortClock(f.big))}</strong>${esc(word)}</span>`;
}
function etaMins(t){return t?Math.max(1,Math.round((new Date(t).getTime()-Date.now())/60000)):0;}
const etaOk=t=>t&&new Date(t).getTime()>Date.now()-30000;
const drvName=d=>String(d.driver||"The driver").trim().split(/\s+/)[0]==="The"?"The driver":String(d.driver).trim().split(/\s+/)[0];
/* Arrived, says the driver's app, but the phone is still far away (over 400 m): how far, or 0. */
function farAway(d){
  const h=(cfg().shelf||{}).location,l=d&&d.driver_location;
  if(!d||d.status!=="at_restaurant"||!h||h.lat==null||!l||l.lat==null)return 0;
  const m=metres([+l.lng,+l.lat],[+h.lng,+h.lat]);return m>400?m:0;
}
function rowLine(o){
  const d=dlvNow[o.uuid];
  if(asking(o))return "Waiting for "+firstName(o)+(o.acceptedAt?"":". Do not cook yet");
  if(isSched(o))return `${howText(o)} for ${fmtTime(new Date(o.scheduledFor).getTime())}`;
  if(o.status==="ready"&&o.fulfilment==="pickup")return "Pickup, waiting for "+firstName(o);
  if(d&&d.driver&&o.fulfilment==="delivery"){
    if(d.status==="at_restaurant")return drvName(d)+(farAway(d)?" is "+farText(farAway(d))+" away":" is here");
    if(d.status==="assigned"&&o.status!=="preparing")return drvName(d)+(etaOk(d.eta_pickup_at)?" comes "+clock(new Date(d.eta_pickup_at).getTime()):" is coming");
    if(o.status==="delivery")return drvName(d)+(etaOk(d.eta_dropoff_at)?", "+etaMins(d.eta_dropoff_at)+" min from "+firstName(o):", left "+clock(lastEventAt(o,"delivery")));
  }
  if(o.status==="ready")return d&&d.no_driver?"No driver yet":"Waiting for a driver";
  if(o.status==="delivery")return "Left at "+clock(lastEventAt(o,"delivery"));
  return `${howText(o)} · ${o.id}`;
}
function orderRow(o){
  const msgs=unreadCount(o),drv=driverUnread(o),sub=o.substituteRequest,miss=missed(o),at=openNow();
  /* Beside the row, not inside it: a button cannot hold another button. Tapping the row still opens the order. */
  const done=o.status==="preparing"&&!asking(o)&&orderAction(o)?`<button class="btn btn-p row-ready" data-act="ready" data-id="${esc(o.id)}" type="button" aria-label="Mark ${esc(o.customer||o.id)}'s order ready">Ready</button>`:"";
  return `<div class="ord"><button class="row ${at&&at.id===o.id?"on":""}" data-open-order="${esc(o.id)}" type="button">${minBox(o)}
    <span class="grow"><b>${esc(o.customer||"Customer")}</b><span class="s">${esc(rowLine(o))}</span>
    ${miss?`<span class="row-red">${icon("warn")}${Date.now()-new Date(o.placedAt).getTime()<9e5?"Accept soon":"Not accepted in time"}</span>`:""}
    ${o.allergy&&o.status!=="delivery"?`<span class="row-red">${icon("warn")}Allergy: ${esc(o.allergy)}</span>`:""}
    ${sub&&sub.state==="pending"?`<span class="s">Substitute waiting for the customer</span>`:""}${refundBadge(o)}</span>
    ${drv?`<span class="cnt is-driver" aria-label="${drv} new from the driver">${drv}</span>`:""}${msgs?`<span class="cnt" aria-label="${msgs} new from the customer">${msgs}</span>`:""}</button>${done}</div>`;
}
const stateText=o=>o.status==="delivered"&&o.fulfilment==="pickup"?"Picked up":STATUS_LABEL[o.status]||o.status;
function boardOrders(){return orders().filter(laneOf).sort(byUrgency);}
/* Which order is open. A tablet always shows one; a phone only after a tap. */
function openNow(){
  if(!S.role||S.screen!=="app"||!["orders","history"].includes(S.nav))return null;
  const o=S.sel?CD.getOrder(S.sel):null;
  if(isPhone())return S.selOpen?o:null;
  if(S.nav==="history")return o&&!laneOf(o)?o:null;
  if(o&&laneOf(o))return o;
  const all=boardOrders().filter(x=>!unaccepted(x));
  return all[0]||null;
}
function orderSheet(o){
  if(!o)return;
  S.sel=o.id;S.selOpen=true;closeSheet();
  if(!["orders","history"].includes(S.nav)||!isPhone())S.nav=laneOf(o)?"orders":"history";
  render();const b=document.querySelector("#order .tic-body");if(b)b.scrollTop=0;
}
function closeOrder(){S.sel="";S.selOpen=false;render();}
function kitchenBar(){
  const c=CD.getConfig(),paused=c.pausedUntil>Date.now();
  if(noNet())return `<button class="kit is-paused is-off" id="kitchenBtn" type="button"><i></i><b>Not connected</b><span>New orders cannot come in</span></button>`;
  return `<button class="kit ${paused?"is-paused":""}" id="kitchenBtn" type="button"><i></i><b>${paused?"Paused until "+clock(c.pausedUntil):"Taking orders"}</b><span>${esc(defaultPrep())} min prep</span></button>`;
}
function viewOrders(){
  const all=boardOrders(),tab=LANES.some(([id])=>id===S.orderTab)?S.orderTab:"live";
  const waiting=CD.listOrders().filter(o=>o.status==="awaiting_payment").slice().reverse();
  const groups=[["Waiting for an answer",o=>urgency(o)[0]===0&&asking(o),""],["Accept now",o=>urgency(o)[0]===0&&!asking(o),""],["Cooking",o=>urgency(o)[0]===1,""],["Later",o=>urgency(o)[0]===2,"Do not prepare these yet."]];
  const live=all.filter(o=>laneOf(o)==="live"),part=(id,title,x,note)=>`<section data-lane="${id}"><h2>${title} <span>${x.length}</span></h2>${note?`<p class="lane-note">${note}</p>`:""}${x.map(orderRow).join("")}</section>`;
  const lane=(id,title,none)=>{const x=all.filter(o=>laneOf(o)===id);return x.length?part(id,title,x):`<section data-lane="${id}"><h2>${title} <span>0</span></h2><p class="none">${none}</p></section>`;};
  return `<div class="board" data-tab="${tab}"><div class="col" data-keep="in">${pageNotes()}${alertsBanner()}${kitchenBar()}
    <div class="lanes" role="group" aria-label="Which orders">${LANES.map(([id,label])=>{const x=all.filter(o=>laneOf(o)===id),late=x.some(o=>timeFace(o).tone==="late"),msg=x.some(o=>unreadCount(o)+driverUnread(o)>0);
      return `<button class="${tab===id?"on":""}" data-order-tab="${id}" type="button" aria-pressed="${tab===id}">${label}<b class="${late?"is-late":""}">${x.length}</b>${msg?`<i aria-label="New message"></i>`:""}</button>`;}).join("")}</div>
    ${live.length?groups.map(([t,fn,note])=>{const x=live.filter(fn);return x.length?part("live",t,x,note):"";}).join(""):`<section data-lane="live"><h2>Cooking <span>0</span></h2><p class="none">Nothing to cook. New orders open here with a sound.</p></section>`}
    ${waiting.length?`<section class="unpaid" data-lane="live"><h2>Not paid yet <span>${waiting.length}</span></h2><p class="lane-note">Do not prepare these. They expire on their own.</p>
      ${waiting.map(o=>`<div class="kv"><span>${esc(o.customer||"Customer")}, ${esc(o.id)}, ${money(o.totalCents)}</span>
        ${S.role==="manager"||S.role==="owner"?`<button class="quiet" data-cancel-waiting="${esc(o.id)}" type="button">Cancel</button>`:""}</div>`).join("")}</section>`:""}
    </div><div class="col is-out" data-keep="out">${lane("ready","Ready","Nothing is waiting to be collected.")}${lane("delivery","In delivery","No orders are on the road.")}</div></div>`;
}
/* Prep time and pausing in one place. */
function kitchenSheet(){
  const until=CD.getConfig().pausedUntil,paused=until>Date.now(),now=defaultPrep();let mins=now;
  openSheet(`<h2>Prep time</h2><p class="sub">For every new order. You can still change it when you accept one.</p>
    <div id="svcError"></div>${prepStepper(now)}
    <button class="btn btn-p btn-block" id="prepSave" type="button" hidden>Save</button>
    <h2 class="kit-pause">${paused?"Orders are paused":"Pause new orders"}</h2>
    <p class="sub">${paused?`Orders for right away start again at ${clock(until)}. Customers can still order for later.`:"Orders you already have are not affected. Customers can still order for later."}</p>
    ${paused?`<button class="btn btn-p btn-block" data-pause="0" type="button">Take orders again now</button>`
      :`<div class="picks">${[15,30,60].map(m=>`<button class="pick" data-pause="${m}" type="button"><b>${m}</b> min</button>`).join("")}</div>`}
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"kitchen");
  $("sheetClose").onclick=closeSheet;
  wirePrep(()=>mins,m=>{mins=m;$("prepSave").hidden=m===now;$("prepSave").textContent=`Save ${m} min`;});
  $("prepSave").onclick=()=>saveService({prepMinutes:mins},"Prep time is now "+mins+" minutes.");
  document.querySelectorAll("[data-pause]").forEach(b=>b.onclick=()=>{const m=+b.dataset.pause;
    saveService({pausedUntil:m?Date.now()+m*60000:0},m?"New orders are paused for "+m+" minutes.":"You are taking orders again.");});
}
/* ---------- the open order ---------- */
const canSendBack=()=>S.role==="manager"||S.role==="owner";
/* The server's own limit: after delivery only the food can go back, the fee and the driver's tip stay. */
const foodOnly=o=>o.status==="delivered";
function refundLeft(o){return Math.max(0,(foodOnly(o)?(o.foodCents||0)-(o.discountCents||0):o.totalCents||0)-(o.refund?o.refund.amountCents:0));}
function orderHtml(o){
  const f=timeFace(o),d=dlvNow[o.uuid],past=!laneOf(o),rs=o.refund?refundState(o):"",act=orderAction(o),c=driverChat(o);
  const msgs=unreadCount(o),drv=driverUnread(o),sub=o.substituteRequest;
  /* A delivery company reports these two by itself, so here they are only a quiet fallback. */
  const quiet=d&&d.driver&&["pickedup","delivered"].some(a=>act.includes(`data-act="${a}"`));
  const tool=(id,ic,label,n,cls)=>`<button class="tool" id="${id}" type="button">${icon(ic)}<span>${label}</span>${n?`<b class="cnt ${cls||""}">${n}</b>`:""}</button>`;
  const rows=`${moneyRows(o)}
    ${o.refund?`<div class="kv"><span>${rs==="pending"?"Refund recorded, not sent yet":rs==="failed"?"Refund failed, not sent":"Sent back to the customer"}</span><span>${money(o.refund.amountCents)}</span></div>`:""}
    ${dlvMoney(d,o)}`;
  return `<div class="tic-top"><button class="tic-back" id="orderBack" type="button" aria-label="Back to the list">${icon("left")}</button>
      <div class="grow"><h1>${esc(o.customer||"Customer")}</h1><p class="s">${howText(o)} · ${esc(o.id)} · ${esc(stateText(o))}</p></div>${minBox(o,true)}</div>
    <div class="tic-body">
    ${o.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(o.allergy)}</span></p>`:""}
    ${o.fulfilment==="delivery"&&o.uuid?`<div id="dlvSlot"></div>`:""}
    ${holdNote(o,"Do not prepare yet. Start cooking "+fmtTime(startCookAt(o))+".")}${missNote(o)}
    ${askedBox(o)}
    ${rs==="pending"?`<div class="note note-amber">This refund is recorded but has not reached the customer's card yet.${canSendBack()?` <button class="btn btn-s btn-block" id="retryRefundBtn" type="button">Try the refund again</button>`:" A manager or owner can try it again from this order."}</div>`:""}
    ${rs==="failed"?`<div class="note note-err">The refund could not be sent to the customer's card.${canSendBack()&&refundLeft(o)>0?" Send it again under More, or contact PlateBy support.":" Contact PlateBy support."}</div>`:""}
    ${sub?`<div class="note ${sub.state==="pending"?"note-amber":"note-info"}">Substitute for ${esc(sub.item)}: ${esc(sub.proposal)}. ${sub.state==="pending"?"Waiting for the customer. If there is no reply in 5 minutes, call them.":"The customer "+esc(sub.state)+" it."}</div>`:""}
    ${o.rating?`<div class="tic-rate"><b>${esc(firstName(o))} rated this order</b>${stars(o.rating)}${o.ratingComment?`<p>“${esc(o.ratingComment)}”</p>`:""}</div>`:""}
    ${changeLines(o)}
    ${o.kitchenNote?`<p class="order-note">${icon("chat")}<span>${esc(o.kitchenNote)}</span></p>`:""}
    ${o.notes?`<p class="tic-line">${o.fulfilment==="delivery"?"For the driver":"Note"}: ${esc(o.notes)}</p>`:""}
    ${o.address?`<p class="tic-line">${esc(o.address)}</p>`:""}
    ${f.line&&!notYet(o)&&!missed(o)?`<p class="tic-line s">${esc(f.line)}</p>`:""}
    ${past?`<div class="paid-open">${rows}</div>`:`<details class="paid" id="paidBox" ${S.paidOpen?"open":""}><summary><span>${o.source==="phone"?"Pay at the counter":"Paid"} <b>${money(nowOf(o).total)}</b></span>${icon("chev")}</summary>${rows}</details>`}
    <div id="orderError"></div></div>
    <div class="tic-foot">${act?`<div class="act">${quiet?act.replace("btn-p","btn-s"):act}</div>`:""}
    <div class="tools">${tool("chatBtn","chat","Customer",msgs)}${c&&(c.open||(c.messages||[]).length)?tool("drvChatBtn","car","Driver",drv,"is-driver"):""}${tool("printBtn","print","Print")}${tool("moreBtn","dots","More")}</div></div>`;
}
function drawOrder(){
  const root=$("order");if(!root||drawBusy)return;
  const on=S.role&&S.screen==="app"&&["orders","history"].includes(S.nav),o=openNow();
  root.className=!on||(!o&&isPhone())?"":"is-on at-"+S.nav;
  document.body.classList.toggle("has-order",!!(o&&isPhone()));
  if(!root.className){root.innerHTML="";tick={html:"",id:""};dropMap();return;}
  if(!o){dropMap();
    const html=S.nav==="history"?`<div class="calm"><p>Tap an order to see it here.</p></div>`:`<div class="calm"><span>${icon("tick")}</span><h2>All caught up</h2><p>New orders open here with a sound.</p></div>`;
    if(tick.html!==html){root.innerHTML=html;tick={html,id:""};}return;}
  if(dlv.uuid!==o.uuid)dropMap();
  const html=orderHtml(o);if(tick.html===html&&tick.id===o.id)return;
  drawBusy=true;
  const body=root.querySelector(".tic-body"),y=body&&tick.id===o.id?body.scrollTop:0,typed=document.activeElement&&root.contains(document.activeElement)?document.activeElement.id:"";
  if(dlv.el)dlv.el.remove();
  root.innerHTML=html;tick={html,id:o.id};
  const slot=$("dlvSlot");
  if(slot){if(!dlv.el){dlv.uuid=o.uuid;dlv.el=document.createElement("div");dlv.el.id="dlvBox";if(dlvNow[o.uuid])drawDelivery(o);loadDelivery(o.uuid);}slot.replaceWith(dlv.el);}
  root.querySelector(".tic-body").scrollTop=y;if(typed&&$(typed))$(typed).focus({preventScroll:true});
  drawBusy=false;wireOrder(o);
}
function wireOrder(o){
  const on=(id,fn)=>{const b=$(id);if(b)b.onclick=fn;},now=()=>CD.getOrder(o.id)||o;
  on("orderBack",closeOrder);on("chatBtn",()=>chatSheet(now()));on("drvChatBtn",()=>driverSheet(now()));
  on("printBtn",()=>printReceipt(now()));on("moreBtn",()=>moreSheet(now()));
  const p=$("paidBox");if(p)p.ontoggle=()=>{S.paidOpen=p.open;};
  document.querySelectorAll("#order [data-act]").forEach(b=>b.onclick=()=>orderAct(b.dataset.act,o.id));
  wireAsked(o);
  on("retryRefundBtn",async()=>{const b=$("retryRefundBtn");b.disabled=true;
    try{const out=await CD.retryRefund(o.id);
      toast(out&&out.recorded_cash?"Recorded. If they paid at the counter, give the money back.":"Refund sent to the customer's card.");render();}
    catch(e){b.disabled=false;$("orderError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}});
}
function moreSheet(o){
  const left=refundLeft(o),mgr=canSendBack(),already=o.refund?o.refund.amountCents:0,d=dlvNow[o.uuid];
  const li=(id,ic,label,cls,href)=>href?`<a class="li" href="${esc(href)}">${icon(ic)}<span class="grow">${label}</span></a>`:`<button class="li ${cls||""}" id="${id}" type="button">${icon(ic)}<span class="grow">${label}</span></button>`;
  const tel=p=>"tel:"+String(p).replace(/[^+0-9]/g,"");
  const cancel=mgr&&["new","scheduled","preparing","ready"].includes(o.status)&&!fullyRefunded(o);
  const forget=S.role==="owner"&&!laneOf(o)&&!!o.phone;
  openSheet(`<h2>${esc(o.customer||"Customer")}</h2><p class="sub">${esc(o.id)}</p><div class="li-list">
    ${canChange(o)?li("subBtn","swap","Change the order"):""}
    ${o.phone?li("","phone",`Call ${esc(firstName(o))}, ${esc(niceNumber(o.phone))}`,"",tel(o.phone)):""}
    ${d&&d.company_phone?li("","phone",`Call ${esc(d.company||"the delivery company")}`,"",tel(d.company_phone)):""}
    ${mgr&&left>0&&["new","scheduled","preparing","ready","delivery","delivered","cancelled","rejected"].includes(o.status)?li("refundOpen","money","Send money back"):""}
    ${cancel?li("cancelBtn","x","Cancel the order","is-red"):""}
    ${mgr&&o.phone?li("blockOpen","lock","Block this phone number"):""}
    ${forget?li("forgetOpen","x","Delete this customer's details"):""}</div>
    ${!mgr?`<p class="hint">Cancelling and refunds need the manager or owner PIN.</p>`
      :o.status==="delivery"?`<p class="hint">This order is on its way, so it cannot be cancelled here. Call the customer or the driver if something is wrong.</p>`
      :left<=0&&already>0?`<p class="hint">${foodOnly(o)&&!fullyRefunded(o)?"All of the food price is already sent back.":"This order is fully refunded."}</p>`:""}
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"small");
  $("sheetClose").onclick=closeSheet;const on=(id,fn)=>{const b=$(id);if(b)b.onclick=fn;};
  on("subBtn",()=>changeSheet(o));on("cancelBtn",()=>cancelSheet(o));on("refundOpen",()=>refundSheet(o));on("forgetOpen",()=>forgetSheet(o));on("blockOpen",()=>blockSheet(o));
}
/* For a customer who asks for it. Their name, phone, address and messages go; the dishes and the money stay for the tax records. */
function forgetSheet(o){
  openSheet(`<h2>Delete ${esc(firstName(o))}'s details?</h2><p class="sub">Use this when a customer asks for it. The name, phone, address and messages leave all of their finished orders here. The dishes and the money stay, for your tax records.</p>
    <p class="hint">This cannot be undone. You cannot call them about these orders after that.</p><div id="sheetError"></div>
    <button class="btn btn-danger btn-block" id="forgetYes" type="button">Delete the details</button>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Go back</button>`,"small");
  $("sheetClose").onclick=()=>moreSheet(CD.getOrder(o.id)||o);
  $("forgetYes").onclick=async()=>{const b=$("forgetYes");b.disabled=true;
    try{const r=await CD.forgetCustomer(o.id);if(S.older)S.older=S.older.map(x=>CD.getOrder(x.id)||x);closeSheet();toast(`Details removed from ${r.orders} ${r.orders===1?"order":"orders"}.`);render();}
    catch(e){b.disabled=false;$("sheetError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
}
function refundSheet(o){
  const left=refundLeft(o),already=o.refund?o.refund.amountCents:0;
  openSheet(`<h2>Send money back</h2><p class="sub">Up to ${money(left)}${already?`. Already sent back ${money(already)}`:""}. It goes to ${esc(firstName(o))}'s card.${foodOnly(o)?" After delivery only the food and its tax can go back, not the delivery fee or tip.":""}</p>
    <div class="field"><label for="refundAmt">Amount ($)</label><input id="refundAmt" type="text" inputmode="decimal" placeholder="0.00"><p class="field-err" id="refundAmtErr" hidden></p></div>
    <button class="chip refund-all" id="refundAll" type="button">All of it, ${money(left)}</button>
    <div class="field"><label for="refundReason">Reason</label><input id="refundReason" type="text" maxlength="200" placeholder="Missing item, cold food"><p class="field-err" id="refundReasonErr" hidden></p></div>
    <div id="sheetError"></div>
    <button class="btn btn-p btn-block" id="refundBtn" type="button">Send refund</button>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Go back</button>`,"small");
  $("sheetClose").onclick=()=>moreSheet(CD.getOrder(o.id)||o);
  $("refundAll").onclick=()=>{$("refundAmt").value=(left/100).toFixed(2);};
  $("refundBtn").onclick=async()=>{
    const amt=strictMoneyCents($("refundAmt").value),reason=$("refundReason").value.trim(),b=$("refundBtn");
    const err=(id,msg)=>{$(id+"Err").textContent=msg;$(id+"Err").hidden=false;$(id).focus();};
    $("refundAmtErr").hidden=true;$("refundReasonErr").hidden=true;
    if(amt==null||amt<=0)return err("refundAmt","Type an amount above $0, like 5.00.");
    if(amt>left)return err("refundAmt","That is more than the "+money(left)+" left to send back.");
    if(!reason)return err("refundReason","Type the reason.");
    b.disabled=true;
    try{await CD.refund(o.id,amt,reason,S.role);
      toast(already+amt>=(o.totalCents||0)?"Full refund sent. The order leaves the list.":money(amt)+" sent back. The order stays open.");
      closeSheet();render();}
    catch(e){b.disabled=false;$("sheetError").innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}};
}
/* ---------- the delivery part of an order ---------- */
function dlvMoney(d,o){
  if(!d||!d.price_cents||["cancelled","cannot_cover","not_routed"].includes(d.status))return"";
  /* Noor, Dec 22: the customer pays the first company's price, less any offer of yours. What the company
     charges above that, you cover; what it charges less, you keep. Same figures as "You owe" below. */
  const gap=o&&o.feeCents!=null?(d.price_cents||0)-(o.feeCents||0):0;
  return `<div class="kv"><span>You owe ${esc(d.company||"the delivery company")}</span><span>${money((d.price_cents||0)+(d.tip_cents||0))}</span></div>
    ${gap?`<div class="kv"><span>${gap>0?"Delivery you covered":"Delivery fee you keep"}</span><span>${money(Math.abs(gap))}</span></div>`:""}
    <p class="hint">Their delivery price ${money(d.price_cents)}${d.tip_cents?` plus the customer's ${money(d.tip_cents)} tip`:""}${gap?`. The customer paid ${money(o.feeCents)} for delivery`:""}. You pay them directly. Nothing is taken automatically.</p>`;
}
function drawDelivery(o,err){
  const el=dlv.el,d=dlvNow[o.uuid];if(!el||dlv.uuid!==o.uuid)return;
  if(!el.firstChild)el.innerHTML=`<div id="dlvInfo"></div><div class="map" id="dlvMap" hidden><div class="map-in"></div><button class="map-big" id="mapBig" type="button">Bigger</button><p class="map-off" hidden>The map did not load. The driver's place comes back when the internet does.</p></div><div id="dlvTurns"></div><div id="dlvFoot"></div>`;
  const info=el.querySelector("#dlvInfo"),foot=el.querySelector("#dlvFoot"),box=el.querySelector("#dlvMap");
  const put=(n,h)=>{if(n.dataset.html!==h){n.innerHTML=h;n.dataset.html=h;}};
  if(err&&!d){put(info,`<p class="hint">${esc(err)}</p>`);return;}
  if(!d||(d.status==="not_sent"&&!d.can_send&&!cfg().delivery_connection_on)){put(info,"");put(foot,"");box.hidden=true;return;}
  const st=d.status||"not_sent",who=esc(drvName(d)),bad=["cancelled","cannot_cover","not_routed"].includes(st),moving=["assigned","at_restaurant","picked_up"].includes(st);
  const head=st==="assigned"?(etaOk(d.eta_pickup_at)?`${who} is ${etaMins(d.eta_pickup_at)} min away`:`${who} is coming for it`)
    :st==="at_restaurant"?(farAway(d)?`${who} is ${farText(farAway(d))} away, marked as arrived`:`${who} is here for it`)
    :st==="picked_up"?(etaOk(d.eta_dropoff_at)?`${who} is ${etaMins(d.eta_dropoff_at)} min from ${esc(firstName(o))}`:`${who} is on the way to ${esc(firstName(o))}`)
    :st==="delivered"?"Delivered"+(d.delivered_at?" at "+clock(new Date(d.delivered_at).getTime()):""):esc(DLV_STATUS[st]||st);
  const L=d.driver_location,seen=L&&L.at?Math.max(0,Math.floor((Date.now()-new Date(L.at).getTime())/60000)):null,map=moving&&L&&L.lat!=null;
  const age=!map?"":err?`<span class="is-old">No connection</span>`:seen==null?"":seen<2?`<span class="is-live">Live</span>`:`<span class="is-old">Seen ${seen<120?seen+" min":Math.round(seen/60)+" hours"} ago</span>`;
  put(info,`<div class="dlv-head ${bad?"is-bad":""}"><b>${head}</b>${age}</div>`);
  const p=d.proof;
  put(foot,`${d.company||["new","offering","assigned","at_restaurant"].includes(st)&&!bad?`<p class="s dlv-by">${d.company?esc(d.company)+". ":""}${["new","offering","assigned","at_restaurant"].includes(st)?`The driver will show order ${esc(o.id)}.`:""}${moving&&!map?" The map shows here once the driver's phone sends their place.":""}</p>`:""}
    ${d.no_driver?`<div class="note note-amber">No driver has taken it yet.${d.company_phone?` <a class="btn btn-s btn-block" href="tel:${esc(String(d.company_phone).replace(/[^+0-9]/g,""))}">Call ${esc(d.company||"the delivery company")}</a>`:""}</div>`:""}
    ${bad&&d.problem?`<p class="s">${esc(String(d.problem).charAt(0).toUpperCase()+String(d.problem).slice(1))}.</p>`:""}
    ${p?`<p class="s">${p.kind==="door"?"Left at the door":"Handed to the customer"}${p.note?`. “${esc(p.note)}”`:""}</p>${p.photo_url&&/^https:\/\//.test(p.photo_url)?`<a class="btn btn-s btn-block" href="${esc(p.photo_url)}" target="_blank" rel="noopener">See the proof photo</a>`:""}${proofPlace(d)}`:""}
    ${d.can_send?`<button class="btn btn-p btn-block" id="dlvSend" type="button">${bad?"Send to delivery again":"Send to delivery"}</button>`
      :st==="not_sent"&&d.why_not&&!/pickup/i.test(d.why_not)?`<p class="s">${esc(d.why_not)}</p>`:""}<div id="dlvErr"></div>`);
  const pm=foot.querySelector("#proofMapBtn");if(pm)pm.onclick=()=>proofMapSheet(d);
  const b=foot.querySelector("#dlvSend");if(b)b.onclick=async()=>{b.disabled=true;
    try{await DL.send(o.uuid);toast("Sending to your delivery company.");loadDelivery(o.uuid);}
    catch(e){b.disabled=false;foot.querySelector("#dlvErr").innerHTML=`<div class="note note-err" role="alert">${esc(e.message)}</div>`;}};
  const was=box.hidden;box.hidden=!map;if(map)showDriver(box,d,o,was);
  if(!map||(st==="at_restaurant"&&!farAway(d))){dlv.road=null;}
  if(map)followRoad(d,o);else drawTurns(o);
}
async function loadDelivery(uuid){
  if(!DL||!uuid)return;let err="";
  try{dlvNow[uuid]=await DL.status(uuid);}catch(e){err=e.message;}
  if(!S.role)return;
  const o=openNow();if(o&&o.uuid===uuid){drawDelivery(o,err);drawOrder();}
}
/* The open order every 10 seconds, the others on the board every 30 (for "Maya is here"). */
let dlvTurn=0;
setInterval(()=>{
  if(!S.role||S.screen!=="app"||document.hidden||!DL)return;
  const o=openNow();if(o&&o.fulfilment==="delivery"&&laneOf(o))loadDelivery(o.uuid);
  if(++dlvTurn%3===1&&S.nav==="orders"&&cfg().delivery_connection_on)
    boardOrders().filter(x=>x.fulfilment==="delivery"&&!unaccepted(x)&&x.uuid&&(!o||x.id!==o.id)).slice(0,12).forEach(x=>loadDelivery(x.uuid));
},10000);
/* ---------- the map: loaded only when a driver has to be shown ---------- */
function loadMapKit(){
  if(mapKit)return mapKit;
  mapKit=new Promise((yes,no)=>{
    const css=document.createElement("link");css.rel="stylesheet";css.href="maplibre/maplibre-gl.css";document.head.appendChild(css);
    const js=document.createElement("script");js.src="maplibre/maplibre-gl-csp.js";
    js.onload=()=>{if(!window.maplibregl)return js.onerror(); /* arrived broken: say so and try again */maplibregl.setWorkerUrl(new URL("maplibre/maplibre-gl-csp-worker.js",location.href).href);yes();};
    js.onerror=()=>{mapKit=null;js.remove();css.remove();no(new Error("map"));};document.head.appendChild(js);});
  return mapKit;
}
function dropMap(){
  if(dlv.map)try{dlv.map.remove();}catch(e){}
  if(dlv.el)dlv.el.remove();
  dlv={uuid:"",el:null,map:null,marks:{},hands:false,fit:""};
}
function showDriver(box,d,o,first){
  const big=box.querySelector("#mapBig"),me=dlv;
  if(first||!big.onclick)big.onclick=()=>{const on=box.classList.toggle("is-big");big.textContent=on?"Smaller":"Bigger";
    if(me.map){me.map.resize();me.hands=false;fitMap(true);}if(on)box.scrollIntoView({block:"nearest"});};
  loadMapKit().then(()=>{
    if(dlv!==me||!me.el)return;
    if(!me.map){
      const off=box.querySelector(".map-off");me.marks={};me.fit="";
      me.map=new maplibregl.Map({container:box.querySelector(".map-in"),style:"https://tiles.openfreemap.org/styles/positron",center:[+d.driver_location.lng,+d.driver_location.lat],zoom:13,attributionControl:{compact:false},dragRotate:false,pitchWithRotate:false});
      me.map.touchZoomRotate.disableRotation();
      /* No map pictures: say so, drop this try, and the next check of the driver tries again. */
      let up=false;const m=me.map;m.on("style.load",()=>{up=me.up=true;off.hidden=true;drawRoad();});
      m.on("error",()=>{if(up||me.map!==m)return;off.hidden=false;me.map=null;me.up=false;me.marks={};setTimeout(()=>{try{m.remove();}catch(e){}},0);});
      ["dragstart","wheel","touchstart"].forEach(ev=>me.map.on(ev,()=>{me.hands=true;}));
    }
    placeMarks(d);
  }).catch(()=>{if(dlv===me)box.querySelector(".map-off").hidden=false;});
}
function mark(kind,lng,lat,html){
  const m=dlv.marks[kind];if(m){m.el.innerHTML!==html&&(m.el.innerHTML=html);return m;}
  const w=document.createElement("div");w.className="mk is-"+kind;w.innerHTML=html;
  return dlv.marks[kind]={el:w,at:[lng,lat],pin:new maplibregl.Marker({element:w}).setLngLat([lng,lat]).addTo(dlv.map)};
}
function placeMarks(d){
  const sh=cfg().shelf||{},home=sh.location&&sh.location.lat!=null?[+sh.location.lng,+sh.location.lat]:null,to=d.dropoff&&d.dropoff.lat!=null?[+d.dropoff.lng,+d.dropoff.lat]:null;
  if(home)mark("home",home[0],home[1],icon("orders"));
  if(to)mark("to",to[0],to[1],"");
  const at=[+d.driver_location.lng,+d.driver_location.lat],m=mark("driver",at[0],at[1],esc(drvName(d)==="The driver"?"Driver":drvName(d)));
  /* Glides to the new place instead of jumping. */
  if(m.at[0]!==at[0]||m.at[1]!==at[1]){const from=m.at,t0=performance.now(),me=dlv;m.at=at;cancelAnimationFrame(m.raf);
    const go=t=>{if(dlv!==me)return;const k=Math.min(1,(t-t0)/1500),e=k*(2-k);m.pin.setLngLat([from[0]+(at[0]-from[0])*e,from[1]+(at[1]-from[1])*e]);if(k<1)m.raf=requestAnimationFrame(go);};m.raf=requestAnimationFrame(go);}
  dlv.points=[at,d.status==="picked_up"?to:home].filter(Boolean).concat(dlv.road?dlv.road.left:[]);
  fitMap(dlv.fit!==d.status);dlv.fit=d.status;
}
/* Keeps the driver and where they are going in view, unless somebody moved the map by hand. */
function fitMap(now){
  const p=dlv.points;if(!p||!p.length||!dlv.map||(dlv.hands&&!now))return;
  const b=p.reduce((x,y)=>x.extend(y),new maplibregl.LngLatBounds(p[0],p[0]));
  dlv.map.fitBounds(b,{padding:{top:64,bottom:48,left:56,right:56},maxZoom:15,duration:now?0:900});
}
/* ---------- the road ahead and its turns (OSRM, the same directions the driver app uses) ---------- */
const metres=(a,b)=>{const k=111320,x=(b[0]-a[0])*k*Math.cos(a[1]*Math.PI/180),y=(b[1]-a[1])*k;return Math.hypot(x,y);};
const farText=m=>m>=1000?(m/1000).toFixed(m>=10000?0:1)+" km":(m>=100?Math.round(m/50)*50:Math.max(10,Math.round(m/10)*10))+" m";
/* The nearest place on the route: how far off it is, which piece of the line, and the point itself. */
function onRoad(at,line){
  let best={off:Infinity,i:0,p:line[0]};const c=Math.cos(at[1]*Math.PI/180);
  for(let i=0;i<line.length-1;i++){
    const a=line[i],b=line[i+1],vx=(b[0]-a[0])*c,vy=b[1]-a[1],n=vx*vx+vy*vy,t=n?Math.max(0,Math.min(1,((at[0]-a[0])*c*vx+(at[1]-a[1])*vy)/n)):0;
    const p=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],off=metres(at,p);if(off<best.off)best={off,i,p};}
  return best;
}
function turnText(s,place){
  const m=s.maneuver||{},mod=m.modifier||"",on=s.name?" onto "+s.name:"";
  switch(m.type){
    case"arrive":return"Arrive at "+place;
    case"depart":return"Head "+["north","northeast","east","southeast","south","southwest","west","northwest"][Math.round((m.bearing_after||0)/45)%8]+(s.name?" on "+s.name:"");
    case"roundabout":case"rotary":return"At the roundabout, take exit "+(m.exit||1)+on;
    case"merge":return"Merge"+on;
    case"on ramp":return"Take the ramp"+on;
    case"off ramp":return"Take the exit"+on;
    case"fork":return"Keep "+(mod.includes("left")?"left":"right")+" at the fork"+on;
    case"continue":case"new name":return(mod&&mod!=="straight"&&mod!=="uturn"?"Keep "+mod.replace("slight ",""):mod==="uturn"?"Make a U-turn":"Continue straight")+on;
    default:return(mod==="uturn"?"Make a U-turn":!mod||mod==="straight"?"Continue straight":"Turn "+mod)+on;}
}
const TURN={left:"M20 18v-5a4 4 0 0 0-4-4H5M9 5 5 9l4 4",right:"M4 18v-5a4 4 0 0 1 4-4h11M15 5l4 4-4 4",straight:"M12 20V5M6 11l6-6 6 6",uturn:"M8 20V9a4 4 0 0 1 8 0v7M12 13l4 4 4-4",arrive:"M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"};
function turnIcon(s){const m=s.maneuver||{},d=m.modifier||"",k=m.type==="arrive"?"arrive":m.type==="depart"?"straight":d.includes("uturn")?"uturn":d.includes("left")?"left":d.includes("right")?"right":"straight";
  return`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${TURN[k]}"/></svg>`;}
async function followRoad(d,o){
  const me=dlv,sh=cfg().shelf||{},home=sh.location&&sh.location.lat!=null?[+sh.location.lng,+sh.location.lat]:null,drop=d.dropoff&&d.dropoff.lat!=null?[+d.dropoff.lng,+d.dropoff.lat]:null;
  const to=d.status==="picked_up"?drop:d.status==="assigned"||farAway(d)?home:null,at=[+d.driver_location.lng,+d.driver_location.lat];
  if(!to){me.road=null;drawRoad();drawTurns(o);return;}
  const key=o.uuid+d.status;if(me.road&&me.road.key!==key)me.road=null;
  let hit=me.road&&onRoad(at,me.road.line);
  if((!hit||hit.off>90)&&!me.asking&&(me.askedKey!==key||Date.now()-(me.asked||0)>9000)){
    me.asking=true;me.asked=Date.now();me.askedKey=key;
    try{
      const res=await fetch(`https://router.project-osrm.org/route/v1/driving/${at.join(",")};${to.join(",")}?overview=full&geometries=geojson&steps=true`,{signal:AbortSignal.timeout(8000)});
      const r=(await res.json()).routes[0],line=r.geometry.coordinates,steps=(r.legs[0]||{}).steps||[];let from=0;
      /* Where along the line each turn is. */
      const turns=steps.map(s=>{let i=from,b=Infinity;for(let k=from;k<line.length;k++){const m=metres(line[k],s.maneuver.location);if(m<b){b=m;i=k;}if(m<1)break;}from=i;return{s,i};});
      me.road={key,line,turns,left:line};
    }catch(e){if(hit)me.road=null;}
    me.asking=false;if(dlv!==me)return;
    const now=dlvNow[o.uuid];/* The status moved on while we asked: that line is for the wrong place, so ask for the right one now. */
    if(!now||o.uuid+now.status!==key){me.road=null;drawRoad();drawTurns(o);if(now&&now.driver_location&&["assigned","at_restaurant","picked_up"].includes(now.status))followRoad(now,o);return;}
    if(now.driver_location){at[0]=+now.driver_location.lng;at[1]=+now.driver_location.lat;}
    hit=me.road&&onRoad(at,me.road.line);
    if(me.road){const now2=me.road;now2.first=true;}
  }
  const q=me.road;
  if(q&&hit){q.left=[hit.p].concat(q.line.slice(hit.i+1));q.i=hit.i;
    let m=0,prev=hit.p;q.far=[];for(let k=hit.i+1;k<q.line.length;k++){m+=metres(prev,q.line[k]);prev=q.line[k];q.far[k]=m;}q.total=m;}
  drawRoad();drawTurns(o);
  if(q&&q.first&&me.map){q.first=false;me.points=(me.points||[]).slice(0,2).concat(q.left);fitMap(false);}
}
function drawRoad(){
  const m=dlv.map;if(!m||!dlv.up)return;
  const data={type:"Feature",properties:{},geometry:{type:"LineString",coordinates:dlv.road?dlv.road.left:[]}},src=m.getSource("road");
  if(src){src.setData(data);return;}
  const label=(m.getStyle().layers.find(l=>l.type==="symbol")||{}).id,look={"line-cap":"round","line-join":"round"};
  m.addSource("road",{type:"geojson",data});
  m.addLayer({id:"road-edge",type:"line",source:"road",layout:look,paint:{"line-color":"#ffffff","line-width":5}},label);
  m.addLayer({id:"road",type:"line",source:"road",layout:look,paint:{"line-color":"#2a1408","line-width":2.5}},label);
}
function drawTurns(o){
  const box=dlv.el&&dlv.el.querySelector("#dlvTurns"),q=dlv.road,d=dlvNow[o.uuid];if(!box)return;
  let html="";
  if(q&&q.far&&d){
    const place=d.status==="picked_up"?firstName(o)+"'s address":"the restaurant",rest=q.turns.filter(t=>t.i>q.i&&(t.s.maneuver||{}).type!=="depart");
    const row=t=>`${turnIcon(t.s)}<span class="grow">${esc(turnText(t.s,place))}</span><span class="turn-far">${esc(farText(q.far[t.i]||0))}</span>`;
    if(rest.length)html=`<details class="turns" ${dlv.turnsOpen?"open":""}><summary><span class="turn-next">${row(rest[0])}</span><span class="turn-more">${rest.length>1?`All ${rest.length} turns`:"Last turn"}, ${esc(farText(q.total))} to go${icon("chev")}</span></summary><ol>${rest.slice(1).map(t=>`<li>${row(t)}</li>`).join("")}</ol></details>`;
  }
  if(box.dataset.html===html)return;box.dataset.html=html;box.innerHTML=html;
  const t=box.querySelector("details");if(t){const me=dlv;t.ontoggle=()=>{me.turnsOpen=t.open;};}
}
/* ---------- history ---------- */
function pastRow(o){
  const f=timeFace(o),at=openNow();
  return `<button class="past ${at&&at.id===o.id?"on":""}" data-open-order="${esc(o.id)}" type="button"><span class="s">${esc(f.small)}<br>${esc(f.big)}</span>
    <span class="grow"><b>${esc(o.customer||"Customer")}</b><span class="s">${howText(o)} · ${esc(o.id)}</span>${rateLine(o)}${o.status!=="delivered"&&!fullyRefunded(o)?`<span class="badge">${esc(STATUS_LABEL[o.status]||o.status)}</span>`:""}${refundBadge(o)}</span>
    <span class="past-sum">${money(nowOf(o).total)}</span></button>`;
}
