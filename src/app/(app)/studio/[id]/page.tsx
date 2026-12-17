import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isPostableFormat } from "@/lib/social/rules";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isFormat, isTemplate, templateLabel } from "@/lib/studio/rules";
import { StudioError, getBrand, getVisual, studioSources } from "@/lib/services/marketing/studio";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { StudioEditor } from "../editor";
import { deleteVisualAction, duplicateVisualAction } from "../actions";

export const metadata: Metadata = { title: "Visuel" };
const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";

export default async function VisualPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const sp = await searchParams;
  const v = await getVisual(s.ctx, id).catch((e) => {
    if (e instanceof StudioError) notFound();
    throw e;
  });
  if (!isTemplate(v.template) || !isFormat(v.format)) notFound();
  const today = todayParis();
  const manage = hasPermission(s.ctx, "marketing.manage");
  const [brand, sources] = await Promise.all([
    getBrand(s.ctx, v.establishmentId),
    studioSources(s.ctx, v.establishmentId, today),
  ]);
  return (
    <>
      <PageHeader
        eyebrow={`Studio · ${templateLabel(v.template)}`}
        title={v.title}
        actions={
          manage ? (
            <div className="flex gap-2">
              {isPostableFormat(v.format) && (
                <Link href={`/reseaux-sociaux/nouveau?visual=${v.id}`} className={small} data-schedule-visual>
                  Programmer la publication
                </Link>
              )}
              <ActionForm
                action={duplicateVisualAction}
                hidden={{ id: v.id }}
                submit="Dupliquer"
                pending="Copie…"
                buttonClass={small}
                className="space-y-0"
              />
              <ActionForm
                action={deleteVisualAction}
                hidden={{ id: v.id }}
                submit="Supprimer"
                pending="Suppression…"
                confirm="Supprimer ce visuel ? Les images déjà téléchargées ne sont pas concernées."
                buttonClass={`${small} text-danger`}
                className="space-y-0"
              />
            </div>
          ) : undefined
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Visuel enregistré." />
        </div>
      )}
      <StudioEditor
        id={v.id}
        establishmentId={v.establishmentId}
        template={v.template}
        format={v.format}
        content={v.content as never}
        caption={v.caption}
        photoUrl={v.hasPhoto ? `/studio/photo/${v.id}?v=${v.updatedAt.getTime()}` : null}
        logoUrl={brand.hasLogo ? `/studio/logo/${v.establishmentId}` : null}
        brand={brand}
        recipes={sources.recipes}
        reviews={sources.reviews}
        media={sources.media}
        canManage={manage}
        today={today}
      />
    </>
  );
}
