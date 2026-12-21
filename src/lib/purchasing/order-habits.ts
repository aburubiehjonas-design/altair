import { D } from "@/lib/finance";

/**
 * Habitudes de commande (lot 2 Achats, A-14 et A-15) : sans aucun seuil réglé, les quantités se déduisent
 * des commandes envoyées ces dernières semaines. Règle pure, testée dans tests/unit/order-habits.test.ts.
 *
 * - Un produit est « habituel » chez un fournisseur s'il figure dans au moins 2 bons envoyés sur la fenêtre.
 * - Quantité habituelle = médiane des quantités commandées (en colis quand la ligne en a, sinon en unité de stock),
 *   arrondie au colis entier supérieur.
 * - Il est « à recommander » quand l'intervalle médian entre deux commandes est atteint (à 1 jour près)
 *   depuis le dernier bon qui le contient (envoyé, confirmé ou reçu : un bon jamais réceptionné ne bloque pas la suggestion).
 */
export interface HabitLine {
  itemId: string;
  supplierId: string;
  /** Jour de commande (AAAA-MM-JJ, Paris). */
  day: string;
  /** Colis commandés si la ligne en a, sinon null. */
  packs: string | null;
  packSize: string | null;
  /** Quantité en unité de stock. */
  quantity: string;
}

export interface Habit {
  itemId: string;
  supplierId: string;
  /** Nombre de bons où il figure. */
  orders: number;
  /** Quantité habituelle en colis de la fiche quand il y en a, sinon en unité de stock. */
  usual: string;
  /** Unité de « usual » : colis (packs) ou unité de stock. */
  inPacks: boolean;
  /** Intervalle médian entre deux commandes, en jours (null si un seul jour de commande). */
  everyDays: number | null;
  lastDay: string;
  /** À recommander aujourd'hui. */
  due: boolean;
}

export const HABIT_WINDOW_DAYS = 56;
export const HABIT_MIN_ORDERS = 2;

const dayNum = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000);

function median(values: D[]): D {
  const s = [...values].sort((a, b) => a.comparedTo(b));
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : s[m - 1]!.plus(s[m]!).div(2);
}

/** Taille de colis de la fiche (null ou ≤ 1 : pas de colis). */
const packOf = (size: string | null | undefined) => (size && new D(size).gt(1) ? new D(size) : null);

/** Lignes d'un produit chez un fournisseur, déjà regroupées (par la base, ou par `orderHabits`). */
export interface HabitGroup {
  itemId: string;
  supplierId: string;
  /** Quantité de chaque ligne, en unité de stock (une entrée par ligne de bon). */
  quantities: readonly string[];
  /** Jours de commande (AAAA-MM-JJ, Paris), doublons permis. */
  days: readonly string[];
  /** Taille de colis retenue (celle de la fiche) ; null ou ≤ 1 : pas de colis. */
  pack: string | null;
}

/**
 * @param lines lignes des bons envoyés sur la fenêtre (hors annulés, hors brouillons)
 * @param itemPack taille de colis actuelle de chaque fiche (pour exprimer la quantité dans les colis de la fiche)
 */
export function orderHabits(
  lines: readonly HabitLine[],
  today: string,
  itemPack: ReadonlyMap<string, string | null> = new Map(),
): Habit[] {
  const groups = new Map<string, HabitLine[]>();
  for (const l of lines) {
    const k = `${l.itemId}|${l.supplierId}`;
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  return habitsFromGroups(
    [...groups.values()].map((g) => ({
      itemId: g[0]!.itemId,
      supplierId: g[0]!.supplierId,
      quantities: g.map((l) => l.quantity),
      days: g.map((l) => l.day),
      pack: itemPack.has(g[0]!.itemId) ? (itemPack.get(g[0]!.itemId) ?? null) : g[0]!.packSize,
    })),
    today,
  );
}

/** Même règle à partir de groupes déjà faits (audit vitesse du 21/12 : la base regroupe, ~100 lignes au lieu de ~1 100). */
export function habitsFromGroups(groups: readonly HabitGroup[], today: string): Habit[] {
  const out: Habit[] = [];
  const t = dayNum(today);
  for (const g of groups) {
    if (g.quantities.length < HABIT_MIN_ORDERS) continue;
    const days = [...new Set(g.days)].sort();
    const { itemId, supplierId } = g;
    const pack = packOf(g.pack);
    // Quantité de chaque bon ramenée aux colis de la fiche (ou à l'unité de stock si la fiche n'a pas de colis).
    const qty = g.quantities.map((q) => (pack ? new D(q).div(pack) : new D(q)));
    let usual = median(qty);
    usual = pack ? usual.ceil() : usual.toDecimalPlaces(usual.gte(10) ? 0 : 2, D.ROUND_UP);
    if (usual.lte(0)) continue;
    const gaps = days.slice(1).map((d, i) => dayNum(d) - dayNum(days[i]!));
    const everyDays = gaps.length ? median(gaps.map((x) => new D(x))).toNumber() : null;
    const lastDay = days[days.length - 1]!;
    const due = everyDays !== null && t - dayNum(lastDay) >= Math.max(1, Math.round(everyDays) - 1);
    out.push({
      itemId,
      supplierId,
      orders: g.quantities.length,
      usual: usual.toString(),
      inPacks: !!pack,
      everyDays,
      lastDay,
      due,
    });
  }
  return out.sort((a, b) => b.orders - a.orders || a.itemId.localeCompare(b.itemId));
}

/** Habitude la plus fréquente par produit (un produit commandé chez deux fournisseurs garde le plus habituel). */
export function habitByItem(habits: readonly Habit[]): Map<string, Habit> {
  const m = new Map<string, Habit>();
  for (const h of habits) {
    const cur = m.get(h.itemId);
    if (!cur || h.orders > cur.orders || (h.orders === cur.orders && h.lastDay > cur.lastDay)) m.set(h.itemId, h);
  }
  return m;
}
