const $=id=>document.getElementById(id);
let leads=[],running=false,stopRequested=false;
const HEADERS=["Company Name","Contact Person","Phone","Email","City","Website","Discovery Source","Source URL","Contact Page","Keyword","Data Quality","Captured At"];
const FIELDS=["company","contactPerson","phone","email","city","website","source","sourceUrl","contactPage","keyword","quality","capturedAt"];
async function load(){const d=await chrome.storage.local.get({leads:[]});leads=d.leads;render(0);}
function esc(v){return String(v||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function key(l){return (l.website||"").toLowerCase().replace(/^www\./,"")||String(l.phone||"").replace(/\D/g,"")||String(l.email||"").toLowerCase()||String(l.company||"").toLowerCase().replace(/\W/g,"");}
function render(last=0){$("total").textContent=leads.length;$("verified").textContent=leads.filter(x=>x.phone||x.email).length;$("last").textContent=last;const q=$("filter").value.toLowerCase();const arr=leads.filter(x=>(x.company+" "+x.city+" "+x.phone+" "+x.email).toLowerCase().includes(q));$("leads").innerHTML=arr.length?arr.slice(-30).reverse().map(l=>`<div class="lead"><strong>${esc(l.company)}</strong><small>${esc(l.city)} · ${esc(l.phone||"No phone")} · ${esc(l.email||"No email")}<br>${esc(l.website||"No website")} · ${esc(l.quality)}</small></div>`).join(""):'<p class="empty">No matching leads.</p>';}
function progress(stage,pct,msg){$("stage").textContent=stage;$("percent").textContent=pct+"%";$("barFill").style.width=pct+"%";$("status").textContent=msg;}
function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
function rxEscape(s){return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
async function fetchTimeout(url,opts={},ms=12000){const c=new AbortController();const t=setTimeout(()=>c.abort(),ms);try{return await fetch(url,{...opts,signal:c.signal});}finally{clearTimeout(t);}}
async function osmSearch(keyword,place){
  const safePlace=place.split(",")[0].replace(/["\\]/g," ").trim(),terms=keyword.toLowerCase().split(/\s+/).filter(x=>x.length>2);
  const stop=new Set(["manufacturer","manufacturers","company","companies","business","businesses","energy","services","service","limited","private","pvt"]);
  const main=terms.find(x=>!stop.has(x))||terms[0]||keyword;
  const pat=rxEscape(main);
  const q=`[out:json][timeout:35];area["name"~"${safePlace}",i]["boundary"="administrative"]->.a;(nwr["name"~"${pat}",i](area.a);nwr["brand"~"${pat}",i](area.a);nwr["operator"~"${pat}",i](area.a););out center tags 120;`;
  let r=await fetchTimeout("https://overpass-api.de/api/interpreter",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded;charset=UTF-8"},body:"data="+encodeURIComponent(q)},45000);
  if(!r.ok)throw new Error("OpenStreetMap search returned HTTP "+r.status+". Try again later or use Google Places API in Settings.");
  const j=await r.json();return (j.elements||[]).map(e=>{const t=e.tags||{};return {company:t.name||t.brand||t.operator||"",contactPerson:"",phone:t["contact:phone"]||t.phone||"",email:t["contact:email"]||t.email||"",city:t["addr:city"]||place,website:t.website||t["contact:website"]||"",source:"OpenStreetMap",sourceUrl:`https://www.openstreetmap.org/${e.type}/${e.id}`,osmId:e.type+"/"+e.id,quality:"OSM listing – contact not yet checked",capturedAt:new Date().toISOString()};}).filter(x=>x.company);
}
async function googleSearch(keyword,place,keyValue){
  const r=await fetchTimeout("https://places.googleapis.com/v1/places:searchText",{method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":keyValue,"X-Goog-FieldMask":"places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.internationalPhoneNumber,places.googleMapsUri"},body:JSON.stringify({textQuery:keyword+" in "+place,pageSize:20})},20000);
  if(!r.ok)throw new Error("Google Places returned HTTP "+r.status+". Check API key, Places API enablement and billing.");
  const j=await r.json();return (j.places||[]).map(p=>({company:p.displayName?.text||"",contactPerson:"",phone:p.nationalPhoneNumber||p.internationalPhoneNumber||"",email:"",city:place,website:p.websiteUri||"",source:"Google Places",sourceUrl:p.googleMapsUri||"",quality:"Google Places listing",capturedAt:new Date().toISOString()})).filter(x=>x.company);
}
async function enrichOne(lead){
  if(!lead.website)return lead;
  let url=lead.website.trim();if(!/^https?:\/\//i.test(url))url="https://"+url;
  try{
    const root=new URL(url);if(!/^https?:$/.test(root.protocol))return lead;
    const pages=[root.href];
    try{const r=await fetchTimeout(root.href,{},8000);if(r.ok){const html=await r.text();const doc=new DOMParser().parseFromString(html,"text/html");const text=(doc.body?.innerText||doc.body?.textContent||"").slice(0,180000);const emails=[...text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map(m=>m[0].toLowerCase());const phones=[...text.matchAll(/(?:\+?\d[\d\s().-]{7,}\d)/g)].map(m=>m[0].replace(/\s+/g," ").trim()).filter(x=>{let n=x.replace(/\D/g,"").length;return n>=8&&n<=15;});lead.email=lead.email||emails[0]||"";lead.phone=lead.phone||phones[0]||"";const contact=[...doc.querySelectorAll("a[href]")].map(a=>({href:a.href,label:(a.innerText||a.textContent||"").trim()})).filter(a=>{try{return new URL(a.href).origin===root.origin&&/contact|about|reach-us|get-in-touch/i.test(a.href+" "+a.label)}catch{return false}});if(contact[0])pages.push(contact[0].href);lead.contactPage=pages[1]||"";lead.quality=lead.phone||lead.email?"Website contact found – verify":"Website checked – no public contact detected";}}
    catch(e){lead.quality="Website could not be reached";return lead;}
    if(pages[1]&&(!lead.phone||!lead.email)){try{await sleep(250);const r=await fetchTimeout(pages[1],{},7000);if(r.ok){const doc=new DOMParser().parseFromString(await r.text(),"text/html");const text=(doc.body?.innerText||doc.body?.textContent||"").slice(0,100000);const emails=[...text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map(m=>m[0].toLowerCase());const phones=[...text.matchAll(/(?:\+?\d[\d\s().-]{7,}\d)/g)].map(m=>m[0].replace(/\s+/g," ").trim()).filter(x=>{let n=x.replace(/\D/g,"").length;return n>=8&&n<=15;});lead.email=lead.email||emails[0]||"";lead.phone=lead.phone||phones[0]||"";if(lead.phone||lead.email)lead.quality="Contact details found on public website";}}catch{}}
  }catch(e){lead.quality="Invalid website URL";}
  return lead;
}
async function run(){
  if(running)return;const keyword=$("keyword").value.trim(),place=$("location").value.trim();if(!keyword||!place){progress("Missing input",0,"Enter both keyword and location.");return;}
  running=true;stopRequested=false;$("start").disabled=true;$("stop").hidden=false;let found=[];
  try{
    progress("Discovering businesses",8,"Searching OpenStreetMap business records…");
    const osm=await osmSearch(keyword,place);found.push(...osm);
    const cfg=await chrome.storage.local.get({googleKey:""});
    if(cfg.googleKey){progress("Google Places search",22,"Searching Google Places as an additional source…");try{found.push(...await googleSearch(keyword,place,cfg.googleKey));}catch(e){progress("Google API skipped",25,e.message);await sleep(1200);}}
    const map=new Map();for(const l of found){const k=key(l);if(k&&!map.has(k))map.set(k,l);}found=[...map.values()];
    if(!found.length)throw new Error("No matching business records were found. OpenStreetMap coverage for this keyword/location may be limited. Try a broader keyword or add Google Places API in Settings.");
    progress("Researching public websites",35,`Found ${found.length} businesses. Checking public company websites…`);
    let enriched=[];for(let i=0;i<found.length;i++){if(stopRequested)break;enriched.push(await enrichOne(found[i]));const pct=35+Math.round((i+1)/found.length*55);progress("Researching public websites",pct,`Checked ${i+1} of ${found.length} websites…`);await chrome.storage.local.set({leadFinderV3Draft:enriched});}
    const old=(await chrome.storage.local.get({leads:[]})).leads;const seen=new Set(old.map(key));let added=0;
    for(const l of enriched){const k=key(l);if(!k||seen.has(k))continue;seen.add(k);old.push(l);added++;}
    leads=old;await chrome.storage.local.set({leads,leadFinderV3Draft:[]});render(added);
    progress("Completed",100,`Finished. ${added} new leads saved; ${enriched.length-added} duplicates skipped. Export your Excel file below.`);
  }catch(e){progress("Search stopped / error",0,e.message||"Unknown error.");}
  finally{running=false;$("start").disabled=false;$("stop").hidden=true;}
}
$("start").addEventListener("click",run);
$("stop").addEventListener("click",()=>{stopRequested=true;$("status").textContent="Stopping after the current website…";});
$("export").addEventListener("click",()=>{if(!leads.length){progress("No leads",0,"No saved leads to export.");return;}const rows=[HEADERS,...leads.map(l=>FIELDS.map(k=>l[k]||""))];const bytes=XLSXMini.make(rows);const blob=new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});const url=URL.createObjectURL(blob);chrome.downloads.download({url,filename:"lead-finder-v3-leads.xlsx",saveAs:true});});
$("clear").addEventListener("click",async()=>{if(!confirm("Delete all saved leads?"))return;leads=[];await chrome.storage.local.set({leads});render(0);});
$("filter").addEventListener("input",()=>render(0));
$("settingsBtn").addEventListener("click",()=>chrome.tabs.create({url:chrome.runtime.getURL("options.html")}));
load();