/**
 * Canal temps réel d'une salle (Supabase Realtime). Il porte deux choses : un signal vide « la salle a changé »,
 * envoyé par la base (voir supabase/migrations/…_realtime.sql), et la présence des joueurs. Jamais la partie.
 */
import type { Seat } from '../game/onlineDuel';

export interface LiveHandlers {
  /** La salle a changé, ou la connexion vient d'être (r)établie : il faut la relire. */
  changed(): void;
  /** L'adversaire a la salle ouverte, ou non. */
  opponent(online: boolean): void;
  /** Le canal fonctionne, ou non (coupure : la bibliothèque se reconnecte seule). */
  connected(ok: boolean): void;
}

export interface LiveService {
  /** Écoute une salle ; la fonction rendue arrête l'écoute. */
  watch(code: string, seat: Seat, handlers: LiveHandlers): () => void;
}

interface ChannelLike {
  on(type: 'broadcast', filter: { event: string }, callback: () => void): ChannelLike;
  on(type: 'presence', filter: { event: 'sync' }, callback: () => void): ChannelLike;
  subscribe(callback: (status: string) => void): ChannelLike;
  track(state: Record<string, unknown>): Promise<unknown>;
  presenceState(): Record<string, readonly unknown[]>;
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

export function createLiveService(client: LiveClientLike): LiveService {
  // Un même canal ne se rouvre qu'une fois l'ancien fermé (retour dans une salle qu'on vient de quitter).
  let closing: Promise<unknown> = Promise.resolve();

  return {
    watch(code, seat, handlers) {
      const opponent: Seat = seat === 'host' ? 'guest' : 'host';
      let stopped = false;
      let channel: ChannelLike | null = null;

      const open = async (): Promise<void> => {
        await closing;
        // Le canal est privé : la base vérifie que ce jeton est celui d'un joueur de la salle.
        await client.realtime.setAuth();
        if (stopped) return;
        const opened = client.channel(`room:${code}`, {
          config: { private: true, presence: { key: seat } },
        });
        channel = opened;
        opened
          .on('broadcast', { event: 'changed' }, () => {
            if (!stopped) handlers.changed();
          })
          .on('presence', { event: 'sync' }, () => {
            if (!stopped) handlers.opponent((opened.presenceState()[opponent] ?? []).length > 0);
          })
          .subscribe((status) => {
            if (stopped) return;
            const ok = status === 'SUBSCRIBED';
            handlers.connected(ok);
            if (!ok) return;
            void opened.track({}).catch(() => undefined);
            // Un changement a pu passer pendant la coupure.
            handlers.changed();
          });
      };
      open().catch(() => {
        if (!stopped) handlers.connected(false);
      });

      return () => {
        stopped = true;
        if (channel) closing = client.removeChannel(channel).catch(() => undefined);
      };
    },
  };
}
