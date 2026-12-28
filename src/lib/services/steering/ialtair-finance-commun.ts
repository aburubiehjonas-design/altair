import { hasPermission } from "@/lib/auth/permissions";
import { lateStartsNotice } from "@/lib/home/late-sales";
import { salesStarts } from "@/lib/services/finance/forecast";
import { type Figure, Money, toDecimal, type Period, type OperatingResult } from "@/lib/finance";
import { monthOf, addDaysIso } from "@/lib/reports/period";
import { type PeriodeLue, periodeTexte, MOIS_FR } from "@/lib/ialtair/periode";
import { minuscule, valeur } from "@/lib/ialtair/reponse";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";
import {
  type Demande,
  pct1,
  achatsIncomplets,
  ACHATS_INCOMPLETS,
  sansFacture,
} from "@/lib/services/steering/ialtair-commun";

export const frDate = (d: string) => d.split("-").reverse().join("/");

export const PAR_RAPPORT_A_L_AN =
  /(?<= |^)(?:par rapport|compare(?:e?s|e)?|que|qu) (?:\w+ ){0,3}(?:an dernier|annee derniere|an passe|annee passee)(?= |$)|(?<= |^)(?:par rapport|compare(?:e?s|e)?|que|qu|contre) (?:\w+ ){0,4}memes? \w+ (?:de )?(?:l (?:an|annee) (?:derniere?|passee?|d avant)|(?:il y a )?(?:un|1) an (?:avant|plus tot))(?= |$)/;

/** « Quel restaurant marche le mieux ? », « par établissement » : la réponse se lit site par site. */
export const parRestaurant = (d: Demande) =>
  d.sites.length > 1 && /(?<= |^)(?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/.test(d.texte);

/** « Lequel est le pire ? » après deux périodes : celle qui est demandée est nommée, avec les deux montants. */
export function classement(d: Demande, p: PeriodeLue, ici: Figure, autre: Figure, unite: string): string {
  if (!d.classer || !d.contre || ici.value === null || autre.value === null) return "";
  const ecart = toDecimal(ici.value).comparedTo(toDecimal(autre.value));
  if (ecart === 0) return "Les deux sont à égalité. ";
  const nommee = (x: PeriodeLue) => (x.period.from === x.period.to ? x.dit : periodeTexte(x.period));
  const rangs = [
    { dit: nommee(p), f: ici },
    { dit: nommee(d.contre), f: autre },
  ];
  const [un, deux] = ecart > 0 === (d.classer === "haut") ? rangs : rangs.reverse();
  return `Le plus ${d.classer === "haut" ? "haut" : "bas"} : ${un!.dit}, ${valeur(un!.f)}${unite}, contre ${valeur(deux!.f)}${unite} pour ${deux!.dit}. `;
}

export const nomMois = (jour: string) => `${MOIS_FR[Number(jour.slice(5, 7)) - 1]} ${jour.slice(0, 4)}`;

/** Les mois touchés par une période, bornés à elle. */
export function moisDe(p: PeriodeLue): Period[] {
  const out: Period[] = [];
  for (let from = p.period.from; from <= p.period.to;) {
    const fin = monthOf(from).to;
    out.push({ from, to: fin < p.period.to ? fin : p.period.to });
    from = addDaysIso(fin, 1);
  }
  return out;
}

export const metriques = (d: Demande, period: Period) => getSalesMetrics(d.ctx, d.ids, period);

/** Deux périodes ne se comparent que si leurs achats sont complets : sinon « +69 % de marge » ne mesure qu'un oubli de saisie. */
/** « Je ne compare pas à décembre 2026 : … » : l'écart demandé et refusé se dit en premier (C15-1178, C19-427). */
export const refusDeComparer = (dit: string, raison: string) =>
  `${`Je ne compare pas à ${minuscule(dit)}`.replace(" à le ", " au ").replace(" à du ", " à la période du ")} : ${raison}, l'écart serait faux. `;
export const comparable = (r: OperatingResult, avant: OperatingResult) =>
  !achatsIncomplets(r) && !achatsIncomplets(avant);
/** Des charges ou des factures d'achat manquent : tout chiffre qui en dépend est trop beau, et la réponse le dit. */
export const manque = (r: OperatingResult) => [
  ...(r.missingCategories.length
    ? [
        "Des charges manquent encore sur la période (salaires, loyer, factures…) : le résultat réel sera plus bas. Le détail est dans la page Résultat.",
      ]
    : []),
  ...(achatsIncomplets(r) ? [ACHATS_INCOMPLETS] : []),
  ...[sansFacture(r)].filter((x) => x !== null),
];
export const douteux = (r: OperatingResult) =>
  r.missingCategories.length > 0 || achatsIncomplets(r) || sansFacture(r) !== null;

/** « Premières ventes connues : le 12/09/2025… » quand la période comparée n'est pas complète (C19-295) ; null sinon. */
export async function comparaisonPartielle(d: Demande, compared: Period, r?: OperatingResult): Promise<string | null> {
  // Un chiffre d'affaires repris au comptable couvre peut-être les mois d'avant la caisse.
  if (!hasPermission(d.ctx, "sales.view") || r?.revenueFromBooks) return null;
  return lateStartsNotice(
    await salesStarts(d.ctx, d.ids, compared),
    new Map(d.sites.filter((s) => d.ids.includes(s.id)).map((s) => [s.id, s.name])),
  );
}

const PART_DES_CHARGES =
  /(?<= |^)(?:represente\w*|parts?|pourcent\w*|poids|pese\w*|proportion|%)(?= |$).*(?<= )(?:dans|sur|de) (?:mes |les |toutes (?:mes |les ))(?:charges|depenses|frais)(?= |$)/;
/** « Part de l'énergie dans mes charges » : une part des charges, et non des ventes (C19-431). */
export function partDesCharges(texte: string, r: OperatingResult, montantHt: string): string | null {
  if (!PART_DES_CHARGES.test(texte)) return null;
  // Des achats qui manquent gonfleraient la part de tout le reste.
  if (achatsIncomplets(r)) return "Sa part dans vos charges n'est pas connue : des achats manquent.";
  const total = r.chargesHt.value === null ? null : Money.of(r.chargesHt.value).amount;
  return total?.gt(0) ? `C'est ${pct1(Money.of(montantHt).amount.div(total).times(100))} de vos charges.` : null;
}
