import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}") as Record<string, string>;
  const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}") as Record<string, string>;
  const anonKey = publishableKeys.default || Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = secretKeys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return Response.json({ error: "Sign in as an admin first" }, { status: 401, headers: cors });

  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return Response.json({ error: "Invalid session" }, { status: 401, headers: cors });
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: profile, error: profileError } = await service.from("profiles").select("role,enabled").eq("id", authData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin" || !profile.enabled) return Response.json({ error: "Admin access required" }, { status: 403, headers: cors });

  let body: { display_name?: string; email?: string; password?: string };
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400, headers: cors }); }
  const displayName = body.display_name?.trim();
  const email = body.email?.trim().toLowerCase();
  const password = body.password || "";
  if (!displayName || !email || password.length < 8) return Response.json({ error: "Name, email, and a password of at least 8 characters are required" }, { status: 400, headers: cors });

  const { data: created, error: createError } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: displayName } });
  if (createError || !created.user) return Response.json({ error: createError?.message || "Unable to create judge account" }, { status: 400, headers: cors });
  const { error: updateError } = await service.from("profiles").update({ role: "judge", display_name: displayName, enabled: true }).eq("id", created.user.id);
  if (updateError) {
    await service.auth.admin.deleteUser(created.user.id);
    return Response.json({ error: updateError.message }, { status: 500, headers: cors });
  }
  return Response.json({ id: created.user.id, display_name: displayName, email }, { status: 201, headers: cors });
});
