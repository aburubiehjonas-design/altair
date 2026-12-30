/** Au plus une question toutes les 10 secondes : verrouiller et rouvrir l'écran dix fois de suite ne charge pas le serveur. */
export const QUESTION_MS = 10_000;
/** Écran laissé allumé : une question toutes les 2 minutes. */
export const VEILLE_MS = 2 * 60_000;

/**
 * Le compte de cette page est-il encore ouvert sur ce téléphone (tour 223) ? « ferme » : déconnecté à distance, ou un autre
 * compte s'y est connecté. Portail Wi-Fi, panne ou réseau coupé : « inconnu », l'écran affiché reste lisible.
 */
export async function etatDuCompte(
  proprietaire: string,
  signal?: AbortSignal,
): Promise<"ouvert" | "ferme" | "inconnu"> {
  try {
    const r = await fetch("/api/session", { cache: "no-store", signal });
    if (!r.ok || !/json/.test(r.headers.get("content-type") ?? "")) return "inconnu";
    const rep = (await r.json()) as { owner?: string | null };
    if (rep.owner === undefined) return "inconnu";
    return rep.owner === proprietaire ? "ouvert" : "ferme";
  } catch {
    return "inconnu";
  }
}
