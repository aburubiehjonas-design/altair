import { D } from "@/lib/finance/decimal";
import { aLieu, deLieu, unSeulPoint } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Meilleurs horaires de publication et anti-répétition (v0.164), sans clé d'IA ni saisie.
 * Horaire conseillé pour chaque jour de la semaine, par ordre de priorité :
 * 1. statistiques Meta des publications passées (au moins MIN_POSTS_WITH_STATS) : créneau horaire au meilleur taux
 *    d'interactions (j'aime, commentaires, partages, enregistrements ÷ personnes touchées) ;
 * 2. ventes horodatées de la caisse : 2 h avant l'heure de pointe du jour (les clients choisissent où manger
 *    une à trois heures avant) ;
 * 3. à défaut, repère courant de la restauration : 11 h 00 (déjeuner).
 */
export const MIN_POSTS_WITH_STATS = 8;
/** Une heure n'est conseillée qu'avec au moins deux publications : une seule, très aimée, ne prouve pas un horaire. */
export const MIN_POSTS_PER_HOUR = 2;
export const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;
export type BestTimeMethod = "statistiques" | "ventes" | "defaut";
export interface BestTime {
  weekday: number;
  time: string;
  method: BestTimeMethod;
  reason: string;
}
export interface PostStat {
  weekday: number;
  hour: number;
  reach: number | null;
  interactions: number | null;
}
export interface TicketSlot {
  weekday: number;
  hour: number;
  tickets: number;
}

const hh = (h: number) => `${String(Math.max(0, Math.min(23, h))).padStart(2, "0")}:00`;
const POST_HOURS = { min: 8, max: 21 };

export function bestPostingTimes(input: { posts: readonly PostStat[]; tickets: readonly TicketSlot[] }): BestTime[] {
  const withStats = input.posts.filter((p) => p.reach && p.reach > 0 && p.interactions !== null);
  // Taux d'interactions par créneau (jour × heure) puis par heure, toutes journées confondues.
  const rateOf = (xs: readonly PostStat[]) => {
    const reach = xs.reduce((a, p) => a + (p.reach ?? 0), 0);
    return reach ? new D(xs.reduce((a, p) => a + (p.interactions ?? 0), 0)).div(reach) : null;
  };
  const bestHour = (xs: readonly PostStat[]) => {
    let best: { hour: number; rate: D; posts: number } | null = null;
    for (const h of [...new Set(xs.map((p) => p.hour))].sort((a, b) => a - b)) {
      const at = xs.filter((p) => p.hour === h);
      if (at.length < MIN_POSTS_PER_HOUR) continue;
      const r = rateOf(at);
      if (r && (!best || r.gt(best.rate))) best = { hour: h, rate: r, posts: at.length };
    }
    return best;
  };
  const overall = withStats.length >= MIN_POSTS_WITH_STATS ? bestHour(withStats) : null;

  return WEEKDAYS.map((_, wd) => {
    if (overall) {
      const day = bestHour(withStats.filter((p) => p.weekday === wd));
      const pick = day ?? overall;
      return {
        weekday: wd,
        time: hh(pick.hour),
        method: "statistiques" as const,
        reason: `${pick.rate.times(100).toDecimalPlaces(1).toString().replace(".", ",")} % d'interactions par personne touchée à cette heure${day ? ` le ${WEEKDAYS[wd]}` : " (tous jours confondus)"}, d'après ${pick.posts} publications à cette heure (${withStats.length} mesurées en tout).`,
      };
    }
    const day = input.tickets.filter((t) => t.weekday === wd && t.tickets > 0);
    if (day.length) {
      const peak = day.reduce((a, t) =>
        t.tickets > a.tickets || (t.tickets === a.tickets && t.hour < a.hour) ? t : a,
      );
      const h = Math.max(POST_HOURS.min, Math.min(POST_HOURS.max, peak.hour - 2));
      return {
        weekday: wd,
        time: hh(h),
        method: "ventes" as const,
        reason: `Heure de pointe du ${WEEKDAYS[wd]} : ${hh(peak.hour).replace(":", " h ")} (${pluriel(peak.tickets, "vente")} sur la période) ; publier 2 h avant.`,
      };
    }
    return {
      weekday: wd,
      time: "11:00",
      method: "defaut" as const,
      reason: "Pas encore assez de ventes horodatées ni de statistiques : repère courant avant le déjeuner.",
    };
  });
}

/** Normalise un nom de plat ou un titre de visuel pour repérer une répétition. */
export const repeatKey = (title: string) =>
  title
    .replace(/œ/gi, "oe")
    .replace(/æ/gi, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Une légende parle-t-elle de ce sujet (plat, moment de l'année) ? L'article du début est ignoré : « la Chandeleur » = « Chandeleur ». */
export function mentionsSubject(caption: string, subject: string): boolean {
  return subjectIn(spokenText(caption), subject);
}

/** Légende préparée une fois pour y chercher beaucoup de sujets (C10-142) : mots sans accent, un espace à chaque bout. */
export const spokenText = (caption: string) => ` ${repeatKey(caption)} `;

/** Même question que `mentionsSubject`, sur une légende déjà préparée par `spokenText`. */
export function subjectIn(spoken: string, subject: string): boolean {
  const k = repeatKey(subject).replace(/^(l|la|le|les|un|une) /, "");
  return k.length >= 3 && spoken.includes(` ${k} `);
}

/** Texte proposé quand on part d'une idée : seulement des faits connus d'ALTAIR, à relire avant de programmer. */
export function ideaCaption(
  idea:
    | { kind: "plat"; dish: string }
    | { kind: "nouveau"; dish: string }
    | { kind: "moment"; hint: string }
    | { kind: "avis"; text: string },
  restaurant: string,
): string {
  return unSeulPoint(ideaText(idea, restaurant), restaurant);
}

function ideaText(idea: Parameters<typeof ideaCaption>[0], restaurant: string): string {
  switch (idea.kind) {
    case "plat":
      return `${idea.dish}, l'un des plats les plus demandés ${aLieu(restaurant)}.\nEt vous, vous l'avez déjà goûté ?`;
    case "nouveau":
      return `Nouveau à la carte ${deLieu(restaurant)} : ${idea.dish}.\nVenez le découvrir et dites-nous ce que vous en pensez.`;
    case "moment":
      return `${idea.hint}\nRéservez votre table ${aLieu(restaurant)}.`;
    case "avis": {
      const t = idea.text.trim().replace(/\s+/g, " ");
      return `« ${t.length > 400 ? `${t.slice(0, 400).replace(/\s+\S*$/, "")}…` : t} »\nMerci pour cet avis 5 étoiles, à très vite ${aLieu(restaurant)}.`;
    }
  }
}

export interface PlannedPost {
  id: string;
  day: string;
  key: string | null;
  status: string;
}

/**
 * Avertissements d'anti-répétition d'une publication : trop de publications le même jour, ou même plat / même visuel
 * publié moins de `repeatDays` jours avant ou après. Les publications annulées ne comptent pas.
 */
export function repetitionWarnings(
  post: PlannedPost,
  all: readonly PlannedPost[],
  rules: { maxPerDay: number; repeatDays: number },
): string[] {
  const live = all.filter((p) => p.status !== "annule" && p.id !== post.id);
  const out: string[] = [];
  const sameDay = live.filter((p) => p.day === post.day).length + 1;
  if (sameDay > rules.maxPerDay)
    out.push(`${sameDay} publications ce jour-là (au plus ${pluriel(rules.maxPerDay, "conseillée")}).`);
  if (post.key && rules.repeatDays > 0) {
    const dist = (a: string, b: string) =>
      Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000;
    const near = live
      .filter((p) => p.key === post.key && dist(p.day, post.day) < rules.repeatDays)
      .sort((a, b) => dist(a.day, post.day) - dist(b.day, post.day))[0];
    if (near) {
      const jours = Math.round(dist(near.day, post.day));
      const ecart = jours ? `à ${pluriel(jours, "jour")} d'écart` : "le même jour";
      out.push(`Même sujet publié ${ecart} (au moins ${pluriel(rules.repeatDays, "jour")} d'écart conseillés).`);
    }
  }
  return out;
}
