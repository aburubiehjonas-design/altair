import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInventory, lastPrices, listItems } from "@/lib/services/stock";
import { stockLevels } from "@/lib/services/products";
import { lateOrders } from "@/lib/services/orders";
import { EXPENSE_CATEGORIES, Money, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { Alert, Badge, Button, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { CountForm, type CountRow } from "./count-form";
import { deleteDraftAction } from "../../actions";

export const metadata: Metadata = { title: "Inventaire" };
const day = (d: string) => d.split("-").reverse().join("/");
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;
/** Libellés courts pour les filtres du comptage (sur le modèle Solide / Liquide / Hygiène). */
const SHORT: Record<string, string> = { food: "Alimentaire", beverage: "Boissons", cleaning_maintenance: "Hygiène et entretien" };

export default async function InventoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ import?: string }> }) {
  const s = await requirePage("stock.view");
  const central = isCentralPurchasing(s.user);
  const { id } = await params;
  const imported = (await searchParams).import === "1";
  const data = await getInventory(s.ctx, id);
  if (!data) notFound();
  const { inv, lines } = data;
  const draft = inv.status === "draft";
  const canManage = hasPermission(s.ctx, "stock.manage");
  let rows: CountRow[] = [];
  let late: Awaited<ReturnType<typeof lateOrders>> = [];
  if (draft && canManage) {
    const items = await listItems(s.ctx);
    const [prices, levels] = await Promise.all([
      lastPrices(s.ctx, [inv.establishmentId], inv.countDate, items.map((i) => i.id)),
      stockLevels(s.ctx, inv.establishmentId, { asOf: inv.countDate, theoretical: true }),
    ]);
    late = await lateOrders(s.ctx, [inv.establishmentId]);
    const theo = new Map(levels.map((l) => [l.item.id, l.quantity]));
    // Attendu selon les ventes (stock compté − consommation théorique des ventes × fiches), seulement pour un produit couvert.
    const expected = new Map(levels.map((l) => [l.item.id, l.theoretical?.covered && l.theoretical.quantity !== null ? l.theoretical.quantity : null]));
    const counted = new Map(lines.map((l) => [l.line.itemId, l.line.quantity]));
    rows = items.map((i) => ({
      itemId: i.id, name: i.name, unit: i.unit, category: i.category, categoryLabel: SHORT[i.category] ?? catLabel(i.category),
      family: i.family, zone: i.storageZone, packLabel: i.packLabel, packSize: i.packSize,
      quantity: counted.get(i.id) ?? "",
      theoretical: theo.get(i.id)?.toString() ?? null,
      expected: expected.get(i.id)?.toString() ?? null,
      lastPrice: prices.has(i.id) ? `${formatUnitPrice(prices.get(i.id)!.price)} / ${i.unit}` : null,
      barcode: i.barcode,
    }));
  }
  return (
    <>
      <PageHeader eyebrow="Inventaire" title={`${data.establishmentName} · ${day(inv.countDate)}`} description={inv.label ?? undefined}
        actions={<div className="flex items-center gap-3">{draft ? <Badge tone="warning">Brouillon</Badge> : <Badge tone="success">Validé</Badge>}<Link href="/stocks/inventaires" className="text-sm text-muted hover:text-fg">← Inventaires</Link></div>} />
      {draft && canManage ? (
        <Card>
          <CardTitle hint="Saisissez les quantités réellement présentes ce jour-là.">Comptage</CardTitle>
          <div className="mb-4 space-y-2">
            {imported && <Alert tone="success" title="Inventaire importé en brouillon.">Vérifiez les quantités ci-dessous (vous pouvez les corriger), puis validez : l&apos;inventaire sera alors figé et servira de stock de départ.</Alert>}
            {late.length > 0 && (
              <Alert tone="warning" title={`${late.length} commande${late.length > 1 ? "s" : ""} en retard de réception`}>
                Si la marchandise est déjà arrivée, <Link href="/achats/commandes?statut=ouvertes" className="underline underline-offset-2">réceptionnez-la</Link> avant de compter, sinon le stock théorique sera faux.
              </Alert>
            )}
            <p className="text-xs text-muted">Comptez de préférence à la fermeture, avant les livraisons du lendemain. Le stock théorique = dernier inventaire validé + achats − pertes ; « attendu selon les ventes » retire en plus ce que les ventes de caisse ont consommé d&apos;après les fiches (estimation, produits associés à une fiche seulement).</p>
          </div>
          {!rows.length ? <EmptyState title="Aucun produit à compter" action={central ? <Link href="/stocks/produits/nouveau" className="text-sm text-accent underline underline-offset-2">Créer un produit</Link> : undefined}>{central ? <>Créez vos produits (ou saisissez une facture d&apos;achat) pour pouvoir les compter.</> : "Les produits de votre compte apparaîtront ici dès qu'ils seront ajoutés par ALTAIR."}</EmptyState> : <CountForm id={inv.id} rows={rows} />}
          <form action={deleteDraftAction} className="mt-6 border-t border-border pt-4">
            <input type="hidden" name="id" value={inv.id} />
            <Button type="submit" variant="ghost" size="sm">Supprimer ce brouillon</Button>
          </form>
        </Card>
      ) : (
        <Card>
          <CardTitle hint={inv.validatedAt ? `Validé le ${inv.validatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}` : undefined}
            action={inv.totalValue ? <span className="num text-[17px] font-bold tracking-[-0.02em] text-fg">{formatEUR(Money.of(inv.totalValue))} HT</span> : undefined}>Stock compté</CardTitle>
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
          <p className="mt-3 text-xs text-muted">Valeur = quantité × coût unitaire HT retenu à la validation selon la méthode de valorisation de l&apos;organisation (dernier prix, CUMP ou FIFO), arrondie au centime par ligne.</p>
        </Card>
      )}
    </>
  );
}
