import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { pennylaneCategoriesOverview } from "@/lib/services/finance/pennylane-categories";
import { pennylaneMatchReview } from "@/lib/services/finance/pennylane-matches";
import { EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { CommentCestCompte } from "./comment-compte";
import { CorrespondanceCategories } from "./categories-tableau";
import { FacturesAConfirmer } from "./factures-a-confirmer";
import { AlerteNonComptees, FacturesNonComptees } from "./factures-non-comptees";

export const metadata: Metadata = { title: "Catégories Pennylane" };

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

export default async function PennylaneCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const canClassify = canEdit && (await coversAllEstablishments(s.ctx));
  const [o, review] = await Promise.all([
    pennylaneCategoriesOverview(s.ctx, scope.establishmentIds, parisToday()),
    pennylaneMatchReview(s.ctx, scope.establishmentIds, parisToday()),
  ]);
  const toSort = o.rows.filter((r) => !r.uncategorized && r.target === null);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Catégories Pennylane"
        description="Dans Pennylane, chaque facture a une catégorie. ALTAIR la range tout seul au bon endroit : achats alimentaires, boissons, loyer, énergie… Changez un choix seulement s'il est faux. Rien n'est jamais modifié dans Pennylane."
      />
      {!o.connected ? (
        <EmptyState
          title="Pennylane n'est pas encore relié"
          action={
            <LienIci href="/administration/connexions" className={buttonClass("primary", "sm")}>
              Relier Pennylane
            </LienIci>
          }
        >
          Une fois Pennylane relié (lecture seule), les catégories de vos factures fournisseurs et de vos opérations
          bancaires apparaissent ici, déjà rangées.
        </EmptyState>
      ) : (
        <>
          {(o.unsorted.length > 0 || toSort.length > 0) && <AlerteNonComptees o={o} aRanger={toSort.length} />}
          {o.notRead > 0 && (
            <p className="mb-4 text-xs text-muted">
              {pluriel(o.notRead, "facture")} dont les catégories ne sont pas encore lues : elles le seront aux
              prochaines lectures.
            </p>
          )}

          <CorrespondanceCategories rows={o.rows} since={o.since} canClassify={canClassify} />
          {o.unsorted.length > 0 && <FacturesNonComptees o={o} />}
          {(review.toConfirm.length > 0 || review.decided.length > 0) && (
            <FacturesAConfirmer review={review} canEdit={canEdit} />
          )}
          <CommentCestCompte />
        </>
      )}
    </>
  );
}
