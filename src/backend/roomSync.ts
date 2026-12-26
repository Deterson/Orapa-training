/**
 * Garde une salle à jour dans ce navigateur : relit la salle, puis la partie, à chaque signal du canal temps
 * réel, et de temps en temps au cas où un signal se perdrait. Une réponse en retard ne fait jamais reculer la
 * partie : une salle ne fait qu'avancer (arrivée, plateaux, coups).
 */
import type { Placement } from '../game/gems';
import type { OnlineView } from '../game/onlineDuel';
import type { LiveService } from './live';
import type { Room, RoomsService } from './rooms';

export interface RoomSnapshot {
  room: Room;
  /** La partie telle que ce joueur la voit ; null tant que les deux plateaux ne sont pas validés. */
  game: OnlineView | null;
  opponentOnline: boolean;
}

export interface RoomSync {
  readonly current: RoomSnapshot;
  /** Relit la salle maintenant. N'échoue jamais : une coupure se rattrape à la lecture suivante. */
  refresh(): Promise<void>;
  submitBoard(board: readonly Placement[]): Promise<void>;
  stop(): void;
}

export interface RoomSyncOptions {
  rooms: Pick<RoomsService, 'state' | 'game' | 'submitBoard'>;
  live: LiveService;
  room: Room;
  onChange(snapshot: RoomSnapshot): void;
  /** Page affichée ; cachée, elle ne relit rien. */
  visible?: () => boolean;
}

/** Sans canal temps réel, la salle est relue à cet intervalle (ms). */
export const OFFLINE_REFRESH_MS = 3_000;
/** Avec lui, seulement par sécurité. */
export const ONLINE_REFRESH_MS = 30_000;

function latestRoom(before: Room, after: Room): Room {
  return {
    ...after,
    opponentJoined: before.opponentJoined || after.opponentJoined,
    opponentReady: before.opponentReady || after.opponentReady,
    board: after.board ?? before.board,
  };
}

export function createRoomSync({
  rooms,
  live,
  room,
  onChange,
  visible = () => document.visibilityState !== 'hidden',
}: RoomSyncOptions): RoomSync {
  let current: RoomSnapshot = { room, game: null, opponentOnline: false };
  let stopped = false;
  let connected = false;
  let wasHidden = false;
  let lastRefresh = Date.now();
  let running: Promise<void> | null = null;
  let again = false;

  const update = (next: RoomSnapshot): void => {
    if (stopped || JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    onChange(current);
  };

  const complete = (): boolean => current.room.board !== null && current.room.opponentReady;
  const over = (): boolean => current.game !== null && current.game.status !== 'playing';

  const read = async (): Promise<void> => {
    if (!complete()) {
      const next = await rooms.state(room.code);
      update({ ...current, room: latestRoom(current.room, next) });
    }
    if (complete() && !over()) {
      const game = await rooms.game(room.code);
      if (game && game.moves >= (current.game?.moves ?? 0)) update({ ...current, game });
    }
  };

  const refresh = (): Promise<void> => {
    // Un signal pendant une lecture : elle a pu partir trop tôt, on relit une fois après elle.
    again = true;
    running ??= (async () => {
      while (again && !stopped) {
        again = false;
        lastRefresh = Date.now();
        try {
          await read();
        } catch {
          // Coupure passagère : la prochaine lecture réessaie.
        }
      }
      running = null;
    })();
    return running;
  };

  const timer = setInterval(() => {
    if (!visible()) {
      wasHidden = true;
      return;
    }
    const delay = connected && !wasHidden ? ONLINE_REFRESH_MS : 0;
    wasHidden = false;
    if (Date.now() - lastRefresh >= delay) void refresh();
  }, OFFLINE_REFRESH_MS);

  const unwatch = live.watch(room.code, room.seat, {
    changed: () => void refresh(),
    opponent: (opponentOnline) => update({ ...current, opponentOnline }),
    connected: (ok) => {
      connected = ok;
      // Sans canal, on ne sait plus si l'adversaire est là.
      if (!ok) update({ ...current, opponentOnline: false });
    },
  });
  if (complete()) void refresh();

  return {
    get current() {
      return current;
    },
    refresh,
    async submitBoard(board) {
      const next = await rooms.submitBoard(room.code, board);
      update({ ...current, room: latestRoom(current.room, next) });
      void refresh();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      unwatch();
    },
  };
}
