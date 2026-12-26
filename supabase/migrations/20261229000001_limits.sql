-- v3.7 (vers la v4) : exploitation du duel en ligne. Le nombre d'appels par joueur est limité, et une salle sans
-- activité depuis un an est supprimée avec ses plateaux et ses coups.

-- ---------- Limite d'appels ----------

-- Appels du joueur dans la minute en cours : une ligne par joueur, réutilisée.
create table public.player_calls (
  player uuid primary key references auth.users (id) on delete cascade,
  since timestamptz not null default now(),
  calls integer not null default 1
);
alter table public.player_calls enable row level security;
alter table public.player_calls force row level security;
revoke all on public.player_calls from public, anon, authenticated;

-- Compte un appel et refuse au-delà de 120 par minute. Le site en fait au plus une vingtaine par onglet, quand le
-- temps réel est coupé.
create function public.count_call(p_player uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  insert into public.player_calls as c (player) values (p_player)
  on conflict (player) do update set
    calls = case when c.since < now() - interval '1 minute' then 1 else c.calls + 1 end,
    since = case when c.since < now() - interval '1 minute' then now() else c.since end
  returning c.calls into n;
  if n > 120 then
    raise exception 'Trop d''appels' using errcode = 'PT429';
  end if;
end $$;
revoke all on function public.count_call(uuid) from public, anon, authenticated;

create or replace function public.create_room(p_extensions text default '')
returns jsonb
language plpgsql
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
  if (select count(*) from public.rooms
      where host = uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Trop de salles créées' using errcode = 'PT429';
  end if;
  insert into public.rooms (code, extensions, host)
  values (left(replace(gen_random_uuid()::text, '-', ''), 10), coalesce(p_extensions, ''), uid)
  returning * into room;
  return public.room_view(room, uid);
end $$;

create or replace function public.join_room(p_code text)
returns jsonb
language plpgsql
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
  -- Verrou : si deux joueurs arrivent en même temps, un seul prend la place.
  select * into room from public.rooms where code = p_code for update;
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  if uid <> room.host and room.guest is null then
    update public.rooms set guest = uid where id = room.id returning * into room;
  end if;
  if uid <> room.host and uid <> room.guest then
    raise exception 'Salle complète' using errcode = 'PT409';
  end if;
  return public.room_view(room, uid);
end $$;

create or replace function public.room_state(p_code text)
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
  select * into room from public.rooms where code = p_code and uid in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  return public.room_view(room, uid);
end $$;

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
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  perform public.count_call(uid);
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

-- Toute demande faite à l'arbitre commence ou finit par cette lecture : c'est ici qu'il compte les appels.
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
  perform public.count_call(p_player);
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

-- ---------- Suppression après un an ----------

create index rooms_created_idx on public.rooms (created_at);

create function public.delete_old_rooms()
returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  -- Plateaux, partie et coups partent en cascade.
  delete from public.rooms r
  where r.created_at < now() - interval '1 year'
    and not exists (
      select 1 from public.room_boards b
      where b.room_id = r.id and b.created_at >= now() - interval '1 year')
    and not exists (
      select 1 from public.room_games g
      where g.room_id = r.id and greatest(g.active_at, g.ended_at) >= now() - interval '1 year')
$$;
revoke all on function public.delete_old_rooms() from public, anon, authenticated;

-- Le workflow planifié (`.github/workflows/keepalive.yml`) l'appelle tous les trois jours : il fait aussi le ménage.
create or replace function public.keepalive()
returns void
language sql
security definer
set search_path = ''
as $$
  select public.delete_old_rooms();
  insert into public.keepalive (id, pinged_at) values (true, now())
  on conflict (id) do update set pinged_at = excluded.pinged_at
$$;
