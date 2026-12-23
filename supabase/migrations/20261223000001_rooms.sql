-- v3.2 (vers la v4) : salles du duel en ligne. Deux joueurs (compte Google ou jeton anonyme de Supabase,
-- tous deux de rôle `authenticated`) se retrouvent par un code et y déposent chacun leur plateau.
--
-- Aucun accès direct aux tables : tout passe par les fonctions ci-dessous, qui ne montrent à un joueur
-- que son propre plateau. De l'adversaire, il sait seulement s'il est là et s'il a validé.
-- La base vérifie la forme d'un plateau ; les règles de placement (a à e) sont du ressort de l'arbitre
-- (étape v3.3), avec le code de `src/game/`.
--
-- Erreurs : codes `PTxyz`, que PostgREST rend en statut HTTP xyz.

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  -- Code du lien d'invitation : 40 bits tirés au hasard.
  code text not null unique check (code ~ '^[0-9a-f]{10}$'),
  extensions text not null default '' check (extensions in ('', 'd', 'n', 'dn')),
  host uuid not null references auth.users (id) on delete cascade,
  guest uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint rooms_two_players check (guest is distinct from host)
);

create index rooms_host_idx on public.rooms (host, created_at desc);
create index rooms_guest_idx on public.rooms (guest, created_at desc);

create table public.room_boards (
  room_id uuid not null references public.rooms (id) on delete cascade,
  player uuid not null references auth.users (id) on delete cascade,
  placements jsonb not null check (
    jsonb_typeof(placements) = 'array' and octet_length(placements::text) <= 4000
  ),
  created_at timestamptz not null default now(),
  primary key (room_id, player)
);

create index room_boards_player_idx on public.room_boards (player);

alter table public.rooms enable row level security;
alter table public.rooms force row level security;
alter table public.room_boards enable row level security;
alter table public.room_boards force row level security;
revoke all on public.rooms, public.room_boards from public, anon, authenticated;

-- La salle telle que ce joueur a le droit de la voir. Interne : appelée par les fonctions ci-dessous.
create function public.room_view(p_room public.rooms, p_player uuid)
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
revoke all on function public.room_view(public.rooms, uuid) from public, anon, authenticated;

create function public.create_room(p_extensions text default '')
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
  if (select count(*) from public.rooms
      where host = uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Trop de salles créées' using errcode = 'PT429';
  end if;
  insert into public.rooms (code, extensions, host)
  values (left(replace(gen_random_uuid()::text, '-', ''), 10), coalesce(p_extensions, ''), uid)
  returning * into room;
  return public.room_view(room, uid);
end $$;

-- Ouvre une salle par son code : prend la place libre, ou retrouve la sienne.
create function public.join_room(p_code text)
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

-- L'état d'une salle, pour ses deux joueurs seulement (les autres la croient introuvable).
create function public.room_state(p_code text)
returns jsonb
language plpgsql
stable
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
  select * into room from public.rooms where code = p_code and uid in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;
  return public.room_view(room, uid);
end $$;

-- Dépose son plateau, une fois pour toutes. Renvoyer le même plateau ne change rien (nouvel essai après
-- une coupure) ; un plateau différent est refusé.
create function public.submit_board(p_code text, p_board jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  room public.rooms;
  expected text[] := array[
    'red-parallelogram', 'yellow-triangle', 'blue-triangle', 'white-rhombus', 'white-triangle'
  ];
  given text[];
begin
  if uid is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  select * into room from public.rooms where code = p_code and uid in (host, guest);
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;

  if room.extensions like '%d%' then expected := expected || 'diamond'::text; end if;
  if room.extensions like '%n%' then expected := expected || 'black-body'::text; end if;
  if p_board is null or jsonb_typeof(p_board) <> 'array' then
    raise exception 'Plateau invalide' using errcode = 'PT400';
  end if;
  select array_agg(gem ->> 'gem') into given from jsonb_array_elements(p_board) gem;
  -- Exactement les gemmes de la partie, une fois chacune.
  if cardinality(given) is distinct from cardinality(expected)
     or not (given @> expected) then
    raise exception 'Plateau invalide' using errcode = 'PT400';
  end if;

  insert into public.room_boards (room_id, player, placements) values (room.id, uid, p_board)
  on conflict (room_id, player) do nothing;
  if (select placements from public.room_boards where room_id = room.id and player = uid)
     is distinct from p_board then
    raise exception 'Plateau déjà validé' using errcode = 'PT409';
  end if;
  return public.room_view(room, uid);
end $$;

-- Les dernières salles du joueur, la plus récente d'abord.
create function public.my_rooms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.room_view(r, (select auth.uid())) order by r.created_at desc), '[]')
  from (
    select * from public.rooms
    where (select auth.uid()) in (host, guest)
    order by created_at desc
    limit 10
  ) r
$$;

revoke all on function
  public.create_room(text),
  public.join_room(text),
  public.room_state(text),
  public.submit_board(text, jsonb),
  public.my_rooms()
from public, anon, authenticated;
grant execute on function
  public.create_room(text),
  public.join_room(text),
  public.room_state(text),
  public.submit_board(text, jsonb),
  public.my_rooms()
to authenticated;
