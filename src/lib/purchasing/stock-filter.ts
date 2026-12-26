import { trouveMots } from "@/lib/format/sans-accent";
import { closeNames } from "@/lib/purchasing/product-search";
import type { StockRow } from "@/lib/services/purchasing/stocks-niveaux";

/** Sans mouvement depuis plus de… jours. */
export const STALE_DAYS = 90;

export interface StockFilter {
  q: string;
  famille: string;
  zone: string;
  vue: string;
}
/** Filtres lus dans l'adresse, les mêmes pour la page Stock et pour son export. */
export const stockFilter = (get: (key: string) => string | null | undefined): StockFilter => ({
  q: get("q")?.trim() ?? "",
  famille: get("famille") ?? "",
  zone: get("zone") ?? "",
  vue: get("vue") || "tous",
});
export const isFiltered = (f: StockFilter) => !!(f.q || f.famille || f.zone || f.vue !== "tous");

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Produits retenus par les filtres de la page Stock. L'export passe par ici : « En alerte » affichait 12 produits et le fichier
 * en contenait 600 (C03-303). `close` : aucun nom ne correspond, les plus proches sont montrés.
 */
export function filterStock<
  R extends Pick<StockRow, "status" | "lastMovement"> & {
    item: Pick<StockRow["item"], "name" | "supplierRef" | "barcode" | "family" | "storageZone">;
  },
>(all: readonly R[], f: StockFilter, today: string): { rows: R[]; close: boolean } {
  const q = f.q.toLowerCase();
  const matches = (r: R) =>
    trouveMots(`${r.item.name} ${r.item.supplierRef ?? ""}`, q) || (r.item.barcode ?? "") === q.replace(/\s/g, "");
  const close =
    q && !all.some(matches)
      ? closeNames(
          all.map((r) => r.item.name),
          q,
        )
      : null;
  const rows = all.filter(
    (r) =>
      (!q || (close ? close.has(r.item.name) : matches(r))) &&
      (!f.famille || r.item.family === f.famille) &&
      (!f.zone || r.item.storageZone === f.zone) &&
      (f.vue === "tous" ||
        (f.vue === "alertes" && (r.status === "rupture" || r.status === "sous_minimum")) ||
        (f.vue === "sans-mouvement" && (!r.lastMovement || daysBetween(r.lastMovement, today) > STALE_DAYS))),
  );
  return { rows, close: !!close };
}
