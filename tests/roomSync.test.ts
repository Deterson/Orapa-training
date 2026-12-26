import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AIM_INTERVAL_MS,
  type LiveClientLike,
  type LiveHandlers,
  createLiveService,
} from '../src/backend/live';
import { OFFLINE_REFRESH_MS, ONLINE_REFRESH_MS } from '../src/backend/poller';
import { type RoomSnapshot, createRoomSync } from '../src/backend/roomSync';
import type { Room } from '../src/backend/rooms';
import { generateMine } from '../src/game/generate';
import { type Move, OnlineDuel, type OnlineView, type Seat } from '../src/game/onlineDuel';

const CODE = '0123456789';
const boards = {
  host: generateMine('synchro-hote').placements,
  guest: generateMine('synchro-invite').placements,
};

const baseRoom = (seat: Seat, over: Partial<Room> = {}): Room => ({
  code: CODE,
  extensions: { diamond: false, blackBody: false },
  createdAt: '2026-12-26T10:00:00.000Z',
  seat,
  opponentJoined: true,
  opponentReady: true,
  board: boards[seat],
  myTurn: false,
  result: null,
  ...over,
});

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Une salle suivie avec des réponses choisies par le test. */
function follow(room: Room, visible = () => true) {
  let handlers: LiveHandlers | null = null;
  const stopped = vi.fn();
  const state = vi.fn<(code: string) => Promise<Room>>(() => Promise.resolve(room));
  const game = vi.fn<(code: string) => Promise<OnlineView | null>>(() => Promise.resolve(null));
  const play = vi.fn<(code: string, n: number, move: Move) => Promise<OnlineView>>(() =>
    Promise.reject(new Error('réseau')),
  );
  const resign = vi.fn<(code: string) => Promise<OnlineView>>(() =>
    Promise.reject(new Error('réseau')),
  );
  const submitBoard = vi.fn<(code: string) => Promise<Room>>(() => Promise.resolve(room));
  const seen: RoomSnapshot[] = [];
  const sync = createRoomSync({
    rooms: { state, game, submitBoard, play, resign },
    live: {
      watch: (_code, _seat, given) => {
        handlers = given;
        return stopped;
      },
    },
    room,
    onChange: (snapshot) => seen.push(snapshot),
    visible,
  });
  return {
    sync,
    state,
    game,
    submitBoard,
    play,
    resign,
    seen,
    stopped,
    live: handlers! as LiveHandlers,
  };
}

/** Les vues d'une partie après 0, 1, 2… coups, pour l'hôte. */
function views(...moves: Move[]): OnlineView[] {
  const duel = OnlineDuel.replay({
    code: CODE,
    extensions: { diamond: false, blackBody: false },
    first: 'host',
    boards,
    moves: [],
    end: null,
  });
  const list = [duel.view('host')];
  moves.forEach((move, index) => {
    duel.play(index % 2 ? 'guest' : 'host', move);
    list.push(duel.view('host'));
  });
  return list;
}

const fire = (target: string): Move => ({ kind: 'fire', target });

describe('synchronisation d’une salle', () => {
  it('relit la salle à chaque signal, et prévient seulement si elle a changé', async () => {
    const room = baseRoom('host', { opponentJoined: false, opponentReady: false, board: null });
    const { sync, live, state, game, seen } = follow(room);
    live.changed();
    await flush();
    expect(state).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(0);
    state.mockResolvedValue({ ...room, opponentJoined: true });
    live.changed();
    await flush();
    expect(seen).toHaveLength(1);
    expect(sync.current.room.opponentJoined).toBe(true);
    expect(game).not.toHaveBeenCalled();
    sync.stop();
  });

  it('une réponse en retard ne fait pas reculer la partie', async () => {
    const [start, one, two] = views(fire('A'), fire('B')) as [OnlineView, OnlineView, OnlineView];
    const { sync, live, game, seen } = follow(baseRoom('host'));
    await flush();
    game.mockResolvedValue(two);
    live.changed();
    await flush();
    for (const late of [start, one, null]) {
      game.mockResolvedValue(late);
      live.changed();
      await flush();
    }
    expect(sync.current.game).toEqual(two);
    expect(seen).toHaveLength(1);
    sync.stop();
  });

  it('une salle en retard ne fait pas disparaître un plateau validé', async () => {
    const before = baseRoom('host', { opponentReady: false, board: null });
    const { sync, live, state, submitBoard } = follow(before);
    submitBoard.mockResolvedValue({ ...before, board: boards.host });
    await sync.submitBoard(boards.host);
    state.mockResolvedValue({ ...before, opponentJoined: false });
    live.changed();
    await flush();
    expect(sync.current.room).toMatchObject({ board: boards.host, opponentJoined: true });
    sync.stop();
  });

  it('un signal reçu pendant une lecture en relance une seule', async () => {
    const { sync, live, game } = follow(baseRoom('host'));
    await flush();
    game.mockClear();
    let answer: (view: OnlineView | null) => void = () => undefined;
    game.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    live.changed();
    live.changed();
    live.changed();
    expect(game).toHaveBeenCalledTimes(1);
    answer(null);
    await flush();
    expect(game).toHaveBeenCalledTimes(2);
    sync.stop();
  });

  it('sans canal, relit souvent ; avec lui, rarement ; page cachée, jamais', async () => {
    let shown = true;
    const { sync, live, game } = follow(baseRoom('host'), () => shown);
    await flush();
    const calls = async (ms: number) => {
      game.mockClear();
      await vi.advanceTimersByTimeAsync(ms);
      return game.mock.calls.length;
    };
    expect(await calls(4 * OFFLINE_REFRESH_MS)).toBe(4);
    live.connected(true);
    expect(await calls(2 * ONLINE_REFRESH_MS)).toBeLessThanOrEqual(2);
    shown = false;
    expect(await calls(4 * ONLINE_REFRESH_MS)).toBe(0);
    // De retour sur la page : tout de suite, sans attendre l'intervalle.
    shown = true;
    expect(await calls(OFFLINE_REFRESH_MS)).toBe(1);
    sync.stop();
  });

  it('une coupure se rattrape à la lecture suivante', async () => {
    const [, one] = views(fire('A')) as [OnlineView, OnlineView];
    const { sync, live, game } = follow(baseRoom('host'));
    await flush();
    game.mockRejectedValueOnce(new Error('réseau'));
    live.changed();
    await flush();
    expect(sync.current.game).toBeNull();
    game.mockResolvedValue(one);
    await vi.advanceTimersByTimeAsync(OFFLINE_REFRESH_MS);
    expect(sync.current.game).toEqual(one);
    sync.stop();
  });

  it('joue le coup suivant, et montre aussitôt la réponse', async () => {
    const [start, one] = views(fire('A')) as [OnlineView, OnlineView];
    const { sync, game, play } = follow(baseRoom('host'));
    game.mockResolvedValue(start);
    await sync.refresh();
    play.mockResolvedValue(one);
    await sync.play(fire('A'));
    expect(play).toHaveBeenCalledWith(CODE, 1, fire('A'));
    expect(sync.current.game).toEqual(one);
    sync.stop();
  });

  it('un coup passé dont la réponse s’est perdue n’est pas une erreur ; un coup non reçu, si', async () => {
    const [start, one] = views(fire('A')) as [OnlineView, OnlineView];
    const { sync, game } = follow(baseRoom('host'));
    game.mockResolvedValue(start);
    await sync.refresh();
    await expect(sync.play(fire('A'))).rejects.toThrow('réseau');
    game.mockResolvedValue(one);
    await sync.play(fire('A'));
    expect(sync.current.game).toEqual(one);
    sync.stop();
  });

  it('un abandon finit la partie, et une réponse en retard ne la rouvre pas', async () => {
    const [start] = views() as [OnlineView];
    const end: OnlineView = { ...start, status: 'lost', ending: 'resigned', myTurn: false };
    const { sync, live, game, resign } = follow(baseRoom('host'));
    game.mockResolvedValue(start);
    await sync.refresh();
    await expect(sync.resign()).rejects.toThrow('réseau');
    expect(sync.current.game?.status).toBe('playing');
    // Une lecture partie avant l'abandon répond après lui.
    let late: (view: OnlineView) => void = () => undefined;
    game.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    live.changed();
    resign.mockResolvedValue(end);
    await sync.resign();
    late(start);
    await flush();
    expect(sync.current.game).toEqual(end);
    sync.stop();
  });

  it('un abandon passé dont la réponse s’est perdue n’est pas une erreur', async () => {
    const [start] = views() as [OnlineView];
    const { sync, game } = follow(baseRoom('host'));
    game.mockResolvedValue(start);
    await sync.refresh();
    game.mockResolvedValue({ ...start, status: 'lost', ending: 'resigned', myTurn: false });
    await sync.resign();
    expect(sync.current.game?.status).toBe('lost');
    sync.stop();
  });

  it('un coup refusé parce que l’adversaire a abandonné montre la fin, sans erreur', async () => {
    const [start] = views() as [OnlineView];
    const { sync, game } = follow(baseRoom('host'));
    game.mockResolvedValue(start);
    await sync.refresh();
    game.mockResolvedValue({ ...start, status: 'won', ending: 'resigned', myTurn: false });
    await sync.play(fire('A'));
    expect(sync.current.game?.status).toBe('won');
    sync.stop();
  });

  it('suit la présence de l’adversaire, inconnue sans canal', () => {
    const { sync, live } = follow(baseRoom('host'));
    live.connected(true);
    live.opponent(true);
    expect(sync.current.opponentOnline).toBe(true);
    live.connected(false);
    expect(sync.current.opponentOnline).toBe(false);
    sync.stop();
  });

  it('ne relit plus une partie finie, ni une salle quittée', async () => {
    const [, end] = views({ kind: 'propose', guess: [...boards.host] }) as [OnlineView, OnlineView];
    expect(end.status).toBe('lost');
    const { sync, live, game, state, stopped, seen } = follow(baseRoom('host'));
    game.mockResolvedValue(end);
    live.changed();
    await flush();
    game.mockClear();
    live.changed();
    await vi.advanceTimersByTimeAsync(3 * ONLINE_REFRESH_MS);
    expect(game).not.toHaveBeenCalled();
    expect(state).not.toHaveBeenCalled();
    const count = seen.length;
    sync.stop();
    expect(stopped).toHaveBeenCalledOnce();
    live.opponent(true);
    expect(seen).toHaveLength(count);
  });

  it('deux navigateurs montrent la même partie, même si des signaux se perdent', async () => {
    const moves: { seat: Seat; move: Move }[] = [];
    const listeners: Partial<Record<Seat, LiveHandlers>> = {};
    const duel = () =>
      OnlineDuel.replay({
        code: CODE,
        extensions: { diamond: false, blackBody: false },
        first: 'host',
        boards,
        moves,
        end: null,
      });
    const open = (seat: Seat) =>
      createRoomSync({
        rooms: {
          state: () => Promise.resolve(baseRoom(seat)),
          // Réponses plus ou moins lentes : elles se croisent.
          game: async () => {
            const view = duel().view(seat);
            await new Promise((resolve) => setTimeout(resolve, (moves.length * 37) % 90));
            return view;
          },
          submitBoard: () => Promise.resolve(baseRoom(seat)),
          play: () => Promise.reject(new Error('non joué ici')),
          resign: () => Promise.reject(new Error('non joué ici')),
        },
        live: {
          watch: (_code, _seat, handlers) => {
            listeners[seat] = handlers;
            return () => undefined;
          },
        },
        room: baseRoom(seat),
        onChange: () => undefined,
        visible: () => true,
      });
    const host = open('host');
    const guest = open('guest');
    for (const [index, target] of ['A', 'B', 'C', 'D', 'E', '1', '2', '3'].entries()) {
      const seat = index % 2 ? 'guest' : 'host';
      const before = duel();
      if (before.play(seat, fire(target)) !== null) moves.push({ seat, move: fire(target) });
      if (index % 3) listeners.host?.changed();
      if (index % 4) listeners.guest?.changed();
      await vi.advanceTimersByTimeAsync(20);
    }
    await vi.advanceTimersByTimeAsync(2 * OFFLINE_REFRESH_MS);
    expect(host.current.game?.moves).toBe(moves.length);
    expect(guest.current.game?.moves).toBe(moves.length);
    expect(guest.current.game?.mine).toEqual(host.current.game?.theirs);
    expect(guest.current.game?.theirs).toEqual(host.current.game?.mine);
    host.stop();
    guest.stop();
  });
});

describe('canal temps réel', () => {
  function fakeClient() {
    const opened: string[] = [];
    const log: string[] = [];
    const listened: string[] = [];
    const sent: unknown[] = [];
    let signal: (payload?: unknown) => void = () => undefined;
    let presence: () => void = () => undefined;
    let status: (status: string) => void = () => undefined;
    let present: Record<string, unknown[]> = {};
    const channel: ReturnType<LiveClientLike['channel']> = {
      on: (
        type: string,
        { event }: { event: string },
        callback: (message: { payload?: unknown }) => void,
      ) => {
        listened.push(event);
        if (type === 'broadcast') signal = (payload) => callback({ payload });
        else presence = () => callback({});
        return channel;
      },
      subscribe: (callback) => {
        status = callback;
        return channel;
      },
      track: () => {
        log.push('track');
        return Promise.resolve('ok');
      },
      presenceState: () => present,
      send: ({ payload }) => {
        sent.push(payload);
        return Promise.resolve('ok');
      },
    };
    const client: LiveClientLike = {
      realtime: {
        setAuth: () => {
          log.push('auth');
          return Promise.resolve();
        },
      },
      channel: (topic, { config }) => {
        opened.push(`${topic} ${config.private ? 'privé' : 'public'} ${config.presence.key}`);
        log.push('channel');
        return channel;
      },
      removeChannel: () => {
        log.push('remove');
        return Promise.resolve('ok');
      },
    };
    return {
      client,
      opened,
      log,
      listened,
      sent,
      signal: (payload?: unknown) => signal(payload),
      status: (value: string) => status(value),
      presence: (value: Record<string, unknown[]>) => {
        present = value;
        presence();
      },
    };
  }

  const handlers = () => ({ changed: vi.fn(), opponent: vi.fn(), connected: vi.fn() });

  it('ouvre un canal privé avec le jeton du joueur, puis annonce sa présence', async () => {
    const fake = fakeClient();
    const on = handlers();
    createLiveService(fake.client).watch(CODE, 'guest', on);
    await flush();
    expect(fake.opened).toEqual([`room:${CODE} privé guest`]);
    fake.status('SUBSCRIBED');
    expect(fake.log).toEqual(['auth', 'channel', 'track']);
    // Relit dès la connexion, puis à chaque signal, et de nouveau après une coupure.
    expect(on.changed).toHaveBeenCalledTimes(1);
    fake.signal();
    expect(on.changed).toHaveBeenCalledTimes(2);
    fake.status('CHANNEL_ERROR');
    expect(on.connected).toHaveBeenLastCalledWith(false);
    fake.status('SUBSCRIBED');
    expect(on.connected).toHaveBeenLastCalledWith(true);
    expect(on.changed).toHaveBeenCalledTimes(3);
  });

  it('en spectateur : ni place ni présence, mais les signaux de la salle et des feuilles', async () => {
    const fake = fakeClient();
    const on = handlers();
    createLiveService(fake.client).watch(CODE, null, on);
    await flush();
    fake.status('SUBSCRIBED');
    expect(fake.listened).toEqual(['changed', 'sheet']);
    expect(fake.log).not.toContain('track');
    fake.signal();
    expect(on.changed).toHaveBeenCalledTimes(2);
  });

  it('montre sa visée à l’adversaire, sans répéter ni saturer', async () => {
    const fake = fakeClient();
    const link = createLiveService(fake.client).aim(CODE, 'host', vi.fn());
    link.send({ target: 'A1', name: 'Ada' });
    await flush();
    // Canal pas encore ouvert : rien ne part.
    expect(fake.opened).toEqual([`aim:${CODE} privé host`]);
    expect(fake.sent).toEqual([]);
    fake.status('SUBSCRIBED');
    link.send({ target: 'A2', name: 'Ada' });
    await flush();
    link.send({ target: 'A3', name: 'Ada' });
    link.send({ target: 'A4', name: 'Ada' });
    await flush();
    expect(fake.sent).toEqual([{ seat: 'host', target: 'A2', name: 'Ada' }]);
    await vi.advanceTimersByTimeAsync(AIM_INTERVAL_MS);
    link.send({ target: 'A4', name: 'Ada' });
    await vi.advanceTimersByTimeAsync(AIM_INTERVAL_MS * 3);
    expect(fake.sent.slice(1)).toEqual([{ seat: 'host', target: 'A4', name: 'Ada' }]);
    link.stop();
    expect(fake.log).toContain('remove');
  });

  it('ne reçoit que la visée de l’adversaire, vérifiée', async () => {
    const fake = fakeClient();
    const receive = vi.fn();
    createLiveService(fake.client).aim(CODE, 'host', receive);
    await flush();
    fake.signal({ seat: 'host', target: 'A1', name: 'moi' });
    fake.signal({ seat: 'guest', target: '<b>', name: 'x' });
    fake.signal({ seat: 'guest', target: 'E4' });
    fake.signal(null);
    expect(receive).not.toHaveBeenCalled();
    fake.signal({ seat: 'guest', target: 'E4', name: ` ${'n'.repeat(50)}` });
    expect(receive).toHaveBeenLastCalledWith({ target: 'E4', name: 'n'.repeat(20) });
    fake.signal({ seat: 'guest', target: '14', name: '' });
    expect(receive).toHaveBeenLastCalledWith({ target: '14', name: '' });
    fake.signal({ seat: 'guest', target: null, name: '' });
    expect(receive).toHaveBeenLastCalledWith({ target: null, name: '' });
  });

  it('ne prend pas son propre second onglet pour l’adversaire', async () => {
    const fake = fakeClient();
    const on = handlers();
    createLiveService(fake.client).watch(CODE, 'host', on);
    await flush();
    fake.presence({ host: [{}, {}] });
    expect(on.opponent).toHaveBeenLastCalledWith(false);
    fake.presence({ host: [{}], guest: [{}] });
    expect(on.opponent).toHaveBeenLastCalledWith(true);
  });

  it('ferme le canal avant de rouvrir le même, et se tait ensuite', async () => {
    const fake = fakeClient();
    const on = handlers();
    const live = createLiveService(fake.client);
    const stop = live.watch(CODE, 'host', on);
    await flush();
    stop();
    fake.signal();
    expect(on.changed).not.toHaveBeenCalled();
    live.watch(CODE, 'host', handlers());
    await flush();
    expect(fake.log).toEqual(['auth', 'channel', 'remove', 'auth', 'channel']);
    // Quittée avant même d'être ouverte : aucun canal.
    live.watch(CODE, 'host', handlers())();
    await flush();
    expect(fake.opened).toHaveLength(2);
  });
});
