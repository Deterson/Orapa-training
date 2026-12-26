/**
 * Une partie en ligne de bout en bout, entre deux clients simulés : le code du site (`rooms.ts`, `roomSync.ts`)
 * parle au vrai arbitre, sur une base en mémoire. Tout ce que chaque joueur reçoit est gardé, puis fouillé : le
 * plateau de l'autre ne doit y paraître qu'une fois la partie finie.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createArbiter } from '../arbiter/handler';
import type { LiveHandlers } from '../src/backend/live';
import { type RoomSync, createRoomSync } from '../src/backend/roomSync';
import { type Room, createRoomsService } from '../src/backend/rooms';
import { ENTRY_POINTS } from '../src/game/board';
import type { Placement } from '../src/game/gems';
import { generateMine } from '../src/game/generate';
import { type Move, type Seat, parseSpectatorView } from '../src/game/onlineDuel';
import { isRecord } from '../src/game/save';
import { memoryStore } from './memoryStore';

const CODE = '0123456789';
const SEATS: readonly Seat[] = ['host', 'guest'];
const boards: Record<Seat, Placement[]> = {
  host: generateMine('partie-hote').placements,
  guest: generateMine('partie-invite').placements,
};
const other = (seat: Seat): Seat => (seat === 'host' ? 'guest' : 'host');
const poseOf = ({ gem, col, row, orientation }: Placement): string =>
  [gem, col, row, orientation.rotation, orientation.flipped].join(' ');

/** Toutes les poses de gemmes d'une réponse, où qu'elles soient. */
function posesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(posesIn);
  if (!isRecord(value)) return [];
  if (typeof value['gem'] === 'string') return [poseOf(value as unknown as Placement)];
  return Object.values(value).flatMap(posesIn);
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function openGame(first: Seat) {
  const base = memoryStore(CODE, first);
  const arbiter = createArbiter({
    store: base.store,
    playerOf: (token) => Promise.resolve(token),
  });
  const received: Record<Seat, unknown[]> = { host: [], guest: [] };
  const listeners: Partial<Record<Seat, LiveHandlers>> = {};
  const signal = () => SEATS.forEach((seat) => listeners[seat]?.changed());

  /** Ce que la base répond à `room_state`. */
  const roomFor = (seat: Seat) => ({
    code: CODE,
    extensions: '',
    createdAt: '2026-12-26T10:00:00.000Z',
    seat,
    opponentJoined: true,
    opponentReady: base.saved[other(seat)] !== null,
    board: base.saved[seat],
    myTurn: false,
    result: null,
  });

  const open = (seat: Seat): RoomSync => {
    const rooms = createRoomsService({
      rpc: () => Promise.resolve({ data: roomFor(seat), error: null }),
      functions: {
        invoke: async (_name, { body }) => {
          const response = await arbiter(
            new Request('https://arbitre.test', {
              method: 'POST',
              headers: { authorization: `Bearer ${seat}` },
              body: JSON.stringify(body),
            }),
          );
          const data: unknown = await response.clone().json();
          received[seat].push(data);
          if (response.ok && body['action'] !== 'state') signal();
          return response.ok
            ? { data, error: null }
            : { data: null, error: Object.assign(new Error('refus'), { context: response }) };
        },
      },
    });
    const room: Room = {
      ...roomFor(seat),
      extensions: { diamond: false, blackBody: false },
      seat,
      board: null,
      result: null,
    };
    return createRoomSync({
      rooms,
      live: {
        watch: (_code, _seat, handlers) => {
          listeners[seat] = handlers;
          return () => undefined;
        },
      },
      room,
      onChange: () => undefined,
      visible: () => true,
    });
  };
  const players = { host: open('host'), guest: open('guest') };
  const settle = () => vi.advanceTimersByTimeAsync(0);

  /** Vrai si ce joueur a reçu une pose propre au plateau de l'autre. */
  const leaked = (seat: Seat): boolean => {
    const own = new Set(boards[seat].map(poseOf));
    const secrets = boards[other(seat)].map(poseOf).filter((pose) => !own.has(pose));
    expect(secrets.length).toBeGreaterThan(0);
    const seen = new Set(posesIn(received[seat]));
    return secrets.some((pose) => seen.has(pose));
  };
  const expectSecret = () => expect(SEATS.map(leaked)).toEqual([false, false]);

  return {
    ...base,
    players,
    settle,
    expectSecret,
    leaked,
    view: (seat: Seat) => players[seat].current.game,
    begin: async () => {
      for (const seat of SEATS) await players[seat].submitBoard(boards[seat]);
      await settle();
    },
    /** Joue à tour de rôle, en alternant lasers et sondes. */
    ask: async (turns: number) => {
      const labels = ENTRY_POINTS.map((entry) => entry.label);
      const next = { host: 0, guest: 0 };
      for (let turn = 0; turn < turns; turn++) {
        const seat = SEATS.find((candidate) => players[candidate].current.game?.myTurn);
        if (!seat) throw new Error('personne ne peut jouer');
        // Une question déjà connue est gratuite : on avance jusqu'à celle qui passe le tour.
        while (players[seat].current.game?.myTurn) {
          const i = next[seat]++;
          const move: Move =
            i % 3 === 2
              ? { kind: 'probe', target: `${'ABCDEFGH'[i % 8]}${(i % 10) + 1}` }
              : { kind: 'fire', target: labels[i % labels.length] ?? 'A' };
          await players[seat].play(move);
          await settle();
        }
        expectSecret();
      }
    },
    stop: () => SEATS.forEach((seat) => players[seat].stop()),
  };
}

describe('spectateur', () => {
  it('voit les questions, les réponses et les notes ; les gemmes seulement à la fin', async () => {
    const base = memoryStore(CODE, 'host');
    const arbiter = createArbiter({
      store: base.store,
      playerOf: (token) => Promise.resolve(token),
    });
    const received: string[] = [];
    const send = async (who: string, body: Record<string, unknown>) => {
      const response = await arbiter(
        new Request('https://arbitre.test', {
          method: 'POST',
          headers: { authorization: `Bearer ${who}` },
          body: JSON.stringify({ code: CODE, ...body }),
        }),
      );
      const text = await response.text();
      if (who === 'spectateur') received.push(text);
      return { status: response.status, ...(JSON.parse(text) as { game: unknown }) };
    };
    const watch = async () => (await send('spectateur', { action: 'watch' })).game;
    const poses = () => received.flatMap((text) => posesIn(JSON.parse(text)));

    expect(await watch()).toBeNull();
    for (const seat of SEATS) await send(seat, { action: 'board', board: boards[seat] });
    // Il ne joue pas, et ne lit pas la partie comme un joueur.
    expect((await send('spectateur', { action: 'state' })).status).toBe(404);
    const play = (seat: Seat, n: number, move: Move) => send(seat, { action: 'play', n, move });
    expect((await play('spectateur' as Seat, 1, { kind: 'fire', target: 'A' })).status).toBe(404);

    await play('host', 1, { kind: 'fire', target: 'A' });
    await play('guest', 2, { kind: 'probe', target: 'E4' });
    base.notes['host'] = { marks: { B2: 'empty' }, strokes: [] };
    base.notes['guest'] = { marks: { '"><script>': 'empty' }, strokes: [] };
    const view = parseSpectatorView(await watch());
    expect(view).toMatchObject({
      moves: 2,
      turn: 'host',
      result: null,
      reveal: null,
      sheets: {
        host: { shots: [{ n: 1, entry: 'A' }], probes: [], notes: { marks: { B2: 'empty' } } },
        // Des notes illisibles sont ignorées.
        guest: { shots: [], probes: [{ n: 1, cell: 'E4' }], notes: { marks: {}, strokes: [] } },
      },
    });

    // Une proposition juste du premier : l'autre a un dernier tour, et rien n'est encore montré.
    await play('host', 3, { kind: 'propose', guess: boards.guest });
    expect(parseSpectatorView(await watch())).toMatchObject({ lastTurn: true, turn: 'guest' });
    expect(poses()).toEqual([]);

    const wrong = generateMine('partie-autre').placements;
    await play('guest', 4, { kind: 'propose', guess: wrong });
    const end = parseSpectatorView(await watch());
    expect(end).toMatchObject({ turn: null, result: 'host', ending: null });
    expect(end?.reveal).toEqual({
      host: { board: boards.host, guess: boards.guest },
      guest: { board: boards.guest, guess: wrong },
    });
  });

  it('une vue abîmée est refusée', () => {
    expect(parseSpectatorView(null)).toBeNull();
    expect(parseSpectatorView({ moves: 1, sheets: {} })).toBeNull();
  });
});

describe('partie en ligne entre deux clients', () => {
  it('jusqu’à l’égalité : le plateau adverse n’arrive qu’avec la fin', async () => {
    const game = openGame('guest');
    await game.begin();
    expect(game.view('guest')).toMatchObject({ first: true, myTurn: true });
    expect(game.view('host')).toMatchObject({ first: false, myTurn: false });
    await game.ask(20);
    expect(game.moves).toHaveLength(20);
    // Chacun voit exactement les questions de l'autre.
    expect(game.view('host')?.theirs).toEqual(game.view('guest')?.mine);
    expect(game.view('guest')?.theirs).toEqual(game.view('host')?.mine);

    await game.players.guest.play({ kind: 'propose', guess: boards.host });
    await game.settle();
    // Le dernier tour ne dit que cela : l'autre a trouvé.
    expect(game.view('host')).toMatchObject({ lastTurn: true, myTurn: true, reveal: null });
    expect(game.leaked('host')).toBe(false);
    // L'invité, lui, connaît le plateau : il vient de le proposer.
    expect(game.view('guest')?.reveal).toBeNull();

    await game.players.host.play({ kind: 'propose', guess: boards.guest });
    await game.settle();
    for (const seat of SEATS) {
      expect(game.view(seat)).toMatchObject({
        status: 'draw',
        reveal: { board: boards[other(seat)] },
      });
    }
    game.stop();
  });

  it('une proposition fausse finit la partie chez les deux', async () => {
    const game = openGame('host');
    await game.begin();
    await game.ask(4);
    await game.players.host.play({
      kind: 'propose',
      guess: generateMine('partie-fausse').placements,
    });
    await game.settle();
    expect(SEATS.map((seat) => game.view(seat)?.status)).toEqual(['lost', 'won']);
    // Le contrôle voit bien une fuite quand il y en a une : ici, la révélation.
    expect(SEATS.map(game.leaked)).toEqual([true, true]);
    game.stop();
  });

  it('un abandon et un forfait révèlent les plateaux, pas avant', async () => {
    for (const reason of ['resigned', 'forfeit'] as const) {
      const game = openGame('host');
      await game.begin();
      await game.ask(3);
      if (reason === 'resigned') await game.players.guest.resign();
      else game.forfeit('host');
      await Promise.all(SEATS.map((seat) => game.players[seat].refresh()));
      expect(game.view('host')).toMatchObject({ status: 'won', ending: reason });
      expect(game.view('guest')).toMatchObject({ status: 'lost', ending: reason });
      expect(game.view('guest')?.reveal?.board).toEqual(boards.host);
      game.stop();
    }
  });

  it('un coup refusé ne révèle rien non plus', async () => {
    const game = openGame('host');
    await game.begin();
    await expect(game.players.guest.play({ kind: 'fire', target: 'A' })).rejects.toThrow();
    await expect(
      game.players.host.play({ kind: 'propose', guess: boards.host.slice(1) }),
    ).rejects.toThrow();
    game.expectSecret();
    expect(game.moves).toHaveLength(0);
    game.stop();
  });
});
