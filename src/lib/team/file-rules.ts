/**
 * Fichiers du salarié (lot 12, v0.87) : niveau de sensibilité par catégorie, fonctions pures (ADR-096).
 * « restreint » : la direction doit avoir team.sensitive (santé, en cohérence avec ADR-095).
 * « confidentiel » : accès inchangé, téléchargements tracés. Le salarié garde l'accès à ses propres fichiers visibles.
 * Audit RH v0.610 (RHA-P0-1, v0.611.5) : bulletins, pièces d'identité, contrats, DPAE et fins de contrat contiennent salaire,
 * NIR ou adresse : « restreint » aussi (direction, RH, comptable). Chef, manager et contrôleur ne les voient plus.
 */
import { hasPermission, type PermissionSubject } from "@/lib/auth/permissions";
import type { Sensitivity } from "@/lib/business-docs/rules";

export const FILE_SENSITIVITY: Record<string, Sensitivity> = {
  sante: "restreint",
  identite: "restreint",
  bulletin: "restreint",
  contrat: "restreint",
  dpae: "restreint",
  dpae_preparee: "restreint",
  fin_contrat: "restreint",
  releve_heures: "confidentiel",
  transport: "confidentiel",
  // Compte rendu d'entretien, avertissement, fin de période d'essai (rangés dans « autre ») : C02-125.
  entretien: "confidentiel",
  autre: "confidentiel",
  attestation: "normal",
};
export const fileSensitivity = (category: string): Sensitivity => FILE_SENSITIVITY[category] ?? "normal";
/**
 * Accès de la direction (team.view déjà vérifié) à un fichier de cette catégorie. Un compte rendu d'entretien se lit avec le
 * droit qui ouvre l'entretien lui-même (team.manage) ; « autre » contient les avertissements signés : pas le chef.
 */
export const managerCanReadFile = (role: PermissionSubject, category: string) => {
  if (category === "entretien") return hasPermission(role, "team.manage");
  if (category === "autre") return hasPermission(role, "team.manage") || hasPermission(role, "team.sensitive");
  return fileSensitivity(category) !== "restreint" || hasPermission(role, "team.sensitive");
};

/** Catégorie du dossier où range un document signé (contrat, avenant, solde de tout compte, relevé d'heures). */
export const signatureFileCategory = (kind: string) =>
  kind === "contrat" || kind === "avenant"
    ? "contrat"
    : kind === "solde_tout_compte"
      ? "fin_contrat"
      : kind === "releve_heures"
        ? "releve_heures"
        : "autre";
