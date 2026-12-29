import type { DB } from "./pool";

/**
 * Geste écrit en plusieurs morceaux : gardé en entier, ou pas du tout (C12-354). Déjà dans la transaction de l'appelant, il en
 * fait partie ; sinon il ouvre la sienne. Sans cela, un arrêt entre deux morceaux laissait par exemple une alerte dans la
 * cloche sans l'envoi au téléphone, et le contrôle des doublons empêchait ensuite de la renvoyer.
 */
export function toutOuRien<T>(dbx: DB, geste: (tx: DB) => Promise<T>): Promise<T> {
  // Seule une transaction de Drizzle sait s'annuler.
  return "rollback" in dbx ? geste(dbx) : dbx.transaction((tx) => geste(tx as unknown as DB));
}
