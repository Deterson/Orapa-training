import './style.css';
import { connectBackend } from './backend';
import { readConfig } from './backend/config';
import { startApp } from './ui/app';
import { initColorblind } from './ui/colorblind';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Élément #app introuvable');
}

// Le mode daltonien (palette et motifs) s'applique avant que la première grille ne soit dessinée.
initColorblind();

const app = startApp(root, __APP_VERSION__, {
  accountsConfigured: readConfig(import.meta.env) !== null,
});

// Le jeu démarre tout de suite ; la connexion Google est branchée dès que le backend est prêt
// (et seulement si le site est configuré : voir docs/backend.md).
void connectBackend().then((backend) => {
  if (backend) app.attachBackend(backend);
  else app.backendUnavailable();
});
