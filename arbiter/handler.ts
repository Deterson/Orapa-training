/**
 * L'arbitre du duel en ligne : reçoit les demandes des joueurs, applique les règles (`game/onlineDuel.ts`) et
 * note les coups. Indépendant de Supabase et de Deno : la base et l'identité du joueur lui sont fournies.
 *
 * Une demande est un POST en JSON, avec le jeton du joueur :
 *   { action: 'state', code }                       la partie, telle que ce joueur la voit
 *   { action: 'board', code, board }                valide son plateau
 *   { action: 'play', code, n, move }               joue le coup numéro `n` (voir `Move`)
 *   { action: 'resign', code }                      abandonne
 *   { action: 'watch', code }                       la partie, telle qu'un spectateur la voit (`SpectatorView`)
 * Réponse : { game } (`OnlineView`, null tant que les deux plateaux ne sont pas là), ou { error }.
 */
import type { Extensions, Placement } from '../src/game/gems';
import {
  type Answer,
  type EarlyEnd,
  type Move,
  MoveError,
  type OnlineView,
  OnlineDuel,
  type PlayedMove,
  type Seat,
  isBoardFor,
  parseBoard,
  parseMove,
  sameMove,
} from '../src/game/onlineDuel';
import { isInt, isRecord } from '../src/game/save';

/** Une salle en base, plateaux compris : ne sort jamais telle quelle de l'arbitre. */
export interface StoredRoom {
  extensions: Extensions;
  /** Place du joueur qui demande. */
  seat: Seat;
  boards: Record<Seat, Placement[] | null>;
  /** Qui joue en premier ; null tant que la partie n'a pas commencé. */
  first: Seat | null;
  moves: PlayedMove[];
  /** Abandon ou forfait ; null sinon. */
  end: EarlyEnd | null;
}

/** La même salle pour un spectateur, avec les notes enregistrées par les joueurs. */
export interface WatchedRoom extends Omit<StoredRoom, 'seat'> {
  notes: Record<Seat, unknown>;
}

/**
 * `notFound` : salle inconnue de ce joueur ; `conflict` : plateau déjà validé, place du coup déjà prise, ou
 * abandon d'une partie qui n'a pas commencé ; `tooMany` : trop d'appels de ce joueur en une minute.
 */
export class StoreError extends Error {
  readonly kind: 'notFound' | 'conflict' | 'tooMany';
  constructor(kind: StoreError['kind']) {
    super(kind);
    this.name = 'StoreError';
    this.kind = kind;
  }
}

const STORE_STATUS = { notFound: 404, conflict: 409, tooMany: 429 } as const;

export interface ArbiterStore {
  room(player: string, code: string): Promise<StoredRoom>;
  submitBoard(player: string, code: string, board: readonly Placement[]): Promise<StoredRoom>;
  addMove(
    player: string,
    code: string,
    entry: { n: number; move: Move; answer: Answer; result: Seat | 'draw' | null },
  ): Promise<void>;
  /** Abandonne ; sans effet sur une partie déjà finie. */
  resign(player: string, code: string): Promise<StoredRoom>;
  /** N'importe quelle salle dont on a le code. */
  watch(player: string, code: string): Promise<WatchedRoom>;
}

export interface ArbiterDeps {
  store: ArbiterStore;
  /** L'identifiant du joueur à qui appartient ce jeton, ou null si le jeton n'est pas valable. */
  playerOf(token: string): Promise<string | null>;
}

/** Un plateau de sept gemmes tient dans moins de 1 Ko : au-delà, ce n'est pas une demande du site. */
const MAX_BODY = 8_000;

const HEADERS = {
  // Le jeton est dans un en-tête, jamais dans un cookie : une autre page ne peut pas jouer à la place du joueur.
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const reply = (status: number, body: unknown): Response =>
  Response.json(body, { status, headers: HEADERS });

const refuse = (status: number, error: string): Response => reply(status, { error });

/** La partie de cette salle, ou null tant qu'elle n'a pas commencé. */
function duelOf(code: string, room: Omit<StoredRoom, 'seat'>): OnlineDuel | null {
  const { boards, extensions, first, moves, end } = room;
  if (first === null || boards.host === null || boards.guest === null) return null;
  return OnlineDuel.replay({
    code,
    extensions,
    first,
    boards: { host: boards.host, guest: boards.guest },
    moves,
    end,
  });
}

const viewOf = (code: string, room: StoredRoom): OnlineView | null =>
  duelOf(code, room)?.view(room.seat) ?? null;

async function play(
  store: ArbiterStore,
  player: string,
  code: string,
  n: number,
  move: Move,
  retry = true,
): Promise<Response> {
  const room = await store.room(player, code);
  const duel = duelOf(code, room);
  if (duel === null) return refuse(409, 'notStarted');

  if (n <= duel.moves.length) {
    // Le même coup envoyé deux fois (réponse perdue) ne compte qu'une fois.
    const played = duel.moves[n - 1];
    return played?.seat === room.seat && sameMove(played.move, move)
      ? reply(200, { game: duel.view(room.seat) })
      : refuse(409, 'outdated');
  }
  if (n !== duel.moves.length + 1) return refuse(409, 'outdated');

  const answer = duel.play(room.seat, move);
  if (answer !== null) {
    try {
      await store.addMove(player, code, { n, move, answer, result: duel.result });
    } catch (error) {
      // Un autre envoi est passé juste avant : on rejuge une fois, avec la partie à jour.
      if (retry && error instanceof StoreError && error.kind === 'conflict') {
        return await play(store, player, code, n, move, false);
      }
      throw error;
    }
  }
  return reply(200, { game: duel.view(room.seat) });
}

async function answerTo(request: Request, { store, playerOf }: ArbiterDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== 'POST') return refuse(405, 'invalid');

  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const player = token ? await playerOf(token) : null;
  if (player === null) return refuse(401, 'unauthorized');

  const text = await request.text();
  if (text.length > MAX_BODY) return refuse(413, 'invalid');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, 'invalid');
  }
  if (!isRecord(body) || typeof body['code'] !== 'string') return refuse(400, 'invalid');
  const { action, code, n } = body;

  if (action === 'state') {
    return reply(200, { game: viewOf(code, await store.room(player, code)) });
  }
  if (action === 'watch') {
    const room = await store.watch(player, code);
    return reply(200, { game: duelOf(code, room)?.spectate(room.notes) ?? null });
  }
  if (action === 'board') {
    const board = parseBoard(body['board']);
    const { extensions } = await store.room(player, code);
    if (board === null || !isBoardFor(board, extensions)) return refuse(400, 'invalid');
    return reply(200, { game: viewOf(code, await store.submitBoard(player, code, board)) });
  }
  if (action === 'play') {
    const move = parseMove(body['move']);
    if (move === null || !isInt(n) || n < 1) return refuse(400, 'invalid');
    return await play(store, player, code, n, move);
  }
  if (action === 'resign') {
    return reply(200, { game: viewOf(code, await store.resign(player, code)) });
  }
  return refuse(400, 'invalid');
}

export function createArbiter(deps: ArbiterDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await answerTo(request, deps);
    } catch (error) {
      if (error instanceof MoveError) {
        return refuse(error.kind === 'invalid' ? 400 : 409, error.kind);
      }
      if (error instanceof StoreError) {
        return refuse(STORE_STATUS[error.kind], error.kind);
      }
      // Le détail reste dans le journal du serveur : il pourrait parler des plateaux.
      console.error(error);
      return refuse(500, 'failed');
    }
  };
}
