import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dayBoard } from "@/lib/services/clock";
import { CLOCK_KINDS, CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL, CLOCK_STATE_LABEL, fmtMinutes, parisHHMM, serviceDay, type ClockKind } from "@/lib/team/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CancelForm } from "../haccp/cancel-form";
import { EstablishmentPicker } from "../haccp/ui";
import { applyPlanningAction, approveEventAction, cancelEventAction, manualEventAction } from "./actions";

export const metadata: Metadata = { title: "Pointeuse" };

const shiftDay = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const STATE_TONE = { absent: "neutral", present: "success", pause: "warning", parti: "accent" } as const;

export default async function ClockDayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = serviceDay(new Date());
  const raw = typeof sp.d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const day = raw > today ? today : raw;
  const canManage = hasPermission(s.ctx, "clock.manage");
  const b = est ? await dayBoard(s.ctx, est.id, day) : null;
  const label = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00Z`));
  const q = (d: string) => `/pointeuse?e=${est?.id ?? ""}&d=${d}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Pointeuse" description={`${label.charAt(0).toUpperCase()}${label.slice(1)} : qui est là, les heures pointées et les écarts avec le planning. Un pointage entre minuit et 5 h compte pour la veille.`}
        actions={<EstablishmentPicker action="/pointeuse" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !b ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link href={q(shiftDay(day, -1))} className="inline-flex h-9 items-center rounded-[10px] border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">← Veille</Link>
            {day !== today && <Link href={q(today)} className="inline-flex h-9 items-center rounded-[10px] border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Aujourd&apos;hui</Link>}
            {day < today && <Link href={q(shiftDay(day, 1))} className="inline-flex h-9 items-center rounded-[10px] border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Lendemain →</Link>}
            <Link href={`/pointeuse/borne?e=${est.id}`} className="ml-auto inline-flex h-9 items-center rounded-[10px] bg-accent px-3 font-semibold text-white shadow-accent hover:bg-accent-strong">Ouvrir la borne</Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card><p className="text-[13px] font-medium text-muted">Présents</p><p className="num mt-2 text-[28px] font-bold leading-none tracking-[-0.035em] text-fg">{b.present}</p></Card>
            <Card><p className="text-[13px] font-medium text-muted">En pause</p><p className="num mt-2 text-[28px] font-bold leading-none tracking-[-0.035em] text-fg">{b.onBreak}</p></Card>
            <Card><p className="text-[13px] font-medium text-muted">Points d&apos;attention</p><p className={`num mt-2 text-[28px] font-bold leading-none tracking-[-0.035em] ${b.withIssues ? "text-warning" : "text-fg"}`}>{b.withIssues}</p></Card>
          </div>
          {!b.rows.length ? (
            <EmptyState title="Personne n'est prévu ni n'a pointé ce jour-là"
              action={canManage ? <Link href={`/pointeuse/codes?e=${est.id}`} className="text-sm text-accent hover:underline">Donner un code PIN aux salariés</Link> : undefined}>
              Chaque salarié pointe sur la borne avec son code PIN personnel. Les shifts du planning apparaissent ici même sans pointage.
            </EmptyState>
          ) : (
            <Card className="min-w-0 overflow-x-auto p-0">
              <table className={tableClass}>
                <thead><tr><th>Salarié</th><th>Prévu</th><th>Pointages</th><th>Pointé</th><th>Écart</th><th>À regarder</th></tr></thead>
                <tbody>{b.rows.map((r) => (
                  <tr key={r.employee.id} className="align-top">
                    <td><p className="font-medium">{r.employee.name}</p><p className="text-xs text-muted">{r.employee.team}</p>
                      <Badge tone={STATE_TONE[r.state]}>{CLOCK_STATE_LABEL[r.state]}</Badge></td>
                    <td className="whitespace-nowrap text-xs">{r.shifts.length ? r.shifts.map((x) => (
                      <p key={x.id}>{x.startTime} → {x.endTime}{x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""}{x.validated && <span className="text-success"> · validé</span>}</p>
                    )) : <span className="text-muted">Pas de shift</span>}</td>
                    <td><ul className="space-y-1">{r.events.map((e) => (
                      <li key={e.id} className={`flex flex-wrap items-center gap-1.5 text-xs ${e.status === "annule" ? "text-muted line-through" : ""}`}>
                        <span className="num font-mono">{parisHHMM(e.at)}</span> {CLOCK_KIND_LABEL[e.kind as ClockKind]}
                        {e.source !== "borne" && <Badge tone={e.source === "hors_ligne" ? "warning" : "neutral"} title={e.reason ?? undefined}>{CLOCK_SOURCE_LABEL[e.source]}{e.geoDistanceM !== null ? ` · à ${e.geoDistanceM} m` : ""}</Badge>}
                        {e.status === "a_valider" && <Badge tone="warning">À valider</Badge>}
                        {canManage && b.photos.includes(e.id) && <a href={`/pointeuse/photo/${e.id}`} target="_blank" rel="noopener" className="text-accent underline-offset-2 hover:underline">Photo</a>}
                        {e.status === "annule" && e.cancelReason && <span className="no-underline">({e.cancelReason})</span>}
                        {canManage && e.status === "a_valider" && <ActionForm action={approveEventAction} hidden={{ id: e.id }} submit="Valider" className="inline-block space-y-0" buttonClass="h-6 rounded-md border border-border px-2 text-[11px] bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />}
                        {canManage && e.status !== "annule" && <CancelForm id={e.id} action={cancelEventAction} />}
                      </li>
                    ))}{!r.events.length && <li className="text-xs text-muted">Aucun</li>}</ul></td>
                    <td className="whitespace-nowrap">{r.sessions.length ? fmtMinutes(r.worked) : "—"}</td>
                    <td className="whitespace-nowrap">{r.worked !== null && r.sessions.length && r.planned ? <span className={Math.abs(r.worked - r.planned) > 15 ? "font-medium text-warning" : ""}>{r.worked - r.planned >= 0 ? "+" : ""}{fmtMinutes(r.worked - r.planned)}</span> : "—"}</td>
                    <td className="text-xs">{r.issues.length ? <ul className="space-y-0.5 text-warning">{r.issues.map((i) => <li key={i}>{i}</li>)}</ul> : <span className="text-success">RAS</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </Card>
          )}
          {canManage && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <h2 className="mb-1 text-[15px] font-semibold leading-snug text-fg">Reporter dans le planning</h2>
                <p className="mb-3 text-xs text-muted">Valide les shifts de la journée avec les heures pointées (arrivée, départ, pauses). Les journées incomplètes ou avec un pointage à valider restent à faire à la main dans le planning.</p>
                <ActionForm action={applyPlanningAction} hidden={{ establishmentId: est.id, day }} submit="Reporter les heures pointées" pending="Report…" />
              </Card>
              <Card>
                <h2 className="mb-1 text-[15px] font-semibold leading-snug text-fg">Ajouter un pointage oublié</h2>
                <p className="mb-3 text-xs text-muted">Il est marqué « Saisie du responsable » avec votre nom et le motif.</p>
                {b.employees.length ? (
                  <ActionForm action={manualEventAction} hidden={{ day }} submit="Ajouter" reset>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <select name="employeeId" required aria-label="Salarié" className="h-10 rounded-[10px] border border-border px-3 text-sm text-fg">
                        {b.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                      </select>
                      <select name="kind" aria-label="Type de pointage" className="h-10 rounded-[10px] border border-border px-3 text-sm text-fg">
                        {CLOCK_KINDS.map((k) => <option key={k} value={k}>{CLOCK_KIND_LABEL[k]}</option>)}
                      </select>
                      <input type="time" name="time" required aria-label="Heure" className="h-10 rounded-[10px] border border-border px-3 text-sm text-fg" />
                    </div>
                    <input name="reason" required minLength={3} maxLength={300} placeholder="Motif (ex. oubli de pointage, confirmé par le chef)" aria-label="Motif" className="h-10 w-full rounded-[10px] border border-border px-3 text-sm text-fg" />
                  </ActionForm>
                ) : <Alert tone="info" title="Aucun salarié actif dans cet établissement." />}
              </Card>
            </div>
          )}
        </div>
      )}
    </>
  );
}
