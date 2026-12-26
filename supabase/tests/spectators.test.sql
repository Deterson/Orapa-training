-- Spectateurs : qui a le lien regarde la salle sans y entrer, lit les feuilles par l'arbitre, et ne peut rien y
-- écrire. Le curseur ne passe qu'entre les deux joueurs.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc');

create function pg_temp.look(p_field text) returns text language sql as $$
  select public.look_room(current_setting('tt.code')) ->> p_field
$$;
create function pg_temp.watched(p_path text[]) returns jsonb language sql as $$
  select public.arbiter_watch('cccccccc-cccc-cccc-cccc-cccccccccccc', current_setting('tt.code')) #> p_path
$$;

-- Regarder n'occupe pas la place.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select set_config('tt.code', public.create_room('n') ->> 'code', true) <> '' as created \gset
select tt.expect((pg_temp.look('seat') = 'host')::int, 1, 'l''hôte a sa place');
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.expect((pg_temp.look('seat') is null)::int, 1, 'C n''a pas de place');
select tt.expect((pg_temp.look('free'))::boolean::int, 1, 'place libre');
select tt.expect((pg_temp.look('extensions') = 'n')::int, 1, 'extensions');
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.join_room(current_setting('tt.code')) ->> 'seat' as seat \gset
select tt.expect((pg_temp.look('seat') = 'guest')::int, 1, 'B a rejoint');
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.expect((pg_temp.look('free'))::boolean::int, 0, 'place prise');
select tt.must_fail($q$select public.look_room('0000000000')$q$, 'PT404', 'salle inconnue');
select tt.as_user(null);
select tt.must_fail($q$select public.look_room(current_setting('tt.code'))$q$, '42501', 'sans jeton');
select tt.back_to_admin();

-- Avant la partie, une feuille n'est pas gardée.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select public.save_sheet(current_setting('tt.code'), '{"marks": {}, "strokes": []}');
select tt.back_to_admin();
select tt.expect(count(*), 0, 'pas de feuille avant la partie') from public.room_sheets;

select public.arbiter_submit_board('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', current_setting('tt.code'), '[1]') is null as b \gset
select tt.expect((pg_temp.watched('{first}') = 'null')::int, 1, 'partie pas commencée');
select public.arbiter_submit_board('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', current_setting('tt.code'), '[2]') is null as b \gset

-- Chacun écrit sa feuille ; une seule est gardée par joueur, et un signal `sheet` part à chaque fois.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select public.save_sheet(current_setting('tt.code'), '{"marks": {"A1": "empty"}, "strokes": []}');
select public.save_sheet(current_setting('tt.code'), '{"marks": {"B2": "empty"}, "strokes": []}');
select tt.must_fail(
  $q$select public.save_sheet(current_setting('tt.code'), jsonb_build_object('x', repeat('a', 100001)))$q$,
  '23514', 'feuille trop lourde');
select tt.must_fail(
  $q$select public.save_sheet(current_setting('tt.code'), '[]')$q$, '23514', 'pas une feuille');
select tt.must_fail('select * from public.room_sheets', '42501', 'table fermée');
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.must_fail(
  $q$select public.save_sheet(current_setting('tt.code'), '{}')$q$, 'PT404', 'C n''écrit pas de feuille');
select tt.must_fail(
  $q$select public.arbiter_watch(auth.uid(), current_setting('tt.code'))$q$, '42501', 'arbitre seulement');
select tt.back_to_admin();
select tt.expect(count(*), 2, 'signaux de feuille') from realtime.messages where event = 'sheet';

-- L'arbitre lit la salle pour C : feuilles et coups, sans place. Pour un joueur, la même chose avec sa place.
select tt.expect((pg_temp.watched('{sheets,host,marks,B2}') = '"empty"')::int, 1, 'feuille de A');
select tt.expect((pg_temp.watched('{sheets,guest}') = 'null')::int, 1, 'B n''a rien noté');
select tt.expect((pg_temp.watched('{seat}') is null)::int, 1, 'pas de place');
select tt.expect((pg_temp.watched('{boards,guest}') = '[2]')::int, 1, 'plateaux pour l''arbitre');
select tt.expect((public.arbiter_room('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', current_setting('tt.code'))
  ->> 'seat' = 'guest')::int, 1, 'place de B');
select tt.must_fail(
  $q$select public.arbiter_room('cccccccc-cccc-cccc-cccc-cccccccccccc', current_setting('tt.code'))$q$,
  'PT404', 'C ne joue pas');

-- Un forfait se voit aussi en regardant ; la feuille ne bouge plus ensuite.
update public.room_games set active_at = now() - interval '8 days';
select tt.expect((pg_temp.watched('{end,reason}') = '"forfeit"')::int, 1, 'forfait');
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.save_sheet(current_setting('tt.code'), '{}');
select tt.back_to_admin();
select tt.expect(count(*), 1, 'partie finie') from public.room_sheets;

-- Curseur : les deux joueurs seulement, sur leur canal.
select set_config('realtime.topic', 'aim:' || current_setting('tt.code'), true) <> '' as topic \gset
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
insert into realtime.messages (topic, extension, event)
  values (current_setting('realtime.topic'), 'broadcast', 'aim');
select tt.must_fail(
  $q$insert into realtime.messages (topic, extension) values (current_setting('realtime.topic'), 'presence')$q$,
  '42501', 'pas de présence sur ce canal');
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.expect(count(*), 0, 'C ne voit pas le curseur') from realtime.messages;
select tt.must_fail(
  $q$insert into realtime.messages (topic, extension) values (current_setting('realtime.topic'), 'broadcast')$q$,
  '42501', 'C n''envoie pas de curseur');
select tt.back_to_admin();

rollback;

\echo ok : spectateurs, feuilles et curseur
