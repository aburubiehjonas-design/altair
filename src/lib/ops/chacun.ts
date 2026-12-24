/**
 * Tâche automatique qui passe sur tous les restaurants (audit 360° C12-026). Sans cette garde, une erreur chez l'un
 * arrêtait la tâche pour tous les suivants, à chaque passage. Ici chaque élément est isolé : l'erreur est écrite au
 * journal, les suivants sont traités, puis `conclure()` fait échouer l'étape pour que la supervision la voie.
 */

/** Autant d'échecs de suite : la cause est commune (base injoignable), inutile d'essayer tous les restaurants. */
export const ECHECS_DE_SUITE_MAX = 20;

export function chacun(tache: string, log: Pick<Console, "error"> = console) {
  let faits = 0,
    rates = 0,
    deSuite = 0,
    premier: unknown = null;
  const conclure = () => {
    if (!rates) return;
    const message = premier instanceof Error ? premier.message : String(premier);
    throw new Error(`${tache} : ${faits ? `${rates} sur ${faits}` : rates} en échec (${message.slice(0, 160)})`, {
      cause: premier,
    });
  };
  const rater = (quoi: string, e: unknown) => {
    rates++;
    premier ??= e;
    log.error(`[planificateur] ${tache}, ${quoi} : en échec, les suivants continuent`, e);
  };
  return {
    /** Pour une boucle qui a déjà son propre `catch` : l'échec est écrit au journal et compté. */
    rater,
    /** Nombre d'échecs jusqu'ici. */
    rates: () => rates,
    /** Traite un élément ; une erreur n'arrête pas les suivants. `quoi` : identifiant technique, jamais un nom. */
    async essayer(quoi: string, run: () => Promise<unknown>): Promise<void> {
      faits++;
      try {
        await run();
        deSuite = 0;
      } catch (e) {
        rater(quoi, e);
        if (++deSuite >= ECHECS_DE_SUITE_MAX) conclure();
      }
    },
    /** À appeler à la fin : l'étape est en échec si au moins un élément l'a été. */
    conclure,
  };
}
