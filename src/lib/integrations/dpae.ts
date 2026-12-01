/**
 * Branchement « API DPAE » de l'URSSAF (v0.137), préparé mais inactif.
 * Source : fiche data.gouv.fr « API Déclaration préalable à l'embauche » lue le 01/12/2026 (accès restreint, point de dépôt
 * https://depot.dpae-edi.urssaf.fr, accusés d'enregistrement et accusé de réception de la DPAE en retour, contact api-dpae@acoss.fr).
 * Le guide d'implémentation (authentification, format du dépôt, environnement de test) n'a pas été lu : aucun appel n'est codé.
 * Tant que l'habilitation n'est pas accordée ET que le porteur n'a pas donné son accord explicite pour un envoi réel,
 * le bouton « Déclarer la DPAE » prépare la déclaration et la range dans le dossier, sans rien transmettre.
 */
export type DpaeTransportStatus =
  | { mode: "preparation"; reason: string }
  | { mode: "api"; reason: string };

export const DPAE_API = {
  endpoint: "https://depot.dpae-edi.urssaf.fr",
  source: "https://www.data.gouv.fr/dataservices/api-declaration-prealable-a-lembauche",
  guide: "https://www.dpae-edi.urssaf.fr/5492-API-DPAE-Guide-Implementation.pdf",
  checkedOn: "2026-12-01",
  depositUrl: "https://www.net-entreprises.fr/",
} as const;

/**
 * Mode d'envoi. Le mode « api » demande les deux : identifiants d'habilitation présents (variables DPAE_URSSAF_*,
 * uniquement dans .env.local du serveur) ET DPAE_URSSAF_ENABLED=oui posé par le porteur. Même alors, l'envoi
 * n'est pas encore codé (guide non lu) : le statut le dit et l'on reste en préparation.
 */
export function dpaeTransportStatus(env: Record<string, string | undefined> = process.env): DpaeTransportStatus {
  const credentials = !!(env.DPAE_URSSAF_LOGIN && env.DPAE_URSSAF_PASSWORD);
  if (!credentials) return { mode: "preparation", reason: "Habilitation à l'API DPAE de l'URSSAF non demandée : ALTAIR prépare la déclaration, vous la déposez en ligne." };
  if (env.DPAE_URSSAF_ENABLED !== "oui") return { mode: "preparation", reason: "Identifiants URSSAF présents, envoi automatique non activé : ALTAIR prépare la déclaration." };
  return { mode: "preparation", reason: "Envoi automatique pas encore branché (guide d'implémentation URSSAF à lire) : ALTAIR prépare la déclaration." };
}
