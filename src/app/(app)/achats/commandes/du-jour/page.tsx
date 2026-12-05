import { redirect } from "next/navigation";

/**
 * « Commandes du jour » n'est plus un écran séparé (porteur, 05/12/2026, v0.195) : on commande depuis « Commander » (prochaine
 * livraison, heure limite et minimum par fournisseur au panier) et toutes les commandes sont dans l'historique par date.
 */
export default function OrderDayRemoved() {
  redirect("/achats/catalogue");
}
