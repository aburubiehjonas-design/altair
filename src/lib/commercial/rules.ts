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

/** Étape telle qu'elle se lit pour un groupe : « Accepté » et « Sans suite » plutôt que « Gagné » et « Perdu ». */
export const groupStageLabel = (s: LeadStage) =>
  s === "gagne" ? "Accepté" : s === "perdu" ? "Sans suite" : LEAD_STAGES.find((x) => x.code === s)!.label;

/** Durée d'affichage d'une demande classée dans Groupes ; un groupe accepté reste jusqu'à son jour. */
export const CLOSED_LEAD_DAYS = 30;
/** La demande est-elle encore à l'écran dans Groupes ? Même règle que `listLeads`. */
export const leadShown = (
  l: { stage: LeadStage; eventDate: string | null; closedAt: Date | null },
  today: string,
  now: Date,
): boolean =>
  OPEN_STAGES.includes(l.stage) ||
  (!!l.closedAt && l.closedAt.getTime() >= now.getTime() - CLOSED_LEAD_DAYS * 86_400_000) ||
  (l.stage === "gagne" && !!l.eventDate && l.eventDate >= today);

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
