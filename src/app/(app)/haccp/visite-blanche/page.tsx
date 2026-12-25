import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { cesure } from "@/lib/format/cesure";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { haccpVisiteBlanche, VISITE_WINDOW_DAYS } from "@/lib/services/haccp/haccp-visite-blanche";
import { DOMAINS, LEVELS, severityLabel, type GapSeverity, type VisiteLevel } from "@/lib/haccp/visite-blanche";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";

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
  urgent: "bg-danger text-white",
  majeur: "bg-warning text-white",
  mineur: "bg-surface-2 text-fg",
  conseil: "bg-surface-2 text-muted",
};
const frDay = (d: string) => d.split("-").reverse().join("/");

export default async function VisiteBlanchePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const r = est ? await haccpVisiteBlanche(s.ctx, est.id) : null;
  const levelIdx = r ? LEVELS.findIndex((l) => l.code === r.level) : -1;
  const level = r ? LEVELS[levelIdx]! : null;
  const counted = r ? r.gaps.filter((g) => g.severity !== "conseil") : [];
  const advice = r ? r.gaps.filter((g) => g.severity === "conseil") : [];
  // Audit total v0.700 AX-08 (v0.702) : en lecture seule, « Nouvelle réception » (refusée) devient la liste des réceptions.
  const go = (href: string) => lienOuvrable(s.ctx, href) ?? href;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Visite blanche"
        description={`Votre contrôle d'hygiène avant le vrai, sur ${VISITE_WINDOW_DAYS} jours.`}
        actions={
          <EstablishmentPicker
            action="/haccp/visite-blanche"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est || !r || !level ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <section
            aria-label="Niveau estimé"
            className={cn("rounded-2xl border p-5 shadow-xs", LEVEL_TONE[r.level].box)}
            data-visite-level={r.level}
          >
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
                  <div
                    className={cn("h-2 rounded-full", i === levelIdx ? LEVEL_TONE[l.code].bar : "bg-border")}
                    aria-hidden
                  />
                  <p
                    className={cn(
                      "mt-1 text-xs leading-tight",
                      i === levelIdx ? "font-semibold text-fg" : "text-muted",
                    )}
                  >
                    {cesure(l.label)}
                    {i === levelIdx && <span className="sr-only"> (votre niveau)</span>}
                  </p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-muted">
              {r.ok.length}/{r.checked - advice.length} en ordre · du {frDay(r.from)} au {frDay(r.to)} · estimation, pas
              la note officielle Alim&apos;confiance.
            </p>
          </section>

          {counted.length > 0 && (
            <section aria-labelledby="vb-ecarts" className="space-y-3">
              <h2 id="vb-ecarts" className="text-base font-semibold">{`À reprendre (${counted.length})`}</h2>
              <ul className="grid gap-3 lg:grid-cols-2">
                {counted.map((g) => (
                  <li
                    key={g.id}
                    className={cn(
                      "flex flex-col items-start rounded-2xl border p-4 shadow-xs",
                      SEVERITY_TONE[g.severity],
                    )}
                    data-gap={g.id}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", SEVERITY_BADGE[g.severity])}
                      >
                        {severityLabel[g.severity]}
                      </span>
                      <span className="text-xs text-muted">{DOMAINS[g.domain]}</span>
                    </div>
                    <p className="mt-2 font-semibold">{g.title}</p>
                    <details className="mb-3 mt-1 text-sm">
                      <summary className="cursor-pointer text-xs font-semibold text-muted">Pourquoi&nbsp;?</summary>
                      <p className="mt-1">{g.todo}</p>
                      <p className="mt-1 text-xs text-muted">{g.why}</p>
                    </details>
                    <Link
                      href={go(g.href)}
                      className="mt-auto inline-flex h-11 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent touch-manipulation hover:bg-accent-strong"
                    >
                      {g.cta}
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.ok.length > 0 && (
            <Card>
              <CardTitle>{`En ordre (${r.ok.length})`}</CardTitle>
              <ul className="grid gap-2 text-sm sm:grid-cols-2">
                {r.ok.map((o) => (
                  <li key={o.id} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                    <span>{o.title}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {advice.length > 0 && (
            <Card>
              <CardTitle>Conseils</CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {advice.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="font-medium">{g.title}</span>
                    <Link
                      href={go(g.href)}
                      className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                    >
                      {g.cta}
                    </Link>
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
