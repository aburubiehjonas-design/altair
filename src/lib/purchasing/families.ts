/**
 * Familles de produits sans doublon (v0.259, demande du porteur du 07/12/2026 : « un menu avec les familles déjà proposées
 * pour éviter d'en ajouter d'autres avec des fautes d'orthographe ou doublons »). Une famille saisie qui ressemble à une
 * famille existante (casse, accents, pluriel, une ou deux lettres de différence) est ramenée à celle-ci.
 */
const norm = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/(s|x)$/, ""))
    .join(" ");

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Famille existante équivalente à la saisie, sinon null. Une faute de frappe n'est corrigée que si la première lettre est
 * la même (v0.371) : « Poissons » et « Boissons » ne diffèrent que d'une lettre mais sont deux familles différentes.
 */
export function similarFamily(input: string, existing: Iterable<string | null | undefined>): string | null {
  const n = norm(input);
  if (!n) return null;
  let best: { f: string; d: number } | null = null;
  for (const f of existing) {
    if (!f) continue;
    const m = norm(f);
    if (m === n) return f;
    const d = n.length >= 5 && m.length >= 5 && n[0] === m[0] ? distance(n, m) : 3;
    if (d <= (n.length >= 8 ? 2 : 1) && (!best || d < best.d)) best = { f, d };
  }
  return best?.f ?? null;
}

/** Famille à enregistrer : la famille existante équivalente si elle existe, sinon la saisie nettoyée (majuscule initiale). */
export function resolveFamily(
  input: string | null | undefined,
  existing: Iterable<string | null | undefined>,
): string | null {
  const v = (input ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!v) return null;
  return similarFamily(v, existing) ?? v.charAt(0).toLocaleUpperCase("fr") + v.slice(1);
}
