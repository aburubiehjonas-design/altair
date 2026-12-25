/**
 * Autorisations de travail d'un salarié étranger (v0.326, demande du porteur du 11/12 : « Quand je crée un salarié je dois
 * avoir ces options et sur menu déroulant »). Un salarié peut en avoir plusieurs (ancien titre, récépissé, nouveau titre).
 *
 * Liste des documents : titres de séjour et documents provisoires qui permettent de travailler, ou de le demander, d'après
 * l'article R. 5221-3 du Code du travail et la fiche Service-Public F2728/F2734 (vérifiées le 11/12/2026). Les cartes
 * délivrées sous un ancien intitulé (« Compétences et talents ») restent dans la liste : des salariés les présentent encore.
 * Le CESEDA évolue : ajouter un intitulé ici suffit, rien n'est figé en base (texte libre contrôlé à l'enregistrement).
 */
import { isCalendarDay } from "@/lib/format/date-heure";
import { z } from "zod";

export interface WorkPermitType {
  /** Intitulé enregistré et affiché, tel qu'il figure sur le document. */
  label: string;
  /** Rappel affiché sous la liste quand ce type est choisi (conditions d'emploi). */
  hint?: string;
  /** Autres mots tapés par un responsable pour le retrouver (ex. « APS », « algérien »). */
  keywords?: string;
}

const AUTH = "Autorisation de travail à demander à l'employeur (ANEF) avant l'embauche.";
const STUDENT =
  "Sans autorisation : 964 heures par an au plus (60 % de la durée légale). Au-delà, autorisation de travail obligatoire.";
/** Accord franco-algérien : pas de droit au travail accessoire sans autorisation (Service-Public F2713, relu le 25/12/2026). */
const ALGERIAN_STUDENT =
  "Autorisation de travail à demander par l'employeur avant l'embauche. Ensuite, 50 % au plus de la durée annuelle de travail de la branche.";
const RECEIPT = "Valable seulement s'il porte la mention « autorise son titulaire à travailler ».";

export const WORK_PERMIT_TYPES: readonly WorkPermitType[] = [
  { label: "Autorisation provisoire de séjour", keywords: "APS" },
  {
    label: "Autorisation provisoire de séjour pour jeunes diplômés (recherche d'emploi / création d'entreprise)",
    keywords: "APS diplômé",
  },
  { label: "Autorisation provisoire de séjour « Parent accompagnant d'un enfant malade »", keywords: "APS parent" },
  { label: "Autorisation provisoire de séjour « Protection temporaire » (Ukraine)", keywords: "APS ukrainien" },
  {
    label: "Autorisation provisoire de travail",
    hint: "Activité limitée aux termes de l'autorisation (12 mois au plus, renouvelable).",
    keywords: "APT",
  },
  {
    label: "Attestation de demandeur d'asile (avec autorisation de travail)",
    hint: "Travail possible seulement après 6 mois sans réponse de l'OFPRA et avec une autorisation de travail.",
    keywords: "asile",
  },
  { label: "Attestation de décision favorable", hint: "Permet de travailler si la carte à délivrer l'autorise." },
  { label: "Attestation de prolongation d'instruction", hint: "Permet de travailler si la carte demandée l'autorise." },
  { label: "Carte de résident", keywords: "10 ans résident" },
  { label: "Carte de résident permanent", keywords: "résident" },
  {
    label: "Carte de résident longue durée-UE",
    hint: "Délivrée en France. Une carte longue durée-UE d'un autre pays de l'UE ne permet pas de travailler en France.",
    keywords: "UE résident",
  },
  { label: "Carte de séjour « Article 50 TUE »", keywords: "britannique Royaume-Uni Brexit" },
  { label: "Carte de séjour permanent « Article 50 TUE »", keywords: "britannique Royaume-Uni Brexit" },
  { label: "Carte de séjour « Apatride »" },
  { label: "Carte de séjour « Bénéficiaire de la protection subsidiaire »", keywords: "réfugié protection" },
  {
    label: "Carte de séjour « Membre de famille d'un bénéficiaire de la protection subsidiaire ou d'un apatride »",
    keywords: "réfugié famille",
  },
  { label: "Carte de séjour « Compétences et talents »", keywords: "ancien talent" },
  {
    label: "Carte de séjour « Talent » (passeport talent)",
    hint: "Dans l'activité qui a permis d'obtenir la carte.",
    keywords: "passeport talent",
  },
  { label: "Carte de séjour « Talent (famille) »", keywords: "passeport talent famille" },
  { label: "Carte de séjour « Collaborateur détaché ICT »", keywords: "salarié détaché ICT" },
  { label: "Carte de séjour « Salarié détaché ICT (famille) »", keywords: "ICT famille" },
  {
    label: "Carte de séjour « Salarié détaché mobile ICT »",
    hint: "Sans autorisation pour une mission de 90 jours au plus.",
    keywords: "ICT mobile",
  },
  { label: "Carte de séjour « Salarié détaché mobile ICT (famille) »", keywords: "ICT mobile famille" },
  { label: "Carte de séjour « Stagiaire ICT (famille) »", keywords: "ICT stagiaire famille" },
  { label: "Carte de séjour « Stagiaire mobile ICT (famille) »", keywords: "ICT stagiaire mobile famille" },
  {
    label: "Carte de séjour « Recherche d'emploi / création d'entreprise »",
    hint: "Emploi en lien avec la formation ou les recherches, au-dessus du salaire minimum fixé par arrêté.",
    keywords: "jeune diplômé",
  },
  {
    label: "Carte de séjour « Travailleur saisonnier »",
    hint: AUTH + " Travaux saisonniers, 6 mois par an au plus.",
    keywords: "saisonnier",
  },
  {
    label: "Carte de séjour « Membre de la famille d'un citoyen de l'Union / EEE / Suisse »",
    keywords: "UE famille européen",
  },
  {
    label: "Carte de séjour « Étudiant Algérien »",
    hint: ALGERIAN_STUDENT,
    keywords: "certificat résidence algérien étudiant",
  },
  { label: "Certificat de résidence algérien (10 ans)", keywords: "algérien résident" },
  { label: "Certificat de résidence algérien « Salarié »", hint: AUTH, keywords: "algérien" },
  { label: "Certificat de résidence algérien « Vie privée et familiale »", keywords: "algérien" },
  {
    label: "Récépissé de première demande portant la mention « Autorise son titulaire à travailler »",
    hint: RECEIPT,
    keywords: "récépissé",
  },
  {
    label: "Récépissé de renouvellement portant la mention « Autorise son titulaire à travailler »",
    hint: RECEIPT,
    keywords: "récépissé",
  },
  {
    label: "Visa de court séjour Schengen",
    hint: "Seulement pour certaines activités de 3 mois au plus (manifestations, audit, enseignement…). Pour un emploi en restaurant, une autorisation de travail est nécessaire.",
    keywords: "visa C",
  },
  { label: "Visa vacances-travail", keywords: "PVT" },
  { label: "VLS-TS* ou Carte de séjour « Collaborateur »", keywords: "visa long séjour" },
  { label: "VLS-TS* ou Carte de séjour « Étudiant »", hint: STUDENT, keywords: "visa long séjour étudiant" },
  {
    label: "VLS-TS* ou Carte de séjour « Étudiant – programme de mobilité »",
    hint: STUDENT,
    keywords: "visa long séjour étudiant mobilité",
  },
  {
    label: "VLS-TS* ou Carte de séjour « Salarié »",
    hint: AUTH + " Une autorisation par employeur et par contrat.",
    keywords: "visa long séjour salarié",
  },
  {
    label: "VLS-TS* ou Carte de séjour « Travailleur temporaire »",
    hint: AUTH + " Une autorisation par employeur et par contrat.",
    keywords: "visa long séjour CDD",
  },
  { label: "VLS-TS* ou Carte de séjour « Vie privée et familiale »", keywords: "visa long séjour VPF" },
  { label: "Autre document autorisant à travailler" },
];

export const VLS_TS_NOTE = "*VLS-TS : visa de long séjour valant titre de séjour.";

/** Accents et casse ignorés, pour la recherche dans la liste. */
export const foldSearch = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Types dont l'intitulé ou les mots-clés contiennent tous les mots tapés. */
export function searchWorkPermitTypes(query: string): WorkPermitType[] {
  const words = foldSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...WORK_PERMIT_TYPES];
  return WORK_PERMIT_TYPES.filter((t) => {
    const hay = foldSearch(`${t.label} ${t.keywords ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

export const workPermitType = (label: string | null | undefined) =>
  label ? WORK_PERMIT_TYPES.find((t) => t.label === label) : undefined;

export interface WorkPermit {
  type: string | null;
  number: string | null;
  /** Date de début de validité. */
  validFrom: string | null;
  /** Date d'expiration. */
  expiry: string | null;
  /** Date d'autorisation de travail (accord de la préfecture / ANEF). */
  authorizationDate: string | null;
  /** « L'autorisation n'a pas encore été reçue ». */
  pending: boolean;
}

const date = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus`)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const workPermitSchema = z
  .object({
    type: text(160, "Type de document"),
    number: text(40, "Numéro du document"),
    validFrom: date,
    expiry: date,
    authorizationDate: date,
    pending: z.boolean().optional().default(false),
  })
  .superRefine((p, c) => {
    if (!p.type && (p.number || p.validFrom || p.expiry || p.authorizationDate))
      c.addIssue({
        code: "custom",
        path: ["type"],
        message: "Choisissez le type de document de l'autorisation de travail",
      });
    if (p.validFrom && p.expiry && p.expiry < p.validFrom)
      c.addIssue({ code: "custom", path: ["expiry"], message: "La date d'expiration précède le début de validité" });
  });

export const workPermitsSchema = z
  .array(workPermitSchema)
  .max(10, "10 autorisations de travail au plus")
  // Une carte vide (ajoutée puis laissée blanche) n'est pas enregistrée.
  .transform((list) =>
    list.filter((p) => p.type || p.number || p.validFrom || p.expiry || p.authorizationDate || p.pending),
  );

/** Lit le champ caché du formulaire (JSON). Absent = inchangé ; illisible = liste vide refusée par une erreur claire. */
export function parseWorkPermitsField(raw: FormDataEntryValue | null): unknown[] | undefined {
  if (raw === null || typeof raw !== "string") return undefined;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Autorisation « en cours » d'après la liste : celle qui expire le plus tard parmi les documents reçus (sans date
 * d'expiration = en tête, ex. carte de résident permanent) ; à défaut, la première. Elle alimente les anciens champs du
 * salarié (type, numéro, fin de validité) que lisent les contrats, le registre du personnel, la conformité et les alertes RH.
 */
export function currentWorkPermit(list: readonly WorkPermit[]): WorkPermit | null {
  const typed = list.filter((p) => p.type);
  if (!typed.length) return null;
  const received = typed.filter((p) => !p.pending);
  const pool = received.length ? received : typed;
  return [...pool].sort((a, b) =>
    a.expiry === b.expiry ? 0 : a.expiry === null ? -1 : b.expiry === null ? 1 : a.expiry < b.expiry ? 1 : -1,
  )[0]!;
}

export function legacyWorkPermitFields(list: readonly WorkPermit[]) {
  const p = currentWorkPermit(list);
  return { workPermitType: p?.type ?? null, workPermitNumber: p?.number ?? null, workPermitExpiry: p?.expiry ?? null };
}

/** Liste lue sur un salarié : nouvelles cartes, ou l'ancien titre unique (fiches d'avant v0.326) présenté comme une carte. */
export function employeeWorkPermits(e: {
  workPermits?: readonly WorkPermit[] | null;
  workPermitType: string | null;
  workPermitNumber: string | null;
  workPermitExpiry: string | null;
}): WorkPermit[] {
  if (e.workPermits?.length) return [...e.workPermits];
  if (!e.workPermitType && !e.workPermitNumber && !e.workPermitExpiry) return [];
  return [
    {
      type: e.workPermitType,
      number: e.workPermitNumber,
      validFrom: null,
      expiry: e.workPermitExpiry,
      authorizationDate: null,
      pending: false,
    },
  ];
}

/** Une autorisation est attendue (« pas encore reçue ») et aucun document reçu n'est valable à cette date. */
export function workPermitPending(list: readonly WorkPermit[], today: string): boolean {
  if (!list.some((p) => p.pending)) return false;
  return !list.some(
    (p) => !p.pending && p.type && (!p.validFrom || p.validFrom <= today) && (!p.expiry || p.expiry >= today),
  );
}
