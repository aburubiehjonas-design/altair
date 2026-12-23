import { formulaireRefuse } from "@/lib/web/poids-envoi";

/**
 * Coupure de réseau pendant un envoi (cave, cuisine, 4G faible) : la saisie reste à l'écran avec un message, au lieu de la
 * page d'erreur qui la faisait perdre (audit IA.LTAIR du 23/12/2026).
 */
export const MESSAGE_COUPURE = "Pas de connexion : votre saisie est gardée. Vérifiez le réseau, puis réessayez.";

/** Requête qui n'a pas abouti : texte de l'erreur selon Chrome, Safari et Firefox. Jamais une panne du serveur. */
export function estCoupureReseau(e: unknown): boolean {
  return (
    e instanceof TypeError &&
    /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?|The Internet connection appears to be offline\.?)$/i.test(
      e.message,
    )
  );
}

/** Enveloppe une action de formulaire : une coupure devient un message, toute autre erreur (et les redirections) passe. */
export const sansCoupure =
  <S extends { status: string; message: string | null }>(action: (s: S, f: FormData) => Promise<S>) =>
  async (s: S, f: FormData): Promise<S> => {
    const refus = formulaireRefuse(f);
    if (refus) return { ...s, status: "error", message: refus };
    try {
      return await action(s, f);
    } catch (e) {
      if (estCoupureReseau(e)) return { ...s, status: "error", message: MESSAGE_COUPURE };
      throw e;
    }
  };

/**
 * Wi-Fi affiché mais sans internet : la requête reste en suspens plusieurs minutes, sans erreur. Passé `ms`, on la traite
 * comme une coupure. L'envoi peut tout de même aboutir plus tard : à réserver aux envois dont le serveur écarte les
 * doublons (pointages) et aux simples lectures.
 */
export function avecDelai<R>(envoi: Promise<R>, ms: number): Promise<R> {
  return new Promise<R>((ok, ko) => {
    const t = setTimeout(() => ko(new TypeError("The network connection was lost.")), ms);
    envoi.then(ok, ko).finally(() => clearTimeout(t));
  });
}

/** Même garde pour un geste sans formulaire (glisser un shift, valider des heures) : rien n'a changé, il suffit de refaire. */
export const GESTE_COUPURE = "Pas de connexion : rien n'a été changé. Vérifiez le réseau, puis recommencez.";
export const gesteSansCoupure = <R extends { ok: boolean }>(envoi: Promise<R>) =>
  envoi.catch((e: unknown): { ok: false; message: string } => {
    if (estCoupureReseau(e)) return { ok: false, message: GESTE_COUPURE };
    throw e;
  });

/**
 * Même garde pour une action qui renvoie son propre type d'erreur (`{ ok: false, error }`, `{ status: "error" }`…) :
 * une coupure rend `siCoupure`, la saisie reste à l'écran (audit Achats du 23/12, signalé par le chantier RH).
 */
export const envoiSansCoupure = <R>(envoi: Promise<R>, siCoupure: R): Promise<R> =>
  envoi.catch((e: unknown) => {
    if (estCoupureReseau(e)) return siCoupure;
    throw e;
  });
