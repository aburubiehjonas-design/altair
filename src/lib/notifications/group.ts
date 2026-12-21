/**
 * Notifications à la suite qui disent la même chose (même titre, même lien) : une seule ligne « × N » au lieu de
 * 20 lignes identiques (audit pages communes 100/100, tour 2 : chaque connexion depuis un navigateur sans cookie,
 * navigation privée par exemple, ajoutait une ligne « Nouvelle connexion » identique).
 * La liste reçue est triée de la plus récente à la plus ancienne ; le groupe garde la plus récente comme modèle.
 */
export type GroupedNotification<T> = { first: T; count: number; oldestAt: Date; unread: boolean };

export function groupNotifications<
  T extends { title: string; href: string | null; createdAt: Date; readAt: Date | null },
>(list: readonly T[]): GroupedNotification<T>[] {
  const out: GroupedNotification<T>[] = [];
  for (const n of list) {
    const last = out[out.length - 1];
    if (last && last.first.title === n.title && last.first.href === n.href) {
      last.count += 1;
      last.oldestAt = n.createdAt;
      last.unread ||= !n.readAt;
    } else {
      out.push({ first: n, count: 1, oldestAt: n.createdAt, unread: !n.readAt });
    }
  }
  return out;
}
