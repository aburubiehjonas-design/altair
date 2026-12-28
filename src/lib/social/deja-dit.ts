import { isPlacePhoto, type PostFacts } from "@/lib/google-posts/rules";
import { mentionsSubject, repeatKey, spokenText } from "@/lib/social/insights";

/**
 * Sujets que l'équipe a déjà traités de sa main (C04-365, C04-366) : ALTAIR ne reprend pas le lendemain la fête, le plat ou
 * l'avis que le restaurant vient de publier lui-même. Mêmes règles pour les idées et pour les publications automatiques.
 */
export const HAND_SOURCES = ["manuel", "campagne"] as const;

/** Autres façons d'écrire un moment de l'année, déjà passées par `repeatKey`. « été » seul est aussi un verbe. */
const MOMENT_WORDS: Record<string, readonly string[]> = {
  epiphanie: ["epiphanie", "galette des rois"],
  chandeleur: ["chandeleur"],
  paques: ["paques"],
  "fete-musique": ["fete de la musique"],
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
export const mentionsMoment = (caption: string, code: string) => momentIn(spokenText(caption), code);

/** Même question, sur un texte déjà préparé par `spokenText` (C10-142). */
export function momentIn(text: string, code: string): boolean {
  const name = code.replace(/-\d{4}$/, "");
  const words = Object.hasOwn(MOMENT_WORDS, name) ? MOMENT_WORDS[name]! : [];
  return words.some((w) => text.includes(` ${w} `));
}

/** Un texte cite-t-il cet avis ? Le début suffit : la citation est coupée à des longueurs différentes. */
export const quotesReview = (caption: string, excerpt: string) => reviewIn(spokenText(caption), excerpt);

/** Même question, sur un texte déjà préparé par `spokenText` (C10-142). */
export function reviewIn(text: string, excerpt: string): boolean {
  const words = repeatKey(excerpt).split(" ").slice(0, 8);
  return words.length >= 3 && text.includes(` ${words.join(" ")} `);
}

/** Un texte parle-t-il du plat de cette photo ? Une photo du lieu (« Terrasse ») n'a pas de sujet à répéter. */
export const tellsPhoto = (texts: readonly string[], subject: string | null) =>
  !!subject && !isPlacePhoto(subject) && texts.some((t) => mentionsSubject(t, subject));

/** Moment de l'année ou avis déjà publié à la main : ce fait est laissé de côté. */
export const toldByHand = (texts: readonly string[], f: PostFacts) =>
  f.source === "saison"
    ? texts.some((t) => mentionsMoment(t, f.moment.code))
    : f.source === "avis" && texts.some((t) => quotesReview(t, f.excerpt));

/** Raison donnée quand l'équipe en a parlé entre la préparation et l'envoi (C04-369). */
export const ALREADY_TOLD = "Vous en parlez déjà vous-même dans une autre publication : relisez avant de publier.";

/** Mots d'une fermeture ou d'une réouverture, passés par `repeatKey`. « Fermé » se lit à son accent : « œufs de la ferme » n'en est pas une. */
const CLOSURE = / (fermons|fermetures?|fermer(ons|a)|on ferme|conges|en vacances|reouv[a-z]+|rouvr[a-z]+) /;
/**
 * « On n'est pas fermés le 1er mai », « sans fermeture cet été » : le texte dit le contraire, et l'alerte sert justement là
 * (CA04-15). Ces mots sont ôtés avant la recherche : « pas fermés lundi, mais fermés mardi » annonce toujours une fermeture.
 */
const NOT_CLOSED =
  /(^|[^\p{L}])(ne (fermons|fermerons|fermera|ferme) (pas|jamais|plus)|(pas|jamais|plus|ni|sans|aucune?)( (du tout|exceptionnellement|de|en|la|le|les|d'autres?|une?))* (fermée?s?|fermeture|fermetures|fermer|congés|vacances))(?!\p{L})/giu;
/** Le texte annonce lui-même une fermeture ou une réouverture : le dire un jour fermé est normal (C04-370). */
export const announcesClosure = (text: string): boolean => {
  const said = text.normalize("NFC").replace(NOT_CLOSED, " ");
  return /fermé/i.test(said) || CLOSURE.test(` ${repeatKey(said)} `);
};
