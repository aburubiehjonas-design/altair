/**
 * Travail unique sur TOUTES les copies de l'application (audit 360° du 23/12/2026, C12-002).
 *
 * L'application tourne en deux processus (scripts/cluster-server.cjs) : une garde en mémoire (`Set` de lectures en cours)
 * ne protège que la moitié des requêtes, et disparaît si une autre copie reçoit le second clic. Ici, la garde est un
 * verrou consultatif PostgreSQL, vu par toutes les copies et par le conteneur « worker ».
 *
 * Les verrous d'une copie vivent sur UNE connexion à part, hors du pool : une lecture Pennylane de plusieurs minutes ne
 * retient donc aucune des dix connexions des pages. Si la copie s'arrête ou perd sa connexion, PostgreSQL libère ses
 * verrous tout seul : aucun nettoyage à prévoir. Les noms déjà tenus par la copie sont aussi gardés en mémoire, parce
 * que PostgreSQL accorderait une seconde fois le même verrou à la même connexion.
 */
import { Client } from "pg";

type Etat = { client: Promise<Client> | null; tenus: Set<string>; appels: number };
// Partagé par les copies de ce module que Next.js compile dans des paquets différents (même raison que db/tenant.ts).
const CLE = Symbol.for("altair.verrous");
const etat: Etat = ((globalThis as unknown as Record<symbol, Etat | undefined>)[CLE] ??= {
  client: null,
  tenus: new Set<string>(),
  appels: 0,
});

function connexion(): Promise<Client> {
  if (etat.client) return etat.client;
  const promesse = (async () => {
    const c = new Client({
      connectionString: process.env.DATABASE_URL,
      statement_timeout: 10_000,
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
    });
    // Connexion perdue (redémarrage de la base) : la suivante repart à neuf, sans arrêter le serveur.
    c.on("error", () => {
      if (etat.client === promesse) etat.client = null;
    });
    await c.connect();
    return c;
  })();
  etat.client = promesse;
  promesse.catch(() => {
    if (etat.client === promesse) etat.client = null;
  });
  return promesse;
}

/** Ferme la connexion quand plus aucun verrou n'est tenu ni demandé (rien ne reste ouvert entre deux lectures). */
function fermerSiLibre() {
  if (etat.appels > 0 || !etat.client) return;
  const c = etat.client;
  etat.client = null;
  void c.then((x) => x.end()).catch(() => undefined);
}

/**
 * Exécute `travail` si personne d'autre ne tient `nom`, dans aucune copie ; sinon rend `{ pris: false }` tout de suite.
 * Une erreur du travail remonte telle quelle, une fois le verrou rendu.
 */
export async function siLibre<T>(
  nom: string,
  travail: () => Promise<T>,
): Promise<{ pris: true; valeur: T } | { pris: false }> {
  if (etat.tenus.has(nom)) return { pris: false };
  etat.tenus.add(nom);
  etat.appels++;
  try {
    const c = await connexion();
    const r = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok", [nom]);
    if (!r.rows[0]?.ok) return { pris: false };
    try {
      return { pris: true, valeur: await travail() };
    } finally {
      // Connexion perdue pendant le travail : le verrou est déjà tombé avec elle.
      await c.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [nom]).catch(() => undefined);
    }
  } finally {
    etat.tenus.delete(nom);
    etat.appels--;
    fermerSiLibre();
  }
}
