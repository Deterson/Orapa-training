import { describe, expect, it } from 'vitest';
import { ENTRY_POINTS } from '../src/game/board';
import { generateMine } from '../src/game/generate';
import { shoot } from '../src/game/laser';
import { GameSession, MAX_ATTEMPTS } from '../src/game/session';
import { BASE_GEM_IDS } from '../src/game/gems';
import { independentEntries } from './helpers';

const mine = generateMine('session');
/** Un repère dont le rayon sort ailleurs (pas un rayon qui revient à son point de départ). */
const travelling = ENTRY_POINTS.find(
  ({ label }) => shoot(mine.placements, label).exit !== label,
)!.label;

describe('partie en cours : tirs', () => {
  it('annonce le point de sortie et la couleur du simulateur', () => {
    const session = new GameSession(mine);
    const record = session.fire('15');
    const expected = shoot(mine.placements, '15');
    expect(record).toEqual({ n: 1, entry: '15', exit: expected.exit, color: expected.color });
  });

  it('numère les tirs et les compte', () => {
    const session = new GameSession(mine);
    expect(session.shotCount).toBe(0);
    for (const label of independentEntries(mine.placements, 3)) session.fire(label);
    expect(session.shots.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(session.shotCount).toBe(3);
  });

  it("numère lasers et sondes en une seule suite, dans l'ordre de jeu", () => {
    const session = new GameSession(mine);
    const [first, second] = independentEntries(mine.placements, 2);
    session.fire(first!);
    session.probe('E4');
    session.fire(second!);
    session.probe('B6');
    expect(session.shots.map((s) => s.n)).toEqual([1, 3]);
    expect(session.probes.map((p) => p.n)).toEqual([2, 4]);
    expect(session.shotCount).toBe(4);
    // Redemander une réponse connue ne consomme aucun numéro.
    session.probe('E4');
    session.fire(first!);
    expect(session.shotCount).toBe(4);
  });

  it('ne compte pas deux fois le même repère', () => {
    const session = new GameSession(mine);
    const first = session.fire('1');
    const again = session.fire('1');
    expect(again).toEqual(first);
    expect(session.shotCount).toBe(1);
  });

  it('accepte les minuscules et refuse un repère inconnu', () => {
    const session = new GameSession(mine);
    expect(session.fire('i').entry).toBe('I');
    expect(() => session.fire('Z')).toThrow();
    expect(session.shotCount).toBe(1);
  });

  it('permet de tirer depuis les 36 repères, un tir et son trajet inverse ne comptant qu’une fois', () => {
    const session = new GameSession(mine);
    for (const entry of ENTRY_POINTS) {
      const record = session.fire(entry.label);
      expect([record.entry, record.exit]).toContain(entry.label);
    }
    // Un seul tir par trajet : {x, y} et {y, x} sont le même rayon.
    const paths = new Set(
      ENTRY_POINTS.map(({ label }) => [label, shoot(mine.placements, label).exit].sort().join('>')),
    );
    expect(session.shotCount).toBe(paths.size);
    expect(paths.size).toBeLessThan(36);
  });

  it('tirer depuis la sortie d’un tir précédent est gratuit et renvoie ce tir', () => {
    const session = new GameSession(mine);
    const first = session.fire(travelling);
    expect(first.exit).not.toBe(travelling);
    const reverse = session.fire(first.exit);
    expect(reverse).toBe(first);
    expect(session.shotCount).toBe(1);
    // Le suivant continue la numérotation.
    const other = independentEntries(mine.placements, 2).find((label) => label !== travelling)!;
    expect(session.fire(other).n).toBe(2);
  });

  it('une ancienne sauvegarde qui contient un tir et son inverse se rejoue telle quelle', () => {
    const session = new GameSession(mine);
    const first = session.fire(travelling);
    const snapshot = session.toSnapshot();
    const restored = GameSession.fromSnapshot({
      ...snapshot,
      shots: [...snapshot.shots, first.exit],
    });
    expect(restored.shots.map((shot) => shot.entry)).toEqual([travelling, first.exit]);
  });

  it('ne laisse pas fuiter la mine', () => {
    const session = new GameSession(mine);
    session.fire('1');
    const exposed = JSON.stringify(session) + Object.keys(session).join(',');
    expect(exposed).not.toContain('triangle');
    expect(exposed).not.toContain('rhombus');
    expect(exposed).not.toContain('parallelogram');
    expect(exposed).not.toContain('placements');
    // Le trajet du rayon (qui trahirait les gemmes) n'est pas non plus dans la réponse.
    expect(Object.keys(session.shots[0] ?? {}).sort()).toEqual(['color', 'entry', 'exit', 'n']);
  });

  it('génère la mine de la graine', () => {
    const session = GameSession.start('graine-de-test');
    expect(session.seed).toBe('graine-de-test');
    expect(session.fire('1').entry).toBe('1');
  });
});

describe('partie en cours : sondes de case', () => {
  it('répond « rien » ou la couleur de la gemme', () => {
    const session = new GameSession(mine);
    const answers = new Set<string>();
    for (const row of 'ABCDEFGH') {
      for (let col = 1; col <= 10; col++) answers.add(session.probe(`${row}${col}`).content);
    }
    expect(answers.has('nothing')).toBe(true);
    expect([...answers].filter((a) => a !== 'nothing').sort()).toEqual([
      'blue',
      'red',
      'white',
      'yellow',
    ]);
  });

  it('compte les sondes comme des tirs, et redemander une case est gratuit', () => {
    const session = new GameSession(mine);
    session.fire('1');
    const first = session.probe('E4');
    expect(session.probe('e4')).toEqual(first);
    expect(session.probes).toHaveLength(1);
    // Un laser et une sonde : deux tirs. Redemander la case ne change rien.
    expect(session.shotCount).toBe(2);
  });

  it('refuse une case inconnue', () => {
    expect(() => new GameSession(mine).probe('K1')).toThrow();
  });
});

describe('partie en cours : soumission', () => {
  it('gagne avec la bonne proposition', () => {
    const session = new GameSession(mine);
    const result = session.submit(mine.placements);
    expect(result).toEqual({ correct: true, attemptsLeft: 0, status: 'won' });
    expect(session.finished).toBe(true);
  });

  it("perd avec une mauvaise proposition quand il n'y a qu'une tentative", () => {
    expect(MAX_ATTEMPTS).toBe(1);
    const session = new GameSession(mine);
    const result = session.submit([]);
    expect(result).toEqual({ correct: false, attemptsLeft: 0, status: 'lost' });
    expect(session.status).toBe('lost');
  });

  it('refuse toute action une fois la partie terminée', () => {
    const session = new GameSession(mine);
    session.submit(mine.placements);
    expect(() => session.fire('1')).toThrow();
    expect(() => session.probe('A1')).toThrow();
    expect(() => session.submit(mine.placements)).toThrow();
  });

  it("n'offre plus d'abandon", () => {
    expect('abandon' in new GameSession(mine)).toBe(false);
  });
});

describe('partie en cours : révélation', () => {
  it('ne révèle pas la mine pendant la partie', () => {
    const session = new GameSession(mine);
    expect(() => session.reveal()).toThrow();
  });

  it('révèle la mine à la fin', () => {
    const session = new GameSession(mine);
    session.submit([]);
    expect(session.reveal().map((p) => p.gem)).toEqual([...BASE_GEM_IDS]);
  });
});

describe('partie en cours : chronomètre', () => {
  it('mesure le temps de jeu et le fige à la fin', () => {
    let time = 1000;
    const session = new GameSession(mine, { now: () => time });
    expect(session.elapsedMs()).toBe(0);
    time += 5000;
    expect(session.elapsedMs()).toBe(5000);
    session.submit([]);
    time += 60_000;
    expect(session.elapsedMs()).toBe(5000);
  });

  it('ne compte pas le temps passé en pause', () => {
    let time = 0;
    const session = new GameSession(mine, { now: () => time });
    time = 4000;
    session.pause();
    time = 100_000;
    expect(session.elapsedMs()).toBe(4000);
    session.pause();
    session.resume();
    time = 103_000;
    expect(session.elapsedMs()).toBe(7000);
    session.resume();
    time = 104_000;
    expect(session.elapsedMs()).toBe(8000);
  });

  it("une pause n'a plus d'effet une fois la partie terminée", () => {
    let time = 0;
    const session = new GameSession(mine, { now: () => time });
    time = 3000;
    session.submit([]);
    session.pause();
    session.resume();
    time = 50_000;
    expect(session.elapsedMs()).toBe(3000);
  });

  it('résume la partie', () => {
    let time = 0;
    const session = new GameSession(mine, { now: () => time });
    for (const label of independentEntries(mine.placements, 2)) session.fire(label);
    session.probe('A1');
    time = 12_000;
    session.submit(mine.placements);
    expect(session.summary).toEqual({
      seed: 'session',
      status: 'won',
      shots: 3,
      attempts: 1,
      elapsedMs: 12_000,
    });
  });
});
