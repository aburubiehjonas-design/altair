import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { type PeriodeLue, nbJours, lirePeriode } from "@/lib/ialtair/periode";
import { type Bloc, evolution } from "@/lib/ialtair/reponse";
import { weekOf, addDaysIso, monthOf } from "@/lib/reports/period";
import { purchasesSummary } from "@/lib/services/purchasing/purchases-analyse";
import { majuscule } from "@/lib/ialtair/texte";
import {
  type Demande,
  blocChiffres,
  semaineCourte,
  moisDe,
  nomMois,
  absent,
  periodeDe,
  decoupage,
  anneeDecoupee,
  ventesCoupees,
} from "@/lib/services/steering/ialtair-commun";
import { marchandisesDuResultat } from "@/lib/services/steering/ialtair-terrain-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { lienVentes, MOIS_MAX, frDate, sansVente, type De, pct } from "@/lib/services/steering/ialtair-calculs-commun";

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
export async function semaines(d: Demande, { mesure, weekEnds, parMois }: De<"semaines">): Promise<Bloc> {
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
export async function mois(d: Demande): Promise<Bloc> {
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

/** « Le meilleur trimestre », « CA par semestre » : ceux de l'année dite ; celui en cours est montré, pas classé. */
export async function trimestres(d: Demande): Promise<Bloc> {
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
export async function annees(d: Demande): Promise<Bloc> {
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
