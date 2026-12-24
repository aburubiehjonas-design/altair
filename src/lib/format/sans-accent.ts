/** Lettres qui ne se décomposent pas en « lettre + accent » : polonais, turc, vietnamien, scandinave, allemand. */
const LETTRES: Record<string, string> = {
  œ: "oe",
  æ: "ae",
  ß: "ss",
  ł: "l",
  đ: "d",
  ð: "d",
  ø: "o",
  ı: "i",
  ħ: "h",
  ŧ: "t",
  ŋ: "n",
  ə: "e",
  þ: "th",
};

/** Texte sans accents ni majuscules, pour comparer ce qui est tapé (« creme » et « Crème », « boeuf » et « Bœuf », « lukasz » et « Łukasz »). */
export const sansAccent = (v: string): string =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/[œæßłđðøıħŧŋəþ]/g, (c) => LETTRES[c]!);

/** `texte` contient ce qui est tapé, accents et majuscules ignorés. */
export const trouve = (texte: string | null | undefined, tape: string): boolean =>
  sansAccent(texte ?? "").includes(sansAccent(tape.trim()));

/** Mots tapés, sans doublon, huit au plus. */
export const motsCherches = (tape: string): string[] =>
  [...new Set(tape.trim().split(/\s+/).filter(Boolean))].slice(0, 8);

/** Chaque mot tapé est dans `texte`, dans n'importe quel ordre (« essai mael » trouve « Maël Essai »). */
export const trouveMots = (texte: string | null | undefined, tape: string): boolean =>
  motsCherches(tape).every((m) => trouve(texte, m));

/** Morceau de nom de fichier : lettres simples, chiffres et tirets (« Łukasz Lefèvre » → « lukasz-lefevre »), `repli` si rien ne reste. */
export const nomFichier = (v: string, repli = "salarie"): string =>
  sansAccent(v)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || repli;

/** Lettres d'un autre alphabet (chinois, arabe, cyrillique…) : la police des PDF les écrit « ? ». */
export const horsAlphabetLatin = (v: string): boolean => /(?!\p{Script=Latin})\p{L}/u.test(v);
