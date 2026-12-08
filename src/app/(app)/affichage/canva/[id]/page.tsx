import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CanvaError, getCanvaDesign } from "@/lib/services/canva";
import { ActionForm } from "@/components/ui/action-form";
import { PageHeader } from "@/components/ui/primitives";
import { CanvaAutoPull } from "@/components/canva/canva-pull";
import { CanvaVersion } from "@/components/canva/canva-version";
import { archiveCanvaDesignAction, pullCanvaDesignAction } from "../../../canva/actions";

export const metadata: Metadata = { title: "Affiche Canva" };

/** Affiche créée dans Canva (v0.279) : retour de Canva (récupération automatique), aperçu, téléchargements. */
export default async function CanvaPosterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await getCanvaDesign(s.ctx, id).catch((e) => { if (e instanceof CanvaError) notFound(); throw e; });
  if (d.kind !== "affiche") redirect(`/ma-carte/canva/${d.id}`);
  if (d.posterId && sp.rapporter !== "1") redirect(`/affichage/${d.posterId}`);
  const manage = hasPermission(s.ctx, "marketing.manage");
  return (
    <>
      <PageHeader eyebrow="Affichage · Canva" title={d.title}
        description={d.width && d.height ? `${d.width} × ${d.height} px` : undefined}
        actions={manage && !d.posterId ? (
          <ActionForm action={archiveCanvaDesignAction} hidden={{ id: d.id, back: "/affichage" }} submit="Retirer de la liste" pending="…" className="space-y-0"
            confirm="Retirer cette création de la liste ? Elle reste dans votre compte Canva."
            buttonClass="inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-danger hover:bg-surface-2 lg:h-9" />
        ) : undefined} />
      {manage && sp.rapporter === "1" && <div className="mb-5"><CanvaAutoPull run={pullCanvaDesignAction.bind(null, d.id)} /></div>}
      <CanvaVersion design={d} />
    </>
  );
}
