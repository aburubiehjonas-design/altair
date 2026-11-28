import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInventory, lastPrices, listItems } from "@/lib/services/stock";
import { EXPENSE_CATEGORIES, Money, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { Alert, Badge, Button, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { CountForm } from "../../forms";
import { deleteDraftAction } from "../../actions";

export const metadata: Metadata = { title: "Inventaire" };
const day = (d: string) => d.split("-").reverse().join("/");
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export default async function InventoryPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("stock.view");
  const { id } = await params;
  const data = await getInventory(s.ctx, id);
  if (!data) notFound();
  const { inv, lines } = data;
  const draft = inv.status === "draft";
  const canManage = hasPermission(s.ctx.role, "stock.manage");
  let rows: Parameters<typeof CountForm>[0]["rows"] = [];
  if (draft && canManage) {
    const items = await listItems(s.ctx);
    const prices = await lastPrices(s.ctx, [inv.establishmentId], inv.countDate, items.map((i) => i.id));
    const counted = new Map(lines.map((l) => [l.line.itemId, l.line.quantity]));
    rows = items.map((i) => ({ itemId: i.id, name: i.name, unit: i.unit, categoryLabel: catLabel(i.category), quantity: counted.has(i.id) ? formatQuantity(counted.get(i.id)!) : "", lastPrice: prices.has(i.id) ? `${formatUnitPrice(prices.get(i.id)!.price)} / ${i.unit}` : null }));
  }
  return (
    <>
      <PageHeader eyebrow="Inventaire" title={`${data.establishmentName} · ${day(inv.countDate)}`} description={inv.label ?? undefined}
        actions={<div className="flex items-center gap-3">{draft ? <Badge tone="warning">Brouillon</Badge> : <Badge tone="success">Validé</Badge>}<Link href="/stocks/inventaires" className="text-sm text-muted hover:text-fg">← Inventaires</Link></div>} />
      {draft && canManage ? (
        <Card>
          <CardTitle hint="Saisissez les quantités réellement présentes ce jour-là.">Comptage</CardTitle>
          {!rows.length ? <EmptyState title="Aucun article à compter">Les articles viennent des lignes de factures d&apos;achat avec « Suivi prix ». Saisissez d&apos;abord vos factures.</EmptyState> : <CountForm id={inv.id} rows={rows} />}
          <form action={deleteDraftAction} className="mt-6 border-t border-border pt-4">
            <input type="hidden" name="id" value={inv.id} />
            <Button type="submit" variant="ghost" size="sm">Supprimer ce brouillon</Button>
          </form>
        </Card>
      ) : (
        <Card>
          <CardTitle hint={inv.validatedAt ? `Validé le ${inv.validatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}` : undefined}
            action={inv.totalValue ? <span className="num text-lg font-semibold">{formatEUR(Money.of(inv.totalValue))} HT</span> : undefined}>Stock compté</CardTitle>
          {draft && <div className="mb-4"><Alert tone="info" title="Inventaire en cours de saisie" /></div>}
          {!lines.length ? <EmptyState title="Aucune ligne" /> : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Article</th><th>Catégorie</th><th className="text-right">Quantité</th><th className="text-right">Coût unitaire HT</th><th className="text-right">Valeur HT</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.line.id}>
                      <td>{l.name}</td><td className="text-xs text-muted">{catLabel(l.category)}</td>
                      <td className="num text-right">{formatQuantity(l.line.quantity)} {l.unit}</td>
                      <td className="num text-right">{l.line.unitCost ? formatUnitPrice(l.line.unitCost) : "—"}</td>
                      <td className="num text-right">{l.line.value ? formatEUR(Money.of(l.line.value)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-[11px] text-muted">Valeur = quantité × dernier prix d&apos;achat HT connu à la date du comptage (factures non annulées de cet établissement), arrondie au centime par ligne.</p>
        </Card>
      )}
    </>
  );
}
