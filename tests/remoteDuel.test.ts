import { describe, expect, it } from 'vitest';
import { ENTRY_POINTS } from '../src/game/board';
import { generateMine } from '../src/game/generate';
import { BASE_GEM_IDS } from '../src/game/gems';
import { isAbsorbed } from '../src/game/laser';
import { emptyNotes } from '../src/game/notes';
import {
  type EarlyEnd,
  type Move,
  OnlineDuel,
  type Seat,
  parseOnlineView,
} from '../src/game/onlineDuel';
import { RemoteDuel } from '../src/game/remoteDuel';
import { emptySolution, solutionFromPlacements } from '../src/game/solution';
import { endingText } from '../src/ui/roomPanel';
import { createRoomDrafts } from '../src/ui/storage';

const boards = {
  host: generateMine('distant-hote').placements,
  guest: generateMine('distant-invite').placements,
};

const start = (end: EarlyEnd | null = null) =>
  OnlineDuel.replay({
    code: '0123456789',
    extensions: { diamond: false, blackBody: false },
    first: 'host',
    boards,
    moves: [],
    end,
  });

const see = (duel: OnlineDuel, seat: Seat) => new RemoteDuel('0123456789', duel.view(seat));
const propose = (guess: Seat): Move => ({ kind: 'propose', guess: [...boards[guess]] });

describe('duel en ligne vu du navigateur', () => {
  it('se lit comme un duel : tour, questions, réponses gratuites', () => {
    const duel = start();
    expect(see(duel, 'host').turn).toBe('player');
    expect(see(duel, 'guest').turn).toBe('ai');
    duel.play('host', { kind: 'fire', target: 'A' });
    duel.play('guest', { kind: 'probe', target: 'E4' });
    const host = see(duel, 'host');
    const [shot] = host.playerSession.shots;
    expect(host.playerSession.shotCount).toBe(1);
    expect(host.opponentQuestions.probes.map((probe) => probe.cell)).toEqual(['E4']);
    expect(host.isFree('player', { kind: 'fire', label: 'A' })).toBe(true);
    // Le trajet inverse est la même question.
    expect(host.isFree('player', { kind: 'fire', label: shot!.exit })).toBe(true);
    expect(host.isFree('player', { kind: 'probe', label: 'E4' })).toBe(false);
    expect(see(duel, 'guest').isFree('player', { kind: 'probe', label: 'E4' })).toBe(true);
  });

  it('garde le plateau adverse caché jusqu’à la fin, dernier tour compris', () => {
    const duel = start();
    expect(() => see(duel, 'host').reveal()).toThrow();
    duel.play('host', propose('guest'));
    expect(see(duel, 'guest').lastTurnOf).toBe('player');
    expect(see(duel, 'host').lastTurnOf).toBe('ai');
    expect(see(duel, 'host').over).toBe(false);
    expect(() => see(duel, 'guest').playerSession.reveal()).toThrow();
    duel.play('guest', propose('host'));
    for (const seat of ['host', 'guest'] as const) {
      const over = see(duel, seat);
      expect(over.status).toBe('draw');
      expect(over.lastTurnOf).toBeNull();
      expect(over.playerSession.finished).toBe(true);
      const other = seat === 'host' ? 'guest' : 'host';
      expect(over.reveal()).toEqual({
        player: boards[seat],
        ai: boards[other],
        guesses: { player: boards[other], ai: boards[seat] },
      });
    }
  });
});

describe('réponses venues du réseau', () => {
  it.each([
    { diamond: false, blackBody: false },
    { diamond: true, blackBody: false },
    { diamond: false, blackBody: true },
    { diamond: true, blackBody: true },
  ])('toutes les réponses se lisent, extensions %o', (extensions) => {
    const duel = OnlineDuel.replay({
      code: '0123456789',
      extensions,
      first: 'host',
      boards: {
        host: generateMine('reseau-hote', extensions).placements,
        guest: generateMine('reseau-invite', extensions).placements,
      },
      moves: [],
      end: null,
    });
    const questions: Move[] = [
      ...ENTRY_POINTS.map(({ label }): Move => ({ kind: 'fire', target: label })),
      ...[...'ABCDEFGH'].flatMap((row) =>
        Array.from({ length: 10 }, (_, i): Move => ({ kind: 'probe', target: `${row}${i + 1}` })),
      ),
    ];
    const left = { host: [...questions], guest: [...questions] };
    for (;;) {
      const seat = duel.view('host').myTurn ? 'host' : 'guest';
      const move = left[seat].shift();
      if (!move) break;
      // Null : question gratuite, le tour ne passe pas.
      if (duel.play(seat, move) === null) continue;
      for (const side of ['host', 'guest'] as const) {
        const view = duel.view(side);
        expect(parseOnlineView(JSON.parse(JSON.stringify(view)))).toEqual(view);
      }
    }
    expect(duel.view('host').mine.shots.some(isAbsorbed)).toBe(extensions.blackBody);
  });
});

describe('fin sans proposition', () => {
  it('se lit de part et d’autre, avec son propre titre', () => {
    const duel = start({ reason: 'resigned', winner: 'guest' });
    const [host, guest] = [see(duel, 'host'), see(duel, 'guest')];
    expect([host.over, host.status, host.turn]).toEqual([true, 'lost', 'ai']);
    expect(host.playerSession.finished).toBe(true);
    expect(host.reveal()).toEqual({
      player: boards.host,
      ai: boards.guest,
      guesses: { player: null, ai: null },
    });
    expect(endingText(host.view)).toBe('Perdu, vous avez abandonné');
    expect(endingText(guest.view)).toBe('Gagné, votre adversaire a abandonné');
    const forfeit = start({ reason: 'forfeit', winner: 'guest' });
    expect(endingText(forfeit.view('guest'))).toBe('Gagné par forfait');
    expect(endingText(start().view('guest'))).toBeNull();
  });

  it('revient intacte du réseau, et une raison inconnue est refusée', () => {
    const view = start({ reason: 'forfeit', winner: 'host' }).view('host');
    const sent = JSON.parse(JSON.stringify(view)) as Record<string, unknown>;
    expect(parseOnlineView(sent)).toEqual(view);
    expect(parseOnlineView({ ...sent, ending: 'panne' })).toBeNull();
  });
});

describe('brouillons des salles', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
  };
  const draft = (seat: Seat) => ({
    solution: solutionFromPlacements(boards[seat]),
    notes: emptyNotes(),
    queued: null,
  });

  it('garde une salle à part de l’autre, et le plateau à part de la recherche', () => {
    const storage = memory();
    const drafts = createRoomDrafts(storage);
    drafts.save('a', 'board', draft('host'));
    drafts.save('b', 'play', draft('guest'));
    drafts.save('salle-pretir', 'play', {
      ...draft('host'),
      queued: { kind: 'probe', cell: 'B4' },
    });
    const again = createRoomDrafts(storage);
    expect(again.load('salle-pretir', 'play', BASE_GEM_IDS)?.queued).toEqual({
      kind: 'probe',
      cell: 'B4',
    });
    expect(again.load('a', 'board', BASE_GEM_IDS)).toEqual(draft('host'));
    expect(again.load('b', 'play', BASE_GEM_IDS)).toEqual(draft('guest'));
    // Le plateau du joueur ne doit pas réapparaître comme sa proposition.
    expect(again.load('a', 'play', BASE_GEM_IDS)).toBeNull();
    expect(again.load('c', 'play', BASE_GEM_IDS)).toBeNull();
  });

  it('oublie un coup enregistré illisible', () => {
    const storage = memory();
    for (const queued of [{ kind: 'fire', label: 'ZZ' }, { kind: 'autre' }, 'x']) {
      createRoomDrafts(storage).save('a', 'play', { ...draft('host'), queued: queued as never });
      expect(createRoomDrafts(storage).load('a', 'play', BASE_GEM_IDS)?.queued).toBeNull();
    }
  });

  it('un onglet au repos n’efface pas ce qu’un autre a posé', () => {
    const storage = memory();
    const [one, two] = [createRoomDrafts(storage), createRoomDrafts(storage)];
    one.save('a', 'play', draft('host'));
    const seen = two.load('a', 'play', BASE_GEM_IDS);
    one.save('a', 'play', draft('guest'));
    // Sauvegarde automatique du second onglet, où rien n'a bougé.
    two.save('a', 'play', seen!);
    expect(one.load('a', 'play', BASE_GEM_IDS)).toEqual(draft('guest'));
    // Dès qu'il y change quelque chose, c'est le dernier geste qui compte.
    two.save('a', 'play', { solution: emptySolution(), notes: emptyNotes() });
    expect(one.load('a', 'play', BASE_GEM_IDS)?.solution).toEqual(emptySolution());
  });

  it('oublie les plus anciennes, et ignore un contenu illisible', () => {
    const storage = memory();
    let time = 0;
    const drafts = createRoomDrafts(storage, () => ++time);
    for (let i = 0; i < 40; i++) {
      drafts.save(`salle-${i}`, 'play', { solution: emptySolution(), notes: emptyNotes() });
    }
    expect(drafts.load('salle-9', 'play', BASE_GEM_IDS)).toBeNull();
    expect(drafts.load('salle-10', 'play', BASE_GEM_IDS)).not.toBeNull();
    storage.setItem('orapa-training:rooms', '{"a":{"stage":"play","solution":1}}');
    expect(drafts.load('a', 'play', BASE_GEM_IDS)).toBeNull();
    expect(createRoomDrafts(null).load('a', 'play', BASE_GEM_IDS)).toBeNull();
  });
});
