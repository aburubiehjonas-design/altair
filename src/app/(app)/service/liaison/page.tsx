import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listLogbook, markLogbookRead } from "@/lib/services/compliance/logbook";
import { establishmentTeams } from "@/lib/services/reservations/service-day";
import { LOGBOOK_CATEGORIES, logbookCategoryLabel } from "@/lib/ops/service";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { LogbookDoneForm, LogbookForm } from "../forms";

export const metadata: Metadata = { title: "Cahier de liaison" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function LogbookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("logbook.use");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const days = sp.tout === "1" ? 90 : 7;
  const today = todayParis();
  const [entries, open, teams] = est
    ? await Promise.all([
        listLogbook(s.ctx, est.id, { from: minus(today, days - 1), to: today }),
        listLogbook(s.ctx, est.id, { from: minus(today, 365), to: today, openOnly: true }),
        establishmentTeams(s.ctx, est.id),
      ])
    : [[], [], []];
  // Ouvrir le cahier vaut lecture : les messages affichés sont marqués lus pour vous.
  if (entries.length)
    await markLogbookRead(
      s.ctx,
      entries.filter((e) => !e.readByMe).map((e) => e.id),
    );
  const olderOpen = open.filter((o) => !entries.some((e) => e.id === o.id));
  const row = (e: (typeof entries)[number]) => (
    <li
      key={e.id}
      className={`rounded-xl border p-4 ${e.important ? "border-warning/30 bg-warning/8" : "border-border bg-surface-2/60"}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="font-semibold text-fg">{e.author}</span>
        <span>{fmtDateTime(e.createdAt)}</span>
        <Badge tone={e.category === "a_traiter" ? (e.doneAt ? "success" : "warning") : "neutral"}>
          {logbookCategoryLabel(e.category)}
          {e.category === "a_traiter" && e.doneAt ? " : traité" : ""}
        </Badge>
        {e.team && <Badge>Pour {e.team}</Badge>}
        {e.important && <Badge tone="warning">Important</Badge>}
        {!e.readByMe && <Badge tone="accent">Nouveau</Badge>}
      </div>
      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-fg">{e.body}</p>
      {e.hasPhoto && (
        <a href={`/service/photo?type=liaison&id=${e.id}`} target="_blank" rel="noreferrer">
          <Img
            src={`/service/photo?type=liaison&id=${e.id}`}
            alt="Photo jointe au message"
            className="mt-2 h-28 w-40 rounded-xl border border-border object-cover"
          />
        </a>
      )}
      {e.doneAt && (
        <p className="mt-1 text-xs text-success">
          Traité par {e.doneBy} le {fmtDateTime(e.doneAt)} : {e.doneNote}
        </p>
      )}
      {e.category === "a_traiter" && !e.doneAt && <LogbookDoneForm id={e.id} />}
      {e.readBy.length > 0 && <p className="mt-1 text-xs text-muted">Lu par {e.readBy.join(", ")}</p>}
    </li>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Service du jour"
        title="Cahier de liaison"
        description="Le cahier papier entre les services, en mieux : chaque message est daté, signé, lu par qui, avec photo si besoin. Rien ne se supprime."
        actions={
          <EstablishmentPicker
            action="/service/liaison"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
          <div className="min-w-0 space-y-6">
            {olderOpen.length > 0 && (
              <Card>
                <CardTitle hint="plus anciens, pas encore traités">À traiter</CardTitle>
                <ul className="space-y-3">{olderOpen.map(row)}</ul>
              </Card>
            )}
            <Card>
              <CardTitle
                hint={days === 7 ? "7 derniers jours" : "90 derniers jours"}
                action={
                  days === 7 ? (
                    <a href={`/service/liaison?e=${est.id}&tout=1`} className="text-xs text-accent hover:underline">
                      Voir 90 jours
                    </a>
                  ) : undefined
                }
              >
                Messages
              </CardTitle>
              {!entries.length ? (
                <EmptyState title="Aucun message">
                  Écrivez le premier message : il sera lu par l&apos;équipe du service suivant.
                </EmptyState>
              ) : (
                <ul className="space-y-3">{entries.map(row)}</ul>
              )}
            </Card>
          </div>
          <Card className="h-fit min-w-0">
            <CardTitle>Nouveau message</CardTitle>
            <LogbookForm establishmentId={est.id} categories={LOGBOOK_CATEGORIES} teams={teams} />
          </Card>
        </div>
      )}
    </>
  );
}
