import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveHandlers } from '../src/backend/live';
import { createRoomWatch } from '../src/backend/roomWatch';
import { type RoomLook, parseLook } from '../src/backend/rooms';
import { SHEET_DELAY_MS, createSheetSender, sheetOf } from '../src/backend/sheet';
import { generateMine } from '../src/game/generate';
import { type Notes, type Stroke, emptyNotes } from '../src/game/notes';
import { OnlineDuel, type SpectatorView } from '../src/game/onlineDuel';
import { targetAt, targetCenter } from '../src/ui/board';
import { aimSvg } from '../src/ui/duelPanel';
import { roomBarHtml } from '../src/ui/roomPanel';
import { roomQrHtml } from '../src/ui/roomQr';
import { roomChoicePage, spectatorPage, spectatorText } from '../src/ui/watchPanel';

const CODE = '0123456789';
const look = (over: Partial<RoomLook> = {}): RoomLook => ({
  code: CODE,
  extensions: { diamond: false, blackBody: true },
  seat: null,
  free: false,
  ready: { host: true, guest: true },
  ...over,
});
const extensions = { diamond: false, blackBody: true };
const duel = (end: 'resigned' | null = null) =>
  OnlineDuel.replay({
    code: CODE,
    extensions,
    first: 'host',
    boards: {
      host: generateMine('vue-hote', extensions).placements,
      guest: generateMine('vue-invite', extensions).placements,
    },
    moves: [
      { seat: 'host', move: { kind: 'fire', target: 'A' } },
      { seat: 'guest', move: { kind: 'probe', target: 'E4' } },
    ],
    end: end && { reason: end, winner: 'host' },
  });
const notes = { host: { marks: { B2: 'empty' }, strokes: [] }, guest: null };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('regarder une salle', () => {
  function follow(first: RoomLook) {
    let handlers: LiveHandlers | null = null;
    const seat: unknown[] = [];
    const looked = vi.fn<(code: string) => Promise<RoomLook>>(() => Promise.resolve(first));
    const watched = vi.fn<(code: string) => Promise<SpectatorView | null>>(() =>
      Promise.resolve(null),
    );
    const onChange = vi.fn();
    const stopped = vi.fn();
    const watch = createRoomWatch({
      rooms: { look: looked, watch: watched },
      live: {
        watch: (_code, given, on) => {
          seat.push(given);
          handlers = on;
          return stopped;
        },
      },
      look: first,
      onChange,
      visible: () => true,
    });
    const signal = async () => {
      handlers?.changed();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { watch, looked, watched, onChange, stopped, signal, seat };
  }

  it('suit la salle, puis la partie quand les deux plateaux sont là', async () => {
    const { watch, looked, watched, signal, seat, onChange, stopped } = follow(
      look({ free: true, ready: { host: true, guest: false } }),
    );
    expect(seat).toEqual([null]);
    looked.mockResolvedValue(look({ ready: { host: true, guest: false } }));
    await signal();
    expect(watch.current.look.free).toBe(false);
    expect(watched).not.toHaveBeenCalled();
    looked.mockResolvedValue(look());
    const game = duel().spectate(notes);
    watched.mockResolvedValue(game);
    await signal();
    expect(watch.current.game).toEqual(game);
    // Une réponse en retard ne fait pas reculer la partie.
    watched.mockResolvedValue({ ...game, moves: 1 });
    await signal();
    expect(watch.current.game?.moves).toBe(2);
    const calls = onChange.mock.calls.length;
    watch.stop();
    expect(stopped).toHaveBeenCalled();
    await signal();
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it('une partie finie n’est plus relue', async () => {
    const { watched, signal } = follow(look());
    watched.mockResolvedValue(duel('resigned').spectate(notes));
    await signal();
    const calls = watched.mock.calls.length;
    await signal();
    expect(watched).toHaveBeenCalledTimes(calls);
  });

  it('lit l’état d’une salle, ou le refuse', () => {
    const raw = { code: CODE, extensions: 'n', seat: null, free: true, hostReady: true };
    expect(parseLook({ ...raw, guestReady: false })).toEqual(
      look({ free: true, ready: { host: true, guest: false } }),
    );
    expect(parseLook(raw)).toBeNull();
    expect(parseLook({ ...raw, guestReady: false, seat: 'x' })).toBeNull();
    expect(parseLook(null)).toBeNull();
  });
});

describe('feuille envoyée aux spectateurs', () => {
  const stroke = (n: number): Stroke => ({
    ink: 'red',
    points: Array.from({ length: n }, (_, i): [number, number] => [i / 7, 1.23456]),
  });
  const withStrokes = (...strokes: Stroke[]): Notes => ({ marks: {}, strokes });

  it('regroupe les changements et n’envoie pas une feuille vierge', async () => {
    const send = vi.fn(() => Promise.resolve());
    const sender = createSheetSender(send);
    sender.push(emptyNotes());
    await vi.advanceTimersByTimeAsync(SHEET_DELAY_MS);
    expect(send).not.toHaveBeenCalled();
    const last = withStrokes(stroke(2), stroke(3));
    sender.push(withStrokes(stroke(2)));
    await vi.advanceTimersByTimeAsync(SHEET_DELAY_MS / 2);
    sender.push(last);
    await vi.advanceTimersByTimeAsync(SHEET_DELAY_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(sheetOf(last));
    sender.push(last);
    await vi.advanceTimersByTimeAsync(SHEET_DELAY_MS);
    expect(send).toHaveBeenCalledTimes(1);
    // Tout effacer s'envoie aussi, et l'arrêt envoie ce qui attendait.
    sender.push(emptyNotes());
    sender.stop();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('allège les traits, et oublie les plus vieux si la feuille est trop lourde', () => {
    expect(sheetOf(withStrokes(stroke(2))).strokes[0]?.points).toEqual([
      [0, 1.23],
      [0.14, 1.23],
    ]);
    const heavy = sheetOf(withStrokes(...Array.from({ length: 100 }, () => stroke(200))));
    expect(heavy.strokes.length).toBeGreaterThan(5);
    expect(JSON.stringify(heavy).length).toBeLessThan(61_000);
  });
});

describe('spectateur : affichage', () => {
  it('à l’arrivée : rejoindre ou regarder', () => {
    const html = roomChoicePage(look({ free: true }));
    expect(html).toContain('data-action="join-room"');
    expect(html).toContain('>Spectateur<');
    expect(html).toContain('Corps noir');
  });

  it('avant la partie : où en est chacun, et rejoindre tant qu’il manque un joueur', () => {
    const free = look({ free: true, ready: { host: true, guest: false } });
    const html = spectatorPage({ look: free, game: null });
    expect(html).toContain('Joueur 1 : prêt');
    expect(html).toContain('Joueur 2 : absent');
    expect(html).toContain('data-action="join-room"');
    const taken = spectatorPage({ look: { ...free, free: false }, game: null });
    expect(taken).toContain('Joueur 2 : prépare son plateau');
    expect(taken).not.toContain('data-action="join-room"');
  });

  it('pendant la partie : deux feuilles, sans gemme ni commande', () => {
    const html = spectatorPage({ look: look(), game: duel().spectate(notes) });
    expect(html.match(/class="watch-sheet"/g)).toHaveLength(2);
    expect(html).toContain('Tour : Joueur 1');
    expect(html).toContain('note-empty');
    expect(html).toContain('data-shot="1"');
    expect(html).toContain('data-probe-card="E4"');
    expect(html).not.toContain('real-gem');
    expect(html).not.toMatch(/data-(fire|probe|action)=/);
  });

  it('à la fin : l’issue et les plateaux', () => {
    const game = duel('resigned').spectate(notes);
    expect(spectatorText(game)).toBe('Joueur 1 gagne (abandon)');
    expect(spectatorPage({ look: look(), game })).toContain('real-gem');
    expect(spectatorText({ ...game, ending: null })).toBe('Joueur 1 gagne');
    expect(spectatorText({ ...game, result: 'draw', ending: null })).toBe('Égalité');
  });
});

describe('lien en QR code', () => {
  const link = 'https://orapa.gerzud.fr/#/salle/0123456789';
  const bar = (opponentJoined: boolean) =>
    roomBarHtml({
      room: {
        code: CODE,
        extensions,
        createdAt: '2026-12-26T10:00:00.000Z',
        seat: 'host',
        opponentJoined,
        opponentReady: false,
        board: null,
        myTurn: false,
        result: null,
      },
      game: null,
      opponentOnline: false,
      link,
      copied: false,
    });

  it('accompagne le lien, et disparaît avec lui', () => {
    expect(bar(false)).toContain(roomQrHtml(link));
    expect(bar(true)).not.toContain('room-qr');
    // Un autre lien donne un autre code.
    expect(roomQrHtml(link)).not.toBe(roomQrHtml(`${link}0`));
  });
});

describe('curseur de l’adversaire', () => {
  it('trouve la cible sous un point de la grille', () => {
    expect(targetAt([3.4, 4.9])).toBe('E4');
    expect(targetAt([-0.5, 4.5])).toBe('E');
    expect(targetAt([2.5, -0.5])).toBe('3');
    expect(targetAt([-0.5, -0.5])).toBeNull();
    expect(targetAt([13, 4])).toBeNull();
    for (const target of ['E4', 'A10', 'E', '14', 'R']) {
      expect(targetAt(targetCenter(target)!)).toBe(target);
    }
  });

  it('montre le nom à côté, échappé, et se cache sans cible', () => {
    const html = aimSvg({ target: 'B2', name: '<b>' });
    expect(html).toContain('translate(1.5px, 1.5px)');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('is-hidden');
    expect(aimSvg({ target: 'B2', name: '' })).toContain('>Adversaire<');
    expect(aimSvg({ target: 'B10', name: 'Ada' })).toContain('text-anchor="end"');
    expect(aimSvg(null)).toContain('is-hidden');
  });
});
