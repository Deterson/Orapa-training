/** Envoie les notes du joueur aux spectateurs, sans se presser : la dernière version, une fois le crayon posé. */
import { type Notes, isEmpty } from '../game/notes';

/** Délai après le dernier changement (ms). */
export const SHEET_DELAY_MS = 3_000;
/** La base refuse au-delà de 100 000 caractères ; elle les écrit un peu plus au large que `JSON.stringify`. */
const MAX_SHEET = 60_000;

/** Les notes à envoyer : coordonnées au centième de case, et sans les plus vieux traits si c'est trop lourd. */
export function sheetOf(notes: Notes): Notes {
  const round = (value: number): number => Math.round(value * 100) / 100;
  const strokes = notes.strokes.map(({ ink, points }) => ({
    ink,
    points: points.map(([x, y]): [number, number] => [round(x), round(y)]),
  }));
  let size = JSON.stringify(strokes).length;
  let from = 0;
  while (size > MAX_SHEET) size -= JSON.stringify(strokes[from++]).length + 1;
  return { marks: notes.marks, strokes: strokes.slice(from) };
}

export interface SheetSender {
  push(notes: Notes): void;
  stop(): void;
}

export function createSheetSender(send: (notes: Notes) => Promise<void>): SheetSender {
  let sent: Notes | null = null;
  let next: Notes | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (!next || next === sent) return;
    const notes = next;
    sent = notes;
    // Un échec attend le prochain changement : ces notes ne servent qu'aux spectateurs.
    send(sheetOf(notes)).catch(() => {
      if (sent === notes) sent = null;
    });
  };

  return {
    push: (notes) => {
      // Rien à dire d'une feuille encore vierge.
      if (notes === next || (next === null && isEmpty(notes))) return;
      next = notes;
      clearTimeout(timer);
      timer = setTimeout(flush, SHEET_DELAY_MS);
    },
    stop: flush,
  };
}
