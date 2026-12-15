import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FONT_FACE_CSS, POSTER_FORMATS, POSTER_TEMPLATES, TEMPLATE_GROUPS, initialPoster, SOCIAL_FORMATS, eventLabel, formatLabel } from "@/lib/affichage/rules";
import { listPosters, posterLogo } from "@/lib/services/posters";
import { getBrand } from "@/lib/services/studio";
import { withBrand } from "@/lib/charte/rules";
import { Palette } from "lucide-react";
import { canvaStatus, listCanvaDesigns } from "@/lib/services/canva";
import { backgroundsFor } from "@/lib/services/poster-backgrounds";
import { CanvaPanel } from "@/components/canva/canva-panel";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { PosterThumb } from "@/components/affichage/poster-thumb";
import { loadScope } from "../scope-data";
import { createPosterAction } from "./actions";

export const metadata: Metadata = { title: "Affichage" };
const frDate = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" });
const card = "block overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs transition hover:-translate-y-0.5 hover:shadow-md";
const tile = "block w-full overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface text-left text-sm font-semibold shadow-xs transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-60";

export default async function AffichagePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const rows = await listPosters(s.ctx, scope.establishmentIds);
  const today = todayParis();
  const upcoming = rows.filter((r) => r.eventDate && r.eventDate >= today);
  const others = rows.filter((r) => !(r.eventDate && r.eventDate >= today));
  const canva = est ? await canvaStatus(s.ctx, est.id) : null;
  const canvaDesigns = (await listCanvaDesigns(s.ctx, scope.establishmentIds, "affiche")).filter((d) => !d.posterId);
  // v0.313 : vignettes des modèles avec les fonds d'affiche de la catégorie (le plus récent), au lieu du dessin générique.
  const backgrounds = est && manage ? await backgroundsFor(s.ctx, est.id) : [];
  const bgOf = (code: string) => backgrounds.filter((b) => b.theme === code);
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v.slice(0, 300) : null; };
  const logo = est ? await posterLogo(s.ctx, est.id) : null;
  const logoUrl = est && logo ? `/affichage/logo?e=${est.id}&v=${logo.data.length}` : null;
  // v0.405 : la charte du restaurant habille les modèles (et toute nouvelle affiche).
  const brand = est ? await getBrand(s.ctx, est.id) : null;
  // Famille de modèles affichée sur téléphone (?modeles=menus), la première par défaut.
  const group = TEMPLATE_GROUPS.find((g) => g.code === one("modeles"))?.code ?? TEMPLATE_GROUPS[0].code;
  const groupHref = (code: string) => {
    const u = new URLSearchParams();
    if (typeof sp.e === "string") u.set("e", sp.e);
    if (code !== TEMPLATE_GROUPS[0].code) u.set("modeles", code);
    const q = u.toString();
    return q ? `/affichage?${q}` : "/affichage";
  };
  const mine = [...upcoming.sort((a, b) => (a.eventDate! < b.eventDate! ? -1 : 1)), ...others];
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Affichage"
        description="Un modèle, vos textes : prête à imprimer ou à publier."
        actions={est && brand ? (
          <Link href={`/affichage/charte?e=${est.id}`} data-brand-link
            className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9">
            {brand.configured
              ? <span className="flex" aria-hidden>{[brand.background, brand.primary, brand.text].map((c, i) => <span key={i} className="-ml-1 size-4 rounded-full border border-white first:ml-0" style={{ background: c }} />)}</span>
              : <Palette size={16} aria-hidden />}
            Ma charte
          </Link>
        ) : undefined} />
      <style>{FONT_FACE_CSS}</style>
      {manage && est && (
        <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="mb-0" data-poster-prompt-create>
            <CardTitle hint="Date, heure, prix, couleurs, format : tout se règle seul.">Mon affiche en une phrase</CardTitle>
            <ActionForm action={createPosterAction} hidden={{ establishmentId: est.id, template: "" }} submit="Créer l'affiche" pending="Création…" className="space-y-3">
              <label htmlFor="aff-prompt-new" className="sr-only">Votre affiche</label>
              <textarea id="aff-prompt-new" name="prompt" required maxLength={600} rows={3}
                className="min-h-20 w-full rounded-[10px] border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm"
                placeholder="Ex. : soirée match France contre Angleterre dans 2 jours à 21h, pinte à 5 €, fond bleu marine, format A3" />
            </ActionForm>
          </Card>
          {/* Téléphone (audit MKT-001) : un seul choix à la fois ; la phrase ou un modèle suffisent, la date se règle ensuite. */}
          <Card className="mb-0 hidden sm:block" data-poster-date-create>
            <CardTitle hint="La date et l'heure sont posées sur l'affiche.">Pour une date précise</CardTitle>
            <ActionForm action={createPosterAction} hidden={{ establishmentId: est.id }} submit="Créer l'affiche" pending="Création…" className="grid grid-cols-2 items-end gap-3 space-y-0">
              <div className="col-span-2 sm:col-span-1"><Label htmlFor="aff-template">Modèle</Label>
                <Select id="aff-template" name="template" defaultValue="soiree_match">
                  {TEMPLATE_GROUPS.map((g) => <optgroup key={g.code} label={g.label}>{POSTER_TEMPLATES.filter((t) => t.group === g.code).map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</optgroup>)}
                </Select></div>
              <div className="col-span-2 sm:col-span-1"><Label htmlFor="aff-format">Format</Label>
                <Select id="aff-format" name="format" defaultValue="a3">
                  <optgroup label="À imprimer">{POSTER_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</optgroup>
                  <optgroup label="Réseaux sociaux et Google">{SOCIAL_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</optgroup>
                </Select></div>
              <div><Label htmlFor="aff-date">Date</Label><Input id="aff-date" name="date" type="date" min={today} /></div>
              <div><Label htmlFor="aff-time">Heure</Label><Input id="aff-time" name="time" type="time" /></div>
            </ActionForm>
          </Card>
        </div>
      )}
      {rows.length > 0 && (
        <section className="mb-8" data-my-posters>
          <h2 className="mb-3 text-[15px] font-semibold">Mes affiches</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {mine.map((r) => {
              const soon = !!(r.eventDate && r.eventDate >= today);
              return (
                <Link key={r.id} href={`/affichage/${r.id}`} className={`${card} group`} data-poster={r.title}>
                  <span className="flex aspect-[4/5] items-center justify-center bg-surface-3 p-3">
                    <PosterThumb fields={r.fields} style={r.style} format={r.format} orientation={r.orientation} custom={r.customSize} photo={!!r.photoMediaId} logo={r.style.logo ? logoUrl : null}
                      className="max-h-full max-w-full shadow-md transition group-hover:scale-[1.02]" />
                  </span>
                  <span className="block border-t border-border px-3 py-2">
                    <span className="block truncate text-[13px] font-semibold text-fg">{r.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
                      {soon && <Badge tone="info">{eventLabel(r.eventDate!)}</Badge>}
                      {!soon && <>{formatLabel(r.format, r.customSize).replace(/ \(.*\)$/, "")} · {frDate(r.updatedAt)}</>}
                    </span>
                    {scope.selection === "all" && <span className="block truncate text-xs text-muted">{r.establishmentName}</span>}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
      {manage && est && (
        <section className="mb-8 scroll-mt-20" id="modeles" data-template-gallery>
          <h2 className="mb-1 text-[15px] font-semibold">Nouvelle affiche</h2>
          <p className="mb-4 text-sm text-muted">Touchez un modèle : il s&apos;ouvre en A4.</p>
          {/* Téléphone (audit MKT-001) : une famille de modèles à la fois ; tablette et ordinateur gardent tout. */}
          <nav aria-label="Familles de modèles" className="mb-4 flex gap-2 overflow-x-auto sm:hidden" data-template-tabs>
            {TEMPLATE_GROUPS.map((g) => (
              <Link key={g.code} href={groupHref(g.code)} scroll={false} aria-current={g.code === group ? "page" : undefined}
                className={`shrink-0 rounded-full px-3.5 py-2 text-sm font-semibold touch-manipulation ${g.code === group ? "bg-fg text-bg" : "border border-border bg-surface text-fg"}`}>
                {g.label.replace(" et formules", "")}
              </Link>
            ))}
          </nav>
          {TEMPLATE_GROUPS.map((g) => (
            <div key={g.code} className={`mb-5 ${g.code === group ? "" : "hidden sm:block"}`} data-template-group={g.code}>
              <h3 className="mb-2 hidden text-xs font-semibold uppercase tracking-wide text-muted sm:block">{g.label}</h3>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
                {POSTER_TEMPLATES.filter((t) => t.group === g.code).map((t) => {
                  const bgs = bgOf(t.code);
                  const first = initialPoster(t);
                  const start = brand?.configured ? { ...first, style: withBrand(first.style, brand.kit) } : first;
                  return (
                    <ActionForm key={t.code} action={createPosterAction} hidden={{ establishmentId: est.id, template: t.code, format: "a4", backgroundId: bgs[0]?.id ?? "" }} className="space-y-0"
                      submit={<span className="flex w-full flex-col" data-template-thumb={t.code} data-template-background={bgs[0] ? "" : undefined}>
                        <span className="relative block">
                          <PosterThumb fields={start.fields} style={t.qr ? { ...start.style, qr: { cible: t.qr, url: "https://altair.paris" } } : start.style} photo={!bgs[0] && t.photo !== "aucune"} background={bgs[0]?.thumbUrl} logo={brand?.configured && start.style.logo ? logoUrl : null} className="block aspect-[210/297] w-full" />
                          {bgs.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">{bgs.length} fonds</span>}
                        </span>
                        <span className="truncate border-t border-border px-3 py-2 text-[13px] font-semibold text-fg">{t.label}</span>
                      </span>}
                      pending="Création…" buttonClass={tile} />
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      )}
      {est && canva && (
        <CanvaPanel status={canva} establishmentId={est.id} establishmentName={scope.establishments.length > 1 ? est.name : undefined} back="/affichage" kind="affiche"
          manage={manage} notice={one("canva_relie")} error={one("canva_erreur")} />
      )}
      {canvaDesigns.length > 0 && (
        <Card className="mb-5 p-0">
          <div className="px-4 pt-4"><CardTitle hint="Affiches créées dans Canva : rouvrez-les, téléchargez le PDF ou l'image.">Créations Canva</CardTitle></div>
          <ul className="divide-y divide-border">{canvaDesigns.map((d) => (
            <li key={d.id}><Link href={`/affichage/canva/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2" data-canva-design={d.title}>
              {d.hasPng
                ? <Img src={`/affichage/canva/${d.id}/fichier?type=png`} alt="" className="h-12 w-12 shrink-0 rounded-sm border border-border object-contain" />
                : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm border border-dashed border-border text-[10px] text-muted">Canva</span>}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{d.title}</span>
              <span className="text-xs text-muted">{d.width && d.height ? `${d.width} × ${d.height} px · ` : ""}{d.lastImportAt ? `rapportée le ${frDate(d.lastImportAt)}` : "pas encore rapportée"}</span>
            </Link></li>
          ))}</ul>
        </Card>
      )}
      {rows.length === 0 && !manage && (
        <EmptyState title="Aucune affiche pour l'instant">Les affiches créées par votre équipe apparaîtront ici.</EmptyState>
      )}
    </>
  );
}
