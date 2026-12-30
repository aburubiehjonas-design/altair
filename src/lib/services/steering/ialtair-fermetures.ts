/** Réponses d'IA.LTAIR sur les jours particuliers : une fermeture à chiffrer, les ventes des jours fériés. Lecture seule. */
import { D, Money, formatEUR, toDecimal, type Figure, type Period } from "@/lib/finance";
import { publicHolidays } from "@/lib/forecast/calendar";
import { pluriel } from "@/lib/format/pluriel";
import type { Mesure } from "@/lib/ialtair/mesures";
import { lirePeriode, nbJours, nomJour, periodeTexte, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { profitability } from "@/lib/services/finance/forecast";
import {
  absent,
  blocChiffres,
  douzeMois,
  lienPeriode,
  moisFini,
  pct1,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { partDuService } from "@/lib/services/steering/ialtair-precision";
import { ventes } from "@/lib/services/steering/ialtair-ventes";

const frDate = (d: string) => d.split("-").reverse().join("/");
const ACCENTS: Record<string, string> = {
  etage: "étage",
  veranda: "véranda",
  "rez de chaussee": "rez-de-chaussée",
};
/** Les mêmes jours de la semaine, un an avant. */
const UN_AN = 364;

/** « Le 31 », sans mois : le prochain 31, dans ce mois ou les suivants. */
function aVenir(jour: number, today: string): PeriodeLue | null {
  for (let i = 0; i <= 62; i++) {
    const date = addDaysIso(today, i);
    if (Number(date.slice(8)) === jour) return lirePeriode(`le ${frDate(date)}`, today, true);
  }
  return null;
}

/** « La fermeture du 1er janvier », écrite fin décembre : le plus proche, donc celui qui arrive, et non celui d'il y a un an. */
function laPlusProche(d: Demande): PeriodeLue | null {
  const p = d.periode;
  if (!p || p.entiere.from !== p.entiere.to || p.entiere.from >= d.today) return p;
  const suivante = lirePeriode(d.texte, d.today, true);
  if (!suivante || suivante.entiere.from !== suivante.entiere.to || suivante.entiere.from <= d.today) return p;
  const ecart = (de: string, a: string) => nbJours({ from: de, to: a });
  return ecart(d.today, suivante.entiere.from) < ecart(p.entiere.from, d.today) ? suivante : p;
}

/** Les jours fériés d'une année, et les dimanches de Pâques et de la Pentecôte, que la loi ne compte pas. */
const feriesDe = (annee: number) =>
  publicHolidays(annee).flatMap((x) =>
    /^Lundi de /.test(x.label) ? [{ date: addDaysIso(x.date, -1), label: x.label.replace(/^Lundi de /, "") }, x] : [x],
  );
const ferieDu = (date: string) => feriesDe(Number(date.slice(0, 4))).find((x) => x.date === date);

/** Les jours lus à la place de ceux qui ne sont pas finis : le même férié, la même date, ou les mêmes jours un an avant. */
function joursDeRepere(from: string, to: string, today: string) {
  // Des jours pas encore finis n'ont pas toutes leurs ventes : les mêmes, un an avant, servent de repère.
  const avant = to >= today;
  // Un jour férié se compare au même férié : Noël à Noël, et non au vendredi d'après. « 3 jours à Noël » aussi.
  const ferie = ferieDu(from);
  const memeFerie = ferie && feriesDe(Number(from.slice(0, 4)) - 1).find((x) => x.label === ferie.label)?.date;
  // Les réveillons aussi : le 24 décembre se compare au 24, et non au jour de Noël.
  const reveillon = /-12-(?:24|31)$/.test(from);
  const memeDate = memeFerie ?? (reveillon ? `${Number(from.slice(0, 4)) - 1}${from.slice(4)}` : undefined);
  const debut = memeDate ?? addDaysIso(from, -UN_AN);
  const lu: Period = avant ? { from: debut, to: addDaysIso(debut, nbJours({ from, to }) - 1) } : { from, to };
  return { avant, lu, ferie: memeFerie ? ferie : undefined, reveillon };
}

type Seuil = Awaited<ReturnType<typeof profitability>>["breakEven"];

/** Ce qui manquerait pour payer les salaires et les charges, marchandises et commissions retirées. */
function manque(perdu: Money | null, breakEven: Seuil) {
  const taux = breakEven.contributionMarginRate;
  // Aucun achat connu : la marge vaudrait 100 % des ventes, ce qui n'est jamais vrai dans un restaurant.
  const achatsConnus = !absent(breakEven.variableCharges) && !toDecimal(breakEven.variableCharges.value!).isZero();
  return perdu && achatsConnus && !absent(taux)
    ? perdu
        .mul(toDecimal(taux.value!))
        .div(taux.unit === "percent" ? 100 : 1)
        .round()
    : null;
}

/** « 5 lundis », « 3 soirs », « 15 jours » : ce qui est compté. */
function joursComptes(c: Extract<Mesure, { genre: "fermer" }>, lu: Period) {
  const n = Array.from({ length: nbJours(lu) }, (_, i) => rangJour(addDaysIso(lu.from, i))).filter(
    (j) => !c.semaine || c.semaine.includes(j),
  ).length;
  const unJour = c.service ?? (c.semaine?.length === 1 ? nomJour(addDaysIso("2024-01-01", c.semaine[0]!)) : "jour");
  const lesquels =
    c.semaine && c.semaine.length > 1
      ? ` (${c.semaine.map((j) => `${nomJour(addDaysIso("2024-01-01", j))}s`).join(" et ")})`
      : "";
  return { n, unJour, lesquels };
}

/** Les réserves dites sous le calcul d'une fermeture. */
function aSavoirFermeture(x: {
  service?: string | null;
  du: D | null;
  allonge: boolean;
  compte: string;
  date: boolean;
}) {
  return [
    ...(x.du
      ? [
          `Part du ${x.service} : ${pct1(x.du.times(100))} des ventes dont le service est connu, appliquée à toute la journée.`,
        ]
      : []),
    ...(x.allonge ? [`J'ai compté ${x.compte}.`] : []),
    ...(x.date ? [] : ["Pas de date dans votre question : j'ai pris la vente moyenne des 4 dernières semaines."]),
    "C'est un calcul, pas une prévision : des clients peuvent venir un autre jour, et des congés posés pendant la fermeture en réduisent le coût.",
  ];
}

/** À quels jours la fermeture est comparée. */
function repereDit(ferie: { label: string } | false | undefined, reveillon: boolean, unSeulJour: boolean) {
  if (ferie) return `, ${ferie.label} un an avant`;
  if (reveillon) return ", la même date un an avant";
  return unSeulJour ? ", le même jour de la semaine un an avant" : ", les mêmes jours de la semaine un an avant";
}

/** « pour 5 lundis » : le nombre de jours de la fermeture. */
function pourCombien(part: number | null, unJour: string, tous: string) {
  if (part) return ` pour ${pluriel(part, unJour)}, d'après la moyenne de la période`;
  return tous ? ` pour ${tous}` : "";
}

/** Rien à chiffrer : aucune vente ces jours-là, ou des ventes sans leur service. */
const sansVentesCesJours = (service: string | null, dates: string) =>
  service
    ? `La caisse ne dit pas quelles ventes ont été faites le ${service} (${dates}) : je ne peux pas chiffrer cette fermeture.`
    : `Aucune vente n'est importée pour ces jours-là (${dates}) : je ne peux pas chiffrer cette fermeture.`;

/** « Sur 100 € vendus » : ce que laissent les marchandises et les commissions. */
const resteSurCent = (quand: string, taux: Figure) =>
  `Sur 100 € vendus en ${quand}, ${formatEUR(Money.of(taux.value!))} restaient après les marchandises et les commissions.`;

/** Les ventes de repère d'une fermeture à venir. */
const dApresLAnDernier = (lu: Period, dates: string) =>
  `D'après les ventes ${lu.from === lu.to ? `du ${frDate(lu.from)}` : `des mêmes jours un an avant (${dates})`} : environ`;

const ventesDuService = (tout: Money, part: D | null) => (part ? tout.mul(part).round() : tout);

/** « Si je ferme une semaine en août, je perds combien ? » : les ventes de ces jours-là la dernière fois, moins les achats évités. */
export async function fermer(d: Demande, c: Extract<Mesure, { genre: "fermer" }>): Promise<Bloc> {
  const titre = "Si vous fermez";
  if (c.partie)
    return blocChiffres("resultat", d, null, {
      titre: "Fermer une partie du restaurant",
      texte: `Je ne connais pas les ventes de cette partie du restaurant (${ACCENTS[c.partie] ?? c.partie}) : ALTAIR lit les ventes de la caisse, sans savoir où elles sont faites. Regardez dans votre caisse les ventes de cette zone, si elle les sépare. Pour tout le restaurant, écrivez « si je ferme une semaine en août ».`,
      chiffres: [],
      certitude: "absente",
    });
  if (![d.periode, c.jours, c.service, c.quantieme].some(Boolean))
    return blocChiffres("resultat", d, null, {
      titre,
      texte: "Quels jours voulez-vous fermer ? Écrivez par exemple « si je ferme une semaine en août ».",
      chiffres: [],
      certitude: "absente",
    });
  // Aucune date : les quatre dernières semaines donnent la vente moyenne d'un jour.
  const dite =
    (c.quantieme ? aVenir(c.quantieme, d.today) : laPlusProche(d)) ?? lirePeriode("4 dernieres semaines", d.today)!;
  const from = dite.entiere.from;
  // « 3 jours à Noël », « 8 jours à partir du 2 janvier » : la durée écrite passe avant la date, qui n'est que le début.
  const allonge = !!c.jours && c.jours > nbJours(dite.entiere) && !(c.jours === 30 && nbJours(dite.entiere) >= 28);
  const to = allonge ? addDaysIso(from, c.jours! - 1) : dite.entiere.to;
  const { avant, lu, ferie, reveillon } = joursDeRepere(from, to, d.today);
  const p: PeriodeLue = { ...dite, period: lu, entiere: lu, enCours: false, parDefaut: false };
  const base = moisFini(d);
  const [v, { breakEven }] = await Promise.all([
    ventes(d, lu, c.semaine ?? null),
    profitability(d.ctx, d.ids, base.period, {}),
  ]);
  // Le service n'est connu que pour une partie des ventes : sa part, appliquée à toutes les ventes de ces jours.
  const du = c.service && !absent(v.ca) ? await partDuService(d, lu, c.service) : null;
  const total = absent(v.ca) || (c.service && !du) ? null : ventesDuService(Money.of(v.ca.value!), du);
  const { n, unJour, lesquels } = joursComptes(c, lu);
  // « Un mois en août » vaut les 31 jours, et non 30.
  const part = c.jours && c.jours < n && !(c.jours === 30 && n === 31) ? c.jours : null;
  const perdu = total && part ? total.mul(part).div(n).round() : total;
  const taux = breakEven.contributionMarginRate;
  const reste = manque(perdu, breakEven);
  const dates = periodeTexte(lu);
  return blocChiffres("resultat", d, p, {
    titre,
    texte: !perdu
      ? sansVentesCesJours(absent(v.ca) ? null : (c.service ?? null), dates)
      : `${c.flou ? "Vous n'avez pas écrit combien de jours : voici pour toute la période. " : ""}${avant ? dApresLAnDernier(lu, dates) : "Environ"} ${formatEUR(perdu)} HT de ventes en moins${pourCombien(part, unJour, n > 1 || c.semaine || c.service ? `${pluriel(n, unJour)}${lesquels}` : "")}. ${
          reste
            ? `Une fois retirées les marchandises que vous n'achetez pas, il manquerait environ ${formatEUR(reste)} pour payer les salaires et les charges.`
            : "Je ne connais pas assez vos achats pour dire ce qu'il manquerait après les économies de marchandises."
        }`,
    points: perdu
      ? [
          `Repère : ${formatEUR(total!)} HT vendus (${dates})${avant ? repereDit(ferie, reveillon, from === to) : ""}.`,
          ...(reste ? [resteSurCent(base.dit, taux)] : []),
        ]
      : [],
    chiffres: [],
    certitude: perdu ? "partielle" : "absente",
    sources: [...new Set([...v.ca.sources, ...(reste ? taux.sources : [])])],
    aSavoir: perdu
      ? aSavoirFermeture({
          service: c.service,
          du,
          allonge,
          compte: `${pluriel(n, unJour)} à partir du ${frDate(from)}`,
          date: !!(d.periode || c.quantieme),
        })
      : [],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel jour férié marche le mieux ? » : les ventes de chaque jour férié passé, face au même jour des semaines voisines. */
export async function joursFeries(d: Demande): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) >= 28 ? d.periode : douzeMois(d);
  const { from, to } = p.period;
  const large = await ventes(d, { from: addDaysIso(from, -7), to });
  const annees = [...new Set([from.slice(0, 4), to.slice(0, 4)])];
  const feries = annees
    .flatMap((a) => publicHolidays(Number(a)))
    .filter((x) => x.date >= from && x.date <= to && x.date < d.today);
  const lus = feries.map((x) => {
    const ht = large.parJour.get(x.date) ?? null;
    const semaine = large.parJour.get(addDaysIso(x.date, -7)) ?? null;
    return { ...x, ht, semaine };
  });
  const vendus = lus.flatMap((x) => (x.ht && x.ht.amount.gt(0) ? [{ ...x, ht: x.ht }] : []));
  vendus.sort((a, b) => b.ht.compare(a.ht));
  const haut = vendus[0],
    bas = vendus.at(-1);
  const ecart = (ht: Money, avant: Money | null) => {
    if (!avant?.amount.gt(0)) return "—";
    const e = ht.amount.div(avant.amount).minus(1).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP);
    return `${e.gte(0) ? "+" : "−"}${e.abs().toString()} %`;
  };
  return blocChiffres("ca", d, p, {
    titre: "Ventes des jours fériés",
    texte: !haut
      ? "Aucune vente n'est importée un jour férié sur cette période."
      : `Le plus fort : ${haut.label}, le ${nomJour(haut.date)} ${frDate(haut.date)}, ${formatEUR(haut.ht)} HT.${
          vendus.length > 1
            ? ` Le plus faible : ${bas!.label}, le ${nomJour(bas!.date)} ${frDate(bas!.date)}, ${formatEUR(bas!.ht)} HT.`
            : ""
        }`,
    chiffres: [],
    certitude: haut ? "sure" : "absente",
    sources: large.ca.sources,
    ...(haut
      ? {
          tableau: {
            colonnes: ["Jour férié", "Date", "CA HT", "7 jours avant"],
            nombres: [2, 3],
            lignes: vendus.map((x) => [
              x.label,
              `${nomJour(x.date).slice(0, 3)}. ${frDate(x.date).slice(0, 6)}${x.date.slice(2, 4)}`,
              formatEUR(x.ht),
              ecart(x.ht, x.semaine),
            ]),
          },
        }
      : {}),
    aSavoir: [
      ...(haut ? ["La dernière colonne compare au même jour de la semaine, sept jours plus tôt."] : []),
      ...(lus.length > vendus.length
        ? [
            `${pluriel(lus.length - vendus.length, "jour férié", "jours fériés")} sans vente : le restaurant était peut-être fermé.`,
          ]
        : []),
      "Jours fériés de métropole.",
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}
