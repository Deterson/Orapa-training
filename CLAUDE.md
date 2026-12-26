# Orapa Training

Site web d'entraînement au jeu de société **Orapa Mine** (Junghee Choi et Wanjin Gill,
Gameology ; édition française Miraludo). Le site génère une « mine » aléatoire (grille de
gemmes cachées) et le joueur doit la reconstituer par déduction, en tirant des lasers, en
prenant des notes et en plaçant ses propres gemmes, puis en soumettant sa solution.

> Statut : **v4 livrée et en service (v4.0.1)** : duel en ligne entre deux joueurs (voir « Duel en ligne ») ; **v4.1.0 prête, à mettre en ligne** (thème sombre seul, pré-tir, spectateurs, curseur de l'adversaire) ; **v1 livrée (v1.0.0)** ; **v3 livrée (v3.0.0)** : duel contre une IA à trois niveaux, éditeur de plateau, mode daltonien (voir « Duel contre l'IA ») ; **v2 livrée et en service (v2.0.0)** : connexion Google,
> parties en cours et terminées enregistrées sur le compte, historique, profil, suppression du
> compte (Supabase, [`docs/backend.md`](docs/backend.md)), barre du haut, routeur et accueil, une
> seule partie à la fois sans compte. `CLAUDE.md` et `docs/` sont la spécification.

## Documentation (`docs/`)

- [`docs/regles.md`](docs/regles.md) : **les règles du jeu**, référence unique (grille,
  numérotation des entrées, formes des gemmes, placement, trajet et couleurs du rayon,
  extensions, fin de partie). **À lire avant de toucher à `src/game/`.** En cas de
  désaccord entre le code et ce fichier, c'est ce fichier qui a raison ; si une règle
  change, la corriger là **et** dans les tests.
- [`docs/roadmap.md`](docs/roadmap.md) : le plan de réalisation en quatre versions (v1 jeu
  complet avec sauvegarde locale, v2 comptes Google + historique + profil, v3 duel contre une IA,
  v4 duel en direct).
  **Tenue de la roadmap :** une fois une étape faite, la réduire à **une ou deux phrases** de
  description (ce qu'elle a livré, ce qui reste ou n'a pas été fait) ; le détail vit dans le code,
  les tests et l'historique git, pas dans la roadmap. Seules les étapes à venir gardent leur détail
  (contenu, tailles, critères de fin). Chaque nouvelle version dans « Évolutions » tient en **une seule ligne** (une phrase,
  sauf si vraiment impossible), pour que les améliorations se suivent ; la section « État d'avancement » en
  tête de la roadmap résume ce qui est fait et ce qui reste, à tenir à jour.

Domaine, hébergement ou lien avec la vitrine : lire `../gerzud.fr/ARCHITECTURE.md` (https://github.com/Deterson/gerzud.fr/blob/main/ARCHITECTURE.md).

Ne pas dupliquer les règles dans ce fichier : y renvoyer.

## Objectif produit

Permettre de s'entraîner seul·e à Orapa Mine, partie après partie :

1. Une grille **générée aléatoirement** contient des gemmes cachées au joueur.
2. Le joueur peut :
   - **Tirer des lasers** depuis les bords de la grille et observer le résultat
     (sortie du rayon, couleur obtenue, absorption éventuelle) ;
   - **Dessiner / annoter** sur une grille de notes pour poser ses hypothèses ;
   - **Déplacer des gemmes** sur sa propre grille de solution (glisser-déposer,
     rotation par quarts de tour, **retournement pour la gemme rouge uniquement**) ;
   - **Soumettre** sa solution et obtenir la correction.
3. À la soumission : verdict (correct / incorrect), nombre de tirs (lasers et sondes),
   temps écoulé, et révélation de la vraie grille. Un bouton « nouvelle partie »
   relance une génération.

Périmètre par version (détail dans `docs/roadmap.md`) :

- **v1** : toutes les règles, 100 % statique côté client, avec une **sauvegarde locale**
  de la partie en cours pour la reprendre plus tard dans le même navigateur. Pas de
  compte, pas de serveur.
- **v2** : trois **vues** (accueil, partie, profil), connexion **Google (OAuth)**, parties en
  cours enregistrées dans le compte, **historique** des parties, **vue de profil** (nom Google,
  pourcentage de parties gagnées, moyenne de tirs avant de gagner). Demande un
  backend. Sans compte, le jeu reste jouable mais limité à **une seule partie à la fois**.
- **v3** (livrée) : le joueur **crée son plateau** (cache ses gemmes) et **joue contre une IA** qui cherche le
  sien pendant qu'il cherche celui de l'IA (l'entraînement reste disponible) ; mode **daltonien**
  (palette et motifs qui ne reposent pas sur la seule teinte).
- **v4** : **duel en direct** contre un autre joueur (arbitre serveur qui répond aux lasers sans
  révéler les plateaux).

## Les points des règles à ne pas rater

Résumé ; le détail et les tableaux sont dans `docs/regles.md`.

- Grille **10 colonnes × 8 lignes** ; case = lettre de ligne A–H + numéro de colonne 1–10
  (« E4 »). 36 points d'entrée : **1–10** en haut, **11–18** à droite, **I–R** en bas,
  **A–H** à gauche.
- Partie de base : **5 gemmes** (1 rouge, 1 jaune, 1 bleue, 2 blanches) parmi un jeu de 7 ;
  Diamant et Corps noir en extensions, au choix au début de chaque partie
  (`?ext=d|n|dn`) ; le Corps noir absorbe le rayon : affichage rouge « signal perdu » (wifi barré).
- **La gemme rouge peut être retournée** (quadrillage foncé sur ses deux faces, seule pièce
  dans ce cas) ; les autres gemmes ne se retournent jamais. À signaler dans la page
  « Règles » du site.
- Le rayon va tout droit, suit le milieu des cases, tourne de 90° sur une face à 45°,
  repart en sens inverse sur une face perpendiculaire, ne traverse jamais une gemme.
- La couleur finale dépend de l'**ensemble des couleurs distinctes** touchées.

## Génération aléatoire

- Utiliser un **PRNG à graine** (ex. mulberry32) plutôt que `Math.random()` :
  chaque partie a une graine affichée/partageable (`?seed=...`) pour rejouer ou
  comparer une même mine. **Versionner le générateur** : une même graine doit toujours
  redonner la même mine pour une version donnée, et la sauvegarde stocke la mine elle-même.
- **Placement** : respecter les règles a à e de `docs/regles.md` (alignement sur la grille,
  pas de dépassement, pas de segment partagé entre gemmes, face quadrillée visible,
  accessibilité depuis un bord). Orientations autorisées : rotations pour toutes les
  gemmes, plus le retournement pour la rouge. Rejeter et retirer en cas d'échec
  (backtracking simple ou re-tirage complet).
- **Contrainte de visibilité (règle e)** : chaque gemme doit être **directement
  atteignable par au moins un laser envoyé depuis un bord**, c'est-à-dire qu'il existe un
  point d'entrée dont le rayon, allant tout droit sans aucun rebond préalable, touche cette
  gemme comme **première** gemme rencontrée. Une mine qui viole cette règle est rejetée.
- Option de difficulté (plus tard) : nombre de gemmes, extensions Diamant et Corps noir,
  limite de lasers.
- Vérifier par un test, sur de nombreuses graines, que toute mine générée est valide,
  et visible.

## Vues du site (v2)

Détail dans la section « Vues et compte » de [`docs/roadmap.md`](docs/roadmap.md). Navigation par
l'adresse (`ui/router.ts`) : `#/` accueil (par défaut), `#/partie`, `#/duel` (plateau du joueur avant un duel), `#/salle` et `#/salle/<code>` (duel en ligne : ses salles, puis la salle et sa partie), `#/regles`, `#/historique`,
`#/profil`, `#/confidentialite` ; les anciennes adresses (`#regles`, `#historique`…) restent
comprises. Un lien `?seed=…` (avec `ext=`) lance cette mine directement. `#/confidentialite` est **réservée à un
compte connecté** (sinon retour à l'accueil, lien absent) : elle ne contient que **« Supprimer mon compte »**, avec
confirmation, **sans texte explicatif**.

**Barre du haut** (`ui/header.ts`, toutes les pages sauf le plein écran) :

- à gauche : **« Orapa Training »** (ramène à l'accueil) suivi de la **version du build**, le bouton
  **« Nouvelle partie »** et **« Règles »** ;
- à droite : un **œil** en premier (mode daltonien, enfoncé quand actif ; mémorisé : palette d'Okabe et Ito, un motif par gemme colorée, une lettre sur les pastilles de l'historique, `ui/colorblind.ts` et `ui/palette.ts`) ; ensuite **« Historique »**, **« Profil »** (avec l'**avatar** du compte sur le bouton, jamais le
  nom) et **« Déconnexion »** ; déconnecté : seulement **« Connexion »** (OAuth Google). Sans
  backend configuré, aucun bouton de compte.

**Un seul thème, sombre**, sans bouton ni réglage : les couleurs sont en tête de `style.css`. Le Corps noir y est
**contouré en gris clair** (`.gem-edge-black`).

Pages :

1. **Accueil** (`ui/home.ts`) : la partie en cours (Reprendre, Importer), la liste des
   parties en cours du compte (connecté seulement, 10 au plus), « Nouvelle partie » (fenêtre des extensions : Diamant, Corps
   noir), « Duel contre l'IA » (niveau et extensions, puis la page Plateau) et, avec un backend, « Duel en ligne » (pastille : nombre de duels où c'est à soi de jouer).
2. **Partie** : la vue décrite dans « Interface » ci-dessous. Sans partie, l'adresse retombe sur
   l'accueil.
3. **Profil** (connecté) : nom Google, pourcentage de parties gagnées, moyenne de tirs avant victoire.
4. **Historique** (connecté) : les parties terminées, filtre victoires / défaites, tri, « Rejouer ».
   (Page à part, à la demande du propriétaire, et non dans la vue Profil.)

**Sans compte, une seule partie à la fois** (la sauvegarde locale) : « Nouvelle partie » reste
disponible mais **remplace** la partie en cours, après une **modale de confirmation** (« Vous allez perdre
votre partie en cours. Connectez-vous pour sauvegarder plusieurs parties en même temps. ») ; un lien vers
une autre mine est ignoré. **Il n'y a pas d'abandon** (retiré en 2.0.1) : on termine une partie en la soumettant ; le
statut `abandoned` n'existe plus que dans les anciennes données, où il compte comme une défaite. Avec un compte, plusieurs parties en cours (10 au plus), enregistrées côté
serveur et synchronisées (`backend/sync.ts`) : on les reprend depuis n'importe quel appareil.

## Interface

Vue de jeu (`#/partie`), adaptée desktop **et** mobile/tactile (glisser-déposer au pointeur,
pas seulement à la souris).

**Texte minimal.** Le joueur ne doit lire presque rien : libellés courts (« Soumettre », « Retirer »),
pas de paragraphe d'aide ni de phrase d'explication dans le jeu, symboles et schémas plutôt que
des phrases. Les explications vivent dans la page « Règles », elle-même concise. Tous les textes
sont dans `src/ui/strings.ts`. **Aucun texte n'explique un placement refusé** : les messages de règle
(`game/placement.ts`) servent aux tests et à la logique, pas à l'affichage.
Les étiquettes d'accessibilité (`aria-label`, texte pour lecteurs d'écran) restent complètes.

**Gemmes.** Elles portent le **quadrillage des vraies pièces** : les lignes de la grille qui les traversent, un peu plus foncées que la gemme, pour aider à les aligner (`gridSegments` dans `game/geometry.ts`, `gemPolygons` dans `ui/palette.ts`). Trois calques par gemme : fond, quadrillage, puis **bordure par-dessus** ; une gemme glissée passe **au-dessus** des repères du bord.

La **version du build** (`vX.Y.Z`, issue de `package.json`) s'affiche en petit à droite du titre, dans la barre du haut : l'incrémenter à chaque livraison.

**Une seule grille**, sans onglets de grille (plus de « Tirs / Gemmes / Notes » ; les deux onglets de la colonne
de droite ne changent que les outils). Trois colonnes sur ordinateur
(`playBoard.ts`, `notesBoard.ts`, `solutionBoard.ts`) ; sur petit écran elles s'empilent (grille, puis outils
et gemmes, puis historique). La grille est plus grande qu'avant (jusqu'à 4,2 rem par case, bornée par la
largeur et la hauteur de la fenêtre) ; la réserve de gemmes a la même échelle que la grille.

Zones :

1. **Colonne de gauche : compteur et historique des tirs.** Le **compteur de tirs** ne baisse jamais ;
   l'historique (numéroté, consultable) montre le trajet « E → F » et des **pastilles** de la couleur
   obtenue, **sans le nom** de la couleur : « transparent » est une pastille au **simple contour blanc**, et
   le nom de la couleur apparaît **au survol de la souris** (pour toutes les couleurs). Les **sondes** viennent
   ensuite, **dans des cartes de la même forme** : « 5   B6   =   ● » (pastille de la gemme), « B6 = rien »,
   « B6 = » + pictogramme du signal perdu, ou « B6 = » + le **Diamant en miniature** (`ui/historyCards.ts`).
   **Sélection :** tant que rien n'est sélectionné, **survoler** une carte la met en avant provisoirement (ses repères
   sur la grille, ou le contour de la case sondée) ; **cliquer** la sélectionne (elle reste en avant, le survol ne
   fait plus rien) ; **recliquer** la désélectionne, de même qu'**un clic ailleurs** (hors cartes, repères
   et barre de défilement) : la carte et les repères (ou la case) ne sont plus surlignés. Un tir n'est pas sélectionné d'office
   après avoir été tiré, mais **toucher un repère déjà tiré** (ou l'arrivée d'un tir) le sélectionne : ses
   repères de départ et d'arrivée sont surlignés. Quand la liste dépasse la hauteur de la grille, elle passe d'abord sur
   **deux colonnes** : la première, remplie d'abord, est **à gauche**, à l'emplacement de la colonne unique, la
   seconde **à droite** (`ui/historyLayout.ts`). La colonne en plus s'ouvre **dans l'espace libre avant la grille**
   quand elle y tient (rien d'autre ne bouge) ; sinon, sur grand écran (88 rem et plus), la colonne de l'historique
   s'élargit et la grille rétrécit un peu, **cette place étant réservée (vide) dès le premier tir** pour que le passage à deux colonnes ne déplace rien. Si deux colonnes ne suffisent pas, elle défile **sans barre du navigateur** (elle
   prendrait de la place) : une **barre légère, en surimpression à droite, n'apparaît qu'au survol** et se
   glisse à la souris (`ui/scrollbar.ts`) ; la position est gardée d'un affichage à l'autre, et un nouveau tir
   fait défiler jusqu'à lui. **Pas d'horloge** : le temps n'est montré qu'au résultat.
2. **Grille de jeu (au centre).** Les repères de bord sont cliquables pour tirer un laser, et **toucher une
   case la sonde**. Un tir ou une sonde se fait **en deux clics** (pas de modale) : le
   premier sur un repère ou une case affiche une **bulle verte** (« Tirer en E ? », « Tirer en E4 ? ») **au-dessus**
   de la cible (au-dessous pour les repères du haut et la première ligne), **plus petite à la souris**, et
   **entoure la cible en vert** ; le second clic au même endroit tire ; un clic ailleurs, une gemme prise ou Échap
   annule la bulle. La ligne ajoutée à l'historique et les pastilles du tir sur la grille apparaissent avec une
   courte animation : **le tir (numéro, entrée) d'abord, le résultat (sortie, couleur) 0,5 s plus tard**. Redemander un laser déjà tiré, **ou tirer depuis le repère d'arrivée d'un tir précédent** (le trajet est
   réversible : de x vers y ou de y vers x, c'est le même rayon, `GameSession.fire`), est gratuit et affiche à la place une **infobulle de
   résumé** en bas de l'écran, temporaire, comme « signal perdu » (« E → F » + pastilles de la couleur), redemander une case sondée est
   gratuit. Le numéro du tir figure sur le repère d'entrée (en haut à droite) et, dans une pastille de la
   couleur obtenue (en bas à droite), sur le repère de sortie ; pour « transparent » il n'y a pas de pastille :
   le numéro seul, **en blanc cerclé de noir (1 px)**. **Le chemin du rayon n'est jamais tracé** (il
   trahirait les gemmes) ; il ne l'est que par l'outil « Simuler » (sur les gemmes du joueur) et à la fin.
   Les **gemmes posées** par le joueur (déplaçables, la gemme sélectionnée porte un **bouton rond ↻
   (pivoter)**, sauf le losange blanc (identique dans ses quatre quarts de tour), et la rouge un bouton **⇋
   (retourner)** ; les boutons sont ancrés à l'**axe de rotation** et ne bougent pas quand la gemme pivote.
   Une gemme pivote autour du **centre de sa boîte** (`pivot` dans `game/gems.ts`), le Corps noir et le Diamant
   autour de leur **case de droite** (la case de gauche après deux tours)) et ses **notes** sont dessinées
   sur cette grille. Les placements invalides (chevauchement, hors grille, contact par un segment) sont
   refusés ou signalés par le **contour rouge en pointillés** des gemmes concernées, **sans texte** ; « Soumettre »
   reste alors désactivé, comme quand toutes les gemmes ne sont pas posées.
3. **Autour de la grille.** **Au-dessus**, le bouton **« Tir »**, aligné à gauche sur les repères A–H : repères et cases tirent sans rien dessiner, et
   toucher une case ne sélectionne pas la gemme dessous (les gemmes posées sont inertes) ; le recliquer ramène au
   crayon sur l'onglet « Crayon », au jeu sinon ; prendre une gemme de la réserve le désactive. **Au-dessous**, à gauche
   **« Soumettre »**, **en vert** (activé quand toutes les gemmes sont bien placées), avec confirmation sur la même
   ligne ; à droite deux cases à cocher **« Notes »** et **« Gemmes »** : afficher ou masquer les notes et les gemmes
   déjà placées. **Pas de bouton « Abandonner ».**
4. **Colonne de droite : deux onglets, « Gemmes » et « Crayon »** (`ui/notesBoard.ts`). L'onglet choisit le mode et
   rien d'autre ne le change (cliquer ailleurs ne le quitte pas). En mode gemmes les notes sont légèrement estompées,
   en mode notes ce sont les gemmes. Les notes n'ont aucun effet sur la correction.
   - **Onglet « Gemmes »** (celui du début de partie ; **aucun outil actif = « jouer »** : tirer, sonder, déplacer les
     gemmes) : la réserve (les mêmes gemmes que celles cachées), qui se glisse sur la grille ; **dessous**,
     « 4/7 · 5/13 tirs » et **« Réinitialiser »** (toutes les gemmes retournent dans la réserve ; désactivé quand
     aucune n'est posée) ; puis **« Simuler »** (les repères testent un tir sur les gemmes du joueur et en tracent le
     trajet : « mon placement produirait-il bien ce résultat ? »).
   - **Onglet « Crayon »** (le choisir prend le crayon) : les encres, **blanc** (il n'y a
     pas d'encre « noir »), rouge, jaune, bleu, puis
     l'**icône de gomme** ; **« Ligne droite »**, une **bascule du crayon** montrée par un **trait** (pas de texte) ;
     **« Vide »** (stries diagonales grises transparentes), qui **se glisse** : la première case décide (marquer, ou
     démarquer si elle l'était) et toutes les cases traversées suivent, en une seule étape d'annulation. **La gomme
     n'efface pas les cases « vides »**. **En bas de l'onglet**, **↶** (annuler), **↷** (rétablir) et **« Effacer »**
     (toutes les notes). Recliquer la gomme ou « Vide » reprend le crayon. Plus de marques « R J B Bl » ni de « ? »
     (les anciennes notes, encre noire comprise, restent lisibles).
5. **Duel : « Votre plateau »** est sous les onglets. Les deux onglets y gardent la **même hauteur** : changer
   d'onglet ne le fait pas bouger.

   Sur ordinateur, l'historique est **collé au bord gauche** de la page et les onglets au bord droit ; l'espace libre
   se répartit de part et d'autre de la grille (qui ne grossit pas pour autant).
6. **Résultat** (fin de partie) : « Gagné » / « Perdu », le **nombre de tirs et le temps** (seul endroit où
   l'horloge apparaît), la vraie mine et la proposition ; les 36 repères restent cliquables pour tirer des
   lasers libres dans la mine révélée (trajet tracé, hors compteur). **Le détail se lit dans l'historique, pas en
   texte** : les tirs (lasers et sondes) que la proposition du joueur ne reproduit pas sont **entourés de rouge** ;
   survolés ou sélectionnés, ils sont **simulés sur la proposition** (trajet tracé sur la grille, comme l'outil
   « Simuler »).
7. **Plein écran (téléphone, paysage)** : bouton à **pictogramme** (quatre coins) dans la barre de la partie, **affiché seulement sur écran tactile** (`pointer: coarse`) ; un seul plateau (`ui/immersiveBoard.ts`) avec réserve de gemmes à droite et colonne d'outils ; l'outil « Jouer » tire (repères), sonde (cases) et déplace les gemmes, les autres outils dessinent (les repères restent cliquables).
8. **Barre de la partie** : graine, extensions ; l'adresse du navigateur porte `?seed=…&ext=…` pendant la partie et relance la même mine. Les **extensions** de la partie (« Sans extension », « Diamant », « Corps noir » ou les deux) s'affichent à côté de la graine, en haut de la vue de jeu. Les **tirs** (lasers et sondes de cases comptent pareil) sont dans la colonne de gauche.

La **simulation du laser doit pouvoir être affichée sur la grille du joueur** (outil « Simuler »).

Une page **« Règles »** du site expose les règles de `docs/regles.md` aux joueurs, y
compris la particularité de la gemme rouge retournable.

## Duel contre l'IA (v3)

Règles : [`docs/regles.md`](docs/regles.md) (« Duel contre l'IA »). **Tours alternés** (pas de « course », décision du
propriétaire), **règle du livret** (une erreur = défaite ; si le premier à jouer trouve, l'autre a un dernier tour ;
égalité si lui aussi). Extensions au choix. Un seul duel à la fois, sauvegardé en local (`orapa-training:duel`).

- **Parcours** : accueil → « Duel contre l'IA » (niveau Débutant / Intermédiaire / Expert, extensions) → page **Plateau**
  (`#/duel`, `ui/duelPanel.ts`) : les gemmes se placent comme dans la vue de jeu (règles a à e en direct), « Au hasard »,
  « Valider », **code de partage** (copier, importer) → vue de jeu.
- **Vue de jeu du duel** : la même que l'entraînement ; la grille de jeu est le plateau de l'IA, **le plateau du joueur
  s'affiche en petit sous les onglets « Gemmes » et « Crayon »**, avec les questions de l'IA marquées dessus. Pastille du
  tour seulement quand elle dit quelque chose (« L'IA joue… », « Dernier tour de l'IA… » ;
  **rien pendant le tour ordinaire du joueur**) ; on ne tire que pendant son tour (redemander une réponse connue reste
  gratuit), on peut toujours noter et déplacer ses gemmes.
  **Hors de son tour, on prépare un coup** (`state.queued` et `runQueued` dans `app.ts`), un seul à la fois, envoyé dès que
  le tour arrive : **pré-tir** (« Pré-tirer en B4 ? », puis la même bulle en **gris** « En attente de votre tour » ; recliquer
  l'annule, viser ailleurs le déplace) ou **pré-soumission** (« Pré-soumettre », puis « Annuler la soumission » ; bouger une
  gemme l'annule). Au dernier tour, un pré-tir est oublié, une pré-soumission part. **Quand l'IA propose la première**, une **alerte** au-dessus
  de la grille (en haut des outils en plein écran) remplace la pastille : « Votre adversaire a fait une prédiction », « S'il a raison et
  que vous ne faites pas de contre-prédiction, vous perdez la partie. » **La graine d'un duel n'est jamais montrée** (elle donne le plateau
  de l'IA). Résultat : Gagné / Égalité / « Perdu, votre prédiction était
  fausse » ; si l'adversaire a proposé : « Gagné : l'adversaire a soumis un plateau erroné » ou « Perdu : l'adversaire a trouvé votre plateau » ; **en grand à gauche** le plateau de l'IA avec la proposition, **en vignette à droite**
  (au-dessous sur petit écran) le plateau du joueur avec les questions et la proposition de l'IA (**seules ses gemmes mal placées** sont en pointillés rouges) ; **toucher la vignette
  intervertit les deux** (la vignette est inerte).
- **Modèle** (`game/duel.ts`) : deux `GameSession` croisées ; l'IA ne reçoit que `knowledge('ai')` (réponses à ses
  propres questions). **L'IA ne triche jamais** : `game/ai/` n'importe le duel que pour des types (test qui lit ses sources).
- **IA** (`game/ai/`) : `belief.ts` (échantillon de plateaux compatibles, Gibbs, budget en tirs simulés, reproductible),
  `strategy.ts` (gain d'information), `levels.ts` (trois niveaux, données), `player.ts`. Dans le navigateur elle tourne dans
  un **Web Worker** (`ui/aiWorker.ts`, `ui/aiClient.ts` avec repli dans la page).
- **Historique** : un duel terminé entre dans l'historique du compte (colonnes `mode`, `level`, issue `draw`) et le profil montre
  ses résultats par niveau ; les statistiques d'entraînement ne comptent pas les duels. Un duel en cours n'est jamais envoyé.

## Duel en ligne (v4)

Règles : [`docs/regles.md`](docs/regles.md) (« Duel en ligne ») ; serveur : [`docs/backend.md`](docs/backend.md).

- **Parcours** : accueil → « Duel en ligne » (`#/salle` : extensions, « Créer », ses duels) → salle (`#/salle/<code>` : lien à
  partager, avec son **QR code sur écran tactile**, puis la page Plateau) → la partie commence, à la même adresse, quand les deux plateaux sont validés.
- **Vue de jeu et résultat** : ceux du duel contre l'IA. `RemoteDuel` prend la place de `Duel` : une image en lecture seule de la
  vue envoyée par l'arbitre, l'adversaire étant le camp `ai`. Un coup part à l'arbitre (`roomSync.play`) et ne s'affiche
  qu'avec sa réponse. La barre montre l'adversaire (point vert : connecté), le tour et « Abandonner » (avec confirmation) ; en plein écran, le tour seul.
- **À l'arrivée par le lien** : « Rejoindre » ou « Spectateur ». Place déjà prise, ou prise pendant qu'on choisit :
  spectateur d'office (`roomWatch.ts`, `watchPanel.ts`).
- **Spectateur** : une feuille par joueur (tirs, réponses, notes), **jamais les gemmes** avant la fin ; les plateaux et les
  propositions à la fin. L'arbitre compose cette vue (`OnlineDuel.spectate`). Les notes de chaque joueur partent en base
  pour cela (`sheet.ts`, trois secondes après le dernier trait).
- **Curseur de l'adversaire** : son curseur et son prénom (compte Google ; sinon « Adversaire ») se déplacent sur « Votre
  plateau » quand il survole un repère ou une case. D'un navigateur à l'autre, sans la base (`live.ts`, canal `aim:<code>`).
- **Fins sans proposition** : abandon, ou forfait après une semaine sans jouer à son tour (prononcé par la base) ; le titre
  du résultat le dit (`endingText`).
- **La partie locale** (entraînement ou duel contre l'IA) est mise de côté pendant un duel en ligne et retrouvée en le quittant.
  Les gemmes et les notes du joueur restent dans le navigateur, une entrée par salle (`orapa-training:rooms`), partagée
  entre les onglets.
- **Exploitation** : 120 appels par minute et par joueur au plus, salle supprimée après un an sans activité (par `keepalive()`).
  `tests/onlineGame.test.ts` joue une partie entre deux clients simulés et vérifie que le plateau adverse n'arrive qu'à la fin.
- Les duels en ligne n'entrent pas dans l'historique du compte (après la v4).

## Soumission et correction

- Comparaison exacte des gemmes (type, couleur, position, orientation, face de la rouge)
  entre la grille joueur et la mine cachée.
- **Égalité stricte** : il n'y a ni équivalence par tirs ni tolérance. Les ambiguïtés se lèvent
  avec des lasers et des sondes de cases ; si le joueur se trompe, c'est qu'il n'a pas assez
  cherché : c'est le cœur de l'entraînement.
- Le simulateur sert seulement au tir et à l'outil de vérification d'hypothèse du joueur.
- Fin de partie officielle : à deux joueurs, une proposition fausse fait perdre
  immédiatement. En entraînement, **une seule proposition** (`MAX_ATTEMPTS = 1` dans
  `game/session.ts`) ; la constante permet un mode plus indulgent.
- Après soumission : afficher la vraie mine et la proposition (gemmes en pointillés, vert ou rouge), le
  nombre de tirs et le temps écoulé ; les tirs en désaccord avec la proposition sont repérés dans l'historique.

## Stack et conventions

Choix techniques :

- **TypeScript + Vite**, rendu en **SVG** (ou canvas si les performances l'exigent) ;
  framework léger optionnel (Preact/Svelte) ou DOM direct.
- Tests unitaires avec **Vitest**.
- v1 : déploiement statique (GitHub Pages ou équivalent), aucun backend.
- v2 : backend géré **Supabase** (voir `docs/backend.md`) ; le front reste statique. Sans les
  variables `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`, le site fonctionne comme en v1.
- Interface et textes en **français** (prévoir une table de chaînes pour une
  éventuelle internationalisation).

Architecture (les fichiers marqués ✔ existent) :

```
src/
  game/        # logique pure, sans DOM, entièrement testable
    constants.ts   # ✔ dimensions de la grille
    geometry.ts    # ✔ polygones convexes entiers, relation apart/point/segment/overlap
    board.ts       # ✔ cases, 36 points d'entrée/sortie, directions
    colors.ts      # ✔ couleurs des gemmes, table de mélange du rayon
    gems.ts        # ✔ formes en données ; rotation, retournement (rouge seule), poses
    placement.ts   # ✔ règles de placement a à d, recouvrement, doublons
    laser.ts       # ✔ propagation du rayon, shoot / shootAll
    visibility.ts  # ✔ règle e : gemmes atteignables en ligne droite
    examples.ts    # ✔ disposition du schéma du livret (tests et banc d'essai)
    rng.ts         # ✔ PRNG à graine
    generate.ts    # ✔ génération aléatoire à graine, version du générateur ; `randomVisibleLayout` (plateau valide a à e)
    boardCode.ts   # ✔ code de partage d'un plateau (encodage, décodage validé)
    duel.ts        # ✔ duel contre l'IA : deux plateaux cachés, tours, règle de fin du livret, cloisonnement
    duelSave.ts    # ✔ sauvegarde locale du duel, validation stricte
    remoteDuel.ts  # ✔ duel en ligne dans le navigateur : la vue envoyée par l'arbitre, lue comme un `Duel`
    onlineDuel.ts  # ✔ duel en ligne : partie rejouée depuis ses coups, vue d'un joueur (plateau adverse caché)
    ai/            # ✔ l'IA : poses.ts, belief.ts, strategy.ts, levels.ts, player.ts (ne reçoit jamais le plateau adverse)
    session.ts     # ✔ partie en cours : mine privée, tirs, sondes, soumission ; seule porte d'entrée de l'UI
    verify.ts      # ✔ correction par égalité stricte, détail gemme par gemme
    probe.ts       # ✔ « Qu'y a-t-il en E4 ? »
    save.ts        # ✔ format de la sauvegarde locale et validation stricte
    notes.ts       # ✔ notes : marque « vide », traits (crayon, ligne droite), gomme, annuler / rétablir
    record.ts      # ✔ enregistrement d'une partie terminée (table `games`)
    solution.ts    # ✔ solution du joueur : poser, pivoter, retourner la rouge, règles, comparaison aux tirs
  ui/          # composants, interactions pointeur, rendu SVG
    app.ts         # ✔ état de l'application, partie, historique des tirs
    board.ts       # ✔ cadre SVG de la grille, repères du bord, marques des tirs et des sondes
    playBoard.ts   # ✔ la grille de jeu unique (tirs, sondes, gemmes posées, notes, simulation)
    solutionBoard.ts # ✔ gemmes : réserve (onglet « Gemmes »), dessin d'une gemme, boutons ↻ ⇋
    notesBoard.ts  # ✔ bouton « Tir », onglets « Gemmes » et « Crayon » (outils, encres), pied de grille
    resultBoard.ts # ✔ écran de résultat : vraie mine et proposition
    storage.ts     # ✔ accès protégé au localStorage
    rules.ts       # ✔ page « Règles » (schémas tirés des données du jeu)
    router.ts      # ✔ routeur par adresse : accueil, partie, règles, historique, profil, confidentialité
    header.ts      # ✔ barre du haut (titre + version, Nouvelle partie, Règles ; Historique, Profil, Connexion)
    home.ts        # ✔ vue Accueil : partie en cours, nouvelle partie
    strings.ts     # ✔ table de chaînes de l'interface
    palette.ts     # ✔ couleurs d'affichage des gemmes et des rayons
    html.ts        # ✔ échappement du texte venant de l'extérieur (graine, nom du compte) : à utiliser partout
    history.ts     # ✔ page « Historique »
    profile.ts     # ✔ page « Profil » (nom, statistiques)
    privacy.ts     # ✔ page « Confidentialité » (connecté) : suppression du compte, rien d'autre
    format.ts      # ✔ durées, dates
    historyLayout.ts # ✔ historique sur une ou deux colonnes selon la place
    historyCards.ts # ✔ cartes de l'historique : tirs et sondes (« B6 = ● »), pastilles de couleur
    scrollbar.ts   # ✔ barre de défilement légère en surimpression (historique des tirs)
    duelPanel.ts   # ✔ duel : fenêtre des options, page Plateau, plateau du joueur, indication du tour
    roomPanel.ts   # ✔ duel en ligne : page des salles, barre de la salle et de la partie, plateau validé
    roomQr.ts      # ✔ QR code du lien d'invitation
    watchPanel.ts  # ✔ duel en ligne sans y jouer : rejoindre ou regarder, vue du spectateur
    aiClient.ts    # ✔ accès à l'IA : Web Worker (aiWorker.ts) ou calcul dans la page
    colorblind.ts  # ✔ mode daltonien : choix mémorisé, palette et motifs (palette.ts)
  backend/     # v2 : Supabase (chargé à la demande, absent sans configuration)
    config.ts      # ✔ variables VITE_SUPABASE_*
    auth.ts        # ✔ connexion Google, jeton anonyme du duel en ligne
    games.ts       # ✔ enregistrement et lecture des parties (table `games`)
    rooms.ts       # ✔ salles du duel en ligne (fonctions SQL, arbitre)
    live.ts        # ✔ canal temps réel d'une salle : signal vide « a changé », présence, visée de l'adversaire
    poller.ts      # ✔ rythme de relecture d'une salle (signal, sinon toutes les 3 s)
    roomSync.ts    # ✔ salle et partie tenues à jour dans ce navigateur
    roomWatch.ts   # ✔ la même chose pour un spectateur
    sheet.ts       # ✔ envoi des notes du joueur, pour les spectateurs
    outbox.ts      # ✔ file d'envoi locale, un utilisateur par entrée
    sync.ts        # ✔ synchronisation espacée des parties en cours
    index.ts       # ✔ crée le client
  main.ts
arbiter/       # arbitre du duel en ligne (Edge Function Supabase, moteur Deno), hors de src/ : le site ne l'importe jamais
  handler.ts       # ✔ demandes des joueurs (état, plateau, coup, abandon) et des spectateurs
  supabase.ts      # ✔ identité du joueur et fonctions `arbiter_…` de la base
  main.ts          # ✔ point d'entrée, construit dans supabase/functions/ (non versionné)
tests/         # Vitest ; helpers.ts fournit `place`, un PRNG et des dispositions aléatoires valides
supabase/      # migrations SQL (v2) et tests de sécurité par ligne (`npm run test:db`)
docs/          # règles du jeu, roadmap, backend
```

Règles :

- **Séparer strictement `game/` (logique) et `ui/` (affichage).** `game/` n'importe
  jamais le DOM ; c'est ce qui rend les règles testables.
- Les gemmes sont décrites comme **données** (polygones sur une grille de cases),
  pas comme des cas spéciaux dans le code ; « retournable » est une propriété de la
  donnée (vraie pour la rouge seule).
- Ne jamais exposer la mine cachée à l'UI avant la soumission/révélation, hormis
  via la fonction de tir.
- Garder les dimensions, couleurs et ensemble de gemmes configurables en un seul
  endroit.
- Tout accès au stockage du navigateur dans un `try/catch` : le jeu doit fonctionner sans.

## Commandes

```
npm install          # dépendances
npm run dev          # serveur de développement (http://localhost:5173, joignable sur le réseau local)
npm test             # tests Vitest
npm run lint         # ESLint
npm run format       # Prettier (format:check pour vérifier seulement)
npm run typecheck    # TypeScript sans émission
npm run test:db      # tests SQL (sécurité par ligne) ; demande un Postgres, voir docs/backend.md
npm run arbiter:build   # construit l'arbitre du duel en ligne
npm run arbiter:deploy  # construit et publie l'arbitre sur Supabase
npm run build        # contrôle des types + build statique dans dist/
npm run preview      # sert dist/ comme en production
```

La CI (`.github/workflows/ci.yml`) lance lint, format, typecheck, tests et builds (site et arbitre) à chaque
push. Le déploiement (`deploy.yml`) publie l'arbitre sur Supabase, puis `dist/` sur GitHub Pages, à chaque push sur `main`.

### Tester sur téléphone

- **Localement :** `npm run dev` écoute sur toutes les interfaces ; ouvrir l'adresse
  « Network » affichée, depuis un téléphone sur le même réseau Wi-Fi.
- **Depuis le cloud :** le serveur de développement tourne dans le conteneur de la session
  et son port n'est pas public. L'application Claude peut l'afficher (la session signale le
  port 5173) ; sinon, passer par GitHub Pages.
- **URL publique :** GitHub Pages, après avoir fusionné sur `main` et activé Pages
  (Settings → Pages → Source : « GitHub Actions »).

## Feuille de route

Résumé ; détail, tailles et critères de fin d'étape dans
[`docs/roadmap.md`](docs/roadmap.md). Une étape porte le numéro de la version qu'elle
prépare : v0.1 à v0.11 construisent la **v1**, v1.1 à v1.6 la **v2**, v2.1 à v2.7 la **v3**,
v3.1 à v3.7 la **v4**.

**Vers la v1 : jeu complet + sauvegarde locale**

- v0.1 Socle (Vite, TS, Vitest, CI, déploiement) : **fait**.
- v0.2 Modèle de données et géométrie, règles de placement a à d : **fait**.
- v0.3 Simulateur de laser (tests : exemples du livret) : **fait**.
- v0.4 Visibilité des gemmes (règle e) : **fait**.
- v0.5 Générateur à graine : **fait**.
- v0.6 UI : grille et tirs : **fait**.
- v0.7 UI : grille de solution (glisser-déposer, rotation, retournement de la rouge) : **fait**.
- v0.8 UI : notes et dessin : **fait**.
- v0.9 Soumission, correction, écran de résultat : **fait**.
- v0.10 Sauvegarde locale de la partie en cours : **fait**.
- v0.11 Page « Règles », accessibilité, mobile : **fait**.

**Vers la v2 : comptes, historique, profil**

- v1.1 Choix du backend (**fait**, Supabase). v1.2 Vues (accueil, partie, profil), navigation et
  connexion Google (**fait**). v1.3 Modèle de données et sécurité par utilisateur, parties en cours
  et terminées (**fait**). v1.4 Parties enregistrées et historique (**fait**). v1.5 Vue Profil (nom,
  % de victoires, moyenne de tirs avant victoire) (**fait**, historique en page séparée). v1.6 Vie
  privée et exploitation (**fait**). En service (voir `docs/backend.md`).

**Vers la v3 : plateau personnalisé et duel contre une IA**

- v2.1 Éditeur de plateau, v2.2 Modèle du duel, v2.3 IA : connaissance du plateau adverse, v2.4 IA :
  stratégie et niveaux, v2.5 Interface du duel, v2.6 Sauvegarde et historique, v2.7 Équilibrage et mode
  daltonien : **faits** (v3.0.0, migration appliquée). Reste le réglage des niveaux sur de vraies parties.

**Vers la v4 : duel en direct**

- v3.1 Décisions d'architecture (**fait** : Edge Functions et Realtime de Supabase, jeton anonyme sans compte
  obligatoire, IA toujours calculée dans le navigateur). v3.2 Joueurs et salles (**fait**). v3.3 Arbitre (**fait** : `arbiter/`,
  réutilise `src/game/` ; à publier par `npm run arbiter:deploy`). v3.4 Temps réel (**fait** : signal sans contenu, le site
  relit ensuite l'arbitre). v3.5 Interface (**fait**). v3.6 Coupures et abandon (**fait**). v3.7 Sécurité et mise en ligne
  (**fait**, v4.0.1).

## Questions ouvertes

- **Dimensions des gemmes** : lues sur les schémas, à confirmer sur les pièces (surtout le
  grand triangle, supposé identique en bleu et en blanc, et le losange blanc). Formes des
  extensions données par le propriétaire : Diamant = demi-losange 2×1 (triangle de base 2,
  hauteur 1) ; Corps noir = base rectangulaire 2×1.
- ~~Contact entre gemmes (règle d)~~ : confirmé par le propriétaire, deux gemmes ne se touchent
  que par un **point** (jamais un segment) ; voir `docs/regles.md`.
- ~~Soumission en entraînement~~ : décidé en v0.9, une seule tentative (`MAX_ATTEMPTS`).
- ~~« Sonder une case »~~ : décidé en v0.9, proposée et comptée à part des lasers.
- ~~Une partie abandonnée compte-t-elle comme perdue dans le pourcentage de victoires (v2) ?~~
  Décidé en v1.1 : oui. (L'abandon a depuis été retiré, 2.0.1 ; les anciennes parties comptent toujours.)
- Limite de tirs imposée, ou simple compteur indicatif ?
- ~~Supabase ou Firebase pour la v2 ?~~ Décidé en v1.1 : Supabase.
- ~~Duel (v3) : « en même temps » ou tour par tour ? règle de fin ?~~ Décidé en v3.0.0 : tours alternés, règle du livret.
- Faut-il un mode « tutoriel » expliquant les effets de chaque gemme ?
