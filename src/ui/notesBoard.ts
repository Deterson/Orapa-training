/**
 * Outils de la vue de jeu : le bouton « Tir » au-dessus de la grille, les onglets « Gemmes » et
 * « Crayon » de la colonne de droite, et la rangée du bas de la grille (« Soumettre » ; afficher les
 * notes et les gemmes). Le dessin des notes est dans notesLayer.ts ; les interactions sont dans app.ts.
 */
import type { Ink, NotesHistory } from '../game/notes';
import { INK_COLOR, INK_LABEL } from './palette';
import { t } from './strings';

/**
 * Outil actif. Aucun (null) = « jouer » : les repères tirent, les cases sondent, les gemmes se
 * déplacent. « fire » (bouton « Tir ») : les repères tirent et les cases sondent, mais les gemmes posées
 * laissent passer le pointeur : toucher une case ne sélectionne plus la gemme dessous. « simulate » : les
 * repères testent un tir sur les gemmes posées par le joueur. La ligne droite n'est pas un outil : c'est
 * une option du crayon.
 */
export type Tool = 'fire' | 'pencil' | 'eraser' | 'empty' | 'simulate';

/** Outils qui dessinent sur la grille (les gemmes posées n'interceptent alors plus le pointeur). */
export function isDrawingTool(tool: Tool | null): tool is 'pencil' | 'eraser' | 'empty' {
  return tool !== null && tool !== 'simulate' && tool !== 'fire';
}

/** Onglet ouvert de la colonne de droite. */
export type SideTab = 'gems' | 'pencil';

/** Outil retrouvé quand on désactive l'outil actif : le crayon sur l'onglet « Crayon », sinon jouer. */
export function restingTool(tab: SideTab): Tool | null {
  return tab === 'pencil' ? 'pencil' : null;
}

/** Pictogramme de gomme, à droite des couleurs. */
const ERASER_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>';

/** Pictogramme « ligne droite » : un trait droit. */
const LINE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20 20 4"/></svg>';

/** Encres proposées (« ink » : noir en mode jour, blanc en mode nuit). */
export const INKS: readonly Ink[] = ['ink', 'red', 'yellow', 'blue'];

function toolButton(
  tool: Tool | null,
  name: Tool,
  label: string,
  content = label,
  extraClass = '',
  disabled = false,
): string {
  return `<button type="button" class="tool${extraClass}" data-tool="${name}" aria-pressed="${tool === name}" aria-label="${label}" title="${label}"${disabled ? ' disabled' : ''}>${content}</button>`;
}

/** Bouton « Tir », au-dessus de la grille. Cliquer l'outil actif le désactive. */
export function fireBarHtml(tool: Tool | null, disabled = false): string {
  return `<div class="board-top">${toolButton(tool, 'fire', t.tools.fire, t.tools.fire, ' fire-btn', disabled)}</div>`;
}

export interface TabsView {
  tab: SideTab;
  tool: Tool | null;
  ink: Ink;
  /** Le crayon trace des lignes droites. */
  straight: boolean;
  history: NotesHistory;
  /** Contenu de l'onglet « Gemmes » au-dessus de « Simuler » : la réserve et « Réinitialiser ». */
  gems: string;
  /** Résultat du tir simulé, à côté de « Simuler ». */
  simulation: string;
  /**
   * Les deux onglets gardent la même hauteur (celle du plus grand) : ce qui est dessous (en duel, le
   * plateau du joueur) ne bouge pas quand on change d'onglet.
   */
  fixed: boolean;
}

/** Contenu de l'onglet « Crayon » : encres et gomme, ligne droite et vide ; en bas, annuler et effacer. */
function pencilToolsHtml({ tool, ink, straight, history }: TabsView): string {
  const inks = INKS.map(
    (name) =>
      `<button type="button" class="ink" data-ink="${name}" aria-pressed="${tool === 'pencil' && ink === name}" aria-label="Encre ${INK_LABEL[name]}" title="Encre ${INK_LABEL[name]}"><span ${name === 'ink' ? 'class="ink-auto"' : `style="background:${INK_COLOR[name]}"`} aria-hidden="true"></span></button>`,
  ).join('');
  const line = `<button type="button" class="tool icon-tool" data-action="toggle-line" aria-pressed="${tool === 'pencil' && straight}" aria-label="${t.tools.line}" title="${t.tools.line}">${LINE_ICON}</button>`;
  const hasNotes = Object.keys(history.present.marks).length + history.present.strokes.length > 0;
  return `<div class="tool-row ink-row" role="group" aria-label="${t.tools.inks}">${inks}${toolButton(tool, 'eraser', t.tools.eraser, ERASER_ICON, ' icon-tool')}</div>
      <div class="tool-row">${line}${toolButton(tool, 'empty', t.tools.empty, `<span class="empty-swatch" aria-hidden="true"></span>${t.tools.empty}`)}</div>
      <div class="board-undo" role="toolbar" aria-label="Historique des notes">
        <button type="button" class="ghost" data-action="undo" aria-label="${t.actions.undo}" title="${t.actions.undo}"${history.past.length ? '' : ' disabled'}>↶</button>
        <button type="button" class="ghost" data-action="redo" aria-label="${t.actions.redo}" title="${t.actions.redo}"${history.future.length ? '' : ' disabled'}>↷</button>
        <button type="button" class="ghost" data-action="clear-notes"${hasNotes ? '' : ' disabled'}>${t.actions.clear}</button>
      </div>`;
}

/**
 * Onglets « Gemmes » et « Crayon ». Choisir un onglet choisit le mode : **gemmes** (jouer, placer,
 * simuler) ou **notes** (dessiner) ; chaque mode estompe légèrement l'autre calque (voir playBoard.ts).
 */
export function tabsHtml(view: TabsView): string {
  const labels: Record<SideTab, string> = { gems: t.actions.showGems, pencil: t.tools.pencil };
  const content: Record<SideTab, string> = {
    gems: `${view.gems}<div class="tool-row sim-row">${toolButton(view.tool, 'simulate', t.tools.simulate)}${view.simulation}</div>`,
    pencil: pencilToolsHtml(view),
  };
  const names: readonly SideTab[] = ['gems', 'pencil'];
  const bar = names
    .map(
      (name) =>
        `<button type="button" class="tab" role="tab" id="tab-${name}" data-sidetab="${name}" aria-selected="${view.tab === name}" aria-controls="panel-${name}">${labels[name]}</button>`,
    )
    .join('');
  const panels = names
    .map(
      (name) =>
        `<div class="tab-panel${view.tab === name ? '' : ' is-hidden'}" role="tabpanel" id="panel-${name}" aria-labelledby="tab-${name}">${content[name]}</div>`,
    )
    .join('');
  return `<div class="side-tabs${view.fixed ? ' is-fixed' : ''}">
      <div class="tab-bar" role="tablist" aria-label="${t.tools.label}">${bar}</div>
      <div class="tab-panels">${panels}</div>
    </div>`;
}

export interface FooterView {
  showNotes: boolean;
  showGems: boolean;
  /** « Soumettre » (ou sa confirmation), à gauche. */
  actions: string;
}

/** Sous la grille : « Soumettre » à gauche ; cases « Notes » et « Gemmes » à droite. */
export function footerHtml({ showNotes, showGems, actions }: FooterView): string {
  return `<div class="board-foot">
      <div class="board-submit">${actions}</div>
      <div class="board-toggles">
        <label class="check"><input type="checkbox" data-toggle="notes"${showNotes ? ' checked' : ''} />${t.actions.showNotes}</label>
        <label class="check"><input type="checkbox" data-toggle="gems"${showGems ? ' checked' : ''} />${t.actions.showGems}</label>
      </div>
    </div>`;
}
