import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listNotifications, markNotificationsRead } from "@/lib/services/core/feedback";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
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
    <div className="max-w-3xl">
      {/* Refonte du 20/12/2026 : une seule liste, une ligne par notification (titre, deux lignes de texte au plus, heure),
          un point bleu pour les nouvelles ; « Tout supprimer » rejoint l'en-tête. */}
      <PageHeader
        title="Notifications"
        description="Planning, absences, alertes, réservations, avis, idées. Réglez-les dans Réglages › Mon compte › Mes notifications."
        actions={
          list.length > 0 && (
            <ActionForm
              action={clearNotificationsAction}
              submit="Tout supprimer"
              pending="Suppression…"
              confirm="Supprimer toutes vos notifications ?"
              buttonClass="inline-flex h-10 items-center rounded-btn px-3 text-sm font-medium text-danger hover:bg-danger/8 disabled:opacity-50"
            />
          )
        }
      />
      {!list.length ? (
        <EmptyState title="Aucune notification">
          Vous serez prévenu ici dès qu&apos;un module a quelque chose à vous signaler.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          {list.map((n) => {
            const inner = (
              <div className="flex gap-3 px-4 py-3">
                <span
                  aria-hidden
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-accent"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className={`min-w-0 truncate text-sm text-fg ${n.readAt ? "font-medium" : "font-semibold"}`}>
                      {n.title}
                    </p>
                    <time className="shrink-0 text-xs text-muted">
                      {frDateTime(n.createdAt)}
                      {!n.readAt && <span className="sr-only"> · nouveau</span>}
                    </time>
                  </div>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted">{n.body}</p>}
                </div>
              </div>
            );
            return (
              <li key={n.id}>
                {n.href ? (
                  <Link href={n.href} className="block hover:bg-surface-2/60">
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
    </div>
  );
}
