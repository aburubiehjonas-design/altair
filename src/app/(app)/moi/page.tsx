import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftRight, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { myEmployee, publishedWeek } from "@/lib/services/employee-space";
import { mySignatures } from "@/lib/services/signatures";
import { mySwapsToAnswer } from "@/lib/services/shift-swaps";
import { DAY_LABELS, absenceLabel, absenceShort, addDays, fmtHours, mondayOf, shortDate } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Mon planning" };
const VIEWS = [{ key: "shifts", label: "Mes shifts" }, { key: "jour", label: "Jour" }, { key: "semaine", label: "Semaine" }] as const;
type View = (typeof VIEWS)[number]["key"];
const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };

export default async function MyPlanning({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const today = todayParis();
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;
  const view: View = sp.vue === "jour" || sp.vue === "semaine" ? sp.vue : "shifts";
  const me = await myEmployee(s.ctx);
  if (!me) {
    return (
      <>
        <PageHeader eyebrow="Mon espace" title="Mon planning" />
        <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
          L&apos;espace salarié affiche le planning publié, les documents et le profil d&apos;un salarié. Votre responsable ouvre cet accès depuis votre fiche (Équipe › fiche › Accès salarié).
        </EmptyState>
      </>
    );
  }
  const [w, signatures] = await Promise.all([publishedWeek(s.ctx, date), mySignatures(s.ctx)]);
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date()).length;
  const swapsToAnswer = await mySwapsToAnswer(s.ctx);
  const mine = w.people.find((p) => p.isMe);
  const step = view === "jour" ? 1 : 7;
  const href = (d: string, v: View = view) => `/moi?vue=${v}&date=${d}`;
  const monday = mondayOf(date);
  return (
    <>
      <PageHeader eyebrow="Mon espace" title={`Bonjour ${me.firstName}`} description="Votre planning publié par votre responsable." />
      {swapsToAnswer > 0 && <div className="mb-4"><Alert tone="info" title={`${swapsToAnswer} proposition${swapsToAnswer > 1 ? "s" : ""} d'échange de shift`}><Link href="/moi/echanges" className="text-accent underline">Répondre</Link></Alert></div>}
      {toSign > 0 && <div className="mb-4"><Alert tone="info" title={`${toSign} document${toSign > 1 ? "s" : ""} à signer`}><Link href="/moi/profil" className="text-accent underline">Les lire et les signer</Link></Alert></div>}
      <nav aria-label="Affichage" className="mb-4 flex gap-1 rounded-lg border border-border bg-surface p-1 text-sm sm:w-fit">
        {VIEWS.map((v) => (
          <Link key={v.key} href={href(date, v.key)} aria-current={view === v.key ? "page" : undefined}
            className={cn("flex-1 rounded-md px-3 py-1.5 text-center", view === v.key ? "bg-accent-soft font-medium text-fg" : "text-muted hover:text-fg")}>{v.label}</Link>
        ))}
      </nav>
      <div className="mb-4 flex items-center gap-2">
        <Link href={href(addDays(date, -step))} className="grid h-9 w-9 place-items-center rounded-lg border border-border hover:border-accent" aria-label="Période précédente"><ChevronLeft className="h-4 w-4" /></Link>
        <p className="min-w-0 flex-1 text-center text-sm font-medium">
          {view === "jour" ? `${DAY_LABELS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]} ${shortDate(date)}` : `Semaine du ${shortDate(monday)} au ${shortDate(addDays(monday, 6))}`}
        </p>
        <Link href={href(addDays(date, step))} className="grid h-9 w-9 place-items-center rounded-lg border border-border hover:border-accent" aria-label="Période suivante"><ChevronRight className="h-4 w-4" /></Link>
        {date !== today && <Link href={href(today)} className="rounded-lg border border-border px-3 py-2 text-xs hover:border-accent">Aujourd&apos;hui</Link>}
      </div>

      {!w.published ? (
        <EmptyState title="Planning pas encore publié">Le planning de cette semaine n&apos;a pas encore été publié par votre responsable.</EmptyState>
      ) : (
        <>
          {w.changedAt && <div className="mb-4"><Alert tone="warning" title="Ce planning a été modifié depuis sa publication.">Vérifiez vos horaires.</Alert></div>}
          {view === "shifts" && (
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {w.days.map((d, i) => {
                  const shifts = mine?.shifts.filter((x) => x.date === d) ?? [];
                  const abs = mine?.absences.filter((a) => a.date === d) ?? [];
                  return (
                    <li key={d} className={cn("flex gap-4 px-4 py-3", d === today && "bg-accent-soft/40")}>
                      <div className="w-14 shrink-0 text-center"><p className="text-[11px] uppercase text-muted">{DAY_LABELS[i]!.slice(0, 3)}</p><p className="text-lg font-semibold">{d.slice(8, 10)}</p></div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {w.notes[d] && <p className="rounded-md bg-warning/10 px-2 py-1 text-xs text-fg" data-day-note>📌 {w.notes[d]}</p>}
                        {abs.map((a) => <p key={a.kind + a.part} className="text-sm text-muted">{absenceLabel(a.kind)}{PART[a.part]}</p>)}
                        {shifts.map((x) => (
                          <div key={x.id} className="rounded-lg border border-border bg-surface-2 px-3 py-2">
                            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{x.startTime} – {x.endTime}{x.tag && <Badge tone="accent">{x.tag}</Badge>}<span className="text-xs font-normal text-muted">{x.team} · {fmtHours(x.minutes)}{x.breakMinutes ? ` · pause ${x.breakMinutes} min` : ""}</span></p>
                            {x.note && <p className="text-xs text-muted">{x.note}</p>}
                            {!x.validated && d >= today && <Link href={`/moi/echanges?shift=${x.id}`} className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline" data-swap-link><ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />Échanger</Link>}
                            {x.validated && <p className="mt-1 flex items-center gap-1 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />{x.noShow ? "Absence constatée" : `Shift validé${x.actualStart ? ` : ${x.actualStart} – ${x.actualEnd}` : ""}${x.realMinutes !== null ? ` (${fmtHours(x.realMinutes)})` : ""}`}</p>}
                          </div>
                        ))}
                        {!shifts.length && !abs.length && <p className="text-sm text-muted">Rien de prévu</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="border-t border-border px-4 py-3 text-sm">Total de la semaine : <strong>{fmtHours(mine?.minutes ?? 0)}</strong></p>
            </Card>
          )}
          {view === "jour" && (
            <Card>
              {(() => {
                const people = w.people.map((p) => ({ ...p, day: p.shifts.filter((x) => x.date === date), abs: p.absences.filter((a) => a.date === date) })).filter((p) => p.day.length || p.abs.length);
                if (!people.length) return <p className="text-sm text-muted">Personne n&apos;est planifié ce jour-là.</p>;
                return (
                  <ul className="divide-y divide-border">
                    {people.map((p) => (
                      <li key={p.id} className={cn("flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm", p.isMe && "font-medium")}>
                        <span>{p.name}{p.isMe && " (moi)"} <span className="text-xs font-normal text-muted">· {p.team}</span></span>
                        <span className="text-right">{p.day.map((x) => `${x.startTime} – ${x.endTime}`).join(" · ")}{p.abs.map((a) => absenceShort(a.kind)).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </Card>
          )}
          {view === "semaine" && (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[720px] border-collapse text-xs">
                <thead><tr><th className="sticky left-0 bg-surface px-3 py-2 text-left font-semibold text-muted">Équipe</th>{w.days.map((d, i) => <th key={d} className={cn("px-2 py-2 text-left font-semibold text-muted", d === today && "text-accent")}>{DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}</th>)}</tr></thead>
                <tbody>
                  {w.people.map((p) => (
                    <tr key={p.id} className={cn("border-t border-border", p.isMe && "bg-accent-soft/40")}>
                      <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium">{p.name}<span className="block text-[10px] font-normal text-muted">{p.team}</span></th>
                      {w.days.map((d) => (
                        <td key={d} className="px-2 py-2 align-top">
                          {p.shifts.filter((x) => x.date === d).map((x) => <div key={x.id}>{x.startTime}–{x.endTime}</div>)}
                          {p.absences.filter((a) => a.date === d).map((a) => <div key={a.kind + a.part} className="text-muted">{absenceShort(a.kind)}</div>)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {w.unassigned.length > 0 && (
                    <tr className="border-t border-border">
                      <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium text-warning">À pourvoir</th>
                      {w.days.map((d) => <td key={d} className="px-2 py-2 align-top text-warning">{w.unassigned.filter((x) => x.date === d).map((x) => <div key={x.id}>{x.startTime}–{x.endTime} · {x.team}</div>)}</td>)}
                    </tr>
                  )}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </>
  );
}
