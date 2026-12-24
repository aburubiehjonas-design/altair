/**
 * À faire cette semaine pour être mieux trouvé (v0.398) : courte liste tirée des recherches Google qui ont fait apparaître
 * la fiche (API Performance, relevées par la synchronisation Google) et de l'état réel des autres modules. Règles pures,
 * sans IA payante. Chaque tâche a un code stable pour la semaine : « Fait » la range jusqu'au lundi suivant.
 */
import { DAYS, type Day, type WeekHours } from "@/lib/google/fiche-edit";
import { normName } from "./consistency";

export interface WeeklyKeyword {
  keyword: string;
  count: number | null;
  below: number | null;
}
export interface WeeklyInput {
  name: string;
  city?: string | null;
  description: string | null;
  /** Recherches Google du dernier mois complet (vide = pas encore relevées). */
  keywords: readonly WeeklyKeyword[];
  hours: WeekHours | null;
  googlePostsLast7Days: number;
  unrepliedReviews: number;
  mismatchSites: number;
  publicPage: boolean;
  /** Sites indispensables où le restaurant n'est pas encore (ordre de priorité). */
  missingMain: readonly { code: string; label: string; url: string }[];
}
export interface WeeklyTask {
  code: string;
  label: string;
  detail?: string;
  href: string;
  external?: boolean;
}

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("fr-FR");

/** Semaine ISO d'un jour « AAAA-MM-JJ » : « 2026-W50 ». */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 3);
  const year = d.getUTCFullYear();
  const week = 1 + Math.floor((d.getTime() - Date.UTC(year, 0, 1, 12)) / 86_400_000 / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Mots de métier présents dans beaucoup de noms : seuls, ils ne désignent pas ce restaurant. */
const COMMON_WORDS = new Set(
  "restaurant resto bistrot bistro brasserie cafe cafeteria pizzeria pizza creperie auberge taverne trattoria osteria table maison cuisine comptoir cantine cave grill rotisserie boulangerie salon food burger sushi chez dans pour avec les des".split(
    " ",
  ),
);
/** Recherche sur le nom du restaurant (« lion d'argent paris ») : déjà gagnée, rien à faire. */
export function isBranded(keyword: string, name: string, city: string | null = null): boolean {
  const k = ` ${normName(keyword)} `;
  const place = new Set(normName(city).split(" "));
  const own = normName(name)
    .split(" ")
    .filter((w) => w.length >= 4 && !COMMON_WORDS.has(w) && !place.has(w));
  // Nom fait seulement de mots courants (« Brasserie de Lyon ») : il faut le nom entier, sinon « brasserie lyon » serait perdue.
  return own.length ? own.some((w) => k.includes(` ${w} `)) : k.includes(` ${normName(name)} `);
}

const DAY_WORDS: Record<string, Day> = {
  lundi: "MONDAY",
  mardi: "TUESDAY",
  mercredi: "WEDNESDAY",
  jeudi: "THURSDAY",
  vendredi: "FRIDAY",
  samedi: "SATURDAY",
  dimanche: "SUNDAY",
};
const DAY_FR: Record<Day, string> = {
  MONDAY: "lundi",
  TUESDAY: "mardi",
  WEDNESDAY: "mercredi",
  THURSDAY: "jeudi",
  FRIDAY: "vendredi",
  SATURDAY: "samedi",
  SUNDAY: "dimanche",
};
/** Thèmes qu'un client cherche et qu'une actualité Google ou la description peuvent montrer. */
export const THEMES = [
  "brunch",
  "terrasse",
  "privatisation",
  "groupe",
  "vegan",
  "végétarien",
  "sans gluten",
  "happy hour",
  "petit déjeuner",
  "à emporter",
  "livraison",
  "menu du jour",
  "anniversaire",
  "match",
] as const;

const THEME_RES = THEMES.map((t) => ({ t, re: new RegExp(` ${plain(t).split(" ").join("s? ")}s? `) }));
/** Thème d'une recherche (accents, tirets et pluriels indifférents : « terrasses », « petit-déjeuner »). */
export const themeOf = (keyword: string) => {
  const k = ` ${plain(keyword).replace(/[^a-z0-9]+/g, " ")} `;
  return THEME_RES.find((x) => x.re.test(k))?.t ?? null;
};

/** Tâches de la semaine, les plus utiles d'abord (7 au plus). */
export function weeklyTasks(i: WeeklyInput): WeeklyTask[] {
  const out: WeeklyTask[] = [];
  const desc = ` ${plain(i.description ?? "")} `.replace(/[^a-z0-9]+/g, " ");
  const generic = i.keywords.filter((k) => !isBranded(k.keyword, i.name, i.city));
  // 1. Recherches fréquentes absentes de la description (2 au plus).
  for (const k of generic
    .filter(
      (x) =>
        !desc.includes(
          ` ${plain(x.keyword)
            .replace(/[^a-z0-9]+/g, " ")
            .trim()} `,
        ),
    )
    .slice(0, 2)) {
    out.push({
      code: `desc:${plain(k.keyword)}`,
      label: `Ajouter « ${k.keyword} » à la description`,
      detail:
        k.count != null
          ? `${k.count} recherches en un mois`
          : k.below != null
            ? `moins de ${k.below} recherches`
            : undefined,
      href: "/referencement#fiche",
    });
  }
  // 2. Un jour cherché alors que la fiche dit « fermé ».
  for (const k of generic) {
    const word = Object.keys(DAY_WORDS).find((w) => ` ${plain(k.keyword)} `.includes(` ${w} `));
    const day = word ? DAY_WORDS[word]! : null;
    if (day && i.hours && DAYS.some((d) => i.hours![d].length) && i.hours[day].length === 0) {
      out.push({
        code: `jour:${day}`,
        label: `« ${k.keyword} » : fermé le ${DAY_FR[day]} sur votre fiche`,
        detail: "Ouvert ? Corrigez les horaires.",
        href: "/referencement#fiche",
      });
      break;
    }
  }
  // 3. Une actualité Google par semaine, sur le thème le plus cherché.
  if (i.googlePostsLast7Days === 0) {
    const theme = generic.map((k) => themeOf(k.keyword)).find(Boolean);
    out.push({
      code: "post",
      label: theme ? `Publier une actualité Google « ${theme} »` : "Publier une actualité Google",
      detail: "Une par semaine garde la fiche active.",
      href: "/reputation/actualites",
    });
  }
  if (i.unrepliedReviews > 0)
    out.push({ code: "avis", label: `Répondre à ${i.unrepliedReviews} avis`, href: "/reputation" });
  if (i.mismatchSites > 0)
    out.push({
      code: "coherence",
      label: `Corriger ${i.mismatchSites} fiche${i.mismatchSites > 1 ? "s" : ""}`,
      detail: "Même nom, adresse et horaires partout.",
      href: "#coherence",
    });
  if (!i.publicPage) out.push({ code: "page", label: "Mettre en ligne la page du restaurant", href: "#page" });
  const m = i.missingMain[0];
  if (m) out.push({ code: `site:${m.code}`, label: `S'inscrire sur ${m.label}`, href: m.url, external: true });
  return out.slice(0, 7);
}
