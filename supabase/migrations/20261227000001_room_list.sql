-- v3.5 (vers la v4) : la liste des duels en ligne dit où en est chaque partie. Une partie dure parfois des jours :
-- celles qui ne sont pas finies viennent en tête, puis les plus récemment jouées.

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
    -- Chaque coup noté passe le tour : la parité dit à qui de jouer.
    'myTurn', coalesce(
      game.result is null and (game.first = me.seat) = (moves.count % 2 = 0), false),
    'result', case
      when game.result is null or game.result = 'draw' then game.result
      when game.result = me.seat then 'won'
      else 'lost'
    end
  )
  from (select case when p_room.host = p_player then 'host' else 'guest' end as seat) me
  left join public.room_games game on game.room_id = p_room.id
  cross join lateral (
    select count(*) as count from public.room_moves m where m.room_id = p_room.id
  ) moves
$$;

create or replace function public.my_rooms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(public.room_view(r.room, (select auth.uid())) order by r.over, r.played_at desc), '[]')
  from (
    select room, game.result is not null as over,
      coalesce(
        (select max(m.created_at) from public.room_moves m where m.room_id = room.id),
        game.started_at, room.created_at
      ) as played_at
    from public.rooms room
    left join public.room_games game on game.room_id = room.id
    where (select auth.uid()) in (room.host, room.guest)
    order by over, played_at desc
    limit 30
  ) r
$$;
