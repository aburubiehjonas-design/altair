import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSuppliers } from "@/lib/services/purchasing/purchases";
import { listItemRefs } from "@/lib/services/purchasing/purchases-read";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers";
import {
  CREDIT_REASONS,
  suggestionsFromInvoice,
  suggestionsFromOrder,
  type CreditSuggestion,
} from "@/lib/services/finance/credit-requests";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { CreditRequestForm } from "../credit-forms";

export const metadata: Metadata = { title: "Nouvelle demande d'avoir" };

export default async function NewCreditRequestPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [suppliers, items] = await Promise.all([listSuppliers(s.ctx), listItemRefs(s.ctx)]);
  let supplierId =
    typeof sp.fournisseur === "string" && suppliers.some((x) => x.id === sp.fournisseur)
      ? sp.fournisseur
      : suppliers.length === 1
        ? suppliers[0]!.id
        : "";
  let establishmentId = scope.selection === "all" ? (scope.establishments[0]?.id ?? "") : scope.selection;
  let purchaseOrderId: string | null = null,
    invoiceId: string | null = null,
    reference: string | null = null;
  let initial: CreditSuggestion[] = [],
    received: CreditSuggestion[] = [];
  if (typeof sp.commande === "string") {
    const r = await suggestionsFromOrder(s.ctx, sp.commande);
    if (r) {
      ({ supplierId, establishmentId } = r.order);
      purchaseOrderId = r.order.id;
      initial = r.suggestions;
      received = r.received;
      reference = `Commande ${r.order.number ?? ""}${r.order.deliveryNoteNumber ? ` · BL ${r.order.deliveryNoteNumber}` : ""}${r.suggestions.length ? "" : r.hasBackorder ? " · rien à réclamer, le reste suit dans un reliquat" : " · aucun écart détecté à la réception"}${r.pennylane?.added ? ` · ${r.pennylane.added} ligne${r.pennylane.added > 1 ? "s" : ""} reprise${r.pennylane.added > 1 ? "s" : ""} de la facture Pennylane ${r.pennylane.number ?? ""}`.trimEnd() : ""}`;
    }
  } else if (typeof sp.facture === "string") {
    const r = await suggestionsFromInvoice(s.ctx, sp.facture);
    if (r) {
      ({ supplierId, establishmentId } = r.invoice);
      invoiceId = r.invoice.id;
      received = r.received;
      reference = `Facture ${r.invoice.invoiceNumber} : ajoutez les produits concernés`;
    }
  }
  // Prix mercuriale du fournisseur (v0.250) : préremplit « Prix mercuriale » d'une erreur de prix.
  const offers = supplierId
    ? await offerPricesFor(
        s.ctx,
        supplierId,
        items.map((i) => ({ id: i.id, unit: i.unit, supplierRef: null })),
      )
    : new Map();
  const mercuriale = Object.fromEntries([...offers].filter(([, o]) => o.price).map(([k, o]) => [k, o.price!]));
  // Un fournisseur archivé lié à la commande reste sélectionnable.
  const supplierOptions = suppliers.some((x) => x.id === supplierId)
    ? suppliers
    : [
        ...suppliers,
        ...(await listSuppliers(s.ctx, { includeArchived: true, includeDeleted: true })).filter(
          (x) => x.id === supplierId,
        ),
      ];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Nouvelle demande d'avoir"
        description="Listez ce que le fournisseur doit vous rembourser. Erreur de prix : indiquez le prix mercuriale et le prix du BL, la différence est calculée. Vous l'enverrez ensuite au fournisseur d'un clic."
        actions={
          <Link href="/achats/avoirs" className="text-sm text-muted hover:text-fg">
            ← Demandes d&apos;avoir
          </Link>
        }
      />
      <Card>
        {!scope.establishments.length ? (
          <EmptyState title="Aucun établissement accessible" />
        ) : !supplierOptions.length ? (
          <EmptyState
            title="Aucun fournisseur"
            action={
              <Link href="/fournisseurs" className={buttonClass("primary", "sm")}>
                Créer un fournisseur
              </Link>
            }
          />
        ) : (
          <CreditRequestForm
            establishments={scope.establishments}
            suppliers={supplierOptions.map((x) => ({ id: x.id, name: x.name }))}
            items={items}
            reasons={CREDIT_REASONS}
            defaults={{ establishmentId, supplierId, requestDate: todayParis(), purchaseOrderId, invoiceId }}
            initialLines={initial}
            receivedLines={received}
            reference={reference}
            canAdjustStock={hasPermission(s.ctx, "stock.manage")}
            mercuriale={mercuriale}
          />
        )}
      </Card>
    </>
  );
}
