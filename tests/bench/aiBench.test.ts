/**
 * Banc d'essai de l'IA (pas un test : ignoré sans la variable d'environnement). L'IA seule cherche un plateau,
 * l'adversaire passif sonde une case par tour. Mesure le taux de réussite, le nombre de questions, la part
 * de sondes et le nombre de plateaux distincts que l'IA juge possibles, tour par tour.
 *
 *   ORAPA_BENCH=expert:dn:20 ORAPA_BENCH_OUT=resultat.json npx vitest run tests/bench
 *
 * Format : `niveau:extensions:parties` ; extensions = « - » (aucune), « d », « n » ou « dn ».
 */
import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { cellLabel } from '../../src/game/board';
import { Belief, layoutKey } from '../../src/game/ai/belief';
import { LEVELS } from '../../src/game/ai/levels';
import { AiPlayer, playAiTurn } from '../../src/game/ai/player';
import { type AiLevel, Duel } from '../../src/game/duel';
import { generateMine } from '../../src/game/generate';
import { createRng } from '../../src/game/rng';

const spec = process.env.ORAPA_BENCH;
const ALL_CELLS = Array.from({ length: 80 }, (_, i) =>
  cellLabel({ row: Math.floor(i / 10), col: i % 10 }),
);

interface Game {
  seed: string;
  correct: boolean | null;
  questions: number;
  probes: number;
  /** Plateaux distincts jugés possibles après chaque question. */
  distinct: number[];
  /** Type de chaque question : f (laser) ou p (sonde). */
  kinds: string;
  maxWork: number;
  /** Échec : limite de questions atteinte (vrai) ou proposition fausse avant (faux). */
  forced: boolean;
  /** Échec : plateaux distincts retrouvés par un grand échantillon (200 particules, 600 000 unités) sur les mêmes réponses. */
  bigDistinct: number | null;
  bigConsistent: boolean | null;
}

function play(level: AiLevel, seed: string, dn: string): Game {
  const extensions = { diamond: dn.includes('d'), blackBody: dn.includes('n') };
  const duel = Duel.start({
    seed,
    level,
    extensions,
    first: 'player',
    playerBoard: generateMine(`${seed}-p`, extensions).placements,
  });
  const ai = new AiPlayer(level, seed, duel.gems);
  const game: Game = {
    seed,
    correct: null,
    questions: 0,
    probes: 0,
    distinct: [],
    kinds: '',
    maxWork: 0,
    forced: false,
    bigDistinct: null,
    bigConsistent: null,
  };
  let spare = 0;
  for (let turn = 0; turn < 80 && !duel.over; turn++) {
    if (duel.turn === 'ai') duel.ask('ai', { kind: 'probe', label: ALL_CELLS[spare++] ?? 'A1' });
    const played = playAiTurn(duel, 'player', ai);
    game.maxWork = Math.max(game.maxWork, ai.lastWork);
    if (played.move.kind === 'propose') {
      game.correct = played.correct;
      break;
    }
    game.questions++;
    if (played.move.kind === 'probe') game.probes++;
    game.kinds += played.move.kind === 'probe' ? 'p' : 'f';
    game.distinct.push(ai.possibleBoards);
  }
  game.forced = game.questions >= LEVELS[level].maxQuestions;
  if (game.correct !== true) {
    const big = new Belief(duel.gems, createRng(`${seed}/grand`), { size: 200 });
    big.update(duel.knowledge('player'), 600_000);
    game.bigConsistent = big.consistent;
    game.bigDistinct = new Set(big.particles.map(layoutKey)).size;
  }
  return game;
}

describe.skipIf(!spec)('banc d’essai de l’IA', () => {
  it('mesure', { timeout: 3_600_000 }, () => {
    const [level, ext = '-', count = '10'] = (spec ?? '').split(':');
    const dn = ext === '-' ? '' : ext;
    // Variante de réglage pour l'essai : ORAPA_BENCH_LEVEL='{"budget":60000,"particles":96}'.
    if (process.env.ORAPA_BENCH_LEVEL) {
      Object.assign(LEVELS[level as AiLevel], JSON.parse(process.env.ORAPA_BENCH_LEVEL));
    }
    const games: Game[] = [];
    for (let i = 0; i < Number(count); i++) games.push(play(level as AiLevel, `bench-${i}`, dn));
    const done = games.filter((g) => g.correct !== null);
    const out = {
      level,
      ext,
      games: games.length,
      success: games.filter((g) => g.correct === true).length,
      meanQuestions: games.reduce((s, g) => s + g.questions, 0) / games.length,
      meanProbeShare:
        games.reduce((s, g) => s + g.probes / Math.max(1, g.questions), 0) / games.length,
      finished: done.length,
      detail: games,
    };
    writeFileSync(process.env.ORAPA_BENCH_OUT ?? 'bench.json', JSON.stringify(out, null, 1));
  });
});
