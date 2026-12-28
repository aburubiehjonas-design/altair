/**
 * Registres de conformité sans papier (v0.162) : règles pures, sans base de données.
 *
 * Règles (CLAUDE.md, ADR-173) :
 * - Les périodicités proposées viennent de références citées ici, toutes « à valider par un professionnel » (préventeur,
 *   organisme agréé, expert-comptable). ALTAIR propose une prochaine échéance, la personne qui saisit peut la changer.
 * - Un registre n'est jamais « en règle » : il montre ce qui est tenu, ce qui est échu et ce qui manque.
 */
import { cleNom } from "@/lib/format/sans-accent";
import { toDecimal } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { dueState, type DueState } from "@/lib/business-docs/rules";

export const REGISTER_KINDS = [
  {
    code: "epi",
    label: "EPI remis",
    short: "EPI",
    hint: "Équipements de protection individuelle remis à chaque salarié (gants anti-coupure, chaussures de sécurité…).",
  },
  {
    code: "exercice_incendie",
    label: "Exercices incendie",
    short: "Incendie",
    hint: "Exercices d'évacuation et consignes de sécurité : date, participants, durée, observations.",
  },
  {
    code: "controle",
    label: "Contrôles réglementaires",
    short: "Contrôles",
    hint: "Vérifications réelles (extincteurs, électricité, gaz, hotte…) : remplis tout seuls depuis les rapports rangés dans Documents.",
  },
  {
    code: "vigilance",
    label: "Attestations de vigilance",
    short: "Vigilance",
    hint: "Attestations URSSAF des fournisseurs et prestataires dont les achats dépassent le seuil, à renouveler tous les 6 mois.",
  },
] as const;
export type RegisterKind = (typeof REGISTER_KINDS)[number]["code"];

export interface Topic {
  code: string;
  label: string;
  /** Périodicité proposée en mois (null : pas d'échéance proposée). */
  months: number | null;
  /** Référence de la périodicité, à valider. */
  source: string | null;
  /** Catégorie ou ligne de la liste des pièces (Documents) qui alimente ce type tout seul. */
  checklistCode?: string;
}

const TO_VALIDATE = " (périodicité à faire valider par un professionnel)";

/** Travaux notés au registre de sécurité : ni un contrôle, ni une échéance. */
export const WORKS_TOPIC = "travaux";
/** Types qui portent le nom écrit par la personne : un ascenseur, une cloison déplacée. */
export const isNamedTopic = (code: string) => code === "autre" || code === WORKS_TOPIC;

export const TOPICS: Record<RegisterKind, Topic[]> = {
  epi: [
    { code: "chaussures", label: "Chaussures de sécurité antidérapantes", months: null, source: null },
    { code: "gants_coupure", label: "Gants anti-coupure", months: null, source: null },
    { code: "gants_thermiques", label: "Gants ou maniques thermiques", months: null, source: null },
    { code: "tablier", label: "Tablier de protection", months: null, source: null },
    { code: "tenue", label: "Tenue de cuisine (veste, pantalon)", months: null, source: null },
    { code: "charlotte", label: "Coiffe ou charlotte", months: null, source: null },
    { code: "lunettes", label: "Lunettes de protection (produits d'entretien)", months: null, source: null },
    { code: "autre", label: "Autre équipement", months: null, source: null },
  ],
  exercice_incendie: [
    {
      code: "evacuation",
      label: "Exercice d'évacuation",
      months: 6,
      source: `Code du travail, art. R4227-39 : exercices au moins tous les six mois${TO_VALIDATE}`,
    },
    {
      code: "consignes",
      label: "Rappel des consignes et du plan d'évacuation",
      months: 6,
      source: `Code du travail, art. R4227-39${TO_VALIDATE}`,
    },
    {
      code: "manipulation_extincteurs",
      label: "Manipulation des extincteurs",
      months: 12,
      source: `Usage courant${TO_VALIDATE}`,
    },
  ],
  controle: [
    {
      code: "extincteurs",
      label: "Vérification des extincteurs",
      months: 12,
      source: `Règlement de sécurité ERP, art. MS 38 et règle APSAD R4${TO_VALIDATE}`,
      checklistCode: "extincteurs",
    },
    {
      code: "electricite",
      label: "Vérification des installations électriques",
      months: 12,
      source: `Règlement de sécurité ERP, art. EL 19 ; Code du travail, art. R4226-16${TO_VALIDATE}`,
      checklistCode: "electricite",
    },
    {
      code: "gaz",
      label: "Vérification des installations de gaz",
      months: 12,
      source: `Règlement de sécurité ERP, art. GZ 30${TO_VALIDATE}`,
      checklistCode: "gaz",
    },
    {
      code: "hotte",
      label: "Nettoyage de la hotte et des conduits",
      months: 12,
      source: `Règlement de sécurité ERP, art. GC 21 (fréquence selon l'usage)${TO_VALIDATE}`,
      checklistCode: "hotte",
    },
    {
      code: "alarme",
      label: "Alarme incendie et désenfumage",
      months: 12,
      source: `Règlement de sécurité ERP, art. MS 73 et DF 10${TO_VALIDATE}`,
      checklistCode: "alarme",
    },
    {
      code: "eclairage_securite",
      label: "Éclairage de sécurité",
      months: 12,
      source: `Règlement de sécurité ERP, art. EC 15${TO_VALIDATE}`,
    },
    {
      code: "trousse_secours",
      label: "Contenu de la trousse de secours",
      months: null,
      source: "Selon les dates de péremption des produits (à noter comme prochaine date)",
    },
    {
      code: "defibrillateur",
      label: "Maintenance du défibrillateur",
      months: null,
      source: "Selon le fabricant : date des électrodes et de la batterie (à noter comme prochaine date)",
    },
    {
      code: "commission_securite",
      label: "Visite de la commission de sécurité",
      months: null,
      source: "Selon le type et la catégorie de l'établissement (à confirmer avec la mairie ou la préfecture)",
      checklistCode: "commission_securite",
    },
    {
      // Nature des travaux dans le titre, entreprise dans l'organisme (C06-281).
      code: WORKS_TOPIC,
      label: "Travaux d'aménagement ou de transformation",
      months: null,
      source: "Code de la construction et de l'habitation, art. R143-44 (à faire valider par un professionnel)",
    },
    {
      code: "deratisation",
      label: "Dératisation et désinsectisation",
      months: 3,
      source: `Selon le contrat du prestataire${TO_VALIDATE}`,
      checklistCode: "deratisation",
    },
    {
      code: "analyses",
      label: "Analyses (eau, surfaces, produits)",
      months: null,
      source: "Selon le plan de maîtrise sanitaire",
      checklistCode: "analyses",
    },
    { code: "autre", label: "Autre contrôle", months: null, source: null },
  ],
  vigilance: [
    {
      code: "urssaf",
      label: "Attestation de vigilance URSSAF",
      months: 6,
      source: `Code du travail, art. L8222-1 et D8222-5 : à obtenir à la signature puis tous les six mois${TO_VALIDATE}`,
    },
    {
      code: "kbis",
      label: "Extrait Kbis du fournisseur",
      months: 6,
      source: `Code du travail, art. D8222-5${TO_VALIDATE}`,
    },
  ],
};

export const topicOf = (kind: RegisterKind, code: string): Topic | null =>
  TOPICS[kind].find((t) => t.code === code) ?? null;

/** Prochaine échéance proposée : date de réalisation + périodicité du type, ou null. */
export function proposedNextDue(kind: RegisterKind, topic: string, performedOn: string): string | null {
  const t = topicOf(kind, topic);
  return t?.months ? addMonthsClamped(performedOn, t.months) : null;
}

/** Rappel avant échéance, en jours, pour les registres. */
export const REGISTER_REMINDER_DAYS = 30;

export interface DatedEntry {
  topic: string;
  /** Sépare les « autres contrôles » : un ascenseur et un monte-charge ne se remplacent pas. */
  title?: string;
  performedOn: string;
  nextDueOn: string | null;
}

/**
 * Ce que suit une ligne : son type, ou son nom pour un « autre contrôle » ou des travaux. « Monte-charge » et « monte charge » sont le même :
 * l'ancien restait « à refaire » après le nouveau contrôle (C06-275).
 */
export const topicKey = (e: { topic: string; title?: string }) =>
  isNamedTopic(e.topic) && e.title ? `${e.topic}:${cleNom(e.title) || e.title.trim()}` : e.topic;

/**
 * Dernière réalisation par type et son échéance (la plus récente compte, même si une ancienne échéance reste ouverte).
 * Un type attendu (périodicité connue) jamais réalisé apparaît en « jamais fait ».
 * Une échéance déjà enregistrée avec une année mal tapée (« 2072 ») est lue avec la périodicité connue du contrôle, sinon il ne
 * serait plus jamais rappelé (C06-353). Sans périodicité connue, rien n'est supposé.
 */
export function latestByTopic<T extends DatedEntry>(
  kind: RegisterKind,
  entries: readonly T[],
  expected: readonly string[],
  today: string,
) {
  const latest = new Map<string, T>();
  for (const e of entries) {
    const cur = latest.get(topicKey(e));
    if (!cur || e.performedOn > cur.performedOn) latest.set(topicKey(e), e);
  }
  const topics = [...new Set([...expected, ...latest.keys()])];
  return topics.map((key) => {
    const noted = latest.get(key) ?? null;
    const usual =
      noted && yearTooFar(noted.performedOn, noted.nextDueOn)
        ? proposedNextDue(kind, noted.topic, noted.performedOn)
        : null;
    const last = noted && usual ? { ...noted, nextDueOn: usual } : noted;
    const due = last
      ? dueState(last.nextDueOn, REGISTER_REMINDER_DAYS, today)
      : { state: "expired" as DueState, days: null };
    return {
      key,
      topic: last?.topic ?? key,
      last,
      state: last ? due.state : ("never" as const),
      days: due.days,
      corrected: !!usual,
    };
  });
}

/* ───────── Attestations de vigilance ───────── */

/** Seuil de l'obligation de vigilance : 5 000 € HT (Code du travail, art. D8222-1), à valider par l'expert-comptable. */
export const VIGILANCE_THRESHOLD_HT = "5000";

export type VigilanceState = "a_jour" | "bientot" | "echue" | "manquante";

/** Fournisseur concerné si le cumul HT des 12 derniers mois atteint le seuil (factures moins avoirs). */
export const vigilanceConcerned = (totalHt12m: string) =>
  toDecimal(totalHt12m, "Achats HT sur 12 mois").gte(toDecimal(VIGILANCE_THRESHOLD_HT));

/** État de l'attestation URSSAF la plus récente d'un fournisseur. */
export function vigilanceState(
  latest: { nextDueOn: string | null; performedOn: string } | null,
  today: string,
): { state: VigilanceState; days: number | null } {
  if (!latest) return { state: "manquante", days: null };
  const due = latest.nextDueOn ?? addMonthsClamped(latest.performedOn, 6);
  const d = dueState(due, REGISTER_REMINDER_DAYS, today);
  return { state: d.state === "expired" ? "echue" : d.state === "soon" ? "bientot" : "a_jour", days: d.days };
}
