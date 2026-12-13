import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_CARD_BYTES, MAX_CARD_PAGES, SEASONS, frMegabytes } from "@/lib/carte/rules";
import { listMenuCards, menuLink } from "@/lib/services/menu-cards";
import { getMenuGoogle } from "@/lib/services/menu-google";
import { effectiveSchedule, scheduleLabel } from "@/lib/carte/schedule";
import { canvaStatus, listCanvaDesigns } from "@/lib/services/canva";
import { CanvaPanel } from "@/components/canva/canva-panel";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CardUploadForm } from "./upload-form";
import { TodayStrip } from "./today-strip";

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
  const estRows = est ? rows.filter((r) => r.establishmentId === est.id) : [];
  const [link, google] = est && estRows.length ? await Promise.all([menuLink(s.ctx, est.id), getMenuGoogle(s.ctx, est.id)]) : [null, null];
  const canvaDrafts = (await listCanvaDesigns(s.ctx, scope.establishmentIds, "carte")).filter((d) => !d.menuCardId);
  const uploadHint = `PDF exporté depuis votre logiciel (Canva, Word, InDesign…), ${MAX_CARD_PAGES} pages et ${frMegabytes(MAX_CARD_BYTES)} au plus. Une carte scannée ou photographiée n'a pas de texte lisible : elle n'est pas encore prise en charge.`;
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v.slice(0, 300) : null; };
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Ma carte"
        description="Votre carte, avec votre mise en page : changez plats et prix à leur place, vérifiez les mentions obligatoires, imprimez le PDF et mettez-la en ligne avec un QR code pour vos tables." />
      {manage && est && (rows.length === 0 ? (
        <Card className="mb-5" data-card-upload>
          <CardTitle hint={uploadHint}>Déposer ma carte{scope.establishments.length > 1 ? ` · ${est.name}` : ""}</CardTitle>
          <CardUploadForm establishmentId={est.id} />
        </Card>
      ) : (
        <details className="group mb-5 rounded-[var(--radius-card)] border border-border bg-surface shadow-xs" data-card-upload>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold">
            <Plus className="size-4 text-accent" aria-hidden />Déposer une autre carte{scope.establishments.length > 1 ? ` · ${est.name}` : ""}
            <span className="ml-auto text-xs font-normal text-muted">carte des vins, des desserts, du midi…</span>
          </summary>
          <div className="border-t border-border px-4 pb-4 pt-3">
            <p className="mb-3 text-xs text-muted">{uploadHint}</p>
            <CardUploadForm establishmentId={est.id} />
          </div>
        </details>
      ))}
      {est && link && google && <TodayStrip establishmentId={est.id} manage={manage} today={link.today} url={link.url} google={google} />}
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
        <section aria-label="Mes cartes" data-card-grid>
          <h2 className="mb-3 text-sm font-semibold text-fg">Mes cartes <span className="font-normal text-muted">· {rows.length}</span></h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">{rows.map((r) => (
            <li key={r.id}>
              <Link href={`/ma-carte/${r.id}`} className="group block overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs transition hover:border-border-strong hover:shadow-sm" data-menu-card={r.title}>
                <div className="relative aspect-[3/4] overflow-hidden border-b border-border bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/ma-carte/${r.id}/page/1`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover object-top transition duration-300 group-hover:scale-[1.02]" />
                  <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                    {r.publicToken && <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-semibold text-success shadow-xs" data-card-online-badge><span className="size-1.5 rounded-full bg-success" />En ligne</span>}
                    {link?.today?.id === r.id && <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white shadow-xs" data-card-today-badge>Aujourd&apos;hui</span>}
                    {r.soldOut.length > 0 && <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] font-semibold text-white shadow-xs">{r.soldOut.length} épuisé{r.soldOut.length > 1 ? "s" : ""}</span>}
                  </div>
                </div>
                <div className="space-y-1 p-3">
                  <p className="flex items-center gap-1.5"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{r.title}</span>{r.season && <Badge tone="info">{SEASONS[r.season]}</Badge>}</p>
                  {(() => { const sc = effectiveSchedule(r); return sc ? <p className="truncate text-xs font-medium text-accent" data-card-dates-label>{scheduleLabel(sc).replace(" · chaque année", "")}</p> : null; })()}
                  <p className="truncate text-xs text-muted">
                    {r.editCount ? `${r.editCount} modif.` : "Telle que déposée"} · {frDate(r.updatedAt)}{scope.selection === "all" ? ` · ${r.establishmentName}` : ""}
                  </p>
                </div>
              </Link>
            </li>
          ))}</ul>
        </section>
      )}
    </>
  );
}
