import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { privacyPage } from '../src/ui/privacy';

describe('page de confidentialité', () => {
  it('ne contient que le titre et le bouton de suppression du compte', () => {
    const html = privacyPage('idle');
    expect(html).toContain('data-action="ask-delete-account"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toMatch(/<h2|<ul|<a /);
  });

  it('demande une confirmation avant de supprimer', () => {
    expect(privacyPage('idle')).not.toContain('confirm-delete-account');
    const confirm = privacyPage('confirm');
    expect(confirm).toContain('data-action="confirm-delete-account"');
    expect(confirm).toContain('data-action="cancel-delete-account"');
  });

  it('gère la suppression en cours et son échec', () => {
    expect(privacyPage('busy')).toContain('Suppression…');
    const failed = privacyPage('error');
    expect(failed).toContain('Suppression impossible');
    expect(failed).toContain('data-action="ask-delete-account"');
  });
});

/** Fichiers du dépôt qui finissent dans le navigateur ou dans git : aucun secret n'y a sa place. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('secrets', () => {
  const published = [...files('src'), '.env.example', 'index.html', 'vite.config.ts'];

  it('aucune clé de service ni secret Supabase dans le code du site', () => {
    for (const path of published) {
      const text = readFileSync(path, 'utf-8');
      expect(text, path).not.toMatch(/service_role/i);
      expect(text, path).not.toMatch(/sb_secret_/);
      // Un jeton JWT (clé anon ou service) collé dans le code : trois segments base64 commençant par eyJ.
      expect(text, path).not.toMatch(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/);
    }
  });

  it("l'arbitre reste sur le serveur, et sa clé n'est pas écrite dans le code", () => {
    for (const path of files('src')) {
      expect(readFileSync(path, 'utf-8'), path).not.toMatch(/from '[^']*arbiter\//);
    }
    for (const path of [...files('arbiter'), 'vite.arbiter.config.ts']) {
      const text = readFileSync(path, 'utf-8');
      expect(text, path).not.toMatch(/sb_secret_\w/);
      expect(text, path).not.toMatch(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/);
    }
  });

  it('seules les variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY sont lues', () => {
    const used = new Set<string>();
    for (const path of published) {
      for (const match of readFileSync(path, 'utf-8').matchAll(/VITE_[A-Z_]+/g)) used.add(match[0]);
    }
    expect([...used].sort()).toEqual(['VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_URL']);
  });

  it('les fichiers .env ne sont pas suivis par git', () => {
    const ignore = readFileSync('.gitignore', 'utf-8');
    expect(ignore).toMatch(/^\.env$/m);
    expect(ignore).toMatch(/^!\.env\.example$/m);
  });
});
