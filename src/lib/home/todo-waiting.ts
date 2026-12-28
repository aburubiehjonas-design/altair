/**
 * Accueil « À faire », suite (audit 360°, chantier 08, tour 23) : ce que la cloche ou la page d'un module annonçait déjà et
 * que l'accueil taisait. Thermomètres à vérifier, publications en échec ou à valider, groupes à valider, réponses publiées
 * à corriger. Règles pures, une ligne par sorte et par restaurant.
 */
import { dayMonth, plural, tallyTitle, type TodoTask } from "@/lib/home/todo";
import { addDays } from "@/lib/team/planning";
import { leadHref } from "@/lib/commercial/rules";

export type Place = { id: string; name: string | null };
export type Words = { one: string; many: string; end: string };

export const line = (
  key: string,
  n: number,
  words: Words,
  place: Place,
  rest: Pick<TodoTask, "module" | "level" | "href" | "action" | "minutes"> & { detail: string },
): TodoTask => {
  const tally = { key, n, ...words };
  return {
    ...rest,
    key: `${key}-${place.id}`,
    title: tallyTitle(tally),
    tally,
    detail: [rest.detail, place.name].filter(Boolean).join(" · "),
    date: null,
    amount: null,
    ...(place.name ? { place: place.name } : {}),
  };
};
export const names = (list: readonly string[]) => list.slice(0, 3).join(", ") + (list.length > 3 ? "…" : "");

/**
 * Thermomètres à vérifier (un mois passé, ou jamais) et thermomètres qui mesurent faux. Un thermomètre ajouté depuis moins
 * d'un jour n'est pas encore rappelé, comme pour la notification.
 */
export function fromThermometers(
  rows: readonly { name: string; status: string; createdAt: Date }[],
  now: Date,
  place: Place,
): TodoTask[] {
  const known = rows.filter((r) => r.createdAt.getTime() < now.getTime() - 86_400_000);
  const wrong = known.filter((r) => r.status === "non_fiable"),
    due = known.filter((r) => r.status === "a_verifier");
  const base = { module: "haccp" as const, href: `/haccp/thermometres?e=${place.id}`, action: "Vérifier" };
  return [
    ...(wrong.length
      ? [
          line(
            "haccp-thermometre-faux",
            wrong.length,
            { one: "Thermomètre", many: "Thermomètres", end: " à recaler ou à remplacer" },
            place,
            {
              ...base,
              level: "urgent",
              minutes: 5 * wrong.length,
              detail: `${names(wrong.map((r) => r.name))} · les relevés faits avec ne sont pas fiables`,
            },
          ),
        ]
      : []),
    ...(due.length
      ? [
          line(
            "haccp-thermometre",
            due.length,
            { one: "Thermomètre", many: "Thermomètres", end: " à vérifier" },
            place,
            {
              ...base,
              level: "semaine",
              minutes: 5 * due.length,
              detail: `${names(due.map((r) => r.name))} · eau glacée, 3 minutes`,
            },
          ),
        ]
      : []),
  ];
}

/** Dernier jour ouvert : ce qui se périmera pendant la fermeture s'utilise ou se jette avant ce soir (C08-300). */
export function fromClosureLoss(loss: { names: readonly string[]; reopens: string } | null, place: Place): TodoTask[] {
  if (!loss?.names.length) return [];
  const n = loss.names.length;
  return [
    line(
      "haccp-avant-fermeture",
      n,
      { one: "Produit", many: "Produits", end: " à finir ou à jeter avant la fermeture" },
      place,
      {
        module: "haccp",
        level: "jour",
        minutes: 2 * n,
        detail: `${names(loss.names)} · ${n > 1 ? "périmés" : "périmé"} avant la réouverture du ${dayMonth(loss.reopens)}`,
        href: `/haccp?e=${place.id}#entames`,
        action: "Voir",
      },
    ),
  ];
}

/** Marketing : ce qui attend une personne dans un restaurant. */
export interface MarketingWaiting {
  /** Publications en échec, par page où les corriger ; le réseau est nommé quand il y en a des deux côtés (C04-277). */
  failed: readonly { count: number; href: string; network: string | null }[];
  /** Newsletters dont des e-mails ne sont pas partis et peuvent encore être renvoyés (C04-276). */
  unsent?: readonly { id: string; unsent: number; blocked?: boolean }[];
  /** Publications qui attendent un accord, la plus proche d'abord : le lien l'ouvre. */
  toApprove: readonly { id: string }[];
  groups: number;
  broken: number;
  /** Actualités Google arrêtées : personne ne les relancera, et elles expirent. */
  stuckNews: readonly { id: string }[];
  /** Actualités Google à valider : elles expirent à leur heure (C04-261). */
  newsToApprove?: readonly { id: string; late?: boolean }[];
  /** Clients sans réponse (C04-259) : réservations à confirmer, `href` au premier jour, et demandes de groupe jamais rappelées. */
  waiting?: { bookings: number; href: string; requests: readonly { id: string }[] } | null;
  /** Clients attendus un jour noté fermé (C08-253) : `href` au premier de ces jours. */
  whileClosed?: { count: number; firstDay: string | null; href: string } | null;
  /** Groupes acceptés, à venir, absents des réservations (C04-324). */
  toBook?: { count: number; firstDay: string | null; href: string } | null;
  /** Groupes du Club un jour noté fermé (C04-321). */
  groupsClosed?: { count: number; firstDay: string | null; href: string } | null;
  /** Groupes à venir retirés du site du Club sans annulation (C04-381) : `href` à la fiche s'il est seul. */
  groupsGone?: { count: number; firstDay: string | null; href: string } | null;
  /** Publications Xiaohongshu préparées, dont l'heure n'est pas passée. */
  xhs: number;
}
const own = { module: "marketing" as const };

/** Clients et groupes attendus un jour fermé, et groupes acceptés à noter. */
function joursFermes(w: MarketingWaiting, place: Place): TodoTask[] {
  const out: TodoTask[] = [];
  if (w.whileClosed?.count && w.whileClosed.firstDay)
    out.push(
      line(
        "marketing-fermeture",
        w.whileClosed.count,
        { one: "Réservation", many: "Réservations", end: " un jour de fermeture" },
        place,
        {
          ...own,
          level: "urgent",
          minutes: 5 * w.whileClosed.count,
          detail: `le ${dayMonth(w.whileClosed.firstDay)}, prévenir ${w.whileClosed.count > 1 ? "ces clients" : "le client"}`,
          href: w.whileClosed.href,
          action: "Prévenir",
        },
      ),
    );
  if (w.groupsClosed?.count && w.groupsClosed.firstDay)
    out.push(
      line(
        "marketing-groupes-fermeture",
        w.groupsClosed.count,
        { one: "Groupe", many: "Groupes", end: " un jour de fermeture" },
        place,
        {
          ...own,
          level: "urgent",
          minutes: 5 * w.groupsClosed.count,
          detail: `le ${dayMonth(w.groupsClosed.firstDay)}, prévenir le Club`,
          href: w.groupsClosed.href,
          action: "Prévenir",
        },
      ),
    );
  if (w.groupsGone?.count && w.groupsGone.firstDay)
    out.push(
      line(
        "marketing-groupes-disparus",
        w.groupsGone.count,
        { one: "Groupe retiré", many: "Groupes retirés", end: " du site du Club" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 5 * w.groupsGone.count,
          detail: `le ${dayMonth(w.groupsGone.firstDay)}, vérifier avec le Club`,
          href: w.groupsGone.href,
          action: "Vérifier",
        },
      ),
    );
  if (w.toBook?.count && w.toBook.firstDay)
    out.push(
      line(
        "marketing-groupes-a-noter",
        w.toBook.count,
        { one: "Groupe accepté", many: "Groupes acceptés", end: " à noter dans les réservations" },
        place,
        {
          ...own,
          level: "temps",
          minutes: 2 * w.toBook.count,
          detail: `le ${dayMonth(w.toBook.firstDay)}`,
          href: w.toBook.href,
          action: "Noter",
        },
      ),
    );
  return out;
}

/** Clients sans réponse et groupes à valider. */
function clientsEnAttente(w: MarketingWaiting, place: Place): TodoTask[] {
  const out: TodoTask[] = [];
  const calls = w.waiting?.requests ?? [];
  if (w.waiting?.bookings)
    out.push(
      line(
        "marketing-reservations",
        w.waiting.bookings,
        { one: "Réservation", many: "Réservations", end: " à confirmer" },
        place,
        {
          ...own,
          level: "urgent",
          minutes: 2 * w.waiting.bookings,
          detail: w.waiting.bookings > 1 ? "les clients attendent votre réponse" : "le client attend votre réponse",
          href: w.waiting.href,
          action: "Répondre",
        },
      ),
    );
  if (calls.length)
    out.push(
      line(
        "marketing-demandes",
        calls.length,
        { one: "Demande de groupe", many: "Demandes de groupe", end: " à rappeler" },
        place,
        {
          ...own,
          level: "urgent",
          minutes: 5 * calls.length,
          detail: calls.length > 1 ? "ces clients attendent votre appel" : "le client attend votre appel",
          href: calls.length === 1 ? leadHref(place.id, calls[0]!.id) : `/groupes?e=${place.id}`,
          action: "Voir",
        },
      ),
    );
  if (w.groups)
    out.push(
      line("marketing-groupes", w.groups, { one: "Groupe", many: "Groupes", end: " à valider sous 48 h" }, place, {
        ...own,
        level: "urgent",
        minutes: 5 * w.groups,
        detail: "à confirmer sur le site du Club",
        href: `/groupes?e=${place.id}`,
        action: "Voir",
      }),
    );
  return out;
}

/** Réponses, publications et newsletters à corriger ou à renvoyer. */
function envoisACorriger(w: MarketingWaiting, place: Place): TodoTask[] {
  const out: TodoTask[] = [];
  if (w.broken)
    out.push(
      line(
        "marketing-reponses",
        w.broken,
        { one: "Réponse publiée", many: "Réponses publiées", end: " à corriger" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * w.broken,
          detail: "un prénom n'a pas été rempli, les clients le voient",
          href: `/reputation/reponses?e=${place.id}`,
          action: "Corriger",
        },
      ),
    );
  for (const f of w.failed)
    out.push(
      line(
        f.network ? `marketing-echecs-${f.network.toLowerCase()}` : "marketing-echecs",
        f.count,
        {
          one: "Publication",
          many: "Publications",
          end: `${f.network ? ` ${f.network}` : ""} en échec`,
        },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 5 * f.count,
          detail: "à corriger ou à relancer",
          href: f.href,
          action: "Corriger",
        },
      ),
    );
  const unsent = w.unsent ?? [];
  if (unsent.length)
    out.push(
      line(
        "marketing-newsletter",
        unsent.length,
        { one: "Newsletter", many: "Newsletters", end: " à renvoyer" },
        place,
        {
          ...own,
          level: "urgent",
          minutes: 2 * unsent.length,
          detail: `${plural(
            unsent.reduce((n, c) => n + c.unsent, 0),
            "e-mail non parti",
            "e-mails non partis",
          )} : ${unsent[0]!.blocked ? "reliez la boîte Gmail" : "possible"} dans les 7 jours après l'envoi`,
          href: `/marketing/${unsent[0]!.id}`,
          action: "Renvoyer",
        },
      ),
    );
  return out;
}

/** Actualités arrêtées, puis ce qui attend un accord. */
function accordsAttendus(w: MarketingWaiting, place: Place): TodoTask[] {
  const out: TodoTask[] = [];
  if (w.stuckNews.length)
    out.push(
      line(
        "marketing-actualites",
        w.stuckNews.length,
        { one: "Actualité Google non partie", many: "Actualités Google non parties", end: "" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 5 * w.stuckNews.length,
          detail: "à corriger ou à relancer",
          href:
            w.stuckNews.length === 1
              ? `/reputation/actualites/${w.stuckNews[0]!.id}`
              : `/reputation/actualites?e=${place.id}#en-echec`,
          action: "Corriger",
        },
      ),
    );
  const news = w.newsToApprove ?? [];
  const held = news.filter((p) => p.late).length;
  if (news.length)
    out.push(
      line(
        "marketing-actualites-a-valider",
        news.length,
        { one: "Actualité Google", many: "Actualités Google", end: " à valider" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * news.length,
          detail: held
            ? `${held === news.length ? "l'heure prévue est passée" : `heure passée pour ${held}`} : sans votre accord sous 24 h, rien n'est publié`
            : "sans votre accord avant l'heure prévue, rien n'est publié",
          href: news.length === 1 ? `/reputation/actualites/${news[0]!.id}` : `/reputation/actualites?e=${place.id}`,
          action: "Valider",
        },
      ),
    );
  if (w.toApprove.length)
    out.push(
      line(
        "marketing-a-valider",
        w.toApprove.length,
        { one: "Publication", many: "Publications", end: " à valider" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * w.toApprove.length,
          detail: "rien ne part sans votre accord",
          href: `/reseaux-sociaux/${w.toApprove[0]!.id}`,
          action: "Valider",
        },
      ),
    );
  if (w.xhs)
    out.push(
      line(
        "marketing-xiaohongshu",
        w.xhs,
        { one: "Publication Xiaohongshu", many: "Publications Xiaohongshu", end: " à valider" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * w.xhs,
          detail: "préparée par ALTAIR, à relire",
          href: `/xiaohongshu?e=${place.id}`,
          action: "Valider",
        },
      ),
    );
  return out;
}

export const fromMarketingWaiting = (w: MarketingWaiting, place: Place): TodoTask[] => [
  ...joursFermes(w, place),
  ...clientsEnAttente(w, place),
  ...envoisACorriger(w, place),
  ...accordsAttendus(w, place),
];

/**
 * Brouillons des commandes récurrentes, préparés seuls : rien n'est commandé tant que personne ne les valide. Urgent quand la
 * livraison est attendue le lendemain au plus tard.
 */
export function fromRecurringDrafts(
  rows: readonly { id: string; supplier: string; expectedDate: string; place: string | null }[],
  today: string,
): TodoTask[] {
  const tomorrow = addDays(today, 1);
  return rows.map((r) => {
    const soon = r.expectedDate <= tomorrow;
    return {
      key: `achats-recurrente-${r.id}`,
      module: "achats",
      level: soon ? "urgent" : "semaine",
      title: `Commande récurrente à envoyer : ${r.supplier}`,
      detail: [
        `préparée, pas encore commandée · livraison ${r.expectedDate === today ? "aujourd'hui" : r.expectedDate === tomorrow ? "demain" : `le ${r.expectedDate.split("-").reverse().join("/")}`}`,
        r.place,
      ]
        .filter(Boolean)
        .join(" · "),
      date: r.expectedDate,
      amount: null,
      minutes: 5,
      href: `/achats/commandes/${r.id}`,
      action: "Relire",
      ...(r.place ? { place: r.place } : {}),
    };
  });
}

/** Mercuriales reçues par e-mail dont des prix attendent une décision (même liste que la page Mercuriales reçues). */
export function fromPriceLists(
  rows: readonly { id: string; supplierName: string | null; pending: readonly unknown[]; reviewedAt: Date | null }[],
): TodoTask[] {
  const open = rows.filter((r) => r.pending.length > 0 && !r.reviewedAt);
  if (!open.length) return [];
  const prices = open.reduce((n, r) => n + r.pending.length, 0);
  const who = [...new Set(open.map((r) => r.supplierName ?? "fournisseur inconnu"))];
  return [
    {
      key: "achats-mercuriales",
      module: "achats",
      level: "semaine",
      title: open.length > 1 ? `${open.length} mercuriales reçues à vérifier` : "Mercuriale reçue à vérifier",
      detail: `${names(who)} · ${plural(prices, "ligne")} en attente`,
      date: null,
      amount: null,
      minutes: Math.min(2 + prices, 30),
      href: `/achats/mercuriales/recues#r-${open[0]!.id}`,
      action: "Vérifier",
    },
  ];
}

/** Documents que la personne connectée doit signer elle-même (contrat, avenant, planning). */
export function fromMySignatures(rows: readonly { title: string }[]): TodoTask[] {
  if (!rows.length) return [];
  return [
    {
      key: "rh-a-signer",
      module: "rh",
      level: "semaine",
      title: rows.length > 1 ? `${rows.length} documents à signer pour vous` : "Document à signer pour vous",
      detail: names(rows.map((r) => r.title)),
      date: null,
      amount: null,
      minutes: 3 * rows.length,
      href: "/mon-planning/documents",
      action: "Signer",
    },
  ];
}
