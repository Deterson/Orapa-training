-- Limite d'appels par joueur, et suppression des salles après un an sans activité.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- Appelle `p_sql` `p_times` fois.
create function pg_temp.times(p_times integer, p_sql text) returns void language plpgsql as $$
begin
  for i in 1..p_times loop execute p_sql; end loop;
end $$;
grant execute on function pg_temp.times(integer, text) to authenticated, service_role;

-- Toutes les fonctions du joueur comptent ensemble, celles de l'arbitre comprises.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select set_config('tt.code', public.create_room('') ->> 'code', true) <> '' as created \gset
select tt.must_fail('select * from public.player_calls', '42501', 'compteur sans accès direct');
select tt.must_fail(
  'select public.count_call(''bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'')', '42501', 'fonction interne');
select pg_temp.times(39, 'select public.join_room(current_setting(''tt.code''))');
select pg_temp.times(40, 'select public.room_state(current_setting(''tt.code''))');
select pg_temp.times(20, 'select public.my_rooms()');
select tt.back_to_admin();
set local role service_role;
select pg_temp.times(20,
  'select public.arbiter_room(''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'', current_setting(''tt.code''))');
select tt.must_fail(
  'select public.arbiter_room(''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'', current_setting(''tt.code''))',
  'PT429', 'arbitre au-delà de 120');
reset role;
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.must_fail('select public.create_room('''')', 'PT429', 'création');
select tt.must_fail('select public.join_room(current_setting(''tt.code''))', 'PT429', 'arrivée');
select tt.must_fail('select public.room_state(current_setting(''tt.code''))', 'PT429', 'lecture');
select tt.must_fail('select public.my_rooms()', 'PT429', 'liste');
-- Un autre joueur n'est pas gêné.
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select tt.expect(jsonb_array_length(public.my_rooms()), 0, 'B joue normalement');
select tt.back_to_admin();

-- Une minute plus tard, le compte repart de zéro.
update public.player_calls set since = now() - interval '61 seconds';
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.expect(jsonb_array_length(public.my_rooms()), 1, 'A rejoue');
select tt.back_to_admin();
select tt.expect(calls, 1, 'compte reparti') from public.player_calls
  where player = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- Des salles créées il y a `p_age`, avec éventuellement un plateau et une partie plus récents.
delete from public.rooms;
create function pg_temp.old(p_code text, p_age interval, p_board interval, p_move interval) returns void
language plpgsql as $$
declare room uuid;
begin
  insert into public.rooms (code, host, guest, created_at)
  values (p_code, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    now() - p_age) returning id into room;
  if p_board is not null then
    insert into public.room_boards (room_id, player, placements, created_at)
    values (room, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '[1]', now() - p_board);
  end if;
  if p_move is not null then
    insert into public.room_games (room_id, first, active_at) values (room, 'host', now() - p_move);
    insert into public.room_moves (room_id, n, seat, kind, target, answer)
    values (room, 1, 'host', 'fire', 'A', '{}');
  end if;
end $$;
select pg_temp.old('0000000001', '13 months', null, null);
select pg_temp.old('0000000002', '3 years', '3 years', '13 months');
select pg_temp.old('0000000003', '11 months', null, null);
select pg_temp.old('0000000004', '13 months', '11 months', null);
select pg_temp.old('0000000005', '3 years', '3 years', '11 months');

select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.must_fail('select public.delete_old_rooms()', '42501', 'ménage interne');
select tt.back_to_admin();
select tt.as_user(null);
select public.keepalive();
select tt.back_to_admin();
do $$
declare kept text;
begin
  select string_agg(right(code, 1), '' order by code) into kept from public.rooms;
  if kept is distinct from '345' then raise exception 'salles gardées : %', kept; end if;
end $$;
select tt.expect(count(*), 1, 'coups supprimés avec leur salle') from public.room_moves;
select tt.expect(count(*), 2, 'plateaux aussi') from public.room_boards;

-- Un compte supprimé emporte son compteur.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select public.delete_my_account();
select tt.back_to_admin();
select tt.expect(count(*), 1, 'compteur supprimé') from public.player_calls;

rollback;

\echo ok : limites du duel en ligne
