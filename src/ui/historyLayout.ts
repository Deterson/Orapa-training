/**
 * Disposition de l'historique des tirs : une colonne tant que tout tient dans la hauteur de la grille ; sinon
 * deux colonnes, la première (à gauche, à l'emplacement de la colonne unique) remplie d'abord, la seconde (à
 * droite) ensuite ; la barre de défilement légère n'apparaît que si deux colonnes ne suffisent pas.
 *
 * L'historique est collé au bord gauche de la page. Deux façons de faire de la place à sa droite, par ordre de
 * préférence :
 *  - « gap » : la colonne en plus s'ouvre dans l'espace entre l'historique et la grille, sans rien déplacer ;
 *  - « shift » : pas assez d'espace, mais un grand écran : la colonne de l'historique s'élargit et la grille
 *    rétrécit un peu (voir le CSS, `data-hist-fit`). Cette place est réservée dès le début (vide), pour que le
 *    passage à deux colonnes ne déplace rien.
 */

/** Largeur de fenêtre à partir de laquelle on peut élargir la page pour une seconde colonne (en `rem`). */
export const WIDE_QUERY = '(min-width: 88rem)';

/** Distance minimale, en pixels, entre la seconde colonne ouverte dans l'espace libre et la grille. */
const EDGE = 8;

export type HistoryFit = 'gap' | 'shift';

/**
 * Comment loger une seconde colonne : dans l'espace libre à droite de l'historique s'il est assez large pour la
 * contenir (la largeur d'une colonne et de son écart), sinon en élargissant sa colonne sur grand écran, sinon
 * pas du tout.
 */
export function chooseFit(space: number, columnWidth: number, wide: boolean): HistoryFit | null {
  if (space >= columnWidth + EDGE) return 'gap';
  return wide ? 'shift' : null;
}

/** Nombre de cartes qui tiennent dans une colonne de cette hauteur (au moins une). */
export function capacity(available: number, card: number, gap: number): number {
  if (!(card > 0)) return 1;
  return Math.max(1, Math.floor((available + gap) / (card + gap)));
}

export interface HistoryPlan {
  cols: 1 | 2;
  /** Cartes par colonne en mode deux colonnes ; sans objet pour une seule. */
  rows: number;
}

/**
 * Une colonne si tout tient (ou si deux colonnes sont impossibles) ; sinon deux, la première remplie d'abord
 * tant que deux colonnes suffisent, puis réparties à parts égales (la liste défile alors).
 * `capacityOne` : capacité d'une colonne seule ; `capacityTwo` : capacité mesurée en mode deux colonnes (en mode
 * « shift », la grille est un peu plus petite, donc les colonnes aussi).
 */
export function planHistory(
  count: number,
  capacityOne: number,
  capacityTwo: number,
  canTwo: boolean,
): HistoryPlan {
  if (!canTwo || count <= capacityOne) return { cols: 1, rows: count };
  return { cols: 2, rows: count <= 2 * capacityTwo ? capacityTwo : Math.ceil(count / 2) };
}

function maxHeightOf(body: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(body).maxHeight);
}

/** Mesure l'espace restant pour la liste (hauteur maximale de la zone moins le compteur) et la hauteur d'une carte. */
function measure(
  body: HTMLElement,
  list: HTMLElement,
): { available: number; card: number; gap: number } | null {
  const max = maxHeightOf(body);
  const first = list.firstElementChild as HTMLElement | null;
  if (!Number.isFinite(max) || !first) return null;
  const gap = Number.parseFloat(getComputedStyle(list).rowGap) || 6;
  return { available: max - (list.offsetTop - body.offsetTop), card: first.offsetHeight, gap };
}

/** Largeur d'une colonne d'historique et de son écart, en pixels (12 rem + 6 px, comme le CSS). */
function columnWidth(): number {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return 12 * rem + 6;
}

/**
 * Applique la disposition à la page affichée : `data-hist-cols` et `data-hist-fit` sur `.play`, `data-cols` et
 * `--rows` sur la liste. À appeler après chaque affichage et au redimensionnement.
 */
export function layoutHistory(root: ParentNode, wide = matchMedia(WIDE_QUERY).matches): void {
  const play = root.querySelector<HTMLElement>('.play');
  const aside = root.querySelector<HTMLElement>('.play-history');
  const body = aside?.querySelector<HTMLElement>('.scroll-body');
  const list = body?.querySelector<HTMLElement>('.history') ?? null;
  if (!play || !aside || !body) return;
  // On repart d'une seule colonne pour mesurer.
  play.removeAttribute('data-hist-cols');
  play.removeAttribute('data-hist-fit');
  list?.removeAttribute('data-cols');
  list?.style.removeProperty('--rows');
  // Espace libre entre la colonne unique de l'historique et le plateau (négatif quand ils sont empilés).
  const center = play.querySelector<HTMLElement>('.play-center');
  const space = center
    ? center.getBoundingClientRect().left - aside.getBoundingClientRect().right
    : 0;
  const fit = chooseFit(space, columnWidth(), wide);
  if (fit === null) return;
  // En mode « shift », la place de la seconde colonne est réservée dès le premier tir (vide, à droite de la
  // colonne unique) : le passage à deux colonnes ne déplace rien.
  if (fit === 'shift') play.setAttribute('data-hist-fit', fit);
  if (!list) return;
  const count = list.children.length;
  const one = measure(body, list);
  if (!one || count === 0) return;
  const capacityOne = capacity(one.available, one.card, one.gap);
  if (count <= capacityOne) return;
  play.setAttribute('data-hist-cols', '2');
  if (fit === 'gap') play.setAttribute('data-hist-fit', fit);
  list.setAttribute('data-cols', '2');
  // La grille a déjà sa taille définitive (en « shift », elle est réduite avant la mesure) : même capacité.
  const plan = planHistory(count, capacityOne, capacityOne, true);
  list.style.setProperty('--rows', String(plan.rows));
}
