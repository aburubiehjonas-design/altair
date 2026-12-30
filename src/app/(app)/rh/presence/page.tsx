import type { Metadata } from "next";
import { StaffSearch, nomCherche, parNom } from "../../pointeuse/staff-search";
import Link from "next/link";
import { ActiveTabInView } from "@/components/ui/active-tab-in-view";
import { ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import {
  PRESENCE_VIEWS,
  isPresenceView,
  presencePeriodLabel,
  presenceSheet,
  shiftAnchor,
  type PresenceRow,
  type PresenceView,
} from "@/lib/services/team/presence-sheet";
import { absenceLabel, fmtHours, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { estTelephone } from "@/lib/web/telephone";
import { Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { LatinNamesNotice } from "@/components/team/latin-names-notice";
import { MonthRows } from "./month-rows";
import { PresencePhone } from "./phone-cards";
import { DayContent, ProofBadge, Punch, SignatureCell, WD, WD_LONG, monthCell, wd } from "./presence-parts";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "RH · Feuille de présence" };

const pill = "inline-flex h-8 items-center rounded-full border px-4 text-sm font-semibold";
const navBtn =
  "inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-fg hover:bg-surface-2";

/**
 * RH › Feuille de présence (v0.333, demande de Jonas du 11/12/2026) : mois par mois, avec le détail d'une semaine ou
 * d'un jour. Prévu, pointé, heures réalisées et preuves (photo et signature de la borne, signature du planning).
 */
export default async function RhPresencePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const view: PresenceView = isPresenceView(sp.vue) ? sp.vue : "mois";
  const anchor = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const [sheet, phone] = await Promise.all([presenceSheet(s.ctx, est.id, view, anchor), estTelephone()]);
  // La recherche filtre les lignes affichées ; les totaux et le PDF pour un contrôle gardent toute l'équipe (C02-318).
  const cherche = nomCherche(sp.q);
  const vus = parNom(sheet.rows, cherche);
  const href = (v: PresenceView, d: string) =>
    `/rh/presence?e=${est.id}&vue=${v}&d=${d}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}`;
  const label = presencePeriodLabel(view, sheet.start, sheet.end);
  const pdf = `/rh/presence/pdf?e=${est.id}&vue=${view}&d=${sheet.start}`;
  const totals = sheet.rows.reduce(
    (t, r) => ({
      planned: t.planned + r.plannedMin,
      worked: t.worked + r.workedMin,
      emarged: t.emarged + r.daysEmarged,
      missing: t.missing + r.daysMissing,
      signed: t.signed + (r.signature.status === "signe" ? 1 : 0),
    }),
    { planned: 0, worked: 0, emarged: 0, missing: 0, signed: 0 },
  );

  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="presence"
      title="Feuille de présence"
      description="Qui était présent, quand, et la preuve : pointage avec photo et signature sur la borne, puis signature du planning par le salarié. À montrer en cas de contrôle URSSAF."
    >
      <div className="mb-4 flex flex-wrap items-center gap-2" data-presence-toolbar>
        <div className="flex gap-1.5" role="tablist" aria-label="Vue">
          {PRESENCE_VIEWS.map((v) => (
            <Link
              key={v.key}
              href={href(
                v.key,
                view === "mois" && v.key !== "mois" && anchor.slice(0, 7) !== today.slice(0, 7) ? sheet.start : anchor,
              )}
              role="tab"
              aria-selected={v.key === view}
              className={cn(
                pill,
                v.key === view
                  ? "border-accent bg-accent text-white"
                  : "border-border bg-surface text-fg hover:bg-surface-2",
              )}
            >
              {v.label}
            </Link>
          ))}
        </div>
        <div className="flex w-full items-center justify-between gap-1.5 sm:ml-1 sm:w-auto">
          <Link
            href={href(view, shiftAnchor(view, anchor, -1))}
            scroll={false}
            className={navBtn}
            aria-label="Période précédente"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Link>
          <span className="min-w-40 text-center text-sm font-semibold first-letter:uppercase" data-presence-period>
            {label}
          </span>
          <Link
            href={href(view, shiftAnchor(view, anchor, 1))}
            scroll={false}
            className={navBtn}
            aria-label="Période suivante"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        {(today < sheet.start || today > sheet.end) && (
          <Link href={href(view, today)} className="text-sm font-medium text-accent hover:underline">
            Aujourd&apos;hui
          </Link>
        )}
        <a
          href={pdf}
          target="_blank"
          rel="noopener"
          className={cn(pill, "gap-2 border-border bg-surface text-fg hover:bg-surface-2 sm:ml-auto")}
          data-presence-pdf
        >
          <FileDown className="h-4 w-4" aria-hidden />
          PDF pour un contrôle
        </a>
      </div>

      {!sheet.rows.length ? (
        <EmptyState title="Rien sur cette période">Aucun shift prévu, aucune absence ni aucun pointage.</EmptyState>
      ) : (
        <>
          {hasPermission(s.ctx, "team.manage") && <LatinNamesNotice people={sheet.rows.map((r) => r.employee)} />}
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5" data-presence-kpis>
            {[
              ["Heures prévues", fmtHours(totals.planned)],
              ["Heures réalisées", fmtHours(totals.worked)],
              ["Jours émargés", String(totals.emarged)],
              ["Prévus sans pointage", String(totals.missing)],
              ["Planning signé", `${totals.signed} / ${sheet.rows.length}`],
            ].map(([k, v]) => (
              <Card key={k} className={cn("!p-3", k === "Planning signé" && "col-span-2 sm:col-span-1")}>
                <p className="text-xs text-muted">{k}</p>
                <p className="num text-lg font-semibold">{v}</p>
              </Card>
            ))}
          </div>
          <div id="liste-presence" className="mb-4">
            <StaffSearch
              action="/rh/presence"
              ancre="#liste-presence"
              keep={{ e: est.id, vue: view, d: anchor }}
              q={cherche}
              total={sheet.rows.length}
              found={vus.length}
            />
          </div>
          {/* Téléphone : une fiche par salarié (C02-016). Tablette et ordinateur : le tableau complet. */}
          {!vus.length ? null : phone ? (
            <PresencePhone
              view={view}
              rows={vus}
              dates={sheet.dates}
              today={sheet.today}
              proof={sheet.canSeeProof}
              dayHref={(d) => href("jour", d)}
            />
          ) : (
            <>
              {view === "mois" && (
                <MonthTable
                  rows={vus}
                  dates={sheet.dates}
                  today={sheet.today}
                  dayHref={(d) => href("jour", d)}
                  weekHref={(d) => href("semaine", d)}
                />
              )}
              {view === "semaine" && (
                <WeekTable rows={vus} dates={sheet.dates} dayHref={(d) => href("jour", d)} proof={sheet.canSeeProof} />
              )}
              {view === "jour" && <DayTable rows={vus} date={sheet.start} proof={sheet.canSeeProof} />}
            </>
          )}
          <Legend />
        </>
      )}
      <p className="mt-3 text-xs text-muted">
        Heures réalisées : validées à l&apos;émargement, sinon calculées sur les pointages. Photos et signatures de la
        borne : visibles des responsables, effacées après 31 jours ; les heures pointées et la signature du planning
        (date, heure, adresse IP, empreinte des horaires) restent.{" "}
        {hasPermission(s.ctx, "clock.manage") && (
          <Link href={`/pointeuse/emargement?e=${est.id}`} className="text-accent hover:underline">
            Émargement
          </Link>
        )}
        {hasPermission(s.ctx, "clock.manage") && hasPermission(s.ctx, "team.manage") && " · "}
        {hasPermission(s.ctx, "team.manage") && (
          <Link href={`/planning/signatures?e=${est.id}`} className="text-accent hover:underline">
            Envoyer le planning à signer
          </Link>
        )}
      </p>
    </RhShell>
  );
}

function MonthTable({
  rows,
  dates,
  today,
  dayHref,
  weekHref,
}: {
  rows: PresenceRow[];
  dates: string[];
  today: string;
  dayHref: (d: string) => string;
  weekHref: (d: string) => string;
}) {
  const mondays = [...new Set(dates.map((d) => mondayOf(d)))];
  return (
    <Card className="!p-0 overflow-hidden">
      <div className="overflow-x-auto">
        {/* Sur tablette, le mois s'ouvre sur aujourd'hui, pas sur le 1er (C02-306). */}
        <ActiveTabInView active={dates[0]!} />
        <table className="w-full border-collapse text-sm" data-presence-month>
          <thead>
            <tr className="bg-surface-2/70 text-xs text-muted">
              <th className="sticky left-0 z-10 bg-surface-2 px-3 py-1 text-left font-semibold">Semaine</th>
              <td className="border-l border-border" />
              {mondays.map((m) => {
                const n = dates.filter((d) => mondayOf(d) === m).length;
                return (
                  <th key={m} colSpan={n} className="border-l border-border px-1 py-1 font-semibold">
                    <Link href={weekHref(m)} className="hover:text-accent hover:underline">
                      du {m.slice(8, 10)}/{m.slice(5, 7)}
                    </Link>
                  </th>
                );
              })}
            </tr>
            <tr className="text-xs text-muted">
              <th className="sticky left-0 z-10 min-w-34 border-b border-border bg-surface px-3 py-1.5 text-left font-semibold">
                Salarié, signature
              </th>
              <th
                className="border-b border-l border-border px-2 text-right font-semibold"
                title="Heures réalisées, heures prévues, jours émargés (photo + signature) sur jours de présence"
              >
                Réalisé
              </th>
              {dates.map((d) => (
                <th
                  key={d}
                  className={cn(
                    // Audit RH du 21/12 (RH-14) : au doigt, chaque jour fait au moins 44 px (le tableau défile).
                    "min-w-7 border-b border-l border-border px-0.5 py-1 text-center font-semibold [@media(pointer:coarse)]:min-w-11",
                    (wd(d) === 0 || wd(d) === 6) && "bg-surface-2/60",
                    d === today && "text-accent",
                  )}
                >
                  <Link
                    href={dayHref(d)}
                    aria-current={d === today ? "date" : undefined}
                    className="block hover:text-accent [@media(pointer:coarse)]:py-1.5"
                    title={`Voir le ${d.slice(8, 10)}/${d.slice(5, 7)}`}
                  >
                    {WD[wd(d)]}
                    <br />
                    {Number(d.slice(8, 10))}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <MonthRows
              rows={rows.map((r) => ({
                id: r.employee.id,
                name: r.employee.name,
                team: r.employee.team,
                worked: fmtHours(r.workedMin),
                planned: fmtHours(r.plannedMin),
                emarged: r.daysEmarged,
                present: r.daysPresent,
                missing:
                  [
                    r.daysMissing ? `${r.daysMissing} j sans pointage` : "",
                    r.daysIncomplete ? pluriel(r.daysIncomplete, "pointage incomplet") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || null,
                signature: <SignatureCell sig={r.signature} />,
                cells: r.days.map((d) => ({
                  date: d.date,
                  weekend: wd(d.date) === 0 || wd(d.date) === 6,
                  d: monthCell(d),
                })),
              }))}
            />
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function WeekTable({
  rows,
  dates,
  dayHref,
  proof,
}: {
  rows: PresenceRow[];
  dates: string[];
  dayHref: (d: string) => string;
  proof: boolean;
}) {
  return (
    <Card className="!p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" data-presence-week>
          <thead>
            <tr className="text-xs text-muted">
              <th className="sticky left-0 z-10 min-w-36 border-b border-border bg-surface-2 px-3 py-2 text-left font-semibold">
                Salarié
              </th>
              <th className="border-b border-l border-border bg-surface-2/70 px-2 text-right font-semibold">Réalisé</th>
              <th className="min-w-36 border-b border-border bg-surface-2/70 px-2 text-left font-semibold">
                Signature de la semaine
              </th>
              {dates.map((d) => (
                <th
                  key={d}
                  className="min-w-[6.6rem] border-b border-l border-border bg-surface-2/70 px-2 py-2 text-left font-semibold"
                >
                  <Link href={dayHref(d)} className="hover:text-accent hover:underline">
                    {WD_LONG[wd(d)]!.slice(0, 3)}. {d.slice(8, 10)}/{d.slice(5, 7)}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee.id} data-presence-row={r.employee.name}>
                <td className="sticky left-0 z-10 border-b border-border/70 bg-surface px-3 py-2 align-top">
                  <p className="font-medium">{r.employee.name}</p>
                  <p className="text-xs text-muted">{r.employee.team}</p>
                </td>
                <td className="num border-b border-l border-border/70 px-2 py-2 text-right align-top text-xs font-semibold">
                  {fmtHours(r.workedMin)}
                  <p className="font-normal text-muted">prévu {fmtHours(r.plannedMin)}</p>
                </td>
                <td className="border-b border-border/70 px-2 py-2 align-top">
                  <SignatureCell sig={r.signature} />
                </td>
                {r.days.map((d) => (
                  <td key={d.date} className="border-b border-l border-border/70 px-2 py-2 align-top text-xs">
                    <DayContent d={d} proof={proof} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DayTable({ rows, date, proof }: { rows: PresenceRow[]; date: string; proof: boolean }) {
  const shown = rows.filter((r) => r.days[0]!.proof !== "aucun");
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className={tableClass} data-presence-day={date}>
          <thead>
            <tr>
              <th>Salarié</th>
              <th>Prévu</th>
              <th>Arrivée</th>
              <th>Départ</th>
              <th className="!text-right">Pause</th>
              <th className="!text-right">Heures</th>
              <th>Preuve</th>
              <th>Signature du planning</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const d = r.days[0]!;
              return (
                <tr key={r.employee.id} data-presence-row={r.employee.name}>
                  <td>
                    <p className="font-medium [overflow-wrap:anywhere]">{r.employee.name}</p>
                    <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
                  </td>
                  <td className="text-xs">
                    {d.planned.length
                      ? d.planned.map((x) => (
                          <span key={x.start} className="num block whitespace-nowrap">
                            {x.start}–{x.end}
                          </span>
                        ))
                      : d.absences.map((a) => absenceLabel(a.kind)).join(", ") || "—"}
                  </td>
                  <td>
                    <Punch p={d.arrival} proof={proof} />
                  </td>
                  <td>
                    <Punch p={d.departure} proof={proof} />
                  </td>
                  <td className="num text-right text-xs">{d.breakMin != null ? `${d.breakMin} min` : "—"}</td>
                  <td className="num text-right font-semibold">
                    {d.workedMin != null ? fmtHours(d.workedMin) : "—"}
                    {d.validated && <p className="text-xs font-normal text-muted">validé</p>}
                  </td>
                  <td className="text-xs">
                    <ProofBadge d={d} />
                  </td>
                  <td>
                    <SignatureCell sig={r.signature} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Legend() {
  const items: [string, string][] = [
    ["bg-ok", "Émargé : photo + signature sur la borne"],
    ["bg-accent", "Pointé ou validé"],
    ["bg-ko-bright", "Prévu sans pointage, ou pas venu"],
    ["bg-stone", "À venir"],
  ];
  return (
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" data-presence-legend>
      {items.map(([c, t]) => (
        <span key={t} className="inline-flex items-center gap-1.5">
          <span className={cn("h-2 w-2 rounded-full", c)} aria-hidden />
          {t}
        </span>
      ))}
      <span>Chiffre en gras : heures réalisées · en gris : heures prévues.</span>
    </p>
  );
}
