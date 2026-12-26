/**
 * Canaux temps réel d'une salle (Supabase Realtime).
 *  - `room:<code>` : un signal vide « la salle a changé », envoyé par la base (voir
 *    supabase/migrations/…_realtime.sql), et la présence des joueurs. Jamais la partie.
 *  - `aim:<code>` : la case ou le repère que vise chaque joueur, d'un navigateur à l'autre, sans passer par la base.
 */
import type { Seat } from '../game/onlineDuel';
import { cellLabel, parseCell, parseEntryLabel } from '../game/board';
import { isRecord } from '../game/save';

export interface LiveHandlers {
  /** La salle a changé, ou la connexion vient d'être (r)établie : il faut la relire. */
  changed(): void;
  /** L'adversaire a la salle ouverte, ou non. */
  opponent(online: boolean): void;
  /** Le canal fonctionne, ou non (coupure : la bibliothèque se reconnecte seule). */
  connected(ok: boolean): void;
}

/** Ce que vise un joueur : un repère ou une case (null : rien), et son nom. */
export interface Aim {
  target: string | null;
  name: string;
}

export interface AimLink {
  /** Montre sa visée à l'adversaire ; les changements trop rapprochés sont regroupés. */
  send(aim: Aim): void;
  stop(): void;
}

export interface LiveService {
  /** Écoute une salle ; `seat` null : en spectateur. La fonction rendue arrête l'écoute. */
  watch(code: string, seat: Seat | null, handlers: LiveHandlers): () => void;
  /** Échange les visées des deux joueurs. */
  aim(code: string, seat: Seat, receive: (aim: Aim) => void): AimLink;
}

interface ChannelLike {
  on(
    type: 'broadcast',
    filter: { event: string },
    callback: (message: { payload?: unknown }) => void,
  ): ChannelLike;
  on(type: 'presence', filter: { event: 'sync' }, callback: () => void): ChannelLike;
  subscribe(callback: (status: string) => void): ChannelLike;
  track(state: Record<string, unknown>): Promise<unknown>;
  presenceState(): Record<string, readonly unknown[]>;
  send(message: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
}

/** La partie du client Supabase utilisée ici (remplaçable dans les tests). */
export interface LiveClientLike {
  realtime: { setAuth(): Promise<void> };
  channel(
    topic: string,
    options: { config: { private: boolean; presence: { key: string } } },
  ): ChannelLike;
  removeChannel(channel: ChannelLike): Promise<unknown>;
}

/** Au plus un envoi de visée par intervalle (ms). */
export const AIM_INTERVAL_MS = 200;
const MAX_NAME = 20;

/** Lit la visée reçue d'un autre joueur ; null si elle est illisible. */
export function parseAim(value: unknown): (Aim & { seat: Seat }) | null {
  if (!isRecord(value)) return null;
  const { seat, target, name } = value;
  if ((seat !== 'host' && seat !== 'guest') || typeof name !== 'string') return null;
  const from = { seat, name: name.trim().slice(0, MAX_NAME) } as const;
  if (target === null) return { ...from, target };
  if (typeof target !== 'string') return null;
  const entry = parseEntryLabel(target);
  const cell = entry ? null : parseCell(target);
  if (entry) return { ...from, target: entry.label };
  return cell && { ...from, target: cellLabel(cell) };
}

export function createLiveService(client: LiveClientLike): LiveService {
  // Un même canal ne se rouvre qu'une fois l'ancien fermé (retour dans une salle qu'on vient de quitter).
  let closing: Promise<unknown> = Promise.resolve();

  /** Ouvre un canal privé ; `status` n'est plus appelé après l'arrêt. */
  const open = (
    topic: string,
    key: string,
    bind: (channel: ChannelLike) => void,
    status: (ok: boolean, channel: ChannelLike | null) => void,
  ): (() => void) => {
    let stopped = false;
    let channel: ChannelLike | null = null;
    void (async () => {
      await closing;
      // Le canal est privé : la base vérifie que ce jeton a le droit de l'écouter.
      await client.realtime.setAuth();
      if (stopped) return;
      const opened = client.channel(topic, { config: { private: true, presence: { key } } });
      channel = opened;
      bind(opened);
      opened.subscribe((state) => {
        if (!stopped) status(state === 'SUBSCRIBED', opened);
      });
    })().catch(() => {
      if (!stopped) status(false, null);
    });
    return () => {
      stopped = true;
      if (!channel) return;
      const closed = client.removeChannel(channel).catch(() => undefined);
      closing = Promise.all([closing, closed]);
    };
  };

  return {
    watch(code, seat, handlers) {
      const opponent: Seat = seat === 'host' ? 'guest' : 'host';
      let stopped = false;
      const changed = (): void => {
        if (!stopped) handlers.changed();
      };
      const close = open(
        `room:${code}`,
        seat ?? '',
        (channel) => {
          channel.on('broadcast', { event: 'changed' }, changed);
          // Un spectateur n'a pas de présence à annoncer, mais il suit les notes des joueurs.
          if (seat === null) channel.on('broadcast', { event: 'sheet' }, changed);
          else
            channel.on('presence', { event: 'sync' }, () => {
              if (!stopped) handlers.opponent((channel.presenceState()[opponent] ?? []).length > 0);
            });
        },
        (ok, channel) => {
          handlers.connected(ok);
          if (!ok) return;
          if (seat !== null) void channel?.track({}).catch(() => undefined);
          // Un changement a pu passer pendant la coupure.
          handlers.changed();
        },
      );
      return () => {
        stopped = true;
        close();
      };
    },

    aim(code, seat, receive) {
      let ready: ChannelLike | null = null;
      let next: Aim | null = null;
      let sent = '';
      let timer: ReturnType<typeof setTimeout> | undefined;

      const flush = (): void => {
        timer = undefined;
        if (!next || !ready) return;
        const text = JSON.stringify(next);
        if (text === sent) return;
        sent = text;
        void ready
          .send({ type: 'broadcast', event: 'aim', payload: { seat, ...next } })
          .catch(() => undefined);
        timer = setTimeout(flush, AIM_INTERVAL_MS);
      };
      const close = open(
        `aim:${code}`,
        seat,
        (channel) =>
          channel.on('broadcast', { event: 'aim' }, ({ payload }) => {
            const aim = parseAim(payload);
            // Son propre second onglet envoie aussi : seul l'adversaire compte.
            if (aim && aim.seat !== seat) receive({ target: aim.target, name: aim.name });
          }),
        (ok, channel) => {
          ready = ok ? channel : null;
        },
      );
      return {
        send: (aim) => {
          next = aim;
          timer ??= setTimeout(flush, 0);
        },
        stop: () => {
          clearTimeout(timer);
          close();
        },
      };
    },
  };
}
