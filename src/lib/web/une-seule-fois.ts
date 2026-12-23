import "server-only";
import { CLE_ENVOI, isRedirect } from "@/lib/web/coupure-reseau";

/**
 * Une seule exécution par clé d'envoi (audit du 23/12, chantier 5, tour 7). Le formulaire joint une clé
 * (`sansCoupure(action, { uneFois: true })`) qui reste la même quand la saisie est renvoyée après une coupure de réseau
 * ou envoyée deux fois de suite. Le serveur garde le résultat de la première exécution 15 minutes et le rend au second
 * envoi sans refaire l'écriture (pas de deuxième contact, de deuxième fiche ni de deuxième e-mail).
 * Limite : mémoire d'un seul processus (ALTAIR tourne en un seul conteneur) ; un redémarrage efface ces clés.
 */
const DUREE_MS = 15 * 60_000;
const MAX = 5_000;
const vus = new Map<string, { quand: number; resultat: Promise<unknown> }>();

/** Clé valide : un identifiant aléatoire (UUID) ; toute autre valeur est ignorée et l'action s'exécute normalement. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function uneSeuleFois<T>(f: FormData, userId: string, run: () => Promise<T>): Promise<T> {
  const brute = f.get(CLE_ENVOI);
  if (typeof brute !== "string" || !UUID.test(brute)) return run();
  const now = Date.now();
  for (const [k, v] of vus) {
    if (now - v.quand > DUREE_MS || vus.size > MAX) vus.delete(k);
    else break; // Map ordonnée par insertion : les suivantes sont plus récentes.
  }
  const cle = `${userId}:${brute}`;
  const deja = vus.get(cle);
  if (deja) return deja.resultat as Promise<T>;
  const resultat = run();
  vus.set(cle, { quand: now, resultat });
  // Une panne (exception) ne bloque pas un nouvel essai : la clé est oubliée. Une redirection est la réponse d'une création
  // réussie (commande, inventaire, fiche) : elle est gardée, le renvoi ouvre la même page sans créer de double.
  resultat.catch((e: unknown) => {
    if (!isRedirect(e)) vus.delete(cle);
  });
  return resultat;
}

/** Pour les tests. */
export function oublierEnvois() {
  vus.clear();
}
