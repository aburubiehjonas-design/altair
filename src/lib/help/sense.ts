import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Sens des mots pour la recherche de l'aide (ADR-450) : « grippe » est proche de « malade », « plombier » de « réparateur ».
 * Un fichier de 2 Mo lu une fois, aucun service extérieur, aucune IA payante. Fabriqué par `scripts/aide-vecteurs.py`.
 * Sans ce fichier, la recherche continue avec les mots seuls.
 */
type Table = { ids: Map<string, number>; rows: Uint16Array; weights: Uint8Array; dims: number; vectors: Int8Array };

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
/** Longueur du vecteur d'un mot. */
const sizeOf = (t: Table, at: number) => {
  let n = 0;
  for (let k = 0; k < t.dims; k++) n += t.vectors[at + k]! ** 2;
  return n;
};

/** Un mot très courant (« prendre ») dit moins de choses qu'un mot rare (« grippe »). */
const weight = (t: Table, w: string) => {
  const i = t.ids.get(w);
  return i === undefined ? 1 : t.weights[i]! / 255;
};

/** Chaque mot des guides a un numéro : comparer des nombres est bien plus rapide que chercher du texte (tour 46). */
const NUMBERS = new Map<string, number>();
/** Par numéro : où commence le vecteur du mot (-1 : mot inconnu du dictionnaire), et sa longueur. */
const PLACES: number[] = [];
const SIZES: number[] = [];
const numberOf = (t: Table, w: string) => {
  let n = NUMBERS.get(w);
  if (n === undefined) {
    NUMBERS.set(w, (n = PLACES.length));
    const i = t.ids.get(w);
    const at = i === undefined ? -1 : t.rows[i]! * t.dims;
    PLACES.push(at);
    SIZES.push(at < 0 ? 0 : sizeOf(t, at));
  }
  return n;
};

/** Phrases d'un guide mises bout à bout : `starts` dit où chacune commence. Préparées une seule fois. */
type Phrases = { words: Int32Array; weights: Float64Array; starts: number[]; totals: number[]; all: Set<string> };
const READY = new WeakMap<object, Phrases>();
const ready = (t: Table, phrases: readonly (readonly string[])[]): Phrases => {
  let l = READY.get(phrases);
  if (!l) {
    const flat = phrases.flat();
    const starts = [0];
    for (const p of phrases) starts.push(starts.at(-1)! + p.length);
    l = {
      words: Int32Array.from(flat, (w) => numberOf(t, w)),
      weights: Float64Array.from(flat, (w) => weight(t, w)),
      starts,
      totals: phrases.map((p) => p.reduce((n, w) => n + weight(t, w), 0)),
      all: new Set(flat),
    };
    READY.set(phrases, l);
  }
  return l;
};

/**
 * Un mot de la question comparé à tous les mots des guides. Les derniers sont gardés : une question se tape lettre à
 * lettre, et « facture » ou « salarié » reviennent dans presque toutes.
 */
const NEARNESS = new Map<string, Float64Array>();
const KEPT = 200;
function nearnessOf(t: Table, w: string): Float64Array {
  let l = NEARNESS.get(w);
  if (l?.length !== PLACES.length) {
    l = new Float64Array(PLACES.length);
    const i = t.ids.get(w);
    if (i !== undefined) {
      const x = t.rows[i]! * t.dims;
      const size = sizeOf(t, x);
      for (let j = 0; j < l.length; j++) {
        const y = PLACES[j]!;
        if (y < 0) continue;
        let dot = 0;
        for (let k = 0; k < t.dims; k++) dot += t.vectors[x + k]! * t.vectors[y + k]!;
        l[j] = Math.max(0, (dot / Math.sqrt(size * SIZES[j]!) - FLOOR) / (1 - FLOOR));
      }
    }
    const same = NUMBERS.get(w);
    if (same !== undefined) l[same] = 1;
    if (NEARNESS.size >= KEPT) NEARNESS.delete(NEARNESS.keys().next().value!);
    NEARNESS.set(w, l);
  }
  return l;
}

/**
 * Pour chaque groupe de phrases (un guide), la ressemblance de sa phrase la plus proche de la question. `null` sans le
 * fichier, ou si aucun mot de la question n'est connu.
 */
export function senseOf(question: readonly string[], groups: readonly (readonly (readonly string[])[])[]) {
  const t = load();
  if (!t) return null;
  const lists = groups.map((g) => ready(t, g));
  const asked = [...new Set(question)].filter((w) => t.ids.has(w) || lists.some((l) => l.all.has(w)));
  if (!asked.length) return null;
  const weights = asked.map((a) => weight(t, a));
  const all = weights.reduce((n, w) => n + w, 0);
  const near = asked.map((w) => nearnessOf(t, w));
  const n = asked.length;
  const mine = new Float64Array(n);
  return lists.map(({ words, weights: own, starts, totals }) => {
    let best = 0;
    for (let p = 0; p < totals.length; p++) {
      for (let i = 0; i < n; i++) mine[i] = 0;
      let sum = 0;
      for (let k = starts[p]!; k < starts[p + 1]!; k++) {
        const word = words[k]!;
        let top = 0;
        for (let i = 0; i < n; i++) {
          const x = near[i]![word]!;
          if (x > top) top = x;
          if (x > mine[i]!) mine[i] = x;
        }
        sum += own[k]! * top;
      }
      for (let i = 0; i < n; i++) sum += mine[i]! * weights[i]!;
      const score = sum / (all + totals[p]!);
      if (score > best) best = score;
    }
    return best;
  });
}
