/**
 * Commercial (module « Commercial ») : suivi des demandes de groupes, privatisations, séminaires et traiteur,
 * de la première demande jusqu'au devis accepté. Règles pures, sans base de données.
 */
import { Money } from "@/lib/finance";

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
export const stageLabel = (c: string) => LEAD_STAGES.find((s) => s.code === c)?.label ?? c;

export const LEAD_SOURCES = [
  { code: "telephone", label: "Téléphone" }, { code: "email", label: "E-mail" }, { code: "site", label: "Site internet" },
  { code: "sur_place", label: "Sur place" }, { code: "recommandation", label: "Recommandation" }, { code: "plateforme", label: "Plateforme (événementiel)" },
  { code: "reseaux", label: "Réseaux sociaux" }, { code: "autre", label: "Autre" },
] as const;
export const sourceLabel = (c: string | null) => LEAD_SOURCES.find((s) => s.code === c)?.label ?? "Non renseignée";

export const LOST_REASONS = [
  { code: "prix", label: "Prix" }, { code: "date", label: "Date indisponible" }, { code: "capacite", label: "Capacité insuffisante" },
  { code: "sans_reponse", label: "Plus de réponse du client" }, { code: "concurrent", label: "Choix d'un autre lieu" }, { code: "annule", label: "Événement annulé" }, { code: "autre", label: "Autre" },
] as const;
export const lostReasonLabel = (c: string | null) => LOST_REASONS.find((s) => s.code === c)?.label ?? "Non précisé";

export const ACTIVITY_KINDS = [
  { code: "note", label: "Note" }, { code: "appel", label: "Appel" }, { code: "email", label: "E-mail" },
  { code: "rendez_vous", label: "Rendez-vous / visite" }, { code: "etape", label: "Étape" }, { code: "devis", label: "Devis" },
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]["code"];
export const activityLabel = (c: string) => ACTIVITY_KINDS.find((s) => s.code === c)?.label ?? c;

/** Relance en retard : date de prochaine action passée sur une demande en cours. */
export function isOverdue(lead: { stage: string; nextActionOn: string | null }, today: string): boolean {
  return OPEN_STAGES.includes(lead.stage as LeadStage) && !!lead.nextActionOn && lead.nextActionOn < today;
}

/** Relance du jour ou en retard. */
export function isDue(lead: { stage: string; nextActionOn: string | null }, today: string): boolean {
  return OPEN_STAGES.includes(lead.stage as LeadStage) && !!lead.nextActionOn && lead.nextActionOn <= today;
}

/** Étape suivante proposée quand un devis lié change (jamais de retour en arrière, jamais « perdu » automatique). */
export function stageAfterQuote(stage: string, event: "sent" | "accepted" | "refused"): LeadStage | null {
  if (stage === "gagne" || stage === "perdu") return null;
  if (event === "accepted") return "gagne";
  if (event === "sent" && (stage === "nouveau" || stage === "contacte")) return "devis";
  if (event === "refused" && stage === "devis") return "negociation";
  return null;
}

export type LeadForStats = { stage: string; closedAt: Date | null; quotes: { status: string; totalTtc: string }[]; budgetTtc: string | null };

/**
 * Indicateurs : taux de transformation (gagnés / clôturés), chiffre signé (devis acceptés, TTC),
 * montant en cours (devis ouvert le plus récent, sinon budget annoncé, marqué comme estimation).
 */
export function pipelineStats(leads: LeadForStats[]) {
  const won = leads.filter((l) => l.stage === "gagne");
  const lost = leads.filter((l) => l.stage === "perdu");
  const closed = won.length + lost.length;
  let wonTtc = Money.zero();
  for (const l of won) for (const q of l.quotes) if (q.status === "accepte") wonTtc = wonTtc.add(Money.of(q.totalTtc));
  let openQuoted = Money.zero(), openBudget = Money.zero();
  let openCount = 0;
  for (const l of leads.filter((x) => OPEN_STAGES.includes(x.stage as LeadStage))) {
    openCount++;
    const q = l.quotes.find((x) => x.status === "envoye" || x.status === "brouillon");
    if (q) openQuoted = openQuoted.add(Money.of(q.totalTtc));
    else if (l.budgetTtc) openBudget = openBudget.add(Money.of(l.budgetTtc));
  }
  return {
    openCount, wonCount: won.length, lostCount: lost.length,
    conversionPct: closed ? Math.round((won.length / closed) * 100) : null,
    wonTtc: wonTtc.toFixed(), openQuotedTtc: openQuoted.toFixed(), openBudgetTtc: openBudget.toFixed(),
  };
}
