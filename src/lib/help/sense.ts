import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Sens des mots pour la recherche de l'aide (ADR-450) : « grippe » est proche de « malade », « plombier » de « réparateur ».
 * Un fichier de 2 Mo lu une fois, aucun service extérieur, aucune IA payante. Fabriqué par `scripts/aide-vecteurs.py`.
 * Sans ce fichier, la recherche continue avec les mots seuls.
 */
type Table = {
  ids: Map<string, number>;
  rows: Uint16Array;
  weights: Uint8Array;
  dims: number;
  vectors: Int8Array;
  norms: Float64Array;
};

let table: Table | null | undefined;
function load(): Table | null {
  if (table !== undefined) return table;
  try {
    const file = readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), "data", "aide-mots.bin"));
    const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    const [words, rows, dims, text] = new Uint32Array(data, 0, 4) as unknown as [number, number, number, number];
    const list = new TextDecoder()
      .decode(new Uint8Array(data, 16, text))
      .trimEnd()
      .split("\n");
    const at = 16 + text;
    table = {
      ids: new Map(list.map((w, i) => [w, i])),
      rows: new Uint16Array(data, at, words),
      weights: new Uint8Array(data, at + 2 * words, words),
      dims,
      vectors: new Int8Array(data, at + 3 * words, rows * dims),
      norms: new Float64Array(rows),
    };
  } catch (e) {
    console.error("[aide] sens des mots illisible, recherche par les mots seuls", e);
    table = null;
  }
  return table;
}

/** Un mot du dictionnaire : écrit correctement, il n'est pas corrigé. */
export const isWord = (w: string) => load()?.ids.has(w) ?? false;

/** Ressemblance de deux mots, de 0 (sans rapport) à 1 (le même). En dessous de 0,2, c'est du bruit. */
const FLOOR = 0.2;
/** Longueur au carré d'une ligne, gardée après le premier calcul. */
const norm = (t: Table, row: number): number => {
  if (!t.norms[row]) {
    let sum = 0;
    for (const v of t.vectors.subarray(row * t.dims, (row + 1) * t.dims)) sum += v * v;
    t.norms[row] = sum;
  }
  return t.norms[row]!;
};
function alike(t: Table, a: string, b: string): number {
  if (a === b) return 1;
  const i = t.ids.get(a);
  const j = t.ids.get(b);
  if (i === undefined || j === undefined) return 0;
  const x = t.rows[i]! * t.dims;
  const y = t.rows[j]! * t.dims;
  let dot = 0;
  for (let k = 0; k < t.dims; k++) dot += t.vectors[x + k]! * t.vectors[y + k]!;
  return Math.max(0, (dot / Math.sqrt(norm(t, t.rows[i]!) * norm(t, t.rows[j]!)) - FLOOR) / (1 - FLOOR));
}

/** Un mot très courant (« prendre ») dit moins de choses qu'un mot rare (« grippe »). */
const weight = (t: Table, w: string) => {
  const i = t.ids.get(w);
  return i === undefined ? 1 : t.weights[i]! / 255;
};

/** Mots d'une phrase, avec leur poids. Préparés une seule fois par guide. */
type Phrase = { words: string[]; ids: number[]; weights: number[]; total: number };
/** Numéro de chaque mot des guides : la comparaison lit un tableau, au lieu de chercher le mot des milliers de fois. */
const NUMBERS = new Map<string, number>();
const numberOf = (w: string) => {
  const n = NUMBERS.get(w) ?? NUMBERS.size;
  NUMBERS.set(w, n);
  return n;
};
const READY = new WeakMap<object, Phrase[]>();
const ready = (t: Table, phrases: readonly (readonly string[])[]): Phrase[] => {
  let l = READY.get(phrases);
  if (!l) {
    l = phrases.map((words) => {
      const weights = words.map((w) => weight(t, w));
      return { words: [...words], ids: words.map(numberOf), weights, total: weights.reduce((n, w) => n + w, 0) };
    });
    READY.set(phrases, l);
  }
  return l;
};

/**
 * Pour chaque groupe de phrases (un guide), la ressemblance de sa phrase la plus proche de la question. `null` sans le
 * fichier, ou si aucun mot de la question n'est connu.
 */
export function senseOf(question: readonly string[], groups: readonly (readonly (readonly string[])[])[]) {
  const t = load();
  if (!t) return null;
  const lists = groups.map((g) => ready(t, g));
  const unique = [...new Set(question)];
  const strange = unique.filter((w) => !t.ids.has(w));
  const asked = unique.filter(
    (w) => !strange.includes(w) || lists.some((l) => l.some((phrase) => phrase.words.includes(w))),
  );
  if (!asked.length) return null;
  const weights = asked.map((a) => weight(t, a));
  const all = weights.reduce((n, w) => n + w, 0);
  /** Pour un mot des guides : sa ressemblance avec chaque mot de la question, puis la meilleure. */
  const close: number[][] = new Array(NUMBERS.size);
  const compare = (id: number, w: string) => {
    const s = asked.map((a) => alike(t, a, w));
    s.push(Math.max(...s));
    return (close[id] = s);
  };
  const mine = new Float64Array(asked.length);
  return lists.map((phrases) => {
    let best = 0;
    for (const { words, ids, weights: own, total } of phrases) {
      mine.fill(0);
      let sum = 0;
      for (let k = 0; k < words.length; k++) {
        const s = close[ids[k]!] ?? compare(ids[k]!, words[k]!);
        // Sans rapport avec la question : rien à ajouter, c'est le cas de presque tous les mots.
        const top = s[asked.length]!;
        if (!top) continue;
        sum += own[k]! * top;
        for (let i = 0; i < asked.length; i++) if (s[i]! > mine[i]!) mine[i] = s[i]!;
      }
      if (!sum) continue;
      for (let i = 0; i < asked.length; i++) sum += mine[i]! * weights[i]!;
      const score = sum / (all + total);
      if (score > best) best = score;
    }
    return best;
  });
}
