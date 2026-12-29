/** Réponses d'IA.LTAIR sur les achats, le stock, la carte, l'équipe, l'hygiène, les avis et les documents (v0.907). Lecture seule. */
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { souffleur } from "@/lib/web/souffleur";
import { and, asc, between, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import { assertPermission, hasPermission } from "@/lib/auth/permissions";
import { absencesDe } from "@/lib/services/steering/ialtair-presence";
import { accord, pluriel } from "@/lib/format/pluriel";
import { controlsIn } from "@/lib/haccp/now";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { addDaysIso, weekOf } from "@/lib/reports/period";
import { JOURS_FR, lirePeriode, nbJours, nomJour, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { chiffre, evolution, heures, minuscule, type Bloc, type Constat } from "@/lib/ialtair/reponse";
import {
  avisDemandes,
  demandeCongesEnAttente,
  motDansAvis,
  motifAbsence,
  correspond,
  lieuDemande,
  momentDemande,
  motsPropres,
  nomDeProduit,
  platDemande,
  joursPresents,
} from "@/lib/ialtair/precision";
import { estFamille, ligneCorrespond } from "@/lib/ialtair/filtres";
import { MOMENTS, travailleAu } from "@/lib/ialtair/regles";
import type { TodoLevel } from "@/lib/home/todo";
import { absenceLabel } from "@/lib/team/planning";
import { goodsHt } from "@/lib/finance/purchases-check";
import { MENU_QUADRANTS } from "@/lib/finance/menu-engineering";
import { purchasesSummary, priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { priceRiseAlerts } from "@/lib/services/purchasing/price-rise-alerts";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { listInventories } from "@/lib/services/purchasing/stock";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { whoWorks } from "@/lib/services/team/planning";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { listReviews } from "@/lib/services/marketing/reputation";
import { adminBoard, toHandle } from "@/lib/services/administratif/administratif-board";
import { listDocuments } from "@/lib/services/finance/business-docs";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  nomsDuCatalogue,
  achatsFiltres,
  filtreAchats,
  nomsDe,
  fournisseurInconnu,
  stockDuProduit,
} from "@/lib/services/steering/ialtair-achats";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { controlesSecurite } from "@/lib/services/steering/ialtair-securite";
import { homeTodo } from "@/lib/services/steering/home-todo";
import {
  avecNomsProches,
  avecSite,
  LIGNES_MAX,
  SITES_MAX,
  blocChiffres,
  lienPeriode,
  lienSite,
  nombreFr,
  pct1,
  periodeDe,
  quantiteFr,
  references,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
const nb = nombreFr;
/** Prix : toujours deux décimales, jusqu'à quatre sous un euro (« 0,0125 € le gramme »). */
const prix = (d: D | string) => {
  const x = toDecimal(d);
  const [e, c = ""] = x
    .toDecimalPlaces(x.abs().lt(1) ? 4 : 2, D.ROUND_HALF_UP)
    .toString()
    .split(".");
  return `${e},${c.padEnd(2, "0")} €`;
};
const reste = (n: number, mot: string) => (n > LIGNES_MAX ? { reste: `${n - LIGNES_MAX} autres ${mot}.` } : {});
/** Établissements lus un par un ; la réponse dit ceux qui n'ont pas été lus. */
const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX
    ? [`Je lis ${SITES_MAX} établissements à la fois : précisez le nom d'un établissement pour les autres.`]
    : [];

/* ───────── Achats ───────── */

/**
 * C19-166 : les achats de marchandises du Résultat (charges lues dans Pennylane ou saisies comprises), quand ils dépassent les
 * factures détaillées. Sans eux, « aucune facture d'achat » contredisait la page Résultat. Une consommation entre deux
 * inventaires n'est pas un achat : rien à dire.
 */
export async function marchandisesDuResultat(d: Demande, period: PeriodeLue["period"], factures: Money) {
  if (!hasPermission(d.ctx, "finance.view")) return null;
  const r = await getOperatingResult(d.ctx, d.ids, period);
  const ht = r.cogsMethod.method === "purchases" ? goodsHt(r.chargesByCategory) : null;
  return ht && Money.of(ht).compare(factures) > 0 ? { ht: Money.of(ht), sources: r.costOfGoods.sources } : null;
}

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

export const hausses: Reponseur = async (d) => {
  const produit = produitEnHausse(d.texte);
  if (produit) return prixProduit({ ...d, texte: `prix du ${produit} evolution` });
  const [lues, filtre] = await Promise.all([priceRiseAlerts(d.ctx, d.today), filtreAchats(d)]);
  // « Le boucher a changé ses prix ? » : ce fournisseur, et non tous.
  // « Les prix ont augmenté chez Zorglub ? » : ce nom n'est pas connu, et non « aucune hausse » (CA15-255).
  if (filtre?.inconnu) return fournisseurInconnu("hausses", d, filtre.inconnu);
  const chez = new Set(filtre?.fournisseurs);
  const { total } = lues;
  const alerts = chez.size ? lues.alerts.filter((x) => chez.has(x.row.measure.current!.supplier ?? "")) : lues.alerts;
  const top = [...alerts].sort((a, b) =>
    toDecimal(b.row.impact.value ?? "0").comparedTo(toDecimal(a.row.impact.value ?? "0")),
  );
  return blocChiffres("hausses", d, null, {
    portee: null,
    texte: top.length
      ? `${pluriel(top.length, "produit")} en hausse${chez.size ? ` chez ${nomsDe({ fournisseurs: [...chez], inconnu: null, mot: null })}` : ""}. Le plus coûteux : ${top[0]!.row.item.name}, ${top[0]!.row.measure.pct ? `+${nb(top[0]!.row.measure.pct)} %` : "prix relevé"}.`
      : chez.size
        ? `Aucune hausse de prix notable chez ${nomsDe({ fournisseurs: [...chez], inconnu: null, mot: null })}, d'après ses factures, réceptions et tarifs.`
        : "Aucune hausse de prix notable chez vos fournisseurs.",
    chiffres: total.value !== null && top.length && !chez.size ? [{ figure: total }] : [],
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

/** « Le dernier inventaire, c'était quand ? » : la date du dernier comptage validé de chaque restaurant. */
async function dernierInventaire(d: Demande): Promise<Bloc> {
  const xs = (
    await listInventories(
      d.ctx,
      lus(d).map((s) => s.id),
    )
  ).filter(({ inv }) => inv.status === "validated");
  const par = lus(d).map((s) => ({ s, x: xs.find(({ inv }) => inv.establishmentId === s.id) }));
  const connus = par.filter((y) => y.x);
  return blocChiffres("stock", d, null, {
    titre: "Dernier inventaire",
    texte: xs[0]
      ? `Dernier inventaire validé : le ${frDate(xs[0].inv.countDate)}${d.sites.length > 1 ? ` (${xs[0].establishmentName})` : ""}.`
      : "Aucun inventaire validé.",
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["Stocks › inventaires validés"],
    ...(connus.length && par.length > 1
      ? {
          tableau: {
            colonnes: ["Restaurant", "Dernier inventaire"],
            lignes: par.map(({ s, x }) => [s.name, x ? frDate(x.inv.countDate) : "Jamais"]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/stocks/inventaires", "Voir les inventaires")],
  });
}

export const stock: Reponseur = async (d) => {
  if (/(?<= |^)derniers? inventaires?(?= |$)|(?<= |^)inventaires? (?:\w+ ){0,3}quand(?= |$)/.test(d.texte))
    return dernierInventaire(d);
  const produit = await stockDuProduit(d);
  if (produit) return produit;
  const tous = await Promise.all(
    lus(d).map(async (s) => ({ s, rows: await stockLevels(d.ctx, s.id, { asOf: d.today }) })),
  );
  const connus = tous.flatMap(({ s, rows }) => rows.filter((r) => r.levelQuantity !== null).map((r) => ({ s, r })));
  const bas = connus
    .filter(({ r }) => r.status === "rupture" || r.status === "sous_minimum")
    // Une rupture sans minimum fixé est souvent un produit qu'on n'achète plus : seuls les produits suivis sont signalés.
    .filter(({ r }) => r.minStock !== null || r.targetStock !== null)
    .sort(
      (a, b) =>
        Number(b.r.status === "rupture") - Number(a.r.status === "rupture") ||
        a.r.item.name.localeCompare(b.r.item.name, "fr"),
    );
  // « J'ai trop de stock de quoi ? » : ce qui dépasse le stock voulu, sinon ce qui immobilise le plus d'argent.
  if (
    /(?<= |^)(?:trop (?:de |d )?(?:stock|produits?|marchandises?)|en trop|surstock\w*|dort|dorment)(?= |$)/.test(
      d.texte,
    ) &&
    !/(?<= |^)(?:argent|euros?|valeur|vaut)(?= |$)/.test(d.texte)
  ) {
    const trop = connus.filter(({ r }) => r.targetStock !== null && r.levelQuantity!.gt(r.targetStock));
    const chers = connus.filter(({ r }) => r.value).sort((a, b) => b.r.value!.compare(a.r.value!));
    const montres = trop.length ? trop : chers;
    return blocChiffres("stock", d, null, {
      titre: "Stock en trop",
      texte: !connus.length
        ? "Aucun inventaire validé : je ne connais pas votre stock."
        : trop.length
          ? `${pluriel(trop.length, "produit")} au-dessus du stock voulu.`
          : `Aucun produit ne dépasse un stock voulu noté dans ALTAIR.${chers.length ? ` Celui qui immobilise le plus d'argent : ${chers[0]!.r.item.name}, ${formatEUR(chers[0]!.r.value!.round())} HT.` : ""}`,
      chiffres: [],
      certitude: connus.length ? "partielle" : "absente",
      sources: ["Stocks › inventaires validés, réceptions et pertes"],
      ...(montres.length
        ? {
            tableau: {
              colonnes: ["Produit", "Reste", "Stock voulu", "Valeur HT"],
              nombres: [1, 2, 3],
              lignes: montres
                .slice(0, LIGNES_MAX)
                .map(({ s, r }) => [
                  avecSite(d, s.name, r.item.name),
                  quantiteFr(r.levelQuantity!, r.item.unit),
                  r.targetStock ? nb(r.targetStock) : "—",
                  r.value ? formatEUR(r.value.round()) : "—",
                ]),
              ...reste(montres.length, "produits"),
            },
          }
        : {}),
      aSavoir: [
        ...(connus.length ? ["Quantités estimées depuis le dernier inventaire : un comptage reste plus sûr."] : []),
        ...nonLus(d),
      ],
      liens: [lienSite(d, "/stocks", "Voir le stock")],
    });
  }
  const ruptures = bas.filter(({ r }) => r.status === "rupture").length;
  const valeurs = connus.filter(({ r }) => r.value);
  const total = valeurs.length ? Money.sum(valeurs.map(({ r }) => r.value!)).round() : null;
  return blocChiffres("stock", d, null, {
    texte: !connus.length
      ? "Aucun inventaire validé : je ne connais pas votre stock."
      : total && /(?<= |^)(?:vaut|valeur|argent|euros?|montant)(?= |$)/.test(d.texte)
        ? `${d.periode && d.periode.entiere.to < d.today ? `Je ne garde pas la valeur du stock d'une période passée (${minuscule(d.periode.dit)}) : voici celle d'aujourd'hui. ` : ""}Votre stock vaut environ ${formatEUR(total)} HT.`
        : bas.length
          ? `${pluriel(bas.length, "produit")} à recommander, dont ${ruptures} en rupture.`
          : "Aucun produit suivi n'est sous son minimum.",
    chiffres: total
      ? [
          {
            figure: chiffre({
              key: "ialtair.stock_valeur",
              label: "Valeur du stock HT",
              value: total.toFixed(),
              unit: "EUR",
              formula: "Quantité estimée depuis le dernier inventaire × coût unitaire",
              sources: ["Stocks › inventaires validés, réceptions et pertes"],
              period: { from: d.today, to: d.today },
              status: "estimated",
              isDemo: d.isDemo,
              warnings:
                valeurs.length < connus.length
                  ? [
                      `${pluriel(connus.length - valeurs.length, "produit")} sans prix, non ${accord(connus.length - valeurs.length, "compté")}.`,
                    ]
                  : [],
            }),
          },
        ]
      : [],
    certitude: connus.length ? "partielle" : "absente",
    sources: ["Stocks › inventaires validés, réceptions et pertes"],
    ...(bas.length
      ? {
          tableau: {
            colonnes: ["Produit", "Reste", "Minimum", "À commander"],
            nombres: [1, 2, 3],
            lignes: bas
              .slice(0, LIGNES_MAX)
              .map(({ s, r }) => [
                avecSite(d, s.name, r.item.name),
                quantiteFr(r.levelQuantity!, r.item.unit),
                r.minStock ? nb(r.minStock) : "—",
                r.toOrder?.gt(0) ? quantiteFr(r.toOrder, r.item.unit) : "—",
              ]),
            ...reste(bas.length, "produits"),
          },
        }
      : {}),
    aSavoir: [
      ...(connus.length ? ["Quantités estimées depuis le dernier inventaire : un comptage reste plus sûr."] : []),
      ...nonLus(d),
    ],
    liens: [
      lienSite(d, "/stocks", "Voir le stock"),
      ...(connus.length ? [] : [lienSite(d, "/stocks/inventaires", "Faire un inventaire")]),
    ],
  });
};

/** « Quel dessert mettre en avant ? » : la famille de la carte, au pluriel. */
const familleDeCarte = (texte: string): string | null => {
  const m = /(?<= |^)(entree|dessert|boisson|vin|cocktail|biere)s?(?= |$)/.exec(texte)?.[1];
  return m ? `${m.replace("entree", "entrée").replace("biere", "bière")}s` : null;
};

export const plats: Reponseur = async (d) => {
  // « Quel plat mettre en avant demain ? » : rien n'est encore vendu demain, donc les ventes récentes.
  const aVenir = !!d.periode && d.periode.entiere.from >= d.today;
  const p = aVenir ? lirePeriode("4 dernieres semaines", d.today)! : periodeDe(d, "plats");
  const m = await menuEngineering(d.ctx, d.ids, p.period);
  const nom = platDemande(d.texte);
  const famille = nom ? null : familleDeCarte(d.texte);
  const items = m.groups
    .flatMap((g) =>
      famille && correspond(g.label, famille)
        ? g.items
        : g.items.filter((i) => !famille || correspond(i.label, famille)),
    )
    .filter((i) => i.unitMargin && i.totalMargin && (!nom || correspond(i.label, nom)));
  const sansFiche = nom ? m.notAnalysed.filter((x) => correspond(x.label, nom)) : [];
  const pires = /moins|perd|retirer|supprimer|enlever/.test(d.texte);
  const tries = [...items].sort((a, b) =>
    pires ? a.unitMargin!.compare(b.unitMargin!) : b.totalMargin!.compare(a.totalMargin!),
  );
  const tete = tries[0];
  const nomQ = (c: string | null) => MENU_QUADRANTS.find((q) => q.code === c)?.label ?? "—";
  return blocChiffres("plats", d, p, {
    ...(nom ? { titre: `Marge : ${nom}` } : famille ? { titre: `Rentabilité des plats : ${famille}` } : {}),
    texte: nom
      ? tete
        ? `${tete.label} : ${formatEUR(tete.unitMargin!)} de marge par portion, ${formatEUR(tete.totalMargin!)} sur la période pour ${nb(tete.quantity)} vendus.`
        : sansFiche.length
          ? `« ${sansFiche[0]!.label} » est vendu, mais n'est pas relié à une fiche technique avec un coût : sa marge n'est pas connue.`
          : `Aucun plat vendu sur cette période ne porte le nom « ${nom} ».`
      : tete
        ? pires
          ? `${famille ? "Celui" : "Le plat"} qui laisse le moins de marge : ${tete.label}, ${formatEUR(tete.unitMargin!)} par portion.`
          : `${famille ? "Celui" : "Le plat"} qui rapporte le plus : ${tete.label}, ${formatEUR(tete.totalMargin!)} de marge sur la période.`
        : m.hasSales && famille
          ? `Je ne peux pas classer vos ${famille} : aucun produit vendu de cette famille n'est relié à une fiche technique avec un coût.`
          : m.hasSales
            ? "Aucun plat vendu n'est relié à une fiche technique avec un coût : je ne peux pas classer votre carte."
            : "Aucune vente par plat sur cette période.",
    chiffres: [],
    certitude: tete ? ((nom ? sansFiche : m.notAnalysed).length ? "partielle" : "sure") : "absente",
    sources: m.coverage.sources,
    ...(tete
      ? {
          tableau: {
            colonnes: ["Plat", "Vendus", "Marge par portion", "Marge totale", "Classement"],
            nombres: [1, 2, 3],
            lignes: tries
              .slice(0, LIGNES_MAX)
              .map((i) => [
                i.label,
                nb(i.quantity),
                formatEUR(i.unitMargin!),
                formatEUR(i.totalMargin!),
                nomQ(i.quadrant),
              ]),
            ...reste(tries.length, "plats"),
          },
        }
      : {}),
    aSavoir: [
      ...(aVenir ? ["Ce jour n'est pas encore vendu : j'ai pris vos ventes des 4 dernières semaines."] : []),
      "Marge sur le coût matière seulement : le temps de préparation et les salaires ne sont pas comptés.",
      ...(!nom && m.notAnalysed.length
        ? [
            `${pluriel(m.notAnalysed.length, "produit vendu sans fiche reliée", "produits vendus sans fiche reliée")} : non classés.`,
          ]
        : []),
    ],
    liens: [
      lienPeriode(d, "/menus", "Voir la carte", null),
      ...(m.notAnalysed.length ? [{ href: "/menus/correspondances", label: "Relier ventes et fiches" }] : []),
    ],
  });
};

/* ───────── Équipe ───────── */

/** « Qui travaille la semaine prochaine ? » : chaque jour avec ses personnes, et les jours sans horaire. */
async function equipeParJour(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const moment = momentDemande(d.texte);
  const jours = Array.from({ length: nbJours(p.entiere) }, (_, i) => addDaysIso(p.entiere.from, i));
  const tous = await Promise.all(
    jours.map(async (jour) => {
      const xs = (await whoWorks(d.ctx, d.ids, jour)).filter(
        (r) => !r.s.noShow && (!moment || travailleAu(moment, r.s.startTime, r.s.endTime)),
      );
      return {
        jour,
        noms: [
          ...new Map(
            xs
              .filter((r) => r.s.employeeId)
              .map((r) => [r.s.employeeId!, `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim()]),
          ),
        ],
        vides: xs.filter((r) => !r.s.employeeId).length,
      };
    }),
  );
  const personnes = new Set(tous.flatMap((x) => x.noms.map(([id]) => id))).size,
    vides = tous.reduce((n, x) => n + x.vides, 0),
    sans = tous.filter((x) => !x.noms.length && !x.vides).length;
  const rempli = personnes > 0 || vides > 0;
  return blocChiffres(
    "equipe_jour",
    d,
    { ...p, period: p.entiere, enCours: false },
    {
      texte: rempli
        ? `${pluriel(personnes, "personne prévue", "personnes prévues")}${moment ? ` (${moment})` : ""}${vides ? ` et ${pluriel(vides, "poste sans personne", "postes sans personne")}` : ""}, sur ${pluriel(jours.length, "jour")}.${sans ? ` ${pluriel(sans, "jour")} sans aucun horaire.` : ""}`
        : "Aucun horaire prévu dans le planning sur ces jours.",
      chiffres: [],
      certitude: "sure",
      sources: ["Planning"],
      ...(rempli
        ? {
            tableau: {
              colonnes: ["Jour", "Personnes"],
              lignes: tous.map((x) => [
                `${nomJour(x.jour)} ${frDate(x.jour)}`,
                [
                  ...x.noms.slice(0, 12).map(([, nom]) => nom),
                  ...(x.noms.length > 12 ? [`et ${x.noms.length - 12} autres`] : []),
                  ...(x.vides ? [`${x.vides} à pourvoir`] : []),
                ].join(", ") || "—",
              ]),
            },
          }
        : {}),
      aSavoir: moment ? [`Compté : au moins une heure de travail ${MOMENTS[moment].dit}.`] : [],
      liens: [lienSite(d, "/planning", "Voir le planning")],
    },
  );
}

/** Qui prend son service le premier, ou finit le dernier ; une fin après minuit passe après 23 h. */
function bord(
  rows: readonly { firstName: string | null; s: { startTime: string; endTime: string } }[],
  tot: boolean,
): string {
  const heure = (r: (typeof rows)[number]) =>
    tot ? r.s.startTime.slice(0, 5) : `${r.s.endTime <= r.s.startTime ? "1" : "0"}${r.s.endTime.slice(0, 5)}`;
  const tri = rows.map(heure).sort();
  const visee = tot ? tri[0] : tri.at(-1);
  if (!visee) return "";
  const noms = [...new Set(rows.filter((r) => heure(r) === visee).map((r) => r.firstName ?? ""))].filter(Boolean);
  return `${noms.join(", ").replace(/, ([^,]+)$/, " et $1")} ${tot ? (noms.length > 1 ? "commencent" : "commence") : noms.length > 1 ? "finissent" : "finit"} ${tot ? "en premier" : "en dernier"}, à ${visee.slice(-5)}. `;
}

/** « Qui commence à 11 h ? », « qui finit à minuit et demi ? » : le début ou la fin demandés, et l'heure écrite. */
function heureDemandee(texte: string): { debut: boolean; heure: string } | null {
  const m =
    /(?<= |^)(?:(commence|arrive|debute|embauche|prend)|(?:finit|finissent|termine|part|sort|debauche))\w* (?:\w+ ){0,2}a (\d{1,2}) ?h(?:eures?)?(?: ?(\d{2}))?(?= |$)/.exec(
      texte,
    );
  if (!m || Number(m[2]) > 24) return null;
  return { debut: !!m[1], heure: `${String(Number(m[2]) % 24).padStart(2, "0")}:${m[3] ?? "00"}` };
}

/** « Quel jour j'ai le plus de personnes au travail ? » : la moyenne du planning, sur les quatre dernières semaines finies. */
async function personnesParJour(d: Demande, moins: boolean): Promise<Bloc> {
  const lundi = addDaysIso(d.today, -rangJour(d.today));
  const period = { from: addDaysIso(lundi, -28), to: addDaysIso(lundi, -1) };
  const p: PeriodeLue = {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 4 dernières semaines finies",
    parDefaut: false,
  };
  const comptes = await Promise.all(
    Array.from({ length: 28 }, async (_, i) => {
      const rows = await whoWorks(d.ctx, d.ids, addDaysIso(period.from, i));
      return new Set(rows.flatMap((r) => (r.s.employeeId && !r.s.noShow ? [r.s.employeeId] : []))).size;
    }),
  );
  const tous = JOURS_FR.map((nom, rang) => {
    const total = comptes.filter((_, i) => i % 7 === rang).reduce((n, x) => n + x, 0);
    return { nom, moyenne: toDecimal(String(total)).div(4) };
  });
  // Un jour sans aucun horaire est fermé ou pas encore noté : il ne gagne pas « le moins de monde ».
  const sans = tous.filter((x) => x.moyenne.isZero());
  const jours = tous
    .filter((x) => !x.moyenne.isZero())
    .sort((a, b) => (moins ? a.moyenne.comparedTo(b.moyenne) : b.moyenne.comparedTo(a.moyenne)));
  const dit = (x: (typeof jours)[number]) => nb(x.moyenne.toDecimalPlaces(1).toString());
  const vide = !jours.length;
  const premiers = jours.filter((x) => x.moyenne.eq(jours[0]!.moyenne));
  return blocChiffres("equipe_jour", d, p, {
    titre: "Personnes au travail par jour de la semaine",
    texte: vide
      ? "Aucun horaire dans le planning de ces quatre semaines : je ne peux pas comparer les jours."
      : premiers.length === jours.length && jours.length > 1
        ? `Tous les jours travaillés se valent : ${dit(jours[0]!)} personnes en moyenne.`
        : `Vous avez le ${moins ? "moins" : "plus"} de personnes le ${premiers.map((x) => x.nom).join(", le ")} : ${dit(jours[0]!)} en moyenne au planning.`,
    points: sans.length && !vide ? [`Aucun horaire au planning le ${sans.map((x) => x.nom).join(", le ")}.`] : [],
    chiffres: [],
    certitude: vide ? "absente" : "sure",
    sources: ["Planning"],
    ...(vide
      ? {}
      : {
          tableau: {
            colonnes: ["Jour", "Personnes en moyenne"],
            nombres: [1],
            lignes: jours.map((x) => [x.nom, dit(x)]),
          },
        }),
    aSavoir: ["Compté : chaque personne du planning une fois par jour, sauf celles notées comme non venues."],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/** « Qui commence le plus tôt ? », « qui finit à 23 h ? » : les noms d'abord. */
function quiCommenceOuFinit(texte: string, pourvus: Awaited<ReturnType<typeof whoWorks>>) {
  const tot =
      /^(?:et )?qui (?:ouvre|fait l ouverture)(?= |$)|(?<= |^)(?:commence|arrive|ouvre|embauche)\w* (?:\w+ ){0,2}(?:tot|premiere?)(?= |$)/.test(
        texte,
      ),
    tard =
      /^(?:et )?qui (?:ferme|fait la fermeture)(?= |$)|(?<= |^)(?:finit|finissent|termine\w*|ferme|part|sort|debauche)\w* (?:\w+ ){0,2}(?:tard|derniere?)(?= |$)/.test(
        texte,
      );
  const precise = heureDemandee(texte);
  const aCetteHeure = precise
    ? [
        ...new Set(
          pourvus
            .filter((r) => (precise.debut ? r.s.startTime : r.s.endTime).slice(0, 5) === precise.heure)
            .map((r) => r.firstName ?? ""),
        ),
      ].filter(Boolean)
    : [];
  return precise
    ? `${aCetteHeure.length ? aCetteHeure.join(", ").replace(/, ([^,]+)$/, " et $1") : "Personne ne"} ${aCetteHeure.length > 1 ? (precise.debut ? "commencent" : "finissent") : precise.debut ? "commence" : "finit"} à ${precise.heure}. `
    : tot || tard
      ? bord(pourvus, tot)
      : "";
}

export const equipeJour: Reponseur = async (d) => {
  const extremeJour = /(?<= |^)quel jour en (grand|petit) nombre(?= |$)/.exec(d.texte);
  if (extremeJour) return personnesParJour(d, extremeJour[1] === "petit");
  const p = periodeDe(d, "equipe_jour");
  const n = nbJours(p.entiere);
  if (d.periode && n > 1 && n <= 14 && !lieuDemande(d.texte)) return equipeParJour(d, p);
  const debut = p.entiere.from <= d.today && p.entiere.to >= d.today ? d.today : p.entiere.from;
  // « Qui travaille le samedi ce mois-ci ? » : le prochain samedi de la période, et non le jour même.
  const rangs = d.periode && n > 14 ? joursPresents(d.texte)?.rangs : undefined;
  const jour =
    [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(debut, i)).find((j) => rangs?.includes(rangJour(j))) ?? debut;
  const tous = (await whoWorks(d.ctx, d.ids, jour)).filter((r) => !r.s.noShow);
  // « Samedi soir », « en cuisine » : seulement les horaires de ce moment et de cette équipe.
  const moment = momentDemande(d.texte),
    lieu = lieuDemande(d.texte);
  const equipeConnue = !!lieu && tous.some((r) => correspond(r.s.team, lieu));
  const rows = tous.filter(
    (r) =>
      (!moment || travailleAu(moment, r.s.startTime, r.s.endTime)) && (!equipeConnue || correspond(r.s.team, lieu)),
  );
  const filtre = [moment, equipeConnue ? lieu : null].filter((x) => x !== null).join(", ");
  const pourvus = rows.filter((r) => r.s.employeeId);
  const extreme = quiCommenceOuFinit(d.texte, pourvus);
  const personnes = new Set(pourvus.map((r) => r.s.employeeId)).size;
  const vides = rows.length - pourvus.length;
  const lue: PeriodeLue = {
    ...p,
    nature: "jour",
    period: { from: jour, to: jour },
    entiere: { from: jour, to: jour },
    enCours: false,
  };
  // « Qui travaille en janvier ? » : plus de deux semaines ne tiennent pas dans la réponse, elle le dit.
  const unSeul = d.periode && n > 14 ? `Je montre un seul jour à la fois : voici le ${frDate(jour)}. ` : "";
  const phrase = rows.length
    ? `${extreme}${pluriel(personnes, "personne prévue", "personnes prévues")}${filtre ? ` (${filtre})` : ""}${vides ? ` et ${pluriel(vides, "poste sans personne", "postes sans personne")}` : ""}.`
    : tous.length
      ? `Aucun horaire prévu (${filtre}). Sur toute la journée : ${pluriel(tous.length, "horaire")}.`
      : "Aucun horaire prévu ce jour-là dans le planning.";
  return blocChiffres("equipe_jour", d, lue, {
    texte: `${unSeul}${phrase}`,
    chiffres: [],
    certitude: unSeul || (lieu && !equipeConnue && tous.length) ? "partielle" : "sure",
    sources: ["Planning"],
    ...(rows.length
      ? {
          tableau: {
            colonnes: ["Équipe", "Personne", "Horaires", ...(d.ids.length > 1 ? ["Établissement"] : [])],
            lignes: rows
              .slice(0, 40)
              .map((r) => [
                r.s.team,
                r.s.employeeId ? `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() : "À pourvoir",
                `${r.s.startTime.slice(0, 5)} à ${r.s.endTime.slice(0, 5)}`,
                ...(d.ids.length > 1 ? [r.establishmentName] : []),
              ]),
            ...(rows.length > 40 ? { reste: `${rows.length - 40} autres horaires.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(moment ? [`Compté : au moins une heure de travail ${MOMENTS[moment].dit}.`] : []),
      ...(lieu && !equipeConnue && tous.length
        ? [`Aucune équipe du planning ne s'appelle « ${lieu} » : je montre toutes les équipes.`]
        : []),
      ...(p.entiere.from !== p.entiere.to && !unSeul
        ? [`Je montre une journée à la fois : ${nomJour(jour)} ${frDate(jour)}.`]
        : []),
    ],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

export const absences: Reponseur = async (d) => {
  const personne = await absencesDe(d);
  if (personne) return personne;
  // « Qui est en congé ? » se demande pour aujourd'hui ; « qui est en congé en août » garde son mois.
  const present =
    /^(?:qui|combien de (?:gens|personnes|salaries)) (?:est|sont) (?:absente?s?|malades?|en (?:conges?|vacances|arret))$/;
  const p = !d.periode && present.test(d.texte) ? lirePeriode("aujourd hui", d.today)! : periodeDe(d, "absences");
  const mois = p.entiere.from.slice(0, 7);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, r: await absencesOfPeriod(d.ctx, s.id, p.entiere) })));
  // Le motif d'une absence (maladie, accident) est une donnée de santé : réservé au droit « données sensibles ».
  const motif = seesAbsenceReason(d.ctx);
  const vise = motifAbsence(d.texte);
  if (vise && !motif)
    return blocChiffres("absences", d, p, {
      titre: `Absences : ${vise.dit}`,
      texte: "Votre compte ne voit pas le motif des absences : c'est une donnée personnelle.",
      chiffres: [],
      certitude: "absente",
      liens: [{ href: `/rh/absences?mois=${mois}`, label: "Voir les absences" }],
    });
  const demies = (l: { total: number; byKind: Record<string, number> }) =>
    vise ? vise.codes.reduce((n, c) => n + (l.byKind[c] ?? 0), 0) : l.total;
  const lignes = tous.flatMap(({ s, r }) =>
    r.lines
      .filter((l) => demies(l) > 0)
      .map((l) => [
        avecSite(d, s.name, l.name),
        `${nb(new D(demies(l)).div(2))} j`,
        motif
          ? Object.keys(l.byKind)
              .filter((k) => !vise || vise.codes.includes(k))
              .map(absenceLabel)
              .join(", ")
          : "Absence",
      ]),
  );
  const jours = new D(tous.reduce((n, x) => n + x.r.lines.reduce((m, l) => m + demies(l), 0), 0)).div(2);
  const enAttente = tous.flatMap(({ s, r }) => r.pending.map((x) => ({ s, ...x })));
  const demandes = enAttente.length;
  if (demandeCongesEnAttente(d.texte))
    return blocChiffres("absences", d, null, {
      titre: "Demandes d'absence",
      texte: demandes
        ? `${pluriel(demandes, "demande attend", "demandes attendent")} votre réponse.`
        : "Aucune demande n'attend votre réponse.",
      chiffres: [],
      certitude: "sure",
      sources: ["RH › absences et demandes"],
      ...(demandes
        ? {
            tableau: {
              colonnes: ["Personne", "Du", "Au", "Motif"],
              lignes: enAttente
                .slice(0, 20)
                .map((x) => [
                  avecSite(d, x.s.name, x.name),
                  frDate(x.startDate),
                  frDate(x.endDate),
                  motif ? absenceLabel(x.kind) : "Absence",
                ]),
              ...(demandes > 20 ? { reste: `${demandes - 20} autres demandes.` } : {}),
            },
          }
        : {}),
      aSavoir: nonLus(d),
      liens: [{ href: "/equipe/demandes", label: demandes ? "Répondre aux demandes" : "Voir les demandes" }],
    });
  // La période entière, jours à venir compris : une absence prévue vendredi compte dans « cette semaine ».
  const lue: PeriodeLue = { ...p, period: p.entiere, enCours: false, parDefaut: false };
  const unJour = p.entiere.from === p.entiere.to;
  return blocChiffres("absences", d, lue, {
    ...(vise ? { titre: `Absences : ${vise.dit}` } : {}),
    texte: vise
      ? lignes.length
        ? `${nb(jours)} ${jours.gte(2) ? "jours" : "jour"} (${vise.dit}), ${pluriel(lignes.length, "personne")}.`
        : `Aucune absence de ce motif (${vise.dit}) sur cette période.`
      : lignes.length
        ? `${pluriel(lignes.length, "personne absente", "personnes absentes")} ${unJour ? `le ${frDate(p.entiere.from)}` : "au moins une demi-journée sur la période"}.`
        : `Aucune absence notée ${unJour ? `le ${frDate(p.entiere.from)}` : "sur cette période"}.`,
    points: demandes
      ? [`${pluriel(demandes, "demande d'absence attend", "demandes d'absence attendent")} votre réponse.`]
      : [],
    chiffres: [],
    certitude: "sure",
    sources: ["RH › absences et demandes"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Personne", "Durée", "Motif"],
            nombres: [1],
            lignes: lignes.slice(0, 20),
            ...(lignes.length > 20 ? { reste: `${lignes.length - 20} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [
      { href: `/rh/absences?mois=${mois}`, label: "Voir les absences" },
      ...(demandes ? [{ href: "/equipe/demandes", label: "Répondre aux demandes" }] : []),
    ],
  });
};

const texteProposition = (proposes: number, vides: number, suite: boolean) =>
  proposes
    ? `Je propose ${pluriel(proposes, "horaire")}${vides ? `, dont ${pluriel(vides, "poste sans personne disponible", "postes sans personne disponible")}` : ""}. Rien n'est ajouté au planning sans votre accord.`
    : suite
      ? "Je n'ai pas d'horaire à ajouter."
      : "Je n'ai aucun horaire à proposer : la semaine est déjà couverte, ou l'historique est trop court.";
export const planningPropose: Reponseur = async (d) => {
  const p = d.periode ?? lirePeriode("semaine prochaine", d.today)!;
  const jour = p.entiere.from;
  const sites = d.sites.slice(0, 3);
  const props = await Promise.all(sites.map(async (s) => ({ s, r: await autoPlanningProposal(d.ctx, s.id, jour) })));
  const semaine = weekOf(jour);
  const lue: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "",
    parDefaut: false,
  };
  const un = p.nature === "jour" ? jour : null;
  const ventesVisibles = hasPermission(d.ctx, "finance.view");
  const lignes = props.flatMap(({ s, r }) =>
    r.days
      .filter((x) => !un || x.date === un)
      .map((x) => [
        avecSite(d, s.name, `${nomJour(x.date)} ${frDate(x.date).slice(0, 5)}`),
        ...(ventesVisibles
          ? [x.closed ? "Fermé" : x.forecastHt ? formatEUR(Money.of(x.forecastHt)) : "Donnée manquante"]
          : []),
        x.neededMinutes === null ? "—" : heures(x.neededMinutes),
        heures(x.existingMinutes),
        heures(x.proposedMinutes),
      ]),
  );
  const proposes = props.reduce((n, x) => n + x.r.shifts.filter((h) => !un || h.date === un).length, 0);
  const vides = props.reduce((n, x) => n + x.r.shifts.filter((h) => (!un || h.date === un) && !h.employeeId).length, 0);
  // « Il y aura assez de monde samedi ? » : oui ou non d'abord, heures prévues face aux heures utiles.
  const visees = props.flatMap(({ r }) => r.days.filter((x) => (!un || x.date === un) && !x.closed));
  const utiles = visees.reduce((n, x) => n + (x.neededMinutes ?? 0), 0),
    prevues = visees.reduce((n, x) => n + x.existingMinutes, 0);
  // « Il manque quelqu'un ce soir ? », « on est trop ? » : « oui » n'y veut pas dire « assez ». Lu tel qu'il est écrit.
  const dit = `${d.texte} ${d.ecrit}`;
  const sens = /(?<= |^)(?:manqu\w*|sous effectif)(?= |$)/.test(dit)
    ? "manque"
    : /(?<= |^)trop(?= |$)(?! peu)/.test(dit)
      ? "trop"
      : /(?<= |^)(?:assez|suffi\w*)(?= |$)/.test(dit)
        ? "assez"
        : null;
  // « Pas assez de monde en cuisine » : les heures utiles ne sont pas connues par poste (C15-1069).
  const poste = sens
    ? (/(?<= |^)(?:en|au|a la) (cuisine|salle|bar|plonge|caisse)(?= |$)/.exec(dit)?.[1] ?? null)
    : null;
  const large = prevues > utiles * 1.15;
  const compte = `${heures(prevues)} prévues pour ${heures(utiles)} utiles. `;
  const verdict =
    !utiles || visees.some((x) => x.neededMinutes === null)
      ? ""
      : sens === "manque"
        ? `${prevues >= utiles ? "Non, il ne manque personne" : "Oui"} : ${compte}`
        : sens === "trop"
          ? `${large ? "Oui" : "Non"} : ${compte}`
          : sens === "assez"
            ? `${/(?<= |^)pas assez(?= |$)/.test(dit) ? (prevues >= utiles ? "D'après les ventes prévues, les heures suffisent" : "En effet, il en manque") : prevues >= utiles ? (large ? "Oui, et même plus que d'habitude" : "Oui") : "Non"} : ${compte}`
            : // « Combien de monde il me faut samedi ? » : les heures utiles de ce jour.
              un
              ? `Il faut environ ${heures(utiles)} de travail ce jour-là, et ${heures(prevues)} sont déjà prévues. `
              : "";
  return blocChiffres("planning_propose", d, un ? p : lue, {
    texte: `${p.entiere.to > addDaysIso(jour, 13) ? `Je regarde une semaine à la fois, du ${frDate(semaine.from)} au ${frDate(semaine.to)}. ` : ""}${poste ? `Je compte toute l'équipe ensemble, je ne sais pas juger « ${poste} » à part. ` : ""}${verdict}${texteProposition(proposes, vides, verdict !== "")}`,
    ...(verdict && sens ? { titre: "Assez de monde ?" } : {}),
    chiffres: [],
    certitude: proposes || verdict ? "partielle" : "absente",
    sources: [
      "Planning des dernières semaines",
      "Prévision de ventes ou budget du jour",
      "Contrats et indisponibilités",
    ],
    tableau: {
      colonnes: ["Jour", ...(ventesVisibles ? ["CA prévu HT"] : []), "Heures utiles", "Déjà prévues", "Proposées"],
      nombres: ventesVisibles ? [1, 2, 3, 4] : [1, 2, 3],
      lignes,
    },
    aSavoir: [
      ...(poste ? ["Pour un seul poste, ouvrez le planning du jour : il montre qui est prévu à chaque poste."] : []),
      ...[...new Set(props.flatMap((x) => x.r.warnings))].slice(0, 3),
      ...(d.sites.length > sites.length
        ? ["Je prépare 3 établissements à la fois : précisez un nom pour les autres."]
        : []),
    ],
    liens: sites.map((s) => ({
      href: `/planning/proposition?e=${s.id}&semaine=${semaine.from}`,
      label: sites.length > 1 ? `Voir la proposition, ${s.name}` : "Voir et valider la proposition",
    })),
  });
};

/* ───────── Hygiène, avis, documents, à faire ───────── */

/** « Est-ce que tous les frigos ont été relevés ? » : seuls les relevés de température comptent. */
const RELEVES = /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|chambres? froides?|temperatures?)(?= |$)/;

const sansTemperatures = (d: Demande) =>
  /temperature|frigo|chambre|congelateur/.test(d.texte)
    ? ["Je compte les contrôles, je ne lis pas les températures relevées : elles sont dans la page HACCP."]
    : [];

export const haccp: Reponseur = async (d) => {
  // Une période passée : le bilan des contrôles. Sinon : ce qui reste à faire aujourd'hui.
  if (
    d.periode &&
    d.periode.entiere.from < d.today &&
    !(d.periode.nature === "jour" && d.periode.entiere.from === d.today)
  )
    return /(?<= |^)(?:oubli\w*|manqu\w*|pas (?:ete )?(?:faits?|faites?)|non faits?|rates?)(?= |$)/.test(d.texte)
      ? haccpOublis(d, d.periode)
      : haccpBilan(d, d.periode);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, r: await haccpNow(d.ctx, s.id, d.now) })));
  const ouverts = tous.filter((x) => x.r.open);
  const releves = RELEVES.test(d.texte);
  const taches = ouverts.flatMap(({ s, r }) =>
    r.tasks.filter((t) => !releves || t.kind === "releve").map((t) => ({ s, t })),
  );
  // Aucun frigo suivi : « rien ne reste à faire » laisserait croire que tout est relevé (C01-429).
  const sansAppareil =
    releves &&
    !taches.length &&
    !(await Promise.all(ouverts.map(({ s }) => todayRound(d.ctx, s.id, d.now)))).some((x) => x.length);
  // Une tournée de 8 frigos compte 8 contrôles, comme sur l'accueil et le HACCP du jour : la réponse disait « 18 contrôles »
  // pour 18 tâches, quand la page en annonçait 10 rien qu'en retard (C01-474).
  const enTout = controlsIn(taches.map((x) => x.t));
  const retard = controlsIn(taches.flatMap(({ t }) => (t.state === "en_retard" ? [t] : [])));
  const faits = releves ? 0 : tous.reduce((n, x) => n + x.r.doneToday, 0);
  return blocChiffres("haccp", d, null, {
    titre: releves ? "Relevés de température aujourd'hui" : "HACCP aujourd'hui",
    texte: !ouverts.length
      ? "Établissement fermé aujourd'hui : rien à faire en HACCP."
      : taches.length
        ? `${releves ? pluriel(enTout, "relevé de température", "relevés de température") : pluriel(enTout, "contrôle")} encore à faire${retard ? `, dont ${retard} en retard` : ", aucun en retard"}.`
        : sansAppareil
          ? "Aucun appareil n'est suivi en température dans ALTAIR."
          : releves
            ? "Aucun relevé de température ne reste à faire pour le moment."
            : faits
              ? "Tous les contrôles prévus jusqu'ici sont faits."
              : "Aucun contrôle n'est prévu pour le moment.",
    points: [
      ...(enTout > taches.length
        ? [`Regroupés en ${pluriel(taches.length, "tâche")}, comme dans « HACCP du jour ».`]
        : []),
      ...(faits ? [`${pluriel(faits, "contrôle fait", "contrôles faits")} aujourd'hui.`] : []),
    ],
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › contrôles du jour"],
    ...(taches.length
      ? {
          tableau: {
            colonnes: ["Contrôle", "Avant", "État"],
            lignes: taches
              .slice(0, LIGNES_MAX)
              .map(({ s, t }) => [
                avecSite(d, s.name, t.title),
                t.dueBy ?? "—",
                t.state === "en_retard" ? "En retard" : "À faire",
              ]),
            ...reste(taches.length, "tâches"),
          },
        }
      : {}),
    aSavoir: [...sansTemperatures(d), ...nonLus(d)],
    liens: [lienSite(d, "/haccp", "Ouvrir HACCP")],
  });
};

/** « Quels contrôles ont été oubliés hier ? » : fait face à attendu, jour par jour, comme la page Suivi. */
export async function haccpOublis(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const jours = Math.min(nbJours(p.period), 31);
  // « Quels jours on a oublié les relevés ? » : ce registre seulement (C01-432).
  const seul = /(?<= |^)(?:releves?|temperatures?|frigos?)(?= |$)/.test(d.texte)
    ? "temperatures"
    : /(?<= |^)nettoyages?(?= |$)/.test(d.texte)
      ? "nettoyage"
      : null;
  // Un lundi, « cette semaine » ne contient qu'aujourd'hui : la grille remontait sept jours et donnait les oublis de la
  // semaine d'avant (C01-508). La journée en cours n'est pas un oubli : on dit ce qu'il reste à faire.
  if (p.period.from >= d.today)
    return haccp({ ...d, periode: null, texte: seul === "temperatures" ? "temperatures" : d.texte });
  const grilles = await Promise.all(
    lus(d).map(async (s) => ({
      s,
      g: await haccpDailyGrid(d.ctx, s.id, { days: jours, endDay: p.period.to, now: d.now }),
    })),
  );
  if (seul) for (const { g } of grilles) g.rows = g.rows.filter((r) => r.module === seul);
  const lignes = grilles.flatMap(({ s, g }) =>
    g.rows.flatMap((r) =>
      r.cells.flatMap((c, i) => {
        const j = g.days[i]!;
        const manque = j.open && c.expected ? c.expected - c.done : 0;
        return manque > 0 ? [{ s, jour: j.day, label: r.label, c, manque }] : [];
      }),
    ),
  );
  const attendu = grilles.some(({ g }) => g.rows.some((r) => r.cells.some((c, i) => g.days[i]!.open && c.expected)));
  const total = lignes.reduce((n, l) => n + l.manque, 0);
  return blocChiffres("haccp", d, p, {
    titre: "Contrôles HACCP oubliés",
    texte: total
      ? `${pluriel(total, "contrôle attendu n'a pas été fait", "contrôles attendus n'ont pas été faits")}.`
      : attendu
        ? "Aucun oubli : tout ce qui était attendu a été fait."
        : "Aucun contrôle n'était attendu sur ces jours, ou l'établissement était fermé.",
    chiffres: [],
    certitude: attendu ? "sure" : "absente",
    sources: ["HACCP › registres et réglages"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Jour", "Contrôle", "Faits", "Attendus"],
            nombres: [2, 3],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map((l) => [
                `${nomJour(l.jour)} ${frDate(l.jour).slice(0, 5)}`,
                avecSite(d, l.s.name, l.label),
                String(l.c.done),
                String(l.c.expected),
              ]),
            ...reste(lignes.length, "lignes"),
          },
        }
      : {}),
    aSavoir: [
      ...(p.enCours ? ["Je m'arrête à hier : la journée d'aujourd'hui n'est pas finie."] : []),
      ...(nbJours(p.period) > 31 ? ["Je lis les 31 derniers jours de la période."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/historique", "Voir l'historique")],
  });
}

export async function haccpBilan(d: Demande, lue: PeriodeLue): Promise<Bloc> {
  // « Ce mois-ci » s'arrête à hier pour les ventes, pas encore reçues. Un contrôle noté ce matin compte déjà (C01-420).
  const p = {
    ...lue,
    period: { from: lue.entiere.from, to: lue.entiere.to < d.today ? lue.entiere.to : d.today },
    enCours: false,
  };
  // `haccpPeriodSummary` ne vérifie ni le droit ni l'établissement : contrôlés ici.
  assertPermission(d.ctx, "haccp.view");
  await Promise.all(lus(d).map((s) => requireEstablishment(d.ctx, s.id)));
  const tous = await Promise.all(lus(d).map((s) => haccpPeriodSummary(d.ctx.organizationId, s.id, p.period)));
  const par = new Map<string, { total: number; ecarts: number | null }>();
  for (const r of tous)
    for (const c of [...r.counts, ...r.suivis]) {
      const x = par.get(c.label) ?? { total: 0, ecarts: null };
      par.set(c.label, {
        total: x.total + c.total,
        ecarts: c.nonConform === null ? x.ecarts : (x.ecarts ?? 0) + c.nonConform,
      });
    }
  const total = [...par.values()].reduce((n, x) => n + x.total, 0),
    ecarts = [...par.values()].reduce((n, x) => n + (x.ecarts ?? 0), 0),
    ouvertes = tous.reduce((n, r) => n + r.corrective.open, 0);
  // Le taux ne porte que sur les registres jugés, et s'arrondit vers le bas : jamais 100 % avec un écart (C01-453).
  const juges = [...par.values()].reduce((n, x) => n + (x.ecarts === null ? 0 : x.total), 0);
  const taux = juges
    ? toDecimal(juges - ecarts)
        .div(juges)
        .times(100)
        .toDecimalPlaces(1, D.ROUND_DOWN)
    : null;
  const part = taux ? `${taux.toString().replace(".", ",")} % des contrôles jugés sont conformes` : null;
  const tauxDemande = part && /(?<= |^)taux(?= |$)/.test(d.texte);
  return blocChiffres("haccp", d, p, {
    titre: "Bilan HACCP",
    texte: total
      ? `${tauxDemande ? `${part} : ` : ""}${pluriel(total, "contrôle enregistré", "contrôles enregistrés")}, ${ecarts ? pluriel(ecarts, "écart") : "aucun écart"}.`
      : "Aucun contrôle enregistré sur cette période.",
    points: [
      ...(part && !tauxDemande ? [`${part}.`] : []),
      ...(ouvertes
        ? [`${pluriel(ouvertes, "action corrective reste ouverte", "actions correctives restent ouvertes")}.`]
        : []),
    ],
    chiffres: [],
    certitude: total ? "sure" : "absente",
    sources: ["HACCP › registres"],
    ...(total
      ? {
          tableau: {
            colonnes: ["Registre", "Contrôles", "Écarts"],
            nombres: [1, 2],
            lignes: [...par]
              .filter(([, x]) => x.total)
              .map(([l, x]) => [l, String(x.total), x.ecarts === null ? "—" : String(x.ecarts)]),
          },
        }
      : {}),
    aSavoir: [...sansTemperatures(d), ...nonLus(d)],
    liens: [lienSite(d, "/haccp/historique", "Voir l'historique")],
  });
}

/** « Quels avis parlent du bruit ? » : les avis dont le texte contient ce mot. */
async function avisQuiParlent(d: Demande, mot: string): Promise<Bloc> {
  assertPermission(d.ctx, "reviews.view");
  const V = schema.reviews;
  // « Bruit » se lit aussi dans « bruyant » : les quatre premières lettres d'un mot long suffisent.
  const racine = mot.length > 5 ? mot.slice(0, -2) : mot.replace(/[sx]$/, "");
  // Tous les avis, par paquets (C12-118) : au-delà de 3 000, les plus anciens n'étaient pas lus et la réponse disait « aucun ».
  const PAQUET = 2000;
  const souffle = souffleur();
  const cites: { note: number; texte: string | null; le: string }[] = [];
  let nbLus = 0;
  for (let debut = 0; ; debut += PAQUET) {
    const paquet = await db
      .select({ note: V.rating, texte: V.text, le: V.reviewedOn })
      .from(V)
      .where(
        and(
          eq(V.organizationId, d.ctx.organizationId),
          inArray(V.establishmentId, d.ids),
          sql`coalesce(${V.text}, '') <> ''`,
          ...(d.periode ? [between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to)] : []),
        ),
      )
      .orderBy(desc(V.reviewedOn), V.id)
      .limit(PAQUET)
      .offset(debut);
    nbLus += paquet.length;
    for (const x of paquet) {
      await souffle();
      if (
        normaliser(x.texte!)
          .split(" ")
          .some((w) => w.startsWith(racine))
      )
        cites.push(x);
    }
    if (paquet.length < PAQUET) break;
  }
  return blocChiffres("avis", d, null, {
    titre: `Avis qui parlent de « ${mot} »`,
    texte: cites.length
      ? `${pluriel(cites.length, "avis contient", "avis contiennent")} ce mot, sur ${nbLus} avec un texte.`
      : `Aucun avis ne contient le mot « ${mot} », sur ${nbLus} avec un texte.`,
    chiffres: [],
    certitude: "partielle",
    sources: ["Avis reçus dans Réputation"],
    ...(cites.length
      ? {
          tableau: {
            colonnes: ["Note", "Date", "Avis"],
            lignes: cites.slice(0, 5).map((x) => {
              const t = x.texte!.replace(/\s+/g, " ").trim();
              return [`${x.note} sur 5`, frDate(x.le), t.length > 220 ? `${t.slice(0, 219).trimEnd()}…` : t];
            }),
            ...(cites.length > 5 ? { reste: `${pluriel(cites.length - 5, "autre avis", "autres avis")}.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Je cherche ce mot exact : un avis qui dit la même chose autrement n'est pas compté."],
    liens: [{ href: "/reputation", label: "Voir les avis" }],
  });
}

const note = (v: { toString(): string } | null) =>
  v === null ? "donnée manquante" : `${String(v).replace(".", ",")} sur 5`;

/** « Mes avis sont meilleurs qu'avant ? » : les 90 derniers jours face aux 90 d'avant, avant la note générale (C15-962). */
const noteQuiBouge = (dit: string) =>
  /(?<= |^)(?:meilleure?s?|mieux|pires?|moins bone?s?|moins bonnes?|evolu\w*|progress\w*|amelior\w*|degrad\w*|baiss\w*|monte\w*|augment\w*)(?= |$)/.test(
    normaliser(dit),
  );

function tendanceDesAvis(s: Awaited<ReturnType<typeof listReviews>>["stats"]) {
  return s.average90 === null
    ? "Aucun avis ces 90 derniers jours : je ne peux pas dire si votre note change. "
    : s.averagePrevious90 === null
      ? `Je ne peux pas comparer : aucun avis entre 91 et 180 jours. Ces 90 derniers jours : ${note(s.average90)}. `
      : `${{ "1": "Oui, en hausse", "0": "Note stable", "-1": "En baisse" }[String(Math.sign(toDecimal(String(s.average90)).comparedTo(toDecimal(String(s.averagePrevious90))))) as "0"]} : ${note(s.average90)} ces 90 derniers jours, contre ${note(s.averagePrevious90)} les 90 jours d'avant. `;
}

/** « Combien d'avis négatifs » : le nombre demandé d'abord. */
function avisComptes(texte: string, s: Awaited<ReturnType<typeof listReviews>>["stats"]) {
  // « À 1 ou 2 étoiles » : les mauvais avis ; « à 4 ou 5 étoiles » : les bons.
  const deuxNotes = /(?<= |^)([1-5]) (?:ou|et|a) ([1-5]) etoiles?(?= |$)/.exec(texte)?.slice(1, 3).join("");
  const etoiles = deuxNotes ? undefined : /(?<= |^)([1-5]) etoiles?(?= |$)/.exec(texte)?.[1];
  const sens =
    deuxNotes === "12" || /negati|mauvais|mecontent/.test(texte)
      ? "mauvais"
      : deuxNotes === "45" || /positi|bons? avis/.test(texte)
        ? "bons"
        : null;
  const nombre = s.distribution
    .filter((x) => (etoiles ? x.stars === Number(etoiles) : sens === "mauvais" ? x.stars <= 2 : x.stars >= 4))
    .reduce((n, x) => n + x.count, 0);
  const compte = etoiles
    ? `${nombre} avis à ${pluriel(Number(etoiles), "étoile")} sur ${s.count} reçus. `
    : sens
      ? `${pluriel(nombre, sens === "mauvais" ? "mauvais avis" : "bon avis", sens === "mauvais" ? "mauvais avis" : "bons avis")} (${sens === "mauvais" ? "1 ou 2 étoiles" : "4 ou 5 étoiles"}) sur ${s.count} reçus. `
      : "";
  return { etoiles, sens, nombre, compte } as const;
}

/** « Combien d'avis cette semaine » : ceux de la période, avant la note générale. */
function avisDeLaPeriode(
  recus: { n: number; moyenne: string | null; mauvais: number; bons: number; note: number },
  dit: string,
  sens: "mauvais" | "bons" | null,
  etoiles: string | undefined,
) {
  return `${recus.n ? pluriel(recus.n, "avis reçu", "avis reçus") : "Aucun avis reçu"} (${dit})${sens && recus.n ? `, dont ${pluriel(recus[sens], sens === "mauvais" ? "mauvais" : "bon", sens === "mauvais" ? "mauvais" : "bons")}` : etoiles && recus.n ? `, dont ${recus.note} à ${pluriel(Number(etoiles), "étoile")}` : ""}${recus.moyenne ? `. Leur moyenne : ${note(recus.moyenne)}` : ""}. Depuis le début : `;
}

export const avis: Reponseur = async (d) => {
  const mot = motDansAvis(d.texte);
  if (mot) return avisQuiParlent(d, mot);
  const r = await listReviews(d.ctx, { selection: d.sites.length === 1 ? d.sites[0]!.id : "all" }, d.today);
  const s = r.stats;
  const critiques = r.themes.themes.filter((t) => t.negative > 0).slice(0, 3),
    points = r.themes.themes
      .filter((t) => t.positive > t.negative)
      .sort((a, b) => b.positive - a.positive)
      .slice(0, 3);
  const { etoiles, sens, nombre, compte } = avisComptes(d.texte, s);
  // « Combien d'avis cette semaine » : ceux de la période, avant la note générale.
  const V = schema.reviews;
  const cites = avisDemandes(d.texte);
  const textes = cites
    ? await db
        .select({ note: V.rating, texte: V.text, le: V.reviewedOn, source: V.source })
        .from(V)
        .where(
          and(
            eq(V.organizationId, d.ctx.organizationId),
            inArray(V.establishmentId, d.ids),
            ...(d.periode ? [between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to)] : []),
            ...(cites === "dernier_mauvais" ? [lte(V.rating, 2)] : []),
          ),
        )
        .orderBy(
          ...(cites === "meilleur" ? [desc(V.rating)] : cites === "pire" ? [asc(V.rating)] : []),
          // À note égale, l'avis le plus récent qui dit quelque chose passe avant une note sans texte.
          ...(cites.startsWith("dernier") ? [] : [sql`(coalesce(${V.text}, '') = '')`]),
          desc(V.reviewedOn),
        )
        .limit(cites === "derniers" ? 5 : 3)
    : [];
  const [recus] = d.periode
    ? await db
        .select({
          n: sql<number>`count(*)::int`,
          moyenne: sql<string | null>`round(avg(${V.rating}), 1)::text`,
          mauvais: sql<number>`count(*) filter (where ${V.rating} <= 2)::int`,
          bons: sql<number>`count(*) filter (where ${V.rating} >= 4)::int`,
          note: sql<number>`count(*) filter (where ${V.rating} = ${Number(etoiles ?? 0)})::int`,
        })
        .from(V)
        .where(
          and(
            eq(V.organizationId, d.ctx.organizationId),
            inArray(V.establishmentId, d.ids),
            between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to),
          ),
        )
    : [];
  const surPeriode = recus ? avisDeLaPeriode(recus, d.periode!.dit, sens, etoiles) : "";
  const compare = !cites && !d.periode && noteQuiBouge(`${d.ecrit} ${d.texte}`);
  const tendance = compare ? tendanceDesAvis(s) : "";
  const vide = d.periode ? "Aucun avis sur cette période. " : "";
  const tete =
    cites && textes[0]
      ? `${{ meilleur: "Le meilleur avis", pire: "Le plus mauvais avis", derniers: "Le dernier avis", dernier_mauvais: "Le dernier mauvais avis" }[cites]} : ${textes[0].note} sur 5, le ${frDate(textes[0].le)}. `
      : cites
        ? vide
        : "";
  return blocChiffres("avis", d, null, {
    ...(textes.length
      ? {
          tableau: {
            colonnes: ["Note", "Date", "Avis"],
            lignes: textes.map((x) => {
              const t = (x.texte ?? "").replace(/\s+/g, " ").trim();
              return [
                `${x.note} sur 5`,
                frDate(x.le),
                !t ? "Note sans texte" : t.length > 220 ? `${t.slice(0, 219).trimEnd()}…` : t,
              ];
            }),
          },
        }
      : {}),
    texte: s.count
      ? `${tete}${tendance}${surPeriode}${compte}${note(s.average)} en moyenne sur ${pluriel(s.count, "avis", "avis")}. ${s.unanswered ? `${pluriel(s.unanswered, "avis attend", "avis attendent")} une réponse.` : s.replied < s.count ? "Aucun n'attend de réponse." : "Tous ont une réponse."}`
      : "Aucun avis n'est encore dans ALTAIR.",
    points: s.count
      ? [
          s.count90
            ? `Ces 90 derniers jours : ${note(s.average90)}, ${s.averagePrevious90 === null ? "aucun avis" : `contre ${note(s.averagePrevious90)}`} les 90 jours d'avant.`
            : null,
          points.length ? `Cités dans les bons avis : ${points.map((t) => minuscule(t.label)).join(", ")}.` : null,
          critiques.length
            ? `Cités dans les mauvais avis : ${critiques.map((t) => minuscule(t.label)).join(", ")}.`
            : sens === "mauvais" && nombre
              ? "Je n'ai reconnu aucun sujet dans les mauvais avis : lisez leur texte dans Réputation."
              : null,
        ].filter((x) => x !== null)
      : [],
    chiffres: [],
    certitude: s.count
      ? compare && (s.average90 === null || s.averagePrevious90 === null)
        ? "partielle"
        : "sure"
      : "absente",
    sources: ["Avis reçus dans Réputation"],
    aSavoir: critiques.length ? ["Thèmes repérés par mots-clés dans le texte des avis."] : [],
    liens: [
      s.unanswered
        ? { href: "/reputation?f=a_repondre", label: "Répondre aux avis" }
        : { href: "/reputation", label: "Voir les avis" },
    ],
  });
};

/** « Quels documents sont à renouveler ? » : les échéances, et non les pièces qui manquent au dossier de contrôle. */
async function echeances(d: Demande): Promise<Bloc> {
  const tous = await Promise.all(
    lus(d).map(async (s) => ({ s, r: await listDocuments(d.ctx, { selection: s.id }, d.today) })),
  );
  // « Mon assurance expire quand ? » : sa date à elle, même lointaine.
  const nomme = DOCUMENT_NOMME.exec(d.texte)?.[1];
  if (nomme) {
    const dit = ACCENTS[nomme] ?? nomme;
    const siens = tous
      .flatMap(({ s, r }) => r.rows.map((x) => ({ s, x })))
      .filter(({ x }) => correspond(x.title, nomme))
      .sort((a, b) => (a.x.expiresOn ?? "9").localeCompare(b.x.expiresOn ?? "9"));
    const date = siens.find(({ x }) => x.expiresOn);
    return blocChiffres("documents", d, null, {
      titre: `Échéance : ${dit}`,
      texte: date
        ? `${date.x.title} : ${date.x.due.state === "expired" ? "échu depuis le" : "valable jusqu'au"} ${frDate(date.x.expiresOn!)}.`
        : siens.length
          ? `${siens[0]!.x.title} est enregistré, mais sans date d'échéance.`
          : `Aucun document « ${dit} » n'est enregistré : je ne connais pas sa date.`,
      chiffres: [],
      certitude: date ? "sure" : "absente",
      sources: ["Administratif › Documents, dates d'échéance"],
      ...(siens.length > 1
        ? {
            tableau: {
              colonnes: ["Document", "Échéance"],
              lignes: siens
                .slice(0, LIGNES_MAX)
                .map(({ s, x }) => [avecSite(d, s.name, x.title), x.expiresOn ? frDate(x.expiresOn) : "—"]),
            },
          }
        : {}),
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/administratif/documents", "Ouvrir Documents")],
    });
  }
  const xs = tous
    .flatMap(({ s, r }) => r.rows.map((x) => ({ s, x })))
    .filter(({ x }) => x.due.state === "expired" || x.due.state === "soon")
    .sort((a, b) => (a.x.expiresOn ?? "").localeCompare(b.x.expiresOn ?? ""));
  const echus = xs.filter(({ x }) => x.due.state === "expired").length,
    total = tous.reduce((n, { r }) => n + r.rows.length, 0),
    dates = tous.reduce((n, { r }) => n + r.rows.filter((x) => x.expiresOn).length, 0);
  return blocChiffres("documents", d, null, {
    titre: "Documents à renouveler",
    texte: xs.length
      ? `${pluriel(xs.length, "document")} à renouveler${echus ? `, dont ${echus} déjà ${echus > 1 ? "échus" : "échu"}` : ""}. Le plus pressé : ${xs[0]!.x.title}, ${echus ? "échu depuis le" : "avant le"} ${frDate(xs[0]!.x.expiresOn!)}.`
      : total
        ? "Aucun document enregistré n'arrive à échéance."
        : "Aucun document n'est enregistré : je ne connais aucune échéance.",
    chiffres: [],
    certitude: total ? (dates < total ? "partielle" : "sure") : "absente",
    sources: ["Administratif › Documents, dates d'échéance"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Document", "Échéance", "État"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                avecSite(d, s.name, x.title),
                frDate(x.expiresOn!),
                x.due.state === "expired" ? "Échu" : "Bientôt",
              ]),
            ...reste(xs.length, "documents"),
          },
        }
      : {}),
    aSavoir: [
      ...(dates < total
        ? [`${pluriel(total - dates, "document enregistré", "documents enregistrés")} sans date d'échéance.`]
        : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/administratif/documents", "Ouvrir Documents")],
  });
}

const DOCUMENT_NOMME =
  /(?<= |^)(assurances?|bail|licences?|kbis|extincteurs?|hotte|ramonage|securite|deratisation|sacem|duerp|terrasse|gaz|electricite)(?= |$)/;
const ACCENTS: Readonly<Record<string, string>> = {
  deratisation: "dératisation",
  duerp: "DUERP",
  electricite: "électricité",
  kbis: "Kbis",
  sacem: "Sacem",
  securite: "sécurité",
};
export const documents: Reponseur = async (d) => {
  const registre = await controlesSecurite(d);
  if (!registre) return papiers(d);
  // Rien au registre : un document déposé peut encore répondre (attestation sans date, contrat du prestataire).
  if (registre.certitude !== "absente" || !DOCUMENT_NOMME.test(d.texte)) return registre;
  const depose = await papiers(d);
  return depose.certitude === "absente" ? registre : depose;
};

const papiers: Reponseur = async (d) => {
  if (
    (/renouvel|expir|perime|echeances?|arrive(?:nt)? a (?:terme|echeance)/.test(d.texte) ||
      (DOCUMENT_NOMME.test(d.texte) && /(?<= |^)(?:quand|prochaine?|termine|finit)(?= |$)/.test(d.texte))) &&
    hasPermission(d.ctx, "documents.view")
  )
    return echeances(d);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, b: await adminBoard(d.ctx, s.id, { now: d.now }) })));
  const aTraiter = tous.flatMap(({ s, b }) => toHandle(b.pieces).map((x) => ({ s, x })));
  // « Mon assurance est à jour ? » : ce document-là, et non les 80 autres.
  const nomme = DOCUMENT_NOMME.exec(d.texte)?.[1];
  const siens = nomme
    ? tous.flatMap(({ s, b }) =>
        b.pieces.filter((x) => x.state !== "na" && correspond(x.label, nomme)).map((x) => ({ s, x })),
      )
    : [];
  if (nomme && siens.length)
    return blocChiffres("documents", d, null, {
      titre: `Documents : ${ACCENTS[nomme] ?? nomme}`,
      texte: siens.every(({ x }) => x.state === "pret")
        ? `${siens.length > 1 ? "Ces documents sont prêts" : "Ce document est prêt"} pour un contrôle.`
        : `${pluriel(siens.filter(({ x }) => x.state !== "pret").length, "document")} à compléter ou à vérifier sur ${siens.length}.`,
      chiffres: [],
      certitude: "sure",
      sources: ["Administratif › documents, affichage, HACCP et RH"],
      tableau: {
        colonnes: ["Document", "État", "Détail"],
        lignes: siens
          .slice(0, LIGNES_MAX)
          .map(({ s, x }) => [
            avecSite(d, s.name, x.label),
            x.state === "pret" ? "Prêt" : x.state === "manquant" ? "Manquant" : "À vérifier",
            x.detail || "—",
          ]),
        ...reste(siens.length, "documents"),
      },
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/administratif", "Ouvrir Administratif")],
    });
  const prets = tous.reduce((n, { b }) => n + b.pieces.filter((x) => x.state === "pret").length, 0),
    total = tous.reduce((n, { b }) => n + b.pieces.filter((x) => x.state !== "na").length, 0);
  return blocChiffres("documents", d, null, {
    texte: aTraiter.length
      ? `${pluriel(aTraiter.length, "document")} à compléter ou à vérifier ; ${prets} sur ${total} sont prêts pour un contrôle.`
      : "Tous les documents demandés lors d'un contrôle sont prêts.",
    chiffres: [],
    certitude: "sure",
    sources: ["Administratif › documents, affichage, HACCP et RH"],
    ...(aTraiter.length
      ? {
          tableau: {
            colonnes: ["Document", "État", "Détail"],
            lignes: aTraiter
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                avecSite(d, s.name, x.label),
                x.state === "manquant" ? "Manquant" : "À vérifier",
                x.detail || "—",
              ]),
            ...reste(aTraiter.length, "documents"),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/administratif", "Ouvrir Administratif")],
  });
};

const TON_TACHE: Record<TodoLevel, Constat["ton"]> = {
  urgent: "alerte",
  jour: "attention",
  semaine: "attention",
  temps: "info",
};

export const aFaire: Reponseur = async (d) => {
  const t = await homeTodo(d.ctx, d.packs, d.now);
  const xs = t.tasks.slice(0, LIGNES_MAX);
  return blocChiffres("a_faire", d, null, {
    portee: null,
    texte: t.tasks.length
      ? `${pluriel(t.tasks.length, "chose")} à faire. À commencer par : ${minuscule(t.tasks[0]!.title)}.`
      : "Rien d'urgent : aucune tâche en attente dans vos modules.",
    chiffres: [],
    certitude: "sure",
    sources: ["Accueil › À faire"],
    constats: xs.map((x) => ({
      ton: TON_TACHE[x.level],
      titre: x.title,
      // Le détail écrit déjà le lieu pour certaines tâches : il n'est pas répété.
      texte: [x.detail?.includes(x.place ?? "\0") ? null : x.place, x.detail].filter(Boolean).join(" · "),
      lien: { href: x.href, label: x.action },
    })),
    aSavoir: [
      ...(t.tasks.length > xs.length ? [`${t.tasks.length - xs.length} autres tâches sur l'accueil.`] : []),
      ...(t.sites.total > t.sites.read ? [`${t.sites.read} établissements lus sur ${t.sites.total}.`] : []),
    ],
    liens: [{ href: "/", label: "Ouvrir l'accueil" }],
  });
};
