/**
 * Routeur par adresse (hash) : accueil, partie, plateau du duel, salles du duel en ligne, règles, historique,
 * profil, confidentialité.
 * Les anciennes adresses (`#regles`, `#historique`, `#profil`, `#confidentialite`, `#jeu`) restent
 * comprises : des liens déjà partagés continuent de marcher.
 */
export type View =
  'home' | 'game' | 'duel' | 'rooms' | 'room' | 'rules' | 'history' | 'profile' | 'privacy';

const ROUTES: Record<View, string> = {
  home: '#/',
  game: '#/partie',
  duel: '#/duel',
  rooms: '#/salle',
  // Une salle a son code dans l'adresse : voir `roomHash`.
  room: '#/salle',
  rules: '#/regles',
  history: '#/historique',
  profile: '#/profil',
  privacy: '#/confidentialite',
};

/** La page demandée par une adresse ; l'accueil par défaut. */
export function parseRoute(hash: string): View {
  if (parseRoomCode(hash) !== null) return 'room';
  const path = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  switch (path) {
    case 'partie':
    case 'jeu':
      return 'game';
    case 'duel':
      return 'duel';
    case 'salle':
      return 'rooms';
    case 'regles':
      return 'rules';
    case 'historique':
      return 'history';
    case 'profil':
      return 'profile';
    case 'confidentialite':
      return 'privacy';
    default:
      return 'home';
  }
}

/** Le code de la salle demandée par une adresse (`#/salle/<code>`), ou null. */
export function parseRoomCode(hash: string): string | null {
  return /^#\/salle\/([0-9a-f]{10})\/*$/.exec(hash)?.[1] ?? null;
}

/** L'adresse d'une salle : la fin du lien d'invitation. */
export function roomHash(code: string): string {
  return `${ROUTES.room}/${code}`;
}

/** L'adresse d'une page, à mettre dans un lien. */
export function routeHash(view: View): string {
  return ROUTES[view];
}
