/* Bring customers to the ordering page: a poster, small cards for takeout bags, and a button for the restaurant's own website.
   Only shown once the page is open, so nobody prints a code that leads to a closed page. qr.js draws the code on the device. */
function qrSvg(text){
  const q=qrcode(0,"M");q.addData(text);q.make();const n=q.getModuleCount();let d="";
  for(let y=0;y<n;y++)for(let x=0,w;x<n;x+=w||1){w=0;while(x+w<n&&q.isDark(y,x+w))w++;if(w)d+=`M${x} ${y}h${w}v1h-${w}z`;}
  return `<svg class="qr" viewBox="-4 -4 ${n+8} ${n+8}" role="img" aria-label="Code that opens your ordering page" shape-rendering="crispEdges"><path fill="#fff" d="M-4-4h${n+8}v${n+8}h-${n+8}z"/><path fill="#000" d="${d}"/></svg>`;
}
const shareColour=()=>{const c=(cfg().colour_theme||{}).primary;return/^#[0-9a-fA-F]{6}$/.test(c)?c:"#166534";};
const shareWays=()=>{const c=cfg(),p=c.pickup_enabled!==false,d=c.delivery_enabled!==false;return p&&d?"Pickup and delivery":d?"Delivery":"Pickup";};
function websiteButton(){const col=shareColour();
  return `<a href="${esc(customerLink())}" style="display:inline-block;padding:14px 28px;border-radius:10px;background:${col};color:${onColour(col)};font:600 18px sans-serif;text-decoration:none">Order online</a>`;}
function shareCard(){
  if(!pageOpen())return"";const col=shareColour();
  return `<section class="bring"><h2>Bring customers here</h2>
    <div class="bring-row">${qrSvg(customerLink())}<div><p>Customers scan this with their phone camera and your page opens.</p>
      <div class="btn-row"><button class="btn btn-s" id="printPoster" type="button">Print a poster</button><button class="btn btn-s" id="printCards" type="button">Print bag cards</button></div></div></div>
    <h3>A button for your own website</h3>
    <p><span class="site-btn" style="background:${col};color:${onColour(col)}">Order online</span></p>
    <p class="hint">Copy the code and paste it into your website, or send it to the person who looks after your website. If they only need the link, use Copy above.</p>
    <button class="btn btn-s" id="copyButton" type="button">Copy button code</button></section>`;
}
async function printShare(cards){
  const r=rest()||{},logo=cfg().logo_url?photoSrc(cfg().logo_url):"",name=esc(r.name||"Restaurant"),link=customerLink(),col=shareColour();
  const pic=logo?`<img src="${esc(logo)}" alt="">`:"",short=esc(link.replace(/^https?:\/\//,""));
  $("printRoot").innerHTML=`<style>@page{size:letter;margin:${cards?10:14}mm}</style>`+(cards
    ?`<div class="cards">${`<div class="bag">${qrSvg(link)}<div><b>${name}</b><p>Order from us next time. Scan with your phone camera.</p></div></div>`.repeat(8)}</div>`
    :`<div class="poster" style="border-color:${col}">${pic}<h1>${name}</h1><p class="big">Order online</p>${qrSvg(link)}<p>Scan with your phone camera</p><p class="ways">${shareWays()}</p><p class="addr">${short}</p></div>`);
  /* A logo that does not load must not leave a broken picture on the poster. */
  const img=$("printRoot").querySelector("img");if(img)await Promise.race([img.decode(),new Promise((_,no)=>setTimeout(no,4000))]).catch(()=>img.remove());
  window.print();
}
function bindShare(){
  if(!$("printPoster"))return;
  $("printPoster").onclick=()=>printShare(false);$("printCards").onclick=()=>printShare(true);
  $("copyButton").onclick=async()=>{const code=websiteButton();
    try{await navigator.clipboard.writeText(code);toast("Button code copied.");}
    catch(e){openSheet(`<h2>Button code</h2><p>Press and hold the code to copy it.</p><textarea class="code" readonly rows="7">${esc(code)}</textarea>`);const t=document.querySelector("#sheet textarea");t.focus();t.select();}};
}
