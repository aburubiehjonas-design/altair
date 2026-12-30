import { EXPENSE_CATEGORIES, Money } from "@/lib/finance";
import { frDecimal, type ExportTable } from "@/lib/purchasing/mercuriale-export";
import { INVENTORY_GROUPS, inventoryGroupOf, inventoryTotals } from "@/lib/stock/inventory-groups";
import { fileSlug } from "@/lib/web/csv";

const MISSING = "Donnée manquante";
const day = (iso: string) => iso.split("-").reverse().join("/");
const categoryLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export interface InventoryExportLine {
  name: string;
  unit: string;
  category: string;
  zone: string | null;
  quantity: string;
  unitCost: string | null;
  value: string | null;
}

/**
 * Inventaire validé à remettre au comptable (C03-304) : chaque produit compté, son coût et sa valeur, puis les totaux de la page.
 * Le coût garde ses six décimales : arrondi, quantité × coût ne redonnait pas toujours la valeur écrite à côté.
 */
export function inventoryExport(
  inv: { countDate: string; label: string | null; validatedAt: Date | null },
  establishment: string,
  lines: readonly InventoryExportLine[],
  opts: { withNote?: boolean } = {},
): ExportTable {
  const groups = INVENTORY_GROUPS.map((g) => g.code);
  const sorted = [...lines].sort(
    (a, b) =>
      groups.indexOf(inventoryGroupOf(a.category)) - groups.indexOf(inventoryGroupOf(b.category)) ||
      a.name.localeCompare(b.name, "fr"),
  );
  const totals = inventoryTotals([...lines]);
  const missing = lines.filter((l) => l.value === null).length;
  const euros = (m: Money) => frDecimal(m.toFixed(), 2);
  const total = (label: string, value: string) => [label, "", "", "", "", "", value];
  const validated = inv.validatedAt?.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const totalRows = [
    ...totals.groups
      .filter((g) => g.lines)
      .map((g) => total(`Total ${g.label.toLowerCase()}`, g.lines === g.missing ? MISSING : euros(g.value))),
    total("Total de l'inventaire HT", lines.length && missing === lines.length ? MISSING : euros(totals.total)),
  ];
  const title = `Inventaire du ${day(inv.countDate)}`;
  const subtitle = [establishment, validated && `validé le ${validated}`, inv.label].filter(Boolean).join(" · ");
  const note =
    "Valeur = quantité × coût unitaire HT retenu à la validation, arrondie au centime par ligne." +
    (missing
      ? ` ${missing} produit${missing > 1 ? "s comptés n'ont" : " compté n'a"} pas de prix connu : ${missing > 1 ? "leur" : "sa"} valeur manque au total.`
      : "");
  // C07-284 : comme le PDF, le fichier Excel dit de quel restaurant et de quel jour il parle, et quels prix manquent.
  const under = opts.withNote ? [note, `${title} · ${subtitle}`] : [];
  return {
    title,
    subtitle,
    fileBase: `inventaire-${fileSlug(establishment)}-${inv.countDate}`,
    head: ["Article", "Catégorie", "Zone", "Quantité", "Unité", "Coût unitaire HT", "Valeur HT"],
    money: ["Coût unitaire HT", "Valeur HT"],
    widths: [2.6, 1.3, 1.1, 0.8, 0.7, 1.1, 1.1],
    rows: [
      ...sorted.map((l) => [
        l.name,
        categoryLabel(l.category),
        l.zone,
        frDecimal(l.quantity, 4),
        l.unit,
        l.unitCost === null ? MISSING : frDecimal(l.unitCost, 6),
        l.value === null ? MISSING : frDecimal(l.value, 2),
      ]),
      ...totalRows,
      ...under.map((x) => [x, "", "", "", "", "", ""]),
    ],
    tail: totalRows.length + under.length,
    footer: "valeurs HT · exporté via ALTAIR",
    note,
  };
}
