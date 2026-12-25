set lock_timeout = '2s';
alter sequence holdem.react_id_seq set logged;
create table if not exists holdem.chat (id bigint primary key default nextval('holdem.react_id_seq'), t timestamptz not null default clock_timestamp(), pid text not null, name text not null, m text not null, tag text);
alter table holdem.chat enable row level security;
revoke all on holdem.chat from public, anon, authenticated;
create or replace function public.table_poll(k text, seen bigint default 0, rx bigint default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me jsonb := holdem.who(k); g holdem.game; my text; gone text[]; thrown jsonb;
begin
  if me is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  select * into g from holdem.game;
  my := case when me->>'role' = 'admin' then g.host_pid else me->>'pid' end;
  perform holdem.touch(my);
  gone := holdem.unreachable();
  if gone is distinct from g.gone or exists (select 1 from holdem.seats where pid = my and dropped) then
    perform 1 from holdem.game for update;
    update holdem.seats set away = false, dropped = false where pid = my and dropped;      -- back after a dropped connection
    update holdem.game set gone = holdem.unreachable(), rev = rev + 1 where true;
    select * into g from holdem.game;
  end if;
  if (g.turn is not null and g.deadline < clock_timestamp()) or ((g.runout or g.phase = 'done') and g.next_at < clock_timestamp())
     or (g.phase = 'idle' and g.running and (select count(*) from holdem.seats where stack > 0 and not away and not leaving) > 1) then
    perform 1 from holdem.game for update;
    if holdem.tick() then update holdem.game set rev = rev + 1 where true; end if;
    select * into g from holdem.game;
  end if;
  if g.link and g.night is distinct from 'skip' and exists (select 1 from holdem.session where buys is distinct from sent)
     and not exists (select 1 from poker.nights where status = 'live' and id is distinct from g.night and (id = g.sent_night or exists (select 1 from poker.entries e where e.night_id = nights.id and e.out is not null)))
     and not exists (select 1 from poker.nights where id = g.night and status = 'done') then
    perform 1 from holdem.game for update;
    perform holdem.sync();
  end if;
  -- rx is the last emoji this screen has. New ones come on their own, without sending the whole table again
  if rx is not null then
    select jsonb_agg(z.j order by z.id) into thrown from (
      select r.id, jsonb_build_object('id', r.id, 'from', r.pid, 'to', r.at, 'e', r.e, 'tag', r.tag) j from holdem.react r where r.id > rx and r.t > clock_timestamp() - interval '6 seconds'
      union all select * from (select c.id, jsonb_build_object('id', c.id, 'from', c.pid, 'name', c.name, 'm', c.m, 'tag', c.tag, 't', (extract(epoch from c.t) * 1000)::bigint) from holdem.chat c
        where c.id > rx and c.t > clock_timestamp() - interval '12 hours' order by c.id desc limit 60) q) z;
  end if;
  if g.rev = seen then return case when thrown is not null then jsonb_build_object('rx', thrown) end; end if;
  return holdem.view(me) || case when thrown is null then '{}' else jsonb_build_object('rx', thrown) end;
end $$;
create or replace function public.table_chat(k text, a jsonb) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare me jsonb := holdem.who(k); my text; nm text; msg text := left(btrim(regexp_replace(coalesce(a->>'m', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 200);
begin
  if me is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  my := case when me->>'role' = 'admin' then (select host_pid from holdem.game) when me->>'role' = 'watch' then null else me->>'pid' end;
  select name into nm from poker.players where id = my;
  if nm is null then raise exception 'You need your own link to chat.'; end if;
  if msg = '' then raise exception 'Type a message first.'; end if;
  perform pg_advisory_xact_lock(7301);
  if exists (select 1 from holdem.chat where pid = my and tag = left(a->>'tag', 40)) then return true; end if;     -- the same message sent twice
  if (select count(*) from holdem.chat where pid = my and t > clock_timestamp() - interval '6 seconds') >= 8 then raise exception 'Slow down a little.'; end if;
  insert into holdem.chat (pid, name, m, tag) values (my, nm, msg, left(a->>'tag', 40));
  delete from holdem.chat where id not in (select id from holdem.chat order by id desc limit 200);
  return true;
end $$;
revoke all on function public.table_chat(text, jsonb) from public;
grant execute on function public.table_chat(text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
