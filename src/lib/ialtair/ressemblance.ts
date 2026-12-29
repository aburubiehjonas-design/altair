/**
 * Compréhension par ressemblance (IA.LTAIR) : les mots des phrases connues de `phrases.ts` reçoivent un poids pour chaque
 * sujet, et le sujet le plus lourd l'emporte. Statistique locale sur des mots, sans service d'IA : les poids sont calculés
 * au premier appel (moins d'une demi-seconde), toujours dans le même ordre ; même question, même réponse.
 * Les nombres d'ici mesurent une ressemblance entre phrases, jamais une donnée financière.
 */
import type { IntentionId } from "./intentions";
import { sujetsDuMot } from "./lexique";
import { PHRASES } from "./phrases";
import { normaliser } from "./texte";

const ensemble = (mots: string) => new Set(mots.split(" "));
const VIDES = ensemble(
  "le la les l un une des du de d a au aux et en mon ma mes nos notre est ce que qu il on je c s y cette",
);
const JOURS = ensemble("lundi mardi mercredi jeudi vendredi samedi dimanche");
const MOIS = ensemble("janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre");
/** « Combien de pizzas » et « combien de burgers » sont la même question. */
const PRODUITS = ensemble(
  "beurre farine lait creme oeuf oeufs huile sucre sel poivre tomate tomates pomme pommes salade salades oignon oignons legume legumes fruit fruits viande viandes boeuf veau porc agneau poulet volaille magret canard jambon poisson poissons saumon thon cabillaud crevette crevettes fromage fromages mozzarella pain riz pates cafe cafes the vin vins biere bieres champagne soda coca eau pizza pizzas burger burgers steak frites entrecote tartare tartares blanquette risotto dessert desserts tarte tartes tiramisu glace glaces entree entrees plat plats boisson boissons cocktail cocktails bouteille bouteilles verre verres",
);
const PASSE =
  /(?<= |^)(?:(?:on|j|nous|t on) (?:a|ai|avons)(?! t on)|etait|avait|hier|derniere?s?|passee?|depuis)(?= |$)/;
const FUTUR = /(?<= |^)(?:va|vais|allons|vont|demain|prochaine?|sera|seront|devrait|venir)(?= |$)/;

/** Traits d'une phrase : mots, débuts de mots, paires de mots voisins, passé ou futur. */
function traits(texte: string): Set<string> {
  const f = new Set<string>();
  const mots = texte
    .split(" ")
    .map((m) => (JOURS.has(m) ? "JOUR" : MOIS.has(m) ? "MOIS" : /^\d/.test(m) ? "NOMBRE" : m));
  for (const m of mots) {
    if (PRODUITS.has(m)) f.add("PRODUIT");
    if (VIDES.has(m)) continue;
    f.add(m);
    f.add(`~${m.slice(0, 5)}`);
    // Un mot du métier jamais lu dans les phrases connues garde son sens grâce au lexique.
    for (const id of sujetsDuMot(m)) f.add(`~sujet:${id}`);
  }
  const suite = mots.map((m) => (PRODUITS.has(m) ? "PRODUIT" : m));
  for (let i = 1; i < suite.length; i++) f.add(`${suite[i - 1]}_${suite[i]}`);
  if (PASSE.test(texte)) f.add("PASSE");
  if (FUTUR.test(texte)) f.add("FUTUR");
  return f;
}

type Sujet = IntentionId | "rien";

const phrasesDe = (sujet: string, bloc: string) =>
  bloc
    .split("\n")
    .map((p) => normaliser(p))
    .filter(Boolean)
    .map((p) => [sujet as Sujet, p] as const);

export const phrasesConnues = (): (readonly [Sujet, string])[] =>
  Object.entries(PHRASES).flatMap(([sujet, bloc]) => phrasesDe(sujet, bloc));

interface Modele {
  sujets: Sujet[];
  /** Rang et rareté de chaque trait. */
  traits: Map<string, { rang: number; rarete: number }>;
  /** Un poids par trait et par sujet, à la suite. */
  poids: Float64Array;
  biais: Float64Array;
  /** Phrases connues, sans les petits mots ni les dates : la même question est reconnue tout de suite. */
  connues: Map<string, Sujet>;
}

const PASSES = 12;
const PAS = 5;

/** Une phrase en vecteur de longueur 1 ; les traits jamais vus sont ignorés. */
function vecteur(f: Iterable<string>, connus: Modele["traits"]): { rang: number; v: number }[] {
  const out: { rang: number; v: number }[] = [];
  let norme = 0;
  for (const t of f) {
    const e = connus.get(t);
    if (!e) continue;
    out.push({ rang: e.rang, v: e.rarete });
    norme += e.rarete ** 2;
  }
  const d = Math.sqrt(norme) || 1;
  for (const x of out) x.v /= d;
  return out;
}

/** Part de chaque sujet, entre 0 et 1 ; la somme vaut 1. */
function parts(x: { rang: number; v: number }[], poids: Float64Array, biais: Float64Array): Float64Array {
  const z = Float64Array.from(biais);
  const n = z.length;
  for (const { rang, v } of x) for (let k = 0; k < n; k++) z[k]! += v * poids[rang * n + k]!;
  const max = Math.max(...z);
  let total = 0;
  for (let k = 0; k < n; k++) total += z[k] = Math.exp(z[k]! - max);
  for (let k = 0; k < n; k++) z[k]! /= total;
  return z;
}

const cle = (f: Set<string>) =>
  [...f]
    .filter((t) => !t.includes("_") && !t.startsWith("~"))
    .sort()
    .join(" ");

/** S'arrête toutes les cent phrases : préparé d'avance, l'apprentissage laisse passer les pages (C10-160). */
function* apprendre(): Generator<void, Modele, void> {
  const phrases: ReturnType<typeof phrasesDe> = [];
  for (const [sujet, bloc] of Object.entries(PHRASES)) {
    phrases.push(...phrasesDe(sujet, bloc));
    yield;
  }
  const sujets = [...new Set(phrases.map(([s]) => s))];
  yield;
  const parPhrase: Set<string>[] = [];
  for (const [, p] of phrases) {
    parPhrase.push(traits(p));
    if (parPhrase.length % 100 === 0) yield;
  }
  const compte = new Map<string, number>();
  for (const f of parPhrase) for (const t of f) compte.set(t, (compte.get(t) ?? 0) + 1);
  const connus: Modele["traits"] = new Map();
  for (const [t, c] of compte) connus.set(t, { rang: connus.size, rarete: Math.log((phrases.length + 1) / (c + 0.5)) });
  const n = sujets.length;
  const poids = new Float64Array(connus.size * n);
  const biais = new Float64Array(n);
  const xs = parPhrase.map((f) => vecteur(f, connus));
  const ys = phrases.map(([s]) => sujets.indexOf(s));
  for (let passe = 0; passe < PASSES; passe++) {
    const pas = PAS / (1 + passe * 0.15);
    for (let j = 0; j < xs.length; j++) {
      if (j % 100 === 0) yield;
      // Ordre mélangé mais fixe : les phrases d'un même sujet se suivent dans la liste.
      const i = (j * 367 + passe * 101) % xs.length;
      const p = parts(xs[i]!, poids, biais);
      p[ys[i]!]! -= 1;
      for (const { rang, v } of xs[i]!) for (let k = 0; k < n; k++) poids[rang * n + k]! -= pas * v * p[k]!;
      for (let k = 0; k < n; k++) biais[k]! -= 0.1 * pas * p[k]!;
    }
  }
  return {
    sujets,
    traits: connus,
    poids,
    biais,
    connues: new Map(parPhrase.map((f, i) => [cle(f), phrases[i]![0]] as const).filter(([c]) => c.includes(" "))),
  };
}
let memo: Modele | null = null;
/** Le modèle, préparé d'avance par petits morceaux. */
export function* preparerRessemblance(): Generator<void, void, void> {
  if (memo) return;
  const m = yield* apprendre();
  memo ??= m;
}
function modele(): Modele {
  const travail = apprendre();
  for (;;) {
    const pas = travail.next();
    if (pas.done) return pas.value;
  }
}

export interface Ressemblance {
  sujet: IntentionId | null;
  /** Part du premier sujet, de 0 à 1. */
  score: number;
  /** Mots porteurs de sens jamais lus dans les phrases connues : beaucoup d'inconnus, sans doute une question hors d'ALTAIR. */
  inconnus: number;
  /** Mots porteurs de sens déjà lus. */
  lus: number;
  /** Sujet de la phrase connue quand la question est la même, aux petits mots et à la date près. */
  identique: Sujet | null;
  /** Les sujets les plus proches, du plus probable au moins probable. */
  classement: IntentionId[];
}

export function ressemblance(texte: string): Ressemblance {
  const m = (memo ??= modele());
  const f = traits(texte);
  const x = vecteur(f, m.traits);
  const sens = [...f].filter((t) => /^[a-z]/.test(t) && !t.includes("_"));
  const inconnus = sens.filter((t) => !m.traits.has(t) && !m.traits.has(`~${t.slice(0, 5)}`)).length;
  const lus = sens.length - inconnus;
  if (!x.length) return { sujet: null, score: 0, inconnus, lus, identique: null, classement: [] };
  const p = parts(x, m.poids, m.biais);
  const ordre = m.sujets.map((s, k) => ({ s, v: p[k]! })).sort((a, b) => b.v - a.v);
  const premier = ordre[0]!;
  return {
    sujet: premier.s === "rien" ? null : premier.s,
    score: premier.v,
    inconnus,
    lus,
    identique: m.connues.get(cle(f)) ?? null,
    classement: ordre
      .slice(0, 5)
      .filter((o) => o.v >= 0.04)
      .map((o) => o.s)
      .filter((s): s is IntentionId => s !== "rien"),
  };
}
