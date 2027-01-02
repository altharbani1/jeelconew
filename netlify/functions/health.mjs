// Liveness probe (C-03): no database, no secrets, safe to poll from an
// uptime monitor. Business health (OTP/WhatsApp) is in the runbook.
export default async () => new Response(
  JSON.stringify({ ok: true, service: 'jeelco-finance', version: '1.0.0', at: new Date().toISOString() }),
  { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
);
