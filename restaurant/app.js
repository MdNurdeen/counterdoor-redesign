"use strict";
const VERSION="v3.2.39";
const CD=window.CounterDoorEngine;
/* An accepted scheduled order keeps the server status "new" until cooking
   starts; the engine shows it as scheduled only while its time is ahead.
   Once the time passes it would look like a fresh order to accept again.
   It was accepted, so it stays a scheduled order (Start cooking). */
if(CD&&CD.listOrders&&CD.getOrder){
  const keep=o=>o&&o.status==="new"&&o.acceptedAt&&o.scheduledFor?Object.assign({},o,{status:"scheduled"}):o;
  const list=CD.listOrders.bind(CD),one=CD.getOrder.bind(CD);
  CD.listOrders=()=>list().map(keep);CD.getOrder=id=>keep(one(id));
}
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=c=>"$"+(Math.max(0,Math.round(c||0))/100).toFixed(2);
const ICONS={
  bell:'<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>',
  orders:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  menu:'<path d="M5 3v7a3 3 0 0 0 6 0V3M8 3v18M19 21V3c-3 1-4 4-4 8h4"/>',
  money:'<path d="M3 6h18v12H3zM3 10a4 4 0 0 0 4-4M21 14a4 4 0 0 0-4 4"/><circle cx="12" cy="12" r="2.5"/>',
  history:'<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4v4.5h4.5M12 8v4.5l3 1.8"/>',
  settings:'<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.8"/><circle cx="8" cy="17" r="2.8"/>',
  lock:'<path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  back:'<path d="M9 5h12v14H9l-6-7zM12 9.5l5 5M17 9.5l-5 5"/>',
  chev:'<path d="m9 5 7 7-7 7"/>',left:'<path d="M19 12H5M11 6l-6 6 6 6"/>',up:'<path d="M12 19V5M6 11l6-6 6 6"/>',down:'<path d="M12 5v14M6 13l6 6 6-6"/>',
  chat:'<path d="M4 5h16v11H11l-5 4v-4H4z"/>',car:'<path d="M5 11l1.6-4.5h10.8L19 11M4 11h16v6H4zM6 17v2M18 17v2M7.5 14h.1M16.5 14h.1"/>',clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  warn:'<path d="M12 4 2.5 20h19zM12 10v4.5M12 17.4v.1"/>',search:'<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  tick:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>'};
const DAYS=[["mon","Mon"],["tue","Tue"],["wed","Wed"],["thu","Thu"],["fri","Fri"],["sat","Sat"],["sun","Sun"]];
const ROLE_LABEL={staff:"Staff",manager:"Manager",owner:"Owner"};
const S={screen:"boot",authMode:"login",step:2,role:null,lockRole:"staff",entry:"",lockBusy:false,
  pinStatus:null,pinError:"",nav:"orders",orderTab:"live",menuSearch:"",moneyRange:"today",
  historySearch:"",historyFilter:"all",inviteMode:false,notice:"",error:"",busy:false,setupDone:false,lastKey:"",
  cooldownUntil:{},triesLeft:{},editingSetup:false,fieldError:null,focusField:"",linkExpired:false,
  chatOrderId:null,setPage:"",pauseMins:30,lastActivity:Date.now()};
let toastTimer=null;
function hideToast(){const t=$("toast");if(t)t.style.display="none";clearTimeout(toastTimer);}
function toast(msg,action){
  const t=$("toast");t.innerHTML="";
  const span=document.createElement("span");span.textContent=msg;t.appendChild(span);
  if(action){const b=document.createElement("button");b.type="button";b.textContent=action.label;
    b.onclick=()=>{t.style.display="none";action.fn();};t.appendChild(b);}
  t.style.display="flex";clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.style.display="none",action?8000:3800);
}
function fieldFail(id,msg){const e=new Error(msg);e.field=id;throw e;}
function fieldErr(id){return S.fieldError&&S.fieldError.id===id
  ?`<p class="field-err" role="alert">${esc(S.fieldError.msg)}</p>`:"";}
function strictMoneyCents(v){
  const t=String(v==null?"":v).trim().replace(/^\$/,"");
  if(!/^\d+(\.\d{1,2})?$/.test(t))return null;
  return Math.round(parseFloat(t)*100);
}
function validEmail(v){return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v||"").trim());}
function offlineBanner(){
  const off=(typeof navigator!=="undefined"&&navigator.onLine===false);
  return off?`<div class="banner banner-amber" role="status">You are offline. Changes will not save until the connection returns.</div>`:"";
}
function status(){return CD?CD.status():{signedIn:false,memberRole:null,email:""};}
function membership(){return CD&&CD.membership?CD.membership():null;}
function shelf(){return CD&&CD.getShelf?CD.getShelf():null;}
function rest(){const sh=shelf();return sh&&sh.restaurant?sh.restaurant:null;}
function cfg(){const sh=shelf();return sh&&sh.config?sh.config:{};}
function pinsReady(){const p=S.pinStatus;return !!(p&&p.staff_set&&p.manager_set&&p.owner_set);}
function progressKey(){const m=membership();return "cd-v2-setup-"+((m&&(m.slug||m.restaurantId))||status().email||"new");}
function loadProgress(){try{return JSON.parse(localStorage.getItem(progressKey())||"{}");}catch(e){return{};}}
function saveProgress(patch){try{const p={...loadProgress(),...patch};localStorage.setItem(progressKey(),JSON.stringify(p));}catch(e){}}
function setupComplete(){
  const p=loadProgress();if(p.done)return true;
  const r=rest(),sh=shelf();
  return !!(r&&r.name&&r.address&&r.phone&&sh&&(sh.items||[]).length&&pinsReady());
}
function customerLink(){
  const r=rest();const slug=r?r.slug:"";
  const base=new URL("../",location.href).href;
  return slug?base+"?restaurant="+encodeURIComponent(slug):base;
}
function plain(e){return CD?CD.plainError(e&&e.message||e):String(e&&e.message||e);}

/* ---------- state routing ---------- */
async function refreshPinStatus(){
  if(!status().signedIn||!status().memberRole){S.pinStatus=null;return;}
  try{S.pinStatus=await CD.pinStatus();S.pinError="";}
  catch(e){S.pinError=plain(e);}
}
function route(){
  const st=status();
  if(S.screen==="recovery")return render();
  if(!st.signedIn){S.screen="auth";S.role=null;}
  /* Signed in but the restaurant has not loaded yet: wait. Showing the new-restaurant setup here
     flashed the wizard on every reload and could create a second restaurant (Muse, Dec 22). */
  else if(!st.memberRole&&!st.lastSyncAt){S.screen="boot";}
  else if(!st.memberRole){S.screen="setup";S.step=2;}
  else if(st.memberRole!=="owner"&&!pinsReady()){S.screen="waiting";}
  else if(!setupComplete()||S.editingSetup||(S.screen==="setup"&&S.step>=6)){
    /* A3: a completed setup never traps the owner in the wizard on
       reload/sign-in; edit mode is an in-session flag with an exit. */
    S.screen="setup";
    if(!S.editingSetup){
      const p=loadProgress();
      if(p.step&&p.step>=2&&p.step<=7&&!setupComplete())S.step=p.step;
      else{const r=rest(),sh=shelf();
        S.step=!(r&&r.address&&r.phone)?2:!(sh&&(sh.items||[]).length)?4:!pinsReady()?6:7;}
    }
  }
  else if(!S.role){S.screen="lock";}
  else{S.screen="app";}
  if(CD.setOrdersEnabled)CD.setOrdersEnabled(S.screen==="app");
  render();
}
function stateKey(){
  const st=status(),r=rest();
  return [st.signedIn,st.memberRole,r?r.slug:"",pinsReady(),S.screen,S.step,S.role].join("|");
}
function captureForm(){
  const vals={},switches={},days={};let focus=null;
  document.querySelectorAll("#root input,#root textarea,#root select").forEach(el=>{
    if(!el.id||el.type==="file")return; /* A2: never capture/restore file inputs */
    const untouched=el.type==="checkbox"?el.checked===el.defaultChecked:el.value===el.defaultValue;
    if(!untouched)vals[el.id]=el.type==="checkbox"?el.checked:el.value;
    if(document.activeElement===el)focus=el.id;});
  /* A1: switch + day-pill state is form state. Capturing it before
     any re-render is what makes Pause/pickup/delivery/hours persist. */
  document.querySelectorAll('#root [role="switch"][id]').forEach(el=>switches[el.id]=el.classList.contains("on"));
  document.querySelectorAll("#root [data-day],#root [data-always-day],#root [data-set-day],#root [data-set-always-day],#root [data-pause-mins]").forEach(el=>{
    const k=el.dataset.day?"day:"+el.dataset.day:el.dataset.alwaysDay?"always:"+el.dataset.alwaysDay
      :el.dataset.setDay?"setday:"+el.dataset.setDay:el.dataset.setAlwaysDay?"setalways:"+el.dataset.setAlwaysDay
      :"pause:"+el.dataset.pauseMins;
    days[k]=el.classList.contains("on");});
  return{vals,focus,switches,days};
}
function restoreForm(c){
  if(!c)return;
  Object.entries(c.vals||{}).forEach(([id,v])=>{const el=$(id);
    if(!el||el.type==="file")return;
    if(el.type==="checkbox")el.checked=!!v;else if(el.value!==v)el.value=v;});
  Object.entries(c.switches||{}).forEach(([id,on])=>{const el=$(id);if(!el)return;
    el.classList.toggle("on",!!on);el.setAttribute("aria-checked",!!on);});
  Object.entries(c.days||{}).forEach(([k,on])=>{
    const [kind,val]=k.split(":");
    const el=document.querySelector(kind==="day"?`[data-day="${val}"]`
      :kind==="always"?`[data-always-day="${val}"]`
      :kind==="setday"?`[data-set-day="${val}"]`
      :kind==="setalways"?`[data-set-always-day="${val}"]`:`[data-pause-mins="${val}"]`);
    if(el){el.classList.toggle("on",!!on);el.setAttribute("aria-pressed",!!on);}});
  const dc=$("deliveryCard"),sd=$("swDelivery");
  if(dc&&sd)dc.hidden=!sd.classList.contains("on");
  const focusId=S.focusField||c.focus;S.focusField="";
  if(focusId&&$(focusId)){const el=$(focusId);el.focus();
    try{el.setSelectionRange(el.value.length,el.value.length);}catch(e){}}
}
function render(){
  const cap=captureForm();
  const r=$("root");
  if(S.screen==="boot"){const le=status().lastError;
    r.innerHTML=`<div class="wrap">${brand()}<p class="sub">${le?"Can't load your restaurant yet. Check the internet; it keeps trying.":"Loading…"}</p></div>`;}
  else if(S.screen==="auth")r.innerHTML=viewAuth();
  else if(S.screen==="recovery")r.innerHTML=viewRecovery();
  else if(S.screen==="waiting")r.innerHTML=viewWaiting();
  else if(S.screen==="setup")r.innerHTML=viewSetup();
  else if(S.screen==="lock")r.innerHTML=viewLock();
  else r.innerHTML=viewApp();
  bind();
  restoreForm(cap);
  S.lastKey=stateKey();
}
function brand(sub){
  return `<div class="brand-row"><svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" class="mark-bg"/><path d="M18 40V16h28v24" fill="none" class="mark-line" stroke-width="7"/><path d="M10 44h44v8H10z" class="mark-fill"/></svg>
    <span class="brand-name">CounterDoor</span>${sub?`<span class="brand-sub">${esc(sub)}</span>`:""}</div>`;
}
/* First-time setup only. After that, sign out lives in the owner’s Settings. */
function accountRow(){
  const st=status();
  return `<div class="account-row"><span>Signed in as ${esc(st.email||"owner")}</span>
    <button class="quiet" id="signOutBtn" type="button">Sign out</button></div>`;
}
function errNote(){return S.error?`<div class="note note-err" role="alert">${esc(S.error)}</div>`:"";}
function okNote(){return !S.error&&S.notice?`<div class="note note-ok">${esc(S.notice)}</div>`:"";}

/* ---------- 1 · Account ---------- */
function viewAuth(){
  const create=S.authMode==="create";
  return `<div class="door"><div class="door-side">${brand()}
    <p class="door-line">Orders, menu and money for your restaurant, on one counter.</p></div>
  <main class="door-main"><div class="narrow">
  <h1>${create?"Create your account":"Log in"}</h1>
  <p class="sub">${create?"Then set up your restaurant in six short steps.":"Use your restaurant account."}</p>
  <div class="tabs">
    <button class="tab ${!create?"on":""}" id="tabLogin" type="button" aria-pressed="${!create}">Log in</button>
    <button class="tab ${create?"on":""}" id="tabCreate" type="button" aria-pressed="${create}">Create account</button>
  </div>
  ${offlineBanner()}${errNote()}${okNote()}
  <div class="field"><label for="email">Email</label>
    <input id="email" type="email" autocomplete="username" inputmode="email" placeholder="owner@example.com">${fieldErr("email")}</div>
  <div class="field"><label for="password">Password</label>
    <div class="pw-wrap"><input id="password" type="password" autocomplete="${create?"new-password":"current-password"}">
    <button class="pw-show" data-show-pw="password" type="button">Show</button></div>${create?`<p class="hint">At least 8 characters.</p>`:""}${fieldErr("password")}</div>
  <div class="stack">
  <button class="btn btn-p btn-block" id="authBtn" type="button" ${S.busy?"disabled":""}>${S.busy?"Please wait…":create?"Create account":"Log in"}</button>
  <button class="btn btn-s btn-block" id="googleBtn" type="button">${googleG()} Continue with Google</button>
  ${S.linkExpired?`<button class="btn btn-s btn-block" id="resendBtn" type="button">Resend confirmation email</button>
  <p class="hint">For a password reset link, type your email above and tap Forgot password.</p>`:""}
  ${create?"":`<button class="quiet" id="forgotBtn" type="button">Forgot password?</button>`}</div>
  <footer>CounterDoor restaurant app ${VERSION}</footer></div></main></div>`;
}
function googleG(){return `<svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>`;}
function viewRecovery(){
  return `<div class="wrap">${brand()}${accountRow()}
  <h1>Choose a new password</h1><p class="sub">Use at least 8 characters.</p>
  ${offlineBanner()}${errNote()}${okNote()}
  <div class="field"><label for="newPassword">New password</label>
    <div class="pw-wrap"><input id="newPassword" type="password" autocomplete="new-password" placeholder="New password">
    <button class="pw-show" data-show-pw="newPassword" type="button">Show</button></div>${fieldErr("newPassword")}</div>
  <button class="btn btn-p btn-block" id="savePasswordBtn" type="button">Save new password</button>
  <footer>CounterDoor restaurant app ${VERSION}</footer></div>`;
}
function viewWaiting(){
  const r=rest();
  return `<div class="wrap">${brand(r?r.name:"Restaurant app")}${accountRow()}
  ${offlineBanner()}${errNote()}
  <div class="card"><h2>Setup is not finished yet</h2>
  <p>The owner needs to finish setup and create the staff PINs before this device can open the order app. This screen checks again on its own.</p>
  <button class="btn btn-p btn-block" id="waitingRetryBtn" type="button">Check again</button></div>
  <footer>CounterDoor restaurant app ${VERSION}</footer></div>`;
}

/* ---------- 2–7 · Setup cards ---------- */
const STEP_TITLES={2:"Restaurant identity",3:"Hours",4:"Menu",5:"Ordering basics",6:"Staff access",7:"Your ordering link"};
function viewSetup(){
  const step=S.step;
  const body=step===2?setupIdentity():step===3?setupHours():step===4?setupMenu():
    step===5?setupOrdering():step===6?setupPins():setupLink();
  return `<div class="door setup"><div class="door-side">${brand()}
    <ol class="steps">${[2,3,4,5,6,7].map(n=>`<li class="${n<step?"done":n===step?"now":""}" ${n===step?'aria-current="step"':""}>${STEP_TITLES[n]}</li>`).join("")}</ol>
    ${accountRow()}</div>
  <main class="door-main"><div class="narrow">
  <div class="setup-top"><span class="step-label">Step ${step-1} of 6</span>
  ${S.editingSetup?`<button class="quiet" id="exitSetupBtn" type="button">Back to the app</button>`:""}</div>
  ${offlineBanner()}${errNote()}${okNote()}${body}
  <footer>Your progress saves as you go. ${VERSION}</footer></div></main></div>`;
}
function setupNav(nextLabel,opts){
  opts=opts||{};
  return `<div class="action-bar"><div class="btn-row">
    ${S.step>2?`<button class="btn btn-s" id="backBtn" type="button">Back</button>`:""}
    ${S.editingSetup?`<button class="btn btn-s" id="cancelSetupBtn" type="button">Cancel</button>`:""}
    <button class="btn btn-p" id="nextBtn" type="button" ${S.busy?"disabled":""}>${S.busy?"Saving…":esc(nextLabel)}</button></div>
    ${opts.skip?`<button class="quiet" id="skipBtn" type="button">${esc(opts.skip)}</button>`:""}</div>`;
}
function setupIdentity(){
  const r=rest()||{},sh=cfg().shelf||{};
  const noRest=!status().memberRole;
  return `<h1>Your restaurant</h1>
  <p class="sub">The basics customers see. Logo and GST/HST can wait.</p>
  <div class="card">
    <div class="field"><label for="rName">Restaurant name</label>
      <input id="rName" type="text" autocomplete="organization" placeholder="e.g. Punjabi Kitchen" value="${esc(r.name||"")}">${fieldErr("rName")}</div>
    <div class="field"><label for="rAddress">Address</label>
      <input id="rAddress" type="text" autocomplete="street-address" placeholder="Start typing your address…" value="${esc(r.address||"")}">
      <div id="addrSuggest" role="listbox" hidden></div>
      <p class="hint" id="addrHint">Pick a suggestion to pin your location for delivery distance, or type it yourself. Address search © OpenStreetMap contributors.</p>${fieldErr("rAddress")}</div>
    <div class="field"><label for="rPhone">Restaurant phone</label>
      <input id="rPhone" type="tel" autocomplete="tel" inputmode="tel" placeholder="902-555-0100" value="${esc(r.phone||"")}">${fieldErr("rPhone")}</div>
    <div class="grid2 stack">
      <div class="field"><label for="rLogo">Logo link <span class="hint">optional</span></label>
        <input id="rLogo" type="url" placeholder="https://…" value="${esc(cfg().logo_url||"")}">${fieldErr("rLogo")}</div>
      <div class="field"><label for="rGst">GST/HST number <span class="hint">optional</span></label>
        <input id="rGst" type="text" placeholder="Add later if unsure" value="${esc(sh.gst_hst||"")}">${fieldErr("rGst")}</div>
    </div>
  </div>
  ${noRest?`<div class="note note-info">Joining a restaurant that already exists?
    <button class="quiet" id="inviteToggle" type="button">Use an invite code</button></div>
    ${S.inviteMode?`<div class="card"><div class="field"><label for="inviteCode">Invite code</label>
      <input id="inviteCode" type="text" autocapitalize="characters" spellcheck="false" placeholder="CD-XXXXX-XXXXX"></div>
      <button class="btn btn-s btn-block" id="inviteBtn" type="button">Join with invite code</button></div>`:""}`:""}
  ${setupNav("Save and continue")}`;
}
function hoursPrefill(){
  const h=cfg().hours||{};
  const first=DAYS.map(([d])=>h[d]).find(x=>x&&x.open&&x.close)||{open:"",close:""};
  const openDays=DAYS.filter(([d])=>h[d]&&h[d].open&&!h[d].closed).map(([d])=>d);
  return{open:first.open,close:first.close,days:openDays.length?openDays:DAYS.map(([d])=>d)};
}
function hoursFields(p){
  p=p||"";
  const hp=hoursPrefill();
  const alwaysDays=DAYS.filter(([d])=>{const h=(cfg().hours||{})[d];return h&&h.always;}).map(([d])=>d);
  const overnight=hp.close<=hp.open;
  return `<div class="card">
    ${switchRow(p+"alwaysOpen","Always open (24 hours)","Every day, around the clock. Pause orders still overrides.",alwaysDays.length===7)}
    <div id="${p}hoursDetail" ${alwaysDays.length===7?"hidden":""}>
    <div class="field"><label>Or 24 hours on these days only</label>
      <div class="days">${DAYS.map(([d,label])=>
        `<button class="day ${alwaysDays.includes(d)?"on":""}" data-${p}always-day="${d}" type="button" aria-pressed="${alwaysDays.includes(d)}">${label} 24h</button>`).join("")}</div></div>
    <div class="grid2">
      <div class="field"><label for="${p}openTime">Opens</label><input id="${p}openTime" type="time" value="${esc(hp.open)}"></div>
      <div class="field"><label for="${p}closeTime">Closes</label><input id="${p}closeTime" type="time" value="${esc(hp.close)}">${fieldErr(p+"closeTime")}</div>
    </div>
    <p class="hint" id="${p}overnightHint">${overnight?"Closing time is after midnight — for example 10:00 a.m. to 2:00 a.m. the next morning.":"If you close after midnight, set the closing time to the early-morning time, for example 2:00 a.m."}</p>
    <div class="field"><label>Open on</label>
      <div class="days">${DAYS.map(([d,label])=>
        `<button class="day ${hp.days.includes(d)?"on":""}" data-${p}day="${d}" type="button" aria-pressed="${hp.days.includes(d)}">${label}</button>`).join("")}</div>
      ${fieldErr(p+"openDays")}</div>
    <p class="hint">One set of hours for every open day. For a holiday, pause orders that day from the Orders screen.</p>
    </div>
  </div>`;
}
function readHours(p){
  p=p||"";
  const open=$(p+"openTime").value,close=$(p+"closeTime").value;
  const alwaysAll=$(p+"alwaysOpen")&&$(p+"alwaysOpen").classList.contains("on");
  const alwaysDays=[...document.querySelectorAll(`[data-${p}always-day].on`)].map(b=>b.dataset[p+"alwaysDay"]||b.getAttribute("data-"+p+"always-day"));
  if(!alwaysAll&&(!open||!close))fieldFail(p+"closeTime","Pick opening and closing times.");
  if(!alwaysAll&&open===close)fieldFail(p+"closeTime","Opening and closing times are the same. Pick different times, or turn on Always open.");
  const days=[...document.querySelectorAll(`[data-${p}day].on`)].map(b=>b.getAttribute("data-"+p+"day"));
  if(!alwaysAll&&!days.length&&!alwaysDays.length)fieldFail(p+"openDays","Pick at least one open day.");
  const hours={};DAYS.forEach(([d])=>{hours[d]=(alwaysAll||alwaysDays.includes(d))
    ?(open&&close&&open!==close?{always:true,open,close}:{always:true})
    :days.includes(d)?{open,close}:{closed:true};});
  return{hours,overnight:!alwaysAll&&close<open};
}
function setupHours(){
  return `<h1>Opening hours</h1>
  <p class="sub">When customers can order.</p>
  ${hoursFields("")}
  ${setupNav("Save and continue")}`;
}
function menuGroups(){const sh=shelf();return sh&&sh.groups?sh.groups:[];}
function menuItems(){const sh=shelf();return sh&&sh.items?sh.items:[];}
function setupMenu(){
  const groups=menuGroups(),items=menuItems();
  const gname={};groups.forEach(g=>gname[g.id]=g.name);
  const list=groups.map(g=>{
    const gi=items.filter(i=>i.group_id===g.id);
    if(!gi.length)return"";
    return `<div class="menu-group">${esc(g.name)}</div>`+gi.map(i=>
      `<div class="menu-item"><span class="grow"><span class="n">${esc(i.name)}</span><br><span class="p">${money(i.price_cents)}</span></span>
       <button class="quiet" data-wiz-edit="${esc(i.id)}" type="button">Edit</button>
       <button class="quiet" data-wiz-del="${esc(i.id)}" type="button">Delete</button></div>`).join("");
  }).join("");
  const ungrouped=items.filter(i=>!gname[i.group_id]);
  return `<h1>Your menu</h1>
  <p class="sub">Items and prices are enough to start. Add a photo now or later — no photo means a clean placeholder, never another dish's picture.</p>
  <div class="card">
    ${items.length?`<p><b>${items.length} item${items.length===1?"":"s"}</b> on the menu.</p>
      <div class="menu-list">${list}${ungrouped.length?`<div class="menu-group">Menu</div>`+ungrouped.map(i=>
        `<div class="menu-item"><span class="grow"><span class="n">${esc(i.name)}</span><br><span class="p">${money(i.price_cents)}</span></span>
         <button class="quiet" data-wiz-edit="${esc(i.id)}" type="button">Edit</button>
         <button class="quiet" data-wiz-del="${esc(i.id)}" type="button">Delete</button></div>`).join(""):""}</div>`
      :`<p>No items yet. Add your first item below, or paste a list.</p>`}
  </div>
  <div class="card"><h2>Add an item</h2>
    <div class="field"><label for="itemName">Item name</label><input id="itemName" type="text" placeholder="e.g. Butter Chicken">${fieldErr("itemName")}</div>
    <div class="grid2">
      <div class="field"><label for="itemPrice">Price ($)</label><input id="itemPrice" type="text" inputmode="decimal" placeholder="16.99">${fieldErr("itemPrice")}</div>
      <div class="field"><label for="itemGroup">Group</label>
        <input id="itemGroup" type="text" list="groupList" placeholder="Mains">
        <datalist id="groupList">${groups.map(g=>`<option value="${esc(g.name)}">`).join("")}</datalist></div>
    </div>
    <div class="field"><label for="itemPhoto">Photo <span class="hint">optional — camera or library, square crop, never stretched</span></label>
      <input id="itemPhoto" type="file" accept="image/*"></div>
    <button class="btn btn-s btn-block" id="addItemBtn" type="button">Add item</button>
    <div class="field"><label for="pasteMenu">Or paste a list <span class="hint">one per line: Name | price | group</span></label>
      <textarea id="pasteMenu" placeholder="Butter Chicken | 16.99 | Mains&#10;Garlic Naan | 4.49 | Breads"></textarea></div>
    <button class="btn btn-s btn-block" id="pasteBtn" type="button">Add pasted items</button>
  </div>
  ${items.length?"":`<p class="hint">Add at least one item to continue.</p>`}${setupNav("Save and continue")}`;
}
function switchRow(id,title,desc,on){
  return `<div class="switch-row"><span class="grow"><span class="t">${esc(title)}</span>
    ${desc?`<br><span class="d">${esc(desc)}</span>`:""}</span>
    <button class="sw ${on?"on":""}" id="${id}" type="button" role="switch" aria-checked="${!!on}" aria-label="${esc(title)}"><i></i></button></div>`;
}
function orderingFields(p){
  p=p||"";
  const c=cfg();
  const pickup=c.pickup_enabled!==false,delivery=c.delivery_enabled!==false;
  const zone=c.delivery_zone||{};
  return `<div class="card">
    ${switchRow(p+"swPickup","Pickup","Customers collect at the counter",pickup)}
    ${switchRow(p+"swDelivery","Delivery","Orders go out with a delivery company",delivery)}
    ${fieldErr(p+"swDelivery")}
    <div class="grid2">
      <div class="field"><label for="${p}prepMin">Prep time (minutes)</label>
        <input id="${p}prepMin" type="number" min="5" max="180" inputmode="numeric" value="${esc(realPrep(c.prep_default_min,PREP_DEFAULT))}">${fieldErr(p+"prepMin")}</div>
      <div class="field"><label for="${p}taxRate">Tax rate (%)</label>
        <input id="${p}taxRate" type="number" min="0" max="30" step="0.01" inputmode="decimal" value="${esc(((c.tax_rate_bp||1500)/100).toFixed(2).replace(/\.?0+$/,"")||"15")}">${fieldErr(p+"taxRate")}</div>
    </div>
    <div class="field"><label for="${p}minimum">Minimum order ($) <span class="hint">0 for none</span></label>
      <input id="${p}minimum" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(((c.minimum_order_cents==null?1500:c.minimum_order_cents)/100).toFixed(2))}">${fieldErr(p+"minimum")}</div>
  </div>
  <div class="card" id="${p}deliveryCard" ${delivery?"":"hidden"}><h2>Delivery area and fee</h2>
    <div class="field"><label for="${p}zoneLabel">Area you deliver to</label>
      <input id="${p}zoneLabel" type="text" placeholder="e.g. Halifax peninsula and nearby" value="${esc(zone.label||"")}"></div>
    <div class="grid2">
      <div class="field"><label for="${p}feeBase">Base fee ($)</label>
        <input id="${p}feeBase" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(((c.fee_base_cents||500)/100).toFixed(2))}">${fieldErr(p+"feeBase")}</div>
      <div class="field"><label for="${p}feeKm">Covers up to (km)</label>
        <input id="${p}feeKm" type="number" min="0" step="0.5" inputmode="decimal" value="${esc(c.fee_base_km||3)}">${fieldErr(p+"feeKm")}</div>
    </div>
    <div class="grid2">
      <div class="field"><label for="${p}feePerKm">Extra per km ($)</label>
        <input id="${p}feePerKm" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(((c.fee_per_km_cents||100)/100).toFixed(2))}">${fieldErr(p+"feePerKm")}</div>
      <div class="field"><label for="${p}zoneMax">Farthest delivery (km)</label>
        <input id="${p}zoneMax" type="number" min="1" step="1" inputmode="numeric" value="${esc(zone.max_km||20)}">${fieldErr(p+"zoneMax")}</div>
    </div>
  </div>`;
}
function readOrdering(p){
  p=p||"";
  const pickup=$(p+"swPickup").classList.contains("on");
  const delivery=$(p+"swDelivery").classList.contains("on");
  if(!pickup&&!delivery)fieldFail(p+"swDelivery","Turn on pickup, delivery, or both.");
  /* Blank = keep the saved value. Typed 0 for tax/fee is never sent
     as a silent zero (money rule) — plain message instead. Minimum
     0 is the one allowed zero: it means no minimum. */
  const num=(id,label,opts)=>{
    opts=opts||{};const raw=$(p+id).value.trim();
    if(raw==="")return null;
    const v=Number(raw);
    if(!isFinite(v))fieldFail(p+id,label+" must be a number.");
    if(v<0)fieldFail(p+id,label+" cannot be below 0.");
    if(opts.noZero&&v===0)fieldFail(p+id,label+" cannot be set to 0 here — the saved amount stays. Leave it blank to keep the current amount.");
    if(opts.max!=null&&v>opts.max)fieldFail(p+id,label+" looks too high. Check it and try again.");
    return v;
  };
  const prepRaw=$(p+"prepMin").value.trim();
  if(prepRaw==="")fieldFail(p+"prepMin","Type the prep time in minutes, between 5 and 180.");
  const prep=parseInt(prepRaw,10);
  if(!(prep>=PREP_MIN&&prep<=PREP_MAX))fieldFail(p+"prepMin","Prep time must be between 5 and 180 minutes.");
  const patch={pickup_enabled:pickup,delivery_enabled:delivery,prep_default_min:prep};
  const tax=num("taxRate","Tax rate",{noZero:true,max:30});
  if(tax!=null)patch.tax_rate_bp=Math.round(tax*100);
  const min=num("minimum","Minimum order",{});
  if(min!=null)patch.minimum_order_cents=Math.round(min*100);
  if(delivery){
    const fb=num("feeBase","Base fee",{noZero:true});
    if(fb!=null)patch.fee_base_cents=Math.round(fb*100);
    const fk=num("feeKm","Base distance",{noZero:true,max:100});
    if(fk!=null)patch.fee_base_km=fk;
    const fp=num("feePerKm","Extra per km",{noZero:true});
    if(fp!=null)patch.fee_per_km_cents=Math.round(fp*100);
    const zm=num("zoneMax","Farthest delivery",{noZero:true,max:200});
    const oldZone=cfg().delivery_zone||{};
    const label=$(p+"zoneLabel").value.trim();
    patch.delivery_zone={...oldZone,
      label:label||oldZone.label||"",
      max_km:zm!=null?zm:(oldZone.max_km||20)};
  }
  return patch;
}
function setupOrdering(){
  return `<h1>Ordering basics</h1>
  <p class="sub">How customers can order, and what they pay.</p>
  ${orderingFields("")}
  ${setupNav("Save and continue")}`;
}
function setupPins(){
  const p=S.pinStatus||{};
  const row=(role,set)=>`<div class="field"><label for="pin-${role}">${ROLE_LABEL[role]} PIN
    ${set?`<span class="badge green">already set</span>`:""}</label>
    <input id="pin-${role}" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6"
      placeholder="${set?"Leave blank to keep":"6 digits"}">${fieldErr("pin-"+role)}</div>
    <div class="field"><label for="pin-${role}-again">${ROLE_LABEL[role]} PIN again</label>
    <input id="pin-${role}-again" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6"
      placeholder="Type the same 6 digits">${fieldErr("pin-"+role+"-again")}</div>`;
  return `<h1>Staff access</h1>
  <p class="sub">Three different 6-digit PINs for the shared tablet. Staff see orders and stock; managers can refund; the owner sees everything.</p>
  <div class="card">
    ${row("staff",p.staff_set)}${row("manager",p.manager_set)}${row("owner",p.owner_set)}
    <div class="field"><label for="ownerPhone">Owner recovery phone <span class="hint">optional, for a forgotten owner PIN</span></label>
      <input id="ownerPhone" type="tel" autocomplete="tel" inputmode="tel" placeholder="902-555-0100" value="${esc((cfg().shelf||{}).owner_phone||"")}">${fieldErr("ownerPhone")}</div>
    <p>PINs are stored hashed on the server, never on this device. Five wrong tries pause that login.</p>
  </div>
  ${setupNav("Save PINs and continue")}`;
}
function setupLink(){
  const r=rest()||{},link=customerLink();
  const items=menuItems().length;
  return `<h1>Your ordering link</h1>
  <p class="sub">This is the link customers order from. Put it inside your website, or share it on its own.</p>
  <div class="card">
    <div class="link-box"><input id="orderLink" type="text" readonly value="${esc(link)}">
      <button class="btn btn-s" id="copyLinkBtn" type="button">Copy</button></div>
    <div class="btn-row">
      <a class="btn btn-s" href="${esc(link)}" target="_blank" rel="noopener">Preview customer page</a>
      <button class="btn btn-s" id="shareLinkBtn" type="button">Share link</button>
    </div>
    <ul class="checks">
      <li><span class="ic done">${icon("tick")}</span><span><b>${esc(r.name||"Restaurant")}</b> identity and hours saved</span></li>
      <li><span class="ic ${items?"done":"todo"}">${items?icon("tick"):icon("warn")}</span><span>${items} menu item${items===1?"":"s"} with prices</span></li>
      <li><span class="ic ${pinsReady()?"done":"todo"}">${pinsReady()?icon("tick"):icon("warn")}</span><span>Staff, Manager and Owner PINs</span></li>
      <li><span class="ic todo">${icon("warn")}</span><span><b>Bank and payouts</b> — add it later in Settings, under Payments. Customers already pay by card at checkout; payouts to your bank start once this is connected.</span></li>
    </ul>
  </div>
  ${setupNav("Finish setup and enter app")}`;
}

/* ---------- Daily PIN lock ---------- */
function cooldownLeftMs(role){return Math.max(0,(S.cooldownUntil[role]||0)-Date.now());}
function viewLock(){
  const r=rest();
  const cool=cooldownLeftMs(S.lockRole);
  const tries=S.triesLeft[S.lockRole];
  const role=S.lockRole;
  const tabs=["staff","manager","owner"].map(x=>
    `<button class="tab ${role===x?"on":""}" data-lock-role="${x}" type="button" aria-pressed="${role===x}"
      ${CD.roleAllowed(x)?"":"disabled"}>${ROLE_LABEL[x]}</button>`).join("");
  const off=cool||S.lockBusy?"disabled":"";
  const keys=["1","2","3","4","5","6","7","8","9","","0","back"].map(k=>
    k===""?`<span></span>`
    :k==="back"?`<button class="key" data-key="back" type="button" aria-label="Delete last digit" ${off}>${icon("back")}</button>`
    :`<button class="key" data-key="${k}" type="button" ${off}>${k}</button>`).join("");
  return `<div class="door lock"><div class="door-side">${brand()}
    <p class="door-name">${esc(r?r.name:"")}</p></div>
  <main class="door-main"><div class="narrow">
  <h1>Who is working?</h1>
  ${status().email?`<p class="hint">Signed in as ${esc(status().email)}</p>`:""}
  <div class="tabs">${tabs}</div>
  ${CD.roleAllowed("owner")?"":`<p class="hint">This device is signed in as ${esc(status().memberRole||"staff")}, so higher logins are locked here.</p>`}
  ${offlineBanner()}${errNote()}${okNote()}
  <p class="lock-ask">Enter the ${ROLE_LABEL[role].toLowerCase()} PIN</p>
  <div class="dots" role="img" aria-label="${S.entry.length} of 6 digits entered">${Array.from({length:6},(_,i)=>`<span class="dot ${i<S.entry.length?"f":""}"></span>`).join("")}</div>
  ${cool?`<div class="note note-amber" role="alert">Paused after wrong tries. Try again in ${Math.ceil(cool/1000)} seconds.</div>`
    :tries!=null&&tries<5?`<p class="lock-tries">${tries} ${tries===1?"try":"tries"} left before this login pauses.</p>`:""}
  <div class="pad">${keys}</div>
  ${role==="owner"?`<button class="quiet" id="forgotPinBtn" type="button">Forgot the owner PIN?</button>`
    :`<p class="hint">Forgot the ${ROLE_LABEL[role].toLowerCase()} PIN? The owner can reset it in Settings.</p>`}
  <footer>${VERSION}</footer></div></main></div>`;
}

/* ---------- Daily app ---------- */
const NAV=[["orders","Orders"],["money","Money"],["history","History"],["settings","Settings"]];
function orders(){return CD?CD.listOrders().filter(o=>o.status!=="awaiting_payment"):[];}
function newCount(){return orders().filter(o=>unaccepted(o)).length;}
function viewApp(){
  const r=rest(),st=status();
  const at=["yourpage","menu"].includes(S.nav)?"settings":S.nav;
  const body=S.nav==="yourpage"?viewYourPage():S.nav==="orders"?viewOrders():S.nav==="menu"?viewMenu():
    S.nav==="money"?viewMoney():S.nav==="history"?viewHistory():viewSettings();
  const n=newCount();
  const nav=NAV.filter(([id])=>id!=="money"||S.role!=="staff").map(([id,label])=>
    `<button class="nav-btn ${at===id?"on":""}" data-nav="${id}" type="button" ${at===id?'aria-current="page"':""}>
      ${icon(id)}<span>${label}</span>${id==="orders"&&n?`<b class="nav-badge" aria-label="${n} waiting">${n}</b>`:""}</button>`).join("");
  return `<div class="app">
  <header class="bar"><span class="bar-name">${esc(r?r.name:"Restaurant")}</span>
    <span class="bar-role">${ROLE_LABEL[S.role]||""}</span>
    <button class="bar-lock" id="lockBtn" type="button">${icon("lock")}<span>Lock</span></button></header>
  <nav class="nav" aria-label="Main">${nav}</nav>
  <main class="work at-${at}">
    ${offlineBanner()}
    ${st.lastError?`<div class="banner banner-red" role="alert"><span>${esc(st.lastError)}</span>
      <button class="quiet" id="retryBtn" type="button">Try again</button></div>`:""}
    ${errNote()}${okNote()}${body}
    <footer>CounterDoor ${VERSION}</footer>
  </main></div>`;
}
function icon(name,cls){return `<svg class="i ${cls||""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;}
function lastEventAt(o,status){
  const e=(o.events||[]).filter(x=>x&&x.status===status).pop();
  const t=new Date((e&&(e.at||e.created_at))||o.updatedAt||o.placedAt).getTime();
  return isNaN(t)?Date.now():t;
}
function span(min){
  return min<120?[min,"min"]:min<2880?[Math.round(min/60),"hours"]:[Math.round(min/1440),"days"];
}
function clock(ms){return new Date(ms).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});}
function isGone(o){return fullyRefunded(o)||["cancelled","rejected","expired","noshow"].includes(o.status);}
/* One big figure per order, readable from across the kitchen, and a colour
   that only changes when somebody has to do something. */
function timeFace(o){
  const since=t=>Math.max(0,Math.floor((Date.now()-t)/60000));
  const placed=new Date(o.placedAt).getTime();
  if(isGone(o)||o.status==="delivered")
    return{tone:"done",big:clock(placed),small:new Date(placed).toLocaleDateString([],{month:"short",day:"numeric"}),line:""};
  if(unaccepted(o)){
    if(isSched(o)){const at=new Date(o.scheduledFor).getTime();
      return{tone:"new",big:clock(at),small:new Date(at).toLocaleDateString([],{weekday:"long"}),line:"Scheduled. Do not prepare it yet."};}
    if(o.scheduledFor){const at=new Date(o.scheduledFor).getTime(),[n,u]=span(since(at));
      return{tone:"late",big:n,small:u+" late",line:"Missed. It was due "+clock(at)+" and nobody accepted it."};}
    const w=since(placed),[n,u]=span(w);
    return{tone:w>=5?"late":"new",big:n,small:u+" waiting",line:"Paid. Accept it to start."};
  }
  if(o.status==="preparing"){
    const due=dueAt(o),left=minsUntil(due),[n,u]=span(Math.abs(left));
    return{tone:left<0?"late":left<=5?"soon":"cook",big:left===0?"Now":n,small:left===0?"due":left<0?u+" late":u+" left",line:"Ready by "+clock(due)};
  }
  if(o.status==="scheduled"){
    const start=startCookAt(o),left=minsUntil(start),forT=fmtTime(new Date(o.scheduledFor).getTime());
    const over=minsUntil(new Date(o.scheduledFor).getTime());
    if(over<0){const [n,u]=span(-over);return{tone:"late",big:n,small:u+" late",line:"Was due "+forT+". Cooking has not started."};}
    if(left<=0)return{tone:"late",big:"Cook",small:"now",line:"Scheduled for "+forT};
    return{tone:"plan",big:clock(start),small:"start cooking",line:"Do not prepare yet. It is for "+forT+"."};
  }
  if(o.status==="ready"){
    const t=lastEventAt(o,"ready"),w=since(t),[n,u]=span(w);
    return{tone:w>=10?"late":"ready",big:n,small:u+" waiting",line:(o.fulfilment==="pickup"?"Waiting for the customer since ":"Waiting for the driver since ")+clock(t)};
  }
  if(o.status==="delivery"){const t=lastEventAt(o,"delivery"),[n,u]=span(since(t));
    return{tone:"plan",big:n,small:u+" on the road",line:"Left at "+clock(t)};}
  return{tone:"done",big:clock(placed),small:"placed",line:""};
}
function dueAt(o){
  return o.promisedReadyAt?new Date(o.promisedReadyAt).getTime()
    :(o.acceptedAt?new Date(o.acceptedAt).getTime():new Date(o.updatedAt||o.placedAt).getTime())+prepOf(o)*60000;
}
/* Most urgent first: accept, then whatever is due soonest, then later today. */
function urgency(o){
  const t=x=>new Date(x).getTime()||0;
  if(unaccepted(o))return[0,t(o.placedAt)];
  if(o.status==="preparing")return[1,dueAt(o)];
  if(o.status==="scheduled")return startCookAt(o)<=Date.now()?[1,startCookAt(o)]:[2,startCookAt(o)];
  return[3,lastEventAt(o,o.status)];
}
function byUrgency(a,b){const x=urgency(a),y=urgency(b);return x[0]-y[0]||x[1]-y[1];}
function serviceSheet(){
  const paused=CD.getConfig().pausedUntil>Date.now();
  openSheet(paused?`<h2>Orders are paused</h2>
    <p class="sub">Customers can still schedule for later. ASAP orders start again at ${clock(CD.getConfig().pausedUntil)}.</p>
    <div id="svcError"></div>
    <button class="btn btn-p btn-block" data-pause="0" type="button">Take orders again now</button>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Stay paused</button>`
  :`<h2>Pause new orders</h2>
    <p class="sub">Customers see that you are not taking orders right now. Orders you already have are not affected.</p>
    <div id="svcError"></div>
    <div class="picks">${[15,30,60].map(m=>`<button class="pick" data-pause="${m}" type="button"><b>${m}</b> min</button>`).join("")}</div>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Keep taking orders</button>`);
  $("sheetClose").onclick=closeSheet;
  document.querySelectorAll("[data-pause]").forEach(b=>b.onclick=()=>{const m=+b.dataset.pause;
    saveService({pausedUntil:m?Date.now()+m*60000:0},m?"New orders are paused for "+m+" minutes.":"You are taking orders again.");});
}
function prepSheet(){
  const now=defaultPrep();
  openSheet(`<h2>How long is prep right now?</h2>
    <p class="sub">This is the starting time for every new order. You can still change it when you accept one.</p>
    <div id="svcError"></div>
    ${prepStepper(now)}
    <button class="btn btn-p btn-block" id="prepSave" type="button">Save</button>
    <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`);
  $("sheetClose").onclick=closeSheet;
  let mins=now;
  wirePrep(()=>mins,m=>{mins=m;});
  $("prepSave").onclick=()=>saveService({prepMinutes:mins},"Prep time is now "+mins+" minutes.");
}
/* Prep time: one number, five minutes up or down per tap. */
const PREP_STEP=5,PREP_MIN=5,PREP_MAX=180;
function prepStepper(m){
  return `<div class="prep-step" role="group" aria-label="Prep time">
    <button id="prepLess" type="button" aria-label="5 minutes less" ${m<=PREP_MIN?"disabled":""}>${icon("minus")}</button>
    <p aria-live="polite"><b id="prepNow">${esc(m)}</b> min</p>
    <button id="prepMore" type="button" aria-label="5 minutes more" ${m>=PREP_MAX?"disabled":""}>${icon("plus")}</button></div>`;
}
function wirePrep(get,set){
  const move=d=>{const at=get()/PREP_STEP,to=(d>0?Math.floor(at)+1:Math.ceil(at)-1)*PREP_STEP;
    const m=Math.min(PREP_MAX,Math.max(PREP_MIN,to));set(m);
    $("prepNow").textContent=m;$("prepLess").disabled=m<=PREP_MIN;$("prepMore").disabled=m>=PREP_MAX;};
  $("prepLess").onclick=()=>move(-PREP_STEP);$("prepMore").onclick=()=>move(PREP_STEP);
}
async function saveService(patch,done){
  document.querySelectorAll("#sheet button").forEach(b=>b.disabled=true);
  try{CD.setConfig(patch);await CD.whenSettled();closeSheet();toast(done);render();}
  catch(e){document.querySelectorAll("#sheet button").forEach(b=>b.disabled=false);
    const el=$("svcError");if(el)el.innerHTML=`<div class="note note-err" role="alert">${esc(plain(e))}</div>`;}
}
/* Photos on the customer page can be stored relative to it. */
function photoSrc(u){try{return u?new URL(u,new URL("../",location.href)).href:"";}catch(e){return"";}}
function thumb(i){const u=photoSrc(i.photo_url);
  return u?`<img class="thumb" src="${esc(u)}" alt="" loading="lazy" width="56" height="56">`
    :`<span class="thumb" aria-hidden="true">${esc((i.name||"").slice(0,1).toUpperCase())}</span>`;}
function settingsPages(){
  const owner=S.role==="owner",manager=S.role==="manager";
  return [["device","This device","Sound, light or dark, printer"],
    ...(owner?[["hours","Opening hours","When customers can order"],
      ["ordering","Ordering, tax and fees","Pickup, delivery, minimum, distance"]]:[]),
    ...(owner||manager?[["pins",owner?"PINs":"Staff PIN","Who can open what"]]:[]),
    ...(owner?[["payments","Payments","Bank and payouts"],["delivery","Delivery companies","Who delivers your orders, in what order"],["connections","Connections","WhatsApp updates"]]:[]),
    ["account","Account",owner?"Signed-in email, sign out":"Who is signed in"]];
}
function settingsBody(page){
  const sp=soundPrefs(),r=rest()||{};
  const look=(()=>{try{return localStorage.getItem("cd-v2-look")||"auto";}catch(e){return"auto";}})();
  if(page==="hours")return `<h2>Opening hours</h2>${hoursFields("set-")}<div class="savebar"><button class="btn btn-p btn-block" id="saveHoursBtn" type="button">Save hours</button></div>`;
  if(page==="ordering")return `<h2>Ordering, tax and fees</h2>${orderingFields("set-")}<div class="savebar"><button class="btn btn-p btn-block" id="saveOrderingBtn" type="button">Save ordering settings</button></div>`;
  if(page==="pins"){const roles=S.role==="owner"?["staff","manager","owner"]:["staff"];
    return `<h2>${S.role==="owner"?"PINs":"Staff PIN"}</h2><p class="sub">Leave a box blank to keep that PIN. PINs are never shown.</p>
    ${roles.map(role=>`<div class="field"><label for="set-pin-${role}">New ${ROLE_LABEL[role].toLowerCase()} PIN</label>
      <input id="set-pin-${role}" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="6 digits">${fieldErr("set-pin-"+role)}</div>
      <div class="field"><label for="set-pin-${role}-again">${ROLE_LABEL[role]} PIN again</label>
      <input id="set-pin-${role}-again" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="Type the same 6 digits">${fieldErr("set-pin-"+role+"-again")}</div>`).join("")}
    <div class="savebar"><button class="btn btn-p btn-block" id="savePinsBtn" type="button">Save PIN changes</button></div>`;}
  if(page==="payments")return `<h2>Payments</h2>
    <div class="kv"><span>Bank and payouts</span><span class="badge amber">Not connected</span></div>
    <p>Customers pay by card at checkout. Payouts to your bank are not connected yet, so no payout date is set. Bank setup happens with the payment provider, never by typing bank details into CounterDoor.</p>
    <button class="btn btn-s btn-block" id="bankBtn" type="button">Connect bank and payouts</button>
    <div id="bankExplain" hidden><div class="note note-info">This connection is not switched on yet. When it opens, it will start here and finish with the payment provider.</div></div>`;
  if(page==="connections")return `<h2>Connections</h2>
    <div class="kv"><span>WhatsApp updates</span><span class="badge amber">Not connected</span></div>
    <p>Customers still see every update on their tracking page.</p>
`;
  if(page==="delivery")return deliveryPage();
  if(page==="account")return `<h2>Account</h2>
    <div class="kv"><span>Signed in as</span><span>${esc(status().email||"")}</span></div>
    <div class="kv"><span>Access on this device</span><span>${ROLE_LABEL[S.role]||""}</span></div>
    ${S.role==="owner"?`<p>Signing out removes this restaurant from the device. To hand the tablet over, use Lock instead.</p>
    <button class="btn btn-s btn-block" id="signOutBtn2" type="button">Sign out</button>`
    :`<p>To hand the tablet over, use Lock. Only the owner can sign this device out.</p>`}`;
  return `<h2>This device</h2>
    ${switchRow("soundMute","Mute the new-order sound","The full-screen alert still shows.",sp.muted)}
    <div class="field"><label for="soundVolume">Alert volume</label>
      <select id="soundVolume">
        <option value="0.5" ${sp.volume===0.5?"selected":""}>Quiet</option>
        <option value="1" ${sp.volume===1?"selected":""}>Normal</option>
        <option value="1.8" ${sp.volume===1.8?"selected":""}>Loud</option></select></div>
    <button class="btn btn-s btn-block" id="soundTestBtn" type="button">Play a test sound</button>
    <div class="field"><span class="label">Screen</span><div class="tabs">${[["auto","Auto"],["light","Light"],["dark","Dark"]].map(([v,l])=>
      `<button class="tab ${look===v?"on":""}" data-look="${v}" type="button" aria-pressed="${look===v}">${l}</button>`).join("")}</div></div>
    <div class="kv"><span>Kitchen printer</span><span class="badge amber">Not connected</span></div>
    <p>You can print a receipt from any order with this device’s own printer.</p>`;
}
function onColour(hex){
  const l=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);
  return 1.05/(.2126*l[0]+.7152*l[1]+.0722*l[2]+.05)>=4.5?"#ffffff":"#171714";
}
/* Every way out of a sheet is the same way out, so leaving "Reject?" by the
   cross still brings the order's alert back. */
function dismissSheet(){
  const b=$("sheet").querySelector("#sheetClose,#eiClose,#wizDelNo,#eiArchiveNo");
  if(b)b.click();else closeSheet();
}
let optDraft=[];
function itemOptions(item){
  const sh=shelf();if(!item||!sh||!sh.options)return[];
  return sh.options.filter(o=>o.item_id===item.id).map(o=>({
    name:o.name,required:!!o.required,max_picks:o.max_picks||1,
    choices:(o.choices||[]).map(c=>({name:c.name||c.label||"",
      price_cents:c.price_cents||0}))}));
}
const STATUS_LABEL={awaiting_payment:"Awaiting payment",new:"New order",scheduled:"Scheduled",
  preparing:"Preparing",ready:"Ready",delivery:"On its way",delivered:"Delivered",
  rejected:"Rejected",cancelled:"Cancelled",noshow:"No-show",expired:"Expired"};
function orderAction(o){
  if(fullyRefunded(o)||["cancelled","rejected","expired","noshow","delivered","awaiting_payment"].includes(o.status))return"";
  if(o.status==="new"||(o.status==="scheduled"&&!o.acceptedAt))
    return`<button class="btn btn-p" data-act="accept" data-id="${esc(o.id)}" type="button">See and accept</button>`;
  if(o.status==="scheduled"){
    /* Always offered: a kitchen may start early, and an order must never be stuck. */
    return`<button class="btn ${startCookAt(o)>Date.now()?"btn-s":"btn-p"}" data-act="startcook" data-id="${esc(o.id)}" type="button">Start cooking</button>`;
  }
  if(o.status==="preparing")return`<button class="btn btn-p" data-act="ready" data-id="${esc(o.id)}" type="button">${o.fulfilment==="delivery"?"Ready for delivery":"Ready for pickup"}</button>`;
  if(o.status==="ready"&&o.fulfilment==="pickup")return`<button class="btn btn-p" data-act="handed" data-id="${esc(o.id)}" type="button">Picked up</button>`;
  if(o.status==="ready")return`<button class="btn btn-p" data-act="pickedup" data-id="${esc(o.id)}" type="button">Driver picked up</button>`;
  if(o.status==="delivery")return`<button class="btn btn-p" data-act="delivered" data-id="${esc(o.id)}" type="button">Mark delivered</button>`;
  return"";
}
/* One card, one glance: who, how long, what to cook, one button. Price, phone,
   address, messages and reject are one tap away in the order itself. */
function orderCard(o,full,oneLine){
  const f=timeFace(o),sub=o.substituteRequest,act=orderAction(o),msgs=unreadCount(o),drv=driverUnread(o);
  const past=f.tone==="done",plan=o.status==="scheduled"&&f.tone==="plan",sched=isSched(o)&&o.scheduledFor;
  const how=o.fulfilment==="delivery"?"Delivery":"Pickup";
  const when=past?(STATUS_LABEL[o.status]||o.status):plan?"Cook at "+f.big:unaccepted(o)&&!missed(o)?"New":f.big+" "+f.small.replace(/ (waiting|on the road)$/,"");
  const info=past?`${o.id}, ${f.small}, ${f.big}, ${money(o.totalCents)}`:sched?`${how} for ${fmtTime(new Date(o.scheduledFor).getTime())}`:`${how}, ${o.id}`;
  const items=o.items||[];
  /* Noor: a scheduled order that is not due yet stays small (who, when,
     do not prepare). The dishes show when it is tapped, and the full card
     comes back by itself at cook time. */
  if(notYet(o))full=false;
  /* Noor: a live order shows only the customer and the time left on the
     prep time it was accepted with. Dishes and notes are one tap away.
     An allergy stays on the card as a short flag, so it is never missed. */
  const lean=!past&&!plan&&!notYet(o)&&["new","preparing","scheduled"].includes(o.status);
  if(lean)full=false;
  return `<article class="ticket is-${f.tone}${notYet(o)?" is-held":""}${lean?" is-lean":""}">
    <button class="ticket-head" data-open-order="${esc(o.id)}" type="button" aria-label="Open order ${esc(o.id)}">
      <span class="ticket-who"><b>${esc(o.customer||"Customer")}</b>${lean?"":`<span>${esc(info)}</span>`}</span>
      <span class="ticket-when">${esc(when)}</span></button>
    ${holdNote(o)}${missNote(o)}
    ${lean&&o.allergy?`<p class="allergy is-short">${icon("warn")}<span>Allergy</span></p>`:""}
    ${full&&o.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(o.allergy)}</span></p>`:""}
    ${full?(oneLine?`<p class="ticket-brief">${items.map(i=>i.qty+" "+esc(i.name)).join(", ")}</p>`
      :`<ul class="ticket-food">${items.map(i=>`<li><b>${i.qty}</b><span>${esc(i.name)}${i.opt?`<small>${esc(i.opt)}</small>`:""}</span></li>`).join("")}</ul>`):""}
    ${full&&o.notes&&!oneLine?`<p class="ticket-note">Note: ${esc(o.notes)}</p>`:""}
    ${refundBadge(o)||sub?`<p class="ticket-flags">${refundBadge(o)}${sub?`<span class="badge ${sub.state==="pending"?"amber":""}">Substitute ${sub.state==="pending"?"waiting for the customer":esc(sub.state)}</span>`:""}</p>`:""}
    ${act||msgs||drv?`<div class="act">${act}${drv?`<button class="btn btn-s msg-btn is-driver" data-drv-chat="${esc(o.id)}" type="button" aria-label="Read ${drv} new from the driver">${icon("car")}<span class="msg-badge">${drv}</span></button>`:""}${msgs?`<button class="btn btn-s msg-btn" data-chat="${esc(o.id)}" type="button" aria-label="Read ${msgs} new from the customer">${icon("chat")}<span class="msg-badge">${msgs}</span></button>`:""}</div>`:""}
  </article>`;
}
/* Tablets and computers show live, ready and in delivery side by side.
   Phones are too narrow for that, so they keep the tabs. */
const boardWide=matchMedia("(min-width: 700px)");
boardWide.addEventListener("change",()=>{if(S.screen==="app"&&S.nav==="orders"&&!document.querySelector("#sheet .sheet"))render();});
function viewOrders(){
  const all=orders().slice().reverse();
  const waiting=CD.listOrders().filter(o=>o.status==="awaiting_payment").slice().reverse();
  const c=CD.getConfig(),paused=c.pausedUntil>Date.now();
  const inTab=(o,tab)=>tab==="all"?true:isGone(o)?false
    :tab==="live"?["new","preparing","scheduled"].includes(o.status):o.status===tab;
  const tabs=[["live","Live"],["ready","Ready"],["delivery","In delivery"],["all","All"]];
  const list=all.filter(o=>inTab(o,S.orderTab));
  if(S.orderTab!=="all")list.sort(byUrgency);
  const cards=x=>`<div class="rail">${x.map(o=>orderCard(o,S.orderTab!=="all"||!isGone(o)&&o.status!=="delivered")).join("")}</div>`;
  const groups=[["Accept now",o=>urgency(o)[0]===0],["Cooking",o=>urgency(o)[0]===1],["Later",o=>urgency(o)[0]===2]];
  const empty={live:"No live orders. New ones open on this screen with a sound.",ready:"Nothing is waiting to be collected.",
    delivery:"No orders are on the road.",all:"No orders yet."}[S.orderTab];
  const column=(id,title,none)=>{
    const x=all.filter(o=>inTab(o,id)).sort(byUrgency),later=o=>id==="live"&&urgency(o)[0]===2;
    const now=x.filter(o=>!later(o)),plan=x.filter(later),card=o=>orderCard(o,id!=="delivery",id==="ready");
    return `<section class="lane" data-lane="${id}" aria-label="${title}"><h2>${title} <b>${x.length}</b></h2>
      ${now.map(card).join("")}${plan.length?`<h3>Later</h3>${plan.map(card).join("")}`:""}
      ${x.length?"":`<p class="lane-none">${none}</p>`}</section>`;};
  const board=()=>`<div class="board">${column("live","Live","No live orders.")}${column("ready","Ready","Nothing is ready yet.")}${column("delivery","In delivery","No orders are on the road.")}</div>`;
  return `<div class="page-top"><h1>Orders</h1>
    <div class="service">
      <button class="svc ${paused?"is-paused":"is-on"}" id="serviceBtn" type="button"><i></i><span>${paused?"Paused until "+clock(c.pausedUntil):"Taking orders"}</span></button>
      <button class="svc" id="prepBtn" type="button">${icon("clock")}<span>Prep ${esc(defaultPrep())} min</span></button>
    </div></div>
  ${status().ordersCapped?`<div class="banner banner-amber">Showing the newest 100 orders. Older orders may not appear in History or Money yet.</div>`:""}
  ${boardWide.matches?board():`<div class="tabs order-tabs">${tabs.map(([id,label])=>{
    const n=all.filter(o=>inTab(o,id)).length;
    return`<button class="tab ${S.orderTab===id?"on":""}" data-order-tab="${id}" type="button" aria-pressed="${S.orderTab===id}">${label}${n&&id!=="all"?` <b>${n}</b>`:""}</button>`;}).join("")}</div>
  ${!list.length?`<p class="empty">${empty}</p>`
    :S.orderTab==="live"?groups.map(([t,fn])=>{const x=list.filter(fn);return x.length?`<h2 class="rail-title">${t}</h2>${cards(x)}`:"";}).join("")
    :cards(list)}`}
  ${waiting.length?`<section class="unpaid"><h2>Waiting for payment</h2>
    <p>Not paid yet, so do not prepare these. They expire on their own.</p>
    ${waiting.map(o=>`<div class="kv"><span>${esc(o.customer||"Customer")}, ${esc(o.id)}, ${money(o.totalCents)}</span>
      ${(S.role==="manager"||S.role==="owner")?`<button class="quiet" data-cancel-waiting="${esc(o.id)}" type="button">Cancel</button>`:""}</div>`).join("")}
  </section>`:""}`;
}
function viewMenu(){
  const groups=menuGroups(),items=menuItems(),stock=CD.getStock();
  const q=S.menuSearch.trim().toLowerCase();
  const gname={};groups.forEach(g=>gname[g.id]=g.name);
  const isOn=i=>!!(stock[i.client_key]!==undefined?stock[i.client_key]:i.in_stock);
  const match=i=>!q||q.split(/\s+/).every(w=>
    (i.name+" "+(i.description||"")+" "+(gname[i.group_id]||"")).toLowerCase().includes(w));
  const row=i=>{const on=isOn(i);
    return `<div class="dish ${on?"":"is-off"}">${S.role==="owner"
      ?`<button class="dish-main" data-edit-item="${esc(i.id)}" type="button" aria-label="Edit ${esc(i.name)}">`:`<div class="dish-main">`}
      ${thumb(i)}<span class="dish-text"><b>${esc(i.name)}</b>
      <span>${money(i.price_cents)}${i.is_offer?", "+esc((i.offer&&i.offer.label)||"deal"):""}</span>
      ${i.client_key?"":`<span class="dish-broken">${icon("warn")}Customers cannot order this. ${S.role==="owner"?"Remove it, then add it again as a new dish.":"Ask the owner to remove it and add it again."}</span>`}</span>
      ${S.role==="owner"?`${icon("chev")}</button>`:`</div>`}
      ${i.client_key?`<span class="dish-stock"><span>${on?"In stock":"Sold out"}</span><button class="sw ${on?"on":""}" data-stock="${esc(i.client_key)}" type="button" role="switch"
        aria-checked="${on}" aria-label="${esc(i.name)} in stock"><i></i></button></span>`:""}</div>`;};
  const section=(title,gi)=>gi.length?`<section class="dishes"><h2>${esc(title)}</h2><div class="dish-list">${gi.map(row).join("")}</div></section>`:"";
  const off=items.filter(i=>!isOn(i)).length;
  return `<button class="quiet" id="menuBack" type="button">${icon("left")}Settings</button>
  <div class="page-top"><div><h1>Menu</h1><p class="sub">${off?off+" sold out right now. ":""}Switch an item off when it runs out. A deal that is off disappears from the customer page.</p></div>
    ${S.role==="owner"?`<button class="btn btn-p" id="addItemDailyBtn" type="button">${icon("plus")}Add a dish</button>`:""}</div>
  <div class="search">${icon("search")}<input id="menuSearch" type="search" placeholder="Find a dish" aria-label="Find a dish" value="${esc(S.menuSearch)}"></div>
  ${groups.map(g=>section(g.name,items.filter(i=>i.group_id===g.id&&match(i)))).join("")}
  ${section("Menu",items.filter(i=>!gname[i.group_id]&&match(i)))}
  ${!items.length?`<p class="empty">No dishes yet.</p>`
    :q&&!items.some(match)?`<p class="empty">Nothing matches “${esc(S.menuSearch)}”. Try another word.</p>`:""}`;
}
function restaurantDayStart(daysAgo){
  /* Calendar day in the restaurant timezone, not rolling 24h. */
  const tz=(rest()&&rest().timezone)||"America/Halifax";
  const now=new Date();
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"})
    .formatToParts(now).reduce((a,x)=>(a[x.type]=x.value,a),{});
  let start=Date.UTC(+parts.year,+parts.month-1,+parts.day);
  /* Convert that wall-clock midnight to an instant via offset probe. */
  for(let i=0;i<2;i++){
    const probe=new Date(start);
    const local=new Date(probe.toLocaleString("en-US",{timeZone:tz}));
    const utc=new Date(probe.toLocaleString("en-US",{timeZone:"UTC"}));
    start=Date.UTC(+parts.year,+parts.month-1,+parts.day)-(local-utc);
  }
  return start-(daysAgo||0)*86400000;
}
function moneyRangeStart(){
  return restaurantDayStart(S.moneyRange==="today"?0:S.moneyRange==="week"?6:29);
}
function moneyOrders(){
  const from=moneyRangeStart();
  return orders().filter(o=>o.status==="delivered"&&o.placedAt&&
    new Date(o.placedAt).getTime()>=from);
}
function viewMoney(){
  if(S.role==="staff")return`<h1>Money</h1><p class="empty">Money needs manager or owner access. Lock the app and use that PIN.</p>`;
  const from=moneyRangeStart();
  const list=moneyOrders();
  const inRange=orders().filter(o=>o.placedAt&&new Date(o.placedAt).getTime()>=from);
  const food=list.reduce((s,o)=>s+(o.foodCents||0)-(o.discountCents||0),0);
  const tax=list.reduce((s,o)=>s+(o.taxCents||0),0);
  const fees=list.reduce((s,o)=>s+(o.feeCents||0)+(o.tipCents||0),0);
  const paidTotal=list.reduce((s,o)=>s+(o.totalCents||0),0);
  /* Refunds count from every order in range, not only delivered. */
  const refunds=inRange.reduce((s,o)=>s+(o.refund?o.refund.amountCents:0),0);
  const net=Math.max(0,food+tax-refunds);
  const counts={};list.forEach(o=>(o.items||[]).forEach(i=>counts[i.name]=(counts[i.name]||0)+i.qty));
  const top=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,5);
  const line=(k,v,cls)=>`<div class="kv ${cls||""}"><span>${k}</span><span>${v}</span></div>`;
  return `<div class="page-top"><h1>Money</h1></div>
  <div class="tabs">${[["today","Today"],["week","7 days"],["month","30 days"]].map(([id,label])=>
    `<button class="tab ${S.moneyRange===id?"on":""}" data-money-range="${id}" type="button" aria-pressed="${S.moneyRange===id}">${label}</button>`).join("")}</div>
  <div class="money">
  <section><p class="money-label">Food sold</p><p class="money-big">${money(food)}</p>
    <p class="money-sub">${list.length?`${list.length} finished order${list.length===1?"":"s"} · food ${money(Math.round(food/list.length))} per order · customers paid ${money(Math.round(paidTotal/list.length))} per order with delivery, tax and tip`:"No finished orders in this time."}</p>
    ${line("Food",money(food))}${line("Tax collected",money(tax))}${line("Refunds on all orders","−"+money(refunds))}
    ${line("Food and tax after refunds",money(net),"kv-total")}
    <p class="hint">Food and tax count orders that were delivered or collected.</p></section>
  <div>
  ${top.length?`<section><h2>Best sellers</h2><div class="sellers">${top.map(([n,c])=>
    `<div class="seller"><span>${esc(n)}</span><b>${c}</b><i style="width:${Math.round(c/top[0][1]*100)}%"></i></div>`).join("")}</div></section>`:""}
  ${S.role==="owner"?`<section><h2>Payouts</h2>
    ${line("Bank and payouts",`<span class="badge amber">Not connected</span>`)}
    ${line("Delivery fees and tips, for the delivery side",money(fees))}
    ${line("Expected for you, before bank fees",money(net))}
    <p class="hint">Customers pay by card at checkout. Payouts to your bank are not connected yet (Settings, Payments), so no payout date is set.</p></section>`
  :`<section><p class="hint">Payouts and bank details are for the owner only.</p></section>`}
  </div></div>`;
}
function viewHistory(){
  const q=S.historySearch.trim().toLowerCase();
  const f=S.historyFilter;
  const inFilter=o=>f==="all"?true
    :f==="pickup"?o.fulfilment==="pickup"
    :f==="delivery"?o.fulfilment==="delivery"
    :f==="refunded"?!!(o.refund&&o.refund.amountCents>0)
    :f==="complaints"?!!((o.rating&&o.rating<=2)||(o.ratingComment&&o.ratingComment.trim()))
    :f==="low"?!!(o.rating&&o.rating<=3):true;
  const list=orders().filter(o=>o.status==="delivered"||isGone(o))
    .filter(inFilter)
    .filter(o=>!q||[o.id,o.customer,o.phone,o.address].join(" ").toLowerCase().includes(q))
    .slice().reverse();
  const chips=[["all","All"],["pickup","Pickup"],["delivery","Delivery"],["refunded","Refunded"],["complaints","Complaints"],["low","Low rating"]];
  return `<div class="page-top"><h1>History</h1></div>
  <div class="search">${icon("search")}<input id="historySearch" type="search" placeholder="Order, name, phone or address" aria-label="Search past orders" value="${esc(S.historySearch)}"></div>
  <div class="chips">${chips.map(([id,label])=>
    `<button class="chip ${f===id?"on":""}" data-history-filter="${id}" type="button" aria-pressed="${f===id}">${label}</button>`).join("")}</div>
  ${list.length?`<div class="rail">${list.map(o=>orderCard(o,false)).join("")}</div>`:`<p class="empty">No past orders match.</p>`}`;
}
function soundPrefs(){
  try{return{muted:false,volume:1,...JSON.parse(localStorage.getItem("counterdoor-restaurant-v2-sound")||"{}")};}
  catch(e){return{muted:false,volume:1};}
}
function saveSoundPrefs(patch){
  try{localStorage.setItem("counterdoor-restaurant-v2-sound",
    JSON.stringify({...soundPrefs(),...patch}));}catch(e){}
}
function viewSettings(){
  const c=CD.getConfig(),r=rest()||{},owner=S.role==="owner";
  const pages=settingsPages(),page=pages.some(([id])=>id===S.setPage)?S.setPage:"";
  const shown=page||"device",paused=c.pausedUntil>Date.now();
  const row=(attrs,t,d)=>`<button class="set-row" ${attrs} type="button"><span><b>${esc(t)}</b><span>${esc(d)}</span></span>${icon("chev")}</button>`;
  return `<div class="page-top ${page?"has-page":""}"><h1>Settings</h1></div>
  <div class="settings ${page?"has-page":""}">
  <div class="set-list">
    ${row('id="serviceBtn"',paused?"Orders are paused":"Taking orders",paused?"Until "+clock(c.pausedUntil):"Tap to pause for a while")}
    ${row('id="menuPageBtn"',"Menu","Dishes, prices and what is sold out")}
    ${row('id="prepBtn"',"Prep time",(defaultPrep())+" minutes for new orders")}
    ${owner?`<h2>${esc(r.name||"Restaurant")}</h2>
    ${row('id="yourPageBtn"',"Your ordering page","Logo, colour, font, section order")}
    ${row('id="editSetupBtn"',"Restaurant details","Name, address, phone and the setup steps")}
    <div class="field"><label for="orderLink2">Your ordering link</label>
      <div class="link-box"><input id="orderLink2" type="text" readonly value="${esc(customerLink())}">
      <button class="btn btn-s" id="copyLinkBtn2" type="button">Copy</button></div></div>`:""}
    <h2>Settings</h2>
    ${pages.map(([id,t,d])=>row(`data-set-page="${id}" ${id===shown?'data-shown="1"':""}`,t,d)).join("")}
  </div>
  <section class="set-page"><button class="quiet set-back" data-set-page="" type="button">${icon("left")}All settings</button>${settingsBody(shown)}</section>
  </div>`;
}

/* ---------- New-order alerts ----------
   The whole screen lights up with how many orders are waiting. Tapping one
   opens its details and prep time. alertQueue holds every order still waiting,
   alertCurrent the one that is open, alertHeld the one being rejected. */
let alertQueue=[],alertCurrent=null,alertHeld="",alertBusy=false,alertPrep=null,audioCtx=null,alertBeepTimer=null;
const seenKey="cd-v2-seen-orders",startKey="cd-v2-start-alerted";
const loadSet=k=>{try{return new Set(JSON.parse(localStorage.getItem(k)||"[]"));}catch(e){return new Set();}};
const saveSet=(k,set)=>{try{localStorage.setItem(k,JSON.stringify([...set].slice(-200)));}catch(e){}};
const seenOrders=loadSet(seenKey),startAlerted=loadSet(startKey);
function armAudio(){try{audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();
  if(audioCtx.state==="suspended")audioCtx.resume();}catch(e){}}
["pointerdown","touchend","keydown"].forEach(ev=>document.addEventListener(ev,armAudio,{passive:true}));
/* Phones only allow sound after a tap, and mute it again when the app goes to the
   background. Without a tap, a new order would arrive silently, so a clear bar asks
   for one whenever sound is blocked and staff are on the orders screen. */
/* No sound bar: the first tap anywhere turns the order sound on (like Roadmate). */
function soundGate(){const b=document.getElementById("soundGate");if(b)b.remove();}
/* Try sound at once (installed app, or a browser that knows this site); otherwise the first tap anywhere turns it on and the bar waits a few seconds. */
var gateReady=false;try{armAudio();}catch(e){}setTimeout(()=>{gateReady=true;soundGate();},6000);
setInterval(soundGate,2000);
document.addEventListener("visibilitychange",()=>setTimeout(soundGate,300));
function beep(force){const sp=soundPrefs();if(sp.muted&&!force)return;
  if(!audioCtx)return;try{const t=audioCtx.currentTime;
  [880,1174].forEach((f,i)=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain();
    o.frequency.value=f;g.gain.setValueAtTime(Math.min(.5,.14*(sp.volume||1)),t+i*.22);
    g.gain.exponentialRampToValueAtTime(.001,t+i*.22+.2);
    o.connect(g);g.connect(audioCtx.destination);o.start(t+i*.22);o.stop(t+i*.22+.22);});}catch(e){}}
/* New-order alert: three quick rising chimes, twice, then again until somebody
   deals with the order. Messages keep the short soft beep above. */
const RING_EVERY=2600;
let ringOut=null;
function ringInto(ctx,out,t,volume){
  const drive=ctx.createGain(),limit=ctx.createDynamicsCompressor();
  limit.threshold.value=-14;limit.ratio.value=8;limit.attack.value=.002;limit.release.value=.12;
  drive.gain.value=.75*volume;drive.connect(limit);limit.connect(out);
  const chime=(f,at,len)=>[[1,.6,"triangle"],[2,.3,"sine"],[3,.18,"sine"]].forEach(([mult,level,type])=>{
    const o=ctx.createOscillator(),g=ctx.createGain();o.type=type;o.frequency.value=f*mult;
    g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(level,at+.004);
    g.gain.setValueAtTime(level,at+len*.45);g.gain.exponentialRampToValueAtTime(.001,at+len);
    o.connect(g);g.connect(drive);o.start(at);o.stop(at+len+.01);});
  [0,.95].forEach(set=>{chime(988,t+set,.15);chime(1319,t+set+.17,.15);chime(1760,t+set+.34,.46);});
}
function hushRing(){if(!ringOut)return;try{ringOut.gain.setTargetAtTime(0,audioCtx.currentTime,.01);}catch(e){}ringOut=null;
  try{if(navigator.vibrate)navigator.vibrate(0);}catch(e){}}
function ring(force){const sp=soundPrefs();if(sp.muted&&!force)return;
  hushRing();
  try{if(navigator.vibrate)navigator.vibrate([400,150,400]);}catch(e){}
  if(!audioCtx)return;
  try{if(audioCtx.state==="suspended")audioCtx.resume();
    ringOut=audioCtx.createGain();ringOut.connect(audioCtx.destination);
    ringInto(audioCtx,ringOut,audioCtx.currentTime+.02,sp.volume||1);}catch(e){}}
function isSched(o){return !!(o.scheduledFor&&new Date(o.scheduledFor).getTime()>Date.now()-60000
  &&["new","scheduled"].includes(o.status));}
/* Anything under 5 minutes is a slip, not a prep time: use 15 instead. */
const PREP_DEFAULT=15;
function realPrep(m,otherwise){return Number(m)>=PREP_MIN?Number(m):otherwise;}
function defaultPrep(){return realPrep(CD.getConfig().prepMinutes,PREP_DEFAULT);}
function prepOf(o){return realPrep(o.prepMinutes,defaultPrep());}
/* True until it is time to cook: staff must not start these by mistake. */
function notYet(o){return isSched(o)&&startCookAt(o)>Date.now();}
/* Noor: an order nobody accepted in time is marked, so it is never mistaken
   for a fresh one: a scheduled order past its time, or one waiting 10+ min. */
function missed(o){
  if(!unaccepted(o)||isSched(o))return"";
  if(o.scheduledFor){const at=new Date(o.scheduledFor).getTime();if(at<Date.now())return"Missed. It was due "+clock(at)+". Call the customer, or reject it to refund them.";}
  const w=Math.floor((Date.now()-new Date(o.placedAt).getTime())/60000);
  return w>=10?"Waiting "+span(w).join(" ")+". Accept it now, or reject it to refund the customer.":"";
}
function missNote(o){const m=missed(o);return m?`<p class="missed">${icon("warn")}<span>${esc(m)}</span></p>`:"";}
function holdNote(o,line){return notYet(o)?`<p class="hold">${icon("clock")}<span>${esc(line||"Do not prepare yet")}</span></p>`:"";}
function startCookAt(o){return o.scheduledFor?new Date(o.scheduledFor).getTime()-prepOf(o)*60000:null;}
function fmtTime(ms){return new Date(ms).toLocaleString([],{weekday:"short",hour:"numeric",minute:"2-digit"});}
function minsUntil(ms){return Math.ceil((ms-Date.now())/60000);}
function unaccepted(o){return (o.status==="new"||o.status==="scheduled")&&!o.acceptedAt;}
function queueAlert(o,type){
  if(alertQueue.some(a=>a.id===o.id&&a.type===type))return;
  alertQueue.push({id:o.id,type});stopBeeping();ring();showAlerts();
}
function checkAlerts(surfaceAll){
  if(!S.role||S.screen!=="app")return;
  for(const o of orders()){
    if(unaccepted(o)&&(surfaceAll||!seenOrders.has(o.id))){
      seenOrders.add(o.id);saveSet(seenKey,seenOrders);queueAlert(o,"new");
    }
    if(o.status==="scheduled"&&o.acceptedAt&&startCookAt(o)<=Date.now()&&!startAlerted.has(o.id)){
      startAlerted.add(o.id);saveSet(startKey,startAlerted);queueAlert(o,"start");
    }
  }
  if(alertQueue.length)showAlerts();
}
function stopBeeping(){clearInterval(alertBeepTimer);alertBeepTimer=null;hushRing();}
function closeAlert(){stopBeeping();alertCurrent=null;alertHeld="";alertBusy=false;$("alertRoot").innerHTML="";}
function alertWaiting(a){const o=CD.getOrder(a.id);
  return !!o&&(a.type==="start"?o.status==="scheduled":unaccepted(o));}
/* Draws whatever should be on screen now. Safe to call at any time. */
function showAlerts(){
  if(alertBusy)return;
  const open=alertCurrent;
  alertQueue=alertQueue.filter(alertWaiting);
  if(open&&!alertQueue.includes(open)){alertCurrent=null;toast(open.id+" was already handled.");}
  const rest=alertQueue.filter(a=>a.id!==alertHeld);
  if(!rest.length)stopBeeping();
  else if(!alertBeepTimer)alertBeepTimer=setInterval(ring,RING_EVERY);
  if(alertHeld){$("alertRoot").innerHTML="";return;}
  if(!rest.length){$("alertRoot").innerHTML="";return;}
  if(alertCurrent){const el=$("alertMore");if(el)alertMore(el);return;}
  renderAlertList();
}
function alertMore(el){const n=alertQueue.length-1;el.hidden=n<1;el.textContent=n+" more waiting";}
function openAlert(a){
  const o=CD.getOrder(a.id);if(!o||!alertWaiting(a)){showAlerts();return;}
  alertCurrent=a;alertPrep=prepOf(o);renderAlert(o,a.type);
}
function doneAlert(a){alertBusy=false;alertCurrent=null;alertQueue=alertQueue.filter(x=>x!==a);showAlerts();}
function releaseAlert(){alertHeld="";showAlerts();}
function renderAlertList(){
  const fresh=alertQueue.filter(a=>a.type==="new").length,due=alertQueue.length-fresh;
  const count=(n,one,many)=>n+" "+(n===1?one:many);
  /* Only orders for later: a gray screen, so nobody starts cooking them. */
  const forLater=a=>a.type==="new"&&isSched(CD.getOrder(a.id)),later=alertQueue.every(forLater);
  const title=later?count(fresh,"scheduled order","scheduled orders")
    :fresh?count(fresh,"new order","new orders"):count(due,"order to start now","orders to start now");
  const line=later?(fresh===1?(notYet(CD.getOrder(alertQueue[0].id))?"Do not prepare yet. ":"")+"Tap it to see the details.":"Tap one to see the details.")
    :fresh&&due?count(due,"scheduled order needs","scheduled orders need")+" to start cooking now."
    :alertQueue.length===1?"Tap it to see the details.":"Tap one to see the details.";
  const rows=alertQueue.map(a=>{const o=CD.getOrder(a.id),n=(o.items||[]).reduce((s,i)=>s+i.qty,0);
    const when=a.type==="start"?"Start cooking now"
      :isSched(o)?"Scheduled for "+fmtTime(new Date(o.scheduledFor).getTime()):"";
    return `<button class="lit-order ${forLater(a)?"is-later":""}" data-alert="${esc(a.id)}" data-alert-type="${a.type}" type="button">
      <span class="lit-text"><b>${esc(o.customer||"Customer")}</b>
        <span>${esc(o.id)}, ${o.fulfilment==="delivery"?"delivery":"pickup"}, ${count(n,"item","items")}</span>
        ${when?`<span class="lit-when">${esc(when+(a.type==="new"&&notYet(o)?". Do not prepare yet.":""))}</span>`:""}
        ${o.allergy?`<span class="lit-allergy">${icon("warn")}Allergy: ${esc(o.allergy)}</span>`:""}</span>
      <span class="lit-price">${money(o.totalCents)}</span>${icon("chev")}</button>`;}).join("");
  const html=`<h1>${title}</h1><p>${line}</p><div class="lit-list">${rows}</div>`;
  const now=document.querySelector(".takeover.is-lit");
  if(now&&now.dataset.html===html)return;
  const y=now?now.scrollTop:0;
  $("alertRoot").innerHTML=`<div class="takeover is-lit ${later?"is-later":""}" role="alertdialog" aria-modal="true" aria-label="${title}" tabindex="-1"><div class="lit">${html}</div></div>`;
  const el=document.querySelector(".takeover");el.dataset.html=html;el.scrollTop=y;if(!now)el.focus({preventScroll:true});
  document.querySelectorAll("[data-alert]").forEach(b=>b.onclick=()=>{
    const a=alertQueue.find(x=>x.id===b.dataset.alert&&x.type===b.dataset.alertType);if(a)openAlert(a);else showAlerts();});
}
function renderAlert(o,type){
  const sched=isSched(o),start=type==="start";
  const entry=alertCurrent;
  const schedLine=()=>`It is for ${fmtTime(new Date(o.scheduledFor).getTime())}. Start cooking at ${fmtTime(new Date(o.scheduledFor).getTime()-alertPrep*60000)}. We will alert you again then.`;
  const [title,line]=start
    ?["Start cooking now",`Scheduled for ${fmtTime(new Date(o.scheduledFor).getTime())}, ${prepOf(o)} min prep.`]
    :sched
    ?["Scheduled order. Do not prepare yet.",schedLine()]
    :["New order","Paid online and waiting for you to accept."];
  $("alertRoot").innerHTML=`<div class="takeover ${sched&&!start?"is-sched":""}" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="take-head"><div class="take-top"><button class="take-back" id="alertBack" type="button">${icon("left")}Back</button><span id="alertMore" hidden></span></div>
      <h1>${title}</h1><p id="alertLine">${line}</p></div>
    <div class="take-order">
      <p class="take-who"><b>${esc(o.customer||"Customer")}</b><span>${esc(o.id)}, ${o.fulfilment==="delivery"?"delivery":"pickup"}${o.phone?", "+esc(o.phone):""}</span>
        ${o.address?`<span>${esc(o.address)}</span>`:""}</p>
      ${o.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(o.allergy)}</span></p>`:""}
      <ul class="lines">${(o.items||[]).map(i=>`<li><b>${i.qty}</b><span>${esc(i.name)}${i.opt?`<small>${esc(i.opt)}</small>`:""}</span><span>${money(i.priceCents*i.qty)}</span></li>`).join("")}</ul>
      ${o.notes?`<p class="ticket-note">Note: ${esc(o.notes)}</p>`:""}
      <div class="kv kv-total"><span>Total paid</span><span>${money(o.totalCents)}</span></div></div>
    <div class="take-act">
    ${start?`<div id="alertError"></div><button class="btn btn-p btn-block" id="alertStart" type="button">Start cooking</button>`
      :`<div class="take-prep"><div><h2>Prep time</h2>
        <p class="hint">${sched?"Sets when to start cooking.":"The customer sees this."}</p></div>
        ${prepStepper(alertPrep)}</div>
        <div id="alertError"></div>
        <div class="take-btns"><button class="btn btn-danger" id="alertReject" type="button">Reject</button>
        <button class="btn btn-p" id="alertAccept" type="button">${sched?"Accept for later":`Accept, ${alertPrep} min`}</button></div>`}
    </div></div>`;
  alertMore($("alertMore"));
  $("alertBack").onclick=()=>{alertCurrent=null;showAlerts();};
  if(!start)wirePrep(()=>alertPrep,m=>{alertPrep=m;
    if(sched)$("alertLine").textContent=schedLine();else $("alertAccept").textContent=`Accept, ${m} min`;});
  const lock=on=>{alertBusy=on;document.querySelectorAll(".takeover button").forEach(b=>{b.disabled=on;});
    if(!on&&$("prepLess")){$("prepLess").disabled=alertPrep<=PREP_MIN;$("prepMore").disabled=alertPrep>=PREP_MAX;}};
  const fail=e=>{lock(false);const el=$("alertError");if(el)el.innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;};
  const acc=$("alertAccept");if(acc)acc.onclick=async()=>{
    lock(true);try{
      if(sched){CD.transition(o.id,"scheduled","Accepted scheduled order",S.role,
        {prepMinutes:alertPrep,acceptedAt:new Date().toISOString()});
        toast(o.id+" accepted. Do not prepare yet — start cooking "+fmtTime(startCookAt({...o,prepMinutes:alertPrep}))+".");
      }else{CD.transition(o.id,"preparing","Accepted",S.role,
        {prepMinutes:alertPrep,acceptedAt:new Date().toISOString(),
         promisedReadyAt:new Date(Date.now()+alertPrep*60000).toISOString()});
        toast(o.id+" accepted, "+alertPrep+" min prep.");}
      render();await CD.whenSynced(o.id);doneAlert(entry);render();
    }catch(e){fail(e);}};
  const st=$("alertStart");if(st)st.onclick=async()=>{
    lock(true);try{CD.transition(o.id,"preparing","Start cooking",S.role,
      {prepMinutes:prepOf(o),promisedReadyAt:new Date(Date.now()+prepOf(o)*60000).toISOString()});
      render();await CD.whenSynced(o.id);doneAlert(entry);render();toast(o.id+" is being prepared.");
    }catch(e){fail(e);}};
  const rj=$("alertReject");if(rj)rj.onclick=()=>{alertCurrent=null;alertHeld=o.id;showAlerts();rejectSheet(o);};
}
/* ---------- Chat (RoadMate pattern), substitute, cancel, refunds ---------- */
const readKey="cd-v2-msg-read";
const loadRead=()=>{try{return JSON.parse(localStorage.getItem(readKey)||"{}");}catch(e){return{};}};
function unreadCount(o){const read=loadRead()[o.id]||0;
  return (o.messages||[]).filter(m=>m.from!=="restaurant"&&new Date(m.at).getTime()>read).length;}
function markRead(o){const r=loadRead();r[o.id]=Date.now();
  try{localStorage.setItem(readKey,JSON.stringify(r));}catch(e){}}
let lastMsgCounts={};
function checkNewMessages(){
  if(!S.role)return;
  for(const o of orders()){
    const n=(o.messages||[]).filter(m=>m.from!=="restaurant").length;
    if(lastMsgCounts[o.id]!=null&&n>lastMsgCounts[o.id]&&unreadCount(o)>0){armAudio();beep();}
    lastMsgCounts[o.id]=n;
  }
}
function fullyRefunded(o){return !!(o.refund&&o.totalCents>0&&o.refund.amountCents>=o.totalCents);}
function refundState(o){return o.refund?(o.refund.status||"recorded"):"";}
function refundBadge(o){
  if(!o.refund)return"";
  const st=refundState(o);
  if(st==="pending")return`<span class="badge amber">Refund pending ${money(o.refund.amountCents)} — not sent yet</span>`;
  if(st==="failed")return`<span class="badge red">Refund failed — open order</span>`;
  return fullyRefunded(o)?`<span class="badge red">Refunded ${money(o.refund.amountCents)}</span>`
    :`<span class="badge amber">Partial refund ${money(o.refund.amountCents)}</span>`;
}
function chatMessagesHtml(o){
  return (o.messages||[]).length?(o.messages||[]).map(m=>
    `<div class="chat-row ${m.from==="restaurant"?"me":"them"}"><div class="chat-msg">${esc(m.text)}</div>
     <div class="chat-time">${m.at?new Date(m.at).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}):""}</div></div>`).join("")
    :`<p class="chat-empty">No messages yet. Say hello below.</p>`;
}
function refreshChat(){
  if(!S.chatOrderId)return;
  const list=$("chatList");if(!list)return;
  const o=CD.getOrder(S.chatOrderId);if(!o)return;
  const nearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<80;
  const html=chatMessagesHtml(o);
  if(list.innerHTML!==html){list.innerHTML=html;markRead(o);
    if(nearBottom)list.scrollTop=list.scrollHeight;}
}
function chatSheet(o){
  markRead(o);S.chatOrderId=o.id;
  const quick=o.fulfilment==="delivery"
    ?["Your order is being prepared.","Almost ready — a few more minutes.","Driver is on the way.","Sorry for the delay, thank you for waiting."]
    :["Your order is being prepared.","Almost ready — a few more minutes.","Ready for pickup at the counter.","Sorry for the delay, thank you for waiting."];
  openSheet(`<div class="chat-sheet">
  <h2>${esc(o.customer||"Customer")} · ${esc(o.id)}</h2>
  <p class="sub">${o.fulfilment==="delivery"?"Delivery":"Pickup"} · ${STATUS_LABEL[o.status]||esc(o.status)}</p>
  <div class="chat-list" id="chatList">${chatMessagesHtml(o)}</div>
  <div class="quick-row">${quick.map(q=>`<button class="chip" data-quick="${esc(q)}" type="button">${esc(q)}</button>`).join("")}</div>
  <p class="hint">Tap a quick reply to put it in the box, check it, then Send.</p>
  <div id="chatError"></div>
  <div class="chat-input-row"><input id="chatInput" type="text" maxlength="500" placeholder="Message…" autocomplete="off" enterkeyhint="send">
  <button class="chat-send" id="chatSend" type="button">Send</button></div>
  <p class="hint" id="chatCount"></p>
  <button class="quiet btn-block" id="sheetClose" type="button">Close</button></div>`,"side");
  const list=$("chatList");list.scrollTop=list.scrollHeight;
  $("sheetClose").onclick=()=>{S.chatOrderId=null;closeSheet();render();};
  const send=async text=>{
    text=String(text||"").trim();if(!text)return;
    try{CD.addMessage(o.id,"restaurant",text);await CD.whenSynced(o.id);
      const inp=$("chatInput");if(inp)inp.value="";
      refreshChat();const l=$("chatList");if(l)l.scrollTop=l.scrollHeight;}
    catch(e){$("chatError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
  $("chatSend").onclick=()=>send($("chatInput").value);
  $("chatInput").addEventListener("keydown",e=>{if(e.key==="Enter")send($("chatInput").value);});
  $("chatInput").addEventListener("input",e=>{
    const n=e.target.value.length;
    $("chatCount").textContent=n>450?n+" of 500 characters":"";});
  document.querySelectorAll("[data-quick]").forEach(b=>b.onclick=()=>{
    const inp=$("chatInput");inp.value=b.dataset.quick;inp.focus();});
  render();
}
function substituteSheet(o){
  openSheet(`<h2>Ask for a substitute — ${esc(o.id)}</h2>
  <p class="sub">The customer approves or declines on their tracking page. No reply in 5 minutes: call ${esc(o.phone||"the customer")} and record what they say. If they decline and the item comes off, record a partial refund for that item.</p>
  <div class="field"><label for="subItem">Item that is not available</label>
    <select id="subItem">${(o.items||[]).map(i=>`<option>${esc(i.name)}</option>`).join("")}</select></div>
  <div class="field"><label for="subProposal">What do you propose?</label>
    <input id="subProposal" type="text" placeholder="e.g. Replace with Chicken Biryani, same price — or remove it and refund that item"></div>
  <div id="subError"></div>
  <button class="btn btn-p btn-block" id="subSend" type="button">Send substitute request</button>
  <button class="quiet btn-block" id="sheetClose" type="button">Go back</button>`);
  $("sheetClose").onclick=closeSheet;
  $("subSend").onclick=async()=>{
    const proposal=$("subProposal").value.trim();
    if(!proposal){$("subError").innerHTML=`<div class="note note-err">Write what you propose first.</div>`;return;}
    try{CD.requestSubstitute(o.id,$("subItem").value,proposal);await CD.whenSynced(o.id);
      closeSheet();toast("Substitute request sent — customer can approve or decline. Call them if no reply in 5 minutes.");render();}
    catch(e){$("subError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
}
function cancelSheet(o){
  const beforeAccept=!o.acceptedAt;
  openSheet(`<h2>Cancel ${esc(o.id)}?</h2>
  <p class="sub">${beforeAccept
    ?"Before accept, the customer is refunded in full — food, tax, delivery fee and tip."
    :"After accept, cancelling refunds in full unless you record a smaller partial refund first. The customer sees Cancelled on tracking."}
  Cancelling sends the full refund to the customer's card. If it cannot be sent, you will see a plain message and can retry it from the order — never a silent success.</p>
  <div class="field"><label for="cancelReason">Reason (required)</label>
    <select id="cancelReason"><option value="">Choose a reason…</option>
    <option>Kitchen cannot cook this order</option>
    <option>Item unavailable, no substitute</option><option>Delivery problem</option>
    <option>Customer asked to cancel</option><option>Duplicate order</option><option>Other — called the customer</option></select></div>
  <div id="cancelError"></div>
  <button class="btn btn-danger btn-block" id="cancelYes" type="button">Cancel order and send full refund</button>
  <button class="quiet btn-block" id="sheetClose" type="button">Keep the order</button>`);
  $("sheetClose").onclick=closeSheet;
  $("cancelYes").onclick=async()=>{
    if(!$("cancelReason").value){$("cancelError").innerHTML=`<div class="note note-err">Choose a reason first.</div>`;$("cancelReason").focus();return;}
    try{CD.transition(o.id,"cancelled","Cancelled: "+$("cancelReason").value,S.role);
      await CD.whenSynced(o.id);closeSheet();
      toast(o.id+" cancelled. "+(o.source==="phone"?"Full refund recorded — return the cash to the customer.":"Full refund sent to the customer's card."));render();}
    catch(e){$("cancelError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
}


/* ---------- Your Page (owner) + photo crop/upload ---------- */
/* Values the customer page knows how to draw. Anything older falls back to the standard lettering. */
const FONTS=[["system","Clean (standard)"],["serif","Classic serif"],["rounded","Soft and round"],["humanist","Friendly"]];
const COLOURS=["#166534","#14532d","#b42318","#92400e","#1d4ed8","#6d28d9","#0f766e","#111827"];
let pageDraft=null;
function pageCfg(){const sh=cfg().shelf||{};return sh.page||{};}
function viewYourPage(){
  if(S.role!=="owner")return`<h1>Your ordering page</h1><p class="empty">This needs owner access.</p>`;
  const c=cfg(),pc=pageCfg(),r=rest()||{};
  if(!pageDraft)pageDraft={
    logo:c.logo_url||"",primary:(c.colour_theme||{}).primary||"#166534",
    font:c.font||"system",header:pc.header!==false,cartSide:pc.cartSide||"right",
    groups:menuGroups().map(g=>({id:g.id,name:g.name}))};
  const d=pageDraft;
  if(!/^#[0-9a-fA-F]{6}$/.test(d.primary))d.primary="#166534";
  if(!FONTS.some(([v])=>v===d.font))d.font="system";
  if(!["left","right"].includes(d.cartSide))d.cartSide="right";
  const ink=onColour(d.primary),hero=photoSrc((c.shelf||{}).hero_url);
  return `<button class="quiet" id="pageBack" type="button">${icon("left")}All settings</button>
  <div class="page-top"><div><h1>Your ordering page</h1><p class="sub">Nothing changes for customers until you publish.</p></div>
    <a class="btn btn-s" href="${esc(customerLink())}" target="_blank" rel="noopener">See the live page</a></div>
  <div class="yp"><div class="yp-preview" data-type="${esc(d.font)}" aria-label="Preview">
      ${d.header?`<div class="yp-bar">${d.logo?`<img src="${esc(photoSrc(d.logo))}" alt="">`:""}<b>${esc(r.name||"Restaurant")}</b><span>Cart</span></div>`:""}
      <div class="yp-place">${hero?`<img src="${esc(hero)}" alt="">`:""}<b>${esc(r.name||"Restaurant")}</b></div>
      <div class="yp-tabs">${d.groups.map((g,i)=>`<span ${i===0?`style="border-color:${esc(d.primary)}"`:""}>${esc(g.name)}</span>`).join("")}</div>
      <div class="yp-cart ${d.cartSide==="left"?"is-left":""}"><span style="background:${esc(d.primary)};color:${ink}">View cart</span></div>
  </div>
  <div class="yp-form">
  <section><h2>Colour</h2>
    <div class="swatches">${COLOURS.map(col=>
      `<button type="button" class="swatch ${d.primary===col?"on":""}" data-colour="${col}" aria-label="Colour ${col}" aria-pressed="${d.primary===col}" style="background:${col}"></button>`).join("")}
      <label class="swatch-own"><input id="customColour" type="color" value="${esc(d.primary)}"><span>Your own</span></label></div>
    <p class="hint">Text on your colour turns black or white by itself, so it always stays readable.</p></section>
  <section><h2>Logo and type</h2>
    ${d.logo?`<div class="logo-row"><img src="${esc(photoSrc(d.logo))}" alt="Your logo"><button class="btn btn-s" id="logoRemove" type="button">Remove logo</button></div>`:""}
    <div class="field"><label for="logoFile">${d.logo?"Replace the logo":"Add a logo"}</label>
      <input id="logoFile" type="file" accept="image/*"></div>
    <div class="field"><label for="pageFont">Lettering</label>
      <select id="pageFont">${FONTS.map(([v,l])=>`<option value="${esc(v)}" ${d.font===v?"selected":""}>${l}</option>`).join("")}</select></div></section>
  <section><h2>Layout</h2>
    ${switchRow("pageHeader","Show the top bar","Turn it off when ordering sits inside your own website.",d.header)}
    <div class="field"><label for="cartSide">Cart button side</label>
      <select id="cartSide"><option value="right" ${d.cartSide==="right"?"selected":""}>Right</option>
      <option value="left" ${d.cartSide==="left"?"selected":""}>Left</option></select></div></section>
  <section><h2>Menu sections</h2>
    <p class="hint">The first one shows first. Rename them in your own words.</p>
    ${d.groups.map((g,i)=>`<div class="group-row">
      <input data-group-name="${i}" type="text" value="${esc(g.name)}" aria-label="Section ${i+1} name">
      <button class="btn btn-s" data-group-up="${i}" type="button" ${i===0?"disabled":""} aria-label="Move ${esc(g.name)} up">${icon("up")}</button>
      <button class="btn btn-s" data-group-down="${i}" type="button" ${i===d.groups.length-1?"disabled":""} aria-label="Move ${esc(g.name)} down">${icon("down")}</button></div>`).join("")}</section>
  <div id="pageError"></div>
  <div class="savebar"><button class="btn btn-p btn-block" id="pageSave" type="button">Publish to customers</button></div>
  </div></div>`;
}
function bindYourPage(){
  const d=pageDraft;if(!d)return;
  const rerender=()=>render();
  document.querySelectorAll("[data-colour]").forEach(b=>b.onclick=()=>{d.primary=b.dataset.colour;rerender();});
  const cc=$("customColour");if(cc)cc.oninput=()=>{d.primary=cc.value;};
  const pf=$("pageFont");if(pf)pf.onchange=()=>{d.font=pf.value;rerender();};
  const ph=$("pageHeader");if(ph)ph.onclick=()=>{d.header=!d.header;rerender();};
  const cs=$("cartSide");if(cs)cs.onchange=()=>{d.cartSide=cs.value;rerender();};
  document.querySelectorAll("[data-group-name]").forEach(inp=>inp.oninput=()=>{
    d.groups[+inp.dataset.groupName].name=inp.value;});
  document.querySelectorAll("[data-group-up]").forEach(b=>b.onclick=()=>{
    const i=+b.dataset.groupUp;[d.groups[i-1],d.groups[i]]=[d.groups[i],d.groups[i-1]];rerender();});
  document.querySelectorAll("[data-group-down]").forEach(b=>b.onclick=()=>{
    const i=+b.dataset.groupDown;[d.groups[i+1],d.groups[i]]=[d.groups[i],d.groups[i+1]];rerender();});
  const lf=$("logoFile");if(lf)lf.onchange=async()=>{
    const f=lf.files[0];if(!f)return;
    try{const blob=await cropSquare(f,1);d.logo=await CD.uploadImage(blob,"logo");rerender();toast("Logo uploaded — Save to publish.");}
    catch(e){$("pageError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
  const lr=$("logoRemove");if(lr)lr.onclick=()=>{d.logo="";rerender();};
  $("pageBack").onclick=()=>{pageDraft=null;S.nav="settings";render();};
  $("pageSave").onclick=async()=>{
    try{
      for(let i=0;i<d.groups.length;i++)
        await CD.upsertMenuGroup({id:d.groups[i].id,name:d.groups[i].name.trim()||"Menu",sort_order:i+1});
      await CD.updateRestaurantContent({logo_url:d.logo||null,
        colour_theme:{primary:d.primary},font:d.font,
        shelf:{page:{header:d.header,cartSide:d.cartSide,groupOrder:d.groups.map(g=>g.id)}}});
      pageDraft=null;toast("Your Page saved — customer page updated.");S.nav="settings";render();
    }catch(e){$("pageError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
}
/* Square crop, never stretched: centre-crop with zoom, max 800px JPEG. */
async function cropSquare(file,zoom){
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((res,rej)=>{const i=new Image();
      i.onload=()=>res(i);i.onerror=()=>rej(new Error("That photo could not be read."));i.src=url;});
    const side=Math.min(img.naturalWidth,img.naturalHeight)/(zoom||1);
    const out=Math.min(800,Math.round(side));
    const cv=document.createElement("canvas");cv.width=out;cv.height=out;
    cv.getContext("2d").drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,out,out);
    return await new Promise(res=>cv.toBlob(res,"image/jpeg",0.85));
  }finally{URL.revokeObjectURL(url);}
}


/* Smart address picker: keyless Photon/OpenStreetMap, Canada-biased,
   debounced, manual typing always allowed. Pick stores lat/lng. */
let pickedAddress=null,addrTimer=null;
function bindAddressPicker(){
  const input=$("rAddress"),box=$("addrSuggest");
  if(!input||!box)return;
  input.addEventListener("input",()=>{
    pickedAddress=null;clearTimeout(addrTimer);
    const q=input.value.trim();
    if(q.length<4){box.hidden=true;box.innerHTML="";return;}
    addrTimer=setTimeout(async()=>{
      try{
        const url="https://photon.komoot.io/api/?q="+encodeURIComponent(q)
          +"&limit=6&lang=en&bbox=-141,42,-52,72";
        const res=await fetch(url);if(!res.ok)throw new Error("search");
        const data=await res.json();
        /* One row per address: Photon returns the building and the address separately (Muse #9). */
        const seenLbl=new Set();
        const feats=(data.features||[]).filter(f=>f.geometry&&f.geometry.coordinates).filter(f=>{
          const p=f.properties||{};
          const k=[p.housenumber&&p.street?p.housenumber+" "+p.street:p.name,p.city||p.town||p.village,p.state,p.postcode]
            .filter(Boolean).join(", ").toLowerCase();
          if(seenLbl.has(k))return false;seenLbl.add(k);return true;});
        if(!feats.length){box.hidden=true;return;}
        box.innerHTML=feats.map((f,i)=>{
          const p=f.properties||{};
          const label=[p.housenumber&&p.street?p.housenumber+" "+p.street:p.name,
            p.city||p.town||p.village,p.state,p.postcode].filter(Boolean).join(", ");
          return `<button type="button" role="option" data-addr-pick="${i}"
            class="addr-pick">${esc(label)}</button>`;
        }).join("");
        box.hidden=false;
        box.querySelectorAll("[data-addr-pick]").forEach(btn=>btn.onclick=()=>{
          const f=feats[+btn.dataset.addrPick],p=f.properties||{};
          /* A postal code the owner typed wins over the map's guess (Muse #8: B4C 0A9 became B4C 2A6). */
          const typedPostal=(input.value.match(/\b([A-Za-z]\d[A-Za-z]) ?(\d[A-Za-z]\d)\b/)||[]).slice(1).join(" ").toUpperCase();
          const label=[p.housenumber&&p.street?p.housenumber+" "+p.street:p.name,
            p.city||p.town||p.village,p.state,typedPostal||p.postcode].filter(Boolean).join(", ");
          input.value=label;
          pickedAddress={text:label,lng:f.geometry.coordinates[0],lat:f.geometry.coordinates[1],city:(f.properties&&(f.properties.city||f.properties.town||f.properties.locality))||""};
          box.hidden=true;box.innerHTML="";
          const hint=$("addrHint");if(hint)hint.textContent="Location pinned for delivery distance. Address search © OpenStreetMap contributors.";
        });
      }catch(e){box.hidden=true;/* manual entry fallback: typing still works */}
    },350);
  });
}

/* ---------- Sheets ---------- */
function closeSheet(){$("sheet").innerHTML="";S.chatOrderId=null;drvOpen=null;}
function openSheet(html,kind){
  $("sheet").innerHTML=`<div class="sheet-bg ${kind==="side"?"is-side":""}" id="sheetBg"><div class="sheet" role="dialog" aria-modal="true"><button class="sheet-x" id="sheetX" type="button" aria-label="Close">${icon("x")}</button>${html}</div></div>`;
  $("sheetBg").addEventListener("click",e=>{if(e.target.id==="sheetBg")dismissSheet();});
  $("sheetX").onclick=dismissSheet;
}
const OPT_PRESETS={
  spice:{name:"Spice level",required:true,max_picks:1,choices:[
    {name:"Mild",price_cents:0},{name:"Medium",price_cents:0},{name:"Hot",price_cents:0}]},
  size:{name:"Size",required:true,max_picks:1,choices:[
    {name:"Small",price_cents:0},{name:"Medium",price_cents:200},{name:"Large",price_cents:400}]},
  /* Pop, juice, lassi: the customer picks the flavour (Muse #10). Edit the names to match the fridge. */
  flavour:{name:"Flavour",required:true,max_picks:1,choices:[
    {name:"Coke",price_cents:0},{name:"Diet Coke",price_cents:0},{name:"Sprite",price_cents:0},{name:"Ginger ale",price_cents:0}]},
  drink:{name:"Drink size",required:true,max_picks:1,choices:[
    {name:"Regular",price_cents:0},{name:"Large",price_cents:100}]},
  extras:{name:"Extras",required:false,max_picks:99,choices:[
    {name:"Extra cheese",price_cents:150},{name:"Extra sauce",price_cents:75}]}};
function optEditorHtml(){
  return `<div class="opts"><h3>Choices for this dish</h3>
  <p class="hint">Spice, sizes, flavours, extras. The customer picks on the ordering page.</p>
  <div class="chips">
    <button class="chip" data-preset="spice" type="button">Spice level</button>
    <button class="chip" data-preset="size" type="button">Sizes</button>
    <button class="chip" data-preset="drink" type="button">Drink sizes</button>
    <button class="chip" data-preset="flavour" type="button">Flavours</button>
    <button class="chip" data-preset="extras" type="button">Extras</button>
    <button class="chip" id="optAddGroup" type="button">New group</button></div>
  <div id="optGroups">${optDraft.map((g,gi)=>`
    <div class="opt">
      <div class="opt-row"><input data-opt-name="${gi}" type="text" value="${esc(g.name)}" placeholder="Title, like Pizza size" aria-label="Group title">
        <button class="btn btn-s" data-opt-del="${gi}" type="button">Remove</button></div>
      <div class="opt-row"><label class="tick"><input data-opt-required="${gi}" type="checkbox" ${g.required?"checked":""}> Required</label>
        <select data-opt-pick="${gi}" aria-label="How many can the customer pick">
          ${[1,2,3,4,5,99].map(n=>`<option value="${n}" ${g.max_picks===n?"selected":""}>${n===1?"Pick one":n===99?"Pick many":"Pick up to "+n}</option>`).join("")}
          ${![1,2,3,4,5,99].includes(g.max_picks)?`<option value="${g.max_picks}" selected>Pick up to ${g.max_picks}</option>`:""}</select></div>
      ${g.choices.map((c,ci)=>`<div class="opt-row">
        <input data-choice-name="${gi}:${ci}" type="text" value="${esc(c.name)}" placeholder="Choice" aria-label="Choice name">
        <input class="opt-price" data-choice-price="${gi}:${ci}" type="number" step="0.01" min="0" inputmode="decimal" value="${(c.price_cents/100).toFixed(2)}" aria-label="Extra price in dollars">
        <button class="btn btn-s" data-choice-del="${gi}:${ci}" type="button" aria-label="Remove choice">${icon("x")}</button></div>`).join("")}
      <button class="quiet" data-choice-add="${gi}" type="button">Add a choice</button>
    </div>`).join("")}</div></div>`;
}
function bindOptEditor(reopen){
  const read=()=>{
    document.querySelectorAll("[data-opt-name]").forEach(el=>optDraft[+el.dataset.optName].name=el.value);
    document.querySelectorAll("[data-opt-required]").forEach(el=>optDraft[+el.dataset.optRequired].required=el.checked);
    document.querySelectorAll("[data-opt-pick]").forEach(el=>optDraft[+el.dataset.optPick].max_picks=+el.value);
    document.querySelectorAll("[data-choice-name]").forEach(el=>{
      const[gi,ci]=el.dataset.choiceName.split(":").map(Number);optDraft[gi].choices[ci].name=el.value;});
    document.querySelectorAll("[data-choice-price]").forEach(el=>{
      const[gi,ci]=el.dataset.choicePrice.split(":").map(Number);
      const v=el.value.trim()===""?0:strictMoneyCents(el.value);
      optDraft[gi].choices[ci].price_cents=v==null?-1:v;});
  };
  document.querySelectorAll("[data-preset]").forEach(b=>b.onclick=()=>{
    read();const preset=OPT_PRESETS[b.dataset.preset];
    if(optDraft.some(g=>g.name.trim().toLowerCase()===preset.name.toLowerCase())){
      const e=$("eiError");if(e)e.innerHTML=`<div class="note note-amber">${esc(preset.name)} is already on this item.</div>`;return;}
    optDraft.push(JSON.parse(JSON.stringify(preset)));reopen();});
  const ag=$("optAddGroup");if(ag)ag.onclick=()=>{read();
    optDraft.push({name:"",required:false,max_picks:1,choices:[{name:"",price_cents:0}]});reopen();};
  document.querySelectorAll("[data-opt-del]").forEach(b=>b.onclick=()=>{
    read();optDraft.splice(+b.dataset.optDel,1);reopen();});
  document.querySelectorAll("[data-choice-add]").forEach(b=>b.onclick=()=>{
    read();optDraft[+b.dataset.choiceAdd].choices.push({name:"",price_cents:0});reopen();});
  document.querySelectorAll("[data-choice-del]").forEach(b=>b.onclick=()=>{
    read();const[gi,ci]=b.dataset.choiceDel.split(":").map(Number);
    optDraft[gi].choices.splice(ci,1);reopen();});
  return read;
}
let eiKeep=null;
function itemSheet(item,keepDraft){
  const groups=menuGroups();
  if(keepDraft&&$("eiName")){
    const prev=eiKeep||{};
    eiKeep={name:$("eiName").value,price:$("eiPrice").value,
      group:$("eiGroup").value,desc:$("eiDesc").value,
      isOffer:$("eiOffer")?$("eiOffer").classList.contains("on"):prev.isOffer,
      offerLabel:$("eiOfferLabel")?$("eiOfferLabel").value:prev.offerLabel,
      offerBadge:$("eiOfferBadge")?$("eiOfferBadge").value:prev.offerBadge,
      photoFile:prev.photoFile||null,photoUrl:prev.photoUrl,zoom:$("eiZoom")?$("eiZoom").value:prev.zoom};
  }
  if(!keepDraft){optDraft=itemOptions(item);
    eiKeep={photoFile:null,photoUrl:item?item.photo_url||"":"",zoom:1,
      isOffer:item?!!item.is_offer:false,
      offerLabel:item&&item.offer?item.offer.label||"":"",
      offerBadge:item&&item.offer?item.offer.badge||"Deal":"Deal"};}
  const k=eiKeep;
  const photoHtml=k.photoFile
    ?`<img id="eiPhotoImg" src="${URL.createObjectURL(k.photoFile)}" alt="" style="transform:scale(${k.zoom||1})">`
    :k.photoUrl?`<img id="eiPhotoImg" src="${esc(photoSrc(k.photoUrl))}" alt="">`
    :`<p class="hint">No photo yet.</p>`;
  openSheet(`<h2>${item?"Edit dish":"Add a dish"}</h2>
  <div class="field"><label for="eiName">Name</label><input id="eiName" type="text" value="${esc(k.name!=null?k.name:item?item.name:"")}">${fieldErr("eiName")}</div>
  <div class="grid2">
    <div class="field"><label for="eiPrice">Price ($)</label>
      <input id="eiPrice" type="text" inputmode="decimal" value="${k.price!=null?esc(k.price):item?(item.price_cents/100).toFixed(2):""}">${fieldErr("eiPrice")}</div>
    <div class="field"><label for="eiGroup">Group</label>
      <input id="eiGroup" type="text" list="eiGroups" value="${esc(k.group!=null?k.group:item?(groups.find(g=>g.id===item.group_id)||{}).name||"":"")}">
      <datalist id="eiGroups">${groups.map(g=>`<option value="${esc(g.name)}">`).join("")}</datalist>
      <p class="hint">Typing a new group name creates that group.</p></div>
  </div>
  <div class="field"><label for="eiDesc">Description <span class="hint">optional</span></label>
    <input id="eiDesc" type="text" value="${esc(k.desc!=null?k.desc:item?item.description||"":"")}"></div>
  <div class="card">
    ${switchRow("eiOffer","Deal / offer","Shows as a deal on the customer page. Switching the item out of stock hides the deal.",!!k.isOffer)}
    <div class="grid2">
      <div class="field"><label for="eiOfferLabel">Deal label</label>
        <input id="eiOfferLabel" type="text" placeholder="e.g. Family bundle · Serves 4" value="${esc(k.offerLabel||"")}"></div>
      <div class="field"><label for="eiOfferBadge">Badge</label>
        <input id="eiOfferBadge" type="text" placeholder="Deal" value="${esc(k.offerBadge||"Deal")}"></div>
    </div>
  </div>
  <div class="field"><label>Photo</label>
    <div id="eiPhotoWrap">${photoHtml}</div>
    <label for="eiPhoto">Upload from camera or library — square crop, never stretched</label>
    <input id="eiPhoto" type="file" accept="image/*">
    <label for="eiZoom">Zoom</label>
    <input id="eiZoom" type="range" min="1" max="2.5" step="0.1" value="${esc(k.zoom||1)}">
    ${k.photoUrl||k.photoFile?`<button class="btn btn-s" id="eiPhotoRemove" type="button">Remove photo</button>`:""}
  </div>
  <div id="eiError"></div>
  ${optEditorHtml()}
  <button class="btn btn-p btn-block" id="eiSave" type="button">Save item</button>
  ${item?`<button class="btn btn-s btn-block" id="eiArchive" type="button">Remove from menu</button>`:""}
  <button class="quiet btn-block" id="eiClose" type="button">Close</button>`,"side");
  $("eiClose").onclick=()=>{eiKeep=null;closeSheet();};
  const offerSw=$("eiOffer");if(offerSw)offerSw.onclick=()=>{
    offerSw.classList.toggle("on");offerSw.setAttribute("aria-checked",offerSw.classList.contains("on"));
    if(eiKeep)eiKeep.isOffer=offerSw.classList.contains("on");};
  const readOpts=bindOptEditor(()=>itemSheet(item,true));
  const pf=$("eiPhoto");if(pf)pf.onchange=()=>{
    eiKeep.photoFile=pf.files[0]||null;
    if(eiKeep.photoFile)$("eiPhotoWrap").innerHTML=
      `<img id="eiPhotoImg" src="${URL.createObjectURL(eiKeep.photoFile)}" alt="">`;};
  const zoom=$("eiZoom");if(zoom)zoom.oninput=()=>{
    eiKeep.zoom=zoom.value;const img=$("eiPhotoImg");
    if(img)img.style.transform="scale("+zoom.value+")";};
  const pr=$("eiPhotoRemove");if(pr)pr.onclick=()=>{eiKeep.photoUrl="";eiKeep.photoFile=null;
    $("eiPhotoWrap").innerHTML=`<p class="hint">Photo will be removed on save.</p>`;};
  $("eiSave").onclick=async()=>{
    try{
      let photoUrl=eiKeep.photoUrl||"";
      if(eiKeep.photoFile){const blob=await cropSquare(eiKeep.photoFile,parseFloat($("eiZoom").value)||1);
        photoUrl=await CD.uploadImage(blob,"item");}
      readOpts();
      for(const g of optDraft){
        if(!g.name.trim()&&g.choices.some(c=>c.name.trim()))
          throw new Error("Give every option group a title, or remove the group.");
        if(g.name.trim()&&!g.choices.some(c=>c.name.trim()))
          throw new Error("Option group “"+g.name.trim()+"” needs at least one choice.");
        if(g.choices.some(c=>c.price_cents<0))
          throw new Error("Option prices must be $0 or more, like 1.50.");
      }
      const options=optDraft.filter(g=>g.name.trim()).map((g,i)=>({
        name:g.name.trim(),required:!!g.required,
        min_picks:g.required?1:0,max_picks:g.max_picks||1,sort_order:i,
        choices:g.choices.filter(c=>c.name.trim()).map(c=>({
          name:c.name.trim(),price_cents:Math.max(0,c.price_cents|0),in_stock:true}))}));
      const isOffer=$("eiOffer").classList.contains("on");
      const offer={...(item?item.offer||{}:{}),
        label:$("eiOfferLabel").value.trim(),badge:$("eiOfferBadge").value.trim()||"Deal"};
      if(!isOffer){delete offer.label;delete offer.badge;}
      await saveMenuItem($("eiName").value,$("eiPrice").value,$("eiGroup").value,$("eiDesc").value,item,photoUrl,options,{isOffer,offer});
      eiKeep=null;closeSheet();toast("Menu item saved.");render();}
    catch(e){$("eiError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;
      if(e.field&&$(e.field))$(e.field).focus();}};
  if(item)$("eiArchive").onclick=()=>{
    openSheet(`<h2>Remove ${esc(item.name)}?</h2>
    <p class="sub">It leaves the customer menu right away. You can add it again later.</p>
    <button class="btn btn-danger btn-block" id="eiArchiveYes" type="button">Remove from menu</button>
    <button class="quiet btn-block" id="eiArchiveNo" type="button">Keep it</button>`);
    $("eiArchiveNo").onclick=()=>itemSheet(item,false);
    $("eiArchiveYes").onclick=async()=>{
      try{await CD.archiveMenuItem(item.id);eiKeep=null;closeSheet();toast("Item removed from the menu.");render();}
      catch(e){toast(plain(e));}};};
}
function printReceipt(o){
  const r=rest()||{};
  $("printRoot").innerHTML=`<h1>${esc(r.name||"Restaurant")}</h1>
  <p><b>${esc(o.id)}</b> · ${o.fulfilment==="delivery"?"Delivery":"Pickup"} · ${STATUS_LABEL[o.status]||esc(o.status)}</p>
  ${notYet(o)?`<p><b>Scheduled for ${esc(fmtTime(new Date(o.scheduledFor).getTime()))}. Do not prepare before ${esc(fmtTime(startCookAt(o)))}.</b></p>`:""}
  <p>${esc(o.customer||"Customer")}${o.phone?" · "+esc(o.phone):""}</p>
  ${o.address?`<p>${esc(o.address)}</p>`:""}
  ${(o.items||[]).map(i=>`<div class="kv"><span>${i.qty} × ${esc(i.name)}${i.opt?" ("+esc(i.opt)+")":""}</span><span>${money(i.priceCents*i.qty)}</span></div>`).join("")}
  ${o.allergy?`<p><b>Allergy: ${esc(o.allergy)}</b></p>`:""}
  ${o.notes?`<p>Note: ${esc(o.notes)}</p>`:""}
  <div class="kv"><span>Food</span><span>${money((o.foodCents||0)-(o.discountCents||0))}</span></div>
  ${o.feeCents?`<div class="kv"><span>Delivery fee</span><span>${money(o.feeCents)}</span></div>`:""}
  ${o.tipCents?`<div class="kv"><span>Tip</span><span>${money(o.tipCents)}</span></div>`:""}
  <div class="kv"><span>Tax</span><span>${money(o.taxCents)}</span></div>
  <div class="kv"><span><b>Total paid</b></span><span><b>${money(o.totalCents)}</b></span></div>
  ${o.refund?`<div class="kv"><span>Refunded</span><span>${money(o.refund.amountCents)}</span></div>`:""}`;
  window.print();
}
function orderSheet(o){
  const canRefund=S.role==="manager"||S.role==="owner";
  const already=o.refund?o.refund.amountCents:0;
  const remaining=Math.max(0,(o.totalCents||0)-already);
  const refundable=canRefund&&remaining>0&&
    ["new","scheduled","preparing","ready","delivery","delivered","cancelled","rejected"].includes(o.status);
  const actions=orderAction(o);
  const f=timeFace(o);
  openSheet(`<h2>${esc(o.customer||"Customer")}</h2>
  <p class="sub">${esc(o.id)}, ${o.fulfilment==="delivery"?"delivery":"pickup"}. ${STATUS_LABEL[o.status]||esc(o.status)}.${f.line&&!notYet(o)?" "+esc(f.line)+(/[.]$/.test(f.line)?"":"."):""}</p>
  ${holdNote(o,"Do not prepare yet. Start cooking "+fmtTime(startCookAt(o))+".")}
  ${o.phone?`<a class="btn btn-s btn-block" href="tel:${esc(o.phone.replace(/[^+0-9]/g,""))}">Call ${esc(o.phone)}</a>`:""}
  ${o.address?`<p>${esc(o.address)}</p>`:""}
  ${o.fulfilment==="delivery"&&o.uuid?`<div id="dlvBox" data-order="${esc(o.uuid)}"></div>`:""}
  ${o.allergy?`<p class="allergy">${icon("warn")}<span>Allergy: ${esc(o.allergy)}</span></p>`:""}
  ${actions?`<div class="act">${actions}</div>`:""}
  <ul class="lines">${(o.items||[]).map(i=>`<li><b>${i.qty}</b><span>${esc(i.name)}${i.opt?`<small>${esc(i.opt)}</small>`:""}</span><span>${money(i.priceCents*i.qty)}</span></li>`).join("")}</ul>
  ${o.notes?`<p class="ticket-note">Note: ${esc(o.notes)}</p>`:""}
  <div class="kv"><span>Food</span><span>${money((o.foodCents||0)-(o.discountCents||0))}</span></div>
  ${o.feeCents?`<div class="kv"><span>Delivery fee</span><span>${money(o.feeCents)}</span></div>`:""}
  ${o.tipCents?`<div class="kv"><span>Tip</span><span>${money(o.tipCents)}</span></div>`:""}
  <div class="kv"><span>Tax</span><span>${money(o.taxCents)}</span></div>
  <div class="kv kv-total"><span>Total</span><span>${money(o.totalCents)}</span></div>
  ${o.refund?`<div class="kv"><span>${refundState(o)==="pending"?"Refund recorded, not sent yet":refundState(o)==="failed"?"Refund failed, not sent":"Refunded"}</span><span>${money(o.refund.amountCents)}</span></div>`:""}
  ${o.refund&&refundState(o)==="pending"?`<div class="note note-amber">This refund is recorded but has not reached the customer's card yet.${canRefund?` <button class="btn btn-s btn-block" id="retryRefundBtn" type="button">Retry refund</button>`:" A manager or owner can retry it from this order."}</div>`:""}
  ${o.refund&&refundState(o)==="failed"?`<div class="note note-err">The refund could not be sent to the customer's card.${canRefund&&remaining>0?" Send the refund below, or contact CounterDoor support.":" Contact CounterDoor support."}</div>`:""}
  ${o.rating?`<div class="kv"><span>Customer rating</span><span>${esc(o.rating)} of 5</span></div>${o.ratingComment?`<p class="ticket-note">“${esc(o.ratingComment)}”</p>`:""}`:""}
  ${o.substituteRequest?`<div class="note ${o.substituteRequest.state==="pending"?"note-amber":"note-info"}">
    Substitute for ${esc(o.substituteRequest.item)}: ${esc(o.substituteRequest.proposal)}. ${o.substituteRequest.state==="pending"?"Waiting for the customer. If there is no reply in 5 minutes, call them.":"The customer "+esc(o.substituteRequest.state)+" it."}</div>`:""}
  <div class="sheet-tools">
  <button class="btn btn-s" id="chatBtn" type="button">Message customer${unreadCount(o)?" ("+unreadCount(o)+" new)":""}</button>
  <button class="btn btn-driver" id="drvChatBtn" type="button" hidden>Message driver</button>
  <button class="btn btn-s" id="printBtn" type="button">Print receipt</button>
  ${["new","scheduled","preparing"].includes(o.status)&&!fullyRefunded(o)?`<button class="btn btn-s" id="subBtn" type="button">Ask for a substitute</button>`:""}
  ${canRefund&&["new","scheduled","preparing","ready"].includes(o.status)&&!fullyRefunded(o)?`<button class="btn btn-danger" id="cancelBtn" type="button">Cancel order</button>`:""}</div>
  ${!canRefund?`<p class="hint">Cancelling and refunds need manager or owner access.</p>`
    :o.status==="delivery"?`<p class="hint">This order is on its way, so it cannot be cancelled here. Call the customer or driver if something is wrong.</p>`:""}
  ${refundable?`<section class="refund"><h3>Refund</h3>
  <p class="hint">Up to ${money(remaining)}${already?`. Already refunded ${money(already)}`:""}. It goes back to the customer’s card.</p>
  <div class="grid2">
    <div class="field"><label for="refundAmt">Amount ($)</label>
      <input id="refundAmt" type="text" inputmode="decimal" placeholder="0.00"><p class="field-err" id="refundAmtErr" hidden></p></div>
    <div class="field"><label for="refundReason">Reason</label>
      <input id="refundReason" type="text"><p class="field-err" id="refundReasonErr" hidden></p></div>
  </div>
  <button class="btn btn-s btn-block" id="refundBtn" type="button">Send refund</button></section>`
  :canRefund&&remaining<=0&&already>0?`<p class="hint">This order is fully refunded.</p>`:""}
  <div id="sheetError"></div>
  <button class="btn btn-s btn-block" id="sheetClose" type="button">Close</button>`,"side");
  $("sheetClose").onclick=closeSheet;
  deliveryBox(o);
  $("chatBtn").onclick=()=>chatSheet(o);
  $("drvChatBtn").onclick=()=>driverSheet(o);driverButton(o);
  $("printBtn").onclick=()=>printReceipt(CD.getOrder(o.id)||o);
  document.querySelectorAll("#sheet [data-act]").forEach(b=>b.onclick=async()=>{
    const act=b.dataset.act;
    if(act==="accept"||act==="reject"){closeSheet();orderAct(act,o.id);return;}
    await orderAct(act,o.id);
    const fresh=CD.getOrder(o.id);if(fresh)orderSheet(fresh);});
  const sb=$("subBtn");if(sb)sb.onclick=()=>substituteSheet(o);
  const cb=$("cancelBtn");if(cb)cb.onclick=()=>cancelSheet(o);
  if(refundable)$("refundBtn").onclick=async()=>{
    const amt=strictMoneyCents($("refundAmt").value);
    const reason=$("refundReason").value.trim();
    const showErr=(id,msg)=>{const e=$(id);e.textContent=msg;e.hidden=false;};
    $("refundAmtErr").hidden=true;$("refundReasonErr").hidden=true;
    if(amt==null||amt<=0){showErr("refundAmtErr","Type a refund amount above $0, like 5.00.");$("refundAmt").focus();return;}
    if(amt>remaining){showErr("refundAmtErr","That is more than the "+money(remaining)+" left to refund.");$("refundAmt").focus();return;}
    if(!reason){showErr("refundReasonErr","Type the refund reason.");$("refundReason").focus();return;}
    try{
      await CD.refund(o.id,amt,reason,S.role);
      toast(already+amt>=(o.totalCents||0)?"Full refund sent — order leaves Live.":"Partial refund sent — order stays live.");
      closeSheet();render();}
    catch(e){$("sheetError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
  const rrb=$("retryRefundBtn");
  if(rrb)rrb.onclick=async()=>{
    try{const out=await CD.retryRefund(o.id);
      toast(out&&out.recorded_cash?"Refund recorded — return the cash to the customer.":"Refund sent to the customer's card.");
      closeSheet();render();}
    catch(e){$("sheetError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;}};
}
/* ---------- Delivery companies (delivery.js talks to the server) ----------
   Settings: switch delivery companies on, automatic or manual sending, and
   the restaurant's ranked companies. Orders: the live delivery status. */
const DL=window.CounterDoorDelivery||null;
const DLV_STATUS={new:"Finding a driver",offering:"Offered to a driver",assigned:"Driver is coming to you",
  at_restaurant:"Driver is here",picked_up:"On the way to the customer",delivered:"Delivered",
  cancelled:"Delivery cancelled",cannot_cover:"No delivery company could take it",not_routed:"No delivery company took it",
  sending:"Sending to the delivery company",not_sent:"Not sent to a delivery company yet"};
const LINK_STATUS={requested:["Waiting for their reply","amber"],connected:["Connected","green"],declined:["Declined","red"],revoked:["Removed",""]};
S.dlv={links:null,nearby:null,busy:"",error:"",loading:false};
function priceLine(c){return money(c.base_cents)+" for "+esc(c.base_km)+" km, then "+money(c.per_km_cents)+" a km";}
function dlvLoad(force){
  if(!DL||S.dlv.loading||(S.dlv.links&&!force))return;
  const m=membership();if(!m||!m.slug)return;
  S.dlv.loading=true;
  DL.links(m.slug).then(l=>{S.dlv.links=l||[];S.dlv.error="";})
    .catch(e=>{S.dlv.error=e.message;if(!S.dlv.links)S.dlv.links=[];})
    .finally(()=>{S.dlv.loading=false;if(S.setPage==="delivery")render();});
}
function deliveryPage(){
  const c=cfg(),on=!!c.delivery_connection_on,auto=c.auto_send!==false,d=S.dlv;
  dlvLoad(false);
  const active=(d.links||[]).filter(l=>l.status!=="revoked");
  const linked=new Set(active.filter(l=>l.status!=="declined").map(l=>l.company_id));
  const busy=k=>d.busy===k?"disabled":"";
  return `<h2>Delivery companies</h2>
  <p class="sub">Delivery companies pick up your delivery orders. You choose who goes first.</p>
  ${!DL?`<div class="note note-err">This screen did not load. Refresh the page.</div>`:""}
  <div class="card">
    ${switchRow("dlvOn","Send orders to delivery companies",on?"Delivery orders go to your companies below.":"Off: delivery orders stay with you, as today.",on)}
    <div class="field"><span class="label">When you accept a delivery order</span><div class="tabs">
      <button class="tab ${auto?"on":""}" data-dlv-auto="1" type="button" aria-pressed="${auto}">Send it right away</button>
      <button class="tab ${auto?"":"on"}" data-dlv-auto="0" type="button" aria-pressed="${!auto}">I tap Send</button></div>
      <p class="hint">${auto?"The order goes to your first company as soon as you accept it.":"Each delivery order shows a Send to delivery button. Tap it when you want a driver."}</p></div>
  </div>
  <div class="card"><h2>Your companies</h2>
    ${d.links===null?`<p class="hint">Loading…</p>`:active.length?`<ol class="dlv-list">${active.map((l,i)=>{const st=LINK_STATUS[l.status]||[l.status,""];
      return `<li><span class="grow"><b>${i+1}. ${esc(l.company)}</b><span class="badge ${st[1]}">${esc(st[0])}</span>
        <span class="d">${priceLine(l)}${l.decline_reason?". They said: "+esc(l.decline_reason):""}${l.company_active===false?". Not taking orders right now":""}</span></span>
        <span class="dlv-move">
        <button class="btn btn-s" data-dlv-up="${esc(l.company_id)}" type="button" aria-label="Move ${esc(l.company)} up" ${i===0||d.busy?"disabled":""}>${icon("up")}</button>
        <button class="btn btn-s" data-dlv-down="${esc(l.company_id)}" type="button" aria-label="Move ${esc(l.company)} down" ${i===active.length-1||d.busy?"disabled":""}>${icon("down")}</button>
        <button class="btn btn-s" data-dlv-remove="${esc(l.company_id)}" type="button" aria-label="Remove ${esc(l.company)}" ${d.busy?"disabled":""}>${icon("x")}</button></span></li>`;}).join("")}</ol>
      <p class="hint">Orders go to number 1 first. If they cannot cover it, number 2 gets it, and so on.</p>`
      :`<p>No delivery companies yet. Find one below.</p>`}
  </div>
  <div class="card"><h2>Find companies near you</h2>
    ${d.nearby?(d.nearby.companies||[]).length?`<ul class="dlv-list">${d.nearby.companies.map(co=>`<li><span class="grow"><b>${esc(co.name)}</b>
        <span class="d">${priceLine(co)}</span></span>
        ${linked.has(co.id)?`<span class="badge">Added</span>`:`<button class="btn btn-s" data-dlv-connect="${esc(co.id)}" type="button" ${busy("c"+co.id)}>Ask to connect</button>`}</li>`).join("")}</ul>`
      :`<p>No delivery company covers ${esc(d.nearby.area||"your area")} yet.</p>`:""}
    <button class="btn btn-s btn-block" id="dlvFind" type="button" ${busy("find")}>${d.nearby?"Search again":"Find companies for your area"}</button>
  </div>
  ${d.error?`<div class="note note-err" role="alert">${esc(d.error)}</div>`:""}`;
}
async function dlvDo(key,fn){
  if(S.dlv.busy)return;
  S.dlv.busy=key;S.dlv.error="";render();
  try{await fn();}catch(e){S.dlv.error=e.message||plain(e);}
  finally{S.dlv.busy="";render();}
}
function bindDelivery(){
  if(S.setPage!=="delivery"||!DL)return;
  const m=membership(),slug=m&&m.slug,rid=m&&m.restaurantId;
  const sw=$("dlvOn");
  if(sw)sw.onclick=()=>dlvDo("on",async()=>{
    const to=!cfg().delivery_connection_on;
    await DL.saveSwitches(rid,{delivery_connection_on:to});await CD.syncNow();
    toast(to?"Delivery orders now go to your delivery companies.":"Delivery companies switched off.");});
  document.querySelectorAll("[data-dlv-auto]").forEach(b=>b.onclick=()=>dlvDo("auto",async()=>{
    const to=b.dataset.dlvAuto==="1";if(to===(cfg().auto_send!==false))return;
    await DL.saveSwitches(rid,{auto_send:to});await CD.syncNow();
    toast(to?"Delivery orders will send when you accept them.":"You will tap Send for each delivery order.");}));
  const f=$("dlvFind");if(f)f.onclick=()=>dlvDo("find",async()=>{S.dlv.nearby=await DL.findNearby(slug);});
  document.querySelectorAll("[data-dlv-connect]").forEach(b=>b.onclick=()=>dlvDo("c"+b.dataset.dlvConnect,async()=>{
    S.dlv.links=await DL.connect(slug,b.dataset.dlvConnect);toast("Request sent. They will see it in their dispatch app.");}));
  const order=()=>(S.dlv.links||[]).filter(l=>l.status!=="revoked").map(l=>l.company_id);
  const move=(id,by)=>dlvDo("rank",async()=>{const ids=order(),i=ids.indexOf(id),j=i+by;
    if(i<0||j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];S.dlv.links=await DL.setRanks(slug,ids);});
  document.querySelectorAll("[data-dlv-up]").forEach(b=>b.onclick=()=>move(b.dataset.dlvUp,-1));
  document.querySelectorAll("[data-dlv-down]").forEach(b=>b.onclick=()=>move(b.dataset.dlvDown,1));
  document.querySelectorAll("[data-dlv-remove]").forEach(b=>b.onclick=()=>{
    const l=(S.dlv.links||[]).find(x=>x.company_id===b.dataset.dlvRemove);
    const name=l?l.company:"this company";
    openSheet(`<h2>Remove ${esc(name)}?</h2><p>They stop getting your delivery orders. You can ask to connect again later.</p>
      <div class="btn-row"><button class="btn btn-s" id="sheetClose" type="button">Keep</button>
      <button class="btn btn-danger" id="dlvRmYes" type="button">Remove</button></div>`);
    $("sheetClose").onclick=closeSheet;
    $("dlvRmYes").onclick=()=>{closeSheet();dlvDo("rm",async()=>{S.dlv.links=await DL.disconnect(slug,b.dataset.dlvRemove);toast("Removed.");});};});
}
/* The delivery box inside a delivery order. Refreshes every 10 seconds while open. */
let dlvTimer=null;
function deliveryBoxHtml(o,d,err){
  if(err)return `<div class="note note-err">${esc(err)}</div>`;
  if(!d)return `<p class="hint">Checking delivery…</p>`;
  const st=d.status||"not_sent",label=DLV_STATUS[st]||st;
  const who=d.driver?esc(d.driver):"The driver";
  const line=st==="assigned"?who+" is coming to pick it up"+(d.eta_pickup_at?", about "+clock(new Date(d.eta_pickup_at).getTime()):"")
    :st==="at_restaurant"?who+" is here for it"
    :st==="picked_up"?who+" is on the way to the customer"+(d.eta_dropoff_at?", arriving about "+clock(new Date(d.eta_dropoff_at).getTime()):"")
    :st==="delivered"?"Delivered"+(d.delivered_at?" at "+clock(new Date(d.delivered_at).getTime()):"")
    :esc(label);
  const bad=["cancelled","cannot_cover","not_routed"].includes(st);
  const seen=d.driver_location&&d.driver_location.at?Math.max(0,Math.round((Date.now()-new Date(d.driver_location.at).getTime())/60000)):null;
  const p=d.proof||null;
  return `<section class="dlv-box"><h3>Delivery${d.company?" by "+esc(d.company):""}</h3>
    <p class="dlv-line ${bad?"is-bad":st==="delivered"?"is-done":""}">${line}.</p>
    ${["new","offering","assigned","at_restaurant"].includes(st)?`<div class="kv"><span>The driver will show order</span><b class="dlv-code">${esc(o.id)}</b></div>`:""}
    ${d.driver_location&&["assigned","at_restaurant","picked_up"].includes(st)?`<div class="kv"><span>Driver last seen</span><span>${seen<1?"just now":seen+" min ago"}</span></div>
      <a class="btn btn-s btn-block" href="https://www.openstreetmap.org/?mlat=${encodeURIComponent(d.driver_location.lat)}&mlon=${encodeURIComponent(d.driver_location.lng)}#map=16/${encodeURIComponent(d.driver_location.lat)}/${encodeURIComponent(d.driver_location.lng)}" target="_blank" rel="noopener">See the driver on a map</a>`:""}
    ${d.no_driver?`<div class="note note-amber">No driver has taken it yet.</div>${d.company_phone?`<a class="btn btn-s btn-block" href="tel:${esc(String(d.company_phone).replace(/[^+0-9]/g,""))}">Call ${esc(d.company)}</a>`:""}`:""}
    ${bad&&d.problem?`<p class="hint">${esc(String(d.problem).charAt(0).toUpperCase()+String(d.problem).slice(1))}.</p>`:""}
    ${p?`<div class="kv"><span>Proof</span><span>${p.kind==="door"?"Left at the door":"Handed to the customer"}</span></div>${p.note?`<p class="ticket-note">“${esc(p.note)}”</p>`:""}${p.photo_url&&/^https:\/\//.test(p.photo_url)?`<a class="btn btn-s btn-block" href="${esc(p.photo_url)}" target="_blank" rel="noopener">See the proof photo</a>`:""}`:""}
    ${d.price_cents&&!bad?`<div class="kv"><span>Due to ${esc(d.company||"the delivery company")}</span><span>${money((d.price_cents||0)+(d.tip_cents||0))}</span></div><p class="hint">Their delivery price ${money(d.price_cents||0)}${d.tip_cents?` plus the customer's ${money(d.tip_cents)} tip`:""}. You pay them directly; nothing is taken automatically.</p>`:""}
    ${d.can_send?`<button class="btn btn-p btn-block" id="dlvSend" type="button">${bad?"Send to delivery again":"Send to delivery"}</button>`
      :st==="not_sent"&&d.why_not&&!/pickup/i.test(d.why_not)?`<p class="hint">${esc(d.why_not)}</p>`:""}
    <div id="dlvErr"></div></section>`;
}
function deliveryBox(o){
  clearInterval(dlvTimer);dlvTimer=null;
  const box=$("dlvBox");if(!box||!DL||!o.uuid)return;
  const load=()=>{const el=$("dlvBox");if(!el||el.dataset.order!==o.uuid){clearInterval(dlvTimer);dlvTimer=null;return;}
    DL.status(o.uuid).then(d=>{if(!$("dlvBox"))return;
        if(!d||(d.status==="not_sent"&&!d.can_send&&!cfg().delivery_connection_on)){el.innerHTML="";return;}
        el.innerHTML=deliveryBoxHtml(o,d);wireSend();})
      .catch(e=>{if($("dlvBox"))el.innerHTML=deliveryBoxHtml(o,null,e.message);});};
  const wireSend=()=>{const b=$("dlvSend");if(!b)return;b.onclick=async()=>{b.disabled=true;
    try{await DL.send(o.uuid);toast("Sending to your delivery company.");load();}
    catch(e){b.disabled=false;const er=$("dlvErr");if(er)er.innerHTML=`<div class="note note-err">${esc(e.message)}</div>`;}};};
  load();dlvTimer=setInterval(load,10000);
}
/* ---------- Chat with the driver ----------
   Never mixed with the customer's chat: its own list, its own dark header,
   and the button says who it goes to. It shows only while a driver is on the
   order and the delivery side has this chat switched on. */
let drvChats={},drvOpen=null,drvBusy=false,drvRetry=null;
const driverChat=o=>(o&&o.uuid&&drvChats[o.uuid])||null;
function driverUnread(o){const c=driverChat(o);return c&&drvOpen!==o.uuid?c.unread||0:0;}
function driverButton(o){const b=$("drvChatBtn");if(!b)return;const c=driverChat(o);
  b.hidden=!c||(!c.open&&!(c.messages||[]).length);const n=driverUnread(o);
  b.textContent=c&&c.open?"Message driver"+(n?" ("+n+" new)":""):"Driver messages";b.dataset.order=o.uuid;}
const newId=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
async function loadDriverChats(){
  const m=membership();if(drvBusy||!DL||!S.role||S.screen!=="app"||document.hidden||!m||!m.restaurantId||!cfg().delivery_connection_on)return;
  drvBusy=true;let next=null;
  try{next=await DL.driverChats(m.restaurantId);}catch(e){}
  drvBusy=false;if(!next||!S.role)return;
  const count=c=>Object.values(c).reduce((n,x)=>n+(x.unread||0),0);
  const more=Object.keys(next).some(id=>(next[id].unread||0)>((drvChats[id]||{}).unread||0));
  const changed=count(next)!==count(drvChats);drvChats=next;
  if(more){armAudio();beep();}
  if(drvOpen){drawDriverChat();return;}
  const b=$("drvChatBtn");if(b){const o=orders().find(x=>x.uuid===b.dataset.order);if(o)driverButton(o);}
  const ae=document.activeElement;
  if(changed&&S.nav==="orders"&&!document.querySelector("#sheet .sheet")&&!document.querySelector(".takeover")&&!(ae&&/INPUT|TEXTAREA|SELECT/.test(ae.tagName)))render();
}
setInterval(loadDriverChats,5000);
function drawDriverChat(){
  const c=drvChats[drvOpen],list=$("drvList");if(!c||!list)return;
  const when=t=>new Date(t).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
  const html=(c.messages||[]).map(m=>`<div class="chat-row ${m.from==="me"?"me":"them"}${m.state==="failed"?" is-failed":""}"><div class="chat-msg">${esc(m.text)}</div>
    <div class="chat-time">${when(m.at)}${m.from==="me"?({sending:", sending",failed:", not sent",seen:", seen"}[m.state]||""):""}</div></div>`).join("")||`<p class="chat-empty">Nothing yet. The customer does not see this chat.</p>`;
  if(list.dataset.html!==html){const end=list.dataset.html===undefined||list.scrollHeight-list.scrollTop-list.clientHeight<80;
    list.innerHTML=html;list.dataset.html=html;if(end)list.scrollTop=list.scrollHeight;}
  $("drvWho").textContent=(c.driver||"Driver")+", "+({assigned:"on the way to you",at_restaurant:"here for the food",picked_up:"taking it to the customer"}[c.status]||"finished");
  $("drvWrite").hidden=!c.open;$("drvClosed").hidden=!!c.open;
  if(c.unread){c.unread=0;DL.driverSeen(drvOpen).catch(()=>{});}
}
function driverSheet(o){
  const c=driverChat(o);if(!c)return;
  const quick=["Almost ready, 5 more minutes.","It is ready at the counter.","Please come to the back door."];
  openSheet(`<div class="chat-sheet is-driver">
  <div class="drv-head">${icon("car")}<div><h2>Driver</h2><p id="drvWho"></p></div></div>
  <p class="sub">Order ${esc(o.id)} for ${esc(o.customer||"Customer")}</p>
  <div class="chat-list" id="drvList" role="log" aria-label="Messages with the driver"></div>
  <p class="hint" id="drvClosed" hidden>The driver is no longer on this order, so this chat is closed.</p>
  <div id="drvWrite"><div class="quick-row">${quick.map(q=>`<button class="chip" data-drv-quick="${esc(q)}" type="button">${esc(q)}</button>`).join("")}</div>
  <div class="chat-input-row"><input id="drvInput" type="text" maxlength="500" placeholder="Message the driver" aria-label="Message to the driver" autocomplete="off" enterkeyhint="send">
  <button class="chat-send" id="drvSend" type="button">Send to driver</button></div></div>
  <div id="drvError" role="alert"></div>
  <button class="quiet btn-block" id="sheetClose" type="button">Close</button></div>`,"side");
  drvOpen=o.uuid;drawDriverChat();
  $("sheetClose").onclick=()=>{closeSheet();render();};
  const send=async()=>{const inp=$("drvInput"),b=$("drvSend"),text=inp.value.trim();if(!text||b.disabled)return;
    if(!drvRetry||drvRetry.text!==text||drvRetry.order!==o.uuid)drvRetry={id:newId(),text,order:o.uuid}; /* the same words tried again are not sent twice */
    b.disabled=true;$("drvError").innerHTML="";
    try{drvChats[o.uuid]=await DL.driverSay(o.uuid,text,drvRetry.id);drvRetry=null;
      if(drvOpen===o.uuid){inp.value="";drawDriverChat();const l=$("drvList");l.scrollTop=l.scrollHeight;}}
    catch(e){const er=$("drvError");if(er)er.innerHTML=`<div class="note note-err">${esc(/PIN/.test(e.message)?"Enter your PIN again to send messages.":/too many/i.test(e.message)?"Too many messages. Wait a little, or call the delivery company.":e.message)}</div>`;}
    b.disabled=false;};
  $("drvSend").onclick=send;$("drvInput").addEventListener("keydown",e=>{if(e.key==="Enter")send();});
  document.querySelectorAll("[data-drv-quick]").forEach(b=>b.onclick=()=>{const i=$("drvInput");i.value=b.dataset.drvQuick;i.focus();});
}
function rejectSheet(o){
  const reasons=["Kitchen is closed","Too busy right now","Item unavailable","Outside delivery area","Other"];
  openSheet(`<h2>Reject ${esc(o.id)}?</h2>
  <p class="sub">Rejecting sends a full refund to the customer's card. Pick the reason first — rejecting is never one accidental tap.</p>
  ${reasons.map(r=>`<button class="btn btn-s btn-block" data-reject-reason="${esc(r)}" type="button">${esc(r)}</button>`).join("")}
  <button class="quiet btn-block" id="sheetClose" type="button">Keep the order</button>`);
  $("sheetClose").onclick=()=>{closeSheet();
    const fresh=CD.getOrder(o.id);alertHeld="";
    if(fresh&&unaccepted(fresh))queueAlert(fresh,"new");showAlerts();};
  document.querySelectorAll("[data-reject-reason]").forEach(b=>b.onclick=async()=>{
    try{CD.transition(o.id,"rejected","Rejected: "+b.dataset.rejectReason,S.role);
      await CD.whenSynced(o.id);closeSheet();toast("Order rejected. "+(o.source==="phone"?"Full refund recorded — return the cash to the customer.":"Full refund sent to the customer's card."));render();releaseAlert();}
    catch(e){S.error=plain(e);closeSheet();render();toast(plain(e));releaseAlert();}});
}
function forgotPinSheet(){
  openSheet(`<h2>Forgot owner PIN?</h2>
  <p class="sub">We send a code to the owner recovery phone on file. Codes reset the PIN — PINs are never shown.</p>
  <div id="fpError"></div>
  <button class="btn btn-p btn-block" id="fpStart" type="button">Send code to owner phone</button>
  <div class="field"><label for="fpCode">Code from the message</label>
    <input id="fpCode" type="text" inputmode="numeric" autocomplete="one-time-code"></div>
  <div class="field"><label for="fpPin">New owner PIN (6 digits)</label>
    <input id="fpPin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></div>
  <button class="btn btn-s btn-block" id="fpReset" type="button">Reset owner PIN</button>
  <button class="quiet btn-block" id="sheetClose" type="button">Close</button>`);
  $("sheetClose").onclick=closeSheet;
  const fail=e=>{$("fpError").innerHTML=`<div class="note note-err">${esc(plain(e))}</div>`;};
  $("fpStart").onclick=async()=>{try{await CD.ownerRecoveryStart();toast("Code sent to the owner phone on file.");}catch(e){fail(e);}};
  $("fpReset").onclick=async()=>{
    if(!$("fpCode").value.trim()){fail(new Error("Type the code from the message first."));return;}
    if(trivialPin($("fpPin").value.trim())){fail(new Error("New owner PIN must be 6 digits, not repeated or a simple sequence."));return;}
    try{await CD.ownerRecoveryReset($("fpCode").value.trim(),$("fpPin").value.trim());
      closeSheet();toast("Owner PIN reset. Use the new PIN to log in.");}
    catch(e){fail(e);}};
}

/* ---------- Actions ---------- */
async function guard(fn){
  /* A1/A2: capture form state (incl. switches/days, never files)
     BEFORE the busy re-render, restore it after, and reset busy in
     a finally that also covers the render itself. */
  const cap=captureForm();
  S.busy=true;S.error="";S.notice="";S.fieldError=null;
  try{render();restoreForm(cap);await fn();}
  catch(e){/* Our own field messages are already plain. plain() took the word "distance" in one for a
       customer outside the delivery area (Noor, Dec 22: changing the restaurant address). */
    S.error=e&&e.field?e.message:plain(e);S.notice="";
    if(e&&e.field){S.fieldError={id:e.field,msg:S.error};S.focusField=e.field;}}
  finally{S.busy=false;try{route();}catch(e){render();}}
}
function clearPrivateUi(){
  closeSheet();closeAlert();alertQueue=[];stopBeeping();
  pageDraft=null;eiKeep=null;optDraft=[];S.chatOrderId=null;drvChats={};drvOpen=null;
  if(CD.clearOrderCache)CD.clearOrderCache();
}
function lockApp(){
  /* S9: lock clears sheet, alert, beeping and in-memory orders. */
  if(CD.pinLock)CD.pinLock();
  clearPrivateUi();
  S.role=null;S.entry="";S.lockRole="staff";S.error="";S.notice="";
  S.lastActivity=Date.now();route();
}
function signOut(){
  if(CD.pinLock)CD.pinLock();
  clearPrivateUi();
  CD.signOut();S.role=null;S.entry="";S.pinStatus=null;S.nav="orders";S.authMode="login";
  S.editingSetup=false;S.error="";S.notice="";route();
}
/* The ordering server finds a dish by its menu code, so every dish needs
   one. A new dish, or an old one saved again, gets one made from its name. */
function menuCode(name){
  const base=String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40)||"dish";
  const taken=new Set(menuItems().map(i=>i.client_key).filter(Boolean));
  let k=base;while(taken.has(k))k=base+"-"+Math.random().toString(36).slice(2,6);return k;
}
async function saveMenuItem(name,price,groupName,desc,existing,photoUrl,options,deal){
  name=String(name||"").trim();
  const cents=strictMoneyCents(price);
  if(!name)fieldFail("eiName","Type the item name first.");
  if(cents==null||!(cents>0))fieldFail("eiPrice","Type a price above $0, like 16.99.");
  let groupId=existing?existing.group_id:null;
  const gname=String(groupName||"").trim();
  if(gname){
    const found=menuGroups().find(g=>g.name.toLowerCase()===gname.toLowerCase());
    if(found)groupId=found.id;
    else{const g=await CD.upsertMenuGroup({name:gname,sort_order:menuGroups().length});groupId=g.id;}
  }
  await CD.upsertMenuItem({id:existing?existing.id:undefined,
    client_key:existing&&existing.client_key?existing.client_key:menuCode(name),group_id:groupId,
    name,description:desc||"",price_cents:cents,
    photo_url:photoUrl!==undefined?photoUrl:(existing?existing.photo_url||"":""),
    is_offer:deal?!!deal.isOffer:(existing?!!existing.is_offer:false),
    ...(options!==undefined?{options}:{}),
    offer:deal?deal.offer:(existing?existing.offer||{}:{}),tags:existing?existing.tags||[]:[],
    allergen_tags:existing?existing.allergen_tags||[]:[],
    in_stock:existing?!!existing.in_stock:true,sort_order:existing?existing.sort_order||0:menuItems().length});
}
function trivialPin(pin){
  if(!/^\d{6}$/.test(pin))return true;
  if(/^(\d)\1{5}$/.test(pin))return true;
  const seq="0123456789",rev="9876543210";
  return seq.includes(pin)||rev.includes(pin);
}
/* Centre of each Nova Scotia postal area (from the delivery map). Used to re-measure the postal
   distance table when the restaurant moves (Noor, Dec 22: it was still measured from downtown Halifax). */
const FSA_CENTRES={"B0C":[46.6398,-60.547],"B0E":[46.0861,-61.0393],"B0H":[45.348,-61.6479],"B0J":[44.8534,-63.1572],"B0K":[45.5875,-62.8432],"B0L":[45.7291,-64.2952],"B0M":[45.5452,-64.021],"B0N":[45.0812,-63.465],"B0P":[45.0027,-64.6568],"B0R":[44.6122,-64.7567],"B0S":[44.6663,-65.2907],"B0T":[44.0523,-65.123],"B0V":[44.5229,-65.979],"B0W":[44.0714,-65.7425],"B1A":[46.1898,-59.9529],"B1B":[46.1187,-59.9425],"B1C":[45.9478,-59.9741],"B1E":[46.1845,-60.0166],"B1G":[46.2074,-60.0171],"B1H":[46.216,-60.0838],"B1J":[45.938,-60.4778],"B1K":[45.899,-60.2542],"B1L":[46.0642,-60.27],"B1M":[46.1491,-60.0788],"B1N":[46.1985,-60.1583],"B1P":[46.1131,-60.1313],"B1R":[46.125,-60.2594],"B1S":[46.102,-60.2181],"B1T":[45.9957,-60.6318],"B1V":[46.2432,-60.2338],"B1W":[45.96,-60.6188],"B1X":[46.2119,-60.5363],"B1Y":[46.201,-60.3775],"B2A":[46.141,-60.3233],"B2C":[45.9897,-60.8792],"B2E":[45.7626,-60.5158],"B2G":[45.6307,-62.0271],"B2H":[45.5383,-62.5754],"B2J":[45.6934,-60.3942],"B2N":[45.3513,-63.2559],"B2R":[44.7648,-63.5546],"B2S":[45.0558,-63.5442],"B2T":[44.8844,-63.482],"B2V":[44.6535,-63.4743],"B2W":[44.6696,-63.5084],"B2X":[44.704,-63.5339],"B2Y":[44.6669,-63.5496],"B2Z":[44.7028,-63.3991],"B3A":[44.7016,-63.5803],"B3B":[44.6949,-63.6082],"B3E":[44.76,-63.3442],"B3G":[44.6232,-63.4655],"B3H":[44.6352,-63.5825],"B3J":[44.6423,-63.5717],"B3K":[44.662,-63.6019],"B3L":[44.6504,-63.6141],"B3M":[44.6801,-63.6623],"B3N":[44.6376,-63.6387],"B3P":[44.614,-63.5941],"B3R":[44.5935,-63.5935],"B3S":[44.6579,-63.6651],"B3T":[44.5686,-63.7264],"B3V":[44.5204,-63.6064],"B3Z":[44.6667,-63.9466],"B4A":[44.7256,-63.6524],"B4B":[44.7529,-63.7937],"B4C":[44.761,-63.6356],"B4E":[44.8161,-63.738],"B4G":[44.8811,-63.6795],"B4H":[45.8513,-64.0475],"B4N":[44.9885,-64.5197],"B4P":[45.0196,-64.3568],"B4R":[45.069,-64.5791],"B4V":[44.3304,-64.5957],"B5A":[43.9712,-66.0053],"B6L":[45.4112,-63.176],"B9A":[45.6677,-61.3745]};
function kmBetween(a,b,c,d){const R=6371,r=x=>x*Math.PI/180,dl=r(c-a),dn=r(d-b);
  const h=Math.sin(dl/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(h));}
function postalKmFrom(lat,lng,oldTable){
  const keys=Object.keys(oldTable||{}).filter(k=>FSA_CENTRES[k]),out={};
  (keys.length?keys:Object.keys(FSA_CENTRES)).forEach(k=>{const c=FSA_CENTRES[k];
    out[k]=Math.max(1,Math.round(kmBetween(lat,lng,c[0],c[1])*1.25));});  /* road distance, as the delivery side counts it */
  return out;}
/* A typed address gets its map point too (Noor, Dec 22: "35 Pope Crescent" was saved as text only,
   so fees kept coming from the old place). Returns {text, lat, lng, city, exact}, or null when the street is
   not on the map. Throws when the map search itself did not answer. Never takes a different street or
   house number: the search always returns its nearest guess, right or wrong. */
async function findAddress(typed){
  const UNIT=/(?:\b(?:suite|unit|apt|apartment|ste)\b\.?|#)\s*[\w-]+\s*,?\s*/gi;
  const q=typed.replace(UNIT," ").replace(/\s+/g," ").trim(),hasUnit=q!==typed.replace(/\s+/g," ").trim();
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),10000);
  let feats;
  try{
    const url="https://photon.komoot.io/api/?q="+encodeURIComponent(q)+"&limit=8&lang=en&lat=44.65&lon=-63.6&bbox=-66.5,43.3,-59.6,47.1";
    const res=await fetch(url,{signal:ctl.signal});if(!res.ok)throw new Error("search");
    feats=((await res.json()).features||[]).filter(f=>f.geometry&&f.geometry.coordinates);
  }catch(e){throw new Error("map search");}finally{clearTimeout(timer);}
  const words=x=>String(x||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'.]/g,"").split(/[^a-z0-9]+/).filter(Boolean);
  const KIND=/^(st|street|rd|road|dr|drive|ave|avenue|cres|crescent|ct|court|ln|lane|blvd|boulevard|hwy|highway|way|pl|place|terr|terrace|n|s|e|w|north|south|east|west)$/;
  const num=(q.match(/^\s*(\d+[A-Za-z]?)\b/)||[])[1]||"",line=words(q.split(",")[0]),all=words(q);
  const street=f=>f.properties.street||f.properties.name;
  const town=f=>f.properties.city||f.properties.town||f.properties.village||f.properties.locality||"";
  const same=f=>{const w=words(street(f)).filter(x=>!KIND.test(x));return w.length>0&&w.every(x=>line.includes(x));};
  const inTown=f=>{const w=words(town(f));return w.length>0&&w.every(x=>all.includes(x));};
  const hit=feats.filter(same).sort((a,b)=>inTown(b)-inTown(a));
  const exact=num&&hit.find(f=>String(f.properties.housenumber||"").toLowerCase()===num.toLowerCase());
  const f=exact||hit[0];if(!f)return null;
  const p=f.properties||{},[lng,lat]=f.geometry.coordinates;
  const typedPostal=(typed.match(/\b([A-Za-z]\d[A-Za-z]) ?(\d[A-Za-z]\d)\b/)||[]).slice(1).join(" ").toUpperCase();
  const text=exact&&!hasUnit?[p.housenumber+" "+street(f),town(f),p.state,typedPostal||p.postcode].filter(Boolean).join(", "):typed;
  return {text,lat,lng,city:town(f),exact:!!exact};
}
async function setupNext(){
  const step=S.step;
  if(step===2){
    const name=$("rName").value.trim(),address=$("rAddress").value.trim(),phone=$("rPhone").value.trim();
    if(name.length<2)fieldFail("rName","Type your restaurant name.");
    if(address.length<5)fieldFail("rAddress","Type your restaurant address.");
    if(phone.replace(/\D/g,"").length<10)fieldFail("rPhone","Type a valid restaurant phone number.");
    const logo=$("rLogo").value.trim();
    if(logo&&!/^https:\/\/[^\s]+\.[^\s]+$/.test(logo)&&!/^[\w./-]+\.(svg|png|jpe?g|webp)$/i.test(logo))
      fieldFail("rLogo","Logo link must start with https:// — or leave it blank and upload a logo later in Your Page.");
    const gst=$("rGst").value.trim().replace(/[\s-]/g,"");
    if(gst&&!/^\d{9}(RT\d{4})?$/i.test(gst))
      fieldFail("rGst","GST/HST number looks like 123456789RT0001 — or leave it blank for now.");
    /* The address must carry a map point and a postal code: fees, delivery areas and drivers all use them. */
    let addr=address,pt=pickedAddress&&pickedAddress.text===address?pickedAddress:null;
    const savedR=rest()||{},savedSh=(cfg().shelf)||{},hasPoint=!!(savedSh.location&&savedSh.location.lat!=null);
    if(!pt&&(addr!==(savedR.address||"")||!hasPoint)){
      try{pt=await findAddress(addr);}
      catch(e){fieldFail("rAddress","The map search did not answer, so the address was not changed. Check the internet and try again.");}
      if(!pt)fieldFail("rAddress","We could not find that street on the map. Check the spelling, or pick the address from the suggestions.");
      addr=pt.text;
    }
    if(!/\b[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d\b/.test(addr))
      fieldFail("rAddress","Add your postal code to the address, like B4C 0A9. Delivery companies need it.");
    if(!status().memberRole)await CD.createOwnRestaurant(name,phone);
    const content={name,address:addr,phone,
      logo_url:logo||null,
      shelf:{gst_hst:gst,
        ...(pt?{location:{lat:pt.lat,lng:pt.lng},lat:pt.lat,lon:pt.lng,...(pt.city?{city:pt.city}:{})}:{})}};
    if(pt){const z=cfg().delivery_zone||{};content.delivery_zone={...z,postal_km:postalKmFrom(pt.lat,pt.lng,z.postal_km)};}
    await CD.updateRestaurantContent(content);
    if(pt&&pt.exact===false)toast("Saved. The map knows the street but not the building number, so distances are measured from the street.");
    else if(addr!==address)toast("Address matched on the map: "+addr);
    /* Delivery companies keep their own copy of the restaurant's address: send the change to them. */
    const mem=membership()||{};
    if(DL&&DL.sync&&mem.slug)
      DL.sync(mem.slug,!!pt).then(d=>{if(d&&d.updated)toast(`New details sent to ${d.updated} delivery ${d.updated===1?"company":"companies"}.`);})
        .catch(e=>toast("Saved here, but delivery companies did not get the new address: "+(e.message||"try again")));
  }else if(step===3){
    const {hours,overnight}=readHours("");
    await CD.updateRestaurantContent({hours});
    if(overnight)S.notice="Hours saved — closing time is after midnight.";
  }else if(step===4){
    if(!menuItems().length)throw new Error("Add at least one menu item with a price to continue.");
  }else if(step===5){
    await CD.updateRestaurantContent(readOrdering(""));
  }else if(step===6){
    const p=S.pinStatus||{};
    const pins={staff:$("pin-staff").value.trim(),manager:$("pin-manager").value.trim(),
      owner:$("pin-owner").value.trim()};
    const set={staff:p.staff_set,manager:p.manager_set,owner:p.owner_set};
    for(const role of["staff","manager","owner"]){
      if(!pins[role]&&!set[role])fieldFail("pin-"+role,"Create the "+ROLE_LABEL[role]+" PIN (6 digits).");
      if(pins[role]&&trivialPin(pins[role]))
        fieldFail("pin-"+role,ROLE_LABEL[role]+" PIN must be 6 digits, not repeated or a simple sequence.");
      /* Typed twice, so a slip does not lock the owner out (Muse #18). */
      if(pins[role]&&$("pin-"+role+"-again")&&$("pin-"+role+"-again").value.trim()!==pins[role])
        fieldFail("pin-"+role+"-again","The two "+ROLE_LABEL[role]+" PINs do not match. Type it again.");
    }
    const entered=Object.entries(pins).filter(([,v])=>v);
    if(new Set(entered.map(([,v])=>v)).size!==entered.length)
      fieldFail("pin-"+entered[entered.length-1][0],"Staff, Manager and Owner PINs must all be different.");
    for(const role of["staff","manager","owner"])
      if(pins[role])await CD.setPin(role,pins[role]);
    const phone=$("ownerPhone").value.trim();
    if(phone&&phone.replace(/\D/g,"").length<10)
      fieldFail("ownerPhone","Type a valid owner recovery phone, or leave it blank.");
    if(phone)await CD.setOwnerPhone(phone);
    await refreshPinStatus();
    if(!pinsReady())throw new Error("PINs did not save. Check the connection and try again.");
  }else if(step===7){
    saveProgress({done:true,step:7});S.editingSetup=false;S.screen="boot";S.step=2;
    S.role=null;S.lockRole="staff";S.entry="";
    S.notice="Setup finished. Use the Staff, Manager or Owner PIN for daily use.";
    return;
  }
  S.step=Math.min(7,step+1);saveProgress({step:S.step});
}

function bind(){
  const on=(id,fn)=>{const el=$(id);if(el)el.onclick=fn;};
  on("signOutBtn",signOut);on("signOutBtn2",signOut);
  on("tabLogin",()=>{S.authMode="login";S.error="";S.notice="";render();});
  on("tabCreate",()=>{S.authMode="create";S.error="";S.notice="";render();});
  document.querySelectorAll("[data-show-pw]").forEach(b=>b.onclick=()=>{
    const el=$(b.dataset.showPw);if(!el)return;
    el.type=el.type==="password"?"text":"password";
    b.textContent=el.type==="password"?"Show":"Hide";el.focus();});
  ["email","password"].forEach(id=>{const el=$(id);
    if(el)el.addEventListener("keydown",e=>{if(e.key==="Enter")$("authBtn").click();});});
  const np=$("newPassword");
  if(np)np.addEventListener("keydown",e=>{if(e.key==="Enter")$("savePasswordBtn").click();});
  on("resendBtn",()=>guard(async()=>{
    const email=$("email").value.trim();
    if(!validEmail(email))fieldFail("email","Type your email first, then tap Resend confirmation email.");
    await CD.resendConfirm(email,location.href.split("#")[0]);
    S.linkExpired=false;
    S.notice="Confirmation email sent to "+email+". Open the newest link.";
  }));
  on("waitingRetryBtn",()=>guard(async()=>{
    await CD.syncNow().catch(()=>{});await refreshPinStatus();
    if(!pinsReady())S.notice="Still waiting — the owner has not finished the PINs yet.";
  }));
  const exitSetup=()=>{S.editingSetup=false;saveProgress({done:true});S.error="";S.notice="";route();};
  on("exitSetupBtn",exitSetup);on("cancelSetupBtn",exitSetup);
  on("authBtn",()=>guard(async()=>{
    const email=$("email").value.trim(),pw=$("password").value;
    if(!validEmail(email))fieldFail("email","Type a valid email address.");
    if(!pw)fieldFail("password","Type your password.");
    if(S.authMode==="create"){
      if(pw.length<8)fieldFail("password","Use a password of at least 8 characters.");
      const out=await CD.signUp(email,pw,location.href.split("#")[0]);
      if(out.needsConfirm){S.notice="Account created. Open the confirmation link in your email, then log in.";S.authMode="login";S.linkExpired=true;return;}
      S.step=2;
    }else await CD.signIn(email,pw);
    await refreshPinStatus();
  }));
  on("googleBtn",()=>guard(async()=>{
    /* Same sign-in as the engine, plus prompt=select_account so Google always asks which account to use. */
    const base=CD.config&&CD.config.supabaseUrl;
    if(!base){await CD.googleSignIn(location.href.split("#")[0]);return;}
    location.href=base+"/auth/v1/authorize?provider=google&prompt=select_account&redirect_to="+encodeURIComponent(location.href.split("#")[0]);}));
  on("forgotBtn",()=>guard(async()=>{
    const email=$("email").value.trim();
    if(!validEmail(email))fieldFail("email","Type your email first, then tap Forgot password.");
    await CD.resetPassword(email,location.href.split("#")[0]);
    S.notice="Password reset email sent to "+email+".";
  }));
  on("savePasswordBtn",()=>guard(async()=>{
    const pw=$("newPassword").value;
    if(pw.length<8)fieldFail("newPassword","Use a password of at least 8 characters.");
    await CD.updatePassword(pw);S.screen="boot";S.notice="Password saved.";
    await refreshPinStatus();
  }));
  on("inviteToggle",()=>{S.inviteMode=!S.inviteMode;render();});
  on("inviteBtn",()=>guard(async()=>{
    const code=$("inviteCode").value.trim().toUpperCase();
    if(!code)fieldFail("inviteCode","Type your invite code first.");
    await CD.redeemInvite(code);await refreshPinStatus();
    S.notice="Invite accepted. Finish setup for your restaurant.";
  }));
  on("backBtn",()=>{S.step=Math.max(2,S.step-1);if(!S.editingSetup)saveProgress({step:S.step});S.error="";S.notice="";render();});
  on("nextBtn",()=>guard(setupNext));
  document.querySelectorAll("[data-day],[data-always-day],[data-set-day],[data-set-always-day]").forEach(b=>b.onclick=()=>{
    b.classList.toggle("on");b.setAttribute("aria-pressed",b.classList.contains("on"));});
  ["","set-"].forEach(p=>{
    on(p+"alwaysOpen",()=>{const el=$(p+"alwaysOpen");el.classList.toggle("on");
      el.setAttribute("aria-checked",el.classList.contains("on"));
      document.querySelectorAll(`[data-${p}always-day]`)
        .forEach(b=>{b.classList.toggle("on",el.classList.contains("on"));
          b.setAttribute("aria-pressed",el.classList.contains("on"));});
      const det=$(p+"hoursDetail");if(det)det.hidden=el.classList.contains("on");});
    const oc=$(p+"closeTime"),oo=$(p+"openTime");
    const hint=()=>{const h=$(p+"overnightHint");if(!h||!oc||!oo)return;
      h.textContent=oc.value&&oo.value&&oc.value<oo.value
        ?"Closing time is after midnight — for example 10:00 a.m. to 2:00 a.m. the next morning."
        :"If you close after midnight, set the closing time to the early-morning time, for example 2:00 a.m.";};
    if(oc)oc.onchange=hint;if(oo)oo.onchange=hint;
  });
  document.querySelectorAll("[data-pause-mins]").forEach(b=>b.onclick=()=>{
    S.pauseMins=+b.dataset.pauseMins;
    document.querySelectorAll("[data-pause-mins]").forEach(x=>{
      x.classList.toggle("on",x===b);x.setAttribute("aria-pressed",x===b);});});
  bindAddressPicker();
  ["swPickup","swDelivery","set-swPickup","set-swDelivery","setPause"].forEach(id=>on(id,()=>{
    const el=$(id);el.classList.toggle("on");
    el.setAttribute("aria-checked",el.classList.contains("on"));
    if(id.endsWith("swDelivery")){const card=$(id.startsWith("set-")?"set-deliveryCard":"deliveryCard");
      if(card)card.hidden=!el.classList.contains("on");}}));
  on("soundMute",()=>{const el=$("soundMute");el.classList.toggle("on");
    el.setAttribute("aria-checked",el.classList.contains("on"));
    saveSoundPrefs({muted:el.classList.contains("on")});});
  const sv=$("soundVolume");if(sv)sv.onchange=()=>saveSoundPrefs({volume:parseFloat(sv.value)||1});
  on("soundTestBtn",()=>{armAudio();ring(true);toast(soundPrefs().muted?"Sound is muted — this was only a test.":"Test sound played.");});
  on("addItemBtn",()=>{
    const pf=$("itemPhoto");const file=pf&&pf.files[0]?pf.files[0]:null;
    const name=$("itemName").value,price=$("itemPrice").value,group=$("itemGroup").value;
    guard(async()=>{
      if(!name.trim())fieldFail("itemName","Type the item name first.");
      const cents=strictMoneyCents(price);
      if(cents==null||cents<=0)fieldFail("itemPrice","Type a price above $0, like 16.99.");
      let photoUrl="";
      if(file)photoUrl=await CD.uploadImage(await cropSquare(file,1),"item");
      await saveMenuItem(name,price,group,"",null,photoUrl);
      S.notice="Item added to the menu.";});});
  document.querySelectorAll("[data-wiz-edit]").forEach(b=>b.onclick=()=>{
    const item=menuItems().find(i=>i.id===b.dataset.wizEdit);if(item)itemSheet(item);});
  document.querySelectorAll("[data-wiz-del]").forEach(b=>b.onclick=()=>{
    const item=menuItems().find(i=>i.id===b.dataset.wizDel);if(!item)return;
    openSheet(`<h2>Remove ${esc(item.name)}?</h2>
    <p class="sub">It leaves the menu right away.</p>
    <button class="btn btn-danger btn-block" id="wizDelYes" type="button">Remove item</button>
    <button class="quiet btn-block" id="wizDelNo" type="button">Keep it</button>`);
    $("wizDelNo").onclick=closeSheet;
    $("wizDelYes").onclick=async()=>{
      try{await CD.archiveMenuItem(item.id);closeSheet();toast("Item removed.");render();}
      catch(e){toast(plain(e));}};});
  on("pasteBtn",()=>{
    const raw=$("pasteMenu").value;
    guard(async()=>{
      const lines=raw.split(/\n/).map(l=>l.trim()).filter(Boolean);
      if(!lines.length)throw new Error("Paste at least one line: Name | price | group.");
      const parsed=[],bad=[];
      for(const line of lines){
        const parts=line.split("|").map(x=>x.trim());
        const cents=parts.length>=2?strictMoneyCents(parts[1]):null;
        if(parts.length<2||!parts[0]||cents==null||cents<=0)bad.push(line);
        else parsed.push({name:parts[0],price:parts[1],group:parts[2]||""});
      }
      if(bad.length)throw new Error("Nothing was added. Fix these lines first (Name | price | group): "+bad.join(" · "));
      const seen=new Set(menuItems().map(i=>i.name.trim().toLowerCase()));
      let added=0;const skipped=[];
      for(const it of parsed){
        const key=it.name.trim().toLowerCase();
        if(seen.has(key)){skipped.push(it.name);continue;}
        seen.add(key);
        await saveMenuItem(it.name,it.price,it.group,"",null);added++;
      }
      S.notice=added+" item"+(added===1?"":"s")+" added to the menu."
        +(skipped.length?" Skipped duplicates: "+skipped.join(", ")+".":"");
    });});
  const copyLink=async id=>{
    const el=$(id);if(!el)return;
    try{await navigator.clipboard.writeText(el.value);toast("Ordering link copied.");}
    catch(e){el.select();toast("Link selected — copy it now.");}};
  on("copyLinkBtn",()=>copyLink("orderLink"));
  on("copyLinkBtn2",()=>copyLink("orderLink2"));
  on("shareLinkBtn",async()=>{
    const link=customerLink(),r=rest();
    if(navigator.share){try{await navigator.share({title:(r?r.name:"Restaurant")+" — order direct",url:link});}catch(e){}}
    else copyLink("orderLink");});
  /* lock */
  document.querySelectorAll("[data-lock-role]").forEach(b=>b.onclick=()=>{
    S.lockRole=b.dataset.lockRole;S.entry="";S.error="";S.notice="";render();});
  document.querySelectorAll("[data-key]").forEach(b=>b.onclick=()=>pressKey(b.dataset.key));
  on("forgotPinBtn",forgotPinSheet);
  on("lockBtn",lockApp);
  on("serviceBtn",serviceSheet);on("prepBtn",prepSheet);
  document.querySelectorAll("[data-set-page]").forEach(b=>b.onclick=()=>{S.setPage=b.dataset.setPage;S.error="";S.notice="";S.fieldError=null;hideToast(); /* Muse: an error stayed after leaving the page */
    if(S.setPage==="delivery"){S.dlv.error="";dlvLoad(true);}render();window.scrollTo(0,0);});
  bindDelivery();
  document.querySelectorAll("[data-look]").forEach(b=>b.onclick=()=>{
    try{localStorage.setItem("cd-v2-look",b.dataset.look);}catch(e){}
    window.dispatchEvent(new Event("cd-look"));render();});
  on("retryBtn",()=>guard(async()=>{await CD.syncNow();await refreshPinStatus();}));
  /* daily nav + orders */
  document.querySelectorAll("[data-nav]").forEach(b=>b.onclick=()=>{S.nav=b.dataset.nav;S.setPage="";S.error="";S.notice="";S.fieldError=null;if(S.dlv)S.dlv.error="";hideToast();render();window.scrollTo(0,0);});
  document.querySelectorAll("[data-order-tab]").forEach(b=>b.onclick=()=>{S.orderTab=b.dataset.orderTab;S.notice="";render();});
  document.querySelectorAll("[data-history-filter]").forEach(b=>b.onclick=()=>{S.historyFilter=b.dataset.historyFilter;render();});
  document.querySelectorAll("[data-cancel-waiting]").forEach(b=>b.onclick=async()=>{
    try{CD.transition(b.dataset.cancelWaiting,"cancelled","Cancelled while waiting for payment",S.role);
      await CD.whenSynced(b.dataset.cancelWaiting);toast("Waiting-payment order cancelled.");render();}
    catch(e){S.error=plain(e);render();}});
  document.querySelectorAll("[data-money-range]").forEach(b=>b.onclick=()=>{S.moneyRange=b.dataset.moneyRange;render();});
  document.querySelectorAll("[data-open-order]").forEach(b=>b.onclick=()=>{
    const o=CD.getOrder(b.dataset.openOrder);if(o)orderSheet(o);});
  document.querySelectorAll("[data-chat]").forEach(b=>b.onclick=()=>{
    const o=CD.getOrder(b.dataset.chat);if(o)chatSheet(o);});
  document.querySelectorAll("[data-drv-chat]").forEach(b=>b.onclick=()=>{
    const o=CD.getOrder(b.dataset.drvChat);if(o)driverSheet(o);});
  document.querySelectorAll("[data-act]").forEach(b=>b.onclick=()=>orderAct(b.dataset.act,b.dataset.id));
  on("resumeBtn",()=>guard(async()=>{CD.setConfig({pausedUntil:0});await CD.whenSettled();}));
  const ms=$("menuSearch");if(ms)ms.oninput=()=>{S.menuSearch=ms.value;render();};
  const hs=$("historySearch");if(hs)hs.oninput=()=>{S.historySearch=hs.value;render();};
  document.querySelectorAll("[data-stock]").forEach(b=>b.onclick=async()=>{
    const key=b.dataset.stock,onNow=!b.classList.contains("on");
    CD.setStock(key,onNow);render();
    try{await CD.whenSettled();
      toast(onNow?"Item back in stock.":"Item marked out of stock.",{label:"Undo",fn:async()=>{
        CD.setStock(key,!onNow);render();
        try{await CD.whenSettled();toast("Stock change undone.");}
        catch(e){S.error=plain(e);render();}}});}
    catch(e){S.error=plain(e);render();}});
  document.querySelectorAll("[data-edit-item]").forEach(b=>b.onclick=()=>{
    const item=menuItems().find(i=>i.id===b.dataset.editItem);if(item)itemSheet(item);});
  on("addItemDailyBtn",()=>itemSheet(null));
  on("saveTodayBtn",()=>{
    const pause=$("setPause").classList.contains("on");
    const prepRaw=$("setPrep").value.trim(),mins=S.pauseMins||30;
    guard(async()=>{
      const prep=parseInt(prepRaw,10);
      if(prepRaw===""||!(prep>=1&&prep<=180))fieldFail("setPrep","Prep time must be between 1 and 180 minutes.");
      CD.setConfig({pausedUntil:pause?Date.now()+mins*60000:0,prepMinutes:prep});
      await CD.whenSettled();
      S.notice=pause?"Orders paused for "+mins+" minutes, until "
        +new Date(Date.now()+mins*60000).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})+"."
        :"Today’s settings saved.";
    });});
  on("saveHoursBtn",()=>guard(async()=>{
    const {hours,overnight}=readHours("set-");
    await CD.updateRestaurantContent({hours});
    S.notice=overnight?"Hours saved — closing time is after midnight.":"Hours saved.";
  }));
  on("saveOrderingBtn",()=>guard(async()=>{
    await CD.updateRestaurantContent(readOrdering("set-"));
    S.notice="Ordering settings saved.";
  }));
  on("savePinsBtn",()=>{
    const roles=["staff","manager","owner"].filter(r=>$("set-pin-"+r));
    const pins={};roles.forEach(r=>pins[r]=$("set-pin-"+r).value.trim());
    guard(async()=>{
      const entered=Object.entries(pins).filter(([,v])=>v);
      if(!entered.length)throw new Error("Type a new PIN first, or leave every box blank to keep the current PINs.");
      for(const [role,pin] of entered)
        if(trivialPin(pin))fieldFail("set-pin-"+role,ROLE_LABEL[role]+" PIN must be 6 digits, not repeated or a simple sequence.");
      for(const [role,pin] of entered)
        if(($("set-pin-"+role+"-again")||{}).value!==undefined&&$("set-pin-"+role+"-again").value.trim()!==pin)
          fieldFail("set-pin-"+role+"-again","The two "+ROLE_LABEL[role]+" PINs do not match. Type it again.");
      if(new Set(entered.map(([,v])=>v)).size!==entered.length)
        fieldFail("set-pin-"+entered[entered.length-1][0],"Staff, Manager and Owner PINs must all be different.");
      for(const [role,pin] of entered)await CD.setPin(role,pin);
      await refreshPinStatus();
      S.notice="PIN changes saved.";
    });});
  document.querySelectorAll("[data-explain]").forEach(b=>b.onclick=()=>{
    const el=$("explain-"+b.dataset.explain);if(el)el.hidden=!el.hidden;});
  on("editSetupBtn",()=>{S.editingSetup=true;S.step=2;S.screen="setup";S.error="";S.notice="";render();});
  on("menuPageBtn",()=>{S.nav="menu";render();window.scrollTo(0,0);});
  on("menuBack",()=>{S.nav="settings";render();window.scrollTo(0,0);});
  on("yourPageBtn",()=>{pageDraft=null;S.nav="yourpage";render();});
  if(S.nav==="yourpage")bindYourPage();
  on("bankBtn",()=>{const el=$("bankExplain");if(el){el.hidden=!el.hidden;
    if(!el.hidden)el.scrollIntoView({behavior:"smooth",block:"nearest"});}});
}
async function orderAct(act,id){
  const o=CD.getOrder(id);if(!o)return;
  if(act==="reject"){rejectSheet(o);return;}
  if(act==="accept"){armAudio();
    if(!alertQueue.some(a=>a.id===id&&a.type==="new"))alertQueue.push({id,type:"new"});
    openAlert(alertQueue.find(a=>a.id===id&&a.type==="new"));showAlerts();return;}
  if(act==="startcook"){try{
    /* Starting early never moves the time the customer chose. */
    const due=Math.max(Date.now()+prepOf(o)*60000,o.scheduledFor?new Date(o.scheduledFor).getTime():0);
    CD.transition(id,"preparing","Start cooking",S.role,{prepMinutes:prepOf(o),promisedReadyAt:new Date(due).toISOString()});
    render();await CD.whenSynced(id);toast(id+" is being prepared.");}
    catch(e){S.error=plain(e);render();}return;}
  const map={accept:["preparing","Accepted"],ready:["ready","Mark ready"],
    handed:["delivered","Handed to customer"],pickedup:["delivery","Driver picked up"],
    delivered:["delivered","Delivered"]};
  const m=map[act];if(!m)return;
  try{
    CD.transition(id,m[0],m[1],S.role,act==="accept"?{prepMinutes:defaultPrep()}:null);
    render();await CD.whenSynced(id);
    if(act==="ready"){
      const until=Date.now()+2*60000;
      toast("Marked ready.",{label:"Undo",fn:async()=>{
        if(Date.now()>until){toast("Undo time has passed.");return;}
        try{CD.transition(id,"preparing","Undo mark ready",S.role);
          await CD.whenSynced(id);toast(id+" is back to Preparing.");render();}
        catch(e){S.error=plain(e);render();}}});
    }else toast(m[1]+" — saved.");
  }catch(e){S.error=plain(e);render();}
}
async function pressKey(k){
  if(S.lockBusy||cooldownLeftMs(S.lockRole)>0)return;
  if(k==="back"){S.entry=S.entry.slice(0,-1);render();return;}
  if(S.entry.length>=6)return;
  S.entry+=k;render();
  if(S.entry.length<6)return;
  S.lockBusy=true;const pin=S.entry,role=S.lockRole;S.entry="";
  try{
    const out=await CD.verifyPin(role,pin);
    /* S2 fail-open fix: only an explicit ok:true opens the app. */
    if(!out||out.ok!==true){
      if(out&&out.cooldown_until)S.cooldownUntil[role]=new Date(out.cooldown_until).getTime();
      if(out&&typeof out.tries_left==="number")S.triesLeft[role]=out.tries_left;
      throw new Error(cooldownLeftMs(role)>0
        ?"That login is paused after wrong tries. Wait for the countdown, then try again."
        :"That PIN is not right. Check it and try again.");
    }
    S.cooldownUntil[role]=0;S.triesLeft[role]=5;
    S.role=role;S.nav="orders";S.error="";S.notice="";S.lastActivity=Date.now();
    armAudio();setTimeout(()=>checkAlerts(true),50);
    toast(ROLE_LABEL[role]+" access open.");
  }catch(e){S.error=plain(e);S.notice="";}
  finally{S.lockBusy=false;route();}
}
/* Auto-lock: manager/owner 5 min idle, staff 30 min. Never mid-task:
   an open sheet/alert or typing defers the lock until the task ends. */
let lastPinTouch=0;
function noteActivity(){
  S.lastActivity=Date.now();
  if(S.role&&CD.pinTouch&&Date.now()-lastPinTouch>60000){
    lastPinTouch=Date.now();CD.pinTouch();}
}
["pointerdown","keydown","touchstart"].forEach(ev=>
  document.addEventListener(ev,noteActivity,{passive:true}));
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&document.querySelector("#sheet .sheet")){dismissSheet();return;}
  if(S.screen!=="lock")return;
  if(/^[0-9]$/.test(e.key))pressKey(e.key);
  else if(e.key==="Backspace")pressKey("back");
});
window.addEventListener("online",()=>render());
window.addEventListener("offline",()=>render());
setInterval(()=>{
  if(S.screen==="waiting")refreshPinStatus().then(()=>route());
  refreshChat();
},5000);
setInterval(()=>{
  if(S.screen==="lock"&&cooldownLeftMs(S.lockRole)>0&&!S.entry)render();
  if(!S.role||S.screen!=="app")return;
  const limit=S.role==="staff"?30*60000:5*60000;
  if(Date.now()-S.lastActivity<limit)return;
  const ae=document.activeElement;
  const midTask=S.busy||document.querySelector(".takeover")||document.querySelector("#sheet .sheet")
    ||(ae&&/INPUT|TEXTAREA|SELECT/.test(ae.tagName));
  if(midTask)return; /* re-checked every 15s; locks when task ends */
  lockApp();
  toast("Locked after inactivity. Enter a PIN to continue.");
},15000);

/* ---------- Init ---------- */
(async function init(){
  render();
  try{
    const cb=await CD.handleAuthCallback();
    if(cb&&cb.type==="recovery"){S.screen="recovery";render();return;}
    if(cb&&cb.type==="error"){S.error=cb.message;S.linkExpired=true;}
  }catch(e){S.error=plain(e);S.linkExpired=true;}
  await refreshPinStatus();
  route();
  CD.subscribe(async()=>{
    /* Never wipe a form the owner is typing in (Noor Dec 18 glitch):
       poll updates wait until the sheet closes / field loses focus. */
    const ae=document.activeElement;
    const typing=ae&&/INPUT|TEXTAREA|SELECT/.test(ae.tagName)&&ae.type!=="checkbox";
    const sheetOpen=!!document.querySelector("#sheet .sheet");
    if(S.screen==="waiting")await refreshPinStatus();
    if(typing||sheetOpen){checkAlerts(false);checkNewMessages();refreshChat();return;}
    const before=S.lastKey;
    if(status().signedIn&&status().memberRole&&(!S.pinStatus||S.screen==="waiting"))await refreshPinStatus();
    if(stateKey()!==before||S.screen==="app"||S.screen==="lock"){
      if(S.screen==="setup"||S.screen==="auth"){
        if(stateKey()!==before)route();
      }else route();
    }
    checkAlerts(false);checkNewMessages();
  });
  setInterval(()=>{checkAlerts(false);checkNewMessages();refreshChat();
    if(S.screen==="waiting")refreshPinStatus().then(()=>route());
    const ae=document.activeElement;
    const busy=(ae&&/INPUT|TEXTAREA|SELECT/.test(ae.tagName))||document.querySelector("#sheet .sheet");
    if(!busy&&S.screen==="app"&&S.nav==="orders"&&!document.querySelector(".takeover"))render();},15000);
  if("serviceWorker" in navigator&&location.protocol.startsWith("http"))
    navigator.serviceWorker.register("sw.js").catch(()=>{});
})();
