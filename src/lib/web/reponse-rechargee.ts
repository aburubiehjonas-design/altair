import { joindreToast } from "@/components/ui/toast";
import { REPONSE_FORMULAIRE } from "@/lib/web/coupure-reseau";
import { SAISIE_A_GARDER } from "@/lib/web/saisie-signaux";

/**
 * Premier enregistrement après une mise en ligne : Next voit que la page vient de l'ancienne version et la recharge dès la
 * réponse. « Réglages enregistrés » ne s'affichait jamais, et un texte commencé dans un autre formulaire était effacé
 * (audit 360°, C11-083). La réponse passe par l'onglet et s'affiche dans la page rechargée ; `KeepInput` garde le texte.
 */
const CLE = "altair:reponse-rechargee";
/** Le rechargement de Next suit la réponse aussitôt : plus tard, la personne a déjà lu le message. */
export const SUITE_MS = 3_000;
/** Une page plus longue à revenir n'affiche plus un message sans rapport avec ce que la personne fait. */
const FRAICHE_MS = 30_000;

type Reponse = { page: string; message: string; erreur: boolean; at: number };

export function lireReponse(brut: string | null, page: string, maintenant: number): Reponse | null {
  try {
    const r = JSON.parse(brut ?? "null") as Reponse | null;
    const age = maintenant - (r?.at ?? 0);
    return r && typeof r.message === "string" && r.message && r.page === page && age >= 0 && age < FRAICHE_MS
      ? r
      : null;
  } catch {
    return null;
  }
}

export function garderReponse(): () => void {
  try {
    const r = lireReponse(sessionStorage.getItem(CLE), location.pathname, Date.now());
    sessionStorage.removeItem(CLE);
    if (r) joindreToast(r.message, r.erreur ? "erreur" : "ok", true);
  } catch {
    // stockage refusé par le navigateur : comme avant, sans message
  }
  let derniere: Reponse | null = null;
  const noter = (e: Event) => {
    const { status, message } = ((e as CustomEvent).detail ?? {}) as { status?: unknown; message?: unknown };
    derniere = {
      page: location.pathname,
      message: typeof message === "string" ? message : "",
      erreur: status === "error",
      at: Date.now(),
    };
  };
  const partir = () => {
    if (!derniere || Date.now() - derniere.at > SUITE_MS || derniere.page !== location.pathname) return;
    window.dispatchEvent(new Event(SAISIE_A_GARDER));
    try {
      if (derniere.message) sessionStorage.setItem(CLE, JSON.stringify(derniere));
    } catch {
      // stockage plein ou refusé : comme avant, sans message
    }
  };
  window.addEventListener(REPONSE_FORMULAIRE, noter);
  window.addEventListener("pagehide", partir);
  return () => {
    window.removeEventListener(REPONSE_FORMULAIRE, noter);
    window.removeEventListener("pagehide", partir);
  };
}
