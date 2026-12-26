/**
 * Relit une salle à chaque signal du canal temps réel, et de temps en temps au cas où un signal se perdrait.
 */

/** Sans canal temps réel, la salle est relue à cet intervalle (ms). */
export const OFFLINE_REFRESH_MS = 3_000;
/** Avec lui, seulement par sécurité. */
export const ONLINE_REFRESH_MS = 30_000;

export interface Poller {
  /** Relit maintenant. N'échoue jamais : une coupure se rattrape à la lecture suivante. */
  refresh(): Promise<void>;
  /** Le canal temps réel fonctionne, ou non. */
  connected(ok: boolean): void;
  stop(): void;
}

export interface PollerOptions {
  read(): Promise<void>;
  /** Page affichée ; cachée, elle ne relit rien. */
  visible?: (() => boolean) | undefined;
}

export function createPoller({
  read,
  visible = () => document.visibilityState !== 'hidden',
}: PollerOptions): Poller {
  let stopped = false;
  let connected = false;
  let wasHidden = false;
  let lastRefresh = Date.now();
  let running: Promise<void> | null = null;
  let again = false;

  const refresh = (): Promise<void> => {
    // Un signal pendant une lecture : elle a pu partir trop tôt, on relit une fois après elle.
    again = true;
    running ??= (async () => {
      while (again && !stopped) {
        again = false;
        lastRefresh = Date.now();
        try {
          await read();
        } catch {
          // Coupure passagère : la prochaine lecture réessaie.
        }
      }
      running = null;
    })();
    return running;
  };

  const timer = setInterval(() => {
    if (!visible()) {
      wasHidden = true;
      return;
    }
    const delay = connected && !wasHidden ? ONLINE_REFRESH_MS : 0;
    wasHidden = false;
    if (Date.now() - lastRefresh >= delay) void refresh();
  }, OFFLINE_REFRESH_MS);

  return {
    refresh,
    connected: (ok) => {
      connected = ok;
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
