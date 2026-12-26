/** La base de l'arbitre en mémoire, avec les mêmes refus que la vraie. L'identifiant d'un joueur est sa place. */
import { type ArbiterStore, StoreError, type StoredRoom } from '../arbiter/handler';
import type { Placement } from '../src/game/gems';
import type { EarlyEnd, PlayedMove, Seat } from '../src/game/onlineDuel';

export function memoryStore(roomCode: string, first: Seat) {
  const saved: Record<Seat, Placement[] | null> = { host: null, guest: null };
  const moves: PlayedMove[] = [];
  const answers: unknown[] = [];
  let result: string | null = null;
  let end: EarlyEnd | null = null;
  const started = () => saved.host !== null && saved.guest !== null;

  const room = (player: string, code: string): Promise<StoredRoom> => {
    if (code !== roomCode || (player !== 'host' && player !== 'guest')) {
      return Promise.reject(new StoreError('notFound'));
    }
    return Promise.resolve({
      extensions: { diamond: false, blackBody: false },
      seat: player,
      boards: { ...saved },
      first: started() ? first : null,
      moves: [...moves],
      end,
    });
  };
  const store: ArbiterStore = {
    room,
    submitBoard: (player, code, board) => {
      const seat = player as Seat;
      if (saved[seat] && JSON.stringify(saved[seat]) !== JSON.stringify(board)) {
        return Promise.reject(new StoreError('conflict'));
      }
      saved[seat] = [...board];
      return room(player, code);
    },
    addMove: (player, _code, entry) => {
      if (result !== null || entry.n !== moves.length + 1) {
        return Promise.reject(new StoreError('conflict'));
      }
      moves.push({ seat: player as Seat, move: entry.move });
      answers.push(entry.answer);
      result = entry.result;
      return Promise.resolve();
    },
    resign: async (player, code) => {
      await room(player, code);
      if (!started()) throw new StoreError('conflict');
      if (result === null) {
        end = { reason: 'resigned', winner: player === 'host' ? 'guest' : 'host' };
        result = end.winner;
      }
      return room(player, code);
    },
    watch: async (_player, code) => ({ ...(await room('host', code)), notes }),
  };
  /** Les notes enregistrées par les joueurs. */
  const notes: Record<Seat, unknown> = { host: null, guest: null };
  /** Le forfait est prononcé par la base : l'arbitre le lit. */
  const forfeit = (winner: Seat): void => {
    end = { reason: 'forfeit', winner };
    result = winner;
  };
  return { store, notes, saved, moves, answers, forfeit, result: () => result };
}
