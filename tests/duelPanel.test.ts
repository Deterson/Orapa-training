import { describe, expect, it } from 'vitest';
import { generateMine } from '../src/game/generate';
import { duelAlertHtml, duelOutcomeText, duelStatusText, ownBoardSvg } from '../src/ui/duelPanel';

const board = generateMine('plateau-duel').placements;
const own = (guess: typeof board | null) =>
  ownBoardSvg({ board, shots: [], probes: [], fresh: { shot: null, probe: null }, guess });
const outlines = (html: string) => html.match(/guess-gem is-wrong/g)?.length ?? 0;

describe('duel : alerte et issue', () => {
  it("l'alerte prévient que l'adversaire a fait une prédiction", () => {
    const html = duelAlertHtml();
    expect(html).toContain('role="alert"');
    expect(html).toContain('Votre adversaire a fait une prédiction');
    expect(html).toContain('que vous ne faites pas de contre-prédiction');
  });

  it("au dernier tour du joueur, la pastille ne répète pas l'alerte", () => {
    const model = { level: 'expert' as const, turn: 'player' as const, over: false };
    expect(
      duelStatusText({ ...model, playerLastTurn: true, aiLastTurn: false, thinking: false }),
    ).toBe('');
  });

  it('une défaite dit pourquoi', () => {
    expect(duelOutcomeText('lost', true)).toBe('Perdu, votre prédiction était fausse');
    expect(duelOutcomeText('lost', false)).toBe(
      'Perdu, votre adversaire a fait une prédiction juste',
    );
    expect(duelOutcomeText('won', true)).toBe('Gagné');
    expect(duelOutcomeText('draw', true)).toBe('Égalité');
  });
});

describe("duel : proposition de l'IA sur le plateau du joueur", () => {
  it('une proposition juste ne surligne rien', () => {
    expect(outlines(own(board))).toBe(0);
  });

  it('seules les gemmes mal placées sont en rouge', () => {
    const guess = board.map((placement, index) =>
      index === 0 ? { ...placement, col: placement.col + 1 } : placement,
    );
    expect(outlines(own(guess))).toBe(1);
  });

  it('sans proposition, rien non plus', () => {
    expect(outlines(own(null))).toBe(0);
  });
});
