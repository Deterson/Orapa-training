/**
 * Accès à la sauvegarde locale. Tout est protégé par try/catch : navigation privée, stockage
 * plein ou désactivé, données corrompues… dans tous les cas le jeu continue sans sauvegarde.
 */
import { type DuelSaveData, parseDuelSave } from '../game/duelSave';
import type { GemId } from '../game/gems';
import type { Notes } from '../game/notes';
import { type SaveData, isRecord, parseNotes, parseSave, parseSolution } from '../game/save';
import type { Solution } from '../game/solution';
import { cellLabel, parseCell, parseEntryLabel } from '../game/board';
import type { Pending } from './board';

/** Clé du navigateur. Le numéro de version du format est dans les données, pas dans la clé. */
export const SAVE_KEY = 'orapa-training:save';
/** Clé du duel en cours (une partie de duel à la fois, indépendante de la partie d'entraînement). */
export const DUEL_SAVE_KEY = 'orapa-training:duel';

type Backend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SaveStore<T = SaveData> {
  /** Vrai si le navigateur accepte d'écrire (faux en navigation privée stricte, par exemple). */
  readonly available: boolean;
  /** La sauvegarde valide, ou null (absente, illisible, ancienne ou modifiée). */
  load(): T | null;
  /** Renvoie faux si l'écriture a échoué. */
  save(data: T): boolean;
  clear(): void;
}

function createStore<T>(
  key: string,
  parse: (raw: unknown) => T | null,
  backend: Backend | null,
): SaveStore<T> {
  const attempt = <R>(action: (storage: Backend) => R, fallback: R): R => {
    if (backend === null) return fallback;
    try {
      return action(backend);
    } catch {
      return fallback;
    }
  };

  const available = attempt((storage) => {
    const probe = `${key}:probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return true;
  }, false);

  return {
    available,
    load: () =>
      attempt((storage) => {
        const text = storage.getItem(key);
        if (text === null) return null;
        let decoded: unknown = null;
        try {
          decoded = JSON.parse(text);
        } catch {
          // Texte qui n'est pas du JSON : traité comme une sauvegarde invalide, ci-dessous.
        }
        const data = parse(decoded);
        // Une sauvegarde illisible ne sert plus à rien : on la supprime pour ne pas la reproposer.
        if (data === null) storage.removeItem(key);
        return data;
      }, null),
    save: (data) =>
      attempt((storage) => {
        storage.setItem(key, JSON.stringify(data));
        return true;
      }, false),
    clear: () => attempt((storage) => storage.removeItem(key), undefined),
  };
}

export function createSaveStore(backend: Backend | null): SaveStore {
  return createStore(SAVE_KEY, parseSave, backend);
}

export function createDuelStore(backend: Backend | null): SaveStore<DuelSaveData> {
  return createStore(DUEL_SAVE_KEY, parseDuelSave, backend);
}

/** Clé des brouillons du duel en ligne : la partie est sur le serveur, les gemmes posées et les notes ici. */
export const ROOM_DRAFTS_KEY = 'orapa-training:rooms';
/** Au-delà, les brouillons les plus anciens sont oubliés. */
const MAX_ROOM_DRAFTS = 30;

/** Ce que le joueur pose dans une salle : son plateau à valider (`board`), puis sa recherche (`play`). */
export type DraftStage = 'board' | 'play';

/** Coup enregistré hors de son tour : il part dès que le tour du joueur arrive. */
export type Queued = Pending | { kind: 'propose' };

export interface RoomDraft {
  solution: Solution;
  notes: Notes;
  queued?: Queued | null;
}

/** Le coup enregistré, ou null (absent, ou modifié à la main). */
function parseQueued(value: unknown): Queued | null {
  if (!isRecord(value)) return null;
  const { kind, label, cell } = value;
  if (kind === 'propose') return { kind };
  if (kind === 'fire' && typeof label === 'string') {
    const entry = parseEntryLabel(label);
    return entry && { kind, label: entry.label };
  }
  if (kind === 'probe' && typeof cell === 'string') {
    const position = parseCell(cell);
    return position && { kind, cell: cellLabel(position) };
  }
  return null;
}

export interface RoomDrafts {
  load(code: string, stage: DraftStage, gems: readonly GemId[]): RoomDraft | null;
  /** N'écrit que si ce brouillon a changé ici : un onglet au repos n'efface pas le travail d'un autre. */
  save(code: string, stage: DraftStage, draft: RoomDraft): void;
}

export function createRoomDrafts(
  backend: Backend | null,
  now: () => number = Date.now,
): RoomDrafts {
  const store = createStore(ROOM_DRAFTS_KEY, (raw) => (isRecord(raw) ? raw : null), backend);
  const savedAt = (entry: unknown): number =>
    isRecord(entry) && typeof entry['savedAt'] === 'number' ? entry['savedAt'] : 0;
  /** Le dernier brouillon lu ou écrit par cet onglet, par salle. */
  const known = new Map<string, string>();
  const textOf = (stage: DraftStage, { solution, notes, queued }: RoomDraft): string =>
    JSON.stringify([stage, solution, notes, queued ?? null]);
  return {
    load: (code, stage, gems) => {
      const entry = store.load()?.[code];
      if (!isRecord(entry) || entry['stage'] !== stage) return null;
      const solution = parseSolution(entry['solution'], gems);
      const notes = parseNotes(entry['notes']);
      if (!solution || !notes) return null;
      const draft = { solution, notes, queued: parseQueued(entry['queued']) };
      known.set(code, textOf(stage, draft));
      return draft;
    },
    save: (code, stage, draft) => {
      const text = textOf(stage, draft);
      if (known.get(code) === text) return;
      const others = Object.entries(store.load() ?? {})
        .filter(([other]) => other !== code)
        .sort(([, a], [, b]) => savedAt(b) - savedAt(a))
        .slice(0, MAX_ROOM_DRAFTS - 1);
      const entry = { stage, savedAt: now(), ...draft };
      if (store.save({ ...Object.fromEntries(others), [code]: entry })) known.set(code, text);
    },
  };
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Même lire window.localStorage peut lever une exception (cookies bloqués).
    return null;
  }
}

/** La sauvegarde dans le localStorage du navigateur. */
export function browserSaveStore(): SaveStore {
  return createSaveStore(browserStorage());
}

/** La sauvegarde du duel dans le localStorage du navigateur. */
export function browserDuelStore(): SaveStore<DuelSaveData> {
  return createDuelStore(browserStorage());
}

/** Les brouillons du duel en ligne dans le localStorage du navigateur. */
export function browserRoomDrafts(): RoomDrafts {
  return createRoomDrafts(browserStorage());
}
