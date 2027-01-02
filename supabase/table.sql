-- Poker table: a No-Limit Hold'em engine that lives in the database.
-- Run after the ledger's setup.sql, in the same Supabase project. Safe to run again: it keeps the table's data.
--
-- Everything is in a private schema ("holdem") that the public API can't reach. The site only calls
-- table_poll and table_act. They sign people in with their ledger link, and only ever return
-- your own cards plus cards that have been shown. All money is held as whole cents.
-- The ledger's data is only touched by the host's "send to ledger" action.

create schema if not exists holdem;
revoke all on schema holdem from public, anon, authenticated;

create table if not exists holdem.game (
  id int primary key default 1 check (id = 1),
  rev bigint not null default 1,
  sb int not null default 15, bb int not null default 30,
  buy_in int not null default 2000,
  cap int not null default 0,                 -- most a player can buy in for in one session; 0 = no cap
  turn_secs int not null default 30,
  host_pid text,                              -- which player the host sits as
  running boolean not null default false,
  hand_no int not null default 0,
  phase text not null default 'idle',         -- idle, preflop, flop, turn, river, done
  runout boolean not null default false,      -- everyone is all in: deal the rest with a pause between streets
  button int, sb_seat int, bb_seat int, turn int,
  cur_bet int not null default 0, min_raise int not null default 0,
  board int[] not null default '{}', deck int[] not null default '{}',
  deadline timestamptz, next_at timestamptz,
  result jsonb
);
-- the last few moves, so everyone sees a check or call even when it ended the street
alter table holdem.game add column if not exists acts jsonb not null default '[]';
alter table holdem.game
  add column if not exists started timestamptz,                       -- when the first hand was dealt, for the clock
  add column if not exists match boolean not null default true,       -- match the stack: buying in can't take you past the biggest stack
  add column if not exists bomb_pct int not null default 0,           -- chance of a double board bomb pot, 0 to 100
  add column if not exists bomb_ante int not null default 5,          -- what everyone puts in, in big blinds
  add column if not exists bomb_next boolean not null default false,  -- the host asked for one
  add column if not exists bomb boolean not null default false,       -- this hand is one
  add column if not exists board2 int[] not null default '{}',
  add column if not exists squid boolean not null default false,
  add column if not exists squid_bb int not null default 10,          -- what the last one with a marker pays, in big blinds
  add column if not exists squid_each boolean not null default false, -- that much to each player, rather than shared between them
  add column if not exists marks text[] not null default '{}',        -- who still has a marker
  add column if not exists squid_in text[] not null default '{}';     -- everyone in this round
alter table holdem.game
  add column if not exists up_mins int not null default 0,            -- the blinds go up this often; 0 = never
  add column if not exists up_how text not null default 'double',     -- double, half (half as much again) or alert (only remind everyone)
  add column if not exists up_at timestamptz,
  add column if not exists link boolean not null default true,        -- buy-ins go straight into the ledger
  add column if not exists sent_night text,                           -- the last ledger game results were sent to
  add column if not exists watch_key text not null default replace(gen_random_uuid()::text, '-', ''),   -- the spectators' link
  add column if not exists base int[];                                -- the blinds before any rise, put back when the table is cleared
insert into holdem.game default values on conflict do nothing;

create table if not exists holdem.seats (
  seat int primary key check (seat between 1 and 9),
  pid text not null unique, name text not null,
  stack int not null default 0 check (stack >= 0), pending int not null default 0 check (pending >= 0),
  away boolean not null default false, leaving boolean not null default false,
  in_hand boolean not null default false, folded boolean not null default false,
  bet int not null default 0, total int not null default 0,
  acted boolean not null default false,       -- nothing left to do unless someone raises
  moved boolean not null default false,       -- has acted at all on this street
  cards int[] not null default '{}', shown boolean not null default false,
  last text
);
create table if not exists holdem.session (
  pid text primary key, name text not null,
  buys int[] not null default '{}', cashed int not null default 0,
  ord timestamptz not null default clock_timestamp()
);
create table if not exists holdem.hands (
  no int primary key, t timestamptz not null default clock_timestamp(),
  board int[] not null, seats jsonb not null, result jsonb not null
);
alter table holdem.session add column if not exists sent int[];       -- the buy-ins the ledger already has
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'holdem' and table_name = 'game' and column_name = 'night') then
    alter table holdem.game add column night text;                       -- the ledger game this session feeds; 'skip' = leave the ledger alone
    update holdem.game set night = 'skip' where exists (select 1 from holdem.session);   -- a session from before linking stays out until the table is cleared
  end if;
end $$;
alter table holdem.hands add column if not exists board2 int[] not null default '{}';
alter table holdem.hands add column if not exists fell jsonb;                -- what each seat had in when the flop, turn and river were dealt
alter table holdem.game add column if not exists fell jsonb;
alter table holdem.game add column if not exists seven_bb int not null default 2;   -- what everyone dealt in pays whoever wins with 7-2, in big blinds; 0 is off
alter table holdem.game add column if not exists log text;                    -- every bet in this hand: street, seat, move, that seat's total for the street, ! if all in
alter table holdem.hands add column if not exists log text;
alter table holdem.seats add column if not exists peek int;                   -- the one card somebody chose to show after the hand
-- what each player had after every hand: {pid: [chips, bought in]}
create table if not exists holdem.track (no int primary key, t timestamptz not null default clock_timestamp(), s jsonb not null);
update holdem.game set started = (select min(t) from holdem.hands) where started is null;
alter table holdem.track enable row level security;
-- playing style before the flop. scope 'now' is this session; it joins 'all' when results are sent to the ledger
create table if not exists holdem.stats (pid text not null, scope text not null, hands int not null default 0, vpip int not null default 0, pfr int not null default 0,
  chances int not null default 0, threes int not null default 0, primary key (pid, scope));
alter table holdem.stats enable row level security;
alter table holdem.seats add column if not exists vpip boolean not null default false, add column if not exists pfr boolean not null default false,
  add column if not exists chance boolean not null default false, add column if not exists three boolean not null default false;
alter table holdem.game add column if not exists pf_raises int not null default 0,
  add column if not exists bank_n int not null default 3,              -- time banks each player gets per session, 30 seconds apiece
  add column if not exists rit boolean not null default true,          -- offer to run it twice when everyone is all in
  add column if not exists rit_open boolean not null default false,    -- waiting for the all-in players to answer
  add column if not exists rit_yes text[] not null default '{}',
  add column if not exists twice boolean not null default false;       -- this hand is being run twice: board2 is the second run
alter table holdem.session add column if not exists banked int not null default 0,
  add column if not exists last_req text;                                                  -- the last buy-in request, so pressing again after a lost reply isn't charged twice
-- who can still be reached: each screen checks in as it asks for updates
create table if not exists holdem.seen (pid text primary key, t timestamptz not null default clock_timestamp()) with (fillfactor = 50, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200);
alter table holdem.seen enable row level security;
revoke all on holdem.seen from public, anon, authenticated;
-- Emoji thrown across the table. They're only kept for a moment, and never touch the game itself
create unlogged table if not exists holdem.react (id bigserial primary key, t timestamptz not null default clock_timestamp(), pid text not null, at text not null, e text not null, tag text);
alter table holdem.react enable row level security;
revoke all on holdem.react from public, anon, authenticated;
-- The table's chat. It shares its numbering with the emojis, so one number tells the server what a screen has already had
alter sequence holdem.react_id_seq set logged;
create table if not exists holdem.chat (id bigint primary key default nextval('holdem.react_id_seq'), t timestamptz not null default clock_timestamp(), pid text not null, name text not null, m text not null, tag text);
alter table holdem.chat enable row level security;
revoke all on holdem.chat from public, anon, authenticated;
alter table holdem.game add column if not exists gone text[] not null default '{}',       -- players whose connection has dropped
  add column if not exists shuffled boolean not null default false,                        -- seats can be drawn at random once, before the first hand
  add column if not exists cohosts text[] not null default '{}';                           -- players trusted to run the table
alter table holdem.seats add column if not exists graced boolean not null default false,   -- has had the extra time for a dropped connection this hand
  add column if not exists dropped boolean not null default false;                          -- sat out because the connection dropped, so comes straight back in
-- a ledger game the table is feeding is locked: its chips can only change at the table, so the two can't drift apart
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'poker' and table_name = 'nights' and column_name = 'locked') then
    alter table poker.nights add column locked boolean not null default false;
    update poker.nights set locked = true where status = 'live' and id = (select night from holdem.game where link);
    update holdem.session set sent = null where exists (select 1 from poker.nights where locked);   -- check every buy-in once more
  end if;
end $$;
-- the last session sent to the ledger, kept so its recap can still be read
create table if not exists holdem.recaps (id int primary key default 1 check (id = 1), data jsonb not null);
alter table holdem.recaps enable row level security;
alter table poker.nights add column if not exists report jsonb;              -- the highlights of a game, kept with it in the ledger
-- a full copy of any session that was cleared without being sent, so the host can bring it back. The last ten are kept
create table if not exists holdem.cleared (id bigint generated always as identity primary key, t timestamptz not null default clock_timestamp(), data jsonb not null);
alter table holdem.cleared enable row level security;
revoke all on holdem.cleared from public, anon, authenticated;
revoke all on holdem.recaps from public, anon, authenticated;
revoke all on holdem.stats, holdem.track from public, anon, authenticated;
-- these few rows change constantly, so tidy up after them often to stay quick all night
alter table holdem.game set (fillfactor = 50, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200);
alter table holdem.seats set (fillfactor = 50, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200);
alter table holdem.session set (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200);
alter table holdem.game enable row level security;
alter table holdem.seats enable row level security;
alter table holdem.session enable row level security;
alter table holdem.hands enable row level security;
revoke all on all tables in schema holdem from public, anon, authenticated;

/* ---------- cards: 0-51, rank = c/4 (0 is a two, 12 an ace), suit = c%4 (clubs, diamonds, hearts, spades) ---------- */
create or replace function holdem.rnd(n int) returns int language sql volatile set search_path = '' as $$
  -- 48 bits from the database's cryptographic random source
  select ((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint) % n)::int
$$;
create or replace function holdem.shuffled() returns int[] language plpgsql volatile set search_path = '' as $$
declare d int[] := array(select generate_series(0, 51)); j int; x int;
begin
  for i in reverse 52..2 loop
    j := 1 + holdem.rnd(i); x := d[i]; d[i] := d[j]; d[j] := x;
  end loop;
  return d;
end $$;

create or replace function holdem.straight(m int) returns int language plpgsql immutable set search_path = '' as $$
begin                                                             -- m has bit r set for each rank r (2-14)
  if (m & (1 << 14)) <> 0 then m := m | 2; end if;                -- an ace also counts as one
  for h in reverse 14..5 loop
    if ((m >> (h - 4)) & 31) = 31 then return h; end if;
  end loop;
  return 0;
end $$;

-- Best five of up to seven cards, as one number: category first, then the ranks that break ties
create or replace function holdem.score(cs int[]) returns int language plpgsql immutable set search_path = '' as $$
declare
  n int[] := array_fill(0, array[14]); su int[] := array[0,0,0,0]; sm int[] := array[0,0,0,0];
  m int := 0; c int; r int; s int; cat int; k int[] := '{}'; f int := 0; st int;
  q int := 0; t int := 0; p1 int := 0; p2 int := 0; need int; o int;
begin
  foreach c in array cs loop
    r := c / 4 + 2; s := c % 4 + 1;
    n[r] := n[r] + 1; su[s] := su[s] + 1; sm[s] := sm[s] | (1 << r); m := m | (1 << r);
  end loop;
  for s in 1..4 loop if su[s] >= 5 then f := s; end if; end loop;
  for r in reverse 14..2 loop
    if n[r] = 4 and q = 0 then q := r;
    elsif n[r] = 3 and t = 0 then t := r;
    elsif n[r] >= 2 then if p1 = 0 then p1 := r; elsif p2 = 0 then p2 := r; end if;
    end if;
  end loop;
  st := holdem.straight(m);
  if f > 0 and holdem.straight(sm[f]) > 0 then cat := 8; k := array[holdem.straight(sm[f])]; need := 0;
  elsif q > 0 then cat := 7; k := array[q]; need := 1;
  elsif t > 0 and p1 > 0 then cat := 6; k := array[t, p1]; need := 0;
  elsif f > 0 then cat := 5; need := 5; m := sm[f];
  elsif st > 0 then cat := 4; k := array[st]; need := 0;
  elsif t > 0 then cat := 3; k := array[t]; need := 2;
  elsif p2 > 0 then cat := 2; k := array[p1, p2]; need := 1;
  elsif p1 > 0 then cat := 1; k := array[p1]; need := 3;
  else cat := 0; need := 5;
  end if;
  for r in reverse 14..2 loop
    exit when need = 0;
    if (m & (1 << r)) <> 0 and not (r = any(k)) then k := k || r; need := need - 1; end if;
  end loop;
  o := cat;
  for i in 1..5 loop o := o * 15 + coalesce(k[i], 0); end loop;
  return o;
end $$;

create or replace function holdem.hand_name(sc int) returns text language plpgsql immutable set search_path = '' as $$
declare cat int := sc / 759375; a int := (sc / 50625) % 15; b int := (sc / 3375) % 15;
  w text[] := array['', 'Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Jack','Queen','King','Ace'];
  pl text[] := array['', 'twos','threes','fours','fives','sixes','sevens','eights','nines','tens','jacks','queens','kings','aces'];
begin
  return case cat
    when 8 then case when a = 14 then 'Royal flush' else 'Straight flush, ' || lower(w[a]) || ' high' end
    when 7 then 'Four ' || pl[a]
    when 6 then 'Full house, ' || pl[a] || ' over ' || pl[b]
    when 5 then 'Flush, ' || lower(w[a]) || ' high'
    when 4 then 'Straight, ' || lower(w[a]) || ' high'
    when 3 then 'Three ' || pl[a]
    when 2 then 'Two pair, ' || pl[a] || ' and ' || pl[b]
    when 1 then 'Pair of ' || pl[a]
    else w[a] || ' high' end;
end $$;

/* ---------- running a hand ---------- */
create or replace function holdem.after(s int, ok int[]) returns int language sql immutable set search_path = '' as $$
  select x from unnest(ok) x order by (x - s + 8) % 9 limit 1     -- the next seat clockwise that is in the list
$$;

create or replace function holdem.set_turn(s int) returns void language sql volatile set search_path = '' as $$
  update holdem.game g set turn = s, deadline = clock_timestamp() + case
    when (select away or leaving from holdem.seats where seat = s) then interval '1 second'
    else make_interval(secs => g.turn_secs) end where true
$$;

create or replace function holdem.put(s int, amt int) returns void language sql volatile set search_path = '' as $$
  update holdem.seats set bet = bet + least(amt, stack), total = total + least(amt, stack), stack = stack - least(amt, stack) where seat = s
$$;

-- The next blinds up. Half again is rounded to a tidy 10 cents.
create or replace function holdem.next_blinds(sb int, bb int, how text) returns int[] language sql immutable set search_path = '' as $$
  select case when how = 'double' and bb <= 500000 then array[sb * 2, bb * 2]
    when how = 'half' and bb <= 500000 then (select array[greatest(1, round(n * sb::numeric / bb))::int, n] from (select case when bb >= 20 then (round(bb * 1.5 / 10) * 10)::int else ceil(bb * 1.5)::int end n) q)
    else array[sb, bb] end
$$;

create or replace function holdem.start_hand() returns boolean language plpgsql volatile set search_path = '' as $$
declare g holdem.game; ok int[]; d int[]; b int; s1 int; s2 int; o int; n int; boom boolean;
begin
  select * into g from holdem.game;
  ok := array(select seat from holdem.seats where stack > 0 and not away and not leaving order by seat);
  n := cardinality(ok);
  if n < 2 then return false; end if;
  if g.up_mins > 0 and (g.up_at is null or g.up_at <= clock_timestamp()) then
    if g.up_at is not null and g.up_how <> 'alert' then
      update holdem.game set base = coalesce(base, array[g.sb, g.bb]), sb = (holdem.next_blinds(g.sb, g.bb, g.up_how))[1], bb = (holdem.next_blinds(g.sb, g.bb, g.up_how))[2] where true;
    end if;
    update holdem.game set up_at = clock_timestamp() + make_interval(mins => g.up_mins) where true;
    select * into g from holdem.game;
  end if;
  d := holdem.shuffled();
  b := holdem.after(coalesce(g.button, holdem.rnd(9) + 1), ok);
  if n = 2 then s1 := b; else s1 := holdem.after(b, ok); end if;  -- heads up, the dealer is the small blind
  s2 := holdem.after(s1, ok);
  update holdem.seats set in_hand = (seat = any(ok)), folded = false, bet = 0, total = 0, acted = false, moved = false, cards = '{}', shown = false, peek = null, last = null, graced = false,
    vpip = false, pfr = false, chance = false, three = false where true;
  update holdem.game set pf_raises = 0 where true;
  o := b;
  for i in 1..n loop
    o := holdem.after(o, ok);
    update holdem.seats set cards = array[d[i], d[n + i]] where seat = o;
  end loop;
  -- a new squid round starts once the last one is over, or if everyone still holding a marker has left
  if g.squid and not exists (select 1 from holdem.seats where pid = any(g.marks)) then
    update holdem.game set marks = q.p, squid_in = q.p from (select array_agg(pid order by seat) p from holdem.seats where in_hand) q where true;
  end if;
  boom := g.bomb_next or holdem.rnd(100) < g.bomb_pct;
  if boom then                                                    -- everyone antes, no blinds and no betting before the flop
    for i in 1..n loop perform holdem.put(ok[i], g.bomb_ante * g.bb); end loop;
    update holdem.game set log = (select string_agg('0' || seat || 'a' || bet || case when stack = 0 then '!' else '' end, ' ' order by seat) from holdem.seats where in_hand), phase = 'preflop', twice = false, rit_open = false, rit_yes = '{}', runout = false, hand_no = hand_no + 1, button = b, sb_seat = null, bb_seat = null, bomb = true, bomb_next = false,
      cur_bet = 0, min_raise = g.bb, board = '{}', board2 = '{}', deck = d[2 * n + 1:], result = null, next_at = null where true;
    perform holdem.next_street();
    return true;
  end if;
  perform holdem.put(s1, g.sb); perform holdem.put(s2, g.bb);
  update holdem.game set log = (select string_agg('0' || seat || case when seat = s1 then 's' else 'b' end || bet || case when stack = 0 then '!' else '' end, ' ' order by (seat = s1) desc) from holdem.seats where seat in (s1, s2)), phase = 'preflop', twice = false, rit_open = false, rit_yes = '{}', runout = false, hand_no = hand_no + 1, button = b, sb_seat = s1, bb_seat = s2,
    cur_bet = g.bb, min_raise = g.bb, bomb = false, board = '{}', board2 = '{}', deck = d[2 * n + 1:], result = null, next_at = null where true;
  perform holdem.advance(s2);
  return true;
end $$;

create or replace function holdem.guard_entries() returns trigger language plpgsql set search_path = '' as $$
declare nid text := case when tg_op = 'DELETE' then old.night_id else new.night_id end;
begin
  if coalesce(current_setting('holdem.writing', true), '') <> '1' and exists (select 1 from poker.nights where id = nid and locked) then
    if tg_op = 'INSERT' then raise exception 'This game is linked to the poker table. Sit down there to buy in.';
    elsif tg_op = 'UPDATE' and (new.buys is distinct from old.buys or new.out is distinct from old.out or new.pid is distinct from old.pid) then
      raise exception 'This game is linked to the poker table, so chips can only be changed there.';
    elsif tg_op = 'DELETE' and exists (select 1 from holdem.session where pid = old.pid) then raise exception '% is in the game at the poker table, so can''t be taken out here.', old.name;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists table_guard on poker.entries;
create trigger table_guard before insert or update or delete on poker.entries for each row execute function holdem.guard_entries();

create or replace function holdem.guard_nights() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('holdem.writing', true), '') <> '1' and old.locked then
    if tg_op = 'DELETE' then raise exception 'The poker table is using this game. Clear the table to discard it.';
    elsif new.status <> old.status then raise exception 'The game is still on at the poker table. Send the final stacks from there first.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists table_guard on poker.nights;
create trigger table_guard before update or delete on poker.nights for each row execute function holdem.guard_nights();

create or replace function holdem.guard_players() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from holdem.session where pid = old.id) then raise exception '% is in the game at the poker table. Remove them once it''s finished.', old.name; end if;
    return old;
  end if;
  update holdem.session set name = new.name where pid = new.id and name <> new.name;      -- a new name shows at the table too
  update holdem.seats set name = new.name where pid = new.id and name <> new.name;
  if found then update holdem.game set rev = rev + 1 where true; end if;
  return new;
end $$;
drop trigger if exists table_guard on poker.players;
create trigger table_guard before update of name or delete on poker.players for each row execute function holdem.guard_players();
-- a game already being fed when this is run is locked too
update poker.nights set locked = true where status = 'live' and not locked and id = (select night from holdem.game where link);

-- Copies buy-ins into tonight's ledger game, starting one if there isn't one. For anyone who has sat at the table, the table's
-- list of buy-ins replaces the ledger's, so nothing is counted twice. A problem here never stops the poker: it's tried again next time.
create or replace function holdem.sync() returns void language plpgsql volatile set search_path = '' as $$
declare g holdem.game; n poker.nights; e poker.entries; r record; arr numeric[];
begin
  select * into g from holdem.game;
  if not g.link or g.night = 'skip' or not exists (select 1 from holdem.session where buys is distinct from sent) then return; end if;
  perform 1 from poker.config for update;
  perform set_config('holdem.writing', '1', true);
  if g.night is not null then
    select * into n from poker.nights where id = g.night;
    if n.status = 'done' then perform set_config('holdem.writing', '', true); return; end if;                         -- already saved: leave it alone
    if n.id is null then                                              -- discarded in the ledger: start again
      update holdem.game set night = null where true; update holdem.session set sent = null where true; g.night := null;
    end if;
  end if;
  if g.night is null then
    select * into n from poker.nights where status = 'live';
    if n.id is not null then                                          -- never write over a game that is being cashed out
      if n.id = g.sent_night or exists (select 1 from poker.entries where night_id = n.id and out is not null) then perform set_config('holdem.writing', '', true); return; end if;
    else
      insert into poker.nights (date, status, rate, buy_in, mode, banker)
        select (now() at time zone 'Europe/London')::date, 'live', c.rate, g.buy_in / 100.0, c.mode, coalesce((select x.name from holdem.session x where x.name = c.banker), '') from poker.config c
        returning * into n;
      insert into poker.log (night_id, text) values (n.id, 'Started from the poker table');
    end if;
    update holdem.game set night = n.id where true;
  end if;
  update poker.nights set locked = true where id = n.id and not locked;
  for r in select * from holdem.session where buys is distinct from sent order by ord loop
    arr := array(select b / 100.0 from unnest(r.buys) with ordinality q(b, o) order by o);
    select * into e from poker.entries where night_id = n.id and pid = r.pid;
    if e.id is null then
      if cardinality(arr) > 0 then
        insert into poker.entries (night_id, pid, name, buys) values (n.id, r.pid, r.name, arr);
        insert into poker.log (night_id, text) values (n.id, r.name || ' bought in for ' || poker.chips((select sum(b) from unnest(arr) b)) || ' at the poker table');
      end if;
    elsif e.buys is distinct from arr then
      update poker.entries set buys = arr where id = e.id;
      insert into poker.log (night_id, text) values (n.id, case
        when r.sent is not null and cardinality(r.buys) > cardinality(r.sent) then r.name || ' added ' || poker.chips((select sum(b) from unnest(arr[cardinality(r.sent) + 1:]) b)) || ' at the poker table'
        when r.sent is not null then 'A buy-in for ' || r.name || ' was undone at the poker table'
        else r.name || ' is now ' || poker.chips((select coalesce(sum(b), 0) from unnest(arr) b)) || ' in, from the poker table (was ' || poker.chips((select coalesce(sum(b), 0) from unnest(e.buys) b)) || ')' end);
    end if;
    update holdem.session set sent = buys where pid = r.pid;
  end loop;
  update poker.config set rev = rev + 1 where true;
  perform set_config('holdem.writing', '', true);
exception when others then raise warning 'ledger link: %', sqlerrm;
end $$;

-- Squid game: win a pot outright and your marker goes. Splitting one, or taking only one of two boards, isn't a win.
-- The last one holding a marker pays. True if someone just paid.
create or replace function holdem.squid() returns boolean language plpgsql volatile set search_path = '' as $$
declare g holdem.game; m text[]; loser text; others text[]; owe int; share int; got int; owed int; short int := 0; x holdem.seats; nm text;
begin
  select * into g from holdem.game;
  if not g.squid or cardinality(g.marks) = 0 then return false; end if;
  m := array(select q from unnest(g.marks) with ordinality u(q, o) where q not in (select s.pid from jsonb_array_elements(g.result->'pots') t join holdem.seats s on s.seat = (t#>>'{win,0,0}')::int
    where (select count(distinct z.v) from jsonb_array_elements(t->'win') b, jsonb_array_elements_text(b) z(v)) = 1
      and (jsonb_array_length(t->'elig') > 1 or not (g.result->>'showdown')::boolean)) order by o);   -- a leftover side pot nobody else could win doesn't count either
  if cardinality(m) = 0 then return false; end if;                   -- the last few each won a pot in the same hand, so they all play on
  if cardinality(m) > 1 then update holdem.game set marks = m where true; return false; end if;
  update holdem.game set marks = '{}', squid_in = '{}' where true;   -- the next hand starts a new round
  loser := m[1];
  others := array(select q from unnest(g.squid_in) with ordinality u(q, o) where q <> loser order by o);
  if cardinality(others) = 0 then return false; end if;
  owe := g.squid_bb * g.bb * case when g.squid_each then cardinality(others) else 1 end;
  if owe = 0 then return false; end if;
  -- out of their stack, then chips on the way, then what they left with; anything still owed is added as a buy-in
  owed := owe;
  select * into x from holdem.seats where pid = loser;
  if x.seat is not null then
    got := least(owed, x.stack); update holdem.seats set stack = stack - got where seat = x.seat; owed := owed - got;
    got := least(owed, x.pending); update holdem.seats set pending = pending - got where seat = x.seat; owed := owed - got;
  end if;
  select least(owed, cashed) into got from holdem.session where pid = loser;
  update holdem.session set cashed = cashed - got where pid = loser; owed := owed - got;
  if owed > 0 then short := owed; update holdem.session set buys = buys || short where pid = loser; end if;
  for i in 1..cardinality(others) loop
    share := owe / cardinality(others) + case when i <= owe % cardinality(others) then 1 else 0 end;
    update holdem.seats set stack = stack + share where pid = others[i];
    if not found then update holdem.session set cashed = cashed + share where pid = others[i]; end if;
  end loop;
  select name into nm from holdem.session where pid = loser;
  update holdem.game set result = result || jsonb_build_object('squid', jsonb_build_object('pid', loser, 'name', nm, 'owe', owe, 'short', short, 'to', cardinality(others))) where true;
  return true;
end $$;

-- Win a pot outright with 7-2 and everyone else who was dealt in pays a bonus. It's paid by itself, so the cards are turned over.
-- Nobody pays more than they have at the table, and being handed the blinds doesn't count
create or replace function holdem.seven() returns boolean language plpgsql volatile set search_path = '' as $$
declare g holdem.game; w record; y record; fee int; got int; sum int; hit boolean := false; list jsonb := '[]';
begin
  select * into g from holdem.game; fee := g.seven_bb * g.bb;
  if coalesce(fee, 0) = 0 then return false; end if;
  for w in select s.seat, s.pid, s.name from holdem.seats s where s.in_hand and not s.folded and (cardinality(g.board) > 0 or s.vpip)
      and (select array_agg(c / 4 order by c / 4) from unnest(s.cards) c) = '{0,5}'
      and exists (select 1 from jsonb_array_elements(g.result->'pots') t where (t#>>'{win,0,0}')::int = s.seat
        and (select count(distinct z.v) from jsonb_array_elements(t->'win') b, jsonb_array_elements_text(b) z(v)) = 1
        and (jsonb_array_length(t->'elig') > 1 or not (g.result->>'showdown')::boolean)) order by s.seat loop
    sum := 0;
    for y in select seat, stack, pending from holdem.seats where in_hand and seat <> w.seat order by seat loop
      got := least(fee, y.stack + y.pending); continue when got = 0;
      update holdem.seats set stack = stack - least(got, y.stack), pending = pending - greatest(got - y.stack, 0) where seat = y.seat;
      sum := sum + got;
    end loop;
    continue when sum = 0;
    update holdem.seats set stack = stack + sum, shown = true where seat = w.seat; hit := true;
    list := list || jsonb_build_object('seat', w.seat, 'pid', w.pid, 'name', w.name, 'each', fee, 'got', sum);
  end loop;
  if hit then update holdem.game set result = result || jsonb_build_object('seven', list), next_at = next_at + interval '3 seconds' where true; end if;
  return hit;
end $$;

create or replace function holdem.finish() returns void language plpgsql volatile set search_path = '' as $$
declare
  g holdem.game; live int; lvl int; prev int := 0; amt int; elig int[]; win int[]; best int; share int; odd int; w int; o int;
  pots jsonb := '[]'; wins jsonb := '{}'; sc jsonb := '{}'; r record; contested boolean; nb int := 1; part int; key text; paid boolean; took jsonb;
begin
  select * into g from holdem.game;
  select count(*) into live from holdem.seats where in_hand and not folded;
  if live > 1 then
    if g.bomb or g.twice then nb := 2; end if;                               -- half of every pot goes to each board
    for r in select seat, cards from holdem.seats where in_hand and not folded loop
      sc := sc || jsonb_build_object(r.seat || '.1', holdem.score(r.cards || g.board));
      if nb = 2 then sc := sc || jsonb_build_object(r.seat || '.2', holdem.score(r.cards || g.board2)); end if;
    end loop;
    update holdem.seats set shown = true where in_hand and not folded;
  end if;
  -- one pot for each different amount that a player still in has put in
  for lvl in select distinct total from holdem.seats where in_hand and not folded order by 1 loop
    select coalesce(sum(greatest(0, least(total, lvl) - prev)), 0), count(*) filter (where total > prev) > 1
      into amt, contested from holdem.seats where in_hand;
    if lvl = (select max(total) from holdem.seats where in_hand and not folded) then   -- any folded chips above the top level
      amt := amt + (select coalesce(sum(greatest(0, total - lvl)), 0) from holdem.seats where in_hand);
    end if;
    elig := array(select seat from holdem.seats where in_hand and not folded and total >= lvl);
    prev := lvl;
    continue when amt = 0;
    took := '[]';                                                 -- who won this pot, on each board
    for b in 1..nb loop
      part := case when nb = 1 then amt when b = 1 then amt - amt / 2 else amt / 2 end;
      continue when part = 0;
      if cardinality(elig) = 1 then win := elig;
      else
        select max((sc ->> (s || '.' || b))::int) into best from unnest(elig) s;
        win := array(select s from unnest(elig) s where (sc ->> (s || '.' || b))::int = best);
      end if;
      took := took || jsonb_build_array(to_jsonb(win));
      share := part / cardinality(win); odd := part % cardinality(win);
      o := g.button;
      for i in 1..cardinality(win) loop                           -- odd cents go to the first winners left of the dealer
        w := holdem.after(o, win); o := w; key := w || '.' || b;
        update holdem.seats set stack = stack + share + case when i <= odd then 1 else 0 end where seat = w;
        if contested then
          wins := wins || jsonb_build_object(key, coalesce((wins ->> key)::int, 0) + share + case when i <= odd then 1 else 0 end);
        end if;
      end loop;
    end loop;
    if contested then pots := pots || jsonb_build_object('amt', amt, 'elig', to_jsonb(elig), 'win', took); end if;
  end loop;
  -- when everyone else folds, the part of the last bet nobody called goes back too, but it was never really in the pot
  if live = 1 and wins <> '{}' then
    select sum(least(total, (select max(total) from holdem.seats where in_hand and folded))) into amt from holdem.seats where in_hand;
    pots := jsonb_set(pots, '{0,amt}', to_jsonb(amt)); wins := (select jsonb_object_agg(k, amt) from jsonb_object_keys(wins) k);
  end if;
  update holdem.game set phase = 'done', turn = null, deadline = null, runout = false, rit_open = false, deck = '{}',
    next_at = clock_timestamp() + case when live > 1 and g.bomb then interval '16 seconds' when live > 1 and nb = 2 then interval '12 seconds' when live > 1 then interval '9 seconds' else interval '5 seconds' end
      + case when live > 1 and not g.bomb then interval '2 seconds' * least(greatest(jsonb_array_length(pots) - 1, 0), 2) else interval '0' end,   -- longer to read when there are side pots
    result = jsonb_build_object('twice', g.twice, 'bb', g.bb, 'showdown', live > 1, 'pots', pots, 'wins', (
      select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'pid', s.pid, 'name', s.name, 'amt', (x.value #>> '{}')::int,
        'board', case when nb = 2 then split_part(x.key, '.', 2)::int end,
        'hand', case when live > 1 then holdem.hand_name((sc ->> x.key)::int) end) order by split_part(x.key, '.', 2), (x.value #>> '{}')::int desc), '[]')
      from jsonb_each(wins) x join holdem.seats s on s.seat = split_part(x.key, '.', 1)::int)) where true;
  if not g.bomb then
    insert into holdem.stats as x (pid, scope, hands, vpip, pfr, chances, threes)
      select pid, 'now', 1, vpip::int, pfr::int, chance::int, three::int from holdem.seats where in_hand
      on conflict (pid, scope) do update set hands = x.hands + 1, vpip = x.vpip + excluded.vpip, pfr = x.pfr + excluded.pfr, chances = x.chances + excluded.chances, threes = x.threes + excluded.threes;
  end if;
  perform holdem.seven();
  paid := holdem.squid();
  if paid then update holdem.game set next_at = next_at + interval '4 seconds' where true; end if;
  insert into holdem.hands (no, board, board2, fell, log, seats, result)
    select g.hand_no, g.board, g.board2, case when live > 1 and jsonb_array_length(g.fell) = 3 then g.fell end, g.log, jsonb_agg(jsonb_build_object('seat', seat, 'name', name, 'in', total, 'stack', stack, 'folded', folded,
      'cards', case when shown then to_jsonb(cards) end) order by seat), (select result from holdem.game)
    from holdem.seats where in_hand
  on conflict (no) do nothing;
  delete from holdem.hands where no <= g.hand_no - 600;
  perform holdem.sync();
  insert into holdem.track (no, s)
    select g.hand_no, jsonb_object_agg(x.pid, jsonb_build_array(x.cashed + coalesce(s.stack + s.pending, 0), (select coalesce(sum(b), 0) from unnest(x.buys) b)))
    from holdem.session x left join holdem.seats s on s.pid = x.pid
  on conflict (no) do nothing;
end $$;

update holdem.hands h set result = jsonb_set(jsonb_set(h.result, '{pots,0,amt}', to_jsonb(x.amt)), '{wins,0,amt}', to_jsonb(x.amt))
  from (select o.no, sum(least((e->>'in')::int, (select max((f->>'in')::int) from jsonb_array_elements(o.seats) f where (f->>'folded')::boolean))) amt
    from holdem.hands o, jsonb_array_elements(o.seats) e where not (o.result->>'showdown')::boolean group by o.no) x
  where x.no = h.no and x.amt > 0 and jsonb_array_length(h.result->'pots') = 1 and jsonb_array_length(h.result->'wins') = 1 and (h.result#>>'{pots,0,amt}')::int <> x.amt;

create or replace function holdem.next_street() returns void language plpgsql volatile set search_path = '' as $$
declare g holdem.game; n int;
begin
  select * into g from holdem.game;
  if g.phase = 'river' then perform holdem.finish(); return; end if;
  n := case when g.phase = 'preflop' then 3 else 1 end;
  update holdem.seats set bet = 0, acted = false, moved = false, last = case when folded or stack = 0 then last end where in_hand;
  -- a card is burned before each street, as at a real table
  update holdem.game set board = g.board || g.deck[2:n + 1], board2 = case when g.bomb or g.twice then g.board2 || g.deck[n + 2:2 * n + 1] else '{}' end,
    fell = case when g.phase = 'preflop' then '[]' else coalesce(g.fell, '[]') end || jsonb_build_array((select jsonb_object_agg(seat, total) from holdem.seats where in_hand)),
    rit_open = false, deck = case when g.bomb or g.twice then g.deck[2 * n + 2:] else g.deck[n + 2:] end, cur_bet = 0, min_raise = g.bb, turn = null, deadline = null,
    phase = case g.phase when 'preflop' then 'flop' when 'flop' then 'turn' else 'river' end where true;
  perform holdem.advance(g.button);
end $$;

-- After any action: end the hand, move to the next street, or pass the turn to the next player
create or replace function holdem.advance(s int) returns void language plpgsql volatile set search_path = '' as $$
declare g holdem.game; live int; can int; ok int[];
begin
  select * into g from holdem.game;
  select count(*), count(*) filter (where stack > 0) into live, can from holdem.seats where in_hand and not folded;
  if live = 1 then perform holdem.finish(); return; end if;
  if can > 1 then
    ok := array(select seat from holdem.seats where in_hand and not folded and stack > 0 and (not acted or bet < g.cur_bet));
  else                                                            -- one player with chips left only acts if there's something to call
    ok := array(select a.seat from holdem.seats a where a.in_hand and not a.folded and a.stack > 0
      and a.bet < (select max(b.bet) from holdem.seats b where b.in_hand and not b.folded and b.seat <> a.seat));
  end if;
  if cardinality(ok) > 0 then perform holdem.set_turn(holdem.after(s, ok)); return; end if;
  if can > 1 then perform holdem.next_street(); return; end if;
  if g.phase = 'river' then perform holdem.finish(); return; end if;
  update holdem.seats set shown = true where in_hand and not folded;
  -- the first time, if everyone all in is here to answer, ask whether to run it twice
  if g.rit and not g.runout and not g.bomb and not exists (select 1 from holdem.seats where in_hand and not folded and (away or leaving)) then
    update holdem.game set runout = true, rit_open = true, rit_yes = '{}', turn = null, deadline = null, next_at = clock_timestamp() + interval '2 minutes' where true;   -- stays up until they answer; two minutes only so one person can't freeze the table
    return;
  end if;
  update holdem.game set runout = true, turn = null, deadline = null, next_at = clock_timestamp() + interval '2.5 seconds' where true;
end $$;

create or replace function holdem.move(s int, t text, amt int) returns void language plpgsql volatile set search_path = '' as $$
declare g holdem.game; p holdem.seats; call int; full_raise boolean;
begin
  select * into g from holdem.game;
  select * into p from holdem.seats where seat = s;
  if g.turn is distinct from s then raise exception 'It isn''t your turn.'; end if;
  call := least(greatest(g.cur_bet - p.bet, 0), p.stack);
  if g.phase = 'preflop' then                                     -- a 3-bet chance is facing exactly one raise, with the chips and the right to raise again
    update holdem.seats set chance = chance or (g.pf_raises = 1 and stack > call and not (p.moved and g.cur_bet - p.bet < g.min_raise) and exists (select 1 from holdem.seats o where o.in_hand and not o.folded and o.seat <> s and o.stack > 0)),
      vpip = vpip or t in ('call', 'raise'), pfr = pfr or t = 'raise', three = three or (t = 'raise' and g.pf_raises = 1) where seat = s;
    if t = 'raise' then update holdem.game set pf_raises = pf_raises + 1 where true; end if;
  end if;
  if t = 'fold' then
    update holdem.seats set folded = true, acted = true, last = 'Fold' where seat = s;
  elsif t = 'check' then
    if call > 0 then raise exception 'There''s a bet to call.'; end if;
    update holdem.seats set acted = true, moved = true, last = 'Check' where seat = s;
  elsif t = 'call' then
    if call = 0 then raise exception 'There''s nothing to call.'; end if;
    perform holdem.put(s, call);
    update holdem.seats set acted = true, moved = true, last = case when stack = 0 then 'All in' else 'Call' end where seat = s;
  elsif t = 'raise' then                                          -- amt is the total bet for this street
    if amt is null or amt <= g.cur_bet or amt > p.bet + p.stack then raise exception 'That bet isn''t possible.'; end if;
    if not exists (select 1 from holdem.seats where in_hand and not folded and seat <> s and stack > 0) then
      raise exception 'Everyone else is all in, so you can only call or fold.'; end if;
    -- a short all-in doesn't let players who have already acted raise again
    if p.moved and g.cur_bet - p.bet < g.min_raise then raise exception 'You can only call or fold here.'; end if;
    full_raise := amt - g.cur_bet >= g.min_raise;
    if not full_raise and amt < p.bet + p.stack then raise exception 'The smallest raise is to £%.', to_char((g.cur_bet + g.min_raise) / 100.0, 'FM999,999,990.00'); end if;
    perform holdem.put(s, amt - p.bet);
    update holdem.seats set acted = (seat = s) where in_hand and not folded;
    update holdem.seats set moved = true, last = case when stack = 0 then 'All in' when g.cur_bet = 0 then 'Bet' else 'Raise' end where seat = s;
    update holdem.game set cur_bet = amt, min_raise = case when full_raise then amt - g.cur_bet else g.min_raise end where true;
  else raise exception 'Unknown move.';
  end if;
  update holdem.game set acts = case when jsonb_array_length(acts) > 11 then acts - 0 else acts end || jsonb_build_array(jsonb_build_object(
    'i', coalesce((acts->-1->>'i')::int, 0) + 1, 'no', g.hand_no, 'pid', p.pid, 't', (select last from holdem.seats where seat = s), 'auto', p.away)),
    log = log || ' ' || case g.phase when 'preflop' then 0 when 'flop' then 1 when 'turn' then 2 else 3 end || s || case t when 'fold' then 'f' when 'check' then 'k' when 'call' then 'c' else 'r' end
      || case when t in ('call', 'raise') then (select bet || case when stack = 0 then '!' else '' end from holdem.seats where seat = s) else '' end where true;
  perform holdem.advance(s);
end $$;

-- Between hands: add rebuys that were waiting and let leavers go
create or replace function holdem.tidy() returns void language plpgsql volatile set search_path = '' as $$
begin
  update holdem.seats set stack = stack + pending, pending = 0, in_hand = false, folded = false, bet = 0, total = 0, cards = '{}', shown = false, peek = null, last = null where true;
  update holdem.session x set cashed = cashed + s.stack from holdem.seats s where s.pid = x.pid and s.leaving;
  delete from holdem.seats where leaving;
  update holdem.game set phase = 'idle', bomb = false, twice = false, rit_open = false, board = '{}', board2 = '{}', result = null, next_at = null, turn = null, sb_seat = null, bb_seat = null where true;
end $$;

create or replace function holdem.touch(p text) returns void language sql volatile set search_path = '' as $$
  insert into holdem.seen as s (pid, t) select p, clock_timestamp() where p is not null on conflict (pid) do update set t = excluded.t where s.t < excluded.t - interval '3 seconds'
$$;
create or replace function holdem.unreachable() returns text[] language sql volatile set search_path = '' as $$
  select array(select s.pid from holdem.seats s join holdem.seen n using (pid) where n.t < clock_timestamp() - interval '10 seconds' order by 1)
$$;

-- Whatever is due: a player out of time, the next all-in card, or the next hand. The caller holds the lock on holdem.game.
create or replace function holdem.tick() returns boolean language plpgsql volatile set search_path = '' as $$
declare g holdem.game; p holdem.seats;
begin
  select * into g from holdem.game;
  if g.turn is not null and g.deadline < clock_timestamp() then
    select * into p from holdem.seats where seat = g.turn;
    -- a dropped connection gets 20 more seconds, once a hand
    if not p.away and not p.leaving and not p.graced and p.pid = any(holdem.unreachable()) then
      update holdem.seats set graced = true where seat = g.turn;
      update holdem.game set deadline = clock_timestamp() + interval '20 seconds', acts = case when jsonb_array_length(acts) > 11 then acts - 0 else acts end
        || jsonb_build_array(jsonb_build_object('i', coalesce((acts->-1->>'i')::int, 0) + 1, 'no', g.hand_no, 'pid', p.pid, 't', 'Extra time', 'auto', false)) where true;
      return true;
    end if;
    update holdem.seats set away = true, dropped = dropped or (not away and p.pid = any(holdem.unreachable())) where seat = g.turn;
    perform holdem.move(g.turn, case when p.bet >= g.cur_bet then 'check' else 'fold' end, null);
    return true;
  -- somebody who still has to choose has gone: run it once rather than keep everyone waiting
  elsif g.runout and g.rit_open and exists (select 1 from holdem.seats s left join holdem.seen n using (pid) where s.in_hand and not s.folded and not (s.pid = any(g.rit_yes))
      and (s.away or s.leaving or n.t < clock_timestamp() - interval '25 seconds')) then
    update holdem.game set rit_open = false, next_at = clock_timestamp() + interval '1 second' where true; return true;
  elsif g.runout and g.next_at < clock_timestamp() then perform holdem.next_street(); return true;
  elsif g.phase = 'done' and g.next_at < clock_timestamp() then
    perform holdem.tidy();
    if g.running then perform holdem.start_hand(); end if;
    return true;
  elsif g.phase = 'idle' and g.running then return holdem.start_hand();
  end if;
  return false;
end $$;

-- A player, the host, or someone with the spectators' link
create or replace function holdem.who(k text) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(poker.who(k), (select jsonb_build_object('role', 'watch') from holdem.game where watch_key = k))
$$;

-- Match the stack: the most this player can add now. Null means no limit. The usual buy-in is always allowed.
create or replace function holdem.room(p text) returns int language sql stable set search_path = '' as $$
  select case when g.match and big.b > 0 then greatest(0, greatest(big.b, g.buy_in) - coalesce(own.b, 0)) end
  from holdem.game g,
    lateral (select max(stack + pending + case when g.phase in ('idle', 'done') then 0 else total end) b from holdem.seats where pid <> p) big,
    lateral (select max(stack + pending + case when g.phase in ('idle', 'done') then 0 else total end) b from holdem.seats where pid = p) own
$$;

/* ---------- what each person may see ---------- */
create or replace function holdem.view(me jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare g holdem.game; my text; host boolean := me->>'role' = 'admin'; p holdem.seats;
begin
  select * into g from holdem.game;
  my := case when host then g.host_pid else me->>'pid' end;
  select * into p from holdem.seats where pid = my;
  return jsonb_build_object(
    'rev', g.rev, 'now', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'me', jsonb_build_object('watch', me->>'role' = 'watch', 'host', host, 'mod', host or coalesce(my = any(g.cohosts), false), 'pid', my, 'seat', p.seat, 'name', coalesce(p.name, (select name from poker.players where id = my))),
    'hand', case when p.in_hand and not p.folded and cardinality(g.board) >= 3 then holdem.hand_name(holdem.score(p.cards || g.board)) end,
    'hand2', case when (g.bomb or g.twice) and p.in_hand and not p.folded and cardinality(g.board2) >= 3 then holdem.hand_name(holdem.score(p.cards || g.board2)) end,
    'room', holdem.room(my), 
    'rit', case when g.rit_open then jsonb_build_object('yes', g.rit_yes, 'until', (extract(epoch from g.next_at) * 1000)::bigint, 'ask', p.in_hand and not p.folded and not (p.pid = any(g.rit_yes))) end,
    'banks', greatest(0, g.bank_n - coalesce((select banked from holdem.session where pid = my), 0)),
    'can_raise', g.turn = p.seat and not (p.moved and g.cur_bet - p.bet < g.min_raise) and p.bet + p.stack > g.cur_bet
      and exists (select 1 from holdem.seats where in_hand and not folded and seat <> p.seat and stack > 0),
    'game', jsonb_build_object('up_mins', g.up_mins, 'up_how', g.up_how, 'up_at', (extract(epoch from g.up_at) * 1000)::bigint, 'up_next', holdem.next_blinds(g.sb, g.bb, g.up_how)) || jsonb_build_object('sb', g.sb, 'bb', g.bb, 'buy_in', g.buy_in, 'cap', g.cap, 'turn_secs', g.turn_secs, 'running', g.running, 'no', g.hand_no,
      'phase', g.phase, 'runout', g.runout, 'button', g.button, 'turn', g.turn, 'cur_bet', g.cur_bet, 'min_raise', g.min_raise, 'board', g.board,
      'deadline', (extract(epoch from g.deadline) * 1000)::bigint, 'result', g.result, 'acts', g.acts,
      'started', (extract(epoch from g.started) * 1000)::bigint, 'twice', g.twice, 'shuffled', g.shuffled, 'rit', g.rit, 'bank_n', g.bank_n, 'bomb', g.bomb, 'bomb_next', g.bomb_next, 'bomb_pct', g.bomb_pct, 'bomb_ante', g.bomb_ante, 'board2', g.board2,
      'match', g.match, 'squid', g.squid, 'squid_bb', g.squid_bb, 'squid_each', g.squid_each, 'marks', g.marks, 'seven_bb', g.seven_bb),
    'back', case when p.seat is null then coalesce((select cashed from holdem.session where pid = my), 0) else 0 end,
    'seats', coalesce((select jsonb_agg(jsonb_build_object('seat', s.seat, 'pid', s.pid, 'name', s.name, 'stack', s.stack, 'pending', s.pending, 'away', s.away, 'gone', s.pid = any(g.gone),
        'leaving', s.leaving, 'in_hand', s.in_hand, 'folded', s.folded, 'bet', s.bet, 'total', s.total, 'last', s.last, 'shown', s.shown,
        'cards', case when s.shown or s.pid = my then to_jsonb(s.cards) end,
        'peek', case when s.peek is not null and not s.shown then (select jsonb_agg(case when c = s.peek then c end order by o) from unnest(s.cards) with ordinality q(c, o)) end,
        'has', case when s.shown and cardinality(g.board) >= 3 then holdem.hand_name(holdem.score(s.cards || g.board)) end,
        'has2', case when s.shown and (g.bomb or g.twice) and cardinality(g.board2) >= 3 then holdem.hand_name(holdem.score(s.cards || g.board2)) end) order by s.seat) from holdem.seats s), '[]'),
    'session', coalesce((select jsonb_agg(jsonb_build_object('pid', x.pid, 'name', x.name, 'buys', x.buys, 'bought', (select coalesce(sum(b), 0) from unnest(x.buys) b),
        -- chips in play count as still belonging to whoever bet them until the hand ends
        'now', x.cashed + coalesce((select s.stack + s.pending + case when g.phase in ('idle', 'done') then 0 else s.total end from holdem.seats s where s.pid = x.pid), 0)) order by x.ord)
      from holdem.session x), '[]'),
    'stats', coalesce((select jsonb_object_agg(pid, q) from (select pid, jsonb_object_agg(scope, jsonb_build_array(hands, vpip, pfr, chances, threes)) q from holdem.stats group by pid) z), '{}'),
    'roster', case when host then (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'key', key) order by created) from poker.players) end,
    'link', g.link and g.night is distinct from 'skip', 'link_on', g.link,
    'linked', case when g.night is not null and g.night <> 'skip' then (select status from poker.nights where id = g.night) end,
    'cohosts', case when host then to_jsonb(g.cohosts) end,
    'watch_key', case when host then g.watch_key end,
    'cleared', case when host and not exists (select 1 from holdem.session) then (select jsonb_agg(jsonb_build_object('id', c.id, 't', (extract(epoch from c.t) * 1000)::bigint, 'hands', c.data->'no',
      'who', (select string_agg(x->>'name', ', ' order by x->>'ord') from jsonb_array_elements(c.data->'session') x),
      'pot', (select coalesce(sum(b::int), 0) from jsonb_array_elements(c.data->'session') x, jsonb_array_elements_text(x->'buys') b)) order by c.id desc) from holdem.cleared c) end,
    'sent', g.sent_night,
    'ledger_live', case when host or my = any(g.cohosts) then exists (select 1 from poker.nights where status = 'live' and id is distinct from g.night) end,
    'hands', coalesce((select jsonb_agg(jsonb_build_object('no', h.no, 'board', h.board, 'board2', h.board2, 'log', h.log, 'seats', h.seats, 'result', h.result) order by h.no desc)
      from (select * from holdem.hands order by no desc limit 12) h), '[]'));
end $$;

/* ---------- what the site calls ---------- */
drop function if exists public.table_poll(text, bigint);
drop function if exists public.table_poll(text, bigint, bigint);
create or replace function public.table_poll(k text, seen bigint default 0, rx bigint default null, hh text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me jsonb := holdem.who(k); g holdem.game; my text; gone text[]; thrown jsonb; v jsonb; tag text;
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
  if (g.turn is not null and g.deadline < clock_timestamp()) or (g.rit_open and exists (select 1 from holdem.seats where in_hand and not folded and (away or leaving or pid = any(g.gone)))) or ((g.runout or g.phase = 'done') and g.next_at < clock_timestamp())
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
  v := holdem.view(me);
  if hh is not null then                                          -- hh marks the hand history this screen already has, which is half of every update
    tag := md5(v->>'hands');
    v := case when tag = hh then v - 'hands' else v end || jsonb_build_object('hh', tag);
  end if;
  return v || case when thrown is null then '{}' else jsonb_build_object('rx', thrown) end;
end $$;

create or replace function public.table_act(k text, a jsonb) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  me jsonb := holdem.who(k); t text := a->>'type'; host boolean; my text; g holdem.game; p holdem.seats; amt int; nm text; nid text; r record; prior int; back int := 0; old jsonb; saved boolean;
begin
  if me is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  if me->>'role' = 'watch' then raise exception 'You''re watching. Ask the host for your own link to play.'; end if;
  host := me->>'role' = 'admin';
  select * into g from holdem.game for update;                    -- one change at a time
  my := case when host then g.host_pid else me->>'pid' end;
  perform holdem.touch(my);
  select * into p from holdem.seats where pid = my;
  amt := round(poker.num(a->'amt'));                              -- cents

  if t in ('fold', 'check', 'call', 'raise') then
    if p.seat is null then raise exception 'You aren''t at the table.'; end if;
    -- the hand and street the player was looking at, so a late tap can't act on the next one
    if (a->>'no')::int is distinct from g.hand_no or a->>'phase' is distinct from g.phase then raise exception 'That hand has moved on.'; end if;
    if t = 'call' and (a->>'to')::int is distinct from g.cur_bet then raise exception 'The bet has changed. Check it and call again.'; end if;
    update holdem.seats set away = false where seat = p.seat;
    perform holdem.move(p.seat, t, amt);

  elsif t in ('sit', 'add') then
    if my is null then raise exception 'Choose which player you are first.'; end if;
    if exists (select 1 from holdem.session where pid = my and last_req = left(a->>'req', 60)) then return holdem.view(me); end if;
    -- coming back: you get the chips you left with, and it isn't a new buy-in
    if t = 'sit' and p.seat is null then select x.cashed into back from holdem.session x where x.pid = my; back := coalesce(back, 0); end if;
    if back > 0 then amt := 0; end if;
    if back = 0 and (amt is null or amt < g.bb or amt > 10000000) then raise exception 'Buy in for at least the big blind.'; end if;
    select coalesce(sum(b), 0) into prior from holdem.session x, unnest(x.buys) b where x.pid = my;
    if back = 0 and g.cap > 0 and prior + amt > g.cap then raise exception 'That goes over the £% limit per player.', to_char(g.cap / 100.0, 'FM999,999,990.00'); end if;
    if back = 0 and amt > holdem.room(my) then
      if holdem.room(my) < g.bb then raise exception 'You already have as much as the biggest stack.'; end if;
      raise exception 'Match the stack: the most you can add now is £%.', to_char(holdem.room(my) / 100.0, 'FM999,999,990.00');
    end if;
    select name into nm from poker.players where id = my;
    if nm is null then raise exception 'You aren''t on the player list any more.'; end if;
    if t = 'sit' then
      if p.seat is not null then raise exception 'You''re already sitting down.'; end if;
      if (a->>'seat')::int not between 1 and 9 or exists (select 1 from holdem.seats where seat = (a->>'seat')::int) then raise exception 'That seat is taken.'; end if;
      insert into holdem.seats (seat, pid, name, stack) values ((a->>'seat')::int, my, nm, amt + back);
    else
      if p.seat is null then raise exception 'Sit down first.'; end if;
      if p.in_hand then update holdem.seats set pending = pending + amt where seat = p.seat;   -- can't change your stack mid-hand
      else update holdem.seats set stack = stack + amt, away = false where seat = p.seat; end if;
    end if;
    if back > 0 then update holdem.session set cashed = 0, name = nm where pid = my;
    else insert into holdem.session (pid, name, buys) values (my, nm, array[amt])
      on conflict (pid) do update set buys = holdem.session.buys || amt, name = excluded.name;
    end if;
    update holdem.session set last_req = left(a->>'req', 60) where pid = my;

  elsif t = 'away' then
    if p.seat is null then raise exception 'You aren''t at the table.'; end if;
    update holdem.seats set away = coalesce((a->>'on')::boolean, true), leaving = false, dropped = false where seat = p.seat;
    if g.turn = p.seat then perform holdem.set_turn(p.seat); end if;

  elsif t = 'leave' then
    if p.seat is null then raise exception 'You aren''t at the table.'; end if;
    update holdem.seats set leaving = true where seat = p.seat;
    if not p.in_hand then
      update holdem.session set cashed = cashed + p.stack + p.pending where pid = p.pid;
      delete from holdem.seats where seat = p.seat;
    elsif g.turn = p.seat then perform holdem.set_turn(p.seat); end if;

  elsif t = 'time' then                                           -- a time bank: 30 more seconds on your turn
    if p.seat is null or g.turn is distinct from p.seat then raise exception 'You can use that on your turn.'; end if;
    update holdem.session set banked = banked + 1 where pid = my and banked < g.bank_n;
    if not found then raise exception 'You have no time banks left.'; end if;
    update holdem.seats set away = false where seat = p.seat;
    update holdem.game set deadline = greatest(deadline, clock_timestamp()) + interval '30 seconds', acts = case when jsonb_array_length(acts) > 11 then acts - 0 else acts end
      || jsonb_build_array(jsonb_build_object('i', coalesce((acts->-1->>'i')::int, 0) + 1, 'no', g.hand_no, 'pid', p.pid, 't', 'Time bank', 'auto', false)) where true;

  elsif t = 'rit' then
    if not g.rit_open then return holdem.view(me); end if;          -- someone else has already answered for everyone
    if p.seat is null or not p.in_hand or p.folded then raise exception 'Only the players who are all in can choose.'; end if;
    if not p.pid = any(g.rit_yes) or not coalesce((a->>'yes')::boolean, false) then       -- so everyone sees what each person picked
      update holdem.game set acts = case when jsonb_array_length(acts) > 11 then acts - 0 else acts end || jsonb_build_array(jsonb_build_object('i', coalesce((acts->-1->>'i')::int, 0) + 1,
        'no', g.hand_no, 'pid', p.pid, 't', case when coalesce((a->>'yes')::boolean, false) then 'Twice' else 'Once' end, 'auto', false)) where true;
    end if;
    if coalesce((a->>'yes')::boolean, false) then
      if not p.pid = any(g.rit_yes) then g.rit_yes := g.rit_yes || p.pid; update holdem.game set rit_yes = g.rit_yes where true; end if;
      if not exists (select 1 from holdem.seats where in_hand and not folded and not (pid = any(g.rit_yes))) then
        update holdem.game set rit_open = false, twice = true, board2 = board, next_at = clock_timestamp() + interval '2.5 seconds' where true;
      end if;
    else update holdem.game set rit_open = false, next_at = clock_timestamp() + interval '2.5 seconds' where true;
    end if;

  elsif t = 'show' then
    if g.phase <> 'done' or not coalesce(p.in_hand, false) then raise exception 'You can show your cards once the hand is over.'; end if;
    if p.shown then raise exception 'Your cards are already showing.'; end if;
    if a->'card' is not null and a->'card' <> 'null' then            -- just one of them; asking for the other afterwards shows both
      if jsonb_typeof(a->'card') <> 'number' or not exists (select 1 from unnest(p.cards) c where c::numeric = (a->>'card')::numeric) then raise exception 'That isn''t one of your cards.'; end if;
      if p.peek = (a->>'card')::int then raise exception 'That card is already showing.'; end if;
    end if;
    update holdem.seats set shown = a->'card' is null or a->'card' = 'null' or peek is not null, peek = coalesce(peek, (a->>'card')::int) where seat = p.seat returning * into p;
    update holdem.game set next_at = greatest(next_at, clock_timestamp() + interval '6 seconds') where true;   -- time for everyone to look
    update holdem.hands h set seats = (select jsonb_agg(case when (e->>'seat')::int = p.seat then e || case when p.shown then jsonb_build_object('cards', p.cards, 'peek', null)
      else jsonb_build_object('peek', (select jsonb_agg(case when c = p.peek then c end order by i) from unnest(p.cards) with ordinality z(c, i))) end else e end order by o) from jsonb_array_elements(h.seats) with ordinality q(e, o)) where h.no = g.hand_no;

  elsif not host and not (coalesce(my = any(g.cohosts), false) and t in ('start', 'shuffle', 'pause', 'config', 'blinds', 'extras', 'bomb', 'kick', 'sitout', 'undo_buy', 'to_ledger')) then raise exception 'Only the host can do that.';

  elsif t = 'cohost' then                                         -- trust a player to run the table, or stop
    if not exists (select 1 from poker.players where id = a->>'pid') then raise exception 'Player not found.'; end if;
    update holdem.game set cohosts = case when (a->>'on')::boolean then array_append(array_remove(cohosts, a->>'pid'), a->>'pid') else array_remove(cohosts, a->>'pid') end where true;

  elsif t = 'iam' then
    if p.seat is not null then raise exception 'Leave your seat before changing player.'; end if;
    if not exists (select 1 from poker.players where id = a->>'pid') then raise exception 'Player not found.'; end if;
    -- the host can't step into someone else's seat, which would show their cards
    if a->>'pid' is distinct from g.host_pid and exists (select 1 from holdem.session where pid = a->>'pid') then raise exception 'They''re already in this game on their own link. Pick yourself, or use that link instead.'; end if;
    update holdem.game set host_pid = a->>'pid' where true;
  elsif t = 'start' then
    if (select count(*) from holdem.seats where stack > 0 and not away and not leaving) < 2 then raise exception 'You need at least two players with chips.'; end if;
    update holdem.game set running = true, started = coalesce(started, clock_timestamp()) where true;
    if g.phase = 'idle' then perform holdem.start_hand(); end if;
  elsif t = 'shuffle' then
    if g.phase <> 'idle' or g.hand_no > 0 then raise exception 'Seats can only be shuffled before the first hand.'; end if;
    if g.shuffled then raise exception 'The seats have already been shuffled.'; end if;
    if (select count(*) from holdem.seats) < 2 then raise exception 'You need at least two people sitting down.'; end if;
    select jsonb_agg(to_jsonb(s) || jsonb_build_object('seat', s.spot)) into old from (
      select x.*, (array(select seat from holdem.seats order by seat))[row_number() over (order by gen_random_uuid())] spot from holdem.seats x) s;
    delete from holdem.seats where true;
    insert into holdem.seats select * from jsonb_populate_recordset(null::holdem.seats, old);
    update holdem.game set shuffled = true where true;
  elsif t = 'pause' then update holdem.game set running = false where true;
  elsif t = 'bomb' then update holdem.game set bomb_next = coalesce((a->>'on')::boolean, true) where true;
  elsif t = 'link' then                                           -- turning it on also brings in what's already on the table
    update holdem.game set link = (a->>'on')::boolean, night = case when night = 'skip' then null else night end where true;
    -- off: the ledger can be edited by hand again. On: every buy-in is checked and copied over afresh
    perform set_config('holdem.writing', '1', true);
    update poker.nights set locked = false where locked;
    if (a->>'on')::boolean then update holdem.session set sent = null where true; end if;
    update poker.config set rev = rev + 1 where true;
    perform set_config('holdem.writing', '', true);
  elsif t = 'watch_link' then update holdem.game set watch_key = replace(gen_random_uuid()::text, '-', '') where true;
  elsif t = 'blinds' then
    if (a->>'mins')::int not between 0 and 600 or a->>'how' not in ('double', 'half', 'alert') then raise exception 'Pick from 1 to 600 minutes, or 0 to turn it off.'; end if;
    update holdem.game set up_mins = (a->>'mins')::int, up_how = a->>'how',
      up_at = case when (a->>'mins')::int > 0 and started is not null then clock_timestamp() + make_interval(mins => (a->>'mins')::int) end where true;
  elsif t = 'extras' then
    if (a->>'bomb_pct')::int not between 0 and 100 or (a->>'bomb_ante')::int not between 1 and 100 then raise exception 'Bomb pots: the chance goes from 0 to 100%%, and the ante from 1 to 100 big blinds.'; end if;
    if (a->>'squid_bb')::int not between 1 and 500 then raise exception 'Squid game: pick from 1 to 500 big blinds.'; end if;
    if coalesce((a->>'seven_bb')::int, 0) not between 0 and 100 then raise exception '7-2 bonus: pick from 0 to 100 big blinds. 0 turns it off.'; end if;
    update holdem.game set seven_bb = coalesce((a->>'seven_bb')::int, seven_bb), bomb_pct = (a->>'bomb_pct')::int, bomb_ante = (a->>'bomb_ante')::int, squid = (a->>'squid')::boolean, squid_bb = (a->>'squid_bb')::int,
      squid_each = (a->>'squid_each')::boolean, marks = case when (a->>'squid')::boolean then marks else '{}' end, squid_in = case when (a->>'squid')::boolean then squid_in else '{}' end where true;
  elsif t = 'config' then
    if (a->>'sb')::int < 1 or (a->>'bb')::int < (a->>'sb')::int or (a->>'bb')::int > 1000000 then raise exception 'Check the blinds.'; end if;
    if (a->>'buy_in')::int < (a->>'bb')::int or (a->>'cap')::int < 0 or (a->>'turn_secs')::int not between 10 and 300 then raise exception 'Check the settings.'; end if;
    if g.phase not in ('idle', 'done') and ((a->>'sb')::int <> g.sb or (a->>'bb')::int <> g.bb) then raise exception 'Change the blinds between hands. Pause the game first.'; end if;
    if (a->>'sb')::int <> g.sb or (a->>'bb')::int <> g.bb then update holdem.game set base = null where true; end if;
    update holdem.game set sb = (a->>'sb')::int, bb = (a->>'bb')::int, buy_in = (a->>'buy_in')::int, cap = (a->>'cap')::int, turn_secs = (a->>'turn_secs')::int, match = coalesce((a->>'match')::boolean, match),
      bank_n = least(20, greatest(0, coalesce((a->>'bank_n')::int, bank_n))), rit = coalesce((a->>'rit')::boolean, rit) where true;
  elsif t in ('kick', 'sitout') then
    select * into p from holdem.seats where pid = a->>'pid';
    if p.seat is null then raise exception 'They aren''t at the table.'; end if;
    if t = 'sitout' then update holdem.seats set away = true where seat = p.seat;
    else
      update holdem.seats set leaving = true where seat = p.seat;
      if not p.in_hand then
        update holdem.session set cashed = cashed + p.stack + p.pending where pid = p.pid;
        delete from holdem.seats where seat = p.seat;
      end if;
    end if;
    if g.turn = p.seat then perform holdem.set_turn(p.seat); end if;
  elsif t = 'undo_buy' then                                       -- a buy-in made by mistake
    select * into p from holdem.seats where pid = a->>'pid';
    select x.buys[cardinality(x.buys)] into amt from holdem.session x where x.pid = a->>'pid';
    if p.seat is null or amt is null then raise exception 'Nothing to undo.'; end if;
    if p.pending >= amt then update holdem.seats set pending = pending - amt where seat = p.seat;
    elsif p.in_hand and g.phase <> 'done' then raise exception 'Wait for the hand to finish.';
    elsif p.stack >= amt then update holdem.seats set stack = stack - amt where seat = p.seat;
    else raise exception 'They''ve already lost some of those chips.'; end if;
    update holdem.session x set buys = x.buys[1:cardinality(x.buys) - 1] where x.pid = p.pid;

  elsif t in ('to_ledger', 'clear') then
    perform 1 from poker.config for update;
    perform set_config('holdem.writing', '1', true);
    if g.phase not in ('idle', 'done') then raise exception 'Pause and let this hand finish first.'; end if;
    perform holdem.tidy();
    if t = 'to_ledger' then insert into holdem.recaps (id, data) values (1, holdem.recap()) on conflict (id) do update set data = excluded.data; end if;
    update holdem.session x set cashed = cashed + s.stack from holdem.seats s where s.pid = x.pid;
    if t = 'to_ledger' then
      if not exists (select 1 from holdem.session where cardinality(buys) > 0) then raise exception 'Nobody has bought in.'; end if;
      if g.night is not null and exists (select 1 from poker.nights where id = g.night and status = 'done') then raise exception 'That game has already been saved in the ledger. Reopen it there, or clear the table.'; end if;
      if exists (select 1 from poker.nights where status = 'live' and id is distinct from g.night) then raise exception 'The ledger already has a game running. Save or discard it there first.'; end if;
      if (select sum(cashed - (select coalesce(sum(b), 0) from unnest(buys) b)) from holdem.session) <> 0 then raise exception 'The chips don''t balance, so nothing was sent.'; end if;
      select id into nid from poker.nights where id = g.night;
      if nid is null then insert into poker.nights (date, status, rate, buy_in, mode, banker)
        select (now() at time zone 'Europe/London')::date, 'live', c.rate, g.buy_in / 100.0, c.mode,
          coalesce((select x.name from holdem.session x where x.name = c.banker), '') from poker.config c returning id into nid;
      else
        -- someone in the ledger who never sat down here: taken out if they had nothing in. If they did, they stay, and the game
        -- can't be saved until the host has put in what they left with
        insert into poker.log (night_id, text) select nid, e.name || case when (select coalesce(sum(b), 0) from unnest(e.buys) b) > 0
            then ' has ' || poker.chips((select coalesce(sum(b), 0) from unnest(e.buys) b)) || ' in here but never sat at the poker table. Put in their cash-out or take them out, then save' else ' never sat at the poker table, so was taken out' end
          from poker.entries e where e.night_id = nid and not coalesce(e.pid in (select pid from holdem.session where cardinality(buys) > 0 or cashed <> 0), false);
        delete from poker.entries e where e.night_id = nid and (coalesce(e.pid in (select pid from holdem.session where cardinality(buys) > 0 or cashed <> 0), false) or (select coalesce(sum(b), 0) from unnest(e.buys) b) <= 0);
      end if;
      insert into poker.entries (night_id, pid, name, buys, out, ord)
        select nid, x.pid, x.name, array(select b / 100.0 from unnest(x.buys) with ordinality q(b, o) order by o), x.cashed / 100.0, row_number() over (order by x.ord)
        from holdem.session x where cardinality(x.buys) > 0 or x.cashed <> 0;   -- someone with chips but no buy-in left still counts
      insert into poker.log (night_id, text) values (nid, 'Final stacks sent over from the poker table');
      update poker.nights set locked = false where id = nid;
      update poker.nights set report = holdem.report(a->'report') where id = nid;
      saved := holdem.close_night(nid, a->'pays');
      update holdem.game set sent_night = nid where true;
      update poker.config set rev = rev + 1 where true;
    end if;
    if t = 'clear' and exists (select 1 from holdem.session where cardinality(buys) > 0) and not exists (select 1 from poker.nights where id = g.night and status = 'done') then
      insert into holdem.cleared (data) select jsonb_build_object('no', g.hand_no, 'started', g.started, 'button', g.button,
        'session', (select jsonb_agg(to_jsonb(x) - 'sent' order by x.ord) from holdem.session x), 'hands', (select jsonb_agg(to_jsonb(x) order by x.no) from holdem.hands x),
        'track', (select jsonb_agg(to_jsonb(x) order by x.no) from holdem.track x), 'stats', (select jsonb_agg(to_jsonb(x)) from holdem.stats x where scope = 'now'));
      delete from holdem.cleared where id not in (select id from holdem.cleared order by id desc limit 10);
    end if;
    if t = 'clear' and exists (select 1 from poker.nights where id = g.night and status = 'live') then   -- a cleared game leaves nothing behind in the ledger
      delete from poker.entries where night_id = g.night and pid in (select pid from holdem.session where sent is not null);
      if exists (select 1 from poker.entries where night_id = g.night) then insert into poker.log (night_id, text) values (g.night, 'The poker table was cleared, so its buy-ins were removed');
      else delete from poker.nights where id = g.night; end if;
      update poker.nights set locked = false where id = g.night;
      update poker.config set rev = rev + 1 where true;
    end if;
    if t = 'to_ledger' then
      insert into holdem.stats as x (pid, scope, hands, vpip, pfr, chances, threes) select pid, 'all', hands, vpip, pfr, chances, threes from holdem.stats where scope = 'now'
        on conflict (pid, scope) do update set hands = x.hands + excluded.hands, vpip = x.vpip + excluded.vpip, pfr = x.pfr + excluded.pfr, chances = x.chances + excluded.chances, threes = x.threes + excluded.threes;
    end if;
    delete from holdem.stats where scope = 'now';
    update holdem.game set night = null where true;
    delete from holdem.seats where true; delete from holdem.session where true; delete from holdem.hands where true; delete from holdem.track where true;
    update holdem.game set sb = coalesce(base[1], sb), bb = coalesce(base[2], bb), base = null, up_at = null, started = null, marks = '{}', squid_in = '{}', bomb_next = false, running = false, button = null, hand_no = 0, shuffled = false where true;
  elsif t = 'bring_back' then                                     -- everyone's chips wait for them: they sit down again, or the host sends it all to the ledger
    select data into old from holdem.cleared where id = (a->>'id')::bigint for update;
    if old is null then raise exception 'That copy has gone.'; end if;
    if exists (select 1 from holdem.session) or exists (select 1 from holdem.seats) then raise exception 'There''s already a game on the table. Send or clear it first.'; end if;
    delete from holdem.hands where true; delete from holdem.track where true; delete from holdem.stats where scope = 'now';
    insert into holdem.session select * from jsonb_populate_recordset(null::holdem.session, old->'session');
    update holdem.session x set name = p2.name from poker.players p2 where p2.id = x.pid;      -- they may have been renamed since
    if jsonb_typeof(old->'hands') = 'array' then insert into holdem.hands select * from jsonb_populate_recordset(null::holdem.hands, old->'hands'); end if;
    if jsonb_typeof(old->'track') = 'array' then insert into holdem.track select * from jsonb_populate_recordset(null::holdem.track, old->'track'); end if;
    if jsonb_typeof(old->'stats') = 'array' then insert into holdem.stats select * from jsonb_populate_recordset(null::holdem.stats, old->'stats'); end if;
    update holdem.game set night = null, hand_no = (old->>'no')::int, started = (old->>'started')::timestamptz, button = (old->>'button')::int, running = false where true;
    delete from holdem.cleared where id = (a->>'id')::bigint;
  else raise exception 'Unknown action.';
  end if;

  perform holdem.sync();
  update holdem.game set rev = rev + 1 where true;
  return holdem.view(me) || case when saved is null then '{}' else jsonb_build_object('saved', saved) end;
end $$;

-- Saves the ledger game as finished, the same as pressing save over there. Payments come from the sender's screen, so they're
-- checked against everyone's result first. If they don't match, the game is just left open for the host to check
-- The highlights come from the host's screen, so they're cut down to plain lines of a sensible length before being kept
create or replace function holdem.report(r jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('head', left(coalesce(r->>'head', ''), 120), 'luck',
    (select jsonb_object_agg(left(key, 40), round(value::text::numeric)) from (select * from jsonb_each(case when jsonb_typeof(r->'luck') = 'object' then r->'luck' else '{}' end) limit 40) z
      where jsonb_typeof(value) = 'number' and abs(case when jsonb_typeof(value) = 'number' then value::text::numeric end) < 1e9), 'lines', jsonb_agg(jsonb_build_array(left(x->>0, 16), left(x->>1, 40), left(x->>2, 300)) order by o))
  from jsonb_array_elements(case when jsonb_typeof(r->'lines') = 'array' then r->'lines' else '[]' end) with ordinality q(x, o)
  where o <= 16 and jsonb_typeof(x) = 'array' and x->>1 <> '' and x->>2 <> '' having count(*) > 0
$$;
create or replace function holdem.close_night(nid text, pays jsonb) returns boolean language plpgsql volatile set search_path = '' as $$
declare n poker.nights; slack int;
begin
  select * into n from poker.nights where id = nid and status = 'live';
  if n.id is null then return false; end if;
  slack := case when n.rate = round(n.rate) then 0 else 2 end;                 -- other rates leave stray pennies to share out
  if pays is null or jsonb_typeof(pays) <> 'array' then pays := '[]'; end if;
  if exists (
    with nets as (select x.name, round(coalesce(x.out, 0) * n.rate * 100) - round((select coalesce(sum(b), 0) from unnest(x.buys) b) * n.rate * 100) p from poker.entries x where x.night_id = n.id),
    flows as (select y->>'to' as name, (y->>'amt')::numeric f from jsonb_array_elements(pays) y union all select y->>'from', -(y->>'amt')::numeric from jsonb_array_elements(pays) y),
    tot as (select name, sum(f) f from flows group by name)
    select 1 from nets full join tot using (name) where abs(coalesce(nets.p, 999999999) - coalesce(tot.f, 0)) > slack) then return false; end if;
  delete from poker.payments where night_id = n.id;
  insert into poker.payments (night_id, idx, from_name, to_name, amt) select n.id, (o - 1)::int, y->>'from', y->>'to', (y->>'amt')::int from jsonb_array_elements(pays) with ordinality q(y, o) where (y->>'amt')::int > 0;
  update poker.nights set status = 'done', closed = clock_timestamp() where id = n.id;
  insert into poker.log (night_id, text) values (n.id, 'Game saved from the poker table');
  return true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end $$;

-- Everything the end-of-night recap is made from. Only cards that were shown are in the hand history.
create or replace function holdem.recap() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('started', (extract(epoch from g.started) * 1000)::bigint, 'ended', (extract(epoch from (select max(t) from holdem.hands)) * 1000)::bigint, 'bb', g.bb,
    'rate', coalesce(n.rate, c.rate), 'mode', coalesce(n.mode, c.mode), 'banker', coalesce(n.banker, c.banker),
    'session', coalesce((select jsonb_agg(jsonb_build_object('pid', x.pid, 'name', x.name, 'buys', cardinality(x.buys), 'bought', (select coalesce(sum(b), 0) from unnest(x.buys) b),
      'now', x.cashed + coalesce((select s.stack + s.pending + case when g.phase in ('idle', 'done') then 0 else s.total end from holdem.seats s where s.pid = x.pid), 0)) order by x.ord) from holdem.session x), '[]'),
    'stats', coalesce((select jsonb_object_agg(pid, jsonb_build_array(hands, vpip, pfr, chances, threes)) from holdem.stats where scope = 'now'), '{}'),
    'hands', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'board', board, 'two', cardinality(board2) > 0, 'board2', board2, 'fell', fell, 'log', log, 'who', (select jsonb_object_agg(e->>'seat', e->>'name') from jsonb_array_elements(seats) e), 'result', result,
      'seats', case when (result->>'showdown')::boolean then (select jsonb_agg(e) from jsonb_array_elements(seats) e where e->'cards' <> 'null' and not (e->>'folded')::boolean) end) order by no) from holdem.hands), '[]'))
  from holdem.game g cross join poker.config c left join poker.nights n on n.id = g.night
$$;
create or replace function public.table_recap(k text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if holdem.who(k) is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  if exists (select 1 from holdem.hands) then return holdem.recap(); end if;
  return (select data from holdem.recaps);
end $$;

-- everyone's chips after each hand, for the graphs
create or replace function public.table_track(k text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if holdem.who(k) is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('no', no, 't', (extract(epoch from t) * 1000)::bigint, 's', s) order by no) from holdem.track), '[]');
end $$;

-- Throw an emoji at someone at the table, or show one over your own name
create or replace function public.table_react(k text, a jsonb) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare me jsonb := holdem.who(k); my text; at_ text := a->>'to'; e_ text := a->>'e'; ago timestamptz;
begin
  if me is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  my := case when me->>'role' = 'admin' then (select host_pid from holdem.game) when me->>'role' = 'watch' then null else me->>'pid' end;
  if my is null or not exists (select 1 from holdem.seats where pid = my) then raise exception 'Take a seat to send reactions.'; end if;
  if e_ is null or e_ <> all (array['😂','👏','🔥','😭','😡','🤡','🍅','💩','🐟','❤️','🍀','👋']) then raise exception 'Pick one of the reactions.'; end if;
  if at_ is null or not exists (select 1 from holdem.seats where pid = at_) then raise exception 'They''ve left the table.'; end if;
  if at_ <> my and (select phase from holdem.game) <> 'idle' and not exists (select 1 from holdem.seats where pid = my and in_hand and not folded) then
    raise exception 'You''re not in this pot, so you can only react over your own name.'; end if;
  perform pg_advisory_xact_lock(7301);                            -- in order, so nobody's screen skips one
  delete from holdem.react where t < clock_timestamp() - interval '1 minute';
  -- ten in any ten seconds, then you wait for the oldest to drop out
  select t into ago from holdem.react where pid = my order by id desc offset 9 limit 1;
  if ago > clock_timestamp() - interval '10 seconds' then raise exception 'Slow down. You can react again in % s.', greatest(1, ceil(10 - extract(epoch from clock_timestamp() - ago))::int); end if;
  insert into holdem.react (pid, at, e, tag) values (my, at_, e_, left(a->>'tag', 40));
  return true;
end $$;

-- Say something everyone can see. You need your own link, but not a seat, so people who are out can still talk
create or replace function public.table_chat(k text, a jsonb) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare me jsonb := holdem.who(k); my text; nm text; ago timestamptz; msg text := left(btrim(regexp_replace(coalesce(a->>'m', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 200);
begin
  if me is null then raise exception 'Open your personal link to sign in.' using errcode = '28000'; end if;
  my := case when me->>'role' = 'admin' then (select host_pid from holdem.game) when me->>'role' = 'watch' then null else me->>'pid' end;
  select name into nm from poker.players where id = my;
  if nm is null then raise exception 'You need your own link to chat.'; end if;
  if msg = '' then raise exception 'Type a message first.'; end if;
  perform pg_advisory_xact_lock(7301);
  if exists (select 1 from holdem.chat where pid = my and tag = left(a->>'tag', 40)) then return true; end if;     -- the same message sent twice
  -- five messages in any ten seconds, then you wait for the oldest of them to drop out
  select t into ago from holdem.chat where pid = my order by id desc offset 4 limit 1;
  if ago > clock_timestamp() - interval '10 seconds' then raise exception 'Slow down. You can send again in % s.', ceil(10 - extract(epoch from clock_timestamp() - ago))::int; end if;
  insert into holdem.chat (pid, name, m, tag) values (my, nm, msg, left(a->>'tag', 40));
  delete from holdem.chat where id not in (select id from holdem.chat order by id desc limit 200);
  return true;
end $$;

revoke all on all functions in schema holdem from public, anon, authenticated;
revoke all on function public.table_poll(text, bigint, bigint, text), public.table_react(text, jsonb), public.table_chat(text, jsonb), public.table_act(text, jsonb), public.table_track(text), public.table_recap(text) from public;
grant execute on function public.table_poll(text, bigint, bigint, text), public.table_react(text, jsonb), public.table_chat(text, jsonb), public.table_act(text, jsonb), public.table_track(text), public.table_recap(text) to anon, authenticated;
notify pgrst, 'reload schema';
