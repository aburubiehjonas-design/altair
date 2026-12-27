/** Écart de stock (FIN-STOCK-006) : ligne par produit et avertissements des inventaires partiels. */
import { pluriel } from "@/lib/format/pluriel";
import { D, Money, formatEUR, type Reliability } from "@/lib/finance";

const RELIABILITY_ORDER: Reliability[] = ["high", "medium", "low", "none"];
export const weakest = (xs: Reliability[]): Reliability =>
  xs.reduce<Reliability>((w, r) => (RELIABILITY_ORDER.indexOf(r) > RELIABILITY_ORDER.indexOf(w) ? r : w), "high");
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const day = (d: string) => d.split("-").reverse().join("/");

export interface GapRow {
  item: { id: string; name: string; unit: string; category: string };
  /** Entrées nettes : achats + transferts reçus − transferts envoyés. */
  opening: D;
  purchased: D;
  closing: D;
  lost: D;
  /** Dont transferts entre établissements (reçus − envoyés). */
  transfers: D;
  actual: D;
  theoretical: D | null;
  unexplained: D | null;
  covered: boolean;
  unitCost: D | null;
  values: { actual: Money | null; lost: Money | null; theoretical: Money | null; unexplained: Money | null };
  rotation: D | null;
  daysOfStock: D | null;
  reliability: Reliability;
  warnings: string[];
  /**
   * Compté à l'inventaire initial mais laissé vide à l'inventaire final (vide = non compté, 0 = absent) : stock final
   * inconnu. Exclu des totaux (audit Achats du 21/12/2026, 4 tours) : compté comme 0, un inventaire partiel validé
   * transformait tout le stock non recompté en consommation (ratio matière faux de plusieurs milliers d'euros).
   */
  uncountedAtClose: boolean;
  /** Unité convertie entre les deux inventaires : exclu lui aussi, mais il a bien été compté (C12-195). */
  unitChanged: boolean;
  countedAtOpen: boolean;
  countedAtClose: boolean;
  /** Inventaire initial compté dans l'ancienne unité (fût, avant le passage au litre) : ces nombres ne sont pas des litres. */
  openingOldUnit: boolean;
  /** Inventaire final aussi : montants justes (3 fûts à 51 €), mais ni quantité ni écart avec des fiches en litres (C12-171). */
  closingOldUnit: boolean;
}

/** Avertissement des produits comptés au début mais pas à la fin (exclus des totaux, vide = non compté). */
export function uncountedCloseWarning(n: number, closingDate: string): string[] {
  return n
    ? [
        `${pluriel(n, "produit compté à l'inventaire de début mais laissé vide", "produits comptés à l'inventaire de début mais laissés vides")} le ${day(closingDate)} : stock final inconnu, hors du total. À compter (0 si épuisé) pour un chiffre complet.`,
      ]
    : [];
}

/** Avertissement des produits convertis entre les deux inventaires : rien à recompter, deux comptages dans la même unité suffisent. */
export function unitChangedWarning(n: number): string[] {
  return n
    ? [
        `${pluriel(n, "produit dont l'unité a changé", "produits dont l'unité a changé")} entre les deux inventaires : hors du total. Pour un chiffre complet, choisir deux inventaires comptés après ce changement.`,
      ]
    : [];
}

/**
 * Produits absents d'un inventaire dont l'absence fausse la consommation sans l'exclure des totaux (audit 360°, C03-003) :
 * acheté mais compté ni au début ni à la fin (tout l'achat passe en consommation), ou compté à la fin sans l'être au début
 * alors qu'il n'a pas été acheté (stock de départ pris à 0). Le montant concerné est dit, le total n'est pas corrigé.
 */
export function uncountedPurchaseWarnings(
  rows: Pick<GapRow, "opening" | "closing" | "purchased" | "actual" | "countedAtOpen" | "countedAtClose" | "values">[],
): string[] {
  const never = rows.filter((r) => !r.countedAtOpen && !r.countedAtClose && r.purchased.gt(0));
  const appeared = rows.filter((r) => !r.countedAtOpen && r.countedAtClose && r.actual.lt(0));
  const value = Money.sum(never.map((r) => r.values.actual).filter((v): v is Money => v !== null)).round();
  return [
    ...(never.length
      ? [
          `${pluriel(never.length, "produit acheté mais compté dans aucun des deux inventaires", "produits achetés mais comptés dans aucun des deux inventaires")} : tout l'achat est pris comme consommé${value.isZero() ? "" : ` (${formatEUR(value)} HT)`}. Consommation surestimée s'il en reste en stock.`,
        ]
      : []),
    ...(appeared.length
      ? [
          `${pluriel(appeared.length, "produit compté à la fin mais pas au début, sans achat suffisant", "produits comptés à la fin mais pas au début, sans achat suffisant")} : stock de départ pris à 0, consommation sous-estimée.`,
        ]
      : []),
  ];
}

/** Inventaire de fin partiel : plus de la moitié des produits comptés au début laissés vides à la fin. */
export const isClosingIncomplete = (uncounted: number, countedAtOpening: number) =>
  countedAtOpening > 0 && uncounted * 2 > countedAtOpening;
