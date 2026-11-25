/**
 * Format de la sauvegarde locale et validation. Une sauvegarde lue dans le navigateur peut être
 * vide, ancienne, tronquée ou modifiée à la main : `parseSave` ne renvoie une partie que si tout
 * est cohérent, sinon null, et le jeu repart d'une partie neuve sans jamais planter.
 */
import { parseCell, parseEntryLabel } from './board';
import type { Mine } from './generate';
import { ALL_GEM_IDS, BASE_GEM_IDS, GEM_SHAPES, type GemId, type Placement } from './gems';
import type { CellMark, Ink, Notes, Stroke } from './notes';
import { validatePlacements } from './placement';
import { MAX_ATTEMPTS, validOrder, type GameStatus, type SessionSnapshot } from './session';
import type { Solution } from './solution';

/** À incrémenter quand le format change de façon incompatible : l'ancienne sauvegarde est alors ignorée. */
export const SAVE_VERSION = 1;

export interface SaveData {
  version: typeof SAVE_VERSION;
  savedAt: number;
  session: SessionSnapshot;
  solution: Solution;
  notes: Notes;
  /** Confirmations des tirs et sondes désactivées pour cette partie. */
  skipConfirm: boolean;
  /** Identifiant et date de début de la partie (v2, historique) ; absents des anciennes sauvegardes. */
  gameId?: string;
  startedAt?: number;
  /**
   * Compte auquel la partie est reliée sur le serveur (parties en cours côté serveur) ; absent : partie
   * seulement locale. Sert à ne jamais envoyer la partie d'un compte sous un autre.
   */
  owner?: string;
}

/** Identifiant de partie : un UUID (voir la table `games`). */
export const GAME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isInt = (value: unknown): value is number => Number.isInteger(value);
export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function parsePlacement(value: unknown): Placement | null {
  if (!isRecord(value) || !isRecord(value['orientation'])) return null;
  const { gem, col, row } = value;
  const { rotation, flipped } = value['orientation'];
  if (typeof gem !== 'string' || !(gem in GEM_SHAPES)) return null;
  if (!isInt(col) || !isInt(row) || !isInt(rotation) || rotation < 0 || rotation > 3) return null;
  if (typeof flipped !== 'boolean') return null;
  return {
    gem: gem as GemId,
    orientation: { rotation: rotation as 0 | 1 | 2 | 3, flipped },
    col,
    row,
  };
}

function parseMine(value: unknown): Mine | null {
  if (!isRecord(value) || !Array.isArray(value['placements'])) return null;
  const { seed, generatorVersion } = value;
  if (typeof seed !== 'string' || !isInt(generatorVersion)) return null;
  const placements = value['placements'].map(parsePlacement);
  if (placements.some((p) => p === null)) return null;
  const list = placements as Placement[];
  // Les gemmes de la partie de base, une fois chacune, plus au plus le Diamant et le Corps noir,
  // posées selon les règles.
  const gems = list.map((p) => p.gem);
  const expected = ALL_GEM_IDS.filter((gem) => BASE_GEM_IDS.includes(gem) || gems.includes(gem));
  if ([...gems].sort().join() !== [...expected].sort().join()) return null;
  if (validatePlacements(list).length > 0) return null;
  return { seed, generatorVersion, placements: list };
}

function parseLabels(value: unknown, valid: (label: string) => boolean): string[] | null {
  if (!Array.isArray(value)) return null;
  const labels = value.filter((v): v is string => typeof v === 'string');
  if (labels.length !== value.length || !labels.every(valid)) return null;
  return new Set(labels).size === labels.length ? labels : null;
}

const STATUSES: readonly GameStatus[] = ['playing', 'won', 'lost', 'abandoned'];

export function parseSnapshot(value: unknown): SessionSnapshot | null {
  if (!isRecord(value)) return null;
  const mine = parseMine(value['mine']);
  const shots = parseLabels(value['shots'], (label) => parseEntryLabel(label) !== null);
  const probes = parseLabels(value['probes'], (label) => parseCell(label) !== null);
  const { attempts, status, elapsedMs } = value;
  if (mine === null || shots === null || probes === null) return null;
  if (!isInt(attempts) || attempts < 0 || attempts > MAX_ATTEMPTS) return null;
  if (typeof status !== 'string' || !STATUSES.includes(status as GameStatus)) return null;
  if (!isFiniteNumber(elapsedMs) || elapsedMs < 0) return null;
  const snapshot: SessionSnapshot = {
    mine,
    shots,
    probes,
    attempts,
    status: status as GameStatus,
    elapsedMs,
  };
  // Facultatif (absent des anciennes sauvegardes) ; s'il est là, il doit être cohérent avec les listes.
  const order = value['order'];
  if (order !== undefined) {
    if (typeof order !== 'string' || !validOrder(order, shots.length, probes.length)) return null;
    snapshot.order = order;
  }
  return snapshot;
}

/** La solution doit porter exactement sur les gemmes de la partie (`gems`). */
export function parseSolution(value: unknown, gems: readonly GemId[]): Solution | null {
  if (!isRecord(value)) return null;
  const result: Partial<Record<GemId, Placement | null>> = {};
  for (const gem of gems) {
    const entry = value[gem];
    if (entry === null) {
      result[gem] = null;
      continue;
    }
    const placement = parsePlacement(entry);
    if (placement === null || placement.gem !== gem) return null;
    result[gem] = placement;
  }
  return result as Solution;
}

const MARKS: readonly CellMark[] = ['red', 'yellow', 'blue', 'white', 'empty', 'maybe'];
const INKS: readonly Ink[] = ['ink', 'black', 'red', 'yellow', 'blue'];
const MAX_STROKES = 2000;
const MAX_POINTS = 5000;

function parseStroke(value: unknown): Stroke | null {
  if (!isRecord(value) || !Array.isArray(value['points'])) return null;
  // « green » : ancienne encre verte, supprimée ; ses traits redeviennent noirs.
  const ink = value['ink'] === 'green' ? 'ink' : value['ink'];
  if (typeof ink !== 'string' || !INKS.includes(ink as Ink)) return null;
  if (value['points'].length === 0 || value['points'].length > MAX_POINTS) return null;
  const points = value['points'].map((p): [number, number] | null =>
    Array.isArray(p) && p.length === 2 && isFiniteNumber(p[0]) && isFiniteNumber(p[1])
      ? [p[0], p[1]]
      : null,
  );
  if (points.some((p) => p === null)) return null;
  return { ink: ink as Ink, points: points as [number, number][] };
}

export function parseNotes(value: unknown): Notes | null {
  if (!isRecord(value) || !isRecord(value['marks']) || !Array.isArray(value['strokes']))
    return null;
  const marks: Record<string, CellMark> = {};
  for (const [cell, mark] of Object.entries(value['marks'])) {
    // « grey » : ancienne marque « grisée », devenue « vide » (stries).
    const current = mark === 'grey' ? 'empty' : mark;
    if (
      parseCell(cell) === null ||
      typeof current !== 'string' ||
      !MARKS.includes(current as CellMark)
    ) {
      return null;
    }
    marks[cell] = current as CellMark;
  }
  if (value['strokes'].length > MAX_STROKES) return null;
  const strokes = value['strokes'].map(parseStroke);
  if (strokes.some((stroke) => stroke === null)) return null;
  return { marks, strokes: strokes as Stroke[] };
}

/** Lit une sauvegarde déjà décodée du JSON. Renvoie null si elle n'est pas entièrement valide. */
export function parseSave(raw: unknown): SaveData | null {
  if (!isRecord(raw) || raw['version'] !== SAVE_VERSION) return null;
  const session = parseSnapshot(raw['session']);
  const solution =
    session === null
      ? null
      : parseSolution(
          raw['solution'],
          session.mine.placements.map((p) => p.gem),
        );
  const notes = parseNotes(raw['notes']);
  const savedAt = raw['savedAt'];
  if (session === null || solution === null || notes === null || !isFiniteNumber(savedAt)) {
    return null;
  }
  // Absent des anciennes sauvegardes : les confirmations restent alors actives.
  const skipConfirm = raw['skipConfirm'] === true;
  const data: SaveData = { version: SAVE_VERSION, savedAt, session, solution, notes, skipConfirm };
  // Identifiant et début : facultatifs, mais s'ils sont là ils doivent être valides.
  const { gameId, startedAt } = raw;
  if (gameId !== undefined) {
    if (typeof gameId !== 'string' || !GAME_ID.test(gameId)) return null;
    data.gameId = gameId;
  }
  if (startedAt !== undefined) {
    if (!isFiniteNumber(startedAt) || startedAt < 0 || startedAt > savedAt) return null;
    data.startedAt = startedAt;
  }
  const { owner } = raw;
  if (owner !== undefined) {
    if (typeof owner !== 'string' || owner.length < 1 || owner.length > 64) return null;
    data.owner = owner;
  }
  return data;
}
