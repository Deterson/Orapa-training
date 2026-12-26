/**
 * Duel en ligne sans y jouer : le choix à l'arrivée (rejoindre, ou regarder), puis la partie vue par un
 * spectateur, une feuille par joueur (ses tirs, leurs réponses, ses notes), sans ses gemmes. Les plateaux
 * apparaissent à la fin.
 */
import type { WatchSnapshot } from '../backend/roomWatch';
import type { RoomLook } from '../backend/rooms';
import type { Seat, Sheet, SpectatorView } from '../game/onlineDuel';
import { boardFrame, entryLabelsSvg, probeMarksSvg } from './board';
import { ownBoardSvg } from './duelPanel';
import { probeCardHtml, shotCardHtml } from './historyCards';
import { notesLayerSvg } from './notesLayer';
import { extensionsText } from './roomPanel';
import { t } from './strings';

const SEATS: readonly Seat[] = ['host', 'guest'];
const other = (seat: Seat): Seat => (seat === 'host' ? 'guest' : 'host');
const chip = (text: string, extra = ''): string =>
  text ? `<span class="turn-chip${extra}">${text}</span>` : '';

/** À l'arrivée par un lien, quand une place est libre. */
export function roomChoicePage(look: RoomLook): string {
  return `<div class="home">
    <h1 class="setup-title">${t.online.title}</h1>
    <p><span class="ext-chip" title="Extensions">${extensionsText(look.extensions)}</span></p>
    <div class="actions"><button type="button" class="big" data-action="join-room">${t.online.join}</button><button type="button" class="ghost big" data-action="watch-room">${t.online.spectator}</button></div>
  </div>`;
}

/** Où en est la partie : le tour, ou son issue. */
export function spectatorText(game: SpectatorView): string {
  const { result, ending, turn, lastTurn } = game;
  if (result === null) {
    if (turn === null) return '';
    return lastTurn
      ? t.online.lastTurnOf(t.online.players[turn])
      : t.online.turnOf(t.online.players[turn]);
  }
  if (result === 'draw') return t.duel.draw;
  const wins = t.online.winner(t.online.players[result]);
  return ending ? `${wins} (${t.online.endedBy[ending]})` : wins;
}

/** Les questions d'un joueur, dans l'ordre. */
function questionsHtml(sheet: Sheet): string {
  const state = { selected: false, fresh: false };
  const cards = [
    ...sheet.shots.map((shot) => ({ n: shot.n, html: shotCardHtml(shot, state, shot.entry) })),
    ...sheet.probes.map((probe) => ({ n: probe.n, html: probeCardHtml(probe, state) })),
  ].sort((a, b) => a.n - b.n);
  return `<ol class="history watch-history" inert>${cards.map(({ html }) => html).join('')}</ol>`;
}

function sheetHtml(seat: Seat, game: SpectatorView): string {
  const sheet = game.sheets[seat];
  const { shots, probes, notes } = sheet;
  const name = t.online.players[seat];
  // Une fois la partie finie : le plateau que ce joueur cherchait, avec sa proposition.
  const svg = game.reveal
    ? ownBoardSvg({
        board: game.reveal[other(seat)].board,
        guess: game.reveal[seat].guess,
        shots,
        probes,
        fresh: { shot: null, probe: null },
      })
    : boardFrame(
        name,
        `<g class="board-notes">${notesLayerSvg(notes)}</g>${probeMarksSvg(probes)}${entryLabelsSvg({ shots, selected: null }, 'fire', false)}`,
        'own-svg',
      );
  return `<section class="watch-sheet" aria-label="${name}"><p class="own-title">${name}</p>${svg}${questionsHtml(sheet)}</section>`;
}

export function spectatorPage({ look, game }: WatchSnapshot): string {
  const progress = (seat: Seat): string => {
    const absent = seat === 'guest' && look.free;
    const step = absent ? t.online.missing : look.ready[seat] ? t.online.set : t.online.preparing;
    return chip(`${t.online.players[seat]} : ${step}`);
  };
  const status = game ? chip(spectatorText(game)) : SEATS.map(progress).join('');
  const join = look.free
    ? `<button type="button" data-action="join-room">${t.online.join}</button>`
    : '';
  const sheets = game
    ? `<div class="watch-sheets">${SEATS.map((seat) => sheetHtml(seat, game)).join('')}</div>`
    : '';
  return `<article class="watch">
    <h1 class="setup-title">${t.online.title}</h1>
    <div class="room-bar"><span class="ext-chip duel-chip">${t.online.spectator}</span><span class="ext-chip" title="Extensions">${extensionsText(look.extensions)}</span><span class="online-bar" role="status">${status}</span>${join}</div>
    ${sheets}
  </article>`;
}
