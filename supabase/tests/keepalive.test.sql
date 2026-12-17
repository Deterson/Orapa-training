-- Activité régulière (public.keepalive) : appelable sans connexion, une seule ligne, aucun accès
-- direct à la table.

begin;

select tt.as_user(null);
select public.keepalive();
select public.keepalive();
select tt.must_fail('select * from public.keepalive', '42501', 'anon ne lit pas la table');
select tt.must_fail('update public.keepalive set pinged_at = now()', '42501', 'anon ne modifie pas la table');
select tt.back_to_admin();
select tt.expect(count(*), 1, 'une seule ligne') from public.keepalive;

select tt.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select public.keepalive();
select tt.must_fail('select * from public.keepalive', '42501', 'un compte ne lit pas la table');
select tt.back_to_admin();
select tt.expect(count(*), 1, 'toujours une seule ligne') from public.keepalive;

rollback;

\echo ok : activité régulière
