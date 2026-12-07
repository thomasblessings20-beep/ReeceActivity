-- Candidate accounts are provisioned only by administrators through manage-user.
-- Candidate users receive read-only access to result submissions and party tallies.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin','sub_manager','agent','candidate'));

drop policy if exists "Candidates can view live result submissions" on public.election_result_submissions;
create policy "Candidates can view live result submissions"
on public.election_result_submissions for select to authenticated
using (private.current_user_role() = 'candidate');

drop policy if exists "Candidates can view live result tallies" on public.election_result_tallies;
create policy "Candidates can view live result tallies"
on public.election_result_tallies for select to authenticated
using (private.current_user_role() = 'candidate');

grant select on public.election_result_submissions to authenticated;
grant select on public.election_result_tallies to authenticated;

-- Candidate dashboards receive live tally changes as well as new submissions.
do $$
begin
 if not exists (
  select 1 from pg_publication_tables
  where pubname='supabase_realtime' and schemaname='public' and tablename='election_result_tallies'
 ) then
  alter publication supabase_realtime add table public.election_result_tallies;
 end if;
end $$;
