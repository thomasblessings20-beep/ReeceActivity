-- Live field-reporting module for MKA 2027 Cyber Election Monitor
-- Applied to Supabase project zyjmlppjfllfesessksg.
create table if not exists public.election_reports (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id) on delete restrict,
  lga text not null, ward text not null, polling_unit_name text not null,
  polling_unit_code text,
  report_type text not null check (report_type in ('opening','accreditation','voting','counting','results','incident','other')),
  title text not null, details text not null,
  observed_at timestamptz not null default now(),
  status text not null default 'submitted' check (status in ('submitted','under_review','verified','disputed')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  latitude double precision, longitude double precision
);
create index if not exists election_reports_created_at_idx on public.election_reports(created_at desc);
create index if not exists election_reports_lga_idx on public.election_reports(lga);
create index if not exists election_reports_creator_idx on public.election_reports(created_by);

create table if not exists public.election_report_media (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.election_reports(id) on delete cascade,
  uploaded_by uuid not null references public.profiles(id) on delete restrict,
  storage_path text not null unique,
  media_type text not null check (media_type in ('image','video')),
  original_name text, created_at timestamptz not null default now()
);
create index if not exists election_report_media_report_idx on public.election_report_media(report_id);

create or replace function public.can_view_election_report(p_report_id uuid)
returns boolean language sql stable security definer set search_path=public
as $$
  select exists (
    select 1 from public.election_reports r
    left join public.profiles owner_profile on owner_profile.id=r.created_by
    where r.id=p_report_id and (
      r.created_by=(select auth.uid()) or public.is_admin()
      or (public.current_user_role()='sub_manager' and owner_profile.manager_id=(select auth.uid()))
    )
  );
$$;
revoke all on function public.can_view_election_report(uuid) from public;
grant execute on function public.can_view_election_report(uuid) to authenticated;

alter table public.election_reports enable row level security;
alter table public.election_report_media enable row level security;

drop policy if exists "Report viewers can read permitted reports" on public.election_reports;
create policy "Report viewers can read permitted reports" on public.election_reports
for select to authenticated using (
  created_by=(select auth.uid()) or public.is_admin()
  or (public.current_user_role()='sub_manager' and exists (
    select 1 from public.profiles p where p.id=election_reports.created_by and p.manager_id=(select auth.uid())
  ))
);
drop policy if exists "Agents and admins can submit reports" on public.election_reports;
create policy "Agents and admins can submit reports" on public.election_reports
for insert to authenticated with check (
  created_by=(select auth.uid()) and public.current_user_role() in ('agent','admin')
);
drop policy if exists "Admins can update report status" on public.election_reports;
create policy "Admins can update report status" on public.election_reports
for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Permitted users can read report media" on public.election_report_media;
create policy "Permitted users can read report media" on public.election_report_media
for select to authenticated using (public.can_view_election_report(report_id));
drop policy if exists "Report owners and admins can add media" on public.election_report_media;
create policy "Report owners and admins can add media" on public.election_report_media
for insert to authenticated with check (
  uploaded_by=(select auth.uid()) and exists (
    select 1 from public.election_reports r where r.id=report_id
    and (r.created_by=(select auth.uid()) or public.is_admin())
  )
);

grant select,insert,update on public.election_reports to authenticated;
grant select,insert on public.election_report_media to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('election-evidence','election-evidence',false,52428800,
array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
on conflict(id) do update set public=false,file_size_limit=52428800,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Reporters upload evidence to own folder" on storage.objects;
create policy "Reporters upload evidence to own folder" on storage.objects
for insert to authenticated with check (
  bucket_id='election-evidence' and (storage.foldername(name))[1]=(select auth.uid())::text
);
drop policy if exists "Users can view evidence for permitted reports" on storage.objects;
create policy "Users can view evidence for permitted reports" on storage.objects
for select to authenticated using (
  bucket_id='election-evidence' and exists (
    select 1 from public.election_report_media m
    where m.storage_path=storage.objects.name and public.can_view_election_report(m.report_id)
  )
);
do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='election_reports') then
  alter publication supabase_realtime add table public.election_reports;
 end if;
end $$;


-- Keep privileged helper functions outside the exposed public API schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create or replace function private.current_user_role()
returns text language sql stable security definer set search_path=public,pg_temp
as $$ select role from public.profiles where id=(select auth.uid()) $$;
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path=public,pg_temp
as $$ select coalesce(private.current_user_role()='admin',false) $$;
create or replace function private.can_view_election_report(p_report_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp
as $$
 select exists(select 1 from public.election_reports r
 left join public.profiles p on p.id=r.created_by
 where r.id=p_report_id and (
   r.created_by=(select auth.uid()) or private.is_admin()
   or (private.current_user_role()='sub_manager' and p.manager_id=(select auth.uid()))
 ))
$$;
revoke all on function private.current_user_role() from public,anon;
revoke all on function private.is_admin() from public,anon;
revoke all on function private.can_view_election_report(uuid) from public,anon;
grant execute on function private.current_user_role() to authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.can_view_election_report(uuid) to authenticated;
drop policy if exists "Admins can view all profiles" on public.profiles;
create policy "Admins can view all profiles" on public.profiles for select to authenticated using(private.is_admin());
drop policy if exists "Sub-managers can view assigned agents" on public.profiles;
create policy "Sub-managers can view assigned agents" on public.profiles for select to authenticated using(
 manager_id=(select auth.uid()) and private.current_user_role()='sub_manager' and role='agent'
);
drop policy if exists "Report viewers can read permitted reports" on public.election_reports;
create policy "Report viewers can read permitted reports" on public.election_reports for select to authenticated using(
 created_by=(select auth.uid()) or private.is_admin()
 or (private.current_user_role()='sub_manager' and exists(
   select 1 from public.profiles p where p.id=election_reports.created_by and p.manager_id=(select auth.uid())
 ))
);
drop policy if exists "Agents and admins can submit reports" on public.election_reports;
create policy "Agents and admins can submit reports" on public.election_reports for insert to authenticated with check(
 created_by=(select auth.uid()) and private.current_user_role() in ('agent','admin')
);
drop policy if exists "Admins can update report status" on public.election_reports;
create policy "Admins can update report status" on public.election_reports for update to authenticated using(private.is_admin()) with check(private.is_admin());
drop policy if exists "Permitted users can read report media" on public.election_report_media;
create policy "Permitted users can read report media" on public.election_report_media for select to authenticated using(private.can_view_election_report(report_id));
drop policy if exists "Report owners and admins can add media" on public.election_report_media;
create policy "Report owners and admins can add media" on public.election_report_media for insert to authenticated with check(
 uploaded_by=(select auth.uid()) and exists(select 1 from public.election_reports r where r.id=report_id and (r.created_by=(select auth.uid()) or private.is_admin()))
);
drop policy if exists "Users can view evidence for permitted reports" on storage.objects;
create policy "Users can view evidence for permitted reports" on storage.objects for select to authenticated using(
 bucket_id='election-evidence' and exists(select 1 from public.election_report_media m where m.storage_path=storage.objects.name and private.can_view_election_report(m.report_id))
);
drop function if exists public.can_view_election_report(uuid);
drop function if exists public.current_user_role();
drop function if exists public.is_admin();

do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='election_report_media') then
  alter publication supabase_realtime add table public.election_report_media;
 end if;
end $$;


-- Explicit opt-in agent GPS sharing; location is limited to the agent,
-- administrators, and the agent's assigned sub-manager.
create table if not exists public.live_agent_locations (
 agent_id uuid primary key references public.profiles(id) on delete cascade,
 latitude double precision not null check(latitude between -90 and 90),
 longitude double precision not null check(longitude between -180 and 180),
 accuracy_m double precision, heading double precision, speed_mps double precision,
 updated_at timestamptz not null default now(), active boolean not null default true
);
create index if not exists live_agent_locations_active_updated_idx on public.live_agent_locations(active,updated_at desc);
alter table public.live_agent_locations enable row level security;
drop policy if exists "Agents can share their own live location" on public.live_agent_locations;
create policy "Agents can share their own live location" on public.live_agent_locations for insert to authenticated
with check(agent_id=(select auth.uid()) and private.current_user_role()='agent');
drop policy if exists "Agents can update their own live location" on public.live_agent_locations;
create policy "Agents can update their own live location" on public.live_agent_locations for update to authenticated
using(agent_id=(select auth.uid())) with check(agent_id=(select auth.uid()) and private.current_user_role()='agent');
drop policy if exists "Authorised viewers can see active agent locations" on public.live_agent_locations;
create policy "Authorised viewers can see active agent locations" on public.live_agent_locations for select to authenticated
using(agent_id=(select auth.uid()) or private.is_admin() or
(private.current_user_role()='sub_manager' and exists(select 1 from public.profiles p where p.id=live_agent_locations.agent_id and p.manager_id=(select auth.uid()))));
grant select,insert,update on public.live_agent_locations to authenticated;
do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='live_agent_locations') then
  alter publication supabase_realtime add table public.live_agent_locations;
 end if;
end $$;
\nalter table public.live_agent_locations add column if not exists last_seen_at timestamptz not null default now();\n