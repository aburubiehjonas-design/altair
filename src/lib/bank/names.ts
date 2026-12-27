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
    "etablissements virement prelevement prlv sepa carte vir paiement"
  ).split(" "),
);

const ANNOUNCED = /(?:^|[^a-z])(?:facture|fact|fac|fa|no|num|numero|n°|#)[ .:]{0,3}$/;

const isLetter = (c: string | undefined) => c !== undefined && /[a-z]/.test(c);
const isWordChar = (c: string | undefined) => c !== undefined && /[a-z0-9]/.test(c);

/** Mot de 5 lettres ou plus : où qu'il soit (« PRLVMETRO »). Plus court : le mot entier (« Bio » n'est pas dans « BIOCOOP »). */
function hasWord(label: string, word: string): boolean {
  if (word.length >= 5) return label.includes(word);
  for (let i = label.indexOf(word); i >= 0; i = label.indexOf(word, i + 1))
    if (!isLetter(label[i - 1]) && !isLetter(label[i + word.length])) return true;
  return false;
}

export function namesParty(label: string | null, party: string | null): boolean {
  const l = fold(label ?? "");
  const words = fold(party ?? "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !LEGAL.has(w));
  const own = words.filter((w) => !COMMON.has(w));
  if (own.length) return own.some((w) => hasWord(l, w));
  // Nom fait seulement de mots courants (« Paris Distribution ») : tous doivent y être, deux au moins.
  return words.length >= 2 && words.every((w) => hasWord(l, w));
}

/**
 * Numéro de facture entier dans le libellé : la facture « 12 » n'est pas dans « CB 1234 » (C19-064). Un numéro de moins de
 * 4 chiffres doit être annoncé (« FACT 12 », « N° 12 ») : seul, c'est souvent une date ou un numéro de carte (C19-321).
 */
export function quotesNumber(label: string | null, number: string | null): boolean {
  const l = fold(label ?? ""),
    n = fold(number ?? "").trim();
  if (!n) return false;
  for (let i = l.indexOf(n); i >= 0; i = l.indexOf(n, i + 1))
    if (
      !isWordChar(l[i - 1]) &&
      !isWordChar(l[i + n.length]) &&
      (!/^\d{1,3}$/.test(n) || ANNOUNCED.test(l.slice(0, i)))
    )
      return true;
  return false;
}
