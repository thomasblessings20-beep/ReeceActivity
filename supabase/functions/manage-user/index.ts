import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Sign-in required." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) return reply({ error: "Server configuration is incomplete." }, 500);

    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const token = authHeader.slice("Bearer ".length);
    const { data: userData, error: userError } = await adminClient.auth.getUser(token);
    if (userError || !userData.user) return reply({ error: "Your session is invalid. Sign in again." }, 401);

    const callerId = userData.user.id;
    const { data: caller, error: callerError } = await adminClient
      .from("profiles").select("id,role").eq("id", callerId).single();
    if (callerError || !caller) return reply({ error: "Your account has no authorised role." }, 403);
    if (!["admin", "sub_manager"].includes(caller.role)) return reply({ error: "Only an admin or sub-manager can create accounts." }, 403);

    const body = await req.json();
    const fullName = String(body.full_name || "").trim().replace(/\s+/g, " ");
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = String(body.role || "");
    if (fullName.length < 2 || fullName.length > 100) return reply({ error: "Enter the person's full name (2–100 characters)." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
    if (password.length < 8) return reply({ error: "Password must be at least 8 characters." }, 400);
    if (!["agent", "sub_manager", "candidate"].includes(role)) return reply({ error: "Invalid account role." }, 400);
    if (caller.role === "sub_manager" && role !== "agent") return reply({ error: "Sub-managers can create agent accounts only." }, 403);
    if (role === "candidate" && caller.role !== "admin") return reply({ error: "Only an administrator can create candidate accounts." }, 403);

    let managerId: string | null = null;
    if (role === "agent") {
      if (caller.role === "sub_manager") {
        managerId = callerId;
      } else if (body.manager_id) {
        const { data: manager } = await adminClient.from("profiles")
          .select("id,role").eq("id", body.manager_id).single();
        if (!manager || manager.role !== "sub_manager") return reply({ error: "Choose a valid sub-manager." }, 400);
        managerId = manager.id;
      }
    }

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (createError || !created.user) return reply({ error: createError?.message || "Could not create the user." }, 400);

    const { error: profileError } = await adminClient.from("profiles").insert({
      id: created.user.id,
      email,
      full_name: fullName,
      role,
      manager_id: managerId,
    });
    if (profileError) {
      await adminClient.auth.admin.deleteUser(created.user.id);
      return reply({ error: "User profile could not be saved: " + profileError.message }, 500);
    }
    return reply({ success: true, user_id: created.user.id, full_name: fullName, email, role, profile_created: true, chat_directory_ready: true }, 200);
  } catch (_error) {
    return reply({ error: "Unexpected server error." }, 500);
  }
});

function reply(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
