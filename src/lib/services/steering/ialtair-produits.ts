/** IA.LTAIR : les produits qui montent, qui baissent, qui arrivent ou qui ne se vendent plus. Ventes de caisse, lecture seule. */
import { D, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode, type PeriodeLue } from "@/lib/ialtair/periode";
import { correspond, type ProduitsQuiBougent } from "@/lib/ialtair/precision";
import { article, minuscule, type Bloc } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { addDaysIso } from "@/lib/reports/period";
import { listSalesTotals, salesGrouped } from "@/lib/services/finance/sales";
import { blocChiffres, lienPeriode, nombreFr, references, type Demande } from "@/lib/services/steering/ialtair-commun";

const SOURCES = ["Ventes importées dans ALTAIR (la caisse reste la référence)"];
const LIGNES = 10;

interface Vendu {
  nom: string;
  ht: Money;
  /** `null` si la caisse n'envoie pas toutes les quantités. */
  quantite: D | null;
}
/** Le total HT de chaque produit nommé ; deux écritures du même nom ne font qu'un produit. */
async function parProduit(d: Demande, period: Period, famille: string | null = null) {
  const par = new Map<string, Vendu>();
  for (const x of await salesGrouped(d.ctx, d.ids, period, "article")) {
    const cle = normaliser(x.nom ?? "");
    if (!cle || (famille && !correspond(x.nom, famille) && !correspond(x.groupe, famille))) continue;
    const deja = par.get(cle);
    const avant = deja ? deja.quantite : new D(0);
    par.set(cle, {
      nom: deja?.nom ?? x.nom!,
      ht: (deja?.ht ?? Money.zero()).add(Money.of(x.amountHt)),
      quantite: avant && x.quantity !== null ? avant.plus(toDecimal(x.quantity)) : null,
    });
  }
  return par;
}

/** « Quels desserts sont en baisse ? » : cette famille seulement, par le nom ou la catégorie de la caisse. */
const familleDite = (texte: string) => /(?<= |^)(desserts?|boissons?|entrees?|vins?)(?= |$)/.exec(texte)?.[1] ?? null;
const signe = (m: Money) => `${m.isNegative() ? "−" : "+"}${formatEUR(m.isNegative() ? m.negate() : m)}`;

/** « Quels produits se vendent moins ? » : chaque produit comparé à la période d'avant, de même durée. */
async function ecarts(d: Demande, sens: "hausse" | "baisse"): Promise<Bloc> {
  const p: PeriodeLue = d.periode ?? { ...lirePeriode("30 derniers jours", d.today)!, parDefaut: true };
  const { avant, avantDit } = references(d, p);
  const famille = familleDite(d.texte);
  const [ici, la] = (await Promise.all([p.period, avant].map((q) => parProduit(d, q, famille)))) as [
    Map<string, Vendu>,
    Map<string, Vendu>,
  ];
  const connus = ici.size > 0 && la.size > 0;
  const liste = !connus
    ? []
    : [...new Set([...ici.keys(), ...la.keys()])]
        .map((cle) => {
          const a = la.get(cle)?.ht ?? Money.zero(),
            b = ici.get(cle)?.ht ?? Money.zero();
          return { nom: (ici.get(cle) ?? la.get(cle))!.nom, a, b, ecart: b.sub(a) };
        })
        .filter((x) => (sens === "baisse" ? x.ecart.isNegative() : x.ecart.amount.gt(0)))
        .sort((x, y) => (sens === "baisse" ? x.ecart.compare(y.ecart) : y.ecart.compare(x.ecart)));
  const premier = liste[0];
  return blocChiffres("meilleures_ventes", d, p, {
    titre: `Produits en ${sens}`,
    texte: !connus
      ? "Il me faut des ventes par produit sur les deux périodes : je ne peux pas les comparer."
      : premier
        ? `${premier.nom} : ${signe(premier.ecart)} HT par rapport ${article(minuscule(avantDit))} (${formatEUR(premier.b)} contre ${formatEUR(premier.a)}). ${pluriel(liste.length, "produit")} en ${sens} en tout.`
        : `Aucun produit en ${sens} par rapport ${article(minuscule(avantDit))}.`,
    chiffres: [],
    certitude: connus ? "sure" : "absente",
    sources: SOURCES,
    ...(premier
      ? {
          tableau: {
            colonnes: ["Produit", "Avant HT", "Maintenant HT", "Écart"],
            nombres: [1, 2, 3],
            lignes: liste.slice(0, LIGNES).map((x) => [x.nom, formatEUR(x.a), formatEUR(x.b), signe(x.ecart)]),
            ...(liste.length > LIGNES ? { reste: `${pluriel(liste.length - LIGNES, "autre")} en ${sens}.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Un produit renommé dans la caisse compte comme un autre produit."],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Produits qui ne se vendent plus », « nouveaux produits » : présents d'un côté seulement. */
async function presence(d: Demande, sens: "arretes" | "nouveaux"): Promise<Bloc> {
  const p: PeriodeLue = d.periode ?? { ...lirePeriode("30 derniers jours", d.today)!, parDefaut: true };
  const recul = sens === "arretes" ? 90 : 365;
  const avant = { from: addDaysIso(p.period.from, -recul), to: addDaysIso(p.period.from, -1) };
  const famille = familleDite(d.texte);
  const [ici, la] = (await Promise.all([p.period, avant].map((q) => parProduit(d, q, famille)))) as [
    Map<string, Vendu>,
    Map<string, Vendu>,
  ];
  const connus = ici.size > 0 && la.size > 0;
  const [presents, absents] = sens === "arretes" ? [la, ici] : [ici, la];
  const liste = connus
    ? [...presents].flatMap(([cle, x]) => (absents.has(cle) ? [] : [x])).sort((a, b) => b.ht.compare(a.ht))
    : [];
  const dit = sens === "arretes" ? `les ${recul} jours d'avant` : "l'année d'avant";
  return blocChiffres("meilleures_ventes", d, p, {
    titre: sens === "arretes" ? "Produits qui ne se vendent plus" : "Nouveaux produits vendus",
    texte: !connus
      ? `Il me faut des ventes par produit sur cette période et sur ${dit} : je ne peux pas comparer.`
      : sens === "arretes"
        ? liste.length
          ? `${pluriel(liste.length, "produit")} sans aucune vente sur la période, mais vendu${liste.length > 1 ? "s" : ""} dans ${dit}. Le plus gros : ${liste[0]!.nom}, ${formatEUR(liste[0]!.ht)} HT à l'époque.`
          : `Tous les produits vendus dans ${dit} se vendent encore.`
        : liste.length
          ? `${pluriel(liste.length, "produit")} jamais vendu${liste.length > 1 ? "s" : ""} dans ${dit}. Le plus gros : ${liste[0]!.nom}, ${formatEUR(liste[0]!.ht)} HT.`
          : `Aucun nouveau produit : tout se vendait déjà dans ${dit}.`,
    chiffres: [],
    certitude: connus ? "sure" : "absente",
    sources: SOURCES,
    ...(liste.length
      ? {
          tableau: {
            colonnes: ["Produit", sens === "arretes" ? "Ventes d'avant HT" : "CA HT"],
            nombres: [1],
            lignes: liste.slice(0, LIGNES).map((x) => [x.nom, formatEUR(x.ht)]),
            ...(liste.length > LIGNES
              ? { reste: `${pluriel(liste.length - LIGNES, "autre produit", "autres produits")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: ["Un produit renommé dans la caisse compte comme un autre produit."],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

export const produitsQuiBougent = (d: Demande, sens: ProduitsQuiBougent): Promise<Bloc> =>
  sens === "hausse" || sens === "baisse" ? ecarts(d, sens) : presence(d, sens);

/** « Flop 5 » : tous les produits de la période, du plus petit au plus grand ; un produit offert ne vend rien par nature. */
export async function moinsVendus(d: Demande, period: Period, n: number) {
  const [tous, v] = await Promise.all([parProduit(d, period), listSalesTotals(d.ctx, d.ids, period)]);
  const total = Money.sum(v.map((x) => Money.of(x.amountHt)));
  return [...tous.values()]
    .filter((x) => x.ht.amount.gt(0))
    .sort((a, b) => a.ht.compare(b.ht))
    .slice(0, n)
    .map((x) => ({
      nom: x.nom,
      quantite: x.quantite ? nombreFr(x.quantite) : "—",
      ht: formatEUR(x.ht),
      part: `${toDecimal(x.ht.toFixed()).div(total.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",")} %`,
    }));
}
