/** Réponses d'IA.LTAIR sur les ventes, les coûts, le résultat, la banque et les prévisions (v0.907). Lecture seule. */
import {
  BENCHMARKS,
  D,
  FORECAST_MAX_DAYS,
  Money,
  NOT_PROVIDED,
  UNCLASSIFIED,
  VARIABLE_CATEGORIES,
  daysInPeriod,
  figureChange,
  formatEUR,
  isFixedCategory,
  toDecimal,
  type Figure,
  type OperatingResult,
  type Period,
} from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { dureeSansVente } from "@/lib/ialtair/autonomie";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import {
  JOURS_FR,
  lirePeriode,
  nbJours,
  nomJour,
  periodeParDefaut,
  periodeTexte,
  rangJour,
  MOIS_FR,
  type PeriodeLue,
} from "@/lib/ialtair/periode";
import { chezQui, fournisseursDemandes } from "@/lib/ialtair/filtres";
import {
  canalDemande,
  deuxJours,
  demandeParDate,
  cesJoursLa,
  demandeRecord,
  demandeJoursDeCouverts,
  joursHabituels,
  joursPresents,
  paiementDemande,
} from "@/lib/ialtair/precision";
import { AU_MOIS, AU_PRORATA, memeAuMois } from "@/lib/ialtair/au-mois";
import { monthPace } from "@/lib/ialtair/regles";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { avertissements, chiffre, evolution, minuscule, valeur, type Bloc, type Chiffre } from "@/lib/ialtair/reponse";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listSalesTotals, salesGrouped } from "@/lib/services/finance/sales";
import { profitability } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { getProfitBreakdown } from "@/lib/services/finance/profit";
import { budgetVsActual } from "@/lib/services/finance/budget";
import { payableTotals, payables } from "@/lib/services/finance/payables";
import { listTransactions } from "@/lib/services/finance/bank-mouvements";
import { CASH_HORIZONS, cashPosition } from "@/lib/services/finance/cash-position";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { withSideRatios } from "@/lib/services/team/my-money";
import { moinsVendus } from "@/lib/services/steering/ialtair-produits";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/steering/reporting";
import {
  avecSite,
  avecNomsProches,
  ACHATS_INCOMPLETS,
  TROP_BEAU,
  avecDates,
  nombreFr,
  dernieresVentes,
  LIGNES_MAX,
  achatsIncomplets,
  sansFacture,
  aVenir,
  absent,
  blocChiffres,
  lienPeriode,
  lienSite,
  moisEntierDe,
  moisFini,
  periodeDe,
  references,
  type Demande,
  type Reponseur,
  pct1,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");

/** CA HT, TTC et couverts d'une période depuis les ventes : le seul droit nécessaire est « Voir les ventes ». */
export async function ventes(d: Demande, period: Period, rangs: readonly number[] | null = null) {
  const toutes = await listSalesTotals(d.ctx, d.ids, period);
  const rows = rangs ? toutes.filter((r) => rangs.includes(rangJour(r.businessDate))) : toutes;
  const base = { period, isDemo: d.isDemo, sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"] };
  const vide = !rows.length;
  const sansCouverts = rows.some((r) => r.covers === null);
  const couverts = rows.reduce((n, r) => n + (r.covers ?? 0), 0);
  const parSite = new Map<string, Money>();
  const parJour = new Map<string, Money>();
  /** Couverts (null : au moins une vente du jour n'en a pas) et TTC de chaque jour. */
  const couvertsParJour = new Map<string, number | null>();
  const ttcParJour = new Map<string, Money>();
  for (const r of rows) {
    const deja = couvertsParJour.get(r.businessDate);
    couvertsParJour.set(r.businessDate, r.covers === null || deja === null ? null : (deja ?? 0) + r.covers);
    ttcParJour.set(r.businessDate, (ttcParJour.get(r.businessDate) ?? Money.zero()).add(Money.of(r.amountTtc)));
    parSite.set(r.establishmentId, (parSite.get(r.establishmentId) ?? Money.zero()).add(Money.of(r.amountHt)));
    parJour.set(r.businessDate, (parJour.get(r.businessDate) ?? Money.zero()).add(Money.of(r.amountHt)));
  }
  const jours = parJour.size,
    attendus = daysInPeriod(period);
  const rien = vide ? ["Aucune vente importée sur la période."] : [];
  const ht = Money.sum(rows.map((r) => Money.of(r.amountHt))),
    ttc = Money.sum(rows.map((r) => Money.of(r.amountTtc)));
  const fiable = vide ? ("none" as const) : ("high" as const);
  const ca = chiffre({
    ...base,
    key: "ialtair.ca_ht",
    label: "CA HT",
    value: vide ? null : ht.toFixed(),
    unit: "EUR",
    formula: "Somme des ventes HT importées de la période",
    reliability: fiable,
    warnings: rien,
  });
  return {
    ca,
    caTtc: chiffre({
      ...base,
      key: "ialtair.ca_ttc",
      label: "CA TTC",
      value: vide ? null : ttc.toFixed(),
      unit: "EUR",
      formula: "Somme des ventes TTC importées de la période",
      reliability: fiable,
      warnings: rien,
    }),
    couverts: chiffre({
      ...base,
      key: "ialtair.couverts",
      label: "Couverts",
      value: vide || couverts === 0 ? null : String(couverts),
      unit: "count",
      formula: "Somme des couverts des ventes importées",
      reliability: sansCouverts ? "medium" : fiable,
      warnings: vide
        ? rien
        : couverts === 0
          ? ["Votre caisse ne transmet pas le nombre de couverts."]
          : sansCouverts
            ? ["Des ventes n'ont pas de nombre de couverts : le total réel est plus élevé."]
            : [],
    }),
    ticket: chiffre({
      ...base,
      key: "ialtair.ticket_moyen",
      label: "Ticket moyen TTC par couvert",
      // Des couverts manquent : diviser tout le CA par une partie des clients gonflerait le ticket.
      value: vide || couverts === 0 || sansCouverts ? null : ttc.div(couverts).round().toFixed(),
      unit: "EUR_per_cover",
      formula: "CA TTC ÷ couverts",
      reliability: fiable,
      warnings: vide ? rien : sansCouverts ? ["Couverts incomplets : le ticket moyen par couvert serait faux."] : [],
    }),
    parSite,
    parJour,
    couvertsParJour,
    ttcParJour,
    jours,
    attendus,
  };
}

/** « Combien je fais un dimanche normal ? » : la moyenne de ces jours, sur la période dite ou les 8 dernières semaines. */
async function caHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }): Promise<Bloc> {
  const longue = d.periode && (cesJoursLa(d.texte) || daysInPeriod(d.periode.period) >= 28) ? d.periode : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period, rangs);
  const jours = [...v.parJour].sort((a, b) => b[1].compare(a[1]));
  const moyenne = jours.length
    ? Money.sum(jours.map(([, m]) => m))
        .div(jours.length)
        .round()
    : null;
  const jour = ([j, m]: [string, Money]) => `${nomJour(j)} ${frDate(j)}, ${formatEUR(m)} HT`;
  const figure = chiffre({
    key: "ialtair.ca_moyen_jour",
    label: "CA HT moyen par jour",
    value: moyenne ? moyenne.toFixed() : null,
    unit: "EUR",
    formula: "CA HT de ces jours ÷ nombre de jours de vente",
    sources: v.ca.sources,
    period: p.period,
    isDemo: d.isDemo,
    reliability: moyenne ? "high" : "none",
  });
  return blocChiffres("ca", d, p, {
    titre: `Chiffre d'affaires moyen ${dit}`,
    texte: moyenne
      ? `${formatEUR(moyenne)} HT en moyenne ${rangs.length > 1 ? "par jour " : ""}${dit}, sur ${pluriel(jours.length, "jour")} de vente.${longue ? ` En tout : ${formatEUR(Money.sum(jours.map(([, m]) => m)))} HT.` : ""}`
      : `Aucune vente ${dit} sur cette période.`,
    points: jours.length > 1 ? [`Le plus fort : ${jour(jours[0]!)}.`, `Le plus faible : ${jour(jours.at(-1)!)}.`] : [],
    chiffres: moyenne ? [{ figure }] : [],
    certitude: moyenne ? (jours.length < 3 ? "partielle" : "sure") : "absente",
    aSavoir: [
      ...(longue ? [] : ["Calculé sur les 8 dernières semaines entières."]),
      "Les jours sans vente importée ne comptent pas dans la moyenne.",
    ],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

const PAR_RAPPORT_A_L_AN =
  /(?<= |^)(?:par rapport|compare(?:e?s|e)?|que|qu) (?:\w+ ){0,3}(?:an dernier|annee derniere|an passe|annee passee)(?= |$)/;

/** « 71,6 % du total » ; rien si le total est nul. */
const partDe = (ht: Money, total: Money) =>
  total.isZero()
    ? "0 % du total"
    : `${ht.amount.div(total.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} % du total`;

/** « Quel restaurant marche le mieux ? », « par établissement » : la réponse se lit site par site. */
const parRestaurant = (d: Demande) =>
  d.sites.length > 1 && /(?<= |^)(?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/.test(d.texte);

/** « Lequel est le pire ? » après deux périodes : celle qui est demandée est nommée, avec les deux montants. */
function classement(d: Demande, p: PeriodeLue, ici: Figure, autre: Figure, unite: string): string {
  if (!d.classer || !d.contre || ici.value === null || autre.value === null) return "";
  const ecart = toDecimal(ici.value).comparedTo(toDecimal(autre.value));
  if (ecart === 0) return "Les deux sont à égalité. ";
  const nommee = (x: PeriodeLue) => (x.period.from === x.period.to ? x.dit : periodeTexte(x.period));
  const rangs = [
    { dit: nommee(p), f: ici },
    { dit: nommee(d.contre), f: autre },
  ];
  const [un, deux] = ecart > 0 === (d.classer === "haut") ? rangs : rangs.reverse();
  return `Le plus ${d.classer === "haut" ? "haut" : "bas"} : ${un!.dit}, ${valeur(un!.f)}${unite}, contre ${valeur(deux!.f)}${unite} pour ${deux!.dit}. `;
}

export const ca: Reponseur = async (d) => {
  const habituels = joursHabituels(d.texte);
  if (habituels) return caHabituel(d, habituels);
  const p = periodeDe(d, "ca");
  if (aVenir(d, p)) return prevision(d);
  const c = references(d, p);
  const [v, avant, an] = await Promise.all([ventes(d, p.period), ventes(d, c.avant), ventes(d, c.an)]);
  const dit = p.period.from === p.period.to ? p.dit : periodeTexte(p.period);
  const points = [
    evolution(v.ca, avant.ca, avecDates(minuscule(c.avantDit), c.avant)),
    // « Depuis l'ouverture » : sur plus d'un an, la même durée un an plus tôt recouvre la période et ne compare rien.
    nbJours(p.period) > 366 ? null : evolution(v.ca, an.ca, avecDates(minuscule(c.anDit), c.an)),
  ]
    .filter((x) => x !== null)
    .map((t) => `CA HT ${t}.`);
  // Comparaison demandée (« on fait plus que l'an dernier ? ») : elle est la réponse, donc dans la phrase principale.
  // « Meilleur que celui d'avant » : la période d'avant est déjà celle de la comparaison.
  const avantDemande =
    /(?<= |^)(?:que|qu) (?:celui|celle|le|la|ceux|l)? ?(?:mois |semaine |jour |annee )?(?:d avant|precedente?)(?= |$)/.test(
      d.texte,
    );
  // « Novembre par rapport à l'an dernier » : le même mois un an avant est la réponse.
  const anDemande = !d.contre && !avantDemande && PAR_RAPPORT_A_L_AN.test(d.texte);
  const [base, baseDite] = anDemande
    ? [an, avecDates(minuscule(c.anDit), c.an)]
    : [avant, avecDates(minuscule(c.avantDit), c.avant)];
  const verdict = (d.contre || avantDemande || anDemande) && !absent(v.ca) ? evolution(v.ca, base.ca, baseDite) : null;
  // L'écart en euros, seulement quand il se calcule sur des périodes finies de même nature.
  const euros =
    verdict && base.ca.value !== null && !p.enCours ? Money.of(v.ca.value!).sub(Money.of(base.ca.value)).round() : null;
  if (verdict) {
    // La comparaison dite dans la phrase n'est pas répétée dessous.
    const i = points.indexOf(`CA HT ${verdict}.`);
    if (i >= 0) points.splice(i, 1);
  }
  // « Combien on a fait hier ? », avant l'arrivée des ventes : le dernier jour reçu, avec sa date.
  const recu = absent(v.ca) ? dernieresVentes(d, p) : null;
  const duRecu = recu ? await ventes(d, { from: recu, to: recu }) : null;
  // D'où vient l'écart : plus de clients, ou des clients qui dépensent plus.
  const dc = figureChange(v.couverts, avant.couverts),
    dt = figureChange(v.ticket, avant.ticket);
  if (dc.text && dt.text)
    points.push(
      `D'où vient l'écart (${minuscule(c.avantDit)}) : couverts ${dc.text.replace(/^-/, "−")}, ticket moyen ${dt.text.replace(/^-/, "−")}.`,
    );
  const meilleur = [...v.parJour].sort((a, b) => b[1].compare(a[1]))[0];
  if (v.parJour.size >= 5 && meilleur)
    points.push(`Meilleure journée : ${nomJour(meilleur[0])} ${frDate(meilleur[0])}, ${formatEUR(meilleur[1])} HT.`);
  // « Le CA moyen par jour » : la moyenne est la réponse, le total vient après.
  const moyenne =
    /moyen/.test(d.texte) && /jour/.test(d.texte) && v.parJour.size > 1
      ? Money.sum([...v.parJour.values()])
          .div(v.parJour.size)
          .round()
      : null;
  // « Quel restaurant marche le mieux ? » : son nom est la réponse.
  const sites = parRestaurant(d)
    ? d.sites
        .map((s) => ({ nom: s.name, ht: v.parSite.get(s.id) }))
        .filter((x): x is { nom: string; ht: Money } => !!x.ht)
        .sort((a, b) => b.ht.compare(a.ht))
    : [];
  const premier =
    sites.length > 1
      ? `${sites[0]!.nom} vend le plus : ${formatEUR(sites[0]!.ht)} HT, soit ${partDe(sites[0]!.ht, Money.sum(sites.map((x) => x.ht)))}, contre ${formatEUR(sites[1]!.ht)} HT pour ${sites[1]!.nom}. En tout : `
      : "";
  const compare = (k: "ca" | "couverts" | "ticket"): Chiffre => ({
    figure: v[k],
    avant: avant[k],
    avantDit: c.avantDit,
    an: an[k],
    anDit: c.anDit,
  });
  return blocChiffres("ca", d, p, {
    texte: absent(v.ca)
      ? `Je n'ai aucune vente (${dit}) : je ne peux pas donner de chiffre d'affaires.${duRecu && !absent(duRecu.ca) ? ` Dernières ventes reçues : ${valeur(duRecu.ca)} HT, le ${nomJour(recu!)} ${frDate(recu!)}.` : ""}`
      : `${verdict ? classement(d, p, v.ca, avant.ca, " HT") : ""}${moyenne ? `${formatEUR(moyenne)} HT en moyenne par jour de vente (${v.parJour.size} jours). En tout : ` : premier}${valeur(v.ca)} HT, soit ${valeur(v.caTtc)} TTC (${dit}).${verdict ? ` C'est ${verdict}${euros && !euros.isZero() ? `, soit ${formatEUR(euros.isNegative() ? euros.negate() : euros)} HT de ${euros.isNegative() ? "moins" : "plus"}` : ""}.` : ""}`,
    points,
    chiffres: absent(v.ca) ? [] : [compare("ca"), compare("couverts"), compare("ticket")],
    certitude: absent(v.ca) ? "absente" : v.jours < v.attendus && v.jours < 0.6 * v.attendus ? "partielle" : "sure",
    aSavoir: [
      ...(!absent(v.ca) && v.jours < v.attendus
        ? [`Ventes trouvées sur ${v.jours} des ${v.attendus} jours : les autres sont fermés ou pas encore importés.`]
        : []),
      ...(absent(v.ca) ? ["Vérifiez que votre caisse est reliée et que les ventes de ces jours sont importées."] : []),
    ],
    ...(d.ids.length > 1 && !absent(v.ca) && d.ids.length <= 40
      ? {
          tableau: {
            titre: "Par établissement",
            colonnes: ["Établissement", "CA HT", "Avant"],
            nombres: [1, 2],
            lignes: d.sites
              .map((s) => ({ s, x: v.parSite.get(s.id) ?? null, y: avant.parSite.get(s.id) ?? null }))
              .sort((a, b) => (b.x ?? Money.zero()).compare(a.x ?? Money.zero()))
              .slice(0, LIGNES_MAX)
              .map(({ s, x, y }) => [
                s.name,
                x ? formatEUR(x) : "Donnée manquante",
                y ? formatEUR(y) : "Donnée manquante",
              ]),
            ...(d.sites.length > LIGNES_MAX ? { reste: `${d.sites.length - LIGNES_MAX} autres établissements.` } : {}),
          },
        }
      : {}),
    liens: [
      absent(v.ca) && hasPermission(d.ctx, "connect.view")
        ? { href: "/ventes/caisse", label: "Relier ma caisse" }
        : lienPeriode(d, "/ventes", "Voir les ventes", p),
    ],
  });
};

/** « Mon panier moyen le week-end » : la moyenne des 8 dernières semaines sur ces jours, et non le dernier week-end seul. */
async function ticketHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }): Promise<Bloc> {
  const longue = d.periode && (cesJoursLa(d.texte) || daysInPeriod(d.periode.period) >= 28) ? d.periode : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const [v, tout] = await Promise.all([ventes(d, p.period, rangs), ventes(d, p.period)]);
  const n = v.parJour.size;
  return blocChiffres("couverts", d, p, {
    titre: `Couverts et ticket moyen ${dit}`,
    texte: absent(v.couverts)
      ? "Je ne peux pas compter les couverts : des ventes ou des couverts manquent sur ces jours."
      : n && /(?<= |^)(?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte) && !/ticket|panier|depens/.test(d.texte)
        ? `${Math.round(Number(v.couverts.value) / n)} couverts en moyenne ${dit}.`
        : absent(v.ticket)
          ? "Je ne peux pas calculer ce ticket moyen : des ventes ou des couverts manquent sur ces jours."
          : `${valeur(v.ticket)} TTC par couvert en moyenne ${dit}, contre ${valeur(tout.ticket)} tous jours confondus.`,
    points: n && !absent(v.couverts) ? [`${valeur(v.couverts)} couverts servis en ${pluriel(n, "jour")}.`] : [],
    chiffres: absent(v.ticket) ? [] : [{ figure: v.ticket, avant: tout.ticket, avantDit: "Tous les jours" }],
    certitude: absent(v.ticket) ? "absente" : "sure",
    aSavoir: longue ? [] : ["Calculé sur les 8 dernières semaines entières."],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

const nomMois = (jour: string) => `${MOIS_FR[Number(jour.slice(5, 7)) - 1]} ${jour.slice(0, 4)}`;

/** Les mois touchés par une période, bornés à elle. */
function moisDe(p: PeriodeLue): Period[] {
  const out: Period[] = [];
  for (let from = p.period.from; from <= p.period.to;) {
    const fin = monthOf(from).to;
    out.push({ from, to: fin < p.period.to ? fin : p.period.to });
    from = addDaysIso(fin, 1);
  }
  return out;
}

/** « L'évolution du ticket moyen sur 6 mois » : une ligne par mois, et non un seul total. */
async function couvertsParMois(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const mois = moisDe(p).slice(-12);
  const xs = [];
  for (const m of mois) xs.push({ m, v: await ventes(d, m) });
  const connus = xs.filter((x) => !absent(x.v.ticket));
  const premier = connus[0],
    dernier = connus.at(-1);
  const e =
    premier && dernier && premier !== dernier
      ? evolution(dernier.v.ticket, premier.v.ticket, nomMois(premier.m.from))
      : null;
  return blocChiffres("couverts", d, p, {
    titre: "Ticket moyen, mois par mois",
    texte: dernier
      ? `${valeur(dernier.v.ticket)} TTC par couvert en ${nomMois(dernier.m.from)}${e ? `, ${e}` : ""}.`
      : "Votre caisse ne transmet pas les couverts sur ces mois : je ne peux pas suivre le ticket moyen.",
    chiffres: [],
    certitude: connus.length === xs.length ? "sure" : connus.length ? "partielle" : "absente",
    sources: xs.at(-1)!.v.ca.sources,
    tableau: {
      colonnes: ["Mois", "Couverts", "Ticket moyen TTC"],
      nombres: [1, 2],
      lignes: xs.map((x) => [nomMois(x.m.from), valeur(x.v.couverts), valeur(x.v.ticket)]),
    },
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

/** « Quel jour j'ai eu le plus de couverts ? » : la date record, puis la moyenne de chaque jour de la semaine. */
async function joursDeCouverts(d: Demande): Promise<Bloc | null> {
  const texte = d.texte.replace(/(?:jours?|par jour) (?:de |dans )?(?:la )?semaine/g, "jour");
  const p = lirePeriode(texte, d.today) ?? d.periode ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const comptes = [...v.couvertsParJour].filter((x): x is [string, number] => x[1] !== null && x[1] > 0);
  if (comptes.length < 2) return null;
  const pire = /(?<= |^)(?:pire|moins|faibles?|calmes?|mauvaise?|creux)(?= |$)/.test(texte);
  const jours = comptes.sort((a, b) => (pire ? a[1] - b[1] : b[1] - a[1]) || a[0].localeCompare(b[0]));
  const [date, record] = jours[0]!;
  const types = JOURS_FR.map((nom, i) => {
    const xs = jours.filter(([j]) => rangJour(j) === i).map(([, n]) => n);
    const total = xs.reduce((n, x) => n + x, 0);
    return {
      nom,
      n: xs.length,
      moyenne: xs.length ? toDecimal(total).div(xs.length).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber() : null,
    };
  });
  const connus = types
    .filter((t): t is typeof t & { moyenne: number } => t.moyenne !== null)
    .sort((a, b) => (pire ? a.moyenne - b.moyenne : b.moyenne - a.moyenne));
  // Moins de deux semaines : une moyenne par jour de la semaine ne reposerait que sur une seule date.
  const moyennes = comptes.length >= 14 && connus.length > 1;
  const manquants = v.couvertsParJour.size - comptes.length;
  return blocChiffres("couverts", d, p, {
    titre: "Couverts par jour",
    texte: `Votre journée avec le ${pire ? "moins" : "plus"} de couverts : ${nomJour(date)} ${frDate(date)}, ${pluriel(record, "couvert")}.${
      moyennes
        ? ` En moyenne, le ${connus[0]!.nom} est le jour le ${pire ? "plus calme" : "plus chargé"} (${pluriel(connus[0]!.moyenne, "couvert")}), le ${connus.at(-1)!.nom} le ${pire ? "plus chargé" : "plus calme"} (${connus.at(-1)!.moyenne}).`
        : ""
    }`,
    chiffres: [],
    certitude: manquants ? "partielle" : "sure",
    sources: v.couverts.sources,
    aSavoir: manquants
      ? [
          `${pluriel(manquants, "jour")} sans nombre de couverts complet : ${manquants > 1 ? "ils ne sont pas comptés" : "il n'est pas compté"}.`,
        ]
      : [],
    tableau: moyennes
      ? {
          colonnes: ["Jour", "Couverts en moyenne", "Jours comptés"],
          nombres: [1, 2],
          lignes: types.map((t) => [
            majuscule(t.nom),
            t.moyenne === null ? "Donnée manquante" : String(t.moyenne),
            String(t.n),
          ]),
        }
      : {
          colonnes: ["Jour", "Couverts"],
          nombres: [1],
          lignes: jours.slice(0, 7).map(([j, n]) => [`${nomJour(j)} ${frDate(j)}`, String(n)]),
        },
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

export const couverts: Reponseur = async (d) => {
  const enCouverts = demandeJoursDeCouverts(d.texte) ? await joursDeCouverts(d) : null;
  if (enCouverts) return enCouverts;
  const habituels = joursHabituels(d.texte);
  if (habituels) return ticketHabituel(d, habituels);
  const p = periodeDe(d, "couverts");
  if (/(?<= |^)(?:evolution|evolue\w*|par mois|mois par mois)(?= |$)/.test(d.texte) && moisDe(p).length > 1)
    return couvertsParMois(d, p);
  const c = references(d, p);
  const [v, avant, an] = await Promise.all([ventes(d, p.period), ventes(d, c.avant), ventes(d, c.an)]);
  const k = (x: "couverts" | "ticket"): Chiffre => ({
    figure: v[x],
    avant: avant[x],
    avantDit: c.avantDit,
    an: an[x],
    anDit: c.anDit,
  });
  // « Combien de clients par jour en moyenne ? » : la moyenne d'abord, le total ensuite.
  const parJour =
    /(?<= |^)(?:par jour|chaque jour|moyenne)(?= |$)/.test(d.texte) &&
    /(?<= |^)(?:clients?|couverts?|personnes?|monde)(?= |$)/.test(d.texte) &&
    !/(?<= |^)(?:ticket|panier|depens\w*)(?= |$)/.test(d.texte) &&
    v.parJour.size > 1 &&
    !absent(v.couverts)
      ? `${toDecimal(v.couverts.value!).div(v.parJour.size).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente en moyenne (${v.parJour.size} jours). En tout : `
      : "";
  let texte = `${parJour}${valeur(v.couverts)} couverts, ${valeur(v.ticket)} TTC par couvert.`;
  if (absent(v.couverts))
    texte = absent(v.ca)
      ? "Je n'ai aucune vente sur cette période."
      : "Votre caisse ne transmet pas les couverts : je ne peux pas calculer de ticket moyen par personne.";
  else if (absent(v.ticket))
    texte = `${valeur(v.couverts)} couverts au moins. Des couverts manquent : je ne donne pas de ticket moyen.`;
  const deux = (x: "couverts" | "ticket", nom: string) =>
    [evolution(v[x], avant[x], minuscule(c.avantDit)), evolution(v[x], an[x], minuscule(c.anDit))]
      .filter((t) => t !== null)
      .map((t) => `${nom} ${t}.`);
  // Comparaison demandée : elle est la réponse, donc dans la phrase principale.
  const verdict = d.contre && !absent(v.couverts) ? evolution(v.couverts, avant.couverts, minuscule(c.avantDit)) : null;
  // « Le ticket moyen par rapport à l'an dernier » : son écart, avant celui des couverts.
  const duTicket =
    d.contre && !absent(v.ticket) && /(?<= |^)(?:tickets?|paniers?)(?= |$)/.test(d.texte)
      ? evolution(v.ticket, avant.ticket, minuscule(c.avantDit))
      : null;
  if (duTicket) texte += ` Ticket moyen : ${duTicket}.`;
  if (verdict) texte = `${classement(d, p, v.couverts, avant.couverts, " couverts")}${texte} Couverts : ${verdict}.`;
  const sites =
    parRestaurant(d) && !absent(v.couverts)
      ? (
          await Promise.all(
            d.sites.map(async (s) => ({ nom: s.name, v: await ventes({ ...d, ids: [s.id] }, p.period) })),
          )
        ).sort((a, b) => Number(b.v.couverts.value ?? -1) - Number(a.v.couverts.value ?? -1))
      : [];
  // « Quel restaurant a le meilleur ticket moyen ? » : le premier au ticket, et non au nombre de couverts.
  const auTicket =
    /(?<= |^)(?:tickets?|paniers?)(?= |$)/.test(d.texte) && !/(?<= |^)couverts?(?= |$)/.test(d.texte)
      ? sites
          .filter((x) => !absent(x.v.ticket))
          .sort((a, b) => Money.of(b.v.ticket.value!).compare(Money.of(a.v.ticket.value!)))
      : [];
  if (auTicket.length > 1 && auTicket.length === sites.length)
    texte = `${auTicket[0]!.nom} a le meilleur ticket moyen : ${valeur(auTicket[0]!.v.ticket)} TTC, contre ${auTicket
      .slice(1)
      .map((x) => `${valeur(x.v.ticket)} pour ${x.nom}`)
      .join(" et ")}. En tout : ${texte}`;
  else if (sites.length && !absent(sites[0]!.v.couverts))
    texte = `${sites[0]!.nom} reçoit le plus de monde : ${valeur(sites[0]!.v.couverts)} couverts. En tout : ${texte}`;
  return blocChiffres("couverts", d, p, {
    ...(sites.length
      ? {
          tableau: {
            titre: "Par établissement",
            colonnes: ["Établissement", "Couverts", "Ticket moyen TTC"],
            nombres: [1, 2],
            lignes: sites.map((x) => [x.nom, valeur(x.v.couverts), valeur(x.v.ticket)]),
          },
        }
      : {}),
    texte,
    points: [
      ...deux("couverts", "Couverts").slice(verdict ? 1 : 0),
      ...(duTicket ? [] : deux("ticket", "Ticket moyen").slice(0, 1)),
    ],
    chiffres: [k("couverts"), k("ticket")],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
};

const metriques = (d: Demande, period: Period) => getSalesMetrics(d.ctx, d.ids, period);

/** « Les ventes de décembre jour par jour » : une ligne par date de vente. */
async function ventesParDate(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "ventes_detail");
  const v = await ventes(d, p.period);
  const jours = [...v.parJour].sort(([a], [b]) => a.localeCompare(b));
  return blocChiffres("ventes_detail", d, p, {
    titre: "Ventes jour par jour",
    texte: jours.length
      ? `${jours.length > 1 ? `${jours.length} jours` : "1 jour"} de vente, ${valeur(v.ca)} HT en tout.`
      : "Aucune vente sur cette période.",
    chiffres: [],
    certitude: jours.length ? "sure" : "absente",
    sources: v.ca.sources,
    ...(jours.length
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT"],
            nombres: [1],
            lignes: jours
              .slice(0, 62)
              .map(([j, m]) => [`${nomJour(j)} ${j.split("-").reverse().join("/")}`, formatEUR(m)]),
            ...(jours.length > 62 ? { reste: `${jours.length - 62} autres jours.` } : {}),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel est mon meilleur mois ? » : chaque mois de l'année demandée, le mois en cours à part car il n'est pas fini. */
async function ventesParMois(d: Demande): Promise<Bloc> {
  const annee = d.periode && d.periode.nature === "annee" ? d.periode : lirePeriode("cette annee", d.today)!;
  const v = await ventes(d, annee.period);
  const par = new Map<string, Money[]>();
  for (const [j, m] of v.parJour) par.set(j.slice(0, 7), [...(par.get(j.slice(0, 7)) ?? []), m]);
  const enCours = d.today.slice(0, 7);
  const mois = [...par].map(([m, xs]) => ({ m, total: Money.sum(xs) })).sort((a, b) => a.m.localeCompare(b.m));
  const nom = (m: string) => nomMois(`${m}-01`);
  // Caisse reliée en cours de mois : ce mois-là n'a que quelques jours, il n'est pas « le plus faible » (C19-107).
  const premierJour = [...v.parJour.keys()].sort()[0];
  const debut =
    premierJour && Number(premierJour.slice(8)) > 7
      ? (await ventes(d, { from: addDaysIso(premierJour, -60), to: addDaysIso(premierJour, -1) })).jours
        ? null
        : premierJour
      : null;
  // « Le CA moyen par mois » : la moyenne des mois terminés est la réponse, le classement vient après.
  const complets = mois.filter((x) => x.m !== enCours && x.m !== debut?.slice(0, 7));
  const moyenne =
    /moyen|mensuel/.test(d.texte) && complets.length > 1
      ? `${formatEUR(
          Money.sum(complets.map((x) => x.total))
            .div(complets.length)
            .round(),
        )} HT en moyenne par mois, sur ${complets.length} mois terminés. `
      : "";
  const finis = [...complets].sort((a, b) => b.total.compare(a.total));
  const premier = finis[0],
    dernier = finis.at(-1);
  return blocChiffres("ventes_detail", d, annee, {
    titre: "Ventes par mois",
    texte:
      premier && dernier && finis.length > 1
        ? `${moyenne}Votre meilleur mois est ${nom(premier.m)} (${formatEUR(premier.total)} HT), le plus faible ${nom(dernier.m)} (${formatEUR(dernier.total)} HT).`
        : "Il n'y a pas assez de mois terminés pour les comparer.",
    chiffres: [],
    certitude: finis.length > 1 ? "sure" : "absente",
    sources: v.ca.sources,
    ...(mois.length
      ? {
          tableau: {
            colonnes: ["Mois", "CA HT"],
            nombres: [1],
            lignes: mois.map((x) => [`${nom(x.m)}${x.m === enCours ? " (en cours)" : ""}`, formatEUR(x.total)]),
          },
        }
      : {}),
    aSavoir: [
      ...(par.has(enCours) ? ["Le mois en cours n'est pas fini : il n'est pas classé."] : []),
      ...(debut && debut.slice(0, 7) !== enCours
        ? [`Vos ventes commencent le ${frDate(debut)} : ce premier mois incomplet n'est pas classé.`]
        : []),
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", annee)],
  });
}

/** « Ma meilleure journée de l'année » : les dates de vente classées. */
async function record(d: Demande): Promise<Bloc> {
  const p = d.periode ?? lirePeriode("cette annee", d.today)!;
  const v = await ventes(d, p.period);
  const pire = /(?<= |^)(?:pire|faible|basse?|mauvaise?|moins bonne?)(?= |$)/.test(d.texte);
  const jours = [...v.parJour].sort(
    (a, b) => (pire ? a[1].compare(b[1]) : b[1].compare(a[1])) || a[0].localeCompare(b[0]),
  );
  const jour = (j: string) => `${nomJour(j)} ${frDate(j)}`;
  return blocChiffres("ventes_detail", d, p, {
    titre: pire ? "Journées les plus faibles" : "Meilleures journées",
    texte: jours[0]
      ? `Votre ${pire ? "journée la plus faible" : "meilleure journée"} : ${jour(jours[0][0])}, ${formatEUR(jours[0][1])} HT.`
      : "Aucune vente sur cette période.",
    chiffres: [],
    certitude: jours.length ? "sure" : "absente",
    sources: v.ca.sources,
    ...(jours.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT"],
            nombres: [1],
            lignes: jours.slice(0, 5).map(([j, m]) => [jour(j), formatEUR(m)]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel est le meilleur créneau du samedi ? » : les 8 derniers samedis, et non le dernier seul. */
async function servicesDuJour(d: Demande, { dit, rang }: { dit: string; rang: number }): Promise<Bloc> {
  const p = lirePeriode("8 dernieres semaines", d.today)!;
  const nom = /heure|pointe/.test(d.texte) ? "heure" : "service";
  const v = await ventes(d, p.period);
  const dates = [...v.parJour.keys()].filter((j) => rangJour(j) === rang);
  const lus = await Promise.all(dates.map((j) => metriques(d, { from: j, to: j })));
  const par = new Map<string, Money>();
  for (const m of lus)
    for (const r of (nom === "heure" ? m.byHour : m.byService).rows)
      if (r.ht.value !== null) par.set(r.label, (par.get(r.label) ?? Money.zero()).add(Money.of(r.ht.value)));
  const total = Money.sum([...par.values()]);
  const connus = [...par].filter(([l]) => l !== NOT_PROVIDED && l !== UNCLASSIFIED);
  const creux = /(?<= |^)(?:creu(?:x|se)s?|calmes?|faibles?|pires?|moins)(?= |$)/.test(d.texte);
  const rangees = connus
    .filter(([, m]) => m.amount.gt(0))
    .sort((a, b) => (creux ? a[1].compare(b[1]) : b[1].compare(a[1])));
  const tete = rangees[0];
  const complet =
    !total.isZero() &&
    Money.sum(connus.map(([, m]) => m))
      .amount.div(total.amount)
      .gte("0.9");
  const moyenne = (m: Money) => formatEUR(m.div(dates.length).round());
  return blocChiffres("ventes_detail", d, p, {
    titre: `Ventes par ${nom} ${dit}`,
    texte: tete
      ? `${complet ? "Le" : "Parmi les ventes dont ce détail est connu, le"} plus ${creux ? "faible" : "fort"} ${dit} est « ${tete[0]} » : ${moyenne(tete[1])} HT en moyenne, sur ${pluriel(dates.length, "jour")}.`
      : `Vos ventes importées ne donnent pas le détail par ${nom} ${dit}.`,
    chiffres: [],
    certitude: tete ? (complet ? "sure" : "partielle") : "absente",
    sources: v.ca.sources,
    ...(rangees.length
      ? {
          tableau: {
            colonnes: [nom === "heure" ? "Heure" : "Service", "CA HT moyen", "Part"],
            nombres: [1, 2],
            lignes: [...par]
              .sort((a, b) => b[1].compare(a[1]))
              .slice(0, 12)
              .map(([l, m]) => [l, moyenne(m), pct1(m.amount.div(total.amount).times(100))]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

export const ventesDetail: Reponseur = async (d) => {
  if (demandeRecord(d.texte)) return record(d);
  if (demandeParDate(d.texte)) return ventesParDate(d);
  if (/(?<= |^)combien de jours (?:\w+ ){0,4}(?:ouverte?s?|fermee?s?|travaille|vendu)(?= |$)/.test(d.texte)) {
    const p = periodeDe(d, "ca");
    const v = await ventes(d, p.period);
    return blocChiffres("ventes_detail", d, p, {
      titre: "Jours avec des ventes",
      texte: v.parJour.size
        ? `${pluriel(v.parJour.size, "jour")} avec des ventes, sur ${pluriel(nbJours(p.period), "jour")}.`
        : "Aucune vente n'est connue sur cette période.",
      chiffres: [],
      certitude: v.parJour.size ? "sure" : "absente",
      sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"],
      aSavoir: ["Un jour ouvert sans vente importée n'est pas compté."],
      liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
    });
  }
  // « Le meilleur jour de la semaine » parle d'un jour type, pas de la semaine en cours : 8 semaines entières.
  const parJour =
    /(?<!tou)jours?|(?<= |^)(?:ouvr\w+|ferm\w+)(?= |$)/.test(d.texte) && !/(?:hier|aujourd|heure)/.test(d.texte);
  if (parJour || deuxJours(d.texte)) {
    const texte = d.texte.replace(/(?:jours?|par jour) (?:de |dans )?la semaine/g, "jour");
    // « Le lundi vaut-il le coup d'ouvrir ? » : tous les lundis, et non celui de cette semaine.
    const ouvrir = /(?<= |^)(?:ouvr\w+|ferm\w+)(?= |$)/.test(d.texte);
    const nomme = ouvrir ? JOURS_FR.find((j) => new RegExp(`(?<= |^)${j}s?(?= |$)`).test(d.texte)) : undefined;
    const p =
      (nomme || deuxJours(d.texte) ? null : lirePeriode(texte, d.today)) ??
      lirePeriode("8 dernieres semaines", d.today)!;
    const v = await ventes(d, p.period);
    const sommes = JOURS_FR.map((nom, i) => {
      const xs = [...v.parJour].filter(([j]) => rangJour(j) === i).map(([, m]) => m);
      return { nom, n: xs.length, moyenne: xs.length ? Money.sum(xs).div(xs.length).round() : null };
    });
    const connus = sommes.filter((s) => s.moyenne).sort((a, b) => b.moyenne!.compare(a.moyenne!));
    const dit = nomme ? connus.findIndex((s) => s.nom === nomme) : -1;
    const types = nomme && dit >= 0 ? await joursTypes(d, p) : null;
    const jour = types?.jours.find((x) => x.nom === nomme) ?? null;
    const premier = connus[0],
      dernier = connus.at(-1);
    // « Le samedi mieux que le vendredi ? » : ces deux jours-là, le plus fort d'abord.
    const cites = deuxJours(d.texte)
      ? connus.filter((s) => new RegExp(`(?<= |^)${s.nom}s?(?= |$)`).test(d.texte)).slice(0, 2)
      : [];
    return blocChiffres("ventes_detail", d, p, {
      titre: "Ventes par jour de la semaine",
      texte:
        cites.length === 2
          ? `Le ${cites[0]!.nom} fait mieux : ${formatEUR(cites[0]!.moyenne!)} HT en moyenne, contre ${formatEUR(cites[1]!.moyenne!)} HT le ${cites[1]!.nom}.`
          : nomme
            ? dit < 0
              ? `Aucune vente le ${nomme} sur ces semaines : je ne peux pas juger ce jour.`
              : `Le ${nomme}, vous faites ${formatEUR(connus[dit]!.moyenne!)} HT en moyenne : c'est votre jour n° ${dit + 1} sur ${connus.length}.${
                  !jour
                    ? ""
                    : jour.reste.isNegative()
                      ? ` Les marchandises (${formatEUR(jour.marchandises)}) et l'équipe (${formatEUR(jour.equipe)}) coûtent ${formatEUR(jour.reste.negate())} de plus que les ventes : ce jour vous fait perdre de l'argent.`
                      : ` Une fois payées les marchandises (${formatEUR(jour.marchandises)}) et l'équipe (${formatEUR(jour.equipe)}), il reste ${formatEUR(jour.reste)} pour le loyer et les autres charges, que vous payez même fermé.${types!.incomplet ? " Attention : des achats manquent sans doute, le vrai reste est plus bas." : ""}`
                }`
            : premier && dernier && connus.length > 1
              ? `Votre meilleur jour est le ${premier.nom} (${formatEUR(premier.moyenne!)} HT en moyenne), le plus calme le ${dernier.nom} (${formatEUR(dernier.moyenne!)} HT).`
              : "Il n'y a pas assez de jours de vente pour comparer les jours de la semaine.",
      chiffres: [],
      certitude: nomme && dit < 0 ? "absente" : connus.length > 1 ? (ouvrir ? "partielle" : "sure") : "absente",
      sources: jour ? types!.sources : v.ca.sources,
      ...(ouvrir
        ? {
            aSavoir: [
              jour
                ? "Un salarié payé au mois reste payé si vous fermez : son coût ne disparaît que si ses heures sont déplacées."
                : "Ce sont les ventes, pas le bénéfice. Fermer un jour enlève ses achats et ses heures, mais pas le loyer ni les charges fixes.",
            ],
          }
        : {}),
      tableau: {
        colonnes: ["Jour", "CA HT moyen", "Jours comptés"],
        nombres: [1, 2],
        lignes: sommes.map((s) => [majuscule(s.nom), s.moyenne ? formatEUR(s.moyenne) : "Aucune vente", String(s.n)]),
      },
      liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
    });
  }
  if (
    /(?<= |^)(?:(?:quel|meilleur|pire|par|chaque) mois|mensuel(?:le)?|(?:toujours|souvent|d habitude|un mois) (?:\w+ )?(?:calme|creux|faible|mort|bon|fort|charge))(?= |$)/.test(
      d.texte,
    )
  )
    return ventesParMois(d);
  // « On a le plus de monde » est un présent : « a » n'y dit pas le passé.
  const habituels = /heure|pointe|service|midi .*soir|soir .*midi/.test(d.texte)
    ? joursPresents(d.texte.replace(/(?<= |^)(?:on a|y a|j ai|a quelles?)(?= |$)/g, ""))
    : null;
  if (habituels?.rangs.length === 1) return servicesDuJour(d, { dit: habituels.dit, rang: habituels.rangs[0]! });
  const p = periodeDe(d, "ventes_detail");
  const m = await metriques(d, p.period);
  const choix = /heure|pointe/.test(d.texte)
    ? { b: m.byHour, nom: "heure" }
    : /canal|canaux|emporter|sur place|livraison|uber|deliveroo/.test(d.texte)
      ? { b: m.byChannel, nom: "canal" }
      : /categorie/.test(d.texte)
        ? { b: m.byCategory, nom: "catégorie" }
        : /famille/.test(d.texte)
          ? { b: m.byFamily, nom: "famille" }
          : { b: m.byService, nom: "service" };
  const rows = choix.b.rows.filter((r) => r.ht.value !== null);
  // « Non renseigné » n'est pas un service : il ne peut pas être « le plus fort ».
  const connues = rows.filter((r) => r.label !== NOT_PROVIDED && r.label !== UNCLASSIFIED);
  // « Mes heures creuses » : la plus faible, et non la plus forte.
  const creux =
    (choix.nom === "heure" || choix.nom === "service") &&
    /(?<= |^)(?:creu(?:x|se)s?|calmes?|faibles?|mortes?|vides?|pires?|moins)(?= |$)/.test(d.texte);
  const classees = [...connues].sort((a, b) => toDecimal(b.ht.value!).comparedTo(toDecimal(a.ht.value!)));
  const tete = creux ? classees.findLast((r) => toDecimal(r.ht.value!).gt(0)) : classees[0];
  const rang = creux ? "faible" : "fort";
  // Un canal nommé (« à emporter ») reçoit son montant, pas celui du canal le plus fort.
  const canal = choix.nom === "canal" ? canalDemande(d.texte) : null;
  const duCanal = canal ? connues.find((r) => canal.libelle.test(normaliser(r.label))) : undefined;
  // « Le soir par rapport au midi » : les deux montants, et non le plus fort.
  const [midi, soir] = ["midi", "soir"].map((n) => connues.find((r) => normaliser(r.label) === n));
  const deux =
    choix.nom === "service" && /midi/.test(d.texte) && /soir/.test(d.texte) && midi && soir ? { midi, soir } : null;
  const couvre = choix.b.coverage.value === null ? new D(0) : toDecimal(choix.b.coverage.value);
  return blocChiffres("ventes_detail", d, p, {
    titre: `Ventes par ${choix.nom}`,
    texte: canal
      ? duCanal
        ? `${duCanal.label} : ${valeur(duCanal.ht)} HT, soit ${valeur(duCanal.sharePct)} du CA.`
        : `Aucune vente « ${canal.dit} » n'est connue sur cette période.`
      : deux
        ? `Midi : ${valeur(deux.midi.ht)} HT. Soir : ${valeur(deux.soir.ht)} HT.${couvre.gte(90) ? "" : " Une partie des ventes n'a pas cette information."}`
        : tete
          ? couvre.gte(90)
            ? `Le plus ${rang} : ${tete.label}, ${valeur(tete.ht)} HT, soit ${valeur(tete.sharePct)} du CA.`
            : `Parmi les ventes dont ce détail est connu, le plus ${rang} est « ${tete.label} » : ${valeur(tete.ht)} HT. Les autres ventes n'ont pas cette information.`
          : `Vos ventes importées ne donnent pas le détail par ${choix.nom}.`,
    chiffres: [],
    certitude: canal && !duCanal ? "absente" : tete ? (couvre.gte(90) ? "sure" : "partielle") : "absente",
    sources: tete ? tete.ht.sources : [],
    ...(rows.length
      ? {
          tableau: {
            colonnes: [choix.nom.charAt(0).toUpperCase() + choix.nom.slice(1), "CA HT", "Part"],
            nombres: [1, 2],
            lignes: rows.slice(0, 12).map((r) => [r.label, valeur(r.ht), valeur(r.sharePct)]),
          },
        }
      : {}),
    aSavoir: choix.b.coverage.warnings.slice(0, 2),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
};

export const meilleuresVentes: Reponseur = async (d) => {
  const p = periodeDe(d, "meilleures_ventes");
  const m = await metriques(d, p.period);
  const moins =
    /le moins|moins vendu|(?:vend|march|part|sort|plai|plais)(?:e|t|ent)? (?:pas|plus(?= |$)(?! vendu)|mal|peu)|flop|pires?/.test(
      d.texte,
    );
  const n = Math.min(20, Math.max(3, Number(/(?:top|flop) (\d+)/.exec(d.texte)?.[1] ?? 5)));
  const enQuantite = !moins && /(?<= |^)(?:quantites?|nombre|unites?|volume)(?= |$)/.test(d.texte);
  // Des ventes sans nom de produit manquent au classement : la part et le restaurant sont dits (CA15-31).
  const nomme = m.topProducts.coverage.value;
  const incomplet = nomme !== null && toDecimal(nomme).lt(90);
  const sansNom = incomplet
    ? (
        await Promise.all(
          d.sites.map(async (s) => {
            const xs = await salesGrouped(d.ctx, [s.id], p.period, "article");
            return xs.length && xs.every((x) => !x.nom) ? [s.name] : [];
          }),
        )
      ).flat()
    : [];
  // La fin de la liste se lit sur tous les produits : la page Ventes n'en garde que les vingt premiers.
  const liste = moins
    ? (await moinsVendus(d, p.period, n)).map((x) => [x.nom, x.quantite, x.ht, x.part])
    : m.topProducts.rows
        .filter((r) => r.ht.value !== null)
        .sort((a, b) =>
          enQuantite ? toDecimal(b.quantity?.value ?? "0").comparedTo(toDecimal(a.quantity?.value ?? "0")) : 0,
        )
        .slice(0, n)
        .map((r) => [r.label, r.quantity ? valeur(r.quantity) : "—", valeur(r.ht), valeur(r.sharePct)]);
  return blocChiffres("meilleures_ventes", d, p, {
    titre: moins ? "Produits les moins vendus" : "Produits les plus vendus",
    texte: liste.length
      ? `${moins ? "En bas de la liste" : "En tête"} : ${liste[0]![0]}, ${enQuantite ? `${liste[0]![1]} vendus` : `${liste[0]![2]} HT`}.${incomplet ? ` Attention : ${nombreFr(toDecimal("100").minus(nomme))} % des ventes n'ont pas de nom de produit${sansNom.length ? ` (${sansNom.join(", ")})` : ""}.` : ""}`
      : "Aucun produit vendu n'est connu sur cette période.",
    chiffres: [],
    certitude: !liste.length ? "absente" : incomplet ? "partielle" : "sure",
    sources: m.topProducts.rows[0]?.ht.sources ?? [],
    ...(liste.length
      ? { tableau: { colonnes: ["Produit", "Quantité", "CA HT", "Part"], nombres: [1, 2, 3], lignes: liste } }
      : {}),
    aSavoir: [enQuantite ? "Classement par quantité vendue." : "Classement par chiffre d'affaires HT."],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
};

/** « La TVA à reverser », « à mettre de côté » : ce qui sort de la banque, et non la TVA encaissée sur les ventes. */
const demandeTvaDue = (texte: string) =>
  /(?<= |^)(?:pay(?:e|er|e?rai|ons)|paie|revers\w*|dois|doit|devons|dus?|due|devoir|cote|declarer?)(?= |$)/.test(texte);

/**
 * C19-162 : la TVA à payer estimée par la page Trésorerie (ventes moins achats, régime renseigné). La période nommée
 * d'abord ; sans période, la prochaine échéance. Un établissement sans estimation : aucun total, chacun est nommé.
 */
async function tvaDue(d: Demande, p: PeriodeLue) {
  const lus = await Promise.all(
    d.sites.map(async (s) => {
      const { settings, vat } = await cashPosition(d.ctx, s.id, d.today, 90);
      const v = vat.find((x) =>
        p.parDefaut
          ? x.dueDate >= d.today
          : x.dueDate >= d.today &&
            ((x.period.from <= p.entiere.from && x.period.to >= p.entiere.to) ||
              (x.period.from >= p.entiere.from && x.period.to <= p.entiere.to)),
      );
      return { s, regle: !!settings.vatRegime, v: v?.net ? { ...v, net: Money.of(v.net) } : null };
    }),
  );
  const connus = lus.flatMap(({ s, v }) => (v ? [{ s, v }] : []));
  const premier = connus[0]?.v;
  const ensemble =
    premier &&
    connus.length === lus.length &&
    connus.every(
      ({ v }) =>
        v.dueDate === premier.dueDate && v.period.from === premier.period.from && v.period.to === premier.period.to,
    );
  return {
    sansRegime: lus.filter((x) => !x.regle).map((x) => x.s.name),
    connus,
    total: ensemble ? { ...premier, net: Money.sum(connus.map(({ v }) => v.net)) } : null,
  };
}
const phraseTva = (v: { net: Money; dueDate: string; period: Period }) =>
  v.net.isNegative()
    ? `environ ${formatEUR(v.net.negate())} de TVA en votre faveur (${periodeTexte(v.period)})`
    : `environ ${formatEUR(v.net)} de TVA à payer le ${frDate(v.dueDate)} (${periodeTexte(v.period)})`;

/** Un mois sans année, où la TVA se paie. */
const TVA_DU_MOIS =
  /(?<= |^)tva (?:\w+ ){0,4}?(?:payer|verser|regler|declarer|reverser) (?:en |pour |au mois d(?:e )?)(?!.*(?:20\d\d|dernier|passe))/;

export const tva: Reponseur = async (d) => {
  const lue = periodeDe(d, "tva");
  // « TVA à payer en janvier », demandée en décembre : le mois de janvier qui vient, et non le dernier passé (CA15-51).
  const prochain =
    lue.nature === "mois" && TVA_DU_MOIS.test(d.texte) && addDaysIso(lue.entiere.to, 180) < d.today
      ? lirePeriode(normaliser(nomMois(addDaysIso(lue.entiere.from, 367))), d.today)
      : null;
  const voulue: typeof lue = prochain ? { ...prochain, parDefaut: false } : lue;
  // « La TVA que je vais payer en janvier » : celle des ventes du mois d'avant, quand la déclaration est mensuelle.
  const deja =
    aVenir(d, voulue) && voulue.nature === "mois"
      ? lirePeriode(normaliser(nomMois(addDaysIso(voulue.entiere.from, -1))), d.today)
      : null;
  const p = deja && !aVenir(d, deja) ? deja : voulue;
  const [m, due] = await Promise.all([
    metriques(d, p.period),
    demandeTvaDue(d.texte) && hasPermission(d.ctx, "bank.view") ? tvaDue(d, p) : null,
  ]);
  const aPayerTva = due?.total ? `${majuscule(phraseTva(due.total))}, estimation. ` : "";
  return blocChiffres("tva", d, p, {
    ...(due?.connus.length ? { titre: "TVA à payer, estimation" } : {}),
    points: due && !due.total ? due.connus.map(({ s, v }) => `${s.name} : ${phraseTva(v)}, estimation.`) : [],
    texte: absent(m.vatCollected)
      ? aPayerTva || "Aucune vente importée sur cette période : pas de TVA à calculer."
      : `${aPayerTva || (due || demandeTvaDue(d.texte) ? "La TVA à payer n'est pas connue ici. " : "")}${valeur(m.vatCollected)} de TVA encaissée sur vos ventes${due?.total && p.enCours && p === voulue ? " jusqu'à hier" : ""}${p === voulue ? "" : ` (${periodeTexte(p.period)}), celles que vous déclarez le mois suivant si votre déclaration est mensuelle`}.`,
    chiffres: [
      ...(due?.total
        ? [
            {
              figure: chiffre({
                key: "ialtair.tva_a_payer",
                label: due.total.net.isNegative() ? "TVA en votre faveur, estimation" : "TVA à payer, estimation",
                value: (due.total.net.isNegative() ? due.total.net.negate() : due.total.net).toFixed(),
                unit: "EUR",
                formula:
                  "TVA collectée (ventes de caisse + factures clients) − TVA déductible (factures fournisseurs) de la période, prolongée si elle est en cours",
                sources: ["Ventes de caisse", "Factures fournisseurs", "Pennylane, s'il est relié"],
                period: due.total.period,
                status: "estimated",
                reliability: "low",
                isDemo: d.isDemo,
              }),
            },
          ]
        : []),
      ...(absent(m.vatCollected) ? [] : [{ figure: m.vatCollected }]),
    ],
    // La TVA à payer demandée, mais seule celle des ventes connue : la réponse n'est pas celle attendue.
    certitude:
      absent(m.vatCollected) && !due?.connus.length ? "absente" : due || demandeTvaDue(d.texte) ? "partielle" : "sure",
    ...(m.vatByRate.length
      ? {
          tableau: {
            colonnes: ["Taux", "Ventes HT", "TVA"],
            nombres: [1, 2],
            lignes: m.vatByRate.map((r) => [r.label, valeur(r.ht), valeur(r.vat)]),
          },
        }
      : {}),
    aSavoir: [
      ...(due?.connus.length
        ? [
            "TVA à payer : celle des ventes moins celle des achats connus. La déclaration officielle se fait dans Pennylane ou avec votre expert-comptable.",
            ...new Set(
              due.connus.flatMap(({ s, v }) => v.warnings.map((w) => (d.sites.length > 1 ? `${s.name} : ${w}` : w))),
            ),
          ]
        : [
            "C'est la TVA des ventes seulement. La TVA à déclarer retire celle de vos achats : elle se lit dans Pennylane, votre comptabilité officielle.",
          ]),
      ...(due?.sansRegime.length
        ? [
            `Pour estimer la TVA à payer, renseignez le régime et le jour d'échéance dans les réglages de Trésorerie (${due.sansRegime.join(", ")}).`,
          ]
        : []),
    ],
    liens: [
      ...(due ? [lienSite(d, "/banque", "Voir la trésorerie")] : []),
      lienPeriode(d, "/ventes", "Voir les ventes", p),
    ],
  });
};

export const paiements: Reponseur = async (d) => {
  const p = periodeDe(d, "paiements");
  const m = await metriques(d, p.period);
  const rows = m.paymentSplit.filter((r) => r.ttc.value !== null);
  const connu = rows.length > 0 && m.paymentCoverage.value !== null;
  const tete = [...rows].sort((a, b) => toDecimal(b.ttc.value!).comparedTo(toDecimal(a.ttc.value!)))[0];
  // Un moyen nommé reçoit son montant, pas celui du moyen le plus utilisé.
  const voulu = paiementDemande(d.texte);
  const trouves = voulu ? rows.filter((r) => voulu.libelle.test(normaliser(r.method))) : [];
  const mixte = voulu ? rows.find((r) => /mixte/.test(normaliser(r.method))) : undefined;
  const montant = Money.sum(trouves.map((r) => Money.of(r.ttc.value!)));
  return blocChiffres("paiements", d, p, {
    texte:
      connu && voulu
        ? trouves.length
          ? `${formatEUR(montant)} TTC en ${voulu.dit}${trouves.length === 1 && !absent(trouves[0]!.sharePct) ? `, soit ${valeur(trouves[0]!.sharePct)} des encaissements` : ""}.`
          : `Aucun encaissement en ${voulu.dit} n'est connu sur cette période.`
        : connu && tete
          ? `Moyen le plus utilisé : ${tete.method}, ${valeur(tete.ttc)} TTC${absent(tete.sharePct) ? "" : ` (${valeur(tete.sharePct)})`}.`
          : "Vos ventes importées ne disent pas comment les clients ont payé.",
    chiffres: [],
    certitude: !connu || (voulu && !trouves.length) ? "absente" : mixte ? "partielle" : "sure",
    ...(mixte
      ? {
          aSavoir: [
            `${valeur(mixte.ttc)} sont notés « ${mixte.method} » par la caisse : la part en ${voulu!.dit} n'y est pas connue.`,
          ],
        }
      : {}),
    sources: tete?.ttc.sources ?? [],
    ...(connu
      ? {
          tableau: {
            colonnes: ["Paiement", "Montant TTC", "Part"],
            nombres: [1, 2],
            lignes: rows.map((r) => [r.method, valeur(r.ttc), valeur(r.sharePct)]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
};

/* ───────── Coûts et résultat ───────── */

type Cle = {
  [K in keyof OperatingResult]-?: OperatingResult[K] extends Figure ? K : never;
}[keyof OperatingResult];

async function resultats(d: Demande, p: PeriodeLue) {
  const lues = references(d, p);
  // « Par rapport à l'an dernier » : la comparaison demandée passe devant celle de la période d'avant (C19-184).
  // Une période en cours se compare à la même durée : les dates le disent, « l'année 2025 » seule laisserait croire l'année entière.
  const c =
    !d.contre && PAR_RAPPORT_A_L_AN.test(d.texte)
      ? { avant: lues.an, avantDit: majuscule(lues.anDit), an: lues.avant, anDit: minuscule(lues.avantDit) }
      : d.contre && p.enCours
        ? { ...lues, avantDit: avecDates(lues.avantDit, lues.avant) }
        : lues;
  // Nourriture et boissons sur leur propre CA, comme les pages vers lesquelles la réponse envoie (C19-099).
  const parFamille = async (q: PeriodeLue["period"]) =>
    withSideRatios(d.ctx, d.ids, q, await getOperatingResult(d.ctx, d.ids, q));
  const [r, avant, an] = await Promise.all([parFamille(p.period), parFamille(c.avant), parFamille(c.an)]);
  const k = (cle: Cle, baisseBonne = false): Chiffre => ({
    figure: r[cle],
    avant: avant[cle],
    avantDit: c.avantDit,
    an: an[cle],
    anDit: c.anDit,
    baisseBonne,
  });
  return { r, avant, an, c, k };
}

/** « au-dessus du repère » : le repère est celui de l'établissement s'il existe, sinon l'usage de la restauration. */
function repere(f: Figure, seuil: D, nom: string): string | null {
  if (f.value === null) return null;
  const ecart = toDecimal(f.value).minus(seuil);
  const s = `${seuil.toString().replace(".", ",")} %`;
  if (ecart.abs().lt("0.5")) return `Vous êtes au niveau du repère de ${s} (${nom}).`;
  return `${pct1(ecart.abs()).replace(" %", ecart.abs().gte(2) ? " points" : " point")} ${ecart.isPositive() ? "au-dessus" : "en dessous"} du repère de ${s} (${nom}).`;
}
const USAGE = "usage courant en restauration, pas une norme";

/** Deux périodes ne se comparent que si leurs achats sont complets : sinon « +69 % de marge » ne mesure qu'un oubli de saisie. */
const comparable = (r: OperatingResult, avant: OperatingResult) => !achatsIncomplets(r) && !achatsIncomplets(avant);
/** Des charges ou des factures d'achat manquent : tout chiffre qui en dépend est trop beau, et la réponse le dit. */
const manque = (r: OperatingResult) => [
  ...(r.missingCategories.length
    ? [
        "Des charges manquent encore sur la période (salaires, loyer, factures…) : le résultat réel sera plus bas. Le détail est dans la page Résultat.",
      ]
    : []),
  ...(achatsIncomplets(r) ? [ACHATS_INCOMPLETS] : []),
  ...[sansFacture(r)].filter((x) => x !== null),
];
const douteux = (r: OperatingResult) =>
  r.missingCategories.length > 0 || achatsIncomplets(r) || sansFacture(r) !== null;

/**
 * « Bénéfice prévu ce mois-ci ? » : le montant à ce jour n'est pas la fin du mois, et la réponse commence par le dire (C19-155).
 * De même pour « quel sera », « à la fin de l'année », « je vais finir le mois » (C19-168).
 */
const PLUS_TARD =
  /(?<= |^)(?:(?<!etait |etaient |avait )(?:prevue?s?|attendue?s?|previsions?|previsionnel(?:le)?s?)|sera|seront|aurai|aurons|finirai|finirons|(?:vais|va|vas|allons|vont) (?:\w+ ){0,2}(?:finir|terminer|gagner|perdre|couter|faire|rester|degager)|(?:a|d ici) la fin (?:du mois|de l annee|de la semaine|du trimestre))(?= |$)/;
const pasPrevu = (d: Demande, p: PeriodeLue) =>
  !aVenir(d, p) && p.entiere.to >= d.today && PLUS_TARD.test(d.texte)
    ? "Je ne prévois que le chiffre d'affaires. À ce jour : "
    : "";
const suite = (debut: string, phrase: string) => (debut ? `${debut}${minuscule(phrase)}` : phrase);

/** « Combien coûte un dimanche en personnel ? » : la moyenne de ces jours, et non le dernier dimanche seul. */
async function personnelHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }) {
  const p =
    d.periode && daysInPeriod(d.periode.period) >= 28 ? d.periode : lirePeriode("8 dernieres semaines", d.today)!;
  const lus = await joursTypes(d, p);
  const jours = (lus?.jours ?? []).filter((x) => rangs.includes(x.rang));
  const n = jours.reduce((s, x) => s + x.n, 0);
  if (!lus || !n) return null;
  const total = (cle: "ca" | "equipe") => Money.sum(jours.map((x) => x[cle].mul(x.n)));
  const [ventes, equipe] = [total("ca"), total("equipe")];
  if (equipe.isZero()) return null;
  return blocChiffres("personnel", d, p, {
    titre: `Coût moyen du personnel ${dit}`,
    texte: `Environ ${formatEUR(equipe.div(n).round())} en moyenne ${rangs.length > 1 ? "par jour " : ""}${dit}, sur ${pluriel(n, "jour")}${ventes.isZero() ? "" : `, soit ${pct1(equipe.amount.div(ventes.amount).times(100))} du CA HT de ces jours`}.`,
    chiffres: [],
    certitude: "partielle",
    sources: lus.sources,
    aSavoir: ["Seuls les jours avec des ventes comptent. Un salaire mensuel est réparti sur les jours du mois."],
    liens: [lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p)],
  });
}

/** « Quel jour le personnel coûte trop cher ? » : la part des ventes de chaque jour de la semaine, la plus lourde d'abord. */
async function personnelParJour(d: Demande) {
  const p =
    d.periode && daysInPeriod(d.periode.period) >= 28 ? d.periode : lirePeriode("8 dernieres semaines", d.today)!;
  const lus = await joursTypes(d, p);
  const jours = (lus?.jours ?? [])
    .filter((x) => x.ca.amount.gt(0) && x.equipe.amount.gt(0))
    .map((x) => ({ ...x, part: x.equipe.amount.div(x.ca.amount).times(100) }))
    .sort((a, b) => b.part.comparedTo(a.part));
  if (!lus || jours.length < 2) return null;
  const [lourd, leger] = [jours[0]!, jours.at(-1)!];
  return blocChiffres("personnel", d, p, {
    titre: "Personnel par jour de la semaine",
    texte: `Le ${lourd.nom} pèse le plus : ${formatEUR(lourd.equipe)} de personnel, soit ${pct1(lourd.part)} du CA HT de ce jour. Le plus léger est le ${leger.nom} : ${pct1(leger.part)}. Repère courant : ${pct1(toDecimal(BENCHMARKS.laborPct))}.`,
    chiffres: [],
    certitude: "partielle",
    sources: lus.sources,
    tableau: {
      colonnes: ["Jour", "Personnel moyen", "Part du CA HT"],
      lignes: jours.map((x) => [x.nom, formatEUR(x.equipe), pct1(x.part)]),
    },
    aSavoir: ["Seuls les jours avec des ventes comptent. Un salaire mensuel est réparti sur les jours du mois."],
    liens: [lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p)],
  });
}

export const personnel: Reponseur = async (d) => {
  if (/(?<= |^)(?:quels? jours?|par jour de la semaine|jour par jour)(?= |$)/.test(d.texte)) {
    const parJour = await personnelParJour(d);
    if (parJour) return parJour;
  }
  const habituels = joursPresents(d.texte);
  const moyen = habituels && (await personnelHabituel(d, habituels));
  if (moyen) return moyen;
  const p = moisEntierDe(d, "personnel");
  const [{ r, avant, c, k }, seuils] = await Promise.all([
    resultats(d, p),
    laborAlertThresholds(d.ctx, d.ids, d.today),
  ]);
  const perso = d.ids.length === 1 ? seuils.get(d.ids[0]!) : undefined;
  const seuil = perso ? toDecimal(perso.pct) : BENCHMARKS.laborPct;
  const connu = !absent(r.payrollChargesHt);
  const points: string[] = [];
  // Une comparaison demandée est la réponse : elle passe dans la phrase principale.
  const e = connu ? evolution(r.payrollChargesHt, avant.payrollChargesHt, minuscule(c.avantDit)) : null;
  if (connu) {
    const x = repere(r.laborCostRatio, seuil, perso ? "votre propre seuil" : USAGE);
    if (x) points.push(x);
    if (e && !d.contre) points.push(`Coût du personnel ${e}.`);
    if (r.laborCostRatio.value !== null && !absent(r.revenueHt)) {
      const trop = Money.of(r.payrollChargesHt.value!).sub(Money.of(r.revenueHt.value!).mul(seuil).div(100)).round();
      if (trop.amount.gt(0))
        points.push(
          `Pour revenir au repère avec ce CA, il faudrait ${formatEUR(trop)} de coût en moins sur la période.`,
        );
    }
  }
  // « Heures supplémentaires de l'équipe » : seul le coût total est connu ici, et la réponse commence par le dire.
  const sup = /heures? sup|heures? complementaires?|heures? majorees?/.test(d.texte)
    ? "Je ne compte pas les heures supplémentaires à part : elles sont dans les pages Heures de RH. Pour situer : "
    : "";
  const parJour =
    connu && /(?<= |^)(?:par|chaque) jour(?= |$)/.test(d.texte) && nbJours(p.period) > 1
      ? `Environ ${formatEUR(Money.of(r.payrollChargesHt.value!).div(nbJours(p.period)).round())} par jour, jours de fermeture compris. `
      : "";
  // « Combien je vais payer de salaires en janvier ? » : rien n'est encore posé, le dernier mois complet sert de repère.
  const dernier = !connu && p.period.from > d.today ? lirePeriode("le mois dernier", d.today) : null;
  const passe = dernier ? (await resultats(d, dernier)).r : null;
  if (passe && !absent(passe.payrollChargesHt))
    return blocChiffres("personnel", d, p, {
      texte: `Je ne peux pas encore le calculer : aucun horaire n'est posé sur cette période. Pour situer, le personnel a coûté ${valeur(passe.payrollChargesHt)} sur le dernier mois complet (${minuscule(dernier!.dit)}).`,
      chiffres: [],
      certitude: "partielle",
      liens: [
        lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", dernier!),
        { href: "/planning", label: "Ouvrir le planning" },
      ],
    });
  return blocChiffres("personnel", d, p, {
    texte: connu
      ? `${parJour}${sup || pasPrevu(d, p) ? `${sup || pasPrevu(d, p)}le` : "Le"} personnel ${aVenir(d, p) ? "devrait coûter" : "a coûté"} ${valeur(r.payrollChargesHt)}${absent(r.laborCostRatio) ? "" : `, soit ${valeur(r.laborCostRatio)} du CA HT`}.${e && d.contre ? ` C'est ${e}.` : ""}`
      : "Je n'ai pas de coût du personnel sur cette période : aucun salaire comptable, ni heures planifiées avec un taux horaire.",
    points,
    chiffres: connu ? [k("payrollChargesHt", true), k("laborCostRatio", true), k("revenueHt")] : [],
    certitude: connu ? (absent(r.laborCostRatio) || sup ? "partielle" : "sure") : "absente",
    liens: [
      ...(sup ? [{ href: "/rh", label: "Ouvrir RH" }] : []),
      lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p),
      ...(connu ? [] : [{ href: "/planning", label: "Ouvrir le planning" }]),
    ],
  });
};

export const matiere: Reponseur = async (d) => {
  const p = periodeDe(d, "matiere");
  const { r, avant, c, k } = await resultats(d, p);
  const connu = !absent(r.costOfGoods);
  const e = comparable(r, avant) ? evolution(r.costOfGoods, avant.costOfGoods, minuscule(c.avantDit)) : null;
  return blocChiffres("matiere", d, p, {
    texte: connu
      ? `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}Les marchandises ont coûté ${valeur(r.costOfGoods)} : ${r.foodOnSide ? `nourriture ${valeur(r.foodCostRatio)} des ventes de nourriture, boissons ${valeur(r.beverageCostRatio)} des ventes de boissons` : `nourriture ${valeur(r.foodCostRatio)} et boissons ${valeur(r.beverageCostRatio)} du CA HT`}.${e && d.contre ? ` C'est ${e}.` : ""}`
      : "Je n'ai pas de coût des marchandises : aucune facture d'achat sur cette période.",
    points: [
      achatsIncomplets(r) ? ACHATS_INCOMPLETS : repere(r.foodCostRatio, BENCHMARKS.materialPct, USAGE),
      e && !d.contre ? `Coût des marchandises ${e}.` : null,
      connu ? `Méthode : ${minuscule(r.cogsMethod.label)}.` : null,
    ].filter((x) => x !== null),
    chiffres: connu ? [k("foodCostRatio", true), k("beverageCostRatio", true), k("costOfGoods", true)] : [],
    certitude: connu ? (absent(r.foodCostRatio) || achatsIncomplets(r) ? "partielle" : "sure") : "absente",
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
};

export const primeCost: Reponseur = async (d) => {
  const p = periodeDe(d, "prime_cost");
  const { r, k } = await resultats(d, p);
  return blocChiffres("prime_cost", d, p, {
    texte: absent(r.primeCostRatio)
      ? "Je ne peux pas calculer le prime cost : il faut les ventes, les achats et le personnel de la période."
      : achatsIncomplets(r)
        ? `${TROP_BEAU} Marchandises et personnel connus : ${valeur(r.primeCostRatio)} du CA HT.`
        : `Marchandises et personnel réunis prennent ${valeur(r.primeCostRatio)} du CA HT.`,
    points: [achatsIncomplets(r) ? ACHATS_INCOMPLETS : repere(r.primeCostRatio, BENCHMARKS.primePct, USAGE)].filter(
      (x) => x !== null,
    ),
    ...(achatsIncomplets(r) && !absent(r.primeCostRatio) ? { certitude: "partielle" as const } : {}),
    chiffres: [k("primeCostRatio", true), k("foodCostRatio", true), k("laborCostRatio", true)],
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
};

export const marge: Reponseur = async (d) => {
  const p = periodeDe(d, "marge");
  const { r, avant, c, k } = await resultats(d, p);
  const e = comparable(r, avant) ? evolution(r.grossMargin, avant.grossMargin, minuscule(c.avantDit)) : null;
  return blocChiffres("marge", d, p, {
    texte: absent(r.grossMargin)
      ? "Je ne peux pas calculer la marge brute : il manque les ventes ou les achats de la période."
      : `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}Marge brute : ${valeur(r.grossMargin)}, soit ${valeur(r.grossMarginRate)} du CA HT, une fois les marchandises payées.${e && d.contre ? ` C'est ${e}.` : ""}`,
    points: [...(e && !d.contre ? [`Marge brute ${e}.`] : []), ...(achatsIncomplets(r) ? [ACHATS_INCOMPLETS] : [])],
    ...(achatsIncomplets(r) && !absent(r.grossMargin) ? { certitude: "partielle" as const } : {}),
    chiffres: [k("grossMargin"), k("grossMarginRate"), k("costOfGoods", true)],
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
};

/** Impôt sur les bénéfices : l'estimation de la page Bénéfice, société par société. La TVA et la CFE n'y sont pas. */
async function impot(d: Demande, p: PeriodeLue) {
  const [{ total }, r] = await Promise.all([
    getProfitBreakdown(d.ctx, d.ids, p.period, { granularity: "month", compare: "none" }),
    getOperatingResult(d.ctx, d.ids, p.period),
  ]);
  const { tax, profitBeforeTax, profitAfterTax } = total.line;
  // « Combien il me reste après impôts ? » (C19-157) : le net d'abord, puis le calcul.
  const net = /(?<= |^)(?:apres|net d) impots?(?= |$)/.test(d.texte) && !absent(profitAfterTax);
  // « Résultat sans les impôts », « avant impôts » (CA15-24) : le bénéfice d'abord.
  const avantImpot =
    !net && /(?<= |^)(?:avant|sans|hors)(?: compter)?(?: les?| l| mes)? impots?(?= |$)/.test(d.texte) && !absent(tax);
  return blocChiffres("resultat", d, p, {
    titre: avantImpot
      ? "Bénéfice avant impôt estimé"
      : net
        ? "Bénéfice après impôt estimé"
        : "Impôt sur les bénéfices estimé",
    texte: absent(tax)
      ? "Je ne peux pas estimer l'impôt sur les bénéfices : il manque des ventes ou des charges."
      : `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}${
          avantImpot
            ? `Environ ${valeur(profitBeforeTax)} avant impôt sur les bénéfices. L'impôt est estimé à ${valeur(tax)}.`
            : net
              ? `Il reste environ ${valeur(profitAfterTax)} après impôt : ${valeur(profitBeforeTax)} de bénéfice estimé moins ${valeur(tax)} d'impôt sur les bénéfices.`
              : `Environ ${valeur(tax)} d'impôt sur les bénéfices, pour un bénéfice estimé de ${valeur(profitBeforeTax)}.`
        }`,
    chiffres: absent(tax)
      ? []
      : avantImpot
        ? [{ figure: profitBeforeTax }, { figure: tax }]
        : [...(net ? [{ figure: profitAfterTax }] : []), { figure: tax }, { figure: profitBeforeTax }],
    certitude: absent(tax) ? "absente" : "partielle",
    aSavoir: [
      ...(absent(tax) ? [] : manque(r)),
      ...avertissements([tax], 2),
      "La TVA et les autres taxes n'y sont pas. Le montant à payer est celui de votre expert-comptable.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Voir le bénéfice", p)],
  });
}

/** « Quel mois j'ai perdu de l'argent ? » : le résultat estimé de chaque mois, du premier au dernier avec des ventes. */
async function resultatParMois(d: Demande): Promise<Bloc> {
  const p = d.periode && moisDe(d.periode).length > 1 ? d.periode : lirePeriode("12 derniers mois", d.today)!;
  const lus = await Promise.all(
    moisDe(p)
      .slice(-12)
      .map(async (m) => ({ m, r: await getOperatingResult(d.ctx, d.ids, m) })),
  );
  const connus = lus.filter(({ r }) => !absent(r.operatingResult) && !absent(r.revenueHt));
  const pertes = connus.filter(({ r }) => r.operatingResult.value!.startsWith("-"));
  const rang = [...connus].sort((a, b) =>
    Money.of(b.r.operatingResult.value!).compare(Money.of(a.r.operatingResult.value!)),
  );
  const dit = (x: (typeof connus)[number]) => `${nomMois(x.m.from)} (${valeur(x.r.operatingResult)})`;
  const flous = connus.filter(({ r }) => douteux(r)).length;
  // Un mois sans ses achats paraît toujours le meilleur : il ne gagne pas le classement (C19-158).
  const sur = rang.find(({ r }) => !achatsIncomplets(r));
  // « Combien je gagne par mois en moyenne ? » : la moyenne d'abord, sauf si la question cherche un mois.
  const moyenne =
    connus.length > 1 && /(?<= |^)(?:par mois|en moyenne)(?= |$)/.test(d.texte)
      ? `${formatEUR(
          Money.sum(connus.map(({ r }) => Money.of(r.operatingResult.value!)))
            .div(connus.length)
            .round(),
        )} par mois en moyenne, sur ${connus.length} mois. `
      : "";
  return blocChiffres("resultat", d, p, {
    titre: "Résultat estimé, mois par mois",
    texte: !connus.length
      ? "Je ne peux pas estimer le résultat : aucune vente sur cette période."
      : moyenne +
        (pertes.length
          ? `${pertes.length > 1 ? `${pertes.length} mois en perte estimée` : "Un mois en perte estimée"} : ${pertes.map(dit).join(", ")}.`
          : `Aucun mois en perte parmi les ${connus.length} connus. Le plus faible : ${dit(rang.at(-1)!)}.`),
    points: [
      ...(connus.length > 1 && sur ? [`Meilleur mois : ${dit(sur)}.`] : []),
      ...rang
        .slice(0, sur ? rang.indexOf(sur) : 0)
        .map((x) => `${majuscule(nomMois(x.m.from))} n'est pas classé : des achats manquent.`),
    ],
    chiffres: [],
    certitude: !connus.length ? "absente" : flous || connus.length < lus.length ? "partielle" : "sure",
    sources: connus[0]?.r.operatingResult.sources,
    ...(connus.length
      ? {
          tableau: {
            colonnes: ["Mois", "CA HT", "Résultat estimé"],
            nombres: [1, 2],
            lignes: connus.map((x) => [nomMois(x.m.from), valeur(x.r.revenueHt), valeur(x.r.operatingResult)]),
          },
        }
      : {}),
    aSavoir: [
      ...(flous
        ? [
            `${flous > 1 ? `${flous} mois ont` : "Un mois a"} des charges incomplètes : leur résultat peut être trop beau.`,
          ]
        : []),
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

/**
 * Ce que coûte et rapporte chaque jour de la semaine, en moyenne sur la période (jours avec des ventes seulement). Les
 * marchandises suivent le taux de toute la période : comptées à la date des factures, elles pèseraient sur le jour de
 * livraison. Null : droits, achats ou salaires manquants.
 */
async function joursTypes(d: Demande, p: PeriodeLue) {
  if (!hasPermission(d.ctx, "finance.view")) return null;
  const { rows, total } = await getProfitBreakdown(d.ctx, d.ids, p.period, { granularity: "day", compare: "none" });
  const { revenueHt, costOfGoods } = total.line;
  if (absent(revenueHt) || absent(costOfGoods) || !toDecimal(revenueHt.value!).gt(0)) return null;
  const taux = toDecimal(costOfGoods.value!).div(toDecimal(revenueHt.value!));
  const jours = JOURS_FR.map((nom, rang) => {
    const lus = rows.filter((x) => rangJour(x.period.from) === rang && !absent(x.line.revenueHt));
    const moyenne = (cle: "revenueHt" | "payroll" | "otherCharges") =>
      Money.sum(lus.map((x) => Money.of(x.line[cle].value!)))
        .div(lus.length)
        .round();
    if (!lus.length || lus.some((x) => absent(x.line.payroll) || absent(x.line.otherCharges))) return null;
    const ca = moyenne("revenueHt"),
      equipe = moyenne("payroll"),
      marchandises = ca.mul(taux).round();
    const reste = ca.sub(marchandises).sub(equipe).round();
    return {
      nom,
      rang,
      ca,
      n: lus.length,
      marchandises,
      equipe,
      reste,
      resultat: reste.sub(moyenne("otherCharges")).round(),
    };
  }).filter((x) => x !== null);
  return { jours, incomplet: achatsIncomplets(total.line), sources: total.line.profitBeforeTax.sources };
}

/** « Est-ce que je suis rentable le lundi ? » : le résultat moyen de ces jours, et non celui du dernier lundi (C19-185). */
async function resultatHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }): Promise<Bloc> {
  const longue = d.periode && daysInPeriod(d.periode.period) >= 28 ? d.periode : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const lus = await joursTypes(d, p);
  const jours = (lus?.jours ?? []).filter((x) => rangs.includes(x.rang));
  const n = jours.reduce((s, x) => s + x.n, 0);
  const moyen = (cle: "ca" | "resultat") =>
    Money.sum(jours.map((x) => x[cle].mul(x.n)))
      .div(n)
      .round();
  const [ventes, reste] = n ? [moyen("ca"), moyen("resultat")] : [null, null];
  const perte = !!reste?.isNegative();
  return blocChiffres("resultat", d, p, {
    titre: `Résultat moyen ${dit}`,
    texte:
      ventes && reste
        ? `${lus!.incomplet ? `${TROP_BEAU} ` : ""}${perte ? "Vous perdez" : "Il vous reste"} environ ${formatEUR(perte ? reste.negate() : reste)} en moyenne ${rangs.length > 1 ? "par jour " : ""}${dit}, pour ${formatEUR(ventes)} HT de ventes, sur ${pluriel(n, "jour")}.`
        : `Je ne peux pas estimer le résultat ${dit} : il manque les ventes, les achats ou les salaires de cette période.`,
    points: lus?.incomplet ? [ACHATS_INCOMPLETS] : [],
    chiffres: [],
    certitude: n ? "partielle" : "absente",
    sources: lus?.sources ?? [],
    aSavoir: [
      ...(longue ? [] : ["Moyenne des huit dernières semaines."]),
      "Le loyer et les autres charges fixes sont répartis sur tous les jours, et les marchandises suivent les ventes de chaque jour.",
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p)],
  });
}

/** « Quel jour de la semaine je perds de l'argent ? » : le résultat estimé moyen de chaque jour, sur huit semaines. */
async function resultatParJour(d: Demande): Promise<Bloc> {
  const p = lirePeriode("8 dernieres semaines", d.today)!;
  const lus = await joursTypes(d, p);
  const jours = lus?.jours ?? [];
  const rang = [...jours].sort((a, b) => a.resultat.compare(b.resultat));
  const pertes = rang.filter((x) => x.resultat.isNegative());
  const dit = (x: (typeof jours)[number]) => `le ${x.nom} (${formatEUR(x.resultat)})`;
  return blocChiffres("resultat", d, p, {
    titre: "Résultat estimé, jour par jour de la semaine",
    texte: !jours.length
      ? "Je ne peux pas estimer le résultat de chaque jour : il manque les ventes, les achats ou les salaires des huit dernières semaines."
      : `${lus!.incomplet ? `${TROP_BEAU} ` : ""}${pertes.length ? `En moyenne, vous perdez de l'argent ${pertes.map(dit).join(", ")}.` : "En moyenne, aucun jour de la semaine n'est en perte."}${jours.length > 1 ? `${pertes.length ? "" : ` Le plus faible : ${dit(rang[0]!)}.`} Le meilleur : ${dit(rang.at(-1)!)}.` : ""}`,
    points: lus?.incomplet ? [ACHATS_INCOMPLETS] : [],
    chiffres: [],
    certitude: jours.length ? "partielle" : "absente",
    sources: lus?.sources ?? [],
    ...(jours.length
      ? {
          tableau: {
            colonnes: ["Jour", "Résultat moyen", "Jours comptés"],
            nombres: [1, 2],
            lignes: jours.map((x) => [majuscule(x.nom), formatEUR(x.resultat), String(x.n)]),
          },
        }
      : {}),
    aSavoir: [
      "Moyenne des huit dernières semaines. Le loyer et les autres charges fixes sont répartis sur tous les jours, et les marchandises suivent les ventes de chaque jour.",
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p)],
  });
}

export const resultat: Reponseur = async (d) => {
  if (/(?<= |^)impots?(?= |$)/.test(d.texte)) return impot(d, periodeDe(d, "resultat"));
  if (
    /(?<= |^)(?:quels? mois|par mois|mois par mois|chaque mois|(?:meilleur|pire) mois)(?= |$)/.test(d.texte) ||
    (/evolu/.test(d.texte) && !!d.periode && moisDe(d.periode).length > 1)
  )
    return resultatParMois(d);
  if (/(?<= |^)(?:quels? jours?(?! du mois)|(?:meilleur|pire) jour|chaque jour de la semaine)(?= |$)/.test(d.texte))
    return resultatParJour(d);
  const habituels = joursPresents(d.texte);
  if (habituels) return resultatHabituel(d, habituels);
  // « Combien je gagne en ce moment ? » : le mois, et non la journée qui commence.
  const p = periodeDe(/(?<= |^)en ce moment(?= |$)/.test(d.texte) ? { ...d, periode: null } : d, "resultat");
  const { r, avant, c, k } = await resultats(d, p);
  const connu = !absent(r.operatingResult) && !absent(r.revenueHt);
  const perte = connu && r.operatingResult.value!.startsWith("-");
  const e = comparable(r, avant) ? evolution(r.operatingResult, avant.operatingResult, minuscule(c.avantDit)) : null;
  // « Combien je gagne par client ? » : le même résultat, réparti sur les couverts servis.
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  const parCouvert =
    connu && servis?.gt(0) && /(?<= |^)par (?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte)
      ? `${perte ? "Vous perdez" : "Il vous reste"} environ ${formatEUR(Money.of(r.operatingResult.value!.replace("-", "")).div(servis).round())} HT par couvert, pour ${valeur(r.covers)} couverts. `
      : "";
  // « Résultat de novembre sans le loyer » : ce poste remis dans le résultat.
  const retire = connu ? posteRetire(d.texte) : null;
  const remis = retire
    ? Money.sum(
        r.chargesByCategory.filter((x) => retire.libelle.test(normaliser(x.label))).map((x) => Money.of(x.amountHt)),
      )
    : null;
  if (retire && remis)
    return blocChiffres("resultat", d, p, {
      titre: `Résultat hors ${retire.dit}`,
      texte: remis.isZero()
        ? `Aucune charge « ${retire.dit} » n'est connue sur cette période. Résultat estimé : ${valeur(r.operatingResult)}.`
        : `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}${formatEUR(Money.of(r.operatingResult.value!).add(remis))} sans compter ce poste (${retire.dit}) : ${valeur(r.operatingResult)} de résultat estimé, plus ${formatEUR(remis)} HT.`,
      chiffres: [k("operatingResult"), k("revenueHt"), k("chargesHt", true)],
      certitude: "partielle",
      aSavoir: [...manque(r), "C'est un calcul pour comparer : cette charge reste à payer."],
      liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
    });
  const recu = connu ? null : dernieresVentes(d, p);
  // « Combien je gagne par jour ? » : la moyenne d'abord, le total ensuite.
  const jours = nbJours(p.period);
  const parJour =
    connu && jours > 1 && /(?<= |^)(?:par|chaque) jour(?= |$)/.test(d.texte)
      ? `${perte ? "Vous perdez" : "Il vous reste"} environ ${formatEUR(Money.of(r.operatingResult.value!.replace("-", "")).div(jours).round())} HT par jour, en moyenne sur ${jours} jours. `
      : "";
  return blocChiffres("resultat", d, p, {
    texte: connu
      ? perte
        ? `${parJour}${parCouvert}${suite(pasPrevu(d, p), "Perte estimée")} de ${valeur(r.operatingResult).replace(/^[−-]/, "")} : les charges connues dépassent les ventes.`
        : `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}${parJour}${parCouvert}${e ? classement(d, p, r.operatingResult, avant.operatingResult, "") : ""}${suite(pasPrevu(d, p), "Résultat estimé")} : ${valeur(r.operatingResult)}, soit ${valeur(r.operatingMargin)} du CA HT.${e && d.contre ? ` C'est ${e}.` : ""}`
      : `Je ne peux pas estimer le résultat : aucune vente sur cette période.${recu ? ` Dernières ventes reçues : le ${nomJour(recu)} ${frDate(recu)}.` : ""}`,
    points: connu
      ? [
          `${valeur(r.revenueHt)} de ventes HT moins ${valeur(r.chargesHt)} de charges.`,
          ...(e && !(d.contre && !perte) ? [`Résultat ${e}.`] : []),
          ...(d.contre && !comparable(r, avant)
            ? [`Je ne compare pas à ${minuscule(d.contre.dit)} : des achats manquent, l'écart serait faux.`]
            : []),
        ]
      : [],
    chiffres: connu ? [k("operatingResult"), k("revenueHt"), k("chargesHt", true)] : [],
    certitude: connu ? (douteux(r) ? "partielle" : "sure") : "absente",
    aSavoir: [
      ...manque(r),
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [
      lienPeriode(d, "/finance/resultat", "Voir le résultat", p),
      lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p),
    ],
  });
};

/** Charge nommée, libellé de sa catégorie, nom à écrire. */
const CHARGES_DITES: readonly (readonly [RegExp, RegExp, string])[] = [
  [
    /(?<= |^)(?:commissions?|prend|prennent|coutent?).*(?<= |^)(?:livraisons?|plateformes?)(?= |$)/,
    /plateforme/,
    "commissions des plateformes",
  ],
  [/(?<= |^)loyers?(?= |$)/, /loyer/, "loyer"],
  [
    /(?<= |^)(?:electricite|gaz|energie|edf|engie|eau(?! (?:minerale|gazeuse|plate|petillante)))(?= |$)/,
    /energie/,
    "énergie",
  ],
  [/(?<= |^)assurances?(?= |$)/, /assurance/, "assurance"],
  [/(?<= |^)comptables?(?= |$)/, /honoraire|comptab/, "comptable"],
  [/(?<= |^)(?:telephone|internet|telecom)(?= |$)/, /telecom|telephon|internet/, "téléphone"],
  [/(?<= |^)(?:publicite|pub|marketing)(?= |$)/, /marketing|publicite/, "publicité"],
  [
    /(?<= |^)(?:bancaires?|banque|carte bleue|cb|tpe|terminal)(?= |$)/,
    /bancaire/,
    "frais bancaires et commissions carte",
  ],
  [
    /(?<= |^)(?:entretien|reparations?|maintenance|plombier|electricien|depanneur|depannage|frigoriste|chauffagiste)(?= |$)/,
    /entretien|maintenance|reparation/,
    "entretien",
  ],
];

const SALAIRES_DITS = /(?<= |^)(?:salaires?|paies?|personnel|masse salariale|equipe)(?= |$)/;
const ACHATS_DITS = /(?<= |^)(?:achats?|marchandises?|matieres?(?: premieres?)?|nourriture)(?= |$)/;
const HORS_POSTE =
  /(?<= |^)(?:hors|sans|sauf|en dehors d\w*)(?: compter)? (?:les? |la |l |des |de la |du |mes |mon |ma )?(.+)$/;
/** « Charges hors loyer », « résultat sans les salaires » : le poste à mettre de côté, et ses catégories. */
export function posteRetire(texte: string): { libelle: RegExp; dit: string } | null {
  const apres = HORS_POSTE.exec(texte)?.[1];
  if (!apres) return null;
  if (SALAIRES_DITS.test(apres)) return { libelle: /salaire|personnel/, dit: "salaires" };
  if (ACHATS_DITS.test(apres)) return { libelle: /^achats|marchandises/, dit: "achats de marchandises" };
  const charge = chargeDite(apres);
  return charge && { libelle: charge[1], dit: charge[2] };
}
/** « Résultat sans le loyer » : le résultat, et non la charge nommée. */
export const resultatSansPoste = (texte: string) =>
  /(?<= |^)(?:resultat|benefices?|gagne|gagnerais?)(?= |$)/.test(texte) && posteRetire(texte) !== null;

export const chargeDite = (texte: string) => CHARGES_DITES.find(([mot]) => mot.test(texte)) ?? null;

/** « Combien je paie de loyer ? » sans période : le dernier mois entier, et non un loyer coupé au jour d'hier (C19-182). */
function moisDesCharges(d: Demande): PeriodeLue {
  const p = moisEntierDe(d, "charges");
  if (!p.parDefaut || !p.enCours || p.nature !== "mois" || !AU_MOIS.test(d.texte)) return p;
  const entier = lirePeriode("le mois dernier", d.today);
  return entier ? { ...entier, parDefaut: true } : p;
}

/**
 * Charges fixes connues avant et absentes maintenant, établissement par établissement (C19-194) : une facture de loyer pas encore
 * reçue pour un restaurant n'est pas un loyer qui baisse.
 */
async function pasEncoreRecues(d: Demande, p: Period, avant: Period) {
  const parSite = await Promise.all(
    d.sites.map(async (s) => {
      const [m, a] = await Promise.all([p, avant].map((q) => getOperatingResult(d.ctx, [s.id], q)));
      const la = new Set(m!.chargesByCategory.map((x) => x.category));
      return a!.chargesByCategory
        .filter(
          (x) => isFixedCategory(x.category) && !la.has(x.category) && Money.of(x.amountHt).compare(Money.zero()) > 0,
        )
        .map((x) => ({ category: x.category, dit: d.sites.length > 1 ? `${x.label} (${s.name})` : x.label }));
    }),
  );
  return parSite.flat();
}
const PAS_RECUES = (dits: readonly string[]) =>
  `Pas encore ${dits.length > 1 ? "connues" : "connue"} sur cette période, alors ${dits.length > 1 ? "qu'elles l'étaient" : "qu'elle l'était"} avant : ${dits.join(", ")}. Le total est donc incomplet.`;

export const charges: Reponseur = async (d) => {
  const p = moisDesCharges(d);
  const { r, avant, c, k } = await resultats(d, p);
  // « Charges de novembre par rapport à octobre » : la comparaison demandée est dans la phrase principale.
  // Une charge connue d'un seul côté fausserait l'écart ; la même absente des deux côtés, non.
  const memes = r.missingCategories.join() === avant.missingCategories.join();
  const ecart =
    d.contre && memes && comparable(r, avant) ? evolution(r.chargesHt, avant.chargesHt, minuscule(c.avantDit)) : null;
  const avantPar = new Map(avant.chargesByCategory.map((x) => [x.category, x.amountHt]));
  // « Mes charges fixes » : loyer, énergie, assurances… sans les achats ni les salaires, comme la page Charges fixes.
  const fixes = /(?<= |^)(?:charges?|couts?|frais) fixes?(?= |$)/.test(d.texte);
  // « Mes charges variables » (C19-160) : celles qui suivent les ventes, comme dans le seuil de rentabilité.
  const variables = !fixes && /(?<= |^)(?:charges?|couts?|frais) variables?(?= |$)/.test(d.texte);
  // « Mes charges hors salaires », « hors loyer » : la même liste, sans ce poste.
  const retire = fixes || variables ? null : posteRetire(d.texte);
  const rows = r.chargesByCategory
    .filter((x) => !retire?.libelle.test(normaliser(x.label)))
    .filter((x) => (fixes ? isFixedCategory(x.category) : !variables || VARIABLE_CATEGORIES.includes(x.category)))
    .sort((a, b) => toDecimal(b.amountHt).comparedTo(toDecimal(a.amountHt)));
  const total =
    fixes || variables || retire
      ? Money.sum(rows.map((x) => Money.of(x.amountHt)))
      : r.chargesHt.value === null
        ? null
        : Money.of(r.chargesHt.value);
  // « Mes charges fixes par jour » : réparties sur les jours du calendrier.
  const fixesPar =
    total && nbJours(p.period) > 1 && /(?<= |^)(?:par jour|chaque jour|journalieres?)(?= |$)/.test(d.texte)
      ? `Environ ${formatEUR(total.div(nbJours(p.period)).round())} HT par jour, en comptant tous les jours du calendrier. `
      : "";
  // « Combien me coûte un couvert ? » : toutes les charges, ou le seul poste nommé, réparties sur les couverts servis.
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  const poste = /(?<= |^)(?:personnel|equipe|salaires?|masse salariale)(?= |$)/.test(d.texte)
    ? { f: r.payrollChargesHt, dit: "de personnel" }
    : /(?<= |^)(?:nourriture|marchandises?|matieres?|achats?|food cost)(?= |$)/.test(d.texte)
      ? { f: r.costOfGoods, dit: "de marchandises, boissons comprises" }
      : null;
  const reparti = poste && !retire ? (absent(poste.f) ? null : Money.of(poste.f.value!)) : total;
  const parCouvert =
    reparti && servis?.gt(0) && /couverts?/.test(d.texte)
      ? `${poste && poste.f === r.costOfGoods && achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}Un couvert vous coûte environ ${formatEUR(reparti.div(servis).round())} HT${poste && !retire ? ` ${poste.dit}` : fixes ? " de charges fixes" : variables ? " de charges variables" : retire ? `, hors ${retire.dit}` : ", toutes charges comprises"}, pour ${valeur(r.covers)} couverts. `
      : "";
  // « Combien je paie de loyer ? » : cette charge-là d'abord, ou le dire si elle n'est pas connue.
  const anDernier = !d.contre && PAR_RAPPORT_A_L_AN.test(d.texte);
  const dite = retire ? null : chargeDite(d.texte);
  const ligne = dite && rows.find((x) => dite[1].test(normaliser(x.label)));
  const avantLigne = ligne && avantPar.get(ligne.category);
  const seule = !dite
    ? ""
    : ligne
      ? `${ligne.label} : ${formatEUR(Money.of(ligne.amountHt))} HT${avantLigne ? `, contre ${formatEUR(Money.of(avantLigne))} ${d.contre ? `pour ${minuscule(c.avantDit)}` : anDernier ? "un an avant" : "la période d'avant"}` : ""}. `
      : `Aucune charge « ${dite[2]} » n'est connue sur cette période. `;
  // « Mon loyer représente combien du CA » : la part, avec les ventes HT de la même période.
  const ventesHt = ligne && r.revenueHt.value !== null ? Money.of(r.revenueHt.value) : null;
  const part =
    ventesHt &&
    !ventesHt.isZero() &&
    /(?<= |^)(?:represente\w*|part|pourcent\w*|poids|pese\w*|ca|trop|chere?|normale?|elevee?|correcte?|raisonnable)(?= |$)/.test(
      d.texte,
    )
      ? `C'est ${pct1(Money.of(ligne!.amountHt).amount.div(ventesHt.amount).times(100))} du CA HT. `
      : "";
  // « Mon loyer est trop cher ? » : le repère du métier à côté de sa part. Les autres charges n'en ont pas de sourcé.
  const repere =
    part && dite![2] === "loyer"
      ? ["Repère pour un loyer de restaurant : souvent entre 6 % et 10 % du CA HT (L'Hôtellerie Restauration)."]
      : [];
  // « Quelle charge a le plus augmenté ? » : l'écart en euros avec la période d'avant.
  const hausse =
    /(?<= |^)(?:plus (?:augmente|monte|grimpe)|(?:quelles? )?(?:charges?|depenses?|frais) (?:\w+ ){0,3}(?:augment|monte|grimpe|hausse|derape)\w*)(?= |$)/.test(
      d.texte,
    ) && !dite;
  // « Quelle charge a baissé ? » : la même liste, dans l'autre sens.
  const recul =
    !dite && /(?<= |^)(?:charges?|depenses?|frais) (?:\w+ ){0,3}(?:baisse|diminue|recule)\w*(?= |$)/.test(d.texte);
  const enMoins =
    !!ligne &&
    !!avantLigne &&
    isFixedCategory(ligne.category) &&
    Money.of(ligne.amountHt).compare(Money.of(avantLigne)) < 0;
  const attendues =
    hausse || recul || enMoins
      ? (await pasEncoreRecues(d, p.period, c.avant)).filter((x) => !enMoins || x.category === ligne!.category)
      : [];
  const pasRecues = attendues.length ? [PAS_RECUES(attendues.map((x) => x.dit))] : [];
  // Mois entamé : une charge au mois ne compte que pour les jours passés.
  const coupe = p.enCours && p.nature === "mois";
  const montees =
    !hausse && !recul
      ? []
      : rows
          .map((x) => ({ x, de: avantPar.get(x.category) }))
          .filter((y): y is { x: (typeof rows)[number]; de: string } => !!y.de)
          .map(({ x, de }) => ({
            x,
            de,
            ecart: recul ? Money.of(de).sub(Money.of(x.amountHt)) : Money.of(x.amountHt).sub(Money.of(de)),
          }))
          .filter((y) => y.ecart.compare(Money.zero()) > 0)
          .filter((y) => !recul || !attendues.some((m) => m.category === y.x.category))
          .filter(
            (y) =>
              !coupe ||
              !isFixedCategory(y.x.category) ||
              !memeAuMois(Money.of(y.x.amountHt), p.period, Money.of(y.de), c.avant),
          )
          .sort((a, b) => b.ecart.compare(a.ecart));
  // « Mes charges ont-elles augmenté ? » : l'évolution du total d'abord, sauf si des achats manquent d'un côté (C19-178).
  const leTotal = (hausse || recul) && !fixes && !variables && !/(?<= |^)(?:quel(?:le)?s?|plus)(?= |$)/.test(d.texte);
  const change =
    leTotal && comparable(r, avant) && !attendues.length
      ? evolution(r.chargesHt, avant.chargesHt, avecDates(minuscule(c.avantDit), c.avant))
      : null;
  const sens = !leTotal
    ? ""
    : change
      ? `Charges : ${change}. `
      : `Je ne peux pas dire si le total a bougé : ${comparable(r, avant) ? "des charges ne sont pas encore connues" : "des achats manquent"} sur une des deux périodes. `;
  if ((hausse || recul) && rows.length)
    return blocChiffres("charges", d, p, {
      titre: recul ? "Charges qui baissent" : "Charges qui augmentent",
      texte: montees.length
        ? `${sens}${recul && douteux(r) ? `${TROP_BEAU} ` : ""}${montees[0]!.x.label} : ${formatEUR(montees[0]!.ecart)} HT de ${recul ? "moins" : "plus"} ${anDernier ? "qu'un an avant" : "que la période d'avant"} (${formatEUR(Money.of(montees[0]!.x.amountHt))} contre ${formatEUR(Money.of(montees[0]!.de))}).`
        : `${sens}Aucune charge n'a ${recul ? "baissé" : "augmenté"} par rapport à ${anDernier ? "un an avant" : "la période d'avant"}.`,
      chiffres: [],
      sources: r.chargesHt.sources,
      certitude: douteux(r) || attendues.length ? "partielle" : "sure",
      ...(montees.length
        ? {
            tableau: {
              colonnes: ["Charge", "Montant HT", "Avant", recul ? "En moins" : "En plus"],
              nombres: [1, 2, 3],
              lignes: montees
                .slice(0, LIGNES_MAX)
                .map((y) => [
                  y.x.label,
                  formatEUR(Money.of(y.x.amountHt)),
                  formatEUR(Money.of(y.de)),
                  formatEUR(y.ecart),
                ]),
            },
          }
        : {}),
      aSavoir: [...pasRecues, ...manque(r)],
      liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
    });
  return blocChiffres("charges", d, p, {
    ...(retire
      ? { titre: `Charges hors ${retire.dit}` }
      : fixes
        ? { titre: "Charges fixes" }
        : variables
          ? { titre: "Charges variables" }
          : {}),
    texte: rows.length
      ? fixes || variables || retire
        ? `${fixesPar}${parCouvert}${formatEUR(total!)} HT de charges ${fixes ? "fixes" : variables ? "variables" : `hors ${retire!.dit}`}. La plus grosse : ${minuscule(rows[0]!.label)}, ${formatEUR(Money.of(rows[0]!.amountHt))}.`
        : `${seule ? "" : fixesPar}${parCouvert}${seule}${part}${seule || parCouvert ? "Toutes charges : " : ""}${valeur(r.chargesHt)}${seule || parCouvert ? "" : " de charges"}.${ecart && !seule ? ` C'est ${ecart}.` : ""} La plus grosse : ${minuscule(rows[0]!.label)}, ${formatEUR(Money.of(rows[0]!.amountHt))}.`
      : "Aucune charge n'est connue sur cette période.",
    chiffres: rows.length && !fixes && !variables && !retire ? [k("chargesHt", true)] : [],
    ...(fixes || variables || retire ? { sources: r.chargesHt.sources } : {}),
    certitude: rows.length
      ? (douteux(r) && !fixes) || (dite && !ligne) || attendues.length
        ? "partielle"
        : "sure"
      : "absente",
    ...(rows.length
      ? {
          tableau: {
            colonnes: ["Charge", "Montant HT", "Part", "Avant"],
            nombres: [1, 2, 3],
            lignes: rows.slice(0, LIGNES_MAX).map((x) => {
              const a = avantPar.get(x.category);
              return [
                x.label,
                formatEUR(Money.of(x.amountHt)),
                total && !total.isZero() ? pct1(Money.of(x.amountHt).amount.div(total.amount).times(100)) : "—",
                a ? formatEUR(Money.of(a)) : "—",
              ];
            }),
          },
        }
      : {}),
    aSavoir: fixes
      ? [...(coupe ? [AU_PRORATA] : []), "Les salaires et les achats ne sont pas comptés ici."]
      : [
          ...repere,
          ...pasRecues,
          ...(coupe && ligne && isFixedCategory(ligne.category) ? [AU_PRORATA] : []),
          ...(variables
            ? ["Marchandises, commissions de carte et de plateformes, redevances : les salaires n'y sont pas."]
            : []),
          ...manque(r),
        ],
    liens: [
      fixes
        ? lienPeriode(d, "/finance/charges-fixes", "Voir les charges fixes", p)
        : lienPeriode(d, "/finance/charges", "Voir les charges", p),
    ],
  });
};

/* ───────── Banque et factures ───────── */

/** « Virements reçus hier », « prélèvements du mois » : les opérations des relevés, et non le solde. */
const MOUVEMENTS =
  /(?<= |^)(?:virements?|prelevements?|versements?|mouvements?|operations?|entrees?|sorties?|(?:recu|entre|arrive) (?:\w+ ){0,3}(?:en banque|sur (?:le|mon) compte))(?= |$)/;
async function mouvements(d: Demande): Promise<Bloc> {
  const p = d.periode ?? lirePeriode("ce mois", d.today)!;
  const lus = await Promise.all(
    d.sites.map(async (s) => ({
      s,
      t: await listTransactions(d.ctx, { establishmentId: s.id, from: p.period.from, to: p.period.to }),
    })),
  );
  const n = lus.reduce((k, x) => k + x.t.total, 0);
  const recu = Money.sum(lus.map((x) => Money.of(x.t.inflow))),
    sorti = Money.sum(lus.map((x) => Money.of(x.t.outflow))).negate();
  // Le sens demandé seulement ; sans précision, les deux.
  const entrant = /(?<= |^)(?:recus?|entrants?|entrees?|encaisses?|entre|arrives?|versements?)(?= |$)/.test(d.texte),
    sortant = /(?<= |^)(?:sortants?|sorties?|emis|prelevements?)(?= |$)/.test(d.texte) && !entrant;
  const lignes = lus
    .flatMap(({ s, t }) => t.rows.map((r) => ({ s, r, montant: Money.of(r.amount) })))
    .filter(({ montant }) => (entrant ? !montant.isNegative() : sortant ? montant.isNegative() : true))
    .sort((a, b) => b.r.bookingDate.localeCompare(a.r.bookingDate));
  return blocChiffres("tresorerie", d, p, {
    titre: entrant ? "Argent reçu en banque" : sortant ? "Argent sorti de la banque" : "Mouvements bancaires",
    texte: !n
      ? "Aucune opération bancaire n'est connue sur cette période."
      : entrant
        ? `${formatEUR(recu)} reçus en banque.`
        : sortant
          ? `${formatEUR(sorti)} sortis de la banque.`
          : `${formatEUR(recu)} reçus et ${formatEUR(sorti)} sortis de la banque.`,
    chiffres: [],
    certitude: n ? "partielle" : "absente",
    sources: ["Banque › opérations des relevés importés"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Date", "Montant", "Libellé", ...(d.sites.length > 1 ? ["Établissement"] : [])],
            nombres: [1],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map(({ s, r, montant }) => [
                frDate(r.bookingDate),
                formatEUR(montant),
                r.label,
                ...(d.sites.length > 1 ? [s.name] : []),
              ]),
          },
        }
      : {}),
    aSavoir: ["Toutes les opérations sont comptées : remises de carte, espèces déposées, virements et prélèvements."],
    liens: [{ href: "/banque", label: "Voir la banque" }],
  });
}

/** « Combien de temps je peux tenir sans vendre ? » (C19-174). */
const TENIR =
  /(?<= |^)tenir (?:\w+ ){0,4}(?:avec|sans) (?:\w+ ){0,3}(?:argent|tresorerie|vendre|ventes?|rentrees?|recettes?|clients?)(?= |$)/;

/** Solde ÷ charges d'un mois hors marchandises (moyenne des 3 derniers mois entiers), établissement par établissement. */
async function autonomie(d: Demande, soldes: readonly { id: string; nom: string; solde: string }[]) {
  const mois = [1, 2, 3].reduce<PeriodeLue["period"][]>(
    (xs) => [monthOf(addDaysIso(xs[0]?.from ?? `${d.today.slice(0, 7)}-01`, -1)), ...xs],
    [],
  );
  return Promise.all(
    soldes.map(async (s) => {
      const rs = await Promise.all(mois.map((m) => getOperatingResult(d.ctx, [s.id], m)));
      const parMois = rs.map((r) =>
        r.chargesHt.value === null || r.payrollChargesHt.value === null
          ? null
          : Money.of(r.chargesHt.value).sub(Money.of(r.costOfGoods.value ?? "0")),
      );
      return dureeSansVente(s.nom, s.solde, parMois);
    }),
  );
}

/** « Combien d'argent va sortir la semaine prochaine ? » : ce que la page Trésorerie prévoit de payer, jour par jour. */
export const SORTIES_PREVUES =
  /(?<= |^)(?:(?:argent|sous) (?:\w+ ){0,3}(?:sort|sorte|sortir|partir|sortira|partira)|(?:sorties?|depenses?) (?:d argent |de tresorerie |bancaires? )?(?:prevues?|a venir)|sorties? d argent|prochaines? sorties?|(?:sort|sortir|sortira|partir) (?:d argent|de la banque|du compte))(?= |$)/;
/** « Qu'est-ce qui va rentrer en banque ? » : les encaissements prévus par la même page. */
export const RENTREES_PREVUES =
  /(?<= |^)(?:(?:argent|sous) (?:\w+ ){0,3}(?:rentrer|rentrera)|(?:rentrees?|entrees?|encaissements?) (?:d argent |de tresorerie |bancaires? )?(?:prevue?s?|a venir)|(?:va|vont) rentrer (?:d argent|en banque|sur (?:le|mon) compte)|rentrera (?:en banque|sur (?:le|mon) compte))(?= |$)/;

async function rentreesPrevues(d: Demande): Promise<Bloc | null> {
  if (d.periode && d.periode.entiere.to < d.today) return null;
  const bornes = d.periode?.entiere ?? { from: d.today, to: addDaysIso(d.today, 29) };
  const from = bornes.from < d.today ? d.today : bornes.from;
  const horizon = CASH_HORIZONS.find((h) => addDaysIso(d.today, h - 1) >= bornes.to);
  const portee = `${periodeTexte({ from, to: bornes.to })} · ${d.sites.length > 1 ? "tous les établissements" : d.sites[0]!.name}`;
  const liens = [lienSite(d, "/banque/previsions", "Voir la prévision")];
  if (!horizon)
    return blocChiffres("tresorerie", d, null, {
      titre: "Rentrées d'argent prévues",
      texte: `Je ne prévois pas les rentrées au-delà de 90 jours : pas de chiffre pour le ${frDate(bornes.to)}.`,
      chiffres: [],
      certitude: "absente",
      liens,
    });
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const dedans = (x: { date: string; amount: string }) =>
    x.date >= from && x.date <= bornes.to && Money.of(x.amount).amount.gt(0);
  const ventesDe = lus
    .map(({ s, t }) => ({ s, montant: Money.sum(t.salesFlows.filter(dedans).map((x) => Money.of(x.amount))) }))
    .filter((x) => x.montant.amount.gt(0));
  const autres = lus
    .flatMap(({ s, t }) => t.due.filter((x) => !x.overdue && dedans(x)).map((x) => ({ s, x })))
    .sort((a, b) => a.x.date.localeCompare(b.x.date));
  const total = Money.sum([...ventesDe.map((x) => x.montant), ...autres.map(({ x }) => Money.of(x.amount))]);
  const muets = lus.filter(({ s, t }) => t.salesFlows.length === 0 && !autres.some((x) => x.s.id === s.id));
  return blocChiffres("tresorerie", d, null, {
    titre: "Rentrées d'argent prévues",
    portee,
    texte: total.isZero()
      ? "Je ne connais aucune rentrée d'argent à venir sur ces jours."
      : `Environ ${formatEUR(total)} à recevoir${!ventesDe.length ? "" : autres.length ? `, dont ${formatEUR(Money.sum(ventesDe.map((x) => x.montant)))} de ventes estimées` : ", en encaissements de ventes estimés"}.${muets.length ? ` Sans ${muets.map(({ s }) => s.name).join(", ")} : je ne connais pas ses rentrées à venir.` : ""}`,
    chiffres: [],
    certitude: total.isZero() ? "absente" : "partielle",
    sources: ["Banque › prévisions"],
    ...(total.isZero()
      ? {}
      : {
          tableau: {
            colonnes: ["Date", "Rentrée", "Montant"],
            nombres: [2],
            lignes: [
              ...ventesDe.map(({ s, montant }) => [
                "Chaque jour",
                avecSite(d, s.name, "Encaissements de ventes estimés"),
                formatEUR(montant),
              ]),
              ...autres
                .slice(0, LIGNES_MAX)
                .map(({ s, x }) => [frDate(x.date), avecSite(d, s.name, x.label), formatEUR(Money.of(x.amount))]),
            ],
          },
        }),
    aSavoir: [
      "C'est une prévision : la moyenne de vos encaissements récents, les factures de vos clients à leur échéance et les mouvements prévus.",
      ...new Set(muets.map(({ s, t }) => avecSite(d, s.name, t.salesNote))),
    ],
    liens,
  });
}
async function sortiesPrevues(d: Demande): Promise<Bloc | null> {
  // Une période passée se lit dans les mouvements de la banque.
  // « Ce qui sortira en janvier » : le mois à venir, et non le dernier passé.
  const lue = /(?<= |^)sortira(?= |$)/.test(d.texte) ? (lirePeriode(d.texte, d.today, true) ?? d.periode) : d.periode;
  if (lue && lue.entiere.to < d.today) return null;
  const bornes = lue?.entiere ?? { from: d.today, to: addDaysIso(d.today, 29) };
  const from = bornes.from < d.today ? d.today : bornes.from;
  const horizon = CASH_HORIZONS.find((h) => addDaysIso(d.today, h - 1) >= bornes.to);
  if (!horizon)
    return blocChiffres("tresorerie", d, null, {
      titre: "Sorties d'argent prévues",
      texte: `Je ne prévois pas les sorties au-delà de 90 jours : pas de chiffre pour le ${frDate(bornes.to)}.`,
      chiffres: [],
      certitude: "absente",
      liens: [lienSite(d, "/banque/previsions", "Voir la prévision")],
    });
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const sorties = lus.flatMap(({ s, t }) =>
    t.due.filter((x) => Money.of(x.amount).isNegative()).map((x) => ({ s, x, montant: Money.of(x.amount).negate() })),
  );
  const dedans = sorties
    .filter(({ x }) => !x.overdue && x.date >= from && x.date <= bornes.to)
    .sort((a, b) => a.x.date.localeCompare(b.x.date) || b.montant.compare(a.montant));
  const retard = sorties.filter(({ x }) => x.overdue);
  const manques = [...new Set(lus.flatMap(({ t }) => t.missingOutflows))];
  return blocChiffres("tresorerie", d, null, {
    titre: "Sorties d'argent prévues",
    portee: `${periodeTexte({ from, to: bornes.to })} · ${d.sites.length > 1 ? "tous les établissements" : d.sites[0]!.name}`,
    texte: dedans.length
      ? `Environ ${formatEUR(Money.sum(dedans.map((x) => x.montant)))} à sortir, en ${pluriel(dedans.length, "paiement")}.`
      : "Je ne connais aucun paiement à venir sur ces jours.",
    points: retard.length
      ? [
          `En plus, ${formatEUR(Money.sum(retard.map((x) => x.montant)))} déjà en retard, en ${pluriel(retard.length, "facture")}.`,
        ]
      : [],
    chiffres: [],
    certitude: dedans.length ? "partielle" : "absente",
    sources: ["Banque › prévisions"],
    ...(dedans.length
      ? {
          tableau: {
            colonnes: ["Date", "Paiement", "Montant"],
            nombres: [2],
            lignes: dedans
              .slice(0, LIGNES_MAX)
              .map(({ s, x, montant }) => [frDate(x.date), avecSite(d, s.name, x.label), formatEUR(montant)]),
            ...(dedans.length > LIGNES_MAX ? { reste: `${dedans.length - LIGNES_MAX} autres paiements.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "C'est une prévision : factures fournisseurs à leur échéance, mouvements prévus, TVA estimée et sorties habituelles.",
      ...(manques.length ? [`Sans montant connu, donc non compté : ${manques.join(", ")}.`] : []),
    ],
    liens: [lienSite(d, "/banque/previsions", "Voir la prévision")],
  });
}

/** Rien si le dernier mois fini n'a pas de salaires connus : le solde seul est alors donné. */
async function salairesFaceAuSolde(d: Demande, ids: string[], solde: Figure): Promise<string> {
  const p = moisFini(d);
  const { result } = await profitability(d.ctx, ids, p.period, {});
  const f = result.payrollChargesHt;
  if (absent(f) || absent(solde) || !toDecimal(f.value!).gt(0)) return "";
  const couvre = Money.of(solde.value!).compare(Money.of(f.value!)) >= 0;
  return `${couvre ? "Oui, le solde du jour suffit" : "Non, le solde du jour ne suffit pas"} pour un mois de salaires et cotisations comme ${p.dit} (${valeur(f)}). `;
}

export const tresorerie: Reponseur = async (d) => {
  if (RENTREES_PREVUES.test(d.texte)) {
    const b = await rentreesPrevues(d);
    if (b) return b;
  }
  if (SORTIES_PREVUES.test(d.texte)) {
    const b = await sortiesPrevues(d);
    if (b) return b;
  }
  if (MOUVEMENTS.test(d.texte) && !(d.periode && d.periode.entiere.from > d.today)) return mouvements(d);
  // La position de la page Trésorerie : Pennylane d'abord, relevés importés en secours.
  // « À la fin du mois » : le solde prévu ce jour-là, en plus de la prévision de la page.
  // « Dans 30 jours » est la prévision de la page elle-même : un jour plus loin, la réponse la contredisait (C19-163).
  const demandee = d.periode && d.periode.entiere.to > d.today ? d.periode.entiere.to : null;
  const rond = CASH_HORIZONS.find((h) => demandee === addDaysIso(d.today, h));
  const visee = rond ? null : demandee;
  const horizon = rond ?? CASH_HORIZONS.find((h) => !visee || addDaysIso(d.today, h - 1) >= visee) ?? 90;
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const connus = lus.filter(({ t }) => t.figures.balance.value !== null);
  if (!connus.length)
    return blocChiffres("tresorerie", d, null, {
      texte: lus.some(({ t }) => t.connected)
        ? "Pennylane est relié, mais il ne me donne aucun solde bancaire."
        : "Aucun compte bancaire n'est relié : je ne connais pas votre solde.",
      chiffres: [],
      certitude: "absente",
      aSavoir: avertissements(lus.map(({ t }) => t.figures.balance)),
      liens: [{ href: "/banque", label: "Relier la banque" }],
    });
  const seul = connus.length === 1 ? connus[0]! : null;
  const somme = (cle: "balance" | "end", label: string) =>
    seul
      ? seul.t.figures[cle]
      : chiffre({
          key: `ialtair.${cle}`,
          label,
          value: Money.sum(connus.map((x) => Money.of(x.t.figures[cle].value ?? "0"))).toFixed(),
          unit: "EUR",
          formula: "Somme des comptes de chaque établissement",
          sources: connus[0]!.t.figures[cle].sources,
          period: connus[0]!.t.figures[cle].period,
          status: cle === "end" ? "forecast" : "real_unvalidated",
          isDemo: d.isDemo,
          warnings: connus.flatMap((x) => x.t.figures[cle].warnings.map((w) => `${x.s.name} : ${w}`)),
        });
  const solde = somme("balance", "Solde bancaire"),
    fin = somme("end", `Solde prévu dans ${horizon} jours`);
  const ceJour = connus.map((x) => x.t.series.find((j) => j.date === visee)?.balance ?? null);
  const prevu = visee && ceJour.every((b) => b !== null) ? Money.sum(ceJour.map((b) => Money.of(b!))) : null;
  const alertes = connus.filter((x) => x.t.breach);
  const manquants = d.sites.length - connus.length;
  // « Est-ce que je peux me verser 3 000 € ? » : ce qu'il resterait, sans décider à sa place (CA15-36).
  const retire =
    /(?<= |^)(?:(?:me |nous )(?:verser?|prendre|payer|sortir|retirer)|achet\w*|depenser?|investir|mettre|financer) (?:\w+ ){0,6}?(\d{3,7})(?= |$)/.exec(
      d.texte,
    )?.[1];
  const reste = retire && fin.value !== null ? Money.of(fin.value).sub(Money.of(retire)) : null;
  // « Quand serai-je à découvert ? » : le premier jour prévu sous zéro.
  const decouvert = /(?<= |^)decouvert(?= |$)/.test(d.texte)
    ? connus.map((x) => ({ s: x.s, jour: x.t.series.find((j) => Money.of(j.balance).isNegative())?.date ?? null }))
    : [];
  const sousZero = decouvert.filter((x) => x.jour);
  const decision = reste
    ? `Je ne peux pas décider pour vous. Avec ${formatEUR(Money.of(retire!))} de moins, il resterait environ ${formatEUR(reste)} dans ${horizon} jours. `
    : decouvert.length
      ? sousZero.length
        ? `${sousZero.map((x) => `${x.s.name} passerait sous zéro le ${frDate(x.jour!)}`).join(", ")}. `
        : `Aucun découvert prévu dans les ${horizon} jours${manquants ? ", sur les comptes connus" : ""}. `
      : "";
  const tenir =
    TENIR.test(d.texte) && hasPermission(d.ctx, "finance.view")
      ? await autonomie(
          d,
          connus.map((x) => ({ id: x.s.id, nom: x.s.name, solde: x.t.figures.balance.value! })),
        )
      : [];
  // « Assez pour payer les salaires ? » : le solde face aux salaires du dernier mois fini.
  const paie =
    /(?<= |^)(?:assez|payer|verser|regler|couvr\w*)(?= ).*(?<= )(?:salaires?|payes?|paies?|equipe)(?= |$)/.test(
      d.texte,
    ) && hasPermission(d.ctx, "finance.view")
      ? await salairesFaceAuSolde(
          d,
          connus.map((x) => x.s.id),
          solde,
        )
      : "";
  return blocChiffres("tresorerie", d, null, {
    texte: `${paie}${decision}${tenir.length ? `${tenir.join(" ")} ` : ""}${valeur(solde)} en banque. ${prevu ? `Solde prévu le ${frDate(visee!)} : ${formatEUR(prevu)}.` : `Solde prévu dans ${horizon} jours : ${valeur(fin)}.`}`,
    points: alertes.map(
      (x) =>
        `${x.s.name} passerait sous son seuil d'alerte (${formatEUR(Money.of(x.t.threshold))}) le ${frDate(x.t.breach!.date)}.`,
    ),
    chiffres: [{ figure: solde }, { figure: fin }],
    ...(manquants ? { certitude: "partielle" as const } : {}),
    aSavoir: [
      ...(/(?<= |^)(?:salaires?|payes?|paies?)(?= |$)/.test(d.texte)
        ? [
            "Le solde prévu compte vos sorties habituelles, dont les salaires quand la banque ou vos charges les montrent.",
          ]
        : []),
      ...(tenir.length
        ? [
            "Durée estimée : charges HT moyennes des 3 derniers mois entiers, sans compter les factures déjà en attente.",
          ]
        : []),
      ...(manquants ? [`${pluriel(manquants, "établissement")} sans solde bancaire connu.`] : []),
      ...(visee && !prevu
        ? [`Je ne prévois pas le solde au-delà de 90 jours : pas de chiffre pour le ${frDate(visee)}.`]
        : []),
      ...(d.periode && d.periode.entiere.to < d.today ? ["C'est le solde actuel, pas celui d'une date passée."] : []),
      ...solde.warnings.slice(0, 2),
      "La prévision compte les factures à payer et à encaisser, les mouvements prévus, la TVA estimée, les ventes attendues et les sorties habituelles.",
      ...fin.warnings.slice(0, 2),
    ],
    liens: [lienSite(d, "/banque/previsions", "Voir la prévision"), lienSite(d, "/banque", "Voir la banque")],
  });
};

/** Noms de la liste des fournisseurs, pour reprendre un nom mal écrit ; rien sans le droit de la lire. */
const fournisseursConnus = async (d: Demande) =>
  hasPermission(d.ctx, "purchases.view")
    ? (await listSuppliers(d.ctx, { includeArchived: true })).map((x) => x.name)
    : [];

const BORNES = { retard: "En retard", semaine: "Sous 7 jours", plus_tard: "Plus tard", sans_echeance: "Sans échéance" };

export const aPayer: Reponseur = async (d) => {
  // « Combien je dois à Metro ? » : les factures de ce fournisseur seulement. Pennylane peut l'écrire autrement que nos fiches.
  const toutes = await payables(d.ctx, d.ids, d.today);
  const nommes = [...new Set(toutes.flatMap((x) => (x.supplier ? [x.supplier] : [])))];
  const chez = [...new Set([...fournisseursDemandes(d.ecrit, nommes), ...fournisseursDemandes(d.texte, nommes)])];
  const inconnu = chez.length ? null : (chezQui(d.ecrit) ?? chezQui(d.texte));
  const proche = inconnu ? avecNomsProches(d, inconnu, [...nommes, ...(await fournisseursConnus(d))]) : null;
  if (proche) return aPayer(proche);
  const liste = chez.length ? toutes.filter((x) => x.supplier && chez.includes(x.supplier)) : inconnu ? [] : toutes;
  const t = payableTotals(liste);
  const horizon: PeriodeLue["period"] = { from: d.today, to: d.today };
  const f = (key: string, label: string, m: Money, formula: string) =>
    chiffre({
      key: `ialtair.a_payer_${key}`,
      label,
      value: m.toFixed(),
      unit: "EUR",
      formula,
      sources: ["Factures fournisseurs lues dans Pennylane"],
      period: horizon,
      isDemo: d.isDemo,
      reliability: "high",
    });
  const aRegler = liste
    .filter((x) => x.decision === "pay" && !x.onItsWay)
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  // « Cette semaine », « ce mois-ci » : ce qui tombe dans la période, retards à part, en plus du total.
  const quand = d.periode && d.periode.entiere.to >= d.today ? d.periode : null;
  const dedans = quand
    ? aRegler.filter(
        (x) => x.dueDate && x.dueDate >= d.today && x.dueDate <= quand.entiere.to && x.dueDate >= quand.entiere.from,
      )
    : [];
  return blocChiffres("a_payer", d, null, {
    points:
      quand && aRegler.length
        ? [
            dedans.length
              ? `À échéance ${periodeTexte(quand.entiere)} : ${formatEUR(Money.sum(dedans.map((x) => x.remainingTtc)))} TTC en ${pluriel(dedans.length, "facture")}, hors retards.`
              : `Aucune facture n'arrive à échéance ${periodeTexte(quand.entiere)}, hors retards.`,
          ]
        : [],
    titre: chez.length ? `Factures à payer : ${chez.join(" et ")}` : "Factures à payer",
    certitude: liste.length ? "sure" : "absente",
    texte: aRegler.length
      ? `${formatEUR(t.total)} TTC à payer en ${pluriel(aRegler.length, "facture")}${t.lateCount ? `, dont ${formatEUR(t.late)} en retard` : ", aucune en retard"}.`
      : inconnu
        ? `Aucune facture à payer au nom de « ${inconnu} » n'est connue.`
        : "Pennylane ne me donne aucune facture à payer.",
    chiffres: aRegler.length
      ? [
          { figure: f("total", "Total à payer TTC", t.total, "Somme des restes à payer TTC des factures à régler") },
          { figure: f("retard", "En retard", t.late, "Factures dont l'échéance est passée") },
          { figure: f("semaine", "À payer sous 7 jours", t.week, "Factures dont l'échéance tombe dans les 7 jours") },
        ]
      : [],
    ...(aRegler.length
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Échéance", "Reste TTC", "État"],
            nombres: [2],
            lignes: aRegler
              .slice(0, LIGNES_MAX)
              .map((x) => [
                x.supplier ?? "Fournisseur inconnu",
                x.dueDate ? frDate(x.dueDate) : "Non précisée",
                formatEUR(x.remainingTtc),
                BORNES[x.bucket],
              ]),
            ...(aRegler.length > LIGNES_MAX ? { reste: `${aRegler.length - LIGNES_MAX} autres factures.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(t.heldCount
        ? [`${pluriel(t.heldCount, "facture mise", "factures mises")} de côté : ${formatEUR(t.held)}, non comptés.`]
        : []),
      ...(liste.length ? [] : ["Les factures à payer viennent de Pennylane : vérifiez qu'il est relié."]),
      "Je ne paie rien : le règlement se fait depuis votre banque ou Pennylane.",
    ],
    liens: [lienSite(d, "/finance/a-payer", "Voir les factures à payer")],
  });
};

/* ───────── Avenir ───────── */

/** « Quel jour sera le plus fort la semaine prochaine ? » : les jours prévus, et non la moyenne des jours passés. */
export const QUEL_JOUR_SERA =
  /^(?:quel(?:le)?s? (?:sera |est )?(?:le |la )?(?:(?:meilleure?|plus (?:gros|grosse|forte?)) )?(?:jours?|journees?)(?: (?:sera|seront|va etre|vont etre))? ?(?:le |la |les )?(?:meilleure?|plus (?:forte?|calme|faible|grosse?|gros|chargee?))|(?:meilleur|pire) jour)(?= |$)/;

export const prevision: Reponseur = async (d) => {
  const p = d.periode ?? lirePeriode("semaine prochaine", d.today)!;
  // Seuls les jours à venir se prévoient : une période en cours commence aujourd'hui.
  const from = p.entiere.from < d.today ? d.today : p.entiere.from;
  if (p.entiere.to < d.today) return ca(d);
  const max = addDaysIso(from, FORECAST_MAX_DAYS - 1);
  const period = { from, to: p.entiere.to > max ? max : p.entiere.to };
  const lue: PeriodeLue = { ...p, period, entiere: period, enCours: false, parDefaut: false };
  const f = await calendarForecast(d.ctx, d.ids, period);
  const total = f.total;
  const partiel = absent(total) && f.knownTotal !== null;
  const montre = f.days.slice(0, 14);
  // Un restaurant noté fermé fait baisser le total, ou le met à zéro : il est nommé (CA15-33).
  const nomDuSite = (id: string) => d.sites.find((s) => s.id === id)?.name;
  const fermes = f.days.flatMap((j) => {
    const noms = j.byEstablishment
      .flatMap((e) => (e.closed ? [nomDuSite(e.establishmentId) ?? ""] : []))
      .filter(Boolean);
    return noms.length ? [{ date: j.date, noms, tous: noms.length === j.byEstablishment.length }] : [];
  });
  const tousFermes = f.days.length > 0 && fermes.filter((x) => x.tous).length === f.days.length;
  // « Quel jour sera le plus fort ? » : le jour d'abord, le total ensuite.
  const classes = QUEL_JOUR_SERA.test(d.texte)
    ? f.days
        .filter((j) => !j.closed && j.revenue.value !== null)
        .sort((a, b) => Money.of(b.revenue.value!).compare(Money.of(a.revenue.value!)))
    : [];
  const dire = (j: (typeof classes)[number]) =>
    `le ${nomJour(j.date)} ${frDate(j.date)}, ${valeur(j.revenue)} HT prévus`;
  // « On est fermés quand ? » : les jours notés d'abord.
  const notes =
    /(?<= |^)fermeture(?= |$)/.test(d.texte) && fermes.length && !tousFermes
      ? `Fermé : ${fermes
          .slice(0, 5)
          .map((x) => `${nomJour(x.date)} ${frDate(x.date)}${x.tous ? "" : ` (${x.noms.join(", ")})`}`)
          .join(", ")}${fermes.length > 5 ? ` et ${pluriel(fermes.length - 5, "autre jour", "autres jours")}` : ""}. `
      : "";
  const rang =
    classes.length > 1
      ? `Le plus fort devrait être ${dire(classes[0]!)}. Le plus calme : ${dire(classes.at(-1)!)}. En tout : `
      : "";
  return blocChiffres("prevision_ca", d, lue, {
    ...(/(?<= |^)fermeture(?= |$)/.test(d.texte) ? { titre: "Ouvert ou fermé" } : {}),
    texte: tousFermes
      ? `${f.days.length === 1 ? `Fermé le ${nomJour(f.days[0]!.date)} ${frDate(f.days[0]!.date)}` : "Fermé sur toute la période"} : aucune vente prévue.`
      : /(?<= |^)fermeture(?= |$)/.test(d.texte) && !fermes.length
        ? `Aucune fermeture n'est notée ${f.days.length === 1 ? "ce jour-là" : "sur cette période"} dans ALTAIR.${absent(total) ? "" : ` Environ ${valeur(total)} HT prévus.`}`
        : absent(total)
          ? partiel
            ? `Prévision incomplète : ${formatEUR(Money.of(f.knownTotal!))} HT sur ${pluriel(f.knownDays, "jour connu", "jours connus")} de la période. Les autres jours n'ont pas assez de ventes passées.`
            : "Il n'y a pas assez de ventes passées pour prévoir cette période."
          : `${notes}${rang}${rang ? "environ" : "Environ"} ${valeur(total)} HT prévus${f.totalLow && f.totalHigh ? `, entre ${formatEUR(Money.of(f.totalLow))} et ${formatEUR(Money.of(f.totalHigh))}` : ""}.`,
    chiffres: absent(total) ? [] : [{ figure: total }],
    certitude: absent(total) ? (partiel ? "partielle" : "absente") : "partielle",
    ...(montre.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT prévu", "Fourchette", "À noter"],
            nombres: [1, 2],
            lignes: montre.map((j) => [
              `${nomJour(j.date)} ${frDate(j.date).slice(0, 5)}`,
              j.closed ? "Fermé" : j.revenue.value === null ? "Donnée manquante" : valeur(j.revenue),
              j.low && j.high && !j.closed ? `${formatEUR(Money.of(j.low))} à ${formatEUR(Money.of(j.high))}` : "—",
              j.labels.join(", ") || "—",
            ]),
            ...(f.days.length > montre.length ? { reste: `${f.days.length - montre.length} autres jours.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(tousFermes
        ? []
        : fermes
            .slice(0, 5)
            .map((x) => `${x.noms.join(", ")} : fermé le ${nomJour(x.date)} ${frDate(x.date)}, compté à zéro.`)),
      "C'est une prévision, pas un résultat : elle part des mêmes jours de la semaine un an plus tôt, des réservations, des jours fériés et des vacances.",
      ...(p.entiere.to > max ? [`Prévision limitée à ${FORECAST_MAX_DAYS} jours.`] : []),
    ],
    liens: [lienPeriode(d, "/finance/previsions", "Voir les prévisions", lue)],
  });
};

export const objectif: Reponseur = async (d) => {
  const p = periodeDe(d, "objectif");
  // Une année en cours finit plus tard : son objectif est celui du mois. « Objectif janvier » garde le mois demandé.
  const mois =
    p.nature !== "mois" && p.entiere.to.slice(0, 7) > d.today.slice(0, 7)
      ? d.today.slice(0, 7)
      : p.entiere.to.slice(0, 7);
  const b = await budgetVsActual(d.ctx, d.ids, mois, d.today);
  const lue: PeriodeLue = { ...p, nature: "mois", period: b.period, entiere: monthOf(`${mois}-01`), enCours: false };
  // Les ventes s'arrêtent au 23, les charges d'hier comprises : le taux de coût paraissait trop haut (CA15-32).
  const jusqua = d.ids.reduce((m, id) => ((d.ventesAu?.get(id) ?? "") > m ? d.ventesAu!.get(id)! : m), "");
  const arrete =
    b.current && jusqua >= b.period.from && jusqua < addDaysIso(d.today, -1)
      ? await budgetVsActual(d.ctx, d.ids, mois, addDaysIso(jusqua, 1))
      : null;
  const lignes = b.lines.map((x) => (x.unit === "percent" && arrete?.lines.find((y) => y.key === x.key)) || x);
  const l = b.lines.find((x) => x.key === "revenueHt");
  if (!l?.target)
    return blocChiffres("objectif", d, lue, {
      texte: "Aucun objectif de chiffre d'affaires n'est fixé pour ce mois.",
      chiffres: [],
      certitude: "absente",
      aSavoir: ["Un objectif se fixe une fois, ou se calcule depuis l'an dernier dans la page Budget."],
      liens: [{ href: "/finance/budget", label: "Fixer un objectif" }],
    });
  const rythme = monthPace({
    target: l.target,
    actualToDate: l.actual.value,
    elapsed: b.elapsed,
    daysInMonth: b.daysInMonth,
  });
  const cible = Money.of(l.target);
  const jusquA = b.current && b.elapsed ? " jusqu'à hier" : "";
  return blocChiffres("objectif", d, lue, {
    texte: absent(l.actual)
      ? `Objectif : ${formatEUR(cible)} HT. Aucune vente n'est encore importée ce mois-ci.`
      : rythme
        ? `${valeur(l.actual)} HT réalisés sur ${formatEUR(cible)}${jusquA}. Il reste ${formatEUR(rythme.remaining)}, soit ${formatEUR(rythme.perDay)} par jour pendant ${pluriel(rythme.daysLeft, "jour")}.`
        : `${valeur(l.actual)} HT réalisés pour un objectif de ${formatEUR(cible)}${jusquA}.`,
    points: l.attainment
      ? [
          b.elapsed >= b.daysInMonth
            ? `Objectif ${l.favourable ? "atteint" : "non atteint"} : ${l.attainment.replace(".", ",")} %.`
            : `Vous êtes à ${l.attainment.replace(".", ",")} % de l'objectif attendu à ce jour${l.favourable === null ? "" : l.favourable ? ", en avance ou dans les temps" : ", en retard"}.`,
        ]
      : [],
    chiffres: [{ figure: l.actual }],
    certitude: absent(l.actual) || !b.complete ? "partielle" : "sure",
    tableau: {
      colonnes: ["", "Objectif", "Réalisé"],
      nombres: [1, 2],
      lignes: lignes
        .filter((x) => x.target !== null)
        .map((x) => [
          x.label,
          valeur({ ...x.actual, value: x.target, unit: x.unit }),
          x.actual.value === null ? "Donnée manquante" : valeur(x.actual),
        ]),
    },
    aSavoir: [
      ...(b.complete ? [] : ["Au moins un établissement n'a pas d'objectif ce mois-ci : le total est partiel."]),
      ...(b.salesLate.length
        ? [
            `Ventes pas toutes reçues (dernière journée le ${frDate(b.salesLate.map((x) => x.until).sort()[0]!)}) : le réalisé est trop bas.`,
          ]
        : []),
    ],
    liens: [lienSite(d, "/finance/budget", "Voir le budget")],
  });
};

export const seuil: Reponseur = async (d) => {
  // Les charges se comptent au mois : le seuil d'un seul jour est celui du mois, réparti sur ses jours.
  const unJour = d.periode?.nature === "jour";
  const p = unJour ? { ...periodeParDefaut("mois", d.today), parDefaut: false } : periodeDe(d, "seuil");
  const { breakEven: s, result, salesLate } = await profitability(d.ctx, d.ids, p.period, {}, undefined, d.today);
  const connu = !absent(s.breakEvenRevenue);
  // « Combien dois-je vendre par jour » : la période entière du seuil, répartie sur ses jours.
  const parJour =
    connu && (unJour || /par jour|chaque jour|quotidien|journee/.test(d.texte))
      ? Money.of(s.breakEvenRevenue.value!).div(nbJours(p.period)).round()
      : null;
  // « Avec un ticket à 45 € » : ce ticket TTC à la place du ticket actuel, le seuil en euros ne change pas.
  const vise =
    /(?<= |^)(?:tickets?|paniers?)(?: moyens?)? (?:\w+ ){0,3}?(\d{1,4}(?:,\d{1,2})?) ?(?:€|euros?)(?= |$)/.exec(
      d.texte,
    );
  const actuel = vise && connu ? (await ventes(d, p.period)).ticket : null;
  const change =
    vise && actuel && !absent(actuel) ? toDecimal(vise[1]!.replace(",", ".")).div(toDecimal(actuel.value!)) : null;
  // « Combien de couverts pour être rentable ? » : le seuil, divisé par ce que laisse un couvert.
  const servis = result.covers.value === null ? null : toDecimal(result.covers.value);
  const parCouvert =
    connu &&
    servis?.gt(0) &&
    !absent(result.revenueHt) &&
    (vise || /(?<= |^)(?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte))
      ? toDecimal(result.revenueHt.value!)
          .div(servis)
          .times(change ?? 1)
      : null;
  const nombre = (ventesHt: D) =>
    ventesHt
      .div(parCouvert!)
      .toDecimalPlaces(0, D.ROUND_UP)
      .toString()
      .replace(/\B(?=(\d{3})+$)/g, " ");
  const enCouverts = parCouvert?.gt(0)
    ? `${change ? `Avec un ticket moyen de ${formatEUR(Money.of(vise![1]!.replace(",", ".")))} TTC (${valeur(actuel!)} aujourd'hui) : ` : ""}${
        parJour ? `environ ${nombre(parJour.amount)} couverts par jour, soit ` : "environ "
      }${nombre(toDecimal(s.breakEvenRevenue.value!))} couverts sur la période, à ${formatEUR(Money.of(parCouvert.toFixed(2)))} HT chacun en moyenne. `.replace(
        /^e/,
        "E",
      )
    : "";
  return blocChiffres("seuil", d, p, {
    texte: connu
      ? `${enCouverts}${parJour ? `Environ ${formatEUR(parJour)} HT par jour, en comptant tous les jours du calendrier. ` : ""}Il faut ${valeur(s.breakEvenRevenue)} HT de ventes sur la période pour ne rien perdre. ${s.reached ? `C'est atteint${s.breakEvenDate ? ` depuis le ${frDate(s.breakEvenDate)}` : ""}.` : "Ce n'est pas encore atteint."}`
      : "Je ne peux pas calculer le seuil de rentabilité : il faut des ventes et des charges sur la période.",
    points: connu ? [`Vos ventes sur la période : ${valeur(result.revenueHt)} HT.`] : [],
    chiffres: connu
      ? [{ figure: s.breakEvenRevenue }, { figure: s.fixedCharges }, { figure: s.contributionMarginRate }]
      : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      ...manque(result),
      ...(salesLate.length
        ? [
            `Ventes pas toutes reçues (dernière journée le ${frDate(salesLate.map((x) => x.until).sort()[0]!)}) : le seuil est peut-être déjà atteint.`,
          ]
        : []),
      "Marchandises et commissions suivent les ventes ; loyer, énergie et salaires sont comptés comme fixes.",
    ],
    liens: [lienPeriode(d, "/finance/previsions", "Voir le calcul", p)],
  });
};
