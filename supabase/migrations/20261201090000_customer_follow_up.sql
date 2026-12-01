alter table public.customers
  add column if not exists follow_up_owner text,
  add column if not exists follow_up_date date;
