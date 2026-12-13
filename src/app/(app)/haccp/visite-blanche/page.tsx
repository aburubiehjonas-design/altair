import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { haccpVisiteBlanche, VISITE_WINDOW_DAYS } from "@/lib/services/haccp-visite-blanche";
import { DOMAINS, LEVELS, severityLabel, type GapSeverity, type VisiteLevel } from "@/lib/haccp/visite-blanche";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../ui";

export const metadata: Metadata = { title: "Visite blanche HACCP" };

const LEVEL_TONE: Record<VisiteLevel, { bar: string; box: string; text: string }> = {
  tres_satisfaisant: { bar: "bg-success", box: "border-success/40 bg-success/[0.07]", text: "text-success" },
  satisfaisant: { bar: "bg-success/60", box: "border-success/30 bg-success/[0.05]", text: "text-success" },
  a_ameliorer: { bar: "bg-warning", box: "border-warning/40 bg-warning/[0.07]", text: "text-warning" },
  a_corriger_urgence: { bar: "bg-danger", box: "border-danger/40 bg-danger/[0.07]", text: "text-danger" },
};
const SEVERITY_TONE: Record<GapSeverity, string> = {
  urgent: "border-danger/40 bg-danger/[0.05]",
  majeur: "border-warning/40 bg-warning/[0.05]",
  mineur: "border-border bg-surface",
  conseil: "border-border bg-surface-2/50",
};
const SEVERITY_BADGE: Record<GapSeverity, string> = {
  urgent: "bg-danger text-white", majeur: "bg-warning/20 text-warning", mineur: "bg-surface-2 text-fg", conseil: "bg-surface-2 text-muted",
};
const frDay = (d: string) => d.split("-").reverse().join("/");

export default async function VisiteBlanchePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const r = est ? await haccpVisiteBlanche(s.ctx, est.id) : null;
  const levelIdx = r ? LEVELS.findIndex((l) => l.code === r.level) : -1;
  const level = r ? LEVELS[levelIdx]! : null;
  const counted = r ? r.gaps.filter((g) => g.severity !== "conseil") : [];
  const advice = r ? r.gaps.filter((g) => g.severity === "conseil") : [];
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Visite blanche"
        description={`Le contrôle d'hygiène, avant le vrai : ALTAIR relit vos enregistrements des ${VISITE_WINDOW_DAYS} derniers jours comme le ferait un inspecteur, et vous dit quoi reprendre en premier.`}
        actions={<EstablishmentPicker action="/haccp/visite-blanche" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !r || !level ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          <section aria-label="Niveau estimé" className={cn("rounded-2xl border p-5 shadow-xs", LEVEL_TONE[r.level].box)} data-visite-level={r.level}>
            <div className="flex flex-wrap items-center gap-3">
              <ShieldCheck className={cn("h-8 w-8 shrink-0", LEVEL_TONE[r.level].text)} aria-hidden />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Niveau estimé · {est.name}</p>
                <p className={cn("text-2xl font-semibold", LEVEL_TONE[r.level].text)}>{level.label}</p>
              </div>
            </div>
            <p className="mt-2 text-sm">{level.hint}</p>
            <ol className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Les quatre niveaux">
              {LEVELS.map((l, i) => (
                <li key={l.code} className="min-w-0">
                  <div className={cn("h-2 rounded-full", i === levelIdx ? LEVEL_TONE[l.code].bar : "bg-border")} aria-hidden />
                  <p className={cn("mt-1 text-[11px] leading-tight", i === levelIdx ? "font-semibold text-fg" : "text-muted")}>{l.label}{i === levelIdx && <span className="sr-only"> (votre niveau)</span>}</p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-muted">
              {r.checked - counted.length - advice.length} point{r.checked - counted.length - advice.length > 1 ? "s" : ""} en ordre sur {r.checked} vérifiés, du {frDay(r.from)} au {frDay(r.to)}.
              Estimation d&apos;auto-contrôle calculée sur vos enregistrements, sur les quatre niveaux de la grille publique Alim&apos;confiance : ce n&apos;est pas la note officielle,
              qui dépend aussi de ce que l&apos;inspecteur voit sur place (locaux, tenues, gestes, produits).
            </p>
          </section>

          {counted.length > 0 && (
            <section aria-labelledby="vb-ecarts" className="space-y-3">
              <h2 id="vb-ecarts" className="text-base font-semibold">{counted.length === 1 ? "1 point à reprendre" : `${counted.length} points à reprendre, le plus grave en premier`}</h2>
              <ul className="space-y-3">
                {counted.map((g) => (
                  <li key={g.id} className={cn("rounded-2xl border p-4 shadow-xs", SEVERITY_TONE[g.severity])} data-gap={g.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", SEVERITY_BADGE[g.severity])}>{severityLabel[g.severity]}</span>
                      <span className="text-[11px] text-muted">{DOMAINS[g.domain]}</span>
                    </div>
                    <p className="mt-2 font-semibold">{g.title}</p>
                    <p className="mt-1 text-sm"><span className="font-medium">À faire : </span>{g.todo}</p>
                    <p className="mt-1 text-xs text-muted"><span className="font-medium">Pourquoi l&apos;inspecteur le regarde : </span>{g.why}</p>
                    <Link href={g.href} className="mt-3 inline-flex h-11 items-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent touch-manipulation hover:bg-accent-strong">
                      {g.cta}<ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.ok.length > 0 && (
            <Card>
              <CardTitle hint="Ce que l'inspecteur trouverait en ordre aujourd'hui.">{`En ordre (${r.ok.length})`}</CardTitle>
              <ul className="grid gap-2 text-sm sm:grid-cols-2">
                {r.ok.map((o) => (
                  <li key={o.id} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span>{o.title}<span className="block text-[11px] text-muted">{DOMAINS[o.domain]}</span></span></li>
                ))}
              </ul>
            </Card>
          )}

          {advice.length > 0 && (
            <Card>
              <CardTitle hint="Sans effet sur le niveau : des bonnes pratiques en plus.">Conseils</CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {advice.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{g.title}</span><span className="block text-xs text-muted">{g.why}</span></span>
                    <Link href={g.href} className="inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">{g.cta}</Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
