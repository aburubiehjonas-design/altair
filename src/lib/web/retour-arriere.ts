let retour: string | null = null;

/**
 * Note chaque retour en arrière (ou en avant). Lancé par `instrumentation-client.ts`, avant l'écran : l'écouteur de Next.js
 * redessine la page aussitôt, et le nôtre, inscrit après lui, prévenait trop tard. La page rouverte ne savait pas qu'elle
 * l'était : elle ne dessinait que son début et la position quittée était perdue.
 */
export function suisLesRetours(w: Pick<Window, "addEventListener" | "location">) {
  w.addEventListener("popstate", () => {
    retour = w.location.pathname;
  });
}

/** Page rouverte par le dernier retour en arrière, tant qu'on y reste. */
export const retourVers = () => retour;
export const oublieLeRetour = () => {
  retour = null;
};

/** Vrai sur une page rouverte par le retour en arrière : elle doit avoir d'emblée toute sa hauteur. */
export const estUnRetour = () => typeof window !== "undefined" && retour === window.location.pathname;
