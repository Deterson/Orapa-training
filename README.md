# Orapa Training

Site d'entraînement au jeu de société **Orapa Mine** (Junghee Choi et Wanjin Gill, Gameology ;
édition française Miraludo).

La machine cache 5 gemmes dans une mine de 10 × 8 cases. Vous tirez des lasers depuis les bords,
lisez le point de sortie et la couleur du rayon, puis reconstituez la mine par déduction.
Quand un doute subsiste, un laser ou la sonde d'une case le lève : si vous vous trompez, c'est que
vous n'avez pas assez cherché.

**Jouer :** https://orapa.gerzud.fr/

## Ce que fait la version 1

- **Mine aléatoire** à partir d'une graine (`?seed=...`) : même graine, même mine. Chaque mine
  est validée : règles de placement du livret et gemmes toutes atteignables en ligne droite depuis
  un bord.
- **Tirs** : 36 repères sur le bord (1–18, A–R), résultat = repère de sortie + couleur.
- **Sonder une case** : « Qu'y a-t-il en E4 ? ».
- **Ma solution** : glisser-déposer des gemmes (souris ou doigt), pivoter, retourner la gemme
  rouge (la seule qui peut l'être), règles vérifiées en direct, et test d'hypothèse : « ma grille
  donnerait-elle les mêmes résultats que les tirs déjà faits ? »
- **Notes** : crayon, marques de cases, gomme, annuler / rétablir.
- **Soumission** : correction stricte, une seule proposition, mine révélée et détail gemme par
  gemme ; chronomètre ; rejeu d'une même mine.
- **Plein écran** pour téléphone en paysage : tirs, sondes, gemmes et dessin sur une seule grille.
- **Sauvegarde locale** de la partie en cours, reprise à la réouverture.
- **Règles** du jeu dans le site (`#regles`), accessibilité (clavier, lecteurs d'écran),
  thèmes clair et sombre, mobile.

Sans configuration, pas de compte ni de serveur : tout tourne dans le navigateur.

## Ce que fait la version 2 (comptes, optionnel)

Une fois le site relié à un projet Supabase ([`docs/backend.md`](docs/backend.md)) :

- **Connexion Google** (facultative : le jeu reste identique sans compte).
- **Parties en cours sur le compte** : accueil avec la liste, reprise sur un autre appareil (dix au
  plus).
- **Historique** (`#/historique`) : parties terminées, filtre victoires / défaites, tri, lien pour
  rejouer la même mine ; envoi avec file locale en cas de coupure.
- **Profil** (`#/profil`) : nombre de parties, victoires, % de victoires et tirs moyens par
  victoire (les anciennes parties abandonnées, l'abandon n'existant plus, comptent comme perdues).
- **Confidentialité** (`#/confidentialite`, connecté seulement) : suppression du compte et de ses parties.
- Chaque utilisateur ne voit que ses parties (sécurité par ligne, testée en CI).

## Ce que font les versions 3 et 4 (duels)

- **Duel contre l'IA** : cachez vos gemmes et cherchez celles de la machine pendant qu'elle cherche les vôtres (trois niveaux).
- **Duel en ligne** (avec Supabase) : invitez un autre joueur par un lien, sans compte obligatoire. Un arbitre sur le serveur
  garde les deux plateaux ; chacun joue quand il veut, et d'autres peuvent regarder.
- **Mode daltonien** : palette et motifs adaptés.

La suite est dans [`docs/roadmap.md`](docs/roadmap.md).

## Développer

```
npm install
npm run dev        # http://localhost:5173
npm test           # tests Vitest
npm run test:db    # tests SQL de la sécurité par ligne (demande un Postgres)
npm run lint       # ESLint
npm run typecheck  # TypeScript
npm run build      # build statique dans dist/
```

La CI lance lint, format, types, tests et build à chaque push ; le déploiement sur GitHub Pages se
fait à chaque push sur `main`.

## Organisation

- `src/game/` : toute la logique du jeu, sans DOM (grille, gemmes, géométrie, laser, génération,
  session, solution, notes, sauvegarde).
- `src/ui/` : l'interface (SVG et DOM).
- `src/backend/` : connexion Google, parties, file d'envoi (Supabase, chargé à la demande).
- `supabase/` : migrations SQL et leurs tests.
- `tests/` : tests Vitest.
- [`docs/regles.md`](docs/regles.md) : les règles du jeu, référence unique.
- [`docs/roadmap.md`](docs/roadmap.md) : le plan et l'état d'avancement.
- [`CLAUDE.md`](CLAUDE.md) : spécification du projet et conventions.

## À confirmer sur les pièces physiques

Les dimensions des gemmes de base ont été lues sur les schémas du livret. Les formes des extensions
(Diamant : demi-losange 2×1 ; corps noir : rectangle 2×1) viennent du propriétaire du projet.
Elles se choisissent au début de chaque partie.
