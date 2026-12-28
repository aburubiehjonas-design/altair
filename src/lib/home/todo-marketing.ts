/**
 * Accueil « À faire », marketing arrêté ou ouvert à tort (audit 360°, chantier 08, tour 91) : ce que « Aujourd'hui » du module
 * affichait et que l'accueil taisait. Une page de réservation ouverte pendant les congés, des réponses en pause ou des annonces
 * payées pour un restaurant fermé attendaient que quelqu'un ouvre le module. Règles pures, une ligne par sorte et par restaurant.
 */
import { dayMonth, plural, type TodoTask } from "@/lib/home/todo";
import { line, type Place } from "@/lib/home/todo-waiting";
import { addDays } from "@/lib/reservations/rules";
import { CLOSED_LABELS, type ClosedStatus } from "@/lib/seo/opening-ld";
import { todayParis } from "@/lib/web/scope";
import type { MetaRenewal } from "@/lib/social/renouvellement";

type Period = { from: string; to: string };
const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const enListe = (list: string[]) => new Intl.ListFormat("fr", { type: "conjunction" }).format(list);
const period = (r: Period) =>
  r.from === r.to ? `le ${dayMonth(r.from)}` : `du ${dayMonth(r.from)} au ${dayMonth(r.to)}`;

export interface MarketingStopped {
  /** Page de réservation ouverte dans les réglages, mais coupée : la personne qui l'avait ouverte n'a plus accès. */
  pageCut: boolean;
  /** Jours fermés où la page de réservation accepte encore des clients, le plus proche d'abord. */
  bookable: readonly Period[];
  /** Jours de la semaine fermés d'habitude et encore réservables, 1 = lundi. */
  weekdays: readonly number[];
  /** Services où la page vend des places prises par un groupe. */
  groupServices: readonly { day: string }[];
  replies: boolean;
  posts: "pause" | "arretees" | null;
  /** La fiche Google annonce le restaurant fermé. */
  google: ClosedStatus;
  ads: (Period & { now: boolean }) | null;
  renewal: MetaRenewal | null;
  /** Ce que Facebook n'a pas autorisé, « publier sur Instagram » : ces publications échouent. */
  refused: string | null;
  /** Publications automatiques Instagram et Facebook qui ne partent plus comme réglé. */
  auto: { photos: boolean; href: string } | null;
  /** Résumé du mois demandé, mais la personne qui le recevait n'a plus accès. */
  reportLost?: boolean;
  xhs: {
    due: readonly { id: string }[];
    held: number;
    toConfirm: readonly { id: string }[];
    noPhoto: "aucune" | "epuisees" | null;
  } | null;
}

export function fromMarketingStopped(w: MarketingStopped, today: string, place: Place): TodoTask[] {
  const out: TodoTask[] = [];
  const own = { module: "marketing" as const };
  const one = (
    key: string,
    title: string,
    rest: Pick<TodoTask, "level" | "minutes" | "href" | "action"> & { detail: string },
  ) =>
    out.push({
      ...own,
      ...rest,
      key: `${key}-${place.id}`,
      title,
      detail: [rest.detail, place.name].filter(Boolean).join(" · "),
      date: null,
      amount: null,
      ...(place.name ? { place: place.name } : {}),
    });
  const soon = addDays(today, 7);
  if (w.pageCut)
    one("marketing-page-coupee", "Page de réservation coupée", {
      level: "urgent",
      minutes: 2,
      detail: "vos clients ne peuvent plus réserver en ligne",
      href: `/reservations-google?e=${place.id}`,
      action: "Rouvrir",
    });
  const next = w.bookable[0];
  if (next || w.weekdays.length)
    one("marketing-ferme-reservable", "Réservable en ligne un jour de fermeture", {
      level: next && next.from <= soon ? "urgent" : "semaine",
      minutes: 3,
      detail: `${
        next
          ? `${period(next)}${w.bookable.length > 1 ? ` et ${plural(w.bookable.length - 1, "autre période", "autres périodes")}` : ""}`
          : `chaque ${enListe(w.weekdays.map((d) => WEEKDAYS[d - 1]!))}`
      }, des clients peuvent encore réserver`,
      href: `/reservations-google?e=${place.id}`,
      action: "Fermer",
    });
  const first = w.groupServices[0];
  if (first)
    one("marketing-places-groupe", "Places d'un groupe encore proposées en ligne", {
      level: first.day <= soon ? "urgent" : "semaine",
      minutes: 3,
      detail: `${plural(w.groupServices.length, "service")}, ${w.groupServices.length > 1 ? "le premier " : ""}le ${dayMonth(first.day)}`,
      href: `/reservations-google?e=${place.id}`,
      action: "Ajuster",
    });
  if (w.google)
    one("marketing-google-ferme", `Google affiche « ${CLOSED_LABELS[w.google]} »`, {
      level: "urgent",
      minutes: 5,
      detail: "à rouvrir si ce n'est pas voulu",
      href: `/referencement?e=${place.id}`,
      action: "Vérifier",
    });
  if (w.ads)
    one("marketing-pub-fermeture", "Publicité en cours pendant la fermeture", {
      level: "urgent",
      minutes: 5,
      detail: `${w.ads.now ? `fermé jusqu'au ${dayMonth(w.ads.to)}` : `fermé ${period(w.ads)}`}, les annonces Meta sont toujours payées`,
      href: `/marketing-aujourdhui/publicite?e=${place.id}`,
      action: "Voir",
    });
  if (w.renewal)
    one("marketing-acces-meta", `Accès à ${w.renewal.what} ${w.renewal.expired ? "terminé" : "à renouveler"}`, {
      level: w.renewal.expired ? "urgent" : "semaine",
      minutes: 5,
      detail: `${w.renewal.expired ? "depuis" : "avant"} le ${dayMonth(todayParis(new Date(w.renewal.until)))}, ${w.renewal.expired ? "rien ne se publie plus" : "sinon plus rien ne se publie"}`,
      href: `/administration/connexions?e=${place.id}#cx-meta`,
      action: "Relier",
    });
  if (w.refused)
    one("marketing-refus-meta", "Autorisation Facebook manquante", {
      level: "semaine",
      minutes: 5,
      detail: w.refused,
      href: `/administration/connexions?e=${place.id}#cx-meta`,
      action: "Relier",
    });
  if (w.auto)
    one(
      "marketing-reseaux-auto",
      w.auto.photos
        ? "Publications automatiques sans photo"
        : "Publications Instagram et Facebook : plus rien ne part seul",
      {
        level: "semaine",
        minutes: 3,
        detail: w.auto.photos ? "Instagram et Facebook, plus rien ne se prépare" : "réglages à enregistrer de nouveau",
        href: w.auto.href,
        action: w.auto.photos ? "Ajouter" : "Réactiver",
      },
    );
  if (w.reportLost)
    one("marketing-resume-mois", "Résumé marketing du mois : personne ne le reçoit", {
      level: "temps",
      minutes: 1,
      detail: "la personne qui le recevait n'a plus accès",
      href: `/marketing-aujourdhui/rapport?e=${place.id}`,
      action: "Reprendre",
    });
  if (w.replies)
    one("marketing-reponses-pause", "Réponses automatiques aux avis en pause", {
      level: "semaine",
      minutes: 3,
      detail: "les nouveaux avis restent sans réponse",
      href: `/reputation/reponses?e=${place.id}`,
      action: "Réactiver",
    });
  if (w.posts)
    one("marketing-actualites-pause", "Actualités Google en pause", {
      level: "semaine",
      minutes: 3,
      detail:
        w.posts === "arretees"
          ? "plus rien ne se prépare, réglages à enregistrer de nouveau"
          : "plus rien ne part seul",
      href: `/reputation/actualites/reglages?e=${place.id}`,
      action: "Réactiver",
    });
  const xhs = (key: string, n: number, end: string, detail: string, href: string, action: string) => {
    if (n)
      out.push(
        line(key, n, { one: "Publication Xiaohongshu", many: "Publications Xiaohongshu", end }, place, {
          ...own,
          level: "semaine",
          minutes: 5 * n,
          detail,
          href,
          action,
        }),
      );
  };
  if (w.xhs) {
    const list = `/xiaohongshu?e=${place.id}`;
    const at = (rows: readonly { id: string }[]) => (rows.length === 1 ? `/xiaohongshu/publier/${rows[0]!.id}` : list);
    xhs("marketing-xhs-publier", w.xhs.due.length, " à publier", "l'heure prévue est passée", at(w.xhs.due), "Publier");
    xhs(
      "marketing-xhs-retard",
      w.xhs.held,
      ` jamais validée${w.xhs.held > 1 ? "s" : ""} à temps`,
      "à modifier ou à annuler",
      list,
      "Modifier",
    );
    xhs(
      "marketing-xhs-confirmer",
      w.xhs.toConfirm.length,
      " à confirmer",
      "programmée sur le site officiel, est-elle parue ?",
      at(w.xhs.toConfirm),
      "Confirmer",
    );
    if (w.xhs.noPhoto)
      one(
        "marketing-xhs-photos",
        `Xiaohongshu : ${w.xhs.noPhoto === "aucune" ? "aucune photo à publier" : "toutes vos photos ont servi"}`,
        {
          level: "semaine",
          minutes: 5,
          detail: w.xhs.noPhoto === "aucune" ? "rien ne se prépare" : "plus rien ne se prépare",
          href: `/instagram/photos?e=${place.id}`,
          action: "Ajouter",
        },
      );
  }
  return out;
}
