-- Election Results Verification Centre
-- Apply in Supabase SQL Editor for project zyjmlppjfllfesessksg.
-- Tables are private to authorised signed-in roles through RLS.
create table if not exists public.election_result_submissions (
 id uuid primary key default gen_random_uuid(),
 created_by uuid not null references public.profiles(id) on delete restrict,
 lga text not null, ward text not null, polling_unit_name text not null,
 polling_unit_code text, election_date date not null default date '2027-02-06',
 accredited_voters integer not null check(accredited_voters>=0),
 total_valid_votes integer not null check(total_valid_votes>=0),
 rejected_ballots integer not null check(rejected_ballots>=0),
 total_votes_cast integer not null check(total_votes_cast>=0),
 status text not null default 'submitted' check(status in ('submitted','under_review','verified','disputed')),
 observer_note text, reviewer_note text, reviewed_by uuid references public.profiles(id),
 reviewed_at timestamptz, created_at timestamptz not null default now(),
 constraint result_totals_balance check(total_valid_votes + rejected_ballots = total_votes_cast),
 constraint result_cast_not_above_accredited check(total_votes_cast <= accredited_voters)
);
create index if not exists election_result_submissions_created_idx on public.election_result_submissions(created_at desc);
create index if not exists election_result_submissions_lga_idx on public.election_result_submissions(lga);
create index if not exists election_result_submissions_creator_idx on public.election_result_submissions(created_by);
create index if not exists election_result_submissions_reviewer_idx on public.election_result_submissions(reviewed_by);

create table if not exists public.election_result_tallies (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.election_result_submissions(id) on delete cascade,
 party_code text not null, candidate_name text not null,
 votes integer not null check(votes>=0), created_at timestamptz not null default now(),
 unique(submission_id,party_code)
);
create index if not exists election_result_tallies_submission_idx on public.election_result_tallies(submission_id);

create table if not exists public.election_result_evidence (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.election_result_submissions(id) on delete cascade,
 uploaded_by uuid not null references public.profiles(id) on delete restrict,
 storage_path text not null unique, original_name text, mime_type text,
 byte_size bigint check(byte_size is null or byte_size>=0), sha256 text,
 created_at timestamptz not null default now()
);
create index if not exists election_result_evidence_submission_idx on public.election_result_evidence(submission_id);
create index if not exists election_result_evidence_uploaded_by_idx on public.election_result_evidence(uploaded_by);

create table if not exists public.election_result_audit (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.election_result_submissions(id) on delete cascade,
 actor_id uuid references public.profiles(id), event_type text not null,
 previous_status text, new_status text, reviewer_note text,
 created_at timestamptz not null default now()
);
create index if not exists election_result_audit_submission_idx on public.election_result_audit(submission_id,created_at);
create index if not exists election_result_audit_actor_idx on public.election_result_audit(actor_id);

alter table public.election_result_submissions enable row level security;
alter table public.election_result_tallies enable row level security;
alter table public.election_result_evidence enable row level security;
alter table public.election_result_audit enable row level security;

drop policy if exists "Result viewers can read permitted submissions" on public.election_result_submissions;
create policy "Result viewers can read permitted submissions" on public.election_result_submissions for select to authenticated using(
 created_by=(select auth.uid()) or private.is_admin()
 or (private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=election_result_submissions.created_by and p.manager_id=(select auth.uid())))
);
drop policy if exists "Agents and admins can submit results" on public.election_result_submissions;
create policy "Agents and admins can submit results" on public.election_result_submissions for insert to authenticated with check(
 created_by=(select auth.uid()) and private.current_user_role() in ('agent','admin')
);
drop policy if exists "Admins can review results" on public.election_result_submissions;
create policy "Admins can review results" on public.election_result_submissions for update to authenticated using(private.is_admin()) with check(private.is_admin());

drop policy if exists "Result viewers can read tallies" on public.election_result_tallies;
create policy "Result viewers can read tallies" on public.election_result_tallies for select to authenticated using(
 exists(select 1 from public.election_result_submissions s where s.id=submission_id and (s.created_by=(select auth.uid()) or private.is_admin() or (private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=s.created_by and p.manager_id=(select auth.uid())))))
);
drop policy if exists "Owners can add result tallies" on public.election_result_tallies;
create policy "Owners can add result tallies" on public.election_result_tallies for insert to authenticated with check(
 exists(select 1 from public.election_result_submissions s where s.id=submission_id and s.created_by=(select auth.uid()))
);
drop policy if exists "Result viewers can read result evidence" on public.election_result_evidence;
create policy "Result viewers can read result evidence" on public.election_result_evidence for select to authenticated using(
 exists(select 1 from public.election_result_submissions s where s.id=submission_id and (s.created_by=(select auth.uid()) or private.is_admin() or (private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=s.created_by and p.manager_id=(select auth.uid())))))
);
drop policy if exists "Owners can add result evidence metadata" on public.election_result_evidence;
create policy "Owners can add result evidence metadata" on public.election_result_evidence for insert to authenticated with check(
 uploaded_by=(select auth.uid()) and exists(select 1 from public.election_result_submissions s where s.id=submission_id and s.created_by=(select auth.uid()))
);
drop policy if exists "Result viewers can read result audit" on public.election_result_audit;
create policy "Result viewers can read result audit" on public.election_result_audit for select to authenticated using(
 exists(select 1 from public.election_result_submissions s where s.id=submission_id and (s.created_by=(select auth.uid()) or private.is_admin() or (private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=s.created_by and p.manager_id=(select auth.uid())))))
);

grant select,insert,update on public.election_result_submissions to authenticated;
grant select,insert on public.election_result_tallies,public.election_result_evidence to authenticated;
grant select on public.election_result_audit to authenticated;

drop policy if exists "Authorised users can view result evidence files" on storage.objects;
create policy "Authorised users can view result evidence files" on storage.objects for select to authenticated using(
 bucket_id='election-evidence' and exists(
  select 1 from public.election_result_evidence e
  join public.election_result_submissions s on s.id=e.submission_id
  where e.storage_path=storage.objects.name and (
   s.created_by=(select auth.uid()) or private.is_admin()
   or (private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=s.created_by and p.manager_id=(select auth.uid())))
  )
 )
);

create or replace function private.submit_election_result(
 p_lga text,p_ward text,p_polling_unit_name text,p_polling_unit_code text,
 p_accredited_voters integer,p_total_valid_votes integer,p_rejected_ballots integer,
 p_total_votes_cast integer,p_observer_note text,p_tallies jsonb,p_evidence jsonb default null
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_sum bigint; v_item jsonb;
begin
 if v_uid is null then raise exception 'Authentication required'; end if;
 if private.current_user_role() not in ('agent','admin') then raise exception 'Only agents and administrators may submit results'; end if;
 if coalesce(trim(p_lga),'')='' or coalesce(trim(p_ward),'')='' or coalesce(trim(p_polling_unit_name),'')='' then raise exception 'LGA, ward and polling unit are required'; end if;
 if p_accredited_voters<0 or p_total_valid_votes<0 or p_rejected_ballots<0 or p_total_votes_cast<0 or p_total_votes_cast>p_accredited_voters or p_total_valid_votes+p_rejected_ballots<>p_total_votes_cast then raise exception 'Result totals do not balance'; end if;
 if jsonb_typeof(p_tallies)<>'array' then raise exception 'Party tallies must be an array'; end if;
 select coalesce(sum((x->>'votes')::bigint),0) into v_sum from jsonb_array_elements(p_tallies) x;
 if v_sum<>p_total_valid_votes then raise exception 'Sum of party votes must equal total valid votes'; end if;
 insert into public.election_result_submissions(created_by,lga,ward,polling_unit_name,polling_unit_code,accredited_voters,total_valid_votes,rejected_ballots,total_votes_cast,observer_note)
 values(v_uid,trim(p_lga),trim(p_ward),trim(p_polling_unit_name),nullif(trim(p_polling_unit_code),''),p_accredited_voters,p_total_valid_votes,p_rejected_ballots,p_total_votes_cast,nullif(trim(p_observer_note),'')) returning id into v_id;
 for v_item in select value from jsonb_array_elements(p_tallies) loop
  insert into public.election_result_tallies(submission_id,party_code,candidate_name,votes)
  values(v_id,upper(trim(v_item->>'party_code')),trim(v_item->>'candidate_name'),(v_item->>'votes')::integer);
 end loop;
 if p_evidence is not null then
  insert into public.election_result_evidence(submission_id,uploaded_by,storage_path,original_name,mime_type,byte_size,sha256)
  values(v_id,v_uid,p_evidence->>'storage_path',p_evidence->>'original_name',p_evidence->>'mime_type',nullif(p_evidence->>'byte_size','')::bigint,p_evidence->>'sha256');
 end if;
 return v_id;
end $$;
revoke all on function private.submit_election_result(text,text,text,text,integer,integer,integer,integer,text,jsonb,jsonb) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.submit_election_result(text,text,text,text,integer,integer,integer,integer,text,jsonb,jsonb) to authenticated;

create or replace function public.submit_election_result(
 p_lga text,p_ward text,p_polling_unit_name text,p_polling_unit_code text,
 p_accredited_voters integer,p_total_valid_votes integer,p_rejected_ballots integer,
 p_total_votes_cast integer,p_observer_note text,p_tallies jsonb,p_evidence jsonb default null
) returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.submit_election_result(p_lga,p_ward,p_polling_unit_name,p_polling_unit_code,p_accredited_voters,p_total_valid_votes,p_rejected_ballots,p_total_votes_cast,p_observer_note,p_tallies,p_evidence) $$;
revoke all on function public.submit_election_result(text,text,text,text,integer,integer,integer,integer,text,jsonb,jsonb) from public,anon;
grant execute on function public.submit_election_result(text,text,text,text,integer,integer,integer,integer,text,jsonb,jsonb) to authenticated;

create or replace function private.log_result_review_change()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp
as $$
begin
 if new.status is distinct from old.status then
  insert into public.election_result_audit(submission_id,actor_id,event_type,previous_status,new_status,reviewer_note)
  values(new.id,auth.uid(),'review_status_changed',old.status,new.status,new.reviewer_note);
 end if;
 return new;
end $$;
revoke all on function private.log_result_review_change() from public,anon,authenticated;
drop trigger if exists election_result_review_audit on public.election_result_submissions;
create trigger election_result_review_audit after update of status on public.election_result_submissions for each row execute function private.log_result_review_change();

do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='election_result_submissions') then
  alter publication supabase_realtime add table public.election_result_submissions;
 end if;
end $$;


-- Harden evidence ownership and party code validation in the transactional submit function.
create or replace function private.submit_election_result(
 p_lga text,p_ward text,p_polling_unit_name text,p_polling_unit_code text,
 p_accredited_voters integer,p_total_valid_votes integer,p_rejected_ballots integer,
 p_total_votes_cast integer,p_observer_note text,p_tallies jsonb,p_evidence jsonb default null
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_sum bigint; v_item jsonb;
begin
 if v_uid is null then raise exception 'Authentication required'; end if;
 if private.current_user_role() not in ('agent','admin') then raise exception 'Only agents and administrators may submit results'; end if;
 if coalesce(trim(p_lga),'')='' or coalesce(trim(p_ward),'')='' or coalesce(trim(p_polling_unit_name),'')='' then raise exception 'LGA, ward and polling unit are required'; end if;
 if p_accredited_voters<0 or p_total_valid_votes<0 or p_rejected_ballots<0 or p_total_votes_cast<0 or p_total_votes_cast>p_accredited_voters or p_total_valid_votes+p_rejected_ballots<>p_total_votes_cast then raise exception 'Result totals do not balance'; end if;
 if jsonb_typeof(p_tallies)<>'array' then raise exception 'Party tallies must be an array'; end if;
 select coalesce(sum((x->>'votes')::bigint),0) into v_sum from jsonb_array_elements(p_tallies) x;
 if v_sum<>p_total_valid_votes then raise exception 'Sum of party votes must equal total valid votes'; end if;
 for v_item in select value from jsonb_array_elements(p_tallies) loop
  if upper(trim(v_item->>'party_code')) not in ('A','ADC','ADP','APC','APM','APP','DLA','LP','NDC','NDP','NRM','PDP','PRP','SDP','ZLP') then raise exception 'Unrecognised party code in result tally'; end if;
  if coalesce(trim(v_item->>'candidate_name'),'')='' or (v_item->>'votes') is null then raise exception 'Each party tally needs a candidate name and vote count'; end if;
 end loop;
 if p_evidence is not null then
  if coalesce(p_evidence->>'storage_path','') not like v_uid::text||'/results/%' then raise exception 'Evidence must be uploaded to your own result folder'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='election-evidence' and o.name=p_evidence->>'storage_path') then raise exception 'The uploaded evidence file could not be found'; end if;
  if coalesce(p_evidence->>'mime_type','') not in ('image/jpeg','image/png','image/webp') then raise exception 'Unsupported evidence image type'; end if;
 end if;
 insert into public.election_result_submissions(created_by,lga,ward,polling_unit_name,polling_unit_code,accredited_voters,total_valid_votes,rejected_ballots,total_votes_cast,observer_note)
 values(v_uid,trim(p_lga),trim(p_ward),trim(p_polling_unit_name),nullif(trim(p_polling_unit_code),''),p_accredited_voters,p_total_valid_votes,p_rejected_ballots,p_total_votes_cast,nullif(trim(p_observer_note),'')) returning id into v_id;
 for v_item in select value from jsonb_array_elements(p_tallies) loop
  insert into public.election_result_tallies(submission_id,party_code,candidate_name,votes)
  values(v_id,upper(trim(v_item->>'party_code')),trim(v_item->>'candidate_name'),(v_item->>'votes')::integer);
 end loop;
 if p_evidence is not null then
  insert into public.election_result_evidence(submission_id,uploaded_by,storage_path,original_name,mime_type,byte_size,sha256)
  values(v_id,v_uid,p_evidence->>'storage_path',p_evidence->>'original_name',p_evidence->>'mime_type',nullif(p_evidence->>'byte_size','')::bigint,p_evidence->>'sha256');
 end if;
 return v_id;
end $$;


-- Record initial submissions and later review changes in an append-only audit log.
create or replace function private.log_result_submission()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp
as $$
begin
 insert into public.election_result_audit(submission_id,actor_id,event_type,new_status,reviewer_note)
 values(new.id,new.created_by,'result_submitted',new.status,'Result figures submitted for review.');
 return new;
end $$;
revoke all on function private.log_result_submission() from public,anon,authenticated;
drop trigger if exists election_result_submission_audit on public.election_result_submissions;
create trigger election_result_submission_audit after insert on public.election_result_submissions for each row execute function private.log_result_submission();
