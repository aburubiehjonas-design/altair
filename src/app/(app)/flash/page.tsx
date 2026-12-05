import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Settings2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { addDaysIso } from "@/lib/reports/period";
import { FLASH_DEFS, STATE_LABEL, STATE_TONE, flashDate } from "@/lib/flash/rules";
import { flashDay, flashHistory } from "@/lib/services/flash";
import { Alert, Badge, Card, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { flashQuery } from "./query";

export const metadata: Metadata = { title: "Flash" };

export default async function FlashPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("flash.view");
  const q = await flashQuery(s.ctx, await searchParams);
  if (!q.establishmentId) return <EmptyState title="Aucun établissement accessible" />;
  const list = await flashDay(s.ctx, q.establishmentId, q.day);
  const history = await flashHistory(s.ctx, q.establishmentId, { from: addDaysIso(q.day, -13), to: q.day });
  const many = q.scope.establishments.length > 1;
  const nav = (day: string) => `/flash?${new URLSearchParams({ e: q.establishmentId!, jour: day })}`;
  const est = list[0]!.establishment;

  return (
    <>
      <PageHeader eyebrow="ALTAIR Pilotage" title="Flash" description={`${est.name} · ${flashDate(q.day)}`}
        actions={hasPermission(s.ctx, "structure.manage") ? <Link href={`/flash/reglages?e=${q.establishmentId}`} className={buttonClass("secondary", "sm")}><Settings2 className="h-4 w-4" aria-hidden />Réglages</Link> : undefined} />

      <form method="get" action="/flash" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Choisir la journée et l'établissement">
        {many ? <Select name="e" defaultValue={q.establishmentId} aria-label="Établissement" className="h-11 min-w-44 lg:h-9">
          {q.scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select> : <input type="hidden" name="e" value={q.establishmentId} />}
        <Input type="date" name="jour" defaultValue={q.day} max={q.today} aria-label="Journée" className="h-11 lg:h-9" />
        <button type="submit" className={buttonClass("secondary", "sm")}>Afficher</button>
        <Link href={nav(addDaysIso(q.day, -1))} className={buttonClass("ghost", "sm")}>Veille</Link>
        {q.day < q.today && <Link href={nav(q.today)} className={buttonClass("ghost", "sm")}>Aujourd&apos;hui</Link>}
      </form>

      {list[0]!.isDemo && <Alert tone="demo" title="Organisation de démonstration">Données fictives.</Alert>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-flash-day>
        {list.map((f) => {
          const def = FLASH_DEFS[f.kind];
          const pct = f.progress.total ? Math.round((f.progress.done / f.progress.total) * 100) : 0;
          const href = def.ready ? `/flash/${f.kind}?${q.qs()}` : `/rapports/fermeture?${new URLSearchParams({ e: q.establishmentId!, jour: q.day })}`;
          return (
            <Link key={f.kind} href={href} className="group block" data-flash-card={f.kind}>
              <Card className="h-full transition-colors group-hover:border-border-strong">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[13px] text-muted">{f.time.replace(":", "h")}</p>
                    <h2 className="text-[17px] font-bold text-fg"><span aria-hidden>{def.emoji} </span>{def.label}</h2>
                  </div>
                  {def.ready ? <Badge tone={STATE_TONE[f.state]}>{STATE_LABEL[f.state]}</Badge> : <Badge>Rapport de fermeture</Badge>}
                </div>
                {def.ready ? <>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={f.progress.done} aria-valuemin={0} aria-valuemax={f.progress.total} aria-label="Avancement">
                    <div className={`h-full rounded-full ${pct === 100 ? "bg-success" : "bg-accent"}`} style={{ width: `${pct}%` }} />
                  </div>
                  <p className="mt-2 text-[13px] text-muted">{f.progress.done}/{f.progress.total} éléments obligatoires</p>
                  {!f.frozen && f.progress.missing.length > 0 && <p className="mt-1 text-[13px] text-warning">À faire : {f.progress.missing.slice(0, 3).join(", ")}{f.progress.missing.length > 3 ? "…" : ""}</p>}
                  {f.frozen && <p className="mt-1 text-[13px] text-muted">Validé par {f.validatedBy ?? "un ancien compte"}{f.sharedAt ? " · envoyé" : ""}</p>}
                  {f.onDuty.length > 0 && <p className="mt-1 text-[13px] text-muted">Responsable : {f.onDuty.join(", ")}</p>}
                </> : <p className="mt-3 text-[13px] text-muted">Le Flash fermeture arrive avec la suite du cahier des charges ; en attendant, le rapport de fermeture de la journée.</p>}
                <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-accent">{def.ready ? (f.frozen ? "Voir" : "Compléter") : "Ouvrir"}<ChevronRight className="h-4 w-4" aria-hidden /></span>
              </Card>
            </Link>
          );
        })}
      </div>

      <Card className="mt-6">
        <h2 className="mb-2 text-[15px] font-semibold text-fg">Historique (14 jours)</h2>
        {history.length === 0 ? <p className="text-sm text-muted">Aucun Flash validé sur la période.</p> : (
          <ul className="divide-y divide-border text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link className="font-medium text-fg hover:underline" href={`/flash/${h.kind}?${new URLSearchParams({ e: q.establishmentId!, jour: h.day })}`}>
                  {flashDate(h.day)} · {FLASH_DEFS[h.kind as keyof typeof FLASH_DEFS]?.label ?? h.kind}{h.version > 1 ? ` (version ${h.version})` : ""}
                </Link>
                <span className="text-muted">{h.status === "partage" ? "Envoyé" : "Validé"}{h.by ? ` · ${h.by}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
