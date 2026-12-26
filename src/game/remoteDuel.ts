/**
 * Le duel en ligne vu du navigateur : une image, en lecture seule, de ce que l'arbitre a répondu (`OnlineView`).
 * Mêmes lectures que `Duel` et `GameSession`, pour que la vue de jeu soit la même que contre l'IA : le joueur
 * tient le camp `player`, l'adversaire distant le camp `ai`. Un coup ne se joue pas ici mais chez l'arbitre ; sa
 * réponse donne une nouvelle image.
 */
import { type Camp, type DuelStatus, type Question, isKnownQuestion } from './duel';
import type { GemId, Placement } from './gems';
import type { OnlineView } from './onlineDuel';
import type { GameStatus, ProbeRecord, ShotRecord } from './session';

/** La recherche du plateau adverse : les questions du joueur et leurs réponses. */
export class RemoteSession {
  readonly seed: string;
  readonly status: GameStatus;
  readonly shots: readonly ShotRecord[];
  readonly probes: readonly ProbeRecord[];
  readonly gems: readonly GemId[];
  readonly #view: OnlineView;

  constructor(code: string, view: OnlineView) {
    this.#view = view;
    this.seed = code;
    // Une égalité clôt la partie sur une proposition juste, comme `Duel`.
    this.status = view.status === 'draw' ? 'won' : view.status;
    this.shots = view.mine.shots;
    this.probes = view.mine.probes;
    this.gems = view.board.map((placement) => placement.gem);
  }

  get finished(): boolean {
    return this.status !== 'playing';
  }

  get shotCount(): number {
    return this.shots.length + this.probes.length;
  }

  /** Une partie en ligne se joue à son rythme, parfois sur plusieurs jours : pas de chronomètre. */
  pause(): void {}
  resume(): void {}

  reveal(): readonly Placement[] {
    if (!this.#view.reveal) throw new Error("Le plateau ne se révèle qu'à la fin de la partie.");
    return this.#view.reveal.board;
  }
}

export class RemoteDuel {
  readonly view: OnlineView;
  readonly playerSession: RemoteSession;

  constructor(code: string, view: OnlineView) {
    this.view = view;
    this.playerSession = new RemoteSession(code, view);
  }

  get gems(): readonly GemId[] {
    return this.playerSession.gems;
  }

  get ownBoard(): readonly Placement[] {
    return this.view.board;
  }

  get opponentQuestions(): OnlineView['theirs'] {
    return this.view.theirs;
  }

  get turn(): Camp {
    return this.view.myTurn ? 'player' : 'ai';
  }

  get over(): boolean {
    return this.view.status !== 'playing';
  }

  get lastTurnOf(): Camp | null {
    return this.view.lastTurn && !this.over ? this.turn : null;
  }

  get status(): DuelStatus {
    return this.view.status;
  }

  /** Question déjà posée par le joueur : la réponse est connue, rien à demander à l'arbitre. */
  isFree(_side: 'player', question: Question): boolean {
    return isKnownQuestion(this.playerSession, question);
  }

  reveal(): {
    player: readonly Placement[];
    ai: readonly Placement[];
    guesses: Record<Camp, readonly Placement[] | null>;
  } {
    return {
      player: this.view.board,
      ai: this.playerSession.reveal(),
      guesses: { player: this.view.guess, ai: this.view.reveal?.guess ?? null },
    };
  }
}
