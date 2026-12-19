import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BookOpen, Camera, Coins, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { myServiceDay } from "@/lib/services/reservations/service-day";
import { dutyLabel } from "@/lib/ops/service";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { DoneButton } from "../taches/done-button";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Mon service" };

export default async function MyServicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("tasks.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(s.ctx, p);
  const d = est ? await myServiceDay(s.ctx, est.id) : null;
  const dateLabel = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());
  const myTasks = d?.tasks.filter((t) => t.mine && !t.completion) ?? [];
  const otherTasks = d?.tasks.filter((t) => !t.mine && !t.completion) ?? [];
  const cashTodo = d?.cash && !d.cash.counted && (d.cash.closer || can("finance.view"));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Service du jour"
        title="Mon service"
        description={`${dateLabel.charAt(0).toUpperCase()}${dateLabel.slice(1)} : ce qui vous revient d'après le planning (tâches, caisse), sans papier. Chaque geste garde l'heure, votre nom et la photo si besoin.`}
        actions={
          <EstablishmentPicker action="/service" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est || !d ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="max-w-4xl space-y-6">
          {d.me.length ? (
            <Alert
              tone="info"
              title={`Vous êtes au planning : ${d.me.map((m) => `${m.startTime}–${m.endTime} (${m.team})`).join(", ")}`}
            />
          ) : (
            <Alert tone="info" title="Vous n'êtes pas au planning aujourd'hui">
              Les tâches s'attribuent selon le planning du jour ; vous voyez ci-dessous celles de toute l&apos;équipe.
            </Alert>
          )}

          <nav aria-label="Raccourcis du service" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {can("logbook.use") && (
              <Link
                href={`/service/liaison?e=${est.id}`}
                className="relative lift flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-border bg-surface p-3 text-center text-sm font-semibold text-fg shadow-xs touch-manipulation"
              >
                <BookOpen className="h-5 w-5 text-accent" aria-hidden />
                Cahier de liaison
                {!!d.logbookUnread && (
                  <span
                    className="absolute right-2 top-2 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-semibold text-white"
                    aria-label={`${pluriel(d.logbookUnread, "message")} non lu(s)`}
                  >
                    {d.logbookUnread}
                  </span>
                )}
              </Link>
            )}
            {can("cash.count") && (
              <Link
                href={`/service/caisse?e=${est.id}`}
                className="lift flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-border bg-surface p-3 text-center text-sm font-semibold text-fg shadow-xs touch-manipulation"
              >
                <Coins className="h-5 w-5 text-accent" aria-hidden />
                Comptage de caisse
              </Link>
            )}
            {can("maintenance.report") && (
              <Link
                href={`/service/incidents?e=${est.id}#signaler`}
                className="lift flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-border bg-surface p-3 text-center text-sm font-semibold text-fg shadow-xs touch-manipulation"
              >
                <AlertTriangle className="h-5 w-5 text-accent" aria-hidden />
                Signaler un incident
              </Link>
            )}
            {can("maintenance.report") && (
              <Link
                href={`/maintenance/panne?e=${est.id}`}
                className="lift flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-border bg-surface p-3 text-center text-sm font-semibold text-fg shadow-xs touch-manipulation"
              >
                <Wrench className="h-5 w-5 text-accent" aria-hidden />
                Signaler une panne
              </Link>
            )}
          </nav>

          <Card className="min-w-0">
            <CardTitle hint="attribué automatiquement depuis le planning">À faire pour vous</CardTitle>
            {!myTasks.length && !cashTodo ? (
              <p className="text-sm text-success">Rien en attente pour vous pour l&apos;instant.</p>
            ) : (
              <ul className="space-y-3">
                {cashTodo && (
                  <li className="flex items-center gap-3 rounded-xl border border-border bg-surface-2/60 p-4">
                    <Coins className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg">Comptage de caisse de fermeture</p>
                      <p className="text-xs text-muted">Billets et pièces, le total se fait tout seul.</p>
                    </div>
                    <Link href={`/service/caisse?e=${est.id}`} className={buttonClass("primary")}>
                      Compter
                    </Link>
                  </li>
                )}
                {myTasks.map(({ task: t, late }) => (
                  <li
                    key={t.id}
                    className={`flex items-start gap-3 rounded-xl border p-4 ${late ? "border-danger/30 bg-danger/8" : "border-border bg-surface-2/60"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg">{t.title}</p>
                      <p className="text-xs text-muted">
                        {t.dueTime ? (
                          <span className={late ? "font-semibold text-danger" : ""}>
                            Avant {t.dueTime}
                            {late ? " : en retard" : ""}
                          </span>
                        ) : (
                          "Dans la journée"
                        )}
                        {t.photoRequired && (
                          <>
                            {" "}
                            · <Camera className="inline h-3 w-3" aria-hidden /> photo exigée
                          </>
                        )}
                      </p>
                    </div>
                    {can("tasks.do") && <DoneButton taskId={t.id} title={t.title} photoRequired={t.photoRequired} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {otherTasks.length > 0 && (
            <Card className="min-w-0">
              <CardTitle hint={`${otherTasks.length} à faire`}>Tâches du reste de l&apos;équipe</CardTitle>
              <ul className="divide-y divide-border">
                {otherTasks.map(({ task: t, assignee, people, late }) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className={late ? "font-medium text-danger" : "font-medium"}>{t.title}</p>
                      <p className="text-xs text-muted">
                        {t.dueTime ? `Avant ${t.dueTime}` : "Dans la journée"} ·{" "}
                        {assignee ?? (t.team ? dutyLabel(people, t.team) : "Toute l'équipe")}
                      </p>
                    </div>
                    {can("tasks.do") && <DoneButton taskId={t.id} title={t.title} photoRequired={t.photoRequired} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {d.cleaning && d.cleaning.length > 0 && (
            <Card className="min-w-0">
              <CardTitle hint="plan de nettoyage HACCP">Nettoyages dus aujourd&apos;hui</CardTitle>
              <p className="text-sm">
                {pluriel(d.cleaning.length, "poste")} à nettoyer :{" "}
                {d.cleaning
                  .slice(0, 6)
                  .map((c) => c.task.name)
                  .join(", ")}
                {d.cleaning.length > 6 ? "…" : ""}
              </p>
              <Link
                href={`/haccp/nettoyage?e=${est.id}`}
                className="mt-2 inline-block text-sm text-accent hover:underline"
              >
                Cocher les nettoyages
              </Link>
            </Card>
          )}

          <Card className="min-w-0">
            <CardTitle hint="planning du jour">Qui est de service</CardTitle>
            {!d.roster.length ? (
              <p className="text-sm text-muted">
                Donnée manquante : aucun shift au planning aujourd&apos;hui. Sans planning, rien ne peut être attribué
                automatiquement.
              </p>
            ) : (
              <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                {[...d.roster]
                  .sort((a, b) => a.startTime.localeCompare(b.startTime))
                  .map((r, i) => (
                    <li key={`${r.employeeId}-${i}`}>
                      <span className="font-medium">{r.name}</span>{" "}
                      <span className="text-muted">
                        · {r.team} · {r.startTime}–{r.endTime}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
            {d.openIncidents !== null && d.openIncidents > 0 && (
              <p className="mt-3 text-sm">
                <Link href={`/service/incidents?e=${est.id}`} className="text-accent hover:underline">
                  {pluriel(d.openIncidents, "incident ouvert")}
                </Link>
              </p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
