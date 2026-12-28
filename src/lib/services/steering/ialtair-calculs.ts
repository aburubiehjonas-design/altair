/** Réponses d'IA.LTAIR aux questions qui demandent un calcul sur les ventes ou les achats, et non leur total. Lecture seule. */
import { D, FORECAST_MAX_DAYS, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { salesSide } from "@/lib/finance/my-money";
import { pluriel } from "@/lib/format/pluriel";
import type { Calcul } from "@/lib/ialtair/calculs";
import { desSalaires, toutesLesCharges } from "@/lib/ialtair/mesures";
import { lirePeriode, nbJours, nomJour, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { evolution, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { profitability } from "@/lib/services/finance/forecast";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { countTicketsByAmount, salesGrouped } from "@/lib/services/finance/sales";
import { purchasesSummary } from "@/lib/services/purchasing/purchases-analyse";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { unitesEnPlus } from "@/lib/services/steering/ialtair-produits";
import {
  absent,
  achatsIncomplets,
  anneeDecoupee,
  blocChiffres,
  borneDite,
  decoupage,
  douzeMois,
  moisDe,
  moisFini,
  nomMois,
  semaineCourte,
  estAlcool,
  dansLaBorne,
  lienPeriode,
  periodeDe,
  references,
  ventesCoupees,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { marchandisesDuResultat } from "@/lib/services/steering/ialtair-terrain";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import {
  achatsA,
  coutDuPlanning,
  moisA,
  points,
  prixCarte,
  sansFiche,
  serviceA,
  servicePalmares,
  ticketDuService,
  ventesDuJour,
  ventesDuMoment,
} from "@/lib/services/steering/ialtair-seuils";
import {
  autonomie,
  tenirSiBaisse,
  produitsAchetes,
  chargePasse,
  parCouvert,
  prixAchat,
  serieDeJours,
  ventesEntreHeures,
} from "@/lib/services/steering/ialtair-mesures";
import { fermer, joursFeries } from "@/lib/services/steering/ialtair-fermetures";
import { rythmeDeVente, ventesHors } from "@/lib/services/steering/ialtair-precision";

const frDate = (d: string) => d.split("-").reverse().join("/");
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
const MOIS_MAX = 12;

const JOURS_NOMS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
type De<G extends Calcul["genre"]> = Extract<Calcul, { genre: G }>;
const lienVentes = (d: Demande, p: PeriodeLue) => [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)];
const sansVente = (d: Demande, p: PeriodeLue, titre: string) =>
  blocChiffres("ca", d, p, {
    titre,
    texte: "Aucune vente n'est importée sur cette période.",
    chiffres: [],
    certitude: "absente",
    liens: lienVentes(d, p),
  });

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
async function palmares(d: Demande, c: De<"palmares">): Promise<Bloc> {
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

/** « Combien de samedis au-dessus de 8 000 € ? », « les semaines entre 30 000 et 50 000 € », « le dernier jour à plus de 9 000 € ». */
async function limite(d: Demande, c: De<"limite">): Promise<Bloc> {
  const p = periodeDeLaLimite(d, c);
  const v = await ventes(d, p.period, c.rangs ?? (c.unite === "week ends" ? [5, 6] : null));
  const [un, plusieurs, entete] = c.rangs
    ? c.rangs.length > 1
      ? (["jour", c.rangs.map((i) => `${JOURS_NOMS[i]}s`).join(" et "), "Jour"] as const)
      : ([JOURS_NOMS[c.rangs[0]!]!, `${JOURS_NOMS[c.rangs[0]!]}s`, "Jour"] as const)
    : NOMS[c.unite];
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
  const bornes = (j: string): Period => {
    if (c.unite === "mois") return monthOf(j);
    if (c.unite === "jours") return { from: j, to: j };
    const { from, to } = weekOf(j);
    return { from: c.unite === "week ends" ? addDaysIso(from, 5) : from, to };
  };
  const parts = new Map<string, { b: Period; jours: string[] }>();
  for (const j of [...v.parJour.keys()].sort()) {
    const b = bornes(j);
    const x = parts.get(b.from) ?? { b, jours: [] };
    x.jours.push(j);
    parts.set(b.from, x);
  }
  const pleines = [...parts.values()].filter(({ b }) => b.from >= p.period.from && b.to <= p.period.to);
  const mesurees = pleines.map(({ b, jours }) => {
    if (c.mesure === "ca") return { b, x: Money.sum(jours.map((j) => v.parJour.get(j)!)).amount };
    if (!enCouverts) {
      const assis = jours.map((j) => v.assisParJour.get(j)!);
      const n = assis.reduce((s, y) => s + y.n, 0);
      return {
        b,
        x: n
          ? Money.sum(assis.map((y) => y.ttc))
              .div(n)
              .round().amount
          : null,
      };
    }
    const ns = jours.map((j) => v.couvertsParJour.get(j) ?? null);
    const n = ns.some((y) => y === null) ? 0 : ns.reduce<number>((s, y) => s + y!, 0);
    return { b, x: n ? toDecimal(String(n)) : null };
  });
  const connues = mesurees.filter((y): y is { b: Period; x: D } => y.x !== null);
  const inconnues = mesurees.length - connues.length;
  const gardees = connues.filter(({ x }) => dansLaBorne(x, c));
  if (c.derniere) gardees.reverse();
  const nom = (b: Period) =>
    c.unite === "mois"
      ? nomMois(b.from)
      : c.unite === "jours"
        ? `${nomJour(b.from)} ${frDate(b.from)}`
        : c.unite === "week ends"
          ? `${frDate(b.from).slice(0, 5)} et ${frDate(b.to)}`
          : semaineCourte(b.from);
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
async function tickets(d: Demande, c: De<"tickets">): Promise<Bloc> {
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

/** « Mes couverts par semaine », « le ticket moyen par semaine » : les deux dans le même tableau. */
function couvertsParSemaine(d: Demande, p: PeriodeLue, v: Awaited<ReturnType<typeof ventes>>, ticket: boolean): Bloc {
  const lundis = [...new Set([...v.parJour.keys()].map((j) => weekOf(j).from))].sort();
  const xs = lundis.map((l) => {
    const jours = [...v.couvertsParJour].filter(([j]) => weekOf(j).from === l);
    const n = jours.some(([, c]) => c === null) ? null : jours.reduce((s, [, c]) => s + (c ?? 0), 0);
    const assis = [...v.assisParJour].filter(([j]) => weekOf(j).from === l).map(([, x]) => x);
    const connus = assis.reduce((s, x) => s + x.n, 0);
    const ttc = Money.sum(assis.map((x) => x.ttc));
    return {
      l,
      n: n || null,
      connus,
      ttc,
      ticket: connus ? ttc.div(connus).round() : null,
      pleine: l >= p.period.from && addDaysIso(l, 6) <= p.period.to,
    };
  });
  const pleines = xs.filter((x) => x.pleine && (ticket ? x.connus > 0 : x.n !== null));
  const servis = pleines.reduce((s, x) => s + (ticket ? x.connus : x.n!), 0);
  return blocChiffres("couverts", d, p, {
    titre: "Couverts et ticket moyen par semaine",
    texte: pleines.length
      ? `${
          ticket
            ? `${formatEUR(
                Money.sum(pleines.map((x) => x.ttc))
                  .div(servis)
                  .round(),
              )} TTC par couvert`
            : `${Math.round(servis / pleines.length).toLocaleString("fr-FR")} couverts`
        } en moyenne sur ${pluriel(pleines.length, "semaine entière", "semaines entières")}.`
      : "Il n'y a pas de semaine entière avec des couverts connus sur cette période.",
    chiffres: [],
    certitude: pleines.length ? "sure" : "absente",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Semaine", "Couverts", "Ticket TTC"],
      nombres: [1, 2],
      lignes: xs
        .slice(-26)
        .map((x) => [
          `${semaineCourte(x.l)}${x.pleine ? "" : " (incomplète)"}`,
          x.n === null ? "Donnée manquante" : x.n.toLocaleString("fr-FR"),
          x.ticket ? formatEUR(x.ticket) : "Donnée manquante",
        ]),
      ...(xs.length > 26 ? { reste: `${xs.length - 26} semaines plus anciennes.` } : {}),
    },
    aSavoir: p.parDefaut ? ["Pas de période dans votre question : j'ai pris les 8 dernières semaines finies."] : [],
    liens: lienVentes(d, p),
  });
}

/** « Mes achats par semaine » : les semaines finies de la période, douze au plus. */
async function achatsParSemaine(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const xs = [];
  for (
    let l = weekOf(p.period.to).from;
    l >= weekOf(p.period.from).from && xs.length < MOIS_MAX;
    l = addDaysIso(l, -7)
  ) {
    const semaine = {
      from: l < p.period.from ? p.period.from : l,
      to: addDaysIso(l, 6) > p.period.to ? p.period.to : addDaysIso(l, 6),
    };
    xs.unshift({ semaine, r: await purchasesSummary(d.ctx, d.ids, semaine) });
  }
  const connus = xs.filter((x) => x.r.invoiceCount);
  return blocChiffres("achats", d, p, {
    titre: "Achats par semaine",
    texte: connus.length
      ? `${formatEUR(Money.sum(connus.map((x) => x.r.totalHt)))} HT d'achats, sur ${pluriel(connus.length, "semaine avec des factures", "semaines avec des factures")}.`
      : "Aucune facture d'achat sur ces semaines.",
    chiffres: [],
    certitude: connus.length ? "sure" : "absente",
    sources: ["Achats › factures fournisseurs"],
    ...(connus.length
      ? {
          tableau: {
            colonnes: ["Semaine", "Achats HT"],
            nombres: [1],
            lignes: xs.map((x) => [
              `du ${frDate(x.semaine.from)} au ${frDate(x.semaine.to)}`,
              x.r.invoiceCount ? formatEUR(x.r.totalHt) : "Aucune facture",
            ]),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? ["Pas de période dans votre question : j'ai pris les 8 dernières semaines finies."] : []),
      ...(xs[0] && xs[0].semaine.from > p.period.from ? ["Je montre les 12 dernières semaines de la période."] : []),
    ],
    liens: [{ href: "/achats/factures", label: "Voir les factures" }],
  });
}

/** « Mes achats par mois » : les factures de chaque mois, douze au plus (C19-485). */
async function achatsDesMois(d: Demande): Promise<Bloc> {
  const demandee = d.periode && moisDe(d.periode.period).length > 1 ? d.periode : null;
  // Le mois en cours compte aussi, jusqu'à aujourd'hui : c'est souvent celui des dernières factures.
  const annee = { from: monthOf(addDaysIso(monthOf(d.today).from, -330)).from, to: d.today };
  const p: PeriodeLue = demandee ?? {
    nature: "plage",
    period: annee,
    entiere: annee,
    enCours: true,
    dit: "les 12 derniers mois",
    parDefaut: true,
  };
  const mois = moisDe(p.period);
  const xs = await Promise.all(
    mois.slice(-MOIS_MAX).map(async (m) => {
      const r = await purchasesSummary(d.ctx, d.ids, m);
      return { m, r, enCharges: await marchandisesDuResultat(d, m, r.totalHt) };
    }),
  );
  const connus = xs.filter((x) => x.r.invoiceCount);
  // Des achats notés en charges sans leur facture : le total des factures seul paraissait complet (C19-486).
  const plus = xs.filter((x) => x.enCharges);
  const enPlus = plus.length
    ? ` Sur ${pluriel(plus.length, "mois", "mois")}, vos charges comptent plus de marchandises que vos factures : ${formatEUR(Money.sum(plus.map((x) => x.enCharges!.ht)))} HT. Des factures manquent dans Achats.`
    : "";
  return blocChiffres("achats", d, p, {
    titre: "Achats par mois",
    texte: connus.length
      ? `${formatEUR(Money.sum(connus.map((x) => x.r.totalHt)))} HT d'achats en factures, sur ${pluriel(connus.length, "mois avec des factures", "mois avec des factures")}.${enPlus}`
      : `Aucune facture d'achat sur ces mois.${enPlus}`,
    chiffres: [],
    certitude: plus.length ? "partielle" : connus.length ? "sure" : "absente",
    sources: ["Achats › factures fournisseurs", ...(plus[0]?.enCharges?.sources ?? [])],
    ...(connus.length || plus.length
      ? {
          tableau: {
            colonnes: ["Mois", "Factures HT", ...(plus.length ? ["Marchandises en charges HT"] : [])],
            nombres: plus.length ? [1, 2] : [1],
            lignes: xs.map(({ m, r, enCharges }) => [
              `${majuscule(nomMois(m.from))}${m.to === monthOf(m.from).to ? "" : ` (jusqu'au ${frDate(m.to)})`}`,
              r.invoiceCount ? formatEUR(r.totalHt) : "Aucune facture",
              ...(plus.length ? [enCharges ? formatEUR(enCharges.ht) : "—"] : []),
            ]),
          },
        }
      : {}),
    aSavoir: [
      ...(/(?:tri|se)mestre/.test(d.texte) ? ["Je montre chaque mois : je ne regroupe pas les achats."] : []),
      ...(mois.length > MOIS_MAX ? [`Je montre les ${MOIS_MAX} derniers mois de la période.`] : []),
      "Les factures sont celles de la page Achats, avoirs déduits.",
    ],
    liens: [{ href: "/achats/factures", label: "Voir les factures" }],
  });
}

/** « Mon meilleur week-end de l'année » : le samedi et le dimanche ensemble, classés. */
async function parWeekEnd(d: Demande): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) > 7 ? d.periode : lirePeriode("cette annee", d.today)!;
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Ventes par week-end");
  const par = new Map<string, Money>();
  for (const [j, m] of v.parJour) {
    const samedi = addDaysIso(weekOf(j).from, 5);
    if (j >= samedi) par.set(samedi, (par.get(samedi) ?? Money.zero()).add(m));
  }
  const pire = /^pires/.test(d.texte);
  // Un week-end coupé par le début ou la fin de la période n'est pas classé.
  const classes = [...par]
    .filter(([s]) => s >= p.period.from && addDaysIso(s, 1) <= p.period.to)
    .sort((a, b) => (pire ? a[1].compare(b[1]) : b[1].compare(a[1])) || a[0].localeCompare(b[0]));
  const dit = (s: string) => `samedi ${frDate(s)} et dimanche ${frDate(addDaysIso(s, 1))}`;
  const tete = classes[0];
  return blocChiffres("ca", d, p, {
    titre: pire ? "Week-ends les plus faibles" : "Meilleurs week-ends",
    texte: tete
      ? `Votre ${pire ? "week-end le plus faible" : "meilleur week-end"} : ${dit(tete[0])}, ${formatEUR(tete[1])} HT. En moyenne : ${formatEUR(
          Money.sum(classes.map(([, m]) => m))
            .div(classes.length)
            .round(),
        )} HT sur ${pluriel(classes.length, "week-end")}.`
      : "Aucun week-end entier avec des ventes sur cette période.",
    chiffres: [],
    certitude: tete ? "sure" : "absente",
    sources: v.ca.sources,
    ...(classes.length > 1
      ? {
          tableau: {
            colonnes: ["Week-end", "CA HT"],
            nombres: [1],
            lignes: classes.slice(0, 5).map(([s, m]) => [dit(s), formatEUR(m)]),
          },
        }
      : {}),
    aSavoir: ["Un week-end avec un seul jour ouvert compte ce seul jour."],
    liens: lienVentes(d, p),
  });
}

/** « Le CA semaine par semaine » : du lundi au dimanche ; une semaine coupée est montrée, pas classée. */
async function semaines(d: Demande, { mesure, weekEnds, parMois }: De<"semaines">): Promise<Bloc> {
  if (weekEnds) return parWeekEnd(d);
  if (parMois) return achatsDesMois(d);
  const huit = { from: weekOf(addDaysIso(d.today, -56)).from, to: weekOf(addDaysIso(d.today, -7)).to };
  const p: PeriodeLue =
    d.periode && d.periode.nature !== "jour" && d.periode.nature !== "semaine"
      ? d.periode
      : {
          nature: "plage",
          period: huit,
          entiere: huit,
          enCours: false,
          dit: "les 8 dernières semaines",
          parDefaut: true,
        };
  if (mesure === "achats") return achatsParSemaine(d, p);
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Ventes par semaine");
  if (mesure !== "ca") return couvertsParSemaine(d, p, v, mesure === "ticket");
  const par = new Map<string, Money>();
  for (const [j, m] of v.parJour) {
    const lundi = weekOf(j).from;
    par.set(lundi, (par.get(lundi) ?? Money.zero()).add(m));
  }
  const lignes = [...par].sort(([a], [b]) => a.localeCompare(b));
  const entiere = (lundi: string) => lundi >= p.period.from && addDaysIso(lundi, 6) <= p.period.to;
  const pleines = lignes.filter(([l]) => entiere(l));
  const classees = [...pleines].sort((a, b) => b[1].compare(a[1]));
  const [tete] = classees,
    queue = classees.at(-1);
  const semaine = (l: string) => `du ${frDate(l)} au ${frDate(addDaysIso(l, 6))}`;
  // « Et la pire ? » après la meilleure : celle qui est demandée d'abord.
  const pire = /(?<= |^)(?:pires?|moins bonnes?|plus (?:faibles?|calmes?|mauvaises?|basses?))(?= |$)/.test(d.texte);
  return blocChiffres("ca", d, p, {
    titre: "Ventes par semaine",
    texte:
      pleines.length > 1
        ? `${pire ? `Votre semaine la plus faible : ${semaine(queue![0])}, ${formatEUR(queue![1])}. ` : ""}${formatEUR(
            Money.sum(pleines.map(([, m]) => m))
              .div(pleines.length)
              .round(),
          )} HT en moyenne sur ${pleines.length} semaines entières. La meilleure : ${semaine(tete![0])}, ${formatEUR(tete![1])}.${pire ? "" : ` La plus faible : ${semaine(queue![0])}, ${formatEUR(queue![1])}.`}`
        : "Il n'y a pas assez de semaines entières sur cette période pour les comparer.",
    chiffres: [],
    certitude: pleines.length > 1 ? "sure" : "absente",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Semaine", "CA HT"],
      nombres: [1],
      lignes: lignes
        .slice(-26)
        .map(([l, m]) => [`${semaineCourte(l)}${entiere(l) ? "" : " (incomplète)"}`, formatEUR(m)]),
      ...(lignes.length > 26 ? { reste: `${lignes.length - 26} semaines plus anciennes.` } : {}),
    },
    aSavoir: [
      ...(p.parDefaut ? ["Pas de période dans votre question : j'ai pris les 8 dernières semaines finies."] : []),
      ...(pleines.length < lignes.length
        ? ["Une semaine coupée par le début ou la fin de la période n'entre pas dans la moyenne."]
        : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « L'évolution du CA sur six mois » : une ligne par mois. */
async function mois(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Ventes mois par mois");
  const xs = moisDe(p.period)
    .slice(-24)
    .map((m) => {
      const jours = [...v.parJour].filter(([j]) => j >= m.from && j <= m.to);
      return {
        m,
        total: jours.length ? Money.sum(jours.map(([, x]) => x)) : null,
        plein: m.to === monthOf(m.from).to && m.from.endsWith("-01"),
      };
    });
  const pleins = xs.filter((x) => x.plein && x.total);
  const a = pleins[0],
    b = pleins.at(-1);
  const figure = (m: Money) => ({ ...v.ca, value: m.toFixed() });
  const e = a && b && a !== b ? evolution(figure(b.total!), figure(a.total!), nomMois(a.m.from)) : null;
  return blocChiffres("ca", d, p, {
    titre: "Ventes mois par mois",
    texte: b
      ? `${formatEUR(b.total!)} HT en ${nomMois(b.m.from)}${e ? `, ${e}` : ""}.`
      : "Il n'y a pas de mois entier sur cette période.",
    chiffres: [],
    certitude: pleins.length > 1 ? "sure" : "partielle",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Mois", "CA HT"],
      nombres: [1],
      lignes: xs.map((x) => [
        `${nomMois(x.m.from)}${x.plein ? "" : " (incomplet)"}`,
        x.total ? formatEUR(x.total) : "Donnée manquante",
      ]),
    },
    aSavoir: xs.length > pleins.length ? ["Un mois incomplet ou sans vente importée n'est pas comparé."] : [],
    liens: lienVentes(d, p),
  });
}

/** « Les boissons par rapport à la nourriture », « combien un client dépense en boisson ». */
async function familles(d: Demande, c: De<"familles">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const [lignes, v] = await Promise.all([salesGrouped(d.ctx, d.ids, p.period, "article"), ventes(d, p.period)]);
  const titre = c.parClient ? "Boissons par client" : c.alcool ? "Part de l'alcool" : "Boissons et nourriture";
  if (absent(v.ca)) return sansVente(d, p, titre);
  const de = (cote: "food" | "drinks" | null) =>
    Money.sum(lignes.filter((x) => salesSide(x.groupe) === cote).map((x) => Money.of(x.amountHt)));
  const boissons = de("drinks"),
    plats = de("food"),
    autres = de(null);
  const connu = boissons.add(plats);
  if (connu.isZero())
    return blocChiffres("ca", d, p, {
      titre,
      texte: "Votre caisse ne range pas ces ventes en boissons et en nourriture : je ne peux pas les séparer.",
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  // Une ligne par famille : la caisse en donne une par produit.
  const parFamille = new Map<string, Money>();
  for (const x of lignes) {
    const nom = x.groupe?.trim() || "Sans famille";
    parFamille.set(nom, (parFamille.get(nom) ?? Money.zero()).add(Money.of(x.amountHt)));
  }
  const famillesAlcool = [...parFamille.keys()].filter(estAlcool);
  const alcools = Money.sum(lignes.filter((x) => estAlcool(x.groupe)).map((x) => Money.of(x.amountHt)));
  const total = connu.add(autres);
  const surTout = (m: Money) => pct(m.amount.div(total.amount).times(100));
  const phraseAlcool = !c.alcool
    ? ""
    : alcools.isZero()
      ? "Votre caisse n'a pas de famille « alcool » : je ne peux pas l'isoler des autres boissons. "
      : `Alcool : ${formatEUR(alcools)} HT, soit ${surTout(alcools)} des ventes. Boissons sans alcool : ${formatEUR(boissons.sub(alcools))} HT (${surTout(boissons.sub(alcools))}). `;
  // « Mes ventes de boissons ont baissé ? » : les mêmes familles sur la période d'avant (C15-971).
  const evolue =
    /(?<= |^)(?:baiss\w*|augment\w*|monte\w*|chut\w*|recul\w*|evolu\w*|progress\w*|hausse|(?:contre|par rapport (?:a|au)) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|l an|(?:le |la )?(?:mois|semaine|annee)))(?= |$)/.test(
      normaliser(`${d.ecrit} ${d.texte}`),
    ) || !!d.contre;
  const c0 = evolue ? references(d, p) : null;
  const lignesAvant = c0 ? await salesGrouped(d.ctx, d.ids, c0.avant, "article") : [];
  const avantDe = (cote: "food" | "drinks") =>
    Money.sum(lignesAvant.filter((x) => salesSide(x.groupe) === cote).map((x) => Money.of(x.amountHt)));
  const enFigure = (m: Money) => ({ ...v.ca, value: m.toFixed() });
  const change = (nom: string, m: Money, cote: "food" | "drinks") => {
    const e =
      c0 && !avantDe(cote).isZero() ? evolution(enFigure(m), enFigure(avantDe(cote)), minuscule(c0.avantDit)) : null;
    return e ? `${nom} : ${e}. ` : "";
  };
  const ecarts = c0 ? `${change("Boissons", boissons, "drinks")}${change("Nourriture", plats, "food")}` : "";
  const sansAvant = evolue && !ecarts ? "Je n'ai pas de ventes à comparer sur la période d'avant. " : "";
  const couverts = absent(v.couverts) ? null : toDecimal(v.couverts.value!);
  const part = (m: Money) => pct(m.amount.div(connu.amount).times(100));
  const parClient =
    couverts?.gt(0) && autres.isZero()
      ? `${formatEUR(boissons.div(couverts).round())} HT de boissons par couvert. `
      : "";
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${ecarts}${sansAvant}${phraseAlcool}${c.parClient ? parClient || "Je ne peux pas le ramener à un client : il manque des couverts ou des familles de produits. " : ""}Boissons : ${formatEUR(boissons)} HT (${part(boissons)}). Nourriture : ${formatEUR(plats)} HT (${part(plats)}).`,
    chiffres: [],
    certitude:
      autres.isZero() && (!c.parClient || parClient) && (!c.alcool || !alcools.isZero()) ? "sure" : "partielle",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Famille", "CA HT", "Part"],
      nombres: [1, 2],
      lignes: [...parFamille]
        .filter(([, m]) => !m.isZero())
        .sort((a, b) => b[1].compare(a[1]))
        .slice(0, 12)
        .map(([nom, m]) => [nom, formatEUR(m), surTout(m)]),
    },
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(c.alcool && famillesAlcool.length
        ? [`Compté comme alcool, d'après les familles de votre caisse : ${famillesAlcool.join(", ")}.`]
        : []),
      ...(autres.isZero()
        ? []
        : [
            `${formatEUR(autres)} HT de ventes n'ont pas de famille connue : elles ne sont dans aucune des deux parts.`,
          ]),
    ],
    liens: lienVentes(d, p),
  });
}

/** Le jour où les ventes prévues couvrent ce qui manque, dit comme une prévision. Vide si un jour ne se prévoit pas. */
async function jourAtteint(d: Demande, reste: Period, manquant: Money): Promise<string> {
  const max = addDaysIso(reste.from, FORECAST_MAX_DAYS - 1);
  const to = reste.to < max ? reste.to : max;
  let cumul = Money.zero();
  for (const j of (await calendarForecast(d.ctx, d.ids, { from: reste.from, to }, undefined, d.today)).days) {
    if (j.closed) continue;
    if (j.revenue.value === null) return "";
    cumul = cumul.add(Money.of(j.revenue.value));
    if (cumul.compare(manquant) >= 0)
      return `Sans doute le ${nomJour(j.date)} ${frDate(j.date)}, si les ventes suivent la prévision. `;
  }
  return `Sans doute pas avant le ${frDate(to)} : la prévision donne ${formatEUR(cumul.round())} HT d'ici là. `;
}

/** « Il me manque combien pour faire 200 000 € ce mois-ci ? » : le montant écrit, et non l'objectif enregistré. */
async function manque(d: Demande, c: { cible: string }, titre?: string): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const { from, to } = lue.entiere;
  const hier = addDaysIso(d.today, -1);
  const fait: Period = { from, to: to < hier ? to : hier };
  const p: PeriodeLue = { ...lue, enCours: false };
  const cible = Money.of(c.cible);
  const v = fait.from <= fait.to ? await ventes(d, fait) : null;
  const realise = v && !absent(v.ca) ? Money.of(v.ca.value!) : Money.zero();
  const manquant = cible.sub(realise);
  const restants =
    to < d.today ? 0 : Math.round((Date.parse(to) - Date.parse(d.today > from ? d.today : from)) / 86_400_000) + 1;
  // « Quand est-ce que j'atteindrai 200 000 € ce mois-ci ? » : le jour où les ventes prévues y arrivent (CA15-147).
  const quand =
    /(?<= |^)quand(?= |$)/.test(normaliser(d.ecrit)) && restants && manquant.compare(Money.zero()) > 0
      ? await jourAtteint(d, { from: d.today > from ? d.today : from, to }, manquant)
      : "";
  const deja =
    v && !absent(v.ca)
      ? `${formatEUR(realise)} HT déjà faits.`
      : "Aucune vente n'est encore importée sur cette période.";
  return blocChiffres(
    "ca",
    d,
    { ...p, period: lue.entiere },
    {
      titre: titre ?? `Pour faire ${formatEUR(cible)} HT`,
      texte:
        manquant.compare(Money.zero()) <= 0
          ? `C'est déjà atteint : ${formatEUR(realise)} HT.`
          : restants
            ? `${quand}Il manque ${formatEUR(manquant.round())} HT, soit ${formatEUR(manquant.div(restants).round())} par jour pendant ${pluriel(restants, "jour")}, aujourd'hui compris. ${deja}`
            : `La période est finie : il a manqué ${formatEUR(manquant.round())} HT. ${deja}`,
      chiffres: v && !absent(v.ca) ? [{ figure: v.ca }] : [],
      certitude: v && !absent(v.ca) && !quand ? "sure" : "partielle",
      aSavoir: [
        ...(lue.parDefaut ? [`Pas de période dans votre question : j'ai pris ${lue.dit}.`] : []),
        `Je compte ${formatEUR(cible)} hors taxes, et les ventes importées jusqu'à hier.`,
      ],
      liens: lienVentes(d, p),
    },
  );
}

/** « Si je fais 9 000 € par jour ? » : les ventes déjà faites, plus ce montant chaque jour qui reste. Un calcul, pas une prévision. */
async function rythmeVise(d: Demande, c: De<"rythme_vise">): Promise<Bloc> {
  const lue = d.periode && d.periode.entiere.to >= d.today ? d.periode : lirePeriode("ce mois", d.today)!;
  const { from, to } = lue.entiere;
  const hier = addDaysIso(d.today, -1);
  const v = from <= hier ? await ventes(d, { from, to: hier }) : null;
  const fait = v && !absent(v.ca) ? Money.of(v.ca.value!) : null;
  const debut = d.today > from ? d.today : from;
  const jours = Math.round((Date.parse(to) - Date.parse(debut)) / 86_400_000) + 1;
  const parJour = Money.of(c.montant);
  const plus = parJour.mul(jours);
  return blocChiffres(
    "ca",
    d,
    { ...lue, enCours: false, period: lue.entiere },
    {
      titre: `À ${formatEUR(parJour)} par jour`,
      texte: `${fait ? `Vous finiriez à environ ${formatEUR(fait.add(plus).round())} HT` : `Vous feriez ${formatEUR(plus.round())} HT`} : ${pluriel(jours, "jour")} à ${formatEUR(parJour)}, aujourd'hui compris${fait ? `, en plus des ${formatEUR(fait)} HT déjà faits` : ""}.`,
      chiffres: v && !absent(v.ca) ? [{ figure: v.ca }] : [],
      certitude: "partielle",
      aSavoir: [
        `Je compte ${formatEUR(parJour)} hors taxes chaque jour, même vos jours de fermeture. C'est un calcul, pas une prévision.`,
        ...(fait ? [] : ["Aucune vente n'est encore importée sur cette période."]),
      ],
      liens: lienVentes(d, lue),
    },
  );
}

/** « Combien il me reste à faire pour battre l'an dernier ? » : le total de la période citée devient le montant à atteindre. */
async function battre(d: Demande, c: De<"battre">): Promise<Bloc> {
  const contre = lirePeriode(c.contre, d.today)!;
  // Décembre se compare à une période de même nature : l'année à l'année, le mois au mois, sauf si la question le dit.
  const nature = contre.nature === "annee" ? "annee" : contre.nature === "semaine" ? "semaine" : "mois";
  const p =
    d.periode ?? lirePeriode({ annee: "cette annee", semaine: "cette semaine", mois: "ce mois" }[nature], d.today)!;
  // « Ce mois-ci pour battre l'an dernier » : le même mois, un an avant.
  const unAn = nature === "annee" && p.nature !== "annee";
  const vise: Period = unAn
    ? p.nature === "mois"
      ? monthOf(`${Number(p.entiere.from.slice(0, 4)) - 1}${p.entiere.from.slice(4)}`)
      : { from: addDaysIso(p.entiere.from, -364), to: addDaysIso(p.entiere.to, -364) }
    : contre.entiere;
  const nom = unAn && p.nature === "mois" ? nomMois(vise.from) : contre.dit;
  const v = await ventes(d, vise);
  if (absent(v.ca) || vise.from >= p.entiere.from)
    return blocChiffres("ca", d, p, {
      titre: `Pour battre ${nom}`,
      texte: `Je ne peux pas comparer : ${absent(v.ca) ? "aucune vente n'est importée sur la période à battre" : "la période à battre n'est pas finie"}.`,
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  const b = await manque({ ...d, periode: p }, { cible: v.ca.value! }, `Pour battre ${nom}`);
  return { ...b, points: [`À battre : ${valeur(v.ca)}, du ${frDate(vise.from)} au ${frDate(vise.to)}.`] };
}

/** « Si je fais 10 000 € de plus, je gagne combien ? » : la marge qui reste après les coûts qui suivent les ventes. */
async function gain(d: Demande, c: De<"gain">): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  const m = Money.of(c.montant);
  const plus = c.sens > 0 ? "de plus" : "de moins";
  const connu = !absent(taux);
  return blocChiffres("resultat", d, p, {
    titre: "Simulation",
    texte: connu
      ? `${formatEUR(m)} HT de ventes ${plus}, c'est environ ${formatEUR(
          m
            .mul(toDecimal(taux.value!))
            .div(taux.unit === "percent" ? 100 : 1)
            .round(),
        )} de résultat ${plus}, avant impôt.`
      : `Je ne peux pas le calculer : il manque les ventes ou les achats de ${p.dit}.`,
    points: connu
      ? [
          `Sur 100 € vendus en ${p.dit}, ${formatEUR(Money.of(taux.value!))} restaient après les marchandises et les commissions.`,
        ]
      : [],
    chiffres: connu ? [{ figure: taux }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      "C'est un calcul, pas une prévision : loyer, énergie et salaires sont supposés inchangés. S'il faut plus de personnel, le gain est plus petit.",
    ],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien je gagne sur 1 000 € de ventes ? » : la part moyenne, toutes charges payées, du dernier mois fini. */
async function resteSur(d: Demande, c: De<"reste_sur">): Promise<Bloc> {
  const p = moisFini(d);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const connu = !absent(r.operatingResult) && !absent(r.revenueHt) && Money.of(r.revenueHt.value!).amount.gt(0);
  const m = Money.of(c.montant);
  const taux = connu ? Money.of(r.operatingResult.value!).amount.div(Money.of(r.revenueHt.value!).amount) : null;
  const reste = taux ? m.mul(taux).round() : null;
  const manque = r.missingCategories.length > 0;
  return blocChiffres("resultat", d, p, {
    titre: `Ce qu'il reste sur ${formatEUR(m)} de ventes`,
    texte: !reste
      ? `Je ne peux pas le calculer : il manque les ventes ou les charges de ${p.dit}.`
      : reste.isNegative()
        ? `Rien : en ${p.dit}, ${formatEUR(m)} HT de ventes vous ont coûté ${formatEUR(reste.negate())} de plus qu'ils n'ont rapporté.`
        : `Environ ${formatEUR(reste)}, avant impôt, une fois tout payé : marchandises, équipe, loyer et autres charges, comme en ${p.dit}.`,
    points: reste
      ? [
          "C'est une moyenne. Une vente de plus rapporte davantage, car le loyer est déjà payé : demandez « Si je fais 1 000 € de plus ? ».",
        ]
      : [],
    chiffres: connu ? [{ figure: r.operatingResult }, { figure: r.revenueHt }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: manque
      ? ["Des charges de ce mois ne sont pas encore saisies : le vrai reste est sans doute plus bas."]
      : [],
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
}

/** « Mes achats moyens par mois » : les mois finis de la période, ou des douze derniers mois. */
async function achatsParMois(d: Demande): Promise<Bloc> {
  const debut = monthOf(d.today).from;
  let from = debut;
  for (let i = 0; i < MOIS_MAX; i++) from = monthOf(addDaysIso(from, -1)).from;
  const long = d.periode && d.periode.period.to >= addDaysIso(d.periode.period.from, 45) ? d.periode : null;
  const period = long?.period ?? { from, to: addDaysIso(debut, -1) };
  const p: PeriodeLue = long ?? {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 12 derniers mois finis",
    parDefaut: true,
  };
  const entiers = moisDe(p.period)
    .filter((m) => m.from.endsWith("-01") && m.to === monthOf(m.from).to && m.to < d.today)
    .slice(-MOIS_MAX);
  const xs = [];
  for (const m of entiers) xs.push({ m, r: await purchasesSummary(d.ctx, d.ids, m) });
  const connus = xs.filter((x) => x.r.invoiceCount);
  return blocChiffres("achats", d, p, {
    titre: "Achats moyens par mois",
    texte: connus.length
      ? `${formatEUR(
          Money.sum(connus.map((x) => x.r.totalHt))
            .div(connus.length)
            .round(),
        )} HT d'achats par mois en moyenne, sur ${pluriel(connus.length, "mois avec des factures", "mois avec des factures")}.`
      : "Aucune facture d'achat sur les mois finis de cette période : je ne peux pas faire de moyenne.",
    chiffres: [],
    certitude: connus.length ? (connus.length === xs.length ? "sure" : "partielle") : "absente",
    sources: ["Achats › factures fournisseurs"],
    ...(connus.length
      ? {
          tableau: {
            colonnes: ["Mois", "Achats HT"],
            nombres: [1],
            lignes: xs.map((x) => [nomMois(x.m.from), x.r.invoiceCount ? formatEUR(x.r.totalHt) : "Donnée manquante"]),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? ["Pas de période dans votre question : j'ai pris les 12 derniers mois finis."] : []),
      ...(connus.length && connus.length < xs.length ? ["Les mois sans facture ne sont pas dans la moyenne."] : []),
    ],
    liens: [{ href: "/achats/factures", label: "Voir les factures" }],
  });
}

const TITRE_POSTE = { personnel: "Masse salariale", matiere: "Coût des marchandises", marge: "Marge brute" } as const;

/** « L'évolution de la masse salariale sur six mois » : le montant et sa part du CA, mois par mois. */
async function postes(d: Demande, { sujet }: De<"postes">): Promise<Bloc> {
  const p = periodeDe(d, sujet);
  const lus = await Promise.all(
    moisDe(p.period)
      .slice(-MOIS_MAX)
      .map(async (m) => ({ m, r: await getOperatingResult(d.ctx, d.ids, m) })),
  );
  const xs = lus.map(({ m, r }) => {
    const f = sujet === "personnel" ? r.payrollChargesHt : sujet === "matiere" ? r.costOfGoods : r.grossMargin;
    const ca = absent(r.revenueHt) ? null : Money.of(r.revenueHt.value!);
    const part = !absent(f) && ca?.amount.gt(0) ? toDecimal(f.value!).div(ca.amount).times(100) : null;
    return { m, f, part, plein: m.from.endsWith("-01") && m.to === monthOf(m.from).to };
  });
  const connus = xs.filter((x) => x.plein && x.part);
  const a = connus[0],
    b = connus.at(-1);
  const ecart = a && b && a !== b ? b.part!.minus(a.part!).toDecimalPlaces(1, D.ROUND_HALF_UP) : null;
  return blocChiffres(sujet, d, p, {
    titre: `${TITRE_POSTE[sujet]}, mois par mois`,
    texte: b
      ? `${valeur(b.f)} en ${nomMois(b.m.from)}, soit ${pct(b.part!)} du CA HT${ecart ? ` : ${ecart.isZero() ? "comme" : `${ecart.abs().toString().replace(".", ",")} ${ecart.abs().gte(2) ? "points" : "point"} de ${ecart.gt(0) ? "plus" : "moins"} qu'`}${ecart.isZero() ? " " : ""}en ${nomMois(a!.m.from)}` : ""}.`
      : "Il manque les ventes ou les coûts de ces mois : je ne peux pas montrer d'évolution.",
    chiffres: [],
    certitude: connus.length > 1 ? (connus.length === xs.length ? "sure" : "partielle") : "absente",
    sources: b?.f.sources,
    tableau: {
      colonnes: ["Mois", TITRE_POSTE[sujet], "Part du CA HT"],
      nombres: [1, 2],
      lignes: xs.map((x) => [
        `${nomMois(x.m.from)}${x.plein ? "" : " (incomplet)"}`,
        valeur(x.f),
        x.part ? pct(x.part) : "Donnée manquante",
      ]),
    },
    aSavoir: [
      "Estimation de gestion d'ALTAIR. Votre comptabilité officielle reste Pennylane.",
      ...(connus.length < xs.length ? ["Un mois incomplet ou sans donnée n'est pas comparé."] : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

/** « Le CA hors dimanche » : les autres jours, et ce que pesaient les jours retirés. */
async function sauf(d: Demande, c: De<"sauf">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(
    d,
    p.period,
    [0, 1, 2, 3, 4, 5, 6].filter((i) => !c.rangs.includes(i)),
  );
  const titre = `Ventes sans les ${c.dit}`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${valeur(v.ca)} HT sans les ${c.dit}, soit ${formatEUR(Money.of(v.ca.value!).div(v.jours).round())} HT en moyenne par jour de vente (${pluriel(v.jours, "jour")}).`,
    chiffres: [{ figure: v.ca }],
    certitude: "sure",
    aSavoir: p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : [],
    liens: lienVentes(d, p),
  });
}

/** « La médiane de mes ventes » : la moitié des jours font plus, l'autre moitié moins. */
async function mediane(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Journée médiane");
  const xs = [...v.parJour.values()].sort((a, b) => a.compare(b));
  const m = Math.floor(xs.length / 2);
  const milieu = xs.length % 2 ? xs[m]! : xs[m - 1]!.add(xs[m]!).div(2).round();
  return blocChiffres("ca", d, p, {
    titre: "Journée médiane",
    texte: `${formatEUR(milieu)} HT : la moitié de vos ${xs.length} jours de vente font plus, l'autre moitié fait moins. La moyenne est de ${formatEUR(Money.of(v.ca.value!).div(xs.length).round())} HT.`,
    chiffres: [],
    certitude: "sure",
    sources: v.ca.sources,
    aSavoir: p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : [],
    liens: lienVentes(d, p),
  });
}

/** « Combien de temps pour faire 50 000 € ? » : au rythme des 28 derniers jours finis. */
async function duree(d: Demande, c: De<"duree">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const cible = Money.of(c.cible);
  const titre = `Temps pour faire ${formatEUR(cible)} HT`;
  if (absent(v.ca) || Money.of(v.ca.value!).isZero()) return sansVente(d, p, titre);
  const jours = Math.round((Date.parse(p.period.to) - Date.parse(p.period.from)) / 86_400_000) + 1;
  const parJour = Money.of(v.ca.value!).div(jours);
  const n = cible.amount.div(parJour.amount).toDecimalPlaces(0, D.ROUND_UP).toNumber();
  return blocChiffres("ca", d, p, {
    titre,
    texte: `Environ ${pluriel(n, "jour")}, au rythme des 4 dernières semaines : ${formatEUR(parJour.round())} HT par jour, jours fermés compris.`,
    chiffres: [],
    certitude: "partielle",
    sources: v.ca.sources,
    aSavoir: ["C'est un calcul sur le passé, pas une promesse : une fête, la météo ou une fermeture change le rythme."],
    liens: lienVentes(d, p),
  });
}

/** « Le meilleur trimestre », « CA par semestre » : ceux de l'année dite ; celui en cours est montré, pas classé. */
async function trimestres(d: Demande): Promise<Bloc> {
  const { mois, nom, titre } = decoupage(d);
  // « Le meilleur trimestre en 2025 » : l'année dite, et non le trimestre en cours.
  const lue = lirePeriode(d.texte.replace(/(?<= |^)(?:trimestre|semestre)s?(?= |$)/g, ""), d.today);
  const p = lue && addDaysIso(lue.period.from, 180) <= lue.period.to ? lue : anneeDecoupee(d.texte, d.today, mois);
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, titre);
  const par = new Map<string, Money>();
  for (const [j, m] of v.parJour) {
    const cle = `${j.slice(0, 4)}-${Math.floor((Number(j.slice(5, 7)) - 1) / mois)}`;
    par.set(cle, (par.get(cle) ?? Money.zero()).add(m));
  }
  const xs = [...par]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cle, m]) => {
      const [an, n] = cle.split("-");
      const from = `${an}-${String(Number(n) * mois + 1).padStart(2, "0")}-01`,
        to = monthOf(addDaysIso(from, mois * 30 - 20)).to;
      return {
        nom: `${n === "0" ? "1er" : `${Number(n) + 1}e`} ${nom} ${an}`,
        m,
        plein: from >= p.period.from && to <= p.period.to && !ventesCoupees(d, to),
      };
    });
  const finis = xs.filter((x) => x.plein).sort((a, b) => b.m.compare(a.m));
  return blocChiffres("ca", d, p, {
    titre,
    texte:
      finis.length > 1
        ? `Le meilleur : ${finis[0]!.nom}, ${formatEUR(finis[0]!.m)} HT. Le plus faible : ${finis.at(-1)!.nom}, ${formatEUR(finis.at(-1)!.m)} HT.`
        : `Il n'y a pas assez de ${nom}s finis pour les comparer.`,
    chiffres: [],
    certitude: finis.length > 1 ? "sure" : "absente",
    sources: v.ca.sources,
    tableau: {
      colonnes: [majuscule(nom), "CA HT"],
      nombres: [1],
      lignes: xs.map((x) => [`${x.nom}${x.plein ? "" : " (incomplet)"}`, formatEUR(x.m)]),
    },
    liens: lienVentes(d, p),
  });
}

/**
 * « Mon CA par an », « évolution sur 3 ans » (C19-388) : une ligne par année. L'année en cours se compare aux mêmes jours de
 * l'année d'avant, jusqu'à la dernière vente reçue ; une année commencée en cours de route est dite incomplète, jamais comparée.
 */
async function annees(d: Demande): Promise<Bloc> {
  const titre = "Ventes par année";
  // Les jours finis seulement : la journée en cours n'est pas une baisse.
  const p = lirePeriode(`du 01/01/${Number(d.today.slice(0, 4)) - 3} au ${frDate(addDaysIso(d.today, -1))}`, d.today)!;
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, titre);
  const jours = [...v.parJour].sort(([a], [b]) => a.localeCompare(b));
  const premier = jours[0]![0],
    dernier = jours.at(-1)![0];
  const total = (from: string, to: string) =>
    Money.sum(jours.filter(([j]) => j >= from && j <= to).map(([, m]) => m)).round();
  const lignes = [...new Set(jours.map(([j]) => j.slice(0, 4)))].map((an) => ({
    an,
    m: total(`${an}-01-01`, `${an}-12-31`),
    // Une fermeture début janvier n'est pas un trou : au-delà du 15, les ventes de l'année ont commencé en route.
    debut: premier.slice(0, 4) === an && premier.slice(5) > "01-15" ? premier : null,
    fin: dernier.slice(0, 4) === an && dernier.slice(5) < "12-31" ? dernier : null,
  }));
  const finDe = lignes.at(-1)!;
  const avant = lignes.at(-2);
  let compare = "";
  if (avant && !avant.debut && Number(finDe.an) - Number(avant.an) === 1) {
    const borne = `${avant.an}${(finDe.fin ?? `${finDe.an}-12-31`).slice(4)}`;
    const ref = total(`${avant.an}-01-01`, borne);
    if (ref.amount.gt(0)) {
      const ecart = finDe.m.sub(ref).amount.div(ref.amount).mul(100);
      const jusque = finDe.fin ? `, comparé aux mêmes dates de ${avant.an}` : ` par rapport à ${avant.an}`;
      compare = ` C'est ${ecart.lt(0) ? "" : "+"}${pct(ecart)}${jusque}.`;
    }
  }
  const nom = (l: (typeof lignes)[number]) =>
    `${l.an}${l.debut ? `, depuis le ${frDate(l.debut)}` : ""}${l.fin ? `, jusqu'au ${frDate(l.fin)}` : ""}`;
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${nom(finDe)} : ${formatEUR(finDe.m)} HT.${compare}`,
    chiffres: [],
    certitude: "sure",
    sources: v.ca.sources,
    tableau: { colonnes: ["Année", "CA HT"], nombres: [1], lignes: lignes.map((l) => [nom(l), formatEUR(l.m)]) },
    liens: lienVentes(d, p),
  });
}

/** « C'est normal que lundi soit si bas ? » : ce jour face aux huit mêmes jours d'avant, sans deviner la cause. */
async function jourHabituel(d: Demande, c: De<"jour_habituel">): Promise<Bloc> {
  const lue = lirePeriode(c.jour, d.today);
  let jour = lue?.period.from ?? addDaysIso(d.today, -1);
  // « Vendredi » un jeudi : celui de la semaine passée, car le prochain n'a pas encore de ventes.
  while (jour >= d.today) jour = addDaysIso(jour, -7);
  const p = lirePeriode(`le ${frDate(jour)}`, d.today)!;
  const nom = nomJour(jour);
  const avant = { from: addDaysIso(jour, -56), to: addDaysIso(jour, -7) };
  const [v, autres] = await Promise.all([ventes(d, p.period), ventes(d, avant, [rangJour(jour)])]);
  const titre = `Votre ${nom} face à d'habitude`;
  const dit = `le ${nom} ${frDate(jour)}`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  const ca = Money.of(v.ca.value!);
  const refs = [...autres.parJour.entries()].sort((a, b) => a[1].compare(b[1]));
  const moyenne = refs.length
    ? Money.sum(refs.map(([, m]) => m))
        .div(refs.length)
        .round()
    : null;
  if (!moyenne || moyenne.isZero())
    return blocChiffres("ca", d, p, {
      titre,
      texte: `${valeur(v.ca)} HT ${dit}. Je n'ai pas de ${nom} plus ancien pour comparer.`,
      chiffres: [{ figure: v.ca }],
      certitude: "partielle",
      liens: lienVentes(d, p),
    });
  const [bas, haut] = [refs[0]!, refs.at(-1)!];
  const ecart = ca.amount.minus(moyenne.amount).div(moyenne.amount).times(100);
  const memeNiveau = ecart.abs().lt(0.5);
  const sens = ecart.isNegative() ? "moins" : "plus";
  const place =
    ca.compare(bas[1]) < 0
      ? `C'est plus bas que tous vos ${nom}s des 8 semaines d'avant.`
      : ca.compare(haut[1]) > 0
        ? `C'est plus haut que tous vos ${nom}s des 8 semaines d'avant.`
        : `Cela reste dans vos habitudes : ces ${nom}s vont de ${formatEUR(bas[1])} à ${formatEUR(haut[1])}.`;
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${valeur(v.ca)} HT ${dit}, ${memeNiveau ? "comme un" : `soit ${pct(ecart.abs())} de ${sens} qu'un`} ${nom} habituel (${formatEUR(moyenne)} HT en moyenne sur ${pluriel(refs.length, "jour")}). ${place}`,
    chiffres: [{ figure: v.ca }],
    certitude: refs.length < 3 || c.service ? "partielle" : "sure",
    aSavoir: [
      "Je compare des ventes. Je ne connais pas les autres causes : météo, travaux, fête ou matériel en panne.",
      ...(c.service ? [`Je compare la journée entière, et non le ${c.service} seul.`] : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « La part du samedi dans mon CA ». */
async function partJours(d: Demande, c: De<"part_jours">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  // Sur quelques jours, un samedi de plus ou de moins change tout : huit semaines entières quand rien n'est dit.
  const p =
    lue.parDefaut || addDaysIso(lue.period.from, 6) > lue.period.to
      ? { ...lirePeriode("8 dernieres semaines", d.today)!, parDefaut: true }
      : lue;
  const [v, tout] = await Promise.all([ventes(d, p.period, c.rangs), ventes(d, p.period)]);
  const titre = `Part des ventes ${c.dit}`;
  if (absent(tout.ca) || Money.of(tout.ca.value!).isZero()) return sansVente(d, p, titre);
  const m = absent(v.ca) ? Money.zero() : Money.of(v.ca.value!);
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${pct(m.amount.div(Money.of(tout.ca.value!).amount).times(100))} de vos ventes se font ${c.dit} : ${formatEUR(m)} HT sur ${valeur(tout.ca)} HT.`,
    chiffres: [],
    certitude: "sure",
    sources: tout.ca.sources,
    aSavoir: p.parDefaut ? ["Calculé sur les 8 dernières semaines entières."] : [],
    liens: lienVentes(d, p),
  });
}

/** Ces ventes en nombre de couverts, au ticket HT de la période lue ; rien si la caisse ne transmet pas les couverts. */
function enCouverts(ca: Money, r: Awaited<ReturnType<typeof profitability>>["result"]): string | null {
  if (absent(r.covers) || absent(r.revenueHt) || !toDecimal(r.revenueHt.value!).gt(0)) return null;
  const n = ca.amount.times(toDecimal(r.covers.value!)).div(toDecimal(r.revenueHt.value!));
  return n.gt(0)
    ? n
        .toDecimalPlaces(0, D.ROUND_UP)
        .toString()
        .replace(/\B(?=(\d{3})+$)/g, " ")
    : null;
}

/** « Combien de CA pour financer un salaire de 2 500 € ? » : la dépense, divisée par ce que laissent 100 € de ventes. */
async function financer(d: Demande, c: Omit<De<"financer">, "genre">, dont?: string): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven, result: r } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  const m = Money.of(c.montant);
  const connu = !absent(taux) && toDecimal(taux.value!).gt(0);
  const part = connu ? toDecimal(taux.value!).div(taux.unit === "percent" ? 100 : 1) : null;
  const ca = part ? Money.of(m.amount.div(part).toFixed(2)) : null;
  const couverts = ca && enCouverts(ca, r);
  // « Si je baisse mon loyer de 500 € » : une charge en moins va tout entière au bénéfice (C19-399).
  if (c.economie)
    return blocChiffres("seuil", d, p, {
      titre: `Économiser ${formatEUR(m)} par mois`,
      texte: `${formatEUR(m)} de charges en moins chaque mois, c'est ${formatEUR(m)} de bénéfice avant impôt en plus par mois, soit ${formatEUR(m.mul(12))} sur un an.${ca ? ` Pour gagner autant en vendant plus, il faudrait environ ${formatEUR(ca)} HT de ventes en plus par mois.` : ""}`,
      points: [],
      chiffres: part ? [{ figure: taux }] : [],
      certitude: "partielle",
      aSavoir: [
        "Le calcul est le même pour un loyer, l'énergie, une assurance ou une autre charge.",
        "Je compte cette somme hors taxes et chaque mois, avec les mêmes ventes. C'est un calcul, pas une prévision.",
      ],
      liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
    });
  // « Embaucher à 1 900 € net » : le coût complet est plus élevé, et la phrase le dit d'abord (C15-1012).
  const enNet = /(?<= |^)nets?(?= |$)/.test(d.ecrit)
    ? `${formatEUR(m)} nets coûtent plus que ce montant : il faut y ajouter toutes les cotisations. Sans elles, le calcul donne ceci. `
    : "";
  // « … combien de jours de ventes », « combien de couverts par jour » : ramené aux jours ouverts du mois lu (C15-991, 992).
  const enJours = /(?<= |^)combien de jours?(?= |$)/.test(d.ecrit) || /(?<= |^)combien de jours?(?= |$)/.test(d.texte);
  const parJour = /(?<= |^)par jour(?= |$)/.test(d.ecrit);
  const ouverts = ca && (enJours || parJour) ? (await ventes(d, p.period)).parJour.size : 0;
  const moyen = ouverts && !absent(r.revenueHt) ? toDecimal(r.revenueHt.value!).div(ouverts) : null;
  const auJour =
    !ca || !ouverts || !moyen?.gt(0)
      ? ""
      : enJours
        ? `Environ ${pluriel(Number(ca.amount.div(moyen).toDecimalPlaces(0, D.ROUND_UP).toString()), "jour")} de ventes, au rythme de ${p.dit}. `
        : `Environ ${formatEUR(Money.of(ca.amount.div(ouverts).toFixed(2)))} HT par jour${enCouverts(ca, r) ? `, soit ${enCouverts(Money.of(ca.amount.div(ouverts).toFixed(2)), r)} couverts par jour` : ""}, sur ${pluriel(ouverts, "jour ouvert", "jours ouverts")}. `;
  return blocChiffres("seuil", d, p, {
    titre: `Ventes pour financer ${formatEUR(m)}`,
    texte: ca
      ? `${enNet}${auJour}${dont ?? ""}Il faut environ ${formatEUR(ca)} HT de ventes${dont ? "" : " en plus"}${couverts ? `, soit environ ${couverts} couverts,` : ""} pour couvrir ${formatEUR(m)}${dont ? "" : " de dépense"}.`
      : `Je ne peux pas le calculer : il manque les ventes ou les achats de ${p.dit}.`,
    points: part
      ? [
          `Sur 100 € vendus en ${p.dit}, ${formatEUR(Money.of(taux.value!))} restaient après les marchandises et les commissions.`,
        ]
      : [],
    chiffres: part ? [{ figure: taux }] : [],
    certitude: part ? "partielle" : "absente",
    aSavoir: c.salaire
      ? [
          "Comptez le coût complet pour l'entreprise, cotisations patronales comprises : il est plus élevé que le salaire net ou brut.",
        ]
      : [],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien de couverts pour gagner 5 000 € ? » : le seuil du dernier mois fini, plus ce qu'il faut vendre pour ce bénéfice. */
async function pourGagner(d: Demande, c: De<"gagner">): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven, result: r } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate,
    seuil = breakEven.breakEvenRevenue;
  // « 1 500 € par semaine » : ramené au mois du calcul, 52 semaines ou les jours ouverts, puis redit (CA15-196).
  const dite = Money.of(c.cible);
  const ouverts = c.par === "jour" ? (await ventes(d, p.period)).parJour.size : 0;
  const cible =
    c.par === "semaine"
      ? Money.of(dite.amount.times(52).div(12).toFixed(2))
      : c.par === "jour"
        ? Money.of(dite.amount.times(ouverts).toFixed(2))
        : dite;
  const connu =
    (c.par !== "jour" || ouverts > 0) &&
    !absent(taux) &&
    !absent(seuil) &&
    toDecimal(taux.value!).gt(0) &&
    !achatsIncomplets(r);
  const ca = connu
    ? Money.of(seuil.value!)
        .add(Money.of(cible.amount.div(toDecimal(taux.value!).div(taux.unit === "percent" ? 100 : 1)).toFixed(2)))
        .round()
    : null;
  const couverts = ca && enCouverts(ca, r);
  // La réponse revient à la durée demandée : « par semaine », « par jour ».
  const part =
    ca && c.par && Money.of((c.par === "semaine" ? ca.amount.times(12).div(52) : ca.amount.div(ouverts)).toFixed(2));
  const parts = part ? enCouverts(part, r) : null;
  const parPeriode = part ? ` Par ${c.par} : ${formatEUR(part)} HT${parts ? `, soit ${parts} couverts` : ""}.` : "";
  return blocChiffres("seuil", d, p, {
    titre: c.par
      ? `Ventes pour gagner ${formatEUR(dite)} par ${c.par}`
      : `Ventes pour gagner ${formatEUR(cible)} en un mois`,
    texte: ca
      ? `${c.par ? `${formatEUR(dite)} de bénéfice par ${c.par}, c'est environ ${formatEUR(cible)} par mois${c.par === "jour" ? `, sur ${pluriel(ouverts, "jour ouvert", "jours ouverts")}` : ""}. ` : ""}Il faut environ ${formatEUR(ca)} HT de ventes dans le mois${couverts ? `, soit ${couverts} couverts` : ""}, avec les charges de ${p.dit}.${parPeriode}`
      : `Je ne peux pas le calculer : il manque des ventes, des achats ou des charges en ${p.dit}.`,
    points: ca
      ? [
          `En ${p.dit} : ${valeur(r.revenueHt)} HT de ventes et ${valeur(r.operatingResult)} de résultat estimé.`,
          `Pour ne rien perdre, il fallait ${valeur(seuil)} HT.`,
        ]
      : [],
    chiffres: ca ? [{ figure: seuil }, { figure: taux }] : [],
    certitude: ca ? "partielle" : "absente",
    aSavoir: [
      "Avant impôt sur les bénéfices, et avant votre propre rémunération si elle n'est pas dans les charges.",
      "Marchandises et commissions suivent les ventes ; loyer, énergie et salaires sont comptés comme fixes.",
      ...(c.couverts && ca && !couverts ? ["Votre caisse ne transmet pas les couverts de ce mois."] : []),
    ],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien je dois vendre pour payer mon loyer ? » : cette charge, lue dans le dernier mois fini. */
async function couvrir(d: Demande, c: De<"couvrir">): Promise<Bloc> {
  const p = moisFini(d);
  // Les salaires ne sont pas une facture : leur ligne se lit à part.
  const dite =
    chargeDite(c.charge) ?? (/^salaires$/.test(c.charge) ? ([/salaires/, /salaire/, "salaires"] as const) : null);
  const { chargesByCategory } = await getOperatingResult(d.ctx, d.ids, p.period);
  const ligne = dite && chargesByCategory.find((x) => dite[1].test(normaliser(x.label)));
  if (!ligne || !Money.of(ligne.amountHt).amount.gt(0))
    return blocChiffres("seuil", d, p, {
      titre: "Ventes pour couvrir une charge",
      texte: `Aucune charge « ${dite ? dite[2] : c.charge} » n'est connue pour ${p.dit}. Donnez-moi son montant : « combien de CA pour financer 2 500 € ».`,
      chiffres: [],
      certitude: "absente",
      liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
    });
  return financer(
    d,
    { montant: ligne.amountHt, salaire: false },
    `${ligne.label} en ${p.dit} : ${formatEUR(Money.of(ligne.amountHt))} HT. `,
  );
}

/** « Quel ticket moyen pour faire 10 000 € par jour ? », avec les couverts d'une journée habituelle. */
async function ticketPour(d: Demande, c: De<"ticket_pour">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const cible = Money.of(c.cible);
  const titre = `Ticket moyen pour faire ${formatEUR(cible)} par jour`;
  if (absent(v.ticket) || !v.jours)
    return blocChiffres("couverts", d, p, {
      titre,
      texte: "Il me manque le nombre de couverts des 4 dernières semaines : je ne peux pas le calculer.",
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  const parJour = toDecimal(v.couverts.value!).div(v.jours);
  // Bar et vente à emporter font déjà une part de la journée : le reste seul est à répartir entre les couverts (C19-307).
  const sansCouvert = v.aPart.div(v.jours).round();
  const reste = cible.sub(sansCouvert);
  if (reste.isZero() || reste.isNegative())
    return blocChiffres("couverts", d, p, {
      titre,
      texte: `Vos tickets sans couverts (bar, vente à emporter) font déjà ${formatEUR(sansCouvert)} TTC par jour de vente : l'objectif est atteint sans compter les tables.`,
      chiffres: [{ figure: v.ticket }],
      certitude: "partielle",
      liens: lienVentes(d, p),
    });
  return blocChiffres("couverts", d, p, {
    titre,
    texte: `Il faudrait ${formatEUR(reste.div(parJour).round())} TTC par couvert, avec vos ${parJour.toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente. Aujourd'hui : ${valeur(v.ticket)}.`,
    chiffres: [{ figure: v.ticket }],
    certitude: "partielle",
    aSavoir: [
      "Couverts et ticket moyen des 4 dernières semaines. L'objectif est compté TTC.",
      ...(sansCouvert.isZero()
        ? []
        : [
            `Les tickets sans couverts (bar, vente à emporter) restent à ${formatEUR(sansCouvert)} TTC par jour de vente.`,
          ]),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Combien de couverts à 30 € pour faire 9 000 € ? » : le ticket écrit, et non celui du restaurant. */
async function couvertsA(d: Demande, c: De<"couverts_a">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const n = Money.of(c.cible).amount.div(Money.of(c.ticket).amount).toDecimalPlaces(0, D.ROUND_UP).toNumber();
  return blocChiffres("couverts", d, p, {
    titre: "Simulation",
    texte: `Il faut ${n.toLocaleString("fr-FR")} couverts à ${formatEUR(Money.of(c.ticket))} pour faire ${formatEUR(Money.of(c.cible))}.${absent(v.ticket) ? "" : ` Votre ticket moyen des 4 dernières semaines est de ${valeur(v.ticket)} TTC.`}`,
    chiffres: absent(v.ticket) ? [] : [{ figure: v.ticket }],
    certitude: "sure",
    liens: lienVentes(d, p),
  });
}

/** « Masse salariale pour rester sous 35 % » : la somme permise par les ventes de la période, face au réel. */
/** « Quel CA pour avoir 30 % de masse salariale ? » : le coût connu, divisé par la part voulue. */
async function caPourPart(d: Demande, c: De<"ca_pour_part">): Promise<Bloc> {
  const p = periodeDe(d, c.sujet);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const f = c.sujet === "personnel" ? r.payrollChargesHt : r.costOfGoods;
  const quoi = c.sujet === "personnel" ? "personnel" : "marchandises";
  const titre = `Ventes pour ${pct(toDecimal(c.pct))} de ${quoi}`;
  if (absent(r.revenueHt)) return { ...sansVente(d, p, titre), sujet: c.sujet };
  const faut = absent(f) ? null : Money.of(f.value!).div(toDecimal(c.pct)).mul(100).round();
  const manque = faut?.sub(Money.of(r.revenueHt.value!)).round();
  return blocChiffres(c.sujet, d, p, {
    titre,
    texte:
      faut && manque
        ? `Il faudrait ${formatEUR(faut)} HT de ventes pour que vos ${valeur(f)} de ${quoi} pèsent ${pct(toDecimal(c.pct))} du CA. ${manque.amount.gt(0) ? `Il en manque ${formatEUR(manque)}.` : "C'est déjà atteint."}`
        : `Le coût du poste « ${quoi} » n'est pas connu sur cette période.`,
    chiffres: [{ figure: r.revenueHt }, ...(absent(f) ? [] : [{ figure: f }])],
    certitude: faut ? "partielle" : "absente",
    aSavoir: [
      c.sujet === "personnel"
        ? "Calculé avec la même équipe : plus de ventes peuvent demander plus d'heures."
        : "Les achats montent avec les ventes : pour baisser cette part, il faut surtout acheter mieux ou vendre plus cher.",
      ...(achatsIncomplets(r) && c.sujet === "matiere"
        ? ["Des factures d'achat manquent sans doute sur la période."]
        : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

async function plafond(d: Demande, c: De<"plafond">): Promise<Bloc> {
  const p = periodeDe(d, c.sujet);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const f = c.sujet === "personnel" ? r.payrollChargesHt : r.costOfGoods;
  const quoi = c.sujet === "personnel" ? "personnel" : "marchandises";
  const titre = `${c.sujet === "personnel" ? "Masse salariale" : "Achats"} à ${pct(toDecimal(c.pct))} du CA`;
  if (absent(r.revenueHt)) return { ...sansVente(d, p, titre), sujet: c.sujet };
  const max = Money.of(r.revenueHt.value!).mul(toDecimal(c.pct)).div(100).round();
  const reste = absent(f) ? null : max.sub(Money.of(f.value!)).round();
  return blocChiffres(c.sujet, d, p, {
    titre,
    texte: `${formatEUR(max)} au plus pour ${valeur(r.revenueHt)} HT de ventes.${
      reste
        ? ` Vous en êtes à ${valeur(f)} de ${quoi} : ${reste.isNegative() ? `${formatEUR(reste.negate())} de trop` : `encore ${formatEUR(reste)} possibles`}.`
        : ` Le coût du poste « ${quoi} » n'est pas connu sur cette période.`
    }`,
    chiffres: [{ figure: r.revenueHt }, ...(absent(f) ? [] : [{ figure: f }])],
    certitude: reste ? "partielle" : "absente",
    aSavoir: [
      ...(p.enCours ? ["Calculé sur les ventes déjà faites : la somme permise augmente avec les ventes à venir."] : []),
      ...(c.sujet === "matiere" && p.enCours ? ["Des factures d'achat peuvent encore manquer."] : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

export const sujetDuCalcul = (
  c: Calcul,
):
  | "ca"
  | "caisse"
  | "couverts"
  | "achats"
  | "resultat"
  | "personnel"
  | "matiere"
  | "marge"
  | "seuil"
  | "plats"
  | "ventes_detail"
  | "tresorerie"
  | "charges"
  | "meilleures_ventes" => {
  if (c.genre === "postes" || c.genre === "plafond" || c.genre === "ca_pour_part") return c.sujet;
  if (c.genre === "gagner" || c.genre === "financer" || c.genre === "couvrir") return "seuil";
  if (c.genre === "ticket_pour" || c.genre === "couverts_a") return "couverts";
  if (c.genre === "gain" || c.genre === "reste_sur") return "resultat";
  if (c.genre === "unites") return "ca";
  if (c.genre === "achats_par_mois" || c.genre === "produits_achetes") return "achats";
  if (c.genre === "tickets") return "caisse";
  if (c.genre === "limite") return c.mesure === "ca" ? "ca" : "couverts";
  if (c.genre === "semaines") return c.mesure === "ticket" ? "couverts" : c.mesure;
  if (c.genre === "mois_a") return c.sujet;
  if (c.genre === "achats_a") return "achats";
  if (c.genre === "service_a") return c.mesure;
  if (c.genre === "sans_fiche") return "plats";
  if (c.genre === "points") return c.sujet;
  if (c.genre === "ticket_service") return "couverts";
  if (c.genre === "cout_planning") return "personnel";
  if (c.genre === "ventes_du_jour" || c.genre === "ventes_du_service") return "meilleures_ventes";
  if (c.genre === "heures") return "ventes_detail";
  if (c.genre === "par_couvert") return "couverts";
  if (c.genre === "prix_achat")
    return desSalaires(c.quoi) ? "personnel" : toutesLesCharges(c.quoi) || chargeDite(c.quoi) ? "charges" : "achats";
  if (c.genre === "charge_passe") return "charges";
  if (c.genre === "autonomie" || c.genre === "tenir_baisse") return "tresorerie";
  if (c.genre === "fermer") return "resultat";
  return "ca";
};

export const calculer = (d: Demande, c: Calcul): Promise<Bloc> => {
  switch (c.genre) {
    case "mois_a":
      return moisA(d, c);
    case "achats_a":
      return achatsA(d, c);
    case "service_a":
      return serviceA(d, c);
    case "service_palmares":
      return servicePalmares(d, c);
    case "prix_carte":
      return prixCarte(d, c);
    case "sans_fiche":
      return sansFiche(d);
    case "points":
      return points(d, c);
    case "ticket_service":
      return ticketDuService(d, c);
    case "cout_planning":
      return coutDuPlanning(d);
    case "ventes_du_service":
      return ventesDuMoment(d, c);
    case "ventes_du_jour":
      return ventesDuJour(d, c);
    case "heures":
      return ventesEntreHeures(d, c);
    case "serie":
      return serieDeJours(d, c);
    case "par_couvert":
      return parCouvert(d, c);
    case "prix_achat":
      return prixAchat(d, c);
    case "autonomie":
      return autonomie(d);
    case "produits_achetes":
      return produitsAchetes(d);
    case "tenir_baisse":
      return tenirSiBaisse(d, c);
    case "fermer":
      return fermer(d, c);
    case "feries":
      return joursFeries(d);
    case "battre":
      return battre(d, c);
    case "charge_passe":
      return chargePasse(d, c);
    case "rythme_vise":
      return rythmeVise(d, c);
    case "hors":
      return ventesHors(d, c.quoi);
    case "rythme":
      return rythmeDeVente(d, c.quoi, c.par);
    case "couvrir":
      return couvrir(d, c);
    case "palmares":
      return palmares(d, c);
    case "tickets":
      return tickets(d, c);
    case "limite":
      return limite(d, c);
    case "semaines":
      return semaines(d, c);
    case "mois":
      return mois(d);
    case "postes":
      return postes(d, c);
    case "trimestres":
      return trimestres(d);
    case "annees":
      return annees(d);
    case "part_jours":
      return partJours(d, c);
    case "jour_habituel":
      return jourHabituel(d, c);
    case "gagner":
      return pourGagner(d, c);
    case "financer":
      return financer(d, c);
    case "ticket_pour":
      return ticketPour(d, c);
    case "couverts_a":
      return couvertsA(d, c);
    case "ca_pour_part":
      return caPourPart(d, c);
    case "plafond":
      return plafond(d, c);
    case "sauf":
      return sauf(d, c);
    case "mediane":
      return mediane(d);
    case "duree":
      return duree(d, c);
    case "familles":
      return familles(d, c);
    case "manque":
      return manque(d, c);
    case "unites":
      return unitesEnPlus(d, c);
    case "gain":
      return gain(d, c);
    case "reste_sur":
      return resteSur(d, c);
    case "achats_par_mois":
      return achatsParMois(d);
  }
};
