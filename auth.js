import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let activeProfile = null;
let liveChannel = null;
let locationWatchId = null;
let locationHeartbeat = null;
let lastKnownPosition = null;
const el = id => document.getElementById(id);
const roleName = role => ({admin:"Admin",sub_manager:"Sub-manager",agent:"Agent"}[role] || "Unknown role");
const setStatus = (message, error=false) => {
  const node=el("authStatus");
  if(node){node.textContent=message;node.style.color=error?"#b42318":"#526176";}
};
const escapeText = value => String(value ?? "");

async function loadProfile(user) {
  const {data,error}=await supabase.from("profiles")
    .select("id,email,role,manager_id,full_name")
    .eq("id",user.id).single();
  if(error) throw new Error("Your sign-in succeeded, but your role profile could not be loaded. Ask the system administrator to finish account setup.");
  activeProfile=data;
  el("logoutButton").hidden=false;
  setStatus("Signed in as "+(data.email||user.email)+" · "+roleName(data.role));
  await renderAccountTools();
  await restoreReportDraft();
  await loadDashboardMetrics();
  await loadLiveReports();
  configureLiveLocationAccess();
  startLiveUpdates();
}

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
    ? "Administrator access: create sub-managers and agents, assign agents, review all accounts, and monitor statewide live election reports."
    : role==="sub_manager"
      ? "Sub-manager access: create agents for your team and review reports submitted by agents assigned to you."
      : role==="agent"
        ? "Agent access: submit time-stamped field observations and supporting photos or videos from your polling unit."
        : "Sign in through Account Login to view the tools permitted for your role.";
  el("createAccountForm").hidden=!(role==="admin"||role==="sub_manager");
  if(role==="admin") {
    el("newUserRole").innerHTML='<option value="agent">Agent</option><option value="sub_manager">Sub-manager</option>';
  } else if(role==="sub_manager") {
    el("newUserRole").innerHTML='<option value="agent">Agent</option>';
  }
  await loadManagedAccounts();
}

async function loadManagedAccounts() {
  const role=activeProfile?.role, host=el("managedAccounts");
  host.replaceChildren();
  if(!["admin","sub_manager"].includes(role)) return;
  let query=supabase.from("profiles")
    .select("id,email,role,manager_id,created_at")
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
  ["Email","Role","Created"].forEach(label=>{const th=document.createElement("th");th.textContent=label;th.style.cssText="text-align:left;padding:9px;border-bottom:1px solid #ddd";header.append(th);});
  table.append(header);
  rows.forEach(row=>{
    const tr=document.createElement("tr");
    [row.email,roleName(row.role),row.created_at?new Date(row.created_at).toLocaleDateString():"—"].forEach(value=>{
      const td=document.createElement("td");td.textContent=value||"—";td.style.cssText="padding:9px;border-bottom:1px solid #eee";tr.append(td);
    });
    table.append(tr);
  });
  host.append(table);
  if(role==="admin") {
    const managers=rows.filter(x=>x.role==="sub_manager");
    const select=el("assignedManager");
    select.replaceChildren(new Option("No sub-manager assignment",""));
    managers.forEach(manager=>select.add(new Option(manager.email,manager.id)));
    el("assignedManagerWrap").hidden=el("newUserRole").value!=="agent" || managers.length===0;
  }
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
  const host=el("liveLocationList");
  if(!host || !activeProfile || !["admin","sub_manager"].includes(activeProfile.role)) return;
  const {data:rows,error}=await supabase.from("live_agent_locations").select("agent_id,latitude,longitude,accuracy_m,updated_at,last_seen_at,active").eq("active",true).order("updated_at",{ascending:false});
  if(error){host.replaceChildren(makeText("div","live-empty","Could not load agent locations: "+error.message));return;}
  const activeRows=(rows||[]).filter(row=>Date.now()-new Date(row.last_seen_at||row.updated_at).getTime()<120000);
  if(!activeRows.length){host.replaceChildren(makeText("div","live-empty","No agents are currently sharing a recent GPS location."));return;}
  const ids=activeRows.map(row=>row.agent_id);
  const {data:profiles}=await supabase.from("profiles").select("id,email,full_name").in("id",ids);
  const names=new Map((profiles||[]).map(p=>[p.id,p.full_name||p.email||"Agent"]));
  const fragment=document.createDocumentFragment();
  for(const row of activeRows){
    const card=document.createElement("article");card.className="live-location-card";
    card.append(makeText("h4","",names.get(row.agent_id)||"Agent"));
    card.append(makeText("span","live-location-state","GPS LIVE"));
    card.append(makeText("p","","Lat "+row.latitude.toFixed(5)+" · Lon "+row.longitude.toFixed(5)));
    card.append(makeText("p","","GPS fix "+new Date(row.updated_at).toLocaleTimeString()+" · Online "+new Date(row.last_seen_at||row.updated_at).toLocaleTimeString()+" · Accuracy ±"+Math.round(row.accuracy_m||0)+" m"));
    const link=document.createElement("a");link.href="https://www.google.com/maps?q="+encodeURIComponent(row.latitude+","+row.longitude);
    link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open location in Google Maps";
    card.append(link);fragment.append(card);
  }
  host.replaceChildren(fragment);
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

function startLiveUpdates() {
  if(liveChannel) supabase.removeChannel(liveChannel);
  liveChannel=supabase.channel("live-election-reports")
    .on("postgres_changes",{event:"*",schema:"public",table:"election_reports"},()=>loadLiveReports())
    .on("postgres_changes",{event:"*",schema:"public",table:"live_agent_locations"},()=>loadLiveLocations())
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
      ward:el("liveWard").value.trim(),
      polling_unit_name:el("livePollingUnit").value.trim(),
      polling_unit_code:el("livePollingCode").value.trim()||null,
      report_type:el("liveReportType").value,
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
    try {
      await removeReportDraft(activeProfile.id);
      if(el("deleteReportDraft")) el("deleteReportDraft").hidden=true;
      if(el("reportDraftStatus")) el("reportDraftStatus").textContent="Saved draft cleared because the report was submitted.";
    } catch(draftError) {
      if(el("reportDraftStatus")) el("reportDraftStatus").textContent="Report submitted, but the saved local draft could not be cleared. Delete it manually on this device.";
    }
    status.textContent=mediaFailures
      ? "Report submitted. "+mediaFailures+" attachment(s) could not be saved; please retry those files in a follow-up report."
      : "Report submitted successfully. It is now available to authorised live-report viewers.";
    await loadLiveReports();
    await loadDashboardMetrics();
  } catch(error) {
    status.textContent=(reportId?"Report saved, but an additional step failed: ":"Report was not submitted: ")+(error.message||"Please try again.");
  } finally { button.disabled=false; }
});

el("newUserRole").addEventListener("change",()=>{
  if(activeProfile?.role==="admin") el("assignedManagerWrap").hidden=el("newUserRole").value!=="agent";
});

el("loginForm").addEventListener("submit",async event=>{
  event.preventDefault();
  const button=event.submitter; if(button) button.disabled=true;
  try {
    const {data,error}=await supabase.auth.signInWithPassword({
      email:el("loginEmail").value.trim(),
      password:el("loginPassword").value
    });
    if(error) throw error;
    await loadProfile(data.user);
    const liveNav=el("liveReportsNav");
    if(liveNav && window.showPage) window.showPage("live-reports",liveNav);
  } catch(error) { setStatus(error.message||"Sign-in failed.",true); }
  finally { if(button) button.disabled=false; }
});

el("logoutButton").addEventListener("click",async()=>{
  const {error}=await supabase.auth.signOut();
  if(error){setStatus(error.message,true);return;}
  await stopAgentLocationSharing();
  if(liveChannel){await supabase.removeChannel(liveChannel);liveChannel=null;}
  activeProfile=null;
  el("logoutButton").hidden=true;
  el("accountStats").hidden=true;
  el("createAccountForm").hidden=true;
  el("accountRoleTitle").textContent="Sign in required";
  el("accountRoleMessage").textContent="Sign in through Account Login to view the tools permitted for your role.";
  el("managedAccounts").replaceChildren();
  setStatus("You have signed out.");
  await loadLiveReports();
});

el("createAccountForm").addEventListener("submit",async event=>{
  event.preventDefault();
  const output=el("createAccountStatus");
  output.textContent="Creating account…";
  const role=el("newUserRole").value;
  const managerId=role==="agent"
    ? (activeProfile.role==="sub_manager" ? activeProfile.id : (el("assignedManager").value||null))
    : null;
  try {
    const {data,error}=await supabase.functions.invoke("manage-user",{body:{
      email:el("newUserEmail").value.trim(),
      password:el("newUserPassword").value,
      role,
      manager_id:managerId
    }});
    if(error) throw error;
    if(data?.error) throw new Error(data.error);
    output.textContent="Account created successfully. Share the login details securely with the new user.";
    el("createAccountForm").reset();
    await loadManagedAccounts();
  } catch(error) { output.textContent=error.message||"Account creation failed."; }
});

supabase.auth.onAuthStateChange(async(_event,session)=>{
  if(session?.user && !activeProfile) {
    try { await loadProfile(session.user); }
    catch(error) { setStatus(error.message,true); }
  }
  if(!session) {
    activeProfile=null;
    await stopAgentLocationSharing();
    if(liveChannel){supabase.removeChannel(liveChannel);liveChannel=null;}
    await loadLiveReports();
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
