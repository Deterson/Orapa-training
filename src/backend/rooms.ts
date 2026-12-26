/**
 * Salles du duel en ligne (voir supabase/migrations/…_rooms.sql). Tout passe par des fonctions de la base :
 * un joueur n'y lit que son propre plateau. De l'adversaire, il sait s'il est là et s'il a validé. Les
 * plateaux et la partie passent par l'arbitre (arbiter/), qui applique les règles.
 */
import type { Extensions, Placement } from '../game/gems';
import { extensionsCode, extensionsFromCode } from '../game/record';
import type { Notes } from '../game/notes';
import {
  type Move,
  type OnlineView,
  type Seat,
  type SpectatorView,
  parseOnlineView,
  parseSpectatorView,
} from '../game/onlineDuel';
import { isRecord, parsePlacement } from '../game/save';

/** Une salle, telle que ce joueur la voit. */
export interface Room {
  code: string;
  extensions: Extensions;
  createdAt: string;
  /** Sa place : `host` s'il a créé la salle. */
  seat: Seat;
  opponentJoined: boolean;
  /** L'adversaire a validé son plateau. */
  opponentReady: boolean;
  /** Son propre plateau, une fois validé. */
  board: Placement[] | null;
  /** La partie a commencé et c'est à lui de jouer. */
  myTurn: boolean;
  /** Issue de la partie, pour lui ; null tant qu'elle n'est pas finie. */
  result: 'won' | 'lost' | 'draw' | null;
}

/** Une salle vue par quelqu'un qui a le lien, sans y entrer. */
export interface RoomLook {
  code: string;
  extensions: Extensions;
  /** Sa place, s'il est l'un des deux joueurs. */
  seat: Seat | null;
  /** Il manque un joueur. */
  free: boolean;
  /** Plateaux validés. */
  ready: Record<Seat, boolean>;
}

/**
 * `tooMany` : trop de salles créées, ou trop d'appels en une minute ;
 * `conflict` : salle complète (en la rejoignant) ou plateau déjà validé (en l'envoyant) ;
 * `failed` : réseau ou serveur, on peut réessayer.
 */
export type RoomErrorKind = 'notFound' | 'conflict' | 'tooMany' | 'invalid' | 'failed';

export class RoomError extends Error {
  readonly kind: RoomErrorKind;
  constructor(kind: RoomErrorKind, message: string) {
    super(message);
    this.name = 'RoomError';
    this.kind = kind;
  }
}

export interface RoomsService {
  create(extensions: Readonly<Extensions>): Promise<Room>;
  /** Entre dans une salle par son code, ou retrouve la sienne. */
  join(code: string): Promise<Room>;
  state(code: string): Promise<Room>;
  /** Valide son plateau, définitivement. Renvoyer le même plateau est sans effet. */
  submitBoard(code: string, board: readonly Placement[]): Promise<Room>;
  /** La partie, telle que ce joueur la voit ; null tant que les deux plateaux ne sont pas validés. */
  game(code: string): Promise<OnlineView | null>;
  /** Joue le coup numéro `n`. Renvoyer le même coup est sans effet. */
  play(code: string, n: number, move: Move): Promise<OnlineView>;
  /** Abandonne la partie : l'adversaire gagne. Sans effet si elle est déjà finie. */
  resign(code: string): Promise<OnlineView>;
  /** Regarde une salle sans y entrer. */
  look(code: string): Promise<RoomLook>;
  /** La partie pour un spectateur ; null tant qu'elle n'a pas commencé. */
  watch(code: string): Promise<SpectatorView | null>;
  /** Enregistre ses notes, pour les spectateurs. */
  saveSheet(code: string, notes: Notes): Promise<void>;
  /** Ses salles : les parties en cours d'abord, puis les plus récemment jouées. */
  mine(): Promise<Room[]>;
}

type RpcResult = { data: unknown; error: { message: string; code?: string } | null };

/** La partie du client Supabase utilisée ici (remplaçable dans les tests). */
export interface RoomsClientLike {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<RpcResult>;
  functions: {
    /** En cas de refus, `error.context` est la réponse HTTP. */
    invoke(
      name: string,
      options: { body: Record<string, unknown> },
    ): Promise<{ data: unknown; error: unknown }>;
  };
}

/** Forme d'un code de salle (celui du lien d'invitation). */
export const ROOM_CODE = /^[0-9a-f]{10}$/;

const KINDS: Record<string, RoomErrorKind> = {
  PT400: 'invalid',
  PT404: 'notFound',
  PT409: 'conflict',
  PT429: 'tooMany',
};

/** Refus de l'arbitre (`{ error }`, voir arbiter/handler.ts). */
const ARBITER_KINDS: Record<string, RoomErrorKind> = {
  invalid: 'invalid',
  notFound: 'notFound',
  conflict: 'conflict',
  tooMany: 'tooMany',
};

async function arbiterError(error: unknown): Promise<RoomError> {
  const context = isRecord(error) || error instanceof Error ? Reflect.get(error, 'context') : null;
  let kind: RoomErrorKind = 'failed';
  if (context instanceof Response) {
    const body: unknown = await context.json().catch(() => null);
    if (isRecord(body)) kind = ARBITER_KINDS[String(body['error'])] ?? 'failed';
  }
  return new RoomError(kind, error instanceof Error ? error.message : 'Arbitre indisponible');
}

export function parseRoom(value: unknown): Room | null {
  if (!isRecord(value)) return null;
  const { code, extensions, createdAt, seat, opponentJoined, opponentReady, board } = value;
  const { myTurn, result } = value;
  if (typeof code !== 'string' || !ROOM_CODE.test(code)) return null;
  if (typeof extensions !== 'string' || typeof createdAt !== 'string') return null;
  if (seat !== 'host' && seat !== 'guest') return null;
  if (typeof opponentJoined !== 'boolean' || typeof opponentReady !== 'boolean') return null;
  if (typeof myTurn !== 'boolean') return null;
  if (result !== null && result !== 'won' && result !== 'lost' && result !== 'draw') return null;
  let placements: Placement[] | null = null;
  if (board !== null && board !== undefined) {
    if (!Array.isArray(board)) return null;
    const parsed = board.map(parsePlacement);
    if (parsed.some((placement) => placement === null)) return null;
    placements = parsed as Placement[];
  }
  return {
    code,
    extensions: extensionsFromCode(extensions),
    createdAt,
    seat,
    opponentJoined,
    opponentReady,
    board: placements,
    myTurn,
    result,
  };
}

export function parseLook(value: unknown): RoomLook | null {
  if (!isRecord(value)) return null;
  const { code, extensions, seat, free, hostReady, guestReady } = value;
  if (typeof code !== 'string' || !ROOM_CODE.test(code) || typeof extensions !== 'string') {
    return null;
  }
  if (seat !== null && seat !== 'host' && seat !== 'guest') return null;
  if (typeof free !== 'boolean') return null;
  if (typeof hostReady !== 'boolean' || typeof guestReady !== 'boolean') return null;
  return {
    code,
    extensions: extensionsFromCode(extensions),
    seat,
    free,
    ready: { host: hostReady, guest: guestReady },
  };
}

export function createRoomsService(client: RoomsClientLike): RoomsService {
  const call = async (fn: string, args?: Record<string, unknown>): Promise<unknown> => {
    let result: RpcResult;
    try {
      result = await client.rpc(fn, args);
    } catch (error) {
      throw new RoomError('failed', error instanceof Error ? error.message : 'Réseau indisponible');
    }
    const { data, error } = result;
    if (error) throw new RoomError(KINDS[error.code ?? ''] ?? 'failed', error.message);
    return data;
  };

  const arbiter = async (body: Record<string, unknown>): Promise<unknown> => {
    let result: { data: unknown; error: unknown };
    try {
      result = await client.functions.invoke('arbiter', { body });
    } catch (thrown) {
      throw await arbiterError(thrown);
    }
    if (result.error) throw await arbiterError(result.error);
    return isRecord(result.data) ? result.data['game'] : undefined;
  };

  const gameFrom = (data: unknown): OnlineView => {
    const game = parseOnlineView(data);
    if (game === null) throw new RoomError('failed', 'Partie illisible');
    return game;
  };

  const room = async (fn: string, args: Record<string, unknown>): Promise<Room> => {
    const parsed = parseRoom(await call(fn, args));
    if (parsed === null) throw new RoomError('failed', 'Salle illisible');
    return parsed;
  };

  return {
    create: (extensions) => room('create_room', { p_extensions: extensionsCode(extensions) }),
    join: (code) => room('join_room', { p_code: code }),
    state: (code) => room('room_state', { p_code: code }),
    submitBoard: async (code, board) => {
      await arbiter({ action: 'board', code, board });
      return room('room_state', { p_code: code });
    },
    game: async (code) => {
      const data = await arbiter({ action: 'state', code });
      return data === null ? null : gameFrom(data);
    },
    play: async (code, n, move) => gameFrom(await arbiter({ action: 'play', code, n, move })),
    resign: async (code) => gameFrom(await arbiter({ action: 'resign', code })),
    look: async (code) => {
      const look = parseLook(await call('look_room', { p_code: code }));
      if (look === null) throw new RoomError('failed', 'Salle illisible');
      return look;
    },
    watch: async (code) => {
      const data = await arbiter({ action: 'watch', code });
      if (data === null) return null;
      const game = parseSpectatorView(data);
      if (game === null) throw new RoomError('failed', 'Partie illisible');
      return game;
    },
    saveSheet: async (code, notes) => {
      await call('save_sheet', { p_code: code, p_notes: notes });
    },
    mine: async () => {
      const data = await call('my_rooms');
      const rows = Array.isArray(data) ? (data as unknown[]) : [];
      return rows.map(parseRoom).filter((entry): entry is Room => entry !== null);
    },
  };
}
