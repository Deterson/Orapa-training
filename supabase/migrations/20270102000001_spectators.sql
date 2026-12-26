-- v4.1 : spectateurs, feuilles des joueurs et curseur de l'adversaire. Quiconque a le lien d'une salle peut la
-- regarder sans y entrer : les questions, leurs réponses et les notes des deux joueurs, jamais leurs gemmes avant
-- la fin.

-- ---------- Regarder une salle sans y entrer ----------

-- Où en est la salle, pour quelqu'un qui a le lien. `seat` : sa place, null s'il n'y joue pas.
create function public.look_room(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  room public.rooms;
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  perform public.count_call(uid);
  select * into room from public.rooms where code = p_code;
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  return jsonb_build_object(
    'code', room.code,
    'extensions', room.extensions,
    'seat', case uid when room.host then 'host' when room.guest then 'guest' end,
    'free', room.guest is null,
    'hostReady', exists (
      select 1 from public.room_boards b where b.room_id = room.id and b.player = room.host),
    'guestReady', exists (
      select 1 from public.room_boards b where b.room_id = room.id and b.player = room.guest)
  );
end $$;
revoke all on function public.look_room(text) from public, anon, authenticated;
grant execute on function public.look_room(text) to authenticated;

-- ---------- Feuilles ----------

-- Les notes d'un joueur, pour les spectateurs. Le joueur garde les siennes dans son navigateur.
create table public.room_sheets (
  room_id uuid not null references public.rooms (id) on delete cascade,
  player uuid not null references auth.users (id) on delete cascade,
  notes jsonb not null check (jsonb_typeof(notes) = 'object' and octet_length(notes::text) <= 100000),
  primary key (room_id, player)
);
alter table public.room_sheets enable row level security;
alter table public.room_sheets force row level security;
revoke all on public.room_sheets from public, anon, authenticated;

-- Enregistre les notes de l'appelant pendant la partie, et prévient les spectateurs. Sans effet hors d'une partie en
-- cours.
create function public.save_sheet(p_code text, p_notes jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  room public.rooms;
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  perform public.count_call(uid);
  select * into room from public.rooms where code = p_code and uid in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  if not exists (select 1 from public.room_games g where g.room_id = room.id and g.result is null) then
    return;
  end if;
  insert into public.room_sheets (room_id, player, notes) values (room.id, uid, p_notes)
  on conflict (room_id, player) do update set notes = excluded.notes;
  begin
    perform realtime.send(
      payload => '{}'::jsonb, event => 'sheet', topic => 'room:' || room.code, private => true);
  exception when others then
    raise warning 'Signal de feuille non envoyé : %', sqlerrm;
  end;
end $$;
revoke all on function public.save_sheet(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_sheet(text, jsonb) to authenticated;

-- ---------- Lecture par l'arbitre ----------

-- La salle et sa partie, plateaux compris : pour l'arbitre seulement.
create function public.room_record(p_room public.rooms)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'extensions', p_room.extensions,
    'boards', jsonb_build_object(
      'host', (select placements from public.room_boards
        where room_id = p_room.id and player = p_room.host),
      'guest', (select placements from public.room_boards
        where room_id = p_room.id and player = p_room.guest)
    ),
    'first', (select g.first from public.room_games g where g.room_id = p_room.id),
    -- Fin sans proposition : la raison et le vainqueur. Sinon l'arbitre trouve l'issue en rejouant les coups.
    'end', (
      select jsonb_build_object('reason', g.ending, 'winner', g.result)
      from public.room_games g where g.room_id = p_room.id and g.ending is not null
    ),
    'moves', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'seat', m.seat, 'kind', m.kind, 'target', m.target, 'guess', m.guess) order by m.n), '[]')
      from public.room_moves m where m.room_id = p_room.id
    )
  )
$$;
revoke all on function public.room_record(public.rooms) from public, anon, authenticated;

create or replace function public.arbiter_room(p_player uuid, p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  room public.rooms;
begin
  perform public.count_call(p_player);
  select * into room from public.rooms where code = p_code and p_player in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  perform public.end_idle_games(p_player);
  return public.room_record(room)
    || jsonb_build_object('seat', case when room.host = p_player then 'host' else 'guest' end);
end $$;

-- La même salle pour un spectateur, avec les notes des joueurs. L'arbitre n'en montre les plateaux qu'à la fin.
create function public.arbiter_watch(p_player uuid, p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  room public.rooms;
begin
  perform public.count_call(p_player);
  select * into room from public.rooms where code = p_code;
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  perform public.end_idle_games(room.host);
  return public.room_record(room) || jsonb_build_object('sheets', jsonb_build_object(
    'host', (select notes from public.room_sheets where room_id = room.id and player = room.host),
    'guest', (select notes from public.room_sheets where room_id = room.id and player = room.guest)
  ));
end $$;
revoke all on function public.arbiter_watch(uuid, text) from public, anon, authenticated;
grant execute on function public.arbiter_watch(uuid, text) to service_role;

-- ---------- Temps réel ----------

-- Canal `room:<code>` : la base y annonce les changements (sans contenu). Qui a le lien peut l'écouter ; seuls les
-- joueurs y annoncent leur présence (politique `room_players_presence`, inchangée).
create function public.is_room(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.rooms where p_topic like 'room:%' and code = substr(p_topic, 6)
  )
$$;
revoke all on function public.is_room(text) from public, anon, authenticated;
grant execute on function public.is_room(text) to authenticated;

drop policy room_players_receive on realtime.messages;
create policy room_receive on realtime.messages
  for select to authenticated
  using (extension in ('broadcast', 'presence') and public.is_room((select realtime.topic())));

-- Canal `aim:<code>` : les deux joueurs s'y montrent la case qu'ils visent, directement d'un navigateur à l'autre.
-- Canal à part : un joueur ne peut toujours pas envoyer de faux signal sur celui de la salle.
create function public.is_aim_player(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_topic like 'aim:%' and public.is_room_player('room:' || substr(p_topic, 5))
$$;
revoke all on function public.is_aim_player(text) from public, anon, authenticated;
grant execute on function public.is_aim_player(text) to authenticated;

create policy aim_players_receive on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and public.is_aim_player((select realtime.topic())));
create policy aim_players_send on realtime.messages
  for insert to authenticated
  with check (extension = 'broadcast' and public.is_aim_player((select realtime.topic())));
