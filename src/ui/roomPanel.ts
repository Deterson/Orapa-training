/**
 * Duel en ligne, avant la partie : la page des salles (créer, retrouver les siennes) et la salle elle-même
 * (lien d'invitation, état de l'adversaire, son propre plateau). La construction du plateau est la page
 * « Plateau » du duel contre l'IA (`duelSetupPage`), avec la barre de la salle au-dessus.
 */
import type { RoomSnapshot } from '../backend/roomSync';
import type { Room } from '../backend/rooms';
import type { Extensions } from '../game/gems';
import type { OnlineView } from '../game/onlineDuel';
import { ownBoardSvg } from './duelPanel';
import { formatDate } from './format';
import { escapeHtml } from './html';
import { t } from './strings';

export interface RoomsModel {
  /** Cases cochées pour la salle à créer. */
  extensions: Readonly<Extensions>;
  /** Une salle est en train d'être créée. */
  creating: boolean;
  rooms: readonly Room[];
  /** Message d'erreur, vide sinon. */
  notice: string;
}

function extensionsText(extensions: Readonly<Extensions>): string {
  const names = [
    extensions.diamond ? t.extensions.diamond : '',
    extensions.blackBody ? t.extensions.blackBody : '',
  ];
  return names.filter(Boolean).join(' · ') || t.extensions.none;
}

export function opponentText(room: Pick<Room, 'opponentJoined' | 'opponentReady'>): string {
  if (room.opponentReady) return t.online.ready;
  return room.opponentJoined ? t.online.placing : t.online.absent;
}

function roomItem(room: Room): string {
  return `<li class="home-remote">
    <p class="hc-line"><span class="ext-chip">${extensionsText(room.extensions)}</span> · ${opponentText(room)} · <span class="hc-date">${escapeHtml(formatDate(room.createdAt))}</span></p>
    <div class="actions"><button type="button" data-action="open-room" data-code="${escapeHtml(room.code)}">${t.actions.resume}</button></div>
  </li>`;
}

export function roomsPage(model: RoomsModel): string {
  const check = (id: string, checked: boolean, label: string): string =>
    `<label class="check"><input type="checkbox" id="${id}"${checked ? ' checked' : ''} />${label}</label>`;
  const mine =
    model.rooms.length === 0
      ? ''
      : `<section class="home-others" aria-label="${t.online.mine}"><h2>${t.online.mine}</h2><ul class="home-list">${model.rooms.map(roomItem).join('')}</ul></section>`;
  return `<div class="home">
    <h1 class="setup-title">${t.online.title}</h1>
    <div>${check('room-ext-diamond', model.extensions.diamond, t.options.diamond)}${check('room-ext-black', model.extensions.blackBody, t.options.blackBody)}</div>
    <button type="button" class="big" data-action="create-room"${model.creating ? ' disabled' : ''}>${t.online.create}</button>
    ${model.notice ? `<p class="warning" role="alert">${model.notice}</p>` : ''}
    ${mine}
  </div>`;
}

export interface RoomBarModel extends RoomSnapshot {
  /** Lien d'invitation complet. */
  link: string;
  /** Le lien vient d'être copié. */
  copied: boolean;
}

/** Le tour, ou l'issue une fois la partie finie. */
export function gameText(game: Pick<OnlineView, 'status' | 'myTurn'>): string {
  if (game.status !== 'playing') return t.duel[game.status];
  return game.myTurn ? t.online.myTurn : t.online.theirTurn;
}

/** L'adversaire : absent, ou son avancée avec un point plein (connecté) ou creux (déconnecté). */
function opponentChip({ room, game, opponentOnline }: RoomSnapshot): string {
  if (!room.opponentJoined) return `<span class="turn-chip">${t.online.absent}</span>`;
  const presence = opponentOnline ? t.online.online : t.online.offline;
  const text = room.opponentReady && !game ? t.online.ready : t.online.opponent;
  return `<span class="turn-chip"><span class="presence${opponentOnline ? ' is-on' : ''}" role="img" aria-label="${presence}" title="${presence}"></span>${text}</span>`;
}

/** Barre de la salle : le lien tant que l'adversaire manque, les extensions, l'adversaire, puis le tour. */
export function roomBarHtml({ link, copied, ...snapshot }: RoomBarModel): string {
  const { room, game } = snapshot;
  const invite = room.opponentJoined
    ? ''
    : `<div class="code-row room-link"><label class="code-label">${t.online.link}<input type="text" id="room-link" readonly value="${escapeHtml(link)}" /></label><button type="button" class="ghost" data-action="copy-room-link">${copied ? t.duel.copied : t.duel.copy}</button></div>`;
  const turn = game
    ? `<span class="turn-chip${game.myTurn ? ' is-mine' : ''}">${gameText(game)}</span>`
    : '';
  return `<div class="room-bar">${invite}<span class="ext-chip" title="Extensions">${extensionsText(room.extensions)}</span><span class="room-status" role="status">${opponentChip(snapshot)}${turn}</span></div>`;
}

/** Son plateau validé : il ne bouge plus, et les questions de l'adversaire s'y marquent. */
export function roomBoardPage(bar: string, { room, game }: RoomSnapshot): string {
  const board = room.board ?? [];
  const { shots, probes } = game?.theirs ?? { shots: [], probes: [] };
  const guess = game?.reveal?.guess ?? null;
  return `<article class="duel-setup">
    <h1 class="setup-title">${t.duel.ownBoard}</h1>
    ${bar}
    <div class="room-board">${ownBoardSvg({ board, shots, probes, guess, fresh: { shot: null, probe: null } })}</div>
  </article>`;
}

/** La salle ne s'ouvre pas : la raison, et « Réessayer » si cela peut servir. */
export function roomProblemPage(message: string, retry: boolean): string {
  return `<div class="home">
    <h1 class="setup-title">${t.online.title}</h1>
    <p class="warning" role="alert">${message}${retry ? ` <button type="button" class="ghost" data-action="retry-room">${t.home.retry}</button>` : ''}</p>
  </div>`;
}
