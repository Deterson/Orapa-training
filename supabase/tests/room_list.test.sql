-- La liste des duels en ligne : à qui de jouer, l'issue pour chacun, les parties en cours d'abord.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

create function pg_temp.id(p_who text) returns uuid language sql as $$
  select (case p_who when 'a' then 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    else 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' end)::uuid
$$;

-- Une salle dont A est l'hôte et joue en premier, commencée il y a `p_age`, avec `p_moves` coups.
create function pg_temp.game(p_code text, p_age interval, p_moves integer, p_result text default null)
returns void language plpgsql as $$
declare room uuid;
begin
  insert into public.rooms (code, host, guest, created_at)
  values (p_code, pg_temp.id('a'), pg_temp.id('b'), now() - p_age) returning id into room;
  insert into public.room_games (room_id, first, result, started_at, active_at, ended_at)
  values (room, 'host', p_result, now() - p_age, now() - p_age, case when p_result is not null then now() end);
  insert into public.room_moves (room_id, n, seat, kind, target, answer, created_at)
  select room, n, case when n % 2 = 1 then 'host' else 'guest' end, 'fire', 'A', '{}', now() - p_age
  from generate_series(1, p_moves) n;
end $$;

-- Ce que voit un joueur : code, « à moi », issue, dans l'ordre de la liste.
create function pg_temp.list(p_who text) returns text language plpgsql as $$
declare listed text;
begin
  perform tt.as_user(pg_temp.id(p_who));
  select string_agg(left(item ->> 'code', 1) || ':' || (item ->> 'myTurn') || ':'
    || coalesce(item ->> 'result', '-'), ' ' order by position)
  into listed from jsonb_array_elements(public.my_rooms()) with ordinality list(item, position);
  perform tt.back_to_admin();
  return listed;
end $$;

create function pg_temp.same(p_got text, p_expected text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_expected then raise exception 'reçu % au lieu de %', p_got, p_expected; end if;
end $$;

select pg_temp.game('1111111111', '1 hour', 3, 'host');
select pg_temp.game('2222222222', '3 days', 2);
select pg_temp.game('3333333333', '2 days', 1);
select pg_temp.game('4444444444', '2 hours', 3, 'draw');
insert into public.rooms (code, host, created_at)
values ('5555555555', pg_temp.id('a'), now() - interval '4 days');

select pg_temp.same(pg_temp.list('a'), '3:false:- 2:true:- 5:false:- 1:false:won 4:false:draw');
select pg_temp.same(pg_temp.list('b'), '3:true:- 2:false:- 1:false:lost 4:false:draw');

-- Au plus trente, sans jamais cacher une partie en cours derrière des parties finies.
select pg_temp.game(lpad(n::text, 10, 'f'), '1 minute', 1, 'host') from generate_series(1, 40) n;
select tt.as_user(pg_temp.id('b'));
select tt.expect(jsonb_array_length(public.my_rooms()), 30, 'liste limitée');
select tt.expect(count(*), 2, 'parties en cours en tête')
  from jsonb_array_elements(jsonb_path_query_array(public.my_rooms(), '$[0 to 1]')) item
  where item -> 'result' = 'null';
select tt.back_to_admin();

rollback;

\echo ok : liste des duels en ligne
