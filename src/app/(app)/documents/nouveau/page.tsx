import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { addDocumentAction } from "../actions";
import { DocFields } from "../fields";

export const metadata: Metadata = { title: "Ajouter un document" };

export default async function NewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("documents.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const ests = [...scope.establishments].sort((a, b) =>
    a.id === scope.selection ? -1 : b.id === scope.selection ? 1 : 0,
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Documents"
        title="Ajouter un document"
        description="Photographiez le document ou joignez le PDF, indiquez son échéance : ALTAIR vous prévient avant qu'elle n'arrive."
      />
      <Card className="max-w-3xl">
        <ActionForm
          action={addDocumentAction}
          submit="Enregistrer le document"
          pending="Envoi…"
          buttonClass="inline-flex h-11 items-center justify-center rounded-btn bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          <DocFields
            establishments={ests}
            category={typeof sp.c === "string" ? sp.c : undefined}
            canRestricted={hasPermission(s.ctx, "documents.sensitive")}
          />
        </ActionForm>
      </Card>
    </>
  );
}
