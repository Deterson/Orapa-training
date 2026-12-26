-- La partie en ligne : seule la clé du serveur appelle l'arbitre ; plateaux et coups ne se lisent pas autrement.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc');

create function pg_temp.check_true(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception '% : faux', p_label; end if;
end $$;
grant execute on function pg_temp.check_true(boolean, text) to authenticated, service_role;

-- Raccourcis : les joueurs A, B, C, et l'arbitre appelé pour eux sur la salle du test.
create function pg_temp.id(p_who text) returns uuid language sql as $$
  select concat_ws('-', repeat(p_who, 8), repeat(p_who, 4), repeat(p_who, 4), repeat(p_who, 4),
    repeat(p_who, 12))::uuid
$$;
create function pg_temp.room(p_who text) returns jsonb language sql as $$
  select public.arbiter_room(pg_temp.id(p_who), current_setting('tt.code'))
$$;
create function pg_temp.board(p_who text, p_board jsonb) returns jsonb language sql as $$
  select public.arbiter_submit_board(pg_temp.id(p_who), current_setting('tt.code'), p_board)
$$;
create function pg_temp.fire(p_who text, p_n integer, p_target text) returns void language sql as $$
  select public.arbiter_add_move(pg_temp.id(p_who), current_setting('tt.code'), p_n, 'fire', p_target,
    null, '{"exit": "F", "color": "red"}', null)
$$;
create function pg_temp.propose(p_who text, p_n integer, p_result text) returns void language sql as $$
  select public.arbiter_add_move(pg_temp.id(p_who), current_setting('tt.code'), p_n, 'propose', null,
    '[{"gem": "x"}]', '{"correct": true}', p_result)
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- A crée la salle, B la rejoint.
select tt.as_user(pg_temp.id('a'));
select set_config('tt.code', public.create_room('') ->> 'code', true) <> '' as created \gset

-- Un joueur n'appelle jamais les fonctions de l'arbitre, même pour lui-même, et ne lit pas ses tables.
select tt.must_fail('select pg_temp.room(''a'')', '42501', 'A ne lit pas la salle comme l''arbitre');
select tt.must_fail('select pg_temp.board(''a'', ''[]'')', '42501', 'A ne dépose pas sans l''arbitre');
select tt.must_fail('select pg_temp.fire(''a'', 1, ''A'')', '42501', 'A ne note pas de coup');
select tt.must_fail('select * from public.room_games', '42501', 'pas de lecture des parties');
select tt.must_fail('select * from public.room_moves', '42501', 'pas de lecture des coups');
select tt.back_to_admin();
select tt.as_user(null);
select tt.must_fail(
  'select public.arbiter_room(''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'', ''0123456789'')',
  '42501', 'sans connexion non plus');
select tt.back_to_admin();

-- Désormais, tout passe par la clé du serveur.
set local role service_role;
select tt.must_fail('select pg_temp.room(''b'')', 'PT404', 'B pas encore dans la salle');
select tt.must_fail('select pg_temp.board(''b'', ''[2]'')', 'PT404', 'B ne dépose rien avant');
select pg_temp.check_true(
  pg_temp.room('a') @> '{"seat": "host", "boards": {"host": null, "guest": null}, "first": null, "moves": []}',
  'salle neuve');

-- Un seul plateau : la partie n'a pas commencé. Le même plateau renvoyé passe, un autre non.
select pg_temp.check_true(pg_temp.board('a', '[1]') -> 'first' = 'null', 'pas encore de partie');
select pg_temp.check_true(pg_temp.board('a', '[1]') is not null, 'même plateau');
select tt.must_fail('select pg_temp.board(''a'', ''[3]'')', 'PT409', 'un plateau validé ne change plus');
select tt.must_fail('select pg_temp.fire(''a'', 1, ''A'')', 'PT409', 'pas de coup avant le début');
reset role;

select tt.as_user(pg_temp.id('b'));
select public.join_room(current_setting('tt.code')) is not null as joined \gset
select tt.back_to_admin();

set local role service_role;
select tt.must_fail(
  $q$select pg_temp.board('b', jsonb_build_array(repeat('x', 5000)))$q$, '23514', 'plateau trop gros');
-- Le second plateau ouvre la partie ; le renvoyer ne la recommence pas.
select pg_temp.check_true(
  pg_temp.board('b', '[2]') @> '{"seat": "guest", "boards": {"host": [1], "guest": [2]}}',
  'les deux plateaux');
select pg_temp.check_true(pg_temp.room('b') ->> 'first' in ('host', 'guest'), 'la partie commence');
select pg_temp.check_true(pg_temp.board('b', '[2]') = pg_temp.room('b'), 'même partie');

-- Les coups se suivent sans trou ni doublon.
select tt.must_fail('select pg_temp.fire(''a'', 2, ''A'')', 'PT409', 'trou dans les coups');
select pg_temp.fire('a', 1, 'A');
select tt.must_fail('select pg_temp.fire(''b'', 1, ''B'')', 'PT409', 'place déjà prise');
select tt.must_fail('select pg_temp.fire(''c'', 2, ''B'')', 'PT404', 'C hors de la salle');
select tt.must_fail('select pg_temp.fire(''b'', 2, ''<b>'')', '23514', 'repère mal formé');
select pg_temp.fire('b', 2, 'E4');
select pg_temp.check_true(
  pg_temp.room('a') -> 'moves' @> '[{"seat": "host", "target": "A"}, {"seat": "guest", "target": "E4"}]'
  and pg_temp.room('a') #>> '{moves,1,target}' = 'E4',
  'coups dans l''ordre');

-- Le dernier coup termine la partie : plus rien ne s'y ajoute.
select pg_temp.propose('a', 3, 'host');
select tt.must_fail('select pg_temp.fire(''b'', 4, ''C'')', 'PT409', 'partie finie');
reset role;
select tt.expect(count(*), 1, 'une partie finie') from public.room_games
  where result = 'host' and ended_at is not null;

-- Un compte supprimé emporte la partie et ses coups.
select tt.as_user(pg_temp.id('b'));
select public.delete_my_account();
select tt.back_to_admin();
select tt.expect(count(*), 0, 'plus de coup') from public.room_moves;

rollback;

\echo ok : arbitre du duel en ligne
