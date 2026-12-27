import { Money } from "./money";
import { type DataStatus, type Period, type Reliability } from "./data-status";
import { addDays } from "./recurrence";
import type { ExpenseCategory, ExpenseInput } from "./operating-result";

/**
 * Coût des marchandises (règle FIN-RESULT-001, docs/regles/FINANCIAL_RULES.md §7 bis).
 * Entre deux inventaires validés, la consommation (stock initial + achats nets − stock final) remplace les achats datés du
 * jour de la facture. Les jours sans inventaire de part et d'autre restent aux achats (FIN-PURCH-001), avec le motif : chaque
 * jour a la même méthode quelle que soit la période affichée, donc les mois s'additionnent au total de l'année (C19-244).
 * Aucun flottant : montants en chaînes décimales et `Money`.
 */
export const COGS_CATEGORIES: readonly ExpenseCategory[] = ["food", "beverage"];
export type CogsMethod = "stock_variation" | "stock_variation_prorata" | "purchases";

export const COGS_CATEGORY_LABEL: Record<string, string> = { food: "Achats alimentaires", beverage: "Boissons" };

/** Inventaire validé : valeur figée à la validation, sommée par catégorie de charge des articles. */
export interface InventorySnapshot {
  id: string;
  establishmentId: string;
  countDate: string;
  /** Catégorie → valeur HT (chaîne décimale). Une catégorie absente = aucune ligne de cette catégorie. */
  byCategory: Readonly<Record<string, string>>;
}

/** Achats d'une pièce pour une catégorie (montant HT signé : un avoir est négatif). Pièces annulées exclues par le service. */
export interface CogsPurchaseInput {
  invoiceId: string;
  establishmentId: string;
  category: ExpenseCategory;
  date: string;
  /** Jour de la livraison, quand il diffère de la date de facture (C19-216). Voir {@link entryDates}. */
  stockDate?: string;
  /** Catégorie actuelle du produit, quand elle diffère de celle de la ligne de facture (C19-390). Voir {@link stockCategories}. */
  stockCategory?: ExpenseCategory;
  amountHt: string;
  supplier: string | null;
  status: DataStatus;
  /** Numéro et total HT de la facture (rapprochement pièce à pièce avec Pennylane, FIN-001). */
  number?: string | null;
  invoiceTotalHt?: string | null;
  /**
   * « transfer » = transfert de stock entre établissements (FIN-STOCK-008) : montant signé (sortie négative, entrée positive),
   * invoiceId = « transfert:<id> ». Jamais un achat : exclu des achats, de l'historique des prix et du double comptage.
   */
  source?: "purchase" | "transfer" | "pennylane";
}

export interface CogsSegment {
  establishmentId: string;
  category: ExpenseCategory;
  openingId: string;
  closingId: string;
  openingDate: string;
  closingDate: string;
  /** Période couverte par la consommation : [inventaire initial + 1 jour ; inventaire final]. */
  from: string;
  to: string;
  opening: string;
  /** Achats nets de la période, transferts entre établissements compris (montant signé). */
  purchases: string;
  /** Part des transferts dans `purchases` (entrées − sorties), « 0.0000 » sans transfert. */
  transfers: string;
  closing: string;
  consumption: string;
}

export interface CogsByEstablishment {
  establishmentId: string;
  method: CogsMethod;
  /** Phrase expliquant la méthode retenue (ou le motif du repli). */
  reason: string;
  /** Inventaires de la chaîne utilisée (vide en repli). */
  inventories: { id: string; countDate: string }[];
  segments: CogsSegment[];
  fallbackCategories: { category: ExpenseCategory; reason: string }[];
  reliability: Reliability;
  warnings: string[];
  /** Transferts entre établissements pris en compte (segments ou repli), pièces « transfert:<id> ». */
  transferIds: string[];
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Chaîne d'inventaires validés d'un établissement pour la fenêtre : I0 (dernier compté au plus tard la veille du début),
 * les inventaires intermédiaires, puis In (premier compté le dernier jour ou après). Un comptage vaut fin de journée. I0 ou In
 * peut manquer : `uncovered` nomme les jours de la fenêtre laissés aux achats. Moins de deux inventaires : pas de chaîne.
 */
export function inventoryChain(
  inventories: readonly InventorySnapshot[],
  period: Period,
): { chain: InventorySnapshot[]; reason: string; uncovered: Period[] } | { chain: null; reason: string } {
  const sorted = [...inventories].sort((a, b) => (a.countDate < b.countDate ? -1 : a.countDate > b.countDate ? 1 : 0));
  const eve = addDays(period.from, -1);
  const before = sorted.filter((i) => i.countDate <= eve);
  const after = sorted.filter((i) => i.countDate >= period.to);
  const first = before[before.length - 1];
  const last = after[0];
  const inside = sorted.filter((i) => i.countDate > eve && i.countDate < period.to);
  const chain = [...(first ? [first] : []), ...inside, ...(last ? [last] : [])];
  if (chain.length < 2) {
    if (!first && !last)
      return {
        chain: null,
        reason: `aucun inventaire validé avant le ${fr(period.from)}, ni à partir du ${fr(period.to)}`,
      };
    if (!first) return { chain: null, reason: `aucun inventaire validé avant le ${fr(period.from)}` };
    return { chain: null, reason: `aucun inventaire validé le ${fr(period.to)} ou après` };
  }
  return {
    chain,
    reason: `inventaires ${chain.map((i) => `du ${fr(i.countDate)}`).join(", ")}`,
    uncovered: [
      ...(first ? [] : [{ from: period.from, to: chain[0]!.countDate }]),
      ...(last ? [] : [{ from: addDays(chain[chain.length - 1]!.countDate, 1), to: period.to }]),
    ],
  };
}

const purchaseExpense = (p: CogsPurchaseInput): ExpenseInput => ({
  id: p.invoiceId,
  source: p.source === "transfer" ? "stock_transfer" : p.source === "pennylane" ? "pennylane" : "purchase",
  establishmentId: p.establishmentId,
  category: p.category,
  periodStart: p.date,
  periodEnd: p.date,
  amountHt: p.amountHt,
  status: p.source === "transfer" ? "estimated" : p.status,
});
/**
 * C19-216 : quand un inventaire validé sépare la livraison de sa facture, la marchandise est déjà (ou pas encore) comptée dans
 * ce stock : l'achat prend la date de la livraison. Sinon il garde la date de facture. La règle ne dépend que des dates et de
 * l'inventaire : deux périodes voisines, avec ou sans variation de stock, comptent l'achat une seule fois à elles deux.
 */
function entryDates(purchases: readonly CogsPurchaseInput[], inventories: readonly InventorySnapshot[]) {
  return purchases.map((p) => {
    if (!p.stockDate || p.stockDate === p.date) return p;
    const [a, b] = p.stockDate < p.date ? [p.stockDate, p.date] : [p.date, p.stockDate];
    return inventories.some((i) => i.countDate >= a && i.countDate < b) ? { ...p, date: p.stockDate } : p;
  });
}
/**
 * C19-390 : les inventaires rangent un produit dans sa catégorie actuelle. Entre deux inventaires, ses achats la suivent, sinon un
 * produit reclassé aurait son stock en boissons et ses achats en alimentaire. Les autres jours gardent la catégorie de la facture.
 */
function stockCategories(purchases: readonly CogsPurchaseInput[], chain: readonly InventorySnapshot[]) {
  const first = chain[0]!.countDate,
    last = chain[chain.length - 1]!.countDate;
  return purchases.map((p) =>
    p.stockCategory && p.date > first && p.date <= last ? { ...p, category: p.stockCategory } : p,
  );
}
const isTransfer = (p: CogsPurchaseInput) => p.source === "transfer";

/**
 * FIN-RESULT-001 : entre deux inventaires validés voisins, pour chaque (établissement, catégorie du coût des marchandises),
 * remplace les achats par des charges synthétiques de consommation couvrant [Ik + 1 ; Ik+1], que le moteur proratise
 * ensuite sur la fenêtre (FIN-ALLOC-001). Les autres achats restent datés du jour de la facture. Les transferts entre
 * établissements d'un segment restent datés du jour du transfert (charge « stock_transfer »), hors part proratisée :
 * la consommation du segment est inchangée sur sa durée, et un transfert s'annule toujours à l'échelle de l'organisation.
 * `purchases` doit couvrir la fenêtre élargie [min(début, I0 + 1) ; max(fin, In)].
 */
export function costOfGoodsInputs(input: {
  period: Period;
  establishmentIds: readonly string[];
  inventories: readonly InventorySnapshot[];
  purchases: readonly CogsPurchaseInput[];
}): { expenses: ExpenseInput[]; detail: CogsByEstablishment[] } {
  const { period } = input;
  const inWindow = (d: string) => d >= period.from && d <= period.to;
  const expenses: ExpenseInput[] = [];
  const detail: CogsByEstablishment[] = [];

  for (const est of input.establishmentIds) {
    const counted = input.inventories.filter((i) => i.establishmentId === est);
    const dated = entryDates(
      input.purchases.filter((p) => p.establishmentId === est),
      counted,
    );
    const found = inventoryChain(counted, period);
    if (!found.chain) {
      const used = dated.filter((p) => inWindow(p.date));
      for (const p of used) expenses.push(purchaseExpense(p));
      detail.push({
        establishmentId: est,
        method: "purchases",
        reason: `Achats à la date de facture : ${found.reason}.`,
        inventories: [],
        segments: [],
        fallbackCategories: [],
        reliability: "medium",
        warnings: [],
        transferIds: [...new Set(used.filter(isTransfer).map((p) => p.invoiceId))],
      });
      continue;
    }
    const transferIds = new Set<string>();
    const chain = found.chain;
    const purchases = stockCategories(dated, chain);
    const segments: CogsSegment[] = [];
    const fallbackCategories: { category: ExpenseCategory; reason: string }[] = [];
    const warnings: string[] = [];
    const notes: string[] = [];
    for (const category of COGS_CATEGORIES) {
      const missingIn = chain.filter((i) => i.byCategory[category] === undefined);
      const label = COGS_CATEGORY_LABEL[category] ?? category;
      const counts = (i: InventorySnapshot) => i.byCategory[category] !== undefined;
      if (!chain.some((i, k) => k > 0 && counts(i) && counts(chain[k - 1]!))) {
        fallbackCategories.push({
          category,
          reason:
            missingIn.length === chain.length
              ? `${label} : achats à la date de facture (catégorie absente des inventaires)`
              : `${label} : achats à la date de facture (catégorie absente de l'inventaire ${missingIn.map((i) => `du ${fr(i.countDate)}`).join(", ")})`,
        });
        continue;
      }
      if (missingIn.length)
        notes.push(
          `${label} : achats à la date de facture autour de l'inventaire ${missingIn.map((i) => `du ${fr(i.countDate)}`).join(", ")} (catégorie absente).`,
        );
      for (let k = 0; k + 1 < chain.length; k++) {
        const a = chain[k]!,
          b = chain[k + 1]!;
        if (!counts(a) || !counts(b)) continue;
        const inSeg = purchases.filter((p) => p.category === category && p.date > a.countDate && p.date <= b.countDate);
        const bought = Money.sum(inSeg.map((p) => Money.of(p.amountHt)));
        const moved = Money.sum(inSeg.filter(isTransfer).map((p) => Money.of(p.amountHt)));
        for (const p of inSeg) if (isTransfer(p)) transferIds.add(p.invoiceId);
        const opening = Money.of(a.byCategory[category]!),
          closing = Money.of(b.byCategory[category]!);
        const consumption = opening.add(bought).sub(closing);
        const seg: CogsSegment = {
          establishmentId: est,
          category,
          openingId: a.id,
          closingId: b.id,
          openingDate: a.countDate,
          closingDate: b.countDate,
          from: addDays(a.countDate, 1),
          to: b.countDate,
          opening: opening.toStorage(),
          purchases: bought.toStorage(),
          transfers: moved.toStorage(),
          closing: closing.toStorage(),
          consumption: consumption.toStorage(),
        };
        segments.push(seg);
        if (consumption.isNegative())
          warnings.push(
            `Consommation négative (${COGS_CATEGORY_LABEL[category] ?? category}, du ${fr(seg.from)} au ${fr(seg.to)}) : vérifier les inventaires ou les avoirs.`,
          );
        // Les transferts sont des faits datés : sortis de la consommation proratisée et comptés au jour du transfert,
        // pour que la sortie (A) et l'entrée (B) se compensent sur toute période, quelle que soit la méthode de chaque côté.
        expenses.push({
          id: `conso:${a.id}:${b.id}:${category}`,
          source: "consumption",
          establishmentId: est,
          category,
          periodStart: seg.from,
          periodEnd: seg.to,
          amountHt: consumption.sub(moved).toStorage(),
          status: "estimated",
        });
        for (const p of inSeg) if (isTransfer(p) && inWindow(p.date)) expenses.push(purchaseExpense(p));
      }
    }
    // Achats hors coût des marchandises, catégories non inventoriées et jours sans inventaire de part et d'autre : date de facture.
    const covered = (p: CogsPurchaseInput) =>
      segments.some((s) => s.category === p.category && p.date >= s.from && p.date <= s.to);
    for (const p of purchases) {
      if (!inWindow(p.date) || covered(p)) continue;
      expenses.push(purchaseExpense(p));
      if (isTransfer(p)) transferIds.add(p.invoiceId);
    }

    const exact =
      !notes.length &&
      chain[0]!.countDate === addDays(period.from, -1) &&
      chain[chain.length - 1]!.countDate === period.to;
    const joursAuxAchats = found.uncovered.map((u) =>
      u.from === u.to ? `le ${fr(u.from)}` : `du ${fr(u.from)} au ${fr(u.to)}`,
    );
    if (segments.length && joursAuxAchats.length)
      notes.unshift(
        `Marchandises comptées à la date de facture ${joursAuxAchats.join(" et ")} : pas d'inventaire validé ${found.uncovered.length > 1 ? "de part et d'autre" : found.uncovered[0]!.from === period.from ? "avant" : "après"}.`,
      );
    const method: CogsMethod = !segments.length ? "purchases" : exact ? "stock_variation" : "stock_variation_prorata";
    const reliability: Reliability = !segments.length ? "medium" : warnings.length ? "low" : exact ? "high" : "medium";
    const reason = !segments.length
      ? "Achats à la date de facture : ni les achats alimentaires ni les boissons ne figurent dans les inventaires."
      : `Variation de stock (stock initial + achats − stock final), ${found.reason}${exact ? "" : joursAuxAchats.length ? ", et achats à la date de facture pour les autres jours" : ", proratisée aux jours de la période"}.`;
    detail.push({
      establishmentId: est,
      method,
      reason,
      inventories: chain.map((i) => ({ id: i.id, countDate: i.countDate })),
      segments,
      fallbackCategories,
      reliability,
      warnings: [...notes, ...warnings],
      transferIds: [...transferIds],
    });
  }
  return { expenses, detail };
}
