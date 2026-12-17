import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.1";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const publishableKeysRaw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  let publishableKey: string | undefined;
  let adminKey: string | undefined;
  try {
    publishableKey = publishableKeysRaw ? JSON.parse(publishableKeysRaw).default : undefined;
    adminKey = secretKeysRaw ? JSON.parse(secretKeysRaw)["technician_admin_20261217"] : undefined;
  } catch {
    return json({ error: "Server configuration error" }, 500);
  }
  if (!url || !publishableKey || !adminKey) return json({ error: "Server configuration error" }, 500);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Authentication required" }, 401);
  const userClient = createClient(url, publishableKey, { global: { headers: { Authorization: authHeader } } });
  const admin = createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data: { user: caller }, error: callerError } = await userClient.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
  if (callerError || !caller) return json({ error: "Invalid session" }, 401);

  const { data: callerProfile } = await admin.from("app_users").select("company_id, role, status").eq("id", caller.id).single();
  if (!callerProfile?.company_id || callerProfile.role !== "admin" || callerProfile.status !== "active") return json({ error: "Only company administrators can manage users" }, 403);

  let input: { employee?: string; action?: string; id?: string; email?: string; name?: string; password?: string; role?: string; status?: string; custom_permissions?: string[] | null };
  try { input = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (input.status && !["active", "inactive"].includes(input.status)) return json({ error: "Invalid account status" }, 400);
  if (input.custom_permissions != null && (!Array.isArray(input.custom_permissions) || input.custom_permissions.some(value => typeof value !== "string"))) return json({ error: "Invalid permissions" }, 400);
  const technician = input.role === "technician";
  if (input.action === "create" && technician &&
      (typeof input.employee !== "string" || !input.employee.trim() || input.status !== "active" || input.custom_permissions != null)) {
    return json({ error: "اختر موظفاً فنياً نشطاً من إدارة الفنيين" }, 400);
  }
  const managedProfile = { ...(technician && input.action === "create" ? { employee: input.employee } : {}), actor: caller.id, name: input.name?.trim(), role: input.role || "staff", status: input.status || "active", ...(input.custom_permissions !== undefined ? { permissions: input.custom_permissions } : {}), revision: crypto.randomUUID() };
  const role = input.role || "staff";
  const allowedRoles = ["admin", "manager", "sales", "accountant", "technician", "staff"];
  const email = input.email?.trim().toLowerCase() || "";
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (input.action !== "delete" && input.action !== "password" && (!emailPattern.test(email) || !input.name?.trim() || !allowedRoles.includes(role))) return json({ error: "Enter a valid email address such as name@company.com, a name and a valid role" }, 400);
  if (input.action === "create" && (!input.password || input.password.length < 8)) return json({ error: "Password must be at least 8 characters" }, 400);

  if (input.action === "create") {
    const { data, error } = await admin.auth.admin.createUser({ email, password: input.password, email_confirm: true, user_metadata: { full_name: input.name }, ban_duration: input.status === "inactive" ? "876000h" : "none", app_metadata: { managed_profile: managedProfile } });
    if (technician && error?.code === "unexpected_failure") return json({ error: "تعذّر إنشاء الحساب وربطه. تأكد من أهلية الموظف وعدم ارتباطه بحساب آخر." }, 409);
    if (error || !data.user) return json({ error: error?.message || "Could not create user" }, 400);
    return json({ id: data.user.id, email: data.user.email, name: input.name!.trim(), role, status: input.status || "active" });
  }

  if (!input.id) return json({ error: "User id is required" }, 400);
  const { data: target } = await admin.from("app_users").select("id, company_id, role, status").eq("id", input.id).single();
  if (!target || target.company_id !== callerProfile.company_id) return json({ error: "User not found" }, 404);
  if (input.action === "password") {
    if (target.role !== "technician") return json({ error: "Technician account required" }, 403);
    if (typeof input.password !== "string" || input.password.trim().length < 8) return json({ error: "Invalid password" }, 400);
    const { error } = await admin.auth.admin.updateUserById(input.id, { password: input.password });
    return error ? json({ error: "Password reset failed" }, 400) : json({ ok: true });
  }
  if (input.action === "update" && (target.role === "technician" || technician) &&
      (target.role !== role || target.status !== input.status)) {
    return json({ error: "أدر حالة الفني وربطه من إدارة الفنيين" }, 400);
  }
  if (input.action === "delete") {
    if (input.id === caller.id) return json({ error: "You cannot delete your own account" }, 400);
    const { error } = await admin.auth.admin.deleteUser(input.id);
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }
  if (input.action !== "update") return json({ error: "Unknown action" }, 400);
  const authUpdate: Record<string, unknown> = {
    email,
    ban_duration: input.status === "inactive" ? "876000h" : "none",
    app_metadata: { managed_profile: managedProfile },
    email_confirm: true,
    user_metadata: { full_name: input.name },
  };
  if (input.password) { if (input.password.length < 8) return json({ error: "Password must be at least 8 characters" }, 400); authUpdate.password = input.password; }
  const { error: authError } = await admin.auth.admin.updateUserById(input.id, authUpdate);
  if (authError) return json({ error: authError.message }, 400);
  return json({ id: input.id, email: input.email, name: input.name!.trim(), role, status: input.status || "active" });
});
