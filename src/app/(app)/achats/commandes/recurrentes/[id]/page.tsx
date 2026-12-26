import { RestaurantFiche } from "@/components/ui/lien-ici";
import { listDraftKey } from "@/lib/purchasing/form-drafts";
import type { Metadata } from "next";
import Link from "next/link";
import { AnswerOnTop } from "@/components/ui/answer-on-top";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getOrderTemplate, templateItemOptions } from "@/lib/services/purchasing/order-templates";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Alert, Card, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../../scope-data";
import { ActionForm } from "@/components/ui/action-form";
import { prepareTemplateAction } from "../actions";
import { TemplateForm } from "../template-form";

export const metadata: Metadata = { title: "Commande récurrente" };

export default async function OrderTemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.manage");
  const { id } = await params;
  const sp = await searchParams;
  const loaded = await unlessOtherEstablishment(getOrderTemplate(s.ctx, id));
  if (loaded === OTHER)
    return (
      <OtherEstablishment
        what="modèle de commande"
        back="/achats/commandes/recurrentes"
        backLabel="Commandes récurrentes"
      />
    );
  const t = loaded;
  if (!t) notFound();
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const suppliers = (await listSuppliers(s.ctx, { includeArchived: true }))
    .filter((x) => !x.archivedAt || x.id === t.supplierId)
    .map((x) => ({ id: x.id, name: x.archivedAt ? `${x.name} (archivé)` : x.name }));
  return (
    <>
      <RestaurantFiche id={t.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR Achats"
        title={t.name}
        actions={
          <Link href="/achats/commandes/recurrentes" className="text-sm text-muted hover:text-fg">
            ← Commandes récurrentes
          </Link>
        }
      />
      <AnswerOnTop answer={sp.ok ? "1" : undefined} />
      {sp.ok && (
        <div className="mb-4">
          <Alert tone="success" title="Commande récurrente enregistrée.">
            {hasPermission(s.ctx, "purchases.manage") && (
              <ActionForm
                action={prepareTemplateAction}
                uneFois
                hidden={{ id: t.id }}
                submit="Préparer maintenant"
                pending="Préparation…"
                className="mt-2 space-y-1"
              />
            )}
          </Alert>
        </div>
      )}
      {hasPermission(s.ctx, "purchases.manage") && (
        <Card>
          <TemplateForm
            id={t.id}
            establishments={scope.establishments}
            suppliers={suppliers}
            items={await templateItemOptions(s.ctx)}
            draftKey={listDraftKey("recurrente", s.ctx.organizationId, s.ctx.userId, t.id)}
            initial={{
              establishmentId: t.establishmentId,
              supplierId: t.supplierId,
              name: t.name,
              weekdays: t.weekdays,
              lines: t.lines,
            }}
          />
        </Card>
      )}
    </>
  );
}
