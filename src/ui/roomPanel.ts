/**
 * Duel en ligne, avant la partie : la page des salles (créer, retrouver les siennes) et la salle elle-même
 * (lien d'invitation, état de l'adversaire, son propre plateau). La construction du plateau est la page
 * « Plateau » du duel contre l'IA (`duelSetupPage`), avec la barre de la salle au-dessus. Une fois les deux
 * plateaux validés, la partie se joue dans la vue de jeu habituelle, avec `onlineBarHtml` dans sa barre.
 */
import type { RoomSnapshot } from '../backend/roomSync';
import type { Room } from '../backend/rooms';
import type { Extensions, Placement } from '../game/gems';
import type { OnlineView } from '../game/onlineDuel';
import { ownBoardSvg } from './duelPanel';
import { formatDate } from './format';
import { escapeHtml } from './html';
import { roomQrHtml } from './roomQr';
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

export function extensionsText(extensions: Readonly<Extensions>): string {
  const names = [
    extensions.diamond ? t.extensions.diamond : '',
    extensions.blackBody ? t.extensions.blackBody : '',
  ];
  return names.filter(Boolean).join(' · ') || t.extensions.none;
}

/** Où en est cette salle, dans la liste : l'adversaire, puis le tour, puis l'issue. */
export function roomStatusText(room: Room): string {
  if (room.result) return t.duel[room.result];
  if (room.board && room.opponentReady) return room.myTurn ? t.online.myTurn : t.online.theirTurn;
  return opponentText(room);
}

export function opponentText(room: Pick<Room, 'opponentJoined' | 'opponentReady'>): string {
  if (room.opponentReady) return t.online.ready;
  return room.opponentJoined ? t.online.placing : t.online.absent;
}

function roomItem(room: Room): string {
  return `<li class="home-remote">
    <p class="hc-line"><span class="ext-chip">${extensionsText(room.extensions)}</span> <span class="turn-chip${room.myTurn ? ' is-mine' : ''}">${roomStatusText(room)}</span> · <span class="hc-date">${escapeHtml(formatDate(room.createdAt))}</span></p>
    <div class="actions"><button type="button" data-action="open-room" data-code="${escapeHtml(room.code)}">${room.result ? t.online.see : t.actions.resume}</button></div>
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

/** Le tour ; rien une fois la partie finie (le titre du résultat dit l'issue). */
export function gameText(game: Pick<OnlineView, 'status' | 'myTurn' | 'lastTurn'>): string {
  if (game.status !== 'playing') return '';
  if (game.myTurn) return t.online.myTurn;
  return game.lastTurn ? t.online.theirLastTurn : t.online.theirTurn;
}

/** Titre d'une fin sans proposition (abandon, forfait) ; null si la partie s'est finie sur une proposition. */
export function endingText({
  status,
  ending,
}: Pick<OnlineView, 'status' | 'ending'>): string | null {
  return ending && (status === 'won' || status === 'lost') ? t.online.ending[ending][status] : null;
}

/** Fenêtre de confirmation de l'abandon. */
export function resignModal(): string {
  return `<div class="modal-backdrop" data-modal-backdrop><div class="modal" role="alertdialog" aria-modal="true" aria-label="${t.online.resignTitle}"><p class="modal-title">${t.online.resignTitle}</p><div class="actions"><button type="button" class="danger" data-action="modal-confirm">${t.online.resign}</button><button type="button" class="ghost" data-action="modal-cancel">${t.modal.cancel}</button></div></div></div>`;
}

/** L'adversaire : absent, ou son avancée avec un point plein (connecté) ou creux (déconnecté). */
function opponentChip({ room, game, opponentOnline }: RoomSnapshot): string {
  if (!room.opponentJoined) return `<span class="turn-chip">${t.online.absent}</span>`;
  const presence = opponentOnline ? t.online.online : t.online.offline;
  const text = room.opponentReady && !game ? t.online.ready : t.online.opponent;
  return `<span class="turn-chip"><span class="presence${opponentOnline ? ' is-on' : ''}" role="img" aria-label="${presence}" title="${presence}"></span>${text}</span>`;
}

/** Pastille du tour, seule en plein écran ; vide une fois la partie finie. */
export function turnChip(game: Pick<OnlineView, 'status' | 'myTurn' | 'lastTurn'>): string {
  const text = gameText(game);
  return text ? `<span class="turn-chip${game.myTurn ? ' is-mine' : ''}">${text}</span>` : '';
}

/** Partie en ligne : l'adversaire et le tour, dans la barre de la partie. */
export function onlineBarHtml(snapshot: RoomSnapshot): string {
  const turn = snapshot.game ? turnChip(snapshot.game) : '';
  return `<span class="online-bar" role="status"><span class="ext-chip duel-chip">${t.online.title}</span>${opponentChip(snapshot)}${turn}</span>`;
}

/** Barre de la salle avant la partie : le lien tant que l'adversaire manque, les extensions, l'adversaire. */
export function roomBarHtml({ link, copied, ...snapshot }: RoomBarModel): string {
  const { room } = snapshot;
  const invite = room.opponentJoined
    ? ''
    : `<div class="code-row room-link"><label class="code-label">${t.online.link}<input type="text" id="room-link" readonly value="${escapeHtml(link)}" /></label><button type="button" class="ghost" data-action="copy-room-link">${copied ? t.duel.copied : t.duel.copy}</button></div>${roomQrHtml(link)}`;
  return `<div class="room-bar">${invite}<span class="ext-chip" title="Extensions">${extensionsText(room.extensions)}</span><span role="status">${opponentChip(snapshot)}</span></div>`;
}

/** Son plateau validé : il ne bouge plus, on attend l'adversaire. */
export function roomBoardPage(bar: string, board: readonly Placement[]): string {
  return `<article class="duel-setup">
    <h1 class="setup-title">${t.duel.ownBoard}</h1>
    ${bar}
    <div class="room-board">${ownBoardSvg({ board, shots: [], probes: [], fresh: { shot: null, probe: null } })}</div>
  </article>`;
}

/** La salle ne s'ouvre pas : la raison, et « Réessayer » si cela peut servir. */
export function roomProblemPage(message: string, retry: boolean): string {
  return `<div class="home">
    <h1 class="setup-title">${t.online.title}</h1>
    <p class="warning" role="alert">${message}${retry ? ` <button type="button" class="ghost" data-action="retry-room">${t.home.retry}</button>` : ''}</p>
  </div>`;
}
