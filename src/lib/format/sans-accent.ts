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

/**
 * Ce qui est tapé dans une recherche est comparé à chaque ligne de la liste : au-delà, le texte vient d'une adresse fabriquée et
 * occupait le serveur plusieurs secondes (C13-213). Aucun nom de produit, de personne ou de fichier n'est plus long.
 */
export const RECHERCHE_MAX = 200;

/** `texte` contient ce qui est tapé, accents et majuscules ignorés. */
export const trouve = (texte: string | null | undefined, tape: string): boolean =>
  sansAccent(texte ?? "").includes(sansAccent(tape.trim().slice(0, RECHERCHE_MAX)));

/** Mot sans son « s » ou son « x » final, dès cinq lettres (« tomates » → « tomate »). */
export const motSingulier = (mot: string): string => (/^\p{L}{4,}[sx]$/iu.test(mot) ? mot.slice(0, -1) : mot);

/** Mots tapés tels quels, sans doublon, huit au plus. */
export const motsTapes = (tape: string): string[] =>
  [
    ...new Set(
      tape
        .trim()
        .slice(0, RECHERCHE_MAX)
        .replace(/(\p{L})-(?=\p{L})/gu, "$1 ")
        .split(/\s+/)
        .filter(Boolean),
    ),
  ].slice(0, 8);

/**
 * Mots tapés, sans doublon, huit au plus. Un trait d'union entre deux lettres sépare (« jean-pierre » trouve « Jean Pierre »), pas
 * dans un numéro (« BC-2026-0012 »). Le « s » ou le « x » final d'un mot d'au moins cinq lettres est retiré : « tomates » trouve
 * « Tomate cerise » et, comme on cherche un morceau de mot, toujours « Tomates pelées ».
 */
export const motsCherches = (tape: string): string[] => [...new Set(motsTapes(tape).map(motSingulier))];

/** Un pluriel tapé, en expression régulière : tel quel, ou au singulier en fin de mot (« poires » trouve « Poire », pas « Poireau »). */
export const finDeMot = (pluriel: string): string => {
  const mot = sansAccent(pluriel);
  return `${mot.slice(0, -1)}(${mot.slice(-1)}|[^a-z]|$)`;
};

/** Un mot tapé est dans `texte` ; un pluriel est un mot fini (« congés » ne trouve pas « Congélateur »). */
const trouveMot = (texte: string | null | undefined, mot: string): boolean =>
  motSingulier(mot) === mot ? trouve(texte, mot) : new RegExp(finDeMot(mot)).test(sansAccent(texte ?? ""));

/** Chiffres d'un numéro de téléphone tapé, sans le début national (« 06 12 », « +33 6 12 », « +33 (0)6 12 ») ; vide pour un autre texte. */
export const chiffresTelephone = (tape: string): string => {
  // « 01/23/45/67/89 » : la barre n'est acceptée que pour un numéro entier, « 23/12 » reste une date.
  if (!/^[\d\s.+()-]+$/.test(tape.trim()) && !/^0\d(?:\/\d{2}){4}$/.test(tape.trim())) return "";
  const n = tape.replace(/\D/g, "").replace(/^0033/, "33").replace(/^330/, "33").replace(/^0/, "");
  return /^33[1-9]/.test(n) && /^\s*(\+|00)/.test(tape) ? n.slice(2) : n;
};

/** Chaque mot tapé est dans `texte`, dans n'importe quel ordre (« essai mael » trouve « Maël Essai »). */
export const trouveMots = (texte: string | null | undefined, tape: string): boolean =>
  motsTapes(tape).every((m) => trouveMot(texte, m));

/** Morceau de nom de fichier : lettres simples, chiffres et tirets (« Łukasz Lefèvre » → « lukasz-lefevre »), `repli` si rien ne reste. */
export const nomFichier = (v: string, repli = "salarie"): string =>
  sansAccent(v)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || repli;

/**
 * Clé d'un nom, pour reconnaître le même produit ou le même fournisseur aux accents, majuscules et signes près. Les lettres de tous
 * les alphabets restent : sans elles, « 豆腐 » et « 面条 » donnaient la même clé vide, et l'un prenait le prix de l'autre.
 */
export const cleNom = (v: string): string =>
  sansAccent(v)
    .replace(/[^\p{L}\p{M}\p{Nd}%]+/gu, " ")
    .trim();

/** Lettres d'un autre alphabet (chinois, arabe, cyrillique…) : le contrat et la déclaration d'embauche ne les acceptent pas. */
export const horsAlphabetLatin = (v: string): boolean => /(?!\p{Script=Latin})\p{L}/u.test(v);
