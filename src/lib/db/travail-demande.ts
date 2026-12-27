import type { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";

/** Travail d'une demande du navigateur : connexions à la base en cours, et moment de la dernière prise ou rendue. */
export type Travail = { enCours: number; dernier: number };

/**
 * Posé par scripts/cluster-server.cjs (`chacunSesPages`, C13-240), qui a besoin de savoir si une page fermée avant la fin est
 * encore calculée : le serveur finit ses lectures même quand plus personne n'attend la réponse. Absent (développement,
 * tests, tâches) : rien n'est compté.
 */
const travailCourant = () => (globalThis as { altairDemande?: AsyncLocalStorage<Travail> }).altairDemande?.getStore();

/** À appeler avant d'attendre une connexion ; rend la fonction qui suit la connexion obtenue (rien si l'emprunt échoue). */
export function suivreEmprunt(): (client?: PoolClient) => void {
  const travail = travailCourant();
  if (!travail) return () => {};
  travail.enCours++;
  const fin = () => {
    travail.enCours--;
    travail.dernier = Date.now();
  };
  return (client) => {
    if (!client) return fin();
    const { release } = client;
    client.release = (err) => {
      // Le pilote refuse une seconde remise : elle n'est pas comptée deux fois.
      client.release = release;
      fin();
      release.call(client, err);
    };
  };
}
