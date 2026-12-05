import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Ban, BookOpen, CalendarDays, Star, Users } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { serviceBriefing } from "@/lib/services/briefing";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { declareOutageAction, restoreOutageAction } from "../actions";

export const metadata: Metadata = { title: "Briefing du service" };
export const dynamic = "force-dynamic";

const hm = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d);

/** Briefing d'avant-service (MET-009, IA-001) : généré depuis les données du jour, sans IA ; à lire à l'équipe ou sur la tablette. */
export default async function BriefingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("tasks.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const b = est ? await serviceBriefing(s.ctx, est.id) : null;
  const canDeclare = hasPermission(s.ctx, "logbook.use");
  const dateLabel = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" }).format(b ? new Date(`${b.day}T12:00:00Z`) : new Date()); // journée de service (bascule à 5 h)
  const out = b?.outages.filter((o) => !o.restoredAt) ?? [];
  const back = b?.outages.filter((o) => o.restoredAt) ?? [];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Service du jour" title="Briefing du service"
        description={`${dateLabel.charAt(0).toUpperCase()}${dateLabel.slice(1)} : réservations, clients à surveiller, équipe, plats épuisés et consignes, tirés des données du jour. À lire à l'équipe avant le service.`}
        actions={<EstablishmentPicker action="/service/briefing" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !b ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="max-w-4xl space-y-6" data-testid="briefing">
          <Card className="min-w-0" data-briefing="outages">
            <CardTitle hint="diffusé à l'équipe de service">{out.length ? `Plats épuisés (${out.length})` : "Plats épuisés"}</CardTitle>
            {!out.length ? <p className="text-sm text-success">Aucun plat épuisé pour l&apos;instant.</p> : (
              <ul className="space-y-2">{out.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/25 bg-danger/8 px-4 py-3">
                  <Ban className="h-5 w-5 shrink-0 text-danger" aria-hidden />
                  <div className="min-w-0 flex-1"><p className="font-semibold text-danger">{o.label}</p><p className="text-xs text-muted">Signalé à {hm(o.declaredAt)} par {o.by}{o.note ? ` · ${o.note}` : ""}</p></div>
                  {canDeclare && <ActionForm action={restoreOutageAction} hidden={{ id: o.id }} submit="De nouveau disponible" className="space-y-0" buttonClass="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm hover:border-success" />}
                </li>
              ))}</ul>
            )}
            {back.length > 0 && <p className="mt-2 text-xs text-muted">Revenus dans la journée : {back.map((o) => o.label).join(", ")}.</p>}
            {canDeclare && (
              <ActionForm action={declareOutageAction} hidden={{ establishmentId: est.id }} submit="Signaler épuisé" reset className="mt-4 flex flex-wrap items-end gap-3 space-y-0">
                <div className="min-w-48 flex-1"><Label htmlFor="out-label" required>Plat</Label><Input id="out-label" name="label" maxLength={120} placeholder="Ex. tarte du jour" /></div>
                <div className="min-w-48 flex-1"><Label htmlFor="out-note">Remplacement proposé (facultatif)</Label><Input id="out-note" name="note" maxLength={300} placeholder="Ex. proposer la mousse au chocolat" /></div>
              </ActionForm>
            )}
          </Card>

          {b.reservations ? (
            <Card className="min-w-0" data-briefing="reservations">
              <CardTitle hint="réservations confirmées et en attente"><CalendarDays className="mr-1 inline h-4 w-4" aria-hidden />Réservations du jour</CardTitle>
              {b.reservations.closed ? <Alert tone="info" title="Établissement fermé aujourd'hui (fermeture exceptionnelle)" /> : (
                <>
                  <p className="text-sm"><span className="font-semibold">{b.reservations.totals.count}</span> réservation(s), <span className="font-semibold">{b.reservations.totals.covers}</span> couvert(s){b.reservations.totals.pending ? `, dont ${b.reservations.totals.pending} à confirmer` : ""}.</p>
                  {b.reservations.services.length > 0 && <ul className="mt-2 flex flex-wrap gap-2 text-sm">{b.reservations.services.map((x) => <li key={x.name}><Badge tone={x.closed ? "neutral" : "info"}>{x.name} : {x.closed ? "fermé" : `${x.covers} couverts`}</Badge></li>)}</ul>}
                  <h3 className="mb-2 mt-4 text-sm font-semibold">À surveiller (VIP, allergies, demandes, grandes tables)</h3>
                  {b.reservations.customersHidden && <p className="mb-2 text-xs text-muted">Fiches clients non visibles avec votre rôle : VIP et allergies notées sur les fiches ne sont pas affichés ici (celles déclarées en ligne le sont). Demandez-les au responsable.</p>}
                  {!b.reservations.watch.length ? <p className="text-sm text-muted">Rien de particulier signalé{b.reservations.customersHidden ? " dans ce que votre rôle peut voir" : ""}.</p> : (
                    <ul className="divide-y divide-border text-sm">{b.reservations.watch.map((r, i) => (
                      <li key={i} className="py-2">
                        <span className="font-medium">{r.time} · {r.name} · {r.covers} pers.</span>{r.tables && <span className="text-muted"> · table {r.tables}</span>}
                        {r.vip && <Badge tone="warning" className="ml-2"><Star className="mr-0.5 inline h-3 w-3" aria-hidden />VIP</Badge>}
                        {r.allergies && <p className="font-medium text-danger"><AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />Allergies : {r.allergies}{r.consentMissing && <span className="font-normal text-muted"> (accord du client à recueillir)</span>}</p>}
                        {r.onlineAllergies && <p className="font-medium text-danger"><AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />Allergies déclarées en ligne : {r.onlineAllergies}</p>}
                        {r.request && <p className="text-muted">{r.request}</p>}
                      </li>
                    ))}</ul>
                  )}
                </>
              )}
            </Card>
          ) : (
            <p className="text-sm text-muted">Les réservations du jour ne sont pas visibles avec votre rôle : le responsable les annonce au briefing.</p>
          )}

          <Card className="min-w-0" data-briefing="staff">
            <CardTitle hint="planning du jour"><Users className="mr-1 inline h-4 w-4" aria-hidden />Équipe de service ({b.staffCount})</CardTitle>
            {!b.teams.length ? <p className="text-sm text-muted">Donnée manquante : aucun shift au planning aujourd&apos;hui.</p> : (
              <div className="grid gap-4 sm:grid-cols-2">{b.teams.map((t) => (
                <div key={t.team}><p className="text-sm font-semibold">{t.team}</p>
                  <ul className="text-sm">{t.people.map((p, i) => <li key={`${p.employeeId}-${i}`}>{p.name} <span className="text-muted">· {p.startTime}–{p.endTime}{p.tag ? ` · ${p.tag}` : ""}</span></li>)}</ul></div>
              ))}</div>
            )}
          </Card>

          {b.logbook && (
            <Card className="min-w-0" data-briefing="logbook">
              <CardTitle hint="dernières 24 heures"><BookOpen className="mr-1 inline h-4 w-4" aria-hidden />Consignes du cahier de liaison</CardTitle>
              {!b.logbook.length ? <p className="text-sm text-muted">Aucun message depuis 24 heures.</p> : (
                <ul className="space-y-1.5 text-sm">{b.logbook.map((l) => <li key={l.id} className={l.important ? "font-semibold" : ""}>{l.important && <Badge tone="danger" className="mr-2">Important</Badge>}{l.body.length > 240 ? `${l.body.slice(0, 240)}…` : l.body} <span className="text-xs font-normal text-muted">({hm(l.createdAt)})</span></li>)}</ul>
              )}
              <Link href={`/service/liaison?e=${est.id}`} className="mt-2 inline-block text-sm text-accent hover:underline">Ouvrir le cahier de liaison</Link>
            </Card>
          )}
          {b.openIncidents !== null && b.openIncidents > 0 && <p className="text-sm"><Link href={`/service/incidents?e=${est.id}`} className="text-accent hover:underline">{b.openIncidents} incident(s) encore ouvert(s)</Link></p>}
        </div>
      )}
    </>
  );
}
