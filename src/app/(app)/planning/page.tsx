import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, Plus, Printer, Trash2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { clockedTimesForWeek, cumulativeBalances, findReplacements, listShiftTemplates, planningReadAt, shiftVersion, weekPerformance } from "@/lib/services/planning";
import { planningCostStrip } from "@/lib/services/planning-strip";
import { CostStrip } from "@/components/planning/cost-strip";
import { D, formatEUR, Money } from "@/lib/finance";
import { DAY_LABELS, absenceLabel, absenceShort, addDays, fmtHours, isoWeekNumber, mondayOf, shiftColor, shortDate, span, workedMinutes } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../scope-data";
import { AbsenceEditor, BudgetForm, ReplacementList, BulkDeleteForm, DayNoteForm, ShiftEditor, TeamPublishButton, ValidateDayButton, ValidationForm, WeekActions } from "./editors";
import { DraggableShift, DraggableTemplate, DropCell, TimelineBar } from "./dnd";

export const metadata: Metadata = { title: "Planning" };
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** 07:00 → 7h00, comme sur un planning papier. */
const hm = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;
const signed = (m: number) => `${m > 0 ? "+" : m < 0 ? "-" : ""}${fmtHours(Math.abs(m))}`;
const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };

export default async function PlanningPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <><PageHeader eyebrow="ALTAIR Équipe" title="Planning" /><EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState></>;
  const today = todayParis();
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : isDate(sp.jour) ? sp.jour : today);
  const vue = sp.vue === "jour" ? "jour" : sp.vue === "heures" ? "heures" : "semaine";
  const jour = isDate(sp.jour) && mondayOf(sp.jour) === monday ? sp.jour : monday <= today && today <= addDays(monday, 6) ? today : monday;
  const [perf, templates, clocked, balances, strip] = await Promise.all([weekPerformance(s.ctx, est.id, monday), listShiftTemplates(s.ctx, est.id), clockedTimesForWeek(s.ctx, est.id, monday), cumulativeBalances(s.ctx, est.id, monday), planningCostStrip(s.ctx, est.id, monday)]);
  const w = perf.week;
  const canManage = hasPermission(s.ctx, "team.manage");
  // Filtre d'équipe (salle, cuisine…) : même vue, une équipe ou toutes.
  const teamFilter = typeof sp.equipe === "string" && w.teams.includes(sp.equipe) ? sp.equipe : null;
  const shownTeams = teamFilter ? [teamFilter] : w.teams;
  const eq = teamFilter ? `&equipe=${encodeURIComponent(teamFilter)}` : "";
  const base = `/planning?e=${est.id}${eq}`;
  const weekHref = (m: string) => `${base}&semaine=${m}${vue === "jour" ? `&vue=jour&jour=${addDays(m, (Date.parse(jour) - Date.parse(monday)) / 86_400_000)}` : vue === "heures" ? "&vue=heures" : ""}`;
  const c = { establishmentId: est.id, vue };
  const employees = w.rows.filter((r) => !r.employee.archivedAt).map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }));
  const allShifts = [...w.rows.flatMap((r) => r.shifts), ...w.unassigned];

  // Panneau d'édition (paramètres ajout / shift / absence).
  const editShift = typeof sp.shift === "string" ? allShifts.find((x) => x.id === sp.shift) : undefined;
  const addFor = typeof sp.ajout === "string" ? sp.ajout : null;
  const absFor = typeof sp.absence === "string" ? w.rows.find((r) => r.employee.id === sp.absence) : undefined;
  const wantReplacement = canManage && editShift && !editShift.validatedAt && sp.remplacant === "1";
  const replacement = wantReplacement ? await findReplacements(s.ctx, editShift.id) : null;
  const editDate = isDate(sp.date) ? sp.date : jour;
  const closeHref = vue === "jour" ? `${base}&semaine=${monday}&vue=jour&jour=${jour}` : vue === "heures" ? `${base}&semaine=${monday}&vue=heures` : `${base}&semaine=${monday}`;
  const bulk = canManage && sp.panneau === "suppression";
  const panel = bulk ? (
    <Card className="mb-6 max-w-4xl">
      <CardTitle action={<Link href={closeHref} className="text-xs text-muted hover:text-fg">Fermer</Link>} hint="Les shifts déjà validés (heures réelles) sont conservés">Supprimer des shifts sur plusieurs personnes</CardTitle>
      <BulkDeleteForm c={c} readAt={await planningReadAt()} employees={w.rows.filter((r) => shownTeams.includes(r.employee.team)).map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }))}
        days={w.days.map((d, i) => ({ date: d, label: `${DAY_LABELS[i]} ${shortDate(d)}` }))} />
    </Card>
  ) : canManage && (editShift || addFor || absFor) ? (
    <Card className="mb-6 max-w-3xl">
      <CardTitle action={<Link href={closeHref} className="text-xs text-muted hover:text-fg">Fermer</Link>}>
        {editShift ? "Modifier le shift" : absFor ? `Repos ou absence · ${absFor.employee.firstName} ${absFor.employee.lastName}` : "Nouveau shift"}
      </CardTitle>
      {absFor ? (
        <AbsenceEditor c={c} employee={{ id: absFor.employee.id, name: absFor.employee.firstName }} date={editDate}
          existing={absFor.absences.filter((a) => a.date === editDate).map((a) => ({ id: a.id, label: `${absenceLabel(a.kind)}${PART[a.part] ?? ""}` }))} />
      ) : (
        <>
          {editShift?.validatedAt ? (
            // FIN-005 : un shift validé est figé (heures réelles, paie) ; ni « Enregistrer » ni « Supprimer », seulement l'annulation motivée.
            <p className="text-sm text-muted" data-testid="shift-locked">Shift validé : ses heures sont figées. Pour le modifier ou le supprimer, annulez d&apos;abord la validation ci-dessous (motif obligatoire, tracé dans le journal).</p>
          ) : (
            <ShiftEditor c={c} employees={employees} teams={w.teams} shift={editShift}
              templates={templates.map((t) => ({ id: t.id, name: t.name, startTime: t.startTime, endTime: t.endTime, team: t.team }))}
              defaults={addFor ? (addFor.startsWith("equipe:") ? { team: addFor.slice(7), date: editDate } : { employeeId: addFor, date: editDate }) : undefined} />
          )}
          {editShift && !editShift.validatedAt && (
            <div className="mt-4 border-t border-border pt-4">
              {replacement ? (
                <>
                  <h3 className="mb-2 text-sm font-semibold">Remplaçants possibles · équipe {editShift.team}</h3>
                  <ReplacementList c={c} shift={{ id: editShift.id, date: editShift.date, version: shiftVersion(editShift) }}
                    candidates={replacement.candidates.map((x) => ({ employeeId: x.employeeId, name: x.name, hours: fmtHours(x.minutesAfter), contract: x.contractMinutes === null ? null : fmtHours(x.contractMinutes), warnings: x.warnings, sameDay: x.sameDay }))} />
                </>
              ) : (
                <Link href={`${closeHref}&shift=${editShift.id}&remplacant=1`} className={buttonClass("secondary", "sm")} data-testid="find-replacement">Trouver un remplaçant</Link>
              )}
            </div>
          )}
          {editShift && editShift.employeeId && editShift.date <= today && <div className="mt-4"><ValidationForm c={c} shift={{ ...editShift, validated: !!editShift.validatedAt }} /></div>}
        </>
      )}
    </Card>
  ) : null;

  const teamPublished = (t: string) => w.status !== "brouillon" && (!w.publishedTeams || w.publishedTeams.includes(t));
  const statusBadge = w.status !== "brouillon" && w.publishedTeams ? <Badge tone="warning">Publié pour {w.publishedTeams.join(", ")}</Badge>
    : w.status === "publie" ? <Badge tone="success">Publié le {w.publishedAt!.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</Badge>
    : w.status === "modifie" ? <Badge tone="warning">Modifié depuis la publication</Badge> : <Badge>Brouillon</Badge>;
  const dayMinutes = (d: string) => allShifts.filter((x) => x.date === d && x.employeeId).reduce((n, x) => n + workedMinutes(x), 0);
  const alertsBy = (empId: string) => w.alerts.filter((a) => a.employeeId === empId);
  const chipBody = (x: (typeof allShifts)[number]) => (
    <>
      {x.tag && <span className="block font-semibold">{x.tag}</span>}
      <span className="num">{hm(x.startTime)} - {hm(x.endTime)}{x.breakMinutes ? ` (${x.breakMinutes}mn)` : ""}</span>{x.validatedAt && <span className={x.noShow ? "ml-1 text-danger" : "ml-1 text-success"} title={x.noShow ? "Absent" : `Validé : ${x.actualStart}–${x.actualEnd}`}>{x.noShow ? "absent" : "✓"}</span>}
    </>
  );
  const chipClass = (x: (typeof allShifts)[number]) => cn("block rounded-md border px-1.5 py-1 text-[11px] leading-tight", shiftColor(x).cls, canManage && "hover:ring-1 hover:ring-accent");
  const chipHref = (x: (typeof allShifts)[number]) => `${base}&semaine=${monday}&shift=${x.id}${vue === "jour" ? `&vue=jour&jour=${jour}` : ""}`;
  const chip = (x: (typeof allShifts)[number]) => canManage && !x.validatedAt
    ? <DraggableShift key={x.id} id={x.id} version={shiftVersion(x)} href={chipHref(x)} className={chipClass(x)} title="Glisser vers une autre case pour déplacer (Alt ou Ctrl : copier)">{chipBody(x)}</DraggableShift>
    : <Link key={x.id} href={canManage ? chipHref(x) : "#"} className={chipClass(x)}>{chipBody(x)}</Link>;
  /** Heures réellement pointées (pointeuse), sous le planning : seulement pour les rôles qui voient la pointeuse. */
  const clockedLine = (empId: string, d: string) => {
    const c0 = clocked?.get(`${empId}|${d}`);
    if (!c0) return null;
    return <p className="num text-[10px] leading-tight text-muted" data-clocked title="Heures réellement pointées (visible des responsables seulement)">Pointé {c0.label}{c0.minutes !== null ? ` · ${fmtHours(c0.minutes)}` : ""}</p>;
  };

  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Planning"
        description="Planifiez la semaine par équipe, glissez les shifts à la souris, posez repos et congés, dupliquez la semaine précédente puis publiez : chaque salarié reçoit ses horaires par e-mail. Les alertes rappellent les limites de la convention HCR." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex flex-wrap items-end gap-2" aria-label="Choisir l'établissement">
          {scope.establishments.length > 1 && <div><label htmlFor="p-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="p-e" name="e" defaultValue={est.id} className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>}
          <input type="hidden" name="semaine" value={monday} />
          {scope.establishments.length > 1 && <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>}
        </form>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={weekHref(addDays(monday, -7))} className={buttonClass("ghost", "sm") + " h-9"} aria-label="Semaine précédente"><ChevronLeft className="h-4 w-4" /></Link>
          <span className="num whitespace-nowrap text-[13px] font-medium sm:text-sm"><span className="mr-2 rounded bg-fg px-1.5 py-0.5 text-[11px] font-semibold text-bg" data-week-number>S. {isoWeekNumber(monday)}</span>Semaine du {shortDate(monday)} au {shortDate(addDays(monday, 6))}/{addDays(monday, 6).slice(0, 4)}</span>
          <Link href={weekHref(addDays(monday, 7))} className={buttonClass("ghost", "sm") + " h-9"} aria-label="Semaine suivante"><ChevronRight className="h-4 w-4" /></Link>
          <Link href={`${base}&semaine=${mondayOf(today)}${vue === "jour" ? `&vue=jour&jour=${today}` : ""}`} className={buttonClass("secondary", "sm") + " h-9"}>Aujourd&apos;hui</Link>
        </div>
        <div className="flex gap-1 rounded-[10px] border border-border bg-surface p-0.5 text-sm shadow-xs">
          <Link href={`${base}&semaine=${monday}`} aria-current={vue === "semaine" ? "page" : undefined} className={cn("rounded-lg px-3 py-1", vue === "semaine" ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>Semaine</Link>
          <Link href={`${base}&semaine=${monday}&vue=jour&jour=${jour}`} aria-current={vue === "jour" ? "page" : undefined} className={cn("rounded-lg px-3 py-1", vue === "jour" ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>Jour</Link>
          <Link href={`${base}&semaine=${monday}&vue=heures`} aria-current={vue === "heures" ? "page" : undefined} className={cn("rounded-lg px-3 py-1", vue === "heures" ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>Heures et budget</Link>
        </div>
      </div>

      <CostStrip strip={strip} establishmentId={est.id} canManage={canManage} />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            {statusBadge}
            <span><span className="text-muted">Heures planifiées </span><span className="num font-medium">{fmtHours(w.plannedMinutes)}</span></span>
            <span title="Heures planifiées × taux horaire brut du contrat, hors charges patronales, primes et heures supplémentaires majorées">
              <span className="text-muted">Coût brut estimé </span>
              <span className="num font-medium">{w.cost ? formatEUR(Money.of(w.cost.toFixed(2))) : w.costPartial ? `${formatEUR(Money.of(w.costPartial.toFixed(2)))} (incomplet)` : "Donnée manquante"}</span>
            </span>
            {w.unassigned.length > 0 && <span className="text-warning">{w.unassigned.length} shift(s) à pourvoir</span>}
            {w.alerts.length > 0 && <span className="text-danger">{w.alerts.length} alerte(s) HCR</span>}
          </div>
          {canManage && <WeekActions c={c} week={monday} published={w.status !== "brouillon"} />}
        </div>
      </Card>

      <div className="mb-4 flex flex-wrap items-center gap-2" data-planning-toolbar>
        <div className="flex flex-wrap gap-1 rounded-[10px] border border-border bg-surface p-0.5 text-xs shadow-xs" aria-label="Équipe affichée">
          <Link href={`/planning?e=${est.id}&semaine=${monday}${vue !== "semaine" ? `&vue=${vue}` : ""}`} aria-current={!teamFilter ? "page" : undefined} className={cn("rounded-lg px-2.5 py-1", !teamFilter ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>Toutes les équipes</Link>
          {w.teams.map((t) => (
            <Link key={t} href={`/planning?e=${est.id}&semaine=${monday}&equipe=${encodeURIComponent(t)}${vue !== "semaine" ? `&vue=${vue}` : ""}`} aria-current={teamFilter === t ? "page" : undefined}
              className={cn("flex items-center gap-1.5 rounded-lg px-2.5 py-1", teamFilter === t ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>
              <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team: t }).cls)} />{t}
            </Link>
          ))}
        </div>
        <a href={`/planning/pdf?e=${est.id}&semaine=${monday}${eq}`} target="_blank" rel="noopener" className={buttonClass("secondary", "sm") + " h-8 gap-1.5"} data-print><Printer className="h-3.5 w-3.5" />Imprimer{teamFilter ? ` (${teamFilter})` : ""}</a>
        {w.hasPublishedPdf && <a href={`/planning/pdf?e=${est.id}&semaine=${monday}&publie=1`} target="_blank" rel="noopener" className={buttonClass("ghost", "sm") + " h-8"} data-published-pdf>PDF publié</a>}
        {canManage && <Link href={`${base}&semaine=${monday}&panneau=suppression${vue !== "semaine" ? `&vue=${vue}` : ""}`} className={buttonClass("ghost", "sm") + " h-8 gap-1.5"}><Trash2 className="h-3.5 w-3.5" />Supprimer plusieurs shifts</Link>}
        <Link href={`/planning/modeles?e=${est.id}`} className={buttonClass("ghost", "sm") + " h-8"}>Horaires types</Link>
        <Link href={`/planning/proposition?e=${est.id}&semaine=${monday}`} className={buttonClass("ghost", "sm") + " h-8"} data-auto-planning-link>Planning proposé</Link>
      </div>
      {canManage && vue === "semaine" && templates.length > 0 && (
        <div className="sticky top-14 z-10 -mx-2 mb-3 flex flex-wrap items-center gap-1.5 rounded-control bg-bg/90 px-2 py-2 text-xs backdrop-blur print:hidden" data-template-palette>
          <span className="text-muted">Glissez un shift prédéfini sur une case :</span>
          {templates.map((t) => (
            <DraggableTemplate key={t.id} id={t.id} title={`${t.startTime}–${t.endTime}${t.breakMinutes ? `, pause ${t.breakMinutes} min` : ""}`} className={cn("rounded-md border px-2 py-1", shiftColor({ color: t.color, team: t.team ?? "" }).cls)}>
              {t.name} <span className="num text-muted">{t.startTime}–{t.endTime}</span>
            </DraggableTemplate>
          ))}
        </div>
      )}

      {panel}

      {!w.rows.length && !w.unassigned.length ? (
        <EmptyState title="Personne à planifier" action={canManage ? <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>Créer une fiche salarié</Link> : undefined}>
          Le planning affiche les salariés de {est.name} sous contrat cette semaine.
        </EmptyState>
      ) : vue === "semaine" ? (
        <Card className="overflow-x-auto p-0" tabIndex={0} role="region" aria-label="Planning de la semaine (défilement horizontal)">
          <table className="w-full min-w-[980px] table-fixed border-collapse text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2/70 text-xs text-muted">
                <th className="sticky left-0 z-10 w-52 bg-surface-2 px-3 py-2.5 text-left font-semibold">Salarié</th>
                {w.days.map((d, i) => (
                  <th key={d} className={cn("px-2 py-2.5 text-left font-semibold", d === today && "text-accent")}>
                    <Link href={`${base}&semaine=${monday}&vue=jour&jour=${d}`} className="hover:text-fg">{DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}</Link>
                    <span className="num block font-normal">{fmtHours(dayMinutes(d))}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(canManage || Object.keys(w.notes).length > 0) && (
                <tr className="border-b border-border/60 bg-warning/5 align-top" data-notes-row>
                  <td className="sticky left-0 z-10 bg-surface px-3 py-1.5 text-xs text-muted">Notes et événements</td>
                  {w.days.map((d) => (
                    <td key={d} className="px-1.5 py-1">
                      {canManage ? <DayNoteForm c={c} date={d} text={w.notes[d] ?? ""} /> : <p className="text-[11px]" data-day-note>{w.notes[d]}</p>}
                    </td>
                  ))}
                </tr>
              )}
              {shownTeams.map((team) => (
                <TeamRows key={team} team={team} />
              ))}
            </tbody>
          </table>
        </Card>
      ) : vue === "jour" ? (
        <DayView />
      ) : (
        <HoursView />
      )}

      {w.alerts.length > 0 && (
        <Card className="mt-6">
          <CardTitle hint="Aide au respect de la convention HCR : la décision reste à l'employeur">Alertes de la semaine</CardTitle>
          <ul className="space-y-1.5 text-sm">
            {w.alerts.map((a, i) => {
              const r = w.rows.find((x) => x.employee.id === a.employeeId);
              return <li key={i} className="flex items-start gap-2"><AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", a.level === "danger" ? "text-danger" : "text-warning")} /><span><span className="font-medium">{r?.employee.firstName} {r?.employee.lastName}</span> : {a.message}</span></li>;
            })}
          </ul>
        </Card>
      )}
      {w.averageMissingWeeks > 0 && w.rows.length > 0 && (
        <p className="mt-3 text-xs text-muted" data-testid="hcr-average-missing">Moyenne sur 12 semaines (46 h au plus, convention HCR) : Donnée manquante, {w.averageMissingWeeks} des 11 semaines précédentes sans planning dans ALTAIR.</p>
      )}
    </>
  );

  function TeamRows({ team }: { team: string }) {
    const rows = w.rows.filter((r) => r.employee.team === team);
    const open = w.unassigned.filter((x) => x.team === team);
    return (
      <>
        <tr className="border-t-4 border-bg" data-team-row={team}>
          <td colSpan={8} className={cn("border-l-4 px-3 py-1.5 text-xs font-semibold", shiftColor({ team }).cls)}><div className="flex flex-wrap items-center gap-3">
            <span>{team} <span className="font-normal text-muted">· {rows.length} · {fmtHours(rows.reduce((n, r) => n + r.minutes, 0))}</span></span>
            <span className={cn("text-[11px] font-normal", teamPublished(team) ? "text-success" : "text-muted")} data-team-status={team}>{teamPublished(team) ? "Publié" : "Non publié"}</span>
            {canManage && <TeamPublishButton c={c} week={monday} team={team} published={teamPublished(team)} />}
          </div></td>
        </tr>
        {rows.map((r) => {
          const al = alertsBy(r.employee.id);
          return (
            <tr key={r.employee.id} className="border-b border-border/60 align-top">
              <td className="sticky left-0 z-10 bg-surface px-3 py-2">
                <Link href={`/equipe/${r.employee.id}`} className="font-medium hover:text-accent">{r.employee.firstName} {r.employee.lastName.toUpperCase()}</Link>
                <p className="num mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted" data-employee-counters>
                  <span title="Heures planifiées cette semaine">{fmtHours(r.minutes)}</span>
                  <span aria-hidden>|</span>
                  <span title="Heures du contrat par semaine">{r.contractMinutes !== null ? fmtHours(r.contractMinutes) : "contrat ?"}</span>
                  {r.diffMinutes !== null && (
                    <span title="Écart de la semaine avec le contrat" className={cn("rounded-full px-1.5 font-semibold", r.diffMinutes > 0 ? "bg-warning/12 text-warning" : r.diffMinutes < 0 ? "bg-danger/12 text-danger" : "bg-success/12 text-success")}>{signed(r.diffMinutes)}</span>
                  )}
                </p>
                {(() => {
                  const b = balances.get(r.employee.id);
                  return b ? <p className="num text-[11px] text-muted" title={`Écart cumulé avec le contrat depuis le ${b.since.split("-").reverse().join("/")} (heures validées, sinon planifiées). Indicateur de gestion, pas la paie.`} data-cumul>Cumul {signed(b.minutes)}</p> : null;
                })()}
                {al.length > 0 && <p className="text-[11px] text-danger" title={al.map((a) => a.message).join("\n")}>{al.length} alerte(s)</p>}
              </td>
              {w.days.map((d) => {
                const abs = r.absences.filter((a) => a.date === d);
                const sh = r.shifts.filter((x) => x.date === d);
                const noContract = !r.contractByDay[d];
                return (
                  <DropCell key={d} employeeId={r.employee.id} team={team} date={d} disabled={!canManage || noContract} className={cn("group px-1.5 py-1.5", noContract && "bg-surface-2/40")}>
                    <div className="space-y-1">
                      {abs.map((a) => {
                        // Bandeau d'absence : les jours consécutifs du même type se lisent comme une seule bande (« Congé payé (5 jours) »).
                        const same = (dd: string) => r.absences.some((x) => x.date === dd && x.kind === a.kind && x.part === a.part);
                        const first = !same(addDays(d, -1)), last = !same(addDays(d, 1));
                        let n = 1; while (same(addDays(d, n))) n++;
                        let before = 0; while (same(addDays(d, -(before + 1)))) before++;
                        const total = n + before;
                        return (
                          <Link key={a.id} href={canManage ? `${base}&semaine=${monday}&absence=${r.employee.id}&date=${d}` : "#"} title={`${absenceLabel(a.kind)}${PART[a.part] ?? ""}`} data-absence={a.kind}
                            className={cn("-mx-1.5 block truncate px-2 py-0.5 text-[10px] font-medium", a.kind === "repos_hebdo" ? "bg-surface-3 text-fg" : /conge|cp/i.test(a.kind) ? "bg-success text-white" : "bg-fg/75 text-bg", first && "ml-0 rounded-l-md", last && "mr-0 rounded-r-md")}>
                            {first ? `${absenceLabel(a.kind)}${PART[a.part] ?? ""} (${total} jour${total > 1 ? "s" : ""})` : <span className="opacity-0">.</span>}
                          </Link>
                        );
                      })}
                      {sh.map(chip)}
                      {clockedLine(r.employee.id, d)}
                      {canManage && !noContract && (
                        <div className="flex gap-1">
                          <Link href={`${base}&semaine=${monday}&ajout=${r.employee.id}&date=${d}`} aria-label={`Ajouter un shift pour ${r.employee.firstName} le ${shortDate(d)}`} className="rounded px-1 text-muted hover:bg-surface-2 hover:text-fg"><Plus className="h-3.5 w-3.5" /></Link>
                          {!abs.length && <Link href={`${base}&semaine=${monday}&absence=${r.employee.id}&date=${d}`} className="rounded px-1 text-[10px] leading-5 text-muted hover:bg-surface-2 hover:text-fg">Repos</Link>}
                        </div>
                      )}
                    </div>
                  </DropCell>
                );
              })}
            </tr>
          );
        })}
        {(open.length > 0 || canManage) && (
          <tr className="border-b border-border/60 align-top">
            <td className="sticky left-0 z-10 bg-surface px-3 py-2 text-xs text-muted">À pourvoir</td>
            {w.days.map((d) => (
              <DropCell key={d} employeeId={null} team={team} date={d} disabled={!canManage} className="group px-1.5 py-1.5">
                <div className="space-y-1">
                  {open.filter((x) => x.date === d).map(chip)}
                  {canManage && <Link href={`${base}&semaine=${monday}&ajout=equipe:${encodeURIComponent(team)}&date=${d}`} aria-label={`Ajouter un shift à pourvoir en ${team} le ${shortDate(d)}`} className="inline-block rounded px-1 text-muted opacity-60 hover:bg-surface-2 hover:text-fg group-hover:opacity-100"><Plus className="h-3.5 w-3.5" /></Link>}
                </div>
              </DropCell>
            ))}
          </tr>
        )}
        {w.hidden.some((h) => h.team === team) && (
          <tr className="border-b border-border/60" data-hidden-employees>
            <td colSpan={w.days.length + 1} className="px-3 py-1.5 text-[11px] text-muted">
              Masqués du planning :{" "}
              {w.hidden.filter((h) => h.team === team).map((h, i) => <span key={h.id}>{i > 0 && ", "}<Link href={`/equipe/${h.id}`} className="hover:text-fg">{h.name}</Link></span>)}
            </td>
          </tr>
        )}
      </>
    );
  }

  function DayView() {
    // Frise de 6 h à 2 h du matin ; « qui travaille aujourd'hui ».
    const from = 6 * 60, to = 26 * 60, width = to - from;
    const dayShifts = allShifts.filter((x) => x.date === jour);
    return (
      <Card>
        <div className="mb-4 flex flex-wrap gap-1">
          {w.days.map((d, i) => (
            <Link key={d} href={`${base}&semaine=${monday}&vue=jour&jour=${d}`} aria-current={d === jour ? "page" : undefined}
              className={cn("rounded-lg px-2.5 py-1 text-xs font-medium", d === jour ? "bg-accent text-white shadow-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}>{DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}</Link>
          ))}
        </div>
        <CardTitle hint={`${dayShifts.length} shift(s) · ${fmtHours(dayMinutes(jour))}`} action={canManage ? <Link href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&ajout=equipe:${encodeURIComponent(w.teams[0] ?? "Salle")}&date=${jour}`} className="text-xs text-accent hover:underline">Ajouter un shift</Link> : undefined}>
          Qui travaille le {DAY_LABELS[w.days.indexOf(jour)]?.toLowerCase()} {shortDate(jour)}
        </CardTitle>
        {!dayShifts.length ? <p className="text-sm text-muted">Personne n&apos;est planifié ce jour-là.</p> : (
          <div className="space-y-5">
            {shownTeams.map((team) => {
              const list = dayShifts.filter((x) => x.team === team).sort((a, b) => a.startTime.localeCompare(b.startTime));
              if (!list.length) return null;
              return (
                <div key={team}>
                  <h3 className="mb-2 text-[13px] font-semibold text-fg">{team}</h3>
                  <div className="space-y-1.5">
                    {list.map((x) => {
                      const r = w.rows.find((y) => y.employee.id === x.employeeId);
                      const sp2 = span(x);
                      return (
                        <div key={x.id} className="grid grid-cols-[9rem_1fr] items-center gap-2 text-xs">
                          <span className="truncate">{r ? `${r.employee.firstName} ${r.employee.lastName}` : <span className="text-warning">À pourvoir</span>}</span>
                          <div className="relative h-7 rounded-md bg-surface-2">
                            <TimelineBar id={x.id} version={shiftVersion(x)} href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&shift=${x.id}`} start={sp2.start} end={sp2.end} from={from} to={to}
                              label={`${x.startTime}–${x.endTime}${x.tag ? ` · ${x.tag}` : ""}`} className={shiftColor(x).cls} canEdit={canManage && !x.validatedAt} />
                          </div>
                          {x.employeeId && clocked?.get(`${x.employeeId}|${jour}`) && <><span /><div className="-mt-1">{clockedLine(x.employeeId, jour)}</div></>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div className="grid grid-cols-[9rem_1fr] gap-2 text-[11px] text-muted"><span /><div className="num flex justify-between"><span>6h</span><span>10h</span><span>14h</span><span>18h</span><span>22h</span><span>2h</span></div></div>
          </div>
        )}
      </Card>
    );
  }

  function HoursView() {
    const eur = (d: D | null) => (d ? formatEUR(Money.of(d.toFixed(2))) : "Donnée manquante");
    const pct = (d: D | null) => (d ? `${d.toString().replace(".", ",")} %` : "Donnée manquante");
    const eph = (d: D | null) => (d ? `${formatEUR(Money.of(d.toFixed(2)))}/h` : "Donnée manquante");
    const t = perf.totals, f = perf.forecast;
    const missingSales = perf.canSales ? "Aucune vente importée" : "Ventes non visibles avec votre rôle";
    return (
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-4">
          {[
            { label: "Chiffre d'affaires HT", prev: f.salesHt ? eur(f.salesHt) : "Non saisi", real: t.salesHt ? eur(t.salesHt) : missingSales, hint: perf.salesDaysCount ? `${perf.salesDaysCount} jour(s) importé(s)` : "" },
            { label: "Heures", prev: f.hoursMinutes !== null ? fmtHours(f.hoursMinutes) : "Non saisi", real: `${fmtHours(t.allValidated ? t.realMinutes : t.plannedMinutes)}`, hint: t.allValidated ? "réelles (tout est validé)" : `planifiées · ${t.validatedShifts}/${t.shifts} shift(s) validé(s)` },
            { label: "Productivité (CA HT / heure)", prev: f.productivity ? eph(f.productivity) : "Donnée manquante", real: eph(t.productivity), hint: "" },
            { label: "Coût brut en % du CA", prev: f.costPct ? pct(f.costPct) : "Donnée manquante", real: pct(t.costPct), hint: `coût brut estimé ${eur(t.allValidated ? t.realCost : t.plannedCost)} · chargé ${perf.loaded.coefficient ? `${eur(t.allValidated ? perf.loaded.real : perf.loaded.planned)} (charges ${perf.loaded.coefficient.replace(/\.?0+$/, "").replace(".", ",")} %, à valider par l'expert-comptable)` : "Donnée manquante : coefficient de charges à saisir dans Finance › Masse salariale"}` },
          ].map((k) => (
            <Card key={k.label}>
              <p className="text-[13px] font-medium text-muted">{k.label}</p>
              <p className="num mt-2 text-[22px] font-bold leading-tight tracking-[-0.03em] text-fg">{k.real}</p>
              <p className="num mt-1 text-xs text-muted">Prévu : {k.prev}</p>
              {k.hint && <p className="mt-1 text-[11px] text-muted">{k.hint}</p>}
            </Card>
          ))}
        </div>
        {canManage && (
          <Card>
            <CardTitle hint="Sert à comparer le prévu au réel ; le CA réel vient des ventes importées">Budget de la semaine</CardTitle>
            <BudgetForm c={c} week={monday} salesForecastHt={w.budget.salesForecastHt ? w.budget.salesForecastHt.toFixed(2).replace(".", ",") : ""} hoursBudget={w.budget.hoursBudget ? w.budget.hoursBudget.toString().replace(".", ",") : ""} />
          </Card>
        )}
        <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Jour par jour (défilement horizontal)">
          <CardTitle hint="Coût brut estimé = heures × taux horaire du contrat, hors charges, majorations et primes. Estimation de gestion, pas la paie.">Jour par jour</CardTitle>
          <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover_td]:bg-surface-2/50">
            <thead><tr><th>Jour</th><th className="!text-right">Planifié</th><th className="!text-right">Réel</th><th>Validation</th><th className="!text-right">CA HT</th><th className="!text-right">Coût brut</th><th className="!text-right">€ / h</th><th className="!text-right">% du CA</th></tr></thead>
            <tbody>
              {perf.days.map((d, i) => {
                const pending = d.shiftCount - d.validatedCount;
                return (
                  <tr key={d.date}>
                    <td>{DAY_LABELS[i]} {shortDate(d.date)}</td>
                    <td className="num text-right">{fmtHours(d.plannedMinutes)}</td>
                    <td className="num text-right">{d.realMinutes !== null ? fmtHours(d.realMinutes) : "—"}</td>
                    <td className="text-xs">{!d.shiftCount ? <span className="text-muted">Aucun shift</span> : d.allValidated ? <span className="text-success">Tout validé</span>
                      : d.date > today ? <span className="text-muted">À venir</span>
                      : canManage ? <ValidateDayButton c={c} date={d.date} pending={pending} /> : <span className="text-warning">{pending} à valider</span>}</td>
                    <td className="num text-right">{d.salesHt ? eur(d.salesHt) : <span className="text-muted">Donnée manquante</span>}</td>
                    <td className="num text-right">{eur(d.allValidated ? d.realCost : d.plannedCost)}</td>
                    <td className="num text-right">{d.productivity ? eph(d.productivity) : "—"}</td>
                    <td className="num text-right">{d.costPct ? pct(d.costPct) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Par salarié (défilement horizontal)">
          <CardTitle>Par salarié</CardTitle>
          <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover_td]:bg-surface-2/50">
            <thead><tr><th>Salarié</th><th className="!text-right">Contrat</th><th className="!text-right">Planifié</th><th className="!text-right">Réel validé</th><th className="!text-right">Shifts validés</th><th className="!text-right">Repas</th><th className="!text-right">Coût brut estimé</th></tr></thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.employee.id}>
                  <td>{r.employee.firstName} {r.employee.lastName}<span className="ml-1 text-[11px] text-muted">{r.employee.team}</span></td>
                  <td className="num text-right">{r.contractMinutes !== null ? fmtHours(r.contractMinutes) : "—"}</td>
                  <td className="num text-right">{fmtHours(r.minutes)}</td>
                  <td className="num text-right">{r.validated ? fmtHours(r.realMinutes) : "—"}</td>
                  <td className="num text-right">{r.validated}/{r.shifts.length}</td>
                  <td className="num text-right">{r.meals || "—"}</td>
                  <td className="num text-right">{r.cost ? eur(r.cost) : "Donnée manquante"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }
}
