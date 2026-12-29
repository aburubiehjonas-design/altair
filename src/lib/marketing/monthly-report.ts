/**
 * Rapport marketing du mois (v0.635, audit Marketing lot 2, MKX-14) : règles pures (mois, texte de l'e-mail).
 * Chaque chiffre vient d'une donnée lue ; absent = « Donnée manquante », jamais 0 inventé. Rien n'est une promesse de
 * classement Google : les vues sont celles que Google annonce pour la fiche.
 */
import { Money, formatEUR } from "@/lib/finance";
import { deMois } from "@/lib/home/dates";
import { monthLabel } from "@/lib/reputation/trend";
import { sourceLabel } from "@/lib/reservations/rules";
import { nombre } from "@/lib/format/nombre";
import { linkPlacementLabel } from "@/lib/reservations/channels";

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Mois précédent « AAAA-MM ». */
export function previousMonth(month: string): string {
  let y = Number(month.slice(0, 4)),
    m = Number(month.slice(5, 7)) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}
/** Premier jour du mois et premier jour du mois suivant (« AAAA-MM-JJ »), pour une période [from, to[. */
export function monthBounds(month: string): { from: string; to: string } {
  const y = Number(month.slice(0, 4)),
    m = Number(month.slice(5, 7));
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, to: `${next}-01` };
}
export const monthTitle = (month: string) => `${monthLabel(month)} ${month.slice(0, 4)}`;

export interface MonthlyReport {
  establishment: string;
  month: string;
  /** Mois en cours : pas de pourcentage face à un mois entier. */
  ongoing?: boolean;
  reviews: {
    count: number;
    previous: number;
    average: string | null;
    replied: number;
    low: number;
    /** null : Google pas relié, on ne sait pas si tous les avis sont lus. */
    complete: boolean | null;
    /** Thèmes les plus cités du mois (v0.698) et avis 1 à 3 ★ à sujet sensible ; absents des anciens rapports. */
    themes?: { label: string; positive: number; negative: number }[];
    sensitive?: number;
  } | null;
  fiche: {
    views: number;
    calls: number;
    directions: number;
    website: number;
    bookings: number;
    /** Dernier jour compté par Google (« AAAA-MM-JJ ») quand le mois n'est pas complet (2 à 3 jours de retard). */
    until?: string | null;
  } | null;
  /** Accès Google coupé alors que la fiche était reliée : à relier de nouveau. */
  googleLost?: boolean;
  /** Fiche Google reliée mais mois absent du relevé Google. */
  ficheMissing: boolean;
  /** Mois plus ancien que ce qu'ALTAIR garde du relevé Google (6 mois et le mois en cours) : il n'arrivera plus. */
  ficheTooOld?: boolean;
  /** Actualités Google parues dans le mois (C04-257) ; null sans le droit Avis. */
  googlePosts?: number | null;
  /** `partial` : parues sur un seul des réseaux demandés ; `xiaohongshu` : publications faites sur Xiaohongshu. */
  social: { published: number; failed: number; partial?: number; xiaohongshu?: number } | null;
  /** E-mails envoyés aux clients dans le mois (C04-274) ; `unsubscribed` : personnes qui n'en veulent plus depuis. */
  newsletter?: { campaigns: number; recipients: number; unsubscribed: number } | null;
  /** `restaurants` : nombre de restaurants qui partagent ce fichier clients (il est commun à l'organisation). */
  customers: { created: number; emailConsent: number; restaurants?: number } | null;
  /** Réservations par origine et clics « Réserver » (v0.636, estimation) ; null sans le droit Réservations. */
  bookings?: {
    bySource: Record<string, number>;
    total: number;
    clicks: Record<string, number>;
  } | null;
  /**
   * Groupes (C04-328) : ceux du Club attendus dans le mois, hors annulés, et les demandes reçues des clients dans le mois
   * (`requests` null sans le droit Devis). Ils ne sont pas des réservations : comptés à part.
   */
  groups?: { club: number; people: number; requests: { received: number; accepted: number } | null } | null;
  /** Carte de fidélité (C04-333) : cartes créées, tampons donnés et récompenses remises dans le mois. */
  loyalty?: { cards: number; stamps: number; rewards: number } | null;
  /** Publicité Meta (C04-334) : dépense lue jour par jour ; absent quand rien n'a été lu, jamais 0 inventé. */
  ads?: { spend: { amount: string; currency: string }[]; clicks: number } | null;
}

/** « 120,00 € », ou « 120,00 USD » quand le compte publicitaire est dans une autre monnaie. */
const spent = (s: { amount: string; currency: string }) => {
  const eur = formatEUR(Money.of(s.amount));
  return s.currency === "EUR" ? eur : eur.replace("€", s.currency);
};

/** Lignes « D'où viennent les réservations » : origines non nulles, de la plus fréquente à la moins fréquente. */
export function attributionLines(b: NonNullable<MonthlyReport["bookings"]>): string[] {
  const src = Object.entries(b.bySource)
    .filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1])
    .map(([k, n]) => `${sourceLabel(k)} ${nombre(n)}`);
  const clk = Object.entries(b.clicks)
    .filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1])
    .map(([k, n]) => `${linkPlacementLabel(k)} ${nombre(n)}`);
  return [
    `${plural(b.total, "réservation", "réservations")}${src.length ? ` : ${src.join(" · ")}` : ""}`,
    clk.length
      ? `Clics sur les liens « Réserver » : ${clk.join(" · ")}`
      : "Aucun clic sur les liens « Réserver » suivis.",
    "Estimation : origine du lien suivi ou saisie par l'équipe ; un client venu d'Instagram qui appelle compte en « téléphone ».",
  ];
}

/** En dessous, l'évolution d'un mois à l'autre s'écrit en nombre d'avis, pas en pour cent. */
const MIN_FOR_PERCENT = 10;
const MISSING = "Donnée manquante";
const plural = (n: number, one: string, many: string) => `${nombre(n)} ${n > 1 ? many : one}`;

/** Une carte du rapport : un titre et ses lignes. */
type Carte = { title: string; lines: string[] };

/** Avis reçus, note, réponses et thèmes. */
function avisDuMois(r: MonthlyReport, v: NonNullable<MonthlyReport["reviews"]>): Carte {
  // Sur quelques avis, un pourcentage affole pour rien (1 avis puis 8 : « +700 % ») : le nombre du mois d'avant suffit.
  const diff =
    v.previous >= MIN_FOR_PERCENT && !r.ongoing ? Math.round(((v.count - v.previous) / v.previous) * 100) : null;
  const before = r.ongoing
    ? ` (mois d'avant, en entier : ${nombre(v.previous)})`
    : diff === null
      ? v.previous || v.count
        ? ` (mois d'avant : ${nombre(v.previous)})`
        : ""
      : diff === 0
        ? ` (comme le mois d'avant : ${nombre(v.previous)})`
        : ` (${diff > 0 ? "+" : ""}${diff} % par rapport au mois d'avant, ${nombre(v.previous)})`;
  return {
    title: "Avis",
    lines: [
      `${plural(v.count, "avis reçu", "avis reçus")}${before}`,
      ...(v.count
        ? [
            `Note moyenne du mois : ${v.average ? v.average.replace(".", ",") + " / 5" : MISSING}`,
            `Réponses : ${nombre(v.replied)} sur ${nombre(v.count)}`,
            `Avis 1 ou 2 étoiles : ${nombre(v.low)}`,
          ]
        : []),
      ...(v.themes?.length
        ? [
            `Thèmes du mois : ${v.themes
              .map(
                (t) =>
                  `${t.label} (${plural(t.positive, "positif", "positifs")}, ${plural(t.negative, "négatif", "négatifs")})`,
              )
              .join(" · ")}`,
          ]
        : []),
      ...(v.sensitive
        ? [`${plural(v.sensitive, "avis sensible", "avis sensibles")} (hygiène, allergie, facturation…) à lire`]
        : []),
      v.complete === null
        ? r.googleLost
          ? "Connexion Google coupée : avis peut-être incomplets."
          : "Fiche Google non reliée : avis peut-être incomplets."
        : v.complete
          ? "Tous les avis annoncés par Google sont lus."
          : "Lecture des avis Google pas encore complète : chiffres à confirmer.",
    ],
  };
}

/** Vues, appels et actualités de la fiche Google. */
function ficheGoogle(r: MonthlyReport): Carte {
  const carte: Carte = {
    title: "Fiche Google",
    lines: r.fiche
      ? [
          `Vues de la fiche : ${nombre(r.fiche.views)}`,
          `Appels : ${nombre(r.fiche.calls)} · Itinéraires : ${nombre(r.fiche.directions)} · Clics vers le site : ${nombre(r.fiche.website)} · Réservations : ${nombre(r.fiche.bookings)}`,
          ...(r.fiche.until
            ? [
                `Chiffres comptés jusqu'au ${r.fiche.until.slice(8, 10)}/${r.fiche.until.slice(5, 7)} : Google publie les derniers jours avec 2 à 3 jours de retard.`,
              ]
            : []),
        ]
      : [
          r.ficheMissing
            ? `Vues de la fiche : ${MISSING} (${r.ficheTooOld ? "ALTAIR garde les 6 derniers mois de Google" : "mois pas encore relevé par Google"})`
            : r.googleLost
              ? `Vues de la fiche : ${MISSING} (connexion Google coupée : reliez à nouveau le compte)`
              : "Fiche Google non reliée.",
        ],
  };
  // Fiche reliée : zéro actualité se dit aussi, c'est ce qui reste à faire.
  if (typeof r.googlePosts === "number" && (r.googlePosts > 0 || r.fiche || r.ficheMissing))
    carte.lines.push(
      r.googlePosts
        ? plural(r.googlePosts, "actualité parue", "actualités parues")
        : `Aucune actualité parue ${r.ongoing ? "pour l'instant" : "ce mois-là"}.`,
    );
  return carte;
}

/** Publications parues et en échec. */
function reseaux(s: NonNullable<MonthlyReport["social"]>): Carte {
  return {
    title: s.xiaohongshu ? "Instagram, Facebook et Xiaohongshu" : "Instagram et Facebook",
    lines: [
      `${plural(s.published, "publication parue", "publications parues")}${
        s.partial ? `, dont ${nombre(s.partial)} sur un seul des réseaux demandés` : ""
      }`,
      ...(s.xiaohongshu ? [`Xiaohongshu : ${plural(s.xiaohongshu, "publication parue", "publications parues")}`] : []),
      ...(s.failed ? [`${plural(s.failed, "publication en échec", "publications en échec")}`] : []),
    ],
  };
}

/** Groupes du Club et demandes de groupe ; `null` sans groupe. */
function groupesRecus(g: NonNullable<MonthlyReport["groups"]>): Carte | null {
  const club = g.club ?? 0,
    asked = g.requests?.received ?? 0;
  // Un restaurant sans groupe n'a pas à lire une carte vide.
  if (!club && !asked) return null;
  return {
    title: "Groupes",
    lines: [
      ...(club
        ? [`${plural(club, "groupe du Club", "groupes du Club")}, ${plural(g.people, "personne", "personnes")}`]
        : []),
      ...(asked
        ? [
            `${plural(asked, "demande de groupe reçue", "demandes de groupe reçues")}, ${g.requests!.accepted ? `dont ${plural(g.requests!.accepted, "acceptée", "acceptées")}` : "aucune acceptée pour l'instant"}`,
          ]
        : []),
      "Comptés à part des réservations.",
    ],
  };
}

export function reportLines(r: MonthlyReport): Carte[] {
  const out: Carte[] = [];
  if (r.reviews) out.push(avisDuMois(r, r.reviews));
  out.push(ficheGoogle(r));
  if (r.social) out.push(reseaux(r.social));
  if (r.newsletter)
    out.push({
      title: "E-mails aux clients",
      lines: r.newsletter.campaigns
        ? [
            `${plural(r.newsletter.campaigns, "campagne envoyée", "campagnes envoyées")}, ${plural(r.newsletter.recipients, "e-mail", "e-mails")} en tout`,
            r.newsletter.unsubscribed
              ? plural(r.newsletter.unsubscribed, "désabonnement", "désabonnements")
              : "Aucun désabonnement.",
          ]
        : [`Aucune campagne envoyée ${r.ongoing ? "pour l'instant" : "ce mois-là"}.`],
    });
  if (r.ads?.spend.length)
    out.push({
      title: "Publicité Instagram et Facebook",
      lines: [`Dépense lue chez Meta : ${r.ads.spend.map(spent).join(" · ")}`, plural(r.ads.clicks, "clic", "clics")],
    });
  if (r.bookings) out.push({ title: "Réservations (estimation)", lines: attributionLines(r.bookings) });
  const groupes = r.groups && groupesRecus(r.groups);
  if (groupes) out.push(groupes);
  const f = r.loyalty;
  if (f && (f.cards || f.stamps || f.rewards))
    out.push({
      title: "Fidélité",
      lines: [
        plural(f.cards, "nouvelle carte", "nouvelles cartes"),
        plural(f.stamps, "tampon donné", "tampons donnés"),
        plural(f.rewards, "récompense remise", "récompenses remises"),
      ],
    });
  if (r.customers)
    out.push({
      title: "Clients",
      lines: [
        r.customers.created
          ? `${plural(r.customers.created, "nouvelle fiche client", "nouvelles fiches clients")}, dont ${nombre(r.customers.emailConsent)} d'accord pour les e-mails`
          : "Aucune nouvelle fiche client.",
        ...((r.customers.restaurants ?? 1) > 1
          ? [`Fichier clients commun à vos ${r.customers.restaurants} restaurants : ce chiffre les compte tous.`]
          : []),
      ],
    });
  return out;
}

export function reportMailText(
  r: MonthlyReport,
  link: string | null,
  sender: string,
): { subject: string; text: string } {
  const body = reportLines(r)
    .map((s) => `${s.title}\n${s.lines.map((l) => `- ${l}`).join("\n")}`)
    .join("\n\n");
  return {
    subject: `Marketing ${deMois(monthTitle(r.month))} · ${r.establishment}`,
    text: `Bonjour,\n\nVoici le résumé marketing ${deMois(monthTitle(r.month))} pour ${r.establishment}.\n\n${body}\n\n${
      link ? `Le détail : ${link}\n\n` : ""
    }Pour ne plus recevoir ce résumé : Marketing › Aujourd'hui › Rapport du mois.\n\n${sender}\n— Envoyé avec ALTAIR.`,
  };
}
