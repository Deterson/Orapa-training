/**
 * Point d'entrée de l'arbitre dans Supabase (Edge Function `arbiter`, moteur Deno). `npm run arbiter:build` en
 * fait un seul fichier avec les règles du jeu : supabase/functions/arbiter/index.ts. La publication se fait sans
 * vérification du jeton par Supabase (`--no-verify-jwt`) : l'arbitre s'en charge, avec les anciennes et les nouvelles clés.
 */
import { createArbiter } from './handler';
import { connectSupabase, secretKeyFrom } from './supabase';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const env = (name: string): string | undefined => Deno.env.get(name);
const url = env('SUPABASE_URL');
const secretKey = secretKeyFrom(env);
if (!url || !secretKey) throw new Error('Supabase ne fournit pas son adresse ou sa clé secrète.');

Deno.serve(createArbiter(connectSupabase({ url, secretKey })));
