import { describe, expect, it } from 'vitest';
import { newHistory } from '../src/game/notes';
import { emptySolution, rotateGem } from '../src/game/solution';
import { EXTENSION_GEM_IDS, BASE_GEM_IDS, type GemId } from '../src/game/gems';
import {
  type TabsView,
  fireBarHtml,
  footerHtml,
  isDrawingTool,
  restingTool,
  tabsHtml,
} from '../src/ui/notesBoard';
import type { Bubble } from '../src/ui/board';
import { playBoardSvg } from '../src/ui/playBoard';
import { gemButtonsSvg, trayHtml } from '../src/ui/solutionBoard';
import type { ProbeRecord, ShotRecord } from '../src/game/session';

const baseView = {
  solution: emptySolution(),
  selected: null,
  issues: [],
  shots: [],
  selectedShot: null,
  selectedProbe: null as string | null,
  probes: [],
  notes: null,
  showGems: true,
  tool: null,
  ink: 'ink' as const,
  hypothesis: null,
  cursor: { row: 0, col: 0 },
  bubble: null as Bubble | null,
  fresh: { shot: null as number | null, probe: null as string | null },
};

describe('onglets « Gemmes » et « Crayon »', () => {
  const tabs = (view: Partial<TabsView> = {}): string =>
    tabsHtml({
      tab: 'gems',
      tool: null,
      ink: 'ink',
      straight: false,
      history: newHistory(),
      gems: '<svg class="tray-svg"></svg>',
      simulation: '',
      fixed: false,
      ...view,
    });
  /** Contenu d'un onglet. */
  const panel = (html: string, name: 'gems' | 'pencil'): string => {
    const start = html.indexOf(`id="panel-${name}"`);
    const next = html.indexOf('id="panel-pencil"');
    return name === 'gems' ? html.slice(start, next) : html.slice(start);
  };

  it('deux onglets ; seul l’onglet choisi se voit', () => {
    const html = tabs({ tab: 'pencil', tool: 'pencil' });
    expect(html).toMatch(/data-sidetab="gems" aria-selected="false"[^>]*>Gemmes</);
    expect(html).toMatch(/data-sidetab="pencil" aria-selected="true"[^>]*>Crayon</);
    expect(html).toContain('class="tab-panel is-hidden" role="tabpanel" id="panel-gems"');
    expect(html).toContain('class="tab-panel" role="tabpanel" id="panel-pencil"');
  });

  it('l’onglet « Gemmes » porte la réserve puis « Simuler » ; « Tir » n’est pas dans les onglets', () => {
    const gems = panel(tabs(), 'gems');
    expect(gems.indexOf('tray-svg')).toBeLessThan(gems.indexOf('data-tool="simulate"'));
    expect(tabs()).not.toContain('data-tool="fire"');
  });

  it('l’onglet « Crayon » porte les outils de dessin, annuler / rétablir / effacer en bas', () => {
    const pencil = panel(tabs(), 'pencil');
    for (const needle of ['data-ink="ink"', 'data-tool="eraser"', 'data-tool="empty"']) {
      expect(pencil).toContain(needle);
      expect(pencil.indexOf(needle)).toBeLessThan(pencil.indexOf('data-action="undo"'));
    }
    for (const action of ['undo', 'redo', 'clear-notes']) {
      expect(pencil).toMatch(new RegExp(`data-action="${action}"[^>]*disabled`));
    }
    expect(panel(tabs(), 'gems')).not.toContain('data-action="undo"');
  });

  it('propose les encres sans le noir : « auto » prend la couleur qu’elle dessine', () => {
    const html = tabs({ tool: 'pencil', ink: 'red' });
    for (const ink of ['ink', 'red', 'yellow', 'blue']) expect(html).toContain(`data-ink="${ink}"`);
    expect(html).not.toContain('data-ink="black"');
    expect(html).toMatch(/data-ink="ink"[^>]*><span style="background:var\(--fg\)"/);
    expect(html).toMatch(/data-ink="red" aria-pressed="true"/);
    // Avec un autre outil que le crayon, aucune encre n'est enfoncée.
    expect(tabs({ tool: 'eraser', ink: 'red' })).toMatch(/data-ink="red" aria-pressed="false"/);
  });

  it('« Ligne droite » est une bascule du crayon, montrée par un trait et non par du texte', () => {
    const on = tabs({ tool: 'pencil', straight: true });
    expect(on).toMatch(
      /data-action="toggle-line" aria-pressed="true" aria-label="Ligne droite"[^>]*><svg/,
    );
    expect(on).not.toContain('>Ligne droite<');
    expect(on).not.toContain('data-tool="line"');
    expect(tabs({ tool: 'pencil' })).toMatch(/data-action="toggle-line" aria-pressed="false"/);
    expect(tabs({ tool: 'empty', straight: true })).toMatch(
      /data-action="toggle-line" aria-pressed="false"/,
    );
  });

  it('la gomme est une icône à droite des couleurs', () => {
    const html = tabs();
    expect(html).not.toContain('>Gomme<');
    expect(html).toMatch(/data-tool="eraser"[^>]*aria-label="Gomme"[^>]*><svg/);
    expect(html.indexOf('data-ink="blue"')).toBeLessThan(html.indexOf('data-tool="eraser"'));
  });

  it('en duel les deux onglets gardent la même hauteur', () => {
    expect(tabs({ fixed: true })).toContain('side-tabs is-fixed');
    expect(tabs()).not.toContain('is-fixed');
  });

  it('la classe du bouton gomme n’entre pas en collision avec celle de la grille (tool-eraser)', () => {
    // La grille porte « tool-<outil> » : un bouton qui réutiliserait « tool-eraser » recevrait les mêmes
    // règles CSS que la grille, et inversement (la grille rétrécissait à la taille d'un bouton).
    expect(tabs({ tool: 'eraser' })).not.toContain('tool-eraser');
    expect(playBoardSvg({ ...baseView, tool: 'eraser' })).toContain('tool-eraser');
  });

  it('désactiver un outil ramène au crayon sur l’onglet « Crayon », au jeu sinon', () => {
    expect(restingTool('pencil')).toBe('pencil');
    expect(restingTool('gems')).toBeNull();
  });

  it('seuls crayon, gomme et vide dessinent', () => {
    expect(isDrawingTool(null)).toBe(false);
    expect(isDrawingTool('simulate')).toBe(false);
    expect(isDrawingTool('fire')).toBe(false);
    for (const tool of ['pencil', 'eraser', 'empty'] as const) {
      expect(isDrawingTool(tool)).toBe(true);
    }
  });
});

describe('autour de la grille', () => {
  it('« Tir » est au-dessus de la grille', () => {
    expect(fireBarHtml(null)).toMatch(/data-tool="fire" aria-pressed="false"/);
    expect(fireBarHtml('fire')).toMatch(/data-tool="fire" aria-pressed="true"/);
    expect(fireBarHtml(null, true)).toContain('disabled');
  });

  it('le pied de grille porte « Soumettre » à gauche et les deux cases à cocher à droite', () => {
    const html = footerHtml({
      showNotes: true,
      showGems: false,
      actions: '<button data-action="ask-submit">Soumettre</button>',
    });
    expect(html).toContain('data-toggle="notes" checked');
    expect(html).not.toContain('data-toggle="gems" checked');
    expect(html.indexOf('data-action="ask-submit"')).toBeLessThan(
      html.indexOf('data-toggle="notes"'),
    );
    expect(html).not.toContain('data-action="undo"');
  });
});

describe('grille de jeu unique', () => {
  it('sans outil : les repères tirent et les cases se sondent', () => {
    const html = playBoardSvg(baseView);
    expect(html).toContain('data-fire="1"');
    expect(html).toContain('data-probe="A1"');
    expect(html).not.toContain('data-hypo');
  });

  it('avec un outil de dessin : plus de sonde, les repères tirent encore', () => {
    const html = playBoardSvg({ ...baseView, tool: 'empty' });
    expect(html).not.toContain('data-probe');
    expect(html).toContain('data-fire="1"');
  });

  it('un outil de dessin met en mode notes, sinon en mode gemmes', () => {
    expect(playBoardSvg({ ...baseView, tool: 'pencil' })).toContain('mode-notes');
    expect(playBoardSvg({ ...baseView, tool: null })).toContain('mode-gems');
    expect(playBoardSvg({ ...baseView, tool: 'simulate' })).toContain('mode-gems');
  });

  it('avec l’outil « Tir » : repères et cases tirent, en mode gemmes', () => {
    const html = playBoardSvg({ ...baseView, tool: 'fire' });
    expect(html).toContain('data-fire="1"');
    expect(html).toContain('data-probe="A1"');
    expect(html).toContain('tool-fire');
    expect(html).toContain('mode-gems');
  });

  it('en simulation : les repères testent sur les gemmes du joueur', () => {
    const html = playBoardSvg({ ...baseView, tool: 'simulate' });
    expect(html).toContain('data-hypo="1"');
    expect(html).not.toContain('data-fire');
  });
});

describe('bulle de confirmation du tir', () => {
  it('sans tir annoncé : aucune bulle', () => {
    expect(playBoardSvg(baseView)).not.toContain('shot-bubble');
  });

  it('annonce un laser : « Tirer en E ? » au-dessus du repère, qui est entouré en vert', () => {
    const html = playBoardSvg({
      ...baseView,
      bubble: { target: { kind: 'fire', label: 'E' }, mode: 'fire' },
    });
    // La queue est en bas : la bulle est au-dessus du repère.
    expect(html).toContain('class="shot-bubble from-bottom"');
    expect(html).toContain('>Tirer en E ?<');
    expect(html).toContain('class="pending-ring"');
    // Un repère du haut n'a pas de place au-dessus : la bulle passe au-dessous.
    const top = playBoardSvg({
      ...baseView,
      bubble: { target: { kind: 'fire', label: '3' }, mode: 'fire' },
    });
    expect(top).toContain('class="shot-bubble from-top"');
    // Elle laisse passer le pointeur : le second clic tombe sur le repère.
    expect(html.indexOf('shot-bubble')).toBeGreaterThan(html.indexOf('data-fire="E"'));
  });

  it('annonce une sonde : « Tirer en E4 ? » au-dessus de la case, ou en dessous en haut de grille', () => {
    const middle = playBoardSvg({
      ...baseView,
      bubble: { target: { kind: 'probe', cell: 'E4' }, mode: 'fire' },
    });
    expect(middle).toContain('>Tirer en E4 ?<');
    expect(middle).toContain('from-bottom');
    expect(middle).toContain('class="pending-ring"');
    const top = playBoardSvg({
      ...baseView,
      bubble: { target: { kind: 'probe', cell: 'A4' }, mode: 'fire' },
    });
    expect(top).toContain('from-top');
  });

  it("hors de son tour : « Pré-tirer en B4 ? », puis la bulle neutre d'un tir enregistré", () => {
    const target = { kind: 'probe', cell: 'B4' } as const;
    const ask = playBoardSvg({ ...baseView, bubble: { target, mode: 'prefire' } });
    expect(ask).toContain('>Pré-tirer en B4 ?<');
    expect(ask).not.toContain('is-waiting');
    const waiting = playBoardSvg({ ...baseView, bubble: { target, mode: 'waiting' } });
    expect(waiting).toContain('>En attente de votre tour<');
    expect(waiting).toMatch(/class="shot-bubble from-\w+ is-waiting"/);
    expect(waiting).toContain('class="pending-ring is-waiting"');
  });

  it('un repère ou une case inconnus ne dessinent rien', () => {
    expect(
      playBoardSvg({
        ...baseView,
        bubble: { target: { kind: 'fire', label: 'ZZ' }, mode: 'fire' },
      }),
    ).not.toContain('shot-bubble');
    expect(
      playBoardSvg({
        ...baseView,
        bubble: { target: { kind: 'probe', cell: 'Z99' }, mode: 'fire' },
      }),
    ).not.toContain('shot-bubble');
  });
});

describe('apparition animée des marques', () => {
  const shot: ShotRecord = {
    n: 1,
    entry: '1',
    exit: '11',
    color: 'red',
    path: [],
  } as unknown as ShotRecord;
  const probe: ProbeRecord = { cell: 'E4', content: 'nothing' } as ProbeRecord;

  it("anime seulement les pastilles du dernier tir, pas celles d'avant", () => {
    const fresh = playBoardSvg({ ...baseView, shots: [shot], fresh: { shot: 1, probe: null } });
    // Le tir (pastille d'entrée) apparaît d'abord, le résultat (pastille de sortie) 0,5 s plus tard.
    expect(fresh).toContain('class="pop"');
    expect(fresh).toContain('class="pop pop-late"');
    const old = playBoardSvg({ ...baseView, shots: [shot] });
    expect(old).not.toContain('class="pop"');
  });

  it('anime la marque de la case qui vient d’être sondée', () => {
    const fresh = playBoardSvg({
      ...baseView,
      probes: [probe],
      fresh: { shot: null, probe: 'E4' },
    });
    expect(fresh).toContain('probe-nothing pop');
    expect(playBoardSvg({ ...baseView, probes: [probe] })).not.toContain('pop');
  });
});

describe('boutons de la gemme sélectionnée', () => {
  const place = (gem: GemId, rotation: 0 | 1 | 2 | 3, col: number, row: number) => ({
    ...emptySolution(),
    [gem]: { gem, orientation: { rotation, flipped: false }, col, row },
  });
  const rotateButtonCenter = (solution: ReturnType<typeof emptySolution>, gem: GemId) => {
    const html = gemButtonsSvg({ solution, selected: gem });
    const match = /data-action="rotate".*?<circle cx="([\d.-]+)" cy="([\d.-]+)"/.exec(html);
    return match ? [Number(match[1]), Number(match[2])] : null;
  };

  it('le bouton de rotation ne bouge pas quand on fait tourner la gemme', () => {
    for (const gem of [
      'blue-triangle',
      'red-parallelogram',
      'white-triangle',
      'black-body',
    ] as const) {
      let solution = place(gem, 0, 3, 3);
      const first = rotateButtonCenter(solution, gem);
      expect(first).not.toBeNull();
      for (let turn = 0; turn < 4; turn++) {
        solution = rotateGem(solution, gem);
        expect(rotateButtonCenter(solution, gem)).toEqual(first);
      }
    }
  });

  it('le bouton se pose au coin haut-droit de la gemme (0,15 case vers l’extérieur), sans décalage', () => {
    const expected: [GemId, [number, number]][] = [
      // Boîte 4 × 2 en (3, 3) : coin haut-droit (7, 3).
      ['blue-triangle', [7.15, 2.85]],
      ['white-triangle', [7.15, 2.85]],
      // Boîte 3 × 1 : coin (6, 3).
      ['red-parallelogram', [6.15, 2.85]],
      // Boîte 2 × 2 : coin (5, 3).
      ['yellow-triangle', [5.15, 2.85]],
      // Boîte 2 × 1, axe sur la case de droite : le bouton ne déborde pas d'une case vers la droite.
      ['black-body', [5.15, 2.85]],
      ['diamond', [5.15, 2.85]],
    ];
    for (const [gem, [x, y]] of expected) {
      const [cx, cy] = rotateButtonCenter(place(gem, 0, 3, 3), gem) ?? [];
      expect(cx).toBeCloseTo(x, 5);
      expect(cy).toBeCloseTo(y, 5);
    }
  });

  it('le losange blanc n’a pas de bouton de rotation', () => {
    const html = gemButtonsSvg({
      solution: place('white-rhombus', 0, 3, 3),
      selected: 'white-rhombus',
    });
    expect(html).not.toContain('data-action="rotate"');
  });

  it('la gemme rouge garde son bouton de retournement', () => {
    const html = gemButtonsSvg({
      solution: place('red-parallelogram', 0, 3, 3),
      selected: 'red-parallelogram',
    });
    expect(html).toContain('data-action="rotate"');
    expect(html).toContain('data-action="flip"');
  });
});

describe('réserve des gemmes', () => {
  it('ne montre que les gemmes pas encore posées', () => {
    const view = { solution: emptySolution(), selected: null, issues: [] };
    const html = trayHtml(view);
    for (const gem of BASE_GEM_IDS) expect(html).toContain(`data-gem="${gem}"`);
    for (const gem of EXTENSION_GEM_IDS) expect(html).not.toContain(`data-gem="${gem}"`);
    const placed = {
      ...view.solution,
      'blue-triangle': {
        gem: 'blue-triangle' as const,
        orientation: { rotation: 0 as const, flipped: false },
        col: 0,
        row: 0,
      },
    };
    expect(trayHtml({ ...view, solution: placed })).not.toContain('data-gem="blue-triangle"');
  });
});
