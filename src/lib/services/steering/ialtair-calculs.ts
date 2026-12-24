/** Réponses d'IA.LTAIR aux questions qui demandent un calcul sur les ventes ou les achats, et non leur total. Lecture seule. */
import { D, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { salesSide } from "@/lib/finance/my-money";
import { pluriel } from "@/lib/format/pluriel";
import type { Calcul } from "@/lib/ialtair/calculs";
import { lirePeriode, nomJour, periodeParDefaut, type PeriodeLue } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { evolution, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { profitability } from "@/lib/services/finance/forecast";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { salesGrouped } from "@/lib/services/finance/sales";
import { purchasesSummary } from "@/lib/services/purchasing/purchases";
import { absent, blocChiffres, lienPeriode, periodeDe, type Demande } from "@/lib/services/steering/ialtair-commun";
import { ventes } from "@/lib/services/steering/ialtair-finance";

const frDate = (d: string) => d.split("-").reverse().join("/");
/** « 02/11 au 08/11/26 » : tient dans une colonne de téléphone. */
const semaineCourte = (lundi: string) => {
  const [de, a] = [frDate(lundi), frDate(addDaysIso(lundi, 6))];
  return `${de.slice(0, 5)} au ${a.slice(0, 6)}${a.slice(8)}`;
};
const nomMois = (j: string) =>
  new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
const MOIS_MAX = 12;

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

/** « Combien de jours à plus de 200 couverts ? » */
function joursEnCouverts(d: Demande, c: De<"jours">, p: PeriodeLue, v: Awaited<ReturnType<typeof ventes>>): Bloc {
  const connus = [...v.couvertsParJour].filter((x): x is [string, number] => x[1] !== null && x[1] > 0);
  const lignes = connus
    .filter(([, n]) => (c.dessus ? n > Number(c.seuil) : n < Number(c.seuil)))
    .sort(([a], [b]) => a.localeCompare(b));
  const manquants = v.couvertsParJour.size - connus.length;
  return blocChiffres("couverts", d, p, {
    titre: `Jours à ${c.dessus ? "plus" : "moins"} de ${c.seuil} couverts`,
    texte: connus.length
      ? `${lignes.length ? pluriel(lignes.length, "jour") : "Aucun jour"} sur ${connus.length} avec ${c.dessus ? "plus" : "moins"} de ${c.seuil} couverts.`
      : "Aucun nombre de couverts n'est connu sur cette période.",
    chiffres: [],
    certitude: !connus.length ? "absente" : manquants ? "partielle" : "sure",
    sources: v.ca.sources,
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Jour", "Couverts"],
            nombres: [1],
            lignes: lignes.slice(0, 31).map(([j, n]) => [`${nomJour(j)} ${frDate(j)}`, String(n)]),
            ...(lignes.length > 31 ? { reste: `${lignes.length - 31} autres jours.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(manquants && connus.length ? [`${pluriel(manquants, "jour")} sans nombre de couverts : non comptés.`] : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Combien de jours au-dessus de 9 000 € ? » */
async function jours(d: Demande, c: De<"jours">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(d, p.period);
  if (c.couverts) return joursEnCouverts(d, c, p, v);
  const seuil = Money.of(c.seuil);
  const titre = `Jours ${c.dessus ? "au-dessus" : "en dessous"} de ${formatEUR(seuil)} HT`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  const lignes = [...v.parJour]
    .filter(([, m]) => (c.dessus ? m.compare(seuil) > 0 : m.compare(seuil) < 0))
    .sort(([a], [b]) => a.localeCompare(b));
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${lignes.length ? pluriel(lignes.length, "jour") : "Aucun jour"} sur ${v.parJour.size} avec ${c.dessus ? "plus" : "moins"} de ${formatEUR(seuil)} HT de ventes.`,
    chiffres: [],
    certitude: "sure",
    sources: v.ca.sources,
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT"],
            nombres: [1],
            lignes: lignes.slice(0, 31).map(([j, m]) => [`${nomJour(j)} ${frDate(j)}`, formatEUR(m)]),
            ...(lignes.length > 31 ? { reste: `${lignes.length - 31} autres jours.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      "Les montants sont hors taxes. Les jours sans aucune vente importée ne sont pas comptés.",
    ],
    liens: lienVentes(d, p),
  });
}

/** « Mes couverts par semaine », « le ticket moyen par semaine » : les deux dans le même tableau. */
function couvertsParSemaine(d: Demande, p: PeriodeLue, v: Awaited<ReturnType<typeof ventes>>, ticket: boolean): Bloc {
  const lundis = [...new Set([...v.parJour.keys()].map((j) => weekOf(j).from))].sort();
  const xs = lundis.map((l) => {
    const jours = [...v.couvertsParJour].filter(([j]) => weekOf(j).from === l);
    const n = jours.some(([, c]) => c === null) ? null : jours.reduce((s, [, c]) => s + (c ?? 0), 0);
    const ttc = Money.sum([...v.ttcParJour].filter(([j]) => weekOf(j).from === l).map(([, m]) => m));
    return {
      l,
      n: n || null,
      ttc,
      ticket: n ? ttc.div(n).round() : null,
      pleine: l >= p.period.from && addDaysIso(l, 6) <= p.period.to,
    };
  });
  const pleines = xs.filter((x): x is typeof x & { n: number } => x.pleine && x.n !== null);
  const servis = pleines.reduce((s, x) => s + x.n, 0);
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

/** « Le CA semaine par semaine » : du lundi au dimanche ; une semaine coupée est montrée, pas classée. */
async function semaines(d: Demande, { mesure }: De<"semaines">): Promise<Bloc> {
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
  return blocChiffres("ca", d, p, {
    titre: "Ventes par semaine",
    texte:
      pleines.length > 1
        ? `${formatEUR(
            Money.sum(pleines.map(([, m]) => m))
              .div(pleines.length)
              .round(),
          )} HT en moyenne sur ${pleines.length} semaines entières. La meilleure : ${semaine(tete![0])}, ${formatEUR(tete![1])}. La plus faible : ${semaine(queue![0])}, ${formatEUR(queue![1])}.`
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

/** Les mois de la période, le premier et le dernier coupés à ses dates. */
function moisDe({ from: debut, to }: Period): Period[] {
  const out: Period[] = [];
  for (let from = debut; from <= to; from = addDaysIso(monthOf(from).to, 1)) {
    const fin = monthOf(from).to;
    out.push({ from, to: fin < to ? fin : to });
  }
  return out;
}

/** « L'évolution du CA sur six mois » : une ligne par mois. */
async function mois(d: Demande, c: De<"mois">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const p =
    c.seuil && addDaysIso(lue.period.from, 45) > lue.period.to
      ? { ...lirePeriode("12 derniers mois", d.today)!, parDefaut: true }
      : lue;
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
  if (c.seuil) {
    const seuil = Money.of(c.seuil);
    const gardes = pleins.filter((x) => (c.dessus ? x.total!.compare(seuil) > 0 : x.total!.compare(seuil) < 0));
    return blocChiffres("ca", d, p, {
      titre: `Mois ${c.dessus ? "au-dessus" : "en dessous"} de ${formatEUR(seuil)} HT`,
      texte: pleins.length
        ? `${gardes.length ? pluriel(gardes.length, "mois", "mois") : "Aucun mois"} sur ${pleins.length} avec ${c.dessus ? "plus" : "moins"} de ${formatEUR(seuil)} HT de ventes.`
        : "Il n'y a pas de mois entier avec des ventes sur cette période.",
      chiffres: [],
      certitude: pleins.length ? "sure" : "absente",
      sources: v.ca.sources,
      ...(gardes.length
        ? {
            tableau: {
              colonnes: ["Mois", "CA HT"],
              nombres: [1],
              lignes: gardes.map((x) => [nomMois(x.m.from), formatEUR(x.total!)]),
            },
          }
        : {}),
      aSavoir: [
        ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
        "Le mois en cours n'est pas compté : il n'est pas fini.",
      ],
      liens: lienVentes(d, p),
    });
  }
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
  const estAlcool = (g: string | null) => {
    const n = normaliser(g ?? "");
    return (
      salesSide(g) === "drinks" &&
      /(?<= |^)(?:alcool\w*|vins?|bieres?|cocktails?|champagnes?|spiritueux|digestifs?|aperitifs?)(?= |$)/.test(n) &&
      !/(?<= |^)(?:sans|non) alcool/.test(n)
    );
  };
  const famillesAlcool = [...parFamille.keys()].filter(estAlcool);
  const alcools = Money.sum(lignes.filter((x) => estAlcool(x.groupe)).map((x) => Money.of(x.amountHt)));
  const total = connu.add(autres);
  const surTout = (m: Money) => pct(m.amount.div(total.amount).times(100));
  const phraseAlcool = !c.alcool
    ? ""
    : alcools.isZero()
      ? "Votre caisse n'a pas de famille « alcool » : je ne peux pas l'isoler des autres boissons. "
      : `Alcool : ${formatEUR(alcools)} HT, soit ${surTout(alcools)} des ventes. Boissons sans alcool : ${formatEUR(boissons.sub(alcools))} HT (${surTout(boissons.sub(alcools))}). `;
  const couverts = absent(v.couverts) ? null : toDecimal(v.couverts.value!);
  const part = (m: Money) => pct(m.amount.div(connu.amount).times(100));
  const parClient =
    couverts?.gt(0) && autres.isZero()
      ? `${formatEUR(boissons.div(couverts).round())} HT de boissons par couvert. `
      : "";
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${phraseAlcool}${c.parClient ? parClient || "Je ne peux pas le ramener à un client : il manque des couverts ou des familles de produits. " : ""}Boissons : ${formatEUR(boissons)} HT (${part(boissons)}). Nourriture : ${formatEUR(plats)} HT (${part(plats)}).`,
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

/** « Il me manque combien pour faire 200 000 € ce mois-ci ? » : le montant écrit, et non l'objectif enregistré. */
async function manque(d: Demande, c: De<"manque">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const { from, to } = lue.entiere;
  const hier = addDaysIso(d.today, -1);
  const fait: Period = { from, to: to < hier ? to : hier };
  const p: PeriodeLue = { ...lue, enCours: false };
  const cible = Money.of(c.cible);
  const titre = `Pour faire ${formatEUR(cible)} HT`;
  const v = fait.from <= fait.to ? await ventes(d, fait) : null;
  const realise = v && !absent(v.ca) ? Money.of(v.ca.value!) : Money.zero();
  const manquant = cible.sub(realise);
  const restants =
    to < d.today ? 0 : Math.round((Date.parse(to) - Date.parse(d.today > from ? d.today : from)) / 86_400_000) + 1;
  const deja =
    v && !absent(v.ca)
      ? `${formatEUR(realise)} HT déjà faits.`
      : "Aucune vente n'est encore importée sur cette période.";
  return blocChiffres(
    "ca",
    d,
    { ...p, period: lue.entiere },
    {
      titre,
      texte:
        manquant.compare(Money.zero()) <= 0
          ? `C'est déjà atteint : ${formatEUR(realise)} HT.`
          : restants
            ? `Il manque ${formatEUR(manquant.round())} HT, soit ${formatEUR(manquant.div(restants).round())} par jour pendant ${pluriel(restants, "jour")}, aujourd'hui compris. ${deja}`
            : `La période est finie : il a manqué ${formatEUR(manquant.round())} HT. ${deja}`,
      chiffres: v && !absent(v.ca) ? [{ figure: v.ca }] : [],
      certitude: v && !absent(v.ca) ? "sure" : "partielle",
      aSavoir: [
        ...(lue.parDefaut ? [`Pas de période dans votre question : j'ai pris ${lue.dit}.`] : []),
        `Je compte ${formatEUR(cible)} hors taxes, et les ventes importées jusqu'à hier.`,
      ],
      liens: lienVentes(d, p),
    },
  );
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
      ? [`Sur 100 € vendus en ${p.dit}, ${valeur(taux)} restaient après les marchandises et les commissions.`]
      : [],
    chiffres: connu ? [{ figure: taux }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      "C'est un calcul, pas une prévision : loyer, énergie et salaires sont supposés inchangés. S'il faut plus de personnel, le gain est plus petit.",
    ],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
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
    const part = !absent(f) && ca && !ca.isZero() ? toDecimal(f.value!).div(ca.amount).times(100) : null;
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

/** « Le meilleur trimestre » : ceux de l'année dite ; le trimestre en cours est montré, pas classé. */
async function trimestres(d: Demande): Promise<Bloc> {
  const p =
    d.periode && addDaysIso(d.periode.period.from, 180) <= d.periode.period.to
      ? d.periode
      : lirePeriode("cette annee", d.today)!;
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Ventes par trimestre");
  const par = new Map<string, Money>();
  for (const [j, m] of v.parJour) {
    const cle = `${j.slice(0, 4)}-${Math.floor((Number(j.slice(5, 7)) - 1) / 3)}`;
    par.set(cle, (par.get(cle) ?? Money.zero()).add(m));
  }
  const xs = [...par]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cle, m]) => {
      const [an, n] = cle.split("-");
      const from = `${an}-${String(Number(n) * 3 + 1).padStart(2, "0")}-01`,
        to = monthOf(addDaysIso(from, 70)).to;
      return {
        nom: `${n === "0" ? "1er" : `${Number(n) + 1}e`} trimestre ${an}`,
        m,
        plein: from >= p.period.from && to <= p.period.to,
      };
    });
  const finis = xs.filter((x) => x.plein).sort((a, b) => b.m.compare(a.m));
  return blocChiffres("ca", d, p, {
    titre: "Ventes par trimestre",
    texte:
      finis.length > 1
        ? `Le meilleur : ${finis[0]!.nom}, ${formatEUR(finis[0]!.m)} HT. Le plus faible : ${finis.at(-1)!.nom}, ${formatEUR(finis.at(-1)!.m)} HT.`
        : "Il n'y a pas assez de trimestres finis pour les comparer.",
    chiffres: [],
    certitude: finis.length > 1 ? "sure" : "absente",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Trimestre", "CA HT"],
      nombres: [1],
      lignes: xs.map((x) => [`${x.nom}${x.plein ? "" : " (incomplet)"}`, formatEUR(x.m)]),
    },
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

/** Le mois fini le plus récent : dans le mois en cours, des factures d'achat manquent souvent. */
function moisFini(d: Demande): PeriodeLue {
  const m = monthOf(addDaysIso(monthOf(d.today).from, -1));
  return {
    ...periodeParDefaut("mois", d.today),
    period: m,
    entiere: m,
    enCours: false,
    dit: nomMois(m.from),
    parDefaut: false,
  };
}

/** « Combien de CA pour financer un salaire de 2 500 € ? » : la dépense, divisée par ce que laissent 100 € de ventes. */
async function financer(d: Demande, c: De<"financer">): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  const m = Money.of(c.montant);
  const connu = !absent(taux) && toDecimal(taux.value!).gt(0);
  const part = connu ? toDecimal(taux.value!).div(taux.unit === "percent" ? 100 : 1) : null;
  return blocChiffres("seuil", d, p, {
    titre: `Ventes pour financer ${formatEUR(m)}`,
    texte: part
      ? `Il faut environ ${formatEUR(Money.of(m.amount.div(part).toFixed(2)))} HT de ventes en plus pour couvrir ${formatEUR(m)} de dépense.`
      : `Je ne peux pas le calculer : il manque les ventes ou les achats de ${p.dit}.`,
    points: part
      ? [`Sur 100 € vendus en ${p.dit}, ${valeur(taux)} restaient après les marchandises et les commissions.`]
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

/** « Quel ticket moyen pour faire 10 000 € par jour ? », avec les couverts d'une journée habituelle. */
async function ticketPour(d: Demande, c: De<"ticket_pour">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const cible = Money.of(c.cible);
  const titre = `Ticket moyen pour faire ${formatEUR(cible)} par jour`;
  if (absent(v.ticket) || !v.jours)
    return blocChiffres("couverts", d, p, {
      titre,
      texte: "Il me manque un nombre de couverts complet sur les 4 dernières semaines : je ne peux pas le calculer.",
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  const parJour = toDecimal(v.couverts.value!).div(v.jours);
  return blocChiffres("couverts", d, p, {
    titre,
    texte: `Il faudrait ${formatEUR(cible.div(parJour).round())} TTC par couvert, avec vos ${parJour.toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente. Aujourd'hui : ${valeur(v.ticket)}.`,
    chiffres: [{ figure: v.ticket }],
    certitude: "partielle",
    aSavoir: ["Couverts et ticket moyen des 4 dernières semaines. L'objectif est compté TTC."],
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
): "ca" | "couverts" | "achats" | "resultat" | "personnel" | "matiere" | "marge" | "seuil" => {
  if (c.genre === "postes" || c.genre === "plafond") return c.sujet;
  if (c.genre === "financer") return "seuil";
  if (c.genre === "ticket_pour" || c.genre === "couverts_a") return "couverts";
  if (c.genre === "gain") return "resultat";
  if (c.genre === "achats_par_mois") return "achats";
  if (c.genre === "jours") return c.couverts ? "couverts" : "ca";
  if (c.genre === "semaines") return c.mesure === "ticket" ? "couverts" : c.mesure;
  return "ca";
};

export const calculer = (d: Demande, c: Calcul): Promise<Bloc> => {
  switch (c.genre) {
    case "jours":
      return jours(d, c);
    case "semaines":
      return semaines(d, c);
    case "mois":
      return mois(d, c);
    case "postes":
      return postes(d, c);
    case "trimestres":
      return trimestres(d);
    case "part_jours":
      return partJours(d, c);
    case "financer":
      return financer(d, c);
    case "ticket_pour":
      return ticketPour(d, c);
    case "couverts_a":
      return couvertsA(d, c);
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
    case "gain":
      return gain(d, c);
    case "achats_par_mois":
      return achatsParMois(d);
  }
};
