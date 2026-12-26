import { defineConfig } from 'vite';

/**
 * Construit l'arbitre du duel en ligne : un seul fichier, sans dépendance, pour l'Edge Function Supabase.
 * Nommé `index.ts`, le point d'entrée que la CLI Supabase attend.
 */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'arbiter/main.ts',
    target: 'es2023',
    outDir: 'supabase/functions/arbiter',
    rollupOptions: { output: { entryFileNames: 'index.ts' } },
  },
});
