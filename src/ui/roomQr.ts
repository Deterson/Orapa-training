/** Le lien d'une salle en QR code : l'autre joueur le lit avec l'appareil photo de son téléphone. */
import { encode } from 'uqr';
import { t } from './strings';

/** Affiché seulement sur écran tactile (voir `.room-qr`). Carrés noirs sur fond blanc, marge comprise. */
export function roomQrHtml(link: string): string {
  const { data, size } = encode(link, { ecc: 'M', border: 3 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return `<svg class="room-qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${t.online.qr}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
