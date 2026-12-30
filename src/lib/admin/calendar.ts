/**
 * Calendrier fiscal et social, seuils d'effectif et durées de conservation (v0.162) : règles pures.
 *
 * Toutes les règles de ce fichier sont « à faire valider » (expert-comptable, cabinet de paie, juriste) : elles viennent de
 * références citées, mais les dates exactes dépendent de chaque entreprise (jour de TVA fixé par le service des impôts,
 * exercice, régime). ALTAIR calcule les échéances depuis les réglages saisis et l'effectif tiré de l'équipe ;
 * une donnée absente donne « Donnée manquante », jamais une date inventée.
 */
import { deMois } from "@/lib/home/dates";
import { pluriel } from "@/lib/format/pluriel";
import { vatInCompany, vatPeriods, type VatRegime } from "@/lib/bank/cash-rules";
import { addDays, addMonthsClamped } from "@/lib/finance/recurrence";

export type DeadlineKind = "tva" | "social" | "impot_societes" | "cfe" | "liasse";

export interface Deadline {
  date: string;
  kind: DeadlineKind;
  title: string;
  detail: string;
  source: string;
  /** Société et établissement concernés (affichage). */
  companyId: string;
  companyName: string;
  establishmentId?: string;
  establishmentName?: string;
}

export interface MissingSetting {
  companyId: string;
  companyName: string;
  establishmentId?: string;
  what: string;
  href: string;
}

export interface CalendarCompany {
  id: string;
  name: string;
  settings: { fiscalYearEndMonth: number | null; corporateTax: boolean | null; dsnDay: 5 | 15 | null } | null;
  /** Salariés sous contrat à la date du jour qui comptent dans les seuils (sans apprentis ni professionnalisation). */
  headcount: number;
  /** Tous les salariés sous contrat, apprentis compris : une DSN est due dès le premier. */
  employed: number;
  establishments: { id: string; name: string; vatRegime: VatRegime | null; vatDueDay: number | null }[];
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOfMonth = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const MONTHS = [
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
const monthName = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const frDay = (iso: string) =>
  `${iso.slice(8, 10) === "01" ? "1er" : Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Effectif à partir duquel la DSN est due le 5 (au lieu du 15) du mois suivant. */
export const DSN_EARLY_HEADCOUNT = 50;
export const DSN_SOURCE =
  "Code de la sécurité sociale, art. R133-14 : DSN le 5 du mois suivant à partir de 50 salariés, sinon le 15 (à valider par le cabinet de paie).";
export const VAT_SOURCE =
  "Jour fixé par le service des impôts selon l'entreprise (CGI, ann. IV, art. 39) : saisi dans Finance › Trésorerie, à confirmer avec l'expert-comptable.";
export const IS_SOURCE =
  "CGI, art. 1668 : acomptes le 15 des 3e, 6e, 9e et 12e mois de l'exercice, solde le 15 du 4e mois suivant la clôture, le 15 mai pour un exercice clos le 31 décembre (à valider par l'expert-comptable).";
export const CFE_SOURCE =
  "CGI, art. 1679 quinquies : CFE payable au plus tard le 15 décembre (acompte au 15 juin si la CFE de l'an passé atteint 3 000 €), à valider.";
export const LIASSE_SOURCE =
  "CGI, art. 223 : exercice clos le 31 décembre, dépôt début mai (date exacte fixée chaque année) ; autre clôture, dans les 3 mois. À valider par l'expert-comptable.";

/** Jour de DSN retenu : réglage de la société, sinon déduit de l'effectif. */
export const dsnDayFor = (c: Pick<CalendarCompany, "settings" | "headcount">): 5 | 15 =>
  c.settings?.dsnDay ?? (c.headcount >= DSN_EARLY_HEADCOUNT ? 5 : 15);

/** Échéances entre `from` et `to` (inclus), triées par date, et les réglages qui manquent pour les calculer. */
export function buildDeadlines(
  companies: readonly CalendarCompany[],
  from: string,
  to: string,
): { deadlines: Deadline[]; missing: MissingSetting[] } {
  const deadlines: Deadline[] = [];
  const missing: MissingSetting[] = [];
  for (const c of companies) {
    const base = { companyId: c.id, companyName: c.name };
    // TVA : une déclaration par société (C07-294). Le régime est saisi par établissement : le même partout, une seule
    // échéance, au nom de la société même avec un seul restaurant (elle ne change pas quand un second s'ajoute).
    const vat = c.establishments.map((e) => ({ ...e, ...vatInCompany(e, c.establishments) }));
    const one = vat.every((e) => e.vatRegime && e.vatDueDay && !e.differs);
    for (const e of one ? vat.slice(0, 1) : vat) {
      if (!e.vatRegime || !e.vatDueDay) {
        missing.push({
          ...base,
          establishmentId: e.id,
          what: `${e.name} : régime et jour d'échéance de la TVA`,
          href: `/banque?e=${e.id}`,
        });
        continue;
      }
      for (const p of vatPeriods(e.vatRegime, e.vatDueDay, from, to)) {
        deadlines.push({
          ...base,
          ...(!one && { establishmentId: e.id, establishmentName: e.name }),
          date: p.dueDate,
          kind: "tva",
          title: `Déclaration et paiement de la TVA (${e.vatRegime === "monthly" ? monthName(p.from) : `${frDay(p.from)} au ${frDay(p.to)}`})`,
          detail: "Déclaration CA3 et paiement en ligne. Le montant estimé est dans Finance › Trésorerie.",
          source: VAT_SOURCE,
        });
      }
    }
    // DSN et cotisations : chaque mois où la société emploie au moins une personne.
    if (c.employed > 0) {
      const day = dsnDayFor(c);
      for (let m = `${from.slice(0, 7)}-01`; m <= to; m = addMonthsClamped(m, 1)) {
        const due = `${m.slice(0, 7)}-${pad(day)}`;
        if (due < from || due > to) continue;
        deadlines.push({
          ...base,
          date: due,
          kind: "social",
          title: `DSN et cotisations URSSAF (paie ${deMois(monthName(addMonthsClamped(m, -1)))})`,
          detail: `${pluriel(c.employed, "salarié")} sous contrat aujourd'hui : DSN le ${day} du mois. Préparée par le cabinet de paie avec les éléments variables d'ALTAIR (Pointeuse › Détail de la paie).`,
          source: DSN_SOURCE,
        });
      }
    }
    // Impôt sur les sociétés, comptes annuels : il faut le mois de clôture.
    const end = c.settings?.fiscalYearEndMonth ?? null;
    if (!end)
      missing.push({
        ...base,
        what: `${c.name} : mois de clôture de l'exercice`,
        href: "/administration",
      });
    if (c.settings?.corporateTax === null || c.settings?.corporateTax === undefined)
      missing.push({
        ...base,
        what: `${c.name} : soumise ou non à l'impôt sur les sociétés`,
        href: "/administration",
      });
    if (end) {
      for (let y = Number(from.slice(0, 4)) - 1; y <= Number(to.slice(0, 4)) + 1; y++) {
        const close = lastDayOfMonth(y, end);
        const fyStart = addDays(lastDayOfMonth(y - 1, end), 1);
        if (c.settings?.corporateTax) {
          [3, 6, 9, 12].forEach((k, i) => {
            const d = `${addMonthsClamped(fyStart, k - 1).slice(0, 7)}-15`;
            if (d >= from && d <= to)
              deadlines.push({
                ...base,
                date: d,
                kind: "impot_societes",
                title: `Acompte n° ${i + 1} d'impôt sur les sociétés (exercice clos le ${frDay(close)})`,
                detail:
                  "Pas d'acompte la première année ni si l'impôt de l'an passé était inférieur à 3 000 € (à confirmer avec l'expert-comptable). Estimation dans Finance › Bénéfice.",
                source: IS_SOURCE,
              });
          });
          const solde =
            end === 12 ? `${y + 1}-05-15` : `${addMonthsClamped(`${close.slice(0, 7)}-01`, 4).slice(0, 7)}-15`;
          if (solde >= from && solde <= to)
            deadlines.push({
              ...base,
              date: solde,
              kind: "impot_societes",
              title: `Solde de l'impôt sur les sociétés (exercice clos le ${frDay(close)})`,
              detail: "Relevé de solde 2572.",
              source: IS_SOURCE,
            });
        }
        const liasse = end === 12 ? `${y + 1}-05-15` : addMonthsClamped(close, 3);
        if (liasse >= from && liasse <= to)
          deadlines.push({
            ...base,
            date: liasse,
            kind: "liasse",
            title: `Comptes annuels et liasse fiscale (exercice clos le ${frDay(close)})`,
            detail:
              end === 12
                ? "Date indicative : la date exacte est fixée chaque année (début à mi-mai). Le pré-bilan d'ALTAIR prépare le rendez-vous avec l'expert-comptable."
                : "Dans les 3 mois qui suivent la clôture.",
            source: LIASSE_SOURCE,
          });
      }
    }
    // CFE : 15 décembre, toutes les entreprises (exonération la première année de création, à confirmer).
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      const d = `${y}-12-15`;
      if (d >= from && d <= to)
        deadlines.push({
          ...base,
          date: d,
          kind: "cfe",
          title: `Cotisation foncière des entreprises ${y}`,
          detail:
            "Avis à télécharger sur l'espace professionnel impots.gouv.fr, puis à ranger dans Documents (ligne « Avis de CFE »).",
          source: CFE_SOURCE,
        });
    }
  }
  deadlines.sort((a, b) => a.date.localeCompare(b.date) || a.companyName.localeCompare(b.companyName));
  return { deadlines, missing };
}

/* ───────── Seuils d'effectif ───────── */

export interface Threshold {
  code: string;
  min: number;
  title: string;
  detail: string;
  source: string;
  href?: string;
}

/** Obligations qui dépendent de l'effectif (à valider par un juriste en droit social : l'effectif légal est une moyenne sur 12 mois). */
export const HEADCOUNT_THRESHOLDS: Threshold[] = [
  {
    code: "cse",
    min: 11,
    title: "Comité social et économique (CSE)",
    detail:
      "Élections à organiser quand l'effectif d'au moins 11 salariés est atteint 12 mois de suite ; sinon, procès-verbal de carence à conserver.",
    source: "Code du travail, art. L2311-2 (à valider)",
  },
  {
    code: "oeth",
    min: 20,
    title: "Obligation d'emploi des travailleurs handicapés",
    detail: "6 % de l'effectif, déclarée chaque année dans la DSN.",
    source: "Code du travail, art. L5212-1 et L5212-2 (à valider)",
  },
  {
    code: "reglement_interieur",
    min: 50,
    title: "Règlement intérieur",
    detail:
      "Obligatoire quand l'effectif d'au moins 50 salariés est atteint 12 mois de suite ; à déposer au greffe des prud'hommes et à transmettre à l'inspection du travail.",
    source: "Code du travail, art. L1311-2 (à valider)",
  },
  {
    code: "dsn_5",
    min: 50,
    title: "DSN le 5 du mois",
    detail: "À partir de 50 salariés, la DSN et les cotisations sont dues le 5 du mois suivant au lieu du 15.",
    source: DSN_SOURCE,
  },
  {
    code: "participation",
    min: 50,
    title: "Participation aux résultats",
    detail: "Accord de participation quand l'effectif d'au moins 50 salariés est atteint 5 années civiles de suite.",
    source: "Code du travail, art. L3322-2 (à valider)",
  },
  {
    code: "bdese",
    min: 50,
    title: "Base de données économiques, sociales et environnementales (BDESE)",
    detail: "À mettre à disposition du CSE.",
    source: "Code du travail, art. L2312-18 (à valider)",
  },
];

/** Seuils atteints, proches (à 2 salariés près) ou non atteints, d'après l'effectif sous contrat. */
export function thresholdStatus(headcount: number) {
  return HEADCOUNT_THRESHOLDS.map((t) => ({
    ...t,
    state:
      headcount >= t.min
        ? ("atteint" as const)
        : headcount >= t.min - 2
          ? ("proche" as const)
          : ("non_atteint" as const),
  }));
}

/* ───────── Durées de conservation ───────── */

export interface Retention {
  code: string;
  what: string;
  duration: string;
  years: number | null;
  source: string;
  where: string;
  href: string;
}

/** Durées de conservation courantes, toutes à faire valider (expert-comptable, juriste, DPO). */
export const RETENTION_RULES: Retention[] = [
  {
    code: "comptables",
    what: "Factures, pièces et livres comptables",
    duration: "10 ans",
    years: 10,
    source: "Code de commerce, art. L123-22",
    where: "Pennylane (comptabilité officielle) et Achats",
    href: "/achats",
  },
  {
    code: "fiscaux",
    what: "Documents fiscaux (déclarations, justificatifs de TVA et d'impôts)",
    duration: "6 ans",
    years: 6,
    source: "Livre des procédures fiscales, art. L102 B",
    where: "Documents › Impôts",
    href: "/documents",
  },
  {
    code: "caisse",
    what: "Données de caisse (tickets, clôtures, archives)",
    duration: "6 ans",
    years: 6,
    source: "Livre des procédures fiscales, art. L102 B ; CGI, art. 286",
    where: "Cashpad (caisse officielle) et Ventes",
    href: "/ventes",
  },
  {
    code: "paie",
    what: "Bulletins de paie (double de l'employeur)",
    duration: "5 ans",
    years: 5,
    source: "Code du travail, art. L3243-4",
    where: "Équipe › dossier du salarié",
    href: "/equipe",
  },
  {
    code: "registre_personnel",
    what: "Registre unique du personnel",
    duration: "5 ans après le départ du dernier salarié inscrit",
    years: 5,
    source: "Code du travail, art. R1221-26",
    where: "Équipe (registre tenu dans ALTAIR)",
    href: "/equipe",
  },
  {
    code: "temps_travail",
    what: "Décompte de la durée du travail (pointages, plannings)",
    duration: "1 an",
    years: 1,
    source: "Code du travail, art. D3171-16",
    where: "Pointeuse et Planning",
    href: "/pointeuse",
  },
  {
    code: "contrats",
    what: "Contrats de travail et documents de fin de contrat",
    duration: "5 ans après la fin du contrat",
    years: 5,
    source: "Code civil, art. 2224 (prescription)",
    where: "Équipe › dossier du salarié",
    href: "/equipe",
  },
  {
    code: "duerp",
    what: "Document unique d'évaluation des risques (versions successives)",
    duration: "40 ans",
    years: 40,
    source: "Code du travail, art. L4121-3-1",
    where: "Conformité › DUERP",
    href: "/conformite/duerp",
  },
  {
    code: "statuts",
    what: "Statuts, procès-verbaux d'assemblée",
    duration: "Durée de vie de la société + 5 ans",
    years: null,
    source: "Code civil, art. 2224",
    where: "Documents › Société",
    href: "/documents",
  },
  {
    code: "contrats_commerciaux",
    what: "Contrats commerciaux, bail, assurances",
    duration: "5 ans après la fin du contrat",
    years: 5,
    source: "Code de commerce, art. L110-4",
    where: "Documents",
    href: "/documents",
  },
  {
    code: "haccp",
    what: "Relevés HACCP et traçabilité",
    duration: "Durée de vie du produit + 6 mois (pratique courante)",
    years: null,
    source: "Règlement (CE) n° 178/2002, art. 18 ; guide de bonnes pratiques",
    where: "HACCP",
    href: "/haccp",
  },
  {
    code: "video",
    what: "Images de vidéoprotection",
    duration: "1 mois au plus",
    years: null,
    source: "Code de la sécurité intérieure, art. L252-5",
    where: "Hors ALTAIR (enregistreur)",
    href: "/conformite/rgpd",
  },
  {
    code: "prospects",
    what: "Données des clients pour la prospection",
    duration: "3 ans après le dernier contact",
    years: 3,
    source: "Recommandation CNIL",
    where: "Clients",
    href: "/clients",
  },
  {
    code: "registres",
    what: "Registres de sécurité, contrôles, EPI, vigilance",
    duration: "5 ans (pratique conseillée)",
    years: 5,
    source: "À valider avec un préventeur",
    where: "Conformité › Registres",
    href: "/conformite/registres",
  },
];

/* ───────── Export calendrier (.ics) ───────── */

const icsEscape = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Fichier iCalendar (RFC 5545) des échéances, événements d'une journée avec rappel 3 jours avant. */
export function deadlinesToIcs(deadlines: readonly Deadline[], stamp: Date): string {
  const dt = stamp
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ALTAIR//Calendrier fiscal et social//FR",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:ALTAIR – échéances fiscales et sociales",
  ];
  for (const d of deadlines) {
    const day = d.date.replace(/-/g, "");
    const next = addDays(d.date, 1).replace(/-/g, "");
    const uid = `${d.kind}-${d.companyId}-${d.date}-${d.title.length}@altair`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${dt}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${icsEscape(`${d.companyName} : ${d.title}`)}`,
      `DESCRIPTION:${icsEscape(`${d.detail}\nRègle à valider : ${d.source}`)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-P3D",
      `DESCRIPTION:${icsEscape(d.title)}`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  // Lignes de 75 octets au plus (pliage simple sur les caractères, suffisant pour les clients courants).
  return lines.map((l) => (l.length <= 74 ? l : l.match(/.{1,73}/gu)!.join("\r\n "))).join("\r\n") + "\r\n";
}

/** Échéances des restaurants choisis : les leurs, et celles de leur société (C12-369). */
export function deadlinesOf<T extends { companyId: string; establishmentId?: string }>(
  companies: readonly CalendarCompany[],
  establishmentIds: readonly string[],
  rows: readonly T[],
): T[] {
  const ids = new Set(establishmentIds);
  const mine = new Set(companies.filter((c) => c.establishments.some((e) => ids.has(e.id))).map((c) => c.id));
  return rows.filter((r) => (r.establishmentId ? ids.has(r.establishmentId) : mine.has(r.companyId)));
}
