-- Incident Escalation & Emergency Response Centre
alter table public.election_reports add column if not exists incident_severity text check(incident_severity is null or incident_severity in ('critical','high','medium','low'));
create table if not exists public.incident_cases(
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null unique references public.election_reports(id) on delete restrict,
 severity text not null default 'medium' check(severity in ('critical','high','medium','low')),
 status text not null default 'open' check(status in ('open','acknowledged','investigating','resolved','closed')),
 assigned_to uuid references public.profiles(id) on delete set null,
 response_note text,
 updated_by uuid references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists incident_cases_status_idx on public.incident_cases(status);
create index if not exists incident_cases_severity_idx on public.incident_cases(severity);
create index if not exists incident_cases_assigned_to_idx on public.incident_cases(assigned_to);
create index if not exists incident_cases_created_at_idx on public.incident_cases(created_at desc);
create table if not exists public.incident_case_audit(
 id uuid primary key default gen_random_uuid(),
 incident_id uuid not null references public.incident_cases(id) on delete restrict,
 actor_id uuid references public.profiles(id),
 event_type text not null,
 old_severity text,new_severity text,old_status text,new_status text,
 old_assigned_to uuid,new_assigned_to uuid,note text,
 created_at timestamptz not null default now()
);
create index if not exists incident_case_audit_case_idx on public.incident_case_audit(incident_id,created_at);
alter table public.incident_cases enable row level security;
alter table public.incident_case_audit enable row level security;
drop policy if exists "Permitted report viewers can read incident cases" on public.incident_cases;
create policy "Permitted report viewers can read incident cases" on public.incident_cases for select to authenticated using(private.can_view_election_report(report_id));
drop policy if exists "Admins can manage incident cases" on public.incident_cases;
create policy "Admins can manage incident cases" on public.incident_cases for update to authenticated using(private.is_admin()) with check(private.is_admin());
drop policy if exists "Permitted report viewers can read incident audit" on public.incident_case_audit;
create policy "Permitted report viewers can read incident audit" on public.incident_case_audit for select to authenticated using(exists(select 1 from public.incident_cases c where c.id=incident_id and private.can_view_election_report(c.report_id)));
grant select on public.incident_cases,public.incident_case_audit to authenticated;
grant update(severity,status,assigned_to,response_note,updated_by,updated_at) on public.incident_cases to authenticated;
create or replace function private.create_incident_case_from_report() returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
begin
 if new.report_type='incident' then insert into public.incident_cases(report_id,severity) values(new.id,coalesce(new.incident_severity,'medium')) on conflict(report_id) do nothing; end if;
 return new;
end $$;
revoke all on function private.create_incident_case_from_report() from public,anon,authenticated;
drop trigger if exists election_report_create_incident_case on public.election_reports;
create trigger election_report_create_incident_case after insert on public.election_reports for each row execute function private.create_incident_case_from_report();
create or replace function private.log_incident_case_event() returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_event text;
begin
 if tg_op='INSERT' then
  insert into public.incident_case_audit(incident_id,actor_id,event_type,new_severity,new_status,new_assigned_to,note) values(new.id,auth.uid(),'incident_opened',new.severity,new.status,new.assigned_to,'Incident case created from field report.');
  return new;
 end if;
 if new.severity is distinct from old.severity or new.status is distinct from old.status or new.assigned_to is distinct from old.assigned_to or new.response_note is distinct from old.response_note then
  v_event:=case when new.status is distinct from old.status then 'status_updated' when new.assigned_to is distinct from old.assigned_to then 'assignment_updated' when new.severity is distinct from old.severity then 'priority_updated' else 'response_note_added' end;
  insert into public.incident_case_audit(incident_id,actor_id,event_type,old_severity,new_severity,old_status,new_status,old_assigned_to,new_assigned_to,note) values(new.id,auth.uid(),v_event,old.severity,new.severity,old.status,new.status,old.assigned_to,new.assigned_to,new.response_note);
 end if;
 return new;
end $$;
revoke all on function private.log_incident_case_event() from public,anon,authenticated;
drop trigger if exists incident_case_insert_audit on public.incident_cases;
create trigger incident_case_insert_audit after insert on public.incident_cases for each row execute function private.log_incident_case_event();
drop trigger if exists incident_case_update_audit on public.incident_cases;
create trigger incident_case_update_audit after update on public.incident_cases for each row execute function private.log_incident_case_event();
insert into public.incident_cases(report_id,severity) select id,coalesce(incident_severity,'medium') from public.election_reports where report_type='incident' on conflict(report_id) do nothing;
do $$ begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='incident_cases') then alter publication supabase_realtime add table public.incident_cases; end if; end $$;

-- Assigned handlers may update case priority, status and response notes.
drop policy if exists "Admins can manage incident cases" on public.incident_cases;
drop policy if exists "Admins and assigned handlers can update incident cases" on public.incident_cases;
create policy "Admins and assigned handlers can update incident cases"
on public.incident_cases for update to authenticated
using(private.is_admin() or assigned_to=(select auth.uid()))
with check(updated_by=(select auth.uid()) and (private.is_admin() or assigned_to=(select auth.uid())));
create index if not exists incident_case_audit_actor_idx on public.incident_case_audit(actor_id);
create index if not exists incident_cases_updated_by_idx on public.incident_cases(updated_by);
