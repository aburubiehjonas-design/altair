import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { todayParis } from "@/lib/web/scope";
import { dayAdd, proposedDelivery } from "@/lib/purchasing/order-day";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { NewOrderForm } from "../order-forms";

export const metadata: Metadata = { title: "Nouveau bon de commande" };

export default async function NewOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const suppliers = await listSuppliers(s.ctx);
  const wanted =
    typeof sp.fournisseur === "string" && suppliers.some((x) => x.id === sp.fournisseur)
      ? sp.fournisseur
      : suppliers.length === 1
        ? suppliers[0]!.id
        : "";
  const now = new Date();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Nouveau bon de commande"
        actions={
          <LienIci href="/achats/commandes" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Commandes
          </LienIci>
        }
      />
      <Card className="max-w-3xl">
        {!suppliers.length ? (
          <EmptyState
            title="Aucun fournisseur"
            action={
              <Link href="/fournisseurs" className={buttonClass("primary", "sm")}>
                Créer un fournisseur
              </Link>
            }
          />
        ) : !scope.establishments.length ? (
          <EmptyState title="Aucun établissement accessible" />
        ) : (
          <NewOrderForm
            establishments={scope.establishments}
            suppliers={suppliers.map((x) => ({
              id: x.id,
              name: x.name,
              cutoff: x.orderCutoff,
              lead: x.leadTimeDays,
              delivery: proposedDelivery(x, now),
            }))}
            defaults={{
              establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection,
              supplierId: wanted,
              expectedDate: dayAdd(todayParis(now), 1),
              today: todayParis(),
            }}
          />
        )}
      </Card>
    </>
  );
}
