-- Access rules for the PC copy (run after every import or restore).
-- Same rules as the online version, a little stricter:
--   * the app (a signed-in person) can only call the app_* functions, never read tables directly
--   * nobody who isn't signed in can call anything
--   * the background jobs (service role) can use everything
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.proname = any (array[
      'app_add_company','app_admin','app_applications','app_claim_invite','app_dismiss_pick','app_erase_my_data',
      'app_home','app_invite','app_job_detail','app_jobs','app_me','app_remove_member','app_remove_push_subscription',
      'app_remove_resume','app_revoke_invite','app_save_push_subscription','app_save_resume','app_save_resume_skills',
      'app_save_settings','app_set_alerts','app_set_status','app_settings','app_skill_dictionary','app_toggle_favourite',
      -- helpers the online version lets signed-in people call
      'company_key','looks_like_recruiter','upsert_company'])
  loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

-- Tables created later by the owner get the same treatment
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
