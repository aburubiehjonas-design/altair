import { FreshSpace } from "@/components/team/my-space/fresh-space";

/**
 * Appli MARKETING rouverte (tour 25) : elle reste en mémoire sur le téléphone et montrait encore « à relire » ou « à valider »
 * ce qu'un collègue avait déjà traité. Seulement sur les écrans de liste : ceux où l'on écrit vérifient à l'enregistrement
 * que le texte n'a pas changé entre-temps, et doivent garder la version lue à l'ouverture.
 */
export function FreshMarketing() {
  return <FreshSpace />;
}
