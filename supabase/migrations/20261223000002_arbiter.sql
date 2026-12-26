-- v3.3 (vers la v4) : la partie en ligne, tenue par l'arbitre (Edge Function `arbiter`, arbiter/).
-- L'arbitre connaît les règles (src/game/) ; la base garde les plateaux et la liste des coups, dans l'ordre.
-- L'état de la partie se retrouve en rejouant les coups : rien d'autre n'est enregistré.
--
-- Les fonctions `arbiter_…` sont réservées à la clé secrète du serveur (`service_role`) : elles rendent les
-- deux plateaux. Un joueur ne les appelle jamais lui-même.

create table public.room_games (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  -- Qui joue en premier, tiré au hasard quand le second plateau arrive.
  first text not null check (first in ('host', 'guest')),
  result text check (result in ('host', 'guest', 'draw')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint room_games_end check ((result is null) = (ended_at is null))
);

create table public.room_moves (
  room_id uuid not null references public.room_games (room_id) on delete cascade,
  -- Numéro du coup dans la partie : la clé empêche deux coups de prendre la même place.
  n smallint not null check (n between 1 and 300),
  seat text not null check (seat in ('host', 'guest')),
  kind text not null check (kind in ('fire', 'probe', 'propose')),
  -- Repère ou case d'une question ; plateau d'une proposition.
  target text check (target ~ '^[A-Z0-9]{1,3}$'),
  guess jsonb check (jsonb_typeof(guess) = 'array' and octet_length(guess::text) <= 4000),
  answer jsonb not null,
  created_at timestamptz not null default now(),
  primary key (room_id, n),
  constraint room_moves_shape check (
    (kind = 'propose') = (guess is not null) and (kind = 'propose') = (target is null)
  )
);

alter table public.room_games enable row level security;
alter table public.room_games force row level security;
alter table public.room_moves enable row level security;
alter table public.room_moves force row level security;
revoke all on public.room_games, public.room_moves from public, anon, authenticated;

-- Un plateau ne se dépose plus que par l'arbitre, qui vérifie les règles a à e.
drop function public.submit_board(text, jsonb);

-- La salle et sa partie, plateaux compris, pour un de ses deux joueurs.
create function public.arbiter_room(p_player uuid, p_code text)
returns jsonb
language plpgsql
stable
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
  return jsonb_build_object(
    'extensions', room.extensions,
    'seat', case when room.host = p_player then 'host' else 'guest' end,
    'boards', jsonb_build_object(
      'host', (select placements from public.room_boards where room_id = room.id and player = room.host),
      'guest', (select placements from public.room_boards where room_id = room.id and player = room.guest)
    ),
    'first', (select g.first from public.room_games g where g.room_id = room.id),
    'moves', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'seat', m.seat, 'kind', m.kind, 'target', m.target, 'guess', m.guess) order by m.n), '[]')
      from public.room_moves m where m.room_id = room.id
    )
  );
end $$;

-- Dépose un plateau (déjà vérifié par l'arbitre), une fois pour toutes. Renvoyer le même ne change rien ;
-- un plateau différent est refusé. Le second plateau ouvre la partie.
create function public.arbiter_submit_board(p_player uuid, p_code text, p_board jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  room public.rooms;
begin
  -- Verrou : si les deux plateaux arrivent en même temps, le second voit le premier.
  select * into room from public.rooms
  where code = p_code and p_player in (host, guest) for update;
  if not found then
    raise exception 'Salle introuvable' using errcode = 'PT404';
  end if;

  insert into public.room_boards (room_id, player, placements) values (room.id, p_player, p_board)
  on conflict (room_id, player) do nothing;
  if (select placements from public.room_boards where room_id = room.id and player = p_player)
     is distinct from p_board then
    raise exception 'Plateau déjà validé' using errcode = 'PT409';
  end if;

  if (select count(*) from public.room_boards where room_id = room.id) = 2 then
    insert into public.room_games (room_id, first)
    values (room.id, case when random() < 0.5 then 'host' else 'guest' end)
    on conflict (room_id) do nothing;
  end if;
  return public.arbiter_room(p_player, p_code);
end $$;

-- Note un coup jugé par l'arbitre. `p_n` est le numéro qu'il lui a donné : si un autre coup a pris cette
-- place entre-temps, celui-ci est refusé (PT409) et l'arbitre recommence avec la partie à jour.
create function public.arbiter_add_move(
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
  if p_result is not null then
    update public.room_games set result = p_result, ended_at = now() where room_id = room.id;
  end if;
end $$;

revoke all on function
  public.arbiter_room(uuid, text),
  public.arbiter_submit_board(uuid, text, jsonb),
  public.arbiter_add_move(uuid, text, integer, text, text, jsonb, jsonb, text)
from public, anon, authenticated;
grant execute on function
  public.arbiter_room(uuid, text),
  public.arbiter_submit_board(uuid, text, jsonb),
  public.arbiter_add_move(uuid, text, integer, text, text, jsonb, jsonb, text)
to service_role;
