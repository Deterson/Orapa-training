-- Fin d'une partie en ligne sans proposition : abandon, et forfait après une semaine sans jouer à son tour.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc');

create function pg_temp.id(p_who text) returns uuid language sql as $$
  select concat_ws('-', repeat(p_who, 8), repeat(p_who, 4), repeat(p_who, 4), repeat(p_who, 4),
    repeat(p_who, 12))::uuid
$$;

-- Une partie dont A est l'hôte et joue en premier, avec `p_moves` coups, le dernier il y a `p_idle`.
create function pg_temp.game(p_code text, p_moves integer, p_idle interval) returns void
language plpgsql as $$
declare room uuid;
begin
  insert into public.rooms (code, host, guest) values (p_code, pg_temp.id('a'), pg_temp.id('b'))
  returning id into room;
  insert into public.room_boards (room_id, player, placements)
  values (room, pg_temp.id('a'), '[1]'), (room, pg_temp.id('b'), '[2]');
  insert into public.room_games (room_id, first, active_at) values (room, 'host', now() - p_idle);
  insert into public.room_moves (room_id, n, seat, kind, target, answer)
  select room, n, case when n % 2 = 1 then 'host' else 'guest' end, 'fire', 'A', '{}'
  from generate_series(1, p_moves) n;
end $$;

create function pg_temp.same(p_got text, p_expected text, p_label text) returns void
language plpgsql as $$
begin
  if p_got is distinct from p_expected then
    raise exception '% : reçu % au lieu de %', p_label, p_got, p_expected;
  end if;
end $$;

-- « raison vainqueur » d'une partie telle que l'arbitre la lit ; vide tant qu'elle continue.
create function pg_temp.ended(p_room jsonb) returns text language sql as $$
  select concat_ws(' ', p_room #>> '{end,reason}', p_room #>> '{end,winner}')
$$;
create function pg_temp.fire(p_who text, p_code text, p_n integer) returns void language sql as $$
  select public.arbiter_add_move(pg_temp.id(p_who), p_code, p_n, 'fire', 'A', null, '{}', null)
$$;
grant execute on all functions in schema pg_temp to service_role, authenticated;

select pg_temp.game('1111111111', 1, '1 hour');
select pg_temp.game('2222222222', 1, '6 days 23 hours');
insert into public.rooms (code, host, created_at)
values ('6666666666', pg_temp.id('a'), now() - interval '30 days');

-- Un joueur n'abandonne que par l'arbitre.
select tt.as_user(pg_temp.id('a'));
select tt.must_fail(
  'select public.arbiter_resign(pg_temp.id(''b''), ''1111111111'')', '42501', 'A n''abandonne pas pour B');
select tt.must_fail('select public.end_idle_games(pg_temp.id(''a''))', '42501', 'fonction interne');
select tt.back_to_admin();

set local role service_role;
-- Abandon, même quand ce n'est pas son tour : l'autre gagne, et rien n'y change plus.
select pg_temp.same(pg_temp.ended(public.arbiter_resign(pg_temp.id('a'), '1111111111')),
  'resigned guest', 'abandon de A');
select pg_temp.same(pg_temp.ended(public.arbiter_resign(pg_temp.id('b'), '1111111111')),
  'resigned guest', 'abandon après la fin');
select tt.must_fail('select pg_temp.fire(''b'', ''1111111111'', 2)', 'PT409', 'plus de coup');
select tt.must_fail(
  'select public.arbiter_resign(pg_temp.id(''c''), ''2222222222'')', 'PT404', 'C hors de la salle');
select tt.must_fail(
  'select public.arbiter_resign(pg_temp.id(''a''), ''6666666666'')', 'PT409', 'pas encore de partie');

-- Avant la semaine, un coup repousse le délai.
select pg_temp.same(pg_temp.ended(public.arbiter_room(pg_temp.id('a'), '2222222222')), '', 'pas encore');
select pg_temp.fire('b', '2222222222', 2);
reset role;
select tt.expect(count(*), 1, 'délai repoussé') from public.room_games g
  join public.rooms r on r.id = g.room_id where r.code = '2222222222' and g.active_at = now();

-- Après : celui dont c'était le tour perd, qui que ce soit qui regarde. Chaque partie est créée juste avant,
-- car regarder une partie prononce tous les forfaits du joueur.
select pg_temp.game('3333333333', 1, '7 days 1 minute');
set local role service_role;
select pg_temp.same(pg_temp.ended(public.arbiter_room(pg_temp.id('b'), '3333333333')),
  'forfeit host', 'B n''a pas joué');
select tt.must_fail('select pg_temp.fire(''b'', ''3333333333'', 2)', 'PT409', 'trop tard pour jouer');
reset role;
select pg_temp.game('4444444444', 2, '8 days');
set local role service_role;
select pg_temp.same(pg_temp.ended(public.arbiter_resign(pg_temp.id('b'), '4444444444')),
  'forfeit guest', 'A n''a pas joué : l''abandon de B arrive trop tard');
reset role;
-- Chaque fin prévient les deux joueurs une fois (en plus de l'arrivée des deux plateaux et des coups).
select tt.expect(count(*), 4, 'abandon : 2 plateaux, 1 coup, 1 fin') from realtime.messages
  where topic = 'room:1111111111' and payload = '{}';
select tt.expect(count(*), 4, 'forfait : 2 plateaux, 1 coup, 1 fin') from realtime.messages
  where topic = 'room:3333333333' and payload = '{}';

-- La liste prononce aussi les forfaits, et une salle sans partie n'en a pas.
select pg_temp.game('5555555555', 1, '8 days');
select pg_temp.game('7777777777', 0, '9 days');
create function pg_temp.list(p_who text) returns text language plpgsql as $$
declare listed text;
begin
  perform tt.as_user(pg_temp.id(p_who));
  select string_agg(left(item ->> 'code', 1) || ':' || (item ->> 'myTurn') || ':'
    || coalesce(item ->> 'result', '-'), ' ' order by item ->> 'code')
  into listed from jsonb_array_elements(public.my_rooms()) item;
  perform tt.back_to_admin();
  return listed;
end $$;
select pg_temp.same(pg_temp.list('b'),
  '1:false:won 2:false:- 3:false:lost 4:false:won 5:false:lost 7:false:won', 'liste de B');
select pg_temp.same(pg_temp.list('a'),
  '1:false:lost 2:true:- 3:false:won 4:false:lost 5:false:won 6:false:- 7:false:lost', 'liste de A');

-- Une salle rejointe mais sans partie : à personne de jouer.
insert into public.rooms (code, host, guest) values ('8888888888', pg_temp.id('c'), pg_temp.id('b'));
select tt.as_user(pg_temp.id('b'));
select pg_temp.same(public.room_state('8888888888') ->> 'myTurn', 'false', 'pas de partie, pas de tour');
select tt.back_to_admin();

rollback;

\echo ok : abandon et forfait
