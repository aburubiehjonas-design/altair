/**
 * Appel d'un service extérieur (Google, Meta, Pennylane, Cashpad, annuaires publics…) avec une réponse de taille limitée
 * (C13-157). Un délai ne suffit pas : en quelques secondes, un service en panne ou détourné peut envoyer assez de données pour
 * épuiser la mémoire du serveur, et arrêter ALTAIR pour tous les restaurants. La limite compte les octets décompressés.
 */
export const REPONSE_MAX = 40 * 1024 * 1024;

export class ReponseTropLourdeError extends Error {
  constructor() {
    super("Réponse trop lourde du service extérieur : lecture arrêtée.");
  }
}

/** Même réponse, dont la lecture (json, text, arrayBuffer) échoue dès que `max` octets sont dépassés. */
export function reponseBornee(r: Response, max: number = REPONSE_MAX): Response {
  if (!r.body) return r;
  let lus = 0;
  const limite = new TransformStream<Uint8Array, Uint8Array>({
    transform(morceau, suite) {
      lus += morceau.byteLength;
      if (lus > max) throw new ReponseTropLourdeError();
      suite.enqueue(morceau);
    },
  });
  return new Response(r.body.pipeThrough(limite), { status: r.status, statusText: r.statusText, headers: r.headers });
}

/** `fetch` pour un service extérieur. Un test interdit `fetch` seul dans les services (tests/unit/appels-externes.test.ts). */
export const appelExterne: typeof fetch = async (url, init) => reponseBornee(await fetch(url, init));
