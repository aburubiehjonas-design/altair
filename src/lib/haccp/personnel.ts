/**
 * Personnel et hygiène (v0.387, lot D HACCP) : règles pures, sans base de données.
 * - Formation à l'hygiène alimentaire : au moins une personne de l'effectif de l'établissement (restauration commerciale).
 * - Rappel de recyclage : aucune durée de validité n'est fixée par les textes ; le rappel est un choix du restaurant.
 * - Règles d'hygiène du personnel (tenue, lavage des mains…) signées à l'écran par chaque salarié.
 *
 * Pensé pour le contrôleur (ce qu'il demande : l'attestation) et pour l'équipe qui utilise l'HACCP (des phrases courtes).
 */
import { addMonths, daysBetween } from "@/lib/team/development";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Sources (HX-13, audit v0.610) : Code rural et de la pêche maritime, art. L233-4 et D233-12 ; arrêté du 12 février 2024
 * (cahier des charges de la formation, 14 heures), qui abroge l'arrêté de 2011 sur le même objet ; dispenses : 3 ans
 * d'expérience comme gestionnaire ou exploitant d'une entreprise du secteur alimentaire, ou diplôme ou titre listé par arrêté. Fiches agriculture.gouv.fr « Restauration : quelles obligations en matière
 * de formation à l'hygiène des aliments ? » et service-public F32189. Vérifié le 13/12/2026, à faire valider.
 */
export const HYGIENE_TRAINING_SOURCE =
  "Code rural et de la pêche maritime, art. L233-4 (une personne formée par établissement) et D233-12 ; arrêté du 12/02/2024 (formation de 14 h) ; dispenses : diplôme ou titre listé par arrêté, ou 3 ans d'expérience de gestionnaire ou d'exploitant. Sources : agriculture.gouv.fr, service-public F32189, Légifrance. Vérifié le 19/12/2026, à faire valider.";
export const HYGIENE_TRAINING_VALIDITY_NOTE =
  "Les textes ne fixent aucune durée de validité à cette formation (à faire valider). Le rappel de recyclage est votre choix : ALTAIR vous prévient à la date que vous fixez.";
/** Au moins une personne formée par établissement (restauration commerciale). */
export const HYGIENE_MIN_TRAINED = 1;

/** Ce qui prouve la formation, enregistré comme formation « Hygiène alimentaire » du salarié (module Équipe). */
export const HYGIENE_PROOFS = [
  {
    code: "formation_14h",
    label: "Attestation de formation hygiène (14 h)",
    title: "Formation hygiène alimentaire en restauration commerciale (14 h)",
    hours: "14",
  },
  {
    code: "diplome",
    label: "Diplôme ou titre qui dispense de la formation",
    title: "Dispense de formation hygiène : diplôme ou titre",
    hours: null,
  },
  {
    code: "experience",
    label: "3 ans d'expérience de gestionnaire ou d'exploitant",
    title: "Dispense de formation hygiène : 3 ans d'expérience",
    hours: null,
  },
] as const;
export const hygieneProofOf = (code: string) => HYGIENE_PROOFS.find((p) => p.code === code) ?? HYGIENE_PROOFS[0];

/** Rappels proposés (en années) : un choix du restaurant, pas une obligation. 0 = aucun rappel. */
export const RENEWAL_CHOICES = [
  { years: 0, label: "Pas de rappel" },
  { years: 3, label: "Me le rappeler dans 3 ans" },
  { years: 5, label: "Me le rappeler dans 5 ans" },
] as const;
export function renewalDate(doneOn: string, years: number): string | null {
  return years > 0 ? addMonths(doneOn, years * 12) : null;
}

/** Seuil d'alerte avant le rappel (jours), le même que les formations du module Équipe. */
export const RENEWAL_WARN_DAYS = 60;

export type HygieneTrainingState = "a_jour" | "a_renouveler" | "rappel_depasse";
export function hygieneTrainingState(validUntil: string | null, today: string): HygieneTrainingState {
  if (!validUntil) return "a_jour";
  if (validUntil < today) return "rappel_depasse";
  return daysBetween(today, validUntil) <= RENEWAL_WARN_DAYS ? "a_renouveler" : "a_jour";
}

/* ── Règles d'hygiène du personnel ────────────────────────────────────── */

/**
 * Règles signées par chaque salarié, en phrases courtes (lues sur la tablette). Repères : règlement (CE) n° 852/2004,
 * annexe II chapitre VIII (hygiène personnelle) et Guide de bonnes pratiques d'hygiène de la restauration.
 * Changer le texte : changer la version, chacun est alors invité à signer de nouveau.
 */
export const HYGIENE_RULES_VERSION = "2026-12";
export const HYGIENE_RULES: readonly { title: string; text: string }[] = [
  { title: "Tenue propre", text: "Tenue de travail propre, mise sur place. Je ne sors pas en tenue." },
  { title: "Cheveux couverts", text: "Coiffe ou charlotte sur tous les cheveux." },
  {
    title: "Lavage des mains",
    text: "Savon 30 secondes, essuie-mains jetable. En arrivant, après les toilettes, une pause, les déchets, le cru, le téléphone, et entre deux tâches.",
  },
  { title: "Pas de bijoux", text: "Ni bague, ni montre, ni bracelet. Ongles courts, sans vernis." },
  { title: "Gants", text: "Mains lavées avant. Je les change entre deux tâches." },
  {
    title: "Malade : je préviens",
    text: "Diarrhée, vomissements, fièvre, plaie infectée : je le dis avant de travailler. Coupure : pansement de couleur et gant.",
  },
  {
    title: "Rien à la bouche",
    text: "Je ne mange pas, ne fume pas, ne vapote pas en cuisine. Téléphone hors du plan de travail.",
  },
  { title: "Affaires au vestiaire", text: "Jamais en cuisine ni en réserve." },
];

/** Texte complet tel qu'il est signé (gardé avec la signature : la preuve ne change pas si les règles changent). */
export function hygieneRulesText(rules: readonly { title: string; text: string }[] = HYGIENE_RULES): string {
  return rules.map((r, i) => `${i + 1}. ${r.title} : ${r.text}`).join("\n");
}

/* ── Statut de l'établissement ────────────────────────────────────────── */

export type StaffRow = {
  employeeId: string;
  name: string;
  team: string;
  training: { id: string; title: string; doneOn: string | null; validUntil: string | null; hasFile: boolean } | null;
  signedAt: Date | null;
  signedVersion: string | null;
};

export type PersonnelStatus = {
  staff: number;
  trained: number;
  missingTraining: boolean;
  /** Rappels de recyclage dépassés ou proches (formations encore valables au regard du texte). */
  renewals: { employeeId: string; name: string; validUntil: string; state: Exclude<HygieneTrainingState, "a_jour"> }[];
  /** Formations sans attestation (photo ou PDF) : à ajouter avant un contrôle. */
  withoutProof: number;
  signed: number;
  /** Formés dont l'attestation est jointe (audit ChatGPT OPS-05, v0.564). */
  proven: number;
  toSign: { employeeId: string; name: string; resign: boolean }[];
  /** Feu de l'établissement : rouge s'il n'y a aucune personne formée, orange s'il reste quelque chose à faire. */
  tone: "success" | "warning" | "danger";
};

export function personnelStatus(
  rows: readonly StaffRow[],
  today: string,
  version = HYGIENE_RULES_VERSION,
): PersonnelStatus {
  const trainedRows = rows.filter((r) => r.training);
  const renewals = trainedRows.flatMap((r) => {
    const st = hygieneTrainingState(r.training!.validUntil, today);
    return st === "a_jour"
      ? []
      : [{ employeeId: r.employeeId, name: r.name, validUntil: r.training!.validUntil!, state: st }];
  });
  const toSign = rows
    .filter((r) => r.signedVersion !== version)
    .map((r) => ({ employeeId: r.employeeId, name: r.name, resign: r.signedVersion !== null }));
  const missingTraining = rows.length > 0 && trainedRows.length < HYGIENE_MIN_TRAINED;
  const withoutProof = trainedRows.filter((r) => !r.training!.hasFile).length;
  // Aucun salarié : rien n'est prouvé non plus, c'est rouge (l'obligation porte sur l'effectif de l'établissement).
  const tone =
    rows.length === 0 || missingTraining
      ? "danger"
      : renewals.length || toSign.length || withoutProof
        ? "warning"
        : "success";
  return {
    staff: rows.length,
    trained: trainedRows.length,
    missingTraining: rows.length === 0 || missingTraining,
    renewals,
    withoutProof,
    proven: trainedRows.length - withoutProof,
    signed: rows.length - toSign.length,
    toSign,
    tone,
  };
}

/**
 * Obligation de formation (HACCP-004, audit v0.410) : la loi demande UNE personne formée par établissement, pas tout le
 * monde. Dès qu'une formation ou une dispense est enregistrée, l'obligation est remplie, même si un rappel de recyclage
 * choisi par le restaurant est passé (aucune durée de validité n'est fixée par les textes).
 */
export function trainingObligationMet(s: Pick<PersonnelStatus, "staff" | "trained">): boolean {
  return s.staff > 0 && s.trained >= HYGIENE_MIN_TRAINED;
}

/** Phrase simple pour l'accueil HACCP (tuile « Personnel »). */
export function personnelHint(s: PersonnelStatus): string {
  if (s.staff === 0) return "Aucun salarié enregistré";
  if (s.missingTraining) return "Personne n'est formé à l'hygiène";
  if (s.renewals.some((r) => r.state === "rappel_depasse")) return "Recyclage à prévoir";
  if (s.toSign.length) return `${pluriel(s.toSign.length, "signature")} des règles à faire`;
  if (s.withoutProof) return `${pluriel(s.withoutProof, "attestation")} à photographier`;
  return `${pluriel(s.trained, "formé")}, règles signées`;
}

/* ── Accueil hygiène du nouvel arrivant (HX-33) ───────────────────────── */

/**
 * Le minimum à faire avec un nouveau salarié, le premier jour, en phrases courtes. La date de signature des règles sert
 * de date d'accueil dans le tableau de l'équipe. La démonstration et la validation par le chef ne sont pas encore
 * enregistrées (pas de champ en base) : elles restent un rappel.
 */
export type NewcomerStep = { title: string; text: string };
export function newcomerSteps(obligationMet: boolean): NewcomerStep[] {
  return [
    {
      title: "Signer les règles",
      text: `Le salarié touche son nom, lit les ${HYGIENE_RULES.length} règles et signe : la date fait foi.`,
    },
    {
      title: "Montrer les gestes",
      text: "Lavage des mains, tenue, cheveux couverts : montrez-les-lui le premier jour.",
    },
    {
      title: "Formation hygiène",
      text: obligationMet
        ? "Pas obligatoire pour ce salarié : une personne formée suffit dans l'établissement."
        : "À prévoir : personne n'est formé ici (1 personne minimum).",
    },
  ];
}
