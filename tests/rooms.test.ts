import { describe, expect, it } from 'vitest';
import {
  type Room,
  RoomError,
  type RoomsClientLike,
  createRoomsService,
  parseRoom,
} from '../src/backend/rooms';
import { generateMine } from '../src/game/generate';
import { duelSetupPage } from '../src/ui/duelPanel';
import { emptySolution } from '../src/game/solution';
import { BASE_GEM_IDS } from '../src/game/gems';
import { opponentText, roomBarHtml, roomBoardPage, roomsPage } from '../src/ui/roomPanel';
import { parseRoomCode, parseRoute, roomHash } from '../src/ui/router';

const CODE = '0123456789';
const board = generateMine('salle').placements;

const raw = (over: Record<string, unknown> = {}) => ({
  code: CODE,
  extensions: 'd',
  createdAt: '2026-12-23T10:00:00.000Z',
  opponentJoined: false,
  opponentReady: false,
  board: null,
  ...over,
});

const room = (over: Partial<Room> = {}): Room => ({ ...parseRoom(raw())!, ...over });

type Result = Awaited<ReturnType<RoomsClientLike['rpc']>>;

function fakeClient(answer: Result | Error, refusal: unknown = null) {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const client: RoomsClientLike = {
    functions: {
      invoke: (name, { body }) => {
        calls.push([name, body]);
        return Promise.resolve({ data: null, error: refusal });
      },
    },
    rpc: (fn, args) => {
      calls.push([fn, args]);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return { calls, service: createRoomsService(client) };
}

const kindOf = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof RoomError) return error.kind;
  }
  return 'aucune erreur de salle';
};

describe('salles : lecture', () => {
  it('lit une salle, avec ou sans son plateau', () => {
    expect(parseRoom(raw())).toEqual({
      code: CODE,
      extensions: { diamond: true, blackBody: false },
      createdAt: '2026-12-23T10:00:00.000Z',
      opponentJoined: false,
      opponentReady: false,
      board: null,
    });
    // Le plateau revient de la base en JSON.
    const stored: unknown = JSON.parse(JSON.stringify(board));
    expect(parseRoom(raw({ board: stored }))?.board).toEqual(board);
  });

  it('refuse une réponse mal formée', () => {
    for (const value of [
      null,
      [],
      raw({ code: '<b>' }),
      raw({ extensions: 3 }),
      raw({ createdAt: null }),
      raw({ opponentReady: 'oui' }),
      raw({ board: {} }),
      raw({ board: [{ gem: 'inconnue' }] }),
    ]) {
      expect(parseRoom(value)).toBeNull();
    }
  });
});

describe('salles : service', () => {
  it('appelle les fonctions de la base', async () => {
    const { calls, service } = fakeClient({ data: raw(), error: null });
    await service.create({ diamond: true, blackBody: true });
    await service.join(CODE);
    await service.state(CODE);
    await service.submitBoard(CODE, board);
    expect(calls).toEqual([
      ['create_room', { p_extensions: 'dn' }],
      ['join_room', { p_code: CODE }],
      ['room_state', { p_code: CODE }],
      ['arbiter', { action: 'board', code: CODE, board }],
      ['room_state', { p_code: CODE }],
    ]);
  });

  it("transmet le refus de l'arbitre", async () => {
    const refused = (body: string, status: number) =>
      Object.assign(new Error('refus'), { context: new Response(body, { status }) });
    for (const [error, kind] of [
      [refused('{"error":"invalid"}', 400), 'invalid'],
      [refused('{"error":"conflict"}', 409), 'conflict'],
      [refused('{"error":"notFound"}', 404), 'notFound'],
      [refused('{"error":"failed"}', 500), 'failed'],
      [refused('<html>', 502), 'failed'],
      [new Error('réseau'), 'failed'],
    ] as const) {
      const { calls, service } = fakeClient({ data: raw(), error: null }, error);
      expect(await kindOf(service.submitBoard(CODE, board))).toBe(kind);
      expect(calls).toHaveLength(1);
    }
  });

  it('liste ses salles en écartant celles qui sont illisibles', async () => {
    const { service } = fakeClient({ data: [raw(), { code: 1 }], error: null });
    expect((await service.mine()).map((entry) => entry.code)).toEqual([CODE]);
  });

  it('dit pourquoi une salle est refusée', async () => {
    for (const [code, kind] of [
      ['PT404', 'notFound'],
      ['PT409', 'conflict'],
      ['PT429', 'tooMany'],
      ['PT400', 'invalid'],
      ['42501', 'failed'],
      [undefined, 'failed'],
    ] as const) {
      const { service } = fakeClient({
        data: null,
        error: { message: 'non', ...(code ? { code } : {}) },
      });
      expect(await kindOf(service.join(CODE))).toBe(kind);
    }
  });

  it('une coupure réseau ou une réponse illisible peut se réessayer', async () => {
    expect(await kindOf(fakeClient(new Error('réseau')).service.state(CODE))).toBe('failed');
    expect(await kindOf(fakeClient({ data: {}, error: null }).service.state(CODE))).toBe('failed');
  });
});

describe('salles : adresses', () => {
  it("le lien d'une salle redonne son code", () => {
    expect(parseRoomCode(roomHash(CODE))).toBe(CODE);
    expect(parseRoute(roomHash(CODE))).toBe('room');
    expect(parseRoute(`${roomHash(CODE)}/`)).toBe('room');
    expect(parseRoute('#/salle')).toBe('rooms');
  });

  it('un code mal formé ne mène à aucune salle', () => {
    for (const hash of ['#/salle/', '#/salle/abc', '#/salle/0123456789a', '#/salle/<b>4567890']) {
      expect(parseRoomCode(hash)).toBeNull();
    }
    expect(parseRoute('#/salle/abc')).toBe('home');
  });
});

describe('salles : affichage', () => {
  const link = `https://site.test/${roomHash(CODE)}`;

  it("montre le lien tant que l'adversaire manque", () => {
    const alone = roomBarHtml({ room: room(), link, copied: false });
    expect(alone).toContain(`value="${link}"`);
    expect(alone).toContain('Adversaire absent');
    const joined = roomBarHtml({ room: room({ opponentJoined: true }), link, copied: false });
    expect(joined).not.toContain('room-link');
    expect(joined).toContain('Adversaire présent');
  });

  it("dit quand l'adversaire est prêt", () => {
    expect(opponentText({ opponentJoined: true, opponentReady: true })).toBe('Adversaire prêt');
  });

  it('la page des salles liste les siennes et garde les extensions cochées', () => {
    const page = roomsPage({
      extensions: { diamond: false, blackBody: true },
      creating: false,
      rooms: [room()],
      notice: '',
    });
    expect(page).toContain(`data-action="open-room" data-code="${CODE}"`);
    expect(page).toMatch(/id="room-ext-black" checked/);
    expect(page).not.toMatch(/id="room-ext-diamond" checked/);
    expect(page).not.toMatch(/create-room" disabled/);
  });

  it('la barre de la salle est au-dessus du plateau, en construction puis validé', () => {
    const bar = roomBarHtml({ room: room(), link, copied: true });
    expect(bar).toContain('Copié');
    const editing = duelSetupPage({
      solution: emptySolution(BASE_GEM_IDS),
      selected: null,
      issues: [],
      valid: false,
      notice: '',
      bar,
    });
    expect(editing.indexOf('room-bar')).toBeGreaterThan(-1);
    expect(editing.indexOf('room-bar')).toBeLessThan(editing.indexOf('<svg'));
    const done = roomBoardPage(bar, board);
    expect(done).toContain('Votre plateau');
    expect(done).not.toContain('validate-board');
  });
});
