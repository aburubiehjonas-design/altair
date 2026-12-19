import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listNotifications, markNotificationsRead } from "@/lib/services/core/feedback";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { clearNotificationsAction } from "./actions";
import { frDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const s = await requirePage();
  const list = await listNotifications(s.ctx);
  // Ouvrir la page vaut lecture : les non lues restent mises en avant pour cet affichage.
  if (list.some((n) => !n.readAt)) await markNotificationsRead(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="Notifications"
        description="Tout ce qu'ALTAIR vous signale : planning, absences, alertes, réservations, avis, idées. Réglez-les dans Réglages › Mon compte › Mes notifications."
      />
      {list.length > 0 && (
        <ActionForm
          action={clearNotificationsAction}
          submit="Tout supprimer"
          pending="Suppression…"
          confirm="Supprimer toutes vos notifications ?"
          className="mb-4 flex justify-end"
          buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-medium text-danger hover:border-danger disabled:opacity-50"
        />
      )}
      {!list.length ? (
        <EmptyState title="Aucune notification">
          Vous serez prévenu ici dès qu'un module a quelque chose à vous signaler.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.map((n) => {
            const inner = (
              <Card className={`${n.readAt ? "" : "border-accent/40! bg-accent-soft!"}`}>
                <p className="text-sm font-semibold text-fg">{n.title}</p>
                {n.body && <p className="mt-1 text-sm leading-relaxed text-fg/80">{n.body}</p>}
                <p className="mt-2 text-xs text-muted">
                  {frDateTime(n.createdAt)}
                  {!n.readAt && " · nouveau"}
                </p>
              </Card>
            );
            return (
              <li key={n.id}>
                {n.href ? (
                  <Link href={n.href} className="block rounded-[var(--radius-card)] hover:opacity-90">
                    {inner}
                  </Link>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
