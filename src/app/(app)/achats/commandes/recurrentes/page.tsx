import { todayParis } from "@/lib/web/scope";
import { listDraftKey } from "@/lib/purchasing/form-drafts";
import { LienOuTexte } from "@/components/ui/lien-ou-texte";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { WEEKDAYS, isoWeekdayOf, nextPreparation } from "@/lib/purchasing/order-day";
import { listOrderTemplates, templateItemOptions } from "@/lib/services/purchasing/order-templates";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { TemplateForm } from "./template-form";
import { prepareTemplateAction, toggleTemplateAction } from "./actions";

export const metadata: Metadata = { title: "Commandes récurrentes" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "jamais");

function NextPreparation({ date }: { date: string | null }) {
  if (!date) return null;
  return (
    <p className="mt-0.5 text-xs font-medium text-fg" data-template-next>
      Prochaine préparation : {WEEKDAYS[isoWeekdayOf(date) - 1]!.label} {day(date)}
    </p>
  );
}

export default async function OrderTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: true });
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const list = await listOrderTemplates(s.ctx, scope.establishmentIds);
  const suppliers = canManage
    ? (await listSuppliers(s.ctx)).filter((x) => !x.archivedAt).map((x) => ({ id: x.id, name: x.name }))
    : [];
  const today = todayParis();
  /** Plusieurs restaurants affichés ensemble : deux « Crèmerie du lundi » ne se distinguaient pas (CMD-373). */
  const restaurants =
    scope.selection === "all" && scope.establishments.length > 1
      ? new Map(scope.establishments.map((e) => [e.id, e.name]))
      : null;
  const items = canManage ? await templateItemOptions(s.ctx) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Commandes récurrentes"
        description="Votre liste habituelle chez un fournisseur, saisie une fois. Les jours choisis, ALTAIR prépare le brouillon au prix du jour et vous prévient : vous relisez, ajustez puis validez. Rien n'est envoyé au fournisseur sans vous."
        actions={
          <LienIci href="/achats/commandes" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Commandes
          </LienIci>
        }
      />
      <Card className="mb-6">
        {!list.length ? (
          <EmptyState title="Aucune commande récurrente">
            Créez-en une ci-dessous, par exemple « Crèmerie du lundi ».
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {list.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3" data-template={t.id}>
                {/* Au téléphone, le nom prend toute la ligne et les boutons passent dessous (il tombait à 14 px de large). */}
                <div className="min-w-0 max-sm:basis-full sm:flex-1">
                  <LienOuTexte
                    href={canManage ? `/achats/commandes/recurrentes/${t.id}` : null}
                    className="font-semibold text-fg hover:underline"
                  >
                    {t.name}
                  </LienOuTexte>{" "}
                  {!t.active && <Badge tone="neutral">en pause</Badge>}
                  {t.supplierArchived && <Badge tone="warning">Fournisseur archivé : plus préparée</Badge>}
                  <p className="text-xs text-muted">
                    {restaurants?.has(t.establishmentId) && `${restaurants.get(t.establishmentId)} · `}
                    {t.supplierName} · {t.lineCount} produit{t.lineCount > 1 ? "s" : ""}
                    {t.archivedCount > 0 && `, dont ${pluriel(t.archivedCount, "archivé")}`} ·{" "}
                    {t.weekdays.length
                      ? `préparée le ${t.weekdays.map((d) => WEEKDAYS[d - 1]!.short.toLowerCase()).join(", ")}`
                      : "sur demande seulement"}{" "}
                    · dernière préparation : {day(t.lastPreparedOn)}
                  </p>
                  {t.active && !t.supplierArchived && (
                    <NextPreparation date={nextPreparation(t.weekdays, t.lastPreparedOn, today)} />
                  )}
                </div>
                {canManage && !t.supplierArchived && (
                  <ActionForm
                    action={prepareTemplateAction}
                    uneFois
                    hidden={{ id: t.id }}
                    submit="Préparer maintenant"
                    pending="Préparation…"
                    className="space-y-1"
                  />
                )}
                {canManage && (
                  <Link
                    href={`/achats/commandes/recurrentes/${t.id}`}
                    className={buttonClass("secondary", "sm")}
                    aria-label={`Modifier ${t.name}`}
                  >
                    Modifier
                  </Link>
                )}
                {canManage && (
                  <ActionForm
                    action={toggleTemplateAction}
                    hidden={{ id: t.id, active: t.active ? "0" : "1" }}
                    submit={t.active ? "Mettre en pause" : "Réactiver"}
                    className="space-y-1"
                    buttonClass={buttonClass("secondary", "sm")}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {canManage && suppliers.length > 0 && scope.establishments.length > 0 && (
        <Card>
          {/* Une liste existe déjà : la page montre d'abord les commandes, le formulaire s'ouvre d'un toucher. */}
          <details open={!list.length} data-template-new>
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-lead font-semibold text-fg">
              <Plus className="h-4 w-4 text-accent" aria-hidden /> Nouvelle commande récurrente
            </summary>
            <div className="mt-3">
              <TemplateForm
                id={null}
                establishments={scope.establishments}
                suppliers={suppliers}
                items={items}
                draftKey={listDraftKey("recurrente", s.ctx.organizationId, s.ctx.userId, "nouvelle")}
                initial={{
                  establishmentId: scope.establishments[0]!.id,
                  supplierId: "",
                  name: "",
                  weekdays: [],
                  lines: [],
                }}
              />
            </div>
          </details>
        </Card>
      )}
    </>
  );
}
