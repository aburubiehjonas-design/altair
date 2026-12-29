import {
  type Period,
  Money,
  daysInPeriod,
  formatEUR,
  toDecimal,
  D,
  figureChange,
  FORECAST_MAX_DAYS,
} from "@/lib/finance";
import { majuscule } from "@/lib/ialtair/texte";
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import {
  comparaisons,
  rangJour,
  lirePeriode,
  nomJour,
  periodeTexte,
  nbJours,
  type PeriodeLue,
} from "@/lib/ialtair/periode";
import { cesJoursLa, joursHabituels } from "@/lib/ialtair/precision";
import { deuxSortesDeJours, partDeCesJours, type SortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { chiffre, type Bloc, evolution, minuscule, type Chiffre, valeur } from "@/lib/ialtair/reponse";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import {
  type Demande,
  blocChiffres,
  lienPeriode,
  type Reponseur,
  periodeDe,
  aVenir,
  references,
  avecDates,
  absent,
  dernieresVentes,
  LIGNES_MAX,
  moisFini,
} from "@/lib/services/steering/ialtair-commun";
import {
  comparaisonPartielle,
  frDate,
  PAR_RAPPORT_A_L_AN,
  parRestaurant,
  classement,
} from "@/lib/services/steering/ialtair-finance-commun";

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
  /** Couverts de chaque jour (null : au moins une vente du jour n'en a pas). */
  const couvertsParJour = new Map<string, number | null>();
  /** Couverts connus de chaque jour et TTC de leurs tickets : la dépense par couvert (C19-307). */
  const assisParJour = new Map<string, { n: number; ttc: Money }>();
  for (const r of rows) {
    const deja = couvertsParJour.get(r.businessDate);
    couvertsParJour.set(r.businessDate, r.covers === null || deja === null ? null : (deja ?? 0) + r.covers);
    const table = assisParJour.get(r.businessDate) ?? { n: 0, ttc: Money.zero() };
    assisParJour.set(r.businessDate, { n: table.n + (r.covers ?? 0), ttc: table.ttc.add(Money.of(r.seatedTtc)) });
    parSite.set(r.establishmentId, (parSite.get(r.establishmentId) ?? Money.zero()).add(Money.of(r.amountHt)));
    parJour.set(r.businessDate, (parJour.get(r.businessDate) ?? Money.zero()).add(Money.of(r.amountHt)));
  }
  const jours = parJour.size,
    attendus = daysInPeriod(period);
  const rien = vide ? ["Aucune vente importée sur la période."] : [];
  const ht = Money.sum(rows.map((r) => Money.of(r.amountHt))),
    ttc = Money.sum(rows.map((r) => Money.of(r.amountTtc)));
  const assis = Money.sum(rows.map((r) => Money.of(r.seatedTtc))),
    aPart = ttc.sub(assis);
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
      // Les tickets sans couverts (bar, vente à emporter) n'y entrent pas : ils gonfleraient le ticket (C19-307).
      value: vide || couverts === 0 ? null : assis.div(couverts).round().toFixed(),
      unit: "EUR_per_cover",
      formula: "CA TTC des tickets avec couverts ÷ couverts",
      reliability: vide || couverts === 0 ? "none" : aPart.isZero() ? "high" : "medium",
      warnings: vide
        ? rien
        : couverts && !aPart.isZero()
          ? [`${formatEUR(aPart)} TTC de tickets sans couverts (bar, vente à emporter) : hors de ce calcul.`]
          : [],
    }),
    parSite,
    parJour,
    couvertsParJour,
    assisParJour,
    /** TTC des tickets sans couverts : hors de la dépense par couvert. */
    aPart,
    jours,
    attendus,
  };
}

const ecartEnPourCent = (a: Money, b: Money) => {
  const e = a.amount.minus(b.amount).div(b.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP);
  return `${e.isNegative() ? "−" : "+"}${e.abs().toString().replace(".", ",")} %`;
};
/** « Combien je fais un dimanche normal ? » : la moyenne de ces jours, sur la période dite ou les 8 dernières semaines. */
export async function caHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }): Promise<Bloc> {
  const longue = d.periode && (cesJoursLa(d.texte) || daysInPeriod(d.periode.period) >= 28) ? d.periode : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period, rangs);
  const jours = [...v.parJour].sort((a, b) => b[1].compare(a[1]));
  const moyenne = jours.length
    ? Money.sum(jours.map(([, m]) => m))
        .div(jours.length)
        .round()
    : null;
  // « Les samedis de novembre contre ceux d'octobre » : l'écart entre les deux moyennes.
  const autres = longue && d.contre && moyenne ? [...(await ventes(d, d.contre.period, rangs)).parJour.values()] : [];
  const reference = autres.length ? Money.sum(autres).div(autres.length).round() : null;
  const contre =
    reference && moyenne && !reference.isZero()
      ? ` Contre ${formatEUR(reference)} HT (${d.contre!.dit}, ${pluriel(autres.length, "jour")} de vente), soit ${ecartEnPourCent(moyenne, reference)}.`
      : "";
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
      ? `${formatEUR(moyenne)} HT en moyenne ${rangs.length > 1 ? "par jour " : ""}${dit}, sur ${pluriel(jours.length, "jour")} de vente.${longue ? ` En tout : ${formatEUR(Money.sum(jours.map(([, m]) => m)))} HT.` : ""}${contre}`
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

/** « 71,6 % du total » ; rien si le total est nul. */
const partDe = (ht: Money, total: Money) =>
  total.isZero()
    ? "0 % du total"
    : `${ht.amount.div(total.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} % du total`;

/** « En semaine ou le week-end ? », « le samedi contre le dimanche en novembre » : la moyenne par jour de chacun, sur la période dite ou les 8 dernières semaines. */
export async function sortesComparees(
  d: Demande,
  { reste, sortes }: SortesDeJours,
  sujet: "ca" | "couverts",
): Promise<Bloc> {
  const dite = lirePeriode(reste, d.today);
  const p = dite && daysInPeriod(dite.period) >= 7 ? dite : lirePeriode("8 dernieres semaines", d.today)!;
  const part = sujet === "ca" && partDeCesJours(d.texte);
  const [tout, ...lues] = await Promise.all([
    part ? ventes(d, p.period) : null,
    ...sortes.map((x) => ventes(d, p.period, x.rangs)),
  ]);
  const duTicket = sujet === "couverts" && /(?<= |^)(?:tickets?|paniers?|depens\w*)(?= |$)/.test(d.texte);
  const jours = sortes.map((x, i) => {
    const v = lues[i]!;
    const total = sujet === "ca" ? v.ca : duTicket ? v.ticket : v.couverts;
    const vide = absent(total) || !v.parJour.size;
    const somme = vide ? null : toDecimal(total.value!);
    return { ...x, v, x: duTicket ? somme : (somme?.div(v.parJour.size) ?? null) };
  });
  const dire = (x: ReturnType<typeof toDecimal>) => {
    if (sujet === "couverts" && !duTicket) return `${x.toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts`;
    return `${formatEUR(Money.of(x.toFixed(2)))} ${duTicket ? "TTC" : "HT"}`;
  };
  const connus = jours.flatMap((j) => (j.x ? [{ ...j, x: j.x }] : [])).sort((a, b) => b.x.comparedTo(a.x));
  const complet = connus.length === jours.length;
  const [haut, bas] = [connus[0], connus.at(-1)];
  const noms = jours
    .map((j) => minuscule(j.nom))
    .join(", ")
    .replace(/, ([^,]+)$/, " et $1");
  const ecart =
    haut && bas && !bas.x.isZero()
      ? haut.x.minus(bas.x).div(bas.x).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")
      : null;
  const compare = () =>
    `${haut!.nom} fait ${jours.length > 2 ? "le plus" : "plus"} : ${dire(haut!.x)} ${duTicket ? "par couvert" : "par jour en moyenne"}${haut!.dit === minuscule(haut!.nom) ? "" : ` ${haut!.dit}`}, contre ${dire(bas!.x)} ${bas!.dit}${ecart ? `, soit +${ecart} %` : ""}.`;
  const poids = () => {
    const somme = Money.sum(jours.map((j) => Money.of(j.v.ca.value!)));
    return `${majuscule(noms)} : ${formatEUR(somme)} HT, soit ${partDe(somme, Money.of(tout!.ca.value!))} (${formatEUR(Money.of(tout!.ca.value!))} HT).`;
  };
  return blocChiffres(sujet, d, p, {
    titre: majuscule(noms),
    texte: complet ? (part ? poids() : compare()) : `Il manque des ventes ou des couverts pour comparer ${noms}.`,
    chiffres: [],
    certitude: complet ? "sure" : "absente",
    sources: jours[0]!.v.ca.sources,
    tableau: {
      colonnes: ["Jours", "Jours de vente", "CA HT", "Couverts"],
      nombres: [1, 2, 3],
      lignes: jours.map((j) => [majuscule(j.dit), String(j.v.parJour.size), valeur(j.v.ca), valeur(j.v.couverts)]),
    },
    aSavoir: [
      ...(p === dite ? [] : ["Calculé sur les 8 dernières semaines entières."]),
      "Les jours sans vente importée ne comptent pas dans la moyenne.",
    ],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

type Ventes = Awaited<ReturnType<typeof ventes>>;

/** « Quel restaurant marche le mieux ? » : son nom est la réponse. */
function restaurantEnTete(d: Demande, v: Ventes) {
  if (!parRestaurant(d)) return "";
  const sites = d.sites
    .map((s) => ({ nom: s.name, ht: v.parSite.get(s.id) }))
    .filter((x): x is { nom: string; ht: Money } => !!x.ht)
    .sort((a, b) => b.ht.compare(a.ht));
  // « Et le moins bien ? » : le plus petit d'abord.
  const moindre = /(?<= |^)(?:moins|pire|dernier|plus (?:faible|petit|mauvais|calme))(?= |$)/.test(d.texte);
  const [grand, second] = sites,
    petit = sites.at(-1);
  // Une adresse fermée ce jour-là : le dire, plutôt que de donner un total sans nom.
  if (grand && !second && d.sites.length > 1)
    return `Seul ${grand.nom} a des ventes reçues sur cette période. En tout : `;
  if (!grand || !second || !petit) return "";
  return moindre
    ? `${petit.nom} vend le moins : ${formatEUR(petit.ht)} HT, soit ${partDe(petit.ht, Money.sum(sites.map((x) => x.ht)))}, contre ${formatEUR(grand.ht)} HT pour ${grand.nom}, soit ${formatEUR(grand.ht.sub(petit.ht))} de moins. En tout : `
    : `${grand.nom} vend le plus : ${formatEUR(grand.ht)} HT, soit ${partDe(grand.ht, Money.sum(sites.map((x) => x.ht)))}, contre ${formatEUR(second.ht)} HT pour ${second.nom}, soit ${formatEUR(grand.ht.sub(second.ht))} de plus. En tout : `;
}

function parEtablissement(d: Demande, v: Ventes, avant: Ventes) {
  if (absent(v.ca) || d.ids.length <= 1 || d.ids.length > 40) return {};
  return {
    tableau: {
      titre: "Par établissement",
      colonnes: ["Établissement", "CA HT", "Avant"],
      nombres: [1, 2],
      lignes: d.sites
        .map((s) => ({ s, x: v.parSite.get(s.id) ?? null, y: avant.parSite.get(s.id) ?? null }))
        .sort((a, b) => (b.x ?? Money.zero()).compare(a.x ?? Money.zero()))
        .slice(0, LIGNES_MAX)
        .map(({ s, x, y }) => [s.name, x ? formatEUR(x) : "Donnée manquante", y ? formatEUR(y) : "Donnée manquante"]),
      ...(d.sites.length > LIGNES_MAX ? { reste: `${d.sites.length - LIGNES_MAX} autres établissements.` } : {}),
    },
  };
}

/** Ventes pas encore arrivées : le dernier jour reçu, avec sa date. */
async function sansVente(d: Demande, p: PeriodeLue, dit: string) {
  const recu = dernieresVentes(d, p);
  const duRecu = recu ? await ventes(d, { from: recu, to: recu }) : null;
  return `Je n'ai aucune vente (${dit}) : je ne peux pas donner de chiffre d'affaires.${duRecu && !absent(duRecu.ca) ? ` Dernières ventes reçues : ${valeur(duRecu.ca)} HT, le ${nomJour(recu!)} ${frDate(recu!)}.` : ""}`;
}

/** Moyenne par jour ou restaurant en tête, puis le total et la comparaison demandée. */
function phraseDuCa(
  d: Demande,
  p: PeriodeLue,
  v: Ventes,
  { avant, verdict, euros, dit }: { avant: Ventes; verdict: string | null; euros: Money | null; dit: string },
) {
  // « Le CA moyen par jour » : la moyenne est la réponse, le total vient après.
  const moyenne =
    /moyen/.test(d.texte) && /jour/.test(d.texte) && v.parJour.size > 1
      ? Money.sum([...v.parJour.values()])
          .div(v.parJour.size)
          .round()
      : null;
  const tete = moyenne
    ? `${formatEUR(moyenne)} HT en moyenne par jour de vente (${v.parJour.size} jours). En tout : `
    : restaurantEnTete(d, v);
  const enEuros =
    euros && !euros.isZero()
      ? `, soit ${formatEUR(euros.isNegative() ? euros.negate() : euros)} HT de ${euros.isNegative() ? "moins" : "plus"}`
      : "";
  const rang = verdict ? classement(d, p, v.ca, avant.ca, " HT") : "";
  return `${rang}${tete}${valeur(v.ca)} HT, soit ${valeur(v.caTtc)} TTC (${dit}).${verdict ? ` C'est ${verdict}${enEuros}.` : ""}`;
}

/** D'où vient l'écart (plus de clients, ou des clients qui dépensent plus), et la meilleure journée. */
function ecartEtRecord(v: Ventes, avant: Ventes, avantDit: string, comparable: boolean) {
  const points: string[] = [];
  const dc = figureChange(v.couverts, avant.couverts),
    dt = figureChange(v.ticket, avant.ticket);
  if (dc.text && dt.text && comparable)
    points.push(
      `D'où vient l'écart (${minuscule(avantDit)}) : couverts ${dc.text.replace(/^-/, "−")}, ticket moyen ${dt.text.replace(/^-/, "−")}.`,
    );
  const meilleur = [...v.parJour].sort((a, b) => b[1].compare(a[1]))[0];
  if (v.parJour.size >= 5 && meilleur)
    points.push(`Meilleure journée : ${nomJour(meilleur[0])} ${frDate(meilleur[0])}, ${formatEUR(meilleur[1])} HT.`);
  return points;
}

/** « Et les deux ensemble ? » : la somme de deux périodes, sauf si elles ont des jours en commun. */
async function caEnsemble(d: Demande, p: PeriodeLue, autre: PeriodeLue) {
  const [une, deux] = await Promise.all([ventes(d, p.period), ventes(d, autre.period)]);
  const commun = p.period.from <= autre.period.to && autre.period.from <= p.period.to;
  const manque = commun ? null : absent(une.ca) ? p : absent(deux.ca) ? autre : null;
  const total = manque || commun ? null : Money.of(une.ca.value!).add(Money.of(deux.ca.value!));
  const [a, b] = [avecDates(minuscule(p.dit), p.period), avecDates(minuscule(autre.dit), autre.period)];
  return blocChiffres("ca", d, p, {
    titre: "Chiffre d'affaires : deux périodes ensemble",
    texte: total
      ? `${formatEUR(total)} HT pour les deux ensemble. ${majuscule(a)} : ${valeur(une.ca)}. ${majuscule(b)} : ${valeur(deux.ca)}.`
      : commun
        ? `Je n'additionne pas ces deux périodes : elles ont des jours en commun, et ces ventes compteraient deux fois.`
        : `Je ne peux pas faire la somme : aucune vente trouvée pour ${manque === p ? a : b}.`,
    chiffres: [],
    certitude: !total
      ? "absente"
      : p.enCours || autre.enCours || une.jours < 0.6 * une.attendus || deux.jours < 0.6 * deux.attendus
        ? "partielle"
        : "sure",
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

export const ca: Reponseur = async (d) => {
  const sortes = deuxSortesDeJours(d.texte);
  if (sortes) return sortesComparees(d, sortes, "ca");
  const habituels = joursHabituels(d.texte);
  if (habituels) return caHabituel(d, habituels);
  const p = periodeDe(d, "ca");
  if (aVenir(d, p)) return prevision(d);
  if (d.contre && /(?<= |^)ensemble(?= |$)/.test(d.texte)) return caEnsemble(d, p, d.contre);
  const c = references(d, p);
  const [v, avant, an] = await Promise.all([ventes(d, p.period), ventes(d, c.avant), ventes(d, c.an)]);
  const dit = p.period.from === p.period.to ? p.dit : periodeTexte(p.period);
  // Un restaurant ouvert au milieu de la période comparée : « +305 % » ne mesurerait que son ouverture (C19-295).
  const [avantPartiel, anPartiel] = absent(v.ca)
    ? [null, null]
    : await Promise.all([
        absent(avant.ca) ? null : comparaisonPartielle(d, c.avant),
        absent(an.ca) ? null : comparaisonPartielle(d, c.an),
      ]);
  const points = [
    avantPartiel ? null : evolution(v.ca, avant.ca, avecDates(minuscule(c.avantDit), c.avant)),
    // « Depuis l'ouverture » : sur plus d'un an, la même durée un an plus tôt recouvre la période et ne compare rien.
    nbJours(p.period) > 366 || anPartiel ? null : evolution(v.ca, an.ca, avecDates(minuscule(c.anDit), c.an)),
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
  const demandee = d.contre || avantDemande || anDemande;
  const partielle = anDemande ? anPartiel : avantPartiel;
  const verdict = demandee && !absent(v.ca) ? evolution(v.ca, base.ca, baseDite) : null;
  if (demandee && partielle) points.unshift(partielle);
  // L'écart en euros, seulement quand il se calcule sur des périodes finies de même nature.
  const euros =
    verdict && base.ca.value !== null && !p.enCours ? Money.of(v.ca.value!).sub(Money.of(base.ca.value)).round() : null;
  if (verdict) {
    // La comparaison dite dans la phrase n'est pas répétée dessous.
    const i = points.indexOf(`CA HT ${verdict}.`);
    if (i >= 0) points.splice(i, 1);
  }
  points.push(...ecartEtRecord(v, avant, c.avantDit, !avantPartiel));
  const compare = (k: "ca" | "couverts" | "ticket"): Chiffre => ({
    figure: v[k],
    ...(avantPartiel ? {} : { avant: avant[k], avantDit: c.avantDit }),
    ...(anPartiel ? {} : { an: an[k], anDit: c.anDit }),
  });
  return blocChiffres("ca", d, p, {
    texte: absent(v.ca) ? await sansVente(d, p, dit) : phraseDuCa(d, p, v, { avant, verdict, euros, dit }),
    points,
    chiffres: absent(v.ca) ? [] : [compare("ca"), compare("couverts"), compare("ticket")],
    certitude: absent(v.ca)
      ? "absente"
      : (demandee && partielle) || (v.jours < v.attendus && v.jours < 0.6 * v.attendus)
        ? "partielle"
        : "sure",
    aSavoir: [
      ...(!absent(v.ca) && v.jours < v.attendus
        ? [`Ventes trouvées sur ${v.jours} des ${v.attendus} jours : les autres sont fermés ou pas encore importés.`]
        : []),
      ...[...new Set([avantPartiel, anPartiel])]
        .filter((x) => x !== null && !(demandee && x === partielle))
        .map((x) => x!),
      ...(absent(v.ca) ? ["Vérifiez que votre caisse est reliée et que les ventes de ces jours sont importées."] : []),
    ],
    ...parEtablissement(d, v, avant),
    liens: [
      absent(v.ca) && hasPermission(d.ctx, "connect.view")
        ? { href: "/ventes/caisse", label: "Relier ma caisse" }
        : lienPeriode(d, "/ventes", "Voir les ventes", p),
    ],
  });
};

/* ───────── Avenir ───────── */

/** « Quel jour sera le plus fort la semaine prochaine ? » : les jours prévus, et non la moyenne des jours passés. */
export const QUEL_JOUR_SERA =
  /^(?:quel(?:le)?s? (?:sera |est )?(?:le |la )?(?:(?:meilleure?|plus (?:gros|grosse|forte?)) )?(?:jours?|journees?)(?: (?:sera|seront|va etre|vont etre))? ?(?:le |la |les )?(?:meilleure?|plus (?:forte?|calme|faible|grosse?|gros|chargee?))|(?:meilleur|pire) jour)(?= |$)/;

/** « L'année prochaine sera meilleure ? » : face aux mêmes jours, un an avant. */
const MIEUX_QU_AVANT =
  /(?<= |^)(?:meilleure?s?|mieux|pires?|moins bonn?e?s?|difficiles?|durs?|dures?|calmes?|creux|creuse|tendue?|complique\w*|mauvaise?s?|tranquilles?)(?= |$)/;

type Prevision = Awaited<ReturnType<typeof calendarForecast>>;

/** Jours où un ou plusieurs restaurants sont notés fermés. */
function joursFermes(d: Demande, f: Prevision) {
  // Un restaurant noté fermé fait baisser le total, ou le met à zéro : il est nommé (CA15-33).
  const nomDuSite = (id: string) => d.sites.find((s) => s.id === id)?.name;
  const fermes = f.days.flatMap((j) => {
    const noms = j.byEstablishment
      .flatMap((e) => (e.closed ? [nomDuSite(e.establishmentId) ?? ""] : []))
      .filter(Boolean);
    return noms.length ? [{ date: j.date, noms, tous: noms.length === j.byEstablishment.length }] : [];
  });
  const tousFermes = f.days.length > 0 && fermes.filter((x) => x.tous).length === f.days.length;
  return { fermes, tousFermes };
}
type Fermes = ReturnType<typeof joursFermes>;

function fermeturesDites(d: Demande, { fermes, tousFermes }: Fermes) {
  // « On est fermés quand ? » : les jours notés d'abord.
  return /(?<= |^)fermeture(?= |$)/.test(d.texte) && fermes.length && !tousFermes
    ? `Fermé : ${fermes
        .slice(0, 5)
        .map((x) => `${nomJour(x.date)} ${frDate(x.date)}${x.tous ? "" : ` (${x.noms.join(", ")})`}`)
        .join(", ")}${fermes.length > 5 ? ` et ${pluriel(fermes.length - 5, "autre jour", "autres jours")}` : ""}. `
    : "";
}

async function couvertsPrevus(d: Demande, total: Prevision["total"]) {
  // « Combien de couverts en février ? » : le chiffre prévu, divisé par ce que laisse un couvert d'habitude.
  const habituel =
    !absent(total) && /(?<= |^)(?:couverts?|clients?|monde|personnes?)(?= |$)/.test(d.texte)
      ? await ventes(d, moisFini(d).period)
      : null;
  const parCouvert =
    habituel && !absent(habituel.ca) && !absent(habituel.couverts) && !toDecimal(habituel.couverts.value!).isZero()
      ? toDecimal(habituel.ca.value!).div(toDecimal(habituel.couverts.value!))
      : null;
  return parCouvert?.gt(0)
    ? `Environ ${toDecimal(total.value!).div(parCouvert).toDecimalPlaces(0).toNumber().toLocaleString("fr-FR")} couverts, si chacun dépense autant qu'en ${moisFini(d).dit} (${formatEUR(Money.of(parCouvert.toFixed(2)))} HT). `
    : "";
}

/** Prévision face à une autre période : celle nommée, ou un an avant. */
async function previsionComparee(
  d: Demande,
  p: PeriodeLue,
  lue: PeriodeLue,
  total: Prevision["total"],
  classe: boolean,
) {
  // « … par rapport à l'an dernier ? » : la prévision face aux ventes déjà faites, un an avant (CA15-142).
  // Une année coupée à 92 jours se compare aux mêmes jours, un an avant.
  const unAn = comparaisons(lue.nature === "annee" ? { ...lue, nature: "plage" } : lue);
  // « … contre samedi dernier ? » : des ventes déjà faites, jamais un autre jour à venir.
  // « Mars sera meilleur que février ? » : le février qui vient, et non celui de l'an dernier.
  const moisVise =
    d.contre?.nature === "mois" && p.nature === "mois" && d.contre.period.to < d.today && !/20\d\d/.test(d.ecrit)
      ? monthOf(
          `${Number(p.entiere.from.slice(0, 4)) - (d.contre.entiere.from.slice(5, 7) >= p.entiere.from.slice(5, 7) ? 1 : 0)}${d.contre.entiere.from.slice(4)}`,
        )
      : null;
  const vise =
    moisVise && moisVise.from > d.today && moisVise.to < p.entiere.from
      ? (await calendarForecast(d.ctx, d.ids, moisVise, undefined, d.today)).total
      : null;
  const base = d.contre
    ? d.contre.period.to < d.today
      ? { jours: d.contre.period, dit: d.contre.dit }
      : null
    : PAR_RAPPORT_A_L_AN.test(d.texte) || (!classe && MIEUX_QU_AVANT.test(d.texte))
      ? { jours: unAn.an, dit: avecDates(minuscule(unAn.anDit), unAn.an) }
      : null;
  const avant = base && !absent(total) ? await ventes(d, base.jours) : null;
  // « Janvier sera mieux que décembre ? », demandé en décembre : le mois entier, avec la fin prévue (CA15-146).
  const finPrevue =
    d.contre && base && d.contre.entiere.from < d.today && d.contre.entiere.to >= d.today
      ? (await calendarForecast(d.ctx, d.ids, { from: d.today, to: d.contre.entiere.to }, undefined, d.today)).total
      : null;
  const entier =
    finPrevue && avant && !absent(avant.ca) && !absent(finPrevue)
      ? {
          ...avant.ca,
          value: Money.of(avant.ca.value!).add(Money.of(finPrevue.value!)).round().toFixed(),
        }
      : null;
  return vise && moisVise && !absent(vise) && !absent(total)
    ? evolution(total, vise, `${periodeTexte(moisVise)}, prévu à environ ${valeur(vise)} HT`)
    : base && avant && !absent(avant.ca) && (!finPrevue || entier)
      ? evolution(
          total,
          entier ?? avant.ca,
          entier ? `${base.dit} en entier (environ ${valeur(entier)} HT, fin prévue comprise)` : base.dit,
        )
      : null;
}

function joursExtremes(d: Demande, classes: Prevision["days"]) {
  if (classes.length < 2) return "";
  const dire = (j: (typeof classes)[number]) =>
    `le ${nomJour(j.date)} ${frDate(j.date)}, ${valeur(j.revenue)} HT prévus`;
  return /(?<= |^)(?:calme|faible|moins)(?= |$)/.test(d.texte)
    ? `Le plus calme devrait être ${dire(classes.at(-1)!)}. Le plus fort : ${dire(classes[0]!)}. En tout : `
    : `Le plus fort devrait être ${dire(classes[0]!)}. Le plus calme : ${dire(classes.at(-1)!)}. En tout : `;
}

/** Total impossible à prévoir : ce qui est connu, ou qui en est la cause. */
function previsionImpossible(d: Demande, f: Prevision) {
  if (f.knownTotal !== null)
    return `Prévision incomplète : ${formatEUR(Money.of(f.knownTotal))} HT sur ${pluriel(f.knownDays, "jour connu", "jours connus")} de la période. Les autres jours n'ont pas assez de ventes passées.`;
  // Un restaurant sans vente passée bloque le total de tous : il est nommé (C19-273).
  const sansPasse = d.sites.filter((s) => {
    const jours = f.days.flatMap((j) => j.byEstablishment.filter((x) => x.establishmentId === s.id && !x.closed));
    return jours.length > 0 && jours.every((x) => x.central === null);
  });
  return sansPasse.length && sansPasse.length < d.sites.length
    ? `Je ne peux pas prévoir le total : ${sansPasse.map((s) => s.name).join(", ")} n'${sansPasse.length > 1 ? "ont" : "a"} pas assez de ventes passées. Demandez la prévision d'un autre restaurant en le nommant.`
    : "Il n'y a pas assez de ventes passées pour prévoir cette période.";
}

function sansOuverture(f: Prevision) {
  const quand =
    f.days.length === 1
      ? `Fermé le ${nomJour(f.days[0]!.date)} ${frDate(f.days[0]!.date)}`
      : "Fermé sur toute la période";
  return `${quand} : aucune vente prévue.`;
}

function joursPrevus(f: Prevision) {
  const montre = f.days.slice(0, 14);
  if (montre.length < 2) return {};
  return {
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
  };
}

export const prevision: Reponseur = async (d) => {
  const p = d.periode ?? lirePeriode("semaine prochaine", d.today)!;
  // Seuls les jours à venir se prévoient : une période en cours commence aujourd'hui.
  const from = p.entiere.from < d.today ? d.today : p.entiere.from;
  if (p.entiere.to < d.today) return ca(d);
  const max = addDaysIso(from, FORECAST_MAX_DAYS - 1);
  const period = { from, to: p.entiere.to > max ? max : p.entiere.to };
  const lue: PeriodeLue = { ...p, period, entiere: period, enCours: false, parDefaut: false };
  const f = await calendarForecast(d.ctx, d.ids, period, undefined, d.today);
  const total = f.total;
  const partiel = absent(total) && f.knownTotal !== null;
  const { fermes, tousFermes } = joursFermes(d, f);
  // « Quel jour sera le plus fort ? » : le jour d'abord, le total ensuite.
  const classes = QUEL_JOUR_SERA.test(d.texte)
    ? f.days
        .filter((j) => !j.closed && j.revenue.value !== null)
        .sort((a, b) => Money.of(b.revenue.value!).compare(Money.of(a.revenue.value!)))
    : [];
  // Une année ou un semestre dépassent la limite : le total ne couvre que le début, et la phrase le dit (CA15-140).
  const coupe =
    p.entiere.to > max
      ? `Je ne prévois que ${FORECAST_MAX_DAYS} jours : ce chiffre va du ${frDate(period.from)} au ${frDate(period.to)}, pas plus loin. `
      : "";
  const dire = async () => {
    if (tousFermes) return sansOuverture(f);
    if (/(?<= |^)fermeture(?= |$)/.test(d.texte) && !fermes.length)
      return `Aucune fermeture n'est notée ${f.days.length === 1 ? "ce jour-là" : "sur cette période"} dans ALTAIR.${absent(total) ? "" : ` Environ ${valeur(total)} HT prévus.`}`;
    if (absent(total)) return previsionImpossible(d, f);
    const rang = joursExtremes(d, classes);
    const ecart = await previsionComparee(d, p, lue, total, classes.length > 0);
    const fourchette =
      f.totalLow && f.totalHigh
        ? `, entre ${formatEUR(Money.of(f.totalLow))} et ${formatEUR(Money.of(f.totalHigh))}`
        : "";
    return `${coupe}${await couvertsPrevus(d, total)}${fermeturesDites(d, { fermes, tousFermes })}${rang}${rang ? "environ" : "Environ"} ${valeur(total)} HT prévus${fourchette}.${ecart ? ` C'est ${ecart}.` : ""}${f.leftOutNote ? ` ${f.leftOutNote}` : ""}`;
  };
  return blocChiffres("prevision_ca", d, lue, {
    ...(/(?<= |^)fermeture(?= |$)/.test(d.texte) ? { titre: "Ouvert ou fermé" } : {}),
    texte: await dire(),
    chiffres: absent(total) ? [] : [{ figure: total }],
    certitude: absent(total) ? (partiel ? "partielle" : "absente") : "partielle",
    ...joursPrevus(f),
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
