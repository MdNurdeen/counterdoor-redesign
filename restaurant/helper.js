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
      return{key:r.key,name:r.item.name,description:r.item.description||"",section:r.item.section,kind:r.item.kind,layout:r.item.layout,note:r.item.note||"",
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
      choices:o.choices.map(c=>({name:c.name,price_cents:c.cents||0,in_stock:true}))}));
    /* The order lists choices by name: no commas inside one, and no name twice on a dish. */
    const used=new Set();groups.forEach(g=>g.choices.forEach(c=>{c.name=c.name.trim().replace(/\s*,\s*/g," / ").slice(0,80);if(used.has(c.name.toLowerCase()))c.name=(g.name.replace(/,/g,"")+": "+c.name).slice(0,80);used.add(c.name.toLowerCase());}));
    return{name:row.name,description:row.description,cents,options:groups};
  }
  const waiting=rows=>rows.filter(r=>r.keep&&(!r.ok||!(r.cents>0)));
  return{keyOf,merge,pick,toDish,waiting};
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
    <p class="hint">Type the name and town. We look up the address, phone, hours and website, and you check them.</p>
    <div class="grid2 stack"><div class="field"><label for="hpName">Restaurant name</label><input id="hpName" type="text" value="${esc(HP.name||"")}" placeholder="e.g. Punjabi Kitchen"></div>
      <div class="field"><label for="hpPlace">Town or address</label><input id="hpPlace" type="text" value="${esc(HP.place||"")}" placeholder="e.g. Halifax"></div></div>
    ${hpErr()}${hpBusy()}
    <button class="btn btn-p btn-block" id="hpFindBtn" type="button" ${HP.busy?"disabled":""}>${m?"Search again":"Find it"}</button>
    ${m?m.length?`<h3>Is this you?</h3>`+m.map((x,i)=>`<div class="hp-match"><b>${esc(x.name)}</b><span>${esc(x.address||"Address not found")}</span><span>${esc(x.phone||"Phone not found")}</span>
      <button class="btn btn-s" data-hp-yes="${i}" type="button">Yes, this is mine</button></div>`).join("")
      :`<p class="hint">Nothing found. Check the spelling, or fill in the form below.</p>`:""}</div>`;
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
function helperMenuCard(){
  const f=hpFound(),site=HP.site||(f&&f.website)||"";
  if(HP.rows)return helperReview();
  return `<div class="card hp"><h2>Fill my menu for me</h2>
    <p class="hint">Add photos of your paper menu, a PDF, or your website. Add more than one and we compare the prices.</p>
    ${HP.sources.map((s,i)=>`<div class="hp-src"><span class="grow"><b>${esc(s.label)}</b><br><span class="hint">${s.items.length} dishes read</span></span><button class="quiet" data-hp-drop="${i}" type="button">Remove</button></div>`).join("")}
    ${hpErr()}${hpBusy()}
    <div class="field"><label for="hpLabel">These photos show</label><select id="hpLabel">${["Paper menu","DoorDash screenshots","Uber Eats screenshots","Skip screenshots","Other"].map(l=>`<option ${HP.label===l?"selected":""}>${l}</option>`).join("")}</select></div>
    <label class="btn btn-s btn-block ${HP.busy?"is-off":""}" for="hpFiles">${icon("plus")}Add photos or a PDF</label><input id="hpFiles" type="file" accept="image/*,application/pdf" multiple hidden ${HP.busy?"disabled":""}>
    <div class="field"><label for="hpSite">Your website</label><input id="hpSite" type="url" inputmode="url" value="${esc(site)}" placeholder="yourrestaurant.ca"></div>
    <button class="btn btn-s btn-block" id="hpSiteBtn" type="button" ${HP.busy?"disabled":""}>Read my website</button>
    ${HP.sources.length?`<button class="btn btn-p btn-block" id="hpReviewBtn" type="button" ${HP.busy?"disabled":""}>Check the dishes</button>`:""}</div>`;
}
function helperReview(){
  const rows=HP.rows,wait=HelperCore.waiting(rows),kept=rows.filter(r=>r.keep),asks=rows.filter(r=>r.asks&&r.keep&&r.picked==null);
  const price=r=>r.sizes.length>1?r.sizes.map(z=>esc(z.name)+" "+(z.cents==null?"?":money(z.cents))).join(" · "):"";
  const row=(r,i)=>{const n=rows.indexOf(r);return `<div class="hp-dish ${!r.keep?"is-out":HelperCore.waiting([r]).length?"is-ask":""}">
      <div class="row"><span class="grow"><b>${esc(r.name)}</b>${r.description?`<br><span class="hint">${esc(r.description)}</span>`:""}</span>
        <button class="quiet" data-hp-keep="${n}" type="button">${r.keep?"Leave out":"Add it"}</button></div>
      ${r.keep&&r.asks?`<p class="hint">The prices differ. Which one here?</p><div class="hp-picks">${r.choices.map((c,k)=>`<button class="btn btn-s ${r.picked===k?"on":""}" data-hp-pick="${n}:${k}" type="button" aria-pressed="${r.picked===k}"><b>${c.item.sizes&&c.item.sizes.length>1?"from ":""}${money(c.item.cents)}</b><span>${esc(c.from.join(", "))}</span></button>`).join("")}</div>`:""}
      ${r.keep&&!r.asks?r.sizes.length>1?`<p>${price(r)}</p>${r.ok?"":r.sizes.every(z=>z.cents>0)?`<button class="btn btn-s" data-hp-ok="${n}" type="button">These prices are right</button>`:`<p class="err">A size price could not be read. Leave this one out and add it yourself.</p>`}`
        :`<div class="row"><label class="hp-price">$ <input data-hp-price="${n}" type="text" inputmode="decimal" value="${r.cents?(r.cents/100).toFixed(2):""}" aria-label="Price of ${esc(r.name)}"></label>${r.ok?"":r.cents?`<button class="btn btn-s" data-hp-ok="${n}" type="button">Price is right</button>`:`<span class="err">Type the price</span>`}</div>`:""}
      ${r.twice?`<p class="hint">${esc(r.twice)} lists this name more than once at different prices, so we kept each one. Leave one out if it is a mistake.</p>`:""}
      ${r.odd?`<p class="hint">${r.layout==="half_and_half"?"Leave this out. After your pizzas are added, tap Half-and-half pizza on the Menu page.":"This one does not fit a normal dish."} ${r.keep?"It will be added as a simple dish.":"It is left out for now."}</p>`:r.note?`<p class="hint">${esc(r.note)}</p>`:""}
      ${r.options.length?`<p class="hint">${r.options.map(o=>esc(o.name)+": "+o.choices.map(c=>esc(c.name)+(c.cents?" +"+money(c.cents):"")).join(", ")).join("<br>")}</p>`:""}</div>`;};
  const need=rows.filter(r=>r.keep&&(HelperCore.waiting([r]).length||r.picked!=null)),rest_=rows.filter(r=>!need.includes(r)),secs=[...new Set(rest_.map(r=>r.section))];
  return `<div class="card hp"><h2>Check your menu</h2>
    <p>${kept.length} dishes. ${wait.length?`<b>${wait.length} need you.</b>`:"All prices are set."}</p>${hpErr()}${hpBusy()}
    ${asks.length>1?`<button class="btn btn-s btn-block" id="hpLowest" type="button">Use the lowest price for all ${asks.length}</button><p class="hint">Delivery apps often show higher prices to cover their fee.</p>`:""}
    ${need.map(row).join("")}
    ${secs.map(s=>`<div class="menu-group">${esc(s)}</div>${rest_.filter(r=>r.section===s).map(row).join("")}`).join("")}
    <button class="btn btn-p btn-block" id="hpAddAll" type="button" ${HP.busy||wait.length||!kept.length?"disabled":""}>${wait.length?`Check ${wait.length} more first`:`Add ${kept.length} dishes to my menu`}</button>
    <button class="quiet" id="hpBack" type="button" ${HP.busy?"disabled":""}>Back to photos</button></div>`;
}
async function hpRun(label,fn){
  if(HP.busy)return;HP.busy=label;HP.error="";
  /* Keep what the owner already typed in the form below while the screen is drawn again. */
  const draw=()=>{const keep=S.step===2?["rName","rAddress","rPhone","rLogo","rGst"].map(i=>[i,$(i)&&$(i).value]):[];render();keep.forEach(([i,v])=>{if(v!=null&&$(i))$(i).value=v;});};
  draw();
  try{await fn();}catch(e){HP.error=String(e&&e.message||e);}finally{HP.busy="";draw();}
}
/* Large phone photos are made smaller first: still readable, much faster to send. */
async function hpFile(file){
  const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(",")[1]);r.onerror=()=>no(new Error("That file could not be read."));r.readAsDataURL(blob);});
  if(file.type==="application/pdf"){if(file.size>6e6)throw new Error("That PDF is too large. Take photos of the pages instead.");return{type:file.type,data:await b64(file)};}
  const url=URL.createObjectURL(file);
  try{const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error("That photo could not be read."));i.src=url;});
    const k=Math.min(1,2200/Math.max(img.naturalWidth,img.naturalHeight)),cv=document.createElement("canvas");cv.width=Math.round(img.naturalWidth*k);cv.height=Math.round(img.naturalHeight*k);
    cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
    return{type:"image/jpeg",data:await b64(await new Promise(ok=>cv.toBlob(ok,"image/jpeg",.85)))};}finally{URL.revokeObjectURL(url);}
}
function hpAddSource(label,items){const s=HP.sources.find(x=>x.label===label);if(s)s.items=s.items.concat(items);else HP.sources.push({label,items});}
function bindHelper(){
  const on=(id,fn)=>{const b=$(id);if(b)b.onclick=fn;},each=(k,fn)=>document.querySelectorAll(`[data-hp-${k}]`).forEach(b=>b.onclick=()=>fn(b.getAttribute("data-hp-"+k)));
  on("hpFindBtn",()=>{HP.name=$("hpName").value.trim();HP.place=$("hpPlace").value.trim();if(HP.name.length<2){HP.error="Type your restaurant name first.";return render();}
    hpRun("Looking it up. This can take a minute.",async()=>{HP.matches=(await CD.setupHelper({kind:"find",name:HP.name,place:HP.place})).matches;});});
  each("yes",i=>{const m=HP.matches[+i];HP.found=m;HP.site=m.website||"";hpKeep();
    $("rName").value=m.name;if(m.address)$("rAddress").value=m.address;if(m.phone)$("rPhone").value=m.phone;
    toast("Filled in below. Check it, then save.");$("rName").scrollIntoView({block:"center",behavior:"smooth"});});
  if($("hpLabel"))$("hpLabel").onchange=e=>{HP.label=e.target.value;};
  if($("hpSite"))$("hpSite").oninput=e=>{HP.site=e.target.value;};
  if($("hpFiles"))$("hpFiles").onchange=e=>{const files=[...e.target.files],label=HP.label;if(!files.length)return;
    hpRun("Reading page 1 of "+files.length+". This can take a minute.",async()=>{const bad=[];
      for(let i=0;i<files.length;i++){HP.busy=`Reading page ${i+1} of ${files.length}. This can take a minute.`;render();
        try{const d=await CD.setupHelper({kind:"photo",files:[await hpFile(files[i])]});if(d.readable)hpAddSource(label,d.items);else bad.push(`Page ${i+1}: ${d.problem||"could not be read."}`);}
        catch(x){bad.push(`Page ${i+1}: ${x.message}`);if(/limit|resting|not switched|not available/i.test(x.message))break;}}
      if(bad.length)throw new Error(bad.join(" "));});};
  on("hpSiteBtn",()=>{const url=$("hpSite").value.trim();if(!url){HP.error="Type your website first.";return render();}HP.site=url;
    hpRun("Reading your website. This can take a minute or two.",async()=>{const d=await CD.setupHelper({kind:"site",url,place:(rest()||{}).address||""});
      if(!d.readable)throw new Error((d.problem||"No menu found there.")+" Photos of your menu work best.");HP.sources=HP.sources.filter(s=>s.label!=="Website");hpAddSource("Website",d.items);});});
  each("drop",i=>{HP.sources.splice(+i,1);render();});
  on("hpReviewBtn",()=>{const have=new Set(menuItems().map(i=>HelperCore.keyOf(i.name)));const names=new Set(menuItems().map(i=>i.name.toLowerCase()));HP.rows=HelperCore.merge(HP.sources).filter(r=>r.twice?!names.has(r.name.toLowerCase()):!have.has(r.key));HP.error=HP.rows.length?"":"Every dish we read is already on your menu.";if(!HP.rows.length)HP.rows=null;render();});
  on("hpBack",()=>{HP.rows=null;HP.error="";render();});
  each("keep",i=>{const r=HP.rows[+i];r.keep=!r.keep;render();});
  each("ok",i=>{HP.rows[+i].ok=true;render();});
  each("pick",v=>{const[i,k]=v.split(":").map(Number);HelperCore.pick(HP.rows[i],k);render();});
  on("hpLowest",()=>{HP.rows.forEach(r=>{if(r.keep&&r.asks&&r.picked==null)HelperCore.pick(r,0);});render();});
  document.querySelectorAll("[data-hp-price]").forEach(b=>b.onchange=()=>{const r=HP.rows[+b.dataset.hpPrice],c=strictMoneyCents(b.value);r.cents=c>0?c:null;r.ok=c>0;render();});
  on("hpAddAll",()=>hpRun("Adding your dishes",async()=>{
    const todo=HP.rows.filter(r=>r.keep),groups=new Map(menuGroups().map(g=>[g.name.toLowerCase(),g.id]));let n=0,order=menuItems().length;const total=todo.length,bad=[];
    try{for(const r of todo){
      HP.busy=`Adding ${n+1} of ${total}`;const el=document.querySelector(".hp-busy");if(el)el.lastChild.textContent=HP.busy;
      try{const g=r.section.toLowerCase();
      if(!groups.has(g)){const out=await CD.upsertMenuGroup({name:r.section,sort_order:groups.size,layout:r.kind==="drinks"?"compact":"no_photo"},true);groups.set(g,out.id);}
      const d=HelperCore.toDish(r);
      await CD.upsertMenuItem({client_key:menuCode(d.name),group_id:groups.get(g),name:d.name,description:d.description,price_cents:d.cents,photo_url:"",is_offer:false,options:d.options,offer:{},tags:[],allergen_tags:[],in_stock:true,sort_order:order++},true);
      n++;HP.rows=HP.rows.filter(x=>x!==r);
      /* The menu said no to this one dish: go on with the rest. Without internet or a sign-in, stop and keep what is left. */
      }catch(e){if(!e||e.status!==400)throw e;bad.push(r);}}}
    finally{await CD.syncNow();}
    if(bad.length){HP.rows=bad;throw new Error(`${n} dishes added. ${bad.length} could not be added: ${bad.map(r=>r.name).join(", ")}. Leave them out here and add them yourself below.`);}
    HP.rows=null;HP.sources=[];S.notice=`${n} dishes added. Look through them below. Add allergy details and photos any time.`;}));
}
