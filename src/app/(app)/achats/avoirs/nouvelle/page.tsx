import { listDraftKey } from "@/lib/purchasing/form-drafts";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listItemRefs } from "@/lib/services/purchasing/purchases-read";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers-lecture";
import { CREDIT_REASONS, CREDIT_STATUS_LABELS } from "@/lib/services/finance/credit-requests-commun";
import { creditRequestsFor } from "@/lib/services/finance/credit-requests-lecture";
import {
  suggestionsFromInvoice,
  suggestionsFromOrder,
  type CreditSuggestion,
} from "@/lib/services/finance/credit-requests-propositions";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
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
  const notices: string[] = [];
  if (typeof sp.commande === "string") {
    const r = await suggestionsFromOrder(s.ctx, sp.commande);
    if (r) {
      ({ supplierId, establishmentId } = r.order);
      purchaseOrderId = r.order.id;
      initial = r.suggestions;
      received = r.received;
      reference = `Commande ${r.order.number ?? ""}${r.order.deliveryNoteNumber ? ` · BL ${r.order.deliveryNoteNumber}` : ""}${r.suggestions.length ? "" : r.hasBackorder ? " · rien à réclamer, le reste suit dans un reliquat" : " · aucun écart détecté à la réception"}${r.pennylane?.added ? ` · ${r.pennylane.added} ligne${r.pennylane.added > 1 ? "s" : ""} reprise${r.pennylane.added > 1 ? "s" : ""} de la facture Pennylane ${r.pennylane.number ?? ""}`.trimEnd() : ""}`;
      if (r.suggestions.some((x) => x.reason === "manquant"))
        notices.push("Facture pas encore connue : gardez un produit manquant seulement s'il vous est facturé.");
      if (r.notBilled.length)
        notices.push(`Pas livré et pas facturé, donc rien à réclamer : ${r.notBilled.join(", ")}.`);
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
  // Déjà demandé pour cette commande ou cette facture : dit avant la saisie, pour ne pas réclamer deux fois (C03-180).
  const already =
    purchaseOrderId || invoiceId
      ? (
          await creditRequestsFor(s.ctx, { orderId: purchaseOrderId ?? undefined, invoiceId: invoiceId ?? undefined })
        ).filter((x) => x.status !== "cancelled" && x.status !== "refused")
      : [];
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
          <LienIci href="/achats/avoirs" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Demandes d&apos;avoir
          </LienIci>
        }
      />
      {already.length > 0 && (
        <div className="mb-4" data-credit-already>
          <Alert tone="warning" title="Une demande existe déjà pour cette livraison">
            <ul className="space-y-1">
              {already.map((x) => (
                <li key={x.id}>
                  <Link href={`/achats/avoirs/${x.id}`} className="font-medium text-accent underline">
                    {x.number}
                  </Link>{" "}
                  · {CREDIT_STATUS_LABELS[x.status as keyof typeof CREDIT_STATUS_LABELS]} ·{" "}
                  {formatEUR(Money.of(x.totalHt))} HT
                </li>
              ))}
            </ul>
            Ne gardez ci-dessous que ce qui n&apos;a pas encore été réclamé.
          </Alert>
        </div>
      )}
      {notices.map((n) => (
        <div key={n} className="mb-4">
          <Alert tone="info" title={n} />
        </div>
      ))}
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
            draftKey={listDraftKey(
              "avoir",
              s.ctx.organizationId,
              s.ctx.userId,
              purchaseOrderId ?? invoiceId ?? "libre",
            )}
          />
        )}
      </Card>
    </>
  );
}
