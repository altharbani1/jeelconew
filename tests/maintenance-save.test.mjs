import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const company='10000000-0000-0000-0000-000000000001';
const user='20000000-0000-0000-0000-000000000001';
try {
 await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create table public.companies(id uuid primary key); create table public.app_users(id uuid,company_id uuid); create table public.jilco_realtime_data(company_id uuid,collection text,record_id text,data jsonb,updated_at timestamptz);");
 await db.query('insert into public.companies values($1)',[company]);
 await db.query('insert into public.app_users values($1,$2)',[user,company]);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261129150000_maintenance_contract_numbers.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261129170000_maintenance_save_retries.sql',import.meta.url),'utf8'));
 const reserve=async()=> (await db.query("select public.reserve_maintenance_number_for_draft(2026,'draft') as number")).rows[0].number;
 assert.equal(await reserve(),'MC-26-54876'); assert.equal(await reserve(),'MC-26-54876');
 const row={id:'V',status:'pending',scheduledDate:'2099-01-01',workOrderStatus:'not_started'};
 const mutate=(expected,next)=>db.query("select public.reconcile_maintenance_visit('V',$1,$2)",[expected?JSON.stringify(expected):null,next?JSON.stringify(next):null]);
 await mutate(null,row);
 await db.query("update public.jilco_realtime_data set data=jsonb_set(data,'{workOrderStatus}',to_jsonb('in_progress'::text)) where record_id='V'");
 await assert.rejects(mutate(row,{...row,scheduledDate:'2099-02-01'}),/Visit changed/);
 console.log('PASS: idempotent maintenance numbering and concurrent visit guard');
} finally { await db.close(); }
