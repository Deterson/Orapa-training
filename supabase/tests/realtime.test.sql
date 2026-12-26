-- Temps réel : la base prévient qu'une salle a changé, sans rien dire de la partie. Qui a le lien écoute le canal
-- (joueurs, spectateurs) ; un joueur n'y envoie que sa présence, un spectateur rien.

begin;

insert into auth.users (id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc');

create function pg_temp.board(p_who uuid, p_board jsonb) returns void language sql as $$
  select public.arbiter_submit_board(p_who, current_setting('tt.code'), p_board)
$$;

-- A crée une salle : personne à prévenir. B la rejoint : un signal ; il revient sur le lien : rien de plus.
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select set_config('tt.code', public.create_room('') ->> 'code', true) <> '' as created \gset
select tt.back_to_admin();
select tt.expect(count(*), 0, 'salle créée') from realtime.messages;
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.join_room(current_setting('tt.code')) ->> 'seat' as seat \gset
select public.join_room(current_setting('tt.code')) ->> 'seat' as seat \gset
select tt.back_to_admin();
select tt.expect(count(*), 1, 'arrivée de B') from realtime.messages;

-- Un signal par plateau et par coup.
select pg_temp.board('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '[1]');
select pg_temp.board('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '[2]');
select tt.expect(count(*), 3, 'plateaux') from realtime.messages;
select public.arbiter_add_move('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', current_setting('tt.code'), 1,
  'fire', 'A', null, '{"exit": "F", "color": "red"}', null);
select tt.expect(count(*), 4, 'coup') from realtime.messages;

-- Tous sur le canal privé de la salle, et vides.
select tt.expect(count(*), 4, 'signaux vides sur le bon canal') from realtime.messages
  where topic = 'room:' || current_setting('tt.code') and private and extension = 'broadcast'
    and event = 'changed' and payload = '{}';

-- Les joueurs et C, qui a le lien, écoutent ce canal ; pas un canal inconnu.
select set_config('realtime.topic', 'room:' || current_setting('tt.code'), true) <> '' as topic \gset
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.expect(count(*), 4, 'A écoute') from realtime.messages;
select tt.as_user('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select tt.expect(count(*), 4, 'B écoute') from realtime.messages;
insert into realtime.messages (topic, extension) values (current_setting('realtime.topic'), 'presence');
select tt.must_fail(
  $q$insert into realtime.messages (topic, extension, event)
     values (current_setting('realtime.topic'), 'broadcast', 'changed')$q$,
  '42501', 'B n''envoie pas de signal');
select tt.as_user('cccccccc-cccc-cccc-cccc-cccccccccccc');
select tt.expect(count(*), 5, 'C écoute') from realtime.messages;
select tt.must_fail(
  $q$insert into realtime.messages (topic, extension, event)
     values (current_setting('realtime.topic'), 'broadcast', 'changed')$q$,
  '42501', 'C n''envoie pas de signal');
select tt.must_fail(
  $q$insert into realtime.messages (topic, extension) values (current_setting('realtime.topic'), 'presence')$q$,
  '42501', 'C n''annonce pas sa présence');
select tt.back_to_admin();
select set_config('realtime.topic', current_setting('tt.code'), true) <> '' as topic \gset
select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select tt.expect(count(*), 0, 'un autre canal') from realtime.messages;
select tt.back_to_admin();

-- Une panne de l'envoi n'annule pas le coup.
alter function realtime.send(jsonb, text, text, boolean) rename to send_away;
select public.arbiter_add_move('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', current_setting('tt.code'), 2,
  'fire', 'B', null, '{"exit": "F", "color": "red"}', null);
select tt.expect(count(*), 2, 'coup noté sans signal') from public.room_moves;

rollback;

\echo ok : temps réel du duel en ligne
