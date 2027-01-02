import Link from "next/link";
import { Bell } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { FilterChips } from "@/components/ui/filter-chips";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { clearNotificationsAction, readAllNotificationsAction } from "@/app/(app)/notifications/actions";
import type { AccessContext } from "@/lib/auth/permissions";
import { nombre } from "@/lib/format/nombre";
import { LiveCount } from "@/components/notifications/live-count";
import { listNotifications, unreadElsewhere } from "@/lib/services/core/feedback";
import { groupNotifications, lisible, notificationDay } from "@/lib/notifications/group";
import { categoryOf } from "@/lib/notify/catalog";
import { companyHref } from "@/lib/notify/notification-href";
import { showsUrgent } from "@/lib/notify/priority";
import { fmtTime, frDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { NOTIFICATION_ICON } from "./icons";
import { MarkRead } from "./mark-read";
import { NotificationLine } from "./line";
import { NotificationPager } from "./pager";

const quiet =
  "inline-flex h-10 items-center rounded-btn px-3 text-sm font-medium hover:bg-surface-2 disabled:opacity-50 pointer-coarse:h-11";

/**
 * Liste des notifications, partagée par ALTAIR et « Mon espace » (audit 360°, chantier 16) : par jour, une ligne par
 * notification, 30 par page. Afficher une page marque comme lues les lignes affichées, et elles seules.
 */
export async function NotificationList({
  ctx,
  base,
  settings,
  linkFor,
  search,
}: {
  ctx: AccessContext;
  /** Adresse de cette page. */
  base: string;
  /** Adresse des réglages. */
  settings: string;
  /** Lien à ouvrir pour cette personne, ou null si la page ne lui est pas ouverte. */
  linkFor: (href: string) => string | null;
  search: { page?: string | string[]; filtre?: string | string[]; moins?: string | string[] };
}) {
  // Avant la lecture : ce qui arrive ensuite n'est pas touché par « Tout supprimer » ni « Tout marquer comme lu ».
  const now = new Date();
  const vu = { vu: now.toISOString() };
  const onlyUnread = search.filtre === "non-lues";
  const [l, elsewhere] = await Promise.all([
    listNotifications(ctx, {
      page: onlyUnread ? 1 : Number(search.page) || 1,
      less: Number(search.moins) || 0,
      filter: onlyUnread ? "non_lues" : "toutes",
    }),
    unreadElsewhere(ctx),
  ]);
  const fresh = l.items.filter((n) => !n.readAt).map((n) => n.id);
  const left = l.unread - fresh.length;
  const days = new Map<string, ReturnType<typeof groupNotifications<(typeof l.items)[number]>>>();
  for (const g of groupNotifications(l.items)) {
    const d = notificationDay(g.first.createdAt, now);
    days.set(d, [...(days.get(d) ?? []), g]);
  }
  return (
    <div className="max-w-3xl" data-notifications>
      <MarkRead ids={fresh} left={left} />
      <PageHeader
        title="Notifications"
        meta={
          <Link href={settings} className="-my-3 inline-flex min-h-11 items-center text-accent hover:underline">
            Choisir ce que je reçois
          </Link>
        }
        actions={
          l.total > 0 && (
            <div className="-ml-3 flex flex-wrap items-center sm:ml-0">
              {left > 0 && (
                <ActionForm
                  action={readAllNotificationsAction}
                  hidden={vu}
                  submit="Tout marquer comme lu"
                  pending="Un instant…"
                  className="space-y-0"
                  buttonClass={`${quiet} text-accent`}
                />
              )}
              <ActionForm
                action={clearNotificationsAction}
                hidden={vu}
                submit="Tout supprimer"
                pending="Suppression…"
                confirm="Supprimer toutes vos notifications ? Elles ne pourront pas être retrouvées."
                className="space-y-0"
                buttonClass={`${quiet} text-danger hover:bg-danger/8`}
              />
            </div>
          )
        }
      />
      {elsewhere.length > 0 && (
        <ul className="mb-5 divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          {elsewhere.map((o) => (
            <li key={o.id}>
              {/* Lien simple : l'adresse change de société, elle ne doit jamais être préparée d'avance. */}
              <a
                href={companyHref(o.id, base)}
                className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-surface-2/60"
              >
                <span className="min-w-0 font-semibold text-fg">{o.name}</span>
                <span className="shrink-0 font-semibold text-accent">{pluriel(o.unread, "alerte")} à lire</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {(left > 0 || onlyUnread) && (
        <FilterChips
          label="Afficher"
          active={onlyUnread ? "non-lues" : "toutes"}
          items={[
            { key: "toutes", label: "Toutes", count: <LiveCount total={l.total} />, href: base },
            { key: "non-lues", label: "Pas encore lues", count: nombre(left), href: `${base}?filtre=non-lues` },
          ]}
        />
      )}
      {!l.items.length ? (
        <EmptyState title={onlyUnread ? "Tout est lu" : "Aucune notification"}>
          {onlyUnread
            ? "Vous avez vu toutes vos notifications."
            : "Vous serez prévenu ici dès qu'un module a quelque chose à vous signaler."}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {[...days].map(([day, groups]) => (
            <section key={day} className="[&:not(:has(li))]:hidden">
              <h2 className="mb-1.5 px-1 text-sm font-semibold text-muted first-letter:uppercase">{day}</h2>
              <ul className="@container divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
                {groups.map(({ first: n, count, oldestAt, unread, ids }) => {
                  const href = n.href ? linkFor(n.href) : null;
                  const category = categoryOf(n.kind).code;
                  const urgent = showsUrgent(category, n.kind);
                  const I = NOTIFICATION_ICON[category] ?? Bell;
                  const inner = (
                    <div className="flex gap-3 py-3 pl-3 pr-1 sm:pl-4">
                      {/* Très gros caractères sur un petit téléphone : l'icône laissait un ou deux mots par ligne. */}
                      <span
                        aria-hidden
                        className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full @max-[15rem]:hidden ${urgent ? "bg-danger/8 text-danger" : "bg-surface-2 text-muted"}`}
                      >
                        <I className="h-[18px] w-[18px]" />
                        {unread && (
                          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-accent" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm leading-snug text-fg ${unread ? "font-semibold" : "font-medium"}`}>
                          {urgent && unread && (
                            <span className="mr-1.5 rounded-full bg-danger/8 px-1.5 py-0.5 text-xs font-semibold text-danger">
                              Urgent
                            </span>
                          )}
                          {lisible(n.title)}
                          {count > 1 && (
                            <span
                              className="ml-1.5 whitespace-nowrap rounded-full bg-surface-2 px-1.5 text-xs font-semibold text-muted"
                              data-notif-count
                            >
                              × {count}
                            </span>
                          )}
                          {unread && <span className="sr-only"> (nouveau)</span>}
                        </p>
                        {n.body && (
                          // Alerte urgente ou de sécurité en entier : sur un téléphone, le dernier frigo ou « changez votre mot de
                          // passe » étaient coupés (C16-256). Sans lien à ouvrir, rien d'autre ne dirait la suite (C16-360).
                          <p
                            className={`mt-0.5 text-sm leading-snug text-muted ${urgent || category === "securite" || !href ? "" : "line-clamp-6"}`}
                          >
                            {lisible(n.body)}
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-muted">
                          <time dateTime={n.createdAt.toISOString()} title={frDateTime(n.createdAt)}>
                            {fmtTime(n.createdAt)}
                          </time>
                          {count > 1 &&
                            fmtTime(oldestAt) !== fmtTime(n.createdAt) &&
                            ` · première fois à ${fmtTime(oldestAt)}`}
                        </p>
                      </div>
                    </div>
                  );
                  return (
                    <NotificationLine key={n.id} ids={ids} title={n.title}>
                      {href ? (
                        <Link
                          href={href}
                          prefetch={false}
                          data-par-le-site
                          className="min-w-0 flex-1 hover:bg-surface-2/60"
                        >
                          {inner}
                        </Link>
                      ) : (
                        <div className="min-w-0 flex-1">{inner}</div>
                      )}
                    </NotificationLine>
                  );
                })}
              </ul>
            </section>
          ))}
          {onlyUnread ? (
            left > 0 && (
              // Les lignes affichées viennent de passer en « lues » : la suite est le début de ce qui reste.
              <Link
                href={`${base}?filtre=non-lues&reste=${left}`}
                className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-accent hover:border-accent"
              >
                <span>Voir la suite ({pluriel(left, "non lue", "non lues")})</span>
              </Link>
            )
          ) : (
            <NotificationPager page={l.page} pages={l.pages} base={base} less={l.less} total={l.total} />
          )}
        </div>
      )}
    </div>
  );
}
