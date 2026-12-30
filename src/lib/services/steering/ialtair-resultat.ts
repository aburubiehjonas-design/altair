import { deuxSortesDeJours, type SortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import {
  type OperatingResult,
  type Figure,
  type Period,
  D,
  toDecimal,
  daysInPeriod,
  Money,
  formatEUR,
  BENCHMARKS,
} from "@/lib/finance";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { type PeriodeLue, lirePeriode, nbJours, JOURS_FR, rangJour, nomJour } from "@/lib/ialtair/periode";
import { pasDeLaMoyenne, joursPresents } from "@/lib/ialtair/precision";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { minuscule, type Chiffre, evolution, valeur, avertissements, type Bloc } from "@/lib/ialtair/reponse";
import { lastSalesDays } from "@/lib/services/finance/sales";
import { getProfitBreakdown } from "@/lib/services/finance/profit";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { withSideRatios } from "@/lib/services/team/my-money";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  type Demande,
  references,
  avecDates,
  pct1,
  aVenir,
  blocChiffres,
  LIGNES_MAX,
  lienPeriode,
  type Reponseur,
  moisEntierDe,
  absent,
  periodeDe,
  achatsIncomplets,
  TROP_BEAU,
  miseEnGarde,
  ACHATS_INCOMPLETS,
  dernieresVentes,
  anneeDecoupee,
  decoupage,
  ventesCoupees,
} from "@/lib/services/steering/ialtair-commun";
import {
  PAR_RAPPORT_A_L_AN,
  comparable,
  partDesCharges,
  refusDeComparer,
  comparaisonPartielle,
  manque,
  moisDe,
  nomMois,
  douteux,
  classement,
  frDate,
} from "@/lib/services/steering/ialtair-finance-commun";
import { posteRetire } from "@/lib/services/steering/ialtair-postes";

/* ───────── Coûts et résultat ───────── */

type Cle = {
  [K in keyof OperatingResult]-?: OperatingResult[K] extends Figure ? K : never;
}[keyof OperatingResult];

export async function resultats(d: Demande, p: PeriodeLue) {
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
export function repere(f: Figure, seuil: D, nom: string): string | null {
  if (f.value === null) return null;
  const ecart = toDecimal(f.value).minus(seuil);
  const s = `${seuil.toString().replace(".", ",")} %`;
  if (ecart.abs().lt("0.5")) return `Vous êtes au niveau du repère de ${s} (${nom}).`;
  return `${pct1(ecart.abs()).replace(" %", ecart.abs().gte(2) ? " points" : " point")} ${ecart.isPositive() ? "au-dessus" : "en dessous"} du repère de ${s} (${nom}).`;
}
const USAGE = "usage courant en restauration, pas une norme";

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
    aSavoir: [
      ...lus.ecartes,
      "Seuls les jours avec des ventes comptent. Un salaire mensuel est réparti sur les jours du mois.",
    ],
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
    aSavoir: [
      ...lus.ecartes,
      "Seuls les jours avec des ventes comptent. Un salaire mensuel est réparti sur les jours du mois.",
    ],
    liens: [lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p)],
  });
}

const TROP_HAUTE =
  /(?<= |^)trop (?:haute?|elevee?|chere?|forte?|lourde?|grosse?|importante?|de (?:personnel|salaires?|masse salariale))(?= |$)/;

/** « Je suis dans les clous sur le personnel ? » : « oui » veut dire sous le repère, à l'inverse de « trop haute ? ». */
const DANS_LES_CLOUS = /(?<= |^)dans les clous(?= |$)/;

type Resultat = Awaited<ReturnType<typeof resultats>>["r"];

/** Ce qui dépasse le repère, en euros. */
const auDessus = (r: Resultat, seuil: D) =>
  Money.of(r.payrollChargesHt.value!).sub(Money.of(r.revenueHt.value!).mul(seuil).div(100)).round();

/** Le personnel face au repère, son évolution, et ce qu'il faudrait en moins. */
function faceAuRepere(r: Resultat, seuil: D, lequel: string, evolue: string | null) {
  const points: string[] = [];
  const x = repere(r.laborCostRatio, seuil, lequel);
  if (x) points.push(x);
  if (evolue) points.push(`Coût du personnel ${evolue}.`);
  if (r.laborCostRatio.value !== null && !absent(r.revenueHt)) {
    const trop = auDessus(r, seuil);
    if (trop.amount.gt(0))
      points.push(`Pour revenir au repère avec ce CA, il faudrait ${formatEUR(trop)} de coût en moins sur la période.`);
  }
  return points;
}

/** « Ma masse salariale est trop haute ? » : le verdict d'abord, puis le montant (C15-960). */
function tropHaute(texte: string, r: Resultat, seuil: D) {
  const clous = DANS_LES_CLOUS.test(texte);
  if (r.laborCostRatio.value === null || !(clous || TROP_HAUTE.test(texte))) return "";
  const dit = `le repère de ${seuil.toString().replace(".", ",")} %`;
  if (clous)
    return toDecimal(r.laborCostRatio.value).lte(seuil)
      ? `Oui, vous êtes sous ${dit}. `
      : `Non, vous dépassez ${dit}. Pour y revenir avec ce CA : ${formatEUR(auDessus(r, seuil))} de moins. `;
  return toDecimal(r.laborCostRatio.value).lte(seuil)
    ? `Non, elle est sous ${dit} : rien n'oblige à la baisser. `
    : `Oui, elle dépasse ${dit}. Pour y revenir avec ce CA : ${formatEUR(auDessus(r, seuil))} de moins. `;
}

/** Une hausse des salaires de tous, sur un mois et sur un an. */
function coutDUneHausse(r: Resultat, hausse: string, p: PeriodeLue) {
  const plus = Money.of(r.payrollChargesHt.value!).mul(toDecimal(hausse.replace(",", ".")).div(100));
  return {
    titre: "Coût d'une augmentation",
    texte: `Environ ${formatEUR(plus.round())} de plus par mois, soit ${formatEUR(plus.mul(12).round())} sur un an : ${hausse} % de ${valeur(r.payrollChargesHt)}, le coût du personnel sur ${minuscule(p.dit)}.`,
    certitude: "partielle" as const,
    aSavoir: [
      "Estimation : salaires et cotisations montent ensemble, du même pourcentage. Votre cabinet de paie donne le coût exact.",
    ],
  };
}

/** « Le personnel a coûté 12 000 €, soit 31 % du CA HT » : verdict, moyenne et réserve devant. */
function personnelDit(
  d: Demande,
  p: PeriodeLue,
  r: Resultat,
  x: { verdict: string; parJour: string; sup: string; evolue: string | null },
) {
  const parmi = partDesCharges(d.texte, r, r.payrollChargesHt.value!);
  const reserve = x.sup || pasPrevu(d, p);
  return `${x.verdict}${x.parJour}${reserve ? `${reserve}le` : "Le"} personnel ${aVenir(d, p) ? "devrait coûter" : "a coûté"} ${valeur(r.payrollChargesHt)}${absent(r.laborCostRatio) ? "" : `, soit ${valeur(r.laborCostRatio)} du CA HT`}${aVenir(d, p) ? ", d'après les seuls horaires déjà posés" : ""}.${parmi ? ` ${parmi}` : ""}${x.evolue ? ` C'est ${x.evolue}.` : ""}`;
}

export const personnel: Reponseur = async (d) => {
  if (/(?<= |^)(?:quels? jours?|par jour de la semaine|jour par jour)(?= |$)/.test(d.texte)) {
    const parJour = await personnelParJour(d);
    if (parJour) return parJour;
  }
  const sortes = deuxSortesDeJours(d.texte);
  const comparees = sortes && (await coutsCompares(d, sortes, "personnel"));
  if (comparees) return comparees;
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
  // Une comparaison demandée est la réponse : elle passe dans la phrase principale.
  const e = connu ? evolution(r.payrollChargesHt, avant.payrollChargesHt, minuscule(c.avantDit)) : null;
  const points = connu ? faceAuRepere(r, seuil, perso ? "votre propre seuil" : USAGE, d.contre ? null : e) : [];
  // « Une augmentation de 10 % pour tout le monde » : ce pourcentage des salaires du dernier mois fini (CA15-163).
  const hausse = connu ? /(?<= )augmentee de (\d{1,2}(?:,\d+)?) %/.exec(d.texte)?.[1] : undefined;
  if (hausse)
    return blocChiffres("personnel", d, p, {
      ...coutDUneHausse(r, hausse, p),
      chiffres: [k("payrollChargesHt")],
      liens: [lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p)],
    });
  const verdict = connu ? tropHaute(d.texte, r, seuil) : "";
  // « Heures supplémentaires de l'équipe » : seul le coût total est connu ici, et la réponse commence par le dire.
  const sup = /heures? sup|heures? complementaires?|heures? majorees?/.test(d.texte)
    ? "Je ne compte pas les heures supplémentaires à part : elles sont dans les pages Heures de RH. Pour situer : "
    : "";
  const parJour =
    connu && /(?<= |^)(?:par|chaque) jour(?= |$)/.test(d.texte) && nbJours(p.period) > 1
      ? `Environ ${formatEUR(Money.of(r.payrollChargesHt.value!).div(nbJours(p.period)).round())} par jour, jours de fermeture compris. `
      : "";
  // « Combien je vais payer de salaires en janvier ? » : rien n'est encore posé, le dernier mois complet sert de repère.
  // Un mois commencé sans aucune heure posée est dans le même cas (C19-489).
  const dernier = !connu && (aVenir(d, p) || p.enCours) ? lirePeriode("le mois dernier", d.today) : null;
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
  const lePersonnel = connu ? personnelDit(d, p, r, { verdict, parJour, sup, evolue: e && d.contre ? e : null }) : null;
  return blocChiffres("personnel", d, p, {
    texte:
      lePersonnel ??
      "Je n'ai pas de coût du personnel sur cette période : aucun salaire comptable, ni heures planifiées avec un taux horaire.",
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

/**
 * « Ma marge sera de combien en avril ? » (CA15-149) : seules les ventes sont prévues. La réponse le dit, puis donne le dernier
 * mois complet pour situer.
 */
export async function pasEncoreConnu(
  d: Demande,
  p: PeriodeLue,
  quoi: string,
  dire: (r: Awaited<ReturnType<typeof resultats>>["r"]) => string | null,
) {
  // Le 4 janvier, « en janvier » a commencé sans aucune vente reçue : même réponse (C19-490).
  const commence = !aVenir(d, p);
  if (commence && !(p.enCours && absent((await resultats(d, p)).r.revenueHt))) return null;
  const dernier = lirePeriode("le mois dernier", d.today)!;
  const { r } = await resultats(d, { ...dernier, parDefaut: true });
  const situe = dire(r);
  return `Je ne prévois pas ${quoi} : ${commence ? "aucune vente de cette période n'est encore reçue" : "cette période n'a pas commencé"}, et je ne prévois que les ventes.${situe ? ` Pour situer, ${minuscule(dernier.dit)} : ${situe}.` : ""}`;
}

export const matiere: Reponseur = async (d) => {
  const p = periodeDe(d, "matiere");
  const { r, avant, c, k } = await resultats(d, p);
  const plusTard = absent(r.costOfGoods)
    ? await pasEncoreConnu(d, p, "le coût des marchandises", (m) =>
        absent(m.costOfGoods) ? null : `${valeur(m.costOfGoods)} de marchandises`,
      )
    : null;
  const connu = !absent(r.costOfGoods);
  const e = comparable(r, avant) ? evolution(r.costOfGoods, avant.costOfGoods, minuscule(c.avantDit)) : null;
  return blocChiffres("matiere", d, p, {
    texte: connu
      ? `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}Les marchandises ont coûté ${valeur(r.costOfGoods)} : ${r.foodOnSide ? `nourriture ${valeur(r.foodCostRatio)} des ventes de nourriture, boissons ${valeur(r.beverageCostRatio)} des ventes de boissons` : `nourriture ${valeur(r.foodCostRatio)} et boissons ${valeur(r.beverageCostRatio)} du CA HT`}.${e && d.contre ? ` C'est ${e}.` : ""}`
      : (plusTard ?? "Je n'ai pas de coût des marchandises : aucune facture d'achat sur cette période."),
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
  const plusTard = absent(r.grossMargin)
    ? await pasEncoreConnu(d, p, "la marge", (m) =>
        absent(m.grossMargin)
          ? null
          : `${valeur(m.grossMargin)} de marge brute${absent(m.grossMarginRate) ? "" : `, soit ${valeur(m.grossMarginRate)} du CA HT`}`,
      )
    : null;
  const e = comparable(r, avant) ? evolution(r.grossMargin, avant.grossMargin, minuscule(c.avantDit)) : null;
  // « Ma marge a augmenté ? » sans comparaison possible : la réponse le dit au lieu de donner le chiffre seul.
  const sansEcart =
    !e &&
    !absent(r.grossMargin) &&
    (d.contre || /(?<= |^)(?:augmente|baisse|monte|progresse|recule|diminue)\w*(?= |$)/.test(d.texte))
      ? ` Je ne peux pas dire si elle a bougé : ${absent(avant.grossMargin) ? "je n'ai pas les chiffres de cette période" : "des achats manquent"}.`
      : "";
  // « Marge moyenne par jour ? » : la moyenne d'abord, le total ensuite (C19-423).
  const parJour =
    !absent(r.grossMargin) && nbJours(p.period) > 1 && /(?<= |^)(?:par|chaque) jour(?= |$)/.test(d.texte)
      ? `Environ ${formatEUR(Money.of(r.grossMargin.value!).div(nbJours(p.period)).round())} HT par jour, en comptant tous les jours du calendrier. `
      : "";
  // « Marge brute par couvert » : répartie sur les couverts servis (C19-451).
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  const parCouvert =
    !absent(r.grossMargin) && servis?.gt(0) && /(?<= |^)par (?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte)
      ? `Environ ${formatEUR(Money.of(r.grossMargin.value!).div(servis).round())} HT de marge brute par couvert, pour ${valeur(r.covers)} couverts. `
      : "";
  return blocChiffres("marge", d, p, {
    texte: absent(r.grossMargin)
      ? (plusTard ?? "Je ne peux pas calculer la marge brute : il manque les ventes ou les achats de la période.")
      : `${achatsIncomplets(r) ? `${TROP_BEAU} ` : ""}${parJour}${parCouvert}Marge brute : ${valeur(r.grossMargin)}, soit ${valeur(r.grossMarginRate)} du CA HT, une fois les marchandises payées.${e && d.contre ? ` C'est ${e}.` : ""}${sansEcart}`,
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
      : `${miseEnGarde(r)}${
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
  // Un mois en cours, ou sans ses achats, fausserait la moyenne (C19-422).
  const finis = connus.filter(
    ({ m, r }) =>
      m.from.endsWith("-01") &&
      m.to === monthOf(m.from).to &&
      m.to < d.today &&
      !ventesCoupees(d, m.to) &&
      !achatsIncomplets(r),
  );
  const moyenne =
    finis.length > 1 && (/(?<= |^)(?:par mois|en moyenne)(?= |$)/.test(d.texte) || pasDeLaMoyenne(d.texte))
      ? `${formatEUR(
          Money.sum(finis.map(({ r }) => Money.of(r.operatingResult.value!)))
            .div(finis.length)
            .round(),
        )} par mois en moyenne, sur ${finis.length} mois finis. `
      : "";
  // « Quel mois j'ai gagné le plus ? » : le meilleur d'abord, et non le plus faible (C19-333).
  const gagnant =
    connus.length > 1 &&
    !!sur &&
    /(?<= |^)(?:gagne\w* (?:\w+ )?le plus|meilleure?s?|plus rentables?)(?= |$)/.test(d.texte);
  // « Combien de temps pour rembourser 20 000 € ? » : le résultat moyen d'un mois, face à cette somme (tour 140).
  const somme = /(?<= |^)rembourser (\d{3,7}) ?€/.exec(d.texte)?.[1];
  const duMois =
    finis.length > 1 ? Money.sum(finis.map(({ r }) => Money.of(r.operatingResult.value!))).div(finis.length) : null;
  const enUnMois = !!somme && !!duMois && duMois.compare(Money.of(somme)) >= 0;
  const retour = !somme
    ? ""
    : enUnMois
      ? `Moins d'un mois de résultat suffit pour retrouver ${formatEUR(Money.of(somme))}, si tout le résultat y passe. `
      : duMois?.amount.gt(0)
        ? `Environ ${pluriel(Number(Money.of(somme).amount.div(duMois.amount).toDecimalPlaces(0, D.ROUND_UP).toString()), "mois", "mois")} de résultat pour retrouver ${formatEUR(Money.of(somme))}, si tout le résultat y passe. `
        : `Je ne peux pas dire quand vous retrouverez ${formatEUR(Money.of(somme))} : le résultat moyen d'un mois n'est pas connu, ou il est en perte. `;
  // « Bénéfice net par mois » : l'impôt se calcule sur l'année, ce tableau est avant impôt et il le dit (C19-437).
  const avantImpot =
    connus.length && /(?<= |^)(?:resultat|benefice) net(?= |$)/.test(d.texte)
      ? "Avant impôt : il se calcule sur l'année, je ne le répartis pas mois par mois. "
      : "";
  return blocChiffres("resultat", d, p, {
    titre: "Résultat estimé, mois par mois",
    texte: !connus.length
      ? "Je ne peux pas estimer le résultat : il manque les ventes ou les charges de cette période."
      : retour +
        avantImpot +
        moyenne +
        (pertes.length
          ? `${pertes.length > 1 ? `${pertes.length} mois en perte estimée` : "Un mois en perte estimée"} : ${pertes.map(dit).join(", ")}.`
          : `${gagnant ? `Votre meilleur mois : ${dit(sur!)}. ` : ""}Aucun mois en perte parmi les ${connus.length} connus. Le plus faible : ${dit(rang.at(-1)!)}.`),
    points: [
      ...(connus.length > 1 && sur && !(gagnant && !pertes.length) ? [`Meilleur mois : ${dit(sur)}.`] : []),
      ...rang
        .slice(0, sur ? rang.indexOf(sur) : 0)
        .map((x) => `${majuscule(nomMois(x.m.from))} n'est pas classé : des achats manquent.`),
    ],
    chiffres: [],
    certitude: !connus.length ? "absente" : somme || flous || connus.length < lus.length ? "partielle" : "sure",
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

/** « Quel trimestre a été le plus rentable ? » (C19-333) : le résultat estimé de chaque trimestre ; celui en cours n'est pas classé. */
async function resultatParTrimestre(d: Demande): Promise<Bloc> {
  const { mois, nom: duree } = decoupage(d);
  const p =
    d.periode && moisDe(d.periode).length > 3 && d.periode.period.from <= d.today
      ? d.periode
      : anneeDecoupee(d.texte, d.today, mois);
  const par = new Map<string, Period>();
  for (const m of moisDe(p)) {
    const n = Math.floor((Number(m.from.slice(5, 7)) - 1) / mois) + 1;
    const nom = `${n === 1 ? "1er" : `${n}e`} ${duree} ${m.from.slice(0, 4)}`;
    par.set(nom, { from: par.get(nom)?.from ?? m.from, to: m.to });
  }
  const lus = await Promise.all(
    [...par].slice(-8).map(async ([nom, t]) => {
      const debut = (Number(t.from.slice(5, 7)) - 1) % mois === 0;
      return {
        nom,
        plein:
          debut && t.to === monthOf(addDaysIso(t.from, mois * 30 - 20)).to && t.to < d.today && !ventesCoupees(d, t.to),
        r: await getOperatingResult(d.ctx, d.ids, t),
      };
    }),
  );
  const connus = lus.filter(({ r }) => !absent(r.operatingResult) && !absent(r.revenueHt));
  const rang = connus
    .filter((x) => x.plein)
    .sort((a, b) => Money.of(b.r.operatingResult.value!).compare(Money.of(a.r.operatingResult.value!)));
  const surs = rang.filter(({ r }) => !achatsIncomplets(r));
  const dit = (x: (typeof connus)[number]) => `${x.nom} (${valeur(x.r.operatingResult)})`;
  return blocChiffres("resultat", d, p, {
    titre: `Résultat estimé, ${duree} par ${duree}`,
    texte:
      surs.length > 1
        ? `Le plus rentable : ${dit(surs[0]!)}. Le moins rentable : ${dit(surs.at(-1)!)}.`
        : `Il n'y a pas assez de ${duree}s finis et complets pour les comparer.`,
    points: rang
      .filter((x) => !surs.includes(x))
      .map((x) => `${majuscule(x.nom)} n'est pas classé : des achats manquent.`),
    chiffres: [],
    certitude: surs.length < 2 ? "absente" : rang.some(({ r }) => douteux(r)) ? "partielle" : "sure",
    sources: connus[0]?.r.operatingResult.sources,
    ...(connus.length
      ? {
          tableau: {
            colonnes: [majuscule(duree), "CA HT", "Résultat estimé"],
            nombres: [1, 2],
            lignes: connus.map((x) => [
              `${x.nom}${x.plein ? "" : " (incomplet)"}`,
              valeur(x.r.revenueHt),
              valeur(x.r.operatingResult),
            ]),
          },
        }
      : {}),
    aSavoir: [
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

/**
 * Les restaurants qui ont des ventes jour par jour. Un restaurant dont le chiffre d'affaires vient du comptable, au mois, n'apporte
 * que ses charges à chaque journée : tous les jours semblaient en perte (C19-284).
 */
async function avecVentesParJour(d: Demande, p: PeriodeLue): Promise<{ d: Demande; ecartes: string[] }> {
  if (d.sites.length < 2) return { d, ecartes: [] };
  const vendus = await lastSalesDays(d.ctx, d.ids, p.period);
  const sites = d.sites.filter((s) => vendus.has(s.id));
  if (!sites.length || sites.length === d.sites.length) return { d, ecartes: [] };
  return {
    d: { ...d, sites, ids: sites.map((s) => s.id) },
    ecartes: d.sites.filter((s) => !sites.includes(s)).map((s) => s.name),
  };
}
const direEcartes = (noms: readonly string[]) =>
  noms.length ? [`Sans ventes jour par jour, non compris : ${noms.join(", ")}.`] : [];

/**
 * Ce que coûte et rapporte chaque jour de la semaine, en moyenne sur la période (jours avec des ventes seulement). Les
 * marchandises suivent le taux de toute la période : comptées à la date des factures, elles pèseraient sur le jour de
 * livraison. Null : droits, achats ou salaires manquants.
 */
export async function joursTypes(tous: Demande, p: PeriodeLue) {
  if (!hasPermission(tous.ctx, "finance.view")) return null;
  const { d, ecartes } = await avecVentesParJour(tous, p);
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
  return {
    jours,
    ecartes: direEcartes(ecartes),
    incomplet: achatsIncomplets(total.line),
    sources: total.line.profitBeforeTax.sources,
  };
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
      ...(lus?.ecartes ?? []),
      ...(longue ? [] : ["Moyenne des huit dernières semaines."]),
      "Le loyer et les autres charges fixes sont répartis sur tous les jours, et les marchandises suivent les ventes de chaque jour.",
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p)],
  });
}

/** « Masse salariale en semaine contre le week-end », « bénéfice du samedi contre le dimanche » : la moyenne par jour des deux. */
async function coutsCompares(
  d: Demande,
  { reste, sortes }: SortesDeJours,
  sujet: "personnel" | "resultat",
): Promise<Bloc | null> {
  const dite = lirePeriode(reste, d.today);
  const longue = dite && daysInPeriod(dite.period) >= 28 ? dite : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const lus = await joursTypes(d, p);
  const cle = sujet === "personnel" ? "equipe" : "resultat";
  const mesures = sortes.map((s) => {
    const jours = (lus?.jours ?? []).filter((x) => s.rangs.includes(x.rang));
    const n = jours.reduce((t, x) => t + x.n, 0);
    const total = (c: "ca" | "equipe" | "resultat") => Money.sum(jours.map((x) => x[c].mul(x.n)));
    const ca = total("ca");
    return {
      ...s,
      n,
      moyenne: n ? total(cle).div(n).round() : null,
      part: ca.amount.gt(0) ? pct1(total(cle).amount.div(ca.amount).times(100)).replace(/^-/, "−") : "Donnée manquante",
    };
  });
  if (!lus || mesures.some((x) => !x.moyenne)) return null;
  const dire = (x: (typeof mesures)[number]) => `${formatEUR(x.moyenne!)} ${x.dit} (${x.part} du CA HT)`;
  const noms = mesures
    .map((x) => minuscule(x.nom))
    .join(", ")
    .replace(/, ([^,]+)$/, " et $1");
  const beau = sujet === "resultat" && lus.incomplet;
  return blocChiffres(sujet, d, p, {
    titre: `${sujet === "personnel" ? "Coût du personnel" : "Résultat estimé"} : ${noms}`,
    texte: `${beau ? `${TROP_BEAU} ` : ""}En moyenne par jour, environ ${mesures.map(dire).join(", contre ")}.`,
    points: beau ? [ACHATS_INCOMPLETS] : [],
    chiffres: [],
    certitude: "partielle",
    sources: lus.sources,
    tableau: {
      colonnes: [
        "Jours",
        sujet === "personnel" ? "Personnel moyen" : "Résultat moyen",
        "Part du CA HT",
        "Jours comptés",
      ],
      nombres: [1, 2, 3],
      lignes: mesures.map((x) => [majuscule(x.dit), formatEUR(x.moyenne!), x.part, String(x.n)]),
    },
    aSavoir: [
      ...lus.ecartes,
      ...(longue ? [] : ["Moyenne des huit dernières semaines."]),
      "Seuls les jours avec des ventes comptent. Un salaire mensuel est réparti sur les jours du mois.",
    ],
    liens: [
      sujet === "personnel"
        ? lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p)
        : lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p),
    ],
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
      ...(lus?.ecartes ?? []),
      "Moyenne des huit dernières semaines. Le loyer et les autres charges fixes sont répartis sur tous les jours, et les marchandises suivent les ventes de chaque jour.",
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p)],
  });
}

/**
 * « Combien de jours j'ai perdu de l'argent en novembre ? » : les jours de vente en perte, comptés et nommés (C19-282). Avec
 * `gain`, les jours qui ont rapporté (CA19-243) ; avec `extreme`, le seul jour le plus bas ou le plus haut (CA19-241).
 */
async function joursEnPerte(tous: Demande, gain = false, extreme = false): Promise<Bloc> {
  const p = periodeDe(tous, "resultat");
  const { d, ecartes } = await avecVentesParJour(tous, p);
  // Mois par mois : la part des marchandises est celle du mois, et une année entière se lit aussi.
  const mois: Period[] = [];
  for (let m = monthOf(p.period.from); m.from <= p.period.to; m = monthOf(addDaysIso(m.to, 1)))
    mois.push({
      from: m.from < p.period.from ? p.period.from : m.from,
      to: m.to > p.period.to ? p.period.to : m.to,
    });
  const lectures = await Promise.all(
    mois.map((m) => getProfitBreakdown(d.ctx, d.ids, m, { granularity: "day", compare: "none" })),
  );
  let ouverts = 0;
  const lus = lectures.flatMap(({ rows, total }) => {
    const { revenueHt, costOfGoods } = total.line;
    const jours = rows.filter((x) => !absent(x.line.revenueHt) && !Money.of(x.line.revenueHt.value!).isZero());
    ouverts += jours.length;
    if (absent(revenueHt) || absent(costOfGoods) || !toDecimal(revenueHt.value!).gt(0)) return [];
    const taux = toDecimal(costOfGoods.value!).div(toDecimal(revenueHt.value!));
    return jours.flatMap((x) => {
      const { payroll, otherCharges } = x.line;
      if (absent(payroll) || absent(otherCharges)) return [];
      const ca = Money.of(x.line.revenueHt.value!);
      const reste = ca.sub(ca.mul(taux)).sub(Money.of(payroll.value!)).sub(Money.of(otherCharges.value!)).round();
      return [{ jour: x.period.from, ca, reste }];
    });
  });
  const connu = lus.length > 0;
  const bon = (x: Money) => !x.isNegative() && !x.isZero();
  const pertes = lus
    .filter((x) => (gain ? bon(x.reste) : x.reste.isNegative()))
    .sort((a, b) => (gain ? b.reste.compare(a.reste) : a.reste.compare(b.reste)));
  const nomme = (jour: string) => `${JOURS_FR[rangJour(jour)]!} ${jour.split("-").reverse().join("/")}`;
  // Aucun jour du côté demandé : le plus proche est donné, sans le présenter comme une perte ou un gain.
  const moindre = [...lus].sort((a, b) => (gain ? b.reste.compare(a.reste) : a.reste.compare(b.reste)))[0];
  const total = formatEUR(Money.sum(pertes.map((x) => (x.reste.isNegative() ? x.reste.negate() : x.reste))));
  const compte = pertes.length
    ? `${pluriel(pertes.length, "jour")} ${gain ? "avec un gain" : "en perte"} sur ${pluriel(lus.length, "jour")} de vente, pour ${total} en tout.`
    : `Aucun jour ${gain ? "avec un gain" : "en perte"} sur ${pluriel(lus.length, "jour")} de vente.`;
  const seul = pertes[0]
    ? `Le jour où vous avez ${gain ? "gagné" : "perdu"} le plus : ${nomme(pertes[0].jour)}, ${formatEUR(gain ? pertes[0].reste : pertes[0].reste.negate())} de ${gain ? "gain" : "perte"} estimé${gain ? "" : "e"}. `
    : moindre
      ? `Le ${gain ? "meilleur" : "plus faible"} : ${nomme(moindre.jour)}, ${formatEUR(moindre.reste)}. `
      : "";
  const beau = connu && lectures.some((x) => achatsIncomplets(x.total.line));
  return blocChiffres("resultat", d, p, {
    titre: gain ? "Jours avec un gain" : "Jours en perte",
    texte: !connu
      ? "Je ne peux pas estimer le résultat de chaque jour : il manque les ventes, les achats ou les salaires de cette période."
      : `${beau ? `${TROP_BEAU} ` : ""}${extreme ? (pertes.length ? `${seul}${compte}` : `${compte} ${seul}`.trim()) : compte}`,
    points: beau ? [ACHATS_INCOMPLETS] : [],
    chiffres: [],
    certitude: connu ? "partielle" : "absente",
    sources: lectures[0]?.total.line.profitBeforeTax.sources ?? [],
    ...(pertes.length && connu
      ? {
          tableau: {
            colonnes: ["Jour", "Ventes HT", "Résultat estimé"],
            nombres: [1, 2],
            lignes: pertes
              .slice(0, LIGNES_MAX)
              .map((x) => [majuscule(nomme(x.jour)), formatEUR(x.ca), formatEUR(x.reste)]),
            ...(pertes.length > LIGNES_MAX
              ? { reste: `${pluriel(pertes.length - LIGNES_MAX, "autre jour", "autres jours")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      ...direEcartes(ecartes),
      ...(connu && lus.length < ouverts
        ? [
            `${pluriel(ouverts - lus.length, "jour")} de vente sans résultat estimé : il manque les achats ou les salaires.`,
          ]
        : []),
      "Les jours sans vente ne sont pas comptés. Le loyer et les autres charges fixes sont répartis sur tous les jours, et les marchandises suivent les ventes de chaque jour.",
      "Estimation de gestion d'ALTAIR, avant impôt sur les bénéfices. Votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/benefice", "Bénéfice par jour", p)],
  });
}

/** Jours en perte, impôt, ou résultat par trimestre, par mois et par jour : la question demande un découpage. */
async function resultatDecoupe(d: Demande): Promise<Bloc | null> {
  if (/(?<= |^)combien de jours (?:\w+ ){0,4}(?:pertes?|perdu|perds|perd|dans le rouge)(?= |$)/.test(d.texte))
    return joursEnPerte(d);
  if (/(?<= |^)combien de jours (?:j ai gagne|(?:\w+ ){0,4}dans le vert)(?= |$)/.test(d.texte))
    return joursEnPerte(d, true);
  const extreme = /(?<= |^)le jour ou j ai (perdu|gagne) le plus d argent(?= |$)/.exec(d.texte);
  if (extreme) return joursEnPerte(d, extreme[1] === "gagne", true);
  if (/(?<= |^)impots?(?= |$)/.test(d.texte)) return impot(d, periodeDe(d, "resultat"));
  if (/(?<= |^)(?:par|chaque|quel|meilleur|pire) (?:tri|se)mestre(?= |$)/.test(d.texte)) return resultatParTrimestre(d);
  if (
    /(?<= |^)(?:quels? mois|par mois|mois par mois|chaque mois|(?:meilleur|pire) mois)(?= |$)/.test(d.texte) ||
    pasDeLaMoyenne(d.texte) === "mois" ||
    (/evolu/.test(d.texte) && !!d.periode && moisDe(d.periode).length > 1)
  )
    return resultatParMois(d);
  if (/(?<= |^)(?:quels? jours?(?! du mois)|(?:meilleur|pire) jour|chaque jour de la semaine)(?= |$)/.test(d.texte))
    return resultatParJour(d);
  return null;
}

/** Ce qui manque pour estimer le résultat, avec les ventes connues. */
function sansResultat(r: Resultat, recu: string | null) {
  const manquant = absent(r.revenueHt) ? "aucune vente" : "aucune charge connue (salaires, loyer, factures…)";
  return `Je ne peux pas estimer le résultat : ${manquant} sur cette période.${absent(r.revenueHt) ? "" : ` Vos ventes : ${valeur(r.revenueHt)} HT.`}${recu ? ` Dernières ventes reçues : le ${nomJour(recu)} ${frDate(recu)}.` : ""}`;
}

/** Le résultat, une charge remise dedans. */
function resultatHors(r: Resultat, retire: NonNullable<ReturnType<typeof posteRetire>>) {
  const remis = Money.sum(
    r.chargesByCategory.filter((x) => retire.libelle.test(normaliser(x.label))).map((x) => Money.of(x.amountHt)),
  );
  return {
    titre: `Résultat hors ${retire.dit}`,
    texte: remis.isZero()
      ? `Aucune charge « ${retire.dit} » n'est connue sur cette période. Résultat estimé : ${valeur(r.operatingResult)}.`
      : `${miseEnGarde(r)}${formatEUR(Money.of(r.operatingResult.value!).add(remis))} sans compter ce poste (${retire.dit}) : ${valeur(r.operatingResult)} de résultat estimé, plus ${formatEUR(remis)} HT.`,
    certitude: "partielle" as const,
    aSavoir: [...manque(r), "C'est un calcul pour comparer : cette charge reste à payer."],
  };
}

const ecartRefuse = (d: Demande, r: Resultat, avant: Resultat) =>
  d.contre && !comparable(r, avant) ? refusDeComparer(d.contre.dit, "des achats manquent") : "";

export const resultat: Reponseur = async (d) => {
  const decoupe = await resultatDecoupe(d);
  if (decoupe) return decoupe;
  const sortes = deuxSortesDeJours(d.texte);
  const comparees = sortes && (await coutsCompares(d, sortes, "resultat"));
  if (comparees) return comparees;
  const habituels = joursPresents(d.texte);
  if (habituels) return resultatHabituel(d, habituels);
  // « Combien je gagne en ce moment ? » : le mois, et non la journée qui commence.
  const p = periodeDe(/(?<= |^)en ce moment(?= |$)/.test(d.texte) ? { ...d, periode: null } : d, "resultat");
  const { r, avant, c, k } = await resultats(d, p);
  const connu = !absent(r.operatingResult) && !absent(r.revenueHt);
  const perte = connu && r.operatingResult.value!.startsWith("-");
  const partielle = connu && !absent(avant.revenueHt) ? await comparaisonPartielle(d, c.avant, avant) : null;
  const e =
    comparable(r, avant) && !partielle
      ? evolution(r.operatingResult, avant.operatingResult, minuscule(c.avantDit))
      : null;
  // « Combien je gagne par client ? » : le même résultat, réparti sur les couverts servis.
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  const parCouvert =
    connu && servis?.gt(0) && /(?<= |^)par (?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte)
      ? `${perte ? "Vous perdez" : "Il vous reste"} environ ${formatEUR(Money.of(r.operatingResult.value!.replace("-", "")).div(servis).round())} HT par couvert, pour ${valeur(r.covers)} couverts. `
      : "";
  // « Résultat de novembre sans le loyer » : ce poste remis dans le résultat.
  const retire = connu ? posteRetire(d.texte) : null;
  if (retire)
    return blocChiffres("resultat", d, p, {
      ...resultatHors(r, retire),
      chiffres: [k("operatingResult"), k("revenueHt"), k("chargesHt", true)],
      liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
    });
  // « Combien je gagne par jour ? » : la moyenne d'abord, le total ensuite.
  const jours = nbJours(p.period);
  const parJour =
    connu && jours > 1 && /(?<= |^)(?:par|chaque) jour(?= |$)/.test(d.texte)
      ? `${perte ? "Vous perdez" : "Il vous reste"} environ ${formatEUR(Money.of(r.operatingResult.value!.replace("-", "")).div(jours).round())} HT par jour, en moyenne sur ${jours} jours. `
      : "";
  // L'écart demandé et refusé se dit en premier : la réponse n'est pas celle attendue (C15-1178).
  const sansEcart = connu ? ecartRefuse(d, r, avant) : "";
  return blocChiffres("resultat", d, p, {
    texte: connu
      ? perte
        ? `${sansEcart}${parJour}${parCouvert}${suite(pasPrevu(d, p), "Perte estimée")} de ${valeur(r.operatingResult).replace(/^[−-]/, "")} : les charges connues dépassent les ventes.`
        : `${sansEcart}${miseEnGarde(r)}${parJour}${parCouvert}${e ? classement(d, p, r.operatingResult, avant.operatingResult, "") : ""}${suite(pasPrevu(d, p), "Résultat estimé")} : ${valeur(r.operatingResult)}, soit ${valeur(r.operatingMargin)} du CA HT.${e && d.contre ? ` C'est ${e}.` : ""}`
      : sansResultat(r, dernieresVentes(d, p)),
    points: connu
      ? [
          `${valeur(r.revenueHt)} de ventes HT moins ${valeur(r.chargesHt)} de charges.`,
          ...(e && !(d.contre && !perte) ? [`Résultat ${e}.`] : []),
          ...(partielle ? [partielle] : []),
        ]
      : [],
    chiffres: connu ? [k("operatingResult"), k("revenueHt"), k("chargesHt", true)] : [],
    certitude: connu ? (douteux(r) || sansEcart ? "partielle" : "sure") : "absente",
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
