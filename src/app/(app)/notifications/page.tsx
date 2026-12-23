import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listNotifications, markNotificationsRead } from "@/lib/services/core/feedback";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { clearNotificationsAction } from "./actions";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { frDateTime } from "@/lib/format/date-heure";
import { groupNotifications } from "@/lib/notifications/group";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const s = await requirePage();
  const list = await listNotifications(s.ctx);
  // Ouvrir la page vaut lecture : les non lues restent mises en avant pour cet affichage.
  if (list.some((n) => !n.readAt)) await markNotificationsRead(s.ctx);
  const groups = groupNotifications(list);
  const view = viewOf(s.org);
  return (
    <div className="max-w-3xl">
      {/* Refonte du 20/12/2026 : une seule liste, une ligne par notification (titre, deux lignes de texte au plus, heure),
          un point bleu pour les nouvelles ; « Tout supprimer » rejoint l'en-tête. */}
      <PageHeader
        title="Notifications"
        meta={
          <>
            HACCP, planning, absences, commandes, avis et sécurité du compte.{" "}
            <Link href="/notifications/preferences" className="text-accent hover:underline">
              Choisir ce que je reçois
            </Link>
          </>
        }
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
          {groups.map(({ first: n, count, oldestAt, unread }) => {
            const since = count > 1 ? `${count} fois depuis le ${frDateTime(oldestAt)}` : null;
            const inner = (
              <div className="flex gap-3 px-4 py-3">
                <span
                  aria-hidden
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-accent" : "bg-transparent"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <p
                      className={`min-w-0 text-sm text-fg max-sm:line-clamp-2 sm:truncate ${unread ? "font-semibold" : "font-medium"}`}
                    >
                      {n.title}
                      {/* Tour 6 (v0.787) : au téléphone, le titre est coupé à 2 lignes et la pastille l'était avec lui ;
                          la ligne « N fois depuis » dit déjà le nombre. */}
                      {count > 1 && (
                        <span
                          className="ml-1.5 rounded-full bg-surface-2 px-1.5 text-xs font-semibold text-muted max-sm:hidden"
                          data-notif-count
                        >
                          × {count}
                        </span>
                      )}
                    </p>
                    <time className="shrink-0 text-xs text-muted">
                      {frDateTime(n.createdAt)}
                      {unread && <span className="sr-only"> · nouveau</span>}
                    </time>
                  </div>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted">{n.body}</p>}
                  {since && <p className="mt-0.5 text-xs text-muted">{since}</p>}
                </div>
              </div>
            );
            return (
              <li key={n.id}>
                {n.href && !pathHidden(n.href.split(/[?#]/)[0]!, view) ? (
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
