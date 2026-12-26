/**
 * Application : une partie à la fois, sur une seule grille (tirs, sondes, gemmes, notes) avec
 * l'historique des tirs à gauche et les outils, les gemmes et « Soumettre » à droite. L'état de
 * l'interface est petit : la partie, la solution du joueur, l'outil actif et la sélection.
 */
import { RESULT_COLOR_LABELS } from '../game/colors';
import { cellLabel } from '../game/board';
import { GRID_COLS, GRID_ROWS } from '../game/constants';
import {
  type Extensions,
  GEM_SHAPES,
  type GemId,
  NO_EXTENSIONS,
  extensionsOf,
  gemsFor,
} from '../game/gems';
import { type ShotResult, isAbsorbed, shoot } from '../game/laser';
import { createRng, randomSeed } from '../game/rng';
import { AI_LEVELS, type AiLevel, Duel } from '../game/duel';
import { DUEL_SAVE_VERSION, type DuelSaveData } from '../game/duelSave';
import { decodeBoard } from '../game/boardCode';
import { randomVisibleLayout } from '../game/generate';
import type { Move, OnlineView } from '../game/onlineDuel';
import { RemoteDuel, type RemoteSession } from '../game/remoteDuel';
import { GameSession, type ProbeRecord, type ShotRecord } from '../game/session';
import { SAVE_VERSION, type SaveData } from '../game/save';
import { compareSolution } from '../game/verify';
import {
  type Solution,
  compareWithProbes,
  compareWithShots,
  dropGem,
  emptySolution,
  flipGem,
  isSubmittable,
  nudgeGem,
  placedGems,
  removeGem,
  resetSolution,
  rotateGem,
  solutionFromPlacements,
  solutionIssues,
} from '../game/solution';
import {
  type Ink,
  type NotePoint,
  type NotesHistory,
  addStroke,
  cellAt,
  cellsAlong,
  commit,
  emptyNotes,
  eraseAt,
  newHistory,
  redo,
  setEmpty,
  undo,
} from '../game/notes';
import {
  INKS,
  type SideTab,
  type Tool,
  fireBarHtml,
  footerHtml,
  isDrawingTool,
  restingTool,
  tabsHtml,
} from './notesBoard';
import { notesLayerSvg } from './notesLayer';
import { type Bubble, type Pending, targetAt } from './board';
import { toggleColorblind } from './colorblind';
import { playBoardSvg } from './playBoard';
import { INK_COLOR, INK_LABEL, isColorblind, lostSignalHtml } from './palette';
import { resultBoardSvg, simulationRaySvg } from './resultBoard';
import type { AccountUser } from '../backend/auth';
import type { Backend } from '../backend';
import type { HistoryFilter, HistorySort } from '../backend/games';
import { type ProgressSync, createProgressSync } from '../backend/sync';
import { installScrollbars, refreshScrollbars } from './scrollbar';
import { layoutHistory } from './historyLayout';
import { chips, probeCardHtml, shotCardHtml } from './historyCards';
import {
  type GameRecord,
  MAX_PLAYING,
  type PlayingSummary,
  buildProgress,
  extensionsCode,
  extensionsFromCode,
  type ProfileStats,
  buildRecord,
  parseRow,
  recordToRow,
} from '../game/record';
import { browserOutbox } from '../backend/outbox';
import type { Aim, AimLink } from '../backend/live';
import { type RoomSync, createRoomSync } from '../backend/roomSync';
import { type RoomWatch, createRoomWatch } from '../backend/roomWatch';
import { type SheetSender, createSheetSender } from '../backend/sheet';
import { type Room, RoomError } from '../backend/rooms';
import { formatTime, plural } from './format';
import { escapeHtml } from './html';
import { headerHtml } from './header';
import { homePage } from './home';
import { type View, parseRoomCode, parseRoute, roomHash, routeHash } from './router';
import { type DeletionStep, privacyPage } from './privacy';
import { profilePage } from './profile';
import { historyPage, isHistoryFilter, isHistorySort, pageCount } from './history';
import { rulesPage } from './rules';
import {
  type Queued,
  ROOM_DRAFTS_KEY,
  browserDuelStore,
  browserRoomDrafts,
  browserSaveStore,
} from './storage';
import { t } from './strings';
import { type AiClient, type AiDecision, createAiClient } from './aiClient';
import {
  type DuelChoice,
  duelAlertHtml,
  aimSvg,
  aimTransform,
  duelBarHtml,
  duelBoardsHtml,
  duelOptionsModal,
  duelOutcomeText,
  duelStatusText,
  duelSetupPage,
  ownBoardHtml,
  ownBoardSvg,
} from './duelPanel';
import { type ImmersiveTool, immersiveBoardSvg } from './immersiveBoard';
import { gemOrigin, gemSize, trayHtml } from './solutionBoard';
import {
  endingText,
  onlineBarHtml,
  resignModal,
  roomBarHtml,
  roomBoardPage,
  roomProblemPage,
  roomsPage,
  turnChip,
} from './roomPanel';
import { roomChoicePage, spectatorPage } from './watchPanel';

type Phase = 'idle' | 'loading' | 'options' | 'ready' | 'error';
/** Fenêtre modale ouverte : « Nouvelle partie » sans compte alors qu'une partie est en cours (elle serait perdue). */
type Ask = { kind: 'replace'; next: 'training' | 'duel' } | { kind: 'resign' };
/** Infobulle temporaire, en bas de l'écran : « signal perdu », ou résumé d'un tir déjà fait (son numéro). */
type Toast =
  { kind: 'lost' } | { kind: 'recap'; n: number } | { kind: 'wait' } | { kind: 'failed' };

/** Plateau en construction (duel contre l'IA ou en ligne). */
interface BoardDraft {
  extensions: Extensions;
  solution: Solution;
  notice: string;
}

/** Salle affichée (`#/salle/<code>`). */
interface RoomState {
  code: string;
  /** `watching` : on a le lien, sans y jouer (choix de rejoindre, puis spectateur). */
  status: 'loading' | 'ready' | 'watching' | 'notFound' | 'failed';
  /** Salle et partie tenues à jour ; null tant que la salle n'est pas ouverte. */
  sync: RoomSync | null;
  /** La même chose sans y jouer. */
  watch: RoomWatch | null;
  /** « Spectateur » choisi alors qu'une place est libre. */
  spectating: boolean;
  draft: BoardDraft | null;
  /** Le plateau ou un coup part au serveur. */
  sending: boolean;
  copied: boolean;
}

/** La partie affichée : jouée ici, ou chez l'arbitre du duel en ligne. */
type PlaySession = GameSession | RemoteSession;

interface State {
  phase: Phase;
  /** Page affichée : la partie, les règles (« #regles ») ou l'historique (« #historique »). */
  view: View;
  session: PlaySession | null;
  /** Tir mis en avant dans l'historique. */
  /** Tir au laser sélectionné dans l'historique (reste en avant jusqu'à ce qu'on le reclique). */
  selected: number | null;
  /** Sonde sélectionnée dans l'historique (exclusive avec `selected`). */
  selectedProbe: string | null;
  solution: Solution;
  selectedGem: GemId | null;
  /** Tir simulé sur la grille du joueur. */
  hypothesis: ShotResult | null;
  /** Laser tiré après la fin de la partie, dans la mine révélée. */
  explored: ShotResult | null;
  /** Résultat d'un duel : le plateau du joueur est en grand, celui de l'IA en vignette. */
  resultSwapped: boolean;
  notes: NotesHistory;
  /** Outil actif ; null = jouer (tirer, sonder, déplacer les gemmes). */
  tool: Tool | null;
  /** Onglet ouvert de la colonne de droite. */
  tab: SideTab;
  /** Le crayon trace des lignes droites. */
  straight: boolean;
  ink: Ink;
  /** Fenêtre modale ouverte : remplacement de la partie en cours, ou abandon d'un duel en ligne. */
  ask: Ask | null;
  /** Tir ou sonde annoncé par la bulle verte : le second clic au même endroit l'effectue. */
  pending: Pending | null;
  /** Duel : coup enregistré pendant le tour de l'adversaire ; il part au tour du joueur (voir `runQueued`). */
  queued: Queued | null;
  /** Dernier tir et dernière case sondée, pour animer leur apparition (effacés après l'animation). */
  fresh: { shot: number | null; probe: string | null };
  /** Case du curseur clavier (sonder sans souris). */
  cursor: { row: number; col: number };
  /** Notes affichées sur la grille. */
  showNotes: boolean;
  /** Gemmes déjà posées affichées sur la grille. */
  showGems: boolean;
  /** Mode plein écran (paysage) : tout sur une seule grille. */
  immersive: boolean;
  /** Outil actif du mode plein écran. */
  itool: ImmersiveTool;
  /** Soumission en attente de confirmation (elle est définitive). */
  confirm: 'submit' | null;
  /** Choix des extensions en cours (fenêtre de début de partie) ; null quand elle est fermée. */
  choose: Extensions | null;
  /**
   * Duel en cours (la session est alors celle du joueur : `duel.playerSession`) ; null en entraînement. Un duel
   * en ligne n'y est que pendant qu'il est affiché (voir `showOnlineGame`).
   */
  duel: Duel | RemoteDuel | null;
  /** IA du duel (Web Worker) ; arrêtée quand le duel se termine ou est remplacé. */
  ai: AiClient | null;
  /** L'IA réfléchit : le joueur attend son tour. */
  aiThinking: boolean;
  /** Fenêtre de début de duel (extensions et niveau) ; null quand elle est fermée. */
  chooseDuel: DuelChoice | null;
  /** Plateau du joueur en construction (page « Plateau ») ; null hors de cette page. */
  setup: (BoardDraft & { level: AiLevel }) | null;
  /** Page des salles du duel en ligne : la salle à créer et celles du joueur. */
  rooms: { extensions: Extensions; creating: boolean; rooms: Room[]; notice: string };
  /** Salle affichée ; null hors de cette page. */
  room: RoomState | null;
  /** Dernière question de l'IA, pour animer sa marque sur le plateau du joueur. */
  aiFresh: { shot: number | null; probe: string | null };
  /** L'animation du dernier tir ou de la dernière sonde a déjà été dessinée : un nouvel affichage ne la rejoue pas. */
  freshShown: boolean;
  aiFreshShown: boolean;
  /** Infobulle affichée un instant ; null sinon. */
  toast: Toast | null;
  notice: string;
  /** Backend branché (v2) ; null tant qu'il n'est pas chargé ou si le site n'est pas configuré. */
  backend: Backend | null;
  /** Compte Google connecté, ou null. */
  account: AccountUser | null;
  /** Vrai quand la session enregistrée a été lue (avant : on ne sait pas encore si on est connecté). */
  authReady: boolean;
  /** Identité de la partie en cours (historique) ; null hors partie. */
  game: {
    id: string;
    startedAt: number;
    /** Compte auquel la partie était reliée au dernier enregistrement local (voir SaveData.owner). */
    owner?: string;
    /** La partie est synchronisée avec le compte connecté. */
    synced: boolean;
    /**
     * Partie lancée avant que le compte soit connu (lien partagé, au chargement de la page) : si un
     * compte apparaît, elle lui est reliée d'office.
     */
    autoImport?: boolean;
  } | null;
  /** Parties en cours du compte, sur le serveur. */
  playing: { status: 'idle' | 'loading' | 'ready' | 'error'; games: PlayingSummary[] };
  /** Envoi de la partie terminée à l'historique : null (rien à envoyer), en attente, enregistrée. */
  recorded: 'pending' | 'saved' | null;
  history: {
    filter: HistoryFilter;
    sort: HistorySort;
    page: number;
    status: 'loading' | 'ready' | 'error';
    games: GameRecord[];
    total: number;
  };
  profile: { status: 'loading' | 'ready' | 'error'; stats: ProfileStats | null };
  /** Suppression du compte (page Confidentialité). */
  deletion: DeletionStep;
}

/** La partie de ce navigateur, mise de côté pendant qu'un duel en ligne est affiché. */
type LocalPlay = Pick<
  State,
  'phase' | 'session' | 'solution' | 'notes' | 'duel' | 'ai' | 'game' | 'recorded'
>;

const HISTORY_PAGE_SIZE = 20;

/** Identifiant d'une partie : un UUID tiré par le navigateur. */
function newGameId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const hex = (n: number): string =>
      Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
  }
}

function seedFromUrl(): string | null {
  try {
    const seed = new URLSearchParams(window.location.search).get('seed')?.trim();
    return seed ? seed : null;
  } catch {
    return null;
  }
}

/** Extensions demandées par l'adresse : `ext=d` (Diamant), `ext=n` (Corps noir), `ext=dn` (les deux). */
function extensionsFromUrl(): Extensions {
  try {
    const flags = new URLSearchParams(window.location.search).get('ext') ?? '';
    return { diamond: flags.includes('d'), blackBody: flags.includes('n') };
  } catch {
    return NO_EXTENSIONS;
  }
}

function writeSeedToUrl(seed: string, extensions: Readonly<Extensions> = NO_EXTENSIONS): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', seed);
    const flags = `${extensions.diamond ? 'd' : ''}${extensions.blackBody ? 'n' : ''}`;
    if (flags) url.searchParams.set('ext', flags);
    else url.searchParams.delete('ext');
    window.history.replaceState(null, '', url);
  } catch {
    // L'adresse reste telle quelle : sans conséquence pour le jeu.
  }
}

/** Extensions d'une partie du compte, d'après son code (`d`, `n`, `dn`). */
function extensionsLabelOfCode(code: string): string {
  const { diamond, blackBody } = extensionsFromCode(code);
  const names = [diamond ? t.extensions.diamond : '', blackBody ? t.extensions.blackBody : ''];
  return names.filter(Boolean).join(' · ') || t.extensions.none;
}

/** Pictogramme « plein écran » (quatre coins). */
const FULLSCREEN_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function viewFromHash(): View {
  try {
    return parseRoute(window.location.hash);
  } catch {
    return 'home';
  }
}

/** Retire la graine de l'adresse (partie terminée ou lien ignoré) : un rechargement ne relance rien. */
function clearSeedFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('seed');
    url.searchParams.delete('ext');
    window.history.replaceState(null, '', url);
  } catch {
    // L'adresse reste telle quelle : sans conséquence pour le jeu.
  }
}

/** Résultat d'un tir en toutes lettres : « E → 4, bleu » ou « E → signal perdu ». */
function outcomeText(outcome: Pick<ShotRecord, 'entry' | 'exit' | 'color'>): string {
  return isAbsorbed(outcome)
    ? `${outcome.entry} → ${t.lostSignal.toLowerCase()}`
    : `${outcome.entry} → ${outcome.exit}, ${RESULT_COLOR_LABELS[outcome.color]}`;
}

/** Même résultat, avec le pictogramme pour un rayon absorbé (sous la grille). */
function outcomeHtml(outcome: Pick<ShotRecord, 'entry' | 'exit' | 'color'>): string {
  return isAbsorbed(outcome)
    ? `${outcome.entry} → ${lostSignalHtml()} ${t.lostSignal.toLowerCase()}`
    : `${outcome.entry} → ${outcome.exit} · ${RESULT_COLOR_LABELS[outcome.color]}`;
}

function describe(shot: ShotRecord): string {
  return `${shot.n} : ${outcomeText(shot)}`;
}

/** Extensions en jeu, en quelques mots : « Sans extension », « Diamant », « Diamant · Corps noir »... */
function extensionsLabel(gems: readonly GemId[]): string {
  const { diamond, blackBody } = extensionsOf(gems);
  const names = [diamond ? t.extensions.diamond : '', blackBody ? t.extensions.blackBody : ''];
  return names.filter(Boolean).join(' · ') || t.extensions.none;
}

/** Point de l'écran converti en coordonnées de la grille (unité : la case). */
function toBoardPoint(svg: SVGSVGElement, clientX: number, clientY: number): [number, number] {
  const matrix = svg.getScreenCTM();
  if (!matrix) return [0, 0];
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  return [point.x, point.y];
}

/** Point d'une grille SVG converti en pixels de l'écran. */
function toScreenPoint(svg: SVGSVGElement, x: number, y: number): [number, number] {
  const matrix = svg.getScreenCTM();
  if (!matrix) return [0, 0];
  const point = new DOMPoint(x, y).matrixTransform(matrix);
  return [point.x, point.y];
}

/** Pixels de l'écran par unité (case) d'une grille SVG. */
function pixelsPerUnit(svg: SVGSVGElement): number {
  return svg.getScreenCTM()?.a || 1;
}

export interface App {
  /** Branche le backend (connexion Google) une fois chargé ; sans lui le site reste en mode v1. */
  attachBackend(backend: Backend): void;
  /** Le backend, configuré, n'a pas pu se charger : le site continue sans compte. */
  backendUnavailable(): void;
}

export interface AppOptions {
  /** Le site est configuré pour utiliser un compte (le backend va se charger) : les pages de compte attendent. */
  accountsConfigured?: boolean;
}

export function startApp(
  root: HTMLElement,
  version: string,
  { accountsConfigured = false }: AppOptions = {},
): App {
  let accountsExpected = accountsConfigured;
  const state: State = {
    phase: 'idle',
    view: viewFromHash(),
    session: null,
    selected: null,
    selectedProbe: null,
    solution: emptySolution(),
    selectedGem: null,
    hypothesis: null,
    explored: null,
    resultSwapped: false,
    notes: newHistory(),
    tool: null,
    tab: 'gems',
    straight: false,
    ink: 'ink',
    ask: null,
    pending: null,
    queued: null,
    fresh: { shot: null, probe: null },
    cursor: { row: 0, col: 0 },
    showNotes: true,
    showGems: true,
    immersive: false,
    itool: 'move',
    confirm: null,
    choose: null,
    duel: null,
    ai: null,
    aiThinking: false,
    chooseDuel: null,
    rooms: { extensions: { ...NO_EXTENSIONS }, creating: false, rooms: [], notice: '' },
    room: null,
    setup: null,
    aiFresh: { shot: null, probe: null },
    freshShown: true,
    aiFreshShown: true,
    toast: null,
    notice: '',
    backend: null,
    account: null,
    authReady: false,
    game: null,
    playing: { status: 'idle', games: [] },
    recorded: null,
    history: { filter: 'all', sort: 'recent', page: 0, status: 'loading', games: [], total: 0 },
    profile: { status: 'loading', stats: null },
    deletion: 'idle',
  };
  const store = browserSaveStore();
  const duelStore = browserDuelStore();
  const outbox = browserOutbox();
  const roomDrafts = browserRoomDrafts();

  let parked: LocalPlay | null = null;
  /** La partie de ce navigateur, même pendant qu'un duel en ligne est affiché. */
  const localPlay = (): LocalPlay => parked ?? state;
  /** Le duel en ligne affiché, ou null. */
  const remoteDuel = (): RemoteDuel | null =>
    state.duel instanceof RemoteDuel ? state.duel : null;
  /** La vue de jeu est affichée : une partie de ce navigateur, ou un duel en ligne. */
  const onPlayPage = (): boolean => state.view === 'game' || remoteDuel() !== null;
  /** Un coup est parti chez l'arbitre, sa réponse n'est pas revenue. */
  const awaitingArbiter = (): boolean => remoteDuel() !== null && state.room?.sending === true;

  /**
   * Dernier tir (ou sonde) de chaque camp, à animer : seulement au premier affichage. Un affichage suivant (clic sur
   * une carte, tour de l'IA…) remplace tout le DOM et relancerait l'animation : on ne la rejoue pas.
   */
  const visibleFresh = (): State['fresh'] =>
    state.freshShown ? { shot: null, probe: null } : state.fresh;
  const visibleAiFresh = (): State['aiFresh'] =>
    state.aiFreshShown ? { shot: null, probe: null } : state.aiFresh;
  /** À appeler une fois l'affichage fait : les animations en attente ont été dessinées. */
  const markFreshShown = (): void => {
    if (state.fresh.shot !== null || state.fresh.probe !== null) state.freshShown = true;
    if (state.aiFresh.shot !== null || state.aiFresh.probe !== null) state.aiFreshShown = true;
  };

  // ---------- Affichage ----------

  /** Colonne de gauche : compteur de tirs, historique des tirs (pastilles seules) et sondes. */
  const historyPanel = (session: PlaySession | null): string => {
    const shots = session?.shots ?? [];
    const count = session?.shotCount ?? 0;
    // Au résultat, les tirs que la proposition du joueur ne reproduit pas sont entourés de rouge.
    const verdict = session?.finished
      ? {
          shots: compareWithShots(state.solution, shots),
          probes: compareWithProbes(state.solution, session.probes),
        }
      : null;
    // Lasers et sondes dans la même liste de cartes, dans l'ordre de jeu (une seule suite de numéros).
    const cards = [
      ...shots.map((shot) => ({
        n: shot.n,
        html: shotCardHtml(
          shot,
          {
            selected: state.selected === shot.n,
            fresh: visibleFresh().shot === shot.n,
            wrong: verdict?.shots.get(shot.n) === false,
          },
          describe(shot),
        ),
      })),
      ...(session?.probes ?? []).map((probe) => ({
        n: probe.n,
        html: probeCardHtml(probe, {
          selected: state.selectedProbe === probe.cell,
          fresh: visibleFresh().probe === probe.cell,
          wrong: verdict?.probes.get(probe.cell) === false,
        }),
      })),
    ]
      .sort((a, b) => a.n - b.n)
      .map((card) => card.html);
    const list = cards.length ? `<ol class="history" aria-label="Tirs">${cards.join('')}</ol>` : '';
    // La liste défile dans `.scroll-body` (barre du navigateur cachée) ; la barre légère est en surimpression.
    return `<aside class="play-history scroll-area">
        <div class="scroll-body">
          <div class="counter"><span class="count">${count}</span><span class="count-label">tir${plural(count, '', 's')}</span></div>
          ${list}
        </div>
        <div class="scrollbar" aria-hidden="true" hidden><div class="scrollbar-thumb"></div></div>
      </aside>`;
  };

  /** Duel : le plateau du joueur, en petit, avec les questions de l'IA marquées dessus. */
  const ownBoardPanel = (): string => {
    const { duel } = state;
    if (!duel) return '';
    return ownBoardHtml({
      board: duel.ownBoard,
      shots: duel.opponentQuestions.shots,
      probes: duel.opponentQuestions.probes,
      fresh: visibleAiFresh(),
      ...(duel instanceof RemoteDuel ? { aim: currentAim() } : {}),
    });
  };
  /** La visée de l'adversaire ; aucune quand il n'est plus là. */
  const currentAim = (): Aim | null => (state.room?.sync?.current.opponentOnline ? foeAim : null);

  /** Colonne de droite : onglets « Gemmes » et « Crayon » ; en duel, le plateau du joueur dessous. */
  const sidePanel = (session: PlaySession): string => {
    const issues = solutionIssues(state.solution);
    const matches = compareWithShots(state.solution, session.shots);
    const matching = [...matches.values()].filter(Boolean).length;
    const placed = placedGems(state.solution).length;
    const total = Object.keys(state.solution).length;
    const status = `${placed}/${total}${session.shots.length ? ` · ${matching}/${session.shots.length} tirs` : ''}`;
    const gems = `${trayHtml({ solution: state.solution, selected: state.selectedGem, issues }, state.duel ? 'row' : 'panel')}
        <div class="status-row">
          <p class="status">${status}</p>
          <button type="button" class="ghost reset-btn" data-action="reset-gems"${placed ? '' : ' disabled'}>${t.actions.reset}</button>
        </div>`;
    return `<aside class="play-side">
        ${tabsHtml({
          tab: state.tab,
          tool: state.tool,
          ink: state.ink,
          straight: state.straight,
          history: state.notes,
          gems,
          simulation: state.hypothesis
            ? `<p class="hypo">${outcomeHtml(state.hypothesis)}</p>`
            : '',
          fixed: state.duel !== null,
        })}
        ${ownBoardPanel()}
      </aside>`;
  };

  /** Trajet d'un tir depuis ce repère sur la proposition du joueur (null si elle empêche de suivre le rayon). */
  const simulateOnProposal = (entry: string): ShotResult | null => {
    try {
      return shoot(placedGems(state.solution), entry);
    } catch {
      return null;
    }
  };

  /** Résultat de la partie : la vraie mine, la proposition (détail dans l'historique), le temps (montré seulement ici). */
  const resultPanel = (session: GameSession): string => {
    const summary = session.summary;
    const diffs = compareSolution(session.reveal(), placedGems(state.solution));
    // Le tir sélectionné dans l'historique est simulé sur la proposition du joueur : on voit où elle l'envoie.
    const selectedShot = session.shots.find((shot) => shot.n === state.selected);
    return `
      <div class="result is-${summary.status}">
        <h2>${t.status[summary.status]}</h2>
        <p class="result-meta">${summary.shots} tir${plural(summary.shots, '', 's')} · ${formatTime(summary.elapsedMs)}</p>
        ${recordStatusHtml()}
        ${resultBoardSvg(diffs, {
          shots: session.shots,
          probes: session.probes,
          explored: state.explored,
          simulated: selectedShot ? simulateOnProposal(selectedShot.entry) : null,
          selectedShot: state.selected,
          selectedProbe: state.selectedProbe,
        })}
        ${state.explored ? `<p class="hypo">${outcomeHtml(state.explored)}</p>` : ''}
        <div class="actions">
          <button type="button" data-action="new-game">${t.actions.newGame}</button>
          <button type="button" class="ghost" data-action="replay">${t.actions.replay}</button>
        </div>
      </div>`;
  };

  const duelResultTitle = (duel: Duel | RemoteDuel): string =>
    (duel instanceof RemoteDuel ? endingText(duel.view) : null) ??
    duelOutcomeText(duel.status, duel.reveal().guesses.ai !== null);

  /** Duel : alerte tant que le joueur doit répondre à la proposition de l'IA. */
  const duelAlert = (): string => (state.duel?.lastTurnOf === 'player' ? duelAlertHtml() : '');

  /**
   * Résultat du duel : Gagné, Perdu ou Égalité. En grand, le plateau de l'IA avec la proposition du joueur
   * (détail dans l'historique) ; en vignette à droite, le plateau du joueur avec les questions et la
   * proposition de l'IA. Toucher la vignette intervertit les deux.
   */
  const duelResultPanel = (duel: Duel | RemoteDuel, session: PlaySession): string => {
    const revealed = duel.reveal();
    const status = duel.status;
    const proposal = revealed.guesses.player ?? placedGems(state.solution);
    const diffs = compareSolution(revealed.ai, proposal);
    const selectedShot = session.shots.find((shot) => shot.n === state.selected);
    const online = duel instanceof RemoteDuel;
    const theirShots = duel.opponentQuestions.shots.length + duel.opponentQuestions.probes.length;
    const ai = {
      title: online ? t.online.theirBoard : t.duel.aiBoard,
      svg: resultBoardSvg(diffs, {
        shots: session.shots,
        probes: session.probes,
        explored: state.explored,
        simulated: selectedShot ? simulateOnProposal(selectedShot.entry) : null,
        selectedShot: state.selected,
        selectedProbe: state.selectedProbe,
      }),
    };
    const own = {
      title: t.duel.ownBoard,
      svg: ownBoardSvg({
        board: revealed.player,
        shots: duel.opponentQuestions.shots,
        probes: duel.opponentQuestions.probes,
        fresh: { shot: null, probe: null },
        guess: revealed.guesses.ai,
      }),
    };
    const [main, thumb] = state.resultSwapped ? [own, ai] : [ai, own];
    const meta =
      session instanceof GameSession
        ? `IA ${theirShots} · ${formatTime(session.elapsedMs())}`
        : `${t.online.opponent} ${theirShots}`;
    return `
      <div class="result is-${status}">
        <h2>${duelResultTitle(duel)}</h2>
        <p class="result-meta">${session.shotCount} tir${plural(session.shotCount, '', 's')} · ${meta}</p>
        ${duelBoardsHtml(main, thumb)}
        ${state.explored ? `<p class="hypo">${outcomeHtml(state.explored)}</p>` : ''}
        <div class="actions">
          <button type="button" data-action="${online ? 'open-rooms' : 'new-duel'}">${online ? t.online.title : t.duel.start}</button>
        </div>
      </div>`;
  };

  /** « Soumettre » (vert), avec confirmation car l'action est définitive. */
  const actionsPanel = (session: PlaySession): string => {
    if (session.finished) return '';
    if (state.queued?.kind === 'propose') {
      return `<button type="button" data-action="cancel-queued">${t.actions.cancelSubmit}</button>`;
    }
    const label = canQueue() ? t.actions.presubmit : t.actions.submit;
    if (state.confirm === 'submit') {
      return `<div class="confirm" role="alertdialog" aria-label="Confirmer"><p>${label} ?</p><div class="actions"><button type="button" class="submit-btn" data-action="confirm-submit">${label}</button><button type="button" class="ghost" data-action="cancel-confirm">${t.modal.cancel}</button></div></div>`;
    }
    const ready = isSubmittable(state.solution) && (canPlayerPropose() || canQueue());
    return `<button type="button" class="submit-btn" data-action="ask-submit"${ready ? '' : ' disabled title="Toutes les gemmes, bien placées"'}>${label}</button>`;
  };

  /** Résumé d'un tir : « E → F » et les pastilles de la couleur obtenue (ou « signal perdu »). */
  const recapToast = (n: number): string => {
    const shot = state.session?.shots.find((candidate) => candidate.n === n);
    if (!shot) return '';
    const lost = isAbsorbed(shot);
    const route = lost ? `${shot.entry} → ${lostSignalHtml()}` : `${shot.entry} → ${shot.exit}`;
    const result = lost
      ? t.lostSignal
      : shot.color === 'transparent'
        ? RESULT_COLOR_LABELS[shot.color]
        : chips(shot.color);
    return `<div class="toast toast-recap" role="status" aria-label="${outcomeText(shot)}"><span class="toast-route">${route}</span><span class="toast-result">${result}</span></div>`;
  };

  /**
   * Infobulle en bas de l'écran, quelques secondes : « signal perdu » quand le Corps noir absorbe un rayon ou
   * une sonde, ou résumé d'un tir déjà fait.
   */
  const toastHtml = (): string => {
    if (!state.toast) return '';
    if (state.toast.kind === 'recap') return recapToast(state.toast.n);
    if (state.toast.kind === 'wait')
      return `<div class="toast" role="status"><span>${t.duel.wait}</span></div>`;
    if (state.toast.kind === 'failed')
      return `<div class="toast" role="alert"><span>${t.online.sendFailed}</span></div>`;
    return `<div class="toast" role="status">${lostSignalHtml()}<span>${t.lostSignal}</span></div>`;
  };

  let toastTimer: number | undefined;
  /** Retient l'infobulle puis la retire sans refaire l'affichage. L'appelant réaffiche la page pour la montrer. */
  const showToast = (toast: Toast): void => {
    state.toast = toast;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      state.toast = null;
      root.querySelector('.toast')?.remove();
    }, 2600);
  };
  const showLostSignal = (): void => showToast({ kind: 'lost' });

  /** Fenêtre de début de partie : quelles extensions jouer ? */
  const optionsModal = (choose: Extensions): string => {
    return `<div class="modal-backdrop" data-options-backdrop><div class="modal" role="dialog" aria-modal="true" aria-label="${t.options.title}"><p class="modal-title">${t.options.title}</p><label class="check"><input type="checkbox" id="ext-diamond"${choose.diamond ? ' checked' : ''} />${t.options.diamond}</label><label class="check"><input type="checkbox" id="ext-black"${choose.blackBody ? ' checked' : ''} />${t.options.blackBody}</label><div class="actions"><button type="button" data-action="start-game">${t.options.play}</button><button type="button" class="ghost" data-action="cancel-options">${t.modal.cancel}</button></div></div></div>`;
  };

  /** Fenêtre modale : choix des extensions, remplacement de la partie en cours, ou abandon. */
  const modal = (): string => {
    const { ask } = state;
    if (state.choose) return optionsModal(state.choose);
    if (state.chooseDuel) return duelOptionsModal(state.chooseDuel);
    if (!ask) return '';
    return ask.kind === 'resign' ? resignModal() : replaceModal();
  };

  /**
   * Une nouvelle partie efface la partie en cours : confirmation (et, pour une partie d'entraînement sans
   * compte, invitation à se connecter). Un duel en cours n'est jamais enregistré sur le compte.
   */
  const replaceModal = (): string => {
    const duelRunning = state.duel !== null;
    const canSignIn = !duelRunning && state.backend !== null && state.authReady;
    const signIn = canSignIn
      ? `<button type="button" class="ghost" data-action="sign-in">${t.account.signIn}</button>`
      : '';
    const title = duelRunning ? t.duel.replaceTitle : t.modal.replaceTitle;
    const text = duelRunning
      ? t.duel.replaceText
      : canSignIn
        ? t.modal.replaceSignIn
        : t.modal.replaceText;
    return `<div class="modal-backdrop" data-modal-backdrop><div class="modal" role="alertdialog" aria-modal="true" aria-label="${title}"><p class="modal-title">${title}</p><p>${text}</p><div class="actions"><button type="button" data-action="modal-confirm">${t.modal.replaceConfirm}</button>${signIn}<button type="button" class="ghost" data-action="modal-cancel">${t.modal.cancel}</button></div></div></div>`;
  };

  let sync: ProgressSync | null = null;

  /** Abandonne le duel en cours (remplacé par une autre partie) : l'IA est arrêtée et la sauvegarde effacée. */
  const stopDuel = (): void => {
    state.ai?.dispose();
    state.ai = null;
    state.duel = null;
    state.queued = null;
    state.aiThinking = false;
    state.aiFresh = { shot: null, probe: null };
    duelStore.clear();
  };

  /** Sauvegarde locale du duel en cours : le duel (les deux plateaux, les questions), la proposition et les notes. */
  const persistDuel = (): void => {
    const { duel, game } = state;
    if (state.phase !== 'ready' || !(duel instanceof Duel) || duel.over) return;
    const save: DuelSaveData = {
      version: DUEL_SAVE_VERSION,
      savedAt: Date.now(),
      duel: duel.toSnapshot(),
      solution: state.solution,
      notes: state.notes.present,
      ...(game ? { gameId: game.id, startedAt: game.startedAt } : {}),
    };
    duelStore.save(save);
  };

  /** Duel en ligne : la partie est chez l'arbitre ; les gemmes posées et les notes restent dans ce navigateur. */
  const persistOnline = (): void => {
    if (!state.room || !remoteDuel() || state.session?.finished) return;
    sheetSender?.push(state.notes.present);
    roomDrafts.save(state.room.code, 'play', {
      solution: state.solution,
      notes: state.notes.present,
      queued: state.queued,
    });
  };

  /**
   * Sauvegarde automatique de la partie en cours (rien à sauvegarder une fois terminée), et, si elle
   * est reliée au compte, signalement de sa dernière version au module de synchronisation (qui espace
   * les envois et n'envoie que ce qui a changé).
   */
  const persist = (): void => {
    if (remoteDuel()) return persistOnline();
    if (state.duel) return persistDuel();
    const { session, game } = state;
    if (state.phase !== 'ready' || !(session instanceof GameSession) || session.finished) return;
    const synced = game?.synced === true && state.account !== null;
    const save: SaveData = {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      session: session.toSnapshot(),
      solution: state.solution,
      notes: state.notes.present,
      // Champ d'anciennes sauvegardes (les confirmations par modale n'existent plus).
      skipConfirm: false,
      ...(game ? { gameId: game.id, startedAt: game.startedAt } : {}),
      ...(synced && state.account ? { owner: state.account.id } : {}),
    };
    store.save(save);
    if (synced && game && sync) {
      sync.push(buildProgress({ id: game.id, save, startedAt: game.startedAt }));
    }
  };

  /** Le chronomètre ne tourne que pendant qu'on joue : pas pendant la lecture des règles ni page cachée. */
  const syncClock = (): void => {
    const session = state.session;
    if (!session) return;
    if (onPlayPage() && document.visibilityState === 'visible') session.resume();
    else session.pause();
  };

  /** Bouton d'outil du mode plein écran. */
  const hudTool = (tool: ImmersiveTool, label: string, extra = ''): string =>
    `<button type="button" class="tool" data-itool="${tool}" aria-pressed="${state.itool === tool}"${extra}>${label}</button>`;

  /** Colonne d'outils à droite de la grille en plein écran. */
  const immersiveHud = (session: PlaySession): string => {
    const inks = INKS.map(
      (name) =>
        `<button type="button" class="ink" data-ink="${name}" aria-pressed="${state.ink === name}" aria-label="Encre ${INK_LABEL[name]}"><span style="background:${INK_COLOR[name]}" aria-hidden="true"></span></button>`,
    ).join('');
    const count = session.shotCount;
    const online = remoteDuel();
    return `
      <aside class="immersive-hud" aria-label="Outils">
        <div class="hud-top">
          <button type="button" class="ghost" data-action="exit-immersive" aria-label="Quitter le plein écran">✕</button>
          <span class="hud-meta"><b>${count}</b> tir${plural(count, '', 's')}</span>
        </div>
        ${online ? turnChip(online.view) : ''}
        ${duelAlert()}
        <div class="hud-grid">
          ${hudTool('move', 'Jouer')}
          ${hudTool('pencil', 'Crayon')}
          ${hudTool('eraser', 'Gomme')}
          ${hudTool('empty', '<span class="empty-swatch" aria-hidden="true"></span>Vide', ' aria-label="Case vide"')}
        </div>
        <div class="hud-inks" role="group" aria-label="Couleur du crayon">${inks}</div>
        <div class="hud-grid">
          <button type="button" class="ghost" data-action="undo" aria-label="Annuler"${state.notes.past.length ? '' : ' disabled'}>↶</button>
          <button type="button" class="ghost" data-action="redo" aria-label="Rétablir"${state.notes.future.length ? '' : ' disabled'}>↷</button>
        </div>
        ${actionsPanel(session)}
      </aside>`;
  };

  const renderImmersive = (session: PlaySession): void => {
    const board = immersiveBoardSvg({
      solution: state.solution,
      selected: state.selectedGem,
      issues: solutionIssues(state.solution),
      shots: session.shots,
      probes: session.probes,
      notes: state.notes.present,
      tool: state.itool,
      ink: state.ink,
      finished: session.finished,
      bubble: bubble(),
      fresh: visibleFresh(),
    });
    root.innerHTML = `
      <div class="immersive" role="application" aria-label="Plein écran">
        <div class="immersive-board">${board}</div>
        ${immersiveHud(session)}
        <div class="rotate-hint" aria-hidden="true">↻ Paysage</div>
        <p class="sr-only" aria-live="polite">${state.notice}</p>
        ${toastHtml()}
        ${modal()}
      </div>`;
  };

  /** Une partie est en cours dans cette fenêtre (chargée ou sauvegardée) : pas terminée. */
  const inProgress = (): boolean =>
    state.session !== null && state.phase === 'ready' && !state.session.finished;

  /**
   * Dix parties en cours sur le compte : plus de nouvelle partie tant qu'on n'en termine pas une.
   * Une partie locale pas encore importée compte aussi (elle le sera avant d'en lancer une autre).
   */
  const limitReached = (): boolean =>
    state.account !== null &&
    state.playing.games.length +
      (inProgress() && state.duel === null && state.game?.synced === false ? 1 : 0) >=
      MAX_PLAYING;

  /**
   * « Nouvelle partie » indisponible : seulement à la limite de parties en cours du compte. Sans compte,
   * elle reste disponible mais remplace la partie en cours, après confirmation (modale « replace »).
   */
  const newGameBlocked = (): boolean => limitReached();

  /** La vue Partie n'a de sens que s'il y a une partie (ou qu'elle se génère). */
  const gameAvailable = (): boolean =>
    state.session !== null || state.phase === 'loading' || state.phase === 'error';

  /** Barre du haut + contenu + éléments communs (modale, annonces pour lecteurs d'écran). */
  const roomBar = ({ code, copied }: RoomState, sync: RoomSync): string =>
    roomBarHtml({ ...sync.current, link: roomLink(code), copied });

  const roomBody = (current: RoomState | null): string => {
    if (current?.status === 'notFound') return roomProblemPage(t.online.notFound, false);
    if (current?.status === 'failed') return roomProblemPage(t.online.failed, true);
    if (current?.watch) {
      const { look } = current.watch.current;
      return look.free && !current.spectating
        ? roomChoicePage(look)
        : spectatorPage(current.watch.current);
    }
    const { sync, draft } = current ?? {};
    if (!current || !sync) return `<p class="placeholder" role="status">${t.history.loading}</p>`;
    const bar = roomBar(current, sync);
    if (sync.current.room.board) return roomBoardPage(bar, sync.current.room.board);
    if (!draft) return '';
    return duelSetupPage({
      solution: draft.solution,
      selected: state.selectedGem,
      issues: solutionIssues(draft.solution),
      valid: isSubmittable(draft.solution) && !current.sending,
      notice: draft.notice,
      bar,
    });
  };

  const page = (body: string, before = '', wide = false): string => `${before}${headerHtml({
    version,
    view: state.view,
    newGameBlocked: newGameBlocked(),
    duel: state.view === 'game' && state.duel !== null,
    accountReady: state.backend !== null && state.authReady,
    user: state.account,
    colorblind: isColorblind(),
  })}
      <main class="app${wide ? ' is-play' : ''}">${body}</main>
      <p class="sr-only" aria-live="polite">${state.notice}</p>
      ${toastHtml()}
      ${modal()}`;

  const homeGame = (session: PlaySession) => ({
    seed: session.seed,
    extensions: extensionsLabel(session.gems),
    shots: session.shotCount,
    // Le duel ne montre jamais sa graine : elle donne le plateau de l'IA.
    ...(state.duel instanceof Duel ? { duel: t.duel.levels[state.duel.level] } : {}),
  });

  /** C'est au joueur de poser une question : pas de duel, ou son tour, l'IA n'est pas en train de jouer. */
  const canPlayerAct = (): boolean => {
    const { duel } = state;
    return (
      !duel ||
      (duel.turn === 'player' &&
        !state.aiThinking &&
        !awaitingArbiter() &&
        !duel.over &&
        duel.lastTurnOf !== 'player')
    );
  };

  /** Le joueur peut proposer son plateau : en duel, seulement à son tour (dernier tour compris). */
  const canPlayerPropose = (): boolean => {
    const { duel } = state;
    return (
      !duel || (duel.turn === 'player' && !state.aiThinking && !awaitingArbiter() && !duel.over)
    );
  };

  /**
   * Hors de son tour, le joueur peut enregistrer un coup, qui partira à son tour. Plus au dernier tour : la partie
   * s'arrête après lui.
   */
  const canQueue = (): boolean => {
    const { duel } = state;
    return (
      duel !== null &&
      !duel.over &&
      duel.lastTurnOf === null &&
      !awaitingArbiter() &&
      (duel.turn === 'ai' || state.aiThinking)
    );
  };

  /** La bulle à dessiner : le tir annoncé, sinon le tir enregistré. */
  const bubble = (): Bubble | null => {
    const { pending, queued } = state;
    if (pending) return { target: pending, mode: canQueue() ? 'prefire' : 'fire' };
    return queued && queued.kind !== 'propose' ? { target: queued, mode: 'waiting' } : null;
  };

  const render = (): void => {
    syncClock();
    document.documentElement.classList.toggle('is-immersive', state.immersive && onPlayPage());
    if (
      state.immersive &&
      onPlayPage() &&
      state.phase === 'ready' &&
      state.session &&
      !state.session.finished
    ) {
      renderImmersive(state.session);
      markFreshShown();
      persist();
      return;
    }
    if (state.view === 'rules') {
      root.innerHTML = page(rulesPage());
      return;
    }
    if (state.view === 'privacy') {
      if (state.account) {
        root.innerHTML = page(privacyPage(state.deletion));
        return;
      }
      if (accountsExpected && !state.authReady) {
        // Le backend se charge : on attend de savoir si l'on est connecté.
        root.innerHTML = page(
          `<article class="rules privacy"><p class="placeholder" role="status">${t.history.loading}</p></article>`,
        );
        return;
      }
      // Page réservée à un compte connecté (déconnexion comprise) : retour à l'accueil.
      state.view = 'home';
      correctAddress();
    }
    if (state.view === 'duel') {
      if (state.setup) {
        const { solution, notice } = state.setup;
        root.innerHTML = page(
          duelSetupPage({
            solution,
            selected: state.selectedGem,
            issues: solutionIssues(solution),
            valid: isSubmittable(solution),
            notice,
          }),
        );
        return;
      }
      // Pas de plateau en construction (adresse ouverte à froid) : on retombe sur l'accueil.
      state.view = 'home';
    }
    if (state.view === 'rooms' || (state.view === 'room' && !remoteDuel())) {
      if (state.backend || accountsExpected) {
        root.innerHTML = page(
          state.view === 'room' ? roomBody(state.room) : roomsPage(state.rooms),
        );
        persistRoomBoard();
        return;
      }
      // Site sans backend : pas de duel en ligne, on retombe sur l'accueil.
      state.view = 'home';
    }
    if ((state.view === 'history' || state.view === 'profile') && !state.backend) {
      if (accountsExpected) {
        // Le backend se charge : on attend de savoir si l'on est connecté.
        root.innerHTML = page(
          `<article class="history-page"><p class="placeholder" role="status">${t.history.loading}</p></article>`,
        );
        return;
      }
      // Site sans compte : ces pages n'existent pas, on retombe sur l'accueil.
      state.view = 'home';
    }
    if (state.view === 'history' || state.view === 'profile') {
      let body: string;
      if (!state.authReady) {
        body = `<article class="history-page"><p class="placeholder" role="status">${t.history.loading}</p></article>`;
      } else if (state.view === 'history') {
        body = historyPage({
          signedIn: state.account !== null,
          ...state.history,
          pageSize: HISTORY_PAGE_SIZE,
        });
      } else {
        body = profilePage({ user: state.account, ...state.profile });
      }
      root.innerHTML = page(body);
      return;
    }
    if (state.view === 'game' && !gameAvailable()) state.view = 'home';
    if (state.view === 'home') {
      const current = inProgress() && state.session ? homeGame(state.session) : null;
      root.innerHTML = page(
        homePage({
          current,
          newGameBlocked: newGameBlocked(),
          accounts: state.backend !== null,
          signedIn: state.account !== null,
          canImport:
            current !== null &&
            state.duel === null &&
            state.account !== null &&
            state.game?.synced === false,
          // La partie chargée dans cette fenêtre est déjà montrée en haut : pas de doublon dans la liste.
          others: state.playing.games
            .filter((game) => !(current && game.id === state.game?.id))
            .map((game) => ({
              id: game.id,
              seed: game.seed,
              extensions: extensionsLabelOfCode(game.extensions),
              shots: game.lasersCount + game.probesCount,
              updatedAt: game.updatedAt,
            })),
          othersStatus: state.playing.status,
          online:
            state.backend || accountsExpected
              ? state.rooms.rooms.filter((room) => room.myTurn).length
              : null,
          limitReached: limitReached(),
        }),
      );
      persist();
      return;
    }
    const { session } = state;
    let center: string;
    // En duel, la partie du joueur peut être finie (il a trouvé le premier) sans que le duel le soit : l'IA joue son dernier tour.
    const showsResult =
      state.phase === 'ready' &&
      session !== null &&
      session.finished &&
      (state.duel === null || state.duel.over);
    if (state.phase === 'ready' && session) {
      center = showsResult
        ? state.duel
          ? duelResultPanel(state.duel, session)
          : resultPanel(session as GameSession)
        : `${fireBarHtml(state.tool, session.finished)}${playBoardSvg({
            solution: state.solution,
            selected: state.selectedGem,
            issues: solutionIssues(state.solution),
            shots: session.shots,
            selectedShot: state.selected,
            selectedProbe: state.selectedProbe,
            probes: session.probes,
            notes: state.showNotes ? state.notes.present : null,
            showGems: state.showGems,
            tool: state.tool,
            ink: state.ink,
            hypothesis: state.hypothesis,
            cursor: state.cursor,
            bubble: bubble(),
            fresh: visibleFresh(),
          })}${footerHtml({
            showNotes: state.showNotes,
            showGems: state.showGems,
            actions: actionsPanel(session),
          })}`;
    } else {
      center = `<p class="placeholder" role="status">${
        state.phase === 'error' ? 'Échec de la génération.' : 'Génération…'
      }</p>`;
    }

    const extensions = session ? extensionsLabel(session.gems) : '';
    const gameBar = `
        <div class="gamebar">
          ${
            state.duel instanceof RemoteDuel
              ? onlineBar()
              : state.duel
                ? duelBarHtml({
                    level: state.duel.level,
                    turn: state.duel.turn,
                    over: state.duel.over,
                    playerLastTurn: state.duel.lastTurnOf === 'player',
                    aiLastTurn: state.duel.lastTurnOf === 'ai',
                    thinking: state.aiThinking,
                  })
                : `<code class="seed" title="Graine">${session ? escapeHtml(session.seed) : '…'}</code>`
          }${
            extensions
              ? `
          <span class="ext-chip" title="Extensions">${extensions}</span>`
              : ''
          }
          <button type="button" class="ghost icon-btn fs-btn" data-action="enter-immersive" aria-label="${t.actions.fullscreen}" title="${t.actions.fullscreen}"${session && !session.finished ? '' : ' disabled'}>${FULLSCREEN_ICON}</button>${
            state.duel instanceof RemoteDuel && !state.duel.over
              ? `
          <button type="button" class="ghost" data-action="ask-resign"${awaitingArbiter() ? ' disabled' : ''}>${t.online.resign}</button>`
              : ''
          }
        </div>
        ${duelAlert()}`;
    const playing = state.phase === 'ready' && session !== null && !session.finished;
    // Le réaffichage remplace tout : on garde la position de l'historique, sauf pour montrer un nouveau tir.
    const keptScroll = root.querySelector<HTMLElement>('.scroll-body')?.scrollTop ?? 0;
    root.innerHTML = page(
      `${gameBar}
        ${store.available ? '' : `<p class="warning" role="status">${t.hints.storageOff}</p>`}
        <div class="play${showsResult ? (state.duel ? ' is-result is-duel' : ' is-result') : ''}${awaitingArbiter() ? ' is-sending' : ''}">
          ${historyPanel(session)}
          <section class="play-center" id="plateau" tabindex="-1" aria-label="Plateau">
            ${center}
          </section>
          ${playing && session ? sidePanel(session) : ''}
        </div>
        ${state.account ? `<footer class="foot"><a class="nav-link" href="${routeHash('privacy')}">${t.privacy.link}</a></footer>` : ''}`,
      `<a class="skip-link" href="#plateau" data-action="skip">${t.skipToContent}</a>`,
      true,
    );
    const history = root.querySelector<HTMLElement>('.scroll-body');
    if (history) {
      const fresh = visibleFresh();
      const showingNew = fresh.shot !== null || fresh.probe !== null;
      // Une ou deux colonnes selon la place, puis la barre légère si deux colonnes ne suffisent pas.
      layoutHistory(root);
      history.scrollTop = showingNew ? history.scrollHeight : keptScroll;
      refreshScrollbars(root);
    }
    markFreshShown();
    persist();
  };

  // ---------- Actions ----------

  /** Affiche la page : charge ce qu'elle montre (historique, profil) puis dessine. */
  const enterView = (view: View): void => {
    if (view === 'history') loadHistory();
    if (view === 'profile') loadProfile();
    if (view === 'home') loadPlayingList();
    if (view === 'home' || view === 'rooms') loadRooms();
    if (view === 'room') openRoom();
    else closeRoom();
    render();
    if (view !== 'game') window.scrollTo(0, 0);
    // De retour d'un duel en ligne : l'IA reprend son tour dans le duel mis de côté.
    if (view !== 'room') {
      void playAi();
      prepareAi();
    }
  };

  /** Va à une page et met son adresse dans la barre du navigateur (le bouton Retour marche). */
  const navigate = (view: View): void => {
    state.confirm = null;
    leaveImmersive();
    state.view = view;
    const hash = routeHash(view);
    if (window.location.hash !== hash) window.location.hash = hash;
    enterView(view);
  };

  /**
   * La page affichée peut différer de l'adresse (partie introuvable, page de compte sans compte) : on
   * corrige l'adresse sans ajouter d'entrée à l'historique.
   */
  const correctAddress = (): void => {
    if (viewFromHash() === state.view) return;
    try {
      const url = new URL(window.location.href);
      url.hash = routeHash(state.view);
      window.history.replaceState(null, '', url);
    } catch {
      // L'adresse reste telle quelle : sans conséquence pour le jeu.
    }
  };

  /** Revient au jeu : onglet « Gemmes », aucun outil actif, crayon à main levée. */
  const resetTools = (): void => {
    state.tool = null;
    state.tab = 'gems';
    state.straight = false;
  };

  /** Remet une partie sauvegardée en mémoire (chronomètre en pause tant qu'on n'est pas sur la vue Partie). */
  const loadSave = (save: SaveData, id?: string): void => {
    stopDuel();
    state.session = GameSession.fromSnapshot(save.session);
    state.solution = save.solution;
    state.notes = newHistory(save.notes);
    state.game = {
      id: id ?? save.gameId ?? newGameId(),
      startedAt: save.startedAt ?? Math.max(0, save.savedAt - save.session.elapsedMs),
      ...(save.owner ? { owner: save.owner } : {}),
      // Au chargement de la page le compte n'est pas encore connu : voir `onAccount`.
      synced: save.owner !== undefined && save.owner === state.account?.id,
    };
    state.recorded = null;
    state.selected = null;
    state.selectedProbe = null;
    state.selectedGem = null;
    state.hypothesis = null;
    state.explored = null;
    state.ask = null;
    state.pending = null;
    state.fresh = { shot: null, probe: null };
    state.confirm = null;
    resetTools();
    state.phase = 'ready';
    writeSeedToUrl(state.session.seed, extensionsOf(state.session.gems));
  };

  const startGame = (seed: string, extensions: Readonly<Extensions> = NO_EXTENSIONS): void => {
    store.clear();
    stopDuel();
    state.setup = null;
    state.choose = null;
    state.toast = null;
    state.phase = 'loading';
    state.session = null;
    state.game = null;
    state.recorded = null;
    state.selected = null;
    state.selectedProbe = null;
    state.solution = emptySolution(gemsFor(extensions));
    state.selectedGem = null;
    state.hypothesis = null;
    state.explored = null;
    state.notes = newHistory();
    state.ask = null;
    state.pending = null;
    state.fresh = { shot: null, probe: null };
    state.confirm = null;
    resetTools();
    state.notice = '';
    navigate('game');
    // Laisse le navigateur afficher « Génération… » avant le calcul de la mine.
    window.setTimeout(() => {
      try {
        state.session = GameSession.start(seed, extensions);
        state.game = { id: newGameId(), startedAt: Date.now(), synced: false };
        // Connecté : la partie est enregistrée sur le compte dès le début (reprise sur un autre appareil).
        if (state.account && state.backend && sync) {
          state.game.synced = true;
          state.game.owner = state.account.id;
        }
        if (!state.account && (!state.authReady || accountsExpected)) state.game.autoImport = true;
        state.phase = 'ready';
        writeSeedToUrl(seed, extensions);
      } catch {
        state.phase = 'error';
      }
      render();
    }, 30);
  };

  /** Ouvre la fenêtre de choix des extensions (début de partie). */
  const openOptions = (): void => {
    state.choose = { ...(state.session ? extensionsOf(state.session.gems) : NO_EXTENSIONS) };
    render();
    root.querySelector<HTMLElement>('#ext-diamond')?.focus();
  };

  /** Lance la partie avec les extensions cochées, ou referme la fenêtre. */
  const closeOptions = (play: boolean): void => {
    if (!state.choose) return;
    if (!play) {
      state.choose = null;
      return render();
    }
    const checked = (id: string): boolean =>
      root.querySelector<HTMLInputElement>(`#${id}`)?.checked ?? false;
    void beginGame(randomSeed(), {
      diamond: checked('ext-diamond'),
      blackBody: checked('ext-black'),
    });
  };

  let freshTimer: number | undefined;
  /** Retient le dernier tir ou la dernière sonde le temps de leur animation (sans réafficher ensuite). */
  const markFresh = (fresh: State['fresh']): void => {
    state.fresh = fresh;
    state.freshShown = false;
    window.clearTimeout(freshTimer);
    freshTimer = window.setTimeout(() => {
      state.fresh = { shot: null, probe: null };
    }, 1000);
  };

  /** Pose la question du joueur : en duel par le duel (qui fait passer le tour), sinon directement dans la partie. */
  const ask = (
    session: GameSession,
    question: { kind: 'fire' | 'probe'; label: string },
  ): ShotRecord | ProbeRecord =>
    // Une question déjà posée ne coûte rien et ne passe pas le tour : la session redonne la même réponse.
    state.duel instanceof Duel && !state.duel.isFree('player', question)
      ? state.duel.ask('player', question)
      : question.kind === 'fire'
        ? session.fire(question.label)
        : session.probe(question.label);

  let aiRun = 0;
  let aiFreshTimer: number | undefined;
  /** Coup que l'IA prépare pendant le tour du joueur : ses réponses ne changent pas avant son tour. */
  let aiPlan: { ai: AiClient; known: number; decision: Promise<AiDecision> } | null = null;

  const knownCount = (knowledge: {
    shots: readonly unknown[];
    probes: readonly unknown[];
  }): number => knowledge.shots.length + knowledge.probes.length;

  /**
   * L'IA réfléchit dès que sa dernière réponse est connue, donc pendant que le joueur joue : elle peut ainsi
   * calculer longtemps (plus fort) sans faire attendre. Rien n'est préparé pour le dernier tour (elle propose).
   */
  const prepareAi = (): void => {
    const { duel, ai } = state;
    if (!(duel instanceof Duel) || !ai || duel.over || duel.turn === 'ai') return;
    const knowledge = duel.knowledge('ai');
    if (knowledge.lastTurn) return;
    const known = knownCount(knowledge);
    if (aiPlan && aiPlan.ai === ai && aiPlan.known === known) return;
    const decision = ai.decide(knowledge);
    // Un calcul abandonné (duel quitté) ne doit pas laisser d'erreur non traitée.
    decision.catch(() => undefined);
    aiPlan = { ai, known, decision };
  };

  /** Retient la dernière question de l'adversaire le temps de son animation sur le plateau du joueur. */
  const markAiFresh = (record: ShotRecord | ProbeRecord): void => {
    state.aiFresh =
      'exit' in record ? { shot: record.n, probe: null } : { shot: null, probe: record.cell };
    state.aiFreshShown = false;
    window.clearTimeout(aiFreshTimer);
    aiFreshTimer = window.setTimeout(() => {
      state.aiFresh = { shot: null, probe: null };
    }, 1000);
  };

  /**
   * Le tour de l'IA : elle réfléchit dans un Web Worker, attend un délai de rythme humain, puis pose sa question ou
   * fait sa proposition. Le joueur ne peut rien tirer en attendant (mais il peut placer ses gemmes et noter).
   */
  const playAi = async (retried = false): Promise<void> => {
    const { duel, ai } = state;
    if (!(duel instanceof Duel) || !ai || duel.over || duel.turn !== 'ai') return;
    if (state.aiThinking && !retried) return;
    const run = ++aiRun;
    state.aiThinking = true;
    // Seule la pastille du tour change : un affichage complet relancerait l'animation du tir qui vient d'être fait.
    const chip = root.querySelector<HTMLElement>('.turn-chip');
    if (chip) {
      chip.hidden = false;
      chip.textContent = duelStatusText({
        level: duel.level,
        turn: duel.turn,
        over: duel.over,
        playerLastTurn: duel.lastTurnOf === 'player',
        aiLastTurn: duel.lastTurnOf === 'ai',
        thinking: true,
      });
      chip.classList.remove('is-mine');
    } else {
      render();
    }
    const started = Date.now();
    try {
      const knowledge = duel.knowledge('ai');
      const plan = aiPlan;
      aiPlan = null;
      const ready =
        plan && plan.ai === ai && plan.known === knownCount(knowledge) && !knowledge.lastTurn;
      const { move, delay } = await (ready ? plan.decision : ai.decide(knowledge));
      const wait = Math.max(0, delay - (Date.now() - started));
      if (wait > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, wait));
      // Duel remplacé ou quitté pendant la réflexion : ce coup n'a plus lieu d'être.
      if (run !== aiRun || state.duel !== duel || duel.over) return;
      if (move.kind === 'propose') {
        duel.propose('ai', move.guess);
        // Dernier tour du joueur : l'alerte (role="alert") est lue d'elle-même.
        state.notice = duel.over ? duelResultTitle(duel) : '';
      } else {
        const record = duel.ask('ai', move);
        markAiFresh(record);
        state.notice = `${t.duel.aiTurn.replace('…', '')} ${move.label}`;
      }
      state.aiThinking = false;
      if (duel.over) return showResult();
      render();
      if (duel.turn === 'ai') return void playAi();
      prepareAi();
      runQueued();
    } catch {
      if (run !== aiRun || state.duel !== duel) return;
      state.aiThinking = false;
      if (!retried) {
        // Le calcul a échoué (Worker indisponible…) : on le refait dans la page, une seule fois.
        state.ai?.dispose();
        state.ai = createAiClient({
          level: duel.level,
          seed: duel.seed,
          gems: duel.gems,
          worker: false,
        });
        return playAi(true);
      }
      // Toujours impossible : l'IA ne bloque pas le joueur, elle rend la main en s'avouant vaincue.
      if (!duel.over && duel.turn === 'ai') duel.propose('ai', []);
      if (duel.over) return showResult();
      render();
    }
  };

  /** Après la question du joueur : c'est le tour de l'IA. */
  const afterPlayerQuestion = (): void => {
    if (state.duel && !state.duel.over && state.duel.turn === 'ai') void playAi();
  };

  const doFire = (label: string): void => {
    state.pending = null;
    if (!state.session || state.session.finished) return;
    if (!canPlayerAct() && !state.duel?.isFree('player', { kind: 'fire', label })) {
      showToast({ kind: 'wait' });
      return render();
    }
    if (!(state.session instanceof GameSession)) return;
    const shot = ask(state.session, { kind: 'fire', label }) as ShotRecord;
    state.notice = describe(shot);
    markFresh({ shot: shot.n, probe: null });
    if (isAbsorbed(shot)) showLostSignal();
    render();
    afterPlayerQuestion();
  };

  const doProbe = (label: string): void => {
    state.pending = null;
    const { session } = state;
    if (!session || session.finished) return;
    if (!canPlayerAct() && !state.duel?.isFree('player', { kind: 'probe', label })) {
      showToast({ kind: 'wait' });
      return render();
    }
    try {
      const known = session.probes.find((probe) => probe.cell === label);
      if (!known && !(session instanceof GameSession)) return;
      const record =
        known ?? (ask(session as GameSession, { kind: 'probe', label }) as ProbeRecord);
      state.notice = `${record.cell} : ${t.probe[record.content]}`;
      if (!known) markFresh({ shot: null, probe: record.cell });
      if (record.content === 'black') showLostSignal();
    } catch {
      state.notice = `« ${label} » : case invalide (A1 à H10).`;
    }
    render();
    afterPlayerQuestion();
  };

  /** Entre en plein écran : navigateur en plein écran et écran verrouillé en paysage quand c'est possible. */
  const enterImmersive = (): void => {
    state.immersive = true;
    state.itool = 'move';
    state.selectedGem = null;
    try {
      void document.documentElement
        .requestFullscreen?.({ navigationUI: 'hide' })
        ?.catch(() => undefined);
    } catch {
      // Pas de plein écran navigateur (iPhone) : la grille occupe déjà tout l'écran de la page.
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (value: string) => Promise<void>;
      };
      void orientation.lock?.('landscape')?.catch(() => undefined);
    } catch {
      // Verrouillage d'orientation indisponible : l'indication « Paysage » s'affiche en portrait.
    }
    render();
  };

  const leaveImmersive = (): void => {
    if (!state.immersive) return;
    state.immersive = false;
    state.selectedGem = null;
    try {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      screen.orientation?.unlock?.();
    } catch {
      // Rien à défaire.
    }
  };

  // ---------- Historique (v2) ----------

  const recordStatusHtml = (): string =>
    state.recorded === null
      ? ''
      : `<p class="record-status" role="status">${state.recorded === 'saved' ? `✓ ${t.history.saved}` : t.history.pending}</p>`;

  let retryTimer: number | undefined;
  let retryDelay = 15_000;

  /** Envoie les parties en attente de l'utilisateur connecté ; en cas de coupure, réessaie plus tard. */
  const flushOutbox = async (): Promise<void> => {
    const { backend, account } = state;
    if (!backend || !account || outbox.pending(account.id).length === 0) return;
    const result = await outbox.flush(account.id, backend.games);
    if (state.account?.id !== account.id) return;
    window.clearTimeout(retryTimer);
    if (result.retry) {
      retryTimer = window.setTimeout(() => void flushOutbox(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 300_000);
    } else {
      retryDelay = 15_000;
    }
    if (result.sent > 0 && state.view === 'history') loadHistory();
    if (result.sent > 0 && state.view === 'profile') loadProfile();
    if (result.sent > 0 && state.view === 'home') loadPlayingList();
    const local = localPlay();
    if (local.recorded === 'pending' && local.game && !outbox.has(account.id, local.game.id)) {
      local.recorded = 'saved';
      render();
    }
  };

  /** Met la partie terminée en file d'envoi (connecté seulement) puis tente l'envoi. */
  const recordGame = (): void => {
    const { session, game, account, backend } = state;
    if (!(session instanceof GameSession) || !session.finished) return;
    if (!game || !account || !backend) return;
    const duel = state.duel instanceof Duel ? state.duel : null;
    try {
      const record = buildRecord({
        id: game.id,
        session,
        extensions: extensionsOf(session.gems),
        startedAt: game.startedAt,
        endedAt: Date.now(),
        // Duel : la proposition faite au moment du duel (aucune si l'IA a trouvé la première) et son issue.
        submission: duel ? [...(duel.reveal().guesses.player ?? [])] : placedGems(state.solution),
        ...(duel
          ? {
              duel: {
                level: duel.level,
                outcome: duel.status as 'won' | 'lost' | 'draw',
              },
            }
          : {}),
      });
      // Une partie que la base refuserait ne doit pas rester bloquée en file.
      if (parseRow(recordToRow(record)) === null) return;
      sync?.forget(game.id);
      outbox.add(account.id, record);
      state.recorded = 'pending';
      void flushOutbox();
    } catch {
      // L'enregistrement échoue : la partie reste jouable, sans historique.
    }
  };

  let historyToken = 0;

  /** Charge la page d'historique demandée ; une réponse tardive d'une demande dépassée est ignorée. */
  const loadHistory = (): void => {
    const { backend, account, history } = state;
    if (!backend || !account) return;
    const token = ++historyToken;
    history.status = 'loading';
    if (state.view === 'history') render();
    backend.games
      .list({
        filter: history.filter,
        sort: history.sort,
        page: history.page,
        pageSize: HISTORY_PAGE_SIZE,
      })
      .then(
        (result) => {
          if (token !== historyToken) return;
          const last = pageCount(result.total, HISTORY_PAGE_SIZE) - 1;
          if (history.page > last) {
            history.page = last;
            return loadHistory();
          }
          history.games = result.games;
          history.total = result.total;
          history.status = 'ready';
          if (state.view === 'history') render();
        },
        () => {
          if (token !== historyToken) return;
          history.status = 'error';
          if (state.view === 'history') render();
        },
      );
  };

  let profileToken = 0;

  /** Charge les statistiques du profil ; une réponse tardive d'une demande dépassée est ignorée. */
  const loadProfile = (): void => {
    const { backend, account, profile } = state;
    if (!backend || !account) return;
    const token = ++profileToken;
    profile.status = 'loading';
    if (state.view === 'profile') render();
    backend.games.stats().then(
      (stats) => {
        if (token !== profileToken) return;
        profile.stats = stats;
        profile.status = 'ready';
        if (state.view === 'profile') render();
      },
      () => {
        if (token !== profileToken) return;
        profile.status = 'error';
        if (state.view === 'profile') render();
      },
    );
  };

  // ---------- Parties en cours du compte (v2) ----------

  let playingToken = 0;

  /** Recharge la liste des parties en cours du compte ; une réponse tardive d'une demande dépassée est ignorée. */
  const loadPlayingList = (): void => {
    const { backend, account } = state;
    if (!backend || !account) return;
    const token = ++playingToken;
    state.playing.status = 'loading';
    if (state.view === 'home') render();
    backend.games.listPlaying().then(
      (games) => {
        if (token !== playingToken) return;
        state.playing = { status: 'ready', games };
        if (state.view === 'home') render();
      },
      () => {
        if (token !== playingToken) return;
        state.playing.status = 'error';
        if (state.view === 'home') render();
      },
    );
  };

  /**
   * Avant de remplacer la partie chargée par une autre : s'assurer qu'elle est sur le compte. Une partie
   * seulement locale y est importée d'office (sinon elle serait perdue). Faux si l'envoi échoue.
   */
  const secureCurrent = async (): Promise<boolean> => {
    const { game, account, backend } = state;
    // Un duel en cours reste local : rien à mettre à l'abri.
    if (!account || !backend || !sync || !game || !inProgress() || state.duel) return true;
    if (!game.synced) {
      game.synced = true;
      game.owner = account.id;
    }
    persist();
    await sync.flush();
    return !sync.pending().includes(game.id);
  };

  let starting = false;

  /** Lance une partie : celle qui est chargée est d'abord mise à l'abri sur le compte. */
  const beginGame = async (seed: string, extensions: Readonly<Extensions>): Promise<void> => {
    if (starting) return;
    starting = true;
    try {
      if (state.account && !(await secureCurrent())) {
        state.choose = null;
        state.notice = t.home.syncFailed;
        render();
        return;
      }
      startGame(seed, extensions);
    } finally {
      starting = false;
    }
  };

  /** Reprend une partie du compte : elle remplace celle qui est chargée (mise à l'abri avant). */
  const resumeRemote = async (id: string): Promise<void> => {
    const { backend, account } = state;
    if (!backend || !account || starting) return;
    if (state.game?.id === id && inProgress()) return navigate('game');
    starting = true;
    try {
      if (!(await secureCurrent())) {
        state.notice = t.home.syncFailed;
        return;
      }
      const loaded = await backend.games.loadPlaying(id);
      if (!loaded) {
        state.notice = t.home.gone;
        loadPlayingList();
        return;
      }
      store.clear();
      loadSave({ ...loaded.save, owner: account.id }, id);
      persist();
      navigate('game');
    } catch {
      state.notice = t.home.actionFailed;
    } finally {
      starting = false;
      render();
    }
  };

  /** Ajoute au compte la partie locale en cours. */
  const importCurrent = async (): Promise<void> => {
    const { game, account } = state;
    if (!account || !game || !inProgress() || game.synced || state.duel) return;
    if (limitReached()) {
      state.notice = t.home.limit;
      return render();
    }
    game.synced = true;
    game.owner = account.id;
    persist();
    render();
    await sync?.flush();
    loadPlayingList();
  };

  /** Supprime le compte et ses parties, puis revient au jeu (sans compte). */
  const deleteAccount = (): void => {
    const { backend, account } = state;
    if (!backend || !account) return;
    state.deletion = 'busy';
    render();
    backend.auth.deleteAccount().then(
      () => {
        outbox.discard(account.id);
        state.deletion = 'idle';
        state.recorded = null;
        state.notice = t.privacy.deleted;
        navigate('home');
      },
      () => {
        state.deletion = 'error';
        render();
      },
    );
  };

  /** Termine la partie et affiche le résultat. */
  const showResult = (): void => {
    leaveImmersive();
    store.clear();
    clearSeedFromUrl();
    state.confirm = null;
    state.ask = null;
    state.queued = null;
    resetTools();
    state.resultSwapped = false;
    if (state.duel) {
      // Duel terminé : plus rien à reprendre ; l'IA s'arrête.
      duelStore.clear();
      state.ai?.dispose();
      state.ai = null;
      state.aiThinking = false;
      state.notice = duelResultTitle(state.duel);
      recordGame();
      render();
      return;
    }
    state.notice = state.session ? t.status[state.session.status] : '';
    recordGame();
    render();
  };

  // ---------- Duel contre l'IA ----------

  /** Ouvre la fenêtre du duel : niveau de l'IA et extensions. */
  const openDuelOptions = (): void => {
    state.chooseDuel = { extensions: { ...NO_EXTENSIONS }, level: 'intermediate' };
    render();
    root.querySelector<HTMLElement>('input[name="duel-level"]:checked')?.focus();
  };

  /** Page du plateau : le joueur construit son plateau avant le duel. */
  const startSetup = (level: AiLevel, extensions: Readonly<Extensions>): void => {
    state.chooseDuel = null;
    state.selectedGem = null;
    state.setup = {
      level,
      extensions: { ...extensions },
      solution: emptySolution(gemsFor(extensions)),
      notice: '',
    };
    navigate('duel');
  };

  /** Ferme la fenêtre du duel : « Plateau » passe à la construction du plateau. */
  const closeDuelOptions = (go: boolean): void => {
    if (!state.chooseDuel) return;
    if (!go) {
      state.chooseDuel = null;
      return render();
    }
    const checked = (id: string): boolean =>
      root.querySelector<HTMLInputElement>(`#${id}`)?.checked ?? false;
    const picked = root.querySelector<HTMLInputElement>('input[name="duel-level"]:checked')?.value;
    const level = AI_LEVELS.find((candidate) => candidate === picked) ?? 'intermediate';
    startSetup(level, {
      diamond: checked('duel-ext-diamond'),
      blackBody: checked('duel-ext-black'),
    });
  };

  /** Lance le duel : le plateau du joueur est validé, celui de l'IA est tiré de la graine. */
  const beginDuel = async (): Promise<void> => {
    const { setup } = state;
    if (!setup || !isSubmittable(setup.solution) || starting) return;
    starting = true;
    try {
      // Une partie d'entraînement en cours est d'abord mise à l'abri sur le compte.
      if (state.account && !(await secureCurrent())) {
        state.notice = t.home.syncFailed;
        return render();
      }
      const seed = randomSeed();
      const duel = Duel.start({
        seed,
        level: setup.level,
        extensions: setup.extensions,
        playerBoard: placedGems(setup.solution),
      });
      store.clear();
      stopDuel();
      clearSeedFromUrl();
      state.setup = null;
      state.duel = duel;
      state.session = duel.playerSession;
      state.game = { id: newGameId(), startedAt: Date.now(), synced: false };
      state.recorded = null;
      state.solution = emptySolution(duel.gems);
      state.notes = newHistory();
      state.selected = null;
      state.selectedProbe = null;
      state.selectedGem = null;
      state.hypothesis = null;
      state.explored = null;
      state.ask = null;
      state.pending = null;
      state.fresh = { shot: null, probe: null };
      state.aiFresh = { shot: null, probe: null };
      state.confirm = null;
      resetTools();
      state.notice = '';
      state.phase = 'ready';
      state.ai = createAiClient({ level: duel.level, seed, gems: duel.gems });
      navigate('game');
      void playAi();
      prepareAi();
    } catch {
      state.notice = t.home.actionFailed;
      render();
    } finally {
      starting = false;
    }
  };

  /** Reprend le duel sauvegardé : les deux plateaux et les questions sont rejoués. */
  const loadDuel = (save: DuelSaveData): void => {
    stopDuel();
    const duel = Duel.fromSnapshot(save.duel);
    state.duel = duel;
    state.session = duel.playerSession;
    state.solution = save.solution;
    state.notes = newHistory(save.notes);
    state.game = {
      id: save.gameId ?? newGameId(),
      startedAt: save.startedAt ?? Math.max(0, save.savedAt - duel.playerSession.elapsedMs()),
      synced: false,
    };
    state.recorded = null;
    state.selected = null;
    state.selectedProbe = null;
    state.selectedGem = null;
    state.hypothesis = null;
    state.explored = null;
    state.ask = null;
    state.pending = null;
    state.fresh = { shot: null, probe: null };
    state.aiFresh = { shot: null, probe: null };
    state.confirm = null;
    resetTools();
    state.phase = 'ready';
    state.ai = createAiClient({ level: duel.level, seed: duel.seed, gems: duel.gems });
  };

  // ---------- Duel en ligne : salles ----------

  const roomCodeFromUrl = (): string | null => parseRoomCode(window.location.hash);

  const roomLink = (code: string): string =>
    `${window.location.origin}${window.location.pathname}${roomHash(code)}`;

  /** Page des salles : celles que ce navigateur connaît déjà (aucun jeton n'est créé juste pour regarder). */
  const loadRooms = (): void => {
    const { backend } = state;
    if (!backend || !state.authReady) return;
    void (async () => {
      try {
        const rooms = (await backend.auth.player()) === null ? [] : await backend.rooms.mine();
        state.rooms = { ...state.rooms, rooms, notice: '' };
      } catch {
        state.rooms = { ...state.rooms, notice: t.online.failed };
      }
      if (state.view === 'rooms' || state.view === 'home') render();
    })();
  };

  const createRoom = async (): Promise<void> => {
    const { backend } = state;
    if (!backend || !state.authReady || state.rooms.creating) return;
    state.rooms = { ...state.rooms, creating: true, notice: '' };
    render();
    try {
      await backend.auth.ensurePlayer();
      const room = await backend.rooms.create(state.rooms.extensions);
      state.rooms.creating = false;
      // Le joueur a quitté la page pendant la création : la salle l'attend dans sa liste.
      if (state.view === 'rooms') window.location.hash = roomHash(room.code);
    } catch (error) {
      const tooMany = error instanceof RoomError && error.kind === 'tooMany';
      state.rooms = {
        ...state.rooms,
        creating: false,
        notice: tooMany ? t.online.tooMany : t.online.failed,
      };
      if (state.view === 'rooms') render();
    }
  };

  /** Aucun tir, aucune gemme ni aucun outil en main : une autre partie prend la place à l'écran. */
  const resetPlay = (): void => {
    state.selected = null;
    state.selectedProbe = null;
    state.selectedGem = null;
    state.hypothesis = null;
    state.explored = null;
    state.ask = null;
    state.pending = null;
    state.queued = null;
    state.fresh = { shot: null, probe: null };
    state.aiFresh = { shot: null, probe: null };
    state.confirm = null;
    state.aiThinking = false;
    resetTools();
  };

  /** Ce qu'une nouvelle image de la partie apporte : la dernière réponse au joueur, la dernière question adverse. */
  const announceMoves = (before: RemoteDuel, after: RemoteDuel): void => {
    const newest = (
      old: RemoteDuel['opponentQuestions'],
      next: RemoteDuel['opponentQuestions'],
    ): ShotRecord | ProbeRecord | undefined =>
      next.shots.length > old.shots.length
        ? next.shots.at(-1)
        : next.probes.length > old.probes.length
          ? next.probes.at(-1)
          : undefined;
    const theirs = newest(before.opponentQuestions, after.opponentQuestions);
    if (theirs) {
      markAiFresh(theirs);
      state.notice = `${t.online.opponent} : ${'exit' in theirs ? theirs.entry : theirs.cell}`;
    }
    const mine = newest(before.playerSession, after.playerSession);
    if (!mine) return;
    if ('exit' in mine) {
      markFresh({ shot: mine.n, probe: null });
      state.notice = describe(mine);
      if (isAbsorbed(mine)) showLostSignal();
    } else {
      markFresh({ shot: null, probe: mine.cell });
      state.notice = `${mine.cell} : ${t.probe[mine.content]}`;
      if (mine.content === 'black') showLostSignal();
    }
  };

  /**
   * Met un duel en ligne à l'écran, ou sa nouvelle image. La vue de jeu est la même que pour les autres parties :
   * celle de ce navigateur est mise de côté, et revient dès qu'on quitte la salle (`closeRoom`).
   */
  const showOnlineGame = (code: string, view: OnlineView): void => {
    const before = remoteDuel();
    const duel = new RemoteDuel(code, view);
    if (before === null) {
      persist();
      const { phase, session, solution, notes, duel: local, ai, game, recorded } = state;
      parked = { phase, session, solution, notes, duel: local, ai, game, recorded };
      const draft = roomDrafts.load(code, 'play', duel.gems);
      state.solution = draft?.solution ?? emptySolution(duel.gems);
      state.notes = newHistory(draft?.notes);
      state.phase = 'ready';
      state.ai = null;
      state.game = null;
      state.recorded = null;
      resetPlay();
      state.queued = draft?.queued ?? null;
    }
    state.duel = duel;
    state.session = duel.playerSession;
    if (duel.over) closeAim();
    else if (!aimLink) openAim(code);
    if (before) announceMoves(before, duel);
    if (!duel.over || before?.over) return;
    leaveImmersive();
    resetPlay();
    state.resultSwapped = false;
    // Sur un autre appareil, la proposition n'est connue que par l'arbitre.
    if (view.guess) state.solution = solutionFromPlacements(view.guess, duel.gems);
    state.notice = duelResultTitle(duel);
  };

  // Pendant une partie en ligne : la visée des deux joueurs, et les notes du joueur pour les spectateurs.
  let aimLink: AimLink | null = null;
  let sheetSender: SheetSender | null = null;
  /** Ce que vise l'adversaire. */
  let foeAim: Aim | null = null;

  const openAim = (code: string): void => {
    const { backend, room } = state;
    if (!backend || !room?.sync) return;
    aimLink = backend.live.aim(code, room.sync.current.room.seat, (aim) => {
      foeAim = aim;
      showAim();
    });
    sheetSender = createSheetSender((notes) => backend.rooms.saveSheet(code, notes));
    sheetSender.push(state.notes.present);
  };

  const closeAim = (): void => {
    aimLink?.stop();
    sheetSender?.stop();
    aimLink = null;
    sheetSender = null;
    foeAim = null;
  };

  /** Déplace le curseur de l'adversaire sans refaire l'affichage. */
  const showAim = (): void => {
    const cursor = root.querySelector<SVGGElement>('.foe-aim');
    if (!cursor) return;
    const shown = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
    shown.innerHTML = aimSvg(currentAim());
    const next = shown.querySelector('.foe-aim')!;
    cursor.innerHTML = next.innerHTML;
    cursor.setAttribute('class', next.getAttribute('class') ?? '');
    const transform = aimTransform(currentAim());
    if (transform) cursor.style.transform = transform;
  };

  /** Montre à l'adversaire le repère ou la case survolés. */
  const sendAim = (target: string | null): void => {
    if (!aimLink || !state.room?.sync?.current.opponentOnline) return;
    // Le prénom du compte Google ; sans compte, le nom par défaut.
    aimLink.send({ target, name: state.account?.name.split(' ')[0] ?? '' });
  };

  /** La salle n'est plus affichée : on ne l'écoute plus, et la partie de ce navigateur reprend sa place. */
  const closeRoom = (): void => {
    state.room?.sync?.stop();
    state.room?.watch?.stop();
    if (state.room) {
      state.room.sync = null;
      state.room.watch = null;
    }
    closeAim();
    if (parked === null) return;
    persist();
    leaveImmersive();
    Object.assign(state, parked);
    parked = null;
    resetPlay();
  };

  /** La salle a changé : la barre seule, ou toute la page. */
  const updateRoom = (current: RoomState): void => {
    if (state.view !== 'room' || state.room !== current || !current.sync || current.sending) return;
    const { room, game } = current.sync.current;
    if (game && game !== remoteDuel()?.view) {
      showOnlineGame(current.code, game);
      // Un geste en cours (gemme, crayon) garde son dessin : il réaffiche la page en finissant.
      if (!gesturing || game.status !== 'playing') render();
      runQueued();
    } else if (!game && room.board) {
      render();
    } else {
      // Plateau en construction, ou seulement la présence de l'adversaire.
      refreshRoomBar();
    }
  };

  /** Envoie un coup (ou l'abandon) à l'arbitre, puis montre sa réponse. */
  const sendOnline = async (send: (sync: RoomSync) => Promise<void>): Promise<void> => {
    const { room: current } = state;
    if (!current?.sync || current.sending) return;
    current.sending = true;
    render();
    let failed = false;
    try {
      await send(current.sync);
    } catch {
      failed = true;
    }
    current.sending = false;
    if (state.view !== 'room' || state.room !== current) return;
    state.pending = null;
    if (failed) showToast({ kind: 'failed' });
    const before = remoteDuel();
    updateRoom(current);
    // Un second affichage effacerait l'animation de la réponse.
    if (remoteDuel() === before) render();
  };
  const playOnline = (move: Move): Promise<void> => sendOnline((room) => room.play(move));

  /** Un autre onglet a changé les gemmes ou les notes de cette salle : on les reprend ici. */
  const adoptRoomDraft = (): void => {
    const { room: current } = state;
    if (state.view !== 'room' || !current || gesturing) return;
    const editing = draftInUse();
    if (editing) {
      const draft = roomDrafts.load(current.code, 'board', gemsFor(editing.extensions));
      if (!draft) return;
      editing.solution = draft.solution;
    } else {
      const online = remoteDuel();
      const draft = online && !online.over && roomDrafts.load(current.code, 'play', online.gems);
      if (!draft) return;
      state.solution = draft.solution;
      state.notes = newHistory(draft.notes);
      state.queued = draft.queued ?? null;
      state.confirm = null;
    }
    render();
    runQueued();
  };

  /** Le plateau en construction reste dans ce navigateur jusqu'à sa validation. */
  const persistRoomBoard = (): void => {
    const draft = state.view === 'room' ? draftInUse() : null;
    if (!draft || !state.room) return;
    roomDrafts.save(state.room.code, 'board', { solution: draft.solution, notes: emptyNotes() });
  };

  const onlineBar = (): string => {
    const current = state.room?.sync?.current;
    return current ? onlineBarHtml(current) : '';
  };

  /**
   * La salle de l'adresse : la sienne, ou celle d'autres joueurs. `joining` : on y prend la place libre. Un plateau
   * commencé dans cette salle est gardé.
   */
  const openRoom = (joining = false): void => {
    const code = roomCodeFromUrl();
    if (code === null) return;
    closeRoom();
    const draft = state.room?.code === code ? state.room.draft : null;
    const current: RoomState = {
      code,
      status: 'loading',
      sync: null,
      watch: null,
      spectating: false,
      draft,
      sending: false,
      copied: false,
    };
    state.room = current;
    state.selectedGem = null;
    const { backend } = state;
    if (!backend || !state.authReady) return;
    void (async () => {
      try {
        await backend.auth.ensurePlayer();
        const look = await backend.rooms.look(code);
        if (state.view !== 'room' || state.room !== current) return;
        // Un joueur retrouve sa partie ; quelqu'un d'autre choisit d'abord s'il entre.
        if (look.seat === null && !joining) {
          current.watch = createRoomWatch({
            rooms: backend.rooms,
            live: backend.live,
            look,
            onChange: () => {
              if (state.view === 'room' && state.room === current) render();
            },
          });
          current.status = 'watching';
          return render();
        }
        const room = await backend.rooms.join(code);
        if (state.view !== 'room' || state.room !== current) return;
        current.sync = createRoomSync({
          rooms: backend.rooms,
          live: backend.live,
          room,
          // Pendant un envoi, c'est lui qui redessine à la fin.
          onChange: () => updateRoom(current),
        });
        current.draft ??= {
          extensions: room.extensions,
          solution:
            roomDrafts.load(code, 'board', gemsFor(room.extensions))?.solution ??
            emptySolution(gemsFor(room.extensions)),
          notice: '',
        };
        current.status = 'ready';
      } catch (error) {
        const kind = error instanceof RoomError ? error.kind : 'failed';
        // La place vient d'être prise : il reste à regarder.
        if (joining && kind === 'conflict') {
          if (state.view === 'room' && state.room === current) openRoom();
          return;
        }
        current.status = kind === 'notFound' ? 'notFound' : 'failed';
      }
      if (state.view === 'room' && state.room === current) render();
    })();
  };

  /** Remplace seulement la barre de la salle : le plateau en construction (glisser en cours) n'est pas touché. */
  const refreshRoomBar = (): void => {
    const { room: current } = state;
    if (state.view !== 'room' || !current?.sync) return;
    const playing = root.querySelector('.online-bar');
    if (playing) playing.outerHTML = onlineBar();
    if (!current.sync.current.opponentOnline) foeAim = null;
    showAim();
    const bar = root.querySelector('.room-bar');
    if (bar) bar.outerHTML = roomBar(current, current.sync);
  };

  const submitRoomBoard = async (): Promise<void> => {
    const { room: current } = state;
    if (!current?.sync || !current.draft || current.sending) return;
    if (!isSubmittable(current.draft.solution)) return;
    const board = placedGems(current.draft.solution);
    current.sending = true;
    current.draft.notice = '';
    state.selectedGem = null;
    render();
    try {
      await current.sync.submitBoard(board);
      current.sending = false;
    } catch (error) {
      current.sending = false;
      if (error instanceof RoomError && error.kind === 'conflict') {
        // Un autre onglet a déjà validé un plateau : c'est celui-là qui compte.
        if (state.view === 'room' && state.room === current) openRoom();
      } else {
        current.draft.notice = t.online.sendFailed;
      }
    }
    if (state.view === 'room') render();
  };

  const copyRoomLink = (): void => {
    const { room: current } = state;
    const input = root.querySelector<HTMLInputElement>('#room-link');
    if (!current || !input) return;
    try {
      void navigator.clipboard.writeText(input.value).then(
        () => {
          current.copied = true;
          refreshRoomBar();
        },
        () => input.select(),
      );
    } catch {
      input.select();
    }
  };

  /** Le compte vient d'être connu, ou a changé : la page des salles dépend de l'identité du joueur. */
  const refreshOnline = (): void => {
    state.rooms.rooms = [];
    if (state.view === 'rooms' || state.view === 'home') loadRooms();
    if (state.view === 'room') openRoom();
    if (state.view === 'rooms' || state.view === 'room') render();
  };

  /** Le plateau en construction sur la page affichée (duel contre l'IA ou salle en ligne), ou null. */
  const draftInUse = (): BoardDraft | null => {
    if (state.view === 'duel') return state.setup;
    const { room: current } = state;
    const editing =
      state.view === 'room' && current?.status === 'ready' && !current.sync?.current.room.board;
    return editing && current && !current.sending ? current.draft : null;
  };

  /** « Au hasard » : un plateau valide tiré au hasard. */
  const randomBoard = (): void => {
    const setup = draftInUse();
    if (!setup) return;
    const gems = gemsFor(setup.extensions);
    setup.solution = solutionFromPlacements(
      randomVisibleLayout(createRng(randomSeed()), gems),
      gems,
    );
    setup.notice = '';
    state.selectedGem = null;
    render();
  };

  /** « Importer » : un code de partage décrit un plateau (et donc ses extensions). */
  const importBoard = (): void => {
    const setup = draftInUse();
    if (!setup) return;
    const text = root.querySelector<HTMLInputElement>('#import-code')?.value ?? '';
    const placements = decodeBoard(text);
    const extensions = extensionsOf((placements ?? []).map((placement) => placement.gem));
    // En ligne, les extensions sont celles de la salle : un plateau d'autres gemmes n'y va pas.
    const allowed =
      state.view !== 'room' || extensionsCode(extensions) === extensionsCode(setup.extensions);
    if (placements === null || !allowed) {
      setup.notice = t.duel.importFailed;
      return render();
    }
    setup.extensions = extensions;
    setup.solution = solutionFromPlacements(placements, gemsFor(setup.extensions));
    setup.notice = '';
    state.selectedGem = null;
    render();
  };

  const copyBoardCode = (): void => {
    const setup = draftInUse();
    const input = root.querySelector<HTMLInputElement>('#board-code');
    if (!setup || !input || !input.value) return;
    const done = (): void => {
      setup.notice = t.duel.copied;
      render();
    };
    try {
      void navigator.clipboard.writeText(input.value).then(done, () => input.select());
    } catch {
      input.select();
    }
  };

  /**
   * Tir au laser en deux clics : le premier sur un repère affiche la bulle verte « Tirer en E ? », le
   * second sur le même repère tire. Un tir déjà fait, ou dont le repère est l'arrivée d'un tir précédent, est
   * gratuit : on en montre le résumé à la place.
   */
  const askFire = (label: string): void => {
    const session = state.session;
    if (!session || session.finished || awaitingArbiter()) return;
    // Un repère déjà tiré, ou qui est la sortie d'un tir précédent (le trajet est réversible : de x vers y
    // ou de y vers x, c'est le même rayon), ne coûte rien : on en montre le résumé, en infobulle.
    const known = session.shots.find((shot) => shot.entry === label || shot.exit === label);
    if (known) {
      state.pending = null;
      // Le tir est aussi sélectionné : ses repères de départ et d'arrivée sont surlignés sur la grille.
      state.selected = known.n;
      state.selectedProbe = null;
      showToast({ kind: 'recap', n: known.n });
      render();
      return;
    }
    // Un repère pas encore tiré n'est pas un tir déjà fait : la sélection éventuelle s'efface.
    clearHistorySelection();
    // Duel : hors de son tour, le tir est seulement enregistré.
    if (canQueue()) return queueShot({ kind: 'fire', label });
    if (!canPlayerAct()) {
      cancelPending();
      showToast({ kind: 'wait' });
      return render();
    }
    if (state.pending?.kind === 'fire' && state.pending.label === label) {
      // La bulle reste jusqu'à la réponse de l'arbitre.
      return shootAt(state.pending);
    }
    state.pending = { kind: 'fire', label };
    render();
  };

  const sameTarget = (a: Queued | null, b: Queued): boolean =>
    JSON.stringify(a) === JSON.stringify(b);

  /**
   * Tir visé hors de son tour : deux clics l'enregistrent. Le viser à nouveau l'annule ; viser ailleurs déplace le
   * tir enregistré.
   */
  const queueShot = (target: Pending): void => {
    const { queued, pending } = state;
    const moving = queued !== null && queued.kind !== 'propose';
    if (sameTarget(queued, target)) {
      state.queued = null;
      state.pending = null;
    } else if (moving || sameTarget(pending, target)) {
      state.queued = target;
      state.pending = null;
      state.notice = t.bubble.waiting;
    } else {
      state.pending = target;
    }
    render();
  };

  /** Le tour du joueur est arrivé : le coup enregistré part. */
  const runQueued = (): void => {
    const { queued, session, duel } = state;
    // Un geste en cours finit d'abord : il rappelle cette fonction.
    if (!queued || !session || !duel || gesturing || !canPlayerPropose()) return;
    state.queued = null;
    if (queued.kind === 'propose') {
      if (isSubmittable(state.solution)) submitProposal();
      else render();
      return;
    }
    const label = queued.kind === 'fire' ? queued.label : queued.cell;
    // Dernier tour (on ne peut plus que proposer), ou réponse déjà connue : le tir n'a plus lieu d'être.
    if (!canPlayerAct() || duel.isFree('player', { kind: queued.kind, label })) return render();
    // En cas d'échec de l'envoi, le tir reste annoncé : un clic le renvoie.
    state.pending = queued;
    shootAt(queued);
  };

  /** Le tir annoncé part : chez l'arbitre, ou dans la partie de ce navigateur. */
  const shootAt = (target: Pending): void => {
    const label = target.kind === 'fire' ? target.label : target.cell;
    if (remoteDuel()) void playOnline({ kind: target.kind, target: label });
    else if (target.kind === 'fire') doFire(label);
    else doProbe(label);
  };

  /** La proposition du joueur, définitive. */
  const submitProposal = (): void => {
    state.confirm = null;
    if (state.duel instanceof RemoteDuel) {
      void playOnline({ kind: 'propose', guess: placedGems(state.solution) });
      return;
    }
    if (state.duel) {
      // Duel : une proposition juste du premier à jouer donne un dernier tour à l'IA ; une fausse fait perdre.
      state.duel.propose('player', placedGems(state.solution));
      if (state.duel.over) return showResult();
      render();
      void playAi();
      return;
    }
    if (state.session instanceof GameSession) {
      state.session.submit(placedGems(state.solution));
    }
    showResult();
  };

  /** Sonde en deux clics, comme le laser (bulle « Tirer en E4 ? »). Une case déjà sondée est gratuite. */
  const askProbe = (cell: string): void => {
    const session = state.session;
    if (!session || session.finished || awaitingArbiter()) return;
    if (session.probes.some((probe) => probe.cell === cell)) return doProbe(cell);
    if (canQueue()) return queueShot({ kind: 'probe', cell });
    if (!canPlayerAct()) {
      cancelPending();
      showToast({ kind: 'wait' });
      return render();
    }
    if (state.pending?.kind === 'probe' && state.pending.cell === cell) {
      return shootAt(state.pending);
    }
    state.pending = { kind: 'probe', cell };
    render();
  };

  /** Éléments sur lesquels un clic garde (ou change) la sélection de l'historique : cartes, repères, barre de défilement. */
  const KEEPS_SELECTION = '[data-shot], [data-probe-card], [data-fire], .scrollbar';

  /**
   * Désélectionne le tir ou la sonde mis en avant (carte de l'historique, repères de départ et d'arrivée, case
   * sondée) quand on clique ailleurs ; sans réafficher la page.
   */
  const clearHistorySelection = (): void => {
    if (state.selected === null && state.selectedProbe === null) return;
    state.selected = null;
    state.selectedProbe = null;
    root.querySelectorAll('.shot.is-selected').forEach((element) => {
      element.classList.remove('is-selected');
      element.setAttribute('aria-pressed', 'false');
    });
    root
      .querySelectorAll('.entry.is-selected, .probe-ring.is-selected')
      .forEach((element) => element.classList.remove('is-selected'));
    // Au résultat, le tracé simulé du tir sélectionné disparaît avec lui.
    root.querySelectorAll('.sim-ray').forEach((element) => element.remove());
  };

  /** Annule le tir ou la sonde annoncé : la bulle et le contour vert disparaissent sans réafficher la page. */
  const cancelPending = (): void => {
    if (!state.pending) return;
    state.pending = null;
    root.querySelectorAll('.shot-bubble, .pending-ring').forEach((element) => element.remove());
  };

  /** Ferme la fenêtre modale ; « Continuer » (remplacement de la partie en cours) ouvre le choix des extensions. */
  const closeAsk = (confirmed: boolean): void => {
    const ask = state.ask;
    if (!ask) return;
    state.ask = null;
    if (confirmed && ask.kind === 'replace') {
      return ask.next === 'duel' ? openDuelOptions() : openOptions();
    }
    if (confirmed && ask.kind === 'resign') return void sendOnline((room) => room.resign());
    render();
  };

  /** Après la fin de la partie : tire un laser libre dans la mine révélée et en trace le trajet. */
  const exploreMine = (label: string): void => {
    const session = state.session;
    if (!session || !session.finished) return;
    state.explored = shoot(session.reveal(), label);
    state.notice = outcomeText(state.explored);
    if (isAbsorbed(state.explored)) showLostSignal();
    render();
  };

  const testOnSolution = (label: string): void => {
    try {
      state.hypothesis = shoot(placedGems(state.solution), label);
      state.notice = outcomeText(state.hypothesis);
      if (isAbsorbed(state.hypothesis)) showLostSignal();
    } catch {
      state.hypothesis = null;
      state.notice = 'Rayon impossible à suivre : corrigez les gemmes.';
    }
    render();
  };

  /** Applique une modification de la solution : le tir simulé n'est plus à jour. */
  const editSolution = (next: Solution, gem: GemId | null = state.selectedGem): void => {
    const draft = draftInUse();
    if (draft) {
      // Page du plateau : on construit le plateau du duel, pas la proposition de la partie.
      draft.solution = next;
      draft.notice = '';
      state.selectedGem = gem;
      return render();
    }
    if (state.view === 'room' && !remoteDuel()) return;
    if (state.session?.finished) return;
    if (state.queued?.kind === 'propose' && next !== state.solution) state.queued = null;
    state.solution = next;
    // Une gemme posée doit se voir.
    state.showGems = true;
    state.selectedGem = gem;
    state.hypothesis = null;
    render();
  };

  /** La solution que les gemmes déplacent : le plateau en construction (page « Plateau »), sinon la proposition. */
  const solutionInUse = (): Solution => draftInUse()?.solution ?? state.solution;

  /** Les gemmes ne bougent plus : la partie est finie (sauf sur la page « Plateau »). */
  const gemsLocked = (): boolean =>
    draftInUse() === null &&
    ((state.view === 'room' && !remoteDuel()) || state.session?.finished === true);

  const withSelectedGem = (change: (solution: Solution, gem: GemId) => Solution): void => {
    const gem = state.selectedGem;
    if (gem) editSolution(change(solutionInUse(), gem));
  };

  /** Glisser-déposer d'une gemme, au pointeur (souris ou doigt). */
  /** Horodatage du dernier geste sur une gemme : le « clic » qui le suit ne doit pas sonder la case dessous. */
  let lastGemGesture = 0;
  /** Une gemme ou le crayon est en main : l'affichage attend la fin du geste. */
  let gesturing = false;

  const beginDrag = (event: PointerEvent, element: SVGGElement, gem: GemId): void => {
    if (gemsLocked()) return;
    // La gemme vit dans la grille (posée) ou dans la réserve, deux grilles SVG à la même échelle.
    const svg = element.ownerSVGElement;
    const board = root.querySelector<SVGSVGElement>('.notes-svg');
    if (!svg || !board) return;
    event.preventDefault();
    const [localX, localY] = gemOrigin(
      solutionInUse(),
      gem,
      // Duel en jeu : la réserve est une rangée basse sous le plateau du joueur.
      state.immersive ? 'side' : state.duel && onPlayPage() ? 'row' : 'panel',
    );
    // Coin haut-gauche de la gemme, converti en coordonnées de la grille de jeu.
    const [screenX, screenY] = toScreenPoint(svg, localX, localY);
    const boardMatrix = board.getScreenCTM();
    const [originX, originY] = boardMatrix
      ? (() => {
          const p = new DOMPoint(screenX, screenY).matrixTransform(boardMatrix.inverse());
          return [p.x, p.y] as const;
        })()
      : [localX, localY];
    const { width, height } = gemSize(solutionInUse(), gem);
    const boardScale = pixelsPerUnit(board);
    const elementScale = pixelsPerUnit(svg);
    let moved = false;
    gesturing = true;

    /** Déplacement du pointeur, en pixels de l'écran. */
    const delta = (e: PointerEvent): [number, number] => [
      e.clientX - event.clientX,
      e.clientY - event.clientY,
    ];
    const onMove = (e: PointerEvent): void => {
      const [dx, dy] = delta(e);
      if (Math.hypot(dx, dy) / boardScale > 0.2) moved = true;
      if (!element.classList.contains('is-dragging')) {
        // Au dernier plan du dessin : la gemme glissée passe au-dessus des repères du bord et des autres calques.
        svg.appendChild(element);
        element.classList.add('is-dragging');
      }
      element.setAttribute('transform', `translate(${dx / elementScale} ${dy / elementScale})`);
    };
    const finish = (e: PointerEvent, cancelled: boolean): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      lastGemGesture = Date.now();
      gesturing = false;
      if (cancelled) {
        render();
        return runQueued();
      }
      const [dx, dy] = delta(e);
      if (!moved) {
        state.selectedGem = state.selectedGem === gem ? null : gem;
        render();
        return runQueued();
      }
      const x = originX + dx / boardScale;
      const y = originY + dy / boardScale;
      const centerX = x + width / 2;
      const centerY = y + height / 2;
      const onBoard =
        centerX > -0.5 && centerX < GRID_COLS + 0.5 && centerY > -0.5 && centerY < GRID_ROWS + 0.5;
      if (onBoard) {
        editSolution(dropGem(solutionInUse(), gem, x, y), gem);
        state.notice = `${GEM_SHAPES[gem].label} posée`;
      } else {
        editSolution(removeGem(solutionInUse(), gem), null);
        state.notice = `${GEM_SHAPES[gem].label} retirée`;
      }
      runQueued();
    };
    const onUp = (e: PointerEvent): void => finish(e, false);
    const onCancel = (e: PointerEvent): void => finish(e, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  /** Crayon (main levée ou ligne droite), gomme et cases « vides » sur la grille de notes. */
  const beginNotes = (event: PointerEvent, tool: 'pencil' | 'eraser' | 'empty'): void => {
    const board = (): SVGSVGElement | null => root.querySelector<SVGSVGElement>('.notes-svg');
    const point = (e: PointerEvent): NotePoint => {
      const svg = board();
      return svg ? toBoardPoint(svg, e.clientX, e.clientY) : [0, 0];
    };
    const start = point(event);
    const startCell = cellAt(start);
    if (startCell === null) return;
    event.preventDefault();
    const { ink } = state;
    const straight = tool === 'pencil' && state.straight && !state.immersive;
    const base = state.notes;
    gesturing = true;
    let moved = false;
    const points: NotePoint[] = [start];
    let working = base.present;

    const showWorking = (next: typeof working): void => {
      if (next === working) return;
      working = next;
      state.notes = { ...base, present: working };
      const layer = root.querySelector('#note-layer');
      if (layer) layer.innerHTML = notesLayerSvg(working);
    };
    const eraseTo = (p: NotePoint): void => showWorking(eraseAt(working, p));
    // « Vide » : la première case décide du geste (marquer, ou démarquer si elle l'était déjà), puis toutes
    // les cases traversées suivent. Tout le glissement s'annule d'un seul coup.
    const marking = base.present.marks[startCell] !== 'empty';
    let swept: NotePoint = start;
    const sweepTo = (p: NotePoint): void => {
      const cells = cellsAlong(swept, p);
      swept = p;
      showWorking(setEmpty(working, cells, marking));
    };
    if (tool === 'eraser') eraseTo(start);
    if (tool === 'empty') sweepTo(start);

    const onMove = (e: PointerEvent): void => {
      const p = point(e);
      if (Math.hypot(p[0] - start[0], p[1] - start[1]) > 0.15) moved = true;
      if (straight) {
        // Ligne droite : du point de départ au pointeur, dans la grille.
        const inside: NotePoint = [
          Math.min(Math.max(p[0], 0), GRID_COLS),
          Math.min(Math.max(p[1], 0), GRID_ROWS),
        ];
        points.splice(1, points.length, inside);
        root
          .querySelector('#note-preview')
          ?.setAttribute('points', points.map(([x, y]) => `${x},${y}`).join(' '));
      } else if (tool === 'pencil') {
        const last = points.at(-1) ?? start;
        const inside: NotePoint = [
          Math.min(Math.max(p[0], 0), GRID_COLS),
          Math.min(Math.max(p[1], 0), GRID_ROWS),
        ];
        if (Math.hypot(inside[0] - last[0], inside[1] - last[1]) < 0.06) return;
        points.push(inside);
        root
          .querySelector('#note-preview')
          ?.setAttribute('points', points.map(([x, y]) => `${x},${y}`).join(' '));
      } else if (tool === 'eraser') {
        eraseTo(p);
      } else if (tool === 'empty') {
        sweepTo(p);
      }
    };
    const finish = (cancelled: boolean): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      gesturing = false;
      state.notes = base;
      if (!cancelled) {
        // Une ligne droite sans glissement ne trace rien.
        if (tool === 'pencil' && (!straight || moved)) {
          const rounded = points.map(([x, y]): NotePoint => [
            Math.round(x * 100) / 100,
            Math.round(y * 100) / 100,
          ]);
          state.notes = commit(base, addStroke(base.present, { ink, points: rounded }));
        } else if (tool !== 'pencil') {
          state.notes = commit(base, working);
        }
      }
      render();
      runQueued();
    };
    const onUp = (): void => finish(false);
    const onCancel = (): void => finish(true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // ---------- Événements ----------

  installScrollbars(root);
  window.addEventListener('resize', () => {
    if (!root.querySelector('.play-history')) return;
    layoutHistory(root);
    refreshScrollbars(root);
  });

  /**
   * Aperçu au survol d'une carte de l'historique : tant que rien n'est sélectionné, la carte et ses repères (ou
   * la case de la sonde) sont mis en avant provisoirement. Directement dans le DOM, sans réafficher la page
   * (elle remplacerait la carte sous le pointeur).
   */
  const previewCard = (card: HTMLElement | null): void => {
    root.querySelectorAll('.sim-ray.is-preview').forEach((element) => element.remove());
    root
      .querySelectorAll('.is-preview')
      .forEach((element) => element.classList.remove('is-preview'));
    if (!card) return;
    card.classList.add('is-preview');
    const n = card.dataset['shot'];
    const cell = card.dataset['probeCard'];
    if (n) {
      const shot = state.session?.shots.find((candidate) => candidate.n === Number(n));
      if (!shot) return;
      // Au résultat, le survol simule le tir sur la proposition du joueur (sous les repères du bord).
      const simulated = state.session?.finished ? simulateOnProposal(shot.entry) : null;
      if (simulated) {
        root
          .querySelector('.result-svg .entry')
          ?.insertAdjacentHTML('beforebegin', simulationRaySvg(simulated, true));
      }
      for (const label of [shot.entry, shot.exit]) {
        root
          .querySelector(
            `.entry[data-fire="${label}"], .entry[data-hypo="${label}"], .entry[data-explore="${label}"]`,
          )
          ?.classList.add('is-preview');
      }
    } else if (cell) {
      root.querySelector(`.probe-ring[data-cell="${cell}"]`)?.classList.add('is-preview');
    }
  };
  const CARD = '[data-shot], [data-probe-card]';
  // Survoler un repère déjà tiré (départ ou arrivée) met en avant son tir, comme la carte de l'historique.
  const ENTRY = '.entry[data-fire]';
  const cardOfEntry = (target: Element | null): HTMLElement | null => {
    const label = target?.closest<HTMLElement>(ENTRY)?.dataset['fire'];
    const shots = state.session?.shots;
    if (!label || !shots) return null;
    const shot =
      shots.find((candidate) => candidate.entry === label) ??
      shots.filter((candidate) => candidate.exit === label).at(-1);
    return shot ? root.querySelector<HTMLElement>(`[data-shot="${shot.n}"]`) : null;
  };
  root.addEventListener('mouseover', (event) => {
    if (state.selected !== null || state.selectedProbe !== null) return;
    const target = event.target as Element;
    const card = target.closest<HTMLElement>(CARD) ?? cardOfEntry(target);
    if (card) previewCard(card);
  });
  root.addEventListener('mouseout', (event) => {
    const target = event.target as Element;
    if (!target.closest(CARD) && !target.closest(ENTRY)) return;
    const next = event.relatedTarget as Element | null;
    if (!next?.closest?.(CARD) && !cardOfEntry(next)) previewCard(null);
  });

  // Duel en ligne : l'adversaire voit le repère ou la case survolés (pas pendant qu'on déplace une gemme ou dessine).
  root.addEventListener('pointermove', (event) => {
    if (!aimLink || gesturing) return;
    const svg = (event.target as Element).closest<SVGSVGElement>('.play-svg, .immersive-svg');
    sendAim(svg && targetAt(toBoardPoint(svg, event.clientX, event.clientY)));
  });
  root.addEventListener('pointerleave', (event) => {
    // Au doigt, la dernière cible touchée reste montrée.
    if (event.pointerType !== 'touch') sendAim(null);
  });

  root.addEventListener('pointerdown', (event) => {
    if (event.button > 0) return;
    // Prendre une gemme ou dessiner annule le tir annoncé par la bulle (le clic final peut ne pas arriver).
    if (!(event.target as Element).closest('[data-fire], [data-probe], [data-cursor]')) {
      cancelPending();
    }
    if (!(event.target as Element).closest(KEEPS_SELECTION)) clearHistorySelection();
    if (state.immersive) {
      const target = event.target as Element;
      if (state.itool === 'move') {
        const element = target.closest<SVGGElement>('[data-gem]');
        const gem = element?.dataset['gem'] as GemId | undefined;
        if (element && gem) beginDrag(event, element, gem);
      } else if (target.closest('.notes-svg')) {
        beginNotes(event, state.itool);
      }
      return;
    }
    if (gemsLocked()) return;
    const target = event.target as Element;
    // Les gemmes posées ne reçoivent plus le pointeur quand un outil de dessin est actif (voir le CSS) :
    // seules celles de la réserve se déplacent alors.
    const element = target.closest<SVGGElement>('[data-gem]');
    const gem = element?.dataset['gem'] as GemId | undefined;
    if (element && gem) {
      // Une gemme de la réserve se prend hors de la grille : retour au mode gemmes. Pas d'affichage
      // ici (la gemme saisie disparaîtrait) : la fin du geste le refait.
      if (isDrawingTool(state.tool) || state.tool === 'fire') state.tool = null;
      return beginDrag(event, element, gem);
    }
    if (isDrawingTool(state.tool) && target.closest('.notes-svg')) beginNotes(event, state.tool);
  });

  root.addEventListener('click', (event) => {
    const target = event.target as Element;
    // Un clic ailleurs que sur un repère ou une case annule le tir annoncé par la bulle.
    if (!target.closest('[data-fire], [data-probe], [data-cursor]')) cancelPending();
    // Un clic ailleurs désélectionne aussi le tir mis en avant (historique et repères).
    if (!target.closest(KEEPS_SELECTION)) clearHistorySelection();
    // Un clic ailleurs que sur une gemme ou ses boutons ronds désélectionne la gemme : les boutons
    // disparaissent aussitôt (retirés du DOM sans refaire l'affichage, pour ne pas perdre le clic).
    if (
      state.selectedGem !== null &&
      !target.closest('[data-gem], .gem-btn') &&
      Date.now() - lastGemGesture > 500
    ) {
      state.selectedGem = null;
      root.querySelectorAll('.gem-btn').forEach((element) => element.remove());
      root
        .querySelectorAll('.gem-g.is-selected')
        .forEach((element) => element.classList.remove('is-selected'));
    }
    const sidetab = target.closest<HTMLElement>('[data-sidetab]')?.dataset['sidetab'];
    if (sidetab === 'gems' || sidetab === 'pencil') {
      state.tab = sidetab;
      state.tool = restingTool(sidetab);
      state.selectedGem = null;
      state.hypothesis = null;
      // Dessiner sur des notes masquées ne se verrait pas.
      if (isDrawingTool(state.tool)) state.showNotes = true;
      render();
      root.querySelector<HTMLElement>(`[data-sidetab="${sidetab}"]`)?.focus();
      return;
    }
    if (target.hasAttribute('data-modal-backdrop')) return closeAsk(false);
    if (target.hasAttribute('data-options-backdrop')) {
      closeOptions(false);
      return;
    }
    if (target.hasAttribute('data-duel-options-backdrop')) return closeDuelOptions(false);
    const entry = target.closest<HTMLElement>('[data-fire]');
    if (entry?.dataset['fire']) return askFire(entry.dataset['fire']);
    const probeTarget = target.closest<HTMLElement>('[data-probe]');
    if (probeTarget?.dataset['probe']) {
      if (Date.now() - lastGemGesture < 500) return;
      return askProbe(probeTarget.dataset['probe']);
    }
    const explore = target.closest<HTMLElement>('[data-explore]');
    if (explore?.dataset['explore']) return exploreMine(explore.dataset['explore']);
    const hypo = target.closest<HTMLElement>('[data-hypo]');
    if (hypo?.dataset['hypo']) return testOnSolution(hypo.dataset['hypo']);
    const itool = target.closest<HTMLElement>('[data-itool]')?.dataset['itool'];
    if (itool) {
      state.itool = itool as ImmersiveTool;
      state.selectedGem = null;
      return render();
    }
    const tool = target.closest<HTMLElement>('[data-tool]')?.dataset['tool'];
    if (tool) {
      // Cliquer l'outil actif le désactive : on revient au crayon ou au jeu, selon l'onglet.
      state.tool = state.tool === tool ? restingTool(state.tab) : (tool as Tool);
      state.selectedGem = null;
      state.hypothesis = null;
      // Dessiner sur des notes masquées ne se verrait pas.
      if (isDrawingTool(state.tool)) state.showNotes = true;
      return render();
    }
    const ink = target.closest<HTMLElement>('[data-ink]')?.dataset['ink'];
    if (ink) {
      state.ink = ink as Ink;
      if (state.immersive) {
        state.itool = 'pencil';
      } else {
        state.tool = 'pencil';
        state.tab = 'pencil';
      }
      state.showNotes = true;
      state.hypothesis = null;
      return render();
    }
    // Cliquer une carte de l'historique la sélectionne (elle reste en avant) ; la recliquer la désélectionne.
    const shot = target.closest<HTMLElement>('[data-shot]');
    if (shot?.dataset['shot']) {
      const n = Number(shot.dataset['shot']);
      state.selected = state.selected === n ? null : n;
      state.selectedProbe = null;
      return render();
    }
    const probeCard = target.closest<HTMLElement>('[data-probe-card]')?.dataset['probeCard'];
    if (probeCard) {
      state.selectedProbe = state.selectedProbe === probeCard ? null : probeCard;
      state.selected = null;
      return render();
    }
    const hfilter = target.closest<HTMLElement>('[data-hfilter]')?.dataset['hfilter'];
    if (isHistoryFilter(hfilter)) {
      state.history.filter = hfilter;
      state.history.page = 0;
      return loadHistory();
    }
    const hpage = target.closest<HTMLElement>('[data-hpage]')?.dataset['hpage'];
    if (hpage) {
      if (hpage === 'prev') state.history.page = Math.max(0, state.history.page - 1);
      if (hpage === 'next') state.history.page++;
      return loadHistory();
    }
    const action = target.closest<HTMLElement>('[data-action]')?.dataset['action'];
    switch (action) {
      case 'toggle-line':
        // Depuis un autre outil, le bouton reprend le crayon en ligne droite.
        state.straight = state.tool === 'pencil' ? !state.straight : true;
        state.tool = 'pencil';
        state.selectedGem = null;
        state.showNotes = true;
        return render();
      case 'reset-gems':
        // Toutes les gemmes retournent dans la réserve ; aucune n'est plus sélectionnée.
        return editSolution(resetSolution(solutionInUse()), null);
      case 'toggle-colorblind':
        toggleColorblind();
        return render();
      case 'sign-in':
        // La page est quittée pour Google : on sauvegarde d'abord la partie en cours.
        state.ask = null;
        persist();
        void state.backend?.auth.signIn().catch(() => {
          state.notice = t.account.signInFailed;
          render();
        });
        return;
      case 'import-game':
        void importCurrent();
        return;
      case 'resume-remote': {
        const id = target.closest<HTMLElement>('[data-id]')?.dataset['id'];
        if (id) void resumeRemote(id);
        return;
      }
      case 'retry-playing':
        return loadPlayingList();
      case 'ask-delete-account':
        state.deletion = 'confirm';
        return render();
      case 'cancel-delete-account':
        state.deletion = 'idle';
        return render();
      case 'confirm-delete-account':
        return deleteAccount();
      case 'retry-profile':
        return loadProfile();
      case 'sign-out':
        // Les dernières modifications des parties en cours partent avant la fin de la session.
        void (async () => {
          try {
            persist();
            await sync?.flush();
            await state.backend?.auth.signOut();
          } catch {
            state.notice = t.account.signOutFailed;
            render();
          }
        })();
        return;
      case 'enter-immersive':
        return enterImmersive();
      case 'exit-immersive':
        leaveImmersive();
        return render();
      case 'new-game':
        // Depuis un duel en ligne : il reste sur le serveur, c'est la partie de ce navigateur qui serait remplacée.
        if (state.view === 'room') navigate('home');
        if (newGameBlocked()) return;
        // Sans compte, la partie en cours serait perdue (et un duel en cours l'est toujours) : confirmation d'abord.
        if ((state.account === null || state.duel !== null) && inProgress()) {
          state.ask = { kind: 'replace', next: 'training' };
          render();
          root.querySelector<HTMLElement>('[data-action="modal-confirm"]')?.focus();
          return;
        }
        return openOptions();
      case 'swap-boards':
        state.resultSwapped = !state.resultSwapped;
        render();
        root.querySelector<HTMLElement>('[data-action="swap-boards"]')?.focus();
        return;
      case 'new-duel':
        // Le duel en cours, ou la partie d'entraînement d'un joueur sans compte, serait perdu.
        if ((state.account === null || state.duel !== null) && inProgress()) {
          state.ask = { kind: 'replace', next: 'duel' };
          render();
          root.querySelector<HTMLElement>('[data-action="modal-confirm"]')?.focus();
          return;
        }
        return openDuelOptions();
      case 'duel-to-board':
        return closeDuelOptions(true);
      case 'cancel-duel-options':
        return closeDuelOptions(false);
      case 'random-board':
        return randomBoard();
      case 'validate-board':
        void (state.view === 'room' ? submitRoomBoard() : beginDuel());
        return;
      case 'open-rooms':
        return navigate('rooms');
      case 'create-room':
        void createRoom();
        return;
      case 'open-room': {
        const code = target.closest<HTMLElement>('[data-code]')?.dataset['code'];
        if (code) window.location.hash = roomHash(code);
        return;
      }
      case 'join-room':
        return openRoom(true);
      case 'watch-room':
        if (state.room) state.room.spectating = true;
        return render();
      case 'retry-room':
        openRoom();
        return render();
      case 'copy-room-link':
        return copyRoomLink();
      case 'ask-resign':
        state.ask = { kind: 'resign' };
        render();
        root.querySelector<HTMLElement>('[data-action="modal-cancel"]')?.focus();
        return;
      case 'import-code':
        return importBoard();
      case 'copy-code':
        return copyBoardCode();
      case 'resume-game':
        if (state.session) {
          state.notice = 'Reprise';
          navigate('game');
        }
        return;
      case 'start-game':
        return closeOptions(true);
      case 'cancel-options':
        return closeOptions(false);
      case 'rotate':
        withSelectedGem(rotateGem);
        root.querySelector<SVGElement>('[data-action="rotate"]')?.focus();
        return;
      case 'flip':
        withSelectedGem(flipGem);
        root.querySelector<SVGElement>('[data-action="flip"]')?.focus();
        return;
      case 'skip':
        event.preventDefault();
        root.querySelector<HTMLElement>('#plateau')?.focus();
        return;
      case 'modal-confirm':
        return closeAsk(true);
      case 'modal-cancel':
        return closeAsk(false);
      case 'ask-submit':
        if (isSubmittable(state.solution) && (canPlayerPropose() || canQueue())) {
          state.confirm = 'submit';
        }
        return render();
      case 'cancel-queued':
        state.queued = null;
        return render();
      case 'cancel-confirm':
        state.confirm = null;
        return render();
      case 'confirm-submit':
        if (state.session && isSubmittable(state.solution)) {
          if (canPlayerPropose()) return submitProposal();
          // Hors de son tour : la proposition (à la place d'un tir enregistré) attend le tour du joueur.
          if (canQueue()) {
            state.queued = { kind: 'propose' };
            state.pending = null;
          }
        }
        state.confirm = null;
        return render();
      case 'replay':
        if (state.session) void beginGame(state.session.seed, extensionsOf(state.session.gems));
        return;
      case 'undo':
        state.notes = undo(state.notes);
        return render();
      case 'redo':
        state.notes = redo(state.notes);
        return render();
      case 'clear-notes':
        state.notes = commit(state.notes, emptyNotes());
        return render();
    }
  });

  root.addEventListener('change', (event) => {
    const select = (event.target as Element).closest<HTMLSelectElement>('select[data-hsort]');
    if (select) {
      if (isHistorySort(select.value)) {
        state.history.sort = select.value;
        state.history.page = 0;
        loadHistory();
      }
      return;
    }
    const target = event.target as HTMLInputElement;
    if (target.id === 'room-ext-diamond') state.rooms.extensions.diamond = target.checked;
    if (target.id === 'room-ext-black') state.rooms.extensions.blackBody = target.checked;
    const toggle = target.dataset['toggle'];
    if (toggle !== 'notes' && toggle !== 'gems') return;
    if (toggle === 'notes') state.showNotes = target.checked;
    else state.showGems = target.checked;
    render();
    root.querySelector<HTMLInputElement>(`[data-toggle="${toggle}"]`)?.focus();
  });

  root.addEventListener('keydown', (event) => {
    const target = event.target as Element;
    if (state.choose) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeOptions(false);
      }
      return;
    }
    if (state.chooseDuel) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDuelOptions(false);
      }
      return;
    }
    if (state.ask) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAsk(false);
      }
      return;
    }
    if (state.pending && event.key === 'Escape') {
      event.preventDefault();
      cancelPending();
      return;
    }
    if (target.closest('[data-cursor]')) {
      const step: Record<string, [number, number]> = {
        ArrowLeft: [0, -1],
        ArrowRight: [0, 1],
        ArrowUp: [-1, 0],
        ArrowDown: [1, 0],
      };
      const move = step[event.key];
      if (move) {
        event.preventDefault();
        state.cursor = {
          row: Math.min(Math.max(state.cursor.row + move[0], 0), GRID_ROWS - 1),
          col: Math.min(Math.max(state.cursor.col + move[1], 0), GRID_COLS - 1),
        };
        render();
        root.querySelector<SVGElement>('[data-cursor]')?.focus();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        askProbe(cellLabel(state.cursor));
        root.querySelector<SVGElement>('[data-cursor]')?.focus();
      }
      return;
    }
    const gemButton = target.closest('.gem-btn');
    if (gemButton && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      gemButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    if (!state.session?.finished && (event.ctrlKey || event.metaKey)) {
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        state.notes = undo(state.notes);
        return render();
      }
      if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        state.notes = redo(state.notes);
        return render();
      }
    }
    const gemElement = target.closest<HTMLElement>('[data-gem]');
    if (gemElement?.dataset['gem'] && !gemsLocked()) {
      const gem = gemElement.dataset['gem'] as GemId;
      const move = (dCol: number, dRow: number): void => {
        if (solutionInUse()[gem]) editSolution(nudgeGem(solutionInUse(), gem, dCol, dRow), gem);
      };
      const handled = ((): boolean => {
        switch (event.key) {
          case 'ArrowLeft':
            return (move(-1, 0), true);
          case 'ArrowRight':
            return (move(1, 0), true);
          case 'ArrowUp':
            return (move(0, -1), true);
          case 'ArrowDown':
            return (move(0, 1), true);
          case 'r':
          case 'R':
            return (editSolution(rotateGem(solutionInUse(), gem), gem), true);
          case 'f':
          case 'F':
            return (editSolution(flipGem(solutionInUse(), gem), gem), true);
          case 'Delete':
          case 'Backspace':
            return (editSolution(removeGem(solutionInUse(), gem), null), true);
          case 'Enter':
          case ' ':
            return ((state.selectedGem = state.selectedGem === gem ? null : gem), render(), true);
          default:
            return false;
        }
      })();
      if (handled) event.preventDefault();
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const fireEntry = target.closest<HTMLElement>('[data-fire]')?.dataset['fire'];
    const hypoEntry = target.closest<HTMLElement>('[data-hypo]')?.dataset['hypo'];
    const exploreEntry = target.closest<HTMLElement>('[data-explore]')?.dataset['explore'];
    if (fireEntry) {
      event.preventDefault();
      askFire(fireEntry);
      root.querySelector<SVGElement>(`[data-fire="${fireEntry}"]`)?.focus();
    } else if (hypoEntry) {
      event.preventDefault();
      testOnSolution(hypoEntry);
    } else if (exploreEntry) {
      event.preventDefault();
      exploreMine(exploreEntry);
    }
  });

  // Le temps écoulé n'est pas affiché pendant la partie (seulement à la fin), mais il est compté et
  // sauvegardé régulièrement, au cas où la page serait fermée sans prévenir.
  window.setInterval(persist, 15_000);
  window.addEventListener('hashchange', () => {
    const next = viewFromHash();
    if (next === state.view && (next !== 'room' || roomCodeFromUrl() === state.room?.code)) return;
    if (next === 'game' && !gameAvailable()) return navigate('home');
    if (next === 'duel' && !state.setup) return navigate('home');
    state.view = next;
    state.confirm = null;
    enterView(next);
  });
  document.addEventListener('fullscreenchange', () => {
    // Sortie du plein écran navigateur (Échap, geste retour) : on quitte aussi le mode plein écran.
    if (!document.fullscreenElement && state.immersive) {
      state.immersive = false;
      render();
    }
  });
  const saveAndSend = (): void => {
    persist();
    void sync?.flush();
  };
  window.addEventListener('pagehide', saveAndSend);
  // Émis seulement quand un autre onglet écrit.
  window.addEventListener('storage', (event) => {
    if (event.key === ROOM_DRAFTS_KEY) adoptRoomDraft();
  });
  // Un clic en dehors de l'application (marges de la page) annule aussi le tir annoncé par la bulle.
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target as Node)) cancelPending();
  });
  document.addEventListener('visibilitychange', () => {
    syncClock();
    if (document.visibilityState === 'hidden') {
      saveAndSend();
      sendAim(null);
    }
  });

  // Au chargement : une partie sauvegardée revient en mémoire (l'accueil la propose) ; sinon, un lien
  // avec une graine lance cette mine ; sinon on arrive sur l'accueil.
  const savedDuel = duelStore.load();
  const duelRunning = savedDuel !== null && savedDuel.duel.phase !== 'over';
  const saved = duelRunning ? null : store.load();
  const linkSeed = seedFromUrl();
  if (savedDuel && duelRunning) {
    loadDuel(savedDuel);
    // Un duel est en cours : une seule partie à la fois, le lien vers une mine est ignoré.
    if (linkSeed) clearSeedFromUrl();
    if (state.view === 'duel') state.view = 'home';
    render();
    // L'IA jouait quand la page s'est fermée : elle reprend son tour.
    void playAi();
    prepareAi();
  } else if (saved && saved.session.status === 'playing') {
    loadSave(saved);
    // Lien vers une autre mine alors qu'une partie est en cours : sans compte, une seule partie à la
    // fois, donc on garde la partie en cours et on oublie le lien.
    if (linkSeed && linkSeed !== saved.session.mine.seed) {
      clearSeedFromUrl();
      writeSeedToUrl(
        saved.session.mine.seed,
        extensionsOf(saved.session.mine.placements.map((placement) => placement.gem)),
      );
      if (state.view === 'game') state.view = 'home';
    }
    render();
  } else if (linkSeed) {
    startGame(linkSeed, extensionsFromUrl());
  } else {
    if (state.view === 'game') state.view = 'home';
    render();
  }
  correctAddress();

  return {
    backendUnavailable: () => {
      accountsExpected = false;
      render();
      correctAddress();
    },
    attachBackend: (backend) => {
      state.backend = backend;
      sync = createProgressSync(backend.games, {
        // La base refuse cette partie (par exemple dix parties en cours) : elle reste seulement locale.
        onRejected: (id) => {
          const { game } = localPlay();
          if (game?.id !== id) return;
          game.synced = false;
          delete game.owner;
          render();
        },
      });
      const onAccount = (user: AccountUser | null): void => {
        const changed = user?.id !== state.account?.id;
        if (changed) {
          // Un autre joueur peut-être : `refreshOnline` rouvre la salle avec son identité.
          if (state.view === 'room') closeRoom();
          sync?.reset();
          // La partie chargée n'est reliée qu'au compte qui l'a envoyée ; sans compte, elle est locale.
          if (state.game) {
            state.game.synced = user !== null && state.game.owner === user.id;
            if (!state.game.synced) delete state.game.owner;
            if (user && state.game.autoImport && inProgress()) {
              state.game.synced = true;
              state.game.owner = user.id;
              delete state.game.autoImport;
            }
          }
          state.playing = { status: 'idle', games: [] };
          playingToken++;
          // Autre compte ou déconnexion : l'historique et le profil affichés ne sont plus les bons.
          state.history = { ...state.history, page: 0, status: 'loading', games: [], total: 0 };
          state.profile = { status: 'loading', stats: null };
          historyToken++;
          profileToken++;
        }
        state.account = user;
        if (changed && user) {
          void flushOutbox();
          loadPlayingList();
          if (state.view === 'history') loadHistory();
          if (state.view === 'profile') loadProfile();
        }
        render();
      };
      backend.auth.onChange((user) => {
        onAccount(user);
        if (state.authReady) refreshOnline();
      });
      void backend.auth.ready().then((user) => {
        state.authReady = true;
        onAccount(user);
        refreshOnline();
      });
      window.addEventListener('online', () => {
        void flushOutbox();
        void sync?.flush();
        // La salle n'avait pas pu s'ouvrir, ou a manqué des coups pendant la coupure.
        if (state.view !== 'room') return;
        if (state.room?.status !== 'failed') {
          void (state.room?.sync ?? state.room?.watch)?.refresh();
          return;
        }
        openRoom();
        render();
      });
    },
  };
}
