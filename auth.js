import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let activeProfile = null;
let suppressAutoProfileLoad = false;
let liveChannel = null;
let chatDirectory = [];
let chatConversations = [];
let activeChatId = null;
let activeChatReply = null;
let activeChatMessages = [];
let locationWatchId = null;
let locationHeartbeat = null;
let lastKnownPosition = null;
const el = id => document.getElementById(id);
const roleName = role => ({admin:"Super Admin",sub_manager:"Sub-manager",agent:"Party Agent",candidate:"Party Candidate"}[role] || "Unknown role");
const setStatus = (message, error=false) => {
  const node=el("authStatus");
  if(node){node.textContent=message;node.style.color=error?"#b42318":"#526176";}
};
const escapeText = value => String(value ?? "");


let pollingUnitRegistryRows=[];
let selectedPollingUnitRecord=null;
const normalisePu=value=>String(value||"").trim().toLowerCase().replace(/\s+/g," ");
function pollingUnitMatches(row,unit){
 if(row.polling_unit_id&&row.polling_unit_id===unit.id)return true;
 const sameName=normalisePu(row.polling_unit_name)===normalisePu(unit.polling_unit_name);
 if(unit.polling_unit_code){
  return String(row.polling_unit_code||"").trim().toUpperCase()===String(unit.polling_unit_code).trim().toUpperCase()||(!row.polling_unit_code&&sameName);
 }
 return sameName&&!row.polling_unit_code;
}
function renderPollingUnitRegistry(){
 const host=el("puRegistryList");if(!host)return;
 const term=normalisePu(el("puRegistrySearch")?.value),lga=el("puRegistryLgaFilter")?.value||"";
 const rows=pollingUnitRegistryRows.filter(row=>(!lga||row.lga===lga)&&(!term||[row.polling_unit_name,row.polling_unit_code,row.ward,row.lga].some(v=>normalisePu(v).includes(term))));
 host.replaceChildren();
 if(!rows.length){host.append(makeText("p","pu-centre-muted",pollingUnitRegistryRows.length?"No polling units match this search.":"No polling units have been registered yet. An administrator can add the first record below."));return;}
 rows.forEach(unit=>{
  const card=document.createElement("article");card.className="pu-registry-card";
  const copy=document.createElement("div");
  copy.append(makeText("h4","",unit.polling_unit_name),makeText("p","",unit.lga+" LGA · "+unit.ward+" Ward"),makeText("p","",unit.polling_unit_code?"INEC code: "+unit.polling_unit_code:"INEC code not entered"));
  copy.append(makeText("span","pu-status "+(unit.verification_status==="checked"?"checked":""),unit.verification_status==="checked"?"Checked":"Unverified"));
  const open=document.createElement("button");open.type="button";open.textContent="Open record";open.addEventListener("click",()=>loadPollingUnitDetail(unit));
  card.append(copy,open);host.append(card);
 });
}
async function loadPollingUnitCentre(){
 const host=el("puRegistryList");if(!host)return;
 const admin=activeProfile?.role==="admin";
 if(el("puRegistryAdminPanel"))el("puRegistryAdminPanel").hidden=!admin;
 if(!activeProfile){
  selectedPollingUnitRecord=null;
  if(el("puSelectedDetail"))el("puSelectedDetail").replaceChildren(makeText("div","pu-detail-empty","Sign in to view polling-unit history."));
  if(el("puRegistryCount"))el("puRegistryCount").textContent="—";
  if(el("puRegistryAccess"))el("puRegistryAccess").textContent="Sign in to view the polling-unit register.";
  host.replaceChildren(makeText("p","pu-centre-muted","Sign in to load polling-unit records."));return;
 }
 if(el("puRegistryAccess"))el("puRegistryAccess").textContent=admin?"Administrator access: add and update directory records. All authenticated monitoring roles can read the register.":"Read-only directory access. Contact an administrator to add or correct a polling-unit record.";
 host.replaceChildren(makeText("p","pu-centre-muted","Loading polling-unit directory…"));
 const {data,error}=await supabase.from("polling_unit_registry").select("*").order("lga").order("ward").order("polling_unit_name").limit(2000);
 if(error){host.replaceChildren(makeText("p","pu-centre-muted","Could not load polling-unit directory: "+error.message));return;}
 pollingUnitRegistryRows=data||[];
 if(el("puRegistryCount"))el("puRegistryCount").textContent=pollingUnitRegistryRows.length.toLocaleString();
 renderPollingUnitRegistry();
 if(selectedPollingUnitRecord){const updated=pollingUnitRegistryRows.find(x=>x.id===selectedPollingUnitRecord.id);if(updated)await loadPollingUnitDetail(updated,false);}
}
function puHistoryItem(title,detail,stamp){
 const card=document.createElement("article");card.className="pu-history-item";
 card.append(makeText("h4","",title),makeText("p","",detail),makeText("p","",stamp?new Date(stamp).toLocaleString():"Date not recorded"));return card;
}

async function fetchPollingUnitHistoryRows(table,unit){
 const builders=[()=>supabase.from(table).select("*").eq("polling_unit_id",unit.id)];
 const legacy=()=>supabase.from(table).select("*").eq("lga",unit.lga).eq("ward",unit.ward).is("polling_unit_id",null);
 if(unit.polling_unit_code)builders.push(()=>legacy().eq("polling_unit_code",unit.polling_unit_code));
 builders.push(()=>legacy().is("polling_unit_code",null).eq("polling_unit_name",unit.polling_unit_name));
 const found=new Map();
 for(const build of builders){
  for(let offset=0;;offset+=500){
   const {data,error}=await build().order("created_at",{ascending:false}).range(offset,offset+499);
   if(error)throw error;
   (data||[]).forEach(row=>{if(pollingUnitMatches(row,unit))found.set(row.id,row);});
   if(!data||data.length<500)break;
  }
 }
 return [...found.values()].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
}
async function loadPollingUnitDetail(unit,showLoading=true){
 selectedPollingUnitRecord=unit;const host=el("puSelectedDetail");if(!host)return;
 if(showLoading)host.replaceChildren(makeText("p","pu-centre-muted","Loading this polling unit's secure history…"));
 let reports=[],results=[],registryAudits=[];
 try{
  [reports,results,registryAudits]=await Promise.all([
   fetchPollingUnitHistoryRows("election_reports",unit),
   fetchPollingUnitHistoryRows("election_result_submissions",unit),
   supabase.from("polling_unit_registry_audit").select("*").eq("polling_unit_id",unit.id).order("created_at",{ascending:false}).limit(50).then(({data,error})=>{if(error)throw error;return data||[];})
  ]);
 }catch(error){host.replaceChildren(makeText("p","pu-centre-muted","History could not be loaded for this account. "+error.message));return;}
 const reportIds=reports.map(x=>x.id),resultIds=results.map(x=>x.id);
 const [incidentsRes,mediaRes,reportAuditRes,resultEvidenceRes,resultAuditRes]=await Promise.all([
  reportIds.length?supabase.from("incident_cases").select("*").in("report_id",reportIds):Promise.resolve({data:[],error:null}),
  reportIds.length?supabase.from("election_report_media").select("*").in("report_id",reportIds):Promise.resolve({data:[],error:null}),
  reportIds.length?supabase.from("election_report_audit").select("*").in("report_id",reportIds).order("created_at",{ascending:false}):Promise.resolve({data:[],error:null}),
  resultIds.length?supabase.from("election_result_evidence").select("*").in("submission_id",resultIds):Promise.resolve({data:[],error:null}),
  resultIds.length?supabase.from("election_result_audit").select("*").in("submission_id",resultIds).order("created_at",{ascending:false}):Promise.resolve({data:[],error:null})
 ]);
 const incidents=incidentsRes.data||[],media=mediaRes.data||[],reportAudits=reportAuditRes.data||[],resultEvidence=resultEvidenceRes.data||[],resultAudits=resultAuditRes.data||[];
 const fragment=document.createDocumentFragment(),head=document.createElement("div");head.className="pu-detail-head";
 const heading=document.createElement("div");
 heading.append(makeText("span","eyebrow",unit.lga.toUpperCase()+" · "+unit.ward.toUpperCase()+" WARD"),makeText("h3","",unit.polling_unit_name),makeText("p","",unit.polling_unit_code?"INEC code: "+unit.polling_unit_code:"No INEC code recorded · "+unit.source_label));
 if(unit.source_url&&(unit.source_url.startsWith("https://")||unit.source_url.startsWith("http://"))){const link=document.createElement("a");link.href=unit.source_url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open directory source ↗";heading.append(link);}
 const controls=document.createElement("div");controls.append(makeText("span","pu-status "+(unit.verification_status==="checked"?"checked":""),unit.verification_status==="checked"?"Checked":"Unverified"));
 if(activeProfile?.role==="admin"){
  const verify=document.createElement("button");verify.type="button";verify.className="pu-verify-btn";verify.style.marginTop="8px";verify.textContent=unit.verification_status==="checked"?"Mark unverified":"Mark as checked";
  verify.addEventListener("click",async()=>{verify.disabled=true;const {error}=await supabase.from("polling_unit_registry").update({verification_status:unit.verification_status==="checked"?"unverified":"checked"}).eq("id",unit.id);verify.disabled=false;if(error)alert("Could not update verification: "+error.message);else await loadPollingUnitCentre();});
  controls.append(document.createElement("br"),verify);
 }
 head.append(heading,controls);fragment.append(head);
 const metrics=document.createElement("div");metrics.className="pu-detail-metrics";
 [[reports.length,"Field reports"],[incidents.length,"Incident cases"],[media.length,"Evidence files"],[results.length,"Result submissions"]].forEach(([n,label])=>{const item=document.createElement("article");item.append(makeText("strong","",n.toLocaleString()),makeText("span","",label));metrics.append(item);});
 fragment.append(metrics,makeText("p","pu-centre-muted","History is limited to records visible to your signed-in role. Matching uses the INEC code when present; legacy entries without a code use exact LGA, ward and polling-unit name. The directory is not a live official INEC feed."));
 fragment.append(makeText("h4","pu-history-title","Field report and incident history"));
 const history=document.createElement("div");history.className="pu-history-list";
 if(!reports.length)history.append(makeText("p","pu-history-empty","No matching field reports are visible for this polling unit."));
 for(const report of reports){
  const item=puHistoryItem((report.title||"Field report")+" · "+String(report.status||"unreviewed").replaceAll("_"," "),String(report.report_type||"observation").toUpperCase()+" · "+(report.details||"No narrative supplied"),report.observed_at||report.created_at);
  media.filter(x=>x.report_id===report.id).forEach(file=>{
   item.append(makeText("p","",file.original_name+" · "+(file.sha256?"SHA-256 fingerprint recorded":"No fingerprint recorded")));
   supabase.storage.from("election-evidence").createSignedUrl(file.storage_path,1800).then(({data})=>{if(data?.signedUrl){const a=document.createElement("a");a.href=data.signedUrl;a.target="_blank";a.rel="noopener noreferrer";a.textContent="Open private evidence ↗";item.append(a);}});
  });
  incidents.filter(x=>x.report_id===report.id).forEach(x=>item.append(makeText("p","","Incident: "+x.severity+" · "+x.status+(x.response_note?" · "+x.response_note:""))));
  const events=reportAudits.filter(x=>x.report_id===report.id);
  if(events.length){const audit=document.createElement("div");audit.className="pu-audit-list";events.forEach(x=>audit.append(makeText("p","",x.event_type.replaceAll("_"," ")+" · "+(x.new_status||"")+" · "+new Date(x.created_at).toLocaleString()+(x.reviewer_note?" · "+x.reviewer_note:"")+(x.evidence_sha256?" · SHA-256 "+x.evidence_sha256:""))));item.append(audit);}
  history.append(item);
 }
 fragment.append(history,makeText("h4","pu-history-title","Result submission and verification history"));
 const resultHistory=document.createElement("div");resultHistory.className="pu-history-list";
 if(!results.length)resultHistory.append(makeText("p","pu-history-empty","No matching result submissions are visible for this polling unit."));
 for(const result of results){
  const item=puHistoryItem("Result submission · "+result.status,"Election date: "+(result.election_date||"Not recorded")+" · Accredited voters: "+result.accredited_voters+" · Valid votes: "+result.total_valid_votes+" · Rejected: "+result.rejected_ballots+" · Total cast: "+result.total_votes_cast+(result.reviewer_note?" · Reviewer note: "+result.reviewer_note:""),result.created_at);
  resultEvidence.filter(x=>x.submission_id===result.id).forEach(file=>{
   item.append(makeText("p","",file.original_name+" · "+(file.sha256?"SHA-256 fingerprint recorded":"No fingerprint recorded")));
   supabase.storage.from("election-evidence").createSignedUrl(file.storage_path,1800).then(({data})=>{if(data?.signedUrl){const a=document.createElement("a");a.href=data.signedUrl;a.target="_blank";a.rel="noopener noreferrer";a.textContent="Open result evidence ↗";item.append(a);}});
  });
  const events=resultAudits.filter(x=>x.submission_id===result.id);
  if(events.length){const audit=document.createElement("div");audit.className="pu-audit-list";events.forEach(x=>audit.append(makeText("p","",x.event_type.replaceAll("_"," ")+" · "+(x.previous_status||"")+" → "+(x.new_status||"")+" · "+new Date(x.created_at).toLocaleString()+(x.reviewer_note?" · "+x.reviewer_note:""))));item.append(audit);}
  resultHistory.append(item);
 }
 fragment.append(resultHistory,makeText("h4","pu-history-title","Polling-unit directory change history"));
 const registryHistory=document.createElement("div");registryHistory.className="pu-history-list";
 if(registryAudits.length)registryAudits.forEach(x=>registryHistory.append(puHistoryItem("Directory record "+x.event_type,"Recorded by an authorised account. Changes are retained in the append-only register audit.",x.created_at)));
 else registryHistory.append(makeText("p","pu-history-empty","No directory changes have been recorded."));
 fragment.append(registryHistory);host.replaceChildren(fragment);
}
async function savePollingUnitRegistry(event){
 event.preventDefault();if(activeProfile?.role!=="admin")return;
 const status=el("puRegistryFormStatus"),button=el("puRegistrySubmit");
 const payload={lga:el("puNewLga").value,ward:el("puNewWard").value.trim(),polling_unit_name:el("puNewName").value.trim(),polling_unit_code:el("puNewCode").value.trim()||null,source_label:el("puNewSource").value.trim(),source_url:el("puNewSourceUrl").value.trim()||null,created_by:activeProfile.id};
 button.disabled=true;status.textContent="Saving directory record…";
 const {data,error}=await supabase.from("polling_unit_registry").insert(payload).select("*").single();button.disabled=false;
 if(error){status.textContent=error.code==="23505"?"This polling unit is already registered by code or LGA, ward and name.":error.message;return;}
 el("puRegistryForm").reset();el("puNewSource").value="Administrator-entered reference";status.textContent="Polling unit added. Its verification status remains unverified until checked.";
 await loadPollingUnitCentre();await loadPollingUnitDetail(data);
}
el("puRegistryForm")?.addEventListener("submit",savePollingUnitRegistry);
el("puRegistryRefresh")?.addEventListener("click",loadPollingUnitCentre);
el("puRegistrySearch")?.addEventListener("input",renderPollingUnitRegistry);
el("puRegistryLgaFilter")?.addEventListener("change",renderPollingUnitRegistry);


let pendingPollingUnitCsvRows=[];
function parsePollingUnitCsv(source,sourceLabel){
 const matrix=[];let row=[],field="",quoted=false;
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(ch==='"'){
   if(quoted&&source[i+1]==='"'){field+='"';i++;}
   else quoted=!quoted;
  }else if(ch===","&&!quoted){row.push(field);field="";}
  else if((ch.charCodeAt(0)===10||ch.charCodeAt(0)===13)&&!quoted){
   if(ch.charCodeAt(0)===13&&source.charCodeAt(i+1)===10)i++;
   row.push(field);field="";
   if(row.some(x=>String(x).trim()))matrix.push(row);
   row=[];
  }else field+=ch;
 }
 row.push(field);if(row.some(x=>String(x).trim()))matrix.push(row);
 if(matrix.length<2)throw new Error("The CSV must contain a header row and at least one data row.");
 const key=value=>String(value||"").trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
 const headers=matrix[0].map(key);
 const pick=(record,names)=>{for(const name of names){const ix=headers.indexOf(name);if(ix>=0)return String(record[ix]||"").trim();}return "";};
 const lgas=["Ado","Agatu","Apa","Buruku","Gboko","Guma","Gwer East","Gwer West","Katsina-Ala","Konshisha","Kwande","Logo","Makurdi","Obi","Ogbadibo","Ohimini","Oju","Okpokwu","Otukpo","Tarka","Ukum","Ushongo","Vandeikya"];
 const validLga=new Map(lgas.map(x=>[x.toLowerCase(),x]));
 const valid=[],errors=[];
 matrix.slice(1).forEach((record,index)=>{
  const rawLga=pick(record,["lga","local_government_area","local_government","local_govt","local_govt_area"]);
  const lga=validLga.get(rawLga.toLowerCase());
  const ward=pick(record,["ward","ward_name"]);
  const name=pick(record,["polling_unit_name","polling_unit","pu_name","polling_station","polling_station_name","name"]);
  const code=pick(record,["polling_unit_code","pu_code","inec_code","code"]);
  const source=pick(record,["source_label","source","source_name"])||sourceLabel;
  const sourceUrl=pick(record,["source_url","source_link","url"]);
  const issues=[];
  if(!lga)issues.push("unknown Benue LGA");
  if(!ward)issues.push("missing ward");
  if(!name)issues.push("missing polling-unit name");
  if(sourceUrl&&!/^https?:\/\//i.test(sourceUrl))issues.push("source URL must start with http:// or https://");
  if(issues.length){errors.push("Row "+(index+2)+": "+issues.join(", "));return;}
  valid.push({lga,ward,polling_unit_name:name,polling_unit_code:code||null,source_label:source,source_url:sourceUrl||null});
 });
 return {valid,errors,total:matrix.length-1};
}
async function previewPollingUnitCsv(){
 const file=el("puRegistryCsv")?.files?.[0],status=el("puCsvStatus"),importButton=el("puCsvImport");
 if(!file){status.textContent="Choose a CSV file first.";pendingPollingUnitCsvRows=[];importButton.disabled=true;return;}
 if(file.size>10*1024*1024){status.textContent="CSV file must be 10 MB or smaller.";pendingPollingUnitCsvRows=[];importButton.disabled=true;return;}
 try{
  const parsed=parsePollingUnitCsv(await file.text(),file.name);
  pendingPollingUnitCsvRows=parsed.valid;
  importButton.disabled=parsed.valid.length===0||activeProfile?.role!=="admin";
  status.textContent="Preview: "+parsed.total+" data rows · "+parsed.valid.length+" valid · "+parsed.errors.length+" need correction. "+parsed.errors.slice(0,8).join(" | ")+(parsed.errors.length>8?" | and "+(parsed.errors.length-8)+" more errors.":"");
 }catch(error){pendingPollingUnitCsvRows=[];importButton.disabled=true;status.textContent=error.message;}
}
async function importPollingUnitCsv(){
 if(activeProfile?.role!=="admin"||!pendingPollingUnitCsvRows.length)return;
 const button=el("puCsvImport"),status=el("puCsvStatus");button.disabled=true;
 let inserted=0,skipped=0;
 try{
  for(let i=0;i<pendingPollingUnitCsvRows.length;i+=200){
   const batch=pendingPollingUnitCsvRows.slice(i,i+200);
   status.textContent="Importing batch "+(Math.floor(i/200)+1)+" of "+Math.ceil(pendingPollingUnitCsvRows.length/200)+"…";
   const {data,error}=await supabase.rpc("import_polling_unit_registry",{p_rows:batch});
   if(error)throw error;
   inserted+=Number(data||0);skipped+=batch.length-Number(data||0);
  }
  status.textContent="Import complete: "+inserted.toLocaleString()+" added; "+skipped.toLocaleString()+" duplicate record(s) skipped. Imported units remain unverified until checked.";
  pendingPollingUnitCsvRows=[];el("puRegistryCsv").value="";
  await loadPollingUnitCentre();
 }catch(error){status.textContent="Import stopped after "+inserted+" records. "+error.message+" You can preview and retry; duplicate rows will be skipped."; }
 finally{button.disabled=pendingPollingUnitCsvRows.length===0;}
}
el("puRegistryCsv")?.addEventListener("change",()=>{pendingPollingUnitCsvRows=[];el("puCsvImport").disabled=true;el("puCsvStatus").textContent="File changed. Preview it before importing.";});
el("puCsvPreview")?.addEventListener("click",previewPollingUnitCsv);
el("puCsvImport")?.addEventListener("click",importPollingUnitCsv);

let partyListLoadPromise=null;
async function loadPoliticalParties(force=false){
 if(partyListLoadPromise&&!force)return partyListLoadPromise;
 partyListLoadPromise=(async()=>{
  const selects=[["loginParty","Choose your registered party"],["candidateLoginParty","Choose your registered party"],["newUserParty","Select the party for this account"],["superAdminNewParty","Select the party for this member"]];
  selects.forEach(([id,placeholder])=>{const node=el(id);if(node&&node.options.length<=1)node.replaceChildren(new Option("Loading political parties…",""));});
  const {data,error}=await supabase.from("political_parties").select("id,code,name").eq("is_active",true).order("name");
  if(error){
   selects.forEach(([id,placeholder])=>{const node=el(id);if(node)node.replaceChildren(new Option("Could not load parties — tap to retry",""));});
   setStatus("Party list could not be loaded: "+error.message,true);return;
  }
  selects.forEach(([id,placeholder])=>{
   const node=el(id);if(!node)return;
   const selected=node.value;
   node.replaceChildren(new Option(placeholder,""));
   (data||[]).forEach(p=>node.add(new Option((p.code?p.code+" · ":"")+p.name,p.id)));
   if(selected&&(data||[]).some(p=>p.id===selected))node.value=selected;
   node.disabled=!(data||[]).length;
  });
  if(!(data||[]).length)setStatus("No active political parties are available. Ask the Super Admin to activate party records.",true);
 })().finally(()=>{partyListLoadPromise=null;});
 return partyListLoadPromise;
}
["loginParty","candidateLoginParty","newUserParty","superAdminNewParty"].forEach(id=>{
 const node=el(id);if(!node)return;
 node.addEventListener("focus",()=>{if(node.options.length<=1||node.options[0]?.textContent.includes("Could not load"))loadPoliticalParties(true);});
});

function syncLoginPartyRequirement(){
 const role=el("loginRole")?.value,admin=role==="admin",party=el("loginParty"),wrap=el("loginPartyWrap");
 if(wrap)wrap.hidden=admin||!role;
 if(party){party.required=!!role&&!admin;party.disabled=admin||!role;if(admin||!role)party.value="";}
}
window.openCurrentRolePage=function(){
 const role=activeProfile?.role;
 if(!role){const roleSelect=el("loginRole");if(roleSelect){roleSelect.value="admin";roleSelect.dispatchEvent(new Event("change"));}if(el("loginEmail"))el("loginEmail").value="reeceaondonenge@gmail.com";window.showPage&&window.showPage("login",el("developerAccessTab"));return;}
 const destinations={admin:"super-admin",agent:"agents",candidate:"candidate-dashboard",sub_manager:"dashboard"};
 const target=destinations[role]||"account";
 window.showPage&&window.showPage(target,el("developerAccessTab"));
};

async function loadProfile(user) {
  const {data,error}=await supabase.from("profiles")
    .select("id,email,phone,role,manager_id,full_name,party_id,account_status,is_active,phone_verified_at,party:political_parties(name,code)")
    .eq("id",user.id).single();
  if(error) throw new Error("Your sign-in succeeded, but your role profile could not be loaded. Ask the system administrator to finish account setup.");
  if(data.role!=="admin" && (!data.is_active || data.account_status!=="approved")){
    activeProfile=null;
    const message=!data.is_active?"This account is deactivated. Contact the Super Admin.":"Your registration is awaiting Super Admin approval.";
    setStatus(message,true);await supabase.auth.signOut();return;
  }
  activeProfile=data;
  const roleTab=el("developerAccessTab");
  if(roleTab){roleTab.textContent=({admin:"Super Admin",agent:"Agent",candidate:"Candidate",sub_manager:"Sub-admin"})[data.role]||"Account";roleTab.setAttribute("aria-label",roleTab.textContent+" workspace");}
  document.querySelectorAll("[data-auth-logout]").forEach(button=>{button.hidden=false;button.disabled=false;});
  setStatus("Signed in as "+(data.email||user.email)+" · "+roleName(data.role)+(data.party?.code?" · "+data.party.code:""));
  // Route immediately after authentication; optional dashboard data must not block access.
  if(data.role==="admin") {
    const opened=window.showPage && window.showPage("super-admin",document.getElementById("superAdminNav"));
    if(!opened) setStatus("Signed in as Super Admin, but the Super Admin page could not be opened. Please refresh and contact support.",true);
    await loadSuperAdminMembers().catch(error=>setStatus("Super Admin page opened, but member registrations could not load: "+error.message,true));
  } else if(data.role==="agent") {
    window.showPage && window.showPage("agents",document.querySelector('nav button[onclick*=agents]'));
    if(el("agentDashboard")) el("agentDashboard").hidden=false;
    if(el("accountManagementTools")) el("accountManagementTools").hidden=true;
    if(el("agentWelcome")) el("agentWelcome").textContent="Welcome, "+(data.full_name||data.email||"Agent")+". Choose your LGA, ward and registered polling unit before starting a report.";
  } else if(data.role==="candidate") {
    window.showPage && window.showPage("candidate-dashboard",document.getElementById("candidateDashboardNav"));
  }
  await renderAccountTools().catch(error=>console.error("Account tools failed to load:",error));
  await restoreReportDraft();
  await loadDashboardMetrics();
  await loadCommandCentre();
  await loadPollingUnitCentre();
  syncAgentReportLocationOptions();
  await loadLiveReports();
  await loadAgentDashboardSummary();
  await loadResultCentre();
  await loadCandidateLiveResults();
  await loadChatCentre();
  await loadIncidentCentre();
  selectedStaffChartId=null;
  await loadOperationsAnalytics();
  if(data.role==="candidate") await loadCandidateLiveResults().catch(error=>console.error("Candidate results failed to load:",error));
  configureLiveLocationAccess();
  startLiveUpdates();
  // Re-assert the role workspace after background loaders finish.
  if(data.role==="agent"){
    const page=document.getElementById("agents");
    const dashboard=document.getElementById("agentDashboard");
    const tools=el("accountManagementTools");
    if(dashboard)dashboard.hidden=false;
    if(tools)tools.hidden=true;
    const navButton=document.querySelector('nav button[onclick*="agents"]');
    const opened=window.showPage ? window.showPage("agents",navButton) : false;
    if(!opened && page) document.querySelectorAll("main .page").forEach(item=>item.classList.toggle("active",item===page));
    if(page?.classList.contains("active"))setStatus("Agent workspace opened successfully.");
    else setStatus("Login succeeded, but the Agent workspace could not be opened. Please refresh and try again.",true);
  }
}


function commandTargetIds(hostId){
 const mirror="room"+hostId.charAt(0).toUpperCase()+hostId.slice(1);
 return [hostId,mirror].filter((id,index,all)=>all.indexOf(id)===index&&el(id));
}
function commandRow(hostId,title,detail,chipText,chipClass=""){
 commandTargetIds(hostId).forEach(id=>{
  const host=el(id),row=document.createElement("div");row.className="command-row";
  const copy=document.createElement("div");copy.append(makeText("strong","",title),makeText("small","",detail));
  row.append(copy,makeText("span","command-chip "+chipClass,chipText));host.append(row);
 });
}
function commandMessage(hostId,message){
 commandTargetIds(hostId).forEach(id=>el(id).replaceChildren(makeText("p","",message)));
}
async function loadCommandCentre(){
 if(!el("commandLatestReports"))return;
 if(!activeProfile){
  ["commandReportCount","commandIncidentCount","commandCriticalCount","commandPendingResults","commandVerifiedResults"].forEach(id=>{if(el(id))el(id).textContent="—";});
  ["commandLatestReports","commandIncidentWatch","commandResultWatch","commandAgentLocations"].forEach(id=>commandMessage(id,"Sign in to view role-restricted operational data."));
  if(el("commandCentreUpdated"))el("commandCentreUpdated").textContent="Sign in required";
  return;
 }
 const [reportsCount,incidentsCount,criticalCount,pendingCount,verifiedCount,reports,incidents,results]=await Promise.all([
  supabase.from("election_reports").select("id",{count:"exact",head:true}),
  supabase.from("incident_cases").select("id",{count:"exact",head:true}).in("status",["open","acknowledged","investigating"]),
  supabase.from("incident_cases").select("id",{count:"exact",head:true}).eq("severity","critical").not("status","in",'("resolved","closed")'),
  supabase.from("election_result_submissions").select("id",{count:"exact",head:true}).in("status",["submitted","under_review"]),
  supabase.from("election_result_submissions").select("id",{count:"exact",head:true}).eq("status","verified"),
  supabase.from("election_reports").select("id,title,lga,ward,polling_unit_name,report_type,status,created_at").order("created_at",{ascending:false}).limit(5),
  supabase.from("incident_cases").select("id,severity,status,created_at,report:election_reports(lga,ward,polling_unit_name,title)").in("status",["open","acknowledged","investigating"]).order("created_at",{ascending:false}).limit(5),
  supabase.from("election_result_submissions").select("id,lga,ward,polling_unit_name,status,created_at").order("created_at",{ascending:false}).limit(5)
 ]);
 const setCount=(id,res)=>commandTargetIds(id).forEach(target=>{el(target).textContent=res.error?"—":Number(res.count||0).toLocaleString();});
 setCount("commandReportCount",reportsCount);setCount("commandIncidentCount",incidentsCount);
 setCount("commandPendingResults",pendingCount);setCount("commandVerifiedResults",verifiedCount);
 commandTargetIds("commandCriticalCount").forEach(id=>{el(id).textContent=criticalCount.error?"Critical: —":"Critical: "+Number(criticalCount.count||0);});
 const reportHost=el("commandLatestReports");
 if(reportHost){
  reportHost.replaceChildren();
  if(reports.error)commandMessage("commandLatestReports","Field reports are not available to this account.");
  else if(!reports.data?.length)commandMessage("commandLatestReports","No field reports have been submitted yet.");
  else reports.data.forEach(r=>commandRow("commandLatestReports",r.title||"Field observation",(r.lga||"LGA not recorded")+" · "+(r.polling_unit_name||r.ward||"Location pending")+" · "+new Date(r.created_at).toLocaleString(),r.status||"submitted",r.status==="verified"?"verified":r.status==="disputed"?"disputed":"pending"));
 }
 if(incidents.error)commandMessage("commandIncidentWatch","Incident cases are not available to this account.");
 else if(!incidents.data?.length)commandMessage("commandIncidentWatch","No incident cases are currently open.");
 else{
  const incidentHost=el("commandIncidentWatch");incidentHost.replaceChildren();
  incidents.data.forEach(r=>{const report=r.report||{};const place=[report.lga,report.ward,report.polling_unit_name].filter(Boolean).join(" · ")||"Location not recorded";commandRow("commandIncidentWatch",r.severity.toUpperCase()+" priority · "+place,(report.title?report.title+" · ":"")+r.status.replaceAll("_"," ")+" · "+new Date(r.created_at).toLocaleString(),r.severity,r.severity==="critical"?"critical":r.severity==="high"?"high":"");});
 }
 if(results.error)commandMessage("commandResultWatch","Result submissions are not available to this account.");
 else if(!results.data?.length)commandMessage("commandResultWatch","No result submissions have been recorded yet.");
 else{
  const resultHost=el("commandResultWatch");resultHost.replaceChildren();
  results.data.forEach(r=>commandRow("commandResultWatch",(r.lga||"LGA not recorded")+" · "+(r.polling_unit_name||r.ward||"Polling unit pending"),r.status.replaceAll("_"," ")+" · "+new Date(r.created_at).toLocaleString(),r.status,r.status==="verified"?"verified":r.status==="disputed"?"disputed":"pending"));
 }
 if(["admin","sub_manager"].includes(activeProfile.role))await loadLiveLocations();
 else commandMessage("commandAgentLocations","Your GPS location is private unless you choose to share it. Agent check-ins are visible only to authorised administrators and assigned sub-managers.");
 commandTargetIds("commandCentreUpdated").forEach(id=>{el(id).textContent="Updated "+new Date().toLocaleString()+" · Visible to "+roleName(activeProfile.role);});
}

el("refreshCommandCentre")?.addEventListener("click",()=>{loadCommandCentre();loadDashboardMetrics();});
el("refreshSituationRoom")?.addEventListener("click",()=>loadCommandCentre());

async function loadDashboardMetrics() {
  const agentNode=el("dashboardAgentCount"), puNode=el("dashboardPuCount");
  if(!activeProfile) {
    if(agentNode) agentNode.textContent="—";
    if(puNode) puNode.textContent="—";
    return;
  }
  const {count:agentCount,error:agentError}=await supabase.from("profiles")
    .select("id",{count:"exact",head:true}).eq("role","agent");
  if(agentNode) agentNode.textContent=agentError?"—":String(agentCount??0);
  const {data:rows,error:reportError}=await supabase.from("election_reports")
    .select("lga,polling_unit_name").limit(1000);
  if(puNode) {
    const units=new Set((rows||[]).map(row=>(String(row.lga||"").trim().toLowerCase()+"|"+String(row.polling_unit_name||"").trim().toLowerCase())).filter(key=>key!=="|"));
    puNode.textContent=reportError?"—":String(units.size);
  }
}

async function renderAccountTools() {
  const role=activeProfile?.role;
  el("accountRoleTitle").textContent=role ? "Signed in · "+roleName(role) : "Sign in required";
  el("accountRoleMessage").textContent=role==="admin"
    ? "Administrator access: create sub-managers, agents and read-only candidate accounts; review statewide reports and result submissions."
    : role==="sub_manager"
      ? "Sub-manager access: create agents for your team and review reports submitted by agents assigned to you."
      : role==="agent"
        ? "Agent access: submit time-stamped field observations and supporting photos or videos from your polling unit."
        : role==="candidate"
          ? "Candidate access: watch live result submissions and vote-tally charts. This account cannot submit reports, edit results, review evidence or view agent GPS."
          : "Sign in through Account Login to view the tools permitted for your role.";
  el("createAccountForm").hidden=role!=="admin";
  if(el("newUserPartyWrap"))el("newUserPartyWrap").hidden=role==="sub_manager";
  if(el("newUserParty")){el("newUserParty").required=role==="admin";el("newUserParty").disabled=role==="sub_manager";el("newUserParty").value=role==="sub_manager"?(activeProfile.party_id||""):"";}
  if(role==="admin") {
    el("newUserRole").innerHTML='<option value="agent">Agent</option><option value="sub_manager">Sub-manager</option><option value="candidate">Candidate</option>';
  } else if(role==="sub_manager") {
    el("newUserRole").innerHTML='<option value="agent">Agent</option>';
  }
  const candidateNav=document.querySelector('nav button[onclick*="candidate-dashboard"]');
  if(candidateNav)candidateNav.hidden=role!=="candidate";
  if(el("candidateDashboardNav"))el("candidateDashboardNav").hidden=role!=="candidate";
  if(el("superAdminNav"))el("superAdminNav").hidden=role!=="admin";
  if(el("superAdminDashboardCard"))el("superAdminDashboardCard").hidden=role!=="admin";
  if(el("staffChartSection"))el("staffChartSection").hidden=!(role==="admin"||role==="sub_manager");
  await loadManagedAccounts();
  if(role==="admin"){await loadSuperAdminMembers();await loadSuperAdminManagers();}
}

async function loadManagedAccounts() {
  const role=activeProfile?.role, host=el("managedAccounts");
  host.replaceChildren();
  if(!["admin","sub_manager"].includes(role)) return;
  let query=supabase.from("profiles")
    .select("id,email,phone,role,manager_id,party_id,created_at,account_status,is_active,phone_verified_at,party:political_parties(code)")
    .order("created_at",{ascending:false});
  if(role==="sub_manager") query=query.eq("manager_id",activeProfile.id);
  const {data,error}=await query;
  if(error){host.textContent="Could not load accounts: "+error.message;return;}
  const rows=data||[];
  el("accountStats").hidden=false;
  el("totalAccounts").textContent=rows.length;
  el("agentAccounts").textContent=rows.filter(x=>x.role==="agent").length;
  el("managerAccounts").textContent=rows.filter(x=>x.role==="sub_manager").length;
  el("currentRole").textContent=roleName(role);
  const heading=document.createElement("h3"); heading.textContent="Managed accounts"; host.append(heading);
  if(!rows.length){host.append(document.createTextNode("No accounts have been created yet."));return;}
  const table=document.createElement("table"); table.style.cssText="width:100%;border-collapse:collapse;font-size:13px";
  const header=document.createElement("tr");
  ["Phone","Role","Party","Approval","Access","Created"].forEach(label=>{const th=document.createElement("th");th.textContent=label;th.style.cssText="text-align:left;padding:9px;border-bottom:1px solid #ddd";header.append(th);});
  table.append(header);
  rows.forEach(row=>{
    const tr=document.createElement("tr");
    [row.phone||row.email||"—",roleName(row.role),row.party?.code||"Not assigned",row.account_status||"—",row.is_active?"Active":"Deactivated",row.created_at?new Date(row.created_at).toLocaleDateString():"—"].forEach(value=>{
      const td=document.createElement("td");td.textContent=value||"—";td.style.cssText="padding:9px;border-bottom:1px solid #eee";tr.append(td);
    });
    table.append(tr);
  });
  host.append(table);
  if(role==="admin") {
    const managers=rows.filter(x=>x.role==="sub_manager");
    const select=el("assignedManager");
    select.replaceChildren(new Option("No sub-manager assignment",""));
    managers.forEach(manager=>select.add(new Option(manager.full_name||manager.phone||manager.email||"Sub-manager",manager.id)));
    el("assignedManagerWrap").hidden=el("newUserRole").value!=="agent" || managers.length===0;
  }
}

function syncAgentReportLocationOptions(){
 const lga=el("liveLga"),ward=el("liveWard"),unit=el("livePollingUnit");
 if(!lga||!ward||!unit)return;
 const rows=pollingUnitRegistryRows||[];
 const lgas=[...new Set(rows.map(row=>row.lga).filter(Boolean))].sort();
 if(!lga.dataset.registryReady){lga.replaceChildren(new Option("Choose LGA",""));lgas.forEach(name=>lga.add(new Option(name,name)));lga.dataset.registryReady="1";}
 const fillUnit=()=>{
  const units=rows.filter(row=>row.lga===lga.value&&row.ward===ward.value&&row.is_active!==false);
  unit.replaceChildren(new Option(ward.value?"Choose polling unit":"Choose ward first",""));
  units.forEach(row=>unit.add(new Option(row.polling_unit_name,row.id)));
  unit.disabled=!ward.value||!units.length;
  const selected=units.find(row=>row.id===unit.value);
  if(el("livePollingCode"))el("livePollingCode").value=selected?.polling_unit_code||"";
 };
 const fillWard=()=>{
  const wards=[...new Set(rows.filter(row=>row.lga===lga.value).map(row=>row.ward).filter(Boolean))].sort();
  ward.replaceChildren(new Option(lga.value?"Choose council ward":"Choose LGA first",""));
  wards.forEach(name=>ward.add(new Option(name,name)));
  ward.disabled=!lga.value||!wards.length;fillUnit();
 };
 if(!lga.dataset.changeBound){lga.addEventListener("change",fillWard);ward.addEventListener("change",fillUnit);unit.addEventListener("change",()=>{const row=rows.find(x=>x.id===unit.value);if(el("livePollingCode"))el("livePollingCode").value=row?.polling_unit_code||"";});lga.dataset.changeBound="1";}
 fillWard();
 if(!rows.length){ward.replaceChildren(new Option("No registered wards yet",""));ward.disabled=true;unit.replaceChildren(new Option("No registered polling units yet",""));unit.disabled=true;}
}
async function loadAgentDashboardSummary(){
 if(activeProfile?.role!=="agent")return;
 const {data,error}=await supabase.from("election_reports").select("id,status").eq("created_by",activeProfile.id).limit(500);
 if(error){if(el("agentWelcome"))el("agentWelcome").textContent="Your workspace is ready, but report totals could not load: "+error.message;return;}
 if(el("agentReportCount"))el("agentReportCount").textContent=String(data?.length||0);
 if(el("agentPendingCount"))el("agentPendingCount").textContent=String((data||[]).filter(row=>["submitted","under_review"].includes(row.status)).length);
}
function setLiveAccess() {
  const role=activeProfile?.role;
  const form=el("liveReportForm");
  const access=el("liveReportAccess");
  if(!role) {
    form.hidden=true;
    if(el("liveLocationPanel")) el("liveLocationPanel").hidden=true;
    if(el("liveLocationList")) el("liveLocationList").replaceChildren(makeText("div","live-empty","Sign in to view live agent locations."));
    access.textContent="Sign in with an authorised agent, sub-manager or administrator account to view reports. Agents and administrators can submit reports.";
    return;
  }
  access.textContent=role==="admin"
    ? "Administrator view: statewide reports from all visible polling units. New submissions stream into this feed."
    : role==="sub_manager"
      ? "Sub-manager view: reports submitted by you and agents assigned to your team."
      : "Agent view: submit reports from your polling unit and review your own submissions.";
  form.hidden=!(role==="agent"||role==="admin");
  configureLiveLocationAccess();
}


function configureLiveLocationAccess() {
  const panel=el("liveLocationPanel");
  if(!panel) return;
  panel.hidden=!activeProfile;
  const canShare=activeProfile?.role==="agent";
  el("agentLocationControls").hidden=!canShare;
  el("liveLocationAccessNote").textContent=activeProfile?.role==="admin"
    ? "Administrator view: locations shared by agents statewide."
    : activeProfile?.role==="sub_manager"
      ? "Team view: locations shared by agents assigned to you."
      : "Your location is visible only to authorised monitoring accounts while sharing is active.";
  if(activeProfile?.role==="admin"||activeProfile?.role==="sub_manager") loadLiveLocations();
}
async function saveAgentLocation(position) {
  if(!activeProfile || activeProfile.role!=="agent") return;
  const c=position.coords;
  lastKnownPosition={agent_id:activeProfile.id,latitude:c.latitude,longitude:c.longitude,
    accuracy_m:Number.isFinite(c.accuracy)?c.accuracy:null,
    heading:Number.isFinite(c.heading)?c.heading:null,speed_mps:Number.isFinite(c.speed)?c.speed:null,
    updated_at:new Date().toISOString(),last_seen_at:new Date().toISOString(),active:true};
  const {error}=await supabase.from("live_agent_locations").upsert(lastKnownPosition,{onConflict:"agent_id"});
  if(error){el("agentLocationStatus").textContent="Could not share location: "+error.message;return;}
  el("agentLocationStatus").textContent="GPS is live · accuracy about "+Math.round(c.accuracy||0)+" metres · last updated "+new Date().toLocaleTimeString();
  el("startLiveLocation").hidden=true;el("stopLiveLocation").hidden=false;
}
function startAgentLocationSharing() {
  const status=el("agentLocationStatus");
  if(!activeProfile || activeProfile.role!=="agent") return;
  if(!window.isSecureContext || !navigator.geolocation){status.textContent="GPS requires a secure HTTPS connection and a phone/browser that supports location.";return;}
  if(locationWatchId!==null) return;
  status.textContent="Waiting for location permission and GPS fix…";
  locationWatchId=navigator.geolocation.watchPosition(async position=>{await saveAgentLocation(position);},error=>{
    const messages={1:"Location permission was denied. Allow location access in your browser settings, then try again.",2:"Your phone could not determine its location. Check GPS and mobile data, then retry.",3:"GPS timed out. Move to an area with better signal and try again."};
    status.textContent=messages[error.code]||"Could not get your location.";
    if(locationWatchId!==null) navigator.geolocation.clearWatch(locationWatchId);
    locationWatchId=null;if(locationHeartbeat){clearInterval(locationHeartbeat);locationHeartbeat=null;}
    el("startLiveLocation").hidden=false;el("stopLiveLocation").hidden=true;
  },{enableHighAccuracy:true,maximumAge:5000,timeout:25000});
  locationHeartbeat=setInterval(async()=>{
    if(lastKnownPosition && activeProfile?.role==="agent" && locationWatchId!==null){
      const {error}=await supabase.from("live_agent_locations").update({last_seen_at:new Date().toISOString()}).eq("agent_id",activeProfile.id);
      if(error) status.textContent="Location update failed: "+error.message;
    }
  },25000);
}
async function stopAgentLocationSharing() {
  if(locationWatchId!==null){navigator.geolocation.clearWatch(locationWatchId);locationWatchId=null;}
  if(locationHeartbeat){clearInterval(locationHeartbeat);locationHeartbeat=null;}
  lastKnownPosition=null;
  if(activeProfile?.role==="agent"){
    const {error}=await supabase.from("live_agent_locations").update({active:false,updated_at:new Date().toISOString()}).eq("agent_id",activeProfile.id);
    el("agentLocationStatus").textContent=error?"Stopped on this phone; server status may take a moment to expire.":"Location sharing is off.";
  }
  if(el("startLiveLocation")) el("startLiveLocation").hidden=false;
  if(el("stopLiveLocation")) el("stopLiveLocation").hidden=true;
}
async function loadLiveLocations() {
  const host=el("liveLocationList"),commandHost=el("commandAgentLocations"),roomCommandHost=el("roomCommandAgentLocations");
  if(!activeProfile || !["admin","sub_manager"].includes(activeProfile.role)){
   if(commandHost)commandMessage("commandAgentLocations","Agent GPS sharing is voluntary and is not visible to other agents.");
   return;
  }
  const {data:rows,error}=await supabase.from("live_agent_locations").select("agent_id,latitude,longitude,accuracy_m,updated_at,last_seen_at,active").eq("active",true).order("updated_at",{ascending:false});
  if(error){
   if(host)host.replaceChildren(makeText("div","live-empty","Could not load agent locations."));
   if(commandHost)commandMessage("commandAgentLocations","Could not load authorised agent check-ins.");
   return;
  }
  const activeRows=(rows||[]).filter(row=>Date.now()-new Date(row.last_seen_at||row.updated_at).getTime()<120000);
  if(!activeRows.length){
   if(host)host.replaceChildren(makeText("div","live-empty","No agents are currently sharing a recent GPS location."));
   if(commandHost)commandMessage("commandAgentLocations","No agents are currently sharing a recent GPS location.");
   return;
  }
  const ids=activeRows.map(row=>row.agent_id);
  const {data:profiles}=await supabase.from("profiles").select("id,email,full_name").in("id",ids);
  const names=new Map((profiles||[]).map(p=>[p.id,p.full_name||p.email||"Agent"]));
  const fullFragment=document.createDocumentFragment(),miniFragment=document.createDocumentFragment();
  for(const row of activeRows){
   const name=names.get(row.agent_id)||"Agent";
   const card=document.createElement("article");card.className="live-location-card";
   card.append(makeText("h4","",name),makeText("span","live-location-state","GPS LIVE"));
   card.append(makeText("p","","Lat "+row.latitude.toFixed(5)+" · Lon "+row.longitude.toFixed(5)));
   card.append(makeText("p","","GPS fix "+new Date(row.updated_at).toLocaleTimeString()+" · Online "+new Date(row.last_seen_at||row.updated_at).toLocaleTimeString()+" · Accuracy ±"+Math.round(row.accuracy_m||0)+" m"));
   const link=document.createElement("a");link.href="https://www.google.com/maps?q="+encodeURIComponent(row.latitude+","+row.longitude);
   link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open location in Google Maps";card.append(link);fullFragment.append(card);
   const mini=document.createElement("div");mini.className="command-row";const copy=document.createElement("div");
   copy.append(makeText("strong","",name),makeText("small","","GPS fix "+new Date(row.updated_at).toLocaleTimeString()+" · ±"+Math.round(row.accuracy_m||0)+" m"));
   const mapLink=document.createElement("a");mapLink.href=link.href;mapLink.target="_blank";mapLink.rel="noopener noreferrer";mapLink.textContent="Map ↗";mapLink.className="command-chip";mini.append(copy,mapLink);miniFragment.append(mini);
  }
  if(host)host.replaceChildren(fullFragment);
  if(commandHost)commandHost.replaceChildren(miniFragment.cloneNode(true));
  if(roomCommandHost)roomCommandHost.replaceChildren(miniFragment);
}
el("startLiveLocation")?.addEventListener("click",startAgentLocationSharing);
el("stopLiveLocation")?.addEventListener("click",stopAgentLocationSharing);

function makeText(tag, className, value) {
  const node=document.createElement(tag);
  if(className) node.className=className;
  node.textContent=escapeText(value);
  return node;
}

async function loadLiveReports() {
  const feed=el("liveReportFeed");
  if(!feed) return;
  setLiveAccess();
  if(!activeProfile) {
    feed.replaceChildren(makeText("div","live-empty","Sign in to load live reports."));
    if(el("dashboardLiveReportCount")) el("dashboardLiveReportCount").textContent="—";
    return;
  }
  feed.replaceChildren(makeText("div","live-empty","Loading field reports…"));
  let query=supabase.from("election_reports").select("*").order("created_at",{ascending:false}).limit(100);
  const selectedLga=el("liveReportLgaFilter")?.value;
  if(selectedLga) query=query.eq("lga",selectedLga);
  const {data:reports,error}=await query;
  if(error) {
    feed.replaceChildren(makeText("div","live-empty","Could not load reports: "+error.message));
    return;
  }
  const search=(el("liveReportSearch")?.value||"").trim().toLowerCase();
  const typeFilter=el("liveReportTypeFilter")?.value||"";
  const statusFilter=el("liveReportStatusFilter")?.value||"";
  const visibleReports=(reports||[]).filter(report=>{
    if(typeFilter && report.report_type!==typeFilter) return false;
    if(statusFilter && report.status!==statusFilter) return false;
    if(search && ![report.title,report.details,report.polling_unit_name,report.ward,report.lga,report.polling_unit_code].some(value=>String(value||"").toLowerCase().includes(search))) return false;
    return true;
  });
  if(el("dashboardLiveReportCount")) el("dashboardLiveReportCount").textContent=String(reports?.length||0);
  if(!visibleReports.length) {
    feed.replaceChildren(makeText("div","live-empty",reports?.length?"No reports match these filters.":"No live reports have been submitted in the selected area yet."));
    return;
  }
  const ids=visibleReports.map(report=>report.id);
  const {data:mediaRows,error:mediaError}=await supabase.from("election_report_media")
    .select("id,report_id,storage_path,media_type,original_name,created_at,sha256,byte_size,mime_type,hash_algorithm")
    .in("report_id",ids);
  const {data:auditRows,error:auditError}=await supabase.from("election_report_audit")
    .select("id,report_id,actor_id,event_type,previous_status,new_status,reviewer_note,evidence_sha256,evidence_name,created_at")
    .in("report_id",ids).order("created_at",{ascending:true});
  const actorIds=[...new Set((auditRows||[]).map(row=>row.actor_id).filter(Boolean))];
  let actorNames=new Map();
  if(actorIds.length) {
    const {data:actors}=await supabase.from("profiles").select("id,email,full_name").in("id",actorIds);
    actorNames=new Map((actors||[]).map(actor=>[actor.id,actor.full_name||actor.email||"Authorised user"]));
  }
  const auditByReport=new Map();
  if(!auditError) for(const event of (auditRows||[])) {
    if(!auditByReport.has(event.report_id)) auditByReport.set(event.report_id,[]);
    auditByReport.get(event.report_id).push(event);
  }
  const mediaByReport=new Map();
  if(!mediaError) {
    for(const media of (mediaRows||[])) {
      const {data:urlData}=await supabase.storage.from("election-evidence").createSignedUrl(media.storage_path,3600);
      const entry={...media,url:urlData?.signedUrl||null};
      if(!mediaByReport.has(media.report_id)) mediaByReport.set(media.report_id,[]);
      mediaByReport.get(media.report_id).push(entry);
    }
  }
  const fragment=document.createDocumentFragment();
  for(const report of visibleReports) {
    const card=document.createElement("article"); card.className="live-report-card";
    const top=document.createElement("div"); top.className="live-report-top";
    const heading=document.createElement("div");
    heading.append(makeText("div","live-report-meta",report.lga+" LGA · "+report.ward+" Ward"));
    heading.append(makeText("h4","",report.title));
    heading.append(makeText("div","live-report-meta",report.polling_unit_name+(report.polling_unit_code?" · INEC code "+report.polling_unit_code:"")));
    const status=makeText("span","live-status "+report.status,report.status.replace("_"," "));
    top.append(heading,status); card.append(top);
    card.append(makeText("div","live-report-meta",report.report_type.toUpperCase()+" · Observed "+new Date(report.observed_at).toLocaleString()+" · Submitted "+new Date(report.created_at).toLocaleString()));
    card.append(makeText("p","live-report-body",report.details));
    const evidence=mediaByReport.get(report.id)||[];
    if(evidence.length) {
      const mediaWrap=document.createElement("div"); mediaWrap.className="live-media";
      for(const media of evidence) {
        if(!media.url) continue;
        const link=document.createElement("a"); link.href=media.url; link.target="_blank"; link.rel="noopener noreferrer";
        if(media.media_type==="image") {
          const img=document.createElement("img"); img.src=media.url; img.alt=media.original_name||"Field evidence photo"; img.loading="lazy"; link.append(img);
        } else {
          const video=document.createElement("video"); video.src=media.url; video.controls=true; video.preload="metadata"; link.append(video);
        }
        mediaWrap.append(link);
        if(media.sha256) {
          const verify=document.createElement("button");
          verify.type="button"; verify.className="live-action evidence-verify";
          verify.textContent="Verify file";
          verify.addEventListener("click",async()=>{
            verify.disabled=true; verify.textContent="Checking…";
            try {
              const response=await fetch(media.url);
              if(!response.ok) throw new Error("Could not download the authorised evidence copy.");
              const downloaded=await response.blob();
              const actual=await sha256File(downloaded);
              const matches=actual===media.sha256;
              verify.textContent=matches?"Fingerprint matches":"Fingerprint mismatch";
              verify.dataset.result=matches?"match":"mismatch";
              verify.title=matches?"Downloaded bytes match the saved SHA-256 fingerprint.":"Downloaded bytes do not match the saved SHA-256 fingerprint.";
            } catch(error) {
              verify.textContent="Could not verify";
              verify.title=error.message||"Verification failed";
            } finally { verify.disabled=false; }
          });
          mediaWrap.append(verify);
        }
      }
      if(mediaWrap.childNodes.length) card.append(mediaWrap);
      for(const media of evidence) {
        const hashLine=media.sha256
          ? "Browser-calculated SHA-256 "+media.sha256+" · "+(media.byte_size==null?"size not recorded":(media.byte_size/1024/1024).toFixed(2)+" MB")
          : "Integrity fingerprint not available for this older attachment.";
        card.append(makeText("div","live-report-meta",hashLine));
      }
    }
    const history=auditByReport.get(report.id)||[];
    const historyBox=document.createElement("details");
    historyBox.className="report-audit-history";
    const historySummary=makeText("summary","","Review & evidence history ("+history.length+")");
    historyBox.append(historySummary);
    const historyList=document.createElement("ol");
    historyList.className="report-audit-list";
    for(const item of history) {
      const li=document.createElement("li");
      const actor=actorNames.get(item.actor_id)||"System / unavailable account";
      const eventLabel=item.event_type==="report_submitted"?"Report submitted":
        item.event_type==="status_changed"?"Status changed: "+(item.previous_status||"—")+" → "+(item.new_status||"—"):
        "Evidence attached";
      li.append(makeText("strong","",eventLabel));
      li.append(makeText("div","live-report-meta",actor+" · "+new Date(item.created_at).toLocaleString()));
      if(item.reviewer_note) li.append(makeText("p","report-review-note","Reviewer note: "+item.reviewer_note));
      if(item.evidence_sha256) li.append(makeText("div","live-report-meta","Evidence SHA-256: "+item.evidence_sha256));
      if(item.evidence_name) li.append(makeText("div","live-report-meta",item.evidence_name));
      historyList.append(li);
    }
    historyBox.append(historyList);
    card.append(historyBox);
    if(auditError) card.append(makeText("div","live-report-meta","Audit history could not be loaded."));
    if(activeProfile.role==="admin") {
      const admin=document.createElement("div"); admin.className="live-report-admin";
      admin.append(makeText("span","live-report-meta","Review status:"));
      const select=document.createElement("select");
      [["submitted","Submitted"],["under_review","Under review"],["verified","Verified"],["disputed","Disputed"]].forEach(([value,label])=>select.add(new Option(label,value)));
      select.value=report.status;
      const note=document.createElement("textarea");
      note.className="review-note-input";
      note.maxLength=2000;
      note.rows=2;
      note.placeholder="Reviewer note (required when changing status)";
      note.setAttribute("aria-label","Reviewer note");
      const saveReview=document.createElement("button");
      saveReview.type="button";
      saveReview.className="live-action";
      saveReview.textContent="Save review decision";
      saveReview.addEventListener("click",async()=>{
        if(select.value===report.status) {
          alert("Choose a different review status to record a decision.");
          select.focus(); return;
        }
        if(!note.value.trim()) {
          alert("Please add a short reviewer note explaining this status change.");
          note.focus(); return;
        }
        saveReview.disabled=true;
        const {error:updateError}=await supabase.rpc("review_election_report",{
          p_report_id:report.id,p_status:select.value,p_reviewer_note:note.value.trim()||null
        });
        saveReview.disabled=false;
        if(updateError){alert("Could not save review decision: "+updateError.message);}
        else await loadLiveReports();
      });
      admin.append(select,note,saveReview); card.append(admin);
    }
    fragment.append(card);
  }
  feed.replaceChildren(fragment);
}


function clearChatCentre(){
 activeChatId=null;activeChatReply=null;activeChatMessages=[];chatConversations=[];chatDirectory=[];
 if(el("chatWorkspace"))el("chatWorkspace").hidden=true;
 if(el("chatSignInPrompt"))el("chatSignInPrompt").hidden=false;
 if(el("chatConversationList"))el("chatConversationList").replaceChildren(makeText("div","live-empty","Sign in to view your conversations."));
 if(el("chatMessageFeed"))el("chatMessageFeed").replaceChildren();
 if(el("chatUnreadBadge")){el("chatUnreadBadge").hidden=true;el("chatUnreadBadge").textContent="0";}
 if(el("chatConversationView"))el("chatConversationView").hidden=true;
 if(el("chatEmptyState"))el("chatEmptyState").hidden=false;
}
function chatDisplayName(userId){
 if(activeProfile?.id===userId)return activeProfile.full_name||activeProfile.email||"You";
 const person=chatDirectory.find(x=>x.user_id===userId);
 return person?.display_name||"Portal user";
}
function chatRoleLabel(role){
 return ({admin:"Administrator",sub_manager:"Sub-manager",agent:"Field agent",candidate:"Candidate"}[role]||"Portal user");
}
function chatConversationName(conversation){
 if(conversation.kind==="group")return conversation.title||"Operations group";
 const other=(conversation.participants||[]).find(p=>p.user_id!==activeProfile?.id);
 return other?chatDisplayName(other.user_id):"Personal chat";
}
function renderChatConversationList(){
 const host=el("chatConversationList");if(!host)return;
 const term=(el("chatSearch")?.value||"").trim().toLowerCase();
 const rows=chatConversations.filter(c=>{
  const title=chatConversationName(c).toLowerCase();
  const people=(c.participants||[]).map(p=>chatDisplayName(p.user_id)).join(" ").toLowerCase();
  return !term||title.includes(term)||people.includes(term)||(c.lastPreview||"").toLowerCase().includes(term);
 });
 host.replaceChildren();
 if(!rows.length)host.append(makeText("div","live-empty",term?"No matching conversations.":"No conversations yet. Start one using the form above."));
 rows.forEach(conversation=>{
  const button=document.createElement("button");button.type="button";button.className="chat-conversation-item"+(conversation.id===activeChatId?" active":"");
  button.append(makeText("span","chat-avatar",chatConversationName(conversation).slice(0,1).toUpperCase()));
  const copy=document.createElement("span");copy.className="chat-conversation-copy";
  copy.append(makeText("strong","",chatConversationName(conversation)),makeText("small","",conversation.lastPreview||((conversation.participants||[]).length+" participants")));
  button.append(copy);
  if(conversation.unread>0)button.append(makeText("span","chat-unread-count",conversation.unread>99?"99+":String(conversation.unread)));
  button.addEventListener("click",()=>openChatConversation(conversation.id));host.append(button);
 });
 const unreadTotal=chatConversations.reduce((sum,c)=>sum+c.unread,0);
 if(el("chatUnreadBadge")){el("chatUnreadBadge").textContent=unreadTotal>99?"99+":String(unreadTotal);el("chatUnreadBadge").hidden=unreadTotal===0;}
}
async function loadChatCentre(){
 if(!el("chatWorkspace"))return;
 if(!activeProfile||!["admin","sub_manager","agent","candidate"].includes(activeProfile.role)){clearChatCentre();return;}
 el("chatSignInPrompt").hidden=true;el("chatWorkspace").hidden=false;
 const [directoryResult,participantResult]=await Promise.all([
  supabase.rpc("chat_user_directory"),
  supabase.from("chat_participants").select("conversation_id,user_id,last_read_at").eq("user_id",activeProfile.id)
 ]);
 if(directoryResult.error){el("chatConversationList").replaceChildren(makeText("div","live-empty","Chat directory unavailable: "+directoryResult.error.message));return;}
 if(participantResult.error){el("chatConversationList").replaceChildren(makeText("div","live-empty","Could not load your conversations: "+participantResult.error.message));return;}
 chatDirectory=directoryResult.data||[];
 const memberships=participantResult.data||[],ids=memberships.map(x=>x.conversation_id);
 if(el("chatRecipients")){
  const select=el("chatRecipients"),chosen=new Set(Array.from(select.selectedOptions).map(x=>x.value));select.replaceChildren();
  chatDirectory.forEach(person=>{const option=document.createElement("option");option.value=person.user_id;option.textContent=person.display_name+" · "+chatRoleLabel(person.user_role);option.selected=chosen.has(person.user_id);select.append(option);});
 }
 if(!ids.length){chatConversations=[];activeChatId=null;renderChatConversationList();if(el("chatConversationView"))el("chatConversationView").hidden=true;if(el("chatEmptyState"))el("chatEmptyState").hidden=false;return;}
 const [conversationsResult,participantsResult,messagesResult]=await Promise.all([
  supabase.from("chat_conversations").select("id,title,kind,created_by,last_message_at").in("id",ids).order("last_message_at",{ascending:false}),
  supabase.from("chat_participants").select("conversation_id,user_id,last_read_at").in("conversation_id",ids),
  supabase.from("chat_messages").select("conversation_id,sender_id,body,created_at,message_type").in("conversation_id",ids).order("created_at",{ascending:false}).limit(500)
 ]);
 if(conversationsResult.error||participantsResult.error||messagesResult.error){el("chatConversationList").replaceChildren(makeText("div","live-empty","Conversation list could not be loaded. Check chat table permissions and try again."));return;}
 const peopleByConversation=new Map();
 (participantsResult.data||[]).forEach(p=>{if(!peopleByConversation.has(p.conversation_id))peopleByConversation.set(p.conversation_id,[]);peopleByConversation.get(p.conversation_id).push(p);});
 const latestByConversation=new Map();(messagesResult.data||[]).forEach(m=>{if(!latestByConversation.has(m.conversation_id))latestByConversation.set(m.conversation_id,m);});
 chatConversations=(conversationsResult.data||[]).map(c=>{
  const people=peopleByConversation.get(c.id)||[],mine=people.find(p=>p.user_id===activeProfile.id);
  const unread=(messagesResult.data||[]).filter(m=>m.conversation_id===c.id&&m.sender_id!==activeProfile.id&&new Date(m.created_at)>new Date(mine?.last_read_at||0)).length;
  const latest=latestByConversation.get(c.id);
  return {...c,participants:people,unread,lastPreview:latest?((latest.message_type==="instruction"?"Instruction: ":"")+latest.body):""};
 });
 renderChatConversationList();
 if(activeChatId&&!chatConversations.some(c=>c.id===activeChatId)){activeChatId=null;activeChatReply=null;}
 if(activeChatId)await loadChatMessages(activeChatId);
}
async function openChatConversation(id){
 activeChatId=id;activeChatReply=null;if(el("chatReplyPreview"))el("chatReplyPreview").hidden=true;
 if(el("chatEmptyState"))el("chatEmptyState").hidden=true;if(el("chatConversationView"))el("chatConversationView").hidden=false;
 renderChatConversationList();await loadChatMessages(id);
}
async function loadChatMessages(id){
 if(!activeProfile||!id)return;
 const conversation=chatConversations.find(c=>c.id===id);if(!conversation)return;
 el("chatThreadTitle").textContent=chatConversationName(conversation);
 el("chatThreadPeople").textContent=(conversation.participants||[]).map(p=>chatDisplayName(p.user_id)+" · "+chatRoleLabel(chatDirectory.find(x=>x.user_id===p.user_id)?.user_role||(p.user_id===activeProfile.id?activeProfile.role:""))).join("  •  ");
 const feed=el("chatMessageFeed");feed.replaceChildren(makeText("div","live-empty","Loading messages…"));
 const {data,error}=await supabase.from("chat_messages").select("id,conversation_id,sender_id,body,message_type,reply_to,created_at").eq("conversation_id",id).order("created_at",{ascending:false}).limit(200);
 if(error){feed.replaceChildren(makeText("div","live-empty","Messages could not be loaded: "+error.message));return;}
 activeChatMessages=(data||[]).reverse();renderChatMessages();
 await supabase.from("chat_participants").update({last_read_at:new Date().toISOString()}).eq("conversation_id",id).eq("user_id",activeProfile.id);
 const current=chatConversations.find(c=>c.id===id);if(current)current.unread=0;renderChatConversationList();
}
function renderChatMessages(){
 const feed=el("chatMessageFeed");if(!feed)return;const fragment=document.createDocumentFragment();
 if(!activeChatMessages.length)fragment.append(makeText("div","live-empty","This conversation is ready. Send the first message."));
 activeChatMessages.forEach(message=>{
  const mine=message.sender_id===activeProfile?.id,row=document.createElement("article");row.className="chat-message-row"+(mine?" mine":"");
  row.append(makeText("div","chat-message-sender",mine?"You":chatDisplayName(message.sender_id)));
  const bubble=document.createElement("div");bubble.className="chat-message-bubble"+(message.message_type==="instruction"?" instruction":"");
  if(message.reply_to){const replied=activeChatMessages.find(x=>x.id===message.reply_to);if(replied)bubble.append(makeText("div","chat-replied-context","Replying to: "+replied.body.slice(0,140)));}
  bubble.append(makeText("div","",message.body));row.append(bubble);
  const meta=document.createElement("div");meta.className="chat-message-meta";
  if(message.message_type==="instruction")meta.append(makeText("span","chat-instruction-tag","INSTRUCTION"));
  meta.append(makeText("span","",new Date(message.created_at).toLocaleString()));
  const reply=document.createElement("button");reply.type="button";reply.className="chat-reply-action";reply.textContent="Reply";reply.addEventListener("click",()=>setChatReply(message));meta.append(reply);
  row.append(meta);fragment.append(row);
 });
 feed.replaceChildren(fragment);feed.scrollTop=feed.scrollHeight;
}
function setChatReply(message){
 activeChatReply=message;
 el("chatReplyText").textContent="Replying to "+(message.sender_id===activeProfile?.id?"your message":chatDisplayName(message.sender_id))+": "+message.body.slice(0,120);
 el("chatReplyPreview").hidden=false;el("chatMessageInput")?.focus();
}
async function createChatConversation(){
 const status=el("chatCreateStatus");status.textContent="";
 const ids=Array.from(el("chatRecipients")?.selectedOptions||[]).map(o=>o.value),kind=el("chatKind").value;
 if(!ids.length){status.textContent="Choose at least one person to start a chat.";return;}
 if(kind==="direct"&&ids.length!==1){status.textContent="A one-to-one chat needs exactly one other person. Choose Group chat for several people.";return;}
 const button=el("chatCreateButton");button.disabled=true;
 try{
  const {data,error}=await supabase.rpc("create_chat_conversation",{p_title:el("chatGroupTitle").value.trim(),p_participant_ids:ids,p_kind:kind});
  if(error)throw error;status.textContent="Conversation created.";el("chatRecipients").selectedIndex=-1;el("chatGroupTitle").value="";
  await loadChatCentre();await openChatConversation(data);
 }catch(error){status.textContent=error.message||"Could not create the conversation.";}
 finally{button.disabled=false;}
}
async function sendChatMessage(event){
 event.preventDefault();if(!activeProfile||!activeChatId)return;
 const input=el("chatMessageInput"),body=input.value.trim();if(!body)return;
 const button=el("chatSendButton");button.disabled=true;
 const {error}=await supabase.from("chat_messages").insert({conversation_id:activeChatId,sender_id:activeProfile.id,body,message_type:el("chatMessageType").value,reply_to:activeChatReply?.id||null});
 button.disabled=false;
 if(error){alert("Message could not be sent: "+error.message);return;}
 input.value="";el("chatMessageType").value="text";activeChatReply=null;el("chatReplyPreview").hidden=true;
 await loadChatCentre();
}
el("chatNavButton")?.addEventListener("click",loadChatCentre);
el("chatReloadButton")?.addEventListener("click",loadChatCentre);
el("chatCreateButton")?.addEventListener("click",createChatConversation);
el("chatComposer")?.addEventListener("submit",sendChatMessage);
el("chatSearch")?.addEventListener("input",renderChatConversationList);
el("chatKind")?.addEventListener("change",()=>{el("chatGroupTitleWrap").hidden=el("chatKind").value!=="group";});
el("chatCancelReply")?.addEventListener("click",()=>{activeChatReply=null;el("chatReplyPreview").hidden=true;});

function startLiveUpdates() {
  if(liveChannel) supabase.removeChannel(liveChannel);
  liveChannel=supabase.channel("live-election-reports")
    .on("postgres_changes",{event:"*",schema:"public",table:"chat_messages"},()=>{loadChatCentre();})
    .on("postgres_changes",{event:"*",schema:"public",table:"election_reports"},()=>{loadLiveReports();loadOperationsAnalytics();loadCommandCentre();})
    .on("postgres_changes",{event:"*",schema:"public",table:"polling_unit_registry"},()=>{loadPollingUnitCentre();})
    .on("postgres_changes",{event:"*",schema:"public",table:"live_agent_locations"},()=>{loadLiveLocations();loadCommandCentre();})
    .on("postgres_changes",{event:"*",schema:"public",table:"election_result_submissions"},()=>{loadResultCentre();loadCandidateLiveResults();loadOperationsAnalytics();loadCommandCentre();})
    .on("postgres_changes",{event:"*",schema:"public",table:"election_result_tallies"},()=>{loadCandidateLiveResults();})
    .on("postgres_changes",{event:"*",schema:"public",table:"incident_cases"},()=>{loadIncidentCentre();loadOperationsAnalytics();loadCommandCentre();})
    .subscribe();
}

el("liveReportLgaFilter")?.addEventListener("change",loadLiveReports);
el("liveReportTypeFilter")?.addEventListener("change",loadLiveReports);
el("liveReportStatusFilter")?.addEventListener("change",loadLiveReports);
el("liveReportSearch")?.addEventListener("input",()=>{clearTimeout(window.liveReportSearchTimer);window.liveReportSearchTimer=setTimeout(loadLiveReports,250);});

async function sha256File(file) {
  if(!window.crypto?.subtle) throw new Error("This browser cannot calculate secure evidence fingerprints. Please use an updated browser over HTTPS.");
  const bytes=await file.arrayBuffer();
  const digest=await window.crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

const REPORT_DRAFT_DB="benue-election-watch-local";
function openReportDraftDb() {
  return new Promise((resolve,reject)=>{
    if(!("indexedDB" in window)){reject(new Error("This browser does not support on-device drafts."));return;}
    const request=indexedDB.open(REPORT_DRAFT_DB,1);
    request.onupgradeneeded=()=> {
      const db=request.result;
      if(!db.objectStoreNames.contains("drafts")) db.createObjectStore("drafts",{keyPath:"userId"});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error("Could not open local draft storage."));
  });
}
async function getReportDraft(userId) {
  const db=await openReportDraftDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("drafts","readonly");
    const request=tx.objectStore("drafts").get(userId);
    request.onsuccess=()=>resolve(request.result||null);
    request.onerror=()=>reject(request.error||new Error("Could not read saved draft."));
    tx.oncomplete=()=>db.close();
  });
}
async function putReportDraft(draft) {
  const db=await openReportDraftDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("drafts","readwrite");
    tx.objectStore("drafts").put(draft);
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error||new Error("Could not save draft."));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error("Draft save was cancelled."));};
  });
}
async function removeReportDraft(userId) {
  const db=await openReportDraftDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("drafts","readwrite");
    tx.objectStore("drafts").delete(userId);
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error||new Error("Could not delete saved draft."));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error("Draft deletion was cancelled."));};
  });
}
async function restoreReportDraft() {
  if(!activeProfile || !["agent","admin"].includes(activeProfile.role)) return;
  const status=el("reportDraftStatus");
  try {
    const draft=await getReportDraft(activeProfile.id);
    if(!draft) return;
    el("liveLga").value=draft.lga||"";
    el("liveWard").value=draft.ward||"";
    el("livePollingUnit").value=draft.polling_unit_name||"";
    el("livePollingCode").value=draft.polling_unit_code||"";
    el("liveReportType").value=draft.report_type||"opening";
    el("liveReportTitle").value=draft.title||"";
    el("liveReportDetails").value=draft.details||"";
    if(status) status.textContent="Saved draft restored from this device · "+new Date(draft.savedAt).toLocaleString()+". Add attachments again if needed.";
    if(el("deleteReportDraft")) el("deleteReportDraft").hidden=false;
  } catch(error) {
    if(status) status.textContent="On-device draft could not be restored: "+(error.message||"storage unavailable");
  }
}
el("saveReportDraft")?.addEventListener("click",async()=>{
  const status=el("reportDraftStatus");
  if(!activeProfile || !["agent","admin"].includes(activeProfile.role)) {
    if(status) status.textContent="Sign in as an agent or administrator to save a report draft.";
    return;
  }
  const draft={
    userId:activeProfile.id,
    lga:el("liveLga").value,
    ward:el("liveWard").value.trim(),
    polling_unit_name:el("livePollingUnit").value.trim(),
    polling_unit_code:el("livePollingCode").value.trim(),
    report_type:el("liveReportType").value,
    title:el("liveReportTitle").value.trim(),
    details:el("liveReportDetails").value.trim(),
    savedAt:new Date().toISOString()
  };
  try {
    await putReportDraft(draft);
    if(status) status.textContent="Draft saved on this device · "+new Date(draft.savedAt).toLocaleString()+". It has not been sent to the server.";
    if(el("deleteReportDraft")) el("deleteReportDraft").hidden=false;
  } catch(error) {
    if(status) status.textContent="Could not save draft: "+(error.message||"local storage unavailable");
  }
});
el("deleteReportDraft")?.addEventListener("click",async()=>{
  if(!activeProfile) return;
  try {
    await removeReportDraft(activeProfile.id);
    el("deleteReportDraft").hidden=true;
    el("reportDraftStatus").textContent="Saved draft deleted from this device.";
  } catch(error) {
    el("reportDraftStatus").textContent="Could not delete saved draft: "+(error.message||"storage unavailable");
  }
});

el("liveReportForm")?.addEventListener("submit",async event=>{
  event.preventDefault();
  const button=el("liveReportSubmit"), status=el("liveReportFormStatus");
  if(!activeProfile || !["agent","admin"].includes(activeProfile.role)) {
    status.textContent="Only signed-in agents and administrators can submit reports.";
    return;
  }
  const files=Array.from(el("liveReportMedia").files||[]);
  const allowed=["image/jpeg","image/png","image/webp","video/mp4","video/webm","video/quicktime"];
  if(files.length>5){status.textContent="Please attach no more than 5 files.";return;}
  if(files.some(file=>!allowed.includes(file.type)||file.size>50*1024*1024)) {
    status.textContent="Each attachment must be a JPG, PNG, WEBP, MP4, WEBM or MOV file no larger than 50 MB.";
    return;
  }
  button.disabled=true; status.textContent="Sending report…";
  let reportId=null, mediaFailures=0;
  try {
    const payload={
      created_by:activeProfile.id,
      lga:el("liveLga").value,
      ward:el("liveWard").value,
      polling_unit_name:el("livePollingUnit").selectedOptions[0]?.textContent||"",
      polling_unit_code:el("livePollingCode").value.trim()||null,
      polling_unit_id:el("livePollingUnit").value||null,
      report_type:el("liveReportType").value,
      incident_severity:el("liveReportType").value==="incident"?el("liveIncidentSeverity").value:null,
      title:el("liveReportTitle").value.trim(),
      details:el("liveReportDetails").value.trim(),
      observed_at:new Date().toISOString()
    };
    const {data:report,error}=await supabase.from("election_reports").insert(payload).select("*").single();
    if(error) throw error;
    reportId=report.id;
    for(const file of files) {
      let fingerprint;
      try { fingerprint=await sha256File(file); }
      catch(hashError) { mediaFailures++; continue; }
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-100);
      const unique=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+"-"+Math.random().toString(16).slice(2));
      const path=activeProfile.id+"/"+reportId+"/"+unique+"-"+safeName;
      const {error:uploadError}=await supabase.storage.from("election-evidence").upload(path,file,{contentType:file.type,upsert:false});
      if(uploadError){mediaFailures++;continue;}
      const {error:rowError}=await supabase.from("election_report_media").insert({
        report_id:reportId,uploaded_by:activeProfile.id,storage_path:path,
        media_type:file.type.startsWith("image/")?"image":"video",original_name:file.name,
        sha256:fingerprint,byte_size:file.size,mime_type:file.type,hash_algorithm:"SHA-256"
      });
      if(rowError) mediaFailures++;
    }
    el("liveReportForm").reset();
    if(el("incidentSeverityWrap"))el("incidentSeverityWrap").hidden=true;
    try {
      await removeReportDraft(activeProfile.id);
      if(el("deleteReportDraft")) el("deleteReportDraft").hidden=true;
      if(el("reportDraftStatus")) el("reportDraftStatus").textContent="Saved draft cleared because the report was submitted.";
    } catch(draftError) {
      if(el("reportDraftStatus")) el("reportDraftStatus").textContent="Report submitted, but the saved local draft could not be cleared. Delete it manually on this device.";
    }
    await loadIncidentCentre();
    status.textContent=mediaFailures
      ? "Report submitted. "+mediaFailures+" attachment(s) could not be saved; please retry those files in a follow-up report."
      : "Report submitted successfully. It is now available to authorised live-report viewers.";
    await loadLiveReports();
    await loadDashboardMetrics();
  } catch(error) {
    status.textContent=(reportId?"Report saved, but an additional step failed: ":"Report was not submitted: ")+(error.message||"Please try again.");
  } finally { button.disabled=false; }
});


const resultParties=[
 ["A","Egbe Benson Ijachi"],["ADC","Hembe Iorwase Herman"],["ADP","Nyibiam Kwaghshir"],["APC","Alia Hyacinth Iormem"],["APM","Adagba D. Iorhen"],["APP","Ujah Mercy Engole"],["DLA","Ochenehi Dominic"],["LP","Byuan Mathias Terwase"],["NDC","Shija Terhemba"],["NDP","Ochigbo Matthew Sunday"],["NRM","Wombo Terese Paul"],["PDP","Aondoakaa Michael Kaase"],["PRP","Chenge Roseline Ada"],["SDP","Hon Sebastine Tartenger"],["ZLP","Ogbe Simon Ocheme"]
];
function buildResultPartyInputs(){
 const host=el("resultPartyTallies");if(!host||host.dataset.ready)return;
 host.dataset.ready="1";
 resultParties.forEach(([code,name])=>{
  const row=document.createElement("div");row.className="result-party-row";
  const label=makeText("label","",code+" · "+name);
  const input=document.createElement("input");input.type="number";input.min="0";input.step="1";input.value="0";input.dataset.partyCode=code;input.dataset.candidateName=name;input.setAttribute("aria-label",code+" votes");
  row.append(label,input);host.append(row);
 });
}
function resultNumbers(){
 return {accredited:Number(el("resultAccredited")?.value),valid:Number(el("resultValid")?.value),rejected:Number(el("resultRejected")?.value),cast:Number(el("resultCast")?.value)};
}
function checkResultArithmetic(){
 const node=el("resultMathCheck");if(!node)return false;
 const n=resultNumbers();
 const tallySum=Array.from(document.querySelectorAll("#resultPartyTallies input")).reduce((sum,input)=>sum+Number(input.value||0),0);
 const fields=[n.accredited,n.valid,n.rejected,n.cast];
 const complete=fields.every(Number.isSafeInteger)&&fields.every(x=>x>=0);
 const balanced=complete&&n.valid+n.rejected===n.cast&&n.cast<=n.accredited&&tallySum===n.valid;
 if(!complete){node.className="result-math-check invalid";node.textContent="Enter whole-number figures in all four totals.";return false;}
 if(n.cast>n.accredited){node.className="result-math-check invalid";node.textContent="Total votes cast cannot exceed accredited voters.";return false;}
 if(n.valid+n.rejected!==n.cast){node.className="result-math-check invalid";node.textContent="Valid votes + rejected ballots must equal total votes cast.";return false;}
 if(tallySum!==n.valid){node.className="result-math-check invalid";node.textContent="Party vote entries total "+tallySum.toLocaleString()+"; they must equal total valid votes ("+n.valid.toLocaleString()+").";return false;}
 node.className="result-math-check valid";node.textContent="Arithmetic check passed · "+tallySum.toLocaleString()+" party votes = total valid votes. This checks arithmetic only, not authenticity.";return true;
}
["resultAccredited","resultValid","resultRejected","resultCast"].forEach(id=>el(id)?.addEventListener("input",checkResultArithmetic));
el("resultPartyTallies")?.addEventListener("input",checkResultArithmetic);

let currentResultExportRows=[];
let currentResultExportTallies=new Map();
function exportVisibleResultCsv(){
 if(!activeProfile||!currentResultExportRows.length){alert("There are no visible result submissions to export.");return;}
 const headers=["Submission ID","LGA","Ward","Polling Unit","INEC PU Code","Accredited Voters","Valid Votes","Rejected Ballots","Total Votes Cast",...resultParties.map(p=>p[0]+" Votes"),"Review Status","Observer Note","Reviewer Note","Submitted At"];
 const quote=value=>{let s=String(value??"");if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 const lines=[headers.map(quote).join(",")];
 currentResultExportRows.forEach(row=>{
  const tallyMap=currentResultExportTallies.get(row.id)||new Map();
  const values=[row.id,row.lga,row.ward,row.polling_unit_name,row.polling_unit_code,row.accredited_voters,row.total_valid_votes,row.rejected_ballots,row.total_votes_cast,...resultParties.map(p=>tallyMap.get(p[0])||0),row.status,row.observer_note,row.reviewer_note,row.created_at];
  lines.push(values.map(quote).join(","));
 });
 const blob=new Blob(["\uFEFF"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
 const url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="benue-election-results-"+new Date().toISOString().slice(0,10)+".csv";
 document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
el("exportResultCsv")?.addEventListener("click",exportVisibleResultCsv);

function resultStatusLabel(value){return String(value||"submitted").replace("_"," ");}


function drawAnalyticsBars(hostId,entries){
 const host=el(hostId);if(!host)return;host.replaceChildren();
 if(!entries.length){host.append(makeText("div","analytics-empty","No accessible records to chart yet."));return;}
 const max=Math.max(1,...entries.map(x=>x.value));
 entries.forEach(item=>{
  const row=document.createElement("div");row.className="analytics-bar-row";
  row.append(makeText("div","analytics-bar-label",item.label));
  const track=document.createElement("div");track.className="analytics-bar-track";
  const fill=document.createElement("div");fill.className="analytics-bar-fill";fill.style.width=(item.value/max*100)+"%";track.append(fill);
  row.append(track,makeText("div","analytics-bar-value",String(item.value)));host.append(row);
 });
}
async function loadOperationsAnalytics(){
 if(!el("analytics-centre"))return;
 if(!activeProfile){
  ["analyticsReportTotal","analyticsOpenIncidents","analyticsResultTotal","analyticsVerifiedResults"].forEach(id=>{if(el(id))el(id).textContent="—";});
  ["analyticsLgaBars","analyticsCategoryBars","analyticsDailyBars","analyticsIncidentBars","analyticsResultBars","staffChartLgaBars","staffChartCategoryBars","staffChartDailyBars"].forEach(id=>{if(el(id))drawAnalyticsBars(id,[]);});
  if(el("staffChartPeople"))el("staffChartPeople").replaceChildren();
  if(el("staffChartDetail"))el("staffChartDetail").hidden=true;
  if(el("staffChartAccess"))el("staffChartAccess").textContent="Sign in as an administrator or sub-manager to view the staff directory.";
  if(el("staffChartRecentReports"))el("staffChartRecentReports").replaceChildren();
  return;
 }
 const [reportsRes,incidentsRes,resultsRes,openCountRes,verifiedCountRes]=await Promise.all([
  supabase.from("election_reports").select("id,lga,report_type,status,created_at",{count:"exact"}).order("created_at",{ascending:false}).limit(1000),
  supabase.from("incident_cases").select("id,severity,status,created_at",{count:"exact"}).order("created_at",{ascending:false}).limit(1000),
  supabase.from("election_result_submissions").select("id,status,created_at",{count:"exact"}).order("created_at",{ascending:false}).limit(1000),
  supabase.from("incident_cases").select("id",{count:"exact",head:true}).in("status",["open","acknowledged","investigating"]),
  supabase.from("election_result_submissions").select("id",{count:"exact",head:true}).eq("status","verified")
 ]);
 if(reportsRes.error||incidentsRes.error||resultsRes.error||openCountRes.error||verifiedCountRes.error){
  if(el("analyticsUpdatedAt"))el("analyticsUpdatedAt").textContent="Analytics could not load all data. Check your account permissions or refresh.";
  return;
 }
 const reports=reportsRes.data||[],incidents=incidentsRes.data||[],results=resultsRes.data||[];
 const openIncidents=Number(openCountRes.count??incidents.filter(x=>["open","acknowledged","investigating"].includes(x.status)).length);
 if(el("analyticsReportTotal"))el("analyticsReportTotal").textContent=Number(reportsRes.count??reports.length).toLocaleString();
 if(el("analyticsOpenIncidents"))el("analyticsOpenIncidents").textContent=Number(openIncidents).toLocaleString();
 if(el("analyticsResultTotal"))el("analyticsResultTotal").textContent=Number(resultsRes.count??results.length).toLocaleString();
 if(el("analyticsVerifiedResults"))el("analyticsVerifiedResults").textContent=Number(verifiedCountRes.count??results.filter(x=>x.status==="verified").length).toLocaleString();
 const lgaCounts=new Map(),categoryCounts=new Map();
 reports.forEach(x=>{const lga=x.lga||"Not recorded",type=(x.report_type||"other").replaceAll("_"," ");lgaCounts.set(lga,(lgaCounts.get(lga)||0)+1);categoryCounts.set(type,(categoryCounts.get(type)||0)+1);});
 drawAnalyticsBars("analyticsLgaBars",[...lgaCounts].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,10));
 drawAnalyticsBars("analyticsCategoryBars",[...categoryCounts].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value));
 const today=new Date();today.setHours(0,0,0,0);
 const daily=[];
 for(let offset=6;offset>=0;offset--){
  const date=new Date(today);date.setDate(today.getDate()-offset);
  const key=date.toLocaleDateString();
  const value=reports.filter(x=>new Date(x.created_at).toLocaleDateString()===key).length;
  daily.push({label:date.toLocaleDateString(undefined,{weekday:"short"}),value});
 }
 drawAnalyticsBars("analyticsDailyBars",daily);
 const statusNames=[["open","Open"],["acknowledged","Acknowledged"],["investigating","Investigating"],["resolved","Resolved"],["closed","Closed"]];
 drawAnalyticsBars("analyticsIncidentBars",statusNames.map(([key,label])=>({label,value:incidents.filter(x=>x.status===key).length})));
 drawAnalyticsBars("analyticsResultBars",["submitted","under_review","verified","disputed"].map(key=>({label:key.replaceAll("_"," "),value:results.filter(x=>x.status===key).length})));
 if(el("analyticsCoverageNote"))el("analyticsCoverageNote").textContent="Counts use exact totals where shown. Charts are based on up to the latest 1,000 records visible to your account.";
 if(el("analyticsUpdatedAt"))el("analyticsUpdatedAt").textContent="Updated "+new Date().toLocaleString()+" · Latest accessible records";
 await loadStaffChartDirectory();
}
el("refreshAnalytics")?.addEventListener("click",loadOperationsAnalytics);

let selectedStaffChartId=null;
async function loadStaffChartDirectory(){
 const host=el("staffChartPeople");if(!host)return;
 const role=activeProfile?.role;
 if(!["admin","sub_manager"].includes(role)){
  host.replaceChildren();if(el("staffChartAccess"))el("staffChartAccess").textContent="Staff report charts are available to administrators and sub-managers only.";
  if(el("staffChartDetail"))el("staffChartDetail").hidden=true;
  return;
 }
 if(el("staffChartAccess"))el("staffChartAccess").textContent=role==="admin"
  ?"All administrator and agent accounts visible to the statewide administrator are listed below."
  :"Only agents assigned to your team are listed here.";
 const {data:people,error}=await supabase.from("profiles").select("id,full_name,email,role").in("role",["admin","agent"]).order("role").order("full_name");
 if(error){host.textContent="Could not load authorised account list: "+error.message;return;}
 host.replaceChildren();
 (people||[]).forEach(person=>{
  const button=document.createElement("button");button.type="button";button.className="staff-chart-person "+person.role+(person.id===selectedStaffChartId?" active":"");
  const copy=document.createElement("span");copy.append(makeText("strong","",person.full_name||person.email||"Account"),makeText("small","",person.email||"Email not listed"));
  button.append(copy,makeText("b","",person.role==="admin"?"ADMIN":"AGENT"));
  button.addEventListener("click",()=>{selectedStaffChartId=person.id;host.querySelectorAll("button").forEach(x=>x.classList.remove("active"));button.classList.add("active");loadStaffChartForPerson(person);});
  host.append(button);
 });
 if(!people?.length){host.append(makeText("p","live-empty","No administrator or agent profiles are visible to this account."));if(el("staffChartDetail"))el("staffChartDetail").hidden=true;return;}
 const selected=(people||[]).find(x=>x.id===selectedStaffChartId)||(people||[])[0];
 selectedStaffChartId=selected.id;
 host.querySelectorAll("button").forEach((b,i)=>{if((people||[])[i].id===selected.id)b.classList.add("active");});
 await loadStaffChartForPerson(selected);
}
async function loadStaffChartForPerson(person){
 if(!person||!el("staffChartDetail"))return;
 const {data:reports,error}=await supabase.from("election_reports").select("id,lga,ward,polling_unit_name,report_type,status,title,created_at").eq("created_by",person.id).order("created_at",{ascending:false}).limit(1000);
 if(error){el("staffChartRecentReports").textContent="Report data is unavailable for this account.";return;}
 const rows=reports||[];
 el("staffChartDetail").hidden=false;
 el("staffChartSelectedName").textContent=(person.full_name||person.email||"Account")+" · "+roleName(person.role);
 el("staffChartReportCount").textContent=String(rows.length);
 el("staffChartVerifiedCount").textContent=String(rows.filter(x=>x.status==="verified").length);
 el("staffChartDisputedCount").textContent=String(rows.filter(x=>x.status==="disputed").length);
 const countBy=(key)=>{const m=new Map();rows.forEach(x=>{const k=x[key]||"Not recorded";m.set(k,(m.get(k)||0)+1);});return [...m].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,10);};
 drawAnalyticsBars("staffChartLgaBars",countBy("lga"));
 drawAnalyticsBars("staffChartCategoryBars",countBy("report_type").map(x=>({...x,label:x.label.replaceAll("_"," ")})));
 const today=new Date();today.setHours(0,0,0,0);const daily=[];
 for(let offset=6;offset>=0;offset--){const d=new Date(today);d.setDate(today.getDate()-offset);daily.push({label:d.toLocaleDateString(undefined,{weekday:"short"}),value:rows.filter(x=>new Date(x.created_at).toLocaleDateString()===d.toLocaleDateString()).length});}
 drawAnalyticsBars("staffChartDailyBars",daily);
 const recent=el("staffChartRecentReports");recent.replaceChildren(makeText("h4","","Recent reports"));
 rows.slice(0,8).forEach(row=>{const item=makeText("div","staff-chart-report",row.title+" · "+(row.lga||"LGA not recorded")+" · "+(row.ward||"Ward not recorded")+" · "+row.status.replaceAll("_"," ")+" · "+new Date(row.created_at).toLocaleString());recent.append(item);});
 if(!rows.length)recent.append(makeText("p","live-empty","This account has not submitted any reports yet."));
}

async function loadCandidateLiveResults(){
 const host=el("candidateLiveResults");if(!host)return;
 if(activeProfile?.role!=="candidate"){
  host.replaceChildren(makeText("div","live-empty","Sign in with an authorised candidate account to view this dashboard."));
  ["candidateResultTotal","candidateResultPending","candidateResultVerified","candidateResultDisputed"].forEach(id=>{if(el(id))el(id).textContent="—";});
  return;
 }
 const {data:rows,error}=await supabase.from("election_result_submissions").select("id,lga,ward,polling_unit_name,polling_unit_code,accredited_voters,total_valid_votes,rejected_ballots,total_votes_cast,status,created_at").order("created_at",{ascending:false}).limit(150);
 if(error){host.replaceChildren(makeText("div","live-empty","Live results could not be loaded: "+error.message));return;}
 const all=rows||[];
 const counts={total:all.length,pending:all.filter(x=>["submitted","under_review"].includes(x.status)).length,verified:all.filter(x=>x.status==="verified").length,disputed:all.filter(x=>x.status==="disputed").length};
 [["candidateResultTotal",counts.total],["candidateResultPending",counts.pending],["candidateResultVerified",counts.verified],["candidateResultDisputed",counts.disputed]].forEach(([id,value])=>{if(el(id))el(id).textContent=String(value);});
 if(!all.length){host.replaceChildren(makeText("div","live-empty","No result submissions have been received yet."));return;}
 const ids=all.map(x=>x.id);
 const {data:tallies,error:tallyError}=await supabase.from("election_result_tallies").select("submission_id,party_code,candidate_name,votes").in("submission_id",ids);
 if(tallyError){host.replaceChildren(makeText("div","live-empty","Result vote tallies are temporarily unavailable."));return;}
 const byId=new Map(),candidateTotals=new Map(),lgaTotals=new Map();
 (tallies||[]).forEach(t=>{
  if(!byId.has(t.submission_id))byId.set(t.submission_id,[]);
  byId.get(t.submission_id).push(t);
  const label=(t.candidate_name||t.party_code||"Unlabelled").trim();
  candidateTotals.set(label,(candidateTotals.get(label)||0)+Number(t.votes||0));
 });
 all.forEach(row=>{const key=row.lga||"Not recorded";lgaTotals.set(key,(lgaTotals.get(key)||0)+1);});
 drawAnalyticsBars("candidateVoteBars",[...candidateTotals].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,12));
 drawAnalyticsBars("candidateLgaBars",[...lgaTotals].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,10));
 const fragment=document.createDocumentFragment();
 all.forEach(row=>{
  const card=document.createElement("article");card.className="candidate-result-card";
  card.append(makeText("div","live-report-meta",row.lga+" LGA · "+row.ward+" Ward"));
  card.append(makeText("h4","",row.polling_unit_name+(row.polling_unit_code?" · "+row.polling_unit_code:"")));
  card.append(makeText("div","live-report-meta","Updated "+new Date(row.created_at).toLocaleString()+" · "+row.status.replaceAll("_"," ").toUpperCase()));
  card.append(makeText("p","live-report-body","Accredited: "+row.accredited_voters+" · Valid votes: "+row.total_valid_votes+" · Rejected: "+row.rejected_ballots+" · Votes cast: "+row.total_votes_cast));
  const tallyWrap=document.createElement("div");tallyWrap.className="candidate-result-tallies";
  (byId.get(row.id)||[]).forEach(t=>{const tally=makeText("div","candidate-result-tally",(t.candidate_name||t.party_code));tally.append(makeText("strong","",Number(t.votes).toLocaleString()+" votes"));tallyWrap.append(tally);});
  if(!(byId.get(row.id)||[]).length)tallyWrap.append(makeText("div","candidate-result-tally","Party tallies not yet available."));
  card.append(tallyWrap);fragment.append(card);
 });
 host.replaceChildren(fragment);
}
el("candidateResultsRefresh")?.addEventListener("click",loadCandidateLiveResults);

async function loadIncidentCentre(){
 const host=el("incidentQueue");if(!host)return;
 const role=activeProfile?.role;
 el("incidentCentreAccess").textContent=!role?"Sign in to view incidents available to your account.":role==="admin"?"Administrator response desk: statewide incident queue, assignment and status controls.":role==="sub_manager"?"Team response view: incidents submitted by you and agents assigned to you.":"Agent view: incidents from your own submitted reports.";
 if(!role){host.replaceChildren(makeText("div","live-empty","Sign in to load incident cases."));return;}
 let query=supabase.from("incident_cases").select("*").order("created_at",{ascending:false}).limit(200);
 const status=el("incidentStatusFilter")?.value,priority=el("incidentSeverityFilter")?.value,lga=el("incidentLgaFilter")?.value;
 if(status)query=query.eq("status",status);if(priority)query=query.eq("severity",priority);
 const {data:cases,error}=await query;
 if(error){host.replaceChildren(makeText("div","live-empty","Could not load incident queue: "+error.message));return;}
 const ids=(cases||[]).map(x=>x.report_id);
 let reports=[];
 if(ids.length){const r=await supabase.from("election_reports").select("id,lga,ward,polling_unit_name,polling_unit_code,title,details,observed_at,created_at,created_by").in("id",ids);if(r.error){host.replaceChildren(makeText("div","live-empty","Incident report details could not be loaded."));return;}reports=r.data||[];}
 const reportMap=new Map(reports.map(x=>[x.id,x]));
 const visible=(cases||[]).filter(x=>{const r=reportMap.get(x.report_id);return r&&(!lga||r.lga===lga);});
 if(el("incidentOpenCount"))el("incidentOpenCount").textContent=String((cases||[]).filter(x=>["open","acknowledged","investigating"].includes(x.status)).length);
 if(el("incidentCriticalCount"))el("incidentCriticalCount").textContent=String((cases||[]).filter(x=>x.severity==="critical"&&!["resolved","closed"].includes(x.status)).length);
 const criticalCount=(cases||[]).filter(x=>x.severity==="critical"&&!["resolved","closed"].includes(x.status)).length;
 if(el("incidentCriticalAlert"))el("incidentCriticalAlert").hidden=criticalCount===0;
 if(el("incidentCriticalAlertText"))el("incidentCriticalAlertText").textContent=criticalCount+" critical incident(s) remain unresolved. Review and assign a response owner.";
 if(el("incidentActiveCount"))el("incidentActiveCount").textContent=String((cases||[]).filter(x=>x.status==="investigating").length);
 if(el("incidentResolvedCount"))el("incidentResolvedCount").textContent=String((cases||[]).filter(x=>["resolved","closed"].includes(x.status)).length);
 if(!visible.length){host.replaceChildren(makeText("div","live-empty","No incidents match this queue view."));return;}
 const assignedIds=[...new Set(visible.map(x=>x.assigned_to).filter(Boolean))];
 let staff=[];
 if(role==="admin"||assignedIds.length){let q=supabase.from("profiles").select("id,full_name,email,role");if(role!=="admin")q=q.in("id",assignedIds);const s=await q;if(!s.error)staff=s.data||[];}
 const staffMap=new Map(staff.map(x=>[x.id,x.full_name||x.email||"Authorised reviewer"]));
 const fragment=document.createDocumentFragment();
 for(const item of visible){
  const report=reportMap.get(item.report_id),card=document.createElement("article");
  card.className="incident-case-card priority-"+item.severity;
  const head=document.createElement("div");head.className="incident-case-head";
  const title=document.createElement("div");
  title.append(makeText("div","incident-case-meta",report.lga+" LGA · "+report.ward+" Ward · "+report.polling_unit_name));
  title.append(makeText("h4","",report.title));
  title.append(makeText("div","incident-case-meta","Observed "+new Date(report.observed_at).toLocaleString()+" · Reported "+new Date(report.created_at).toLocaleString()));
  const badges=document.createElement("div");badges.append(makeText("span","incident-priority",item.severity+" priority"),makeText("span","live-status "+item.status," "+item.status.replace("_"," ")));
  head.append(title,badges);card.append(head);
  card.append(makeText("p","incident-case-detail",report.details));
  card.append(makeText("div","incident-case-meta","Case opened "+new Date(item.created_at).toLocaleString()+" · Assigned to "+(staffMap.get(item.assigned_to)||"Not assigned")));
  if(item.response_note)card.append(makeText("p","incident-case-detail","Latest response note: "+item.response_note));
  if(role==="admin"||item.assigned_to===activeProfile.id){
   const controls=document.createElement("div");controls.className="incident-case-admin";
   const makeSelect=(label,options,current)=>{const wrap=document.createElement("label");wrap.append(document.createTextNode(label));const s=document.createElement("select");options.forEach(([v,l])=>s.add(new Option(l,v)));s.value=current||options[0][0];wrap.append(s);return {wrap,select:s};};
   const sev=makeSelect("Priority",[["critical","Critical"],["high","High"],["medium","Medium"],["low","Low"]],item.severity);
   const st=makeSelect("Case status",[["open","Open"],["acknowledged","Acknowledged"],["investigating","Investigating"],["resolved","Resolved"],["closed","Closed"]],item.status);
   const ass=role==="admin"?makeSelect("Assigned reviewer",[["","Unassigned"],...staff.map(x=>[x.id,(x.full_name||x.email||"Reviewer")+" · "+x.role])],item.assigned_to||""):null;
   const note=document.createElement("textarea");note.maxLength=2500;note.placeholder="Response action / reviewer note (required when making a change)";
   const save=document.createElement("button");save.type="button";save.className="live-action";save.textContent="Save incident update";
   save.addEventListener("click",async()=>{
    if(!note.value.trim()&&sev.select.value===item.severity&&st.select.value===item.status&&(!ass||ass.select.value===(item.assigned_to||""))){alert("Make a change and add a short response note.");return;}
    if(!note.value.trim()){alert("A response note is required for every incident update.");note.focus();return;}
    save.disabled=true;
    const update={severity:sev.select.value,status:st.select.value,response_note:note.value.trim(),updated_by:activeProfile.id,updated_at:new Date().toISOString()};
    if(ass)update.assigned_to=ass.select.value||null;
    const {error:updateError}=await supabase.from("incident_cases").update(update).eq("id",item.id);
    save.disabled=false;
    if(updateError)alert("Could not save incident update: "+updateError.message);else await loadIncidentCentre();
   });
   controls.append(sev.wrap,st.wrap);if(ass)controls.append(ass.wrap);controls.append(note,save);card.append(controls);
  }
  const history=document.createElement("details");history.className="incident-audit";
  history.append(makeText("summary","","Case activity history"));
  const {data:events,error:auditError}=await supabase.from("incident_case_audit").select("event_type,old_severity,new_severity,old_status,new_status,old_assigned_to,new_assigned_to,note,created_at,actor_id").eq("incident_id",item.id).order("created_at",{ascending:true});
  if(auditError)history.append(makeText("p","","Activity history is not available."));
  else if(!events?.length)history.append(makeText("p","","No activity recorded yet."));
  else events.forEach(ev=>history.append(makeText("p","",ev.event_type.replaceAll("_"," ")+" · "+new Date(ev.created_at).toLocaleString()+(ev.note?" · "+ev.note:""))));
  card.append(history);fragment.append(card);
 }
 host.replaceChildren(fragment);
}
[ "incidentStatusFilter","incidentSeverityFilter","incidentLgaFilter" ].forEach(id=>el(id)?.addEventListener("change",loadIncidentCentre));
el("liveReportType")?.addEventListener("change",()=>{
 const show=el("liveReportType").value==="incident";
 el("incidentSeverityWrap").hidden=!show;
});

async function loadResultCentre(){
 const feed=el("resultSubmissionFeed");if(!feed)return;
 buildResultPartyInputs();
 const role=activeProfile?.role;
 if(el("exportResultCsv"))el("exportResultCsv").hidden=!role;
 el("resultSubmissionForm").hidden=!(role==="agent"||role==="admin");
 el("resultCentreAccess").textContent=!role
  ?"Sign in as an authorised agent, sub-manager or administrator to access result submissions."
  :role==="admin"?"Administrator access: view all visible result submissions and record review decisions."
  :role==="sub_manager"?"Team access: view submissions from agents assigned to you."
  :"Agent access: submit and review your own result submissions.";
 if(!role){feed.replaceChildren(makeText("div","live-empty","Sign in to view result submissions."));return;}
 let query=supabase.from("election_result_submissions").select("*").order("created_at",{ascending:false}).limit(100);
 const statusFilter=el("resultStatusFilter")?.value,lgaFilter=el("resultLgaFilter")?.value;
 if(statusFilter)query=query.eq("status",statusFilter);if(lgaFilter)query=query.eq("lga",lgaFilter);
 const {data:rows,error}=await query;
 if(error){feed.replaceChildren(makeText("div","live-empty","Could not load result submissions: "+error.message));return;}
 const allRows=rows||[];
 const {count:total}=await supabase.from("election_result_submissions").select("id",{count:"exact",head:true});
 if(el("resultTotalCount"))el("resultTotalCount").textContent=String(total??allRows.length);
 if(el("resultPendingCount"))el("resultPendingCount").textContent=String(allRows.filter(x=>["submitted","under_review"].includes(x.status)).length);
 if(el("resultVerifiedCount"))el("resultVerifiedCount").textContent=String(allRows.filter(x=>x.status==="verified").length);
 if(el("resultDisputedCount"))el("resultDisputedCount").textContent=String(allRows.filter(x=>x.status==="disputed").length);
 if(!allRows.length){feed.replaceChildren(makeText("div","live-empty","No result submissions match this view yet."));return;}
 const ids=allRows.map(x=>x.id);
 currentResultExportRows=allRows;
 const [talliesRes,evidenceRes,auditRes]=await Promise.all([
  supabase.from("election_result_tallies").select("*").in("submission_id",ids),
  supabase.from("election_result_evidence").select("*").in("submission_id",ids),
  supabase.from("election_result_audit").select("*").in("submission_id",ids).order("created_at",{ascending:true})
 ]);
 const tallyMap=new Map(),evidenceMap=new Map(),auditMap=new Map();
 (talliesRes.data||[]).forEach(x=>{if(!tallyMap.has(x.submission_id))tallyMap.set(x.submission_id,[]);tallyMap.get(x.submission_id).push(x);});
 currentResultExportTallies=new Map();
 (talliesRes.data||[]).forEach(x=>{if(!currentResultExportTallies.has(x.submission_id))currentResultExportTallies.set(x.submission_id,new Map());currentResultExportTallies.get(x.submission_id).set(x.party_code,Number(x.votes));});
 (evidenceRes.data||[]).forEach(x=>evidenceMap.set(x.submission_id,x));
 (auditRes.data||[]).forEach(x=>{if(!auditMap.has(x.submission_id))auditMap.set(x.submission_id,[]);auditMap.get(x.submission_id).push(x);});
 const fragment=document.createDocumentFragment();
 for(const row of allRows){
  const card=document.createElement("article");card.className="result-submission-card";
  const top=document.createElement("div");top.className="live-report-top";
  const heading=document.createElement("div");
  heading.append(makeText("div","live-report-meta",row.lga+" LGA · "+row.ward+" Ward"));
  heading.append(makeText("h4","",row.polling_unit_name+(row.polling_unit_code?" · "+row.polling_unit_code:"")));
  heading.append(makeText("div","live-report-meta","Submitted "+new Date(row.created_at).toLocaleString()));
  top.append(heading,makeText("span","live-status "+row.status,resultStatusLabel(row.status)));card.append(top);
  const nums=document.createElement("div");nums.className="result-number-grid";
  [["Accredited voters",row.accredited_voters],["Valid votes",row.total_valid_votes],["Rejected ballots",row.rejected_ballots],["Total votes cast",row.total_votes_cast]].forEach(([label,value])=>{
   const box=document.createElement("div");box.append(makeText("strong","",Number(value).toLocaleString()),makeText("span","",label));nums.append(box);
  });card.append(nums);
  const tallyList=document.createElement("div");tallyList.className="result-tally-list";
  (tallyMap.get(row.id)||[]).sort((a,b)=>a.party_code.localeCompare(b.party_code)).forEach(t=>{
   const line=document.createElement("div");line.append(makeText("span","",t.party_code+" · "+t.candidate_name),makeText("strong","",Number(t.votes).toLocaleString()));tallyList.append(line);
  });
  if(tallyList.childNodes.length)card.append(tallyList);
  if(row.observer_note)card.append(makeText("p","live-report-body",row.observer_note));
  const evidence=evidenceMap.get(row.id);
  if(evidence){
   const {data:urlData}=await supabase.storage.from("election-evidence").createSignedUrl(evidence.storage_path,3600);
   if(urlData?.signedUrl){const link=document.createElement("a");link.className="result-evidence-link";link.href=urlData.signedUrl;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open attached result-sheet evidence";card.append(link);}
   if(evidence.sha256)card.append(makeText("div","result-audit-line","SHA-256: "+evidence.sha256+" · "+(Number(evidence.byte_size||0)/1024/1024).toFixed(2)+" MB"));
  }
  const history=auditMap.get(row.id)||[];
  history.forEach(ev=>card.append(makeText("div","result-audit-line",(ev.event_type==="result_submitted"?"Submission recorded":"Review "+resultStatusLabel(ev.previous_status)+" → "+resultStatusLabel(ev.new_status))+" · "+new Date(ev.created_at).toLocaleString()+(ev.reviewer_note?" · "+ev.reviewer_note:""))));
  if(row.reviewer_note)card.append(makeText("p","report-review-note","Reviewer note: "+row.reviewer_note));
  if(role==="admin"&&row.status!=="verified"&&row.status!=="disputed"){
   const tools=document.createElement("div");tools.className="result-review-tools";
   const select=document.createElement("select");[["under_review","Under review"],["verified","Verified"],["disputed","Disputed"]].forEach(([v,l])=>select.add(new Option(l,v)));select.value=row.status==="under_review"?"under_review":"under_review";
   const note=document.createElement("textarea");note.rows=2;note.maxLength=2000;note.placeholder="Reviewer note required for every decision";
   const save=document.createElement("button");save.type="button";save.className="live-action";save.textContent="Save review decision";
   save.addEventListener("click",async()=>{
    if(!note.value.trim()){alert("Please enter a reviewer note.");note.focus();return;}
    if(select.value===row.status){alert("Choose a different review status.");return;}
    save.disabled=true;
    const {error:updateError}=await supabase.from("election_result_submissions").update({status:select.value,reviewer_note:note.value.trim(),reviewed_by:activeProfile.id,reviewed_at:new Date().toISOString()}).eq("id",row.id);
    save.disabled=false;
    if(updateError)alert("Could not save review decision: "+updateError.message);else await loadResultCentre();
   });
   tools.append(select,note,save);card.append(tools);
  }
  fragment.append(card);
 }
 feed.replaceChildren(fragment);
}
el("resultStatusFilter")?.addEventListener("change",loadResultCentre);
el("resultLgaFilter")?.addEventListener("change",loadResultCentre);
el("resultSubmissionForm")?.addEventListener("submit",async event=>{
 event.preventDefault();
 const status=el("resultFormStatus"),button=el("resultSubmitButton");
 if(!activeProfile||!["agent","admin"].includes(activeProfile.role)){status.textContent="Only authorised agents and administrators can submit results.";return;}
 if(!checkResultArithmetic()){status.textContent="Please correct the arithmetic before submitting.";return;}
 const file=el("resultEvidenceFile").files?.[0]||null;
 if(file&&(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>15*1024*1024)){status.textContent="Choose a JPG, PNG or WEBP image no larger than 15 MB.";return;}
 const n=resultNumbers();
 const tallies=Array.from(document.querySelectorAll("#resultPartyTallies input")).map(input=>({party_code:input.dataset.partyCode,candidate_name:input.dataset.candidateName,votes:Number(input.value||0)})).filter(x=>x.votes>0);
 button.disabled=true;status.textContent="Preparing secure submission…";
 let uploadedPath=null;
 try{
  let evidence=null;
  if(file){
   const fingerprint=await sha256File(file);
   const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-90);
   uploadedPath=activeProfile.id+"/results/"+(crypto.randomUUID?crypto.randomUUID():String(Date.now()))+"-"+safeName;
   const {error:uploadError}=await supabase.storage.from("election-evidence").upload(uploadedPath,file,{contentType:file.type,upsert:false});
   if(uploadError)throw uploadError;
   evidence={storage_path:uploadedPath,original_name:file.name,mime_type:file.type,byte_size:file.size,sha256:fingerprint};
  }
  const {data:submissionId,error}=await supabase.rpc("submit_election_result",{
   p_lga:el("resultLga").value,p_ward:el("resultWard").value.trim(),p_polling_unit_name:el("resultPollingUnit").value.trim(),
   p_polling_unit_code:el("resultPollingCode").value.trim()||null,p_accredited_voters:n.accredited,
   p_total_valid_votes:n.valid,p_rejected_ballots:n.rejected,p_total_votes_cast:n.cast,
   p_observer_note:el("resultObserverNote").value.trim()||null,p_tallies:tallies,p_evidence:evidence
  });
  if(error)throw error;
  el("resultSubmissionForm").reset();
  document.querySelectorAll("#resultPartyTallies input").forEach(input=>input.value="0");
  checkResultArithmetic();
  status.textContent="Result submitted successfully for independent review · Reference "+submissionId;
  await loadResultCentre();
 }catch(error){
  if(uploadedPath)await supabase.storage.from("election-evidence").remove([uploadedPath]);
  status.textContent="Result was not submitted: "+(error.message||"Please try again.");
 }finally{button.disabled=false;}
});

el("newUserRole").addEventListener("change",()=>{
  if(activeProfile?.role==="admin") el("assignedManagerWrap").hidden=el("newUserRole").value!=="agent";
  if(el("newUserParty"))el("newUserParty").required=activeProfile?.role==="admin";
});

function normaliseNigerianPhone(value){
 let phone=String(value||"").replace(/[\s()-]/g,"");
 if(/^0[789][01]\d{8}$/.test(phone))phone="+234"+phone.slice(1);
 if(/^234[789][01]\d{8}$/.test(phone))phone="+"+phone;
 return phone;
}
async function requestPhoneCode(phone,statusId){
 const output=el(statusId),number=normaliseNigerianPhone(phone);
 if(!/^\+[1-9]\d{7,14}$/.test(number)){if(output)output.textContent="Enter a valid phone number, e.g. 08012345678 or +2348012345678.";return;}
 try{
  const {error}=await supabase.auth.signInWithOtp({phone:number,options:{shouldCreateUser:false}});
  if(error)throw error;
  if(output)output.textContent="SMS verification code sent to "+number+". Check your phone.";
 }catch(error){if(output)output.textContent=error.message||"Could not send SMS code. SMS provider setup may be required.";}
}
async function completePhoneLogin(phone,token,expectedRole,selectedParty,statusId){
 const output=el(statusId);
 try{
  const number=normaliseNigerianPhone(phone);
  if(!/^\+[1-9]\d{7,14}$/.test(number))throw new Error("Enter a valid phone number.");
  if(!/^\d{6}$/.test(String(token||"").trim()))throw new Error("Enter the 6-digit SMS code.");
  suppressAutoProfileLoad=true;
  const {data,error}=await supabase.auth.verifyOtp({phone:number,token:String(token).trim(),type:"sms"});
  if(error)throw error;
  const {data:sync,error:syncError}=await supabase.functions.invoke("manage-user",{body:{action:"sync-phone-verification"}});
  if(syncError)throw syncError;if(sync?.error)throw new Error(sync.error);
  const {data:profile,error:profileError}=await supabase.from("profiles").select("id,role,party_id,account_status,is_active,phone_verified_at").eq("id",data.user.id).single();
  if(profileError)throw profileError;
  if(expectedRole&&profile.role!==expectedRole)throw new Error("This phone number is not registered for the selected account type.");
  if(profile.role!=="admin"&&(!selectedParty||profile.party_id!==selectedParty))throw new Error("The selected party does not match this member's registered party.");
  if(profile.role!=="admin"&&profile.account_status!=="approved"){
   if(output)output.textContent="Your phone is verified. Your registration is awaiting Super Admin approval. You can sign in after approval.";
   await supabase.auth.signOut();return;
  }
  if(!profile.is_active){if(output)output.textContent="This account is deactivated. Contact the Super Admin.";await supabase.auth.signOut();return;}
  await loadProfile(data.user);if(output)output.textContent="Phone verified. Signed in successfully.";
 }catch(error){
  if(output)output.textContent=error.message||"Phone verification failed.";else setStatus(error.message||"Phone verification failed.",true);
  if((await supabase.auth.getSession()).data.session)await supabase.auth.signOut();
 }finally{suppressAutoProfileLoad=false;}
}
function syncLoginMethodFields(){
 const admin=el("loginRole")?.value==="admin";
 if(el("loginEmailWrap"))el("loginEmailWrap").hidden=false;
 if(el("loginPasswordWrap"))el("loginPasswordWrap").hidden=false;
 if(el("loginPartyWrap"))el("loginPartyWrap").hidden=admin;
 if(el("loginEmail")&&admin)el("loginEmail").value="reeceaondonenge@gmail.com";
 if(el("loginPhoneWrap"))el("loginPhoneWrap").hidden=true;
 if(el("loginOtpWrap"))el("loginOtpWrap").hidden=true;
 if(el("loginSendOtp"))el("loginSendOtp").hidden=true;
}
el("loginRole")?.addEventListener("change",()=>{syncLoginMethodFields();syncLoginPartyRequirement();});
async function completeEmailPasswordLogin(email,password,expectedRole,selectedParty,statusId){
 const output=el(statusId);
 try{
  const {data,error}=await supabase.auth.signInWithPassword({email:String(email||"").trim().toLowerCase(),password});
  if(error)throw error;
  const {data:profile,error:profileError}=await supabase.from("profiles").select("id,role,party_id,account_status,is_active").eq("id",data.user.id).single();
  if(profileError)throw profileError;
  if(expectedRole&&profile.role!==expectedRole)throw new Error("This email is not registered for the selected account type.");
  if(profile.role!=="admin"&&(!selectedParty||profile.party_id!==selectedParty))throw new Error("The selected party does not match this member's registered party.");
  if(profile.role!=="admin"&&profile.account_status!=="approved"){if(output)output.textContent="Your registration is awaiting Super Admin approval. Contact the Super Admin.";await supabase.auth.signOut();return;}
  if(!profile.is_active){if(output)output.textContent="This account is deactivated. Contact the Super Admin.";await supabase.auth.signOut();return;}
  if(typeof window.runFiveCountOverlay==="function")await window.runFiveCountOverlay("Password accepted · opening your workspace…");
  await loadProfile(data.user);if(output)output.textContent="Signed in successfully.";
 }catch(error){if(output)output.textContent=error.message||"Sign-in failed.";else setStatus(error.message||"Sign-in failed.",true);if((await supabase.auth.getSession()).data.session)await supabase.auth.signOut();}
}
el("loginForm").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;if(button)button.disabled=true;
 const role=el("loginRole").value;
 await completeEmailPasswordLogin(el("loginEmail").value,el("loginPassword").value,role,role==="admin"?null:el("loginParty").value,"authStatus");
 if(button)button.disabled=false;
});
el("candidateLoginForm")?.addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;if(button)button.disabled=true;
 await completeEmailPasswordLogin(el("candidateLoginEmail").value,el("candidateLoginPassword").value,"candidate",el("candidateLoginParty").value,"candidateLoginStatus");
 if(button)button.disabled=false;
});


async function performSuperAdminAction(memberId,decision){
 if(!window.confirm(decision==="approve"?"Approve this member?":decision==="reject"?"Reject this registration?":decision==="deactivate"?"Deactivate this account?":"Reactivate this account?"))return;
 const {data,error}=await supabase.functions.invoke("manage-user",{body:{action:"member-action",member_id:memberId,decision}});
 if(error)throw error;if(data?.error)throw new Error(data.error);
 await loadSuperAdminMembers();await loadManagedAccounts();
}
async function loadSuperAdminManagers(){
 const select=el("superAdminNewManager");if(!select||activeProfile?.role!=="admin")return;
 const {data,error}=await supabase.from("profiles").select("id,full_name,phone,email").eq("role","sub_manager").eq("account_status","approved").eq("is_active",true).order("full_name");
 select.replaceChildren(new Option("No sub-manager assignment",""));
 if(error){select.add(new Option("Could not load sub-managers",""));return;}
 (data||[]).forEach(person=>select.add(new Option((person.full_name||person.phone||person.email||"Sub-manager"),person.id)));
}
el("superAdminNewRole")?.addEventListener("change",()=>{
 const isAgent=el("superAdminNewRole").value==="agent";
 if(el("superAdminManagerWrap"))el("superAdminManagerWrap").hidden=!isAgent;
});
el("superAdminRegisterForm")?.addEventListener("submit",async event=>{
 event.preventDefault();const form=el("superAdminRegisterForm"),button=form.querySelector('button[type="submit"]'),status=el("superAdminRegisterStatus");
 if(activeProfile?.role!=="admin"){status.textContent="Only the signed-in Super Admin can register and assign member roles.";return;}
 const email=el("superAdminNewEmail").value.trim().toLowerCase(),password=el("superAdminNewPassword").value;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){status.textContent="Enter a valid email address.";return;}
 if(password.length<10||password!==el("superAdminConfirmPassword").value){status.textContent="Passwords must match and contain at least 10 characters.";return;}
 const role=el("superAdminNewRole").value,partyId=el("superAdminNewParty").value;
 if(!partyId){status.textContent="Select the member's political party.";return;}
 button.disabled=true;status.textContent="Creating member login…";
 try{
  const {data,error}=await supabase.functions.invoke("manage-user",{body:{action:"create",full_name:el("superAdminNewName").value.trim(),email,password,role,party_id:partyId,manager_id:role==="agent"?(el("superAdminNewManager").value||null):null}});
  if(error)throw error;if(data?.error)throw new Error(data.error);
  status.textContent="Login created for "+email+". It is pending your approval. No email or phone verification is required. Share the initial password securely and separately.";
  form.reset();await loadSuperAdminMembers();await loadManagedAccounts();await loadSuperAdminManagers();
 }catch(error){status.textContent=error.message||"Member registration failed.";}finally{button.disabled=false;}
});
async function loadSuperAdminMembers(){
 const host=el("superAdminMembers");if(!host)return;
 if(activeProfile?.role!=="admin"){host.replaceChildren();return;}
 host.replaceChildren(makeText("p","live-empty","Loading all member registrations…"));
 const {data,error}=await supabase.from("profiles").select("id,full_name,email,role,party_id,account_status,is_active,created_at,party:political_parties(code)").neq("role","admin").order("created_at",{ascending:false});
 if(error){host.textContent="Could not load members: "+error.message;return;}
 const rows=data||[],pending=rows.filter(r=>r.account_status==="pending").length,active=rows.filter(r=>r.is_active&&r.account_status==="approved").length;
 if(el("superAdminPending"))el("superAdminPending").textContent=String(pending);
 if(el("superAdminActive"))el("superAdminActive").textContent=String(active);
 if(el("superAdminTotal"))el("superAdminTotal").textContent=String(rows.length);
 host.replaceChildren();
 if(!rows.length){host.append(makeText("p","live-empty","No member registrations yet."));return;}
 rows.forEach(row=>{
  const card=document.createElement("article");card.className="live-report-card";
  const title=document.createElement("h4");title.textContent=row.full_name||"Member";
  const detail=document.createElement("p");detail.className="live-report-meta";
  detail.textContent=[row.email||"No login email",roleName(row.role),row.party?.code||"No party","Registration: "+row.account_status,"Access: "+(row.is_active?"Active":"Deactivated")].join(" · ");
  const actions=document.createElement("div");actions.className="live-report-admin";
  const add=(label,decision,disabled=false)=>{const b=document.createElement("button");b.type="button";b.className="live-action";b.textContent=label;b.disabled=disabled;b.addEventListener("click",async()=>{b.disabled=true;try{await performSuperAdminAction(row.id,decision);}catch(e){alert(e.message||"Action failed.");b.disabled=false;}});actions.append(b);};
  if(row.account_status==="pending"){add("Approve","approve");add("Reject","reject");}
  else if(row.account_status==="approved")add(row.is_active?"Deactivate":"Activate",row.is_active?"deactivate":"activate");
  card.append(title,detail,actions);host.append(card);
 });
}
async function performLogout(){
  const controls=[...document.querySelectorAll("[data-auth-logout]")];
  controls.forEach(button=>button.disabled=true);
  try{
    const {error}=await supabase.auth.signOut({scope:"local"});
    if(error)throw error;
    // Clear the signed-in UI immediately after Supabase confirms sign-out.
    activeProfile=null;
    const roleTab=el("developerAccessTab");if(roleTab){roleTab.textContent="Developer";roleTab.setAttribute("aria-label","Developer login");}
    controls.forEach(button=>{button.hidden=true;button.disabled=false;});
    if(el("accountStats"))el("accountStats").hidden=true;
    if(el("createAccountForm"))el("createAccountForm").hidden=true;
    if(el("accountRoleTitle"))el("accountRoleTitle").textContent="Sign in required";
    if(el("accountRoleMessage"))el("accountRoleMessage").textContent="Sign in through Account Login to view the tools permitted for your role.";
    if(el("managedAccounts"))el("managedAccounts").replaceChildren();
    if(el("superAdminMembers"))el("superAdminMembers").replaceChildren();
    if(el("candidateLoginPassword"))el("candidateLoginPassword").value="";
    if(el("loginPassword"))el("loginPassword").value="";
    setStatus("You have signed out. Sign in again to continue.");
    if(el("candidateLoginStatus"))el("candidateLoginStatus").textContent="You have signed out.";
    if(window.showPage)window.showPage("login",document.querySelector('[data-page="login"]'));
    try{await stopAgentLocationSharing();}catch(cleanupError){console.warn("Location cleanup after sign-out:",cleanupError);}
    if(liveChannel){try{await supabase.removeChannel(liveChannel);}catch(cleanupError){console.warn("Live channel cleanup after sign-out:",cleanupError);}liveChannel=null;}
  }catch(error){
    controls.forEach(button=>button.disabled=false);
    setStatus("Sign out failed: "+(error.message||"Please try again."),true);
    const candidateStatus=el("candidateLoginStatus");
    if(candidateStatus)candidateStatus.textContent="Sign out failed: "+(error.message||"Please try again.");
  }
}
// Delegated handling covers every logout button, including controls rendered on different role pages.
document.addEventListener("click",event=>{
  const button=event.target.closest?.("[data-auth-logout]");
  if(!button)return;
  event.preventDefault();
  event.stopPropagation();
  performLogout();
},true);
el("createAccountForm").addEventListener("submit",async event=>{
 event.preventDefault();const output=el("createAccountStatus"),role=el("newUserRole").value;
 const managerId=role==="agent"?(activeProfile.role==="sub_manager"?activeProfile.id:(el("assignedManager").value||null)):null;
 const email=el("newUserEmail").value.trim().toLowerCase(),password=el("newUserPassword").value;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){output.textContent="Enter a valid email address.";return;}
 if(password.length<10){output.textContent="Initial password must contain at least 10 characters.";return;}
 try{
  output.textContent="Creating login credentials…";
  const {data,error}=await supabase.functions.invoke("manage-user",{body:{full_name:el("newUserFullName").value.trim(),email,password,role,manager_id:managerId,party_id:activeProfile.role==="sub_manager"?activeProfile.party_id:el("newUserParty").value}});
  if(error)throw error;if(data?.error)throw new Error(data.error);
  output.textContent="Login created for "+email+". It is pending Super Admin approval. No email or phone verification is required. Share the initial password securely and separately.";
  el("createAccountForm").reset();await loadManagedAccounts();
 }catch(error){output.textContent=error.message||"Account creation failed.";}
});

loadPoliticalParties();
syncLoginPartyRequirement();
el("loginRole")?.dispatchEvent(new Event("change"));
el("loginRole")?.dispatchEvent(new Event("change"));
// Keep this auth callback synchronous. Awaiting Supabase requests inside
// onAuthStateChange can hold the auth lock and make signOut appear to hang.
supabase.auth.onAuthStateChange((_event,session)=>{
  if(session?.user && !activeProfile && !suppressAutoProfileLoad) {
    setTimeout(async()=>{
      try { await loadProfile(session.user); }
      catch(error) { setStatus(error.message,true); }
    },0);
  }
  if(!session) {
    activeProfile=null;
    setTimeout(async()=>{
      try{await stopAgentLocationSharing();}catch(error){console.warn("Location cleanup:",error);}
      if(liveChannel){try{await supabase.removeChannel(liveChannel);}catch(error){console.warn("Channel cleanup:",error);}liveChannel=null;}
      try{await loadLiveReports();}catch(error){console.warn(error);}
      try{await loadPollingUnitCentre();}catch(error){console.warn(error);}
      try{await loadCommandCentre();}catch(error){console.warn(error);}
      try{await loadResultCentre();}catch(error){console.warn(error);}
      clearChatCentre();
      try{await loadIncidentCentre();}catch(error){console.warn(error);}
      try{await loadOperationsAnalytics();}catch(error){console.warn(error);}
    },0);
  }
});
supabase.auth.getSession().then(async({data,error})=>{
  if(error){setStatus(error.message,true);return;}
  if(data.session) {
    try { await loadProfile(data.session.user); }
    catch(error) { setStatus(error.message,true); }
  } else {
    setStatus("Connected to Supabase. Sign in with an account issued by the administrator.");
    await loadLiveReports();
  }
});


/* Election-day activation for field live reporting and evidence uploads. */
(function(){
 const ELECTION_DAYS=new Set(["2027-01-16","2027-02-06"]);
 function lagosDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
 function isElectionDay(){return ELECTION_DAYS.has(lagosDate());}
 function nextElectionDay(){const today=lagosDate();return [...ELECTION_DAYS].sort().find(day=>day>=today)||null;}
 function noticeText(){const next=nextElectionDay();return next
  ?"Election-day live reporting and uploads are not open yet. Please wait until election day ("+new Date(next+"T00:00:00+01:00").toLocaleDateString("en-NG",{day:"numeric",month:"long",year:"numeric"})+"). Live and upload access will activate automatically on that day."
  :"Election-day reporting access is currently closed. Please wait for the next officially scheduled election day.";}
 function update(){
  const open=isElectionDay();
  const form=document.getElementById("liveReportForm");
  const loc=document.getElementById("startLiveLocation");
  let banner=document.getElementById("electionDayGateNotice");
  if(!banner){
   banner=document.createElement("div");banner.id="electionDayGateNotice";
   banner.style.cssText="margin:12px 0;padding:14px 16px;border-radius:12px;border:1px solid #d9a441;background:#fff8e8;color:#65430b;font-weight:600;line-height:1.5";
   if(form?.parentNode)form.parentNode.insertBefore(banner,form);
   else document.getElementById("liveLocationPanel")?.appendChild(banner);
  }
  banner.textContent=open?"ELECTION DAY: Live reporting and evidence uploads are now enabled. Please report only genuine, on-the-ground observations.":noticeText();
  banner.hidden=false;
  if(form){
   form.querySelectorAll("button[type=submit],input[type=file]").forEach(control=>{control.disabled=!open;});
   form.querySelectorAll("button[type=submit]").forEach(button=>{button.title=open?"":"Available on election day only";});
  }
  if(loc){loc.disabled=!open;loc.title=open?"":"GPS Go Live activates on election day only";}
  const status=document.getElementById("agentLocationStatus");
  if(!open&&status&&status.textContent.includes("live"))status.textContent="GPS sharing is unavailable until election day.";
 }
 document.addEventListener("DOMContentLoaded",update);
 document.addEventListener("change",event=>{if(event.target?.id==="liveReportForm")update();});
 document.addEventListener("click",event=>{
  const target=event.target.closest("#startLiveLocation");
  if(target&&!isElectionDay()){event.preventDefault();event.stopImmediatePropagation();update();alert(noticeText());}
 },true);
 document.addEventListener("submit",event=>{
  if(event.target?.id==="liveReportForm"&&!isElectionDay()){event.preventDefault();event.stopImmediatePropagation();update();alert(noticeText());}
 },true);
 update();setInterval(update,60000);
})();
