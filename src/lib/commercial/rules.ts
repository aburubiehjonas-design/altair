export const LEAD_STAGES = [
  { code: "nouveau", label: "Nouvelle demande" },
  { code: "contacte", label: "Contacté" },
  { code: "devis", label: "Devis envoyé" },
  { code: "negociation", label: "En discussion" },
  { code: "gagne", label: "Gagné" },
  { code: "perdu", label: "Perdu" },
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number]["code"];
export const OPEN_STAGES: LeadStage[] = ["nouveau", "contacte", "devis", "negociation"];

export const LEAD_SOURCES = [
  { code: "telephone", label: "Téléphone" },
  { code: "email", label: "E-mail" },
  { code: "site", label: "Site internet" },
  { code: "sur_place", label: "Sur place" },
  { code: "recommandation", label: "Recommandation" },
  { code: "plateforme", label: "Plateforme (événementiel)" },
  { code: "reseaux", label: "Réseaux sociaux" },
  { code: "autre", label: "Autre" },
] as const;

export const ACTIVITY_KINDS = [
  { code: "note", label: "Note" },
  { code: "appel", label: "Appel" },
  { code: "email", label: "E-mail" },
  { code: "rendez_vous", label: "Rendez-vous / visite" },
  { code: "etape", label: "Étape" },
  { code: "devis", label: "Devis" },
] as const;

/** Adresse d'une demande : la page Groupes, sur le bon établissement, ouverte sur cette demande. */
export const leadHref = (establishmentId: string, leadId: string) =>
  `/groupes?e=${establishmentId}&demande=${leadId}#demande-${leadId}`;
