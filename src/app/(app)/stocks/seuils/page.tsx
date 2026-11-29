import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { stockLevels } from "@/lib/services/products";
import { formatQuantity } from "@/lib/finance";
import { Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { SettingsForm } from "../product-forms";

export const metadata: Metadata = { title: "Seuils de stock" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("stock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  const rows = est ? await stockLevels(s.ctx, est) : [];
  const fam = typeof sp.famille === "string" ? sp.famille : "";
  const families = [...new Set(rows.map((r) => r.item.family).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, "fr"));
  const shown = rows.filter((r) => !fam || r.item.family === fam);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Stocks" title="Seuils de stock" description="Mise à jour en masse du stock minimum (alerte) et du stock cible (quantité à commander) de chaque produit, par établissement. Le seuil de surstock (jours de couverture) est facultatif : vide, le réglage de l'établissement s'applique." />
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          <div><label htmlFor="t-e" className="mb-1 block text-[11px] text-muted">Établissement</label><Select id="t-e" name="e" defaultValue={est} className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
          <div><label htmlFor="t-f" className="mb-1 block text-[11px] text-muted">Famille</label><Select id="t-f" name="famille" defaultValue={fam} className="h-9 text-[13px]"><option value="">Toutes</option>{families.map((f) => <option key={f}>{f}</option>)}</Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
        </form>
        <CardTitle hint="Laissez vide pour ne pas suivre de seuil.">{shown.length} produit{shown.length > 1 ? "s" : ""}</CardTitle>
        {!est || !shown.length ? <EmptyState title="Aucun produit" /> : (
          <SettingsForm establishmentId={est} rows={shown.map((r) => ({ itemId: r.item.id, name: r.item.name, unit: r.item.unit, family: r.item.family, minStock: r.minStock ? formatQuantity(r.minStock) : "", targetStock: r.targetStock ? formatQuantity(r.targetStock) : "", overstockDays: r.overstockDays === null ? "" : String(r.overstockDays) }))} />
        )}
      </Card>
    </>
  );
}
