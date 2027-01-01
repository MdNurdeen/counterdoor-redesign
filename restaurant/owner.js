/* The owner's page: every choice in its own row, with an icon and what it is set to now, so nothing has to be opened to be found
   (Noor, Dec 28: owners must see their options at once; it is their money and their decision). Each page holds one choice and saves
   only that choice. Loaded before app.js and uses its helpers when it runs. */
"use strict";
const OWNER_ICONS={
  basket:'<path d="M4 9h16l-1.6 11H5.6zM8 9l3-6M16 9l-3-6M10 13v3M14 13v3"/>',
  bike:'<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17 9 9h6l3.5 8M9 9l4 8h-7.5M14 6h2.5"/>',
  tag:'<path d="M3 11V4h7l11 11-7 7zM7.5 8h.01"/>',
  percent:'<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  bank:'<path d="M3 9.5 12 4l9 5.5zM5 10v8M10 10v8M14 10v8M19 10v8M3 21h18"/>',
  tick:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  card:'<path d="M3 5h18v14H3zM3 10h18M7 15h4"/>',
  bag:'<path d="M5 8h14l1 13H4zM9 8V6a3 3 0 0 1 6 0v2"/>',
  cal:'<path d="M4 6h16v15H4zM4 11h16M8 3v5M16 3v5M9.5 14l5 4.5M14.5 14l-5 4.5"/>',
  pot:'<path d="M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM2 11h3M19 11h3M9 7c0-1.5 1-1.5 1-3M14 7c0-1.5 1-1.5 1-3"/>',
  undo:'<path d="M4 9h11a5 5 0 0 1 0 10H9M8 5 4 9l4 4"/>',
  store:'<path d="M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-5h4v5"/>',
  key:'<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3"/>',
  screen:'<path d="M5 3h14v18H5zM11 18h2"/>', user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c.5-4.5 4-6 8-6s7.5 1.5 8 6"/>',
  link:'<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
};
const oIcon=n=>OWNER_ICONS[n]?`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${OWNER_ICONS[n]}</svg>`:icon(n);
const oMoney=c=>c%100?money(c):"$"+c/100;
const cutHours=()=>Number(cfg().scheduled_cutoff_hours)>0?Number(cfg().scheduled_cutoff_hours):2;
function hoursText(h){
  h=h||{};const days=DAYS.map(([d])=>h[d]&&h[d].always?"24 hours":h[d]&&h[d].open&&!h[d].closed?hpTime(h[d].open)+" to "+hpTime(h[d].close):"");
  const open=days.filter(Boolean);if(!open.length)return"Not set";
  return new Set(open).size>1?"Different by day":open[0]+(open.length===7?", every day":", "+open.length+" days");
}
function offersText(){const o=cfg().delivery_offers||{},t=[];
  if(o.free_over_cents)t.push("Free over "+oMoney(o.free_over_cents));if(o.free_within_km)t.push("Free within "+Number(o.free_within_km)+" km");if(o.off_cents)t.push(oMoney(o.off_cents)+" off");
  return t.join(", ")||"No offers";}
/* One day at a time, saved at once: closed, or other hours. Days that have passed are dropped. */
const isoToday=()=>new Date().toLocaleDateString("en-CA",{timeZone:(rest()||{}).timezone||"America/Halifax"});
function daysOff(){const t=isoToday();return(Array.isArray(cfg().holiday_overrides)?cfg().holiday_overrides:[]).filter(h=>h&&/^\d{4}-\d\d-\d\d$/.test(h.date)&&h.date>=t).sort((a,b)=>a.date<b.date?-1:1);}
const dayOffName=d=>new Date(d+"T12:00:00").toLocaleDateString("en-CA",{weekday:"short",month:"short",day:"numeric"});
const dayOffHours=h=>h.closed?"Closed":h.always?"24 hours":hpTime(h.open)+" to "+hpTime(h.close);
function daysOffText(){const l=daysOff();return l.length?dayOffName(l[0].date)+", "+dayOffHours(l[0]).toLowerCase()+(l.length>1?", and "+(l.length-1)+" more":""):"None planned";}
function daysOffPage(){const l=daysOff(),t=isoToday();
  return `${l.length?`<div class="card">${l.map((h,i)=>`<div class="hp-dish"><div class="row"><span class="grow"><b>${esc(dayOffName(h.date))}</b><br><span class="hint">${esc(dayOffHours(h))}</span></span><button class="quiet" data-off-del="${i}" type="button" aria-label="Remove ${esc(dayOffName(h.date))}">Remove</button></div></div>`).join("")}</div>`:""}
    <div class="card"><h3>Add a day</h3>
      <div class="field"><label for="offDate">Date</label><input id="offDate" type="date" min="${t}">${fieldErr("offDate")}</div>
      <div class="field"><label for="offState">On this day</label><select id="offState"><option value="closed">Closed all day</option><option value="open">Other hours</option></select></div>
      <div class="grid2" id="offTimes" hidden><div class="field"><label for="offOpen">Opens</label><input id="offOpen" type="time"></div><div class="field"><label for="offClose">Closes</label><input id="offClose" type="time"></div></div>${fieldErr("offClose")}
      <button class="btn btn-p btn-block" id="offAdd" type="button" style="margin-top:14px">Add this day</button></div>`;}
function bindDaysOff(){
  const st=$("offState");if(!st)return;const show=()=>{$("offTimes").hidden=st.value!=="open";};st.onchange=show;show();setTimeout(show,0); /* again once the form has its old answers back */
  const save=(l,say)=>guard(async()=>{await CD.updateRestaurantContent({holiday_overrides:l});S.notice=say;});
  document.querySelectorAll("[data-off-del]").forEach(b=>b.onclick=()=>{const l=daysOff(),[x]=l.splice(+b.dataset.offDel,1);save(l,dayOffName(x.date)+" is back to normal hours.");});
  $("offAdd").onclick=()=>guard(async()=>{
    const date=$("offDate").value,open=$("offOpen").value,close=$("offClose").value,other=st.value==="open";
    if(!date||date<isoToday())fieldFail("offDate","Pick a day from today on.");
    if(other&&(!open||!close||open===close))fieldFail("offClose","Pick when you open and when you close.");
    await CD.updateRestaurantContent({holiday_overrides:daysOff().filter(h=>h.date!==date).concat(other?{date,open,close}:{date,closed:true})});
    S.notice=dayOffName(date)+(other?" has its own hours now.":" is closed now.");
    setTimeout(()=>{if($("offDate")){$("offDate").value="";$("offState").value="closed";$("offOpen").value=$("offClose").value="";$("offTimes").hidden=true;}},0);});
}
/* [group, [id, icon, title, value now, "todo" when it needs the owner]] */
function ownerGroups(){
  const c=cfg(),r=rest()||{},del=c.delivery_enabled!==false,pick=c.pickup_enabled!==false,fee=companyFee(),n=menuItems().length,p=S.pinStatus||{},off="Delivery is off";
  return[
    ["What customers pay",[
      ["minimum","basket","Minimum order",!del?off:c.minimum_order_cents?oMoney(c.minimum_order_cents)+" for delivery":"No minimum"],
      ["fee","bike","Delivery fee",!del?off:fee?"Set by "+fee.company:`${oMoney(c.fee_base_cents||500)} up to ${Number(c.fee_base_km||3)} km, then ${oMoney(c.fee_per_km_cents||100)} per km`],
      ["offers","tag","Delivery offers",!del?off:offersText()],
      ["tax","percent","Tax",pct(c.tax_rate_bp==null?1400:c.tax_rate_bp)+(c.tax_info&&c.tax_auto!==false?", automatic":", set by you")],
      payRow()]],
    ["Taking orders",[
      ["types","bag","Pickup and delivery",pick&&del?"Both on":pick?"Pickup only":del?"Delivery only":"Both off"],
      ["hours","clock","Opening hours",hoursText(c.hours)],
      ["daysoff","cal","Holidays and days off",daysOffText()],
      ["cook","pot","Cooking time",realPrep(c.prep_default_min,PREP_DEFAULT)+" minutes"],
      ["cancel","undo","Cancelling scheduled orders","Until "+cutHours()+(cutHours()===1?" hour":" hours")+" before"],
      ["delivery","car","Delivery companies",c.delivery_connection_on?"Connected":"Not connected"]]],
    ["Your menu and page",[
      ["menu","menu","Menu",n+(n===1?" dish":" dishes"),n?"":"todo"],
      ["yourpage","link","Your ordering page","Link, poster, logo, colour"]]],
    ["Restaurant and app",[
      ["details","store","Restaurant details",r.address||"Add your address",r.address?"":"todo"],
      ["pins","key","PINs",p.staff_set&&p.manager_set&&p.owner_set?"Staff, manager and owner":"Not all set"],
      ["device","screen","This device","Sound, light or dark"],
      ["places","store","Your restaurants",CD.places().length>1?CD.places().length+" on this account":"Add another one"],
      planRow(),
      ["account","user","Account",status().email||"Sign out"]]]];
}
/* One account, more than one restaurant. Each has its own menu, orders, PINs and plan; this device shows one at a time. */
function placesPage(){const list=CD.places(),now=(membership()||{}).restaurantId;
  return `${list.length>1?`<div class="card">${list.map(p=>p.id===now?`<div class="place-row"><span class="grow"><b>${esc(p.name)}</b><span class="s">Open on this device</span></span>${icon("tick")}</div>`
    :`<div class="place-row"><span class="grow"><b>${esc(p.name)}</b></span><button class="btn btn-s" data-place="${esc(p.id)}" type="button" aria-label="Open ${esc(p.name)}">Open</button></div>`).join("")}</div><p class="hint">This changes only this device. You need that restaurant's PIN.</p>`:""}
    <div class="card"><div class="field"><label for="placeName">Add another restaurant</label><input id="placeName" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Punjabi Kitchen Bedford">${fieldErr("placeName")}</div>
    <p class="hint">It gets its own menu, orders, PINs and bank account. Each restaurant has its own PlateBy plan.</p>
    <button class="btn btn-p btn-block" id="placeAdd" type="button">Add restaurant</button></div>`;}
function openPlace(id){S.role=null;dropUnlock();if(CD.pinLock)CD.pinLock();
  /* Two restaurants can have the same order number, so what was already seen is forgotten too. */
  [seenKey,startKey,readKey].forEach(k=>{try{localStorage.removeItem(k);}catch(e){}});
  CD.choosePlace(id);setTimeout(()=>location.replace(location.pathname),300);}
function wirePlaces(){
  document.querySelectorAll("[data-place]").forEach(b=>b.onclick=()=>{b.disabled=true;openPlace(b.dataset.place);});
  const a=$("placeAdd");if(a)a.onclick=()=>{const name=$("placeName").value.trim();guard(async()=>{
    if(name.length<2)fieldFail("placeName","Type the restaurant name.");
    const r=await CD.addRestaurant(name);openPlace(r.restaurant_id);});};
}
const OWNER_PAGES={
  places:{t:"Your restaurants",body:()=>placesPage(),own:true},
  minimum:{t:"Minimum order",s:"The smallest food total you deliver. Pickup has no minimum.",
    body:c=>oField("minimum","Minimum order ($)",((c.minimum_order_cents||0)/100).toFixed(2),"0 means no minimum."),
    read:()=>({minimum_order_cents:Math.round(oNum("minimum","Minimum order",0,1000)*100)})},
  fee:{t:"Delivery fee",s:"What customers pay for delivery.",
    body:c=>{const z=c.delivery_zone||{};return `<div class="card">${companyFee()?companyFeeBox("set-",z).replace("add a delivery offer below","add a delivery offer"):ownFeeFields("set-",c,z)}
      <div class="field"><label for="set-zoneLabel">Area you deliver to</label><input id="set-zoneLabel" type="text" placeholder="e.g. Halifax peninsula and nearby" value="${esc(z.label||"")}"></div></div>
      <button class="quiet" data-set-page="offers" type="button">See delivery offers</button>`;},
    read:c=>{const z=c.delivery_zone||{},out={delivery_zone:{...z,label:$("set-zoneLabel").value.trim()||z.label||"",max_km:oNum("zoneMax","Farthest delivery",1,100)}};
      if($("set-feeBase"))Object.assign(out,{fee_base_cents:Math.round(oNum("feeBase","Base fee",.01,100)*100),fee_base_km:oNum("feeKm","Base distance",.5,50),fee_per_km_cents:Math.round(oNum("feePerKm","Extra per km",.01,100)*100)});
      return out;}},
  offers:{t:"Delivery offers",body:()=>offersCard(),own:true},
  tax:{t:"Tax",s:"Added to food and delivery at checkout.",body:c=>`<div class="card">${taxFields("set-",c)}</div>`,
    read:()=>{const sw=$("set-swTax");return sw&&sw.classList.contains("on")?{tax_auto:true}:{...(sw?{tax_auto:false}:{}),tax_rate_bp:Math.round(oNum("taxRate","Tax rate",0,30)*100)};}},
  types:{t:"Pickup and delivery",s:"Turn off what you do not offer.",
    body:c=>`<div class="card">${switchRow("set-swPickup","Pickup","Customers collect at the counter",c.pickup_enabled!==false)}${switchRow("set-swDelivery","Delivery","Orders go out with a delivery company",c.delivery_enabled!==false)}${fieldErr("set-swDelivery")}</div>`,
    read:()=>{const pickup_enabled=$("set-swPickup").classList.contains("on"),delivery_enabled=$("set-swDelivery").classList.contains("on");
      if(!pickup_enabled&&!delivery_enabled)fieldFail("set-swDelivery","Turn on pickup, delivery, or both. To stop orders for a while, pause them on the Orders screen.");return{pickup_enabled,delivery_enabled};}},
  hours:{t:"Opening hours",s:"When customers can order.",body:()=>`<button class="quiet" data-set-page="daysoff" type="button">Closed for a holiday? Add a day off</button>`+dayHours(),read:()=>readDayHours()},
  daysoff:{t:"Holidays and days off",s:"Customers cannot order for a day you are closed.",body:()=>daysOffPage(),own:true},
  cook:{t:"Cooking time",s:"The time a new order starts with. Staff can change it for each order.",
    body:c=>oField("prepMin","Minutes",realPrep(c.prep_default_min,PREP_DEFAULT),"From 5 to 180.","1"),read:()=>({prep_default_min:Math.round(oNum("prepMin","Cooking time",PREP_MIN,PREP_MAX))})},
  cancel:{t:"Cancelling scheduled orders",s:"Customers can cancel an order for later by themselves until this long before it. After that they have to message you. Once you accept an order, they cannot cancel it.",
    body:()=>oField("cutoff","Hours before",cutHours(),"From 1 to 72.","1"),read:()=>({scheduled_cutoff_hours:oNum("cutoff","Hours",1,72)})},
};
function oField(id,label,value,hint,step){return `<div class="card"><div class="field"><label for="set-${id}">${label}</label><input id="set-${id}" class="o-num" type="number" min="0" step="${step||"0.01"}" inputmode="decimal" value="${esc(value)}"><p class="hint">${hint}</p>${fieldErr("set-"+id)}</div></div>`;}
function oNum(id,label,min,max){const raw=$("set-"+id).value.trim(),v=Number(raw);
  if(raw===""||!isFinite(v))fieldFail("set-"+id,label+" must be a number.");
  if(v<min||v>max)fieldFail("set-"+id,`${label} must be between ${min} and ${max}.`);return v;}
function dayHours(h=cfg().hours||{},none="closed"){
  return `<div class="card o-days">${DAYS.map(([d,label])=>{const x=h[d]||{},st=x.always?"always":x.closed?"closed":x.open?"open":none;
    return `<div class="o-day" data-oday="${d}"><b>${label}</b><select id="set-state-${d}" aria-label="${label}">${[["open","Open"],["closed","Closed"],["always","24 hours"]].map(([v,t])=>`<option value="${v}" ${st===v?"selected":""}>${t}</option>`).join("")}</select>
      <span class="o-times"><input id="set-open-${d}" type="time" aria-label="${label} opens" value="${esc(x.open||"")}"><i>to</i><input id="set-close-${d}" type="time" aria-label="${label} closes" value="${esc(x.close||"")}"></span>${fieldErr("set-close-"+d)}</div>`;}).join("")}
    <button class="btn btn-s" id="copyMon" type="button">Use Monday for every day</button>
    <p class="hint">If you close after midnight, put the early-morning time, like 2:00 am.</p></div>`;}
function readDayHours(){const hours={};
  document.querySelectorAll(".o-day").forEach(row=>{const d=row.dataset.oday,st=row.querySelector("select").value,open=$("set-open-"+d).value,close=$("set-close-"+d).value,name=row.querySelector("b").textContent;
    if(st==="open"&&(!open||!close))fieldFail("set-close-"+d,name+": pick both times.");if(st==="open"&&open===close)fieldFail("set-close-"+d,name+": the two times are the same.");
    hours[d]=st==="open"?{open,close}:st==="always"?{always:true}:{closed:true};});
  if(Object.values(hours).every(x=>x.closed))fieldFail("set-close-mon","Every day is closed. Open at least one day, or pause orders on the Orders screen.");
  return{hours};}
function ownerPage(id){const p=OWNER_PAGES[id];if(!p)return"";
  return `<h2>${p.t}</h2>${p.s?`<p class="sub">${p.s}</p>`:""}${p.body(cfg())}${p.own?"":`<div class="savebar"><button class="btn btn-p btn-block" id="saveOwnerBtn" type="button">Save</button></div>`}`;}
const ownerRow=(shown)=>([id,ic,t,v,todo])=>`<button class="set-row o-row" ${id==="menu"?'id="menuPageBtn"':id==="yourpage"?'id="yourPageBtn"':`data-set-page="${id}"`} ${id===shown?'data-shown="1"':""} type="button">
    <span class="o-ic">${oIcon(ic)}</span><span class="grow"><b>${esc(t)}</b><span class="${todo?"o-todo":""}">${esc(v)}</span></span>${icon("chev")}</button>`;
function bindOwner(){
  bindDaysOff();
  wirePlaces();const b=$("saveOwnerBtn");if(b)b.onclick=()=>guard(async()=>{await CD.updateRestaurantContent(OWNER_PAGES[S.setPage].read(cfg()));S.notice="Saved.";});
  const m=$("copyMon");if(m)m.onclick=()=>{const st=document.querySelector('.o-day[data-oday="mon"] select').value,o=$("set-open-mon").value,c=$("set-close-mon").value;
    document.querySelectorAll(".o-day").forEach(r=>{const s=r.querySelector("select");s.value=st;$("set-open-"+r.dataset.oday).value=o;$("set-close-"+r.dataset.oday).value=c;});};
}
