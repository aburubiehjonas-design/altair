import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_CARD_BYTES, MAX_CARD_PAGES, SEASONS, frMegabytes } from "@/lib/carte/rules";
import { listMenuCards } from "@/lib/services/menu-cards";
import { canvaStatus, listCanvaDesigns } from "@/lib/services/canva";
import { CanvaPanel } from "@/components/canva/canva-panel";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CardUploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Ma carte" };
const frDate = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" });

export default async function MaCartePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const rows = await listMenuCards(s.ctx, scope.establishmentIds);
  const canva = est ? await canvaStatus(s.ctx, est.id) : null;
  const canvaDrafts = (await listCanvaDesigns(s.ctx, scope.establishmentIds, "carte")).filter((d) => !d.menuCardId);
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v.slice(0, 300) : null; };
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Ma carte"
        description="Déposez votre carte en PDF : la mise en page reste la vôtre, et chaque texte devient modifiable à sa place (plats, descriptions, prix). Faites vos versions d'hiver et d'été, augmentez tous les prix en un geste, puis téléchargez le PDF prêt à imprimer." />
      {manage && est && (
        <Card className="mb-5" data-card-upload>
          <CardTitle hint={`PDF exporté depuis votre logiciel (Canva, Word, InDesign…), ${MAX_CARD_PAGES} pages et ${frMegabytes(MAX_CARD_BYTES)} au plus. Une carte scannée ou photographiée n'a pas de texte lisible : elle n'est pas encore prise en charge.`}>
            Déposer ma carte{scope.establishments.length > 1 ? ` · ${est.name}` : ""}
          </CardTitle>
          <CardUploadForm establishmentId={est.id} />
        </Card>
      )}
      {est && canva && (
        <CanvaPanel status={canva} establishmentId={est.id} establishmentName={scope.establishments.length > 1 ? est.name : undefined} back="/ma-carte" kind="carte"
          manage={manage} notice={one("canva_relie")} error={one("canva_erreur")} />
      )}
      {canvaDrafts.length > 0 && (
        <Card className="mb-5 p-0">
          <div className="px-4 pt-4"><CardTitle hint="Cartes créées dans Canva, pas encore rapportées dans ALTAIR.">Créations Canva</CardTitle></div>
          <ul className="divide-y divide-border">{canvaDrafts.map((d) => (
            <li key={d.id}><Link href={`/ma-carte/canva/${d.id}`} className="flex items-center gap-2 px-4 py-3 text-sm hover:bg-surface-2" data-canva-draft={d.title}>
              <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span><span className="text-xs text-muted">créée le {frDate(d.updatedAt)}</span>
            </Link></li>
          ))}</ul>
        </Card>
      )}
      {rows.length === 0 ? (
        <EmptyState title="Aucune carte pour l'instant">{manage ? "Déposez le PDF de votre carte ci-dessus pour la modifier dans ALTAIR." : "Aucune carte n'a encore été déposée."}</EmptyState>
      ) : (
        <Card className="p-0">
          <div className="px-4 pt-4"><CardTitle>Mes cartes</CardTitle></div>
          <ul className="divide-y divide-border">{rows.map((r) => (
            <li key={r.id}><Link href={`/ma-carte/${r.id}`} className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-surface-2" data-menu-card={r.title}>
              {r.season && <Badge tone="info">{SEASONS[r.season]}</Badge>}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
              <span className="text-xs text-muted">
                {r.editCount ? `${r.editCount} texte${r.editCount > 1 ? "s" : ""} modifié${r.editCount > 1 ? "s" : ""}` : "telle que déposée"} · {r.fileName}
                {scope.selection === "all" ? ` · ${r.establishmentName}` : ""} · modifiée le {frDate(r.updatedAt)}
              </span>
            </Link></li>
          ))}</ul>
        </Card>
      )}
    </>
  );
}
