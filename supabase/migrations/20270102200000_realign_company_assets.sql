-- Realign company logo/stamp metadata rows with their physical files.
--
-- Migration 20270102143000 renamed storage.objects rows from bucket root
-- to <company_id>/<file> with plain SQL. That moves metadata only; the
-- physical file stays under its original root key, so signed URLs sign
-- successfully but the download 404s (broken logo/stamp everywhere).
-- Supabase requires object moves through the Storage API.
--
-- Fix: point the two metadata rows back at the physical root keys and
-- update the company config references to match. Owner-select policy
-- still lets the admin/manager sign them. Future uploads already land
-- under the company folder through the API and are unaffected.
-- Idempotent: each update matches only the broken prefixed form.

update storage.objects
set name = split_part(name, '/', 2)
where bucket_id = 'jilco-assets'
  and name in (
    '0f11ba7e-5287-46c3-96f5-b48c7bfb393b/jilco_logo_1793198669088_1793198669089.jpeg',
    '0f11ba7e-5287-46c3-96f5-b48c7bfb393b/jilco_stamp_1793200253677_1793200253689.png'
  );

update public.jilco_realtime_data
set data = data
  || jsonb_build_object(
       'logo', 'storage:jilco-assets/jilco_logo_1793198669088_1793198669089.jpeg',
       'stamp', 'storage:jilco-assets/jilco_stamp_1793200253677_1793200253689.png'
     )
where record_id in (
    'singleton_config',
    'singleton_config:0f11ba7e-5287-46c3-96f5-b48c7bfb393b'
  )
  and data->>'logo' like 'storage:jilco-assets/%/%';
