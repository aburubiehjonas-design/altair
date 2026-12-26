/**
 * Durée totale d'un échange avec un serveur de messagerie (C13-168). Les délais des bibliothèques comptent le silence : un
 * serveur qui envoie un mot de temps en temps n'est jamais lâché, et l'étape du planificateur qui l'attend ne repart qu'au
 * redémarrage. Au bout de `ms`, l'appel échoue comme une coupure du réseau, et `couper` ferme la connexion.
 */
export async function dansLaDuree<T>(ms: number, travail: () => Promise<T>, couper?: () => void): Promise<T> {
  let minuteur: NodeJS.Timeout | undefined;
  const fin = new Promise<never>((_, refuse) => {
    minuteur = setTimeout(() => {
      refuse(Object.assign(new Error("Le serveur de messagerie met trop de temps à répondre."), { code: "ETIMEDOUT" }));
      couper?.();
    }, ms);
  });
  try {
    return await Promise.race([travail(), fin]);
  } finally {
    clearTimeout(minuteur);
  }
}
