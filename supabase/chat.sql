-- Private role-based messaging for APC Benue State Monitoring Portal
-- Run as a Supabase migration. Messages are append-only and visible only to conversation members.

create table if not exists public.chat_conversations (
 id uuid primary key default gen_random_uuid(),
 title text,
 kind text not null default 'direct' check (kind in ('direct','group')),
 created_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 last_message_at timestamptz not null default now()
);
create table if not exists public.chat_participants (
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 added_by uuid not null references auth.users(id) on delete restrict,
 joined_at timestamptz not null default now(),
 last_read_at timestamptz not null default now(),
 primary key(conversation_id,user_id)
);
create table if not exists public.chat_messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete restrict,
 body text not null check(char_length(body) between 1 and 4000),
 message_type text not null default 'text' check(message_type in ('text','instruction')),
 reply_to uuid references public.chat_messages(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists chat_participants_user_idx on public.chat_participants(user_id,conversation_id);
create index if not exists chat_messages_conversation_created_idx on public.chat_messages(conversation_id,created_at desc);
alter table public.chat_conversations enable row level security;
alter table public.chat_participants enable row level security;
alter table public.chat_messages enable row level security;

create or replace function private.is_chat_member(p_conversation_id uuid)
returns boolean language sql stable security definer
set search_path=public,pg_temp
as $$ select exists(select 1 from public.chat_participants p where p.conversation_id=p_conversation_id and p.user_id=(select auth.uid())) $$;
revoke all on function private.is_chat_member(uuid) from public,anon;
grant execute on function private.is_chat_member(uuid) to authenticated;

drop policy if exists "Chat members can read conversations" on public.chat_conversations;
drop policy if exists "Chat members can read participant list" on public.chat_participants;
drop policy if exists "Chat members can read messages" on public.chat_messages;
drop policy if exists "Members can send their own messages" on public.chat_messages;
drop policy if exists "Users can update their own read receipt" on public.chat_participants;
create policy "Chat members can read conversations" on public.chat_conversations
for select to authenticated using(private.is_chat_member(id));
create policy "Chat members can read participant list" on public.chat_participants
for select to authenticated using(user_id=(select auth.uid()) or private.is_chat_member(conversation_id));
create policy "Chat members can read messages" on public.chat_messages
for select to authenticated using(private.is_chat_member(conversation_id));
create policy "Members can send their own messages" on public.chat_messages
for insert to authenticated with check(sender_id=(select auth.uid()) and private.is_chat_member(conversation_id));
create policy "Users can update their own read receipt" on public.chat_participants
for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));

grant select on public.chat_conversations,public.chat_participants,public.chat_messages to authenticated;
grant insert on public.chat_messages to authenticated;
grant update(last_read_at) on public.chat_participants to authenticated;

create or replace function public.chat_user_directory()
returns table(user_id uuid,display_name text,user_role text)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
 if private.current_user_role() not in ('admin','sub_manager','agent','candidate') then raise exception 'This account cannot use chat'; end if;
 return query select p.id,coalesce(nullif(trim(p.full_name),''),split_part(coalesce(p.email,''),'@',1),'Portal user'),p.role
 from public.profiles p where p.role in ('admin','sub_manager','agent','candidate') and p.id<>(select auth.uid())
 order by p.role,p.full_name;
end $$;
revoke all on function public.chat_user_directory() from public,anon;
grant execute on function public.chat_user_directory() to authenticated;

create or replace function public.create_chat_conversation(p_title text,p_participant_ids uuid[],p_kind text default 'direct')
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_user uuid:=(select auth.uid());v_id uuid;v_ids uuid[];v_count integer;
begin
 if v_user is null then raise exception 'Authentication required'; end if;
 if private.current_user_role() not in ('admin','sub_manager','agent','candidate') then raise exception 'This account cannot create chats'; end if;
 if coalesce(p_kind,'') not in ('direct','group') then raise exception 'Invalid conversation type'; end if;
 select array_agg(distinct x) into v_ids from unnest(coalesce(p_participant_ids,array[]::uuid[])||array[v_user]) x;
 v_count:=coalesce(array_length(v_ids,1),0);
 if v_count<2 or v_count>20 then raise exception 'A chat must have between 2 and 20 participants'; end if;
 if p_kind='direct' and v_count<>2 then raise exception 'A direct chat must have exactly two participants'; end if;
 if exists(select 1 from unnest(v_ids) x left join public.profiles p on p.id=x where p.id is null or p.role not in ('admin','sub_manager','agent','candidate')) then raise exception 'One or more participants are not eligible portal accounts'; end if;
 insert into public.chat_conversations(title,kind,created_by) values(case when p_kind='group' then coalesce(nullif(trim(p_title),''),'Election operations group') else null end,p_kind,v_user) returning id into v_id;
 insert into public.chat_participants(conversation_id,user_id,added_by) select v_id,x,v_user from unnest(v_ids) x;
 return v_id;
end $$;
revoke all on function public.create_chat_conversation(text,uuid[],text) from public,anon;
grant execute on function public.create_chat_conversation(text,uuid[],text) to authenticated;

create or replace function public.touch_chat_conversation()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin update public.chat_conversations set last_message_at=new.created_at,updated_at=new.created_at where id=new.conversation_id;return new;end $$;
drop trigger if exists chat_message_touch_conversation on public.chat_messages;
create trigger chat_message_touch_conversation after insert on public.chat_messages for each row execute function public.touch_chat_conversation();

create or replace function public.validate_chat_reply()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.reply_to is not null and not exists(select 1 from public.chat_messages parent where parent.id=new.reply_to and parent.conversation_id=new.conversation_id) then
  raise exception 'A reply must refer to a message in the same conversation';
 end if;
 return new;
end $$;
drop trigger if exists chat_message_validate_reply on public.chat_messages;
create trigger chat_message_validate_reply before insert on public.chat_messages for each row execute function public.validate_chat_reply();

do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='chat_messages') then
  alter publication supabase_realtime add table public.chat_messages;
 end if;
end $$;
