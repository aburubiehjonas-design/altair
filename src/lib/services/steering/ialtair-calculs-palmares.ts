import { formatEUR, Money, type Period, D, toDecimal } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { type PeriodeLue, lirePeriode, nomJour, nbJours } from "@/lib/ialtair/periode";
import { type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { countTicketsByAmount } from "@/lib/services/finance/sales";
import {
  type Demande,
  periodeDe,
  douzeMois,
  absent,
  blocChiffres,
  nomMois,
  semaineCourte,
  dansLaBorne,
  borneDite,
  lienPeriode,
} from "@/lib/services/steering/ialtair-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { type De, JOURS_NOMS, sansVente, frDate, lienVentes } from "@/lib/services/steering/ialtair-calculs-commun";

const NOMS = {
  jours: ["jour", "jours", "Jour"],
  "week ends": ["week-end", "week-ends", "Week-end"],
  semaines: ["semaine", "semaines", "Semaine"],
  mois: ["mois", "mois", "Mois"],
} as const;

/** La période d'une limite : des semaines, des mois ou des samedis se comptent sur une année, pas sur le mois en cours. */
function periodeDeLaLimite(d: Demande, c: De<"limite">): PeriodeLue {
  const lue = periodeDe(d, "ca");
  if (c.unite === "mois")
    return addDaysIso(lue.period.from, 45) > lue.period.to
      ? { ...lirePeriode("12 derniers mois", d.today)!, parDefaut: true }
      : lue;
  const court = c.unite !== "jours" && addDaysIso(lue.period.from, 6) > lue.period.to;
  if (!court && (d.periode || (c.unite === "jours" && !c.rangs && !c.derniere))) return lue;
  return douzeMois(d);
}

/** « Le samedi le plus fort de l'année » : ces jours-là un par un, les plus forts (ou les plus faibles) d'abord. */
export async function palmares(d: Demande, c: De<"palmares">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  // Un seul jour ne se classe pas.
  const p = d.periode && addDaysIso(lue.period.from, 13) <= lue.period.to ? lue : douzeMois(d);
  const v = await ventes(d, p.period, [c.rang]);
  const nom = JOURS_NOMS[c.rang]!;
  const titre = `${c.sens === "haut" ? "Meilleurs" : "Plus faibles"} ${nom}s`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  const xs = [...v.parJour].sort((a, b) => (c.sens === "haut" ? b[1].compare(a[1]) : a[1].compare(b[1])));
  const [jour, montant] = xs[0]!;
  return blocChiffres("ca", d, p, {
    titre,
    texte: `Le ${nom} le plus ${c.sens === "haut" ? "fort" : "faible"} : ${frDate(jour)}, ${formatEUR(montant)} HT. La moyenne de ces ${pluriel(xs.length, nom, `${nom}s`)} : ${formatEUR(
      Money.sum(xs.map(([, m]) => m))
        .div(xs.length)
        .round(),
    )} HT.`,
    chiffres: [],
    certitude: "sure",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Jour", "CA HT", "Couverts"],
      nombres: [1, 2],
      lignes: xs
        .slice(0, 10)
        .map(([j, m]) => [
          `${nom} ${frDate(j)}`,
          formatEUR(m),
          v.couvertsParJour.get(j)?.toLocaleString("fr-FR") ?? "Donnée manquante",
        ]),
    },
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      `Les ${nom}s sans aucune vente importée ne sont pas comptés.`,
    ],
    liens: lienVentes(d, p),
  });
}

/** Les jours de vente rangés par jour, semaine, week-end ou mois. */
function decoupe(jours: string[], unite: De<"limite">["unite"]) {
  const bornes = (j: string): Period => {
    if (unite === "mois") return monthOf(j);
    if (unite === "jours") return { from: j, to: j };
    const { from, to } = weekOf(j);
    return { from: unite === "week ends" ? addDaysIso(from, 5) : from, to };
  };
  const parts = new Map<string, { b: Period; jours: string[] }>();
  for (const j of jours) {
    const b = bornes(j);
    const x = parts.get(b.from) ?? { b, jours: [] };
    x.jours.push(j);
    parts.set(b.from, x);
  }
  return parts;
}

/** Le CA, les couverts ou le ticket moyen de ces jours ; `null` quand un nombre de couverts manque. */
function mesureDe(v: Awaited<ReturnType<typeof ventes>>, jours: string[], mesure: De<"limite">["mesure"]): D | null {
  if (mesure === "ca") return Money.sum(jours.map((j) => v.parJour.get(j)!)).amount;
  if (mesure !== "couverts") {
    const assis = jours.map((j) => v.assisParJour.get(j)!);
    const n = assis.reduce((s, y) => s + y.n, 0);
    return n
      ? Money.sum(assis.map((y) => y.ttc))
          .div(n)
          .round().amount
      : null;
  }
  const ns = jours.map((j) => v.couvertsParJour.get(j) ?? null);
  const n = ns.some((y) => y === null) ? 0 : ns.reduce<number>((s, y) => s + y!, 0);
  return n ? toDecimal(String(n)) : null;
}

/** « samedi 12/12/2026 », « 12/12 et 13/12/2026 » : le nom d'une tranche dans la liste. */
const nomDeTranche = (b: Period, unite: De<"limite">["unite"]) =>
  unite === "mois"
    ? nomMois(b.from)
    : unite === "jours"
      ? `${nomJour(b.from)} ${frDate(b.from)}`
      : unite === "week ends"
        ? `${frDate(b.from).slice(0, 5)} et ${frDate(b.to)}`
        : semaineCourte(b.from);

/** « samedi », « samedis » et le titre de la colonne. */
function nomsDesTranches(c: De<"limite">) {
  return c.rangs
    ? c.rangs.length > 1
      ? (["jour", c.rangs.map((i) => `${JOURS_NOMS[i]}s`).join(" et "), "Jour"] as const)
      : ([JOURS_NOMS[c.rangs[0]!]!, `${JOURS_NOMS[c.rangs[0]!]}s`, "Jour"] as const)
    : NOMS[c.unite];
}

/** « Combien de samedis au-dessus de 8 000 € ? », « les semaines entre 30 000 et 50 000 € », « le dernier jour à plus de 9 000 € ». */
export async function limite(d: Demande, c: De<"limite">): Promise<Bloc> {
  const p = periodeDeLaLimite(d, c);
  const v = await ventes(d, p.period, c.rangs ?? (c.unite === "week ends" ? [5, 6] : null));
  const [un, plusieurs, entete] = nomsDesTranches(c);
  const enCouverts = c.mesure === "couverts";
  const ecrit = (x: D) => (enCouverts ? x.toNumber().toLocaleString("fr-FR") : formatEUR(Money.of(x)));
  const quoi = enCouverts ? " couverts" : c.mesure === "ticket" ? " TTC par couvert" : " HT";
  const [de, a] = [c.de ? toDecimal(c.de) : null, c.a ? toDecimal(c.a) : null];
  const dit = (dessus: string, dessous: string) =>
    de && a
      ? `entre ${ecrit(de)} et ${ecrit(a)}${quoi}`
      : de
        ? `${c.compris ? "à au moins" : dessus} ${ecrit(de)}${quoi}`
        : `${dessous} ${ecrit(a!)}${quoi}`;
  const titre = `${plusieurs[0]!.toUpperCase()}${plusieurs.slice(1)} ${enCouverts ? dit("à plus de", "à moins de") : dit("au-dessus de", "en dessous de")}`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  const parts = decoupe([...v.parJour.keys()].sort(), c.unite);
  const pleines = [...parts.values()].filter(({ b }) => b.from >= p.period.from && b.to <= p.period.to);
  const mesurees = pleines.map(({ b, jours }) => ({ b, x: mesureDe(v, jours, c.mesure) }));
  const connues = mesurees.filter((y): y is { b: Period; x: D } => y.x !== null);
  const inconnues = mesurees.length - connues.length;
  const gardees = connues.filter(({ x }) => dansLaBorne(x, c));
  if (c.derniere) gardees.reverse();
  const nom = (b: Period) => nomDeTranche(b, c.unite);
  const compte = `${
    gardees.length
      ? c.rangs && c.rangs.length === 1
        ? pluriel(gardees.length, un, plusieurs)
        : pluriel(gardees.length, un, c.rangs ? "jours" : plusieurs)
      : `${c.unite === "semaines" ? "Aucune" : "Aucun"} ${un}`
  } sur ${connues.length} ${
    enCouverts ? dit("avec plus de", "avec moins de") : dit("avec plus de", "avec moins de")
  }${c.mesure === "ca" ? " de ventes" : ""}.`;
  const recente = c.derniere ? gardees[0] : undefined;
  // Un mois tient jour par jour ; sur une année, les douze lignes les plus récentes suffisent sur un téléphone.
  const LISTE_MAX = nbJours(p.period) <= 31 ? 31 : 12;
  const montrees = c.derniere ? gardees.slice(0, LISTE_MAX) : gardees.slice(-LISTE_MAX);
  const coupees = parts.size - pleines.length;
  return blocChiffres(c.mesure === "ca" ? "ca" : "couverts", d, p, {
    titre,
    texte: !connues.length
      ? c.mesure === "ca"
        ? `Il n'y a pas ${c.unite === "semaines" ? "de semaine entière" : `de ${un} entier`} avec des ventes sur cette période.`
        : "Aucun nombre de couverts n'est connu sur cette période."
      : `${recente ? `${c.unite === "semaines" ? "La dernière" : "Le dernier"} : ${nom(recente.b)}, ${ecrit(recente.x)}${quoi}. ` : ""}${compte}`,
    chiffres: [],
    certitude: !connues.length ? "absente" : inconnues ? "partielle" : "sure",
    sources: v.ca.sources,
    ...(gardees.length
      ? {
          tableau: {
            colonnes: [entete, enCouverts ? "Couverts" : c.mesure === "ticket" ? "Ticket TTC" : "CA HT"],
            nombres: [1],
            lignes: montrees.map(({ b, x }) => [nom(b), ecrit(x)]),
            ...(gardees.length > LISTE_MAX
              ? { reste: `${pluriel(gardees.length - LISTE_MAX, "ligne plus ancienne", "lignes plus anciennes")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(coupees
        ? [
            c.unite === "mois"
              ? "Un mois incomplet n'est pas compté."
              : `${c.unite === "semaines" ? "Une semaine coupée" : "Un week-end coupé"} par le début ou la fin de la période n'est pas compté${c.unite === "semaines" ? "e" : ""}.`,
          ]
        : []),
      ...(inconnues && connues.length
        ? [`${pluriel(inconnues, un, plusieurs)} sans nombre de couverts : je ne peux pas les classer.`]
        : []),
      ...(c.mesure === "ca"
        ? ["Les montants sont hors taxes. Les jours sans aucune vente importée ne sont pas comptés."]
        : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Combien de tickets à plus de 100 € ? » : chaque ticket pris un par un, et non la moyenne. */
export async function tickets(d: Demande, c: De<"tickets">): Promise<Bloc> {
  const p = periodeDe(d, "caisse");
  const { total, gardes, premiers } = await countTicketsByAmount(d.ctx, d.ids, p.period, c);
  const dit = borneDite(c);
  return blocChiffres("caisse", d, p, {
    titre: `Tickets ${dit} TTC`,
    texte: total
      ? `${gardes ? pluriel(gardes, "ticket") : "Aucun ticket"} ${dit} TTC, sur ${total.toLocaleString("fr-FR")}.`
      : "Je n'ai aucune vente sur cette période.",
    chiffres: [],
    certitude: total ? "sure" : "absente",
    sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"],
    ...(premiers.length
      ? {
          tableau: {
            colonnes: ["Ticket", "Date", "TTC"],
            nombres: [2],
            lignes: premiers.map((x) => [x.ref, frDate(x.jour), formatEUR(Money.of(x.ttc))]),
            ...(gardes > premiers.length ? { reste: `Les ${premiers.length} plus gros sont montrés.` } : {}),
          },
        }
      : {}),
    aSavoir: p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : [],
    liens: [lienPeriode(d, "/ventes/tickets", "Voir les tickets", p)],
  });
}
