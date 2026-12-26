/**
 * L'arbitre et Supabase : l'identité du joueur (service Auth) et les fonctions `arbiter_…` de la base
 * (supabase/migrations/…_arbiter.sql), par de simples requêtes HTTP. La clé secrète reste sur le serveur.
 */
import { extensionsFromCode } from '../src/game/record';
import type { Placement } from '../src/game/gems';
import { type EarlyEnd, type Seat, parseBoard, parseMove } from '../src/game/onlineDuel';
import { isRecord } from '../src/game/save';
import {
  type ArbiterDeps,
  type ArbiterStore,
  StoreError,
  type StoredRoom,
  type WatchedRoom,
} from './handler';

export interface SupabaseAccess {
  url: string;
  secretKey: string;
  fetch?: typeof fetch;
}

const isSeat = (value: unknown): value is Seat => value === 'host' || value === 'guest';

function boardOf(value: unknown): Placement[] | null {
  if (value === null) return null;
  const board = parseBoard(value);
  if (board === null) throw new Error('Plateau illisible en base');
  return board;
}

function endOf(value: unknown): EarlyEnd | null {
  if (value === null) return null;
  if (isRecord(value) && isSeat(value['winner'])) {
    const { reason, winner } = value;
    if (reason === 'resigned' || reason === 'forfeit') return { reason, winner };
  }
  throw new Error('Fin de partie illisible en base');
}

/** Ce que la base dit d'une salle, à qui que ce soit. */
function parseRecord(value: unknown): Omit<StoredRoom, 'seat'> {
  if (!isRecord(value) || !isRecord(value['boards']) || !Array.isArray(value['moves'])) {
    throw new Error('Salle illisible en base');
  }
  const { extensions, boards, first } = value;
  if (typeof extensions !== 'string' || !(first === null || isSeat(first))) {
    throw new Error('Salle illisible en base');
  }
  return {
    extensions: extensionsFromCode(extensions),
    boards: { host: boardOf(boards['host']), guest: boardOf(boards['guest']) },
    first,
    end: endOf(value['end']),
    moves: value['moves'].map((entry: unknown) => {
      const move = parseMove(entry);
      if (!isRecord(entry) || !isSeat(entry['seat']) || move === null) {
        throw new Error('Coup illisible en base');
      }
      return { seat: entry['seat'], move };
    }),
  };
}

export function parseStoredRoom(value: unknown): StoredRoom {
  const seat = isRecord(value) ? value['seat'] : null;
  if (!isSeat(seat)) throw new Error('Salle illisible en base');
  return { ...parseRecord(value), seat };
}

export function parseWatchedRoom(value: unknown): WatchedRoom {
  const sheets = isRecord(value) && isRecord(value['sheets']) ? value['sheets'] : {};
  // Les notes viennent des joueurs : l'arbitre les vérifie en les montrant (`spectate`).
  return {
    ...parseRecord(value),
    notes: { host: sheets['host'] ?? null, guest: sheets['guest'] ?? null },
  };
}

export function connectSupabase({
  url,
  secretKey,
  fetch: request = fetch,
}: SupabaseAccess): ArbiterDeps {
  const serverHeaders: Record<string, string> = {
    apikey: secretKey,
    'content-type': 'application/json',
  };
  // Les anciennes clés sont des jetons et vont aussi dans `authorization` ; les nouvelles (`sb_secret_…`), non.
  if (secretKey.startsWith('ey')) serverHeaders['authorization'] = `Bearer ${secretKey}`;

  const rpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const response = await request(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: serverHeaders,
      body: JSON.stringify(args),
    });
    if (response.ok) return response.status === 204 ? null : await response.json();
    const error: unknown = await response.json().catch(() => null);
    const code = isRecord(error) ? error['code'] : undefined;
    if (code === 'PT404') throw new StoreError('notFound');
    if (code === 'PT409') throw new StoreError('conflict');
    if (code === 'PT429') throw new StoreError('tooMany');
    throw new Error(`${fn} : ${response.status} ${String(code)}`);
  };

  const store: ArbiterStore = {
    room: async (player, code) =>
      parseStoredRoom(await rpc('arbiter_room', { p_player: player, p_code: code })),
    submitBoard: async (player, code, board) =>
      parseStoredRoom(
        await rpc('arbiter_submit_board', { p_player: player, p_code: code, p_board: board }),
      ),
    addMove: async (player, code, { n, move, answer, result }) => {
      await rpc('arbiter_add_move', {
        p_player: player,
        p_code: code,
        p_n: n,
        p_kind: move.kind,
        p_target: move.kind === 'propose' ? null : move.target,
        p_guess: move.kind === 'propose' ? move.guess : null,
        p_answer: answer,
        p_result: result,
      });
    },
    resign: async (player, code) =>
      parseStoredRoom(await rpc('arbiter_resign', { p_player: player, p_code: code })),
    watch: async (player, code) =>
      parseWatchedRoom(await rpc('arbiter_watch', { p_player: player, p_code: code })),
  };

  return {
    store,
    playerOf: async (token) => {
      const response = await request(`${url}/auth/v1/user`, {
        headers: { apikey: secretKey, authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        // Jeton refusé, ou panne d'Auth : dans le second cas, le joueur peut réessayer.
        if (response.status >= 500) throw new Error(`Auth : ${response.status}`);
        return null;
      }
      const user: unknown = await response.json();
      return isRecord(user) && typeof user['id'] === 'string' ? user['id'] : null;
    },
  };
}

/** La clé secrète du projet : la nouvelle (`SUPABASE_SECRET_KEYS`, un objet JSON), ou l'ancienne. */
export function secretKeyFrom(env: (name: string) => string | undefined): string | undefined {
  try {
    const keys: unknown = JSON.parse(env('SUPABASE_SECRET_KEYS') ?? '');
    if (isRecord(keys)) {
      const key = keys['default'] ?? Object.values(keys)[0];
      if (typeof key === 'string' && key) return key;
    }
  } catch {
    // Absente ou illisible : on prend l'ancienne clé.
  }
  return env('SUPABASE_SERVICE_ROLE_KEY');
}
