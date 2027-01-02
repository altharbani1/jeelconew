-- Load-test track C (2027-01-02): scope the JSON-store key by company.
-- (collection, record_id) was global: a second company could not reuse a
-- record_id and a plain insert leaked the other company's record
-- existence via duplicate-key. New key: (company_id, collection,
-- record_id). Client upserts use onConflict 'company_id, collection,
-- record_id' (services/cloudService.ts); database functions that used
-- ON CONFLICT (collection, record_id) are rewritten below.
--
-- Safety: legacy rows with company_id null are backfilled only when
-- exactly one company exists. If ambiguous null-company rows remain,
-- this migration stops with a clear error and changes nothing (the
-- preceding security migration is separate and stays applied); resolve
-- ownership, then re-run. No rows are deleted.
begin;

do $$
declare
  v_company_id uuid;
  v_nulls bigint;
begin
  if (select count(*) from public.companies) = 1 then
    select id into v_company_id from public.companies;
    update public.jilco_realtime_data
       set company_id = v_company_id
     where company_id is null;
  end if;

  select count(*) into v_nulls
  from public.jilco_realtime_data where company_id is null;
  if v_nulls > 0 then
    raise exception
      'Cannot scope jilco_realtime_data key by company: % rows have company_id null and ownership is ambiguous; assign them to a company first',
      v_nulls using errcode = '23502';
  end if;
end
$$;

-- Rewrite stored functions that target the old conflict key. Their
-- inserts already provide company_id (payroll/HR approval, project
-- execution), so only the arbiter changes. Covers every schema so
-- private-schema helpers are not left broken.
do $$
declare
  f record;
  v_def text;
  v_new text;
begin
  for f in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and p.prokind = 'f'
      and p.prosrc ~* 'on\s+conflict\s*\(\s*collection\s*,\s*record_id\s*\)'
  loop
    v_def := pg_get_functiondef(f.oid);
    v_new := regexp_replace(
      v_def,
      'on\s+conflict\s*\(\s*collection\s*,\s*record_id\s*\)',
      'on conflict (company_id, collection, record_id)',
      'gi'
    );
    if v_new <> v_def then
      execute v_new;
    end if;
  end loop;
end
$$;

alter table public.jilco_realtime_data
  alter column company_id set not null;

-- Swap the primary key. Guarded so re-running after a partial manual
-- application is a no-op.
do $$
declare
  v_pk text;
  v_cols text[];
begin
  select conname, array_agg(a.attname order by k.ord)
    into v_pk, v_cols
  from pg_constraint con
  join lateral unnest(con.conkey) with ordinality as k(attnum, ord) on true
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
  where con.conrelid = 'public.jilco_realtime_data'::regclass
    and con.contype = 'p'
  group by conname;

  if v_cols is distinct from array['company_id', 'collection', 'record_id'] then
    if v_pk is not null then
      execute format('alter table public.jilco_realtime_data drop constraint %I', v_pk);
    end if;
    alter table public.jilco_realtime_data
      add constraint jilco_realtime_data_pkey
      primary key (company_id, collection, record_id);
  end if;
end
$$;

commit;
