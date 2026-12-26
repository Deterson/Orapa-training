import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist', 'supabase/functions', 'node_modules', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Le code du site n'embarque jamais celui de l'arbitre, qui tourne sur le serveur avec la clé secrète.
    files: ['src/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['**/arbiter/*'] }] },
  },
  {
    files: ['arbiter/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // La logique du jeu ne doit jamais dépendre du navigateur (voir CLAUDE.md).
    files: ['src/game/**/*.ts'],
    languageOptions: { globals: {} },
    rules: {
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'localStorage',
        'sessionStorage',
        'navigator',
      ],
    },
  },
  {
    files: ['vite.config.ts', 'vite.arbiter.config.ts', 'eslint.config.js', 'tests/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
