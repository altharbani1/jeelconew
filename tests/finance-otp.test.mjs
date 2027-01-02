import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleOtpRequest, otpConfig, otpCodeHash, normalizeOtpPhone, buildOtpTemplatePayload } from '../netlify/functions/auth-otp.mjs';

const env = { SUPABASE_URL:'https://finance.example', SUPABASE_SERVICE_ROLE_KEY:'sb_secret_test',
  WHATSAPP_ACCESS_TOKEN:'meta-test', WHATSAPP_PHONE_NUMBER_ID:'123', WHATSAPP_GRAPH_VERSION:'v23.0',
  OTP_HASH_SECRET:'x'.repeat(40) };
const res = (status, data) => ({ ok:status<300, status, text:async()=>JSON.stringify(data) });

test('config requires independent 32+ char HMAC secret', () => {
  assert.equal(otpConfig(env).configured, true);
  assert.deepEqual(otpConfig({...env, OTP_HASH_SECRET:'short'}).missing, ['OTP_HASH_SECRET']);
});
test('phone normalization and finance hash domain', () => {
  assert.equal(normalizeOtpPhone('0564359821'), '966564359821');
  assert.equal(normalizeOtpPhone('+966 56 435 9821'), '966564359821');
  assert.equal(normalizeOtpPhone('123'), null);
  assert.notEqual(otpCodeHash('s','123456'), otpCodeHash('s','654321'));
});
test('same maintenance template payload with copy-code button', () => {
  const p = buildOtpTemplatePayload('966500000000','123456');
  assert.equal(p.template.name,'jeelco_login_otp');
  assert.equal(p.template.language.code,'ar');
  assert.equal(p.template.components[0].parameters[0].text,'123456');
  assert.equal(p.template.components[1].parameters[0].text,'123456');
});
test('unregistered phone gets generic response and no WhatsApp send', async () => {
  let graph=0;
  const fetchFn = async url => { if (String(url).includes('graph.facebook')) graph++; return res(200,[{result_status:'unregistered',retry_after_seconds:60}]); };
  const out = await handleOtpRequest({input:{action:'request',phone:'0500000000'},env,fetchFn,randomIntFn:()=>123456,randomUUIDFn:()=>'00000000-0000-4000-8000-000000000001'});
  assert.equal(out.statusCode,200); assert.equal(graph,0);
  assert.match(JSON.parse(out.body).message,/إذا كان الرقم مسجلًا/);
});
test('registered request sends template then finishes challenge', async () => {
  const calls=[];
  const fetchFn = async (url,opt={}) => { calls.push([String(url),opt]);
    if (String(url).includes('begin_finance_login_otp')) return res(200,[{result_status:'created',retry_after_seconds:60}]);
    if (String(url).includes('graph.facebook')) return res(200,{messages:[{id:'wamid.1'}]});
    if (String(url).includes('finish_finance_login_otp_send')) return res(200,true);
    return res(500,{}); };
  const out = await handleOtpRequest({input:{action:'request',phone:'0564359821'},env,fetchFn,randomIntFn:()=>123456,randomUUIDFn:()=>'00000000-0000-4000-8000-000000000002'});
  assert.equal(out.statusCode,200);
  const graphBody=JSON.parse(calls.find(c=>c[0].includes('graph.facebook'))[1].body);
  assert.equal(graphBody.template.name,'jeelco_login_otp');
  assert.equal(graphBody.to,'966564359821');
});
test('verify returns magiclink token hash only after DB verification', async () => {
  const uid='11111111-1111-4111-8111-111111111111';
  const fetchFn = async url => { const u=String(url);
    if (u.includes('verify_finance_login_otp')) return res(200,[{result_status:'verified',result_app_user_id:uid}]);
    if (u.includes('/auth/v1/admin/users/')) return res(200,{email:'admin@example.com'});
    if (u.includes('generate_link')) return res(200,{properties:{hashed_token:'hash123'}});
    if (u.includes('record_finance_login_otp_session_event')) return res(200,null);
    return res(500,{}); };
  const out=await handleOtpRequest({input:{action:'verify',phone:'0564359821',code:'123456'},env,fetchFn});
  assert.equal(out.statusCode,200);
  assert.equal(JSON.parse(out.body).tokenHash,'hash123');
});
test('admin can set phone; non-admin cannot', async () => {
  const admin='11111111-1111-4111-8111-111111111111', target='22222222-2222-4222-8222-222222222222', company='33333333-3333-4333-8333-333333333333';
  const makeFetch = role => async (url,opt={}) => { const u=String(url);
    if (u.endsWith('/auth/v1/user')) return res(200,{id:admin});
    if (u.includes(`app_users?id=eq.${admin}`)) return res(200,[{id:admin,company_id:company,role,status:'active'}]);
    if (u.includes(`app_users?id=eq.${target}`)) return res(200,[{id:target,company_id:company,role:'accountant',status:'active',email:'a@example.com'}]);
    if (u.includes('login_phone_identities')) return res(201,null);
    return res(500,{}); };
  const ok=await handleOtpRequest({input:{action:'setPhone',userId:target,phone:'0501234567'},headers:{authorization:'Bearer jwt'},env,fetchFn:makeFetch('admin')});
  assert.equal(ok.statusCode,200); assert.equal(JSON.parse(ok.body).phone,'0501234567');
  const no=await handleOtpRequest({input:{action:'setPhone',userId:target,phone:'0501234567'},headers:{authorization:'Bearer jwt'},env,fetchFn:makeFetch('manager')});
  assert.equal(no.statusCode,403);
});
test('migration and UI guardrails', () => {
  const mig=fs.readFileSync(new URL('../supabase/migrations/20261231070000_finance_phone_otp_login.sql',import.meta.url),'utf8');
  for (const needle of ['login_phone_identities','finance_login_otp_challenges','finance_login_otp_events','begin_finance_login_otp','verify_finance_login_otp',"'admin','manager','sales','accountant','technician'"])
    assert.ok(mig.includes(needle), needle);
  assert.match(mig,/revoke all on public\.login_phone_identities from public, anon, authenticated/);
  assert.ok(!/'9665[0-9]{8}'/.test(mig), 'B-08: no personal phone number in migration');
  const app=fs.readFileSync(new URL('../App.tsx',import.meta.url),'utf8');
  assert.ok(app.includes('<FirstRunSetup />'), 'App renders FirstRunSetup as the actual sign-in screen');
  const login=fs.readFileSync(new URL('../components/FirstRunSetup.tsx',import.meta.url),'utf8');
  assert.ok(login.includes("browserSession.allowLogin()"));
  assert.ok(login.indexOf('browserSession.allowLogin()') < login.indexOf('supabase.auth.verifyOtp'));
  assert.ok(login.includes("type: 'magiclink'"));
  assert.ok(login.includes('/.netlify/functions/auth-otp'));
  assert.ok(login.includes('البريد الإلكتروني') && login.includes('رقم الجوال'));
  assert.ok(login.includes('Email address') && login.includes('Mobile number'));
  assert.ok(login.includes("{isLogin && <div role=\"tablist\""), 'email/phone tabs only in login mode');
  assert.ok(login.includes("loginTab === 'phone'"));
  assert.ok(login.includes('إرسال رمز واتساب') && login.includes('إعادة إرسال الرمز بعد'));
  assert.ok(login.includes('Number(data.retryAfterSeconds) || 60'));
  assert.ok(login.includes('maxLength={6}') && login.includes("autoComplete=\"one-time-code\""));
  assert.ok(login.includes('code.length !== 6'));
  const users=fs.readFileSync(new URL('../components/UserManagementModule.tsx',import.meta.url),'utf8');
  assert.ok(users.includes('رقم الجوال لدخول واتساب OTP'));
});
