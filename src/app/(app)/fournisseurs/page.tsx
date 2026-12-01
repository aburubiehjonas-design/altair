import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSuppliers } from "@/lib/services/purchases";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { SupplierForm } from "./supplier-form";
import { supplierRatings } from "@/lib/services/supplier-rating";
import { listEstablishments } from "@/lib/services/structure";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { todayParis } from "@/lib/web/scope";

export const metadata: Metadata = { title: "Fournisseurs" };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ archives?: string }> }) {
  const s = await requirePage("purchases.view");
  const { archives } = await searchParams;
  const showArchived = archives === "1";
  const suppliers = await listSuppliers(s.ctx, { includeArchived: showArchived });
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const ratings = await supplierRatings(s.ctx, (await listEstablishments(s.ctx)).map((r) => r.e.id), todayParis());
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Fournisseurs" description="Base fournisseurs de l'organisation : coordonnées, délais de paiement, historique des factures." />
      <div className="grid items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardTitle hint={`${suppliers.length} fournisseur(s)`} action={<Link href={showArchived ? "/fournisseurs" : "/fournisseurs?archives=1"} className="text-xs text-muted hover:text-fg">{showArchived ? "Masquer les archivés" : "Afficher les archivés"}</Link>}>Liste</CardTitle>
          {!suppliers.length ? <EmptyState title="Aucun fournisseur">Créez vos fournisseurs habituels pour saisir leurs factures.</EmptyState> : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Nom</th><th>Note</th><th>Catégorie</th><th>Contact</th><th className="text-right">Délai</th></tr></thead>
                <tbody>
                  {suppliers.map((x) => (
                    <tr key={x.id}>
                      <td><Link href={`/fournisseurs/${x.id}`} className="font-medium hover:text-accent">{x.name}</Link>{x.archivedAt && <Badge className="ml-2">Archivé</Badge>}{x.city && <p className="text-xs text-muted">{x.city}</p>}</td>
                      <td><SupplierScoreBadge rating={ratings.get(x.id)} /></td>
                      <td className="text-xs text-muted">{EXPENSE_CATEGORIES.find((c) => c.code === x.defaultCategory)?.label}</td>
                      <td className="text-xs">{x.contactName ?? "—"}{x.phone && <><br /><a href={`tel:${x.phone}`} className="text-muted hover:text-fg">{x.phone}</a></>}</td>
                      <td className="num text-right">{x.paymentTermsDays != null ? `${x.paymentTermsDays} j` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {canManage && (
          <Card>
            <CardTitle>Nouveau fournisseur</CardTitle>
            <SupplierForm />
          </Card>
        )}
      </div>
    </>
  );
}
