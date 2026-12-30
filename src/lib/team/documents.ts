/**
 * Contenu des documents RH (contrat, avenant, attestation employeur, certificat de travail), en blocs de mise en page.
 * Fonctions pures et testées. Les modèles s'appuient sur le Code du travail et la convention HCR (IDCC 1979) ;
 * ils doivent être relus une fois par l'expert-comptable ou le conseil de l'employeur avant usage.
 */
import { aLieu, deNom, queNom } from "@/lib/format/lieu";
import { MENTION_ADRESSE, MENTION_SIRET, MENTION_URSSAF } from "./contract-mentions";
import { horsAlphabetLatin } from "@/lib/format/sans-accent";
import { D, Money, formatEUR } from "@/lib/finance";
import type { Block } from "@/lib/documents/pdf";
import { CDD_REASONS, categoryLabel, contractKindLabel } from "./hr";
import { monthlyFromHourly } from "./salary";

export interface Employer {
  companyName: string;
  legalForm: string | null;
  siren: string | null;
  siret: string | null;
  apeCode: string | null;
  establishmentName: string;
  address: string | null;
  city: string | null;
  representativeName: string | null;
  representativeTitle: string | null;
  representativeCivility?: string | null;
  rcsCity?: string | null;
  urssafNumber?: string | null;
  mobilityArea?: string | null;
  /** Secteur écrit au contrat tant que `mobilityArea` est vide, selon la commune du restaurant. */
  mobilityDefault?: string;
  urssaf: string | null;
  pensionFund: string | null;
  healthInsurer: string | null;
  welfareFund: string | null;
  occupationalHealth: string | null;
  /** Codes du fichier DPAE officiel (v0.338). */
  urssafCode?: string | null;
  occupationalHealthCode?: string | null;
  /** Caméras dans l'établissement (« oui » / « non », Mentions employeur, RH-003 v0.411) : seul « non » retire la clause vidéo (sans réponse, elle reste écrite comme avant). */
  videoSurveillance?: string | null;
}
export interface Person {
  gender: string | null;
  firstName: string;
  lastName: string;
  birthName: string;
  birthDate: string | null;
  birthPlace: string | null;
  birthCountry: string | null;
  nationality: string | null;
  address: string | null;
  workPermitType: string | null;
  workPermitNumber: string | null;
  workPermitExpiry: string | null;
  /** NIR en clair, seulement pour les documents qui l'exigent (contrat, avenant de durée). */
  socialSecurity?: string | null;
}
export interface ContractData {
  id: string;
  kind: string;
  startDate: string;
  endDate: string | null;
  trialEndDate: string | null;
  position: string;
  level: string | null;
  step: string | null;
  category: string;
  weeklyHours: string | null;
  hourlyRateGross: string | null;
  monthlyGross: string | null;
  cddReason: string | null;
  replacedPerson: string | null;
  mealBenefit: string | null;
  /** Temps partiel : répartition entre les jours (L3123-6). */
  partTimeSchedule?: string | null;
}
export type HrDocKind =
  | "contrat"
  | "avenant"
  | "attestation"
  | "certificat"
  | "avertissement"
  | "fin_essai"
  | "renouvellement_essai"
  | "acompte"
  | "solde_tout_compte"
  | "releve_heures";
export const HR_DOC_LABELS: Record<HrDocKind, string> = {
  contrat: "Contrat de travail",
  avenant: "Avenant au contrat",
  attestation: "Attestation employeur",
  certificat: "Certificat de travail",
  avertissement: "Avertissement",
  fin_essai: "Rupture de la période d'essai",
  renouvellement_essai: "Renouvellement de la période d'essai",
  acompte: "Demande d'acompte sur salaire",
  solde_tout_compte: "Reçu pour solde de tout compte",
  releve_heures: "Relevé d'heures mensuel",
};
/** Documents qui demandent une saisie au moment de la génération (dates, faits, montant). */
export const HR_DOC_INPUTS: Partial<Record<HrDocKind, true>> = {
  avertissement: true,
  fin_essai: true,
  acompte: true,
  solde_tout_compte: true,
  releve_heures: true,
};
/** Contrats encadrés par un formulaire officiel (Cerfa, convention de stage) : pas de génération. */
export const NOT_GENERATED: Record<string, string> = {
  apprentissage: "Le contrat d'apprentissage se fait sur le Cerfa officiel (n° 10103) transmis à l'OPCO.",
  professionnalisation:
    "Le contrat de professionnalisation se fait sur le Cerfa officiel (n° 12434) transmis à l'OPCO.",
  stage: "Un stage relève d'une convention tripartite fournie par l'école.",
  dirigeant: "Un dirigeant non salarié n'a pas de contrat de travail.",
};

export const frDate = (iso: string | null | undefined) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const months = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
  ];
  return `${d === 1 ? "1er" : d} ${months[m! - 1]} ${y}`;
};
const civ = (p: Person) => (p.gender === "F" ? "Madame" : p.gender === "M" ? "Monsieur" : "");
const fullName = (p: Person) => `${civ(p)} ${p.firstName} ${p.lastName}`.trim();
const e = (p: Pick<Person, "gender">, masc: string, fem: string) =>
  masc === fem || p.gender === "M" ? masc : p.gender === "F" ? fem : `${masc}(e)`;
const salarie = (p: Person) => (p.gender === "F" ? "la Salariée" : "le Salarié");
const Salarie = (p: Person) => (p.gender === "F" ? "La Salariée" : "Le Salarié");
const eur = (v: D) => formatEUR(Money.of(v.toFixed(2)));
const hoursTxt = (v: D) => v.toDecimalPlaces(2).toString().replace(".", ",");

/**
 * Heures mensualisées (h × 52 / 12) et salaire mensuel brut correspondant, en décimal. Depuis un taux horaire, les heures de la 36e
 * à la dernière du contrat sont majorées comme partout dans ALTAIR (`monthlyFromHourly`) : le contrat à 39 h écrivait le taux
 * fois 169 h en disant les majorations comprises (C02-328).
 */
export function monthlyPay(c: ContractData): { hours: D | null; gross: D | null } {
  const hours = c.weeklyHours ? new D(c.weeklyHours).times(52).div(12).toDecimalPlaces(2, D.ROUND_HALF_UP) : null;
  if (c.monthlyGross) return { hours, gross: new D(c.monthlyGross) };
  const gross = c.hourlyRateGross && c.weeklyHours ? monthlyFromHourly(c.hourlyRateGross, c.weeklyHours) : null;
  return { hours, gross: gross === null ? null : new D(gross) };
}

function employerIdentity(em: Employer): string {
  const ids = [
    em.siret ? `SIRET ${em.siret}` : em.siren ? `SIREN ${em.siren}` : null,
    em.apeCode ? `code APE ${em.apeCode}` : null,
    em.urssaf ? `cotisations versées à l'URSSAF ${em.urssaf.replace(/^\s*urssaf\s+/i, "")}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return `La société ${em.companyName}${em.legalForm ? ` (${em.legalForm})` : ""}, ${ids ? `${ids}, ` : ""}exploitant l'établissement ${em.establishmentName}${em.address ? ` situé ${em.address}` : ""}, représentée par ${em.representativeName ?? "son représentant légal"}${em.representativeTitle ? ` en qualité ${deNom(em.representativeTitle)}` : ""},`;
}
function personIdentity(p: Person): string {
  const born = p.birthDate
    ? `${e(p, "né", "née")} le ${frDate(p.birthDate)}${p.birthPlace ? ` à ${p.birthPlace}` : ""}${p.birthCountry ? ` (${p.birthCountry})` : ""}`
    : null;
  const parts = [
    born,
    p.nationality ? `de nationalité ${p.nationality}` : null,
    p.address ? `demeurant ${p.address}` : null,
    p.workPermitType
      ? `titulaire du titre ${p.workPermitType}${p.workPermitNumber ? ` n° ${p.workPermitNumber}` : ""}${p.workPermitExpiry ? ` valable jusqu'au ${frDate(p.workPermitExpiry)}` : ""}`
      : null,
  ].filter(Boolean);
  return `${fullName(p)}${p.birthName !== p.lastName ? `, ${e(p, "né", "née")} ${p.birthName}` : ""}${parts.length ? `, ${parts.join(", ")}` : ""},`;
}
const classification = (c: ContractData) =>
  `${c.level ? `niveau ${c.level}${c.step ? `, échelon ${c.step}` : ""}, ` : ""}statut ${categoryLabel(c.category).toLowerCase()}`;

/** Mentions employeur que les contrats réclament (v0.298), à saisir dans Structure et administration › établissement. */
export function contractMentionsMissing(
  em: Pick<Employer, "representativeName" | "urssaf" | "urssafNumber" | "address" | "city" | "siret" | "siren">,
): string[] {
  const m: string[] = [];
  if (!em.representativeName) m.push("nom du représentant (président ou gérant)");
  if (!em.urssaf) m.push(MENTION_URSSAF);
  if (!em.urssafNumber) m.push("numéro de cotisant URSSAF");
  if (!em.siret && !em.siren) m.push(MENTION_SIRET);
  if (!em.address || !em.city) m.push(MENTION_ADRESSE);
  return m;
}

/** Cas de modification de la répartition et communication des horaires (C. trav. L3123-6, L3123-11), texte commun aux modèles. */
export const partTimeChanges = (who: string) =>
  `Cette répartition peut être modifiée en cas de surcroît temporaire d'activité, d'absence d'un salarié ou de réorganisation du service, en prévenant ${who} au moins 7 jours ouvrés à l'avance (C. trav. L3123-11). Les horaires de travail de chaque journée sont communiqués par écrit, par le planning remis dans l'application, au moins 7 jours à l'avance.`;

/** Temps partiel : moins de 35 h par semaine (hors extra, stage et dirigeant). */
export const isPartTime = (c: Pick<ContractData, "kind" | "weeklyHours">) =>
  !!c.weeklyHours && Number(c.weeklyHours) < 35 && ["cdi", "cdd", "saisonnier"].includes(c.kind);

/** Répartition des heures d'un temps partiel, reprise par tout avenant qui touche la durée (Cass. soc. 20/06/2013, n° 10-20.507). */
export const partTimeClause = (c: Pick<ContractData, "partTimeSchedule">, who: string) =>
  `La durée du travail est répartie entre les jours de la semaine comme suit : ${c.partTimeSchedule?.trim() || "____________"}. ${partTimeChanges(who)}`;

/** Dernier jour de l'avenant temporaire, et premier jour du provisoire (un changement peut survenir en cours de route). */
export type Temporary = { until: string; since: string };

/** Avenant temporaire : sa fin et le retour aux conditions d'avant, écrits dans l'avenant lui-même (un seul document à signer). */
export const temporaryClause = (from: string, { until, since }: Temporary) =>
  `Le présent avenant est temporaire : il s'applique du ${frDate(from)} au ${frDate(until)} inclus. Le lendemain, les conditions du contrat de travail en vigueur avant le ${frDate(since)} s'appliquent de nouveau, sans autre formalité.`;

/** L'avenant change-t-il la durée, ou la répartition, d'un temps partiel ? */
const partTimeAmended = (prev: ContractData, next: ContractData) =>
  isPartTime(next) &&
  (Number(prev.weeklyHours ?? 0) !== Number(next.weeklyHours) ||
    (prev.partTimeSchedule?.trim() || "") !== (next.partTimeSchedule?.trim() || ""));

/**
 * Renouvellement de la période d'essai (CCN HCR art. 13 ; L1221-21) : en CDI seulement, et jamais pour un employé de
 * niveau I, échelon 1. Rend la raison du refus, ou null s'il est possible.
 */
export function trialRenewalBlocked(c: Pick<ContractData, "kind" | "level" | "step">): string | null {
  if (c.kind !== "cdi") return "La période d'essai d'un contrat à durée déterminée ne se renouvelle pas.";
  if (/^(I|1)$/i.test(c.level?.trim() ?? "") && c.step?.trim() === "1")
    return "La convention HCR (art. 13) exclut le renouvellement de l'essai au niveau I, échelon 1.";
  return null;
}

/** Informations manquantes empêchant un document correct (affichées à l'utilisateur, jamais inventées). */
/**
 * Rédaction conforme (Jonas, 13/12/2026 : « prends ceux légal en France, pas besoin d'avocat, secteur HCR »).
 * Appliquée aux contrats ALTAIR et aux trames Word de l'avocat, paragraphe par paragraphe, après remplissage :
 * - données personnelles : fondement = exécution du contrat et obligations légales (RGPD art. 6.1 b et c), pas le consentement
 *   (le consentement d'un salarié n'est pas libre, lignes directrices CNIL / CEPD 05/2020) ;
 * - pas de faute « grave » qualifiée d'avance : la qualification revient à l'employeur au cas par cas puis au juge (C. trav. L1331-1, L1332-1 à 3) ;
 * - dénigrement : seul l'abus de la liberté d'expression est fautif (C. trav. L1121-1, L2281-1) ;
 * - « toutes tâches ménagères » limité au nettoyage lié au poste et à l'hygiène (modification du contrat sinon, C. civ. 1193) ;
 * - caméras : clause « sans objet » quand l'établissement répond « non » (C. trav. L1222-4, L1121-1).
 */
export function legalWording(text: string, em: Pick<Employer, "videoSurveillance">): string {
  let t = text;
  t = t.replace(
    /En signant le présent contrat, (.+?) autorise la Société à collecter, enregistrer et stocker ces données,? qui ne seront traitées (?:et utilisées )?que dans la mesure (de ce qui est nécessaire|nécessaire)/,
    (_m, who: string, need: string) =>
      `Ces données concernant ${who} sont traitées sur le fondement de l'exécution du contrat de travail et des obligations légales de la Société (RGPD, art. 6.1 b et c), uniquement dans la mesure ${need}`,
  );
  t = t.replace(
    /il est expressément accepté par (.+?) qu'(il|elle) pourra effectuer toutes tâches ménagères qui pourraient lui être confiées/,
    (_m, who: string) =>
      `${who} pourra effectuer les tâches de nettoyage et de rangement liées à son poste et aux règles d'hygiène de l'établissement`,
  );
  t = t.replace(
    /s'engage ainsi à ne pas dénigrer la Société ni aucune société du Groupe, dans un cadre public comme privé\./,
    "s'engage ainsi, dans le respect de sa liberté d'expression, à ne pas tenir publiquement de propos injurieux, diffamatoires ou excessifs envers la Société ou une société du Groupe.",
  );
  t = t.replace(
    /Tout manquement à cette obligation sera de nature à constituer une faute grave pouvant justifier la rupture du contrat de travail\./,
    "Tout manquement à cette obligation pourra donner lieu à une sanction disciplinaire, dans le respect de la procédure prévue par le Code du travail.",
  );
  t = t.replace(/pouvant aller jusqu'au licenciement pour faute grave\./, "pouvant aller jusqu'au licenciement.");
  if (
    em.videoSurveillance === "non" &&
    /est informée? que l'établissement est (équipé de caméras|placé sous vidéosurveillance)/.test(t)
  )
    t = "Sans objet : l'établissement n'est pas équipé de caméras de vidéoprotection.";
  return t;
}

export function missingFor(
  kind: HrDocKind,
  em: Employer,
  p: Person,
  c: ContractData | null,
  prev: ContractData | null = null,
): string[] {
  const m: string[] = [];
  if (!em.representativeName) m.push("Nom du représentant de l'employeur (Réglages › Mes restaurants)");
  if (!em.siret && !em.siren) m.push("SIRET de l'établissement ou SIREN de la société");
  if (!em.address) m.push("Adresse de l'établissement");
  // Le nom du contrat est celui de la pièce d'identité, en lettres latines ; la déclaration d'embauche refuse les autres.
  if (horsAlphabetLatin(`${p.firstName}${p.lastName}${p.birthName}`))
    m.push("Nom et prénom du salarié en lettres latines, comme sur sa pièce d'identité ou son titre de séjour");
  if (kind === "contrat" || kind === "avenant") {
    if (!em.city) m.push("Ville de l'établissement");
    if (!p.birthDate) m.push("Date de naissance du salarié");
    if (!p.address) m.push("Adresse du salarié");
    if (c && !c.weeklyHours && c.kind !== "extra") m.push("Durée hebdomadaire du contrat");
    if (c && !c.monthlyGross && !c.hourlyRateGross) m.push("Rémunération du contrat");
  }
  const schedule = "Répartition des heures par jour (temps partiel, C. trav. L3123-6) : fiche du salarié › Contrats";
  // C02-127 : un avenant qui change la durée d'un temps partiel l'écrit aussi, sinon il est présumé à temps plein.
  if (kind === "avenant" && c && prev && partTimeAmended(prev, c) && !c.partTimeSchedule?.trim()) m.push(schedule);
  if (kind === "contrat" && c) {
    // RH-003 (audit 13/12/2026) : mentions obligatoires vérifiées avant de générer.
    if (isPartTime(c) && !c.partTimeSchedule?.trim()) m.push(schedule);
    if (["cdd", "extra", "saisonnier"].includes(c.kind) && !em.pensionFund)
      m.push("Caisse de retraite complémentaire (CDD, C. trav. L1242-12) : Réglages › Mes restaurants");
  }
  return m;
}

type Paye = ReturnType<typeof monthlyPay>;

/** « Motif et durée » d'un contrat à durée déterminée. */
function motifEtDuree(c: ContractData, usage: boolean, seasonal: boolean): Block[] {
  const b: Block[] = [];
  const reason = CDD_REASONS.find((r) => r.code === c.cddReason)?.label;
  if (usage)
    b.push({
      kind: "para",
      text: `Le présent contrat est conclu au titre de l'article L. 1242-2, 3° du Code du travail, l'hôtellerie-restauration étant un secteur où il est d'usage constant de ne pas recourir au contrat à durée indéterminée pour cet emploi par nature temporaire (extra).`,
    });
  else if (reason)
    b.push({
      kind: "para",
      text: `Le présent contrat est conclu pour le motif suivant (article L. 1242-2 du Code du travail) : ${reason.toLowerCase()}${c.replacedPerson ? `, en remplacement ${deNom(c.replacedPerson)}` : ""}.`,
    });
  b.push({
    kind: "para",
    text:
      c.endDate === c.startDate
        ? `Il est conclu pour la journée du ${frDate(c.startDate)}.`
        : `Il prend effet le ${frDate(c.startDate)} et prend fin le ${frDate(c.endDate)}.${usage || seasonal ? "" : " Il pourra être renouvelé dans les conditions prévues par la loi."}`,
  });
  return b;
}

/** « Durée du travail » : heures par semaine, heures supplémentaires ou temps partiel. */
function dureeDuTravail(p: Person, c: ContractData, pay: Paye): Block[] {
  const b: Block[] = [];
  if (c.weeklyHours) {
    const h = new D(c.weeklyHours);
    b.push({
      kind: "para",
      text: `La durée hebdomadaire de travail est fixée à ${hoursTxt(h)} heures${pay.hours ? `, soit ${hoursTxt(pay.hours)} heures par mois` : ""}. Les horaires sont fixés par le planning communiqué par l'Employeur ; ils peuvent varier selon les besoins du service dans le respect des durées maximales et des repos prévus par la convention HCR.`,
    });
    if (h.gt(35))
      b.push({
        kind: "para",
        text: `Les heures accomplies au-delà de 35 heures par semaine sont des heures supplémentaires, rémunérées avec les majorations prévues par la convention collective.`,
      });
    if (isPartTime(c))
      b.push({
        kind: "para",
        text: `Le contrat est à temps partiel. La durée du travail est répartie entre les jours de la semaine comme suit : ${c.partTimeSchedule?.trim() || "____________"}. ${partTimeChanges(salarie(p))} Des heures complémentaires peuvent être demandées dans la limite d'un dixième de la durée prévue, avec les majorations légales.`,
      });
  } else
    b.push({
      kind: "para",
      text: `Les horaires de travail sont ceux de la mission, fixés par l'Employeur et communiqués ${p.gender === "F" ? "à la Salariée" : "au Salarié"}.`,
    });
  return b;
}

/** « Rémunération » : salaire, fin de contrat, congés payés et repas. */
function remuneration(p: Person, c: ContractData, pay: Paye, fixed: boolean, precaire: boolean): Block[] {
  const b: Block[] = [];
  if (c.monthlyGross)
    b.push({
      kind: "para",
      text: `${Salarie(p)} percevra un salaire mensuel brut de ${eur(new D(c.monthlyGross))}${pay.hours ? ` pour ${hoursTxt(pay.hours)} heures mensuelles` : ""}.`,
    });
  else if (c.hourlyRateGross)
    b.push({
      kind: "para",
      text: `${Salarie(p)} percevra un taux horaire brut de ${eur(new D(c.hourlyRateGross))}${pay.gross ? `, soit un salaire mensuel brut de ${eur(pay.gross)} pour ${hoursTxt(pay.hours!)} heures mensuelles${new D(c.weeklyHours!).gt(35) ? ", majorations des heures supplémentaires comprises" : ""}` : ""}.`,
    });
  if (precaire)
    b.push({
      kind: "para",
      text: "À l'échéance du contrat, une indemnité de fin de contrat égale à 10 % de la rémunération brute totale sera versée, sauf dans les cas d'exclusion prévus par l'article L. 1243-10 du Code du travail.",
    });
  b.push({
    kind: "para",
    text: fixed
      ? "Une indemnité compensatrice de congés payés égale à 10 % de la rémunération brute totale sera versée à la fin du contrat si les congés n'ont pas pu être pris."
      : "",
  });
  if (c.mealBenefit === "nature")
    b.push({
      kind: "para",
      text: "Les repas pris dans l'établissement pendant le service constituent un avantage en nature, évalué selon le barème en vigueur et mentionné sur le bulletin de paie.",
    });
  else if (c.mealBenefit === "indemnite")
    b.push({
      kind: "para",
      text: "Lorsque le repas n'est pas fourni, une indemnité compensatrice de nourriture est versée conformément à la convention collective.",
    });
  return b;
}

export function contractDoc(em: Employer, p: Person, c: ContractData): Block[] {
  const fixed = c.kind !== "cdi";
  const usage = c.kind === "extra" || c.cddReason === "usage";
  const seasonal = c.kind === "saisonnier" || c.cddReason === "saisonnier";
  const pay = monthlyPay(c);
  const title =
    c.kind === "cdi"
      ? "Contrat de travail à durée indéterminée"
      : c.kind === "extra"
        ? "Contrat de travail à durée déterminée d'usage (extra)"
        : c.kind === "saisonnier"
          ? "Contrat de travail saisonnier à durée déterminée"
          : "Contrat de travail à durée déterminée";
  const b: Block[] = [
    { kind: "title", text: title },
    {
      kind: "subtitle",
      text: "Convention collective nationale des hôtels, cafés, restaurants (HCR) du 30 avril 1997 · IDCC 1979",
    },
    { kind: "heading", text: "Entre les soussignés" },
    { kind: "para", text: employerIdentity(em) },
    { kind: "para", text: "ci-après « l'Employeur », d'une part," },
    { kind: "para", text: "et" },
    { kind: "para", text: personIdentity(p) },
    { kind: "para", text: `ci-après « ${salarie(p)} », d'autre part.` },
    { kind: "para", text: "Il a été convenu ce qui suit." },
  ];
  let n = 0;
  const art = (t: string) => b.push({ kind: "heading", text: `Article ${++n} · ${t}` });
  art("Engagement");
  b.push({
    kind: "para",
    text: `${Salarie(p)} est ${e(p, "engagé", "engagée")} à compter du ${frDate(c.startDate)} en qualité ${deNom(c.position)}, ${classification(c)} selon la grille de la convention collective HCR. La relation de travail est régie par le Code du travail et par cette convention collective, consultable sur le lieu de travail.`,
  });
  if (fixed) {
    art("Motif et durée");
    b.push(...motifEtDuree(c, usage, seasonal));
  }
  if (c.trialEndDate) {
    art("Période d'essai");
    b.push({
      kind: "para",
      text: `Le contrat ne deviendra définitif qu'à l'issue d'une période d'essai se terminant le ${frDate(c.trialEndDate)}, pendant laquelle chaque partie peut y mettre fin en respectant le délai de prévenance prévu par les articles L. 1221-25 et L. 1221-26 du Code du travail.`,
    });
  }
  art("Lieu de travail");
  b.push({
    kind: "para",
    text: `${Salarie(p)} exercera ses fonctions à l'établissement ${em.establishmentName}${em.address ? `, ${em.address}` : ""}.`,
  });
  art("Durée du travail");
  b.push(...dureeDuTravail(p, c, pay));
  art("Rémunération");
  b.push(...remuneration(p, c, pay, fixed, fixed && !usage && !seasonal));
  if (!fixed) {
    art("Congés payés");
    b.push({
      kind: "para",
      text: `${Salarie(p)} bénéficie des congés payés prévus par la loi, soit 2,5 jours ouvrables par mois de travail effectif, pris aux dates fixées en accord avec l'Employeur.`,
    });
  }
  art("Protection sociale");
  const caisses = [
    em.pensionFund ? `retraite complémentaire : ${em.pensionFund}` : null,
    em.welfareFund ? `prévoyance : ${em.welfareFund}` : null,
    em.healthInsurer ? `complémentaire santé : ${em.healthInsurer}` : null,
  ].filter(Boolean);
  b.push({
    kind: "para",
    text: `${Salarie(p)} relève des régimes de protection sociale en vigueur dans l'entreprise${caisses.length ? ` (${caisses.join(" ; ")})` : ""}.${em.occupationalHealth ? ` Service de prévention et de santé au travail : ${em.occupationalHealth}.` : ""}`,
  });
  art("Obligations professionnelles");
  b.push({
    kind: "para",
    text: `${Salarie(p)} s'engage à respecter le règlement intérieur s'il existe, les consignes d'hygiène et de sécurité alimentaire de l'établissement, ainsi qu'une stricte discrétion sur les informations dont ${p.gender === "F" ? "elle" : p.gender === "M" ? "il" : "il/elle"} aurait connaissance dans l'exercice de ses fonctions.`,
  });
  art("Fin du contrat");
  b.push({
    kind: "para",
    text: fixed
      ? "Le contrat prend fin à son terme. Il ne peut être rompu avant son échéance que dans les cas prévus par les articles L. 1243-1 et L. 1243-2 du Code du travail."
      : "Le contrat peut être rompu par l'une ou l'autre des parties dans les conditions prévues par le Code du travail et la convention collective, notamment quant au préavis.",
  });
  b.push({
    kind: "para",
    text: `Fait en deux exemplaires originaux${em.city ? `, ${aLieu(em.city)}` : ""}, le ____________________.`,
  });
  b.push({
    kind: "signatures",
    left: ["L'Employeur", em.representativeName ?? "", em.representativeTitle ?? ""],
    right: [Salarie(p), `${p.firstName} ${p.lastName}`, "« Lu et approuvé »"],
  });
  return b.filter((x) => !(x.kind === "para" && !x.text));
}

/** Avenant : liste uniquement ce qui change entre deux versions. */
export function amendmentChanges(prev: ContractData, next: ContractData): string[] {
  const out: string[] = [];
  const pp = monthlyPay(prev),
    np = monthlyPay(next);
  if (prev.position !== next.position) out.push(`Emploi : ${next.position} (au lieu ${deNom(prev.position)}).`);
  if (classification(prev) !== classification(next))
    out.push(`Classification : ${classification(next)} (au lieu de ${classification(prev)}).`);
  if ((prev.weeklyHours ?? "") !== (next.weeklyHours ?? "") && next.weeklyHours)
    out.push(
      `Durée du travail : ${hoursTxt(new D(next.weeklyHours))} heures par semaine${np.hours ? `, soit ${hoursTxt(np.hours)} heures par mois` : ""} (au lieu de ${prev.weeklyHours ? `${hoursTxt(new D(prev.weeklyHours))} heures` : "non précisé"}).`,
    );
  if (partTimeAmended(prev, next)) out.push(partTimeClause(next, "le salarié"));
  const pg = pp.gross,
    ng = np.gross;
  if (
    (prev.hourlyRateGross ?? "") !== (next.hourlyRateGross ?? "") ||
    (prev.monthlyGross ?? "") !== (next.monthlyGross ?? "") ||
    (pg && ng && !pg.eq(ng))
  )
    out.push(
      `Rémunération : ${next.monthlyGross ? `${eur(new D(next.monthlyGross))} brut par mois` : next.hourlyRateGross ? `${eur(new D(next.hourlyRateGross))} brut de l'heure${ng ? `, soit ${eur(ng)} brut par mois` : ""}` : "non précisée"}${pg ? ` (au lieu de ${eur(pg)} brut par mois)` : ""}.`,
    );
  if ((prev.endDate ?? "") !== (next.endDate ?? "") && next.kind !== "cdi" && next.endDate)
    out.push(`Terme du contrat : ${frDate(next.endDate)}.`);
  if (prev.kind !== next.kind)
    out.push(`Nature du contrat : ${contractKindLabel(next.kind)} (au lieu de ${contractKindLabel(prev.kind)}).`);
  if ((prev.mealBenefit ?? "") !== (next.mealBenefit ?? ""))
    out.push(
      `Repas : ${next.mealBenefit === "nature" ? "avantage en nature" : next.mealBenefit === "indemnite" ? "indemnité compensatrice" : "aucun"}.`,
    );
  return out;
}

export function amendmentDoc(
  em: Employer,
  p: Person,
  root: ContractData,
  prev: ContractData,
  next: ContractData,
  index: number,
  until: Temporary | null = null,
): Block[] {
  const changes = amendmentChanges(prev, next);
  return [
    { kind: "title", text: `Avenant n° ${index} au contrat de travail` },
    {
      kind: "subtitle",
      text: `Contrat ${contractKindLabel(root.kind)} du ${frDate(root.startDate)} · convention collective HCR (IDCC 1979)`,
    },
    { kind: "heading", text: "Entre les soussignés" },
    { kind: "para", text: employerIdentity(em) },
    { kind: "para", text: "ci-après « l'Employeur », d'une part," },
    { kind: "para", text: "et" },
    { kind: "para", text: personIdentity(p) },
    { kind: "para", text: `ci-après « ${salarie(p)} », d'autre part.` },
    { kind: "heading", text: "Article 1 · Objet" },
    {
      kind: "para",
      text: `D'un commun accord, les parties conviennent de modifier comme suit le contrat de travail, à compter du ${frDate(next.startDate)} :`,
    },
    {
      kind: "list",
      items: changes.length ? changes : ["Aucune modification de fond : mise à jour administrative du contrat."],
    },
    ...(until ? [{ kind: "para" as const, text: temporaryClause(next.startDate, until) }] : []),
    { kind: "heading", text: "Article 2 · Autres dispositions" },
    {
      kind: "para",
      text: "Toutes les autres clauses du contrat de travail et de ses avenants antérieurs demeurent inchangées.",
    },
    {
      kind: "para",
      text: `Fait en deux exemplaires originaux${em.city ? `, ${aLieu(em.city)}` : ""}, le ____________________.`,
    },
    {
      kind: "signatures",
      left: ["L'Employeur", em.representativeName ?? "", em.representativeTitle ?? ""],
      right: [Salarie(p), `${p.firstName} ${p.lastName}`, "« Lu et approuvé »"],
    },
  ];
}

/** Attestation employeur (attestation d'emploi), datée du jour. */
export function attestationDoc(
  em: Employer,
  p: Person,
  info: { hiredOn: string; position: string; kind: string; endDate: string | null; left: boolean },
  today: string,
): Block[] {
  const contract =
    info.kind === "cdi"
      ? "un contrat à durée indéterminée"
      : `un ${contractKindLabel(info.kind)}${info.endDate ? ` se terminant le ${frDate(info.endDate)}` : ""}`;
  const body = info.left
    ? `a été ${e(p, "employé", "employée")} par notre société du ${frDate(info.hiredOn)} au ${frDate(info.endDate)}, en dernier lieu en qualité ${deNom(info.position)}.`
    : `est ${e(p, "employé", "employée")} par notre société depuis le ${frDate(info.hiredOn)} en qualité ${deNom(info.position)}, dans le cadre d'${contract}, et fait toujours partie de nos effectifs à ce jour.`;
  return [
    {
      kind: "para",
      text: `${em.companyName}\n${em.establishmentName}${em.address ? `\n${em.address}` : ""}${em.siret ? `\nSIRET ${em.siret}` : ""}`,
      size: 9,
    },
    { kind: "space", size: 30 },
    { kind: "title", text: "Attestation employeur" },
    { kind: "space", size: 18 },
    {
      kind: "para",
      text: `Je ${e({ gender: null }, "soussigné", "soussignée")}, ${em.representativeName ?? "____________________"}, agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")} de la société ${em.companyName}, atteste ${queNom(fullName(p))}${p.birthDate ? `, ${e(p, "né", "née")} le ${frDate(p.birthDate)}` : ""}, ${body}`,
    },
    {
      kind: "para",
      text: "La présente attestation est délivrée à la demande de l'intéressé(e) pour servir et valoir ce que de droit.",
    },
    { kind: "space", size: 18 },
    { kind: "para", text: `Fait${em.city ? ` ${aLieu(em.city)}` : ""}, le ${frDate(today)}.`, align: "right" },
    {
      kind: "signatures",
      left: [],
      right: [em.representativeName ?? "L'Employeur", em.representativeTitle ?? "", "Signature et cachet"],
    },
  ];
}

/** Certificat de travail (C. trav. L. 1234-19, D. 1234-6), remis à la fin du contrat. */
export function certificateDoc(
  em: Employer,
  p: Person,
  periods: { from: string; to: string; position: string; classification: string }[],
  exitDate: string,
  today: string,
  portability: boolean,
): Block[] {
  return [
    {
      kind: "para",
      text: `${em.companyName}\n${em.establishmentName}${em.address ? `\n${em.address}` : ""}${em.siret ? `\nSIRET ${em.siret}` : ""}${em.apeCode ? ` · APE ${em.apeCode}` : ""}`,
      size: 9,
    },
    { kind: "space", size: 30 },
    { kind: "title", text: "Certificat de travail" },
    { kind: "space", size: 18 },
    {
      kind: "para",
      text: `Je ${e({ gender: null }, "soussigné", "soussignée")}, ${em.representativeName ?? "____________________"}, agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")} de la société ${em.companyName}, certifie avoir employé ${fullName(p)}${p.birthDate ? `, ${e(p, "né", "née")} le ${frDate(p.birthDate)}` : ""}, du ${frDate(periods[0]?.from)} au ${frDate(exitDate)}, en qualité de :`,
    },
    {
      kind: "list",
      items: periods.map((x) => `${x.position} (${x.classification}) du ${frDate(x.from)} au ${frDate(x.to)}`),
    },
    ...(portability
      ? [
          {
            kind: "para" as const,
            text: "L'intéressé(e) peut bénéficier du maintien à titre gratuit des garanties de complémentaire santé et de prévoyance (portabilité, article L. 911-8 du Code de la sécurité sociale), sous réserve d'être indemnisé(e) par l'assurance chômage.",
          },
        ]
      : []),
    { kind: "para", text: `${fullName(p)} nous quitte libre de tout engagement.` },
    { kind: "space", size: 18 },
    {
      kind: "para",
      text: `Fait${em.city ? ` ${aLieu(em.city)}` : ""}, le ${frDate(today)}, pour servir et valoir ce que de droit.`,
      align: "right",
    },
    {
      kind: "signatures",
      left: [],
      right: [em.representativeName ?? "L'Employeur", em.representativeTitle ?? "", "Signature et cachet"],
    },
  ];
}
