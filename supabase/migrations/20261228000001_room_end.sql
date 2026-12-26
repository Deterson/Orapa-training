-- v3.6 (vers la v4) : une partie en ligne peut aussi finir sans proposition. Un joueur abandonne, ou perd par
-- forfait s'il n'a pas joué pendant une semaine alors que c'était son tour.
--
-- Le forfait n'a besoin d'aucune tâche planifiée : il est prononcé dès que l'un des deux joueurs regarde la partie.

alter table public.room_games
  -- Raison d'une fin sans proposition ; null si la partie s'est finie sur une proposition.
  add column ending text check (ending in ('resigned', 'forfeit')),
  -- Dernier coup, ou début de la partie : le délai du forfait part de là.
  add column active_at timestamptz not null default now(),
  add constraint room_games_ending check (ending is null or (result is not null and result <> 'draw'));

update public.room_games g set active_at = coalesce(
  (select max(m.created_at) from public.room_moves m where m.room_id = g.room_id), g.started_at);

-- La place dont c'est le tour (null sans partie). Chaque coup noté passe le tour : la parité suffit.
create function public.seat_to_play(p_game public.room_games)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_game.first is null then null
    when (p_game.first = 'host') = (count(*) % 2 = 0) then 'host' else 'guest'
  end
  from public.room_moves m where m.room_id = p_game.room_id
$$;
revoke all on function public.seat_to_play(public.room_games) from public, anon, authenticated;

-- Prononce les forfaits dans les parties de ce joueur (qu'il en soit le vainqueur ou le perdant).
create function public.end_idle_games(p_player uuid)
returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  -- Un coup noté au même instant modifie `active_at` : la condition est alors relue, et la partie continue.
  update public.room_games g
  set result = case public.seat_to_play(g) when 'host' then 'guest' else 'host' end,
    ending = 'forfeit', ended_at = now()
  where g.result is null and g.active_at < now() - interval '7 days'
    and g.room_id in (select r.id from public.rooms r where p_player in (r.host, r.guest))
$$;
revoke all on function public.end_idle_games(uuid) from public, anon, authenticated;

-- La salle et sa partie, plateaux compris, pour un de ses deux joueurs.
create or replace function public.arbiter_room(p_player uuid, p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  room public.rooms;
  game public.room_games;
begin
  select * into room from public.rooms where code = p_code and p_player in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  perform public.end_idle_games(p_player);
  select * into game from public.room_games where room_id = room.id;
  return jsonb_build_object(
    'extensions', room.extensions,
    'seat', case when room.host = p_player then 'host' else 'guest' end,
    'boards', jsonb_build_object(
      'host', (select placements from public.room_boards where room_id = room.id and player = room.host),
      'guest', (select placements from public.room_boards where room_id = room.id and player = room.guest)
    ),
    'first', game.first,
    -- Fin sans proposition : la raison et le vainqueur. Sinon l'arbitre trouve l'issue en rejouant les coups.
    'end', case when game.ending is not null then
      jsonb_build_object('reason', game.ending, 'winner', game.result) end,
    'moves', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'seat', m.seat, 'kind', m.kind, 'target', m.target, 'guess', m.guess) order by m.n), '[]')
      from public.room_moves m where m.room_id = room.id
    )
  );
end $$;

create or replace function public.arbiter_add_move(
  p_player uuid,
  p_code text,
  p_n integer,
  p_kind text,
  p_target text,
  p_guess jsonb,
  p_answer jsonb,
  p_result text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  room public.rooms;
  game public.room_games;
begin
  select * into room from public.rooms where code = p_code and p_player in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  select * into game from public.room_games where room_id = room.id for update;
  if not found or game.result is not null
     or p_n is distinct from (select count(*) + 1 from public.room_moves where room_id = room.id) then
    raise exception 'La partie a changé' using errcode = 'PT409';
  end if;

  insert into public.room_moves (room_id, n, seat, kind, target, guess, answer)
  values (room.id, p_n, case when room.host = p_player then 'host' else 'guest' end,
    p_kind, p_target, p_guess, p_answer);
  update public.room_games
  set active_at = now(), result = p_result, ended_at = case when p_result is not null then now() end
  where room_id = room.id;
end $$;

-- Abandonne la partie, à tout moment : l'autre joueur gagne. Sans effet sur une partie déjà finie (abandon
-- envoyé deux fois, ou partie terminée entre-temps).
create function public.arbiter_resign(p_player uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  room public.rooms;
begin
  select * into room from public.rooms where code = p_code and p_player in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  perform from public.room_games where room_id = room.id for update;
  if not found then
    raise exception 'La partie n''a pas commencé' using errcode = 'PT409';
  end if;
  -- Un délai déjà dépassé l'emporte : c'est un forfait, peut-être de l'autre joueur.
  perform public.end_idle_games(p_player);
  update public.room_games
  set result = case when room.host = p_player then 'guest' else 'host' end,
    ending = 'resigned', ended_at = now()
  where room_id = room.id and result is null;
  return public.arbiter_room(p_player, p_code);
end $$;

revoke all on function public.arbiter_resign(uuid, text) from public, anon, authenticated;
grant execute on function public.arbiter_resign(uuid, text) to service_role;

-- Une fin sans coup prévient aussi les deux joueurs (un coup envoie déjà son signal).
create trigger room_game_ended after update of ending on public.room_games
  for each row when (new.ending is not null and old.ending is null)
  execute function public.room_changed();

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
    'seat', me.seat,
    'opponentJoined', case when p_room.host = p_player then p_room.guest is not null else true end,
    'opponentReady', exists (
      select 1 from public.room_boards b where b.room_id = p_room.id and b.player <> p_player
    ),
    'board', (
      select b.placements from public.room_boards b
      where b.room_id = p_room.id and b.player = p_player
    ),
    'myTurn', coalesce(game.result is null and public.seat_to_play(game) = me.seat, false),
    'result', case
      when game.result is null or game.result = 'draw' then game.result
      when game.result = me.seat then 'won'
      else 'lost'
    end
  )
  from (select case when p_room.host = p_player then 'host' else 'guest' end as seat) me
  left join public.room_games game on game.room_id = p_room.id
$$;

create or replace function public.my_rooms()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  perform public.end_idle_games(uid);
  return (
    select coalesce(jsonb_agg(public.room_view(r.room, uid) order by r.over, r.played_at desc), '[]')
    from (
      select room, game.result is not null as over,
        coalesce(game.active_at, room.created_at) as played_at
      from public.rooms room
      left join public.room_games game on game.room_id = room.id
      where uid in (room.host, room.guest)
      order by over, played_at desc
      limit 30
    ) r
  );
end $$;
