import { redirect } from "next/navigation";
import { suiteIci } from "@/lib/web/suite-ici";

/**
 * RH › Entretiens retiré du site à la demande du porteur (15/12/2026 : « inutile et pas obligatoire ») : toute page de cette
 * rubrique renvoie au suivi RH. Le code, les services et les entretiens déjà saisis restent en place ; supprimer ce
 * fichier et rétablir l'onglet dans rh-shell.tsx la rétablit.
 */
export default async function RemovedLayout(_: { children: React.ReactNode }) {
  redirect(await suiteIci("/rh"));
}
