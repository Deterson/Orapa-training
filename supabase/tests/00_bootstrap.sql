-- Reproduit, sur un Postgres vide, le minimum de ce que Supabase fournit déjà : les rôles
-- `anon`, `authenticated` et `service_role` (la clé secrète du serveur), la table `auth.users` et la fonction `auth.uid()`. Uniquement pour les
-- tests : jamais à appliquer sur un vrai projet Supabase.

-- Les rôles appartiennent au serveur, pas à la base : on ne les recrée pas s'ils existent déjà.
do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

create schema auth;
grant usage on schema auth to anon, authenticated;

create table auth.users (
  id uuid primary key default gen_random_uuid()
);

-- Comme Supabase : l'identifiant vient du jeton de la requête (paramètre `request.jwt.claim.sub`).
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;

-- Le temps réel de Supabase, réduit à ce que les migrations utilisent : la table des messages (sécurité par
-- ligne active), le canal demandé et l'envoi depuis la base.
create schema realtime;
grant usage on schema realtime to anon, authenticated;
create table realtime.messages (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false
);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to anon, authenticated;
create function realtime.topic() returns text
  language sql stable
  as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
  returns void language sql
  as $$
    insert into realtime.messages (payload, event, topic, private, extension)
    values (payload, event, topic, private, 'broadcast')
  $$;
