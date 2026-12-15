import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FREE_KINDS, YEAR_MOMENTS, eventKind, upcomingMoments, whenLabel } from "@/lib/marketing-calendar/rules";
import { calendarSettings, listEvents } from "@/lib/services/marketing-calendar";
import { listMenuCards } from "@/lib/services/menu-cards";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { CopyButton } from "@/components/ui/copy-button";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { archiveEventAction, autoMomentsAction, createEventAction, prepareEventAction } from "./actions";

export const metadata: Metadata = { title: "Calendrier marketing" };
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const small = "inline-flex h-9 items-center rounded-lg border border-border px-3 text-xs font-medium hover:border-accent lg:h-8";
const smallBtn = `${small} bg-surface`;

/**
 * Calendrier marketing (v0.402) : un événement daté prépare tout seul l'affiche, l'image Instagram et sa légende,
 * l'actualité Google, et la carte prévue. Le moins d'étapes possible : un type, une date, « Ajouter ».
 */
export default async function CalendrierMarketingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const today = todayParis();
  const events = await listEvents(s.ctx, [est.id], today);
  const settings = await calendarSettings(s.ctx, est.id);
  const cards = await listMenuCards(s.ctx, [est.id]);
  const taken = new Set(events.map((e) => `${e.kind}|${e.eventDate}`));
  const moments = upcomingMoments(today, 120).filter((m) => !taken.has(`${m.kind.code}|${m.date}`)).slice(0, 8);
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Calendrier"
        description="Ajoutez un événement : l'affiche, l'image Instagram, l'actualité Google et la carte se préparent toutes seules." />

      {manage && (
        <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="mb-0" data-calendar-new>
            <CardTitle>Nouvel événement</CardTitle>
            <ActionForm action={createEventAction} hidden={{ establishmentId: est.id, full: "1" }} submit="Ajouter" pending="Préparation…" reset className="grid grid-cols-2 items-end gap-3 space-y-0">
              <div className="col-span-2 sm:col-span-1"><Label htmlFor="cal-kind">Type</Label>
                <Select id="cal-kind" name="kind" defaultValue="match">
                  <optgroup label="Date libre">{FREE_KINDS.map((k) => <option key={k.code} value={k.code}>{k.emoji} {k.label}</option>)}</optgroup>
                  <optgroup label="Moments de l'année">{YEAR_MOMENTS.map((k) => <option key={k.code} value={k.code}>{k.emoji} {k.label}</option>)}</optgroup>
                </Select></div>
              <div><Label htmlFor="cal-date" required>Date</Label><Input id="cal-date" name="date" type="date" min={today} required /></div>
              <div><Label htmlFor="cal-detail">Précision</Label><Input id="cal-detail" name="detail" maxLength={200} placeholder="PSG – OM" /></div>
              <div><Label htmlFor="cal-offer">Offre</Label><Input id="cal-offer" name="offer" maxLength={200} placeholder="Pinte 5 €" /></div>
              <details className="col-span-2 text-sm">
                <summary className="cursor-pointer text-muted">Options</summary>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div><Label htmlFor="cal-time">Heure</Label><Input id="cal-time" name="time" type="time" /></div>
                  <div><Label htmlFor="cal-end">Jusqu&apos;au</Label><Input id="cal-end" name="endDate" type="date" min={today} /></div>
                  <div><Label htmlFor="cal-title">Titre</Label><Input id="cal-title" name="title" maxLength={80} placeholder="Selon le type" /></div>
                  <div><Label htmlFor="cal-lead">Prêt … jours avant</Label><Input id="cal-lead" name="leadDays" type="number" min={0} max={60} placeholder="Auto" /></div>
                  {cards.length > 0 && (
                    <div className="col-span-2"><Label htmlFor="cal-card">Carte pendant l&apos;événement</Label>
                      <Select id="cal-card" name="menuCardId" defaultValue="">
                        <option value="">Ne pas changer</option>
                        {cards.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </Select></div>
                  )}
                  <div className="col-span-2 flex flex-wrap gap-4">
                    {([["poster", "Affiche"], ["social", "Instagram / Facebook"], ["google", "Google"]] as const).map(([n, l]) => (
                      <label key={n} className="inline-flex items-center gap-2"><input type="checkbox" name={n} defaultChecked className="h-4 w-4 accent-[var(--color-accent)]" />{l}</label>
                    ))}
                  </div>
                </div>
              </details>
            </ActionForm>
          </Card>

          <Card className="mb-0" data-calendar-moments>
            <CardTitle action={
              <ActionForm action={autoMomentsAction} hidden={{ establishmentId: est.id, on: settings.autoMoments ? "0" : "1" }} className="space-y-0"
                submit={settings.autoMoments ? "Automatique : oui" : "Automatique : non"} pending="…"
                buttonClass={`${small} ${settings.autoMoments ? "border-accent bg-accent-soft text-fg" : "bg-surface"}`} />
            }>Moments de l&apos;année</CardTitle>
            {moments.length === 0 ? <p className="text-sm text-muted">Tout est déjà au calendrier.</p> : (
              <ul className="divide-y divide-border">{moments.map((m) => (
                <li key={`${m.kind.code}-${m.date}`} className="flex items-center gap-3 py-2" data-moment={m.kind.code}>
                  <span className="text-lg" aria-hidden>{m.kind.emoji}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{m.kind.label}</span>
                  <span className="text-xs text-muted">{short(m.date)}</span>
                  <ActionForm action={createEventAction} hidden={{ establishmentId: est.id, kind: m.kind.code, date: m.date }} submit="Ajouter" pending="…" className="space-y-0" buttonClass={smallBtn} />
                </li>
              ))}</ul>
            )}
          </Card>
        </div>
      )}

      <section data-calendar-events>
        <h2 className="mb-3 text-[15px] font-semibold">À venir</h2>
        {events.length === 0 ? <EmptyState title="Aucun événement">Ajoutez un match, une soirée ou un moment de l&apos;année.</EmptyState> : (
          <ul className="space-y-3">{events.map((e) => {
            const k = eventKind(e.kind);
            const past = (e.endDate ?? e.eventDate) < today;
            return (
              <li key={e.id} className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-event={e.kind}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg" aria-hidden>{k?.emoji ?? "✨"}</span>
                  <span className="font-semibold">{e.title}</span>
                  {e.detail && <span className="text-sm text-muted">{e.detail}</span>}
                  <span className="text-sm text-muted">· {whenLabel(e.eventDate, e.eventTime)}{e.endDate && e.endDate !== e.eventDate ? ` → ${short(e.endDate)}` : ""}</span>
                  <span className="ml-auto">
                    {past ? <Badge>Passé</Badge> : e.status === "pret" ? <Badge tone="success">Prêt</Badge> : <Badge tone="info">Prêt le {short(e.prepareOn)}</Badge>}
                  </span>
                </div>
                {e.status === "pret" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {e.posterId && <Link className={small} href={`/affichage/${e.posterId}`}>Affiche</Link>}
                    {e.socialPosterId && <Link className={small} href={`/affichage/${e.socialPosterId}`}>Image Instagram</Link>}
                    {e.caption && <CopyButton text={e.caption} label="Copier la légende" />}
                    {!past && <Link className={small} href={`/whatsapp?evenement=${e.id}`} data-whatsapp-event>WhatsApp</Link>}
                    {e.googlePostId && <Link className={small} href={`/reputation/actualites/${e.googlePostId}`}>Actualité Google</Link>}
                  </div>
                )}
                {e.menuCardId && e.cardTitle && <p className="mt-2 text-xs text-muted">Carte : {e.cardTitle}</p>}
                {e.notes.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-warning">{e.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
                {manage && !past && (
                  <div className="mt-3 flex gap-2">
                    {e.status !== "pret" && <ActionForm action={prepareEventAction} hidden={{ id: e.id }} submit="Préparer maintenant" pending="Préparation…" className="space-y-0" buttonClass={smallBtn} />}
                    <ActionForm action={archiveEventAction} hidden={{ id: e.id }} submit="Retirer" pending="…" confirm="Retirer cet événement du calendrier ?" className="space-y-0" buttonClass={`${smallBtn} text-muted`} />
                  </div>
                )}
              </li>
            );
          })}</ul>
        )}
      </section>
    </>
  );
}
