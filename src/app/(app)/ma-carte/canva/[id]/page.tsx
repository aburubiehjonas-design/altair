import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CanvaError, getCanvaDesign } from "@/lib/services/canva";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/primitives";
import { CanvaButton } from "@/components/canva/canva-button";
import { CanvaAutoPull } from "@/components/canva/canva-pull";
import { archiveCanvaDesignAction, pullCanvaDesignAction, reopenCanvaDesignAction } from "../../../canva/actions";

export const metadata: Metadata = { title: "Carte Canva" };

/** Carte créée ou ouverte dans Canva (v0.279) : retour de Canva (récupération automatique), rouvrir, récupérer. */
export default async function CanvaCardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await getCanvaDesign(s.ctx, id).catch((e) => { if (e instanceof CanvaError) notFound(); throw e; });
  if (d.kind !== "carte") redirect(`/affichage/canva/${d.id}`);
  const manage = hasPermission(s.ctx, "marketing.manage");
  return (
    <>
      <PageHeader eyebrow="Ma carte · Canva" title={d.title}
        description={d.lastImportAt ? `Rapportée de Canva le ${d.lastImportAt.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })}.` : "Pas encore rapportée de Canva."} />
      <Card>
        {manage && sp.rapporter === "1" ? <CanvaAutoPull run={pullCanvaDesignAction.bind(null, d.id)} /> : null}
        {manage && (
          <div className="mt-3 flex flex-wrap items-start gap-3">
            <CanvaButton run={reopenCanvaDesignAction.bind(null, d.id)} label="Ouvrir dans Canva" pending="Ouverture…" />
            <CanvaButton run={pullCanvaDesignAction.bind(null, d.id)} label="Récupérer depuis Canva" pending="Récupération…" internal />
            {!d.menuCardId && (
              <ActionForm action={archiveCanvaDesignAction} hidden={{ id: d.id, back: "/ma-carte" }} submit="Retirer de la liste" pending="…" className="space-y-0"
                confirm="Retirer cette création de la liste ? Elle reste dans votre compte Canva."
                buttonClass="inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-danger hover:bg-surface-2 lg:h-9" />
            )}
          </div>
        )}
        <p className="mt-4 text-sm text-muted">Une fois rapportée, la carte s&apos;ouvre dans l&apos;éditeur de Ma carte : chaque texte et chaque prix redevient modifiable, et le PDF reste prêt à imprimer.</p>
      </Card>
    </>
  );
}
