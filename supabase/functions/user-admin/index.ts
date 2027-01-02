import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.1";

// B-10/B-17: CORS is restricted to the finance site (plus local dev),
// bodies are size-capped, callers are rate-limited, permissions are
// allow-listed, passwords need 12+ chars with letters and digits, every
// action is audit-logged, and delete deactivates by default (hard delete
// only with explicit hard_delete confirmation).
const ALLOWED_ORIGINS = new Set([
  "https://jeelconew.netlify.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);
const MAX_BODY_BYTES = 16 * 1024;
const RATE_LIMIT = { perCallerPerMinute: 30 };
const ALLOWED_PERMISSIONS = new Set([
  "view_dashboard", "view_manager_dashboard", "view_bank_accounts",
  "view_approvals", "view_users", "view_company_profile",
  "view_specs_manager", "view_forms", "view_customers", "view_hr",
  "view_smart_elevator", "view_calculator", "view_quotes", "view_invoices",
  "view_claims", "view_receipts", "view_expenses", "view_contracts",
  "view_warranties", "view_projects", "view_purchases", "view_documents",
  "view_reports", "view_activity_log", "view_inventory", "view_maintenance",
  "view_maintenance_reports", "view_subcontracts", "manage_users",
  "delete_records", "approve_payments", "edit_company_settings",
  "manage_maintenance_tickets", "manage_maintenance_schedule",
  "manage_maintenance_parts", "close_maintenance_tickets",
]);
const validPassword = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 12 && value.length <= 200
  && /[A-Za-z]/.test(value) && /\d/.test(value);
const PASSWORD_ERROR = "Password must be at least 12 characters with letters and digits";

const rateLog = new Map<string, number[]>();
function rateLimited(callerId: string, now = Date.now()): boolean {
  const recent = (rateLog.get(callerId) || []).filter(at => at > now - 60000);
  recent.push(now);
  rateLog.set(callerId, recent);
  return recent.length > RATE_LIMIT.perCallerPerMinute;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin") || "";
  const extraOrigins = (Deno.env.get("USER_ADMIN_ALLOWED_ORIGINS") || "")
    .split(",").map(v => v.trim()).filter(Boolean);
  const cors = {
    "Access-Control-Allow-Origin":
      ALLOWED_ORIGINS.has(origin) || extraOrigins.includes(origin) ? origin : "https://jeelconew.netlify.app",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (origin && !ALLOWED_ORIGINS.has(origin) && !extraOrigins.includes(origin)) {
    return json({ error: "Origin not allowed" }, 403);
  }
  const contentLength = Number(req.headers.get("Content-Length") || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);

  const url = Deno.env.get("SUPABASE_URL");
  const publishableKeysRaw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  // B-08: dedicated secret key for user administration; the legacy
  // technician-named key remains the fallback until rotation completes.
  const secretKeyName = Deno.env.get("USER_ADMIN_SECRET_KEY_NAME") || "technician_admin_20261217";
  let publishableKey: string | undefined;
  let adminKey: string | undefined;
  try {
    publishableKey = publishableKeysRaw ? JSON.parse(publishableKeysRaw).default : undefined;
    adminKey = secretKeysRaw ? JSON.parse(secretKeysRaw)[secretKeyName] : undefined;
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
  if (rateLimited(caller.id)) return json({ error: "Too many requests" }, 429);

  const { data: callerProfile } = await admin.from("app_users").select("company_id, role, status").eq("id", caller.id).single();
  if (!callerProfile?.company_id || callerProfile.role !== "admin" || callerProfile.status !== "active") return json({ error: "Only company administrators can manage users" }, 403);

  const audit = async (action: string, targetId: string | null, details: Record<string, unknown> = {}) => {
    try {
      await admin.from("activity_log").insert({
        company_id: callerProfile.company_id,
        user_id: caller.id,
        actor_role: callerProfile.role,
        action,
        module: "المستخدمين",
        entity_kind: "app_user",
        entity_ref: targetId,
        details,
        source: "server_function",
      });
    } catch { /* audit must not block user administration */ }
  };

  let input: { employee?: string; action?: string; id?: string; email?: string; name?: string; password?: string; role?: string; status?: string; custom_permissions?: string[] | null; hard_delete?: boolean };
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);
    input = JSON.parse(raw);
  } catch { return json({ error: "Invalid JSON" }, 400); }
  if (input.status && !["active", "inactive"].includes(input.status)) return json({ error: "Invalid account status" }, 400);
  if (input.custom_permissions != null
      && (!Array.isArray(input.custom_permissions)
        || input.custom_permissions.length > ALLOWED_PERMISSIONS.size
        || input.custom_permissions.some(value => typeof value !== "string" || !ALLOWED_PERMISSIONS.has(value)))) {
    return json({ error: "Invalid permissions" }, 400);
  }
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
  if (input.action === "create" && !validPassword(input.password)) return json({ error: PASSWORD_ERROR }, 400);

  if (input.action === "create") {
    const { data, error } = await admin.auth.admin.createUser({ email, password: input.password, email_confirm: true, user_metadata: { full_name: input.name }, ban_duration: input.status === "inactive" ? "876000h" : "none", app_metadata: { managed_profile: managedProfile } });
    if (technician && error?.code === "unexpected_failure") return json({ error: "تعذّر إنشاء الحساب وربطه. تأكد من أهلية الموظف وعدم ارتباطه بحساب آخر." }, 409);
    if (error || !data.user) return json({ error: "Could not create user" }, 400);
    await audit("user_created", data.user.id, { role, status: input.status || "active" });
    return json({ id: data.user.id, email: data.user.email, name: input.name!.trim(), role, status: input.status || "active" });
  }

  if (!input.id) return json({ error: "User id is required" }, 400);
  const { data: target } = await admin.from("app_users").select("id, company_id, role, status, full_name, email").eq("id", input.id).single();
  if (!target || target.company_id !== callerProfile.company_id) return json({ error: "User not found" }, 404);
  if (input.action === "password") {
    if (target.role !== "technician") return json({ error: "Technician account required" }, 403);
    if (!validPassword(input.password)) return json({ error: PASSWORD_ERROR }, 400);
    const { error } = await admin.auth.admin.updateUserById(input.id, { password: input.password });
    if (!error) await audit("user_password_reset", input.id, {});
    return error ? json({ error: "Password reset failed" }, 400) : json({ ok: true });
  }
  if (input.action === "update" && (target.role === "technician" || technician) &&
      (target.role !== role || target.status !== input.status)) {
    return json({ error: "أدر حالة الفني وربطه من إدارة الفنيين" }, 400);
  }
  if (input.action === "delete") {
    if (input.id === caller.id) return json({ error: "You cannot delete your own account" }, 400);
    if (input.hard_delete === true) {
      const { error } = await admin.auth.admin.deleteUser(input.id);
      if (error) return json({ error: "Could not delete user" }, 400);
      await audit("user_hard_deleted", input.id, { role: target.role });
      return json({ ok: true, deleted: true });
    }
    // Default: deactivate (ban + inactive profile) so history, audit and
    // phone links survive and the account can be reactivated.
    const deactivateProfile = {
      actor: caller.id,
      name: target.full_name || target.email || "",
      role: target.role,
      status: "inactive",
      revision: crypto.randomUUID(),
    };
    const { error } = await admin.auth.admin.updateUserById(input.id, {
      ban_duration: "876000h",
      app_metadata: { managed_profile: deactivateProfile },
    });
    if (error) return json({ error: "Could not deactivate user" }, 400);
    await audit("user_deactivated", input.id, { role: target.role });
    return json({ ok: true, deactivated: true });
  }
  if (input.action !== "update") return json({ error: "Unknown action" }, 400);
  const authUpdate: Record<string, unknown> = {
    email,
    ban_duration: input.status === "inactive" ? "876000h" : "none",
    app_metadata: { managed_profile: managedProfile },
    email_confirm: true,
    user_metadata: { full_name: input.name },
  };
  if (input.password) { if (!validPassword(input.password)) return json({ error: PASSWORD_ERROR }, 400); authUpdate.password = input.password; }
  const { error: authError } = await admin.auth.admin.updateUserById(input.id, authUpdate);
  if (authError) return json({ error: "Could not update user" }, 400);
  await audit("user_updated", input.id, { role, status: input.status || "active", password_changed: Boolean(input.password) });
  return json({ id: input.id, email: input.email, name: input.name!.trim(), role, status: input.status || "active" });
});
