/**
 * Notifications qui disent la même chose (même titre, même lien) le même jour (heure de Paris) : une seule ligne
 * « × N » au lieu de 20 lignes identiques (audit pages communes 100/100, tour 2 : chaque connexion depuis un navigateur
 * sans cookie, navigation privée par exemple, ajoutait une ligne « Nouvelle connexion » identique).
 * Tour 6 (v0.787) : le regroupement ne s'arrête plus quand une autre notification s'intercale (connexions depuis
 * deux navigateurs en alternance), pour que l'alerte d'un frigo ne se noie pas entre 20 connexions ; il reste limité
 * au même jour pour garder l'ordre de lecture.
 * Tour 4 du chantier 16 : le texte compte aussi. « 2 équipements hors plage » le matin puis le soir n'était qu'une ligne
 * « × 2 », et les deux premiers frigos n'étaient plus nommés. Seule l'heure écrite dans le texte est ignorée.
 * La liste reçue est triée de la plus récente à la plus ancienne ; le groupe garde la plus récente comme modèle et sa
 * place dans la liste.
 */
import { insecable } from "@/lib/format/espaces";
import { formatDiffere } from "@/lib/format/format-differe";
import { dateFr } from "@/lib/format/premier-du-mois";
export type GroupedNotification<T> = { first: T; count: number; oldestAt: Date; unread: boolean; ids: string[] };

/** Texte d'une notification à l'écran (C16-255) : ni « : » seul en début de ligne, ni numéro de téléphone coupé en deux. */
export const lisible = (text: string) =>
  insecable(text).replace(/\b0\d(?: \d\d){4}\b/g, (n) => n.replaceAll(" ", "\u00a0"));

/** Texte sans les heures (« à 01:35 », « 9 h 05 ») : deux connexions identiques restent une seule ligne. */
export const withoutTime = (body: string | null | undefined) => (body ?? "").replace(/\b\d{1,2}\s?[:h]\s?\d{2}\b/g, "");

/** Jour de Paris « AAAA-MM-JJ ». */
const parisDay = formatDiffere("fr-CA", { timeZone: "Europe/Paris" });

export function groupNotifications<
  T extends {
    id: string;
    title: string;
    body?: string | null;
    href: string | null;
    createdAt: Date;
    readAt: Date | null;
  },
>(list: readonly T[]): GroupedNotification<T>[] {
  const out: GroupedNotification<T>[] = [];
  const byKey = new Map<string, GroupedNotification<T>>();
  for (const n of list) {
    const key = `${parisDay.format(n.createdAt)}\u0000${n.href ?? ""}\u0000${n.title}\u0000${withoutTime(n.body)}`;
    const g = byKey.get(key);
    if (g) {
      g.count += 1;
      g.ids.push(n.id);
      if (n.createdAt < g.oldestAt) g.oldestAt = n.createdAt;
      g.unread ||= !n.readAt;
    } else {
      const created = { first: n, count: 1, oldestAt: n.createdAt, unread: !n.readAt, ids: [n.id] };
      byKey.set(key, created);
      out.push(created);
    }
  }
  return out;
}

const longDay = dateFr({
  timeZone: "Europe/Paris",
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** Titre du jour d'une notification : « Aujourd'hui », « Hier », sinon « lundi 21 décembre ». */
export function notificationDay(at: Date, now: Date = new Date()): string {
  const day = parisDay.format(at),
    today = parisDay.format(now);
  if (day === today) return "Aujourd'hui";
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return day === yesterday.toISOString().slice(0, 10) ? "Hier" : longDay.format(at);
}
