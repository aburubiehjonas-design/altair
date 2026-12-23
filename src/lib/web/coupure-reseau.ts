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
    try {
      return await action(s, f);
    } catch (e) {
      if (estCoupureReseau(e)) return { ...s, status: "error", message: MESSAGE_COUPURE };
      throw e;
    }
  };

/** Même garde pour un geste sans formulaire (glisser un shift, valider des heures) : rien n'a changé, il suffit de refaire. */
export const GESTE_COUPURE = "Pas de connexion : rien n'a été changé. Vérifiez le réseau, puis recommencez.";
export const gesteSansCoupure = <R extends { ok: boolean; message: string }>(envoi: Promise<R>) =>
  envoi.catch((e: unknown): { ok: false; message: string } => {
    if (estCoupureReseau(e)) return { ok: false, message: GESTE_COUPURE };
    throw e;
  });
