-- v3.4 (vers la v4) : temps réel. Quand une salle change, la base envoie à ses deux joueurs un signal SANS
-- CONTENU sur le canal privé `room:<code>` ; chacun relit alors ce qu'il a le droit de voir (`room_state`,
-- arbitre). Rien de la partie ne passe donc par ce canal. Il porte aussi la présence (qui est connecté).

-- Vrai si l'appelant est l'un des deux joueurs de la salle de ce canal.
create function public.is_room_player(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.rooms
    where p_topic like 'room:%' and code = substr(p_topic, 6) and (select auth.uid()) in (host, guest)
  )
$$;
revoke all on function public.is_room_player(text) from public, anon, authenticated;
grant execute on function public.is_room_player(text) to authenticated;

-- Les joueurs de la salle reçoivent les signaux et la présence ; ils n'envoient que leur présence. Un signal ne
-- peut donc venir que de la base.
create policy room_players_receive on realtime.messages
  for select to authenticated
  using (
    extension in ('broadcast', 'presence')
    and public.is_room_player((select realtime.topic()))
  );

create policy room_players_presence on realtime.messages
  for insert to authenticated
  with check (extension = 'presence' and public.is_room_player((select realtime.topic())));

create function public.room_changed() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  room_code text;
begin
  if tg_table_name = 'rooms' then
    room_code := new.code;
  else
    select code into room_code from public.rooms where id = new.room_id;
  end if;
  begin
    perform realtime.send(
      payload => '{}'::jsonb, event => 'changed', topic => 'room:' || room_code, private => true);
  exception when others then
    -- Un signal perdu n'annule jamais un coup : le site relit aussi la salle de temps en temps.
    raise warning 'Signal de salle non envoyé : %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.room_changed() from public, anon, authenticated;

create trigger room_joined after update of guest on public.rooms
  for each row execute function public.room_changed();
create trigger room_board_changed after insert on public.room_boards
  for each row execute function public.room_changed();
create trigger room_move_changed after insert on public.room_moves
  for each row execute function public.room_changed();

-- La place du joueur (`seat`) : le site s'en sert pour distinguer sa présence de celle de l'adversaire.
create or replace function public.room_view(p_room public.rooms, p_player uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'code', p_room.code,
    'extensions', p_room.extensions,
    'createdAt', p_room.created_at,
    'seat', case when p_room.host = p_player then 'host' else 'guest' end,
    'opponentJoined', case when p_room.host = p_player then p_room.guest is not null else true end,
    'opponentReady', exists (
      select 1 from public.room_boards b where b.room_id = p_room.id and b.player <> p_player
    ),
    'board', (
      select b.placements from public.room_boards b
      where b.room_id = p_room.id and b.player = p_player
    )
  )
$$;
