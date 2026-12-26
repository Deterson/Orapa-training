import { describe, expect, it, vi } from 'vitest';
import { type ArbiterStore, StoreError, type StoredRoom, createArbiter } from '../arbiter/handler';
import { connectSupabase, parseStoredRoom, secretKeyFrom } from '../arbiter/supabase';
import { ENTRY_POINTS } from '../src/game/board';
import type { Placement } from '../src/game/gems';
import { generateMine } from '../src/game/generate';
import { shoot } from '../src/game/laser';
import type { EarlyEnd, OnlineView, PlayedMove, Seat } from '../src/game/onlineDuel';

const CODE = '0123456789';
const boards = {
  host: generateMine('arbitre-hote').placements,
  guest: generateMine('arbitre-invite').placements,
};

/** Une base en mémoire, avec les mêmes refus que la vraie. Le jeton d'un joueur est sa place. */
function setup(first: Seat = 'host') {
  const saved: Record<Seat, Placement[] | null> = { host: null, guest: null };
  const moves: PlayedMove[] = [];
  const answers: unknown[] = [];
  let result: string | null = null;
  let end: EarlyEnd | null = null;
  const started = () => saved.host !== null && saved.guest !== null;

  const room = (player: string, code: string): Promise<StoredRoom> => {
    if (code !== CODE || (player !== 'host' && player !== 'guest')) {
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
  };
  const arbiter = createArbiter({
    store,
    playerOf: (token) => Promise.resolve(token === 'faux' ? null : token),
  });

  const send = async (who: string, body: unknown) => {
    const response = await arbiter(
      new Request('https://arbitre.test', {
        method: 'POST',
        headers: { authorization: `Bearer ${who}` },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
    const text = await response.text();
    const json = JSON.parse(text) as { game?: OnlineView | null; error?: string };
    return { status: response.status, text, ...json };
  };
  const play = (who: string, n: number, move: unknown) =>
    send(who, { action: 'play', code: CODE, n, move });
  const resign = (who: string) => send(who, { action: 'resign', code: CODE });
  /** Le forfait est prononcé par la base : l'arbitre le lit. */
  const forfeit = (winner: Seat) => {
    end = { reason: 'forfeit', winner };
    result = winner;
  };
  const ready = async () => {
    await send('host', { action: 'board', code: CODE, board: boards.host });
    await send('guest', { action: 'board', code: CODE, board: boards.guest });
  };
  const outcome = () => result;
  return { arbiter, store, send, play, resign, forfeit, ready, moves, answers, result: outcome };
}

/** Une proposition jouable mais fausse. */
const wrong = generateMine('arbitre-autre').placements;
const fire = (target: string) => ({ kind: 'fire', target });
const probe = (target: string) => ({ kind: 'probe', target });
const propose = (guess: unknown) => ({ kind: 'propose', guess });

describe('arbitre : plateaux', () => {
  it('la partie commence quand les deux plateaux sont là', async () => {
    const { send, play } = setup();
    expect(await send('host', { action: 'state', code: CODE })).toMatchObject({
      status: 200,
      game: null,
    });
    const first = await send('host', { action: 'board', code: CODE, board: boards.host });
    expect(first).toMatchObject({ status: 200, game: null });
    expect(await play('host', 1, fire('A'))).toMatchObject({ status: 409, error: 'notStarted' });
    const second = await send('guest', { action: 'board', code: CODE, board: boards.guest });
    expect(second.game).toMatchObject({ moves: 0, first: false, myTurn: false, status: 'playing' });
  });

  it('refuse un plateau qui enfreint les règles', async () => {
    const { send } = setup();
    const [gem, ...rest] = boards.host;
    for (const board of [
      null,
      [],
      rest,
      [...rest, rest[0]],
      [{ ...gem, col: 9.5 }, ...rest],
      [{ ...gem, col: 40 }, ...rest],
      [...boards.host, gem],
      generateMine('avec-diamant', { diamond: true, blackBody: false }).placements,
      // Une gemme posée sur une autre.
      [{ ...gem, col: rest[0]?.col, row: rest[0]?.row }, ...rest],
    ]) {
      const answer = await send('host', { action: 'board', code: CODE, board });
      expect(answer).toMatchObject({ status: 400, error: 'invalid' });
    }
  });

  it('un plateau validé ne change plus', async () => {
    const { send } = setup();
    await send('host', { action: 'board', code: CODE, board: boards.host });
    const again = await send('host', { action: 'board', code: CODE, board: boards.host });
    expect(again.status).toBe(200);
    const other = await send('host', { action: 'board', code: CODE, board: wrong });
    expect(other).toMatchObject({ status: 409, error: 'conflict' });
  });
});

describe('arbitre : partie', () => {
  it('une partie complète se joue par des appels', async () => {
    const { send, play, ready, answers, result } = setup('host');
    await ready();

    const shot = await play('host', 1, fire('A'));
    // La sortie et la couleur, jamais le trajet.
    const { exit, color } = shoot(boards.guest, 'A');
    expect(shot.game?.mine.shots).toEqual([{ n: 1, entry: 'A', exit, color }]);
    expect(shot.game).toMatchObject({ moves: 1, myTurn: false, first: true });

    // L'invité voit la question de l'hôte sur son plateau, puis joue.
    const seen = await send('guest', { action: 'state', code: CODE });
    expect(seen.game).toMatchObject({ myTurn: true, first: false });
    expect(seen.game?.theirs.shots).toHaveLength(1);
    expect(seen.game?.mine.shots).toHaveLength(0);
    const sonde = await play('guest', 2, probe('E4'));
    expect(sonde.game?.mine.probes).toHaveLength(1);

    // L'hôte trouve en premier : l'invité a un dernier tour, et il trouve aussi.
    const found = await play('host', 3, propose(boards.guest));
    expect(found.game).toMatchObject({ lastTurn: true, myTurn: false, status: 'playing' });
    expect(found.game?.reveal).toBeNull();
    expect(await play('guest', 4, fire('B'))).toMatchObject({ status: 409, error: 'lastTurn' });
    const end = await play('guest', 4, propose(boards.host));
    expect(end.game).toMatchObject({
      status: 'draw',
      myTurn: false,
      reveal: { board: boards.host, guess: boards.guest },
    });
    expect(result()).toBe('draw');
    expect(answers).toHaveLength(4);
    expect(answers[2]).toEqual({ correct: true });
    expect(await play('host', 5, fire('C'))).toMatchObject({ status: 409, error: 'over' });
  });

  it('une proposition fausse fait perdre aussitôt', async () => {
    const { send, play, ready, result } = setup('guest');
    await ready();
    const lost = await play('guest', 1, propose(wrong));
    expect(lost.game).toMatchObject({ status: 'lost', guess: wrong });
    const won = await send('host', { action: 'state', code: CODE });
    expect(won.game).toMatchObject({ status: 'won', reveal: { guess: wrong } });
    expect(result()).toBe('host');
  });

  it('celui qui joue en second gagne dès qu’il trouve', async () => {
    const { play, ready, result } = setup('host');
    await ready();
    await play('host', 1, fire('A'));
    expect((await play('guest', 2, propose(boards.host))).game?.status).toBe('won');
    expect(result()).toBe('guest');
  });

  it('refuse un coup hors de son tour ou mal formé, sans rien noter', async () => {
    const { play, ready, moves } = setup('host');
    await ready();
    expect(await play('guest', 1, fire('A'))).toMatchObject({ status: 409, error: 'notYourTurn' });
    for (const move of [
      null,
      {},
      fire('Z9'),
      fire('E4'),
      probe('A'),
      probe('K1'),
      { kind: 'fire', target: 3 },
      { kind: 'triche', target: 'A' },
      propose([]),
      propose(boards.guest.slice(1)),
    ]) {
      expect(await play('host', 1, move)).toMatchObject({ status: 400, error: 'invalid' });
    }
    expect(await play('host', 0, fire('A'))).toMatchObject({ status: 400 });
    expect(await play('host', 2, fire('A'))).toMatchObject({ status: 409, error: 'outdated' });
    expect(moves).toHaveLength(0);
  });

  it('redemander une réponse connue est gratuit', async () => {
    const { play, ready, moves } = setup('host');
    await ready();
    const { game } = await play('host', 1, fire('A'));
    const exit = game?.mine.shots[0]?.exit ?? '';
    // Même hors de son tour, et aussi depuis la sortie du premier tir.
    expect((await play('host', 2, fire('A'))).status).toBe(200);
    expect((await play('host', 2, fire(exit))).game?.moves).toBe(1);
    expect(moves).toHaveLength(1);
  });

  it('le même coup envoyé deux fois ne compte qu’une fois', async () => {
    const { play, ready, moves } = setup('host');
    await ready();
    const both = await Promise.all([play('host', 1, fire('A')), play('host', 1, fire('A'))]);
    expect(both.map((answer) => answer.status)).toEqual([200, 200]);
    await play('guest', 2, fire('B'));
    expect((await play('host', 1, fire('A'))).game?.moves).toBe(2);
    expect(await play('host', 1, fire('C'))).toMatchObject({ status: 409, error: 'outdated' });
    expect(await play('guest', 1, fire('A'))).toMatchObject({ status: 409, error: 'outdated' });
    expect(moves).toHaveLength(2);
  });

  it('le plateau adverse n’est jamais envoyé avant la fin', async () => {
    const { send, play, ready } = setup('host');
    await ready();
    // Les plateaux diffèrent sur la pose de chaque gemme cherchée ici.
    const secrets = boards.host
      .filter((gem) => !boards.guest.some((own) => JSON.stringify(own) === JSON.stringify(gem)))
      .map((gem) => JSON.stringify(gem));
    expect(secrets.length).toBeGreaterThan(0);
    const received: string[] = [];
    const labels = ENTRY_POINTS.map((entry) => entry.label);
    let n = 1;
    for (const label of labels.slice(0, 12)) {
      for (const who of ['host', 'guest']) {
        const answer = await play(who, n, fire(label));
        if (answer.game) n = answer.game.moves + 1;
        if (who === 'guest') received.push(answer.text);
      }
      received.push((await send('guest', { action: 'state', code: CODE })).text);
    }
    for (const secret of secrets) expect(received.join('')).not.toContain(secret);
    expect(received.join('')).toContain('"reveal":null');
  });
});

describe('arbitre : fin sans proposition', () => {
  it('un abandon, même hors de son tour, fait gagner l’autre et révèle les plateaux', async () => {
    const { send, play, resign, ready, moves, result } = setup('host');
    expect(await resign('host')).toMatchObject({ status: 409, error: 'conflict' });
    await ready();
    await play('host', 1, fire('A'));
    const lost = await resign('host');
    expect(lost.game).toMatchObject({
      status: 'lost',
      ending: 'resigned',
      myTurn: false,
      moves: 1,
      reveal: { board: boards.guest, guess: null },
    });
    const won = await send('guest', { action: 'state', code: CODE });
    expect(won.game).toMatchObject({ status: 'won', ending: 'resigned', myTurn: false });
    // Plus aucun coup, même gratuit, et le perdant reste le même si l'autre abandonne ensuite.
    expect(await play('guest', 2, fire('B'))).toMatchObject({ status: 409, error: 'over' });
    expect(await play('host', 2, fire('A'))).toMatchObject({ status: 409, error: 'over' });
    expect((await resign('guest')).game?.status).toBe('won');
    expect(moves).toHaveLength(1);
    expect(result()).toBe('guest');
  });

  it('abandonner une partie déjà finie ne change pas son issue', async () => {
    const { play, resign, ready } = setup('host');
    await ready();
    await play('host', 1, propose(wrong));
    expect((await resign('guest')).game).toMatchObject({ status: 'won', ending: null });
  });

  it('un forfait se lit comme une fin, dernier tour compris', async () => {
    const { send, play, forfeit, ready } = setup('host');
    await ready();
    await play('host', 1, propose(boards.guest));
    forfeit('host');
    const lost = await send('guest', { action: 'state', code: CODE });
    expect(lost.game).toMatchObject({ status: 'lost', ending: 'forfeit', myTurn: false });
    expect(lost.game?.reveal?.guess).toEqual(boards.guest);
  });

  it('un étranger ne fait abandonner personne', async () => {
    const { resign, ready, result } = setup();
    await ready();
    expect((await resign('curieux')).status).toBe(404);
    expect(result()).toBeNull();
  });
});

describe('arbitre : demandes', () => {
  it('demande un jeton valable', async () => {
    const { arbiter, send } = setup();
    const body = { action: 'state', code: CODE };
    expect(await send('faux', body)).toMatchObject({ status: 401, error: 'unauthorized' });
    const bare = await arbiter(
      new Request('https://arbitre.test', { method: 'POST', body: JSON.stringify(body) }),
    );
    expect(bare.status).toBe(401);
  });

  it('un étranger ne trouve pas la salle', async () => {
    const { send } = setup();
    const body = { action: 'state', code: CODE };
    expect(await send('curieux', body)).toMatchObject({ status: 404, error: 'notFound' });
  });

  it('refuse ce qui n’est pas une demande', async () => {
    const { arbiter, send } = setup();
    for (const body of [
      '',
      '[]',
      '{',
      { code: CODE },
      { action: 'board' },
      { action: 'x', code: CODE },
    ]) {
      expect((await send('host', body)).status).toBe(400);
    }
    expect((await send('host', 'x'.repeat(9_000))).status).toBe(413);
    expect((await arbiter(new Request('https://arbitre.test'))).status).toBe(405);
    const preflight = await arbiter(new Request('https://arbitre.test', { method: 'OPTIONS' }));
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('une panne ne raconte rien au joueur', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { store, send } = setup();
    store.room = () => Promise.reject(new Error('plateau secret'));
    const answer = await send('host', { action: 'state', code: CODE });
    expect(answer).toMatchObject({ status: 500, text: '{"error":"failed"}' });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe('arbitre : Supabase', () => {
  const stored = {
    extensions: '',
    seat: 'host',
    boards: { host: boards.host, guest: null },
    first: null,
    end: null,
    moves: [{ seat: 'guest', kind: 'fire', target: 'A', guess: null }],
  };

  it('relit une salle, et refuse une réponse illisible', () => {
    expect(parseStoredRoom(stored)).toMatchObject({
      seat: 'host',
      boards: { host: boards.host, guest: null },
      moves: [{ seat: 'guest', move: { kind: 'fire', target: 'A' } }],
    });
    const end = { reason: 'forfeit', winner: 'guest' };
    expect(parseStoredRoom({ ...stored, end }).end).toEqual(end);
    for (const bad of [
      null,
      { ...stored, seat: 'x' },
      { ...stored, moves: [{ seat: 'host' }] },
      { ...stored, end: undefined },
      { ...stored, end: { reason: 'forfeit', winner: 'draw' } },
      { ...stored, end: { reason: 'x', winner: 'host' } },
    ]) {
      expect(() => parseStoredRoom(bad)).toThrow();
    }
  });

  const access = (secretKey: string, answer: () => Response) => {
    const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(answer()),
    );
    const deps = connectSupabase({
      url: 'https://x.test',
      secretKey,
      fetch: request as typeof fetch,
    });
    return { deps, request };
  };

  it('traduit les refus de la base', async () => {
    const refusing = (code: string) =>
      access('sb_secret_x', () => Response.json({ code }, { status: 400 })).deps.store.room(
        'p',
        CODE,
      );
    await expect(refusing('PT404')).rejects.toMatchObject({ kind: 'notFound' });
    await expect(refusing('PT409')).rejects.toMatchObject({ kind: 'conflict' });
    await expect(refusing('42501')).rejects.not.toBeInstanceOf(StoreError);
  });

  it('une nouvelle clé secrète ne va que dans `apikey`', async () => {
    for (const [key, authorization] of [
      ['sb_secret_x', undefined],
      ['eyJ.x.y', 'Bearer eyJ.x.y'],
    ] as const) {
      const { deps, request } = access(key, () => Response.json(stored));
      await deps.store.room('p', CODE);
      const headers = request.mock.calls[0]?.[1]?.headers as Record<string, string>;
      expect(headers['apikey']).toBe(key);
      expect(headers['authorization']).toBe(authorization);
    }
  });

  it('distingue un jeton refusé d’une panne', async () => {
    const player = (status: number, body: unknown) =>
      access('sb_secret_x', () => Response.json(body, { status })).deps.playerOf('jeton');
    expect(await player(200, { id: 'u1' })).toBe('u1');
    expect(await player(403, {})).toBeNull();
    await expect(player(503, {})).rejects.toThrow();
  });

  it('trouve la clé secrète, nouvelle ou ancienne', () => {
    const from = (env: Record<string, string>) => secretKeyFrom((name) => env[name]);
    expect(from({ SUPABASE_SECRET_KEYS: '{"default":"n"}', SUPABASE_SERVICE_ROLE_KEY: 'a' })).toBe(
      'n',
    );
    expect(from({ SUPABASE_SECRET_KEYS: '{}', SUPABASE_SERVICE_ROLE_KEY: 'a' })).toBe('a');
    expect(from({ SUPABASE_SERVICE_ROLE_KEY: 'a' })).toBe('a');
    expect(from({})).toBeUndefined();
  });
});
