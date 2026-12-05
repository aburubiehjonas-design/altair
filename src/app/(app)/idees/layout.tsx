import { redirect } from "next/navigation";

/**
 * La boîte à idées (« Idées et suggestions ») est retirée du site à la demande du porteur (05/12/2026, ADR-209) : toute page de cette rubrique
 * renvoie à l'accueil. Le code, les services et les données restent en place ; supprimer ce fichier la rétablit.
 */
export default function RemovedLayout(_: { children: React.ReactNode }) {
  redirect("/");
}
