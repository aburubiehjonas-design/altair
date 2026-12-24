import { FreshSpace } from "@/components/team/my-space/fresh-space";

/**
 * Appli Commande rouverte (tour 31) : elle reste en mémoire sur le téléphone et montrait encore « À recevoir » une livraison
 * déjà réceptionnée par un collègue, ou un stock du matin. Les écrans de liste se relisent au retour ; ceux où l'on saisit
 * (commande, réception, comptage, fiche) gardent leur saisie et leur propre protection à deux.
 */
export function FreshPurchases() {
  return <FreshSpace sauf="main form[data-brouillon], main input[name=ouvertDepuis]" />;
}
