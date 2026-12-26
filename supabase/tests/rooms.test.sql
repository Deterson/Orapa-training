-- Salles du duel en ligne : deux joueurs au plus, chacun dépose un plateau que l'autre ne peut pas lire.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc');

-- Un plateau de la bonne forme (`p_col` distingue ceux des joueurs) ; `p_ext` : 'd', 'n', 'dn' ou ''.
create function pg_temp.board(p_col integer, p_ext text default '') returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('gem', gem, 'col', p_col, 'row', 0,
    'orientation', jsonb_build_object('rotation', 0, 'flipped', false)))
  from unnest(
    array['red-parallelogram', 'yellow-triangle', 'blue-triangle', 'white-rhombus', 'white-triangle']
    || case when p_ext like '%d%' then array['diamond'] else array[]::text[] end
    || case when p_ext like '%n%' then array['black-body'] else array[]::text[] end
  ) gem
$$;
grant execute on function pg_temp.board(integer, text) to anon, authenticated;

create function pg_temp.code() returns text language sql as $$
  select current_setting('tt.code')
$$;
grant execute on function pg_temp.code() to anon, authenticated;

create function pg_temp.check_true(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception '% : faux', p_label; end if;
end $$;
grant execute on function pg_temp.check_true(boolean, text) to anon, authenticated;

-- Sans connexion : rien.
select tt.as_user(null);
select tt.must_fail('select public.create_room('''')', '42501', 'anon ne crée pas de salle');
select tt.must_fail('select public.join_room(''0123456789'')', '42501', 'anon ne rejoint pas');
select tt.must_fail('select public.my_rooms()', '42501', 'anon ne liste pas');
select tt.must_fail('select * from public.rooms', '42501', 'anon ne lit pas les salles');
select tt.back_to_admin();

-- A crée une salle avec le Diamant : il est seul, rien n'est validé.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.must_fail('select public.create_room(''zz'')', '23514', 'extension inconnue');
select set_config('tt.code', public.create_room('d') ->> 'code', true) <> '' as created \gset
select pg_temp.check_true(pg_temp.code() ~ '^[0-9a-f]{10}$', 'forme du code');
select pg_temp.check_true(
  public.room_state(pg_temp.code()) @>
    '{"extensions": "d", "opponentJoined": false, "opponentReady": false, "board": null}',
  'salle neuve');

-- L'hôte qui ouvre son propre lien ne prend pas la place de l'adversaire.
select pg_temp.check_true(
  public.join_room(pg_temp.code()) @> '{"opponentJoined": false}', 'hôte sur son lien');

-- Aucun accès direct aux tables, même à ses propres lignes, ni à la fonction interne.
select tt.must_fail('select * from public.rooms', '42501', 'pas de lecture directe des salles');
select tt.must_fail('select * from public.room_boards', '42501', 'pas de lecture directe des plateaux');
select tt.must_fail('delete from public.room_boards', '42501', 'pas de suppression directe');
select tt.must_fail(
  'select public.room_view(null::public.rooms, ''bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'')',
  '42501', 'room_view est interne');

-- A valide avant même l'arrivée de l'adversaire (par l'arbitre : voir arbiter.test.sql).
select tt.back_to_admin();
select public.arbiter_submit_board(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', pg_temp.code(), pg_temp.board(1, 'd')) is not null as sent \gset
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.check_true(
  public.room_state(pg_temp.code()) -> 'board' = pg_temp.board(1, 'd'), 'A relit son plateau');
select tt.back_to_admin();

-- B ne voit pas la salle avant de l'avoir rejointe, puis y entre.
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select tt.must_fail('select public.room_state(pg_temp.code())', 'PT404', 'B pas encore dans la salle');
select tt.must_fail('select public.join_room(''0000000000'')', 'PT404', 'code inconnu');
select pg_temp.check_true(
  public.join_room(pg_temp.code()) @>
    '{"extensions": "d", "opponentJoined": true, "opponentReady": true, "board": null}',
  'B sait que A a validé, sans voir son plateau');
-- Tout ce que B peut recevoir : aucune gemme de A.
select pg_temp.check_true(
  position('red-parallelogram' in public.room_state(pg_temp.code())::text) = 0
  and position('red-parallelogram' in public.my_rooms()::text) = 0,
  'le plateau de A ne fuit pas');
select tt.back_to_admin();
select public.arbiter_submit_board(
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.code(), pg_temp.board(3, 'd')) is not null as sent \gset
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select pg_temp.check_true(
  public.room_state(pg_temp.code()) -> 'board' = pg_temp.board(3, 'd'), 'B ne lit que le sien');
select tt.back_to_admin();

-- C trouve la salle complète, et ne peut pas lire son état.
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.must_fail('select public.join_room(pg_temp.code())', 'PT409', 'salle complète');
select tt.must_fail('select public.room_state(pg_temp.code())', 'PT404', 'C hors de la salle');
select pg_temp.check_true(public.my_rooms() = '[]', 'C n''a aucune salle');
select tt.back_to_admin();

-- Les deux plateaux sont validés ; chacun retrouve la salle dans sa liste.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select pg_temp.check_true(
  public.room_state(pg_temp.code()) @> '{"opponentJoined": true, "opponentReady": true}'
  and public.room_state(pg_temp.code()) -> 'board' = pg_temp.board(1, 'd'),
  'A voit que B a validé');
select tt.expect(jsonb_array_length(public.my_rooms()), 1, 'une salle dans la liste de A');

-- Vingt salles par jour au plus.
select count(public.create_room('')) as made from generate_series(1, 19) \gset
select tt.must_fail('select public.create_room('''')', 'PT429', 'vingt et unième salle');
select tt.expect(jsonb_array_length(public.my_rooms()), 20, 'toutes ses salles du jour');
select tt.back_to_admin();

-- Un compte supprimé emporte ses salles et ses plateaux.
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.delete_my_account();
select tt.back_to_admin();
select tt.expect(count(*), 0, 'plus de plateau') from public.room_boards;
select tt.expect(count(*), 19, 'seules les salles de A restent') from public.rooms;

rollback;

\echo ok : salles du duel en ligne
