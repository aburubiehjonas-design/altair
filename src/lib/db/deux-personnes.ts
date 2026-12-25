import { hasPgCode } from "@/lib/errors";

/**
 * Premier enregistrement d'un réglage : sans ligne à verrouiller, deux personnes au même instant veulent toutes deux la
 * créer, et la clé unique refuse la seconde (23505). On recommence une seule fois : la relecture trouve la ligne de la
 * première, et le geste devient une modification ordinaire, ou le refus écrit pour l'écran (« existe déjà »).
 *
 * Réservé aux gestes entiers dans une transaction, ou dont l'insertion refusée est la première écriture : rien de la
 * première tentative ne reste. Un second refus remonte tel
 * quel, ce n'est plus une rencontre mais une panne.
 */
export function recommenceSiDoublon<A extends unknown[], R>(geste: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    try {
      return await geste(...args);
    } catch (e) {
      if (!hasPgCode(e, ["23505"])) throw e;
      try {
        return await geste(...args);
      } catch (encore) {
        // Dans la transaction d'un appelant, déjà annulée par la base : la première erreur est la vraie.
        throw hasPgCode(encore, ["25P02"]) ? e : encore;
      }
    }
  };
}
