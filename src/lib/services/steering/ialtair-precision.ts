/**
 * Réponses d'IA.LTAIR à une question de ventes qui précise un produit, un endroit ou un service (« combien de vin vendu
 * hier », « le CA de la terrasse », « hier soir »). Ce qui ne se retrouve pas dans les ventes est dit, avec le total à côté.
 */
import { NOT_PROVIDED, UNCLASSIFIED } from "@/lib/finance/sales-metrics-commun";
import { type D, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import {
  LIGNES_MAX,
  SITES_MAX,
  avecNomsProches,
  blocChiffres,
  estAlcool,
  lienPeriode,
  periodeDe,
  references,
  type Demande,
  pct1,
  nombreFr,
} from "@/lib/services/steering/ialtair-commun";
import { PAR_RAPPORT_A_L_AN } from "@/lib/services/steering/ialtair-finance-commun";
import { CHANNEL_LABELS } from "@/lib/finance/sales-detail";
import { salesSide } from "@/lib/finance/my-money";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { pluriel } from "@/lib/format/pluriel";
import { canalDemande, correspond, demandeProduitParJour, serviceDemande } from "@/lib/ialtair/precision";
import { periodeTexte, lirePeriode, nomJour, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { chiffre, evolution, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { remplacer } from "@/lib/ialtair/noms";
import { normaliser } from "@/lib/ialtair/texte";
import { hasPermission } from "@/lib/auth/permissions";
import { documentsContaining } from "@/lib/services/administratif/administratif-contenu";
import { listDocuments } from "@/lib/services/finance/business-docs-lecture";
import { salesGrouped, salesGroupedByDay } from "@/lib/services/finance/sales";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";

const SOURCES = ["Ventes importées dans ALTAIR (la caisse reste la référence)"];
type Ligne = Awaited<ReturnType<typeof salesGrouped>>[number];
const somme = (xs: readonly Ligne[], cle: "amountHt" | "amountTtc") => Money.sum(xs.map((x) => Money.of(x[cle])));

/** « Desserts », « terrasse » : le mot n'est dans aucune vente. Le total est donné, et dit comme tel. */
function introuvable(d: Demande, p: PeriodeLue, mot: string, total: Money | null): Bloc {
  return blocChiffres("ca", d, p, {
    titre: `Ventes : ${mot}`,
    texte: total
      ? `Je ne peux pas isoler « ${mot} » : aucune vente de la période ne porte ce nom.`
      : "Aucune vente n'est importée sur cette période.",
    points: total ? [`Toutes ventes confondues : ${formatEUR(total)} HT.`] : [],
    chiffres: [],
    certitude: "absente",
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

const QUEL_JOUR = /^quels? jours?(?= )/;
/** Les ventes de ce produit, une ligne par jour de vente, et son meilleur jour de la semaine en moyenne. */
async function repartiesParJour(d: Demande, p: PeriodeLue, mot: string) {
  const toutes = await salesGroupedByDay(d.ctx, d.ids, p.period);
  const ouverts = new Set(toutes.map((x) => x.jour));
  const par = new Map([...ouverts].map((j) => [j, toutes.slice(0, 0)]));
  for (const x of toutes) if (correspond(x.nom, mot) || correspond(x.groupe, mot)) par.get(x.jour)!.push(x);
  const jours = [...par]
    .map(([jour, xs]) => ({
      jour,
      ht: Money.sum(xs.map((x) => Money.of(x.amountHt))),
      quantite: xs.every((x) => x.quantity !== null)
        ? xs.reduce((n, x) => n.plus(toDecimal(x.quantity!)), toDecimal("0"))
        : null,
    }))
    .sort((a, b) => a.jour.localeCompare(b.jour));
  if (!jours.length) return null;
  const connues = jours.every((j) => j.quantite);
  // Moyenne par jour ouvert : trois mardis ne doivent pas peser plus que deux samedis.
  const mesure = (j: (typeof jours)[number]) => (connues ? j.quantite! : j.ht.amount);
  const semaine = [0, 1, 2, 3, 4, 5, 6]
    .map((r) => jours.filter((j) => rangJour(j.jour) === r))
    .filter((xs) => xs.length)
    .map((xs) => ({
      nom: nomJour(xs[0]!.jour),
      moyenne: xs.reduce((n, j) => n.plus(mesure(j)), toDecimal("0")).div(xs.length),
    }))
    .sort((a, b) => b.moyenne.comparedTo(a.moyenne));
  // « Quel jour j'en vends le moins » : le jour demandé, et non le meilleur.
  const pire = QUEL_JOUR.test(d.texte) && /(?<= )moins(?= )/.test(d.texte);
  if (pire) semaine.reverse();
  const total = jours.reduce((n, j) => n.plus(mesure(j)), toDecimal("0"));
  const dit = (n: typeof total) =>
    connues ? n.toDecimalPlaces(1).toString().replace(".", ",") : `${formatEUR(Money.of(n.toFixed(2)))} HT`;
  return {
    texte: `En moyenne ${dit(total.div(jours.length))} par jour ouvert${semaine.length > 1 && !semaine[0]!.moyenne.eq(semaine[1]!.moyenne) ? `, et ${dit(semaine[0]!.moyenne)} le ${semaine[0]!.nom}, votre ${pire ? "jour le plus calme" : "meilleur jour"}` : ""}.${semaine.length > 1 && !!semaine[0]!.moyenne.eq(semaine[1]!.moyenne) ? " Aucun jour ne se détache." : ""}`,
    tableau: {
      colonnes: ["Jour", "Quantité", "CA HT"],
      nombres: [1, 2],
      lignes: jours
        .slice(0, 62)
        .map((j) => [
          `${nomJour(j.jour)} ${j.jour.split("-").reverse().join("/")}`,
          j.quantite ? j.quantite.toString().replace(".", ",") : "Donnée manquante",
          formatEUR(j.ht),
        ]),
      ...(jours.length > 62 ? { reste: `${jours.length - 62} autres jours.` } : {}),
    },
  };
}

/** « CA hors boissons », « les ventes sans la terrasse » : le total moins cette part, si la caisse la donne. */
export async function ventesHors(d: Demande, mot: string): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const service = serviceDemande(mot);
  const articles = await salesGrouped(d.ctx, d.ids, p.period, "article");
  const total = somme(articles, "amountHt");
  const est: (x: Ligne) => boolean = /^boissons?$/.test(mot)
    ? (x) => salesSide(x.groupe) === "drinks"
    : /^alcools?$/.test(mot)
      ? (x) => estAlcool(x.groupe)
      : /^(?:nourriture|cuisine)$/.test(mot)
        ? (x) => salesSide(x.groupe) === "food"
        : (x) => correspond(x.nom, mot) || correspond(x.groupe, mot);
  let sansEndroit = false;
  let retirees = service ? [] : articles.filter(est);
  if (!retirees.length && !service) {
    // La caisse dit « livraison », sans la plateforme : « hors Uber Eats » ne peut pas retirer toutes les livraisons.
    const canal = /uber|deliveroo/.test(mot) ? null : canalDemande(mot);
    const endroits = (await salesGrouped(d.ctx, d.ids, p.period, "endroit")).map((x) => ({
      ...x,
      groupe: x.groupe && (CHANNEL_LABELS[x.groupe] ?? x.groupe),
    }));
    retirees = endroits.filter((x) => (canal ? canal.libelle.test(normaliser(x.groupe ?? "")) : est(x)));
    sansEndroit = endroits.some((x) => (canal ? !x.groupe : !x.nom));
  }
  if (!retirees.length)
    return {
      ...introuvable(d, p, mot, articles.length ? total : null),
      titre: `Ventes hors ${mot}`,
      ...(articles.length
        ? {
            texte: service
              ? `Je ne sais pas retirer un service du total : toutes les ventes n'ont pas leur heure. Demandez « CA du ${service === "midi" ? "soir" : "midi"} ».`
              : `Je ne peux pas retirer « ${mot} » : aucune vente de la période ne porte ce nom.`,
          }
        : {}),
    };
  const retire = somme(retirees, "amountHt");
  const ca = chiffre({
    key: "ialtair.ventes_hors",
    label: `CA HT hors « ${mot} »`,
    value: total.sub(retire).toFixed(),
    unit: "EUR",
    formula: `Somme des ventes HT moins celles de « ${mot} »`,
    sources: SOURCES,
    period: p.period,
    isDemo: d.isDemo,
    reliability: "high",
  });
  const noms = [...new Set(retirees.map((x) => x.groupe ?? x.nom ?? "Sans nom"))];
  return blocChiffres("ca", d, p, {
    titre: `Ventes hors ${mot}`,
    texte: `${valeur(ca)} HT hors « ${mot} », soit ${formatEUR(somme(articles, "amountTtc").sub(somme(retirees, "amountTtc")))} TTC.`,
    points: [`Retiré : ${formatEUR(retire)} HT, sur ${formatEUR(total)} HT au total.`],
    chiffres: [{ figure: ca }],
    certitude: sansEndroit ? "partielle" : "sure",
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(sansEndroit
        ? ["Des ventes n'ont pas cette information dans votre caisse : elles restent dans le total."]
        : []),
      `Retiré d'après votre caisse : ${noms.slice(0, 6).join(", ")}${noms.length > 6 ? "…" : ""}.`,
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Combien de burgers par semaine ? » : la quantité vendue, semaine par semaine ou mois par mois, et sa moyenne. */
export async function rythmeDeVente(d: Demande, mot: string, par: "semaine" | "mois"): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const bornes = (j: string) => (par === "semaine" ? weekOf(j) : monthOf(j));
  const entiere = (q: PeriodeLue, j: string) => bornes(j).from >= q.period.from && bornes(j).to <= q.period.to;
  // Il faut au moins une semaine ou un mois entier.
  const habituelle = {
    ...lirePeriode(par === "semaine" ? "8 dernieres semaines" : "6 derniers mois", d.today)!,
    parDefaut: true,
  };
  const p = d.periode && addDaysIso(lue.period.from, par === "semaine" ? 13 : 45) <= lue.period.to ? lue : habituelle;
  const toutes = await salesGroupedByDay(d.ctx, d.ids, p.period);
  const siennes = toutes.filter((x) => correspond(x.nom, mot) || correspond(x.groupe, mot));
  if (!siennes.length) {
    const b = introuvable(d, p, mot, toutes.length ? Money.sum(toutes.map((x) => Money.of(x.amountHt))) : null);
    return {
      ...b,
      points: [],
      aSavoir: [
        "Je compte ce qui est vendu, pas ce que la cuisine consomme. Pour un produit acheté : « Combien j'ai acheté de beurre ce mois-ci ? ».",
      ],
    };
  }
  const morceaux = [
    ...new Set(
      toutes
        .map((x) => x.jour)
        .filter((j) => entiere(p, j))
        .map((j) => bornes(j).from),
    ),
  ]
    .sort()
    .map((from) => {
      const xs = siennes.filter((x) => bornes(x.jour).from === from);
      return {
        from,
        n: xs.every((x) => x.quantity !== null)
          ? xs.reduce((s, x) => s.plus(toDecimal(x.quantity!)), toDecimal("0"))
          : null,
        ht: Money.sum(xs.map((x) => Money.of(x.amountHt))),
      };
    });
  const connus = morceaux.length > 0 && morceaux.every((x) => x.n);
  const moyenne = connus
    ? morceaux
        .reduce((s, x) => s.plus(x.n!), toDecimal("0"))
        .div(morceaux.length)
        .toDecimalPlaces(0)
        .toString()
    : null;
  const fr = (j: string) => j.split("-").reverse().join("/");
  // « Quel mois je vends le plus de vin ? » : le meilleur est nommé, et non laissé à chercher dans le tableau.
  const meilleur = [...morceaux].sort((a, b) => b.ht.compare(a.ht))[0];
  return blocChiffres("ca", d, p, {
    titre: `Ventes par ${par} : ${mot}`,
    ...(meilleur && morceaux.length > 1
      ? {
          points: [
            par === "semaine"
              ? `Meilleure semaine : celle du ${fr(meilleur.from)}, ${formatEUR(meilleur.ht)} HT.`
              : `Meilleur mois : ${fr(meilleur.from).slice(3)}, ${formatEUR(meilleur.ht)} HT.`,
          ],
        }
      : {}),
    texte: moyenne
      ? `Environ ${moyenne} par ${par}, soit ${formatEUR(
          Money.sum(morceaux.map((x) => x.ht))
            .div(morceaux.length)
            .round(),
        )} HT, sur ${pluriel(morceaux.length, par === "semaine" ? "semaine entière" : "mois entier", par === "semaine" ? "semaines entières" : "mois entiers")}.`
      : morceaux.length
        ? "Votre caisse n'envoie pas toutes les quantités de ce produit : je ne peux pas les compter."
        : `Il n'y a pas ${par === "semaine" ? "de semaine entière" : "de mois entier"} sur cette période.`,
    chiffres: [],
    certitude: moyenne ? "sure" : "absente",
    sources: SOURCES,
    ...(morceaux.length
      ? {
          tableau: {
            colonnes: [par === "semaine" ? "Semaine du" : "Mois", "Quantité", "CA HT"],
            nombres: [1, 2],
            lignes: morceaux
              .slice(-26)
              .map((x) => [
                par === "semaine" ? fr(x.from) : fr(x.from).slice(3),
                x.n ? x.n.toString().replace(".", ",") : "Donnée manquante",
                formatEUR(x.ht),
              ]),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? [`J'ai pris ${p.dit}.`] : []),
      `Compté : les ventes dont le nom ou la famille contient « ${mot} » dans votre caisse.`,
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** Ventes d'un produit, d'une famille ou d'un endroit, nommés comme dans la caisse. */
/** « Le prix moyen de mes plats » : le montant TTC vendu, divisé par le nombre vendu. */
export async function prixMoyen(d: Demande, famille: string): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const tout = (await salesGrouped(d.ctx, d.ids, p.period, "article")).filter((x) => x.nom);
  const lignes = famille ? tout.filter((x) => correspond(x.groupe, famille) || correspond(x.nom, famille)) : tout;
  const comptees = lignes.filter(
    (x) => x.quantity !== null && toDecimal(x.quantity).greaterThan(0) && toDecimal(x.amountTtc).greaterThan(0),
  );
  const n = comptees.reduce((s, x) => s.plus(toDecimal(x.quantity!)), toDecimal("0"));
  const base = {
    titre: `Prix de vente moyen : ${famille || "toute la carte"}`,
    chiffres: [],
    sources: SOURCES,
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  };
  if (n.isZero())
    return blocChiffres("ca", d, p, {
      ...base,
      texte: famille
        ? `Je ne peux pas le calculer : aucune vente de la période n'est rangée dans « ${famille} » avec sa quantité.`
        : "Je ne peux pas le calculer : les ventes de la période n'ont pas de quantité par produit.",
      certitude: "absente",
    });
  const oubliees = lignes.length - comptees.length;
  return blocChiffres("ca", d, p, {
    ...base,
    texte: `${formatEUR(somme(comptees, "amountTtc").div(n))} TTC par article vendu, en moyenne.`,
    certitude: oubliees ? "partielle" : "sure",
    aSavoir: [
      "Calcul : ventes TTC divisées par le nombre d'articles vendus, remises comprises. Un produit qui se vend beaucoup pèse plus que les autres : ce n'est pas la moyenne des prix écrits sur la carte.",
      ...(famille ? [] : ["Boissons et desserts compris."]),
      ...(oubliees
        ? [
            `${pluriel(oubliees, "produit offert ou sans quantité n'est pas compté", "produits offerts ou sans quantité ne sont pas comptés")}.`,
          ]
        : []),
    ],
  });
}

export async function prixDeVente(d: Demande, mot: string): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const tout = await salesGrouped(d.ctx, d.ids, p.period, "article");
  const lignes = tout.filter((x) => correspond(x.nom, mot));
  if (!lignes.length) {
    const proche = avecNomsProches(
      d,
      mot,
      tout.flatMap((x) => (x.nom ? [x.nom] : [])),
    );
    if (proche) return prixDeVente(proche, remplacer(mot, proche.lus!));
  }
  const parNom = new Map<string, Ligne[]>();
  for (const x of lignes) parNom.set(x.nom!, [...(parNom.get(x.nom!) ?? []), x]);
  const prix = [...parNom]
    .flatMap(([nom, xs]) => {
      if (xs.some((x) => x.quantity === null)) return [];
      const n = xs.reduce((s, x) => s.plus(toDecimal(x.quantity!)), toDecimal("0"));
      return n.greaterThan(0) ? [{ nom, n, ttc: somme(xs, "amountTtc").div(n) }] : [];
    })
    .sort((a, b) => b.n.comparedTo(a.n));
  const base = {
    titre: `Prix de vente : ${mot}`,
    chiffres: [],
    sources: SOURCES,
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  };
  if (!prix.length)
    return blocChiffres("ca", d, p, {
      ...base,
      texte: `Je ne peux pas donner le prix de vente de « ${mot} » : aucune vente de la période ne porte ce nom avec sa quantité.`,
      certitude: "absente",
    });
  return blocChiffres("ca", d, p, {
    ...base,
    texte: `${prix[0]!.nom} : ${formatEUR(prix[0]!.ttc)} TTC en moyenne.`,
    certitude: "sure",
    ...(prix.length > 1
      ? {
          tableau: {
            colonnes: ["Produit", "Prix moyen TTC"],
            nombres: [1],
            lignes: prix.slice(0, LIGNES_MAX).map((x) => [x.nom, formatEUR(x.ttc)]),
            ...(prix.length > LIGNES_MAX ? { reste: `${prix.length - LIGNES_MAX} autres produits.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      "Prix moyen des ventes de la période, remises comprises : il peut différer du prix écrit sur la carte.",
    ],
  });
}

/** « Mes ventes de desserts ont baissé ? » quand la caisse les vend à 0 € : le nombre vendu se compare, lui (tour 140). */
function compareEnNombre(ecrit: string, quantite: D, ici: Ligne[], avant: Ligne[], quand: Period) {
  const nombreAvant =
    /(?<= |^)(?:baiss\w*|augment\w*|progress\w*|diminu\w*|recul\w*|mont(?:e|ent)|en (?:hausse|baisse))(?= |$)/.test(
      normaliser(ecrit),
    ) &&
    somme(ici, "amountHt").isZero() &&
    avant.length &&
    avant.every((x) => x.quantity !== null)
      ? avant.reduce((n, x) => n.plus(toDecimal(x.quantity!)), toDecimal("0"))
      : null;
  return nombreAvant
    ? ` En nombre : ${quantite.eq(nombreAvant) ? "autant" : `${nombreFr(quantite.minus(nombreAvant).abs())} de ${quantite.gt(nombreAvant) ? "plus" : "moins"}`} que la période d'avant (${nombreFr(nombreAvant)} vendus, ${periodeTexte(quand)}).`
    : "";
}

/** « Quel vin se vend le mieux ? » : le premier de la liste, ou le seul trouvé. */
const enTeteDeListe = (noms: string[], mot: string, moins: boolean) =>
  noms.length > 1
    ? ` ${moins ? "En bas de la liste" : "En tête"} : ${noms[0]}.`
    : ` Je ne trouve qu'un produit dans « ${mot} » : ${noms[0]}.`;

/** Le nombre vendu, quand la caisse le donne pour chaque ligne. */
function quantiteVendue(lignes: Ligne[], period: Period, isDemo: boolean) {
  const quantite = lignes.every((x) => x.quantity !== null)
    ? lignes.reduce((n, x) => n.plus(toDecimal(x.quantity!)), toDecimal("0"))
    : null;
  const vendus = quantite
    ? chiffre({
        key: "ialtair.quantite_filtree",
        label: "Quantité vendue",
        value: quantite.toFixed(),
        unit: "count",
        formula: "Somme des quantités de ces ventes",
        sources: SOURCES,
        period,
        isDemo,
        reliability: "high",
      })
    : null;
  return { quantite, vendus };
}

/** « Quel jour je vends le plus de vin » : un jour ne se juge pas sur une seule semaine. */
const periodeDesVentes = (d: Demande, par: "article" | "endroit") =>
  par === "article" && QUEL_JOUR.test(d.texte) && !d.periode
    ? { ...lirePeriode("8 dernieres semaines", d.today)!, parDefaut: true }
    : periodeDe(d, "ca");

/** La période de comparaison, et si la question la demande. */
function avantDesVentes(d: Demande, p: PeriodeLue) {
  const voisines = references(d, p);
  // « Le vin ce mois-ci par rapport à l'an dernier » : le même mois un an avant, et non le mois d'avant.
  const anDemande = !d.contre && p.nature !== "annee" && PAR_RAPPORT_A_L_AN.test(d.texte);
  const c = anDemande ? { ...voisines, avant: voisines.an, avantDit: voisines.anDit } : voisines;
  return { c, comparer: Boolean(d.contre) || anDemande };
}

export async function ventesDe(d: Demande, mot: string, par: "article" | "endroit"): Promise<Bloc> {
  const p = periodeDesVentes(d, par);
  const { c, comparer } = avantDesVentes(d, p);
  const lire = async (period: Period) => {
    const tout = await salesGrouped(d.ctx, d.ids, period, par);
    return { tout, lignes: tout.filter((x) => correspond(x.nom, mot) || correspond(x.groupe, mot)) };
  };
  const [ici, avant] = await Promise.all([lire(p.period), lire(c.avant)]);
  if (!ici.lignes.length) {
    const proche = avecNomsProches(
      d,
      mot,
      ici.tout.flatMap((x) => [x.nom, x.groupe].filter((n): n is string => n !== null)),
    );
    if (proche) return ventesDe(proche, remplacer(mot, proche.lus!), par);
  }
  if (!ici.lignes.length) return introuvable(d, p, mot, ici.tout.length ? somme(ici.tout, "amountHt") : null);
  const f = (lignes: Ligne[], period: Period) =>
    chiffre({
      key: "ialtair.ventes_filtrees",
      label: `CA HT « ${mot} »`,
      value: lignes.length ? somme(lignes, "amountHt").toFixed() : null,
      unit: "EUR",
      formula: `Somme des ventes HT dont le nom ou la famille contient « ${mot} »`,
      sources: SOURCES,
      period,
      isDemo: d.isDemo,
      reliability: "high",
    });
  const ca = f(ici.lignes, p.period),
    caAvant = f(avant.lignes, c.avant);
  const { quantite, vendus } = quantiteVendue(ici.lignes, p.period, d.isDemo);
  const parNom = new Map<string, Ligne[]>();
  for (const x of ici.lignes) {
    const nom = x.nom ?? x.groupe ?? "Sans nom";
    parNom.set(nom, [...(parNom.get(nom) ?? []), x]);
  }
  const moins = /(?:le |les )moins/.test(d.texte);
  const rangs = [...parNom]
    .map(([nom, xs]) => ({ nom, xs, ht: somme(xs, "amountHt") }))
    .sort((a, b) => (moins ? a.ht.compare(b.ht) : b.ht.compare(a.ht)) || a.nom.localeCompare(b.nom, "fr"));
  const e = evolution(ca, caAvant, minuscule(c.avantDit));
  const total = somme(ici.tout, "amountHt");
  // Trouvé par sa famille, le compte est complet ; par le seul nom des produits, un vin appelé « Bordeaux » manquerait.
  const partEcrite = total.isZero()
    ? null
    : `${toDecimal(ca.value!).div(total.amount).times(100).toDecimalPlaces(1).toString().replace(".", ",")} %`;
  // « Part du vin dans les ventes » : la part est la réponse, et passe devant le montant.
  const veutPart = /(?<= |^)(?:part|poids|proportion|pourcentage|represente\w*|pese\w*)(?= |$)/.test(d.texte);
  const complet = ici.lignes.every((x) => correspond(x.groupe, mot));
  const sansPrix = rangs.filter((r) => r.ht.isZero()).length;
  const reparties = par === "article" && demandeProduitParJour(d.texte) ? await repartiesParJour(d, p, mot) : null;
  const classe =
    par === "article" &&
    /(?:plus|moins|mieux|bien) (?:vend|command|demand)|se vend|marche|(?:^| )(?:top|meilleure?s?) /.test(d.texte);
  const enNombre =
    quantite && par === "article" ? compareEnNombre(d.ecrit, quantite, ici.lignes, avant.lignes, c.avant) : "";
  return blocChiffres("ca", d, p, {
    titre: `Ventes : ${mot}`,
    texte: `${veutPart && partEcrite ? `${partEcrite} du CA HT de la période. ` : ""}${vendus && par === "article" ? `${valeur(vendus)} ${vendus.value !== null && toDecimal(vendus.value).eq(1) ? "vendu" : "vendus"}, ` : ""}${valeur(ca)} HT, soit ${formatEUR(somme(ici.lignes, "amountTtc"))} TTC.${enNombre}${e && comparer ? ` Ventes ${e} (${valeur(caAvant)} HT).` : ""}${
      classe
        ? enTeteDeListe(
            rangs.map((r) => r.nom),
            mot,
            moins,
          )
        : ""
    }${reparties ? ` ${reparties.texte}` : ""}`,
    points: [
      ...(partEcrite ? [`C'est ${partEcrite} du CA HT de la période (${formatEUR(total)}).`] : []),
      ...(e && !comparer ? [`Ventes ${e}.`] : []),
    ],
    chiffres: [
      { figure: ca, avant: caAvant, avantDit: c.avantDit },
      ...(vendus && par === "article" ? [{ figure: vendus }] : []),
    ],
    certitude: complet && !sansPrix ? "sure" : "partielle",
    tableau: reparties?.tableau ?? {
      colonnes: [par === "article" ? "Produit" : "Endroit", "Quantité", "CA HT"],
      nombres: [1, 2],
      lignes: rangs.slice(0, LIGNES_MAX).map(({ nom, xs, ht }) => [
        nom,
        xs.every((x) => x.quantity !== null)
          ? valeur({
              ...ca,
              unit: "count",
              value: xs.reduce((n, x) => n.plus(toDecimal(x.quantity!)), toDecimal("0")).toFixed(),
            })
          : "Donnée manquante",
        formatEUR(ht),
      ]),
      ...(rangs.length > LIGNES_MAX ? { reste: `${rangs.length - LIGNES_MAX} autres lignes.` } : {}),
    },
    aSavoir: [
      ...(sansPrix
        ? [
            `${pluriel(sansPrix, "produit vendu", "produits vendus")} à 0 € dans la caisse : inclus dans un menu, offerts ou sans prix. Leur vrai CA n'est pas connu ici.`,
          ]
        : []),
      `Compté : les ventes dont le nom ou la famille contient « ${mot} » dans votre caisse.${complet ? "" : ` ${par === "article" ? "Un produit" : "Une table"} qui porte un autre nom n'y est pas.`}`,
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Si je monte l'entrecôte de 2 € ? » : ce que cela aurait changé sur les quatre dernières semaines, à ventes égales. */
export async function prixChange(
  d: Demande,
  s: { mode: "ecart" | "taux" | "prix"; nombre: string; sens: 1 | -1; plat: string },
): Promise<Bloc> {
  const period = { from: addDaysIso(d.today, -28), to: addDaysIso(d.today, -1) };
  const p: PeriodeLue = {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 4 dernières semaines",
    parDefaut: false,
  };
  const tout = await salesGrouped(d.ctx, d.ids, period, "article");
  // « Le café » : ce produit, sans le café gourmand, quand la caisse a exactement ce nom.
  const exact = tout.filter((x) => x.nom !== null && normaliser(x.nom) === s.plat);
  const nommees = exact.length ? exact : tout.filter((x) => correspond(x.nom, s.plat));
  const lignes = nommees.length ? nommees : tout.filter((x) => correspond(x.groupe, s.plat));
  if (!lignes.length) {
    const proche = avecNomsProches(
      d,
      s.plat,
      tout.flatMap((x) => (x.nom ? [x.nom] : [])),
    );
    if (proche) return prixChange(proche, { ...s, plat: remplacer(s.plat, proche.lus!) });
    // Aucun montant : celui de toute la carte serait pris pour celui de ce produit.
    return blocChiffres("ca", d, p, {
      titre: `Changer un prix : ${s.plat}`,
      texte: tout.length
        ? `Je ne trouve pas « ${s.plat} » dans vos ventes des 4 dernières semaines : je ne peux pas calculer l'effet de ce prix. Reprenez le nom écrit dans votre caisse.`
        : "Aucune vente n'est importée sur les 4 dernières semaines : je ne peux rien calculer.",
      chiffres: [],
      certitude: "absente",
      liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
    });
  }
  const noms = [...new Set(lignes.map((x) => x.nom ?? s.plat))];
  const n = lignes.every((x) => x.quantity !== null)
    ? lignes.reduce((t, x) => t.plus(toDecimal(x.quantity!)), toDecimal("0"))
    : null;
  const ttc = somme(lignes, "amountTtc"),
    ht = somme(lignes, "amountHt");
  const base = {
    titre: `Changer un prix : ${noms.length === 1 ? noms[0]! : s.plat}`,
    chiffres: [],
    sources: SOURCES,
    liens: [
      lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p),
      { href: "/menus", label: "Ouvrir les fiches techniques" },
    ],
  };
  // « Les boissons de 10 % » : sans le nombre vendu, la part suffit.
  if (s.mode === "taux" && ht.amount.greaterThan(0) && (!n?.greaterThan(0) || noms.length > 1)) {
    const taux = toDecimal(s.nombre);
    const recul = taux.div(s.sens > 0 ? taux.plus(100) : toDecimal("100").minus(taux).abs()).times(100);
    const dit = `${taux.toString().replace(".", ",")} %`;
    return blocChiffres("ca", d, p, {
      ...base,
      texte: `Avec ${dit} de ${s.sens > 0 ? "plus" : "moins"} et les mêmes ventes, « ${s.plat} » aurait fait ${formatEUR(ht.mul(taux).div(100).round())} HT de ${s.sens > 0 ? "plus" : "moins"} en 4 semaines, sur ${formatEUR(ht)} HT.`,
      points:
        s.sens > 0
          ? [`Vous restez gagnant tant que vous n'en vendez pas ${pct1(recul)} de moins.`]
          : taux.lessThan(100)
            ? [`Pour rapporter autant qu'avant, il faudrait en vendre ${pct1(recul)} de plus.`]
            : [],
      certitude: "partielle",
      aSavoir: ["C'est un calcul, pas une prévision : je ne sais pas comment vos clients réagiraient."],
    });
  }
  if (!n?.greaterThan(0) || !ttc.amount.greaterThan(0))
    return blocChiffres("ca", d, p, {
      ...base,
      texte: n?.greaterThan(0)
        ? "Ce produit est à 0 € dans votre caisse, dans un menu ou offert : changer son prix ne se calcule pas."
        : "Votre caisse ne donne pas le nombre vendu de ce produit : je ne peux pas calculer l'effet du prix.",
      certitude: "absente",
    });
  const prix = ttc.div(n).round(),
    voulu = Money.of(s.nombre);
  const nouveau =
    s.mode === "prix"
      ? voulu
      : s.mode === "taux"
        ? prix.add(prix.mul(voulu.amount.times(s.sens)).div(100).round())
        : s.sens > 0
          ? prix.add(voulu)
          : prix.sub(voulu);
  const hausse = nouveau.compare(prix) >= 0;
  const ecart = hausse ? nouveau.sub(prix) : prix.sub(nouveau);
  const change = s.mode === "taux" ? `${voulu.amount.toString().replace(".", ",")} %` : formatEUR(ecart);
  if (!nouveau.amount.greaterThan(0) || ecart.isZero())
    return blocChiffres("ca", d, p, {
      ...base,
      texte: ecart.isZero()
        ? `Ce produit se vend déjà ${formatEUR(prix)} TTC en moyenne : rien ne change.`
        : `Ce produit se vend ${formatEUR(prix)} TTC en moyenne : je ne peux pas le baisser de ${change}.`,
      certitude: ecart.isZero() ? "sure" : "absente",
    });
  const effet = ecart.mul(n);
  const effetHt = effet.mul(ht.amount).div(ttc.amount).round();
  // À x € de plus, les ventes du produit restent égales tant qu'il n'en part pas plus de x ÷ nouveau prix.
  const seuil = ecart.amount.div(nouveau.amount).times(100);
  const nb = nombreFr(n);
  const parAn = /(?<= |^)(?:par an|(?:sur|en) (?:un|1) an|sur l annee)(?= |$)/.test(d.texte);
  return blocChiffres("ca", d, p, {
    ...base,
    texte: `Avec ${change} de ${hausse ? "plus" : "moins"} (de ${formatEUR(prix)} à ${formatEUR(nouveau)} TTC), vous auriez fait ${formatEUR(effetHt)} HT de ${hausse ? "plus" : "moins"} en 4 semaines, avec les mêmes ventes (${nb} vendus).${parAn ? ` Au même rythme, environ ${formatEUR(effetHt.mul(365).div(28).round())} HT par an.` : ""}`,
    points: [
      hausse
        ? `Ce produit rapporte autant qu'avant tant que vous n'en vendez pas ${pct1(seuil)} de moins.`
        : `Pour rapporter autant qu'avant, il faudrait en vendre ${pct1(seuil)} de plus.`,
      ...(noms.length > 1 ? [`Compté ensemble : ${noms.slice(0, 5).join(", ")}${noms.length > 5 ? "…" : ""}.`] : []),
    ],
    certitude: "partielle",
    aSavoir: [
      "C'est un calcul, pas une prévision : je ne sais pas comment vos clients réagiraient.",
      ...(parAn ? ["Le montant par an prolonge les 4 dernières semaines : il ne suit pas les saisons."] : []),
    ],
  });
}

const SERVICES = { midi: /midi|dejeuner/, soir: /soir|diner/ } as const;

/** La part d'un service dans les ventes dont le service est connu ; `null` : la caisse ne le donne pas. */
export async function partDuService(d: Demande, period: Period, service: keyof typeof SERVICES) {
  const { byService } = await getSalesMetrics(d.ctx, d.ids, period);
  const lues = byService.rows.flatMap((r) =>
    r.ht.value === null || r.label === NOT_PROVIDED || r.label === UNCLASSIFIED
      ? []
      : [{ ht: Money.of(r.ht.value), dedans: SERVICES[service].test(normaliser(r.label)) }],
  );
  const connu = Money.sum(lues.map((r) => r.ht));
  if (connu.isZero()) return null;
  return Money.sum(lues.filter((r) => r.dedans).map((r) => r.ht)).amount.div(connu.amount);
}

/** Ventes d'un seul service, tel que la page Analyse le calcule (fichier de caisse, sinon heure de la vente). */
export async function ventesDuService(d: Demande, service: keyof typeof SERVICES): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const m = await getSalesMetrics(d.ctx, d.ids, p.period);
  const rows = m.byService.rows.filter((r) => r.ht.value !== null && SERVICES[service].test(normaliser(r.label)));
  const dit = service === "midi" ? "le midi" : "le soir";
  const connues = m.byService.rows.flatMap((r) => (r.ht.value === null ? [] : [Money.of(r.ht.value)]));
  if (!rows.length) return introuvable(d, p, dit, connues.length ? Money.sum(connues) : null);
  const ca = chiffre({
    key: `ialtair.ventes_${service}`,
    label: `CA HT, ${dit}`,
    value: Money.sum(rows.map((r) => Money.of(r.ht.value!))).toFixed(),
    unit: "EUR",
    formula: "Somme des ventes HT du service, lu dans la caisse ou déduit de l'heure de vente",
    sources: rows[0]!.ht.sources,
    period: p.period,
    isDemo: d.isDemo,
    reliability: rows[0]!.ht.reliability,
  });
  const couvre = m.byService.coverage.value;
  const tout = Money.sum(connues);
  // La part se lit sur les ventes dont le service est connu : le reste ferait croire à un midi plus faible.
  const su = Money.sum(
    m.byService.rows.flatMap((r) =>
      r.ht.value === null || r.label === NOT_PROVIDED || r.label === UNCLASSIFIED ? [] : [Money.of(r.ht.value)],
    ),
  );
  const complet = su.compare(tout) === 0;
  const part = su.isZero()
    ? ""
    : ` (${pct1(Money.of(ca.value!).amount.div(su.amount).times(100))}${complet ? "" : " des ventes dont le service est connu"})`;
  // « Hier soir, c'était calme ? » : le même service, sur la période d'avant.
  const ref = references(d, p);
  const mAvant = (await getSalesMetrics(d.ctx, d.ids, ref.avant)).byService;
  const avant = Money.sum(
    mAvant.rows.flatMap((r) =>
      r.ht.value !== null && SERVICES[service].test(normaliser(r.label)) ? [Money.of(r.ht.value)] : [],
    ),
  );
  // Sans la même part de ventes rangées par service, l'écart viendrait de la caisse et non des clients.
  const comparable =
    couvre !== null &&
    mAvant.coverage.value !== null &&
    toDecimal(couvre).sub(toDecimal(mAvant.coverage.value)).abs().lessThan(5);
  const ecart =
    avant.isZero() || !comparable ? null : Money.of(ca.value!).sub(avant).amount.div(avant.amount).times(100);
  const evolue = ecart
    ? ` C'est ${pct1(ecart.abs())} de ${ecart.isNegative() ? "moins" : "plus"} que ${d.contre ? `${periodeTexte(ref.avant)} (${formatEUR(avant)})` : `la période d'avant (${formatEUR(avant)}, ${periodeTexte(ref.avant)})`}.`
    : d.contre && !avant.isZero()
      ? ` L'autre période : ${formatEUR(avant)} HT ${dit}, ${periodeTexte(ref.avant)}. Je ne calcule pas l'écart : la caisse n'a pas rangé la même part des ventes par service.`
      : "";
  return blocChiffres("ca", d, p, {
    titre: `Ventes : ${dit}`,
    // « Pourquoi mes ventes baissent le midi ? » alors qu'elles montent : le dire d'abord.
    texte: `${contredit(d.texte, ecart)}${valeur(ca)} HT ${dit}${part}, sur ${formatEUR(tout)} HT pour tous les services.${evolue}`,
    chiffres: [{ figure: ca }],
    certitude: couvre !== null && toDecimal(couvre).gte(90) ? "sure" : "partielle",
    aSavoir: m.byService.coverage.warnings.slice(0, 2),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Pourquoi ça baisse ? » alors que ça monte, ou l'inverse : la phrase qui le dit ; vide sinon. */
const contredit = (texte: string, ecart: { isNegative(): boolean } | null) => {
  if (!ecart || !/(?<= |^)pourquoi(?= |$)/.test(texte)) return "";
  if (!ecart.isNegative() && /(?<= |^)(?:baiss|chut|recul|diminu)/.test(texte)) return "Elles ne baissent pas. ";
  return ecart.isNegative() && /(?<= |^)(?:augment|mont|progress)/.test(texte) ? "Elles ne montent pas. " : "";
};

/** « Quel document parle de ramonage ? » : les documents dont le nom ou le contenu porte tous les mots. Le contenu n'est jamais recopié. */
export async function documentsQuiParlent(d: Demande, mots: readonly string[]): Promise<Bloc> {
  const cherche = mots.join(" ");
  const base = {
    titre: `Documents : ${cherche}`,
    chiffres: [],
    sources: ["Administratif › Documents, nom et contenu"],
  };
  if (!hasPermission(d.ctx, "documents.view"))
    return blocChiffres("documents", d, null, {
      ...base,
      texte: "Votre compte n'a pas accès aux documents. Demandez l'accès au propriétaire du compte ALTAIR.",
      certitude: "absente",
    });
  const lus = d.sites.slice(0, SITES_MAX);
  const trouves = (
    await Promise.all(
      lus.map(async (s) => {
        const [{ rows }, dedans] = await Promise.all([
          listDocuments(d.ctx, { selection: s.id }, d.today),
          documentsContaining(d.ctx, s.id, mots),
        ]);
        return rows
          .map((r) => {
            const nom = normaliser([r.title, r.party, r.reference].filter(Boolean).join(" "));
            return { s, r, ou: mots.every((m) => nom.includes(m)) ? "Nom" : dedans.has(r.id) ? "Contenu" : null };
          })
          .filter((x) => x.ou);
      }),
    )
  ).flat();
  const jour = (x: string) => x.split("-").reverse().join("/");
  const seul = lus.length === 1 ? lus[0]!.id : null;
  const q = new URLSearchParams({ ...(seul ? { e: seul } : {}), q: cherche });
  return blocChiffres("documents", d, null, {
    ...base,
    texte: trouves.length
      ? `« ${cherche} » se trouve dans ${pluriel(trouves.length, "document")}.`
      : `Aucun document lu ne porte « ${cherche} ».`,
    certitude: trouves.length ? "sure" : "partielle",
    ...(trouves.length
      ? {
          tableau: {
            colonnes: ["Document", "Trouvé dans", "Échéance"],
            lignes: trouves
              .slice(0, LIGNES_MAX)
              .map(({ s, r, ou }) => [
                lus.length > 1 ? `${s.name} : ${r.title}` : r.title,
                ou!,
                r.expiresOn ? jour(r.expiresOn) : "—",
              ]),
            ...(trouves.length > LIGNES_MAX ? { reste: `${trouves.length - LIGNES_MAX} autres documents.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Je cherche les mots, je ne résume pas le document. Un fichier déposé à l'instant est lu quelques minutes plus tard ; un document « restreint » n'est jamais lu.",
      ...(d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : []),
    ],
    liens: [{ href: `/administratif/documents?${q}`, label: "Ouvrir dans Documents" }],
  });
}
