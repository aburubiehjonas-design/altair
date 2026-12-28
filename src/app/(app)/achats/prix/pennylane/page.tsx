import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { lireMessage } from "@/lib/web/message-signe";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylanePriceReview } from "@/lib/services/finance/pennylane-prices";
import { Alert, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { AConfirmer, ChoixDuRestaurant, PrixTires } from "./parties";

export const metadata: Metadata = { title: "Prix depuis Pennylane" };
export default async function PennylanePricesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.selection !== "all" ? scope.selection : null;
  const canEdit = hasPermission(s.ctx, "purchases.manage");
  const review = est ? await pennylanePriceReview(s.ctx, est) : null;
  const ok = lireMessage(s.user.id, sp.ok),
    err = lireMessage(s.user.id, sp.err);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Prix depuis Pennylane"
        description="ALTAIR lit les prix dans vos factures Pennylane et met à jour chaque produit. Le coût de vos plats suit donc tout seul. Une ligne douteuse ? Confirmez-la une fois : ALTAIR s'en souvient pour les prochaines factures de ce fournisseur."
        actions={
          <Link href="/achats/prix" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Historique des prix
          </Link>
        }
      />
      {ok && (
        <div className="mb-4">
          <Alert tone="success" title={ok} />
        </div>
      )}
      {err && (
        <div className="mb-4">
          <Alert tone="danger" title={err} />
        </div>
      )}
      {scope.establishments.length > 1 && <ChoixDuRestaurant ests={scope.establishments} est={est} />}
      {!review ? (
        <EmptyState title="Aucun établissement">Créez un établissement et reliez Pennylane dans Connexions.</EmptyState>
      ) : !review.invoices ? (
        <EmptyState
          title="Aucune facture fournisseur lue"
          action={
            s.tablet ? undefined : (
              <LienIci href="/administration/connexions" className={buttonClass("secondary", "sm")}>
                Connexions
              </LienIci>
            )
          }
        >
          Reliez Pennylane à cet établissement : les lignes des factures fournisseurs des 120 derniers jours sont lues à
          chaque lecture.
        </EmptyState>
      ) : (
        <>
          <AConfirmer review={review} est={est!} canEdit={canEdit} />
          <Ensuite telephone>
            <PrixTires latest={review.latest} />
          </Ensuite>
        </>
      )}
    </>
  );
}
