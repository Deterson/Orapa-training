/**
 * Duel contre l'IA : pièces d'affichage propres au duel (fenêtre des options, page du plateau du joueur,
 * son plateau avec les questions de l'IA, indication du tour). Aucune logique de jeu ici. Le reste de la
 * vue de jeu (grille, historique, gemmes, soumission) est celui de l'entraînement.
 */
import { AI_LEVELS, type AiLevel, type Camp, type DuelStatus } from '../game/duel';
import type { Extensions, Placement } from '../game/gems';
import { GEM_SHAPES, placedPolygon } from '../game/gems';
import type { ProbeRecord, ShotRecord } from '../game/session';
import { type Solution, type SolutionIssue, gemsOf, placedGems } from '../game/solution';
import { compareSolution } from '../game/verify';
import { encodeBoard } from '../game/boardCode';
import { parseEntryLabel } from '../game/board';
import { isAbsorbed, shoot } from '../game/laser';
import type { Aim } from '../backend/live';
import { boardFrame, entryLabelsSvg, labelCenter, probeMarksSvg, targetCenter } from './board';
import { escapeHtml } from './html';
import { RAY_COLOR, gemPolygons } from './palette';
import { gemButtonsSvg, gemGroupSvg, trayHtml } from './solutionBoard';
import { t } from './strings';

/** Fenêtre de début de duel : extensions et niveau de l'IA. */
export interface DuelChoice {
  extensions: Extensions;
  level: AiLevel;
}

export function duelOptionsModal(choice: DuelChoice): string {
  const levels = AI_LEVELS.map(
    (level) =>
      `<label class="check"><input type="radio" name="duel-level" value="${level}"${choice.level === level ? ' checked' : ''} />${t.duel.levels[level]}</label>`,
  ).join('');
  return `<div class="modal-backdrop" data-duel-options-backdrop><div class="modal" role="dialog" aria-modal="true" aria-label="${t.duel.optionsTitle}"><p class="modal-title">${t.duel.optionsTitle}</p><div class="duel-levels" role="radiogroup" aria-label="${t.duel.level}">${levels}</div><label class="check"><input type="checkbox" id="duel-ext-diamond"${choice.extensions.diamond ? ' checked' : ''} />${t.options.diamond}</label><label class="check"><input type="checkbox" id="duel-ext-black"${choice.extensions.blackBody ? ' checked' : ''} />${t.options.blackBody}</label><div class="actions"><button type="button" data-action="duel-to-board">${t.duel.toBoard}</button><button type="button" class="ghost" data-action="cancel-duel-options">${t.modal.cancel}</button></div></div></div>`;
}

/** La grille du plateau en construction : gemmes déplaçables, boutons de rotation et de retournement. */
export function editorBoardSvg(view: {
  solution: Solution;
  selected: Parameters<typeof gemButtonsSvg>[0]['selected'];
  issues: readonly SolutionIssue[];
}): string {
  const gems = gemsOf(view.solution)
    .filter((gem) => view.solution[gem] !== null)
    .map((gem) => gemGroupSvg(view, gem))
    .join('');
  return boardFrame(
    'Votre plateau : placez vos gemmes',
    `<g class="board-gems">${gems}</g>${entryLabelsSvg(null, 'fire', false)}${gemButtonsSvg(view)}`,
    'notes-svg play-svg editor-svg tool-play mode-gems',
  );
}

export interface SetupModel {
  solution: Solution;
  selected: Parameters<typeof gemButtonsSvg>[0]['selected'];
  issues: readonly SolutionIssue[];
  /** Le plateau est complet et respecte toutes les règles : « Valider » et le code sont disponibles. */
  valid: boolean;
  /** Message sous le code (« Copié », « Code invalide »), vide sinon. */
  notice: string;
  /** Duel en ligne : la barre de la salle, sous le titre. */
  bar?: string;
}

/** Page du plateau : le joueur cache ses gemmes avant le duel. */
export function duelSetupPage(model: SetupModel): string {
  const placed = placedGems(model.solution);
  const total = gemsOf(model.solution).length;
  const code = model.valid ? encodeBoard(placed) : '';
  const codeRow = `<div class="code-row">
      <label class="code-label">${t.duel.code}<input type="text" id="board-code" readonly value="${escapeHtml(code)}" aria-label="${t.duel.codeLabel}"${model.valid ? '' : ' disabled'} /></label>
      <button type="button" class="ghost" data-action="copy-code"${model.valid ? '' : ' disabled'}>${t.duel.copy}</button>
    </div>
    <div class="code-row">
      <input type="text" id="import-code" placeholder="${t.duel.importLabel}" aria-label="${t.duel.importLabel}" autocomplete="off" spellcheck="false" />
      <button type="button" class="ghost" data-action="import-code">${t.duel.importCode}</button>
    </div>
    <p class="hint" role="status">${escapeHtml(model.notice)}</p>`;
  return `<article class="duel-setup">
    <h1 class="setup-title">${t.duel.setupTitle}</h1>
    ${model.bar ?? ''}
    <div class="play is-setup">
      <section class="play-center" id="plateau" tabindex="-1" aria-label="${t.duel.setupTitle}">${editorBoardSvg(model)}</section>
      <aside class="play-side">
        ${trayHtml(model)}
        <div class="status-row">
          <p class="status">${placed.length}/${total}</p>
          <button type="button" class="ghost reset-btn" data-action="reset-gems"${placed.length ? '' : ' disabled'}>${t.actions.reset}</button>
        </div>
        <button type="button" class="ghost" data-action="random-board">${t.duel.random}</button>
        <button type="button" class="submit-btn" data-action="validate-board"${model.valid ? '' : ' disabled'}>${t.duel.validate}</button>
        ${codeRow}
      </aside>
    </div>
  </article>`;
}

export interface OwnBoardModel {
  board: readonly Placement[];
  /** Questions de l'IA et leurs réponses, marquées sur le plateau du joueur. */
  shots: readonly ShotRecord[];
  probes: readonly ProbeRecord[];
  /** Dernière question de l'IA : sa marque apparaît avec une petite animation. */
  fresh: { shot: number | null; probe: string | null };
  /** Proposition de l'IA (écran de résultat) : ses gemmes mal placées sont dessinées en pointillés rouges. */
  guess?: readonly Placement[] | null;
  /** Duel en ligne : ce que l'adversaire vise en ce moment. */
  aim?: Aim | null;
}

/**
 * Un tir de l'IA sur le plateau du joueur : au survol de son repère de départ ou d'arrivée, le trajet du rayon
 * est dessiné sur ce plateau (le joueur connaît ses gemmes : rien n'est révélé). Le trajet est calculé ici, sur
 * les gemmes du joueur.
 */
function aiShotSvg(board: readonly Placement[], shot: ShotRecord): string {
  const result = shoot(board, shot.entry);
  const points = result.path.map(([x, y]) => `${x},${y}`).join(' ');
  const hit = (label: string): string => {
    const entry = parseEntryLabel(label);
    if (entry === null) return '';
    const [x, y] = labelCenter(entry);
    return `<rect class="ai-hit" x="${x - 0.5}" y="${y - 0.5}" width="1" height="1" rx="0.25"/>`;
  };
  const ends = [shot.entry, ...(isAbsorbed(shot) || shot.exit === shot.entry ? [] : [shot.exit])];
  return `<g class="ai-shot" tabindex="0" aria-label="Tir ${shot.n} de l'adversaire : ${shot.entry} → ${isAbsorbed(shot) ? 'signal perdu' : shot.exit}"><g class="ai-ray" aria-hidden="true"><polyline class="ray-outline" points="${points}"/><polyline class="ray" points="${points}" stroke="${RAY_COLOR[result.color]}"/></g>${ends.map(hit).join('')}</g>`;
}

/** Position du curseur de l'adversaire, en unités de la grille (elle glisse d'une cible à l'autre). */
export function aimTransform(aim: Aim | null): string | null {
  const center = aim?.target ? targetCenter(aim.target) : null;
  return center && `translate(${center[0]}px, ${center[1]}px)`;
}

/** Curseur de l'adversaire et son nom, sur le plateau qu'il vise ; caché quand il ne vise rien. */
export function aimSvg(aim: Aim | null): string {
  const transform = aimTransform(aim);
  const name = aim?.name || t.online.opponent;
  // Près du bord droit, le nom passe à gauche du curseur.
  const [x = 0] = (aim?.target && targetCenter(aim.target)) || [];
  const left = x > 6;
  return `<g class="foe-aim${transform ? '' : ' is-hidden'}" style="transform:${transform ?? 'none'}" aria-hidden="true"><path d="M0 0v0.95l0.25-0.22 0.17 0.38 0.18-0.08-0.17-0.37h0.33z"/><text x="${left ? -0.15 : 0.85}" y="0.75" text-anchor="${left ? 'end' : 'start'}">${escapeHtml(name)}</text></g>`;
}

/** Le plateau du joueur, en petit : ses gemmes et les questions de l'adversaire. */
export function ownBoardSvg(model: OwnBoardModel): string {
  const gems = model.board
    .map((placement) => {
      const shape = GEM_SHAPES[placement.gem];
      return gemPolygons(placedPolygon(placement), shape.color, 'real-gem', shape.label);
    })
    .join('');
  // Seules les erreurs de l'IA sont signalées : une gemme qu'elle a bien placée n'est pas surlignée.
  const guess = compareSolution(model.board, model.guess ?? [])
    .filter((diff) => diff.status === 'wrong')
    .map(
      (diff) =>
        `<polygon class="guess-gem is-wrong" points="${placedPolygon(diff.guess!)
          .map(([x, y]) => `${x},${y}`)
          .join(' ')}"/>`,
    )
    .join('');
  return boardFrame(
    t.duel.ownBoard,
    `${gems}${guess}${probeMarksSvg(model.probes, model.fresh.probe)}${entryLabelsSvg({ shots: model.shots, selected: null, fresh: model.fresh.shot }, 'fire', false)}${model.shots.map((shot) => aiShotSvg(model.board, shot)).join('')}${model.aim === undefined ? '' : aimSvg(model.aim)}`,
    'own-svg',
  );
}

/** Colonne du plateau du joueur : titre court et grille, sur toute la largeur de la colonne. */
export function ownBoardHtml(model: OwnBoardModel): string {
  return `<section class="own-board" aria-label="${t.duel.ownBoard}"><p class="own-title">${t.duel.ownBoard}</p>${ownBoardSvg(model)}</section>`;
}

export interface ResultBoardView {
  title: string;
  svg: string;
}

/**
 * Résultat d'un duel : un plateau en grand et l'autre en vignette. La vignette est inerte (ni repères ni
 * survol) : un seul bouton la recouvre, qui intervertit les deux.
 */
export function duelBoardsHtml(main: ResultBoardView, thumb: ResultBoardView): string {
  return `<div class="duel-boards">
    <section class="duel-main" aria-label="${main.title}"><p class="own-title">${main.title}</p>${main.svg}</section>
    <section class="duel-thumb" aria-label="${thumb.title}"><p class="own-title">${thumb.title}</p><div inert>${thumb.svg}</div><button type="button" class="thumb-swap" data-action="swap-boards" aria-label="${t.duel.enlarge} : ${thumb.title}" title="${t.duel.enlarge}"></button></section>
  </div>`;
}

export interface DuelBarModel {
  level: AiLevel;
  turn: Camp;
  over: boolean;
  /** Le joueur a le dernier tour : il ne peut plus que proposer. */
  playerLastTurn: boolean;
  /** L'IA a le dernier tour (elle propose). */
  aiLastTurn: boolean;
  /** L'IA réfléchit. */
  thinking: boolean;
}

/** Indication du tour, à côté du niveau ; rien pendant le tour ordinaire du joueur. */
export function duelStatusText(model: DuelBarModel): string {
  if (model.over) return '';
  // Dernier tour du joueur : l'alerte (`duelAlertHtml`) le dit, la pastille reste vide.
  if (model.playerLastTurn) return '';
  if (model.aiLastTurn) return t.duel.aiLastTurn;
  return model.turn === 'player' && !model.thinking ? '' : t.duel.aiTurn;
}

export function duelBarHtml(model: DuelBarModel): string {
  const status = duelStatusText(model);
  const mine = model.turn === 'player' && !model.over && !model.thinking;
  // La pastille reste dans la page même vide (cachée) : le tour de l'IA la remplit sans tout réafficher.
  return `<span class="ext-chip duel-chip" title="${t.duel.level}">${t.duel.chip} · ${t.duel.levels[model.level]}</span><span class="turn-chip${mine ? ' is-mine' : ''}" role="status" aria-live="polite"${status ? '' : ' hidden'}>${status}</span>`;
}

/** L'IA a proposé la première : le joueur doit répondre par sa propre proposition. */
export function duelAlertHtml(): string {
  return `<div class="duel-alert" role="alert"><p class="duel-alert-title">${t.duel.alertTitle}</p><p>${t.duel.alertText}</p></div>`;
}

/**
 * Titre de l'issue du duel. Il dit pourquoi : si l'adversaire a proposé, il a trouvé (défaite) ou s'est trompé
 * (victoire) ; sinon, c'est la proposition du joueur qui a décidé.
 */
export function duelOutcomeText(status: DuelStatus, opponentProposed: boolean): string {
  if (status === 'won') return opponentProposed ? t.duel.wonWrong : t.duel.won;
  if (status !== 'lost') return t.duel.draw;
  return opponentProposed ? t.duel.lostBeaten : t.duel.lostWrong;
}
