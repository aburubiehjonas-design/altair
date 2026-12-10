import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { POSTER_FORMATS, POSTER_TEMPLATES, initialPoster, SOCIAL_FORMATS, eventLabel, formatLabel, posterTemplate } from "@/lib/affichage/rules";
import { listPosters } from "@/lib/services/posters";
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
  // v0.312 : vignettes des modèles avec les fonds d'affiche de la catégorie (le plus récent), au lieu du dessin générique.
  const backgrounds = est && manage ? await backgroundsFor(s.ctx, est.id) : [];
  const bgOf = (code: string) => backgrounds.filter((b) => b.theme === code);
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v.slice(0, 300) : null; };
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Affichage"
        description="Affiches prêtes à imprimer pour la vitrine, les tables et l'ardoise. Choisissez un modèle, changez les textes, les couleurs et les tailles : tout s'ajuste seul au format choisi, du chevalet A6 à l'affiche 50 × 70 cm, avec fond perdu et traits de coupe pour l'imprimeur." />
      {manage && est && (
        <>
          <Card className="mb-5" data-poster-prompt-create>
            <CardTitle hint="Écrivez comme vous parlez : l'événement, la date, l'heure, les prix, les couleurs, la taille. Vous pourrez changer la phrase ensuite, l'aperçu suit à chaque mot.">Décrire mon affiche en une phrase</CardTitle>
            <ActionForm action={createPosterAction} hidden={{ establishmentId: est.id, template: "" }} submit="Créer l'affiche" pending="Création…" className="space-y-3">
              <Label htmlFor="aff-prompt-new">Votre affiche</Label>
              <textarea id="aff-prompt-new" name="prompt" required maxLength={600} rows={2}
                className="min-h-16 w-full rounded-[10px] border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm"
                placeholder="Ex. : soirée match France contre Angleterre dans 2 jours à 21h, pinte à 5 €, fond bleu marine, format A3" />
            </ActionForm>
          </Card>
          <Card className="mb-5">
            <CardTitle hint="Un match, un brunch, une soirée dans quelques jours : la date et l'heure sont posées sur l'affiche.">Créer depuis un événement</CardTitle>
            <ActionForm action={createPosterAction} hidden={{ establishmentId: est.id }} submit="Créer l'affiche" pending="Création…" className="grid grid-cols-1 items-end gap-3 space-y-0 sm:grid-cols-5">
              <div className="sm:col-span-2"><Label htmlFor="aff-template">Événement</Label>
                <Select id="aff-template" name="template" defaultValue="soiree_match">{POSTER_TEMPLATES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</Select></div>
              <div><Label htmlFor="aff-date">Date</Label><Input id="aff-date" name="date" type="date" min={today} /></div>
              <div><Label htmlFor="aff-time">Heure</Label><Input id="aff-time" name="time" type="time" /></div>
              <div><Label htmlFor="aff-format">Format</Label>
                <Select id="aff-format" name="format" defaultValue="a3">
                  <optgroup label="À imprimer">{POSTER_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</optgroup>
                  <optgroup label="Réseaux sociaux et Google">{SOCIAL_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</optgroup>
                </Select></div>
            </ActionForm>
          </Card>
          <h2 className="mb-3 text-sm font-semibold text-muted">Modèles</h2>
          <div className="mb-6 grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {POSTER_TEMPLATES.map((t) => {
              const bgs = bgOf(t.code);
              const start = initialPoster(t);
              return (
                <ActionForm key={t.code} action={createPosterAction} hidden={{ establishmentId: est.id, template: t.code, format: "a4", backgroundId: bgs[0]?.id ?? "" }} className="space-y-0"
                  submit={<span className="flex w-full flex-col" data-template-thumb={t.code} data-template-background={bgs[0] ? "" : undefined}>
                    <span className="relative block">
                      <PosterThumb fields={start.fields} style={start.style} photo={!bgs[0] && t.photo !== "aucune"} background={bgs[0]?.thumbUrl} className="block aspect-[210/297] w-full" />
                      {bgs.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">{bgs.length} fonds</span>}
                    </span>
                    <span className="truncate border-t border-border px-3 py-2 text-[13px] font-semibold text-fg">{t.label}</span>
                  </span>}
                  pending="Création…" buttonClass={tile} />
              );
            })}
          </div>
        </>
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
                ? <img src={`/affichage/canva/${d.id}/fichier?type=png`} alt="" className="h-12 w-12 shrink-0 rounded-sm border border-border object-contain" />
                : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm border border-dashed border-border text-[10px] text-muted">Canva</span>}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{d.title}</span>
              <span className="text-xs text-muted">{d.width && d.height ? `${d.width} × ${d.height} px · ` : ""}{d.lastImportAt ? `rapportée le ${frDate(d.lastImportAt)}` : "pas encore rapportée"}</span>
            </Link></li>
          ))}</ul>
        </Card>
      )}
      {rows.length === 0 ? (
        <EmptyState title="Aucune affiche pour l'instant">Choisissez un modèle ci-dessus ou créez l&apos;affiche d&apos;un événement daté.</EmptyState>
      ) : (
        <div className="space-y-5">
          {[{ title: "Événements à venir", list: upcoming }, { title: upcoming.length ? "Autres affiches" : "Affiches", list: others }].filter((g) => g.list.length).map((g) => (
            <Card key={g.title} className="p-0">
              <div className="px-4 pt-4"><CardTitle>{g.title}</CardTitle></div>
              <ul className="divide-y divide-border">{g.list.map((r) => (
                <li key={r.id}><Link href={`/affichage/${r.id}`} className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-surface-2" data-poster={r.title}>
                  <PosterThumb fields={r.fields} style={r.style} format={r.format} orientation={r.orientation} custom={r.customSize} photo={!!r.photoMediaId} className="h-12 w-9 shrink-0 rounded-sm border border-border" />
                  <Badge tone="info">{posterTemplate(r.template)?.label ?? "Affiche"}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
                  <span className="text-xs text-muted">{r.eventDate ? `${eventLabel(r.eventDate)} · ` : ""}{formatLabel(r.format, r.customSize)}{scope.selection === "all" ? ` · ${r.establishmentName}` : ""} · modifiée le {frDate(r.updatedAt)}</span>
                </Link></li>
              ))}</ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
