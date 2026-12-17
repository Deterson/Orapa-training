-- Activité régulière de la base : le plan gratuit de Supabase met en pause un projet sans activité
-- en base pendant une semaine. `public.keepalive()` écrit l'heure du dernier appel dans une ligne
-- unique ; un workflow planifié l'appelle (`.github/workflows/keepalive.yml`).
--
-- Appelable sans connexion : elle ne touche qu'à cet horodatage et ne renvoie rien.

create table public.keepalive (
  id boolean primary key default true check (id),
  pinged_at timestamptz not null default now()
);

alter table public.keepalive enable row level security;
alter table public.keepalive force row level security;
revoke all on public.keepalive from public, anon, authenticated;

create function public.keepalive()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.keepalive (id, pinged_at) values (true, now())
  on conflict (id) do update set pinged_at = excluded.pinged_at
$$;

revoke all on function public.keepalive() from public, anon, authenticated;
grant execute on function public.keepalive() to anon, authenticated;
