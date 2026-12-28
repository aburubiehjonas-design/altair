import { isPlacePhoto, type PostFacts } from "@/lib/google-posts/rules";
import { mentionsSubject, repeatKey } from "@/lib/social/insights";

/**
 * Sujets que l'équipe a déjà traités de sa main (C04-365, C04-366) : ALTAIR ne reprend pas le lendemain la fête, le plat ou
 * l'avis que le restaurant vient de publier lui-même. Mêmes règles pour les idées et pour les publications automatiques.
 */
export const HAND_SOURCES = ["manuel", "campagne"] as const;

/** Autres façons d'écrire un moment de l'année, déjà passées par `repeatKey`. « été » seul est aussi un verbe. */
const MOMENT_WORDS: Record<string, readonly string[]> = {
  epiphanie: ["epiphanie", "galette des rois"],
  "saint-valentin": ["saint valentin", "st valentin"],
  "fete-des-meres": ["fete des meres", "fete des mamans"],
  "fete-des-peres": ["fete des peres", "fete des papas"],
  ete: ["l ete", "cet ete"],
  rentree: ["rentree"],
  beaujolais: ["beaujolais"],
  fetes: ["fetes de fin d annee", "repas de fin d annee"],
  "nouvel-an": ["nouvel an", "saint sylvestre", "st sylvestre", "reveillon du 31"],
};

/** Un texte parle-t-il de ce moment de l'année ? */
export function mentionsMoment(caption: string, moment: { code: string; label: string }): boolean {
  const words = MOMENT_WORDS[moment.code.replace(/-\d{4}$/, "")];
  if (!words) return mentionsSubject(caption, moment.label);
  const text = ` ${repeatKey(caption)} `;
  return words.some((w) => text.includes(` ${w} `));
}

/** Un texte cite-t-il cet avis ? Le début suffit : la citation est coupée à des longueurs différentes. */
export function quotesReview(caption: string, excerpt: string): boolean {
  const words = repeatKey(excerpt).split(" ").slice(0, 8);
  return words.length >= 3 && ` ${repeatKey(caption)} `.includes(` ${words.join(" ")} `);
}

/** Un texte parle-t-il du plat de cette photo ? Une photo du lieu (« Terrasse ») n'a pas de sujet à répéter. */
export const tellsPhoto = (texts: readonly string[], subject: string | null) =>
  !!subject && !isPlacePhoto(subject) && texts.some((t) => mentionsSubject(t, subject));

/** Moment de l'année ou avis déjà publié à la main : ce fait est laissé de côté. */
export const toldByHand = (texts: readonly string[], f: PostFacts) =>
  f.source === "saison"
    ? texts.some((t) => mentionsMoment(t, f.moment))
    : f.source === "avis" && texts.some((t) => quotesReview(t, f.excerpt));
