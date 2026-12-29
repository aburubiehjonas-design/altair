import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listTrackedItemNames } from "@/lib/services/purchasing/purchases-read";
import { todayParis } from "@/lib/web/scope";
import { invoiceDraftKey } from "@/lib/purchasing/form-drafts";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import type { InvoicePrefill } from "./facture-commun";
import { InvoiceForm } from "./invoice-form";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { formatQuantity } from "@/lib/finance";

export const metadata: Metadata = { title: "Nouvelle facture d'achat" };

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("purchases.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [suppliers, items] = await Promise.all([listSuppliers(s.ctx), listTrackedItemNames(s.ctx)]);
  let wanted = typeof sp.fournisseur === "string" ? sp.fournisseur : "";
  let prefill: InvoicePrefill | undefined;
  let estDefault = scope.selection === "all" ? (scope.establishments[0]?.id ?? "") : scope.selection;
  if (typeof sp.commande === "string") {
    const o = await getOrder(s.ctx, sp.commande);
    if (o && o.order.status === "received" && !o.invoice) {
      wanted = o.order.supplierId;
      estDefault = o.order.establishmentId;
      prefill = {
        purchaseOrderId: o.order.id,
        orderNumber: o.order.number ?? "",
        lines: o.lines
          .filter((l) => l.line.receivedQuantity && Number(l.line.receivedQuantity) > 0)
          .map((l) => ({
            label: l.name,
            category: l.category,
            quantity: formatQuantity(l.line.receivedQuantity!).replace(",", "."),
            unit: l.unit,
            unitPriceHt: l.line.receivedUnitPriceHt!,
            vatRate: l.vatRate,
          })),
      };
    }
  }
  if (typeof sp.demande === "string") {
    const r = await getCreditRequest(s.ctx, sp.demande);
    if (r && (r.req.status === "open" || r.req.status === "sent" || r.req.status === "partial")) {
      wanted = r.req.supplierId;
      estDefault = r.req.establishmentId;
      prefill = {
        creditRequestId: r.req.id,
        requestNumber: r.req.number,
        kind: "credit_note",
        lines: r.lines.map(({ line: l }) => ({
          label: l.label,
          category: l.category,
          quantity: l.quantity.replace(/0+$/, "").replace(/\.$/, ""),
          unit: l.unit,
          unitPriceHt: l.unitPriceHt,
          vatRate: items.find((i) => i.name === l.label)?.vatRate ?? null,
        })),
      };
    }
  }
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Saisir une facture ou un avoir"
        description="Recopiez les lignes de la facture. ALTAIR calcule les totaux au centime. Une fois enregistrée, elle ne se modifie plus : en cas d'erreur, vous l'annulez, et l'annulation reste visible."
      />
      <Card>
        {!scope.establishments.length ? (
          <EmptyState title="Aucun établissement accessible" />
        ) : !suppliers.length ? (
          <EmptyState
            title="Aucun fournisseur"
            action={
              <Link href="/fournisseurs" className={buttonClass("primary", "sm")}>
                Créer un fournisseur
              </Link>
            }
          >
            Créez d&apos;abord la fiche du fournisseur.
          </EmptyState>
        ) : (
          <InvoiceForm
            establishments={scope.establishments}
            suppliers={suppliers.map((x) => ({
              id: x.id,
              name: x.name,
              defaultCategory: x.defaultCategory,
              paymentTermsDays: x.paymentTermsDays,
            }))}
            items={items}
            prefill={prefill}
            draftKey={invoiceDraftKey(
              s.ctx.organizationId,
              s.ctx.userId,
              prefill?.purchaseOrderId ?? prefill?.creditRequestId,
            )}
            defaults={{
              establishmentId: estDefault,
              supplierId: suppliers.some((x) => x.id === wanted)
                ? wanted
                : suppliers.length === 1
                  ? suppliers[0]!.id
                  : "",
              invoiceDate: todayParis(),
            }}
          />
        )}
      </Card>
    </>
  );
}
