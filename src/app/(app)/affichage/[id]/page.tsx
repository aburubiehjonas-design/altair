import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { posterTemplate } from "@/lib/affichage/rules";
import { headers } from "next/headers";
import { PosterError, getPoster, posterLinks, posterLogo, posterPhotos } from "@/lib/services/posters";
import { publicOrigin } from "@/lib/http/public-origin";
import { backgroundsFor } from "@/lib/services/poster-backgrounds";
import { getBrand } from "@/lib/services/studio";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { PageHeader } from "@/components/ui/primitives";
import { PosterEditor } from "../editor";
import { archivePosterAction, duplicatePosterAction } from "../actions";
import { canvaDesignFor, canvaStatus } from "@/lib/services/canva";
import { CanvaButton } from "@/components/canva/canva-button";
import { CanvaVersion } from "@/components/canva/canva-version";
import { openPosterInCanvaAction } from "../../canva/actions";

export const metadata: Metadata = { title: "Affiche" };
const small = "inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";

export default async function PosterPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const p = await getPoster(s.ctx, id).catch((e) => { if (e instanceof PosterError) notFound(); throw e; });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const [brand, photos, backgrounds, links, logo] = await Promise.all([getBrand(s.ctx, p.establishmentId), posterPhotos(s.ctx, p.establishmentId), backgroundsFor(s.ctx, p.establishmentId),
    posterLinks(s.ctx, p.establishmentId, publicOrigin(await headers())), posterLogo(s.ctx, p.establishmentId)]);
  const logoUrl = logo ? `/affichage/logo?e=${p.establishmentId}&v=${logo.data.length}` : null;
  const [canva, linked] = manage ? await Promise.all([canvaStatus(s.ctx, p.establishmentId), canvaDesignFor(s.ctx, { posterId: p.id })]) : [null, null];
  return (
    <>
      <PageHeader eyebrow={`Affichage · ${posterTemplate(p.template)?.label ?? "Affiche"}`} title={p.title}
        actions={manage ? (
          <div className="flex flex-wrap items-start gap-2">
            {canva?.state === "connected" && <CanvaButton run={openPosterInCanvaAction.bind(null, p.id)} label="Modifier dans Canva" pending="Ouverture dans Canva…" />}
            <ActionForm action={duplicatePosterAction} hidden={{ id: p.id }} submit="Dupliquer" pending="Copie…" buttonClass={small} className="space-y-0" />
            <ActionForm action={archivePosterAction} hidden={{ id: p.id }} submit="Supprimer" pending="Suppression…" confirm="Retirer cette affiche de la liste ? Les fichiers déjà téléchargés ne sont pas concernés." buttonClass={`${small} text-danger`} className="space-y-0" />
          </div>
        ) : undefined} />
      {linked && <CanvaVersion design={linked} />}
      <PosterEditor id={p.id} establishmentId={p.establishmentId} template={p.template} fields={p.fields} style={p.style} photoMediaId={p.photoMediaId} format={p.format} orientation={p.orientation}
        customSize={p.customSize} prompt={p.prompt} backgrounds={backgrounds} backgroundId={p.backgroundId} eventDate={p.eventDate} today={todayParis()}
        photos={photos} links={links} logoUrl={logoUrl} brand={{ fond: brand.background, texte: brand.text, accent: brand.primary }} canManage={manage} />
    </>
  );
}
