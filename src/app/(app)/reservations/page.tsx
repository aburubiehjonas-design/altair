import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dayAgenda, searchReservations, weekAgenda } from "@/lib/services/reservations/reservations";
import { addDays, mondayOf, sourceLabel, statusLabel, statusTone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { QuickStatus } from "./quick-status";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Réservations" };
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o }).format(new Date(`${iso}T12:00:00Z`));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

type Row = Awaited<ReturnType<typeof dayAgenda>>["all"][number];
function ResRow({ r, canManage }: { r: Row; canManage: boolean }) {
  const off = r.status === "annulee" || r.status === "no_show";
  return (
    <li className={`flex items-start gap-x-3 gap-y-2 py-3 max-sm:flex-wrap ${off ? "opacity-60" : ""}`}>
      <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold num">{r.time}</span>
      <Link href={`/reservations/${r.id}`} className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.75rem)]">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`font-medium ${off ? "line-through" : ""}`}>{r.name}</span>
          <Badge tone="neutral">{r.covers} couv.</Badge>
          {r.tables.length > 0 && <Badge tone="accent">T. {r.tables.map((t) => t.label).join(" + ")}</Badge>}
          <Badge tone={statusTone(r.status) as Tone}>{statusLabel(r.status)}</Badge>
        </span>
        <span className="mt-0.5 block text-xs text-muted">
          {sourceLabel(r.source)}
          {r.request ? ` · ${r.request}` : ""}
          {r.internalNote ? ` · Note : ${r.internalNote}` : ""}
        </span>
      </Link>
      {canManage && <QuickStatus id={r.id} status={r.status} name={r.name} />}
    </li>
  );
}

export default async function ReservationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = todayParis();
  const day = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const view = sp.v === "semaine" ? "semaine" : "jour";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const canManage = hasPermission(s.ctx, "reservations.manage"),
    canSettings = hasPermission(s.ctx, "reservations.settings");
  const link = (o: Record<string, string>) =>
    `/reservations?${new URLSearchParams({ ...(est ? { e: est.id } : {}), d: day, v: view, ...o })}`;
  const step = view === "semaine" ? 7 : 1;

  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [agenda, week, found] = await Promise.all([
    view === "jour" ? dayAgenda(s.ctx, est.id, day) : null,
    view === "semaine" ? weekAgenda(s.ctx, est.id, mondayOf(day)) : null,
    q ? searchReservations(s.ctx, est.id, q, today) : null,
  ]);
  const title =
    view === "semaine"
      ? `Semaine du ${fmt(mondayOf(day), { day: "numeric", month: "long" })}`
      : cap(fmt(day, { weekday: "long", day: "numeric", month: "long" }));
  const nav =
    "grid h-11 w-11 place-items-center rounded-btn border border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg lg:h-9 lg:w-9";
  const pill = (on: boolean) =>
    `inline-flex h-11 items-center rounded-btn border px-3 text-sm font-semibold lg:h-9 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2"}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Clients"
        title="Réservations"
        description={
          agenda
            ? `${pluriel(agenda.totals.count, "réservation")} · ${pluriel(agenda.totals.covers, "couvert")}${agenda.totals.pending ? ` · ${agenda.totals.pending} à confirmer` : ""}`
            : week
              ? `${pluriel(
                  week.reduce((a, d) => a + d.count, 0),
                  "réservation",
                )} · ${pluriel(
                  week.reduce((a, d) => a + d.covers, 0),
                  "couvert",
                )} sur la semaine`
              : undefined
        }
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker action="/reservations" establishments={scope.establishments} selected={est.id} />
            {canManage && (
              <Link
                href={`/reservations/nouvelle?e=${est.id}&d=${day < today ? today : day}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Nouvelle réservation
              </Link>
            )}
          </div>
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Réservation enregistrée." />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link
          href={link({ d: addDays(day, -step) })}
          className={nav}
          aria-label={view === "semaine" ? "Semaine précédente" : "Jour précédent"}
        >
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <Link href={link({ d: today })} className={pill(day === today)}>
          Aujourd&apos;hui
        </Link>
        <Link
          href={link({ d: addDays(day, step) })}
          className={nav}
          aria-label={view === "semaine" ? "Semaine suivante" : "Jour suivant"}
        >
          <ChevronRight className="h-4 w-4" />
        </Link>
        <h2 className="mx-1 text-lead font-bold tracking-[-0.02em] text-fg">{title}</h2>
        <div className="ml-auto flex gap-2">
          <Link href={link({ v: "jour" })} className={pill(view === "jour")}>
            Jour
          </Link>
          <Link href={link({ v: "semaine" })} className={pill(view === "semaine")}>
            Semaine
          </Link>
        </div>
        <form method="get" action="/reservations" className="flex w-full gap-2 sm:w-auto">
          <input type="hidden" name="e" value={est.id} />
          <input type="hidden" name="d" value={day} />
          <input type="hidden" name="v" value={view} />
          <input
            name="q"
            defaultValue={q}
            placeholder="Rechercher un nom, un téléphone…"
            aria-label="Rechercher une réservation"
            className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-sm text-fg shadow-xs lg:h-9 sm:w-64"
          />
        </form>
      </div>

      {found && (
        <Card className="mb-6">
          <h2 className="mb-2 text-body font-semibold text-fg">
            Recherche « {q} » : {pluriel(found.length, "résultat")}
          </h2>
          {found.length ? (
            <ul className="divide-y divide-border">
              {found.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/reservations/${r.id}`}
                    className="flex flex-wrap items-center gap-2 py-2.5 text-sm hover:text-accent"
                  >
                    <span className="w-32 text-muted">
                      {fmt(r.day, { weekday: "short", day: "numeric", month: "short" })} · {r.time}
                    </span>
                    <span className="font-medium">{r.name}</span>
                    <Badge tone="neutral">{r.covers} couv.</Badge>
                    <Badge tone={statusTone(r.status) as Tone}>{statusLabel(r.status)}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune réservation trouvée.</p>
          )}
        </Card>
      )}

      {agenda &&
        (!agenda.hasServices ? (
          <EmptyState
            title="Réglez d'abord vos services"
            action={
              canSettings ? (
                <Link href={`/reservations/horaires?e=${est.id}`} className="text-sm text-accent hover:underline">
                  Horaires et capacité
                </Link>
              ) : undefined
            }
          >
            Indiquez vos services (midi, soir…), les jours d&apos;ouverture et le nombre de couverts acceptés : ALTAIR
            calculera les places restantes.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {agenda.closedDay && (
              <Alert
                tone="warning"
                title={`Fermeture exceptionnelle${agenda.closedDay.note ? ` : ${agenda.closedDay.note}` : ""}`}
              />
            )}
            {!agenda.services.length && !agenda.closedDay && (
              <Alert tone="info" title="Aucun service ouvert ce jour-là." />
            )}
            {agenda.services.map((b) => (
              <Card key={b.service.id} className="min-w-0">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-body font-semibold text-fg">
                    {b.service.name}{" "}
                    <span className="text-xs font-normal text-muted">
                      {b.service.firstTime}–{b.service.lastTime}
                    </span>
                  </h3>
                  <p className="text-sm text-muted">
                    {b.closed ? (
                      <span className="text-warning">Fermé{b.closedNote ? ` : ${b.closedNote}` : ""}</span>
                    ) : (
                      <>
                        {b.count} rés. · <b className="text-fg">{b.covers}</b>
                        {b.serviceCapacity ? ` / ${b.serviceCapacity}` : ""} couv.
                      </>
                    )}
                  </p>
                </div>
                {b.reservations.length ? (
                  <ul className="divide-y divide-border">
                    {b.reservations.map((r) => (
                      <ResRow key={r.id} r={r} canManage={canManage} />
                    ))}
                  </ul>
                ) : (
                  <p className="py-3 text-sm text-muted">Aucune réservation.</p>
                )}
              </Card>
            ))}
            {agenda.outside.length > 0 && (
              <Card>
                <h3 className="mb-1 text-body font-semibold text-fg">Hors service</h3>
                <ul className="divide-y divide-border">
                  {agenda.outside.map((r) => (
                    <ResRow key={r.id} r={r} canManage={canManage} />
                  ))}
                </ul>
              </Card>
            )}
          </div>
        ))}

      {week && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-7">
          {week.map((d) => (
            <section
              key={d.day}
              className={`min-w-0 rounded-2xl border bg-surface p-3 shadow-xs ${d.day === today ? "border-accent" : "border-border"}`}
              aria-label={fmt(d.day, { weekday: "long", day: "numeric", month: "long" })}
            >
              <Link href={link({ d: d.day, v: "jour" })} className="mb-2 block text-center hover:text-accent">
                <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                  {fmt(d.day, { weekday: "short" }).replace(".", "")}
                </span>
                <span className="num block text-xl font-bold leading-tight tracking-[-0.02em]">
                  {fmt(d.day, { day: "numeric" })}
                </span>
                <span className="block text-xs text-muted">
                  {d.count} rés. · {d.covers} couv.
                </span>
              </Link>
              {d.services.length === 0 && <p className="text-center text-xs text-muted">Fermé</p>}
              {d.services.map((b) => (
                <div key={b.service.id} className="mt-2">
                  <p className="text-xs font-semibold text-muted">
                    {b.service.name}
                    {b.closed ? " · fermé" : ""}
                  </p>
                  {b.reservations.length === 0 ? (
                    <p className="text-xs text-muted">—</p>
                  ) : (
                    <ul className="space-y-1">
                      {b.reservations.map((r) => (
                        <li key={r.id}>
                          <Link
                            href={`/reservations/${r.id}`}
                            className={`block rounded-lg bg-surface-2 px-2 py-1 text-xs hover:bg-surface-3 ${r.status === "annulee" || r.status === "no_show" ? "line-through opacity-60" : ""}`}
                          >
                            <span className="font-semibold num">{r.time}</span> {r.name} · {r.covers}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
