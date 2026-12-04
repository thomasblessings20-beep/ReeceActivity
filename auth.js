import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let activeProfile = null;
const el = id => document.getElementById(id);
const setStatus = (message, error=false) => {
  const node=el("authStatus");
  if(node){node.textContent=message;node.style.color=error?"#b42318":"#526176";}
};
const roleName = role => ({admin:"Admin",sub_manager:"Sub-manager",agent:"Agent"}[role] || "Unknown role");

async function loadProfile(user) {
  const {data,error}=await supabase.from("profiles")
    .select("id,email,role,manager_id,full_name")
    .eq("id",user.id).single();
  if(error) throw new Error("Your sign-in succeeded, but your role profile is missing. Ask the system administrator to finish account setup.");
  activeProfile=data;
  el("logoutButton").hidden=false;
  setStatus("Signed in as "+(data.email||user.email)+" · "+roleName(data.role));
  await renderAccountTools();
}

async function renderAccountTools() {
  const role=activeProfile?.role;
  el("accountRoleTitle").textContent=role ? "Signed in · "+roleName(role) : "Sign in required";
  el("accountRoleMessage").textContent=role==="admin"
    ? "Administrator access: create sub-manager and agent accounts, assign agents, and review all accounts."
    : role==="sub_manager"
      ? "Sub-manager access: create agents for your team and review agents assigned to you."
      : role==="agent"
        ? "Agent access: your account is active. Use the reporting sections available to your field role."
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
    const agentsNav=[...document.querySelectorAll("nav button")].find(b=>b.textContent.trim()==="Agents");
    if(agentsNav && window.showPage) window.showPage("agents",agentsNav);
  } catch(error) { setStatus(error.message||"Sign-in failed.",true); }
  finally { if(button) button.disabled=false; }
});

el("logoutButton").addEventListener("click",async()=>{
  const {error}=await supabase.auth.signOut();
  if(error){setStatus(error.message,true);return;}
  activeProfile=null;
  el("logoutButton").hidden=true;
  el("accountStats").hidden=true;
  el("createAccountForm").hidden=true;
  el("accountRoleTitle").textContent="Sign in required";
  el("accountRoleMessage").textContent="Sign in through Account Login to view the tools permitted for your role.";
  el("managedAccounts").replaceChildren();
  setStatus("You have signed out.");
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
  if(!session) activeProfile=null;
});
supabase.auth.getSession().then(async({data,error})=>{
  if(error){setStatus(error.message,true);return;}
  if(data.session) {
    try { await loadProfile(data.session.user); }
    catch(error) { setStatus(error.message,true); }
  } else setStatus("Connected to Supabase. Sign in with an account issued by the administrator.");
});
