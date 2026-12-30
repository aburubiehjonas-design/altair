/**
 * Générateur d'affichages (§15.10, v0.93) : catalogue en données, règles pures.
 *
 * Règles (CLAUDE.md, ADR-092) :
 * - Liste reprise du cahier des charges (docs/produit/ALTAIR_MASTER_PLAN.md §15.10), « à valider par un professionnel » : ce n'est ni la
 *   liste officielle ni une liste exhaustive. Aucune affiche n'est déclarée obligatoire par ALTAIR.
 * - ALTAIR ne reproduit AUCUN modèle officiel ni aucun texte de loi : quand un modèle ou un texte peut être imposé, l'affiche le
 *   signale et laisse un champ à compléter avec le texte validé. Référence légale, emplacement et mode d'information (affichage
 *   physique ou tout moyen) restent « à documenter par un professionnel ».
 * - Les textes proposés sont neutres et modifiables ; un champ vide s'imprime « À compléter », jamais une valeur inventée.
 *
 * v0.409 (RH › Affichage obligatoire, ADR-AFFICHAGES-AUTO) : les affiches destinées aux salariés suivent la liste officielle
 * de service-public.gouv.fr (vérifiée le 08/07/2026), avec leurs articles, et se remplissent toutes seules. Seuls des textes
 * relevés dans la base LEGI sont reproduits (src/lib/compliance/legal-texts.ts) ; le Code pénal est donné par lien officiel.
 */
import { EQUAL_PAY_ARTICLES, LEGIFRANCE } from "./legal-texts";

export type PostingAudience = "salaries" | "clients";

/**
 * Sources de remplissage automatique : données déjà saisies dans ALTAIR, annuaires publics (inspection du travail, santé au
 * travail), numéros nationaux et propositions ALTAIR marquées comme telles (modifiables).
 */
export type Prefill =
  | "establishment_name"
  | "establishment_address"
  | "idcc"
  | "occupational_health"
  | "licence"
  | "menu_prices"
  | "menu_allergens"
  | "inspection_service"
  | "inspection_address"
  | "inspection_phone"
  | "health_address"
  | "health_phone"
  | "emergency_numbers"
  | "first_aiders"
  | "collective_hours"
  | "convention_title"
  | "consultation_place"
  | "duerp_access"
  | "cp_period"
  | "cp_order"
  | "smoking_rule"
  | "fire_rules"
  | "harassment_contacts"
  | "employer_signature";

export interface PostingField {
  key: string;
  label: string;
  prefill?: Prefill;
  long?: boolean;
  placeholder?: string;
  optional?: boolean;
  /** Composé depuis d'autres affiches (contacts Harcèlement) : jamais demandé dans « À compléter ». */
  derived?: boolean;
}

/** Base légale d'une affiche (v0.409) : sources officielles, mode d'information et seuil d'effectif. */
export interface PostingLegal {
  /** obligatoire = toute entreprise ; effectif = à partir de `minHeadcount` salariés ; situation = selon les locaux ou l'activité. */
  level: "obligatoire" | "effectif" | "situation";
  /** affichage = au mur ; tout_moyen = affichage, application ou remise (l'affiche imprimée suffit). */
  medium: "affichage" | "tout_moyen";
  refs: readonly { label: string; url: string }[];
  minHeadcount?: number;
  /** Point à faire vérifier (avocat, expert-comptable) : affiché sous l'affiche. */
  check?: string;
}

export interface PostingModel {
  code: string;
  audience: PostingAudience;
  title: string;
  /** Lignes du corps ; {cle} est remplacé par la valeur du champ (ou « À compléter »). */
  body: string[];
  fields: PostingField[];
  /** Un modèle ou un texte officiel peut être imposé : ALTAIR ne le reproduit pas. */
  officialModelWarning?: boolean;
  legal?: PostingLegal;
  /** QR codes imprimés sur l'affiche (texte officiel à jour sur Légifrance). */
  qr?: readonly { label: string; url: string }[];
  /** Ligne « Date et signature de l'employeur » (horaire collectif, art. D3171-2). */
  signature?: boolean;
}

const OFFICIAL =
  "Un modèle ou un texte officiel peut être imposé pour cette information : ALTAIR ne le reproduit pas. Vérifiez la source officielle et collez ici le texte validé.";
export const OFFICIAL_MODEL_NOTE = OFFICIAL;
export const POSTING_DISCLAIMER =
  "Modèle ALTAIR à valider par un professionnel. Référence légale, emplacement et mode d'information (affichage ou tout autre moyen) à documenter.";
export const TO_COMPLETE = "À compléter";

/** Sources officielles relues le 13/12/2026 (service-public : page « vérifiée le 08 juillet 2026 »). */
const SP = {
  label: "service-public.gouv.fr, affichages obligatoires",
  url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23106",
};
const ct = (art: string, id: string) => ({
  label: `Code du travail, art. ${art}`,
  url: `https://www.legifrance.gouv.fr/codes/article_lc/${id}`,
});
const D4711_1 = ct("D4711-1", "LEGIARTI000018527636");

export const POSTINGS: PostingModel[] = [
  // ───── Salariés (v0.409 : remplies toutes seules, sources officielles, à valider par un professionnel)
  {
    code: "inspection_travail",
    audience: "salaries",
    title: "Inspection du travail",
    body: [
      "{service}",
      "Adresse : {adresse}",
      "Téléphone : {telephone}",
      "Inspecteur ou inspectrice compétent(e) : {agent}",
    ],
    fields: [
      { key: "service", label: "Service", prefill: "inspection_service" },
      { key: "adresse", label: "Adresse", long: true, prefill: "inspection_address" },
      { key: "telephone", label: "Téléphone", prefill: "inspection_phone" },
      { key: "agent", label: "Nom de l'inspecteur", placeholder: "Demandez-le à l'inspection (téléphone ci-dessus)" },
    ],
    legal: {
      level: "obligatoire",
      medium: "affichage",
      refs: [D4711_1, SP],
      check: "Service trouvé pour votre département : vérifiez la section compétente pour votre adresse.",
    },
  },
  {
    code: "medecine_travail",
    audience: "salaries",
    title: "Médecine du travail",
    body: [
      "Service de prévention et de santé au travail : {service}",
      "Adresse : {adresse}",
      "Téléphone : {telephone}",
    ],
    fields: [
      { key: "service", label: "Service", prefill: "occupational_health" },
      { key: "adresse", label: "Adresse", long: true, prefill: "health_address" },
      { key: "telephone", label: "Téléphone", prefill: "health_phone" },
    ],
    legal: { level: "obligatoire", medium: "affichage", refs: [D4711_1, SP] },
  },
  {
    code: "secours",
    audience: "salaries",
    title: "Numéros d'urgence",
    body: ["{numeros}", "Hôpital le plus proche : {hopital}", "Secouristes de l'établissement : {sst}"],
    fields: [
      { key: "numeros", label: "Numéros", long: true, prefill: "emergency_numbers" },
      { key: "hopital", label: "Hôpital le plus proche (adresse)", optional: true },
      { key: "sst", label: "Secouristes (noms)", optional: true, prefill: "first_aiders" },
    ],
    legal: {
      level: "obligatoire",
      medium: "affichage",
      refs: [
        D4711_1,
        {
          label: "service-public.gouv.fr, numéros d'urgence",
          url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F33954",
        },
      ],
    },
  },
  {
    code: "horaires_collectifs",
    audience: "salaries",
    title: "Horaires collectifs de travail",
    body: ["{horaires}", "Repos hebdomadaire : {repos}", "{signature}"],
    signature: true,
    fields: [
      {
        key: "horaires",
        label: "Horaires et pauses (depuis vos modèles de shift)",
        long: true,
        prefill: "collective_hours",
      },
      { key: "repos", label: "Repos hebdomadaire", optional: true, placeholder: "Ex. par roulement, voir le planning" },
      { key: "signature", label: "Signataire", prefill: "employer_signature" },
    ],
    legal: {
      level: "obligatoire",
      medium: "affichage",
      refs: [
        ct("L3171-1", "LEGIARTI000033021067"),
        ct("D3171-2", "LEGIARTI000018533984"),
        ct("D3171-4", "LEGIARTI000043128637"),
        SP,
      ],
      check:
        "Datée et signée par l'employeur. Une copie est envoyée à l'inspection du travail avant application (art. D3171-4).",
    },
  },
  {
    code: "conges",
    audience: "salaries",
    title: "Congés payés",
    body: ["Période de prise des congés : {periode}", "Ordre des départs : {ordre}"],
    fields: [
      { key: "periode", label: "Période de prise", prefill: "cp_period" },
      { key: "ordre", label: "Ordre des départs", long: true, prefill: "cp_order" },
    ],
    legal: {
      level: "obligatoire",
      medium: "tout_moyen",
      refs: [ct("D3141-5", "LEGIARTI000033515945"), ct("D3141-6", "LEGIARTI000033515942"), SP],
      check:
        "Période proposée : la période légale par défaut (1er mai au 31 octobre). Communiquée au moins deux mois avant son ouverture.",
    },
  },
  {
    code: "convention",
    audience: "salaries",
    title: "Convention collective",
    body: ["{intitule} (IDCC {idcc})", "Consultable : {lieu}"],
    fields: [
      { key: "intitule", label: "Intitulé", prefill: "convention_title" },
      { key: "idcc", label: "IDCC", prefill: "idcc" },
      { key: "lieu", label: "Lieu de consultation", prefill: "consultation_place" },
    ],
    legal: { level: "obligatoire", medium: "tout_moyen", refs: [ct("R2262-3", "LEGIARTI000033292505"), SP] },
  },
  {
    code: "egalite",
    audience: "salaries",
    title: "Égalité de rémunération entre les femmes et les hommes",
    body: EQUAL_PAY_ARTICLES.map((a) => `Art. ${a.num} : ${a.text}`),
    fields: [],
    legal: { level: "obligatoire", medium: "tout_moyen", refs: [ct("R3221-2", "LEGIARTI000033292519"), SP] },
  },
  {
    code: "harcelement",
    audience: "salaries",
    title: "Harcèlement moral et sexuel",
    body: [
      "Le harcèlement moral (article 222-33-2 du Code pénal) et le harcèlement sexuel (article 222-33 du Code pénal) sont des délits. Texte officiel à jour : QR codes ci-dessous, ou sur demande à la direction.",
      "Recours : action civile devant le conseil de prud'hommes ; action pénale par une plainte auprès de la police, de la gendarmerie ou du procureur de la République.",
      "Contacts :",
      "{contacts}",
      "Référent harcèlement du CSE : {referent}",
    ],
    fields: [
      {
        key: "contacts",
        label: "Contacts (médecin du travail, inspection, Défenseur des droits)",
        long: true,
        prefill: "harassment_contacts",
        derived: true,
      },
      { key: "referent", label: "Référent du CSE (s'il existe)", optional: true },
    ],
    qr: [
      { label: "Art. 222-33 (harcèlement sexuel)", url: LEGIFRANCE.harcelementSexuel },
      { label: "Art. 222-33-2 (harcèlement moral)", url: LEGIFRANCE.harcelementMoral },
    ],
    legal: {
      level: "obligatoire",
      medium: "tout_moyen",
      refs: [
        ct("L1152-4", "LEGIARTI000029144897"),
        ct("L1153-5", "LEGIARTI000037389712"),
        ct("D1151-1", "LEGIARTI000038025995"),
        SP,
      ],
      check:
        "Le texte des articles du Code pénal est donné par lien officiel (QR code) : à faire valider par un professionnel.",
    },
  },
  {
    code: "discriminations",
    audience: "salaries",
    title: "Lutte contre les discriminations",
    body: [
      "Les discriminations sont punies par les articles 225-1 à 225-4 du Code pénal. Texte officiel à jour : QR code ci-dessous, ou sur demande à la direction.",
      "Défenseur des droits : 09 69 39 00 00, Libre réponse 71120, 75342 Paris Cedex 07",
      "Plateforme antidiscriminations : 3928 (antidiscriminations.fr)",
    ],
    fields: [],
    qr: [{ label: "Art. 225-1 à 225-4", url: LEGIFRANCE.discriminations }],
    legal: {
      level: "obligatoire",
      medium: "affichage",
      refs: [
        ct("L1142-6", "LEGIARTI000029144893"),
        {
          label: "Défenseur des droits",
          url: "https://www.monparcourshandicap.gouv.fr/principaux-interlocuteurs/le-defenseur-des-droits",
        },
        SP,
      ],
      check:
        "Le texte des articles du Code pénal est donné par lien officiel (QR code) : à faire valider par un professionnel.",
    },
  },
  {
    code: "duerp",
    audience: "salaries",
    title: "Document unique d'évaluation des risques (DUERP)",
    body: ["Le document unique d'évaluation des risques professionnels est consultable : {modalites}"],
    fields: [{ key: "modalites", label: "Où et comment le consulter", long: true, prefill: "duerp_access" }],
    legal: { level: "obligatoire", medium: "affichage", refs: [ct("R4121-4", "LEGIARTI000045386451"), SP] },
  },
  {
    // Audit juridique J-08 (v0.605) : information des salariés avant la pointeuse ALTAIR (RGPD art. 13, Code du travail
    // L1222-4). Le restaurant est responsable du traitement ; ALTAIR fournit le modèle.
    code: "pointeuse",
    audience: "salaries",
    title: "Pointeuse : information des salariés",
    body: [
      "Les heures d'arrivée et de départ sont enregistrées avec ALTAIR pour gérer le temps de travail et préparer la paie.",
      "Responsable : {responsable}. Contact pour vos données : {contact}.",
      "Au pointage : une signature ; une photo au hasard, si l'établissement l'a activée ; sur téléphone, la position est lue seulement au moment du pointage, pour vérifier la présence sur place (seule la distance est gardée).",
      "Les photos et signatures sont effacées après 31 jours ; les heures sont gardées le temps imposé par la loi.",
      "Vous pouvez accéder à vos données, les faire corriger et vous plaindre auprès de la CNIL (cnil.fr).",
    ],
    fields: [
      { key: "responsable", label: "Employeur responsable", prefill: "establishment_name" },
      { key: "contact", label: "Contact pour les données" },
    ],
    legal: {
      level: "situation",
      medium: "tout_moyen",
      refs: [
        {
          label: "CNIL, accès aux locaux et contrôle des horaires",
          url: "https://www.cnil.fr/fr/acces-locaux-controle-des-horaires-au-travail",
        },
        {
          label: "CNIL, badgeuses photo : mise en demeure (collecte excessive)",
          url: "https://www.cnil.fr/fr/badgeuses-photo-mise-en-demeure-de-plusieurs-employeurs-pour-collecte-excessive-de-donnees",
        },
      ],
      check:
        "S'il y a un CSE, il doit être consulté avant la mise en place. Photo : à n'activer que si elle est justifiée.",
    },
  },
  {
    code: "fumer_salaries",
    audience: "salaries",
    title: "Interdiction de fumer et de vapoter",
    body: ["{texte}"],
    officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte", long: true, prefill: "smoking_rule" }],
    legal: {
      level: "obligatoire",
      medium: "affichage",
      refs: [
        {
          label: "Code de la santé publique, art. R3512-7 et L3513-6",
          url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23106",
        },
        SP,
      ],
      check: "Une signalétique officielle peut être imposée (pictogramme) : à vérifier.",
    },
  },
  {
    code: "syndicats",
    audience: "salaries",
    title: "Organisations syndicales",
    body: [
      "Les adresses des organisations syndicales représentatives dans la branche sont disponibles sur le site du ministère du Travail (travail-emploi.gouv.fr).",
    ],
    fields: [],
    legal: { level: "obligatoire", medium: "tout_moyen", refs: [SP] },
  },
  {
    code: "incendie",
    audience: "salaries",
    title: "Consignes de sécurité incendie",
    // Contenu demandé par le Code du travail (art. R4227-38, relu le 27/12/2026) : qui fait quoi, et l'aide aux personnes
    // handicapées. Facultatif, donc non imprimé tant que c'est vide : l'affiche déjà au mur reste à jour (C06-282).
    body: [
      "{consignes}",
      "Point de rassemblement : {rassemblement}",
      "Dirige l'évacuation : {evacuation}",
      "Utilise les extincteurs : {extincteurs}",
      "Appelle les pompiers : {alerte}",
      "Aide aux personnes handicapées : {handicap}",
    ],
    fields: [
      { key: "consignes", label: "Consignes", long: true, prefill: "fire_rules" },
      { key: "rassemblement", label: "Point de rassemblement", placeholder: "Ex. trottoir en face de l'entrée" },
      {
        key: "evacuation",
        label: "Qui dirige l'évacuation (nom ou poste)",
        optional: true,
        placeholder: "Ex. responsable de salle",
      },
      {
        key: "extincteurs",
        label: "Qui utilise les extincteurs (nom ou poste)",
        optional: true,
        placeholder: "Ex. chef de cuisine et second",
      },
      {
        key: "alerte",
        label: "Qui appelle les pompiers (nom ou poste)",
        optional: true,
        placeholder: "Ex. personne à la caisse",
      },
      {
        key: "handicap",
        label: "Aide aux personnes handicapées pendant l'évacuation",
        long: true,
        optional: true,
        placeholder: "Ex. un serveur accompagne chaque personne en fauteuil jusqu'à la sortie de plain-pied",
      },
    ],
    legal: {
      level: "situation",
      medium: "affichage",
      refs: [
        SP,
        {
          label: "Code du travail, art. R4227-38",
          url: "https://code.travail.gouv.fr/code-du-travail/r4227-38",
        },
      ],
      check:
        "Consignes types proposées par ALTAIR : à adapter aux locaux (plan d'évacuation, extincteurs, règles ERP).",
    },
  },
  {
    code: "cse",
    audience: "salaries",
    title: "Comité social et économique (CSE)",
    body: ["{texte}"],
    fields: [{ key: "texte", label: "Membres élus (nom, poste) ou procès-verbal de carence", long: true }],
    legal: { level: "effectif", minHeadcount: 11, medium: "affichage", refs: [SP] },
  },
  {
    code: "reglement_interieur",
    audience: "salaries",
    title: "Règlement intérieur",
    body: ["Le règlement intérieur est consultable : {lieu}"],
    fields: [{ key: "lieu", label: "Où le consulter", prefill: "consultation_place" }],
    legal: { level: "effectif", minHeadcount: 50, medium: "tout_moyen", refs: [SP] },
  },
  // ───── Clients
  {
    code: "fumer_clients",
    audience: "clients",
    title: "Interdiction de fumer et de vapoter",
    body: ["{texte}"],
    officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }],
  },
  {
    code: "mineurs_alcool",
    audience: "clients",
    title: "Protection des mineurs et réglementation de l'alcool",
    body: ["{texte}"],
    officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }],
  },
  {
    code: "licence",
    audience: "clients",
    title: "Licence de débit de boissons",
    body: ["{etablissement}", "Licence : {licence}", "Numéro ou récépissé : {numero}"],
    fields: [
      { key: "etablissement", label: "Établissement", prefill: "establishment_name" },
      { key: "licence", label: "Licence", prefill: "licence" },
      { key: "numero", label: "Numéro ou récépissé" },
    ],
  },
  {
    code: "prix",
    audience: "clients",
    title: "Prix des consommations",
    body: ["{prix}", "{service}"],
    fields: [
      { key: "prix", label: "Consommations et prix TTC", long: true, prefill: "menu_prices" },
      { key: "service", label: "Mention relative au service" },
    ],
  },
  {
    code: "origine_viandes",
    audience: "clients",
    title: "Origine des viandes",
    body: ["{origines}"],
    fields: [{ key: "origines", label: "Viandes et pays d'origine", long: true }],
  },
  {
    code: "allergenes",
    audience: "clients",
    title: "Allergènes",
    body: ["{liste}", "{texte}"],
    fields: [
      { key: "liste", label: "Allergènes par plat", long: true, prefill: "menu_allergens" },
      { key: "texte", label: "Comment le client est informé (carte, classeur, personnel)", long: true },
    ],
  },
  {
    code: "eau",
    audience: "clients",
    title: "Eau potable",
    body: ["{texte}"],
    fields: [{ key: "texte", label: "Texte validé", long: true }],
  },
  {
    code: "videosurveillance",
    audience: "clients",
    title: "Vidéoprotection",
    body: ["{texte}", "Responsable : {responsable}", "Contact pour exercer vos droits : {contact}"],
    officialModelWarning: true,
    fields: [
      { key: "texte", label: "Texte validé", long: true },
      { key: "responsable", label: "Responsable du dispositif" },
      { key: "contact", label: "Contact" },
    ],
  },
  {
    code: "paiement",
    audience: "clients",
    title: "Moyens de paiement acceptés",
    body: ["{moyens}"],
    fields: [{ key: "moyens", label: "Moyens acceptés et conditions", long: true }],
  },
  {
    code: "mediation",
    audience: "clients",
    title: "Médiation de la consommation",
    body: ["Médiateur : {mediateur}", "Coordonnées : {coordonnees}"],
    fields: [
      { key: "mediateur", label: "Médiateur" },
      { key: "coordonnees", label: "Coordonnées (site, adresse)", long: true },
    ],
  },
];

export const postingByCode = (code: string) => POSTINGS.find((p) => p.code === code) ?? null;

/**
 * Corps de l'affiche : chaque {cle} est remplacé par la valeur saisie ou trouvée, sinon « À compléter ». Une ligne dont un champ
 * facultatif est vide n'est pas imprimée (v0.409).
 */
export function renderPostingBody(model: PostingModel, values: Record<string, string | undefined>): string[] {
  const optional = new Set(model.fields.filter((f) => f.optional).map((f) => f.key));
  return model.body
    .filter((line) => ![...line.matchAll(/\{(\w+)\}/g)].some((m) => optional.has(m[1]!) && !values[m[1]!]?.trim()))
    .map((line) => line.replace(/\{(\w+)\}/g, (_, k: string) => (values[k]?.trim() ? values[k]!.trim() : TO_COMPLETE)));
}

/** Pour le salarié : les phrases qui attendent encore une réponse du responsable ne sont pas montrées (tour 251). */
export const filledLines = (lines: readonly string[]): string[] =>
  lines
    .map((l) =>
      l
        .replace(` (IDCC ${TO_COMPLETE})`, "")
        .split("\n")
        .map((x) =>
          x
            .split(/(?<=\.) /)
            .filter((phrase) => !phrase.includes(TO_COMPLETE))
            .join(" "),
        )
        .filter((x, i, all) => x || all.length === 1)
        .join("\n"),
    )
    // Un titre dont la suite est partie (« Contacts : ») n'annonce plus rien : il part avec elle.
    .filter((l, i, all) => l && !(l.endsWith(" :") && i + 1 < all.length && !all[i + 1]));

/** Aperçu sur une ligne : « SAMU : 15 Police secours : 17 » se lisait d'un trait, chaque ligne est maintenant séparée (C06-441). */
export const postingLine = (model: PostingModel, values: Record<string, string | undefined>) =>
  renderPostingBody(model, values)
    .flatMap((x) => x.split("\n"))
    .map((x) => x.trim())
    .filter(Boolean)
    .join(" · ");

export type PostingState = "a_preparer" | "a_completer" | "prete" | "installee" | "validee" | "non_concernee";
export const POSTING_STATE_LABEL: Record<PostingState, string> = {
  a_preparer: "À préparer",
  a_completer: "À compléter",
  prete: "Prête",
  installee: "Installée (photo jointe)",
  validee: "Validée par le responsable",
  non_concernee: "Non concernée",
};
/** Champs indispensables encore vides (les champs facultatifs ne bloquent pas). */
export const missingFields = (model: PostingModel, values: Record<string, string | undefined> | null) =>
  model.fields.filter((f) => !f.optional && !values?.[f.key]?.trim());

/**
 * État : validée > installée (photo) > prête (champs indispensables remplis, à la main ou automatiquement) > à compléter
 * > à préparer (rien enregistré et rien de rempli). v0.409 : une affiche remplie toute seule est prête sans enregistrement.
 */
export function postingState(
  model: PostingModel,
  record: {
    values: Record<string, string> | null;
    hasPhoto: boolean;
    validatedAt: Date | string | null;
    saved?: boolean;
  } | null,
): PostingState {
  if (record?.validatedAt) return "validee";
  if (record?.hasPhoto) return "installee";
  if (!missingFields(model, record?.values ?? null).length) return "prete";
  const anyFilled = model.fields.some((f) => record?.values?.[f.key]?.trim());
  return record && (record.saved !== false || anyFilled) ? "a_completer" : "a_preparer";
}

/** Affiche liée à l'effectif (CSE dès 11, règlement intérieur dès 50) : non concernée sous le seuil ; effectif inconnu = concernée. */
export const postingApplies = (model: PostingModel, headcount: number | null) =>
  !(
    model.legal?.level === "effectif" &&
    model.legal.minHeadcount &&
    headcount !== null &&
    headcount < model.legal.minHeadcount
  );

/** Libellés courts du niveau d'obligation et du mode d'information. */
export const LEGAL_LEVEL_LABEL = {
  obligatoire: "Obligatoire",
  effectif: "Selon l'effectif",
  situation: "Selon les locaux",
} as const;
export const LEGAL_MEDIUM_LABEL = { affichage: "Papier au mur exigé", tout_moyen: "Mur ou appli, au choix" } as const;

/** Lignes horaires depuis les modèles de shift de l'établissement (début, fin, pause, coupure), ou null s'il n'y en a pas. */
export function collectiveHoursText(
  templates: readonly {
    name: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    resumeStart?: string | null;
    resumeEnd?: string | null;
  }[],
): string | null {
  if (!templates.length) return null;
  const h = (t: string) => t.slice(0, 5).replace(":", "h");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of templates) {
    const range = `${h(t.startTime)} à ${h(t.endTime)}${t.resumeStart && t.resumeEnd ? ` puis ${h(t.resumeStart)} à ${h(t.resumeEnd)}` : ""}`;
    const line = `${t.name} : ${range}${t.breakMinutes > 0 ? `, pause de ${t.breakMinutes} min` : ""}`;
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out.join("\n");
}

export const PAPER = { A4: [595.28, 841.89], A3: [841.89, 1190.55] } as const;
export type Paper = keyof typeof PAPER;

/** Plat vendu, tel que lu dans les fiches techniques (prix TTC en texte décimal, allergènes calculés). */
export type MenuEntry = {
  name: string;
  courseLabel: string;
  priceTtc: string;
  /** `undeclared` : composants aux allergènes pas encore vérifiés. */
  allergens: { contains: readonly string[]; traces: readonly string[]; undeclared?: readonly string[] };
};

/** Liste des prix TTC par rubrique de la carte, ou null si aucune fiche n'a de prix de vente. */
export function menuPricesText(menu: readonly MenuEntry[], fmt: (priceTtc: string) => string): string | null {
  if (!menu.length) return null;
  const out: string[] = [];
  let course = "";
  for (const m of menu) {
    if (m.courseLabel !== course) {
      course = m.courseLabel;
      out.push(course);
    }
    out.push(`${m.name} : ${fmt(m.priceTtc)}`);
  }
  return out.join("\n");
}

/** Allergènes par plat (« contient » puis « traces possibles »), ou null s'il n'y a aucun plat vendu. */
export function menuAllergensText(menu: readonly MenuEntry[], label: (code: string) => string): string | null {
  if (!menu.length) return null;
  return menu
    .map((m) => {
      const c = m.allergens.contains.map(label),
        t = m.allergens.traces.map(label);
      const parts = [
        c.length ? `contient ${c.join(", ")}` : "allergènes à vérifier (aucun renseigné dans la fiche technique)",
        ...(t.length ? [`traces possibles : ${t.join(", ")}`] : []),
        // Affiche lue par les clients : une liste incomplète ne se présente jamais comme complète (C03-328).
        ...(c.length && m.allergens.undeclared?.length ? ["liste à compléter, demandez au personnel"] : []),
      ];
      return `${m.name} : ${parts.join(" ; ")}`;
    })
    .join("\n");
}
