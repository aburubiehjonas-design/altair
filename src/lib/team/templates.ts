/**
 * Modèles de documents RH du porteur (lot 4, étape 4 bis), reproduits clause par clause et remplis
 * automatiquement avec la société (Mentions employeur) et le salarié (fiche et contrat) : aucune donnée réelle
 * n'est écrite dans ce fichier. Fonctions pures, testées. À faire relire une fois par l'expert-comptable.
 */
import { aLieu, deLieu, deNom, queNom } from "@/lib/format/lieu";
import { secteurParDefaut } from "./secteur-mobilite";
import { D, Money, formatEUR } from "@/lib/finance";
import type { Block } from "@/lib/documents/pdf";
import { CDI_TRIAL_MONTHS, afterMonths } from "./contract-checks";
import { timesheetBlocks, monthLabel, type TimesheetDay } from "./timesheet";
import {
  frDate,
  legalWording,
  monthlyPay,
  isPartTime,
  partTimeChanges,
  partTimeClause,
  temporaryClause,
  type Temporary,
  trialRenewalBlocked,
  type ContractData,
  type Employer,
  type Person,
} from "./documents";

/* ── Accords et identités ──────────────────────────────────────────────── */

const g = (p: Pick<Person, "gender">, masc: string, fem: string, both = `${masc}(e)`) =>
  p.gender === "M" ? masc : p.gender === "F" ? fem : both;
const eur = (v: D) => formatEUR(Money.of(v.toFixed(2)));
const hrs = (v: D) => v.toDecimalPlaces(2).toString().replace(".", ",");
/** « NOM Prénom », comme dans les modèles. */
export const displayName = (p: Person) => `${p.lastName.toUpperCase()} ${p.firstName}`.trim();
const short = (p: Person) => p.lastName.toUpperCase();
const salarie = (p: Person) => g(p, "le Salarié", "la Salariée", "le Salarié");
const Salarie = (p: Person) => g(p, "Le Salarié", "La Salariée", "Le Salarié");
const il = (p: Person) => g(p, "il", "elle", "il/elle");
/** « si » ne s'élide que devant « il » : « si elle prenait ». */
const sil = (p: Person) => g(p, "s'il", "si elle", "s'il/elle");

/** « À Paris le 28 novembre 2026 à 17h20 » (heure de Paris). */
export function placeAndTime(em: Employer, now: Date) {
  const d = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const t = now
    .toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })
    .replace(":", "h");
  const lieu = aLieu(em.city ?? "____________");
  return `${lieu.charAt(0).toLocaleUpperCase("fr-FR")}${lieu.slice(1)} le ${frDate(d)} à ${t}`;
}

const rcsNumber = (em: Employer) => em.siren ?? (em.siret ? em.siret.slice(0, 9) : null);
const representative = (em: Employer) =>
  `${em.representativeCivility ? `${em.representativeCivility} ` : ""}${em.representativeName ?? "____________"}`;
const capacity = (em: Employer) =>
  `agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")} et ayant tous pouvoirs à cet effet`;

function employerBlock(em: Employer, withUrssaf: boolean): Block[] {
  const rcs = rcsNumber(em);
  const out: Block[] = [
    { kind: "heading", text: "L'EMPLOYEUR" },
    { kind: "para", text: `La Société ${em.companyName},` },
    {
      kind: "para",
      text: `${em.establishmentName}${em.address ? `, ${em.address}` : ""}${rcs ? `, immatriculée au RCS ${(em.rcsCity ?? em.city ?? "").toUpperCase()} sous le numéro ${rcs}` : ""}, représentée par ${representative(em)} ${capacity(em)}.`,
    },
  ];
  if (withUrssaf && em.urssaf)
    out.push({
      kind: "para",
      text: `Les cotisations de sécurité sociale sont versées à l'organisme suivant : ${em.urssaf}${em.urssafNumber ? `, sous le numéro ${em.urssafNumber}` : ""}.`,
    });
  out.push({ kind: "para", text: "Ci-après « la Société » ou « l'Employeur »" });
  return out;
}

function employeeBlock(p: Person, opts: { nir?: boolean; since?: string; extra?: string } = {}): Block[] {
  const born = p.birthDate
    ? `${g(p, "Né", "Née", "Né(e)")} le ${frDate(p.birthDate)}${p.birthPlace ? ` à ${p.birthPlace}` : ""}${p.birthCountry ? ` (${p.birthCountry})` : ""}${p.nationality ? `, de nationalité ${p.nationality}` : ""}`
    : null;
  return [
    { kind: "heading", text: g(p, "LE SALARIÉ", "LA SALARIÉE", "LE SALARIÉ") },
    { kind: "para", text: displayName(p), bold: true },
    { kind: "para", text: `Adresse : ${p.address ?? "____________"}` },
    ...(born ? [{ kind: "para" as const, text: born }] : []),
    ...(opts.nir
      ? [
          {
            kind: "para" as const,
            text: `Numéro de sécurité sociale : ${p.socialSecurity ?? "en cours d'attribution"}`,
          },
        ]
      : []),
    ...(opts.since
      ? [{ kind: "para" as const, text: `${g(p, "Employé", "Employée")} depuis le ${frDate(opts.since)}` }]
      : []),
    ...(opts.extra ? [{ kind: "para" as const, text: opts.extra }] : []),
    { kind: "para", text: `Ci-après « ${displayName(p)} » ou « ${salarie(p)} »` },
  ];
}

const esignNote = (p: Person, what: string) =>
  `En signant électroniquement le présent ${what}, ${displayName(p)} accepte expressément le recours à la signature électronique ainsi que la transmission dématérialisée des documents contractuels. La signature électronique du présent ${what} vaut mention manuscrite « Lu et approuvé ».`;

function signatures(em: Employer, p: Person, opts: { hr?: boolean; mention?: string; esign?: string } = {}): Block[] {
  const left = opts.hr
    ? ["Pour la Société", "Les Ressources Humaines", "Agissant par délégation de la Direction", "", "Signature :"]
    : [
        "Pour la Société",
        representative(em),
        `Agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")}`,
        "et ayant tous pouvoirs à cet effet",
        "",
        "Signature :",
      ];
  const right = [
    Salarie(p),
    displayName(p),
    opts.mention ?? "(précédé de la mention manuscrite « Lu et approuvé »)",
    "",
    "Signature :",
  ];
  return [
    { kind: "space", size: 12 },
    { kind: "signatures", left, right },
    ...(opts.esign ? [{ kind: "para" as const, text: opts.esign, size: 8 }] : []),
  ];
}

/* ── Postes et missions ────────────────────────────────────────────────── */

export type JobFamily = "salle" | "cuisine" | "polyvalent";

/** Famille de poste d'après l'intitulé, puis l'équipe. */
export function jobFamily(position: string, team: string | null): JobFamily {
  const t = `${position} ${team ?? ""}`.toLowerCase();
  if (/polyvalent/.test(position.toLowerCase())) return "polyvalent";
  if (/serveu|chef de rang|runner|barman|barmaid|salle|maître d|maitre d|h[ôo]te/.test(position.toLowerCase()))
    return "salle";
  if (/cuisin|commis de cuisine|chef de partie|plong|p[âa]tiss|second|chef\b/.test(position.toLowerCase()))
    return "cuisine";
  if (/cuisine|plonge/.test(t)) return "cuisine";
  if (/salle|bar/.test(t)) return "salle";
  return "polyvalent";
}

type Section = { title: string; items: string[] };
const MISSIONS: Record<JobFamily, Section[]> = {
  salle: [
    {
      title: "Développement commercial",
      items: [
        "Accueillir le client et l'installer",
        "Prendre une commande client",
        "Proposer des produits additionnels",
        "Maintenir une communication claire et professionnelle",
        "Conseiller le client dans ses choix de boissons ou plats selon ses goûts",
        "Renseigner le client sur la composition des produits, allergènes, provenance",
        "Effectuer le service des plats à table",
        "Procéder à l'encaissement",
        "Gérer les situations d'urgence ou les plaintes des clients",
        "Rendre compte de son action, de risques ou d'anomalies au responsable",
      ],
    },
    {
      title: "Suivi de la satisfaction client",
      items: [
        "Garantir la satisfaction du client",
        "Évaluer la satisfaction des clients et recueillir les retours",
        "Saisir une commande sur informatique",
        "Respecter des règles, des consignes, normes et procédures opérationnelles",
      ],
    },
    {
      title: "Production, construction, qualité, logistique",
      items: [
        "Maintenir un environnement de travail sécurisé et organisé",
        "Entretenir, nettoyer un espace, un lieu, un local",
        "Réaliser la mise en place de la salle et de l'office",
        "Respecter les règles de Qualité, Hygiène, Sécurité, Santé et Environnement (QHSSE) — Transition écologique",
      ],
    },
    {
      title: "Qualité, logistique",
      items: [
        "Essuyer et ranger la vaisselle, la verrerie, les ustensiles de cuisine",
        "Participer à un inventaire",
        "Participer à la gestion des stocks de nourriture et de boissons",
        "Réceptionner des produits, des matières premières, vérifier la conformité d'une livraison",
        "Ranger des produits ou marchandises selon leurs dates de validité et les conditions de conservation",
        "Préparer des boissons chaudes ou froides",
        "Préparer, assembler des plats simples",
        "Veiller à la présentation soignée des plats",
      ],
    },
  ],
  cuisine: [
    {
      title: "Production culinaire",
      items: [
        "Préparer les ingrédients (épluchage, découpe, taillage)",
        "Assister les chefs de partie dans la préparation des plats",
        "Dresser les plats simples selon les fiches techniques",
        "Participer à la mise en place avant chaque service",
        "Respecter les recettes et fiches techniques de l'établissement",
      ],
    },
    {
      title: "Hygiène et qualité",
      items: [
        "Respecter les règles HACCP et d'hygiène alimentaire",
        "Nettoyer et désinfecter son poste de travail",
        "Entretenir le matériel de cuisine",
        "Respecter la chaîne du froid et les dates limites de consommation",
      ],
    },
    {
      title: "Logistique",
      items: [
        "Réceptionner et ranger les marchandises",
        "Participer aux inventaires",
        "Vérifier la conformité des livraisons",
        "Participer à la gestion des stocks de son poste",
      ],
    },
    {
      title: "Organisation",
      items: [
        "Signaler toute anomalie au chef de partie ou au chef de cuisine",
        "Participer au rangement et au nettoyage en fin de service",
      ],
    },
  ],
  polyvalent: [
    {
      title: "Service en salle",
      items: [
        "Assurer la mise en place de la salle avant le service (dressage des tables, vérification du matériel, propreté des espaces)",
        "Accueillir la clientèle avec professionnalisme et courtoisie et l'installer à table",
        "Présenter la carte, les menus et conseiller les clients sur les plats et les boissons",
        "Prendre les commandes et assurer leur transmission en cuisine et au bar",
        "Effectuer le service des plats et des boissons selon les standards de l'établissement",
        "Assurer le débarrassage et le redressage des tables",
        "Procéder à l'encaissement",
        "Gérer les réclamations clients de premier niveau",
      ],
    },
    {
      title: "Bar et service des boissons",
      items: [
        "Préparer et servir les boissons (cocktails, vins, bières, softs) selon les fiches techniques et les standards de l'établissement",
        "Assurer la mise en place et le rangement du bar avant et après le service",
        "Seconder le barman dans la préparation des commandes lors des périodes de forte affluence (poste de commis de bar)",
        "Contrôler la fraîcheur et la conformité des produits servis au bar",
        "Veiller au respect de la législation applicable à la vente d'alcool (majorité, état d'ébriété)",
      ],
    },
    {
      title: "Réception et gestion des livraisons",
      items: [
        "Réceptionner les livraisons et en contrôler la conformité (quantité, qualité, dates de péremption)",
        "Ranger et stocker les marchandises dans le respect des normes d'hygiène et de la chaîne du froid",
        "Participer aux inventaires et au suivi des stocks de nourriture et de boissons",
        "Signaler toute anomalie, rupture de stock ou non-conformité au responsable",
      ],
    },
    {
      title: "Aide en cuisine (si besoin)",
      items: [
        "Assister l'équipe de cuisine dans les préparations préliminaires (épluchage, découpe, dressage simple)",
        "Participer à l'envoi des plats dans le respect des standards de qualité et des délais",
        "Respecter les fiches techniques et les consignes du chef de cuisine",
      ],
    },
    {
      title: "Plonge et entretien (si besoin)",
      items: [
        "Assurer le nettoyage de la vaisselle, des ustensiles et du matériel de cuisine et de salle (plonge)",
        "Assurer le nettoyage et l'entretien des locaux (salle, cuisine, sanitaires, espaces communs)",
        "Gérer les déchets et le tri sélectif conformément aux consignes de l'établissement",
      ],
    },
    {
      title: "Hygiène et sécurité",
      items: [
        "Garantir le respect des normes HACCP à chacun des postes occupés",
        "Veiller à la sécurité et à la propreté de son environnement de travail",
        "Respecter les règles de Qualité, Hygiène, Sécurité, Santé et Environnement (QHSSE)",
      ],
    },
  ],
};
const EXTRA_MISSIONS: Record<"salle" | "cuisine", { base: string[]; senior: { match: RegExp; items: string[] } }> = {
  salle: {
    base: [
      "Assurer la mise en place de la salle avant le service (dressage des tables, vérification du matériel, propreté des espaces)",
      "Accueillir la clientèle avec professionnalisme et courtoisie",
      "Présenter la carte, les menus et conseiller les clients",
      "Prendre les commandes et assurer leur transmission en cuisine",
      "Effectuer le service des plats et des boissons selon les standards de l'établissement",
      "Veiller au bon déroulement du service et à la satisfaction des clients",
      "Réaliser les encaissements si nécessaire",
      "Assurer le débarrassage et le redressage des tables",
      "Maintenir la propreté et l'organisation de la salle pendant et après le service",
      "Appliquer les règles d'hygiène et de sécurité en vigueur",
    ],
    senior: {
      match: /chef de rang|maître d|maitre d/i,
      items: [
        "Gérer un rang de manière autonome",
        "Coordonner le travail des commis de salle",
        "Assurer la liaison entre la cuisine et la salle",
        "Garantir la qualité du service et le respect des standards de l'établissement",
      ],
    },
  },
  cuisine: {
    base: [
      "Assurer la mise en place de son poste de travail (préparations préliminaires, organisation des produits et du matériel)",
      "Réaliser les préparations culinaires conformément aux fiches techniques et aux consignes du chef",
      "Participer à l'envoi des plats dans le respect des standards de qualité et des délais",
      "Veiller à la qualité, à la présentation et à la régularité des plats",
      "Respecter les normes d'hygiène et de sécurité alimentaire (HACCP)",
      "Assurer le nettoyage et l'entretien du matériel et des espaces de travail",
      "Participer à la gestion des stocks, au rangement des livraisons et au contrôle des marchandises",
      "Travailler en coordination avec l'ensemble de la brigade de cuisine",
    ],
    senior: {
      match: /chef de partie|second|chef\b/i,
      items: [
        "Gérer un poste de manière autonome",
        "Encadrer et former les commis de cuisine",
        "Organiser et superviser la production de son poste",
        "Veiller au respect des standards de qualité et des procédures internes",
        "Assurer la bonne communication avec la salle lors du service",
      ],
    },
  },
};

const classification = (c: ContractData) =>
  c.level ? `niveau ${c.level}${c.step ? `, échelon ${c.step}` : ""}` : "à préciser";

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const minusDay = (isoDate: string) => iso(new Date(Date.parse(`${isoDate}T00:00:00Z`) - DAY));

/** Durée de la période d'essai : « 2 mois » si la fin tombe la veille d'un même quantième, sinon en jours. */
export function trialLength(start: string, end: string): string {
  for (let n = 1; n <= 12; n++) if (minusDay(afterMonths(start, n)) === end) return `${n} mois`;
  return `${Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1} jours`;
}

/** Fin d'une période d'essai renouvelée une fois pour la même durée. */
export function renewedTrialEnd(start: string, end: string): string {
  const len = trialLength(start, end);
  const n = Number.parseInt(len, 10);
  return len.endsWith("mois")
    ? minusDay(afterMonths(start, 2 * n))
    : iso(new Date(Date.parse(`${end}T00:00:00Z`) + n * DAY));
}

/**
 * Fin réelle de l'essai après un renouvellement signé le `signedOn` (C02-155). Sans effet si la signature vient après la fin de
 * l'essai (L1221-23), ou si la date du contrat dépasse déjà la durée d'un essai initial : elle compte alors le renouvellement.
 */
export function effectiveTrialEnd(
  c: { kind: string; category: string; startDate: string; trialEndDate: string | null },
  signedOn: string,
): string | null {
  const end = c.trialEndDate;
  if (!end || c.kind !== "cdi" || signedOn > end) return end;
  return end >= afterMonths(c.startDate, CDI_TRIAL_MONTHS[c.category] ?? 2) ? end : renewedTrialEnd(c.startDate, end);
}

/**
 * Délai de prévenance quand l'employeur met fin à l'essai (L1221-25, lu le 25/12/2026) : 24 h avant 8 jours de présence,
 * 48 h jusqu'à 1 mois, 2 semaines après 1 mois, 1 mois après 3 mois. `until` = dernier jour du délai (C02-156).
 */
export function trialNotice(start: string, today: string): { label: string; until: string } {
  const plus = (n: number) => iso(new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY));
  if (today >= afterMonths(start, 3)) return { label: "1 mois", until: minusDay(afterMonths(plus(1), 1)) };
  if (today >= afterMonths(start, 1)) return { label: "2 semaines", until: plus(14) };
  return today >= iso(new Date(Date.parse(`${start}T00:00:00Z`) + 8 * DAY))
    ? { label: "48 heures", until: plus(2) }
    : { label: "24 heures", until: plus(1) };
}

/* ── Contrat à durée indéterminée ──────────────────────────────────────── */

export interface ContractExtras {
  team: string | null;
  mobilityArea?: string | null;
  hrSoftware?: string;
}

/** Rédaction conforme appliquée à chaque paragraphe (voir legalWording). */
const conform = (b: Block[], em: Employer): Block[] =>
  b.map((x) => (x.kind === "para" ? { ...x, text: legalWording(x.text, em) } : x));

export function cdiDoc(em: Employer, p: Person, c: ContractData, x: ContractExtras, now: Date): Block[] {
  const h = c.weeklyHours ? new D(c.weeklyHours) : null;
  const pay = monthlyPay(c);
  const family = jobFamily(c.position, x.team);
  const label = c.position.charAt(0).toUpperCase() + c.position.slice(1);
  const N = short(p),
    S = Salarie(p),
    s = salarie(p);
  const full = !h || h.gte(35);
  const sub = `CDI — ${label} — ${full ? "Temps plein" : "Temps partiel"} ${h ? `${hrs(h)} heures` : ""}`.trim();
  const monthly = pay.hours ? hrs(pay.hours) : null;
  const b: Block[] = [
    { kind: "title", text: "CONTRAT DE TRAVAIL À DURÉE INDÉTERMINÉE" },
    { kind: "subtitle", text: sub },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "heading", text: "ENTRE" },
    ...employerBlock(em, true),
    { kind: "heading", text: "ET" },
    ...employeeBlock(p, { nir: true }),
    { kind: "para", text: "Ci-après ensemble « les Parties »" },
    { kind: "title", text: "IL A ÉTÉ CONVENU ET ARRÊTÉ CE QUI SUIT" },
  ];
  let n = 0;
  const art = (t: string) => b.push({ kind: "heading", text: `ARTICLE ${++n} — ${t}` });
  const para = (text: string) => b.push({ kind: "para", text });

  art("ENGAGEMENT");
  para(
    `La Société engage aux termes du présent contrat de travail et sous réserve des résultats de la visite d'information et de prévention, ${N}, qui s'est ${g(p, "déclaré", "déclarée")} libre de tout engagement à l'égard notamment d'un précédent employeur, sous contrat à durée indéterminée en qualité ${deNom(c.position.toUpperCase())} à compter du ${frDate(c.startDate)}.`,
  );
  para(
    "Le présent contrat est conclu et régi par les dispositions légales, règlementaires et par la Convention collective nationale des hôtels, cafés, restaurants du 30 avril 1997, et de ses avenants.",
  );
  para(
    `Une déclaration préalable d'embauche a été ou sera faite avant la prise de fonctions auprès de l'URSSAF compétente. En vertu du Règlement (UE) 2016/679 (RGPD) et de la loi n°78-17 du 6 janvier 1978, ${N} est ${g(p, "informé", "informée")} que les données nominatives sont enregistrées sur support informatique et communiquées à l'URSSAF auprès de laquelle ${il(p)} peut exercer son droit d'accès et de modification.`,
  );
  if (c.trialEndDate) {
    const len = trialLength(c.startDate, c.trialEndDate);
    para("Toutefois cet engagement ne sera définitif qu'à l'issue d'une période d'essai.");
    para(
      `La période d'essai sera d'une durée de ${len}${trialRenewalBlocked(c) ? "" : `, renouvelable 1 fois pour ${len} supplémentaires`}.`,
    );
    para(
      "Pendant la période d'essai, il pourra être mis fin au contrat par volonté de l'une ou l'autre des parties, sans indemnité, en observant un préavis :",
    );
    para(`En cas de rupture à l'initiative de la Société, ${s} est ${g(p, "informé", "informée")} :`);
    b.push({
      kind: "list",
      items: [
        "24 h en deçà de 8 jours de présence",
        "48 h entre 8 jours et 1 mois de présence",
        "2 semaines après 1 mois de présence",
        "1 mois après 3 mois de présence",
      ],
    });
    para(`En cas de rupture à l'initiative ${g(p, "du Salarié", "de la Salariée", "du Salarié")} :`);
    b.push({
      kind: "list",
      items: ["24 h en deçà de 8 jours de présence", "48 h dès lors que la présence est d'au moins 8 jours"],
    });
  }

  art("FONCTIONS");
  para(
    `${displayName(p)} est ${g(p, "embauché", "embauchée")} en qualité ${deNom(label)} dans la catégorie niveau/échelon : ${classification(c)}.`,
  );
  para(`${il(p).charAt(0).toUpperCase() + il(p).slice(1)} a pour mission notamment de :`);
  for (const sec of MISSIONS[family]) {
    b.push({ kind: "para", text: sec.title, bold: true });
    b.push({ kind: "list", items: sec.items });
  }
  para(
    `Cette liste de fonctions n'est pas limitative et ${N} pourra être ${g(p, "conduit", "conduite")} à effectuer toute tâche relevant de sa qualification sans que cela puisse constituer une modification de son contrat de travail. Enfin, il est expressément accepté par ${N} qu'${il(p)} pourra effectuer toutes tâches ménagères qui pourraient lui être confiées, sans que cela puisse constituer une modification de son contrat de travail.`,
  );

  art("DURÉE DU TRAVAIL ET JOURS DE REPOS");
  if (!h)
    para(
      "La durée du travail est fixée par le planning communiqué par l'Employeur, dans le respect des dispositions de la convention collective nationale des HCR.",
    );
  else if (h.eq(35)) para(`La durée mensuelle du travail est fixée à ${monthly} heures, soit 35 heures par semaine.`);
  else if (h.gt(35))
    para(
      `La durée hebdomadaire de travail est fixée à ${hrs(h)} heures, soit ${monthly} heures par mois, majorations pour heures supplémentaires incluses, conformément aux dispositions de la convention collective nationale des Hôtels, Cafés, Restaurants (HCR) du 30 avril 1997.`,
    );
  else {
    // RH-003 (audit 13/12/2026) : le contrat lui-même mentionne la répartition, les cas de modification et la communication des horaires (L3123-6).
    para(
      `Le présent contrat est conclu à temps partiel. La durée hebdomadaire de travail est fixée à ${hrs(h)} heures, soit ${monthly} heures par mois. Elle est répartie entre les jours de la semaine comme suit : ${c.partTimeSchedule?.trim() || "____________"}.`,
    );
    para(partTimeChanges(N));
    para(
      "Des heures complémentaires pourront être demandées dans la limite d'un dixième de la durée prévue au contrat, avec les majorations légales.",
    );
  }
  para(
    `La nature de l'activité entraîne la nécessité de travailler le samedi et le dimanche et en coupure, ce que ${s} accepte.`,
  );
  para(
    `${N} a droit à deux jours de repos dans les conditions de la convention collective nationale des HCR. Les horaires et jours de repos sont déterminés par l'Employeur. ${N} est ${g(p, "tenu", "tenue")} de les respecter.`,
  );
  para(
    `Conformément aux dispositions de la convention collective des HCR, en cas de besoin de service et / ou de réorganisation, les horaires ${deNom(N)} pourront être modifiés sans que cela ne constitue une modification de son contrat de travail, ce ${queNom(N)} déclare accepter expressément.`,
  );
  para(
    `${N} devra cependant en être ${g(p, "avisé", "avisée")} au plus tôt et au moins 8 jours à l'avance. Ce délai pourra être réduit pour faire face à des circonstances exceptionnelles.`,
  );
  para(
    "Il est rappelé qu'entrent dans le domaine de l'exceptionnel, les situations qui revêtent la nécessité d'une intervention rapide, non prévisible et qui ne peut être différée, telles que : les arrivées ou départs importants de clients non prévus, des retards ou des décalages dans les arrivées et départs, les conditions météorologiques, le surcroît d'activité pour pallier les absences imprévues du personnel.",
  );
  if (h && h.gt(35))
    para(
      `Au-delà de la durée contractuelle fixée au présent article, ${N} pourra être ${g(p, "amené", "amenée")} à effectuer des heures supplémentaires sans qu'${il(p)} puisse s'y opposer. En revanche, il est expressément rappelé que seules les heures supplémentaires expressément sollicitées par l'Employeur, au-delà de la durée contractuelle, seront considérées comme telles et rémunérées comme telles, dans le respect des dispositions de la convention collective nationale des HCR.`,
    );
  else if (full)
    para(
      `${N} pourra être ${g(p, "amené", "amenée")} à effectuer des heures supplémentaires sans qu'${il(p)} puisse s'y opposer. En revanche, il est expressément rappelé que seules les heures supplémentaires expressément sollicitées par l'Employeur seront considérées comme telles.`,
    );
  para(
    `${N} déclare sur l'honneur ne pas exercer une autre activité salariée dont la durée aurait pour effet un non-respect de la durée maximale du travail autorisée, selon les dispositions légales et conventionnelles en vigueur.`,
  );
  para(
    `Un planning individuel est mis à la disposition ${deNom(N)}, sur lequel figure une bande d'heures permettant de contrôler les heures effectivement réalisées au cours de chaque semaine et de s'assurer du respect de la durée du travail fixée au présent article.`,
  );

  art("RÉMUNÉRATION");
  para(
    `En contrepartie de l'accomplissement de ses fonctions${h ? ` sur la base de ${monthly} heures de travail moyen par mois (${hrs(h)} heures par semaine)` : ""}, ${s} ${N} percevra une rémunération calculée ainsi qu'il suit :`,
  );
  b.push({
    kind: "list",
    items: [
      pay.gross
        ? `Salaire brut mensuel : ${eur(pay.gross)}${c.hourlyRateGross && !c.monthlyGross ? ` (taux horaire brut de ${eur(new D(c.hourlyRateGross))})` : ""}`
        : "Salaire brut mensuel : ____________ €",
      "Avantage en nature ou indemnité de repas conformément aux dispositions légales et conventionnelles.",
    ],
  });
  if (h && h.gt(35))
    para(
      "Ce salaire brut inclut les majorations applicables aux heures supplémentaires, conformément à la convention collective nationale des Hôtels, Cafés, Restaurants (HCR) du 30 avril 1997.",
    );
  para("Cette rémunération lui sera versée à l'échéance de chaque mois.");

  art("LIEU DE TRAVAIL");
  para(`${N} exerce ses fonctions ${em.address ?? `à l'établissement ${em.establishmentName}`}.`);
  para(
    `D'une part, il est expressément entendu que le lieu de travail ${deNom(N)} pourra être modifié de manière définitive à l'intérieur du secteur géographique d'implantation de la Société, soit ${x.mobilityArea || em.mobilityDefault || secteurParDefaut(null, em.city)} dans le respect des critères énoncés par le droit du travail et la jurisprudence en vigueur.`,
  );
  para(
    `D'autre part, ${N} pourra être ${g(p, "amené", "amenée")}, avec son accord, à exercer ses fonctions au sein d'un autre établissement du Groupe auquel appartient la Société. Cette mise à disposition justifiée par des nécessités de service restera ponctuelle et n'entraînera pas de changement dans le lien de subordination existant entre ${N} et l'Employeur. La Société s'engage à informer ${N} de sa décision le plus rapidement possible.`,
  );

  art("CONGÉS PAYÉS");
  para(
    `Conformément à la législation en vigueur, ${N} bénéficiera de 2,08 jours ouvrés de congés payés par mois de travail effectif soit 25 jours pour une période de travail calculée du 1er juin de l'année précédente au 31 mai de l'année en cours.`,
  );

  art("ABSENCES");
  para(
    `Dès le premier jour d'absence, ${N} devra avertir la Société immédiatement en indiquant le motif et la durée prévisible de cette dernière.`,
  );
  para(
    `${N} sera par ailleurs ${g(p, "tenu", "tenue")} de justifier de celle-ci en adressant (lettre recommandée, courriel) ou en faisant remettre un certificat médical à la Société au plus tard dans les 48 heures suivant le début de son absence.`,
  );

  art("TENUE VESTIMENTAIRE");
  para(
    `Compte tenu de la nature de son emploi comportant un contact possible avec la clientèle, ${N} s'engage à porter, en toute circonstance, une tenue correcte et de bon aloi ou la tenue choisie par la direction, et à faire preuve d'une hygiène irréprochable.`,
  );

  // RH-003 : clause vidéo seulement si l'établissement a déclaré des caméras (Mentions employeur) ; jamais une affirmation fausse.
  if (em.videoSurveillance !== "non") {
    art("CAMÉRAS DE SURVEILLANCE");
    para(
      `${N} est ${g(p, "informé", "informée")} que l'établissement est placé sous vidéosurveillance pour des raisons de protection des individus et des biens, et en application du pouvoir de l'employeur de surveiller et de contrôler ses salariés. De ce fait et si nécessaire, les images pourront être utilisées contre ${s} à des fins disciplinaires.`,
    );
    para(
      `Pour tout renseignement, ${s} s'adressera à ${representative(em)}, auprès duquel ${il(p)} pourra également exercer son droit d'accès, conformément au Règlement (UE) 2016/679 du 27 avril 2016 (RGPD) et à la loi n°78-17 du 6 janvier 1978 relative à l'informatique, aux fichiers et aux libertés, dans sa version modifiée.`,
    );
  }

  art("COMPORTEMENT SUR LE LIEU DE TRAVAIL");
  para(
    `Il est rappelé à ${N} qu'${il(p)} sera ${g(p, "amené", "amenée")} à être en contact de la clientèle. Ses fonctions impliquent donc qu'${il(p)} ait une parfaite maîtrise ${g(p, "de lui", "d'elle", "de soi")}-même et un comportement exemplaire, tant à l'égard de la clientèle que de ses collègues.`,
  );
  para(
    `C'est pourquoi ${N} serait ${g(p, "considéré", "considérée")} comme ${g(p, "fautif", "fautive", "fautif(ve)")}, ${sil(p)} prenait son poste sous l'effet de l'alcool ou de stupéfiants, et ${sil(p)} consommait de l'alcool ou des stupéfiants pendant ses heures de travail.`,
  );
  para(
    `${S} qui contreviendrait à cette règle serait susceptible de faire l'objet d'une procédure disciplinaire pouvant aller jusqu'au licenciement pour faute grave.`,
  );

  art("LETTRE RECOMMANDÉE ÉLECTRONIQUE");
  para(
    `${S} déclare accepter l'envoi par voie électronique des courriers recommandés de la Société relatifs à la conclusion, l'exécution ou la rupture de son contrat de travail.`,
  );
  para(
    `${S} devra transmettre dans les meilleurs délais à son Employeur son adresse électronique personnelle à laquelle ces courriers pourront être envoyés. ${il(p).charAt(0).toUpperCase() + il(p).slice(1)} devra par la suite, en cas de changement ultérieur de son adresse électronique, en informer aussitôt son Employeur.`,
  );

  art("TRAITEMENT DES DONNÉES PERSONNELLES");
  para(
    `Conformément au Règlement (UE) 2016/679 du 27 avril 2016 (RGPD) et à la loi n°78-17 du 6 janvier 1978 relative à l'informatique, aux fichiers et aux libertés, dans sa version modifiée, dans le cadre de la gestion du personnel et aux fins du traitement de la paie, la Société est conduite à solliciter des données personnelles concernant ${N}. Ces données font l'objet d'un traitement par la Société, représentée par ${representative(em)} en sa qualité ${deNom(em.representativeTitle ?? "représentant légal")}, considéré comme étant le responsable de ces traitements.`,
  );
  para(
    `En signant le présent contrat, ${N} autorise la Société à collecter, enregistrer et stocker ces données qui ne seront traitées et utilisées que dans la mesure de ce qui est nécessaire à l'exécution du contrat de travail, à l'accomplissement par la Société des obligations qui lui incombent et dans la limite des délais de prescription applicables en matière sociale.`,
  );
  para(
    "Outre les services de la Société habilités à les traiter en raison de leur rôle, les destinataires de ces données sont strictement limités à ce jour aux organismes et personnes suivants : URSSAF, caisse de retraite, organisme de prévoyance, service des impôts, service de médecine du travail compétents, France Travail.",
  );
  para(
    `${N} peut également, sous certaines conditions, bénéficier d'un droit à l'effacement des données personnelles transmises à l'employeur et d'un droit à la portabilité de ces données.`,
  );

  art("OBLIGATIONS DU SALARIÉ");
  b.push({ kind: "para", text: `${n}.1. Confidentialité`, bold: true });
  para(
    `${N} devra se considérer comme ${g(p, "lié", "liée")} par une obligation de discrétion en ce qui concerne les informations et / ou documents confidentiels dont ${il(p)} pourrait avoir connaissance dans l'exercice de ses fonctions, tant au cours de son contrat qu'après la rupture de celui-ci.`,
  );
  b.push({ kind: "para", text: `${n}.2. Loyauté`, bold: true });
  para(
    `${N} est ${g(p, "lié", "liée")} par une obligation de loyauté envers la Société tant au cours de l'exécution de son contrat, qu'après la rupture de celui-ci.`,
  );
  para(
    `${il(p).charAt(0).toUpperCase() + il(p).slice(1)} s'engage ainsi à ne pas dénigrer la Société ni aucune société du Groupe, dans un cadre public comme privé. ${il(p).charAt(0).toUpperCase() + il(p).slice(1)} s'engage, notamment, à ne pas publier de commentaires, avis ou remarques sur tout site internet qui pourraient porter atteinte à l'image de marque de la Société.`,
  );
  para(
    "Tout manquement à cette obligation sera de nature à constituer une faute grave pouvant justifier la rupture du contrat de travail.",
  );

  art("RUPTURE DU CONTRAT DE TRAVAIL");
  para(
    "En cas de licenciement, sauf faute grave ou lourde, l'employeur devra le notifier par écrit et respecter un préavis conforme aux dispositions de la convention collective nationale des HCR.",
  );

  if (em.pensionFund || em.welfareFund) {
    art("RETRAITE & PRÉVOYANCE");
    if (em.pensionFund) para(`La caisse de retraite dont dépendra ${N} est ${em.pensionFund}.`);
    if (em.welfareFund)
      para(`${N} bénéficiera également d'un régime de prévoyance complémentaire auprès de ${em.welfareFund}.`);
  }

  art("CHANGEMENT D'ADRESSE OU DE SITUATION PERSONNELLE");
  para(
    `${N} devra notifier à la Société dans les meilleurs délais tout changement d'adresse ou dans sa situation personnelle.`,
  );

  art("OUTILS NUMÉRIQUES ET SIGNATURE ÉLECTRONIQUE");
  para(
    `La Société utilise le logiciel ${x.hrSoftware ?? "ALTAIR"}, qui fait office de Système d'Information des Ressources Humaines (SIRH) et qui permet de centraliser l'ensemble des informations relatives à la relation de travail, notamment le planning, le décompte des heures, les demandes d'absence et les bulletins de paie.`,
  );
  para(
    `En signant le présent contrat, ${N} accepte expressément le recours à la signature électronique pour l'ensemble des documents relatifs à la conclusion, à l'exécution ou à la rupture de son contrat de travail.`,
  );
  para(
    `${N} disposera d'un accès personnel à l'application ${x.hrSoftware ?? "ALTAIR"}, lui permettant notamment d'effectuer ses demandes de congés payés et autres demandes d'absence, ainsi que de consulter l'ensemble des documents qui lui sont destinés, en ce compris ses bulletins de paie.`,
  );
  b.push(...signatures(em, p, { esign: esignNote(p, "contrat") }));
  return conform(b, em);
}

/* ── CDD d'usage (extra) ───────────────────────────────────────────────── */

export function extraDoc(
  em: Employer,
  p: Person,
  c: ContractData,
  x: ContractExtras & { vacationHours?: string | null },
  now: Date,
): Block[] {
  const fam = jobFamily(c.position, x.team) === "cuisine" ? "cuisine" : "salle";
  const missions = EXTRA_MISSIONS[fam];
  const N = short(p),
    s = salarie(p);
  const label = c.position.charAt(0).toUpperCase() + c.position.slice(1);
  const vac =
    x.vacationHours && /^\d{1,2}([.,]\d{1,2})?$/.test(x.vacationHours) ? x.vacationHours.replace(".", ",") : "8";
  const b: Block[] = [
    { kind: "title", text: "CONTRAT DE TRAVAIL À DURÉE DÉTERMINÉE D'USAGE" },
    { kind: "subtitle", text: `CDD d'usage — Extra — ${label}` },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "heading", text: "ENTRE" },
    ...employerBlock(em, true),
    { kind: "heading", text: "ET" },
    ...employeeBlock(p, { nir: true }),
    { kind: "para", text: "Ci-après ensemble « les Parties »" },
    { kind: "title", text: "IL A ÉTÉ CONVENU ET ARRÊTÉ CE QUI SUIT" },
  ];
  let n = 0;
  const art = (t: string) => b.push({ kind: "heading", text: `ARTICLE ${++n} — ${t}` });
  const para = (text: string) => b.push({ kind: "para", text });
  art("NATURE ET MOTIF DU CONTRAT");
  para(
    "Le présent contrat est un contrat à durée déterminée d'usage (« extra »), conclu en application des articles L1242-2 3° et D1242-1 du Code du travail, qui autorisent le recours à ce type de contrat dans le secteur des hôtels, cafés et restaurants, en raison de la nature de l'activité exercée et du caractère par nature temporaire de cet emploi, pour lequel il est d'usage constant de ne pas recourir à un contrat à durée indéterminée.",
  );
  para(
    `Le présent contrat est conclu pour assurer le renfort ponctuel des équipes ${deLieu(em.establishmentName)}, pour la ou les vacation(s) déterminée(s) à l'article 3 ci-dessous.`,
  );
  para(
    "Il est conclu et régi par les dispositions légales et réglementaires applicables, ainsi que par la Convention collective nationale des hôtels, cafés, restaurants (HCR) du 30 avril 1997 et de ses avenants.",
  );
  para(
    "Une déclaration préalable à l'embauche a été ou sera faite avant la prise de fonctions auprès de l'URSSAF compétente.",
  );
  art("FONCTION");
  para(`${displayName(p)} est ${g(p, "engagé", "engagée")} en qualité ${deNom(label)}, ${classification(c)}.`);
  para(`Dans le cadre de ses fonctions, ${s} aura notamment pour missions :`);
  b.push({ kind: "list", items: missions.base });
  if (missions.senior.match.test(c.position)) {
    para(`En qualité ${deNom(label)}, ${s} pourra également être ${g(p, "amené", "amenée")} à :`);
    b.push({ kind: "list", items: missions.senior.items });
  }
  para(
    "Cette liste de fonctions n'est pas limitative et pourra être précisée en fonction du poste occupé, sans que cela puisse constituer une modification du présent contrat.",
  );
  art("DURÉE DU CONTRAT");
  para(
    c.endDate && c.endDate !== c.startDate
      ? `Le présent contrat à durée déterminée d'usage est conclu pour la période allant du ${frDate(c.startDate)} au ${frDate(c.endDate)}, pour la ou les date(s) et vacation(s) de travail convenues entre les Parties.`
      : `Le présent contrat à durée déterminée d'usage est conclu pour la journée du ${frDate(c.startDate)}.`,
  );
  para(
    `Les dates et horaires de travail seront communiqués ${g(p, "au Salarié", "à la Salariée", "au Salarié")} en fonction des nécessités de l'activité de l'établissement.`,
  );
  para(
    "Conformément aux dispositions légales, le présent contrat cessera de plein droit à son terme, sans qu'il soit besoin d'un préavis ou d'une notification préalable, et sans qu'il puisse se poursuivre par tacite reconduction.",
  );
  art("TEMPS DE TRAVAIL");
  para(`La durée de travail prévisionnelle de la vacation est fixée à ${vac} heures.`);
  para(
    `Toutefois, en fonction des nécessités de l'exploitation et de l'activité de l'établissement, cette durée pourra être prolongée avec l'accord ${deNom(N)}, dans le respect des dispositions légales et conventionnelles en vigueur, et notamment des durées maximales de travail.`,
  );
  para(
    `Les horaires de travail seront communiqués ${g(p, "au Salarié", "à la Salariée", "au Salarié")} avant sa prise de poste. Seules les heures réellement effectuées, enregistrées dans le système de gestion du temps de l'entreprise, seront rémunérées.`,
  );
  art("RÉMUNÉRATION");
  para(`${N} percevra une rémunération calculée sur la base suivante :`);
  b.push({
    kind: "list",
    items: [
      c.hourlyRateGross
        ? `Taux horaire brut : ${eur(new D(c.hourlyRateGross))}`
        : c.monthlyGross
          ? `Salaire brut mensuel : ${eur(new D(c.monthlyGross))}`
          : "Taux horaire brut : ____________ €",
    ],
  });
  para(
    "La rémunération sera établie sur la base des heures effectivement réalisées et enregistrées dans le système de gestion du temps de l'entreprise, et versée à l'issue de la vacation ou selon l'échéance de paie habituelle de l'établissement.",
  );
  para(
    `Conformément à l'article L3141-28 du Code du travail, le contrat étant par nature de courte durée, ${N} percevra, en fin de contrat, une indemnité compensatrice de congés payés égale à 10 % de la rémunération brute totale perçue au titre du présent contrat.`,
  );
  art("LIEU DE TRAVAIL");
  para(`${N} exercera ses fonctions à l'adresse suivante : ${em.address ?? em.establishmentName}.`);
  art("ÉGALITÉ DE TRAITEMENT");
  para(
    `Conformément à l'article L1242-14 du Code du travail, ${N} bénéficie, pendant la durée du présent contrat, des mêmes droits et avantages que les salariés en contrat à durée indéterminée de l'établissement, sous réserve des dispositions particulières propres aux contrats à durée déterminée.`,
  );
  // RH-003 : mention obligatoire d'un CDD (C. trav. L1242-12, 8°) : caisse de retraite complémentaire et, le cas échéant, prévoyance.
  art("RETRAITE COMPLÉMENTAIRE ET PRÉVOYANCE");
  para(
    `La caisse de retraite complémentaire dont dépendra ${N} est ${em.pensionFund ?? "____________"}.${em.welfareFund ? ` L'organisme de prévoyance est ${em.welfareFund}.` : ""}`,
  );
  art("DISPENSE DE MUTUELLE");
  para(
    `Compte tenu de la durée du présent contrat, ${N} est ${g(p, "informé", "informée")} de son droit à bénéficier d'une dispense d'affiliation au régime collectif et obligatoire de complémentaire santé de l'entreprise, conformément aux dispositions légales en vigueur.`,
  );
  // La dispense vient du salarié, par écrit (C. sécu. soc. L911-7-1, D911-2) : jamais pré-signée dans le contrat.
  para(
    `S'${il(p)} souhaite en bénéficier, ${N} en fait la demande écrite à la Société, en justifiant le cas échéant d'une couverture individuelle. À défaut de demande, ${il(p)} est ${g(p, "affilié", "affiliée")} au régime de l'entreprise.`,
  );
  if (em.videoSurveillance !== "non") {
    art("CAMÉRAS DE SURVEILLANCE");
    para(
      `${N} est ${g(p, "informé", "informée")} que l'établissement est placé sous vidéosurveillance pour des raisons de protection des individus et des biens, et en application du pouvoir de l'employeur de surveiller et de contrôler ses salariés. De ce fait et si nécessaire, les images pourront être utilisées contre ${s} à des fins disciplinaires, conformément au Règlement (UE) 2016/679 (RGPD) et à la loi n°78-17 du 6 janvier 1978 relative à l'informatique, aux fichiers et aux libertés, dans sa version modifiée.`,
    );
  }
  art("DISCIPLINE, TENUE ET CONFIDENTIALITÉ");
  para(
    `Compte tenu de la nature de son emploi comportant un contact possible avec la clientèle, ${N} s'engage à porter une tenue correcte et adaptée aux consignes de l'établissement et à faire preuve d'une hygiène irréprochable.`,
  );
  para(
    `${N} s'engage à adopter un comportement exemplaire, tant à l'égard de la clientèle que de ses collègues. ${il(p).charAt(0).toUpperCase() + il(p).slice(1)} serait ${g(p, "considéré", "considérée")} comme ${g(p, "fautif", "fautive", "fautif(ve)")} ${sil(p)} prenait son poste sous l'effet de l'alcool ou de stupéfiants, ou en consommait pendant ses heures de travail, ce qui pourrait justifier une sanction disciplinaire, pouvant aller jusqu'à la rupture du contrat.`,
  );
  para(
    `${N} devra se considérer comme ${g(p, "lié", "liée")} par une obligation de discrétion concernant les informations et/ou documents confidentiels dont ${il(p)} pourrait avoir connaissance dans l'exercice de ses fonctions, tant au cours du contrat qu'après son terme.`,
  );
  art("TRAITEMENT DES DONNÉES PERSONNELLES");
  para(
    `Conformément au Règlement (UE) 2016/679 du 27 avril 2016 (RGPD) et à la loi n°78-17 du 6 janvier 1978 relative à l'informatique, aux fichiers et aux libertés, dans sa version modifiée, la Société est conduite à solliciter des données personnelles concernant ${N}, dans le cadre de la gestion du personnel et du traitement de la paie.`,
  );
  para(
    `En signant le présent contrat, ${N} autorise la Société à collecter, enregistrer et stocker ces données, qui ne seront traitées que dans la mesure nécessaire à l'exécution du contrat et dans la limite des délais de prescription applicables en matière sociale. ${N} peut, sous certaines conditions, exercer ses droits d'accès, de rectification, d'effacement et de portabilité de ces données auprès ${deNom(representative(em))}.`,
  );
  art("OUTILS NUMÉRIQUES ET SIGNATURE ÉLECTRONIQUE");
  para(
    `La Société utilise le logiciel ${x.hrSoftware ?? "ALTAIR"}, qui fait office de Système d'Information des Ressources Humaines (SIRH) et qui permet de centraliser l'ensemble des informations relatives à la relation de travail, notamment le planning, le décompte des heures et les bulletins de paie.`,
  );
  para(
    `En signant le présent contrat, ${N} accepte expressément le recours à la signature électronique pour l'ensemble des documents relatifs à la conclusion, à l'exécution ou à la rupture de son contrat de travail, et disposera d'un accès personnel à l'application ${x.hrSoftware ?? "ALTAIR"} lui permettant de consulter les documents qui lui sont destinés, en ce compris ses bulletins de paie.`,
  );
  art("FIN DU CONTRAT");
  para(
    "Le contrat prendra fin automatiquement et de plein droit à la date prévue à l'article 3, sans formalité ni indemnité autre que, le cas échéant, l'indemnité compensatrice de congés payés prévue à l'article 5.",
  );
  para(
    "Conformément aux dispositions légales applicables aux contrats à durée déterminée d'usage, le présent contrat n'ouvre pas droit au versement de l'indemnité de fin de contrat (prime de précarité) prévue à l'article L1243-8 du Code du travail.",
  );
  para("À l'issue du contrat, les Parties ne seront tenues par aucun engagement.");
  b.push(...signatures(em, p, { esign: esignNote(p, "contrat") }));
  return conform(b, em);
}

/* ── Attestation de travail ────────────────────────────────────────────── */

export function workAttestationDoc(
  em: Employer,
  p: Person,
  info: { hiredOn: string; position: string; trialEndDate: string | null; endDate: string | null },
  today: string,
  now: Date,
): Block[] {
  const left = !!info.endDate && info.endDate < today;
  const inTrial = !left && !!info.trialEndDate && info.trialEndDate >= today;
  const subtitle = left ? "Fin de contrat" : inTrial ? "Période d'essai en cours" : "Hors période d'essai";
  const born = p.birthDate
    ? `, ${g(p, "né", "née")} le ${frDate(p.birthDate)}${p.birthPlace ? ` à ${p.birthPlace}` : ""}${p.birthCountry ? ` (${p.birthCountry})` : ""}${p.nationality ? `, de nationalité ${p.nationality}` : ""}`
    : "";
  const body = left
    ? `a été ${g(p, "employé", "employée")} au sein de notre établissement du ${frDate(info.hiredOn)} au ${frDate(info.endDate)}, en dernier lieu en qualité ${deNom(info.position)}.`
    : `est ${g(p, "employé", "employée")} au sein de notre établissement depuis le ${frDate(info.hiredOn)}, en qualité ${deNom(info.position)}.`;
  const rcs = rcsNumber(em);
  return [
    { kind: "title", text: "ATTESTATION DE TRAVAIL" },
    { kind: "subtitle", text: `Attestation de travail — ${subtitle}` },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    ...employerBlock(em, false).filter((x) => !(x.kind === "para" && x.text.startsWith("Ci-après"))),
    { kind: "space", size: 8 },
    {
      kind: "para",
      text: `Je ${em.representativeCivility === "Madame" ? "soussignée" : em.representativeCivility === "Monsieur" ? "soussigné" : "soussigné(e)"} ${representative(em)}, agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")} de la Société ${em.companyName}, dont l'établissement ${em.establishmentName} est situé ${em.address ?? "____________"}${rcs ? `, immatriculée au RCS ${(em.rcsCity ?? em.city ?? "").toUpperCase()} sous le numéro ${rcs}` : ""},`,
    },
    { kind: "para", text: `atteste par la présente ${queNom(displayName(p))}${born}, ${body}` },
    ...(left
      ? []
      : [
          {
            kind: "para" as const,
            text: inTrial
              ? `À ce jour, ${displayName(p)} se trouve toujours en période d'essai, celle-ci n'étant pas encore arrivée à son terme.`
              : info.trialEndDate
                ? `À ce jour, ${displayName(p)} n'est plus en période d'essai, celle-ci ayant été validée à son terme.`
                : `${displayName(p)} n'est pas en période d'essai.`,
          },
        ]),
    {
      kind: "para",
      text: `La présente attestation est délivrée à ${g(p, "l'intéressé", "l'intéressée", "l'intéressé(e)")} pour faire valoir ce que de droit.`,
    },
    { kind: "para", text: `Fait ${placeAndTime(em, now).replace(/^À /, "à ")}` },
    { kind: "space", size: 12 },
    {
      kind: "signatures",
      left: [
        "Pour la Société",
        representative(em),
        `Agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")}`,
        "et ayant tous pouvoirs à cet effet",
        "",
        "Signature et cachet de l'employeur :",
      ],
      right: [],
    },
  ];
}

/* ── Avenants ──────────────────────────────────────────────────────────── */

export function hoursAmendmentDoc(
  em: Employer,
  p: Person,
  root: ContractData,
  prev: ContractData,
  next: ContractData,
  now: Date,
  until: Temporary | null = null,
): Block[] {
  const pp = monthlyPay(prev),
    np = monthlyPay(next);
  const dur = (c: ContractData, m: { hours: D | null }) =>
    c.weeklyHours && m.hours
      ? `${hrs(m.hours)} heures par mois (${hrs(new D(c.weeklyHours))} heures par semaine)`
      : "non précisée";
  const up = !!(prev.weeklyHours && next.weeklyHours && new D(next.weeklyHours).gt(prev.weeklyHours));
  const N = short(p);
  return [
    { kind: "title", text: "AVENANT AU CONTRAT DE TRAVAIL" },
    { kind: "subtitle", text: "Modification de la durée du travail et de la rémunération" },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "heading", text: "ENTRE" },
    ...employerBlock(em, true),
    { kind: "heading", text: "ET" },
    ...employeeBlock(p, {
      nir: true,
      extra: `${g(p, "Lié", "Liée")} à la Société par un contrat de travail ${root.kind === "cdi" ? "à durée indéterminée" : "à durée déterminée"} signé le ${frDate(root.startDate)}, actuellement au poste ${deNom(prev.position)}, catégorie niveau/échelon ${classification(prev)}.`,
    }),
    { kind: "para", text: "Ci-après ensemble « les Parties »" },
    { kind: "title", text: "IL A ÉTÉ CONVENU ET ARRÊTÉ CE QUI SUIT" },
    { kind: "heading", text: "ARTICLE 1 — RAPPEL DU CONTRAT INITIAL" },
    {
      kind: "para",
      text: `${Salarie(p)} est ${g(p, "lié", "liée")} à la Société par un contrat de travail ${root.kind === "cdi" ? "à durée indéterminée" : "à durée déterminée"} signé le ${frDate(root.startDate)}, toujours en vigueur à ce jour. Le présent avenant a pour objet de modifier la durée du travail et la rémunération ${g(p, "du salarié", "de la salariée", "du salarié")}, dans les conditions fixées ci-après. Sauf dispositions expressément modifiées par le présent avenant, l'intitulé de poste, la qualification, le lieu de travail et l'ensemble des autres clauses du contrat de travail initial et de ses avenants demeurent pleinement applicables.`,
    },
    { kind: "heading", text: "ARTICLE 2 — MODIFICATION DE LA DURÉE DU TRAVAIL" },
    {
      kind: "para",
      text: `À compter du ${frDate(next.startDate)}, la durée du travail ${g(p, "du salarié", "de la salariée", "du salarié")} est modifiée comme suit :`,
    },
    {
      kind: "list",
      items: [`Ancienne durée du travail : ${dur(prev, pp)}`, `Nouvelle durée du travail : ${dur(next, np)}`],
    },
    ...(isPartTime(next) ? [{ kind: "para" as const, text: partTimeClause(next, N) }] : []),
    {
      kind: "para",
      text: "Cette nouvelle durée du travail est fixée conformément aux dispositions de la convention collective nationale des Hôtels, Cafés, Restaurants (HCR) du 30 avril 1997, notamment en matière de majoration des heures supplémentaires.",
    },
    { kind: "heading", text: "ARTICLE 3 — MODIFICATION DE LA RÉMUNÉRATION" },
    {
      kind: "para",
      text: `${up ? "En raison de l'augmentation de sa durée du travail, la" : "La"} rémunération ${g(p, "du salarié", "de la salariée", "du salarié")} est modifiée comme suit à compter du ${frDate(next.startDate)} :`,
    },
    {
      kind: "list",
      items: [
        `Ancien salaire brut mensuel : ${pp.gross ? eur(pp.gross) : "____________ €"}`,
        `Nouveau salaire brut mensuel : ${np.gross ? eur(np.gross) : "____________ €"}`,
      ],
    },
    ...(next.weeklyHours && new D(next.weeklyHours).gt(35)
      ? [
          {
            kind: "para" as const,
            text: "Ce salaire brut inclut les majorations applicables aux heures supplémentaires, conformément à la convention collective nationale des Hôtels, Cafés, Restaurants (HCR) du 30 avril 1997.",
          },
        ]
      : []),
    { kind: "para", text: "Cette rémunération continuera de lui être versée à l'échéance de chaque mois." },
    { kind: "heading", text: `ARTICLE 4 — ACCORD EXPRÈS ${g(p, "DU SALARIÉ", "DE LA SALARIÉE", "DU SALARIÉ")}` },
    {
      kind: "para",
      text: `${N} accepte expressément les modifications portant sur sa durée du travail et sa rémunération. Le présent avenant est conclu d'un commun accord entre les Parties et entre en vigueur à la date mentionnée ci-dessus.`,
    },
    ...(until ? [{ kind: "para" as const, text: temporaryClause(next.startDate, until) }] : []),
    ...signatures(em, p, { esign: esignNote(p, "avenant") }),
  ];
}

export function titleAmendmentDoc(
  em: Employer,
  p: Person,
  root: ContractData,
  prev: ContractData,
  next: ContractData,
  now: Date,
): Block[] {
  const N = short(p);
  const basis =
    prev.id !== root.id
      ? `l'avenant du ${frDate(prev.startDate)}`
      : `le contrat de travail du ${frDate(root.startDate)}`;
  return [
    { kind: "title", text: "CONTRAT DE TRAVAIL — AVENANT" },
    { kind: "subtitle", text: "Régularisation de l'intitulé de poste" },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "heading", text: "ENTRE" },
    ...employerBlock(em, false),
    { kind: "heading", text: "ET" },
    ...employeeBlock(p, { since: root.startDate }),
    { kind: "title", text: "IL A ÉTÉ CONVENU ET ARRÊTÉ CE QUI SUIT" },
    { kind: "heading", text: "ARTICLE 1 — OBJET" },
    {
      kind: "para",
      text: `Le présent avenant a pour objet de régulariser, d'un commun accord entre les parties, l'intitulé de poste ${deNom(displayName(p))} au sein ${deLieu(em.establishmentName)}.`,
    },
    { kind: "para", text: `Date d'effet du présent avenant : ${frDate(next.startDate)}` },
    { kind: "heading", text: "ARTICLE 2 — SITUATION ACTUELLE" },
    { kind: "para", text: `Jusqu'à la date d'effet du présent avenant, ${N} portait l'intitulé de poste suivant :` },
    { kind: "list", items: [`Intitulé de poste actuel : ${prev.position}`] },
    {
      kind: "para",
      text: `Sa qualification et sa rémunération brute mensuelle, fixées par ${basis}, restent inchangées.`,
    },
    { kind: "heading", text: "ARTICLE 3 — NOUVELLE SITUATION" },
    {
      kind: "para",
      text: `À compter de la date d'effet mentionnée à l'article 1, ${N} portera le nouvel intitulé de poste suivant :`,
    },
    { kind: "list", items: [`Nouvel intitulé de poste : ${next.position}`] },
    {
      kind: "para",
      text: `Cette modification est purement formelle : elle est sans incidence sur la qualification, la rémunération brute mensuelle et la durée du travail ${g(p, "du salarié", "de la salariée", "du salarié")}, qui restent celles fixées par ${basis}.`,
    },
    { kind: "heading", text: "ARTICLE 4 — MAINTIEN DES AUTRES DISPOSITIONS" },
    {
      kind: "para",
      text: `Toutes les autres clauses du contrat de travail initial${prev.id !== root.id ? ` et de ${basis}` : ""}, non modifiées par le présent avenant, demeurent applicables sans changement : qualification, rémunération, durée du travail, lieu de travail, congés payés, avantages en nature, mutuelle et prévoyance, ainsi que l'ensemble des dispositions de la convention collective nationale des Hôtels, Cafés, Restaurants (HCR) du 30 avril 1997.`,
    },
    { kind: "heading", text: "ARTICLE 5 — ANCIENNETÉ" },
    {
      kind: "para",
      text: `Le présent avenant n'a aucune incidence sur l'ancienneté ${deNom(N)}, qui demeure calculée depuis le ${frDate(root.startDate)}.`,
    },
    { kind: "heading", text: "ARTICLE 6 — ACCORD DES PARTIES" },
    {
      kind: "para",
      text: "Le présent avenant est conclu d'un commun accord entre les parties, qui reconnaissent avoir été pleinement informées de ses conditions et de ses effets. Il est établi en deux exemplaires originaux, un pour chaque partie.",
    },
    ...signatures(em, p, {
      mention: "(précédé de la mention manuscrite « Lu et approuvé, bon pour accord »)",
      esign: esignNote(p, "avenant"),
    }),
  ];
}

/* ── Courriers RH ──────────────────────────────────────────────────────── */

function letterHead(em: Employer, p: Person, object: string, now: Date): Block[] {
  return [
    { kind: "para", text: `${em.companyName}\n${em.establishmentName}${em.address ? `\n${em.address}` : ""}`, size: 9 },
    { kind: "para", text: `${displayName(p)}${p.address ? `\n${p.address}` : ""}`, align: "right" },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "space", size: 10 },
    { kind: "para", text: `Objet : ${object}`, bold: true },
    { kind: "space", size: 6 },
    { kind: "para", text: `${displayName(p)},` },
  ];
}

export const WARNING_KINDS = [
  { code: "retard", label: "Retards répétés" },
  { code: "vol", label: "Vol" },
  { code: "autre", label: "Autre manquement" },
] as const;
export interface WarningInput {
  kind: "retard" | "vol" | "autre";
  rank: 1 | 2 | 3;
  date: string;
  detail: string;
}

export function warningDoc(em: Employer, p: Person, w: WarningInput, now: Date): Block[] {
  const ordinal = w.rank === 1 ? "premier" : w.rank === 2 ? "deuxième" : "troisième";
  const object =
    w.kind === "retard"
      ? "Avertissement — Retards répétés"
      : w.kind === "vol"
        ? "Avertissement — Vol"
        : "Avertissement";
  const body: Block[] =
    w.kind === "retard"
      ? [
          {
            kind: "para",
            text: `Nous avons été amenés à constater que vous vous êtes ${g(p, "présenté", "présentée")} en retard à votre poste de travail à plusieurs reprises, et notamment le ${frDate(w.date)}${w.detail ? ` (${w.detail.replace(/[\s.]+$/, "")})` : ""}, sans justification valable portée à notre connaissance.`,
          },
          {
            kind: "para",
            text: "Nous vous rappelons que le respect des horaires de travail et des plannings communiqués via l'application ALTAIR constitue une obligation essentielle de votre contrat de travail.",
          },
          {
            kind: "para",
            text: "Ce comportement perturbe l'organisation du service et n'est pas conforme à ce que nous sommes en droit d'attendre de votre part. Nous vous demandons de veiller, à l'avenir, à respecter scrupuleusement vos horaires de prise de poste.",
          },
          {
            kind: "para",
            text: "Nous attirons votre attention sur le fait qu'en cas de renouvellement de ce type de manquement, nous serions contraints d'envisager une sanction plus sévère, pouvant aller jusqu'au licenciement.",
          },
        ]
      : w.kind === "vol"
        ? [
            {
              kind: "para",
              text: `Nous avons été amenés à constater, le ${frDate(w.date)}, les faits suivants : ${w.detail}`,
            },
            {
              kind: "para",
              text: "Ces faits sont susceptibles de caractériser une appropriation non autorisée de biens appartenant à l'établissement, en violation de votre obligation de loyauté envers la Société.",
            },
            {
              kind: "para",
              text: "De tels agissements sont particulièrement graves et ne sauraient être tolérés au sein de notre établissement.",
            },
            {
              kind: "para",
              text: "Nous vous précisons que la Direction se réserve le droit d'engager, en cas de renouvellement ou de faits d'une gravité équivalente, une procédure disciplinaire pouvant aller jusqu'au licenciement, ainsi que toute action judiciaire utile à la sauvegarde de ses intérêts.",
            },
          ]
        : [
            {
              kind: "para",
              text: `Nous avons été amenés à constater, le ${frDate(w.date)}, les faits suivants : ${w.detail}`,
            },
            {
              kind: "para",
              text: "Ce comportement n'est pas conforme à vos obligations contractuelles ni à ce que nous sommes en droit d'attendre de votre part. Nous vous demandons d'y remédier sans délai.",
            },
            {
              kind: "para",
              text: "Nous attirons votre attention sur le fait qu'en cas de renouvellement, nous serions contraints d'envisager une sanction plus sévère, pouvant aller jusqu'au licenciement.",
            },
          ];
  return [
    ...letterHead(em, p, object, now),
    { kind: "para", text: `Le présent courrier constitue un ${ordinal} avertissement.`, bold: true },
    ...body,
    {
      kind: "para",
      text: "Nous vous informons que vous disposez de la possibilité de nous faire connaître vos observations écrites sur les faits qui vous sont reprochés.",
    },
    ...signatures(em, p, { hr: true, mention: "(précédé de la mention manuscrite « Reçu en main propre le … »)" }),
  ];
}

export function trialEndDoc(
  em: Employer,
  p: Person,
  root: ContractData,
  endDate: string,
  now: Date,
  renewedUntil: string | null = null,
  longer: { end: string; days: number } | null = null,
): Block[] {
  const notice = trialNotice(root.startDate, now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }));
  const contract = root.kind === "cdi" ? "à durée indéterminée" : "à durée déterminée";
  return [
    ...letterHead(em, p, "Rupture de la période d'essai", now),
    {
      kind: "para",
      text: `Vous avez été ${g(p, "engagé", "engagée")} au sein de notre société ${em.establishmentName} suivant un contrat de travail ${contract} en date du ${frDate(root.startDate)}, en qualité ${deNom(root.position)}.`,
    },
    ...(root.trialEndDate
      ? [
          {
            kind: "para" as const,
            text: `Votre période d'essai, d'une durée de ${trialLength(root.startDate, root.trialEndDate)}, devait initialement prendre fin le ${frDate(root.trialEndDate)}.${renewedUntil ? ` Elle a été renouvelée, avec votre accord, jusqu'au ${frDate(renewedUntil)}.` : ""}${longer ? ` Elle a été prolongée de ${longer.days} jour${longer.days > 1 ? "s" : ""}, durée de la suspension de votre contrat, jusqu'au ${frDate(longer.end)}.` : ""}`,
          },
        ]
      : []),
    {
      kind: "para",
      text: "Par la présente, nous vous informons de notre décision de mettre fin, de manière anticipée, à votre période d'essai.",
    },
    {
      kind: "para",
      text:
        endDate < notice.until
          ? `Votre période d'essai prendra fin le ${frDate(endDate)} au soir. Le délai de prévenance de ${notice.label} prévu par l'article L1221-25 du Code du travail n'étant pas entièrement respecté, vous percevrez une indemnité compensatrice égale aux salaires et avantages que vous auriez perçus jusqu'au ${frDate(notice.until)}, indemnité de congés payés comprise.`
          : `Conformément au délai de prévenance applicable, prévu par l'article L1221-25 du Code du travail, votre période d'essai prendra fin le ${frDate(endDate)} au soir, sans que cela ait pour effet de prolonger la période d'essai au-delà de son terme${longer ? "" : " initial"}.`,
    },
    { kind: "para", text: "En conséquence, votre contrat de travail prendra fin à cette même date." },
    {
      kind: "para",
      text: `Nous vous remercions pour le travail accompli au sein de notre établissement et vous prions d'agréer, ${displayName(p)}, l'expression de nos salutations distinguées.`,
    },
    ...signatures(em, p, { hr: true, mention: "" }),
  ];
}

export function trialRenewalDoc(em: Employer, p: Person, root: ContractData, now: Date): Block[] {
  const end = root.trialEndDate!;
  const len = trialLength(root.startDate, end);
  return [
    ...letterHead(em, p, "Renouvellement de la période d'essai", now),
    {
      kind: "para",
      text: `Conformément à l'article L1221-21 du Code du travail et sous réserve de votre accord exprès, votre période d'essai prévue dans le contrat de travail signé le ${frDate(root.startDate)}, arrivant à échéance le ${frDate(end)}, est renouvelée pour une durée de ${len}, conformément aux dispositions contractuelles et à la Convention collective nationale des Hôtels, Cafés, Restaurants (HCR).`,
    },
    { kind: "para", text: `Elle prendra fin le ${frDate(renewedTrialEnd(root.startDate, end))}.` },
    {
      kind: "para",
      text: "Nous vous rappelons que la période d'essai, renouvellement inclus, s'entend comme une période de travail effectif. En cas de suspension du contrat de travail (maladie, congés, etc.), celle-ci sera prolongée d'une durée équivalente.",
    },
    {
      kind: "para",
      text: "Durant cette période, chacune des Parties pourra mettre fin au contrat de travail sans indemnité, sous réserve du respect du délai de prévenance applicable.",
    },
    {
      kind: "para",
      text: "Nous vous remercions de bien vouloir nous retourner ce document signé avant le terme de la période d'essai initiale, précédé de la mention manuscrite « Lu et approuvé, bon pour accord ».",
    },
    ...signatures(em, p, { hr: true, mention: "(« Lu et approuvé, bon pour accord »)" }),
  ];
}

const UNITS = [
  "",
  "un",
  "deux",
  "trois",
  "quatre",
  "cinq",
  "six",
  "sept",
  "huit",
  "neuf",
  "dix",
  "onze",
  "douze",
  "treize",
  "quatorze",
  "quinze",
  "seize",
  "dix-sept",
  "dix-huit",
  "dix-neuf",
];
const TENS = [
  "",
  "",
  "vingt",
  "trente",
  "quarante",
  "cinquante",
  "soixante",
  "soixante",
  "quatre-vingt",
  "quatre-vingt",
];
function below100(n: number): string {
  if (n < 20) return UNITS[n]!;
  const t = Math.floor(n / 10),
    u = n % 10;
  if (t === 7 || t === 9) return `${TENS[t]}${t === 7 && u === 1 ? "-et-" : "-"}${UNITS[10 + u]}`;
  if (u === 0) return t === 8 ? "quatre-vingts" : TENS[t]!;
  return `${TENS[t]}${u === 1 && t !== 8 ? "-et-" : "-"}${UNITS[u]}`;
}
function below1000(n: number): string {
  const h = Math.floor(n / 100),
    r = n % 100;
  const head = h === 0 ? "" : h === 1 ? "cent" : `${UNITS[h]}-cent${r === 0 ? "s" : ""}`;
  return [head, r ? below100(r) : ""].filter(Boolean).join("-");
}
/** Montant en toutes lettres (euros et centimes), orthographe rectifiée (traits d'union). */
export function amountInWords(v: D): string {
  const cents = Number(v.toFixed(2).split(".")[1] ?? "0");
  const euros = Number(v.toFixed(2).split(".")[0]);
  const words = (n: number): string => {
    if (n === 0) return "zéro";
    const th = Math.floor(n / 1000),
      r = n % 1000;
    const head = th === 0 ? "" : th === 1 ? "mille" : `${below1000(th).replace(/(cent|vingt)s$/, "$1")}-mille`;
    return [head, r ? below1000(r) : ""].filter(Boolean).join("-");
  };
  return `${words(euros)} euro${euros > 1 ? "s" : ""}${cents ? ` et ${words(cents)} centime${cents > 1 ? "s" : ""}` : ""}`;
}

export function advanceRequestDoc(
  em: Employer,
  p: Person,
  info: { position: string | null; hiredOn: string | null; amount: D | null; month: string | null },
  now: Date,
): Block[] {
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
  const month = info.month ? `${months[Number(info.month.slice(5, 7)) - 1]} ${info.month.slice(0, 4)}` : "………………………";
  return [
    { kind: "title", text: "DEMANDE D'ACOMPTE SUR SALAIRE" },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    { kind: "heading", text: `${g(p, "LE SALARIÉ DEMANDEUR", "LA SALARIÉE DEMANDERESSE", "LE SALARIÉ DEMANDEUR")}` },
    { kind: "para", text: displayName(p), bold: true },
    { kind: "para", text: `Poste occupé : ${info.position ?? "………………………"}` },
    { kind: "para", text: `Établissement : ${em.establishmentName}${em.address ? `, ${em.address}` : ""}` },
    {
      kind: "para",
      text: `Je ${g(p, "soussigné", "soussignée")} ${displayName(p)}, ${g(p, "présent", "présente")} au sein de la Société ${em.companyName}${info.hiredOn ? ` depuis le ${frDate(info.hiredOn)}` : ""}, sollicite par la présente le versement d'un acompte sur mon salaire, dans les conditions précisées ci-dessous.`,
    },
    { kind: "heading", text: "MONTANT DE L'ACOMPTE DEMANDÉ" },
    {
      kind: "list",
      items: [
        `Montant demandé : ${info.amount ? eur(info.amount) : "……………………… €"}`,
        `Soit en toutes lettres : ${info.amount ? amountInWords(info.amount) : "……………………………………………"}`,
        `Au titre du mois de : ${month}`,
      ],
    },
    {
      kind: "para",
      text: `Cet acompte, une fois versé, sera déduit de la prochaine échéance de paie ${g(p, "du Salarié", "de la Salariée", "du Salarié")}, conformément aux dispositions légales et conventionnelles applicables.`,
    },
    {
      kind: "para",
      text: "Un salarié mensualisé a droit, sur demande à partir de la seconde quinzaine du mois, à un acompte égal à la moitié de son salaire mensuel (article L3242-1 du Code du travail). Tout autre montant est soumis à l'accord de la Direction.",
    },
    { kind: "space", size: 12 },
    {
      kind: "signatures",
      left: [Salarie(p), displayName(p), "", "Signature :"],
      right: [
        "Pour la Société (pour accord)",
        representative(em),
        `Agissant en qualité ${deNom(em.representativeTitle ?? "représentant légal")}`,
        "",
        "Signature et cachet :",
      ],
    },
  ];
}

/* ── Reçu pour solde de tout compte (v0.101) ───────────────────────────── */

/** Lignes du reçu : montants repris du dernier bulletin de paie (logiciel de paie), jamais calculés ni inventés par ALTAIR. */
export const SETTLEMENT_LINES = [
  { code: "salaire", label: "Salaire et accessoires du dernier mois travaillé" },
  { code: "conges", label: "Indemnité compensatrice de congés payés" },
  { code: "fin_contrat", label: "Indemnité de fin de contrat (CDD)" },
  { code: "rupture", label: "Indemnité de licenciement ou de rupture" },
  { code: "autres", label: "Autres sommes (primes, heures, frais)" },
] as const;
export type SettlementCode = (typeof SETTLEMENT_LINES)[number]["code"];
export interface SettlementInput {
  hiredOn: string;
  endDate: string;
  position: string;
  contractKind: string;
  amounts: Partial<Record<SettlementCode, D>>;
}

/** Total des montants saisis, en décimal (null si aucun montant : le reçu reste un projet à compléter). */
export function settlementTotal(amounts: SettlementInput["amounts"]): D | null {
  const vals = Object.values(amounts).filter((v): v is D => !!v);
  return vals.length ? vals.reduce((a, b) => a.plus(b), new D(0)) : null;
}

export function finalSettlementDoc(em: Employer, p: Person, info: SettlementInput, now: Date): Block[] {
  const total = settlementTotal(info.amounts);
  const blank = "……………… €";
  const rows = SETTLEMENT_LINES.filter((l) => (total === null ? true : !!info.amounts[l.code])).map((l) => [
    l.label,
    info.amounts[l.code] ? eur(info.amounts[l.code]!) : blank,
  ]);
  const contract =
    info.contractKind === "cdi"
      ? "à durée indéterminée"
      : info.contractKind === "extra"
        ? "à durée déterminée d'usage"
        : "à durée déterminée";
  return [
    { kind: "title", text: "REÇU POUR SOLDE DE TOUT COMPTE" },
    ...(total === null
      ? [{ kind: "subtitle" as const, text: "Projet : montants à reporter du dernier bulletin de paie" }]
      : []),
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    ...employerBlock(em, false).filter((x) => !(x.kind === "para" && x.text.startsWith("Ci-après"))),
    ...employeeBlock(p, { since: info.hiredOn }),
    { kind: "space", size: 6 },
    {
      kind: "para",
      text: `Je ${g(p, "soussigné", "soussignée")} ${displayName(p)}, ${g(p, "employé", "employée")} par la Société ${em.companyName} du ${frDate(info.hiredOn)} au ${frDate(info.endDate)} en qualité ${deNom(info.position)}, au titre d'un contrat de travail ${contract}, reconnais avoir reçu de la Société, pour solde de tout compte, la somme brute de ${total ? `${eur(total)} (${amountInWords(total)})` : "……………… €"}, en paiement des salaires, accessoires du salaire et indemnités de toute nature dus au titre de l'exécution et de la cessation de mon contrat de travail.`,
    },
    { kind: "heading", text: "DÉTAIL DES SOMMES VERSÉES (MONTANTS BRUTS DU DERNIER BULLETIN)" },
    {
      kind: "table",
      columns: [
        { label: "Nature", width: 3 },
        { label: "Montant", width: 1, align: "right" },
      ],
      rows: [...rows, ["Total", total ? eur(total) : blank]],
      size: 9,
    },
    {
      kind: "para",
      text: "Le présent reçu est établi en double exemplaire, dont un est remis au salarié. Il peut être dénoncé dans les six mois qui suivent sa signature, délai au-delà duquel il devient libératoire pour l'employeur pour les sommes qui y sont mentionnées (article L1234-20 du Code du travail).",
    },
    {
      kind: "para",
      text: `Le certificat de travail et l'attestation destinée à France Travail sont remis à ${g(p, "l'intéressé", "l'intéressée", "l'intéressé(e)")} avec le présent reçu (l'attestation France Travail est transmise par la déclaration sociale nominative du logiciel de paie).`,
    },
    ...signatures(em, p, {
      mention: "(précédé de la mention « Pour solde de tout compte »)",
      esign: esignNote(p, "reçu"),
    }),
    {
      kind: "para",
      text: "Modèle ALTAIR à faire valider par un professionnel (expert-comptable ou conseil) avant usage.",
      size: 8,
    },
  ];
}

/* ── Relevé d'heures mensuel (v0.101) ──────────────────────────────────── */

export function timesheetDoc(
  em: Employer,
  p: Person,
  month: string,
  days: readonly TimesheetDay[],
  info: { contractLabel: string | null; position: string | null; until?: string | null },
  now: Date,
): Block[] {
  return [
    { kind: "title", text: "RELEVÉ D'HEURES MENSUEL" },
    { kind: "subtitle", text: `${monthLabel(month)} · ${displayName(p)}${info.position ? ` · ${info.position}` : ""}` },
    { kind: "para", text: placeAndTime(em, now), align: "right" },
    {
      kind: "para",
      text: `${em.companyName} · ${em.establishmentName}${em.address ? `, ${em.address}` : ""}`,
      size: 9,
    },
    ...timesheetBlocks(month, days, { contractLabel: info.contractLabel, until: info.until }),
    ...signatures(em, p, { hr: true, mention: "(« Relevé conforme »)", esign: esignNote(p, "relevé") }),
  ];
}
