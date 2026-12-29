/**
 * Réponses d'IA.LTAIR qui croisent plusieurs modules (v0.907) : points anormaux, pistes de rentabilité, compte rendu.
 * Chaque point garde son constat, son origine et la page où agir. Un impact n'est chiffré que s'il se calcule ; les
 * hypothèses sont écrites. Rien n'est fait à la place de la personne. Un droit ou un module absent retire son point.
 */
import { BENCHMARKS, D, Money, formatEUR, toDecimal, type Figure } from "@/lib/finance";
import { hasPermission, type Permission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { pathHidden, type ModuleView } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { lirePeriode, nbJours, periodeTexte } from "@/lib/ialtair/periode";
import { jourDate, priceToGroupMargin, salesAnomalies } from "@/lib/ialtair/regles";
import { chiffre, evolution, minuscule, valeur, type Bloc, type Chiffre, type Constat } from "@/lib/ialtair/reponse";
import { INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { dailyActuals } from "@/lib/services/finance/forecast";
import { payableTotals, payables } from "@/lib/services/finance/payables";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { priceRiseAlerts } from "@/lib/services/purchasing/price-rise-alerts";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { withSideRatios } from "@/lib/services/team/my-money";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  ACHATS_INCOMPLETS,
  SITES_MAX,
  achatsIncomplets,
  sansFacture,
  absent,
  blocChiffres,
  dernieresVentes,
  lienPeriode,
  lienSite,
  partMarchandises,
  periodeDe,
  periodeVecue,
  portee,
  references,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";
import * as terrainAchats from "@/lib/services/steering/ialtair-terrain-achats";
import * as terrainHaccp from "@/lib/services/steering/ialtair-terrain-haccp";
import * as terrainAvis from "@/lib/services/steering/ialtair-terrain-avis";
import { aPayer, tresorerie } from "@/lib/services/steering/ialtair-tresorerie";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { objectif } from "@/lib/services/steering/ialtair-previsions";

export interface DemandeVue extends Demande {
  view: ModuleView;
}
const ouvert = (d: DemandeVue, page: string, ...droits: Permission[]) =>
  droits.every((p) => hasPermission(d.ctx, p)) && !pathHidden(page, d.view);
export const sujetOuvert = (d: DemandeVue, id: IntentionId) =>
  ouvert(d, INTENTION[id].page ?? "/", ...INTENTION[id].droits);

/** « Développe le premier » : comment s'y prendre pour chaque sorte de piste ; la dernière ligne vaut pour toutes. */
const ETAPES: readonly (readonly [RegExp, readonly string[]])[] = [
  [
    /nourriture/,
    [
      "Pesez les portions de vos cinq plats les plus vendus pendant une semaine.",
      "Notez chaque perte le jour même : produit, quantité, raison.",
      "Comparez le prix des dix produits les plus achetés chez deux fournisseurs.",
      "Refaites le calcul dans un mois et gardez ce qui a marché.",
    ],
  ],
  [
    /heures|personnel/,
    [
      "Regardez les ventes par service et repérez les deux plus calmes.",
      "Sur ces services, décalez une arrivée ou avancez un départ, dans le respect des contrats et des délais de prévenance.",
      "Comparez les heures prévues et les heures faites chaque lundi.",
      "Vérifiez que le service reste bon : attente, avis, fatigue de l'équipe.",
    ],
  ],
  [
    /couvert/,
    [
      "Choisissez un seul produit à proposer cette semaine : un café, un dessert ou une eau.",
      "Donnez à l'équipe une phrase simple, dite à chaque table.",
      "Mettez-le en avant sur la carte.",
      "Comparez le ticket moyen avant et après, sur deux semaines.",
    ],
  ],
  [
    /./,
    [
      "Vérifiez le chiffre dans la page liée.",
      "Essayez sur un seul produit pendant deux semaines.",
      "Comparez les ventes et la marge avant et après, puis décidez.",
    ],
  ],
];

/** Un contrôle en panne n'empêche pas les autres : il est noté au journal et la réponse le dit. */
async function essai<T>(nom: string, rates: string[], f: () => Promise<T[]>): Promise<T[]> {
  try {
    return await f();
  } catch (e) {
    console.error("[ialtair]", nom, e);
    rates.push(nom);
    return [];
  }
}
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
const RANG: Record<Constat["ton"], number> = { alerte: 0, attention: 1, info: 2, bon: 3 };
const impact = (c: Constat) => (c.impact?.value ? toDecimal(c.impact.value) : new D(0));
const trier = (xs: Constat[]) =>
  [...xs].sort(
    (a, b) => RANG[a.ton] - RANG[b.ton] || impact(b).comparedTo(impact(a)) || a.titre.localeCompare(b.titre, "fr"),
  );

export async function anomalies(d: DemandeVue): Promise<Bloc> {
  const rates: string[] = [];
  const fin = addDaysIso(d.today, -1);
  const mois = d.periode ?? periodeDe(d, "resultat");
  const sites = d.sites.slice(0, SITES_MAX);
  const seul = d.sites.length === 1;
  const [ventes, couts, factures, prix, banque, avoirs] = await Promise.all([
    essai<Constat>("ventes", rates, async () => {
      if (!ouvert(d, "/ventes", "sales.view", "finance.view")) return [];
      const jours = await dailyActuals(d.ctx, d.ids, { from: addDaysIso(d.today, -36), to: fin });
      return d.sites.flatMap((s) =>
        salesAnomalies(
          jours.filter((j) => j.establishmentId === s.id).map((j) => ({ date: j.date, revenueHt: j.amountHt })),
          d.today,
        ).map((a): Constat => {
          const ref = `${formatEUR(a.reference)} HT en moyenne les ${a.referenceDays} semaines d'avant`;
          const nom = seul ? "" : `${s.name} : `;
          return a.kind === "aucune_vente"
            ? {
                ton: "attention",
                titre: `${nom}aucune vente le ${jourDate(a.date)}`,
                texte: `Ce jour fait d'habitude ${ref}. Fermeture, ou ventes pas encore importées ?`,
                lien: lienSite(d, "/ventes", "Voir les ventes"),
              }
            : {
                ton: "attention",
                titre: `${nom}ventes basses le ${jourDate(a.date)}`,
                texte: `${formatEUR(a.actual!)} HT, soit ${pct(a.gapPct!.abs())} de moins que d'habitude (${ref}).`,
                lien: lienSite(d, "/ventes", "Voir les ventes"),
              };
        }),
      );
    }),
    essai<Constat>("coûts", rates, async () => {
      if (!ouvert(d, "/finance/resultat", "finance.view")) return [];
      const [r, seuils] = await Promise.all([
        getOperatingResult(d.ctx, d.ids, mois.period).then((x) => withSideRatios(d.ctx, d.ids, mois.period, x)),
        laborAlertThresholds(d.ctx, d.ids, d.today),
      ]);
      const out: Constat[] = [];
      const perso = d.ids.length === 1 ? seuils.get(d.ids[0]!) : undefined;
      const lien = lienPeriode(d, "/finance/resultat", "Voir le résultat", mois);
      const controle = (f: Figure, seuil: D, nom: string, origine: string, base = "du CA") => {
        if (f.value === null) return;
        const v = toDecimal(f.value);
        // Un ratio au-delà de 100 % vient presque toujours de ventes manquantes, pas d'un coût réel.
        if (v.gt(100))
          out.push({
            ton: "alerte",
            titre: `${nom} impossible : ${pct(v)} ${base}`,
            texte: "Il manque sans doute des ventes sur la période : vérifiez les imports avant de lire ce chiffre.",
            lien,
          });
        else if (v.gt(seuil.plus(2)))
          out.push({
            ton: "attention",
            titre: `${nom} élevé : ${pct(v)} ${base}`,
            texte: `C'est au-dessus de ${pct(seuil)} (${origine}), ${periodeTexte(mois.period)}.`,
            lien,
          });
      };
      const usage = "repère courant en restauration";
      controle(
        r.laborCostRatio,
        perso ? toDecimal(perso.pct) : BENCHMARKS.laborPct,
        "Coût du personnel",
        perso ? "votre seuil" : usage,
      );
      controle(
        r.foodCostRatio,
        BENCHMARKS.materialPct,
        "Coût de la nourriture",
        usage,
        r.foodOnSide ? "des ventes de nourriture" : undefined,
      );
      if (r.revenueHt.value !== null && r.missingCategories.length)
        out.push({
          ton: "attention",
          titre: "Des charges manquent",
          texte: `${pluriel(r.missingCategories.length, "type de charge n'a", "types de charge n'ont")} aucun montant sur la période : le résultat affiché est trop beau.`,
          lien: lienPeriode(d, "/finance/charges", "Compléter les charges", mois),
        });
      if (achatsIncomplets(r))
        out.push({
          ton: "attention",
          titre: "Des factures d'achat manquent sans doute",
          texte: `Les marchandises ne pèsent que ${pct(partMarchandises(r)!)} du CA, ${periodeTexte(mois.period)}. Le résultat paraît meilleur qu'il ne l'est.`,
          lien: lienPeriode(d, "/achats/factures", "Voir les factures", mois),
        });
      if (r.operatingResult.value?.startsWith("-") && r.revenueHt.value !== null)
        out.push({
          ton: "alerte",
          titre: `Perte estimée : ${valeur(r.operatingResult)}`,
          texte: `Les charges connues dépassent les ventes, ${periodeTexte(mois.period)}.`,
          lien,
        });
      return out;
    }),
    essai<Constat>("factures", rates, async () => {
      if (!ouvert(d, "/finance/a-payer", "finance.view")) return [];
      const t = payableTotals(await payables(d.ctx, d.ids, d.today));
      return t.lateCount
        ? [
            {
              ton: "alerte",
              titre: `${pluriel(t.lateCount, "facture")} en retard de paiement`,
              texte: `${formatEUR(t.late)} TTC ont dépassé leur échéance.`,
              lien: lienSite(d, "/finance/a-payer", "Voir les factures"),
            },
          ]
        : [];
    }),
    essai<Constat>("prix", rates, async () => {
      if (!ouvert(d, "/achats/prix", "purchases.view")) return [];
      const { alerts, total } = await priceRiseAlerts(d.ctx, d.today);
      return alerts.length
        ? [
            {
              ton: "attention",
              titre: `${pluriel(alerts.length, "produit")} en hausse chez vos fournisseurs`,
              texte:
                total.value === null
                  ? "L'effet sur un an n'est pas calculable."
                  : `Environ ${valeur(total)} de plus par an, à quantités égales.`,
              impact: total,
              lien: { href: "/achats/prix/hausses", label: "Voir les hausses" },
            },
          ]
        : [];
    }),
    essai<Constat>("banque", rates, async () => {
      if (!ouvert(d, "/banque", "bank.view")) return [];
      const out: Constat[] = [];
      for (const s of sites) {
        const t = await cashPosition(d.ctx, s.id, d.today, 30);
        if (t.figures.balance.value === null) continue;
        const nom = seul ? "" : `${s.name} : `;
        if (t.figures.balance.value?.startsWith("-"))
          out.push({
            ton: "alerte",
            titre: `${nom}compte à découvert`,
            texte: `Solde : ${valeur(t.figures.balance)}.`,
            lien: { href: `/banque?e=${s.id}`, label: "Voir la banque" },
          });
        else if (t.breach)
          out.push({
            ton: "attention",
            titre: `${nom}trésorerie tendue`,
            texte: `Le solde prévu passe sous ${formatEUR(Money.of(t.threshold))} le ${jourDate(t.breach.date)}.`,
            lien: { href: `/banque/previsions?e=${s.id}`, label: "Voir la prévision" },
          });
      }
      return out;
    }),
    essai<Constat>("avoirs", rates, async () => {
      if (!ouvert(d, "/achats/avoirs", "purchases.view")) return [];
      const xs = await pendingCredits(d.ctx, d.ids, d.today);
      return xs.length
        ? [
            {
              ton: "attention",
              titre: `${pluriel(xs.length, "avoir")} sans réponse du fournisseur`,
              texte: `${formatEUR(Money.sum(xs.map((x) => x.totalHt)))} HT à récupérer.`,
              lien: lienSite(d, "/achats/avoirs", "Relancer"),
            },
          ]
        : [];
    }),
  ]);
  const xs = trier([...ventes, ...couts, ...factures, ...prix, ...banque, ...avoirs]);
  const graves = xs.filter((x) => x.ton === "alerte").length;
  return blocChiffres("anomalies", d, null, {
    portee: portee(d, null),
    texte: xs.length
      ? `${pluriel(xs.length, "point")} à regarder${graves ? `, dont ${pluriel(graves, "important")}` : ""}.`
      : "Rien d'anormal dans les contrôles que je sais faire.",
    chiffres: [],
    certitude: rates.length ? "partielle" : "sure",
    constats: xs.slice(0, 12),
    sources: ["Ventes, charges, factures, banque et achats enregistrés dans ALTAIR"],
    aSavoir: [
      ...(rates.length ? [`Contrôles non faits à cause d'une erreur : ${rates.join(", ")}.`] : []),
      "Contrôles faits : ventes des 7 derniers jours comparées aux mêmes jours d'avant, coûts du mois, factures en retard, hausses de prix, solde prévu à 30 jours, avoirs.",
      ...(d.sites.length > sites.length ? [`Banque lue pour ${sites.length} établissements.`] : []),
    ],
    liens: [],
  });
}

export async function rentabilite(d: DemandeVue): Promise<Bloc> {
  // Sans période dite, le dernier mois terminé : ses factures et ses salaires sont connus, ceux du mois en cours rarement.
  const p = d.periode ? periodeDe(d, "rentabilite") : { ...lirePeriode("mois dernier", d.today)!, parDefaut: true };
  const rates: string[] = [];
  let incomplets = false;
  const jours = nbJours(p.period);
  const gain = (key: string, label: string, m: Money, formula: string, sources: string[]) =>
    chiffre({
      key: `ialtair.gain_${key}`,
      label,
      value: m.round().toFixed(),
      unit: "EUR",
      formula,
      sources,
      period: p.period,
      status: "estimated",
      isDemo: d.isDemo,
    });
  const [couts, prix, carte] = await Promise.all([
    essai<Constat>("coûts", rates, async () => {
      if (!ouvert(d, "/finance/resultat", "finance.view")) return [];
      const [r, seuils] = await Promise.all([
        getOperatingResult(d.ctx, d.ids, p.period).then((x) => withSideRatios(d.ctx, d.ids, p.period, x)),
        laborAlertThresholds(d.ctx, d.ids, d.today),
      ]);
      if (r.revenueHt.value === null) return [];
      const perso = d.ids.length === 1 ? seuils.get(d.ids[0]!) : undefined;
      const ca = Money.of(r.revenueHt.value);
      incomplets = achatsIncomplets(r);
      const out: Constat[] = [];
      const ecart = (
        f: Figure,
        seuil: D,
        cle: string,
        titre: string,
        action: string,
        href: string,
        label: string,
        nourriture = false,
      ) => {
        if (f.value === null) return;
        const v = toDecimal(f.value);
        if (v.lte(seuil) || v.gt(100)) return;
        // Le ratio nourriture se lit sur les ventes de nourriture : l'écart en euros aussi (C19-099).
        const surNourriture = nourriture && r.foodOnSide;
        const m = (surNourriture ? Money.of(r.foodBaseHt!) : ca).mul(v.minus(seuil)).div(100);
        out.push({
          ton: "attention",
          titre,
          texte: `${pct(v)} ${surNourriture ? "des ventes de nourriture" : "du CA HT"} contre ${pct(seuil)} visés. ${action}`,
          impact: gain(
            cle,
            `Écart sur ${jours} jours`,
            m,
            `(ratio constaté − ratio visé) × ${surNourriture ? "CA nourriture HT" : "CA HT"}`,
            f.sources,
          ),
          lien: lienPeriode(d, href, label, p),
        });
      };
      ecart(
        r.laborCostRatio,
        perso ? toDecimal(perso.pct) : BENCHMARKS.laborPct,
        "personnel",
        "Ajuster les heures aux ventes",
        "Allégez les services calmes en premier : demandez-moi une proposition de planning.",
        "/finance/masse-salariale",
        "Voir la masse salariale",
      );
      ecart(
        r.foodCostRatio,
        BENCHMARKS.materialPct,
        "matiere",
        "Réduire le coût de la nourriture",
        "Vérifiez les portions, les pertes et les prix d'achat des plats les plus vendus.",
        "/stocks/pertes",
        "Voir les pertes",
        true,
      );
      // Leviers : ce que vaut un petit progrès, calculé sur les vraies ventes de la période, même quand tout est dans les clous.
      if (!out.some((x) => x.impact?.key.endsWith("gain_personnel")) && r.laborCostRatio.value !== null)
        out.push({
          ton: "info",
          titre: "Un point de coût du personnel en moins",
          texte: `Vous êtes à ${valeur(r.laborCostRatio)} du CA HT, dans votre repère. Chaque point gagné compte autant.`,
          impact: gain("point_personnel", `Gain sur ${jours} jours`, ca.div(100), "1 % du CA HT", r.revenueHt.sources),
          lien: lienPeriode(d, "/finance/masse-salariale", "Voir la masse salariale", p),
        });
      if (r.covers.value !== null && toDecimal(r.covers.value).gt(0))
        out.push({
          ton: "info",
          titre: "Un euro de plus par couvert",
          texte: `Un café, un dessert ou une boisson proposés plus souvent, sur ${valeur(r.covers)} couverts.`,
          impact: gain(
            "euro_couvert",
            `CA HT en plus sur ${jours} jours`,
            Money.of(r.covers.value).div(toDecimal("1.1")),
            "couverts × 1 € TTC ÷ 1,10 (TVA à 10 %), avant le coût des produits vendus",
            r.covers.sources,
          ),
          lien: lienPeriode(d, "/ventes", "Voir les ventes", p),
        });
      return out;
    }),
    essai<Constat>("prix", rates, async () => {
      if (!ouvert(d, "/achats/prix", "purchases.view")) return [];
      const { alerts } = await priceRiseAlerts(d.ctx, d.today);
      return alerts
        .filter((a) => a.cheaper?.saving.value)
        .sort((a, b) => toDecimal(b.cheaper!.saving.value!).comparedTo(toDecimal(a.cheaper!.saving.value!)))
        .slice(0, 3)
        .map((a): Constat => ({
          ton: "info",
          titre: `Acheter ${minuscule(a.row.item.name)} chez ${a.cheaper!.supplierName}`,
          texte: `Son prix a augmenté${a.row.measure.pct ? ` de ${pct(a.row.measure.pct)}` : ""} ; cette offre est ${pct(a.cheaper!.gapPct.abs())} moins chère. Comparez la qualité avant de changer.`,
          impact: a.cheaper!.saving,
          lien: { href: "/achats/prix/hausses", label: "Voir les hausses" },
        }));
    }),
    essai<Constat>("carte", rates, async () => {
      if (!ouvert(d, "/menus", "recipes.view", "sales.view")) return [];
      const m = await menuEngineering(d.ctx, d.ids, p.period);
      return m.groups
        .flatMap((g) =>
          g.items.flatMap((i) => {
            // Très vendu et marge sous la moyenne de sa famille : le prix est la première piste.
            if (i.quadrant !== "plowhorse" || !i.unitCost || !g.marginThreshold) return [];
            const x = priceToGroupMargin({
              unitPriceHt: i.unitPrice,
              unitCost: i.unitCost,
              groupMargin: g.marginThreshold,
            });
            return x ? [{ i, x, total: x.deltaHt.mul(i.quantity) }] : [];
          }),
        )
        .sort((a, b) => b.total.compare(a.total))
        .slice(0, 3)
        .map(({ i, x, total }): Constat => ({
          ton: "info",
          titre: `Revoir le prix de « ${i.label} »`,
          texte: `Très vendu, mais ${formatEUR(i.unitMargin!)} de marge par portion seulement. Avec ${formatEUR(x.deltaHt)} HT de plus par portion, il rejoint la marge moyenne de sa famille.`,
          impact: gain(
            `plat_${i.key}`,
            `Gain sur ${jours} jours`,
            total,
            "hausse du prix HT × portions vendues, si les clients en commandent toujours autant",
            m.coverage.sources,
          ),
          lien: { href: "/menus", label: "Voir la carte" },
        }));
    }),
  ]);
  const xs = [...couts, ...prix, ...carte].sort((a, b) => RANG[a.ton] - RANG[b.ton] || impact(b).comparedTo(impact(a)));
  const ecarts = xs.filter((x) => x.ton === "attention").length;
  // « Donne-moi trois conseils », puis « développe le premier » : la même piste, étape par étape.
  const rang = /(?<= |^)piste numero (\d|derniere)(?= |$)/.exec(d.texte)?.[1];
  const choisie = rang ? xs[rang === "derniere" ? Math.min(xs.length, 3) - 1 : Number(rang) - 1] : undefined;
  if (choisie)
    return blocChiffres("rentabilite", d, p, {
      titre: choisie.titre,
      texte: choisie.texte,
      points: ETAPES.find(([re]) => re.test(choisie.titre))![1].map((x, i) => `${i + 1}. ${x}`),
      chiffres: choisie.impact ? [{ figure: choisie.impact }] : [],
      certitude: "partielle",
      sources: ["Ventes, achats, fiches techniques et salaires enregistrés dans ALTAIR"],
      aSavoir: ["Le montant est une estimation, sur la période affichée. Les étapes sont des usages du métier."],
      liens: choisie.lien ? [choisie.lien] : [],
    });
  return blocChiffres("rentabilite", d, p, {
    texte: xs.length
      ? `${pluriel(xs.length, "piste")}${ecarts ? `, dont ${pluriel(ecarts, "coût")} au-dessus du repère` : incomplets ? "" : ". Vos coûts connus sont dans les repères"}.`
      : "Je n'ai pas trouvé de piste chiffrable avec les données de cette période.",
    chiffres: [],
    certitude: xs.length ? "partielle" : "absente",
    constats: xs,
    sources: ["Ventes, achats, fiches techniques et salaires enregistrés dans ALTAIR"],
    aSavoir: [
      ...(incomplets ? [ACHATS_INCOMPLETS] : []),
      ...(xs.length
        ? [
            "Ce sont des estimations : les montants ne s'additionnent pas, et un prix plus haut peut faire baisser les ventes.",
          ]
        : ["Il faut des ventes, des achats et des fiches techniques reliées pour chercher des économies."]),
      ...(rates.length ? [`Recherche incomplète à cause d'une erreur : ${rates.join(", ")}.`] : []),
    ],
    liens: [],
  });
}

/** Compte rendu : l'essentiel de la période, puis les sujets qui demandent une décision. */
export async function compteRendu(d: DemandeVue): Promise<Bloc[]> {
  // « Ma pire journée de novembre, il s'est passé quoi ? » : le compte rendu de ce jour-là, et non de tout le mois.
  const sorte = /(?<= |^)(pire|meilleure) journee(?= |$)/.exec(d.texte)?.[1];
  if (sorte) {
    const lue = d.periode ?? lirePeriode("cette annee", d.today)!;
    const large = periodeVecue(d, lue)?.periode ?? lue;
    const jours = (await ventes(d, large.period)).parJour;
    const [jour] = [...jours].sort((a, b) => (sorte === "pire" ? a[1].compare(b[1]) : b[1].compare(a[1])))[0] ?? [];
    if (jour) {
      const j = { from: jour, to: jour };
      const [tete, ...suite] = await compteRendu({
        ...d,
        texte: "compte rendu",
        periode: { ...large, period: j, entiere: j, dit: periodeTexte(j), nature: "jour" },
      });
      const quoi = sorte === "pire" ? "Votre journée la plus faible" : "Votre meilleure journée";
      return [
        {
          ...tete!,
          texte: `${quoi} : ${jourDate(jour)}. ${tete!.texte} Je vois les chiffres, pas ce qui s'est passé en salle.`,
        },
        ...suite,
      ];
    }
  }
  // « Ça marche comment en ce moment ? » : la semaine, et non la journée qui commence.
  const p = periodeDe(/en ce moment/.test(d.texte) ? { ...d, periode: null } : d, "compte_rendu");
  const c = references(d, p);
  const avecPeriode: DemandeVue = { ...d, periode: { ...p, parDefaut: false } };
  const [r, avant, an, seuils] = await Promise.all([
    getOperatingResult(d.ctx, d.ids, p.period).then((x) => withSideRatios(d.ctx, d.ids, p.period, x)),
    getOperatingResult(d.ctx, d.ids, c.avant),
    getOperatingResult(d.ctx, d.ids, c.an),
    laborAlertThresholds(d.ctx, d.ids, d.today),
  ]);
  // « Quoi de neuf ce matin ? » : la journée commence, le dernier jour de ventes reçu répond.
  const recu = p.nature === "jour" && p.period.from === d.today && absent(r.revenueHt) ? dernieresVentes(d, p) : null;
  if (recu) {
    const j = { from: recu, to: recu };
    return compteRendu({ ...d, periode: { ...p, period: j, entiere: j, dit: periodeTexte(j) } });
  }
  const vecue = absent(r.revenueHt) ? periodeVecue(d, p) : null;
  if (vecue) {
    const [tete, ...suite] = await compteRendu({ ...d, periode: vecue.periode });
    return [{ ...tete!, repond: vecue.repond, texte: `${vecue.phrase} ${tete!.texte}` }, ...suite];
  }
  // Le seuil choisi par la personne passe avant le repère du métier, comme dans les autres réponses (C19-111).
  const perso = d.ids.length === 1 ? seuils.get(d.ids[0]!) : undefined;
  const k = (
    cle: "revenueHt" | "averageTicketTtc" | "operatingResult" | "costOfGoods" | "payrollChargesHt" | "covers",
    baisseBonne = false,
  ): Chiffre => ({
    figure: r[cle],
    avant: avant[cle],
    avantDit: c.avantDit,
    an: an[cle],
    anDit: c.anDit,
    baisseBonne,
  });
  const e = evolution(r.revenueHt, avant.revenueHt, minuscule(c.avantDit)),
    e2 = evolution(r.revenueHt, an.revenueHt, minuscule(c.anDit));
  const trop = achatsIncomplets(r);
  const tete = blocChiffres("compte_rendu", d, p, {
    texte: absent(r.revenueHt)
      ? "Aucune vente n'est importée sur cette période : le compte rendu est incomplet."
      : `${valeur(r.revenueHt)} HT de ventes${absent(r.operatingResult) ? "" : trop ? ". Le résultat n'est pas fiable : des achats manquent" : ` et un résultat estimé de ${valeur(r.operatingResult)}`}.`,
    points: [
      e ? `Ventes ${e}.` : null,
      e2 ? `Ventes ${e2}.` : null,
      absent(r.laborCostRatio)
        ? null
        : `Personnel : ${valeur(r.laborCostRatio)} du CA HT (${perso ? `votre seuil : ${pct(toDecimal(perso.pct))}` : `repère courant : ${pct(BENCHMARKS.laborPct)}`}).`,
      absent(r.foodCostRatio) || trop
        ? null
        : `Nourriture : ${valeur(r.foodCostRatio)} ${r.foodOnSide ? "des ventes de nourriture" : "du CA HT"} (repère courant : ${pct(BENCHMARKS.materialPct)}).`,
    ].filter((x) => x !== null),
    chiffres: [
      k("revenueHt"),
      k("covers"),
      k("averageTicketTtc"),
      ...(trop ? [] : [k("costOfGoods", true)]),
      k("payrollChargesHt", true),
      ...(trop ? [] : [k("operatingResult")]),
    ].filter((x) => !absent(x.figure)),
    certitude: absent(r.revenueHt)
      ? "absente"
      : r.missingCategories.length || achatsIncomplets(r) || sansFacture(r)
        ? "partielle"
        : "sure",
    aSavoir: [
      ...(achatsIncomplets(r) ? [ACHATS_INCOMPLETS] : []),
      ...[sansFacture(r)].filter((x) => x !== null),
      ...(r.missingCategories.length ? ["Des charges manquent encore : le résultat réel sera plus bas."] : []),
      "Estimation de gestion : votre comptabilité officielle reste Pennylane.",
    ],
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
  const suite: [IntentionId, Reponseur][] = [
    ["objectif", objectif],
    ["achats", terrainAchats.achats],
    ["a_payer", aPayer],
    ["tresorerie", tresorerie],
    ["haccp", terrainHaccp.haccp],
    ["avis", terrainAvis.avis],
  ];
  // La situation du jour (factures à payer, banque, avis, points anormaux) n'a pas sa place dans le compte rendu d'une
  // période finie depuis plus d'une semaine. L'objectif est mensuel : il n'a de sens que dans un compte rendu du mois.
  const recent = p.entiere.to >= addDaysIso(d.today, -8);
  const DU_JOUR: readonly IntentionId[] = ["a_payer", "tresorerie", "avis"];
  const choisis = suite.filter(
    ([id]) => sujetOuvert(d, id) && (id !== "objectif" || p.nature === "mois") && (recent || !DU_JOUR.includes(id)),
  );
  const blocs = await Promise.all(
    choisis.map(async ([id, f]) => {
      try {
        const b = await f(avecPeriode);
        // Un compte rendu se lit d'un trait : le détail reste derrière le lien du bloc.
        const { tableau, chiffres, aSavoir, ...court } = b;
        return b.certitude === "absente" ? null : court;
      } catch (x) {
        console.error("[ialtair] compte rendu", id, x);
        return null;
      }
    }),
  );
  const alertes = recent ? await anomalies(avecPeriode) : null;
  return [
    tete,
    ...(alertes?.constats?.length ? [{ ...alertes, titre: "À surveiller en ce moment", aSavoir: [] }] : []),
    ...blocs.filter((b): b is Bloc => b !== null),
  ];
}
