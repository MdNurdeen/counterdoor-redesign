/* Alerts when the app is closed (Dec 31). This device asks its phone company for a private address, and the server sends new orders
   there until someone accepts. Each device turns it on by itself, because a phone only allows it after a tap. */
"use strict";
const AL={on:false,busy:false,error:"",ready:false};
const AL_KEY="counterdoor-alerts";
const alCan=()=>"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
const alApple=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const alInstalled=()=>navigator.standalone===true||matchMedia("(display-mode: standalone)").matches;
function alertState(){
  if(!alCan())return alApple()&&!alInstalled()?"home":"none";
  if(Notification.permission==="denied")return"blocked";
  return AL.on?"on":"off";
}
async function alSub(){const r=await navigator.serviceWorker.ready;return r.pushManager.getSubscription();}
const alKeyBytes=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function alSave(sub){const j=sub.toJSON();await CD.pushSave({endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth});}
/* Run at start: is it on here? Tells the server again, because a phone can change its address. */
async function alertsCheck(){
  if(!status().signedIn)return;
  if(alCan())try{const sub=await alSub(),want=localStorage.getItem(AL_KEY)==="on";AL.on=!!sub&&want&&Notification.permission==="granted";if(AL.on)await alSave(sub);
    (await (await navigator.serviceWorker.ready).getNotifications()).forEach(n=>n.close());}catch(e){}
  if(!AL.ready){AL.ready=true;if(S.screen==="app"&&S.nav==="orders"&&!document.querySelector(".takeover")&&!document.querySelector("#sheet .sheet"))render();}
}
async function alertsOn(){
  if(AL.busy)return;AL.busy=true;AL.error="";
  /* The question has to come straight from the tap. */
  const answer=Notification.requestPermission();render();
  try{
    if(await answer!=="granted")throw new Error("");
    const r=await navigator.serviceWorker.ready,key=await CD.pushKey();let sub=await r.pushManager.getSubscription();
    if(sub&&sub.options&&sub.options.applicationServerKey&&btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey)))!==btoa(String.fromCharCode(...alKeyBytes(key)))){await sub.unsubscribe();sub=null;}
    sub=sub||await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:alKeyBytes(key)});
    await alSave(sub);localStorage.setItem(AL_KEY,"on");AL.on=true;await CD.pushTest(sub.endpoint).catch(()=>{});
    toast("Alerts are on. A test should appear on this device now.");
  }catch(e){if(e&&e.message)AL.error="Alerts could not be turned on. Check the internet and try again.";}
  AL.busy=false;render();
}
async function alertsOff(token){
  if(!alCan())return;AL.on=false;if(!token)render();
  try{const r=await navigator.serviceWorker.getRegistration(),sub=r&&await r.pushManager.getSubscription();if(sub){await CD.pushRemove(sub.endpoint,token).catch(()=>{});await sub.unsubscribe();}}catch(e){}
  try{localStorage.setItem(AL_KEY,"off");}catch(e){}AL.on=false;
}
const AL_HELP={home:"First add this app to your Home Screen: tap Share, then Add to Home Screen. Open it from there and turn alerts on.",
  blocked:"Notifications are blocked for this app. Allow them in your phone or browser settings, then open the app again.",
  none:"This browser cannot get alerts. Keep the app open during your hours, or use Chrome on Android or the Home Screen app on iPhone."};
function alertsSetting(){const st=alertState(),on=st==="on";
  return `${st==="on"||st==="off"?switchRow("alertsSw","Alert me when the app is closed","New orders show on this device until someone accepts them.",on):`<div class="field"><span class="label">Alert me when the app is closed</span><p class="hint">${AL_HELP[st]}</p></div>`}
    ${AL.error?`<div class="note note-err" role="alert">${esc(AL.error)}</div>`:""}${on?`<button class="btn btn-s btn-block" id="alertsTest" type="button">Send a test alert</button><p class="hint">Turn this on for each phone and tablet. The phone's own silent or focus mode can still mute it.</p>`:""}`;}
function alertsBanner(){const st=alertState();if(!AL.ready||st==="on"||st==="none")return"";
  let hid=0;try{hid=+localStorage.getItem(AL_KEY+"-later")||0;}catch(e){}if(Date.now()-hid<7*86400000)return"";
  return `<div class="banner banner-amber"><span><b>You could miss orders when this app is closed.</b> ${st==="off"?"Turn on alerts for this device.":AL_HELP[st]}</span>
    <span class="banner-acts">${st==="off"?`<button class="quiet" id="alertsOnBtn" type="button" ${AL.busy?"disabled":""}>Turn on</button>`:""}<button class="quiet" id="alertsLater" type="button">Not now</button></span></div>`;}
function bindAlerts(){const on=(id,fn)=>{const b=$(id);if(b)b.onclick=fn;};
  on("alertsOnBtn",alertsOn);on("alertsLater",()=>{try{localStorage.setItem(AL_KEY+"-later",String(Date.now()));}catch(e){}render();});
  on("alertsSw",()=>AL.on?alertsOff().then(render):alertsOn());
  on("alertsTest",async()=>{const b=$("alertsTest");b.disabled=true;try{const s=await alSub();await CD.pushTest(s.endpoint);toast("Sent. It should appear in a few seconds.");}catch(e){toast("The test could not be sent. Wait a few seconds and try again.");}b.disabled=false;});}
