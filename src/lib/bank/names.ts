/**
 * Un libellé de banque nomme-t-il ce fournisseur ou cette facture ? Même règle pour les relevés importés et pour les
 * transactions lues dans Pennylane (C19-321) : c'est ce qui rend un rapprochement « sûr » et marque une facture payée.
 */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const LEGAL = new Set("sas sasu sarl eurl snc sci les des the aux par sur chez facture".split(" "));
/** Mots trop courants pour désigner un fournisseur : « LOYER PARIS » n'est pas « Primeurs de Paris ». */
const COMMON = new Set(
  (
    "france paris groupe group societe maison service services distribution restaurant restaurants restauration " +
    "alimentaire alimentation commerce commercial international europe produits produit frais bar cafe ets " +
    "etablissements virement prelevement prlv sepa carte vir paiement " +
    // Métiers (CA19-245) : « BOUCHERIE DU PARC » n'est pas « Boucherie Dupont ».
    "boucherie boucheries boulangerie poissonnerie fromagerie charcuterie patisserie epicerie traiteur primeur primeurs " +
    "cave caves brasserie grossiste imprimerie garage pharmacie tabac halle halles marche fils freres"
  ).split(" "),
);

const ANNOUNCED = /(?:^|[^a-z])(?:facture|fact|fac|fa|no|n|num|numero|n°|#)[ .:]{0,3}$/;
/** « CB 1234 » : les derniers chiffres d'une carte, pas une facture (CA19-246). */
const CARD = /(?:^|[^a-z])(?:cb|carte)[ .:*x]{0,6}$/;
/** Le libellé paie un salarié : « SALAIRE MARTIN DUPONT » n'est pas « Boucherie Martin » (CA19-245). */
const WAGES = /(?:^|[^a-z])(?:salaires?|paie|acompte)(?![a-z])/;
/** Codes que les banques collent au nom : « PRLVMETRO ». */
const STUCK = /(?:^|[^a-z])(?:prlv|prelevement|prel|vir|virement|virt|cb|sepa|carte|cheque|chq)$/;

const isLetter = (c: string | undefined) => c !== undefined && /[a-z]/.test(c);
const isDigit = (c: string | undefined) => c !== undefined && /[0-9]/.test(c);
const isWordChar = (c: string | undefined) => c !== undefined && /[a-z0-9]/.test(c);

/**
 * Le mot commence un mot du libellé, ou suit un code de banque collé (« Halles » n'est pas dans « CHALLES »). Moins de
 * 5 lettres : le mot entier (« Bio » n'est pas dans « BIOCOOP »).
 */
function hasWord(label: string, word: string): boolean {
  for (let i = label.indexOf(word); i >= 0; i = label.indexOf(word, i + 1)) {
    if (word.length < 5 && isLetter(label[i + word.length])) continue;
    if (!isLetter(label[i - 1]) || (word.length >= 5 && STUCK.test(label.slice(Math.max(0, i - 14), i)))) return true;
  }
  return false;
}

export function namesParty(label: string | null, party: string | null): boolean {
  const l = fold(label ?? "");
  if (WAGES.test(l)) return false;
  const words = fold(party ?? "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !LEGAL.has(w));
  const own = words.filter((w) => !COMMON.has(w));
  if (own.length) return own.some((w) => hasWord(l, w));
  // Nom fait seulement de mots courants (« Paris Distribution ») : tous doivent y être, deux au moins.
  return words.length >= 2 && words.every((w) => hasWord(l, w));
}

/** Pris dans un nombre plus long : « 2026-12 » dans « 2026-12-15 » est une date (CA19-246). */
const insideLonger = (l: string, from: number, to: number) =>
  isWordChar(l[from - 1]) ||
  isWordChar(l[to]) ||
  (/[-/.]/.test(l[to] ?? "") && isDigit(l[to - 1]) && isDigit(l[to + 1])) ||
  (/[-/.]/.test(l[from - 1] ?? "") && isDigit(l[from]) && isDigit(l[from - 2]));

/**
 * Numéro de facture entier dans le libellé : la facture « 12 » n'est pas dans « CB 1234 » (C19-064). Un numéro de moins de
 * 4 chiffres doit être annoncé (« FACT 12 », « N° 12 ») : seul, c'est souvent une date ou un numéro de carte (C19-321).
 * Un numéro avec des lettres se lit aussi sans ses tirets : « FA 2026 0012 » dit « FA-2026-0012 » (CA19-247).
 */
export function quotesNumber(label: string | null, number: string | null): boolean {
  const l = fold(label ?? ""),
    n = fold(number ?? "").trim();
  if (!n) return false;
  const digits = /^\d+$/.test(n);
  for (let i = l.indexOf(n); i >= 0; i = l.indexOf(n, i + 1)) {
    if (insideLonger(l, i, i + n.length)) continue;
    const before = l.slice(Math.max(0, i - 14), i);
    if (!digits || (n.length >= 4 ? !CARD.test(before) : ANNOUNCED.test(before))) return true;
  }
  const bare = n.replace(/[^a-z0-9]/g, "");
  if (bare.length < 5 || !/[a-z]/.test(bare)) return false;
  const at = [...l].flatMap((c, i) => (isWordChar(c) ? [i] : []));
  const text = at.map((i) => l[i]).join("");
  for (let i = text.indexOf(bare); i >= 0; i = text.indexOf(bare, i + 1))
    if (!insideLonger(l, at[i]!, at[i + bare.length - 1]! + 1)) return true;
  return false;
}
