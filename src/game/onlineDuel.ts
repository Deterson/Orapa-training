/**
 * Le duel en ligne, côté arbitre : les deux plateaux et la liste des coups suffisent à retrouver l'état de la
 * partie (les coups sont rejoués). Les règles sont celles de `Duel` : l'hôte de la salle y tient le camp
 * `player`, l'invité le camp `ai`. Logique pure, sans DOM ni réseau.
 *
 * `view` est la seule chose envoyée à un joueur : le plateau adverse n'y figure qu'une fois la partie finie.
 */
import { cellLabel, parseCell, parseEntryLabel } from './board';
import { RESULT_COLOR_LABELS } from './colors';
import { type Camp, Duel, type DuelStatus, isValidBoard } from './duel';
import { type Extensions, type Placement, gemsFor } from './gems';
import { ABSORBED } from './laser';
import type { ProbeContent } from './probe';
import { type Notes, emptyNotes } from './notes';
import { isInt, isRecord, parseNotes, parsePlacement } from './save';
import type { ProbeRecord, ShotRecord } from './session';

/** Place dans la salle : celui qui l'a créée, celui qui l'a rejointe. */
export type Seat = 'host' | 'guest';

export type Move =
  { kind: 'fire' | 'probe'; target: string } | { kind: 'propose'; guess: Placement[] };

export interface PlayedMove {
  seat: Seat;
  move: Move;
}

/** Fin sans proposition : abandon, ou une semaine sans jouer alors que c'était son tour. */
export type Ending = 'resigned' | 'forfeit';

export interface EarlyEnd {
  reason: Ending;
  winner: Seat;
}

export interface OnlineGame {
  code: string;
  extensions: Extensions;
  first: Seat;
  boards: Record<Seat, readonly Placement[]>;
  moves: readonly PlayedMove[];
  /** Null tant que la partie continue, ou si elle s'est finie sur une proposition. */
  end: EarlyEnd | null;
}

/** Réponse à un coup, telle qu'elle est notée en base. */
export type Answer =
  Pick<ShotRecord, 'exit' | 'color'> | Pick<ProbeRecord, 'content'> | { correct: boolean };

interface Questions {
  shots: readonly ShotRecord[];
  probes: readonly ProbeRecord[];
}

/** La partie telle qu'un joueur a le droit de la voir. */
export interface OnlineView {
  /** Nombre de coups joués dans la partie : le prochain porte le numéro `moves + 1`. */
  moves: number;
  /** Ce joueur a joué en premier. */
  first: boolean;
  /** À lui de jouer. */
  myTurn: boolean;
  /** L'un des deux a trouvé : celui dont c'est le tour ne peut plus que proposer. */
  lastTurn: boolean;
  status: DuelStatus;
  /** Raison d'une fin sans proposition ; null sinon. */
  ending: Ending | null;
  board: readonly Placement[];
  /** Ses questions et leurs réponses. */
  mine: Questions;
  /** Les questions de l'adversaire sur son plateau. */
  theirs: Questions;
  guess: readonly Placement[] | null;
  /** Le plateau adverse et la proposition de l'adversaire : une fois la partie finie seulement. */
  reveal: { board: readonly Placement[]; guess: readonly Placement[] | null } | null;
}

/** La feuille d'un joueur : ses questions, leurs réponses et ses notes. */
export interface Sheet extends Questions {
  notes: Notes;
}

/** La partie telle qu'un spectateur la voit : les feuilles des deux joueurs, sans leurs gemmes. */
export interface SpectatorView {
  moves: number;
  /** Qui doit jouer ; null une fois la partie finie. */
  turn: Seat | null;
  /** L'un des deux a trouvé : l'autre ne peut plus que proposer. */
  lastTurn: boolean;
  result: Seat | 'draw' | null;
  ending: Ending | null;
  sheets: Record<Seat, Sheet>;
  /** Les plateaux et les propositions : une fois la partie finie seulement. */
  reveal: Record<Seat, { board: readonly Placement[]; guess: readonly Placement[] | null }> | null;
}

/** `invalid` : le coup lui-même est mal formé ; les autres : il n'est pas jouable maintenant. */
export type MoveErrorKind = 'invalid' | 'notYourTurn' | 'lastTurn' | 'over';

export class MoveError extends Error {
  readonly kind: MoveErrorKind;
  constructor(kind: MoveErrorKind) {
    super(`Coup refusé : ${kind}`);
    this.name = 'MoveError';
    this.kind = kind;
  }
}

const CAMP: Record<Seat, Camp> = { host: 'player', guest: 'ai' };

const otherSeat = (seat: Seat): Seat => (seat === 'host' ? 'guest' : 'host');

export function parseBoard(value: unknown): Placement[] | null {
  // Jamais plus de sept gemmes : inutile de lire une liste plus longue.
  if (!Array.isArray(value) || value.length > 7) return null;
  const board = value.map(parsePlacement);
  return board.some((placement) => placement === null) ? null : (board as Placement[]);
}

/** Lit un coup venu du réseau ou de la base ; le repère ou la case prend son écriture habituelle. */
export function parseMove(value: unknown): Move | null {
  if (!isRecord(value)) return null;
  const { kind, target } = value;
  if (kind === 'propose') {
    const guess = parseBoard(value['guess']);
    return guess && { kind, guess };
  }
  if (typeof target !== 'string') return null;
  if (kind === 'fire') {
    const entry = parseEntryLabel(target);
    return entry && { kind, target: entry.label };
  }
  if (kind === 'probe') {
    const cell = parseCell(target);
    return cell && { kind, target: cellLabel(cell) };
  }
  return null;
}

export function sameMove(a: Move, b: Move): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class OnlineDuel {
  readonly #duel: Duel;
  readonly #game: OnlineGame;
  readonly #moves: PlayedMove[] = [];

  private constructor(game: OnlineGame) {
    this.#game = game;
    this.#duel = Duel.start({
      seed: game.code,
      level: 'expert', // sans effet : aucune IA ne joue
      extensions: game.extensions,
      first: CAMP[game.first],
      playerBoard: game.boards.host,
      aiBoard: game.boards.guest,
    });
  }

  static replay(game: OnlineGame): OnlineDuel {
    const duel = new OnlineDuel(game);
    for (const { seat, move } of game.moves) duel.#play(seat, move);
    return duel;
  }

  get moves(): readonly PlayedMove[] {
    return this.#moves;
  }

  get over(): boolean {
    return this.#game.end !== null || this.#duel.over;
  }

  /** Vainqueur, une fois la partie finie. */
  get result(): Seat | 'draw' | null {
    if (this.#game.end) return this.#game.end.winner;
    const { status } = this.#duel;
    if (status === 'playing') return null;
    if (status === 'draw') return 'draw';
    return status === 'won' ? 'host' : 'guest';
  }

  /**
   * Joue un coup et rend sa réponse, ou null pour une question déjà posée : gratuite, elle n'est pas un coup
   * et sa réponse est déjà connue du joueur.
   */
  play(seat: Seat, move: Move): Answer | null {
    if (this.over) throw new MoveError('over');
    return this.#play(seat, move);
  }

  #play(seat: Seat, move: Move): Answer | null {
    const duel = this.#duel;
    const camp = CAMP[seat];
    if (duel.over) throw new MoveError('over');
    if (move.kind !== 'propose' && duel.isFree(camp, { kind: move.kind, label: move.target })) {
      return null;
    }
    if (duel.turn !== camp) throw new MoveError('notYourTurn');

    let answer: Answer;
    if (move.kind === 'propose') {
      if (!isValidBoard(move.guess, duel.gems)) throw new MoveError('invalid');
      answer = { correct: duel.propose(camp, move.guess) };
    } else {
      if (duel.lastTurnOf !== null) throw new MoveError('lastTurn');
      const record = duel.ask(camp, { kind: move.kind, label: move.target });
      answer =
        'cell' in record ? { content: record.content } : { exit: record.exit, color: record.color };
    }
    this.#moves.push({ seat, move });
    return answer;
  }

  #guessOf(seat: Seat): readonly Placement[] | null {
    let guess: readonly Placement[] | null = null;
    for (const { seat: author, move } of this.#moves) {
      if (author === seat && move.kind === 'propose') guess = move.guess;
    }
    return guess;
  }

  #questions(seat: Seat): Questions {
    const { shots, probes } = this.#duel.knowledge(CAMP[seat]);
    return { shots, probes };
  }

  /** Ce que voit un spectateur ; `notes` : les notes de chaque joueur, telles qu'enregistrées. */
  spectate(notes: Readonly<Record<Seat, unknown>>): SpectatorView {
    const duel = this.#duel;
    const { result, over } = this;
    const sheet = (seat: Seat): Sheet => ({
      ...this.#questions(seat),
      notes: parseNotes(notes[seat]) ?? emptyNotes(),
    });
    const shown = (seat: Seat) => ({
      board: this.#game.boards[seat],
      guess: this.#guessOf(seat),
    });
    return {
      moves: this.#moves.length,
      turn: over ? null : duel.turn === CAMP.host ? 'host' : 'guest',
      lastTurn: duel.lastTurnOf !== null,
      result,
      ending: this.#game.end?.reason ?? null,
      sheets: { host: sheet('host'), guest: sheet('guest') },
      reveal: over ? { host: shown('host'), guest: shown('guest') } : null,
    };
  }

  view(seat: Seat): OnlineView {
    const duel = this.#duel;
    const opponent = otherSeat(seat);
    const { result, over } = this;
    return {
      moves: this.#moves.length,
      first: this.#game.first === seat,
      myTurn: !over && duel.turn === CAMP[seat],
      lastTurn: duel.lastTurnOf !== null,
      status:
        result === null || result === 'draw'
          ? (result ?? 'playing')
          : result === seat
            ? 'won'
            : 'lost',
      ending: this.#game.end?.reason ?? null,
      board: this.#game.boards[seat],
      mine: this.#questions(seat),
      theirs: this.#questions(opponent),
      guess: this.#guessOf(seat),
      reveal: over ? { board: this.#game.boards[opponent], guess: this.#guessOf(opponent) } : null,
    };
  }
}

const PROBE_CONTENTS: readonly ProbeContent[] = [
  'nothing',
  'red',
  'yellow',
  'blue',
  'white',
  'clear',
  'black',
];

/** Toutes les entrées lues, ou null si une seule est illisible. */
function parseAll<T>(value: unknown, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.map(parse);
  return list.some((entry) => entry === null) ? null : (list as T[]);
}

function parseShot(value: unknown): ShotRecord | null {
  if (!isRecord(value)) return null;
  const { n, entry, exit, color } = value;
  if (!isInt(n) || typeof entry !== 'string' || typeof exit !== 'string') return null;
  if (typeof color !== 'string' || !Object.hasOwn(RESULT_COLOR_LABELS, color)) return null;
  if (parseEntryLabel(entry) === null) return null;
  // Un rayon absorbé par le Corps noir n'a pas de repère de sortie.
  if (exit !== ABSORBED && parseEntryLabel(exit) === null) return null;
  return { n, entry, exit, color: color as ShotRecord['color'] };
}

function parseProbe(value: unknown): ProbeRecord | null {
  if (!isRecord(value)) return null;
  const { n, cell } = value;
  const content = PROBE_CONTENTS.find((known) => known === value['content']);
  if (!isInt(n) || typeof cell !== 'string' || parseCell(cell) === null || !content) return null;
  return { n, cell, content };
}

function parseQuestions(value: unknown): Questions | null {
  if (!isRecord(value)) return null;
  const shots = parseAll(value['shots'], parseShot);
  const probes = parseAll(value['probes'], parseProbe);
  return shots && probes && { shots, probes };
}

const isSeatOrNull = (value: unknown): value is Seat | null =>
  value === null || value === 'host' || value === 'guest';

const isResult = (value: unknown): value is Seat | 'draw' | null =>
  value === 'draw' || isSeatOrNull(value);

const isEnding = (value: unknown): value is Ending | null =>
  value === null || value === 'resigned' || value === 'forfeit';

/** Un plateau révélé et la proposition de son joueur. */
function parseShown(value: unknown): { board: Placement[]; guess: Placement[] | null } | null {
  if (!isRecord(value)) return null;
  const board = parseBoard(value['board']);
  const guess = value['guess'] === null ? null : parseBoard(value['guess']);
  return board && (guess || value['guess'] === null) ? { board, guess } : null;
}

function parseSheet(value: unknown): Sheet | null {
  const questions = parseQuestions(value);
  const notes = isRecord(value) ? parseNotes(value['notes']) : null;
  return questions && notes && { ...questions, notes };
}

/** Lit la partie envoyée à un spectateur ; null si elle est illisible. */
export function parseSpectatorView(value: unknown): SpectatorView | null {
  if (!isRecord(value) || !isRecord(value['sheets'])) return null;
  const { moves, turn, lastTurn, result, ending, sheets, reveal } = value;
  if (!isInt(moves) || typeof lastTurn !== 'boolean' || !isEnding(ending)) return null;
  if (!isSeatOrNull(turn)) return null;
  if (!isResult(result)) return null;
  const [host, guest] = [parseSheet(sheets['host']), parseSheet(sheets['guest'])];
  if (!host || !guest) return null;
  const view = { moves, turn, lastTurn, result, ending, sheets: { host, guest } };
  if (reveal === null) return { ...view, reveal: null };
  if (!isRecord(reveal)) return null;
  const [hostShown, guestShown] = [parseShown(reveal['host']), parseShown(reveal['guest'])];
  return hostShown && guestShown && { ...view, reveal: { host: hostShown, guest: guestShown } };
}

/** Lit la réponse de l'arbitre, côté site ; null si elle est illisible. */
export function parseOnlineView(value: unknown): OnlineView | null {
  if (!isRecord(value)) return null;
  const { moves, first, myTurn, lastTurn, ending, guess, reveal } = value;
  const status = (['playing', 'won', 'lost', 'draw'] as const).find((s) => s === value['status']);
  const board = parseBoard(value['board']);
  const mine = parseQuestions(value['mine']);
  const theirs = parseQuestions(value['theirs']);
  if (!isInt(moves) || typeof first !== 'boolean' || typeof myTurn !== 'boolean') return null;
  if (typeof lastTurn !== 'boolean' || !status || !board || !mine || !theirs) return null;
  if (!isEnding(ending)) return null;
  const played = { moves, first, myTurn, lastTurn, status, board, mine, theirs };
  const view = { ...played, ending };

  const ownGuess = guess === null ? null : parseBoard(guess);
  if (guess !== null && ownGuess === null) return null;
  if (reveal === null) return { ...view, guess: ownGuess, reveal: null };
  if (!isRecord(reveal)) return null;
  const theirBoard = parseBoard(reveal['board']);
  const theirGuess = reveal['guess'] === null ? null : parseBoard(reveal['guess']);
  if (!theirBoard || (reveal['guess'] !== null && !theirGuess)) return null;
  return { ...view, guess: ownGuess, reveal: { board: theirBoard, guess: theirGuess } };
}

/** Vrai si ce plateau est jouable dans une salle avec ces extensions (règles a à e). */
export function isBoardFor(board: readonly Placement[], extensions: Readonly<Extensions>): boolean {
  return isValidBoard(board, gemsFor(extensions));
}
