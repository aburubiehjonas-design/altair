import { compteOuvert } from "@/lib/web/compte-ouvert";

/**
 * Envois gardés hors de l'écran (vidéo, Mes fichiers) : la mémoire de l'onglet survit à une déconnexion. Chaque envoi est donc
 * rangé sous le compte qui l'a commencé, et s'arrête dès qu'un autre compte est ouvert : sur un téléphone partagé, les
 * fichiers d'une personne ne se montrent pas à la suivante et ne partent pas à son nom (audit 360°, chantier 13, tour 49).
 */
export const cleEnvoi = (etablissement: string, compte: string | null = compteOuvert()) =>
  `${compte ?? ""} ${etablissement}`;

/** Page sans compte écrit (connexion expirée, page hors de l'appli) : le serveur tranche. */
export function autreCompteOuvert(compte: string | null): boolean {
  const ouvert = compteOuvert();
  return !!ouvert && ouvert !== compte;
}

/** Coupe un envoi commencé par quelqu'un d'autre ; à appeler avant chaque morceau. */
export function exigerMemeCompte(compte: string | null): void {
  if (autreCompteOuvert(compte)) throw new Error("Envoi arrêté : un autre compte est ouvert.");
}
