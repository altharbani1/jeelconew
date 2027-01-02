-- Sync the legacy company-config row's logo/stamp from the approved
-- company-scoped row (2027-01-02).
--
-- loadCompanyConfig prefers `singleton_config:<company_id>` and falls
-- back to the legacy `singleton_config` row (both in collection
-- 'jilco_config_db'). The scoped row already holds durable
-- `storage:jilco-assets/...` references for the uploaded logo/stamp,
-- while the legacy row can still carry an expired signed URL (or a
-- null), so any reader that lands on the legacy row renders a broken
-- logo/stamp. Copy logo/stamp only, only when the scoped value is a
-- durable storage reference, and never delete or rewrite anything
-- else in the legacy row. Idempotent: rows already in sync are not
-- touched (so no version/updated_at churn from the guard trigger).

update public.jilco_realtime_data as legacy
   set data = legacy.data
       || case
            when scoped.data ->> 'logo' like 'storage:jilco-assets/%'
            then jsonb_build_object('logo', scoped.data -> 'logo')
            else '{}'::jsonb
          end
       || case
            when scoped.data ->> 'stamp' like 'storage:jilco-assets/%'
            then jsonb_build_object('stamp', scoped.data -> 'stamp')
            else '{}'::jsonb
          end
  from public.jilco_realtime_data as scoped
 where legacy.collection = 'jilco_config_db'
   and legacy.record_id = 'singleton_config'
   and scoped.collection = 'jilco_config_db'
   and scoped.company_id = legacy.company_id
   and scoped.record_id = 'singleton_config:' || legacy.company_id::text
   and jsonb_typeof(legacy.data) = 'object'
   and jsonb_typeof(scoped.data) = 'object'
   and (
         (scoped.data ->> 'logo' like 'storage:jilco-assets/%'
          and legacy.data ->> 'logo' is distinct from scoped.data ->> 'logo')
      or (scoped.data ->> 'stamp' like 'storage:jilco-assets/%'
          and legacy.data ->> 'stamp' is distinct from scoped.data ->> 'stamp')
       );

notify pgrst, 'reload schema';
