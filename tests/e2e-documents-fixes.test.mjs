import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const migration = read('supabase/migrations/20270102111000_e2e_fixes_documents.sql');

const company = '10000000-0000-0000-0000-00000000000a';
const user = '00000000-0000-0000-0000-00000000000a';

async function freshDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;

    create table public.companies (id uuid primary key, name text);
    create table public.app_users (id uuid primary key, company_id uuid, role text);
    create table public.customers (
      id uuid primary key default gen_random_uuid(), company_id uuid, legacy_id text unique,
      full_name text, company_name text, national_address_short text,
      primary_contact_name text, contacts jsonb not null default '[]'::jsonb,
      notes jsonb not null default '[]'::jsonb, status text default 'new'
    );
    create table public.quotes (
      id uuid primary key default gen_random_uuid(), company_id uuid, legacy_id text unique,
      number text, date date, customer_name text, customer_address text, project_name text,
      validity text, tax_rate numeric not null default 15, warranty_installation text,
      warranty_motor text, payment_terms jsonb not null default '[]'::jsonb,
      terms_and_conditions text, features jsonb not null default '[]'::jsonb,
      handover_and_warranty text, first_party_obligations text,
      second_party_obligations text, works_duration text,
      show_gallery boolean not null default false,
      gallery_images jsonb not null default '{}'::jsonb, total numeric not null default 0,
      customer_legacy_id text, customer_vat_number text, customer_phone text,
      status text default 'draft', validity_days integer, expiry_date date,
      version integer not null default 1, parent_legacy_id text,
      history jsonb not null default '[]'::jsonb,
      converted_invoice_number text, converted_contract_number text
    );
    create table public.quote_items (
      id uuid primary key default gen_random_uuid(), legacy_id text,
      quote_id uuid references public.quotes(id) on delete cascade,
      quote_legacy_id text, description text, details text, quantity integer,
      unit text, unit_price numeric, discount numeric not null default 0, total numeric
    );
    create table public.quote_specs (
      id uuid primary key default gen_random_uuid(),
      quote_id uuid references public.quotes(id) on delete cascade,
      quote_legacy_id text, elevator_type text, capacity text, speed text, stops text,
      drive_type text, control_system text, power_supply text, cabin text, doors text,
      external_doors text, machine_room text, rails text, ropes text, safety text, emergency text
    );
    create table public.contracts (
      id uuid primary key default gen_random_uuid(), company_id uuid, legacy_id text unique,
      number text, date date, first_party_name text, second_party_name text,
      second_party_id text, location text, total_value numeric, elevator_type text,
      stops integer, elevator_count integer, internal_doors_count integer,
      external_doors_count integer, access_control text, duration_months integer,
      first_party_obligations text, second_party_obligations text,
      handover_and_warranty text, works_duration text,
      payment_terms jsonb not null default '[]'::jsonb,
      technical_specs jsonb not null default '{}'::jsonb,
      status text default 'draft', contract_type text, quote_number text,
      quote_legacy_id text, customer_legacy_id text, second_party_representative text,
      second_party_national_id text, value_before_tax numeric, tax_amount numeric,
      expected_delivery_date date, approved_at timestamptz, cancelled_reason text,
      internal_notes text, amendments jsonb not null default '[]'::jsonb
    );
    create table public.invoices (
      id uuid primary key default gen_random_uuid(), company_id uuid, legacy_id text unique,
      number text, date date, due_date date, customer_name text, customer_vat_number text,
      customer_legacy_id text, customer_id uuid, items jsonb not null default '[]'::jsonb,
      total numeric, paid_amount numeric not null default 0,
      opening_paid_amount numeric not null default 0, status text,
      discount_amount numeric not null default 0,
      is_tax_inclusive boolean not null default false,
      quote_legacy_id text, quote_ref text, project_legacy_id text, project_name text,
      voided_at timestamptz, void_reason text
    );
    create unique index invoices_company_quote_uidx
      on public.invoices (company_id, quote_legacy_id)
      where nullif(btrim(coalesce(quote_legacy_id, '')), '') is not null;
    create table public.receipts (
      id uuid primary key default gen_random_uuid(), company_id uuid, legacy_id text unique,
      number text, date date, received_from text, amount numeric, amount_in_words text,
      payment_method text, bank_name text, check_number text, for_reason text,
      attachments jsonb not null default '[]'::jsonb,
      invoice_number text, customer_legacy_id text, bank_account_id text
    );
    create table public.jilco_realtime_data (
      collection text not null, record_id text not null,
      data jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now(), company_id uuid,
      primary key (collection, record_id)
    );
  `);
  for (const table of ['companies', 'app_users', 'customers', 'quotes', 'quote_items',
    'quote_specs', 'contracts', 'invoices', 'receipts', 'jilco_realtime_data']) {
    await db.exec(`
      alter table public.${table} enable row level security;
      create policy test_all on public.${table} for all to authenticated
        using (true) with check (true);
      grant select, insert, update, delete on public.${table} to authenticated;
    `);
  }
  await db.query('insert into public.companies values ($1, $2)', [company, 'JEELCO']);
  await db.query('insert into public.app_users values ($1, $2, $3)', [user, company, 'admin']);
  // Customer whose stored meta envelope is stale before the migration (item 6).
  await db.query(
    `insert into public.customers (company_id, legacy_id, full_name, company_name, contacts, notes, status)
     values ($1, 'cust-1', 'عميل تجربة', 'شركة تجربة', '[{"name":"مسؤول"}]'::jsonb,
       '[{"id":"n1","content":"ملاحظة"},{"__customerMeta":{"companyName":"قديم","nationalAddressShort":"","primaryContactName":"","contacts":[]}}]'::jsonb,
       'contracted')`,
    [company],
  );
  await db.exec(migration);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec('set role authenticated');
  return db;
}

const invoicePayload = (overrides = {}) => JSON.stringify({
  legacy_id: 'INV-2027-001', number: 'INV-2027-001', date: '2027-01-02',
  due_date: '2027-01-17', customer_name: 'عميل تجربة',
  customer_vat_number: '310122393500003', customer_legacy_id: 'cust-1',
  items: [{ id: 'i1', description: 'صيانة', quantity: 2, unit: 'مصعد', unitPrice: 100, discount: 50, total: 150 }],
  total: 172.5, discount_amount: 0, is_tax_inclusive: false,
  invoice_type: 'standard', supply_date: '2027-01-01', po_ref: 'PO-9',
  notes: 'ملاحظة', customer_address: 'الرياض', customer_phone: '0500000000',
  issued_at: '2027-01-02T00:00:00Z', qr_text: 'qr',
  ...overrides,
});

test('migration: line discount, atomic quote link, document fields, duplicate prevention', async () => {
  const db = await freshDb();
  try {
    // Item 6: meta envelope normalized to column values, visible note kept.
    const notes = (await db.query(
      "select notes from public.customers where legacy_id = 'cust-1'")).rows[0].notes;
    assert.equal(notes[0].content, 'ملاحظة');
    assert.equal(notes[1].__customerMeta.companyName, 'شركة تجربة');
    assert.equal(notes[1].__customerMeta.contacts[0].name, 'مسؤول');

    await db.query(
      `insert into public.quotes (company_id, legacy_id, number, status, expiry_date, customer_legacy_id)
       values ($1, 'quote-1', 'Q-2027-001', 'accepted', '2027-12-31', 'cust-1'),
              ($1, 'quote-draft', 'Q-2027-002', 'draft', '2027-12-31', 'cust-1')`,
      [company],
    );
    const saved = (await db.query('select public.save_invoice_record($1::jsonb) as row',
      [invoicePayload({ quote_legacy_id: 'quote-1', quote_ref: 'Q-2027-001' })])).rows[0].row;
    assert.equal(Number(saved.grandTotal), 172.5); // (2*100-50) + 15%
    assert.equal(saved.quoteId, 'quote-1');
    assert.equal(saved.type, 'standard');
    assert.equal(saved.supplyDate, '2027-01-01');
    assert.equal(saved.poRef, 'PO-9');
    const row = (await db.query(
      "select total, items, quote_legacy_id, notes from public.invoices where number = 'INV-2027-001'")).rows[0];
    assert.equal(Number(row.total), 172.5);
    assert.equal(Number(row.items[0].discount), 50);
    assert.equal(Number(row.items[0].total), 150);
    assert.equal(row.quote_legacy_id, 'quote-1');
    assert.equal(row.notes, 'ملاحظة');

    // Second invoice from the same quote, draft quote, zero, no customer, no VAT.
    await assert.rejects(db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-002', number: 'INV-2027-002', quote_legacy_id: 'quote-1' })]),
      /already converted/);
    await assert.rejects(db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-003', number: 'INV-2027-003', quote_legacy_id: 'quote-draft' })]),
      /accepted/);
    await assert.rejects(db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-004', number: 'INV-2027-004', total: 0 })]),
      /greater than zero/);
    await assert.rejects(db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-005', number: 'INV-2027-005', customer_legacy_id: null })]),
      /registered customer/);
    await assert.rejects(db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-006', number: 'INV-2027-006', customer_vat_number: null })]),
      /VAT number/);
  } finally {
    await db.close();
  }
});

test('migration: receipt cap after debit/credit notes and void blocked by issued note', async () => {
  const db = await freshDb();
  try {
    await db.query('select public.save_invoice_record($1::jsonb)', [invoicePayload()]);
    await db.query(
      `insert into public.jilco_realtime_data (collection, record_id, company_id, data)
       values ('jilco_tax_notes', 'dn-1', $1,
         '{"kind":"debit","status":"issued","number":"DN-2027-001","originalInvoiceNumber":"INV-2027-001","grandTotal":115}'::jsonb)`,
      [company],
    );
    // Debit note raises the cap from 172.50 to 287.50.
    await db.query(
      `insert into public.receipts (company_id, legacy_id, number, date, received_from, amount, invoice_number, customer_legacy_id)
       values ($1, 'RV-2027-001', 'RV-2027-001', '2027-01-03', 'عميل تجربة', 287.5, 'INV-2027-001', 'cust-1')`,
      [company],
    );
    await assert.rejects(db.query(
      `insert into public.receipts (company_id, legacy_id, number, date, received_from, amount, invoice_number, customer_legacy_id)
       values ($1, 'RV-2027-002', 'RV-2027-002', '2027-01-03', 'عميل تجربة', 1, 'INV-2027-001', 'cust-1')`,
      [company],
    ), /exceeds the remaining/);
    // Duplicate receipt number is rejected; renaming the same row is fine.
    await assert.rejects(db.query(
      `insert into public.receipts (company_id, legacy_id, number, date, received_from, amount)
       values ($1, 'other', 'rv-2027-001', '2027-01-03', 'عميل', 1)`,
      [company],
    ), /duplicate key|unique/i);
    await db.query("update public.receipts set number = 'RV-2027-009' where legacy_id = 'RV-2027-001'");
    const renamed = await db.query('select count(*)::int as n from public.receipts');
    assert.equal(renamed.rows[0].n, 1);

    // Voiding an invoice with an issued note is refused server-side.
    await db.query('select public.save_invoice_record($1::jsonb)',
      [invoicePayload({ legacy_id: 'INV-2027-010', number: 'INV-2027-010' })]);
    await db.query(
      `insert into public.jilco_realtime_data (collection, record_id, company_id, data)
       values ('jilco_tax_notes', 'cn-1', $1,
         '{"kind":"credit","status":"issued","number":"CN-2027-001","originalInvoiceNumber":"INV-2027-010","grandTotal":57.5}'::jsonb)`,
      [company],
    );
    await assert.rejects(db.query(
      "update public.invoices set voided_at = now(), void_reason = 'خطأ' where number = 'INV-2027-010'"),
      /issued tax notes cannot be cancelled/);
    // Credit note lowers the cap to 115.
    await assert.rejects(db.query(
      `insert into public.receipts (company_id, legacy_id, number, date, received_from, amount, invoice_number, customer_legacy_id)
       values ($1, 'RV-2027-010', 'RV-2027-010', '2027-01-03', 'عميل تجربة', 116, 'INV-2027-010', 'cust-1')`,
      [company],
    ), /exceeds the remaining/);
  } finally {
    await db.close();
  }
});

test('migration: stale quote/contract transitions, claims, customer delete guard', async () => {
  const db = await freshDb();
  try {
    await db.query(
      `insert into public.quotes (company_id, legacy_id, number, status, warranty_motor, date)
       values ($1, 'q-draft', 'Q-1', 'draft', '5', '2027-01-01'),
              ($1, 'q-sent', 'Q-2', 'sent', '5', '2027-01-01')`,
      [company],
    );
    await assert.rejects(db.query(
      "update public.quotes set status = 'accepted' where legacy_id = 'q-draft'"),
      /Invalid quote status transition/);
    await assert.rejects(db.query(
      "update public.quotes set warranty_motor = '9' where legacy_id = 'q-sent'"),
      /Sent quotes are locked/);
    await assert.rejects(db.query(
      "update public.quotes set date = '2027-02-01' where legacy_id = 'q-sent'"),
      /Sent quotes are locked/);

    await db.query(
      `insert into public.contracts (company_id, legacy_id, number, status, total_value, customer_legacy_id, second_party_name)
       values ($1, 'contract-1', 'FA-451', 'approved', 1000, 'cust-1', 'عميل تجربة'),
              ($1, 'contract-draft', 'FA-452', 'draft', 1000, 'cust-1', 'عميل تجربة')`,
      [company],
    );
    await assert.rejects(db.query(
      "update public.contracts set status = 'draft' where legacy_id = 'contract-1'"),
      /Invalid contract status transition/);
    await assert.rejects(db.query(
      "update public.contracts set customer_legacy_id = 'cust-2' where legacy_id = 'contract-1'"),
      /only through an amendment/);
    // With an open amendment the same change is allowed.
    await db.query(
      `update public.contracts set amendments = '[{"id":"a1","status":"draft"}]'::jsonb
       where legacy_id = 'contract-1'`);
    await db.query(
      "update public.contracts set customer_legacy_id = 'cust-1', date = '2027-01-05' where legacy_id = 'contract-1'");

    const claim = (id, data) => db.query(
      `insert into public.jilco_realtime_data (collection, record_id, company_id, data)
       values ('jilco_claims_archive', $1, $2, $3::jsonb)`,
      [id, company, JSON.stringify(data)],
    );
    await claim('claim-1', {
      id: 'claim-1', number: 'FC-2027-001', claimAmount: 700, status: 'pending',
      contractId: 'contract-1', contractNumber: 'FA-451', customerId: 'cust-1',
    });
    await assert.rejects(claim('claim-2', {
      id: 'claim-2', number: 'FC-2027-002', claimAmount: 400, status: 'pending',
      contractId: 'contract-1', contractNumber: 'FA-451',
    }), /exceeds the remaining contract value/);
    await assert.rejects(claim('claim-3', {
      id: 'claim-3', number: 'FC-2027-001', claimAmount: 10, status: 'pending',
    }), /duplicate key|unique/i);
    await assert.rejects(claim('claim-4', {
      id: 'claim-4', number: 'FC-2027-004', claimAmount: 10, status: 'paid',
      contractId: 'contract-1', contractNumber: 'FA-451',
    }), /must link a receipt/);
    await assert.rejects(claim('claim-5', {
      id: 'claim-5', number: 'FC-2027-005', claimAmount: 10, status: 'pending',
      contractId: 'contract-draft', contractNumber: 'FA-452',
    }), /approved or active contract/);
    await db.query(
      `insert into public.receipts (company_id, legacy_id, number, date, received_from, amount, customer_legacy_id)
       values ($1, 'RV-1', 'RV-1', '2027-01-03', 'عميل تجربة', 700, 'cust-1')`,
      [company],
    );
    await db.query(
      `update public.jilco_realtime_data
       set data = data || '{"status":"paid","receiptNumber":"RV-1"}'::jsonb
       where collection = 'jilco_claims_archive' and record_id = 'claim-1'`);

    // Customer with only a project cannot be deleted.
    await db.query(
      `insert into public.customers (company_id, legacy_id, full_name, status)
       values ($1, 'cust-project', 'عميل مشروع', 'contracted')`,
      [company],
    );
    await db.query(
      `insert into public.jilco_realtime_data (collection, record_id, company_id, data)
       values ('jilco_projects', 'project-1', $1, '{"customerId":"cust-project"}'::jsonb)`,
      [company],
    );
    await assert.rejects(db.query(
      "delete from public.customers where legacy_id = 'cust-project'"),
      /linked documents/);
  } finally {
    await db.close();
  }
});

test('document modules carry the UI fixes', () => {
  const invoice = read('components/InvoiceModule.tsx');
  const receipt = read('components/ReceiptModule.tsx');
  const quote = read('components/QuoteModule.tsx');
  const contract = read('components/ContractModule.tsx');
  const claim = read('components/FinancialClaimModule.tsx');
  const customer = read('components/CustomerModule.tsx');

  for (const source of [invoice, receipt, quote, contract, claim, customer]) {
    assert.match(source, /Asia\/Riyadh/); // 45
    assert.match(source, /event\.key\.toLowerCase\(\) === 'p'/); // 47
  }
  // 9/10/32 invoice
  assert.match(invoice, /openingPaidAmount: 0/);
  assert.match(invoice, /isTaxInclusive: source\?\.isTaxInclusive \?\? false/);
  assert.match(invoice, /status === 'accepted'/);
  assert.match(invoice, /isTaxInclusive: false,\s*\n\s*discountAmount: 0/);
  assert.match(invoice, /grandTotal <= 0\.005/);
  assert.match(invoice, /save_invoice_record/);
  // 16 receipt identity + duplicate rejection
  assert.match(receipt, /originalReceiptId/);
  assert.match(receipt, /مستخدم في سند آخر/);
  assert.match(receipt, /aria-label=\{`تعديل السند/);
  // 25/26/27/43 quote
  assert.doesNotMatch(quote, /9000/);
  assert.match(quote, /حُوّل مسبقًا/);
  assert.match(quote, /staleStatus/);
  assert.match(quote, /حفظ العرض/);
  assert.match(quote, /aria-label=\{`قبول/);
  assert.match(quote, /setTechSpecs=\{locked \?/);
  // 13/28/29 contract
  assert.match(contract, /customerId: details\.customerId/);
  assert.match(contract, /snapshot: \{/);
  assert.match(contract, /quoteNumber: contract\.quoteNumber/);
  assert.match(contract, /المبلغ أكبر من المتبقي للمطالبة/);
  assert.match(contract, /creatingClaimRef/);
  // 12/29 claim
  assert.match(claim, /contractOptions/);
  assert.match(claim, /contract\.secondPartyName/);
  assert.match(claim, /contractRemaining/);
  assert.match(claim, /receiptNumber/);
  assert.match(claim, /savingRef/);
  // 6/34/48 customer
  assert.match(customer, /__customerMeta: \{/);
  assert.match(customer, /completeCustomers/);
  assert.match(customer, /\['مشروع', \(projects/);
  assert.match(customer, /cancelledInvoiceNumbers/);
  assert.match(customer, /aria-label=\{`حذف \$\{customer\.fullName\}`\}/);
});
