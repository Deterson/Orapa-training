# Backend de la v2 (Supabase)

**Décision (étape v1.1) : Supabase.** Connexion Google intégrée, base Postgres, sécurité par
ligne (RLS) écrite en SQL, statistiques en une requête. Le front reste statique (GitHub Pages) ;
il parle à Supabase avec la clé **publique** (`anon`), la sécurité repose sur les règles RLS, pas
sur le secret de la clé.

**Sans configuration, le site fonctionne comme en v1** : aucune clé, aucun bouton de connexion,
aucun appel réseau. Le jeu reste jouable sans compte.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `VITE_SUPABASE_URL` | URL du projet, `https://<id>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | clé publique « anon / publishable » du projet |

- **Développement :** copier `.env.example` en `.env.local` (ignoré par git) et la remplir.
- **Production (GitHub Pages) :** Settings → Secrets and variables → Actions → onglet
  **Variables** : créer `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (ces valeurs sont
  publiques, elles finissent dans le JavaScript du site). Ne **jamais** mettre la clé
  `service_role` dans le dépôt, dans une variable `VITE_*` ni dans le front.
- Deux projets Supabase séparés : un pour le développement, un pour la production.

## Mise en place (à faire une fois par projet)

1. **Créer le projet** sur supabase.com (région proche, par exemple Paris).
2. **Appliquer les migrations** de `supabase/migrations/`, dans l'ordre : soit avec la CLI
   (`npx supabase link` puis `npx supabase db push --remote` ; la CLI est installée avec le projet), soit en collant les fichiers un par un dans
   *SQL Editor*.
3. **Créer l'identifiant OAuth Google** (Google Cloud Console → APIs & Services → Identifiants →
   *ID client OAuth*, type « Application Web ») :
   - écran de consentement : type externe, champs de base (nom, e-mail d'assistance) ; seuls les
     champs `email`, `profile` et `openid` sont utilisés ;
   - **URI de redirection autorisée** : `https://<id>.supabase.co/auth/v1/callback`
     (la même pour le projet de développement avec son propre `<id>`).
4. **Activer Google dans Supabase** : Authentication → Sign In / Providers → Google : coller
   l'ID client et le secret client (le secret reste dans Supabase, jamais dans le dépôt).
5. **Autoriser les adresses du site** : Authentication → URL Configuration :
   - *Site URL* : `https://orapa.gerzud.fr/`
   - *Redirect URLs* : cette même adresse, plus `http://localhost:5173/**` pour le développement.
6. **Activer la connexion anonyme** (duel en ligne sans compte) : Authentication → Sign In / Providers →
   *Allow anonymous sign-ins*. Sans elle, seuls les joueurs connectés à Google peuvent ouvrir une salle.
7. **Publier l'arbitre** du duel en ligne (Edge Function `arbiter`) : `npm run arbiter:deploy`. Il n'a aucun secret à
   configurer : Supabase lui fournit son adresse et sa clé. Ensuite, GitHub Actions le republie avec le site à chaque push
   sur `main`, si le **secret** `SUPABASE_ACCESS_TOKEN` existe (Settings → Secrets and variables → Actions → Secrets : un
   jeton d'accès Supabase, limité si possible à `edge_functions_write`). Sans lui, le site est publié seul, avec un
   avertissement dans le journal.
8. Renseigner les deux variables ci-dessus et redéployer.

## Ce que le site demande à Google et conserve

Identifiant, nom, avatar et adresse e-mail du compte (tels que Supabase les stocke dans
`auth.users` ; le site n'utilise que le nom et l'avatar). Par partie terminée : graine, version du
générateur, extensions, repères tirés, proposition, résultat, durée, dates ; jamais la mine, les
notes ni les dessins ; pendant une partie en cours, la partie complète (mine, tirs, notes, dessins)
est gardée pour pouvoir la reprendre ailleurs, et effacée à la fin. Le joueur peut supprimer son compte et toutes ses parties depuis la page
Confidentialité (fonction SQL `delete_my_account()`), visible seulement connecté. Le site n'affiche **aucun texte
de politique de confidentialité** ni de mentions légales (décision du propriétaire).

Pour un duel en ligne : les deux joueurs (compte ou jeton anonyme), leurs plateaux, les coups, leurs notes et l'issue, supprimés après un
an sans activité, ou avec le compte de l'un des deux. Le prénom du compte Google est montré à l'adversaire pendant la partie, sans être
enregistré avec elle.

## Ce que fait la base

| Migration | Contenu |
|---|---|
| `…000001_games.sql` | table `games`, sécurité par ligne : chacun lit, écrit et supprime ses parties, aucune mise à jour |
| `…000002_profile_stats.sql` | `profile_stats()` : parties, victoires, % de victoires, tirs par victoire (les abandons comptent comme des défaites) ; remplacée par la migration 4 |
| `…000005_playing_games.sql` | parties **en cours** côté serveur : colonnes `snapshot` et `updated_at`, modification permise au seul propriétaire tant que la partie est en cours, dix parties en cours au plus, statistiques sans les parties en cours |
| `…000004_shots_count.sql` | colonne calculée `shots_count` (lasers + sondes, un seul compteur de tirs depuis la v1.0.17) ; `profile_stats()` recréée : la moyenne porte sur les tirs |
| `…000003_delete_account.sql` | `delete_my_account()` : supprime le compte de l'appelant, ses parties partent en cascade |
| `20261120000001_duels.sql` | duels contre l'IA (v3) : colonnes `mode` (entraînement ou duel) et `level` (niveau de l'IA), issue `draw` (égalité) réservée aux duels, proposition facultative pour un duel ; `profile_stats()` ne compte plus que l'entraînement ; `duel_stats()` : victoires, égalités et défaites par niveau. Un duel en cours reste local : il n'est enregistré qu'une fois terminé |
| `20261217000001_keepalive.sql` | `keepalive()` : écrit l'heure du dernier appel dans une ligne unique (table `keepalive`, sans accès direct) ; appelable sans connexion |
| `20261223000001_rooms.sql` | salles du duel en ligne : tables `rooms` et `room_boards` **sans aucun accès direct** ; `create_room`, `join_room`, `room_state`, `submit_board`, `my_rooms` ne montrent à un joueur que son propre plateau. La base vérifie la liste des gemmes |
| `20261223000002_arbiter.sql` | partie en ligne : tables `room_games` (qui commence, résultat) et `room_moves` (les coups, dans l'ordre), **sans aucun accès direct** ; `arbiter_room`, `arbiter_submit_board`, `arbiter_add_move`, réservées à la clé secrète du serveur. `submit_board` est supprimée : un plateau ne se valide plus que par l'arbitre |
| `20261226000001_realtime.sql` | temps réel du duel en ligne : à chaque arrivée, plateau ou coup, un signal **vide** part sur le canal privé `room:<code>` ; politiques sur `realtime.messages` : seuls les deux joueurs de la salle l'écoutent, et ils n'y envoient que leur présence ; `room_view` donne la place du joueur |
| `20261227000001_room_list.sql` | liste des duels en ligne : `room_view` dit si c'est au joueur de jouer (`myTurn`) et l'issue pour lui (`result`) ; `my_rooms` montre d'abord les parties en cours, trente au plus |
| `20261228000001_room_end.sql` | abandon (`arbiter_resign`) et forfait après une semaine sans jouer à son tour : colonnes `ending` et `active_at` de `room_games`. Sans tâche planifiée : le forfait est prononcé dès que l'un des deux joueurs regarde la partie ou sa liste |
| `20261229000001_limits.sql` | 120 appels par minute et par joueur au plus, toutes fonctions du duel en ligne confondues (table `player_calls`, refus `PT429`) ; `delete_old_rooms()` supprime les salles sans activité depuis un an, appelée par `keepalive()` |
| `20270102000001_spectators.sql` | spectateurs : `look_room` (la salle sans y entrer), `arbiter_watch` (réservée à l'arbitre), notes des joueurs (table `room_sheets`, **sans accès direct**, écrite par `save_sheet`, 100 000 caractères au plus) ; qui a le lien écoute le canal `room:<code>` ; canal `aim:<code>` réservé aux deux joueurs, pour leur curseur |

**L'arbitre** (`arbiter/`, construit en un seul fichier avec les règles de `src/game/`) est le seul à lire les deux
plateaux. Il vérifie le jeton du joueur auprès du service Auth, rejoue les coups notés en base, applique les règles, puis
ne renvoie au joueur que ce qu'il a le droit de voir (`OnlineView`) : le plateau adverse n'y figure qu'à la fin. La clé
secrète ne quitte pas Supabase.

**Un spectateur** (`action: 'watch'`) reçoit de l'arbitre une vue à part (`SpectatorView`) : les questions, les réponses et les
notes, sans les plateaux ni les propositions avant la fin. Il lui faut un jeton, anonyme au besoin.

**Le temps réel** (Supabase Realtime) ne transporte jamais la partie : à chaque signal, le site relit la salle par
`room_state` et l'arbitre (`src/backend/live.ts`, `roomSync.ts`). Sans lui, le duel marche encore : la salle est relue
toutes les 3 secondes. Rien à configurer ; on peut décocher *Allow public access* dans Realtime → Settings, le site
n'utilisant que des canaux privés.

Le **curseur de l'adversaire** passe d'un navigateur à l'autre par le canal `aim:<code>` : la case ou le repère survolé et le
prénom, cinq fois par seconde au plus, seulement si l'adversaire est connecté. Rien n'est enregistré. Le plan gratuit permet
100 messages par seconde, deux millions par mois et 200 connexions.

Un **joueur anonyme** est un utilisateur Supabase ordinaire (rôle `authenticated`, `is_anonymous`), dont le jeton reste
dans le navigateur. Il n'est créé qu'en créant ou en ouvrant une salle, et le site ne le montre pas comme connecté.
Les règles d'accès sont donc les mêmes que pour un compte Google : chaque politique compare `user_id` à `auth.uid()`, et
les salles ne passent que par leurs fonctions. **Toute nouvelle table doit suivre cette règle** : le rôle
`authenticated` ne suffit jamais à donner un accès, puisque n'importe qui peut l'obtenir.

Les nouvelles migrations s'ajoutent à la suite (jamais de modification d'une migration déjà
appliquée en production) et viennent avec leurs tests dans `supabase/tests/`.

## Mise en production : liste de contrôle

1. Projet Supabase de **production** créé, migrations appliquées, Google activé (étapes ci-dessus).
2. Variables `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` créées dans les *variables* du dépôt
   GitHub (pas dans les secrets : ce sont des valeurs publiques).
3. *Site URL* et *Redirect URLs* de Supabase = `https://orapa.gerzud.fr/`.
4. Appliquer les nouvelles migrations (`npx supabase db push --remote`), **puis** pousser sur `main` : `deploy.yml` publie
   l'arbitre, puis le site avec ces valeurs.
5. Essayer : connexion Google, une partie jusqu'au bout (« ✓ Enregistrée »), page Historique, page
   Profil, déconnexion, puis suppression d'un compte de test.
   Pour le duel en ligne : une partie entre deux navigateurs, jusqu'au résultat.
6. Vérifier dans Supabase (Table editor, Authentication) que la partie existe, puis que la
   suppression du compte a bien tout effacé.

## Pause du plan gratuit

Supabase met en pause un projet gratuit sans activité en base pendant une semaine (les données restent
un an, réactivation depuis le tableau de bord). `.github/workflows/keepalive.yml` appelle
`public.keepalive()` tous les trois jours avec la clé publique (mêmes variables `VITE_SUPABASE_*`). Le même appel supprime les
vieilles salles du duel en ligne.
- **Projet déjà en pause :** le réactiver depuis le tableau de bord, appliquer la migration
  `20261217000001_keepalive.sql`, puis lancer le workflow à la main (Actions → Activité Supabase →
  *Run workflow*) pour vérifier la réponse.
- GitHub désactive les workflows planifiés d'un dépôt sans activité pendant 60 jours : un push ou un
  *Run workflow* les réactive.
- La définition de l'« activité » est celle de Supabase et peut changer : en cas de nouvelle pause,
  relire sa page *Project Pausing*.

## Politique de sécurité du contenu

Le build ajoute une balise `Content-Security-Policy` (voir `vite.config.ts`) : scripts du site
seulement, requêtes sortantes limitées à `VITE_SUPABASE_URL` (https et wss), avatars Google en https. Si le projet
Supabase change d'adresse, il faut reconstruire le site (la politique est calculée au build).

## Tests de la sécurité par ligne

`supabase/tests/` contient des tests SQL qui s'exécutent sur un Postgres vide (la CI en lance un).
Ils simulent deux utilisateurs et vérifient qu'aucun ne lit, ne modifie ni ne supprime les parties
de l'autre. En local, avec un Postgres :

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:db
```
