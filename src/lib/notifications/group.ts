/**
 * Notifications qui disent la même chose (même titre, même lien) le même jour (heure de Paris) : une seule ligne
 * « × N » au lieu de 20 lignes identiques (audit pages communes 100/100, tour 2 : chaque connexion depuis un navigateur
 * sans cookie, navigation privée par exemple, ajoutait une ligne « Nouvelle connexion » identique).
 * Tour 6 (v0.787) : le regroupement ne s'arrête plus quand une autre notification s'intercale (connexions depuis
 * deux navigateurs en alternance), pour que l'alerte d'un frigo ne se noie pas entre 20 connexions ; il reste limité
 * au même jour pour garder l'ordre de lecture.
 * La liste reçue est triée de la plus récente à la plus ancienne ; le groupe garde la plus récente comme modèle et sa
 * place dans la liste.
 */
export type GroupedNotification<T> = { first: T; count: number; oldestAt: Date; unread: boolean };

const parisDay = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" });

export function groupNotifications<
  T extends { title: string; href: string | null; createdAt: Date; readAt: Date | null },
>(list: readonly T[]): GroupedNotification<T>[] {
  const out: GroupedNotification<T>[] = [];
  const byKey = new Map<string, GroupedNotification<T>>();
  for (const n of list) {
    const key = `${parisDay.format(n.createdAt)}\u0000${n.href ?? ""}\u0000${n.title}`;
    const g = byKey.get(key);
    if (g) {
      g.count += 1;
      if (n.createdAt < g.oldestAt) g.oldestAt = n.createdAt;
      g.unread ||= !n.readAt;
    } else {
      const created = { first: n, count: 1, oldestAt: n.createdAt, unread: !n.readAt };
      byKey.set(key, created);
      out.push(created);
    }
  }
  return out;
}
