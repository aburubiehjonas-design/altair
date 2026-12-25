/**
 * Caractères absents des polices standard des PDF (jeu WinAnsi : alphabet d'Europe de l'Ouest).
 * Avant la v0.807, « Łukasz », « Yiğit » ou « Nguyễn » sortaient « ?ukasz », « Yi?it » et « Nguy?n » sur les contrats, plannings
 * et bons de commande. La lettre de base remplace désormais la lettre accentuée ; seul un autre alphabet reste en « ? ».
 */
const LETTERS: Record<string, string> = {
  Ł: "L",
  ł: "l",
  ı: "i",
  Đ: "D",
  đ: "d",
  Ħ: "H",
  ħ: "h",
  Ŧ: "T",
  ŧ: "t",
  Ə: "E",
  ə: "e",
  Ŋ: "N",
  ŋ: "n",
  ẞ: "SS",
  "≤": "<=",
  "≥": ">=",
  "→": "->",
  "←": "<-",
  "−": "-",
  "‑": "-",
  "✓": "x",
  "✔": "x",
};

/** Remplaçant d'un caractère que la police n'a pas : lettre de base, équivalent simple, rien pour un émoji, « ? » sinon. */
export function pdfFallback(c: string, charset: ReadonlySet<number>): string {
  const direct = LETTERS[c];
  if (direct) return direct;
  const base = c.normalize("NFD").replace(/\p{M}/gu, "");
  const mapped = LETTERS[base] ?? base;
  if (mapped !== c && mapped && [...mapped].every((x) => charset.has(x.codePointAt(0)!))) return mapped;
  // Émojis, signes de composition et caractères invisibles : retirés plutôt que remplacés par un « ? » incompréhensible.
  if (/^[\p{Extended_Pictographic}\p{M}\p{Cf}\p{Emoji_Modifier}\p{Regional_Indicator}]$/u.test(c)) return "";
  if (/^\s$/u.test(c)) return " ";
  return "?";
}

/** Texte d'une ligne écrit avec les seuls caractères de la police. */
export const pdfText = (t: string, charset: ReadonlySet<number>) =>
  [...pdfCompose(t)].map((c) => (charset.has(c.codePointAt(0)!) ? c : pdfFallback(c, charset))).join("");

/** Accents composés (« e » + accent, noms copiés depuis un Mac) réunis en une seule lettre, que la police connaît. */
export const pdfCompose = (t: string) => t.normalize("NFC");

/** Jeu WinAnsi des polices standard, connu sans charger pdf-lib (écrans). Comparé à celui de pdf-lib par un test. */
export const WINANSI: ReadonlySet<number> = new Set([
  ...Array.from({ length: 95 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 96 }, (_, i) => 0xa0 + i),
  ...[..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((c) => c.codePointAt(0)!),
]);

/** Écritures que les polices du serveur savent tracer (`FILES` de `pdf-scripts.ts`), ponctuation chinoise et trait long japonais compris. */
const POLICES_DU_SERVEUR =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\u3000-\u30ff\uff00-\uffef]/u;

/** Lettres d'un autre alphabet (bengali, tamoul, hindi…) qui s'imprimeraient « ? » ; "" si tout s'imprime. */
export function lettresIllisibles(t: string): string {
  let out = "";
  let vue = false;
  for (const c of pdfCompose(t)) {
    // Une voyelle ou un signe accroché suit le sort de sa lettre : le mot montré reste entier.
    vue =
      (vue && /\p{M}/u.test(c)) ||
      (c !== "?" && !WINANSI.has(c.codePointAt(0)!) && !POLICES_DU_SERVEUR.test(c) && pdfFallback(c, WINANSI) === "?");
    if (vue) out += c;
  }
  return out;
}
