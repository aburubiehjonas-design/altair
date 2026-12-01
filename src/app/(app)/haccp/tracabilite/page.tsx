import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { receptionChoices } from "@/lib/services/haccp";
import { UNIDENTIFIED_TRACE_LABEL, listTraces } from "@/lib/services/haccp-trace";
import { TRACE_USAGES, traceUsageLabel } from "@/lib/haccp/rules";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { cancelTraceAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker, fmtDateTime } from "../ui";
import Link from "next/link";
import { TraceForm } from "./trace-form";
import { BurstForm } from "./burst-form";

export const metadata: Metadata = { title: "Traçabilité" };
const minus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const frDate = (iso: string) => iso.split("-").reverse().join("/");

export default async function TracePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"), canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const today = todayParis();
  const period = { from: minus(today, q ? 3 * 365 : 30), to: today };
  const [rows, choices] = est ? await Promise.all([listTraces(s.ctx, [est.id], period, { search: q || null }), canRecord ? receptionChoices(s.ctx) : null]) : [[], null];
  const mode = sp.mode === "detaillee" ? "detaillee" : sp.mode === "rafale" ? "rafale" : "detaillee";
  const completerId = typeof sp.completer === "string" ? sp.completer : null;
  const toComplete = completerId ? rows.find((t) => t.id === completerId && t.productLabel === UNIDENTIFIED_TRACE_LABEL) ?? null : null;
  const pending = rows.filter((t) => !t.cancelledAt && t.productLabel === UNIDENTIFIED_TRACE_LABEL).length;
  const tab = (m: string, label: string) => (
    <Link href={`/haccp/tracabilite?e=${est?.id}&mode=${m}`} aria-current={mode === m && !toComplete ? "page" : undefined}
      className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-[10px] border px-3 py-2 text-center text-sm font-medium leading-snug ${mode === m && !toComplete ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}>{label}</Link>
  );
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Traçabilité"
        description="Photo de l'étiquette, lot, DLC et allergènes à chaque réception, entame ou utilisation : en cas d'alerte sanitaire, retrouvez en quelques secondes ce qui a été reçu et utilisé (règlement (CE) n° 178/2002, art. 18)."
        actions={<div className="flex flex-wrap items-end gap-2"><Link href="/haccp/tracabilite/lot" className="order-last inline-flex h-10 items-center rounded-[10px] border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg">Retrouver un lot</Link><EstablishmentPicker action="/haccp/tracabilite" establishments={scope.establishments} selected={est?.id ?? ""} /></div>} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          {canRecord && choices && <Card className="min-w-0 xl:self-start">
            {toComplete ? (
              <>
                <CardTitle hint={`Photographiée le ${fmtDateTime(toComplete.takenAt)} par ${toComplete.by}`} action={<Link href={`/haccp/tracabilite?e=${est.id}`} className="text-sm text-accent hover:underline">Fermer</Link>}>Compléter l&apos;étiquette</CardTitle>
                <TraceForm key={toComplete.id} complete={{ id: toComplete.id, usage: toComplete.usage, hasPhoto: toComplete.hasPhoto }} establishmentId={est.id} usages={TRACE_USAGES} allergens={ALLERGENS} items={choices.items.map((i) => i.name)} suppliers={choices.suppliers.map((x) => x.name)} />
              </>
            ) : (
              <>
                <CardTitle>Nouvelle étiquette</CardTitle>
                <div className="mb-4 flex gap-2" role="group" aria-label="Mode de saisie">{tab("rafale", "Rafale (photos à la suite)")}{tab("detaillee", "Détaillée (avec le produit)")}</div>
                {mode === "rafale" ? <BurstForm establishmentId={est.id} usages={TRACE_USAGES} />
                  : <TraceForm establishmentId={est.id} usages={TRACE_USAGES} allergens={ALLERGENS} items={choices.items.map((i) => i.name)} suppliers={choices.suppliers.map((x) => x.name)} />}
              </>
            )}
          </Card>}
          <Card className="min-w-0 xl:self-start">
            <CardTitle hint={q ? "3 dernières années" : `30 derniers jours${pending ? ` · ${pending} à identifier` : ""}`}>{q ? `Recherche « ${q} »` : "Étiquettes enregistrées"}</CardTitle>
            <form method="get" action="/haccp/tracabilite" className="mb-4 flex gap-2" role="search">
              <input type="hidden" name="e" value={est.id} />
              <input name="q" defaultValue={q} maxLength={80} aria-label="Rechercher un produit ou un lot" placeholder="Produit, n° de lot, fournisseur…" className="h-11 min-w-0 flex-1 rounded-[10px] border border-border px-3 text-sm text-fg" />
              <button type="submit" className="h-11 rounded-[10px] border border-border px-4 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg">Rechercher</button>
            </form>
            {!rows.length ? <EmptyState title={q ? "Aucun résultat" : "Aucune étiquette enregistrée"}>Donnée manquante.</EmptyState> : (
              <ul className="divide-y divide-border">{rows.map((t) => (
                <li key={t.id} className={`flex gap-3 py-3 ${t.cancelledAt ? "opacity-50" : ""}`}>
                  {t.hasPhoto ? (
                    <a href={`/haccp/tracabilite/photo/${t.id}`} target="_blank" rel="noopener" className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/haccp/tracabilite/photo/${t.id}`} alt={`Étiquette ${t.productLabel}`} loading="lazy" className="h-16 w-16 rounded-[10px] border border-border object-cover" />
                    </a>
                  ) : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-[10px] border border-dashed border-border-strong text-[11px] leading-tight text-muted">sans photo</span>}
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-medium">{t.productLabel}{t.brand && <span className="font-normal text-muted"> · {t.brand}</span>}</p>
                    <p className="text-xs text-muted">{[t.lotNumber && `Lot ${t.lotNumber}`, t.dlc && `DLC ${frDate(t.dlc)}`, t.supplierName, t.weight].filter(Boolean).join(" · ") || "Lot et DLC : donnée manquante"}</p>
                    <p className="mt-1 flex flex-wrap gap-1"><Badge>{traceUsageLabel(t.usage)}</Badge>{t.productionName && <Badge tone="accent">{t.productionName}</Badge>}
                      {(t.allergens ?? []).map((a) => <Badge key={a} tone="warning">{allergenLabel(a)}</Badge>)}</p>
                    <p className="mt-1 text-[11px] text-muted">{fmtDateTime(t.takenAt)} · {t.by}{t.comment && ` · ${t.comment}`}</p>
                    {t.cancelledAt && <p className="text-[11px]"><Badge>annulé</Badge> {t.cancelReason}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {canRecord && !t.cancelledAt && t.productLabel === UNIDENTIFIED_TRACE_LABEL && <Link href={`/haccp/tracabilite?e=${est.id}&completer=${t.id}`} className="inline-flex h-10 items-center rounded-[10px] border border-accent px-3 text-sm font-semibold text-accent hover:bg-accent-soft">Compléter</Link>}
                    {canManage && !t.cancelledAt && <CancelForm id={t.id} action={cancelTraceAction} />}
                  </div>
                </li>
              ))}</ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
