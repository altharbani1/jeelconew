import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
try {
 await db.exec('create table public.jilco_realtime_data(company_id text, collection text, data jsonb)');
 await db.exec(readFileSync(new URL('../supabase/migrations/20261129120000_warranty_integrity.sql', import.meta.url),'utf8'));
 const data = {certificateNumber:'WR-1',customerName:'Client',warrantyStartDate:'2026-11-29',warrantyEndDate:'2028-11-29',periodYears:2};
 const save = (company, value) => db.query("insert into public.jilco_realtime_data values ($1,'jilco_warranties_archive',$2)", [company, JSON.stringify(value)]);
 await save('A',data);
 await assert.rejects(save('A',{...data,certificateNumber:' wr-1 '}));
 await save('B',data);
 await assert.rejects(save('A',{...data,certificateNumber:'WR-2',warrantyEndDate:'2025-01-01'}));
 await assert.rejects(save('A',{...data,certificateNumber:'WR-3',machineYears:0}));
 console.log('PASS: company scoped certificate uniqueness, dates and coverage validation');
} finally { await db.close(); }
