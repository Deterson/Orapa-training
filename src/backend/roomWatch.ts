/**
 * Suit une salle sans y jouer : d'abord la salle (une place est-elle libre ?), puis la partie, telle qu'un
 * spectateur la voit. Même rythme de lecture que pour un joueur (`poller.ts`).
 */
import type { SpectatorView } from '../game/onlineDuel';
import type { LiveService } from './live';
import { createPoller } from './poller';
import type { RoomLook, RoomsService } from './rooms';

export interface WatchSnapshot {
  look: RoomLook;
  /** Null tant que la partie n'a pas commencé. */
  game: SpectatorView | null;
}

export interface RoomWatch {
  readonly current: WatchSnapshot;
  refresh(): Promise<void>;
  stop(): void;
}

export interface RoomWatchOptions {
  rooms: Pick<RoomsService, 'look' | 'watch'>;
  live: Pick<LiveService, 'watch'>;
  look: RoomLook;
  onChange(snapshot: WatchSnapshot): void;
  visible?: () => boolean;
}

export function createRoomWatch({
  rooms,
  live,
  look,
  onChange,
  visible,
}: RoomWatchOptions): RoomWatch {
  let current: WatchSnapshot = { look, game: null };
  let stopped = false;

  const update = (next: WatchSnapshot): void => {
    if (stopped || JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    onChange(current);
  };
  const started = (): boolean => current.look.ready.host && current.look.ready.guest;

  const read = async (): Promise<void> => {
    if (!started()) update({ ...current, look: await rooms.look(look.code) });
    if (!started() || current.game?.reveal) return;
    const game = await rooms.watch(look.code);
    // Une réponse en retard ne fait pas reculer la partie.
    if (game && game.moves >= (current.game?.moves ?? 0)) update({ ...current, game });
  };

  const poller = createPoller({ read, visible });
  const unwatch = live.watch(look.code, null, {
    changed: () => void poller.refresh(),
    opponent: () => undefined,
    connected: poller.connected,
  });
  if (started()) void poller.refresh();

  return {
    get current() {
      return current;
    },
    refresh: poller.refresh,
    stop: () => {
      stopped = true;
      poller.stop();
      unwatch();
    },
  };
}
