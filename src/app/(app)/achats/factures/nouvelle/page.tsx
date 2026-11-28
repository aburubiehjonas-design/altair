import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/services/purchases";
import { listTrackedItemNames } from "@/lib/services/purchases-read";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { InvoiceForm } from "./invoice-form";

export const metadata: Metadata = { title: "Nouvelle facture d'achat" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [suppliers, items] = await Promise.all([listSuppliers(s.ctx), listTrackedItemNames(s.ctx)]);
  const wanted = typeof sp.fournisseur === "string" ? sp.fournisseur : "";
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Saisir une facture ou un avoir"
        description="Recopiez les lignes de la pièce reçue. Les totaux HT, TVA par taux et TTC sont calculés au centime par le moteur financier ; une pièce enregistrée n'est plus modifiable (annulation tracée)." />
      <Card>
        {!scope.establishments.length ? <EmptyState title="Aucun établissement accessible" /> : !suppliers.length ? (
          <EmptyState title="Aucun fournisseur" action={<Link href="/fournisseurs" className={buttonClass("primary", "sm")}>Créer un fournisseur</Link>}>Créez d&apos;abord la fiche du fournisseur.</EmptyState>
        ) : (
          <InvoiceForm
            establishments={scope.establishments}
            suppliers={suppliers.map((x) => ({ id: x.id, name: x.name, defaultCategory: x.defaultCategory, paymentTermsDays: x.paymentTermsDays }))}
            items={items}
            defaults={{ establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection, supplierId: suppliers.some((x) => x.id === wanted) ? wanted : suppliers[0]!.id, invoiceDate: todayParis() }}
          />
        )}
      </Card>
    </>
  );
}
