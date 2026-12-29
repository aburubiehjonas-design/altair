import { sql, and, eq, isNull, asc } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { formatEUR, toDecimal, Money } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { addDaysIso } from "@/lib/reports/period";
import { type PeriodeLue } from "@/lib/ialtair/periode";
import { chiffre, evolution, minuscule, type Bloc } from "@/lib/ialtair/reponse";
import { nomDeProduit, motsPropres } from "@/lib/ialtair/precision";
import { estFamille, ligneCorrespond } from "@/lib/ialtair/filtres";
import { purchasesSummary, priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { priceRiseAlerts } from "@/lib/services/purchasing/price-rise-alerts";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import {
  filtreAchats,
  achatsFiltres,
  fournisseurInconnu,
  nomsDe,
  nomsDuCatalogue,
} from "@/lib/services/steering/ialtair-achats";
import {
  type Reponseur,
  periodeDe,
  references,
  blocChiffres,
  pct1,
  LIGNES_MAX,
  lienPeriode,
  type Demande,
  avecNomsProches,
  lienSite,
} from "@/lib/services/steering/ialtair-commun";
import { marchandisesDuResultat, reste, nb, prix, frDate } from "@/lib/services/steering/ialtair-terrain-commun";

export const achats: Reponseur = async (d) => {
  const filtre = await filtreAchats(d);
  if (filtre) return achatsFiltres(filtre.lus ? { ...d, lus: filtre.lus } : d, filtre);
  const p = periodeDe(d, "achats");
  const c = references(d, p);
  const [r, avant] = await Promise.all([
    purchasesSummary(d.ctx, d.ids, p.period),
    purchasesSummary(d.ctx, d.ids, c.avant),
  ]);
  const f = (x: typeof r, period: PeriodeLue["period"]) =>
    chiffre({
      key: "ialtair.achats_ht",
      label: "Achats HT",
      value: x.invoiceCount ? x.totalHt.toFixed() : null,
      unit: "EUR",
      formula: "Somme des lignes HT des factures d'achat datées de la période, avoirs déduits",
      sources: ["Achats › factures fournisseurs"],
      period,
      isDemo: d.isDemo,
      reliability: "high",
      warnings: x.invoiceCount ? [] : ["Aucune facture d'achat sur la période."],
    });
  const total = f(r, p.period),
    prec = f(avant, c.avant);
  const e = evolution(total, prec, minuscule(c.avantDit));
  const enCharges = await marchandisesDuResultat(d, p.period, r.totalHt);
  const avantPar = new Map(avant.bySupplier.map((x) => [x.name, x.ht]));
  const tete = r.bySupplier[0];
  return blocChiffres("achats", d, p, {
    texte: r.invoiceCount
      ? /(?<= |^)(?:plus gros|premier|principal|gros|plus grand) fournisseur(?= |$)/.test(d.texte)
        ? `${tete!.name}, ${formatEUR(tete!.ht)} HT d'achats${r.totalHt.isZero() ? "" : `, soit ${pct1(tete!.ht.div(r.totalHt.amount).amount.times(100))} du total`}. En tout : ${formatEUR(r.totalHt)} HT en ${pluriel(r.invoiceCount, "facture")}.`
        : `${formatEUR(r.totalHt)} HT d'achats en ${pluriel(r.invoiceCount, "facture")}. Premier fournisseur : ${tete!.name}, ${formatEUR(tete!.ht)}.`
      : enCharges
        ? `${formatEUR(enCharges.ht)} HT de marchandises dans vos charges. Aucune facture d'achat détaillée dans ALTAIR sur cette période.`
        : "Aucune facture d'achat sur cette période.",
    points: [
      ...(enCharges && r.invoiceCount
        ? [
            `Vos charges comptent ${formatEUR(enCharges.ht)} HT de marchandises sur la période : une partie des achats n'a pas de facture détaillée dans ALTAIR.`,
          ]
        : []),
      ...(e ? [`Achats ${e}.`] : []),
    ],
    ...(enCharges
      ? {
          certitude: "partielle" as const,
          ...(r.invoiceCount ? {} : { sources: enCharges.sources }),
        }
      : r.invoiceCount
        ? {}
        : { certitude: "absente" as const }),
    chiffres: r.invoiceCount ? [{ figure: total, avant: prec, avantDit: c.avantDit, baisseBonne: true }] : [],
    ...(r.bySupplier.length
      ? {
          tableau: {
            titre: "Par fournisseur",
            colonnes: ["Fournisseur", "Achats HT", "Factures", "Avant"],
            nombres: [1, 2, 3],
            lignes: r.bySupplier
              .slice(0, LIGNES_MAX)
              .map((x) => [
                x.name,
                formatEUR(x.ht),
                String(x.count),
                avantPar.has(x.name) ? formatEUR(avantPar.get(x.name)!) : "—",
              ]),
            ...reste(r.bySupplier.length, "fournisseurs"),
          },
        }
      : {}),
    liens: [
      ...(enCharges ? [lienPeriode(d, "/finance/charges", "Voir les charges", p)] : []),
      lienPeriode(d, "/achats/factures", "Voir les factures", p),
    ],
  });
};

/** « Le prix du saumon a augmenté ? » parle du saumon ; « le prix des fournisseurs » parle de tous. */
export function produitEnHausse(texte: string): string | null {
  const nom =
    produitDemande(texte) ??
    /(?<= |^)(?:le |la |les |l )([a-z ]{3,40}?) (?:a|ont)(?: t (?:il|elle|ils|elles))? (?:augmente|baisse|monte)s?(?= |$)/.exec(
      texte,
    )?.[1] ??
    null;
  return nom && nomDeProduit(nom) && !/fournisseur|ingredient|matiere|prix|tarif/.test(nom) ? nom : null;
}

const FAMILLE_DITE: Record<string, string> = {
  legume: "légumes",
  legumes: "légumes",
  cremerie: "crémerie",
  primeur: "primeurs",
  "fruits et legumes": "fruits et légumes",
};
/** « Quels légumes ont augmenté ? » donne « legumes » ; `null` si la question porte sur tous les produits. */
const familleEnHausse = (texte: string): string | null => {
  const nom = /^quel(?:le)?s? ([a-z]{4,}) (?:a|ont|est|sont) (?:le plus )?(?:augmente|monte|en hausse)/.exec(
    texte,
  )?.[1];
  return nom && estFamille(nom) ? nom : null;
};

export const hausses: Reponseur = async (d) => {
  const produit = produitEnHausse(d.texte);
  // « Quels légumes ont augmenté ? » : les produits de cette famille, et non toutes les hausses.
  const demandee = familleEnHausse(d.texte) ?? (produit && estFamille(produit) ? produit : null);
  // Une baisse, une période ou une famille absente du catalogue : la réponse sur les prix le dit mieux.
  const famille =
    demandee &&
    !d.periode &&
    !/(?<= |^)baiss/.test(d.texte) &&
    (await nomsDuCatalogue(d)).some((n) => ligneCorrespond({ nom: n, famille: null, categorie: "" }, demandee))
      ? demandee
      : null;
  if (produit && !famille) return prixProduit({ ...d, texte: `prix du ${produit} evolution` });
  const [lues, filtre] = await Promise.all([priceRiseAlerts(d.ctx, d.today), filtreAchats(d)]);
  // « Le boucher a changé ses prix ? » : ce fournisseur, et non tous.
  // « Les prix ont augmenté chez Zorglub ? » : ce nom n'est pas connu, et non « aucune hausse » (CA15-255).
  if (filtre?.inconnu) return fournisseurInconnu("hausses", d, filtre.inconnu);
  const chez = new Set(filtre?.fournisseurs);
  const { total } = lues;
  const alerts = lues.alerts
    .filter((x) => !chez.size || chez.has(x.row.measure.current!.supplier ?? ""))
    .filter((x) => !famille || ligneCorrespond({ nom: x.row.item.name, famille: null, categorie: "" }, famille));
  const top = [...alerts].sort((a, b) =>
    toDecimal(b.row.impact.value ?? "0").comparedTo(toDecimal(a.row.impact.value ?? "0")),
  );
  return blocChiffres("hausses", d, null, {
    portee: null,
    texte: top.length
      ? `${pluriel(top.length, "produit")} en hausse${famille ? ` (${FAMILLE_DITE[famille] ?? famille})` : ""}${chez.size ? ` chez ${nomsDe({ fournisseurs: [...chez], inconnu: null, mot: null })}` : ""}. Le plus coûteux : ${top[0]!.row.item.name}, ${top[0]!.row.measure.pct ? `+${nb(top[0]!.row.measure.pct)} %` : "prix relevé"}.`
      : chez.size
        ? `Aucune hausse de prix notable${famille ? ` (${FAMILLE_DITE[famille] ?? famille})` : ""} chez ${nomsDe({ fournisseurs: [...chez], inconnu: null, mot: null })}, d'après ses factures, réceptions et tarifs.`
        : famille
          ? `Aucune hausse de prix notable dans cette famille (${FAMILLE_DITE[famille] ?? famille}), chez aucun de vos fournisseurs.`
          : "Aucune hausse de prix notable chez vos fournisseurs.",
    chiffres: total.value !== null && top.length && !chez.size && !famille ? [{ figure: total }] : [],
    certitude: "sure",
    sources: ["Factures, réceptions et tarifs de vos fournisseurs"],
    ...(top.length
      ? {
          tableau: {
            colonnes: ["Produit", "Avant", "Maintenant", "Hausse", "Moins cher ailleurs"],
            nombres: [1, 2, 3],
            lignes: top
              .slice(0, LIGNES_MAX)
              .map(({ row, cheaper }) => [
                row.item.name,
                prix(row.measure.reference!.price),
                prix(row.measure.current!.price),
                row.measure.pct ? `+${nb(row.measure.pct)} %` : "—",
                cheaper ? `${cheaper.supplierName} (−${nb(cheaper.gapPct.abs())} %)` : "—",
              ]),
            ...reste(top.length, "produits"),
          },
        }
      : {}),
    aSavoir: top.length
      ? ["Prix par unité de stock. L'impact sur un an suppose les mêmes quantités que les 12 derniers mois."]
      : [],
    liens: [{ href: "/achats/prix/hausses", label: "Voir les hausses" }],
  });
};

/** Le produit nommé dans « prix du saumon » ou « combien coûte le beurre la semaine dernière ». */
export function produitDemande(texte: string): string | null {
  const m =
    /(?:prix|tarif)(?: d achat)? (?:du|de la|de l|des|d un|d une|de|d) (.+)$|(?:combien (?:(?:me |nous )?coute(?:nt)?|coutai(?:t|ent)|valai(?:t|ent))|a combien (?:est|sont|etai(?:t|ent)))(?: (?:le|la|les|l|un|une))? (.+)$|(?:moins cher|meilleur prix)(?: pour| sur| du| de la| des| de)?(?: le| la| les| l)? (.+)$/.exec(
      texte,
    );
  // « La viande coûte combien ? », « chez qui j'achète la farine ? » : le produit est ailleurs dans la phrase.
  const n = m
    ? null
    : (/(?<= |^)derniere?s? (?:achats?|tarifs?|prix) (?:du |de la |de l |des |de |d )(.+)$/.exec(texte) ??
      /^(?:et )?(?:le |la |les |l )(.+?) (?:ca )?(?:coute(?:nt)?|valent|vaut|est a|sont a) combien(?= |$)/.exec(
        texte,
      ) ??
      /(?<= |^)(?:chez qui|a qui|ou) (?:est ce que )?(?:je |j |on )(?:\w+ ){0,2}(?:achete|prends?|commande)(?: t on| je)? (?:du |de la |de l |des |le |la |les |l )(.+)$/.exec(
        texte,
      ));
  texte = texte.replace(/^(?:l )?evolution (?:du |des )?(?=prix [a-z])/, "").replace(/(?<=^prix [a-z ]+) 20\d\d$/, "");
  // « Prix farine » : sans article, le produit suit directement.
  const colle = /^(?:le |les )?(?:prix|tarif) ([a-z].+)$/.exec(texte)?.[1];
  const direct =
    colle && motsPropres(colle.split(" ")[0]!).length ? colle : (/^(.+?) (?:quel )?prix$/.exec(texte)?.[1] ?? null);
  // « Combien je paye la farine ? »
  const paye = /(?<= |^)combien (?:je |on |nous )(?:paye|paie|achete)s? (?:le |la |les |l |mon |ma |mes )(.+)$/;
  // « J'achète le beurre à combien ? »
  const achete = /(?<= |^)(?:achete|paye|paie|achetons)s? (?:le |la |les |l |mon |ma |mes )(.+?) (?:a )?combien(?= |$)/;
  const brut =
    m?.[1] ?? m?.[2] ?? m?.[3] ?? n?.[1] ?? (m ? null : (achete.exec(texte)?.[1] ?? paye.exec(texte)?.[1] ?? direct));
  if (!brut) return null;
  const net = brut
    .replace(/^(?:kilos?|kg|litres?|pieces?|bouteilles?|prix) (?:de |du |d |des |de la |de l )/, "")
    .replace(/ pour \d+(?:[.,]\d+)? (?:kg|kilos?|l|litres?|pieces?|bouteilles?)$/, "")
    .replace(/ (?:depuis|sur|au cours)(?= |$).*$/, "")
    .replace(
      / (?:(?:a|ont) t (?:il|elle|ils|elles)|(?:a |ont )(?:augmente|baisse|monte|bouge|change|pris)|augmente|baisse|monte|est (?:en hausse|en baisse|stable)|evolution|chez|cette|ce|hier|il y a|l an|l annee|en (?:20\d\d|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|au mois|la semaine|le mois|en ce moment|aujourd hui|actuellement|au kilo|le kilo|maintenant).*$/,
      "",
    )
    .trim();
  return net.length >= 2 ? net : null;
}

/** « Le beurre et la farine coûtent combien ? » : un prix pour chacun, au plus trois. */
export async function prixProduits(d: Demande): Promise<Bloc[]> {
  const noms = (produitDemande(d.texte) ?? "").split(/ (?:et|ou) (?:du |de la |de l |des |le |la |les |l )/);
  return noms.length > 1
    ? Promise.all(noms.slice(0, 3).map((n) => prixProduit({ ...d, texte: `prix du ${n}` })))
    : [await prixProduit(d)];
}

const UNITES: readonly [RegExp, RegExp][] = [
  [/^(?:kg|kilos?)$/, /^kg$/i],
  [/^(?:l|litres?)$/, /^l(?:itres?)?$/i],
  [/^(?:pieces?|bouteilles?)$/, /^(?:pi[eè]ces?|bouteilles?|unit[eé]s?)$/i],
];
/** « 5 kg de saumon, ça fait combien ? » : au dernier prix d'achat, dans la même unité seulement. */
function pourQuantite(texte: string, unite: string, prixHt: string | null): string {
  const m = / pour (\d+(?:[.,]\d+)?) (kg|kilos?|l|litres?|pieces?|bouteilles?)$/.exec(texte);
  if (!m) return "";
  if (!prixHt) return "Je ne peux pas faire ce calcul sans un prix d'achat. ";
  if (!UNITES.some(([dite, achat]) => dite.test(m[2]!) && achat.test(unite.trim())))
    return `Je ne peux pas convertir : ce produit s'achète en ${unite}. `;
  const n = toDecimal(m[1]!.replace(",", "."));
  return `${m[1]!.replace(".", ",")} ${unite} : ${formatEUR(Money.of(n.times(toDecimal(prixHt)).toFixed(2)))} HT au dernier prix d'achat. `;
}

type Achat = NonNullable<Awaited<ReturnType<typeof priceHistory>>>["points"][number];

/** Le dernier prix face à l'achat d'avant chez le même fournisseur, ou au premier depuis la date dite. */
function prixQuiBouge(d: Demande, achetes: Achat[], dernier: Achat, passee: boolean) {
  const siens = achetes.filter((x) => x.supplier === dernier.supplier && x.date < dernier.date);
  // « Depuis septembre », « cette année » : le premier achat fait depuis cette date, et non l'avant-dernier.
  const mois = /(?<= |^)en (\d{1,2}) mois(?= |$)/.exec(normaliser(d.ecrit))?.[1];
  const debut = mois
    ? addDaysIso(d.today, -Math.min(Number(mois), 24) * 30)
    : d.periode && !passee && d.periode.entiere.from < d.today
      ? d.periode.entiere.from
      : null;
  const avant = debut ? siens.findLast((x) => x.date >= debut) : siens[0];
  const a = avant && toDecimal(avant.unitPriceHt),
    b = toDecimal(dernier.unitPriceHt);
  return !a || a.isZero()
    ? `Un seul achat connu chez ce fournisseur${debut ? ` depuis le ${frDate(debut)}` : ""} : je ne peux pas dire si le prix a changé.`
    : a.equals(b)
      ? `Prix inchangé depuis l'achat du ${frDate(avant!.date)}.`
      : `${b.greaterThan(a) ? "En hausse" : "En baisse"} de ${nb(b.minus(a).abs().div(a).times(100))} % depuis l'achat du ${frDate(avant!.date)} (${prix(avant!.unitPriceHt)}).`;
}

export const prixProduit: Reponseur = async (d) => {
  const nom = produitDemande(d.texte);
  const base = { chiffres: [], portee: null, liens: [{ href: "/achats/prix", label: "Voir les prix" }] };
  if (!nom)
    return blocChiffres("prix_produit", d, null, {
      ...base,
      texte: "De quel produit voulez-vous le prix ? Écrivez par exemple « prix du beurre ».",
      certitude: "absente",
    });
  const I = schema.purchaseItems;
  const mots = nom
    .split(" ")
    .map((w) => w.replace(/[sx]$/, ""))
    .filter((w) => w.length >= 2);
  const sansAccent = sql`translate(replace(lower(${I.name}), 'œ', 'oe'), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc')`;
  const items = await db
    .select({ id: I.id, name: I.name, unit: I.unit })
    .from(I)
    .where(
      and(
        eq(I.organizationId, d.ctx.organizationId),
        isNull(I.archivedAt),
        ...mots.map((w) => sql`${sansAccent} LIKE ${`%${w.replace(/[%_\\]/g, "")}%`}`),
      ),
    )
    .orderBy(asc(sql`length(${I.name})`), asc(I.name))
    .limit(4);
  if (!items.length) {
    const proche = avecNomsProches(d, nom, await nomsDuCatalogue(d));
    if (proche) return prixProduit(proche);
    // « Prix de la viande » : la famille, retrouvée par le nom de ses produits.
    if (estFamille(nom)) {
      const siens = (await nomsDuCatalogue(d)).filter((n) =>
        ligneCorrespond({ nom: n, famille: null, categorie: "" }, nom),
      );
      if (siens.length)
        return blocChiffres("prix_produit", d, null, {
          ...base,
          titre: `Prix : ${nom}`,
          texte: `« ${majuscule(nom)} » est une famille : ${pluriel(siens.length, "produit")} dans votre catalogue. Demandez le prix de l'un d'eux.`,
          points: siens.slice(0, LIGNES_MAX),
          certitude: "partielle",
        });
    }
  }
  if (!items.length)
    return blocChiffres("prix_produit", d, null, {
      ...base,
      texte: `Je ne trouve pas de produit « ${nom} » dans votre catalogue d'achats.`,
      certitude: "absente",
      liens: [{ href: `/achats/catalogue?q=${encodeURIComponent(nom)}`, label: "Chercher dans le catalogue" }],
    });
  const lignes: string[][] = [];
  let tete: string | null = null,
    total = "",
    constat: string | null = null;
  const passee = d.periode && d.periode.entiere.to < d.today ? d.periode.entiere : null;
  for (const it of items) {
    const [hist, cmp] = await Promise.all([priceHistory(d.ctx, it.id), offerComparison(d.ctx, it.id)]);
    // « À combien était le beurre en octobre ? » : le dernier achat fait au plus tard à la fin de cette période.
    const achetes = [...(hist?.points ?? [])]
      .filter((x) => !passee || x.date <= passee.to)
      .sort((a, b) => b.date.localeCompare(a.date));
    const dernier = achetes[0];
    const offre = cmp?.rows.find((r) => r.best);
    const achete = dernier ? `${prix(dernier.unitPriceHt)} / ${it.unit}` : null;
    if (it === items[0]) total = pourQuantite(d.texte, it.unit, dernier?.unitPriceHt ?? null);
    if (it === items[0])
      tete = achete
        ? `${it.name} : dernier achat à ${achete} HT chez ${dernier!.supplier}, le ${frDate(dernier!.date)}.`
        : passee
          ? `${it.name} : aucun achat connu jusqu'au ${frDate(passee.to)}.`
          : offre
            ? `${it.name} : jamais acheté dans ALTAIR. Meilleure offre connue : ${offre.offer.supplierName}.`
            : `${it.name} : aucun prix connu pour ce produit.`;
    // « Le prix du saumon a-t-il augmenté ? » : comparé au dernier achat différent chez le même fournisseur.
    if (it === items[0] && dernier && /(?<= |^)(?:augment|hausse|baiss|mont|evolu|chang)/.test(d.texte))
      constat = prixQuiBouge(d, achetes, dernier, passee !== null);
    lignes.push([
      it.name,
      achete ?? "Donnée manquante",
      dernier ? `${dernier.supplier}, ${frDate(dernier.date)}` : "—",
      offre?.normalized ? `${offre.offer.supplierName} : ${prix(offre.normalized)} ${cmp!.base.label}` : "—",
    ]);
  }
  return blocChiffres("prix_produit", d, null, {
    ...base,
    titre: `Prix : ${nom}`,
    texte: `${total}${constat ? `${constat} ` : ""}${tete!}`,
    certitude: passee && lignes[0]![2] === "—" ? "absente" : total.startsWith("Je ne peux pas") ? "partielle" : "sure",
    sources: ["Factures d'achat et tarifs de vos fournisseurs"],
    tableau: { colonnes: ["Produit", "Dernier prix HT", "Chez qui", "Meilleure offre HT"], nombres: [1], lignes },
    liens: [
      { href: `/stocks/produits/${items[0]!.id}`, label: `Fiche ${items[0]!.name}` },
      ...(total && /(?<= |^)(?:jete|perdu|casse|gaspille)(?= |$)/.test(normaliser(d.ecrit))
        ? [{ href: "/stocks/pertes", label: "Noter la perte" }]
        : []),
    ],
  });
};

const ETAT = { en_retard: "En retard", aujourdhui: "Aujourd'hui", a_venir: "À venir", recue: "Reçue" };

type Jours = Awaited<ReturnType<typeof receptionsByDate>>["days"];

/** Les commandes réceptionnées sur la période dite, sinon ces 14 derniers jours. */
function livraisonsRecues(d: Demande, days: Jours, chez: string[], denree: string | null | undefined) {
  const p = d.periode;
  const recues = days
    .filter((j) => !p || (j.day >= p.entiere.from && j.day <= p.entiere.to))
    .flatMap((j) => j.orders.filter((o) => o.state === "recue").map((o) => ({ ...o, jour: j.day })))
    .filter((o) => !chez.length || chez.includes(o.supplierName));
  const derniere = [...recues].sort((a, b) => b.jour.localeCompare(a.jour))[0];
  const vieux = !!p && p.entiere.from < addDaysIso(d.today, -14);
  const enCours = days
    .flatMap((j) => j.orders)
    .filter((o) => o.state === "aujourdhui" || o.state === "en_retard")
    .filter((o) => !chez.length || chez.includes(o.supplierName)).length;
  return blocChiffres("livraisons", d, p, {
    titre: "Livraisons reçues",
    texte: recues.length
      ? `${denree ? `Je ne sais pas si « ${denree} » était dedans : je lis les livraisons par fournisseur. ` : ""}${
          chez.length || /(?<= |^)derniere?(?= |$)/.test(d.texte)
            ? `Dernière reçue : ${derniere!.supplierName}, le ${frDate(derniere!.jour)}. `
            : ""
        }${pluriel(recues.length, "commande réceptionnée", "commandes réceptionnées")}${p ? "" : " ces 14 derniers jours"}.`
      : `Aucune commande réceptionnée${chez.length ? ` de ${chez.join(" et ")}` : ""} dans ALTAIR${p ? " sur cette période" : " ces 14 derniers jours"}.`,
    chiffres: [],
    certitude: vieux || denree ? "partielle" : "sure",
    sources: ["Achats › réceptions"],
    ...(recues.length
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Reçue le"],
            lignes: recues.slice(0, LIGNES_MAX).map((o) => [o.supplierName, frDate(o.jour)]),
          },
        }
      : {}),
    aSavoir: [
      ...(enCours
        ? [
            `${pluriel(enCours, "commande prévue", "commandes prévues")} aujourd'hui ou en retard, pas encore reçue${enCours > 1 ? "s" : ""}.`,
          ]
        : []),
      ...(/(?<= |^)(?:quelle heure|heures?)(?= |$)/.test(d.texte)
        ? ["Je ne lis pas l'heure de passage du livreur, seulement le jour de réception."]
        : []),
      "Une livraison jamais enregistrée comme reçue n'apparaît pas ici.",
      ...(vieux ? ["Je ne lis que les réceptions des 14 derniers jours."] : []),
    ],
    liens: [{ href: "/achats/receptions", label: "Voir les réceptions" }],
  });
}

export const livraisons: Reponseur = async (d) => {
  const [{ days, stale }, filtre] = await Promise.all([receptionsByDate(d.ctx, d.ids, d.now), filtreAchats(d)]);
  if (filtre?.inconnu) return fournisseurInconnu("livraisons", d, filtre.inconnu);
  if (filtre?.lus) d = { ...d, lus: filtre.lus };
  const chez = filtre?.fournisseurs ?? [];
  const p = d.periode;
  // « Livraisons reçues hier », « réceptions d'hier » : sur des jours finis, ce qui est arrivé, et non ce qui est attendu.
  const passe = !!p && p.entiere.to < d.today;
  // « J'ai reçu du poisson hier ? » : une réception se lit par fournisseur, pas par produit.
  const denree = chez.length
    ? null
    : /(?<= )recu (?:du |de la |de l |des |le |la |les |l )(?!(?:livraisons?|commandes?|marchandises?|colis|factures?|fournisseurs?)(?= |$))([a-z]{3,})/.exec(
        d.texte,
      )?.[1];
  // « J'ai reçu quoi aujourd'hui ? » : les commandes réceptionnées, gardées 14 jours par la page.
  if (
    passe ||
    /(?<= |^)(?:j ai|on a|ai je|a t on|nous avons|qui a ete|a ete|ont ete) (?:\w+ ){0,2}(?:recue?s?|livree?s?)(?= |$)|(?<= |^)(?:livraisons?|commandes?|receptions?) (?:recues?|arrivees?)(?= |$)|(?<= |^)(?:qui|quels? fournisseurs?) (?:m |nous )?(?:a|ont) (?:deja )?livre(?= |$)|(?<= |^)derniere?s? (?:livraisons?|receptions?)(?= |$)/.test(
      d.texte,
    )
  )
    return livraisonsRecues(d, days, chez, denree);
  const attendues = days
    .flatMap((j) => j.orders.map((o) => ({ ...o, jour: j.day })))
    .filter((o) => o.state !== "recue" && (!chez.length || chez.includes(o.supplierName)))
    // Une commande en retard reste à recevoir : elle est montrée quelle que soit la période demandée.
    .filter((o) => !p || o.state === "en_retard" || (o.jour >= p.entiere.from && o.jour <= p.entiere.to));
  // « Quand est livré le poisson ? » : la livraison se lit par fournisseur, jamais par produit.
  const produit = chez.length
    ? null
    : (/(?<= |^)livree?s? (?:le |la |les |l |du |de la |des )([a-z]{3,})$/.exec(d.texte)?.[1] ?? null);
  const contenu = /(?<= |^)(?:contient|contiennent|contenu)(?= |$)/.test(d.texte);
  const enRetardDit = /(?<= |^)(?:en retard|retards?)(?= |$)/.test(d.texte);
  const retard = attendues.filter((o) => o.state === "en_retard").length,
    jour = attendues.filter((o) => o.state === "aujourdhui").length;
  return blocChiffres("livraisons", d, null, {
    ...(chez.length ? { titre: `Livraisons : ${chez.join(" et ")}` } : {}),
    texte: attendues.length
      ? `${contenu ? "Je ne lis pas ici la liste des produits : elle est dans la commande. " : ""}${enRetardDit ? (retard ? `${pluriel(retard, "livraison en retard", "livraisons en retard")} : ${[...new Set(attendues.filter((o) => o.state === "en_retard").map((o) => o.supplierName))].join(", ")}. En tout : ` : "Aucune livraison en retard. ") : ""}${pluriel(attendues.length, "livraison attendue", "livraisons attendues")}${jour ? `, dont ${jour} aujourd'hui` : ", aucune aujourd'hui"}${retard ? ` et ${retard} en retard` : ""}.`
      : `Aucune livraison attendue${chez.length ? ` de ${chez.join(" et ")}` : ""}.`,
    chiffres: [],
    certitude: produit || contenu ? "partielle" : "sure",
    sources: ["Achats › commandes envoyées aux fournisseurs"],
    ...(attendues.length
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Prévue le", "Montant HT", "État"],
            nombres: [2],
            lignes: attendues
              .slice(0, LIGNES_MAX)
              .map((o) => [
                d.sites.length > 1 ? `${o.supplierName} (${o.establishmentName})` : o.supplierName,
                frDate(o.jour),
                formatEUR(Money.of(o.totalHt)),
                o.toTransmit ? "À transmettre au fournisseur" : ETAT[o.state],
              ]),
            ...reste(attendues.length, "livraisons"),
          },
        }
      : {}),
    aSavoir: [
      ...(produit
        ? [`Je lis les livraisons par fournisseur : cherchez dans la liste celui qui vous vend « ${produit} ».`]
        : []),
      ...(stale
        ? [
            `${pluriel(stale, "ancienne commande jamais reçue", "anciennes commandes jamais reçues")} : à clôturer dans Commandes.`,
          ]
        : []),
    ],
    liens: [
      ...(contenu ? [{ href: "/achats/commandes", label: "Voir les commandes" }] : []),
      lienSite(d, "/achats/receptions", "Voir les réceptions"),
    ],
  });
};

export const avoirs: Reponseur = async (d) => {
  const xs = await pendingCredits(d.ctx, d.ids, d.today, undefined, -1);
  const total = Money.sum(xs.map((x) => x.totalHt));
  return blocChiffres("avoirs", d, null, {
    texte: xs.length
      ? `${formatEUR(total)} HT d'avoirs à récupérer, en ${pluriel(xs.length, "demande")}.`
      : "Aucun avoir en attente.",
    chiffres: [],
    certitude: "sure",
    sources: ["Achats › demandes d'avoir ouvertes ou envoyées"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Montant HT", "Attend depuis"],
            nombres: [1],
            lignes: xs.slice(0, LIGNES_MAX).map((x) => [x.supplierName, formatEUR(x.totalHt), pluriel(x.days, "jour")]),
            ...reste(xs.length, "demandes"),
          },
        }
      : {}),
    liens: [lienSite(d, "/achats/avoirs", "Voir les avoirs")],
  });
};
