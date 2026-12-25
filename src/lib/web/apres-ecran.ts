import { garderReponse } from "@/lib/web/reponse-rechargee";
import { ecouterReseauMuet } from "@/lib/web/reseau-muet";

export { ExplicationAuDoigt } from "@/components/ui/explication-au-doigt";

/** Veilles communes à toutes les pages, chargées une fois l'écran affiché. */
export function apresEcran(): () => void {
  const arrets = [garderReponse(), ecouterReseauMuet()];
  return () => arrets.forEach((arreter) => arreter());
}
