import { deNom } from "@/lib/format/lieu";
import { AuthNotice } from "./notice";

export type Connecte = { name: string; email: string } | null;

/**
 * Lien personnel ouvert sur l'appareil d'une autre personne (C07-176) : un responsable qui l'ouvre « pour voir » choisirait
 * le mot de passe de son collègue. On le dit avant, sans bloquer : l'appareil peut servir à deux personnes.
 */
export function DejaConnecte({ connecte, pour }: { connecte: Connecte; pour: { name: string; email: string } }) {
  if (!connecte || connecte.email.toLowerCase() === pour.email.toLowerCase()) return null;
  return (
    <AuthNotice tone="warning">
      Ce lien est pour {pour.name}, mais vous êtes connecté avec le compte {deNom(connecte.name)}. Envoyez-le à la
      personne : elle seule doit choisir ce mot de passe.
    </AuthNotice>
  );
}
