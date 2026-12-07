-- MKA 2027 Cyber Election Monitor
-- Run this file in Supabase Dashboard > SQL Editor.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  role text not null check (role in ('admin','sub_manager','agent','candidate')),
  manager_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sub_managers_cannot_be_managed check (role <> 'sub_manager' or manager_id is null)
);

create index if not exists profiles_manager_id_idx on public.profiles(manager_id);
alter table public.profiles enable row level security;

-- Security-definer helper functions avoid recursive profile-policy evaluation.
create or replace function public.current_user_role()
returns text language sql stable security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$
  select coalesce(public.current_user_role() = 'admin', false)
$$;

revoke all on function public.current_user_role() from public;
revoke all on function public.is_admin() from public;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_admin() to authenticated;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
on public.profiles for select to authenticated
using (id = auth.uid());

drop policy if exists "Admins can view all profiles" on public.profiles;
create policy "Admins can view all profiles"
on public.profiles for select to authenticated
using (public.is_admin());

drop policy if exists "Sub-managers can view assigned agents" on public.profiles;
create policy "Sub-managers can view assigned agents"
on public.profiles for select to authenticated
using (manager_id = auth.uid() and public.current_user_role() = 'sub_manager' and role = 'agent');

-- No client-side INSERT/UPDATE/DELETE policies are intentionally provided.
-- Account creation is handled by the Edge Function using a server-only service key.
