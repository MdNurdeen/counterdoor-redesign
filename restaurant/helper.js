/* Sign-up helper: finds the restaurant, fills in its details and hours, and reads its menu from photos, a PDF or its website.
   The AI only suggests. The owner says yes to the restaurant, picks every price that differs, and nothing is saved before that.
   Loaded before app.js and uses its helpers when it runs. The first part has no screen code, so it can be tested alone. */
"use strict";
const HelperCore=(()=>{
  const plainName=n=>String(n||"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/\([^)]*\)/g," ")
    .replace(/&/g," and ").replace(/^\s*[a-z]?\d+[.)]\s*/,"").replace(/[^a-z0-9]+/g," ").trim();
  /* Same words in any order, "wings" = "wing". Close names stay apart: the owner can remove one, but a wrong merge hides a dish. */
  const keyOf=n=>plainName(n).split(" ").filter(w=>w&&!["the","and","with","of"].includes(w)).map(w=>w.length>3?w.replace(/s$/,""):w).sort().join(" ")||plainName(n);
  const sizeKey=i=>(i.sizes||[]).map(z=>keyOf(z.name)+"="+z.cents).sort().join("|");
  /* sources: [{label, items}] in the owner's order. One row per dish; "asks" = different sources print different prices.
     Noor, Dec 28: one website listed Eggplant Parm twice (two sections, two prices) and we asked "Website or Website?". One place that
     lists a name twice at two prices means two dishes, so both stay; other places are matched to one of them by price, then section. */
  function merge(sources){
    const low=n=>String(n||"").trim().toLowerCase(),sig=i=>i.cents+"/"+sizeKey(i),groups=new Map(),rows=[];
    sources.forEach(s=>s.items.forEach(i=>{const k=keyOf(i.name);if(!groups.has(k))groups.set(k,new Map());const g=groups.get(k);if(!g.has(s.label))g.set(s.label,[]);
      const l=g.get(s.label),same=l.find(x=>i.cents==null||x.cents==null||sig(x)===sig(i));
      if(!same)l.push(Object.assign({},i));else{if(same.cents==null&&i.cents!=null)Object.assign(same,i,{description:same.description||i.description});else if(sig(same)===sig(i))same.sure=same.sure||i.sure;if(!same.description)same.description=i.description;}}));
    const put=(r,label,i)=>{const same=r.seen.find(x=>sig(x.item)===sig(i));
      if(same){if(!same.from.includes(label))same.from.push(label);same.item.sure=same.item.sure||i.sure;}else r.seen.push({from:[label],item:Object.assign({},i)});
      if(!r.item.photo&&i.photo)r.item=Object.assign({},r.item,{photo:i.photo});
      if(!r.item.description&&i.description)r.item=Object.assign({},r.item,{description:i.description});};
    groups.forEach((g,k)=>{
      const lists=[...g].sort((a,b)=>b[1].length-a[1].length),[label,first]=lists[0],twice=first.length>1;
      const own=first.map((i,n)=>{const r={key:k+(twice?"#"+n:""),item:i,seen:[],twice:twice?label:""};put(r,label,i);return r;});
      lists.slice(1).forEach(([l,items])=>items.forEach(i=>{
        const r=twice?own.find(o=>o.seen.some(x=>sig(x.item)===sig(i)))||(own.filter(o=>low(o.item.name)===low(i.name)).length===1&&own.find(o=>low(o.item.name)===low(i.name)))||own.find(o=>keyOf(o.item.section)===keyOf(i.section))||own[0]:own[0];put(r,l,i);}));
      /* Same words on both: add the section, or a number, so the customer and the kitchen can tell them apart. */
      if(twice){const names=own.map(r=>r.item.name.toLowerCase()),secs=own.map(r=>keyOf(r.item.section));
        own.forEach((r,n)=>{if(names.filter(x=>x===names[n]).length<2)return;const clear=secs.filter(x=>x===secs[n]).length===1;
          r.item=Object.assign({},r.item,{name:r.item.name+" ("+(clear?r.item.section:n+1)+")"});r.check=!clear;});}
      rows.push(...own);});
    return rows.map(r=>{
      const priced=r.seen.filter(x=>x.item.cents!=null).sort((a,b)=>a.item.cents-b.item.cents);
      const asks=priced.length>1,pick=asks?null:priced[0]||null,use=pick?pick.item:r.item;
      const odd=["half_and_half","other"].includes(r.item.layout);
      return{key:r.key,name:r.item.name,description:r.item.description||"",section:r.item.section,kind:r.item.kind,layout:r.item.layout,note:r.item.note||"",photo:r.item.photo||"",
        choices:priced,asks,odd,cents:pick?pick.item.cents:null,sizes:use.sizes||[],options:r.item.options||[],
        ok:!!pick&&!!pick.item.sure&&!odd&&!r.check,keep:!odd,twice:r.twice};});
  }
  function pick(row,n){const c=row.choices[n];row.cents=c.item.cents;row.sizes=c.item.sizes||[];row.options=(c.item.options&&c.item.options.length)?c.item.options:row.options;row.picked=n;row.ok=true;return row;}
  /* What the menu can hold: one price, plus groups whose choices add to it. Sizes become a group on top of the smallest price. */
  function toDish(row){
    const groups=[];let cents=row.cents;
    if(row.sizes.length>1&&row.sizes.every(z=>z.cents!=null)){
      cents=Math.min(...row.sizes.map(z=>z.cents));
      groups.push({name:"Size",required:true,min_picks:1,max_picks:1,sort_order:0,choices:row.sizes.map(z=>({name:z.name,price_cents:z.cents-cents,in_stock:true}))});}
    row.options.forEach(o=>groups.push({name:o.name,required:!!o.required,min_picks:o.required?1:0,max_picks:Math.max(1,Math.min(o.max||1,o.choices.length)),sort_order:groups.length,
      choices:o.choices.map(c=>({name:c.name,price_cents:c.cents||0,in_stock:true,...(c.bySize&&groups[0]&&groups[0].name==="Size"?{by_size:c.bySize}:{})}))}));
    /* The order lists choices by name: no commas inside one, and no name twice on a dish. */
    const used=new Set();groups.forEach(g=>g.choices.forEach(c=>{c.name=c.name.trim().replace(/\s*,\s*/g," / ").slice(0,80);if(used.has(c.name.toLowerCase()))c.name=(g.name.replace(/,/g,"")+": "+c.name).slice(0,80);used.add(c.name.toLowerCase());}));
    return{name:row.name,description:row.description,cents,options:groups};
  }
  const waiting=rows=>rows.filter(r=>r.keep&&(!r.ok||!(r.cents>0)));
  /* What the scan could not fit: from the reader, plus unusual dishes the owner did not add. Each thing once. */
  function leftOver(sources,rows){
    const seen=new Set(),out=[];
    const put=x=>{const k=plainName(x.name)+"|"+plainName(x.printed||x.why);if(!seen.has(k)){seen.add(k);out.push(x);}};
    (rows||[]).filter(r=>r.odd&&!r.keep).forEach(r=>put({name:r.name,section:r.section,printed:r.description,why:r.layout==="half_and_half"?"After your pizzas are added, tap Half-and-half pizza on the Menu page.":r.note||"This one does not fit a normal dish."}));
    sources.forEach(s=>(s.left||[]).forEach(x=>put(x)));
    return out;
  }
  return{keyOf,merge,pick,toDish,waiting,leftOver};
})();
if(typeof module!=="undefined")module.exports=HelperCore;

/* ---------- screens ---------- */
const HP={busy:"",error:"",matches:null,found:null,sources:[],rows:null,label:"Paper menu",site:"",done:0,total:0};
const DAY_NAMES={mon:"Mon",tue:"Tue",wed:"Wed",thu:"Thu",fri:"Fri",sat:"Sat",sun:"Sun"};
const hpErr=()=>HP.error?`<div class="note note-err" role="alert">${esc(HP.error)}</div>`:"";
const hpBusy=()=>HP.busy?`<p class="hp-busy" role="status"><i></i>${esc(HP.busy)}</p>`:"";
const hpTime=t=>{const[h,m]=t.split(":").map(Number);return((h%12)||12)+(m?":"+String(m).padStart(2,"0"):"")+(h<12?" am":" pm");};
function hpKeep(){try{localStorage.setItem("counterdoor-helper-found",JSON.stringify({who:status().email,f:HP.found}));}catch(e){}}
function hpFound(){if(HP.found)return HP.found;try{const s=JSON.parse(localStorage.getItem("counterdoor-helper-found")||"null");if(s&&s.who===status().email)HP.found=s.f;}catch(e){}return HP.found;}
function helperFindCard(){
  if(S.editingSetup||(rest()||{}).address)return "";
  const m=HP.matches;
  return `<div class="card hp" id="hpFindCard"><h2>Find my restaurant</h2>
    <p class="hint">We look up the address, phone and hours. You check them.</p>
    <div class="grid2 stack"><div class="field"><label for="hpName">Restaurant name</label><input id="hpName" type="text" value="${esc(HP.name||"")}" placeholder="e.g. Punjabi Kitchen"></div>
      <div class="field"><label for="hpPlace">Town or address</label><input id="hpPlace" type="text" value="${esc(HP.place||"")}" placeholder="e.g. Ottawa"></div></div>
    ${hpErr()}${hpBusy()}
    <button class="btn btn-p btn-block" id="hpFindBtn" type="button" ${HP.busy?"disabled":""}>${m?"Search again":"Find it"}</button>
    ${m?m.length?`<h3>Is this you?</h3>`+m.map((x,i)=>`<div class="hp-match"><b>${esc(x.name)}</b><span>${esc(x.address||"Address not found")}</span><span>${esc(x.phone||"Phone not found")}</span>
      <button class="btn btn-s" data-hp-yes="${i}" type="button">Yes, this is mine</button></div>`).join("")
      :`<p class="hint">Nothing found. Check the spelling, or type it yourself.</p>`:""}</div>`;
}
/* The hours found, in the shape the app saves. A day that is unknown, or has two parts, is left without times so the owner has to set it. */
function helperHours(){
  const f=hpFound();if(!f||!Object.values(f.hours).some(x=>x.state!=="unknown"))return null;
  const h={};Object.entries(f.hours).forEach(([d,x])=>{h[d]=x.state==="closed"?{closed:true}:x.state==="always"?{always:true}:x.state==="open"&&!x.split?{open:x.open,close:x.close}:{};});return h;
}
function helperHoursNote(){
  if(Object.keys(cfg().hours||{}).length||!helperHours())return "";
  const by=t=>Object.entries(hpFound().hours).filter(([,x])=>t(x)).map(([d])=>DAY_NAMES[d]).join(", "),none=by(x=>x.state==="unknown"),split=by(x=>x.state==="open"&&x.split);
  return `<div class="note note-info">We filled in the hours we found. Websites can be out of date, so check every day.${none?` We could not find ${esc(none)}.`:""}${split?` ${esc(split)}: it closes in the afternoon and opens again. Only one opening and closing time fits here, so set it yourself.`:""}</div>`;
}
/* Things on the menu that could not be added. They stay on the Menu page until the owner has dealt with each one. */
const hpLeftKey=()=>"counterdoor-scan-left:"+((rest()||{}).id||"");
function hpLeft(){try{const l=JSON.parse(localStorage.getItem(hpLeftKey())||"[]");return Array.isArray(l)?l:[];}catch(e){return HP.left||[];}}
function hpLeftAdd(l){hpLeftSave(HelperCore.leftOver([{left:hpLeft()},{left:l}]));}
function hpLeftSave(l){HP.left=l;try{l.length?localStorage.setItem(hpLeftKey(),JSON.stringify(l)):localStorage.removeItem(hpLeftKey());}catch(e){}}
const hpLeftRow=(x,n)=>`<div class="hp-dish"><div class="row"><span class="grow"><b>${esc(x.name)}</b>${x.section&&x.section!==x.name?` <span class="hint">${esc(x.section)}</span>`:""}</span>${n==null?"":`<button class="quiet" data-hp-leftdone="${n}" type="button" aria-label="Done with ${esc(x.name)}">Done</button>`}</div>
  ${x.printed?`<p>${esc(x.printed)}</p>`:""}${x.why?`<p class="hint">${esc(x.why)}</p>`:""}</div>`;
function helperLeftCard(){
  const l=hpLeft();if(!l.length||HP.rows)return "";
  return `<div class="card hp" id="hpLeftCard"><h2>${l.length} thing${l.length===1?"":"s"} on your menu could not be added</h2>
    <p class="hint">Add ${l.length===1?"it":"them"} yourself if you need ${l.length===1?"it":"them"}, then tap Done.</p>${l.map(hpLeftRow).join("")}</div>`;
}
/* A second restaurant usually sells the same food. */
function copyMenuCard(){
  const now=(membership()||{}).restaurantId,l=CD.places().filter(p=>p.id!==now&&p.role==="owner");
  if(menuItems().length||!l.length||HP.sources.length||HP.busy)return"";
  return `<div class="card"><h2>Use a menu you already have</h2><p class="hint">Dishes, prices, choices and photos are copied. After that each menu is changed on its own.</p>${l.map(p=>`<button class="btn btn-s btn-block" data-copy-menu="${esc(p.id)}" type="button">Copy from ${esc(p.name)}</button>`).join("")}</div>`;
}
function helperMenuCard(){
  const site=knownSite();
  if(HP.rows)return helperReview();
  return copyMenuCard()+helperLeftCard()+`<div class="card hp"><h2>Fill my menu for me</h2>
    <p class="hint">From photos, a PDF or your website.</p>
    ${HP.sources.map((s,i)=>`<div class="hp-src"><span class="grow"><b>${esc(s.label)}</b><br><span class="hint">${s.items.length} dishes read${(s.left||[]).length?`. ${s.left.length} thing${s.left.length===1?"":"s"} did not fit`:""}</span></span><button class="quiet" data-hp-drop="${i}" type="button">Remove</button></div>`).join("")}
    ${hpErr()}${hpBusy()}
    <div class="field"><label for="hpLabel">These photos show</label><select id="hpLabel">${["Paper menu","DoorDash screenshots","Uber Eats screenshots","Skip screenshots","Other"].map(l=>`<option ${HP.label===l?"selected":""}>${l}</option>`).join("")}</select></div>
    <label class="btn btn-s btn-block ${HP.busy?"is-off":""}" for="hpFiles">${icon("plus")}Add photos or a PDF</label><input id="hpFiles" type="file" accept="image/*,application/pdf" multiple hidden ${HP.busy?"disabled":""}>
    <div class="field"><label for="hpSite">Your website</label><input id="hpSite" type="url" inputmode="url" value="${esc(site)}" placeholder="yourrestaurant.ca"></div>
    <button class="btn btn-s btn-block" id="hpSiteBtn" type="button" ${HP.busy?"disabled":""}>Read my website</button>
    ${HP.sources.length?`<button class="btn btn-p btn-block" id="hpReviewBtn" type="button" ${HP.busy?"disabled":""}>Check the dishes</button>`:""}</div>`;
}
function helperReview(){
  const rows=HP.rows,left=HelperCore.leftOver(HP.sources,rows),wait=HelperCore.waiting(rows),kept=rows.filter(r=>r.keep),asks=rows.filter(r=>r.asks&&r.keep&&r.picked==null);
  const price=r=>r.sizes.length>1?r.sizes.map(z=>esc(z.name)+" "+(z.cents==null?"?":money(z.cents))).join(" · "):"";
  const row=(r,i)=>{const n=rows.indexOf(r);return `<div class="hp-dish ${!r.keep?"is-out":HelperCore.waiting([r]).length?"is-ask":""}">
      <div class="row">${r.photo?`<img class="thumb" src="${esc(r.photo)}" alt="Photo for ${esc(r.name)}" referrerpolicy="no-referrer">`:""}<span class="grow"><b>${esc(r.name)}</b>${r.description?`<br><span class="hint">${esc(r.description)}</span>`:""}</span>
        <button class="quiet" data-hp-keep="${n}" type="button">${r.keep?"Leave out":"Add it"}</button></div>
      ${r.keep&&r.asks?`<p class="hint">The prices differ. Which one here?</p><div class="hp-picks">${r.choices.map((c,k)=>`<button class="btn btn-s ${r.picked===k?"on":""}" data-hp-pick="${n}:${k}" type="button" aria-pressed="${r.picked===k}"><b>${c.item.sizes&&c.item.sizes.length>1?"from ":""}${money(c.item.cents)}</b><span>${esc(c.from.join(", "))}</span></button>`).join("")}</div>`:""}
      ${r.keep&&!r.asks?r.sizes.length>1?`<p>${price(r)}</p>${r.ok?"":r.sizes.every(z=>z.cents>0)?`<button class="btn btn-s" data-hp-ok="${n}" type="button">These prices are right</button>`:`<p class="err">A size price could not be read. Leave this one out and add it yourself.</p>`}`
        :`<div class="row"><label class="hp-price">$ <input data-hp-price="${n}" type="text" inputmode="decimal" value="${r.cents?(r.cents/100).toFixed(2):""}" aria-label="Price of ${esc(r.name)}"></label>${r.ok?"":r.cents?`<button class="btn btn-s" data-hp-ok="${n}" type="button">Price is right</button>`:`<span class="err">Type the price</span>`}</div>`:""}
      ${r.photo&&r.keep?`<p class="hint">Photo from your website. <button class="quiet" data-hp-nophoto="${n}" type="button">Wrong photo, leave it out</button></p>`:""}
      ${r.twice?`<p class="hint">${esc(r.twice)} lists this name more than once at different prices, so we kept each one. Leave one out if it is a mistake.</p>`:""}
      ${r.odd?`<p class="hint">${r.layout==="half_and_half"?"Leave this out. After your pizzas are added, tap Half-and-half pizza on the Menu page.":"This one does not fit a normal dish."} ${r.keep?"It will be added as a simple dish.":"It is left out for now."}</p>`:r.note?`<p class="hint">${esc(r.note)}</p>`:""}
      ${r.options.length?`<p class="hint">${r.options.map(o=>esc(o.name)+": "+o.choices.map(c=>esc(c.name)+(c.bySize?" +"+Object.values(c.bySize).map(money).join(" / "):c.cents?" +"+money(c.cents):"")).join(", ")).join("<br>")}</p>`:""}</div>`;};
  const need=rows.filter(r=>r.keep&&(HelperCore.waiting([r]).length||r.picked!=null)),rest_=rows.filter(r=>!need.includes(r)),secs=[...new Set(rest_.map(r=>r.section))];
  return `${logoAsk()}<div class="card hp"><h2>Check your menu</h2>
    <p>${kept.length} dishes. ${wait.length?`<b>${wait.length} need you.</b>`:"All prices are set."}${HP.had?` ${HP.had} more ${HP.had===1?"is":"are"} already on your menu.`:""}</p>${hpErr()}${hpBusy()}
    ${left.length?`<div class="note note-amber" id="hpLeftNote"><b>${left.length} thing${left.length===1?"":"s"} on this menu could not be added.</b> We keep the list on your Menu page.</div>${left.map(x=>hpLeftRow(x)).join("")}`:""}
    ${asks.length>1?`<button class="btn btn-s btn-block" id="hpLowest" type="button">Use the lowest price for all ${asks.length}</button><p class="hint">Delivery apps often show higher prices to cover their fee.</p>`:""}
    ${need.map(row).join("")}
    ${secs.map(s=>`<div class="menu-group">${esc(s)}</div>${rest_.filter(r=>r.section===s).map(row).join("")}`).join("")}
    <button class="btn btn-p btn-block" id="hpAddAll" type="button" ${HP.busy||wait.length||!kept.length?"disabled":""}>${wait.length?`Check ${wait.length} more first`:`Add ${kept.length} dishes to my menu`}</button>
    <button class="quiet" id="hpBack" type="button" ${HP.busy?"disabled":""}>Back to photos</button></div>`;
}
async function hpRun(label,fn){
  if(HP.busy)return;HP.busy=label;HP.error="";
  /* Keep what the owner already typed in the form below while the screen is drawn again. */
  const draw=()=>{const keep=S.step===2?["rName","rAddress","rPhone","rGst"].map(i=>[i,$(i)&&$(i).value]):[];render();keep.forEach(([i,v])=>{if(v!=null&&$(i))$(i).value=v;});};
  draw();
  try{await fn();}catch(e){HP.error=String(e&&e.message||e);}finally{HP.busy="";draw();}
}
/* Large phone photos are made smaller first: still readable, much faster to send. */
async function hpFile(file,most=2200){
  const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(",")[1]);r.onerror=()=>no(new Error("That file could not be read."));r.readAsDataURL(blob);});
  if(file.type==="application/pdf"){if(file.size>6e6)throw new Error("That PDF is too large. Take photos of the pages instead.");return{type:file.type,data:await b64(file)};}
  const url=URL.createObjectURL(file);
  try{const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error("That photo could not be read."));i.src=url;});
    const k=Math.min(1,most/Math.max(img.naturalWidth,img.naturalHeight)),cv=document.createElement("canvas");cv.width=Math.round(img.naturalWidth*k);cv.height=Math.round(img.naturalHeight*k);
    cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
    return{type:"image/jpeg",data:await b64(await new Promise(ok=>cv.toBlob(ok,"image/jpeg",.85)))};}finally{URL.revokeObjectURL(url);}
}
function hpSite(d){if(!d.readable)throw new Error((d.problem||"No menu found there.")+" Photos of your menu work best.");HP.sources=HP.sources.filter(s=>s.label!=="Website");hpAddSource("Website",d.items,d.left);}
/* The restaurant's website is kept with its details, so it is typed once and filled in everywhere after (Noor, Dec 31). */
function knownSite(){const f=hpFound();return HP.site||(cfg().shelf||{}).website||(f&&f.website)||"";}
async function keepSite(url){url=String(url||"").trim();if(!url||!rest()||(cfg().shelf||{}).website===url)return;try{await CD.updateRestaurantContent({shelf:{website:url.slice(0,250)}});}catch(e){/* it can be typed again */}}
/* MOZZA STICKS becomes Mozza Sticks. Short names that are all capitals on purpose, like BLT or TMAC, stay. */
const shouts=n=>{const w=String(n||"").match(/\p{L}+/gu)||[];return!/\p{Ll}/u.test(n)&&w.some(x=>x.length>4)||(!/\p{Ll}/u.test(n)&&w.length>1&&w.join("").length>6);};
const calmName=n=>!shouts(n)?n:String(n).toLowerCase().replace(/\p{L}[\p{L}'’]*/gu,(w,i)=>i&&/^(and|with|or|of|the|in|on|a|de|la|le|al|alla|con|e|n)$/.test(w)?w:w[0].toUpperCase()+w.slice(1)).replace(/\b(Bbq|Blt|Ny|Xl)\b/g,m=>m.toUpperCase());
function capsBanner(){const n=menuItems().filter(i=>shouts(i.name));if(!n.length)return"";
  return `<div class="banner banner-amber"><span><b>${n.length} ${n.length===1?"dish name is":"dish names are"} in capital letters.</b> ${esc(n[0].name)} would become ${esc(calmName(n[0].name))}.</span><span class="banner-acts"><button class="quiet" id="capsFix" type="button">Change ${n.length===1?"it":"them"}</button></span></div>`;}
async function fixCaps(){const b=$("capsFix");b.disabled=true;b.textContent="Changing…";let n=0;
  try{for(const i of menuItems().filter(i=>shouts(i.name))){await CD.upsertMenuItem({id:i.id,client_key:i.client_key,name:calmName(i.name),description:i.description||"",price_cents:i.price_cents,group_id:i.group_id,photo_url:i.photo_url||"",is_offer:!!i.is_offer,offer:i.offer||null,
    tags:i.tags||[],allergen_tags:i.allergen_tags||[],in_stock:!!i.in_stock,sort_order:i.sort_order||0},true);n++;}}
  catch(e){toast(plain(e));}
  await CD.syncNow().catch(()=>{});if(n)toast(n+(n===1?" name":" names")+" changed.");render();}
function hpAddSource(label,items,left){left=left||[];(items||[]).forEach(i=>{i.name=calmName(i.name);i.section=calmName(i.section);});
  /* "Windsor Street - Appetizers", "Windsor Street - Pasta": the same words in front of every section only fill the menu bar. */
  {const fronts={};new Set((items||[]).map(i=>i.section)).forEach(x=>{const m=/^(.{3,40}?) - (.{3,})$/.exec(x||"");if(m)fronts[m[1]]=(fronts[m[1]]||0)+1;});
   (items||[]).forEach(i=>{const m=/^(.{3,40}?) - (.{3,})$/.exec(i.section||"");if(m&&fronts[m[1]]>=3)i.section=m[2];});}const s=HP.sources.find(x=>x.label===label);if(s){s.items=s.items.concat(items);s.left=(s.left||[]).concat(left);}else HP.sources.push({label,items,left});}
function bindHelper(){
  const on=(id,fn)=>{const b=$(id);if(b)b.onclick=fn;},each=(k,fn)=>document.querySelectorAll(`[data-hp-${k}]`).forEach(b=>b.onclick=()=>fn(b.getAttribute("data-hp-"+k)));
  document.querySelectorAll("[data-copy-menu]").forEach(b=>b.onclick=async()=>{b.disabled=true;b.textContent="Copying…";
    try{const r=await CD.copyMenu(b.dataset.copyMenu);toast(r.dishes+" dishes copied. Check the prices.");}catch(e){toast(plain(e));}render();});
  on("hpFindBtn",()=>{HP.name=$("hpName").value.trim();HP.place=$("hpPlace").value.trim();if(HP.name.length<2){HP.error="Type your restaurant name first.";return render();}
    hpRun("Looking it up. This can take a minute.",async()=>{HP.matches=(await CD.setupHelper({kind:"find",name:HP.name,place:HP.place})).matches;});});
  each("yes",i=>{const m=HP.matches[+i];HP.found=m;HP.site=m.website||"";hpKeep();S.typeSelf=true;render();
    $("rName").value=m.name;if(m.address)$("rAddress").value=m.address;if(m.phone)$("rPhone").value=m.phone;
    toast("Filled in below. Check it, then save.");$("rName").scrollIntoView({block:"center",behavior:"smooth"});});
  if($("hpLabel"))$("hpLabel").onchange=e=>{HP.label=e.target.value;};
  if($("hpSite"))$("hpSite").oninput=e=>{HP.site=e.target.value;};
  if($("hpFiles"))$("hpFiles").onchange=e=>{const files=[...e.target.files],label=HP.label;if(!files.length)return;
    hpRun("Reading page 1 of "+files.length+". This can take a minute.",async()=>{const bad=[];
      for(let i=0;i<files.length;i++){HP.busy=`Reading page ${i+1} of ${files.length}. This can take a minute.`;render();
        try{const d=await CD.setupHelper({kind:"photo",files:[await hpFile(files[i])]});if(d.readable)hpAddSource(label,d.items,d.left);else bad.push(`Page ${i+1}: ${d.problem||"could not be read."}`);}
        catch(x){bad.push(`Page ${i+1}: ${x.message}`);if(/limit|resting|not switched|not available/i.test(x.message))break;}}
      if(bad.length)throw new Error(bad.join(" "));});};
  on("hpSiteBtn",()=>{const url=$("hpSite").value.trim();if(!url){HP.error="Type your website first.";return render();}HP.site=url;
    hpRun("Reading your website. This can take a minute or two. You can leave the app and come back.",async()=>{hpSite(await CD.setupHelper({kind:"site",url,place:(rest()||{}).address||""}));await keepSite(url);if(!cfg().logo_url)logoFind(url,true);});});
  /* A scan that was still running when the app was closed. */
  if(!HP.busy&&!HP.rows&&!HP.sources.length)try{const s=JSON.parse(localStorage.getItem("counterdoor-scan")||"null");
    if(s&&(Date.now()-s.at>3600000||s.who!==status().email))localStorage.removeItem("counterdoor-scan");
    else if(s){HP.site=s.url;hpRun("Picking up your website scan.",async()=>{hpSite(await CD.helperJob(s.id));await keepSite(s.url);});}}catch(e){}
  each("drop",i=>{HP.sources.splice(+i,1);render();});
  on("hpReviewBtn",()=>{const have=new Set(menuItems().map(i=>HelperCore.keyOf(i.name)));const names=new Set(menuItems().map(i=>i.name.toLowerCase()));const all=HelperCore.merge(HP.sources);HP.rows=all.filter(r=>r.twice?!names.has(r.name.toLowerCase()):!have.has(r.key));HP.had=all.length-HP.rows.length;HP.error=HP.rows.length?"":"Every dish we read is already on your menu.";
    if(!HP.rows.length){HP.rows=null;const left=HelperCore.leftOver(HP.sources);if(left.length){hpLeftAdd(left);HP.sources.forEach(s=>{s.left=[];});}}render();});
  on("hpBack",()=>{HP.rows=null;HP.error="";render();});
  each("keep",i=>{const r=HP.rows[+i];r.keep=!r.keep;render();});
  each("leftdone",i=>{const l=hpLeft();l.splice(+i,1);hpLeftSave(l);render();});
  each("nophoto",i=>{HP.rows[+i].photo="";render();});
  each("ok",i=>{HP.rows[+i].ok=true;render();});
  each("pick",v=>{const[i,k]=v.split(":").map(Number);HelperCore.pick(HP.rows[i],k);render();});
  on("hpLowest",()=>{HP.rows.forEach(r=>{if(r.keep&&r.asks&&r.picked==null)HelperCore.pick(r,0);});render();});
  document.querySelectorAll("[data-hp-price]").forEach(b=>b.onchange=()=>{const r=HP.rows[+b.dataset.hpPrice],c=strictMoneyCents(b.value);r.cents=c>0?c:null;r.ok=c>0;render();});
  on("hpAddAll",()=>hpRun("Adding your dishes",async()=>{
    const todo=HP.rows.filter(r=>r.keep),left=HelperCore.leftOver(HP.sources,HP.rows),groups=new Map(menuGroups().map(g=>[g.name.toLowerCase(),g.id]));let n=0,order=menuItems().length;const total=todo.length,bad=[];let noPhoto=0;
    try{for(const r of todo){
      HP.busy=`Adding ${n+1} of ${total}`;const el=document.querySelector(".hp-busy");if(el)el.lastChild.textContent=HP.busy;
      try{const g=r.section.toLowerCase();
      if(!groups.has(g)){const out=await CD.upsertMenuGroup({name:r.section,sort_order:groups.size,layout:r.kind==="drinks"?"compact":"no_photo"},true);groups.set(g,out.id);}
      const d=HelperCore.toDish(r);
      /* A photo that cannot be copied never stops a dish. */
      let photo="";if(r.photo)try{photo=await CD.uploadImage(await cropSquare(await CD.copyPhoto(r.photo,HP.site.startsWith("http")?HP.site:"https://"+HP.site),1),"item");}catch(e){noPhoto++;}
      await CD.upsertMenuItem({client_key:menuCode(d.name),group_id:groups.get(g),name:d.name,description:d.description,price_cents:d.cents,photo_url:photo,is_offer:false,options:d.options,offer:{},tags:[],allergen_tags:[],in_stock:true,sort_order:order++},true);
      n++;HP.rows=HP.rows.filter(x=>x!==r);
      /* The menu said no to this one dish: go on with the rest. Without internet or a sign-in, stop and keep what is left. */
      }catch(e){if(!e||e.status!==400)throw e;bad.push(r);}}}
    finally{await CD.syncNow();}
    hpLeftAdd(left);HP.sources.forEach(s=>{s.left=[];});
    if(bad.length){HP.rows=bad;throw new Error(`${n} dishes added. ${bad.length} could not be added: ${bad.map(r=>r.name).join(", ")}. Leave them out here and add them yourself below.`);}
    HP.rows=null;HP.sources=[];S.notice=`${n} dishes added.${left.length?` ${left.length} thing${left.length===1?"":"s"} could not be. See the list below.`:""}${noPhoto?` ${noPhoto} photo${noPhoto===1?"":"s"} could not be copied.`:""} Look through them below. Add allergy details and photos any time.`;}));
}

/* ---------- match my photos ----------
   The owner picks photos they already have (their Instagram, their phone). AI says which dish each one shows, and the owner
   checks every match. A dish that already has a photo is only changed when the owner picks it. */
const PM={rows:null,busy:"",error:""};
function photoMatchSheet(){
  const items=menuItems(),row=(r,i)=>`<div class="hp-dish ${r.item||r.skip?"":"is-ask"}"><div class="row"><img class="thumb" src="${esc(r.src)}" alt="Photo ${i+1}" referrerpolicy="no-referrer"><div class="grow"><label for="pm${i}">${r.item&&!r.sure?"Check this one":r.item?"This looks like":"Which dish is this?"}</label>
    <select id="pm${i}" data-pm="${i}"><option value="">Do not use this photo</option>${items.map(x=>`<option value="${esc(x.id)}" ${x.id===r.item?"selected":""}>${esc(x.name)}${x.photo_url?" (replaces its photo)":""}</option>`).join("")}</select></div></div></div>`;
  const n=PM.rows?PM.rows.filter(r=>r.item).length:0;
  openSheet(`<h2>Match my photos</h2><p class="sub">Save your food photos from Instagram or your phone, then pick them all here. AI matches each one to a dish, and you check.</p>
    ${PM.error?`<div class="note note-err" role="alert">${esc(PM.error)}</div>`:""}${PM.busy?`<p class="hp-busy" role="status"><i></i>${esc(PM.busy)}</p>`:""}
    ${PM.rows?PM.rows.map(row).join(""):""}
    ${PM.rows&&PM.rows.length?`<button class="btn btn-p btn-block" id="pmSave" type="button" ${PM.busy||!n?"disabled":""}>Add ${n} photo${n===1?"":"s"}</button>`:`<label class="btn btn-p btn-block ${PM.busy?"is-off":""}" for="pmFiles">${icon("plus")}Pick photos</label><input id="pmFiles" type="file" accept="image/*" multiple hidden ${PM.busy?"disabled":""}>
      <div class="field"><label for="pmSite">Or look on your website</label><input id="pmSite" type="url" inputmode="url" value="${esc(PM.site||knownSite())}" placeholder="yourrestaurant.ca"></div>
      <button class="btn btn-s btn-block" id="pmSiteBtn" type="button" ${PM.busy?"disabled":""}>Look for photos there</button>`}
    <button class="quiet btn-block" id="pmClose" type="button" ${PM.busy?"disabled":""}>Close</button>`,"side");
  const again=()=>{if(document.querySelector("#pmClose"))photoMatchSheet();};
  $("pmClose").onclick=()=>{(PM.rows||[]).forEach(r=>{if(r.file)URL.revokeObjectURL(r.src);});PM.rows=null;PM.error="";closeSheet();};
  document.querySelectorAll("[data-pm]").forEach(s=>s.onchange=()=>{const r=PM.rows[+s.dataset.pm];r.item=s.value;r.sure=true;r.skip=!s.value;
    if(s.value)PM.rows.forEach(x=>{if(x!==r&&x.item===s.value){x.item="";x.skip=false;}});again();});
  if($("pmSiteBtn"))$("pmSiteBtn").onclick=async()=>{const url=PM.site=$("pmSite").value.trim();PM.error="";if(!url){PM.error="Type your website first.";return again();}
    PM.busy="Looking at the photos on your website. This can take a minute.";again();const used=new Set();
    try{const d=await CD.setupHelper({kind:"webmatch",url,dishes:items.map(i=>i.name+(i.description?": "+i.description:""))});
      keepSite(url);
      if(!d.photos.length)PM.error="We could not find food photos on that website. Pick photos from your phone instead.";
      else PM.rows=d.photos.map(m=>{const it=m.dish>=0?items[m.dish]:null,ok=it&&!it.photo_url&&!used.has(it.id);if(ok)used.add(it.id);return{url:m.url,src:m.url,item:ok?it.id:"",sure:!!(ok&&m.sure),skip:false};});}
    catch(x){PM.error=String(x&&x.message||x);}
    PM.busy="";again();};
  if($("pmFiles"))$("pmFiles").onchange=async e=>{
    const files=[...e.target.files].slice(0,60);if(!files.length)return;PM.error="";PM.rows=[];
    const dishes=items.map(i=>i.name+(i.description?": "+i.description:"")),used=new Set();
    try{for(let i=0;i<files.length;i+=6){
      PM.busy=`Looking at photo ${i+1} of ${files.length}`;again();const part=files.slice(i,i+6),send=[];
      for(const f of part)send.push(await hpFile(f,1000));
      const d=await CD.setupHelper({kind:"match",files:send,dishes});
      part.forEach((f,k)=>{const m=d.photos[k]||{dish:-1},it=m.dish>=0?items[m.dish]:null,ok=it&&!it.photo_url&&!used.has(it.id);if(ok)used.add(it.id);
        PM.rows.push({file:f,src:URL.createObjectURL(f),item:ok?it.id:"",sure:!!(ok&&m.sure),skip:false});});}}
    catch(x){PM.error=String(x&&x.message||x);if(!PM.rows.length)PM.rows=null;}
    PM.busy="";again();};
  if($("pmSave"))$("pmSave").onclick=async()=>{
    const todo=PM.rows.filter(r=>r.item);let done=0;PM.error="";
    try{for(const r of todo){PM.busy=`Adding ${done+1} of ${todo.length}`;again();const i=menuItems().find(x=>x.id===r.item);if(!i)continue;
      const url=await CD.uploadImage(await cropSquare(r.file||await CD.copyPhoto(r.url,/^https?:/i.test(PM.site)?PM.site:"https://"+PM.site),1),"item");
      await CD.upsertMenuItem({id:i.id,client_key:i.client_key,group_id:i.group_id,name:i.name,description:i.description||"",price_cents:i.price_cents,photo_url:url,is_offer:!!i.is_offer,offer:i.offer||{},tags:i.tags||[],allergen_tags:i.allergen_tags||[],in_stock:i.in_stock!==false,sort_order:i.sort_order||0},true);
      done++;r.saved=true;}}
    catch(x){PM.error=`${done} added. `+String(x&&x.message||x);}
    PM.busy="";await CD.syncNow().catch(()=>{});PM.rows=PM.rows.filter(r=>!r.saved);
    if(PM.error){again();return;}PM.rows=null;closeSheet();toast(`${done} photo${done===1?"":"s"} added.`);render();};
}
